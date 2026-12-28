/* 在模拟器上把应用从头走一遍。用法：node smoke.mjs debug|release|beside|old|long|drag|update|web|poster <截图目录>
   debug 全程走一遍；release 走一遍签名步骤再试开正式包；
   beside 装在线上的 1.1.5 旁边，看两边互不相干，再覆盖安装一次看东西还在不在；
   poster 在手机浏览器里选真的经文，把三款分享图各做一遍，原图存进截图目录；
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
let PKG = NEW, SITE = '';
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
  check('先出朱砂', await js(`document.querySelector('[data-style="zhu"]').getAttribute('aria-pressed')`) === 'true');
  for (const k of ['yuan', 'hai', 'zhu']) check('换款式：' + k, await swap(k));
  await sleep(500); shot(prefix + '海报-换回朱砂');
  await click('.sm-close');
  await openMine(); await setting('trad', '1');
  await until(() => js(`/閱讀|設置|設定/.test(document.body.innerText)`), '转成繁体', 20000);
  await js(`void (location.href='/a/zg1-056/')`); await until(() => has('.art-body p'), '正文'); await sleep(2500); shot(prefix + '繁体');
  check('正文转成繁体', await js(`/[眾生淨佛無為與這還説說]/.test(document.querySelector('.art-body').textContent) && document.documentElement.lang !== ''`));
  await openMine(); await setting('trad', '0'); await setting('skin', 'yuan'); await sleep(1000);
}
// 图下换一款，等新图出来；图真的换了才算数
async function swap(k) {
  const was = await js(`document.querySelector('.sm-img').src.length+document.querySelector('.sm-img').src.slice(-400)`);
  await click(`[data-style="${k}"]`);
  return !!await until(() => js(`(()=>{const i=document.querySelector('.sm-img');return i.src&&i.complete&&i.naturalWidth>300&&i.src.length+i.src.slice(-400)!==${JSON.stringify(was)}&&document.querySelector('[data-style="${k}"]').getAttribute('aria-pressed')==='true'})()`), '换成 ' + k, 40000).catch(() => false);
}
const front = (pkg = PKG) => adb('shell', 'dumpsys activity activities | grep -iE "(topResumed|mResumed)Activity" || true').includes(pkg + '/');

let ws, seq = 0, port = 9222;
const waiting = new Map();
async function attach(socket) {
  if (ws) { try { ws.close(); } catch { /* 旧连接 */ } await sleep(400); }
  // 应用刚回前台、上一条连接刚断时，调试口会先拒一两次
  ws = await until(async () => {
    const pid = adb('shell', `pidof ${PKG} || true`);
    port++;      // 每回换一个口：沿用旧口，会接到上一个应用留着的连接
    adb('forward', `tcp:${port}`, `localabstract:${socket || "webview_devtools_remote_" + pid}`);
    const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((p) => p.type === 'page' && (!SITE || p.url.startsWith(SITE)));
    const w = new WebSocket(page.webSocketDebuggerUrl.replace(/:\d+\//, `:${port}/`));
    await new Promise((ok, no) => { w.onopen = ok; w.onerror = () => no(new Error('接不上')); });
    return w;
  }, PKG + ' 的调试口');
  ws.onmessage = (m) => { const d = JSON.parse(m.data); waiting.get(d.id)?.(d); waiting.delete(d.id); };
}
// userGesture：没有真人点按的跳转，WebView 会当成网页自作主张，按返回时直接略过那一页
function js(expression, ms = 45000) {      // 模拟器刚开机时很慢，给足时间
  return new Promise((ok, no) => {
    const id = ++seq;
    waiting.set(id, (d) => {
      const r = d.result;
      if (!r || r.exceptionDetails) no(new Error(JSON.stringify(d).slice(0, 400)));
      else ok(r.result.value);
    });
    ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true, userGesture: true } }));
    setTimeout(() => { if (waiting.delete(id)) no(new Error('页面没有回应')); }, ms);
  });
}
const has = (sel) => js(`!!document.querySelector(${JSON.stringify(sel)})`);
const click = (sel) => js(`document.querySelector(${JSON.stringify(sel)}).click()`);
// 首页先有一份写死的目录（a.vol-card），脚本跑起来才换成按钮；等到按钮才算真的就绪
async function launch(pkg = PKG) {
  PKG = pkg;
  adb('shell', 'am', 'force-stop', PKG);
  adb('shell', 'am', 'start', '-W', '-n', `${PKG}/org.foyue.wenchao.MainActivity`);
  // 刚启动就接上的调试口，偶尔接到的是还没换成首页的空页面，之后一直没有回应；换一条连接再问
  for (let i = 0; ; i++) {
    await attach();
    try { await until(() => js(`!!document.querySelector('button.vol-card')`, 12000), '首页目录', 25000); break; } catch (e) { if (i > 2) { shot('启动没有回应'); throw e; } }
  }
  await sleep(1200);
}
// 手机浏览器（Chrome）打开网站
async function openWeb() {
  PKG = 'com.android.chrome'; SITE = process.env.WEB_SITE || 'https://wenchao.foyue.org';
  if (/localhost/.test(SITE)) adb('reverse', 'tcp:8123', 'tcp:8123');       // 上线前先用这一份代码试
  adb('shell', `echo 'chrome --disable-fre --no-first-run --no-default-browser-check --remote-allow-origins=*' > /data/local/tmp/chrome-command-line`);
  adb('shell', 'am', 'set-debug-app', '--persistent', PKG);
  adb('shell', 'pm', 'grant', PKG, 'android.permission.POST_NOTIFICATIONS');       // 免得它先弹一张通知说明
  const open = () => adb('shell', 'am', 'start', '-W', '-a', 'android.intent.action.VIEW', '-d', SITE + '/a/sbu-191/', PKG);
  open(); await sleep(12000);
  adb('shell', 'uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true');
  const no = adb('shell', 'cat /sdcard/ui.xml || true').match(/text="No thanks"[^>]*?bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
  if (no) { adb('shell', 'input', 'tap', (+no[1] + +no[3]) >> 1, (+no[2] + +no[4]) >> 1); await sleep(1500); }
  open(); await sleep(8000);                 // 刚装好的 Chrome 头一次常停在自己的首页，再开一次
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
  check('断网', await until(async () => (await js('__wcNative.isOnline()')) === false, '断网', 15000).catch(() => false));   // 模拟器切飞行模式有快有慢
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
  const crash = adb('logcat', '-d').split('\n').filter((l) => /AndroidRuntime/.test(l));
  check('正式包没有崩溃', !crash.some((l) => l.includes('Process: ' + PKG)), crash.slice(0, 6).join(' / '));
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
  const ver = readFileSync(path.join(APKS, '../../../build.gradle'), 'utf8').match(/versionName "([^"]+)/)[1];
  check('新版是 ' + ver, (await js('__wcNative.appVersion()')) === ver, await js('__wcNative.appVersion()'));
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

