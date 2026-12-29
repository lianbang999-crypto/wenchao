/* 样稿截图：在 GitHub 的机器上用 Chrome 打开样稿，把各个画面拍下来，图以 base64 印进日志。只在 claude/ask-design 分支上跑。 */
import { chromium } from 'playwright-core'; import fs from 'fs';
const b = await chromium.launch({ channel: 'chrome' }), U = 'http://localhost:8123/design/ask/index.html', only = process.env.PART || '';
const M = { w: 390, h: 844, s: 2, m: true }, S = { w: 360, h: 740, s: 2, m: true }, W = { w: 1360, h: 860, s: 1.5 }, L = [];
const V = ['home', 'wait', 'found', 'answer', 'source', 'follow', 'old', 'share', 'offline', 'broken', 'none'];
for (const v of V) L.push(['zhu-' + v, v, M]); for (const v of ['home', 'answer', 'source']) L.push(['su-' + v, v, M, { look: 'su' }]);
for (const v of ['home', 'answer', 'follow']) L.push(['pc-' + v, v, W]); L.push(['pc-su-answer', 'answer', W, { look: 'su' }]);
L.push(['night-home', 'home', M, { theme: 'night' }], ['night-answer', 'answer', M, { theme: 'night' }], ['hai-home', 'home', M, { skin: 'hai' }], ['hai-answer', 'answer', M, { skin: 'hai' }], ['big-answer', 'answer', S, { fs: 2 }], ['big-home', 'home', S, { fs: 2 }], ['tr-answer', 'answer', M, { tr: 1 }], ['tr-share', 'share', M, { tr: 1 }], ['tab-answer', 'answer', { w: 820, h: 1100, s: 1.5 }], ['full-answer', 'answer', { ...M, h: 2650 }], ['full-follow2', 'follow', { ...M, h: 1700 }]);
const [i, n] = only ? only.split('/').map(Number) : [1, 1];
for (const [name, v, d, o = {}] of L.filter((_, k) => k % n === i - 1)) {
  const c = await b.newContext({ viewport: { width: d.w, height: d.h }, deviceScaleFactor: d.s, isMobile: !!d.m, hasTouch: !!d.m }), p = await c.newPage();
  p.on('pageerror', (e) => console.log('ERR', name, e.message)); p.on('requestfailed', (r) => console.log('MISS', name, r.url()));
  try {
    await p.goto(U); await p.addStyleTag({ content: '#strip{display:none!important}' }); await p.evaluate((o) => { for (const k in o) if (k !== 'tr') document.documentElement.dataset[k] = o[k]; }, o);
    if (o.tr) { await p.selectOption('#s-tr', '1', { force: true }); await p.waitForTimeout(1200); }
    await p.evaluate((v) => { location.hash = v; }, v); if (v !== 'home') await p.waitForFunction((v) => document.documentElement.dataset.ready === v, v, { timeout: 20000 });
    if (v === 'share') await p.waitForSelector('#share[data-ready]'); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(500);
    const r = await p.evaluate(() => ({ over: document.documentElement.scrollWidth > innerWidth, small: [...document.querySelectorAll('button,a')].filter((e) => { const q = e.getBoundingClientRect(); return q.width && q.height < 44 && !e.closest('#strip') && !e.classList.contains('c'); }).map((e) => e.textContent.slice(0, 8) + Math.round(e.getBoundingClientRect().height)), tiny: [...document.querySelectorAll('#app *')].filter((e) => e.offsetWidth && e.childNodes.length && [...e.childNodes].some((x) => x.nodeType === 3 && x.data.trim()) && parseFloat(getComputedStyle(e).fontSize) < 14).map((e) => e.className) }));
    if (r.over || r.small.length || r.tiny.length) console.log('CHECK', name, JSON.stringify(r));
    const t = (await p.screenshot()).toString('base64'); for (let k = 0; k * 60000 < t.length; k++) console.log('SHOT', name + '#' + k, t.slice(k * 60000, k * 60000 + 60000));
  } catch (e) { console.log('FAIL', name, e.message.split('\n')[0]); } await c.close();
}
if (i === 1) {                                   // 真的点一遍：边写边看、停下、旧问删了再恢复、字号、复制、从出处回来
  const c = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }), p = await c.newPage(), say = (k, v) => console.log('TEST', k, JSON.stringify(v));
  p.on('pageerror', (e) => console.log('ERR live', e.message)); await p.goto(U);
  await p.fill('#text', '念佛时妄念纷飞，应如何对治？'); await p.tap('#send'); await p.waitForTimeout(7300); say('streaming', await p.evaluate(() => ({ top: document.querySelector('#log').scrollTop, pill: !document.querySelector('#pill').hidden, q: document.querySelectorAll('.lq').length })));
  const t = (await p.screenshot()).toString('base64'); for (let k = 0; k * 60000 < t.length; k++) console.log('SHOT', 'live#' + k, t.slice(k * 60000, k * 60000 + 60000));
  await p.waitForSelector('.acts'); await p.tap('[data-j]'); await p.waitForTimeout(900); say('jump', await p.evaluate(() => [Math.round(document.querySelector('.ais').getBoundingClientRect().top), document.querySelector('#title').textContent]));
  await p.tap('.c'); say('source', await p.textContent('#src h4')); await p.tap('#nx'); say('next', await p.textContent('#src h4')); await p.tap('#cx');
  await p.tap('[data-a=bad]'); await p.tap('.why button'); say('toast', await p.textContent('.toast')); await p.tap('[data-a=copy]'); say('copy', await p.textContent('.toast'));
  await p.tap('#b-old'); const n = await p.locator('.or').count(); await p.tap('[data-x="1"]'); const m = await p.locator('.or').count(); await p.tap('.toast button'); say('old', [n, m, await p.locator('.or').count()]); await p.tap('.bo');
  await p.tap('#size'); await p.tap('.pop button:nth-child(3)'); say('fs', await p.evaluate(() => getComputedStyle(document.querySelector('.say p')).fontSize));
  await p.tap('[data-q="出声念好，还是默念好？"]'); await p.waitForTimeout(300); await p.tap('#send'); say('stop', await p.textContent('.qa:last-child .card h3')); await p.tap('#new'); say('new', await p.getAttribute('#app', 'data-state'));
}
await b.close();
