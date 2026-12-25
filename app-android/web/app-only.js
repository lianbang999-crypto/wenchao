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

  /* 从旧版（印祖文钞 1.1.x）搬家：收到的东西怎么读、怎么并在 move-in.js，这里只管画面 */
  var M = window.__wcMoveIn, sheet = null;
  function closeSheet() { if (sheet) { sheet.parentNode.removeChild(sheet); sheet = null; } }
  function openSheet(title, body, buttons) {
    closeSheet();
    sheet = document.createElement('div');
    sheet.id = 'mv-sheet';
    sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-modal', 'true'); sheet.setAttribute('aria-label', title);
    sheet.style.cssText = 'position:fixed;top:0;right:0;bottom:0;left:0;z-index:90;overflow-y:auto;background:var(--paper);color:var(--ink);font-family:var(--serif)';
    sheet.innerHTML = '<div style="max-width:30rem;margin:0 auto;padding:64px 24px 40px;box-sizing:border-box">' +
      '<h2 style="font-size:26px;line-height:1.4;margin:0 0 16px">' + title + '</h2>' + body + '<div class="mv-btns" style="margin-top:28px"></div></div>';
    var p = sheet.querySelectorAll('p');
    for (var i = 0; i < p.length; i++) p[i].style.cssText = 'font-size:18px;line-height:1.8;margin:0 0 12px';
    buttons.forEach(function (b, i) {
      var e = document.createElement('button');
      e.type = 'button'; e.textContent = b[0];
      e.style.cssText = 'display:block;width:100%;min-height:52px;margin:0 0 12px;border-radius:999px;font:19px var(--serif);cursor:pointer;' +
        (i ? 'background:none;color:var(--ink);border:1px solid var(--line)' : 'background:var(--cinnabar);color:#f8f3e8;border:1px solid var(--cinnabar)');
      e.onclick = b[1];
      sheet.querySelector('.mv-btns').appendChild(e);
    });
    document.body.appendChild(sheet);
  }
  function list(c) {
    var t = [];
    if (c.bk) t.push('收藏 ' + (+c.bk) + ' 篇');
    if (c.hl) t.push('划线 ' + (+c.hl) + ' 处');
    return t;
  }
  function askMove() {
    if (!M) return;
    var got = M.pending();
    if (!got.got) return;
    if (!got.parts.length) {
      openSheet('这次没有收完整', '<p>您的东西都还在旧版里，一样没少。请回旧版，再点一次「搬到新版」。</p>', [
        ['回旧版', function () { M.refuse(); closeSheet(); N.openOldApp(); }],
        ['以后再说', function () { M.refuse(); closeSheet(); }]]);
      return;
    }
    var last = got.parts[got.parts.length - 1];
    openSheet('旧版的东西送到了', '<p>' + list(M.count(got.parts)).concat('阅读进度', '字号与底色').join('、') + '。</p>' +
      (last.of > 1 ? '<p>东西较多，分 ' + (+last.of) + ' 份搬，这是第 ' + (+last.n) + ' 份。</p>' : '') +
      '<p>搬进来只会添上，不会盖掉您在新版里已有的收藏和划线。</p>', [
      ['搬进来', function () { M.accept(got.parts); }],
      ['先不要', function () { M.refuse(); closeSheet(); }]]);
  }
  function showMoved(d) {
    var left = d.of - d.n.length;
    if (left > 0) {
      openSheet('搬好了一部分', '<p>已收到 ' + d.n.length + ' 份，还有 ' + left + ' 份。请回旧版点「继续搬」。</p>', [
        ['回旧版', function () { closeSheet(); N.openOldApp(); }], ['以后再说', closeSheet]]);
      return;
    }
    var t = list(d), old = !!N.oldAppVersion();
    openSheet('搬好了', '<p>' + (t.length ? t.join('、') + '，连同阅读进度、字号与底色，都在这里了。' : '阅读进度、字号与底色都在这里了。') + '</p>' +
      (old ? '<p>请到「我的」对一对。旧版（印祖文钞）里的原样没动，请先留着，不要移除。</p>' : ''),
      [['去看看收藏', function () { closeSheet(); var b = document.getElementById('btn-mine'); if (b) b.click(); }]]
        .concat([['开始阅读', closeSheet]]));
  }
  // 旧版要先更新一次才有「搬到新版」，这里把路指清楚
  function howToMove() {
    openSheet('从旧版搬过来', '<p>旧版（印祖文钞）里的收藏、划线、阅读进度都能带过来。</p>' +
      '<p>1. 打开旧版，点右上角「我的」。</p><p>2. 点「检查更新」，再点「立即更新」。</p>' +
      '<p>3. 旧版会出现「搬到新版」，点它就好。</p><p>旧版请先留着，不要移除。</p>', [
      ['打开旧版', function () { closeSheet(); N.openOldApp(); }], ['以后再说', closeSheet]]);
  }
  function patchMove() {
    var contact = document.getElementById('mine-contact'), row = document.getElementById('mv-from');
    if (!M || !contact) return;
    var old = N.oldAppVersion();
    if (row) { if (!old) row.parentNode.removeChild(row); return; }
    if (!/^1\.1/.test(old)) return;
    var b = document.createElement('button');
    b.className = 'set-line'; b.id = 'mv-from';
    b.innerHTML = '<span class="set-k">从旧版搬过来</span><span class="set-v">收藏、划线、阅读进度</span>';
    b.onclick = howToMove;
    contact.parentNode.insertBefore(b, contact);
  }
  window.__wcIncoming = askMove;                          // 应用开着时收到，由原生来叫
  if (window.__wcMoved) showMoved(window.__wcMoved);
  else if (window.__wcMoveFull) openSheet('没有搬完', '<p>手机的存储空间不够了。请先腾出一些空间，再重新打开本应用，会接着搬。旧版里的东西都还在。</p>', [['知道了', closeSheet]]);
  else askMove();
  // 头一次用、手机里又有旧版：等选过主题再说一声，只说一回
  function hintMove() {
    if (!M || sheet || localStorage.getItem('wc.moveHint') || localStorage.getItem('wc.moveDone')) return;
    if (!/^1\.1/.test(N.oldAppVersion())) return;
    if (document.querySelector('.pick:not([hidden])')) { setTimeout(hintMove, 1500); return; }
    try { localStorage.setItem('wc.moveHint', '1'); } catch (e) {}
    howToMove();
  }
  setTimeout(hintMove, 2500);

  function patch() { patchMine(); patchAnswers(); patchPick(); patchMove(); }
  patch();
  var queued = false;
  new MutationObserver(function () {
    if (queued) return;
    queued = true;
    setTimeout(function () { queued = false; patch(); }, 60);
  }).observe(document.body, { childList: true, subtree: true });
})();
