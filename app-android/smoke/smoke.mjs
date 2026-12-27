/* 在模拟器上把应用从头走一遍。用法：node smoke.mjs debug|release|beside|old|long <截图目录>
   debug 全程走一遍；release 走一遍签名步骤再试开正式包；
   beside 装在线上的 1.1.5 旁边，看两边互不相干，再覆盖安装一次看东西还在不在；
   old 在 Android 9（WebView 69）上看新主题、繁体、海报认不认得。
   靠调试包的 WebView 调试口（CDP）读页面、点页面，返回键与断网则走 adb。 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const what = process.argv[2] || 'debug';
const out = process.argv[3] || 'shots';
mkdirSync(out, { recursive: true });
const NEW = 'org.foyue.wenchao.reader', OLD = 'org.foyue.wenchao';
let PKG = NEW;
const APKS = path.join(path.dirname(fileURLToPath(import.meta.url)), '../app/build/outputs/apk');
const adbRaw = (...a) => execFileSync('adb', a, { maxBuffer: 64e6 });
const adb = (...a) => adbRaw(...a).toString().trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = (name) => writeFileSync(path.join(out, name + '.png'), adbRaw('exec-out', 'screencap', '-p'));
let failed = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? '通过' : '::error::没通过'}  ${name}${detail === '' ? '' : '：' + detail}`);
  if (!ok) failed++;
}
async function until(fn, what, ms = 30000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try { last = await fn(); if (last) return last; } catch (e) { last = e.message; }
    await sleep(400);
  }
  throw new Error(`等不到：${what}（最后结果 ${last}）`);
}
// 首次打开首页会请读者选主题，盖住整页；与本项无关时先略过
const skipPick = () => js(`(()=>{const b=document.querySelector('.pick:not([hidden]) .pick-skip');if(b)b.click();return !!b})()`);
const setting = (k, v) => js(`document.querySelector('#aa-sheet [data-set="${k}"][data-v="${v}"], .rb-panel [data-set="${k}"][data-v="${v}"], [data-set="${k}"][data-v="${v}"]').click()`);
const openMine = async () => { await click('#btn-mine'); await until(() => has('#mine-aa'), '我的页'); await click('#mine-aa'); await until(() => has('[data-set="fs"]'), '阅读设置'); };
// 用当场造的钥匙签名（用完即弃，与真密钥无关）。模拟器是调试版系统，正式包也能接上调试口
const ks = path.join(out, 'throwaway.keystore');
function throwawayKey() {
  execFileSync('keytool', ['-genkeypair', '-keystore', ks, '-storepass', 'android', '-alias', 't',
    '-keyalg', 'RSA', '-keysize', '2048', '-dname', 'CN=smoke test']);
  return execFileSync('keytool', ['-list', '-v', '-keystore', ks, '-storepass', 'android']).toString()
    .match(/SHA256: ([0-9A-F:]+)/)[1].replace(/:/g, '').toLowerCase();
}
// 换主题、转繁体、做海报：都是网页那边新加的，看应用里这颗 WebView 认不认得
async function newThings(prefix) {
  await js(`void (location.href='/a/jx-010/')`);
  await until(() => has('.art-body p'), '正文');
  await sleep(1200); await openMine();
  await setting('skin', 'hai'); await sleep(1800); shot(prefix + '海山-设置');
  check('海山一灯：样式载入', await js(`document.documentElement.dataset.skin==='hai' && !!document.querySelector('#skin-css') && !!document.querySelector('#skin-css').sheet`));
  check('海山一灯：底色跟着换', ['#f6f1e4', '#101c26'].includes(await js(`document.querySelector('meta[name=theme-color]').content`)));
  await js(`void (location.href='/')`); await until(() => has('button.vol-card'), '首页'); await sleep(1500); shot(prefix + '海山-首页');
  await js(`void (location.href='/a/zg1-056/')`); await until(() => has('.art-body p'), '正文'); await sleep(1200);
  await js(`(()=>{const p=document.querySelector('.art-body p.p-orig'),r=document.createRange(),t=p.firstChild;r.setStart(t,0);r.setEnd(t,Math.min(30,t.nodeValue.length));const s=getSelection();s.removeAllRanges();s.addRange(r)})()`);
  await until(() => has('.sb-make'), '选字操作条'); await sleep(600);
  await click('.sb-make');
  const len = await until(() => js(`(()=>{const i=document.querySelector('.share-modal:not([hidden]) .sm-img');return i&&i.complete&&i.naturalWidth>300?i.src.length:0})()`), '海报', 40000);
  await sleep(800); shot(prefix + '海报');
  check('海报做得出来', len > 0, await js(`(()=>{const i=document.querySelector('.sm-img');return i.naturalWidth+'×'+i.naturalHeight})()`));
  check('应用里有「分享」键', await has('.sm-share'));
  await click('.sm-close');
  await openMine(); await setting('trad', '1');
  await until(() => js(`/閱讀|設置|設定/.test(document.body.innerText)`), '转成繁体', 20000);
  await js(`void (location.href='/a/zg1-056/')`); await until(() => has('.art-body p'), '正文'); await sleep(2500); shot(prefix + '繁体');
  check('正文转成繁体', await js(`/[眾生淨佛無為與這還説說]/.test(document.querySelector('.art-body').textContent) && document.documentElement.lang !== ''`));
  await openMine(); await setting('trad', '0'); await setting('skin', 'yuan'); await sleep(1000);
}
const front = (pkg = PKG) => adb('shell', 'dumpsys activity activities | grep -iE "(topResumed|mResumed)Activity" || true').includes(pkg + '/');

let ws, seq = 0, port = 9222;
const waiting = new Map();
async function attach() {
  if (ws) { try { ws.close(); } catch { /* 旧连接 */ } await sleep(400); }
  // 应用刚回前台、上一条连接刚断时，调试口会先拒一两次
  ws = await until(async () => {
    const pid = adb('shell', `pidof ${PKG} || true`);
    port++;      // 每回换一个口：沿用旧口，会接到上一个应用留着的连接
    adb('forward', `tcp:${port}`, `localabstract:webview_devtools_remote_${pid}`);
    const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((p) => p.type === 'page');
    const w = new WebSocket(page.webSocketDebuggerUrl.replace(/:\d+\//, `:${port}/`));
    await new Promise((ok, no) => { w.onopen = ok; w.onerror = () => no(new Error('接不上')); });
    return w;
  }, PKG + ' 的调试口');
  ws.onmessage = (m) => { const d = JSON.parse(m.data); waiting.get(d.id)?.(d); waiting.delete(d.id); };
}
// userGesture：没有真人点按的跳转，WebView 会当成网页自作主张，按返回时直接略过那一页
function js(expression) {
  return new Promise((ok, no) => {
    const id = ++seq;
    waiting.set(id, (d) => {
      const r = d.result;
      if (!r || r.exceptionDetails) no(new Error(JSON.stringify(d).slice(0, 400)));
      else ok(r.result.value);
    });
    ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true, userGesture: true } }));
    setTimeout(() => { if (waiting.delete(id)) no(new Error('页面没有回应')); }, 15000);
  });
}
const has = (sel) => js(`!!document.querySelector(${JSON.stringify(sel)})`);
const click = (sel) => js(`document.querySelector(${JSON.stringify(sel)}).click()`);
// 首页先有一份写死的目录（a.vol-card），脚本跑起来才换成按钮；等到按钮才算真的就绪
async function launch(pkg = PKG) {
  PKG = pkg;
  adb('shell', 'am', 'force-stop', PKG);
  adb('shell', 'am', 'start', '-W', '-n', `${PKG}/org.foyue.wenchao.MainActivity`);
  await attach();
  await until(() => has('button.vol-card'), '首页目录', 60000);
  await sleep(1200);
}
async function offline(on) {
  adb('shell', 'cmd', 'connectivity', 'airplane-mode', on ? 'enable' : 'disable');
  await sleep(3000);
}

