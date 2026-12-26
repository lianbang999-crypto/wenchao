/* 在模拟器上把应用从头走一遍。用法：node smoke.mjs debug|release|move|old <截图目录>
   debug 全程走一遍；release 走一遍签名步骤再试开正式包；
   move 从线上的 1.1.5 搬到新应用，看读者的东西是否都过来（LIVE=1 时连「检查更新→下载→安装」也照真的走）；
   old 在 Android 9（WebView 69）上看新主题、繁体、海报认不认得。
   靠调试包的 WebView 调试口（CDP）读页面、点页面，返回键与断网则走 adb。 */
import { execFileSync, spawn } from 'node:child_process';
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

// 系统自己的画面（安装、卸载确认）不在网页里，照文字或编号去点
async function tapSystem(re, what, ms = 40000) {
  const [x, y] = await until(() => {
    adb('shell', 'uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true');
    for (const node of adb('shell', 'cat /sdcard/ui.xml || true').match(/<node [^>]*>/g) || []) {
      if (!re.test(node) || !/clickable="true"/.test(node)) continue;
      const b = node.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/).slice(1).map(Number);
      return [(b[0] + b[2]) >> 1, (b[1] + b[3]) >> 1];
    }
    return null;
  }, what, ms);
  adb('shell', 'input', 'tap', String(x), String(y));
}
const press = (box, text) => js(`(()=>{const b=[...document.querySelectorAll('${box} button')].find((b)=>b.textContent.includes('${text}'));if(!b)return false;b.click();return true})()`);
const textOf = (sel) => js(`(document.querySelector('${sel}')||{}).textContent||''`);
const kept = async () => JSON.parse(await js(`(()=>{const o={};Object.keys(localStorage).filter((k)=>/^wc\.(bookmarks|hl\.|progress|fs|theme|fontTrans|lastRead)/.test(k)).sort().forEach((k)=>{o[k]=JSON.parse(localStorage[k])});return JSON.stringify(o)})()`));
// 「我的」页与正文各拍一张，搬之前与搬之后对着看
async function pictures(prefix) {
  await js(`(()=>{const b=document.querySelector('.pick:not([hidden]) .pick-skip');if(b)b.click()})()`);
  await js(`void (location.href='/a/zg1-056/')`); await until(() => has('.art-body p'), '正文'); await sleep(2500); shot(prefix + '正文');
  await click('#btn-mine'); await until(() => has('#mine-aa'), '我的页'); await js('scrollTo(0,0)'); await sleep(900); shot(prefix + '我的');
}
// 搬过来的划线多带了前后文（b、a、z），比对时只看原有的几样；不同的话把差在哪说出来
const bare = (o) => Object.keys(o).forEach((k) => { if (k.startsWith('wc.hl.')) o[k] = o[k].map(({ p, s, e, t }) => ({ p, s, e, t })); }) || o;
function same(a, b) {
  const x = sorted(bare({ ...a })), y = sorted(bare({ ...b })), diff = [];
  for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) if (JSON.stringify(x[k]) !== JSON.stringify(y[k])) diff.push(k + '：' + String(JSON.stringify(x[k])).slice(0, 300) + ' ≠ ' + String(JSON.stringify(y[k])).slice(0, 300));
  if (diff.length) console.log('不同之处：', diff.slice(0, 5).join('\n'));
  return !diff.length;
}
// 从正文第 p 段第 s 字划到第 e 字，像读者拖选那样
const mark = async (id, p, s, e) => {
  await js(`void (location.href='/a/${id}/')`); await until(() => has('.art-body p'), '正文'); await sleep(1500);
  return js(`(()=>{const el=document.querySelectorAll('.art-body .p-orig, .art-body .p-trans')[${p}];const at=(n)=>{const w=document.createTreeWalker(el,NodeFilter.SHOW_TEXT,null);let x,c=0;while((x=w.nextNode())){if(n<=c+x.nodeValue.length)return [x,n-c];c+=x.nodeValue.length}};const r=document.createRange();r.setStart(...at(${s}));r.setEnd(...at(${e}));const t=r.toString();window.__wcHighlight(r);return t})()`).then(async (t) => { await showMark(); shot('a0-旧版划线-' + id); return t; });
};
const showMark = async () => { await js(`(()=>{const m=window.CSS&&CSS.highlights&&CSS.highlights.get('wc-mark');if(m)Array.from(m)[0].startContainer.parentElement.closest('p').scrollIntoView({block:'center'})})()`); await sleep(900); };
// 新版在正文里实际画出来的字（要 Chrome 105 以上；更旧的 WebView 本来就不画划线，旧版也一样）
const painted = () => js(`window.CSS&&CSS.highlights&&CSS.highlights.get('wc-mark')?Array.from(CSS.highlights.get('wc-mark')).map((r)=>r.toString()).join(''):null`);
const sorted = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? Object.fromEntries(Object.keys(o).sort().map((k) => [k, sorted(o[k])])) : Array.isArray(o) ? o.map(sorted) : o);
// 回到已经开着的应用，不重启它
async function back(pkg) { PKG = pkg; adb('shell', 'am', 'start', '-W', '-n', `${pkg}/org.foyue.wenchao.MainActivity`); await sleep(1200); await attach(); }
// 并好了：记了 moveDone、也没有待并的。不能只看画面上没有那一页——正在重新载入时也没有
const merged = () => until(() => js(`document.readyState==='complete'&&!!localStorage.getItem('wc.moveDone')&&!localStorage.getItem('wc.moveOk')&&!/旧版的东西送到了/.test((document.querySelector('#mv-sheet')||{}).textContent||'')`), '搬好了');
// 旧版点「搬到新版」之后：等新版到前台，接上它
async function handed() { await until(() => front(NEW), '新版到前台', 25000); PKG = NEW; await attach(); await until(() => has('#mv-sheet'), '收下的画面', 60000); await sleep(900); }

