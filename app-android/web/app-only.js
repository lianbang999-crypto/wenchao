/* 只在安卓 APP 里生效的补充。
   由 scripts/build_app_assets.py 打进安装包并挂到页面末尾，网站上没有这个文件——
   APP 要改的小地方放这里，就不必动 site/ 里网站也在用的代码。
   写法守住 Chrome 61 的下限（见 app-android/README.md「关于旧 WebView」）。 */
(function () {
  'use strict';
  var N = window.__wcNative;
  if (!N) return;
  var C = window.WENCHAO_CONFIG || {};

  /* 状态栏跟着页面底色走：阅读器换底色时会改 theme-color，这里盯着它 */
  var meta = document.querySelector('meta[name=theme-color]');
  function syncBar() {
    try { if (meta && N.setBarColor) N.setBarColor(meta.getAttribute('content') || ''); } catch (e) {}
  }
  if (meta) {
    syncBar();
    new MutationObserver(syncBar).observe(meta, { attributes: true, attributeFilter: ['content'] });
  }

  /* 「我的」页：加隐私政策入口（Google Play 要求应用内也能看到）；
     去掉「下载整册」——经文已全部在安装包里，再下一遍没有意义。 */
  function patchMine() {
    var contact = document.getElementById('mine-contact');
    if (!contact) return;
    var off = document.getElementById('offline-open');
    var row = off && off.closest ? off.closest('.set-row') : null;
    if (row) row.parentNode.removeChild(row);
    if (document.getElementById('mine-privacy')) return;
    var b = document.createElement('button');
    b.className = 'set-line';
    b.id = 'mine-privacy';
    b.innerHTML = '<span class="set-k">隐私政策</span><span class="set-v">提问、朗读等如何处理</span>';
    b.onclick = function () { location.href = '/app-privacy.html'; };
    contact.parentNode.insertBefore(b, contact.nextSibling);
  }

  /* 每条 AI 回答旁加「举报」。Google Play 要求能在应用内举报不当的 AI 内容，
     原有的「需更正」只是个图标，说的也是对错，两者不是一回事。
     走同一个反馈接口，note 里写明是举报，后台一看便知。 */
  function reportOf(bar) {
    var msg = bar.closest('.ai-msg');
    if (!msg) return null;
    var q = msg.previousElementSibling;
    while (q && !q.classList.contains('user')) q = q.previousElementSibling;
    var copy = msg.cloneNode(true);
    var extra = copy.querySelectorAll('.ai-fb, .ai-verify');
    for (var i = 0; i < extra.length; i++) extra[i].parentNode.removeChild(extra[i]);
    return { question: q ? q.textContent.trim() : '（未知）', reply: copy.textContent.trim() };
  }
  function patchAnswers() {
    var bars = document.querySelectorAll('.ai-msg .ai-fb');
    for (var i = 0; i < bars.length; i++) addReport(bars[i]);
  }
  function addReport(bar) {
    if (bar.getAttribute('data-report')) return;
    bar.setAttribute('data-report', '1');
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'ai-fb-btn ai-report';
    b.textContent = '举报';
    b.title = '举报不当内容';
    b.style.cssText = 'width:auto;padding:0 10px;font-size:12.5px';
    b.onclick = function () {
      var r = reportOf(bar);
      if (!r) return;
      b.disabled = true;
      b.textContent = '发送中…';
      fetch(String(C.aiEndpoint || '').replace(/\/$/, '') + '/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ vote: 'down', question: r.question, reply: r.reply, note: '[举报] 来自安卓应用' })
      }).then(function (res) {
        if (!res.ok) throw new Error('report ' + res.status);
        b.textContent = '已举报';
      }).catch(function () {
        b.disabled = false;
        b.textContent = '举报未送出，再试一次';
      });
    };
    bar.appendChild(b);
  }

  function patch() { patchMine(); patchAnswers(); }
  patch();
  var queued = false;
  new MutationObserver(function () {
    if (queued) return;
    queued = true;
    setTimeout(function () { queued = false; patch(); }, 60);
  }).observe(document.body, { childList: true, subtree: true });
})();