if (what === 'debug') {
  adb('install', '-r', `${APKS}/debug/app-debug.apk`);
  adb('shell', 'pm', 'clear', PKG);
  await offline(true);
  await launch();
  check('首次打开请读者选主题', await has('.pick:not([hidden]) .pick-card'));
  shot('0-选主题');
  check('略过即可阅读', (await skipPick()) === true); await sleep(900);
  shot(`1-首页`);

  check('应用内更新的接口还在', (await js('typeof __wcNative.installApk')) === 'function');
  check('断网', (await js('__wcNative.isOnline()')) === false);
  check('首页篇数', /2586|\d{4}/.test(await js(`document.querySelector('.home h2').textContent`)), await js(`document.querySelector('.home h2').textContent`));
  const gap = await js('Math.round(screen.height*devicePixelRatio - innerHeight*devicePixelRatio)');
  check('页面让出了状态栏与导航栏', gap > 60, `${gap} 像素`);
  console.log('系统朗读引擎可用：', await js('__wcNative.ttsAvailable()'), ' WebView：', await js(`(navigator.userAgent.match(/Chrome\\/\\d+/)||[])[0]`));

  // 断网读新补的一篇。官网网址应当在本机打开，而不是跳去浏览器
  await js(`void (location.href='https://wenchao.foyue.org/a/sbu-191/')`);
  await sleep(2500);
  check('官网篇目网址在应用内打开', front());
  await until(() => has('.art-body p'), '正文');
  const body = await js(`document.querySelector('.art-body').textContent.trim().length`);
  check('断网能读三编补新增的篇目', body > 50, `${await js(`document.querySelector('.art-title').textContent`)}，${body} 字`);
  await sleep(800); shot(`2-断网阅读`);

  adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
  await until(() => has('button.vol-card'), '返回首页');
  check('返回键回到首页，没有退出', front());

  await click('.vol-card[data-vol="zg1"]'); await sleep(900); shot(`3-目录`);
  await launch();
  await js(`void (location.href='/a/jx-010/')`); await until(() => has('.art-body p'), '白话读本');
  await sleep(1000); shot(`4-对照`);

  await js(`localStorage.setItem('wc.theme','"night"')`);
  // 重新载入，不重启应用：设置存盘要几秒，立刻杀进程会丢
  await js('void location.reload()'); await sleep(5000); shot(`5-夜间`);
  check('夜间模式底色', (await js(`document.querySelector('meta[name=theme-color]').content`)) === '#171310');
  await js(`localStorage.removeItem('wc.theme')`);

  await newThings('10-');
  await launch(); await click('#btn-mine'); await until(() => has('#mine-privacy'), '隐私政策入口');
  check('不再显示「下载整册」', !(await has('#offline-open')));
  await js('scrollTo(0,0)'); await sleep(600); shot(`6-我的`);
  await click('#mine-privacy');
  await until(() => js(`document.querySelector('h1')&&document.querySelector('h1').textContent==='隐私政策'`), '隐私政策页');
  await sleep(600); shot(`7-隐私政策`);
  adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); await sleep(1500);
  check('从隐私政策返回，没有退出', front());

  await js(`localStorage.setItem('wc.aiSession', JSON.stringify([{r:'u',c:'测试问题'},{r:'b',c:'测试回答',p:[],q:'测试问题',v:null}]))`);
  await js(`void (location.href='/ask/')`);
  await until(() => has('.ai-report'), '举报按钮');
  check('AI 回答旁有「举报」', true);
  await click('.ai-report'); await sleep(1500);
  check('断网时举报会说没送出', /未送出/.test(await js(`document.querySelector('.ai-report').textContent`)));
  shot(`8-问文钞`);
  await js(`localStorage.removeItem('wc.aiSession')`);

  await launch();
  check('没有更新时不打扰', (await js('__wcOfferUpdate({ok:true,count:0,appVersion:__wcNative.appVersion(),appUrl:"x"})')) === false);
  check('有更正时会提示', (await js('__wcOfferUpdate({ok:true,count:3})')) && /3 处更新/.test(await js(`document.querySelector('#wc-update').textContent`)));
  await sleep(2000); shot('9-更新提示');
  await click('#wc-update .wu-go'); await sleep(1500);
  check('点「去更新」带到我的页', await has('#mine-privacy'));

  await launch();
  adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); await sleep(1500);
  check('在首页按返回会离开应用', !front());
  await offline(false);
  adb('uninstall', PKG);
}