if (what === 'move') {
  const live = process.env.LIVE === '1', VER = process.env.OLD_VER || '1.1.5';
  const APK_OLD = path.join(APKS, `../../../../../site/app/wenchao-${VER}.apk`);
  throwawayKey();
  const newApk = path.join(out, 'new.apk');
  execFileSync('apksigner', ['sign', '--ks', ks, '--ks-pass', 'pass:android', '--out', newApk, `${APKS}/release/app-release-unsigned.apk`]);
  let server;
  adb('root'); await sleep(3000); adb('wait-for-device');
  if (live) {
    // 让模拟器把本机认作 wenchao.foyue.org：旧应用一个字都没改，走的就是读者手机上那条路
    const f = (n) => path.join(out, n);
    const ssl = (...a) => execFileSync('openssl', a, { stdio: 'pipe' }).toString();
    ssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '3', '-subj', '/CN=smoke test CA', '-keyout', f('ca.key'), '-out', f('ca.pem'));
    ssl('req', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=wenchao.foyue.org', '-keyout', f('s.key'), '-out', f('s.csr'));
    writeFileSync(f('s.ext'), 'subjectAltName=DNS:wenchao.foyue.org\n');
    ssl('x509', '-req', '-in', f('s.csr'), '-CA', f('ca.pem'), '-CAkey', f('ca.key'), '-CAcreateserial', '-days', '3', '-extfile', f('s.ext'), '-out', f('s.pem'));
    const hash = ssl('x509', '-subject_hash_old', '-noout', '-in', f('ca.pem')).trim();
    console.log(adb('remount'));
    adb('push', f('ca.pem'), `/system/etc/security/cacerts/${hash}.0`); adb('shell', 'chmod', '644', `/system/etc/security/cacerts/${hash}.0`);
    adb('shell', "echo '127.0.0.1 localhost\n10.0.2.2 wenchao.foyue.org' > /system/etc/hosts");
    server = spawn('node', [path.join(path.dirname(fileURLToPath(import.meta.url)), 'serve.mjs'), f('s.pem'), f('s.key'), `/app/wenchao-2.0.0.apk=${path.resolve(newApk)}`], { stdio: 'inherit' });
    await sleep(1500);
  }

  adb('install', APK_OLD);                      // 官网上那一份，签名原封不动
  await launch(OLD);
  check('旧版是 ' + VER, (await js('__wcNative.appVersion()')) === VER);
  // 像读者那样用旧版：收藏、划线、调字号、换底色、读到一半
  await js(`void (location.href='/a/zg1-056/')`); await until(() => has('.art-body p'), '正文'); await sleep(1500);
  await click('.mb-bookmark');
  await js(`(()=>{const p=document.querySelector('.art-body p.p-orig'),r=document.createRange(),t=p.firstChild;r.setStart(t,0);r.setEnd(t,Math.min(12,t.nodeValue.length));return window.__wcHighlight(r)})()`);
  await js(`scrollTo(0, document.documentElement.scrollHeight*0.45)`); await sleep(2500);
  // 再划两处新版改动过的：一篇拆了段，一篇前面加了字
  const moved = { 'q600-207': await mark('q600-207', 0, 60, 130), 'xb1-156': await mark('xb1-156', 153, 61, 90) };
  console.log('旧版另划的两处：', JSON.stringify(moved));
  await js(`void (location.href='/a/zg1-056/')`); await until(() => has('.art-body p'), '正文'); await sleep(1500);
  await openMine();
  for (let i = 0; i < 4; i++) { await setting('fs', '+'); await sleep(150); }
  await setting('theme', 'night'); await setting('ft', 'song'); await sleep(500);
  const mine = await kept();
  console.log('旧版里存着：', JSON.stringify(mine));
  check('旧版里确有收藏、划线、进度、字号、底色', ['wc.bookmarks', 'wc.hl.zg1-056', 'wc.progress', 'wc.fs', 'wc.theme'].every((k) => k in mine));
  await pictures('a1-搬之前旧版');
  const mine0 = mine; Object.assign(mine0, await kept());      // 看图时进度可能又走了一点，以最后的为准

  if (live) {
    await launch(OLD); await click('#btn-mine'); await until(() => has('#chk-update'), '检查更新');
    await click('#chk-update');
    const tip = await until(() => js(`(()=>{const b=[...document.querySelectorAll('button')].find((b)=>/立即更新/.test(b.textContent));return b?b.closest('.set-card,.mine-set,section').innerText.replace(/\s+/g,' '):''})()`), '立即更新');
    console.log('旧版说：', tip.slice(0, 200)); await sleep(500); shot('m0-旧版检查更新');
    if (VER === '1.1.5') check('旧版只要求更新这一样，不会另叫人装新版', !/下载新版|应用新版本/.test(tip));
    await js(`[...document.querySelectorAll('button')].find((b)=>/立即更新/.test(b.textContent)).click()`);
  } else {
    // 新系统的证书库改不动，就把「立即更新」会写下的两个文件直接放进旧应用的覆盖层
    adb('shell', 'am', 'force-stop', OLD);
    const dir = `/data/data/${OLD}/files/content/js`, own = adb('shell', `stat -c %u:%g /data/data/${OLD}/files`);
    adb('shell', `mkdir -p ${dir}`);
    for (const n of ['offline.js', 'old-app-move.js']) adb('push', path.join(APKS, '../../../../../site/js', n), `${dir}/${n}`);
    adb('shell', `chown -R ${own} /data/data/${OLD}/files/content && restorecon -R /data/data/${OLD}/files/content`);
    adb('shell', 'am', 'start', '-W', '-n', `${OLD}/org.foyue.wenchao.MainActivity`); await attach();
  }
  await until(() => has('.mv'), '搬家页', 40000); await sleep(800); shot('m1-旧版搬家页');
  check('旧版说得出要搬几样', /收藏 1 篇、划线 3 处/.test(await textOf('.mv')));

  await press('.mv', '搬到新版');
  await until(async () => /没有找到新版/.test(await textOf('#mv-s2')), '没装新版的提示', 20000);
  check('没装新版就按：说清楚要先装，人还在旧版', front(OLD)); shot('m2-没装新版');

  if (live) {
    await press('.mv', '下载并安装'); await sleep(4000);
    if (!front(OLD)) { shot('m3-系统要求允许'); adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); await sleep(1500); }
    check('头一次会请读者先允许安装', /允许/.test(await textOf('#mv-s1')), await textOf('#mv-s1'));
    adb('shell', 'appops', 'set', OLD, 'REQUEST_INSTALL_PACKAGES', 'allow');
    await press('.mv', '下载并安装');
    await until(() => /packageinstaller/i.test(adb('shell', 'dumpsys activity activities | grep -iE "(topResumed|mResumed)Activity" || true')), '系统安装画面', 90000);
    await sleep(1500); shot('m4-系统安装');
    await tapSystem(/resource-id="[^"]*(ok_button|button1)"|text="(INSTALL|Install|安装)"/, '安装');
    await tapSystem(/resource-id="[^"]*done_button"|text="(DONE|Done|完成)"/, '完成', 90000);
    await sleep(1500);
  } else adb('install', newApk);
  check('新旧两个应用同时在', [OLD, NEW].every((p) => adb('shell', 'pm', 'list', 'packages', p).split('\n').some((l) => l.trim() === 'package:' + p)));

  await back(OLD); await until(() => has('.mv'), '搬家页还在'); shot('m5-装好回到旧版');
  await press('.mv', '搬到新版'); await handed(); shot('m6-新版收到');
  check('新版先问过才动', /收藏 1 篇、划线 3 处/.test(await textOf('#mv-sheet')) && !(await kept())['wc.bookmarks']);
  // 中断一：还没点头就被关掉
  await launch(NEW); await until(() => has('#mv-sheet'), '重开后还在');
  check('还没点头就关掉：重开仍在等', /旧版的东西送到了/.test(await textOf('#mv-sheet')));
  // 中断二：刚点头就被关掉，页面还来不及存盘
  await press('#mv-sheet', '搬进来'); await sleep(300);
  await launch(NEW); await sleep(1500);
  if (/旧版的东西送到了/.test(await textOf('#mv-sheet'))) { console.log('存盘前被关掉，重开后再问一次'); await press('#mv-sheet', '搬进来'); }
  await merged();
  const got = await kept();
  check('收藏、划线、进度、字号、底色都过来了，一样没差', same(got, mine), same(got, mine) ? '' : JSON.stringify(got));
  check('底色是墨夜、字号是 21', (await js(`document.documentElement.dataset.theme`)) === 'night' && (await js(`getComputedStyle(document.documentElement).getPropertyValue('--fs').trim()`)) === '21px');

  console.log('搬之前（旧版）：', JSON.stringify(mine)); console.log('搬之后（新版）：', JSON.stringify(got));
  await js(`(()=>{const b=[...document.querySelectorAll('#mv-sheet button')].find((b)=>b.textContent==='开始阅读');if(b)b.click()})()`);
  await pictures('a2-搬之后新版');
  for (const id of Object.keys(moved)) {
    await js(`void (location.href='/a/${id}/')`); await until(() => has('.art-body p'), '正文'); await sleep(2000);
    const now = await painted(); await showMark(); shot('a3-新版划线-' + id);
    if (now === null) console.log('这颗 WebView 不画划线，旧版在这台手机上也一样'); else check(`${id} 勘误过，划线仍在同一句话上`, now === moved[id], now);
  }
  await js(`localStorage.setItem('wc.progress', ${JSON.stringify(JSON.stringify(mine['wc.progress']))});localStorage.setItem('wc.lastRead', ${JSON.stringify(JSON.stringify(mine['wc.lastRead']))})`);   // 看图时进度走了，拨回来好比对

  // 重复搬
  await back(OLD); const left = await kept(); console.log('搬之后（旧版）：', JSON.stringify(left));
  check('旧版里一样没少', same(left, mine));
  await press('.mv', '以后再说'); await click('#btn-mine'); await until(() => has('#mine-aa'), '我的页'); await js('scrollTo(0,0)'); await sleep(900); shot('a4-搬完后旧版我的');
  await js('void location.reload()'); await sleep(5000);
  if (!(await has('.mv'))) { await until(() => has('.mv-bar .mv-open'), '旧版底部提示'); shot('m7-旧版提示条'); await click('.mv-bar .mv-open'); await sleep(500); }
  await press('.mv', '搬'); await handed(); await press('#mv-sheet', '搬进来');
  await until(async () => /^搬好了/.test((await textOf('#mv-sheet')).trim()), '第二次搬好'); await sleep(900); shot('m8-搬好了');
  check('再搬一次不会变成两份', same(await kept(), mine));
  await js(`document.querySelector('.pick-skip')&&document.querySelector('.pick-skip').click()`);
  await press('#mv-sheet', '去看看收藏'); await until(() => has('#mine-aa'), '我的页'); await sleep(900); shot('m9-新版我的');
  check('「我的」页列出那篇收藏', await js(`/收藏 · 1/.test(document.querySelector('#reader').innerText)`));

  // 点头之后在不同时刻把新版关掉，重开后都要接得上、一样不少（每回都从全新的新版开始）
  for (const ms of [0, 100, 250, 500, 1000, 2500]) {
    adb('shell', 'pm', 'clear', NEW);
    await back(OLD); if (!(await has('.mv'))) { await click('.mv-bar .mv-open'); await sleep(500); }
    await press('.mv', '搬'); await handed(); await press('#mv-sheet', '搬进来'); await sleep(ms);
    await launch(NEW); await sleep(1500);
    const again = /旧版的东西送到了/.test(await textOf('#mv-sheet')); if (again) await press('#mv-sheet', '搬进来');
    await merged();
    check(`点「搬进来」后 ${ms} 毫秒就被关掉，重开后一样不少`, same(await kept(), mine), again ? '重开后又问了一次' : '自己接上了');
  }

  // 划线特别多：分几份搬，中间那份被打断也接得上
  await back(OLD);
  await js(`for(let i=1;i<=60;i++)if(i!==56)localStorage.setItem('wc.hl.zg1-'+String(i).padStart(3,'0'),JSON.stringify(Array.from({length:120},(_,p)=>({p,s:0,e:12,t:'一心念佛求生西方极乐世界'}))))`);
  const many = await kept(); await js('void location.reload()'); await sleep(5000);
  if (!(await has('.mv'))) { await click('.mv-bar .mv-open'); await sleep(500); }
  const total = await js('window.__wcMoveTest.links().then((l)=>l.length)'); console.log('分', total, '份，最长', await js('window.__wcMoveTest.links().then((a)=>Math.max(...a.map((l)=>l.length)))'), '字');
  for (let i = 1; i <= total; i++) {
    if (i > 1) { await back(OLD); await until(() => press('.mv', '继续搬'), '继续搬'); } else await press('.mv', '搬');
    await until(() => front(NEW), '新版到前台', 25000); PKG = NEW; await attach();
    await until(async () => /旧版的东西送到了/.test(await textOf('#mv-sheet')), `第 ${i} 份`); await sleep(500);
    if (i === 2) { shot('m10-第二份'); await launch(NEW); await until(async () => /旧版的东西送到了/.test(await textOf('#mv-sheet')), '第 2 份还在'); }
    await press('#mv-sheet', '搬进来');
    await until(async () => (i < total ? /搬好了一部分/ : /^搬好了收藏|^搬好了划线/).test((await textOf('#mv-sheet')).trim()), `第 ${i} 份搬好`);
  }
  const all = await kept(); const n = Object.keys(all).filter((k) => k.startsWith('wc.hl.')).reduce((s, k) => s + all[k].length, 0);
  check('分几份搬也都到齐', total > 1 && same(all, many), `${total} 份，划线 ${n} 处`);
  await sleep(14000); await launch(NEW); check('都处理完就不再问', !(await has('#mv-sheet')) && (await js('__wcNative.incoming()')) === '[]');

  // 旧版始终没动过；读者日后若自己移除，新版里的也还在（这里替他移除，应用里不劝人这么做）
  await back(OLD); check('搬了这几回，旧版里的一样没少', same(await kept(), many));
  adb('uninstall', OLD);
  await launch(NEW); check('旧版不在了，新版里的也都还在', same(await kept(), many));
  await click('#btn-mine'); await sleep(900); check('「我的」页不再提旧版', !(await has('#mv-from'))); shot('m12-旧版不在之后');
  check('没有崩溃', !/FATAL EXCEPTION/.test(adb('logcat', '-d')));
  if (server) server.kill();
  execFileSync('rm', ['-rf', ...['new.apk', 'new.apk.idsig', 'ca.key', 's.key'].map((f) => path.join(out, f)), ks]);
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

console.log(failed ? `\n${failed} 项没通过` : '\n全部通过');
process.exit(failed ? 1 : 0);
