/* 在模拟器上把应用从头走一遍。用法：node smoke.mjs debug|release|upgrade|old <截图目录>
   debug 全程走一遍；release 试开正式包；upgrade 从线上旧版覆盖安装，看读者的东西还在不在；
   old 在 Android 9（WebView 69）上看新主题、繁体、海报认不认得。
   靠调试包的 WebView 调试口（CDP）读页面、点页面，返回键与断网则走 adb。 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const what = process.argv[2] || 'debug';
const out = process.argv[3] || 'shots';
mkdirSync(out, { recursive: true });
const PKG = 'org.foyue.wenchao';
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
const front = () => /org\.foyue\.wenchao/.test(adb('shell', 'dumpsys activity activities | grep -m1 -i topResumedActivity || true'));

let ws, seq = 0;
const waiting = new Map();
async function attach() {
  if (ws) try { ws.close(); } catch { /* 旧连接 */ }
  const pid = await until(() => adb('shell', `pidof ${PKG} || true`), '应用进程');
  adb('forward', 'tcp:9222', `localabstract:webview_devtools_remote_${pid}`);
  const page = await until(async () => (await (await fetch('http://127.0.0.1:9222/json')).json())
    .find((p) => p.type === 'page'), '调试口');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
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
async function launch() {
  adb('shell', 'am', 'force-stop', PKG);
  adb('shell', 'am', 'start', '-W', '-n', `${PKG}/.MainActivity`);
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
  const cert = throwawayKey();
  // 顺带把交给持钥人的签名包走一遍，只是换上临时钥匙
  const kit = process.env.KIT;
  const env = { ...process.env, KEYSTORE: path.resolve(ks), ALIAS: 't', CERT: cert, SIGN_ARGS: '--ks-pass pass:android' };
  let refused = '';
  try { execFileSync('bash', [path.join(kit, '簽名.sh')], { env: { ...env, CERT: 'dead' }, stdio: 'pipe' }); } catch (e) { refused = String(e.stdout); }
  check('签名脚本会拒绝不是同一把的密钥', /不是當初那把密鑰/.test(refused) && !readdirSync(kit).some((f) => /已簽名/.test(f)));
  console.log(execFileSync('bash', [path.join(kit, '簽名.sh')], { env }).toString());
  const tmp = path.join(kit, readdirSync(kit).find((f) => f.endsWith('已簽名.apk')));
  check('签名包交出了 zip', readdirSync(kit).some((f) => f.endsWith('已簽名.zip')));
  adb('install', tmp);
  adb('logcat', '-c');
  adb('shell', 'am', 'start', '-W', '-n', `${PKG}/.MainActivity`);
  await sleep(9000);
  shot('release-首页');
  // 首次打开先请读者选主题；页面文字要等无障碍树建好才读得到，头一次常常是空的，多看几次
  const seen = await until(() => {
    adb('shell', 'uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true');
    return /增广文钞|嘉言录|海山一灯/.test(adb('shell', 'cat /sdcard/ui.xml || true'));
  }, '首页文字', 60000).catch(() => false);
  check('正式包打开后显示首页', seen);
  check('正式包没有崩溃', !/FATAL EXCEPTION/.test(adb('logcat', '-d')));
  execFileSync('rm', ['-f', tmp, tmp + '.idsig', ks]);
}