// 正式包经过 R8 裁剪，调试口也关了，只能看它开不开得起来
if (what === 'release') {
  console.log('\n=== 正式包（临时用测试签名装上，只为试开） ===');
  // 顺带把交给使用者的签名包走一遍。使用者的密钥是 PKCS12、别名 wenchao，这里当场造一把同样形式的，用完即弃
  const kit = process.env.KIT, dir = path.resolve(out, 'my keys');
  mkdirSync(dir, { recursive: true });
  const key = (f, alias) => execFileSync('keytool', ['-genkeypair', '-keystore', path.join(dir, f), '-storetype', 'PKCS12', '-storepass', 'throwaway-pass', '-alias', alias, '-keyalg', 'RSA', '-keysize', '2048', '-dname', 'CN=smoke test']);
  key('test.p12', 'wenchao'); key('other.p12', 'someone');
  const before = readFileSync(path.join(dir, 'test.p12'));
  const sign = (...answers) => { try { return execFileSync('bash', [path.join(kit, '簽名.sh')], { input: answers.join('\n') + '\n', stdio: 'pipe' }).toString(); } catch (e) { return String(e.stdout); } };
  const dragged = (f) => path.join(dir, f).replace(/ /g, '\\ ') + ' ';
  const zips = () => readdirSync(kit).filter((f) => f.endsWith('已簽名.zip'));
  check('没给密钥：停下，不会另造一把', /不會另外產生密鑰/.test(sign('/nope')) && !zips().length);
  check('密码三次不对：停下', /三次都打不開/.test(sign(dragged('test.p12'), 'a', 'b', 'c')) && !zips().length);
  check('别名不对：说得出来', /沒有叫 wenchao 的密鑰/.test(sign(dragged('other.p12'), 'throwaway-pass')) && !zips().length);
  writeFileSync(path.join(kit, 'release-cert.txt'), 'dead\n');
  check('上线后换了别的密钥会被拒绝', /不是上線那一版用的密鑰/.test(sign(dragged('test.p12'), 'throwaway-pass')) && !zips().length);
  execFileSync('rm', [path.join(kit, 'release-cert.txt')]);
  const log = sign(dragged('test.p12'), 'throwaway-pass'); console.log(log);
  check('用已有的密钥签好，交出 zip', /全部完成/.test(log) && zips().length === 1);
  check('密钥档没被动过', before.equals(readFileSync(path.join(dir, 'test.p12'))));
  execFileSync('rm', ['-rf', dir]);
  const tmp = path.join(kit, readdirSync(kit).find((f) => f.endsWith('已簽名.apk')));
  adb('install', tmp);
  adb('logcat', '-c');
  adb('shell', 'am', 'start', '-W', '-n', `${PKG}/org.foyue.wenchao.MainActivity`);
  await sleep(9000);
  shot('release-首页');
  // 首次打开先请读者选主题；页面文字要等无障碍树建好才读得到，头一次常常是空的，多看几次
  const seen = await until(() => {
    adb('shell', 'uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true');
    return /增广文钞|嘉言录|海山一灯/.test(adb('shell', 'cat /sdcard/ui.xml || true'));
  }, '首页文字', 60000).catch(() => false);
  check('正式包打开后显示首页', seen);
  check('正式包没有崩溃', !/FATAL EXCEPTION/.test(adb('logcat', '-d')));
  execFileSync('rm', ['-f', tmp]);
}

