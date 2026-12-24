/* ===================================================================
   阅读设置（轻量版）：给不载入 app.js 的静态页用——专题 /t/、分册 /v/、问文钞 /ask/。
   与阅读器同一套偏好（localStorage 的 wc.*）、同一套弹卡样式，在哪里调都算数。
   页内放一枚 <button data-aa> 即可；底色与字号另由各页 <head> 里的小段脚本先行套上，免得闪。
   普通脚本、不用新语法：旧安卓的系统 WebView 也要能跑。
   =================================================================== */
(function () {
  'use strict';
  var V_TRAD = '20261224-1';      // 与 app.js 的 V_TRAD 同步
  var THEMES = { paper: ['', '#f6f1e6'], plain: ['plain', '#e8e7e3'], night: ['night', '#171310'] };
  var de = document.documentElement;
  var dark = matchMedia('(prefers-color-scheme: dark)');

  function get(k, d) {
    try { var v = JSON.parse(localStorage.getItem('wc.' + k)); return v === null || v === undefined ? d : v; } catch (e) { return d; }
  }
  function set(k, v) { try { localStorage.setItem('wc.' + k, JSON.stringify(v)); } catch (e) {} }
  function theme() { return get('theme', window.__wcNative ? 'paper' : 'auto'); }

  function apply() {
    var th = theme(), t = THEMES[th === 'auto' ? (dark.matches ? 'night' : 'paper') : th] || THEMES.paper;
    de.style.setProperty('--fs', get('fs', 17) + 'px');
    de.dataset.theme = t[0];
    var m = document.querySelector('meta[name=theme-color]');
    if (m) m.setAttribute('content', t[1]);
    sync();
  }

  /* ---------- 繁体 ---------- */
  var loading = null;
  function trad(on) {
    set('trad', on); sync();
    if (!on) { if (window.WenchaoTrad) window.WenchaoTrad.off(); return; }
    if (!loading) {
      loading = new Promise(function (ok) {
        var s = document.createElement('script');
        s.src = '/js/trad.js?v=' + V_TRAD;
        s.onload = function () { ok(true); };
        s.onerror = function () { loading = null; ok(false); };
        document.head.appendChild(s);
      });
    }
    loading.then(function (ok) { if (ok && get('trad', false)) window.WenchaoTrad.on(); });
  }

  /* ---------- 设置弹卡 ---------- */
  var sheet = null, lastFocus = null;
  function chip(k, v, label, extra) {
    return '<button class="rb-chip" type="button" data-set="' + k + '" data-v="' + v + '"' + (extra || '') + '>' + label + '</button>';
  }
  function row(name, chips) { return '<div class="rb-set"><span class="rb-set-k">' + name + '</span><span class="rb-chips">' + chips + '</span></div>'; }
  function build() {
    sheet = document.createElement('div');
    sheet.className = 'aa-sheet'; sheet.hidden = true;
    sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-modal', 'true'); sheet.setAttribute('aria-label', '阅读设置');
    sheet.innerHTML = '<div class="aa-mask"></div><div class="aa-panel" tabindex="-1">' +
      row('字号', chip('fs', '-', 'A−', ' aria-label="减小字号"') + '<span class="aa-fs" aria-live="polite"></span>' + chip('fs', '+', 'A＋', ' aria-label="增大字号"')) +
      row('底色', chip('theme', 'auto', '自动', ' aria-label="底色跟随系统"') + chip('theme', 'paper', '纸色') + chip('theme', 'plain', '素白') + chip('theme', 'night', '墨夜')) +
      row('文字', chip('trad', '0', '简体') + chip('trad', '1', '繁体')) + '</div>';
    document.body.appendChild(sheet);
    sheet.querySelector('.aa-mask').onclick = close;
    sheet.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-set]') : null;
      if (!b) return;
      var k = b.dataset.set, v = b.dataset.v;
      if (k === 'fs') { set('fs', Math.max(14, Math.min(30, get('fs', 17) + (v === '+' ? 1 : -1)))); apply(); }
      if (k === 'theme') { set('theme', v); apply(); }
      if (k === 'trad') trad(v === '1');
    });
  }
  function sync() {
    if (!sheet) return;
    var on = { theme: theme(), trad: get('trad', false) ? '1' : '0' };
    sheet.querySelectorAll('[data-set]').forEach(function (b) {
      if (b.dataset.set !== 'fs') b.classList.toggle('on', on[b.dataset.set] === b.dataset.v);
    });
    sheet.querySelector('.aa-fs').textContent = get('fs', 17);
  }
  function open() {
    if (!sheet) build();
    lastFocus = document.activeElement;
    sheet.hidden = false; sync();
    sheet.querySelector('.aa-panel').focus({ preventScroll: true });
  }
  function close() {
    if (!sheet || sheet.hidden) return;
    sheet.hidden = true;
    if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
  }

  document.querySelectorAll('[data-aa]').forEach(function (b) { b.addEventListener('click', open); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
  if (dark.addEventListener) dark.addEventListener('change', function () { if (theme() === 'auto') apply(); });
  // 从阅读器按「返回」回到本页时，页面可能从往返缓存取出，设置要重新对一遍
  window.addEventListener('pageshow', function (e) {
    if (!e.persisted) return;
    apply();
    var t = !!get('trad', false);
    if (t !== !!(window.WenchaoTrad && window.WenchaoTrad.isOn())) trad(t);
  });
  apply();
  if (get('trad', false)) trad(true);
})();
