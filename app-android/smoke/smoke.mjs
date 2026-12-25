/* 在模拟器上把应用从头走一遍。用法：node smoke.mjs debug|release <截图目录>
   靠调试包的 WebView 调试口（CDP）读页面、点页面，返回键与断网则走 adb。 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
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
let asked = false;
async function launch() {
  adb('shell', 'am', 'force-stop', PKG);
  adb('shell', 'am', 'start', '-W', '-n', `${PKG}/.MainActivity`);
  await attach();
  await until(() => has('button.vol-card'), '首页目录', 60000);
  await sleep(1200);
  // 首次打开会先问选哪款主题；设置存盘要几秒，紧接着重启时可能再问一次
  if (await has('.pick:not([hidden]) .pick-skip')) {
    if (!asked) { asked = true; await sleep(2500); shot('0-选主题'); }
    await click('.pick-skip'); await sleep(600);
  }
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
  await js(`localStorage.removeItem('wc.theme'); localStorage.setItem('wc.skin','"hai"'); void (location.href='/')`);
  await until(() => js(`document.documentElement.dataset.skin==='hai'`), '海山一灯主题'); await sleep(4000); shot(`5b-海山一灯`);
  check('分享图的画法随包带着', (await js(`fetch('/js/poster.js').then(r=>r.status)`)) === 200);
  await js(`localStorage.removeItem('wc.skin')`);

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
  await sleep(500); shot('9-更新提示');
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
  const src = `${APKS}/release/app-release-unsigned.apk`, tmp = path.join(out, 'release-test.apk');
  const ks = path.join(out, 'throwaway.keystore');      // 当场造一把，用完即弃，与真密钥无关
  execFileSync('keytool', ['-genkeypair', '-keystore', ks, '-storepass', 'android', '-alias', 't',
    '-keyalg', 'RSA', '-keysize', '2048', '-dname', 'CN=smoke test']);
  const cert = execFileSync('keytool', ['-list', '-v', '-keystore', ks, '-storepass', 'android']).toString()
    .match(/SHA256: ([0-9A-F:]+)/)[1].replace(/:/g, '').toLowerCase();
  // 顺带把 正式的签名脚本走一遍
  const sign = path.join(path.dirname(fileURLToPath(import.meta.url)), '../sign.sh');
  const env = { ...process.env, KEYSTORE: ks, KEY_ALIAS: 't', CERT: cert, OUT: tmp, SIGN_ARGS: '--ks-pass pass:android' };
  execFileSync('bash', [sign, src], { env });
  let refused = false;
  try { execFileSync('bash', [sign, src], { env: { ...env, CERT: 'dead', OUT: tmp + '.x' }, stdio: 'pipe' }); } catch { refused = true; }
  check('签名脚本会拒绝不是同一把的密钥', refused);
  adb('install', tmp);
  adb('logcat', '-c');
  adb('shell', 'am', 'start', '-W', '-n', `${PKG}/.MainActivity`);
  await sleep(9000);
  shot('release-首页');
  // 页面文字要等无障碍树建好才读得到，头一次常常是空的，多看几次
  const seen = await until(() => {
    adb('shell', 'uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true');
    return /增广文钞|嘉言录/.test(adb('shell', 'cat /sdcard/ui.xml || true'));
  }, '首页文字', 60000).catch(() => false);
  check('正式包打开后显示首页', seen);
  check('正式包没有崩溃', !/FATAL EXCEPTION/.test(adb('logcat', '-d')));
  execFileSync('rm', ['-f', tmp, tmp + '.idsig', ks]);
}

console.log(failed ? `\n${failed} 项没通过` : '\n全部通过');
process.exit(failed ? 1 : 0);