const kept = async () => JSON.parse(await js(`(()=>{const o={};Object.keys(localStorage).filter((k)=>/^wc\.(bookmarks|hl\.|progress|fs|theme|fontTrans|lastRead)/.test(k)).sort().forEach((k)=>{o[k]=JSON.parse(localStorage[k])});return JSON.stringify(o)})()`));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// 像读者那样用：收藏、划线、调字号、换底色、读到一半
async function useIt() {
  await js(`void (location.href='/a/zg1-056/')`); await until(() => has('.art-body p'), '正文'); await sleep(1500);
  await click('.mb-bookmark');
  await js(`(()=>{const p=document.querySelector('.art-body p.p-orig'),r=document.createRange(),w=document.createTreeWalker(p,NodeFilter.SHOW_TEXT,null),t=w.nextNode();r.setStart(t,0);r.setEnd(t,Math.min(12,t.nodeValue.length));return window.__wcHighlight(r)})()`);
  await js(`scrollTo(0, document.documentElement.scrollHeight*0.45)`); await sleep(2500);
  await openMine();
  for (let i = 0; i < 4; i++) { await setting('fs', '+'); await sleep(150); }
  await setting('theme', 'night'); await sleep(500);
  const mine = await kept();
  check('收藏、划线、进度、字号、底色都存下了', ['wc.bookmarks', 'wc.hl.zg1-056', 'wc.progress', 'wc.fs', 'wc.theme'].every((k) => k in mine));
  adb('shell', 'input', 'keyevent', 'KEYCODE_HOME'); await sleep(6000);      // 存盘要几秒
  return mine;
}

