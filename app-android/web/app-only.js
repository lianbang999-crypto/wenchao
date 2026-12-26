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

  /* 「我的」页：加隐私政策入口；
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

  /* 每条 AI 回答旁加「举报」：原有的「需更正」只是个图标，说的是对错，
     不当内容另要有个看得懂的地方说。走同一个反馈接口，note 里写明是举报。 */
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
    b.style.cssText = 'width:auto;padding:0 10px;font-size:12.5px;white-space:nowrap;border-radius:999px';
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
        b.textContent = '未送出，重试';
      });
    };
    bar.appendChild(b);
  }

  /* 每三天自己查一次更新。只在「我的」页手动查的话，多数人不会去点，
     改掉的错处就一直留在手机里。这里只提示，下不下载由读者决定。 */
  var CHECK_KEY = 'wc.appCheckedAt', EVERY = 3 * 864e5;
  function older(a, b) {
    var x = String(a).split('.'), y = String(b).split('.');
    for (var i = 0; i < 3; i++) { var d = (+x[i] || 0) - (+y[i] || 0); if (d) return d < 0; }
    return false;
  }
  function offerUpdate(r) {
    var shell = r.appVersion && r.appUrl && older(N.appVersion(), r.appVersion);
    if (!r.count && !shell) return false;
    if (document.getElementById('wc-update')) return false;
    var bar = document.createElement('div');
    bar.id = 'wc-update';
    bar.className = 'wc-update on';
    bar.setAttribute('role', 'status');
    bar.innerHTML = '<span>' + (shell ? '应用有新版本' : '经文有 ' + (+r.count) + ' 处更新') + '</span>' +
      '<button type="button" class="wu-go">去更新</button>' +
      '<button type="button" class="wu-x" aria-label="稍后">✕</button>';
    document.body.appendChild(bar);
    bar.querySelector('.wu-x').onclick = function () { bar.parentNode.removeChild(bar); };
    bar.querySelector('.wu-go').onclick = function () {
      bar.parentNode.removeChild(bar);
      document.getElementById('btn-mine').click();        // 更新的界面在「我的」页，直接带过去
      setTimeout(function () {
        var b = document.getElementById('chk-update');
        if (b) b.click();
      }, 400);
    };
    return true;
  }
  window.__wcOfferUpdate = offerUpdate;                   // 试跑脚本要用
  function autoCheck() {
    try {
      if (!document.getElementById('btn-mine') || !window.__wcCall || !N.isOnline()) return;
      if (Date.now() - (+localStorage.getItem(CHECK_KEY) || 0) < EVERY) return;
    } catch (e) { return; }
    window.__wcCall('checkUpdate').then(function (r) {
      if (!r || !r.ok) return;                            // 没查成就不记时间，下次打开再查
      try { localStorage.setItem(CHECK_KEY, String(Date.now())); } catch (e) {}
      offerUpdate(r);
    });
  }
  setTimeout(autoCheck, 5000);                            // 等人先看到正文

  /* 首次选主题的那一屏，网站上写「直接进站」，应用里说不通 */
  function patchPick() {
    var b = document.querySelector('.pick-skip');
    if (b && b.textContent === '先不选，直接进站') b.textContent = '先不选，直接阅读';
  }

  function patch() { patchMine(); patchAnswers(); patchPick(); }
  patch();
  var queued = false;
  new MutationObserver(function () {
    if (queued) return;
    queued = true;
    setTimeout(function () { queued = false; patch(); }, 60);
  }).observe(document.body, { childList: true, subtree: true });
})();