/* 线上更新：装官网上一版（UPDATE_FROM），像读者那样用过，再到「我的」页检查更新，
   从线上下载、在系统界面里装上，看版本换了没有、东西还在不在。只能在新版上线之后跑。 */
if (what === 'update') {
  const from = process.env.UPDATE_FROM;
  adb('install', '-r', from); adb('logcat', '-c');
  await launch(); await skipPick(); await sleep(600);
  const v0 = await js('__wcNative.appVersion()'); console.log('装的是', v0);
  const mine = await useIt();
  adb('shell', 'appops', 'set', PKG, 'REQUEST_INSTALL_PACKAGES', 'allow');             // 「允许安装未知应用」那一页读者自己点
  await launch(); await click('#btn-mine'); await until(() => has('#chk-update'), '检查更新按钮'); await sleep(900);
  await click('#chk-update');
  await until(() => has('#up-shell'), '应用新版本', 60000); await sleep(800); shot('u1-发现更新');
  console.log('提示：', await js(`document.querySelector('#sheet-body').innerText.replace(/\\s+/g,' ')`));
  await click('#up-shell');
  const tap = async (re, name) => {
    const m = await until(() => { adb('shell', 'uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true');
      return adb('shell', 'cat /sdcard/ui.xml || true').match(re); }, name, 120000);
    adb('shell', 'input', 'tap', (+m[1] + +m[3]) >> 1, (+m[2] + +m[4]) >> 1);
  };
  await tap(/text="(?:Update|Install|更新|安装)"[^>]*?bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/i, '系统安装界面'); 
  await sleep(1500); shot('u2-系统安装');
  const ver = () => (adb('shell', 'dumpsys', 'package', PKG).match(/versionName=(\S+)/) || [])[1];
  await until(() => ver() !== v0, '装上新版', 90000).catch((e) => console.log(e.message));
  check('从线上更新装上了新版', ver() !== v0, `${v0} → ${ver()}`);
  await launch();
  check('收藏、划线、进度、字号、底色都还在', same(await kept(), mine)); shot('u3-更新后');
  await click('#btn-mine'); await until(() => has('#chk-update'), '检查更新按钮'); await sleep(900);
  await click('#chk-update'); await sleep(6000); shot('u4-再查一次');
  check('再查一次，不再提示新版本', !(await has('#up-shell')));
  check('没有崩溃', !adb('logcat', '-d').split('\n').some((l) => /AndroidRuntime/.test(l) && l.includes('Process: ' + PKG)));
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

/* 长文分享：真实长篇里选短句、几百字、几千字、整篇，逐一做图、交给系统分享、存相册。
   LONG_APK 可指定要试的安装包（默认调试包），下同。 */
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
  for (const skin of ['zhu', 'yuan', 'hai']) for (const id of skin === 'zhu' ? ids : ['sbu-145']) {      // 海报款式
    await js(`localStorage.setItem('wc.poster','"${skin}"')`); await go(id);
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

  const log = adb('logcat', '-d'); check('没有崩溃', !/FATAL EXCEPTION|OutOfMemory|Fatal signal/.test(log));
  console.log(log.split('\n').filter((l) => /FATAL|OutOfMemory|TransactionTooLarge|Fatal signal|chromium.*(ERROR|CONSOLE)|JavaBinder.*!!!|wenchao.*(Exception|lowmem|died)/i.test(l)).slice(0, 60).join('\n'));
}

/* 长文拖选：像手指那样长按，按住下方把手一直往下拖，停在屏幕下缘让页面自己滚，过好几屏再松手。
   看选区跟不跟得上、操作条会不会挡在手指底下。LONG_APK 给旧包时只记录，不算没通过。 */
if (what === 'drag' || what === 'web') {
  const rec = process.env.LONG_APK, say = (n, ok, d) => (rec ? console.log(`${ok ? '记录：好' : '记录：坏'}  ${n}：${d}`) : check(n, ok, d));
  if (what === 'web') {            // 手机浏览器（Chrome）打开线上的网站，同样拖一遍；只能在上线之后跑
    await openWeb();
    shot('W-打开'); await attach('chrome_devtools_remote');
    await until(() => has('.art-body p'), '正文', 60000); await sleep(1500);
    console.log('网站：', await js('location.href'), await js(`[...document.scripts].map((x)=>x.src).filter((x)=>/share/.test(x)).join()`));
  } else {
    adb('install', '-r', rec || `${APKS}/debug/app-debug.apk`);
    adb('shell', 'pm', 'clear', PKG); await launch(); await skipPick(); await sleep(600);
  }
  const [W, H] = adb('shell', 'wm size').match(/(\d+)x(\d+)/).slice(1).map(Number), K = await js('devicePixelRatio');
  const TOP = +(await until(() => { adb('shell', 'uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true');
    return adb('shell', 'cat /sdcard/ui.xml || true').match(/class="android.webkit.WebView"[^>]*?bounds="\[\d+,(\d+)\]/); }, '页面在屏幕上的位置', 60000))[1];
  const FAR = what === 'web' ? 1 : 2.5;      // 模拟器里的 Chrome 一秒只画一两帧，要求放低些
  const VH = await js('innerHeight') * K;
  console.log('WebView：', await js(`(navigator.userAgent.match(/Chrome\\/[\\d.]+/)||[])[0]`), '屏', W, H, '页面从', TOP, '高', VH, 'dpr', K);
  const motion = (a, x, y) => adb('shell', 'input', 'touchscreen', 'motionevent', a, Math.round(x), Math.round(y));
  const state = async () => JSON.parse(await js(`(()=>{const s=getSelection(),b=document.querySelector('.share-bar'),on=!!b&&!b.hidden,q=on&&b.getBoundingClientRect(),n=s.focusNode,e=n&&(n.nodeType===1?n:n.parentElement);
    let end=null;if(s.rangeCount&&!s.isCollapsed){const r=s.getRangeAt(0).cloneRange();r.collapse(false);const c=r.getClientRects()[0];end=c?[Math.round(c.right),Math.round(c.bottom)]:null;
      if(!c&&e&&e.closest('.art-body')&&!e.matches('.art-body')){const g=(n.childNodes[s.focusOffset]&&n.childNodes[s.focusOffset].getBoundingClientRect?n.childNodes[s.focusOffset]:e).getBoundingClientRect();end=[Math.round(g.left),Math.round(g.bottom)]}}
    return JSON.stringify({y:Math.round(scrollY),n:s.toString().length+(window.CSS&&CSS.highlights&&CSS.highlights.get('wc-keep')?[...CSS.highlights.get('wc-keep')].reduce((k,x)=>k+x.toString().length,0):0),bar:on?[Math.round(q.top),Math.round(q.bottom)]:0,end,from:(()=>{if(!s.rangeCount)return null;const c=document.createRange();c.setStart(s.anchorNode,s.anchorOffset);const q=c.getClientRects()[0];return q?Math.round(q.top):null})(),in:e?(e.closest('.art-body')?'正文':e.closest('.share-bar')?'操作条':(e.className||e.nodeName)):''})})()`));
  const go = async (id) => { await js(`void (location.href='${SITE}/a/${id}/')`); await sleep(800); await until(() => js(`location.pathname==='/a/${id}/' && !!document.querySelector('.art-body p')`), id); await sleep(1500); await js('getSelection().removeAllRanges();scrollTo(0,0)'); await sleep(700); };
  async function longPress(dy = 0.25) {
    const [x, y] = JSON.parse(await js(`(()=>{const q=document.querySelector('.art-body p.p-orig').getBoundingClientRect();return JSON.stringify([q.left+q.width*.4,q.top+q.height*${dy}])})()`));
    for (let i = 0; ; i++) {      // 模拟器卡住的那一下，长按偶尔没被认出来，再按一次
      adb('shell', 'input', 'swipe', x * K | 0, y * K + TOP | 0, x * K | 0, y * K + TOP | 0, 900 + i * 600); await sleep(1600);
      const z = await state(); if (z.end || i > 2) return z;
    }
  }
  // 按住下方把手，拖到 (tx, ty)，按着不放 hold 秒，途中每隔一会儿记一次
  async function drag(from, ty, hold) {
    const x0 = from.end[0] * K + 22, y0 = from.end[1] * K + TOP + 30, tx = W * .62, rows = [];
    motion('DOWN', x0, y0); await sleep(120);
    for (let i = 1; i <= 14; i++) motion('MOVE', x0 + (tx - x0) * i / 14, y0 + (ty - y0) * i / 14);
    const t = Date.now(); let k = 0;
    while (Date.now() - t < hold * 1000) { rows.push(await state()); motion('MOVE', tx + (k++ % 2 ? 6 : -6), ty + (k % 3)); await sleep(350); }
    return { rows, x: tx, y: ty };
  }
  const line = (r) => r.map((s) => `${s.n}字/滚${s.y}/${s.bar ? '条' + s.bar : '无条'}/${s.in}/头${s.from}`).join('  ');
  const bottom = TOP + VH, clash = (z) => !!(z.bar && z.end && z.end[1] + 40 > z.bar[0] && z.end[1] - 30 < z.bar[1]);
  const lost = (rows) => rows.filter((r, i) => i && r.n < rows[i - 1].n * .8).length;      // 拖着拖着忽然少了一大截
  const jumps = (rows) => rows.filter((r) => r.in !== '正文').length;
  // 先停在操作条的位置来回一阵子
  await go('zg1-177'); let a = await longPress();
  let d = await drag(a, bottom - 50 * K, 6); shot('D-停在条上'); console.log('  停在操作条的位置', line(d.rows));
  motion('UP', d.x, d.y); await sleep(1300); let z = await state();
  say('手指停在操作条的位置：选区不乱跳', !jumps(d.rows), `${d.rows.length} 次里乱跳 ${jumps(d.rows)} 次`);
  say('松手后操作条在，不压着把手', !!z.bar && !clash(z), JSON.stringify(z)); shot('D-松手');
  // 一路往下拖好几屏：先把把手拖到下缘，再按住它贴着下缘慢慢挪（手指按着总在动）
  for (const id of ['zg1-177', 'jy-024']) {
    await go(id); a = await longPress();
    if (process.env.TRACE) await js(`(()=>{const L=window.__L=[],t0=performance.now(),T=()=>Math.round(performance.now()-t0),o=window.scrollBy;window.scrollBy=function(x,y){L.push('滚'+Math.round(y)+'@'+T());return o.call(window,x,y)};
      document.addEventListener('selectionchange',()=>{const s=getSelection(),r=document.createRange();if(!s.focusNode)return L.push('清@'+T());r.setStart(s.focusNode,s.focusOffset);const q=r.getClientRects()[0];L.push('选'+(q?Math.round(q.bottom):'?')+'@'+T())});
      for(const k of ['touchstart','touchend','touchcancel','pointerdown','pointercancel','resize'])addEventListener(k,(e)=>L.push(k+(e.pointerType||'')+'@'+T()),true);
      let n=0;const f=()=>{n++;requestAnimationFrame(f)};f();setInterval(()=>{L.push('帧'+n);n=0},1000)})()`);
    const trace = async (w) => { if (process.env.TRACE) console.log('  过程', w, await js('innerHeight+" "+visualViewport.height+" | "+__L.splice(0).join(" ")')); };
    adb('shell', 'input', 'touchscreen', 'swipe', a.end[0] * K + 22 | 0, a.end[1] * K + TOP + 30 | 0, W * .7 | 0, bottom - 14 | 0, 3500); await sleep(1200); await trace('先拖到下缘');
    const rows = [await state()], z0 = rows[0];
    for (let i = 0; i < 3; i++) {
      const s = await state(); if (!s.end || s.end[1] * K > VH || s.end[1] < 0) break;
      const x0 = Math.min(W - 60, s.end[0] * K + 22), y0 = Math.min(TOP + VH - 12, s.end[1] * K + TOP + 30);
      const p = spawn('adb', ['shell', 'input', 'touchscreen', 'swipe', x0 | 0, y0 | 0, (x0 > W / 2 ? x0 - 330 : x0 + 330) | 0, (bottom - 14) | 0, 9000].map(String));
      const done = new Promise((ok) => p.on('exit', ok)); let on = true; done.then(() => { on = false; });
      while (on) { await sleep(700); rows.push(await state()); if (rows.length === 8) shot(`D-${id}-拖着`); }
      await trace('贴着下缘');
      const y1 = (await state()).y; await sleep(1600); const y2 = (await state()).y;
      say(`${id}：松手后很快停住`, Math.abs(y2 - y1) < 400, `又滚了 ${y2 - y1}`);
    }
    z = await state(); shot(`D-${id}-松手`); console.log(' ', id, line(rows));
    say(`${id}：一路往下拖，能选过好几屏`, z.y > VH / K * FAR && z.n > z0.n * (FAR + .5) && !jumps(rows), `${a.n} → ${z0.n} → ${z.n} 字，滚了 ${(z.y / (VH / K)).toFixed(1)} 屏，乱跳 ${jumps(rows)} 次`);
    say(`${id}：松手再接着拖，前面选的不丢`, !lost(rows), `丢了 ${lost(rows)} 次`);
    say(`${id}：松手后操作条在，不压着把手`, !!z.bar && !clash(z), JSON.stringify(z));
    if (z.bar) {      // 复制出来的字数要和选的对得上（选区里的换行、出处行不算在内，放宽到八成半）
      await js(`(()=>{window.__got='';const c=navigator.clipboard;if(c)c.writeText=(t)=>{window.__got=t;return Promise.resolve()};const x=document.execCommand.bind(document);document.execCommand=(k,...a)=>{if(k==='copy')window.__got=document.activeElement.value||'';return x(k,...a)}})()`);
      await click('.sb-copy'); await sleep(300);
      const got = await js('__got.length'); say(`${id}：复制得到选的全部`, got > z.n * .85, `选了 ${z.n} 字，复制到 ${got} 字`);
    }
  }
  // 短文一路拖过文末；系统的「全选」
  const short = 'sbu-191'; await go(short); a = await longPress();
  await js(`document.querySelector('.art-body').lastElementChild.scrollIntoView({block:'center'})`); await sleep(600);
  await js(`(()=>{const s=getSelection(),n=document.querySelector('.art-source')||document.querySelector('.art-nav');const r=s.getRangeAt(0).cloneRange();r.setEnd(n,n.childNodes.length);s.removeAllRanges();s.addRange(r)})()`); await sleep(1200);
  z = await state(); say('拖过文末：操作条还在', !!z.bar, JSON.stringify(z)); shot('D-过文末');
  await go('zg1-177'); a = await longPress();
  const ui = () => { adb('shell', 'uiautomator dump --windows /sdcard/ui.xml >/dev/null 2>&1 || uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true'); return adb('shell', 'cat /sdcard/ui.xml || true'); };
  const m = ui().match(/text="(?:全选|Select all)"[^>]*?bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
  if (m) { adb('shell', 'input', 'tap', (+m[1] + +m[3]) >> 1, (+m[2] + +m[4]) >> 1); await sleep(1500); } else { console.log('  浮条读不到，改用 Ctrl+A'); await js('document.execCommand("selectAll")'); await sleep(1500); }
  z = await state(); shot('D-全选'); say('系统「全选」：操作条还在', !!z.bar && z.n > 20000, JSON.stringify(z));
  if (z.bar) { const q = JSON.parse(await js(`(()=>{const b=document.querySelector('.sb-make').getBoundingClientRect();return JSON.stringify([b.left+b.width/2,b.top+b.height/2])})()`));
    adb('shell', 'input', 'tap', q[0] * K | 0, q[1] * K + TOP | 0);
    const r = await until(() => js(`(()=>{const i=document.querySelector('.share-modal:not([hidden]) .sm-img');return i&&i.complete&&i.naturalWidth>300?i.naturalWidth+'×'+i.naturalHeight:''})()`), '出图', 30000).catch((e) => e.message);
    await sleep(700); shot('D-全选-图'); say('用手指点「法布施」做得出图', /×/.test(r), r); }
}

/* 分享图：在手机浏览器里打开真的篇目、选真的字、点「法布施」，三款各做一遍；做出的原图存成 P-*.png。 */
if (what === 'poster') {
  await openWeb(); await attach('chrome_devtools_remote');
  await until(() => has('.art-body p'), '正文', 60000);
  const go = async (u) => { await js(`void (location.href='${SITE}${u}')`); await sleep(1500); await until(() => js(`location.pathname==='${u}'&&document.readyState==='complete'`), u); await sleep(1500); };
  const ready = () => until(() => js(`(()=>{const i=document.querySelector('.share-modal:not([hidden]) .sm-img');return !!i&&!!i.src&&i.complete&&i.naturalWidth>300})()`), '出图', 60000);
  const keep = async (name) => { const d = await js(`document.querySelector('.sm-img').src`); writeFileSync(path.join(out, name + '.png'), Buffer.from(d.split(',')[1], 'base64')); };
  // 选第 a 到第 b 段；layer 是 p-orig、p-trans 或两层都选；word 只选这一句
  const pick = (a, b, layer, word) => js(`(()=>{const ps=[...document.querySelectorAll('.art-body .p-orig')],r=document.createRange(),w=${JSON.stringify(word || '')};
    const L=${JSON.stringify(layer)},one=[...document.querySelectorAll('.art-body .p-trans')],from=L==='p-trans'?one:ps,to=L==='p-orig'?ps:one;
    if(w){const p=ps[${a}],k=p.textContent.indexOf(w);if(k<0)return '找不到';const t=document.createTreeWalker(p,4);let n=0,x;while(x=t.nextNode()){const m=x.length;if(k>=n&&k<n+m)r.setStart(x,k-n);if(k+w.length>n&&k+w.length<=n+m){r.setEnd(x,k+w.length-n);break}n+=m}}
    else{r.setStart(from[${a}],0);r.setEnd(to[${b}],to[${b}].childNodes.length)}
    const s=getSelection();s.removeAllRanges();s.addRange(r);return s.toString()})()`);
  const mode = async (m) => { await js(`(()=>{const b=document.querySelector('.mode-bar [data-m="${m}"]');if(b)b.click()})()`); await sleep(900); };
  const make = async (name, a, b, layer, word) => {
    const t = await pick(a, b, layer, word); await until(() => js(`(()=>{const b=document.querySelector('.share-bar');return !!b&&!b.hidden})()`), '操作条', 20000);
    await click('.sb-make'); await ready(); await sleep(400);
    check(name, await js(`document.querySelector('[data-style="zhu"]').getAttribute('aria-pressed')`) === 'true', `${t.length} 字，` + await js(`document.querySelector('.sm-img').naturalWidth+'×'+document.querySelector('.sm-img').naturalHeight`));
    await keep('P-' + name); shot('S-' + name);
  };
  await js(`localStorage.removeItem('wc.poster')`);
  await go('/a/zg1-014/'); await mode('orig');
  await make('朱砂 短句', 11, 11, 'p-orig', '有一分恭敬，则消一分罪业，增一分福慧。');
  for (const k of ['yuan', 'hai']) { check('换成 ' + k, await swap(k)); await keep('P-' + k + ' 短句'); await sleep(1200); shot('S-' + k + ' 短句'); }
  await js('void location.reload()'); await sleep(3000); await until(() => has('.art-body p'), '正文'); await sleep(1200);
  await pick(11, 11, 'p-orig', '有一分恭敬'); await until(() => has('.sb-make'), '操作条'); await sleep(900); await click('.sb-make'); await ready();
  check('记得上次选的款式', await js(`document.querySelector('[data-style="hai"]').getAttribute('aria-pressed')`) === 'true');
  check('换回朱砂', await swap('zhu')); await click('.sm-close');
  await make('朱砂 长文', 1, 5, 'p-orig'); await click('.sm-close');
  await mode('both'); await make('朱砂 长文加白话', 1, 3, 'both'); await click('.sm-close');
  await go('/a/sb1-443/'); await mode('both'); await make('朱砂 原文加白话', 9, 9, 'both'); await click('.sm-close');
  await mode('trans'); await make('朱砂 只选白话', 9, 9, 'p-trans'); await click('.sm-close'); await mode('both');
  await js(`localStorage.setItem('wc.trad','true')`); await go('/a/zg1-014/'); await until(() => js(`/[與為淨]/.test(document.querySelector('.art-body').textContent)`), '转成繁体', 30000); await sleep(800);
  await mode('orig'); await make('朱砂 繁体短句', 11, 11, 'p-orig', '有一分恭敬，則消一分罪業，增一分福慧。'); await click('.sm-close');
  await make('朱砂 繁体长文', 1, 5, 'p-orig'); await click('.sm-close'); await js(`localStorage.setItem('wc.trad','false')`);
  // 问文钞的回答要连线上的服务，这里用一段示例，走页面自己的做图入口
  await go('/ask/'); await js(`WenchaoShare.aiCard('妄想来时怎么办？','妄想生起的时候，只一个不理会，便不会妄上生妄。[1]\\n\\n1. 只要置之不见不闻，他就无机可乘，只得退却而去。[1]\\n2. 念佛知道有妄念，这是念佛的好处。[2]','https://wenchao.foyue.org/ask/',[{title:'复温光熹居士书一'},{title:'复又真师觉三居士书'}],null)`);
  await ready(); await sleep(400); await keep('P-朱砂 问文钞（示例内容）'); shot('S-朱砂 问文钞'); check('问文钞的图', true);
}

console.log(failed ? `\n${failed} 项没通过` : '\n全部通过');
process.exit(failed ? 1 : 0);