if (what === 'beside') {
  throwawayKey();
  const newApk = path.join(out, 'new.apk');
  execFileSync('apksigner', ['sign', '--ks', ks, '--ks-pass', 'pass:android', '--out', newApk, `${APKS}/release/app-release-unsigned.apk`]);
  adb('install', path.join(APKS, '../../../../../site/app/wenchao-1.1.5.apk'));      // 官网上那一份，签名原封不动
  await launch(OLD);
  check('旧版是 1.1.5', (await js('__wcNative.appVersion()')) === '1.1.5');
  const old = await useIt();

  adb('install', newApk);
  check('新旧两个应用同时在', [OLD, NEW].every((p) => adb('shell', 'pm', 'list', 'packages', p).split('\n').some((l) => l.trim() === 'package:' + p)));
  await launch(NEW); shot('b1-新版首次打开');
  check('新版是 2.0.0', (await js('__wcNative.appVersion()')) === '2.0.0', await js('__wcNative.appVersion()'));
  check('新版从空的开始，不碰旧版的东西', same(await kept(), {}));
  await skipPick(); await sleep(3500);
  check('画面上不提旧版，也不叫人搬家', !/旧版|搬/.test(await js(`document.body.innerText`)));
  await click('#btn-mine'); await until(() => has('#mine-aa'), '我的页'); await sleep(900); shot('b2-新版我的');
  check('「我的」页也不提', !/旧版|搬/.test(await js(`document.body.innerText`)));
  const mine = await useIt();

  adb('install', '-r', newApk);                                                     // 日后同一把密钥的更新就是这样装
  await launch(NEW); check('覆盖安装后，新版里的都还在', same(await kept(), mine));
  await click('#btn-mine'); await until(() => has('#mine-aa'), '我的页'); await sleep(900); shot('b3-覆盖安装后');
  await launch(OLD); check('旧版照常能用，里面的一样没少', same(await kept(), old));
  check('没有崩溃', !/FATAL EXCEPTION/.test(adb('logcat', '-d')));
  execFileSync('rm', ['-f', newApk, newApk + '.idsig', ks]);
}

if (what === 'old') {
  adb('install', '-r', `${APKS}/debug/app-debug.apk`);
  await launch();
  console.log('WebView：', await js(`(navigator.userAgent.match(/Chrome\\/[\\d.]+/)||[])[0]`));
  shot('o0-选主题'); await skipPick(); await sleep(800); shot('o1-首页');
  await click('#btn-nav'); await sleep(900); shot('o1b-目录');
  await js(`void (location.href='/ask/')`); await sleep(2500); shot('o1c-问文钞'); await launch();
  check('没有东西把页面撑宽', await js('document.documentElement.scrollWidth <= innerWidth && Math.abs(innerWidth - screen.width) < 2'), await js('innerWidth+"/"+screen.width'));
  await newThings('o2-');
}

/* 长文分享：真实长篇里选短句、几百字、几千字、整篇，逐一做图、交给系统分享、存相册；
   再像手指那样长按、拖选、点系统的「全选」。LONG_APK 可指定要试的安装包（默认调试包）。 */