// 从线上那一版覆盖安装。旧包与新包都换成同一把临时钥匙，签名关系与正式发布时一样
if (what === 'upgrade') {
  const OLD = path.join(APKS, '../../../../../site/app/wenchao-1.1.5.apk');
  const NEW = `${APKS}/release/app-release-unsigned.apk`;
  throwawayKey();
  const sign = (src, name) => { const f = path.join(out, name);
    execFileSync('apksigner', ['sign', '--ks', ks, '--ks-pass', 'pass:android', '--out', f, src]); return f; };
  const oldApk = sign(OLD, 'old.apk'), newApk = sign(NEW, 'new.apk');

  // 真正的 1.1.5（原密钥）装着时，换了别的钥匙的新包装不上去——这就是为什么非用原密钥不可
  adb('install', OLD);
  let why = '';
  try { execFileSync('adb', ['install', '-r', newApk], { stdio: 'pipe' }); } catch (e) { why = String(e.stderr) + String(e.stdout); }
  check('换了密钥的新包盖不上线上旧版', /UPDATE_INCOMPATIBLE|signatures do not match/.test(why), (why.match(/INSTALL_[A-Z_]+/) || [''])[0]);
  // 搬家备案（万一原密钥找不回）：线上旧版的页面能不能把一大段资料用链接交给另一个应用
  await launch();
  for (const n of [2000, 100000, 300000]) {
    adb('logcat', '-c');
    await js(`void (location.href='sms:10086?body='+'a'.repeat(${n}))`); await sleep(3500);
    console.log(`旧版交出 ${n} 字：`, front() ? '没有离开旧版' : '已交到另一个应用',
      (adb('logcat', '-d').match(/START u0 \{act=android.intent.action.VIEW[^\n]{0,160}|TransactionTooLarge[^\n]{0,80}/) || [''])[0]);
    await launch();
  }
  adb('uninstall', PKG);

  adb('install', oldApk);
  await launch();
  check('旧版是 1.1.5', (await js('__wcNative.appVersion()')) === '1.1.5');
  // 像读者那样用旧版：收藏、划线、调字号、换底色、读到一半
  await js(`void (location.href='/a/zg1-056/')`); await until(() => has('.art-body p'), '正文'); await sleep(1500);
  await click('.mb-bookmark');
  await js(`(()=>{const p=document.querySelector('.art-body p.p-orig'),r=document.createRange(),t=p.firstChild;r.setStart(t,0);r.setEnd(t,Math.min(12,t.nodeValue.length));return window.__wcHighlight(r)})()`);
  await js(`scrollTo(0, document.documentElement.scrollHeight*0.45)`); await sleep(2500);
  await openMine();
  for (let i = 0; i < 4; i++) { await setting('fs', '+'); await sleep(150); }
  await setting('theme', 'night'); await setting('ft', 'song'); await sleep(500);
  // 旧版自己的「检查更新」：会把网站当前的 app.js 等下到覆盖层，与旧页面混在一起。照真的跑一次
  await js(`window.__r=null;window.__wcCall('applyUpdate').then((r)=>{window.__r=r})`);
  const upd = await until(() => js(`window.__r`), '旧版更新', 120000).catch((e) => ({ error: e.message }));
  console.log('旧版「立即更新」的结果：', JSON.stringify(upd));
  await sleep(4000);
  const KEYS = `JSON.stringify(Object.fromEntries(Object.keys(localStorage).filter((k)=>/^wc\\.(bookmarks|hl\\.|progress|fs|theme|fontTrans|lastRead)/.test(k)).sort().map((k)=>[k,localStorage[k]])))`;
  const before = await js(KEYS);
  console.log('旧版里存着：', before);
  check('旧版里确有收藏、划线、进度、字号、底色', ['wc.bookmarks', 'wc.hl.zg1-056', 'wc.progress', 'wc.fs', 'wc.theme'].every((k) => k in JSON.parse(before)));
  shot('u1-旧版');
  adb('shell', 'input', 'keyevent', 'KEYCODE_HOME'); await sleep(6000);   // 存盘要几秒

  adb('install', '-r', newApk);
  await launch();
  check('更新后是新版', (await js('__wcNative.appVersion()')) === (await js('WENCHAO_CONFIG.apkVersion')), await js('__wcNative.appVersion()'));
  await skipPick(); await sleep(800); shot('u2-新版首页');
  const after = await js(KEYS);
  check('收藏、划线、进度、字号、底色都在', after === before, after === before ? '' : after);
  check('底色仍是墨夜', (await js(`document.documentElement.dataset.theme`)) === 'night');
  check('字号仍是 21', (await js(`getComputedStyle(document.documentElement).getPropertyValue('--fs').trim()`)) === '21px');
  check('旧覆盖层已清，用的是包里的脚本', await js(`fetch('/js/app.js').then((r)=>r.text()).then((t)=>t.includes('海山一灯'))`) && await js(`fetch('/js/trad.js').then((r)=>r.ok)`));
  await click('#btn-mine'); await until(() => has('#mine-aa'), '我的页'); await sleep(900); shot('u3-新版我的');
  check('「我的」页列出那篇收藏', await js(`/收藏 · 1/.test(document.querySelector('#reader').innerText)`));
  await js(`void (location.href='/a/zg1-056/')`); await until(() => has('.art-body p'), '正文'); await sleep(2000); shot('u4-新版正文');
  await newThings('u5-');
  execFileSync('rm', ['-f', oldApk, newApk, oldApk + '.idsig', newApk + '.idsig', ks]);
}

if (what === 'old') {
  adb('install', '-r', `${APKS}/debug/app-debug.apk`);
  await launch();
  console.log('WebView：', await js(`(navigator.userAgent.match(/Chrome\\/[\\d.]+/)||[])[0]`));
  shot('o0-选主题'); await skipPick(); await sleep(800); shot('o1-首页');
  await click('#btn-nav'); await sleep(900); shot('o1b-目录'); await launch();
  await newThings('o2-');
}

console.log(failed ? `\n${failed} 项没通过` : '\n全部通过');
process.exit(failed ? 1 : 0);