if (what === 'long') {
  adb('install', '-r', process.env.LONG_APK || `${APKS}/debug/app-debug.apk`);
  adb('shell', 'pm', 'clear', PKG); adb('logcat', '-c');
  await launch(); await skipPick(); await sleep(600);
  console.log('WebView：', await js(`(navigator.userAgent.match(/Chrome\\/[\\d.]+/)||[])[0]`), '屏幕', await js('innerWidth+"×"+innerHeight+"@"+devicePixelRatio'), 'heap', adb('shell', 'getprop dalvik.vm.heapgrowthlimit'));
  const ids = ['zg1-177', 'jy-024', 'sbu-145', 'sb2-365'];
  const go = async (id) => { await js(`void (location.href='/a/${id}/')`); await sleep(800); await until(() => js(`location.pathname==='/a/${id}/' && !!document.querySelector('.art-body p')`), id); await sleep(1500);
    await js(`(()=>{window.__said=[];const o=window.__wcToast;window.__wcToast=(m)=>{window.__said.push(m);if(o)o(m)};window.__errs=[];addEventListener('error',(e)=>__errs.push(e.message));addEventListener('unhandledrejection',(e)=>__errs.push(String(e.reason)))})()`); };
  const pick = (n) => js(`(()=>{const ps=[...document.querySelectorAll('.art-body p.p-orig,.art-body p.p-trans')].filter(x=>x.getClientRects().length),r=document.createRange();r.setStart(ps[0],0);let k=0,last=ps[0];
    for(const q of ps){last=q;k+=q.textContent.length;if(k>=${n})break}
    if(k>${n}){const w=document.createTreeWalker(last,4,null,false);let need=${n}-(k-last.textContent.length),x;while(x=w.nextNode()){if(x.length>=need){r.setEnd(x,need);break}need-=x.length}}else r.setEnd(last,last.childNodes.length);
    const s=getSelection();s.removeAllRanges();s.addRange(r);return s.toString().length})()`);
  const barOn = () => js(`(()=>{const b=document.querySelector('.share-bar');return !!b&&!b.hidden})()`);
  async function makeCard(tag) {
    const t0 = Date.now(); await click('.sb-make');
    const r = JSON.parse(await until(() => js(`(()=>{const i=document.querySelector('.share-modal:not([hidden]) .sm-img');if(!i)return '';const t=document.querySelector('.sm-tip').textContent;if(/没有做成/.test(t))return JSON.stringify({t});return i.complete&&i.naturalWidth>300?JSON.stringify({w:i.naturalWidth,h:i.naturalHeight,len:i.src.length}):''})()`), '出图', 60000));
    r.ms = Date.now() - t0; console.log('  出图', tag, JSON.stringify(r));
    return r;
  }
  for (const skin of ['yuan', 'hai']) for (const id of ids) {
    if (skin === 'hai' && id === 'jy-024') continue;
    await js(`localStorage.setItem('wc.skin','"${skin}"')`); await go(id);
    for (const n of [30, 700, 3000, 999999]) {
      const len = await pick(n), tag = `${id} ${skin} 选 ${len} 字`;
      try {
        await until(barOn, '操作条', 15000);
        const r = await makeCard(tag); await sleep(700);
        if (n > 5000) shot(`L-${id}-${skin}`);
        const ok1 = r.w > 0;
        await click('.sm-share');
        const up = await until(() => /chooser|resolver/i.test(adb('shell', 'dumpsys activity activities | grep -iE "(topResumed|mResumed)Activity" || true')), '系统分享面板', 15000).catch((e) => e.message);
        if (n > 5000) shot(`L-${id}-${skin}-面板`);
        adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); await sleep(900);
        await click('.sm-save'); await sleep(1500);
        const saved = await js(`document.querySelector('.sm-save').textContent`);
        const said = await js(`JSON.stringify([__said.splice(0),__errs.splice(0)])`);
        check(tag, ok1 && up === true && front(), JSON.stringify({ up, saved, said }));
        await click('.sm-close').catch(() => {}); await sleep(300);
      } catch (e) { check(tag, false, e.message + ' ' + await js(`JSON.stringify([window.__said,window.__errs])`).catch((x) => '页面没了：' + x.message)); shot(`L-错-${id}-${skin}-${n}`); if (!front()) { await launch(); await go(id); } else await attach().catch(() => {}); }
    }
  }

  // —— 用手指 ——
  await js(`localStorage.setItem('wc.skin','"yuan"')`); await go('zg1-177');
  const px = async (sel, dx = 0.3, dy = 0.5) => { const r = JSON.parse(await js(`(()=>{const q=${sel}.getBoundingClientRect(),k=devicePixelRatio,oy=(screen.height-innerHeight)*k;return JSON.stringify([q.left*k+q.width*k*${dx},q.top*k+q.height*k*${dy}])})()`)); return r; };
  const size = adb('shell', 'wm size').match(/(\d+)x(\d+)/).slice(1).map(Number);
  const inset = Number((adb('shell', 'dumpsys window | grep -iE "statusBars.*frame=" | head -1 || true').match(/frame=\[0,0\]\[\d+,(\d+)\]/) || [, 0])[1]);
  console.log('屏', size, '状态栏', inset);
  const ui = () => { adb('shell', 'uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true'); return adb('shell', 'cat /sdcard/ui.xml || true'); };
  const tapText = (re) => { const x = ui(); for (const m of x.matchAll(/<node [^>]*?text="([^"]*)"[^>]*?content-desc="([^"]*)"[^>]*?bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g)) if (re.test(m[1]) || re.test(m[2])) { adb('shell', 'input', 'tap', (+m[3] + +m[5]) >> 1, (+m[4] + +m[6]) >> 1); return m[1] || m[2]; } console.log('  浮条上的字：', [...x.matchAll(/text="([^"]{1,20})"/g)].map((m) => m[1]).slice(0, 40).join(' | ')); return ''; };
  const sel = () => js(`JSON.stringify({len:getSelection().toString().length,bar:!!document.querySelector('.share-bar:not([hidden])'),a:(getSelection().anchorNode&&(getSelection().anchorNode.parentElement||{}).className),f:(getSelection().focusNode&&((getSelection().focusNode.parentElement||{}).className||getSelection().focusNode.nodeName))})`);
  const press = async () => { await js('scrollTo(0,0)'); await sleep(500); const [x, y] = await px(`document.querySelector('.art-body p.p-orig')`, 0.3, 0.2); adb('shell', 'input', 'swipe', x | 0, (y + inset) | 0, x | 0, (y + inset) | 0, 900); await sleep(1500); };
  await press(); shot('T1-长按'); console.log('长按后', await sel());
  // 拖右侧把手到屏幕下缘，停在那里让它自己往下滚
  const end = JSON.parse(await js(`(()=>{const r=getSelection().getRangeAt(0).getClientRects(),q=r[r.length-1],k=devicePixelRatio;return JSON.stringify([q.right*k,q.bottom*k])})()`));
  adb('shell', 'input', 'swipe', (end[0] + 20) | 0, (end[1] + inset + 25) | 0, size[0] - 120, size[1] - 260, 5000); await sleep(1500);
  shot('T2-拖选'); console.log('拖选后', await sel());
  await press(); const all = tapText(/^(全选|Select all)$/) || (tapText(/更多选项|More options/), await sleep(800), tapText(/^(全选|Select all)$/));
  await sleep(1500); shot('T3-全选'); console.log('点了', all, '全选后', await sel());
  check('系统「全选」之后，分享的操作条还在', await barOn());
  const sh = tapText(/^(分享|Share)$/) || (tapText(/更多选项|More options/), await sleep(800), tapText(/^(分享|Share)$/));
  await sleep(2500); shot('T4-系统分享'); console.log('点了', sh, adb('shell', 'dumpsys activity activities | grep -iE "(topResumed|mResumed)Activity" || true'));
  const log = adb('logcat', '-d'); check('没有崩溃', !/FATAL EXCEPTION|OutOfMemory|Fatal signal/.test(log));
  console.log(log.split('\n').filter((l) => /FATAL|OutOfMemory|TransactionTooLarge|Fatal signal|chromium.*(ERROR|CONSOLE)|JavaBinder.*!!!|wenchao.*(Exception|lowmem|died)/i.test(l)).slice(0, 60).join('\n'));
}

console.log(failed ? `\n${failed} 项没通过` : '\n全部通过');
process.exit(failed ? 1 : 0);
