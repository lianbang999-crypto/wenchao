/* 分享：选段 → 底部操作条 → 生成「法布施图」(画法见 poster.js，三款，读者在图下可换) + 二维码 → 长按转发/保存。
   设计要点（专治上次手机/微信里复制·分享全失灵）：
   - 选段用 selectionchange（触屏安全），选中文字即时存档，防点按钮时选区被清空；
   - 操作入口是屏幕底部固定条，不做浮在选区上的小气泡（手机定位易飘出屏外）；
   - 转发卡片靠「长按图片」——微信原生能力，零 Web API，最可靠；
   - 复制 navigator.clipboard 优先、execCommand 兜底；navigator.share 仅在支持时锦上添花。
   依赖：window.qrcode（qrcode.js，本地离线）、window.WENCHAO_CONFIG。 */
(function () {
  'use strict';
  var CFG = window.WENCHAO_CONFIG || {};
  var MAX = CFG.shareMaxChars || 800;
  var V = '20261228-zhu';     // poster.js 的版本：按不可变缓存发出，改了内容就要改这里和 sw.js

  // 卡上由程序补写的字（篇名、书名、标签）随读者当下的简繁；所选正文取自页面，本就是当下所见
  function T(s) {
    var t = window.WenchaoTrad;
    return t && t.isOn && t.isOn() ? t.conv(s) : s;
  }

  var picked = null;     // { parts, id, title, book, pIndex }
  var lastUrl = '', lastText = '';

  /* 海报款式：先出朱砂，读者在图下点一下可换，选过就记住。与网站主题各管各的。
     「朱砂」两字繁简同形，不过繁体转换，免得变成「硃砂」。 */
  var STYLES = [['zhu', '朱砂'], ['yuan', '原版'], ['hai', '海山一灯']], STYLE_KEY = 'wc.poster';
  function getStyle() {
    var v = null;
    try { v = JSON.parse(localStorage.getItem(STYLE_KEY)); } catch (e) {}
    return STYLES.some(function (x) { return x[0] === v; }) ? v : STYLES[0][0];
  }
  var style = getStyle();

  function $(s, r) { return (r || document).querySelector(s); }
  function reader() { return document.getElementById('reader'); }
  function clen(s) { return s.replace(/\s/g, '').length; }   // 字数（忽略空白）

  function curId() {
    var m = location.pathname.match(/^\/a\/([\w-]+)\/?$/);
    if (m) return decodeURIComponent(m[1]);
    m = (location.hash || '').match(/^#\/a\/([\w-]+)/);
    return m ? m[1] : '';
  }
  function curTitle() {
    var h = $('.art-title');
    return h ? h.textContent.trim() : '印光法师文钞';
  }
  function shareUrl(id, p) {
    var base = CFG.shareBase || location.origin;
    base = base.replace(/[#?].*$/, '').replace(/\/+$/, '');
    return base + '/a/' + encodeURIComponent(id) + '/' + (p != null ? '?p=' + p : '');
  }
  /* 把选区拆成「原文」「白话」两份：对照模式下一拖就连着两层，
     混成一段印在卡上，今译便冒充了大师原话。故逐段认清是哪一层再归拢，
     只取看得见的段落，注释角标（上标数字）不带。 */
  function partsOf(range) {
    var body = $('.art-body', reader());
    var got = { orig: [], trans: [] };
    if (!body) return [];
    var ps = body.querySelectorAll('p.p-orig, p.p-trans');
    for (var i = 0; i < ps.length; i++) {
      var p = ps[i];
      if (!range.intersectsNode(p) || !p.getClientRects().length) continue;
      var r = document.createRange();
      r.selectNodeContents(p);
      if (r.compareBoundaryPoints(Range.START_TO_START, range) < 0) r.setStart(range.startContainer, range.startOffset);
      if (r.compareBoundaryPoints(Range.END_TO_END, range) > 0) r.setEnd(range.endContainer, range.endOffset);
      var frag = r.cloneContents();
      frag.querySelectorAll('sup.note-ref').forEach(function (n) { n.remove(); });
      var t = frag.textContent.replace(/\s+/g, ' ').trim();
      if (clen(t)) got[p.classList.contains('p-trans') ? 'trans' : 'orig'].push(t);
    }
    return [{ kind: 'orig', text: got.orig.join('\n') }, { kind: 'trans', text: got.trans.join('\n') }]
      .filter(function (x) { return x.text; });
  }
  function partsLen(parts) { return parts.reduce(function (n, x) { return n + clen(x.text); }, 0); }
  /* 图上放不下时的取舍：先保原文。原文、白话各取整句，收在句末；
     有没放上去的，图上写明「节录」，读者在操作条上也先看到一句。 */
  function clipParts(parts) {
    if (partsLen(parts) <= MAX) return { parts: parts, note: '' };
    var o = parts[0].kind === 'orig' ? parts[0] : null, t = parts[parts.length - 1].kind === 'trans' ? parts[parts.length - 1] : null;
    var out = [], left = MAX;
    if (o) {
      var ot = clen(o.text) > MAX ? cutAtStop(o.text, MAX) : o.text;
      out.push({ kind: 'orig', text: ot });
      left -= clen(ot);
      if (ot !== o.text) return { parts: out, note: t ? '（以上节录原文前段，全文与白话请扫码）' : '（以上节录前段，全文请扫码恭读）' };
    }
    if (left >= 120) out.push({ kind: 'trans', text: cutAtStop(t.text, left) });
    return { parts: out, note: !o ? '（以上节录前段，全文请扫码恭读）' : out.length > 1 ? '（白话为节录，全文请扫码恭读）' : '（白话今译请扫码恭读）' };
  }
  function cutAtStop(s, max) {
    var t = sliceByChars(s, max), k = Math.max(t.lastIndexOf('。'), t.lastIndexOf('！'), t.lastIndexOf('？'), t.lastIndexOf('\n'));
    if (k > t.length * .5) {
      t = t.slice(0, k + 1);
      while (t.length < s.length && '”’」』）》'.indexOf(s.charAt(t.length)) >= 0) t += s.charAt(t.length);
      return t.trim();
    }
    return t + '…';
  }
  // 复制用文字：两层都有时各标其名，只有一层时由落款注明
  function partsText(parts, src) {
    var two = parts.length > 1;
    return parts.map(function (x) { return (two ? T(x.kind === 'trans' ? '【白话今译】' : '【原文】') + '\n' : '') + x.text; }).join('\n\n') +
      (src ? '\n——' + src : '');
  }
  // 选区里第一段在 .art-body 内的序号（深链定位用，与 app.js scrollToPara 同口径）
  function firstPara(range) {
    var ps = $('.art-body', reader()).querySelectorAll('p.p-orig, p.p-trans');
    for (var i = 0; i < ps.length; i++) if (range.intersectsNode(ps[i]) && ps[i].getClientRects().length) return i;
    return null;
  }

  /* ---------- 底部操作条 ---------- */
  var bar, barCount, modal, modalImg;
  function ensureBar() {
    if (bar) return;
    bar = document.createElement('div');
    bar.className = 'share-bar';
    bar.hidden = true;
    // 极简四键：划线 · 复制 · 朗读（从选中处读）· 法布施（分享结缘）
    bar.innerHTML =
      '<span class="sb-count" aria-live="polite"></span>' +
      '<button class="sb-btn sb-mark" type="button">' +
        '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h16"/><path d="m14.3 5.7 4 4L9 19l-4.2.8L5.7 15.6z"/></svg>划线</button>' +
      '<button class="sb-btn sb-copy" type="button">' +
        '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg><span>复制</span></button>' +
      '<button class="sb-btn sb-read" type="button">' +
        '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a4.5 4.5 0 0 1 0 7"/></svg>朗读</button>' +
      '<button class="sb-btn sb-make" type="button">' +
        '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="12" r="2.4"/><circle cx="18" cy="6" r="2.4"/><circle cx="18" cy="18" r="2.4"/><path d="M8.2 10.9 15.8 7.1M8.2 13.1l7.6 3.8"/></svg>法布施</button>' +
      '<span class="sb-sep" aria-hidden="true"></span>' +
      '<button class="sb-x" type="button" aria-label="取消">' +
        '<svg viewBox="0 0 24 24" width="18" height="18" fill="none"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg></button>';
    document.body.appendChild(bar);
    barCount = $('.sb-count', bar);
    $('.sb-make', bar).addEventListener('click', openCard);
    // 划线：把选段存为高亮（app.js 提供）。传入选段时克隆的 Range，避免点按钮时活动选区已被收起
    $('.sb-mark', bar).addEventListener('click', function () {
      if (window.__wcHighlight && picked) window.__wcHighlight(picked.range);
      hideBar();
    });
    // 朗读：从选中处开始读（app.js 提供；起点/清选区/提示均复用其现成逻辑）
    $('.sb-read', bar).addEventListener('click', function () {
      if (window.__wcReadFrom && picked) window.__wcReadFrom(picked.range);
      hideBar();
    });
    // 复制：选段文字 + 出处落款（与法布施卡同口径），供摘抄笔记；轻反馈后自动收条
    $('.sb-copy', bar).addEventListener('click', function () {
      if (!picked) return;
      copyText(partsText(picked.parts, srcOf(picked)), $('span', this));
      // 轻反馈显示完再收：清选区（防指针一动操作条又弹回）并收条
      setTimeout(function () {
        try { window.getSelection().removeAllRanges(); } catch (e) {}
        hideBar();
      }, 1200);
    });
    // 取消：连选区一起清掉，否则选区还在，条会再弹出来
    $('.sb-x', bar).addEventListener('click', function () {
      try { window.getSelection().removeAllRanges(); } catch (e) {}
      clearTimeout(timer); hideBar();
    });
  }
  function showBar() {
    ensureBar();
    // 朗读条在场时上移堆叠其上，两条底部浮层不叠压
    var rb = document.querySelector('.read-bar'), fresh = bar.hidden;
    if (fresh) bar.style.transition = 'none';    // 一出现就在该在的位置，不从别处滑过来——滑过手指底下也会挡住拖选
    bar.style.marginBottom = (rb && !rb.hidden)
      ? (window.innerHeight - rb.getBoundingClientRect().top + 10) + 'px'
      : '';
    bar.hidden = false; keepClear(); syncPicking();
    if (fresh) { bar.getBoundingClientRect(); bar.style.transition = ''; }
  }
  /* 选区把手（或正按着把手的手指）就在操作条的位置时，把条放到它上方去。
     条要是压在手指底下，再拖时选到的就是条上的字而不是正文，选区会乱跳。 */
  function keepClear() {
    var b = bar.getBoundingClientRect(), top = b.top, r = picked && picked.range;
    if (!r) return;
    var spots = [caretRect(r.startContainer, r.startOffset), caretRect(r.endContainer, r.endOffset), hand];
    for (var i = 0; i < 4; i++) {          // 让开一处可能又碰上另一处，多看几遍
      spots.forEach(function (q) {
        if (q && q.bottom + 130 > top && q.top < top + b.height + 24) top = q.top - 100 - b.height;
      });
    }
    if (top < b.top && top > 60) bar.style.marginBottom = (window.innerHeight - top - b.height) + 'px';
  }
  // 正文中某一点在屏幕上的位置
  function caretRect(node, offset) {
    if (node && node.nodeType === 1 && node.closest('.art-body p')) {      // 落在两个字之间的标签处，取前面那个字的末尾
      var before = offset > 0, c = node.childNodes[before ? offset - 1 : 0];
      while (c && c.nodeType === 1) c = before ? c.lastChild : c.firstChild;
      if (c) { node = c; offset = before ? c.length : 0; }
    }
    if (!node) return null;
    var q = null;
    if (node.nodeType === 3) {
      try {
        var r = document.createRange();
        r.setStart(node, offset); r.collapse(true);
        q = r.getClientRects()[0] || null;
      } catch (e) {}
    }
    return q || edgeRect(node, offset);
  }
  // 落在两段之间、出处行上（那里量不到字）：取上一段的下边，没有上一段就取下一段的上边
  function edgeRect(node, offset) {
    var el = node.nodeType === 1 ? node : node.parentElement;
    if (!el || !el.closest('.art-body')) return null;
    var i = node.nodeType === 1 ? offset : [].indexOf.call(el.childNodes, node), k, b;
    for (k = i - 1; k >= 0; k--) {
      b = el.childNodes[k].nodeType === 1 && el.childNodes[k].getBoundingClientRect();
      if (b && b.height) return { left: b.left, top: b.bottom - 20, bottom: b.bottom };
    }
    for (k = i; k < el.childNodes.length; k++) {
      b = el.childNodes[k].nodeType === 1 && el.childNodes[k].getBoundingClientRect();
      if (b && b.height) return { left: b.left, top: b.top, bottom: b.top + 20 };
    }
    return el.matches('.art-body') ? null : el.getBoundingClientRect();     // 出处行（按钮）里面
  }
  // 操作条或分享图开着时，底部的安装横幅先避开（样式见 app.css）
  function syncPicking() {
    var on = (bar && !bar.hidden) || (modal && !modal.hidden), de = document.documentElement;
    if (on) de.dataset.picking = ''; else delete de.dataset.picking;
  }
  function hideBar() {
    if (bar) bar.hidden = true;
    syncPicking();
    lastSelKey = '';
  }

  /* ---------- 选区监听 ---------- */
  var timer, lastSelKey = '';
  function selectionKey(id, pIndex, text) {
    return [
      id,
      pIndex == null ? '' : pIndex,
      clen(text),
      text.replace(/\s+/g, ' ').slice(0, 80),
      text.replace(/\s+/g, ' ').slice(-40),
    ].join('|');
  }
  function scheduleSelectionEval(delay) {
    clearTimeout(timer);
    timer = setTimeout(evalSelection, delay || 220);
  }
  /* 还在拖的时候先把操作条收起，停下来再出现。安卓拖选区把手时网页收不到手指的按下和抬起，
     只看得到选区在变，所以以「选区停了一会儿没再变」当作选好了。 */
  var pressing = false, ends = null, good = null;     // good：最近一次两头都在正文里的选区
  function onSelChange() {
    var sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.rangeCount) {
      regrab(sel);
      var e = [sel.anchorNode, sel.anchorOffset, sel.focusNode, sel.focusOffset];
      if (!ends || e.some(function (x, i) { return x !== ends[i]; })) {
        // 选区清掉（多半是点了条上的按钮）不在此列：那时马上收条，按钮就点空了
        if (bar && !bar.hidden) { bar.hidden = true; lastSelKey = ''; }
        follow(sel, !!ends && e[0] === ends[0] && e[1] === ends[1]);
      }
      ends = e;
      var body = $('.art-body', reader());
      if (body && body.contains(e[0])) {
        document.documentElement.dataset.picking = '';     // 选字期间，底部的安装横幅也让开
        if (body.contains(e[2])) good = anchorOf(sel).concat(e[2], e[3]);
      }
    } else { ends = good = null; dir = 0; setKeep(null); }
    clearTimeout(backTimer);
    scheduleSelectionEval(320);
  }

  /* 安卓：选过好几屏、松手后再按住把手接着拖，那一刻系统会按屏幕坐标重定另一头；另一头早已滚出屏外，
     就被截到屏幕边上，前面选好的几屏凭空丢了。认出这一下，记住原来那一头（keep），取文字时从那里算起，
     丢的那段另外上色。不去改浏览器的选区：一改，把手就收掉，手指再拖也没有反应了。 */
  var keep = null, backTimer;      // { at: [原来那一头], now: [系统改成的那一头] }
  function setKeep(k) {
    if (!k && !keep) return;
    keep = k;
    try {
      if (!window.CSS || !CSS.highlights) return;       // 旧 WebView 没有这个接口：只是不上色，取的文字一样
      if (!k || onBars(k.now[0])) { CSS.highlights.delete('wc-keep'); return; }
      if (!document.getElementById('wc-keep-css')) {
        var st = document.createElement('style'); st.id = 'wc-keep-css';
        st.textContent = '::highlight(wc-keep){background-color:rgba(70,160,220,.38)}';
        document.head.appendChild(st);
      }
      CSS.highlights.set('wc-keep', new Highlight(between(k.at, k.now)));
    } catch (e) {}
  }
  function between(a, b) {
    var r = document.createRange(), q = document.createRange();
    r.setStart(a[0], a[1]); q.setStart(b[0], b[1]);
    var fwd = r.compareBoundaryPoints(Range.START_TO_START, q) <= 0, x = fwd ? a : b, y = fwd ? b : a;
    r.setStart(x[0], x[1]); r.setEnd(y[0], y[1]);
    return r;
  }
  function isAt(p, node, offset) { return p[0] === node && p[1] === offset; }
  function anchorOf(sel) {
    return keep && isAt(keep.now, sel.anchorNode, sel.anchorOffset) ? keep.at : [sel.anchorNode, sel.anchorOffset];
  }
  function regrab(sel) {
    if (keep && isAt(keep.now, sel.anchorNode, sel.anchorOffset)) return;
    setKeep(null);
    if (!ANDROID || pressing || !good || isAt(good, sel.anchorNode, sel.anchorOffset)) return;
    var a = caretRect(good[0], good[1]), f = caretRect(good[2], good[3]);
    if (!a || !f) return;
    var h = window.innerHeight, up = a.bottom < 0, r = sel.getRangeAt(0);
    if (!up && a.top < h) return;                       // 另一头还在屏内，是读者自己另选了一处
    if (up !== isAt([r.startContainer, r.startOffset], sel.anchorNode, sel.anchorOffset)) return;      // 拖的是另一只把手
    var lost = caretRect(sel.anchorNode, sel.anchorOffset), q = caretRect(sel.focusNode, sel.focusOffset);
    if (!q || Math.abs(q.top - f.top) > 150) return;
    if (!onBars(sel.anchorNode)) {      // 截在顶栏、操作条上的，不必再看位置
      if (!lost || Math.abs(q.top - lost.top) < 150) return;
      if (up ? lost.top > topEdge() + 120 : lost.bottom < h - 200) return;
    }
    setKeep({ at: [good[0], good[1]], now: [sel.anchorNode, sel.anchorOffset] });
  }

  /* 安卓：把手拖到屏幕上下缘时，页面自己接着滚，长文才能一口气选下去。
     系统的 WebView 拖到边上只会停住。手指按着总有些微移动，选区就跟着变；
     一会儿没变便当作已松手，停下不滚。电脑和 iPhone 本来就会滚，不用插手。 */
  var ANDROID = /android/i.test(navigator.userAgent), dir = 0, moves = [], lastMove = 0, lastTick = 0, raf = 0, slow = 0,
    hand = null;      // 手指大约按在哪里：页面自己滚过以后，选区那一行已经往上走了，手指还在原处
  function follow(sel, dragging) {
    if (!ANDROID || pressing) return;
    var now = Date.now(), q = caretRect(sel.focusNode, sel.focusOffset);
    lastMove = now;
    hand = dragging ? q || hand : null;
    moves = dragging ? moves.filter(function (t) { return now - t < 4000; }).concat(now) : [];
    var was = dir;
    dir = 0;
    if (moves.length < 2) return;                 // 长按选词也会变一次，连着变才是在拖
    var body = $('.art-body', reader());
    if (!body || !body.contains(sel.focusNode)) { if (onBars(sel.focusNode)) dir = was; return; }
    if (!q) { dir = was; return; }                // 正好在两段之间，量不到位置：照旧
    var all = body.getBoundingClientRect();
    if (q.bottom > window.innerHeight - 90 && all.bottom > window.innerHeight - 40) dir = 1;
    else if (q.top < topEdge() + 45 && all.top < topEdge()) dir = -1;
    if (dir && !raf) { lastTick = performance.now(); raf = requestAnimationFrame(glide); }
  }
  // 正文上方悬着的顶栏、原文/对照/白话切换条占到哪里
  function topEdge() {
    var y = 0;
    [document.getElementById('topbar'), $('.mode-bar', reader())].forEach(function (el) {
      var q = el && el.getBoundingClientRect();
      if (q && q.height && q.top < 80) y = Math.max(y, q.bottom);
    });
    return y;
  }
  function onBars(node) {
    var el = node && (node.nodeType === 1 ? node : node.parentElement);
    return !!(el && el.closest('.share-bar, .mode-bar, #topbar'));
  }
  function glide(t) {
    raf = 0;
    if (!dir) return;
    // 手机吃力时一秒只画得出几帧，选区也变得慢：按实际的快慢放宽「没再变」的时限，每帧也多滚一些
    var still = Date.now() - lastMove, gap = Math.max(0, t - lastTick);
    slow = Math.max(gap, slow * .6);
    if (still > 350 + Math.min(1500, slow * 2.5)) {
      // 手指正停在两节之间的空白或小标题上，那里选不到字：再滚一点，等下一段上来
      var at = still < 1500 && document.elementFromPoint(window.innerWidth / 2, dir > 0 ? window.innerHeight - 40 : 90);
      if (!at || !at.closest('.art-body') || at.closest('.art-body p')) { dir = 0; return; }
    }
    if (gap) window.scrollBy(0, dir * Math.min(90, gap * .42));   // 每秒约十二行
    lastTick = t;
    raf = requestAnimationFrame(glide);
  }
  /* 选区里属于正文的那一段。全选、或拖过了文末／从篇名拖起，头尾会落在正文外，
     截到正文为止即可；整段都不在正文里才算没选。 */
  function rangeInBody(range, body) {
    if (!range || range.collapsed || !body) return null;
    var r = range.cloneRange(), all = document.createRange();
    all.selectNodeContents(body);
    if (r.compareBoundaryPoints(Range.END_TO_START, all) >= 0 || r.compareBoundaryPoints(Range.START_TO_END, all) <= 0) return null;
    if (r.compareBoundaryPoints(Range.START_TO_START, all) < 0) r.setStart(all.startContainer, all.startOffset);
    if (r.compareBoundaryPoints(Range.END_TO_END, all) > 0) r.setEnd(all.endContainer, all.endOffset);
    return r;
  }
  function evalSelection() {
    var id = curId();
    if (!id) { hideBar(); return; }   // 仅在阅读页
    if (pressing) return;             // 鼠标还按着：松开时 pointerup 会再来一次
    if (dir) { scheduleSelectionEval(200); return; }   // 还在边拖边滚
    var sel = window.getSelection();
    var range = null;
    if (sel && !sel.isCollapsed && sel.rangeCount) {
      var from = anchorOf(sel);
      range = sel.getRangeAt(0);
      /* 手指扫过操作条、顶栏，选区的一头会落到条上，等于从这里一直选到全文最后（或最前）。起点没变就是拖出来的，
         退回刚才那一处；系统的「全选」起点也会变，不受影响。 */
      if (good && onBars(sel.focusNode) && isAt(good, from[0], from[1])) {
        range = between(good, [good[2], good[3]]);
        // 画面上的选区也改回来，但安卓上要等手指像是真的松开了：一改，把手就收掉
        clearTimeout(backTimer);
        backTimer = setTimeout(function () {
          if (!good) return;
          var g = good; setKeep(null); ends = g.slice();
          try { sel.setBaseAndExtent(g[0], g[1], g[2], g[3]); } catch (e) {}
        }, ANDROID ? 1500 : 0);
      } else if (keep && from === keep.at) range = between(from, [sel.focusNode, sel.focusOffset]);
    }
    range = rangeInBody(range, $('.art-body', reader()));   // 供「划线」用：点按钮时活动选区可能已收起
    if (!range) { hideBar(); return; }
    var parts = partsOf(range);
    if (!parts.length) { hideBar(); return; }     // 只选到标签、出处行，没有正文
    var n = partsLen(parts);
    var pIndex = firstPara(range);
    var key = selectionKey(id, pIndex, parts.map(function (x) { return x.text; }).join('\n'));
    if (key === lastSelKey && bar && !bar.hidden) return;
    lastSelKey = key;
    var meta = window.__wcShare || {};
    picked = {
      parts: parts, id: id,
      title: meta.title || curTitle(), book: meta.book || '',
      pIndex: pIndex, range: range,
    };
    ensureBar();
    barCount.textContent = n > MAX ? '较长，图上会节录' : '';   // 极简：平时不显，仅放不下时轻提示
    showBar();
  }

  /* 安卓 APP（1.1.1 起）。WebView 里 <a download> 不触发下载、navigator.share 不存在、
     长按图片也没有 Chrome 那个「保存/分享」上下文菜单——三条路全断，
     故 APP 内的保存与分享都下沉到原生（见 NativeBridge 的 saveImage / shareImage）。 */
  function nativeShareOK() {
    try {
      var n = window.__wcNative;
      return !!(n && typeof n.shareImage === 'function' && window.__wcCall);
    } catch (e) { return false; }
  }

  /* ---------- 卡片弹层 ----------
     极简：一行提示 + 图 + 三键（保存图片·复制文字·复制链接）；关闭＝点蒙层或右上角 ✕。
     浏览器里不做「系统分享」键——微信内置浏览器不支持 navigator.share，
     支持处又与长按/保存重复；但 APP 里长按无效，故补一个「分享」键。 */
  function ensureModal() {
    if (modal) return;
    var app = nativeShareOK();
    modal = document.createElement('div');
    modal.className = 'share-modal';
    modal.hidden = true;
    modal.innerHTML =
      '<div class="sm-mask"></div>' +
      '<div class="sm-panel">' +
      '  <button class="sm-close" type="button" aria-label="关闭">' +
      '    <svg viewBox="0 0 24 24" width="18" height="18" fill="none"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg></button>' +
      '  <div class="sm-tip">' + tipText() + '</div>' +
      '  <div class="sm-imgwrap"><img class="sm-img" alt="法布施卡"></div>' +
      '  <div class="sm-styles" role="group" aria-label="海报款式">' +
      STYLES.map(function (x) { return '<button type="button" data-style="' + x[0] + '"' + (x[0] === 'zhu' ? ' data-notrad>朱砂' : '>' + T(x[1])) + '</button>'; }).join('') +
      '</div>' +
      '  <div class="sm-acts">' +
      (app ? '    <button class="sm-share sm-primary" type="button">分享</button>' +
             '    <button class="sm-save" type="button">保存图片</button>'
           : '    <button class="sm-save sm-primary" type="button">保存图片</button>') +
      '    <button class="sm-copy" type="button">复制文字</button>' +
      '    <button class="sm-link" type="button">复制链接</button>' +
      '  </div>' +
      '</div>';
    document.body.appendChild(modal);
    modalImg = $('.sm-img', modal);
    $('.sm-mask', modal).addEventListener('click', closeModal);
    $('.sm-close', modal).addEventListener('click', closeModal);
    $('.sm-styles', modal).addEventListener('click', function (e) {
      var b = e.target.closest('[data-style]');
      if (!b || !lastDraw || b.dataset.style === style) return;
      style = b.dataset.style;
      try { localStorage.setItem(STYLE_KEY, JSON.stringify(style)); } catch (err) {}
      render(true);
    });
    $('.sm-save', modal).addEventListener('click', function () { saveImg(this); });
    var sh = $('.sm-share', modal);
    if (sh) sh.addEventListener('click', function () { shareImgNative(this); });
    $('.sm-copy', modal).addEventListener('click', function () { copyText(lastText, this); });
    $('.sm-link', modal).addEventListener('click', function () { copyText(lastUrl, this); });
  }
  function tipText() { return nativeShareOK() ? '可存入相册，或直接分享给好友' : '长按图片可直接转发'; }
  function closeModal() { if (modal) modal.hidden = true; syncPicking(); }

  // 复制的落款：含原文的标《书名》篇名；全是白话的在书名后注明「白话文」（书名已含「白话」则不重复），
  // 避免今译被误作大师原话。
  function srcOf(p) {
    var onlyTrans = p.parts.length === 1 && p.parts[0].kind === 'trans';
    var book = p.book ? '《' + p.book + '》' : '';
    if (book && onlyTrans && !/白话/.test(p.book)) book += '白话文';
    var src = book + (book && p.title ? '·' : '') + (p.title || '');
    if (!book && onlyTrans) src += '（白话）';
    return T(src);
  }

  async function openCard() {
    if (!picked) return;
    // 选区留着的话，手指一动操作条又会在图下面弹出来，故先收
    try { window.getSelection().removeAllRanges(); } catch (e) {}
    clearTimeout(timer); hideBar();
    await showCard(picked, shareUrl(picked.id, picked.pIndex));
  }

  /* 制作分享图。p：{ parts:[{kind:'orig'|'trans', text}], title 篇名, book 书名 }；url 进二维码。 */
  async function showCard(p, url) {
    var cut = clipParts(p.parts), onlyTrans = p.parts.length === 1 && p.parts[0].kind === 'trans';
    picked = picked || {};
    picked.title = p.title;               // 存图文件名用
    var book = p.book ? '《' + p.book + '》' + (onlyTrans && !/白话/.test(p.book) ? '白话文' : '') : '';
    // 「复制文字」给的是所选全文，不随图节录
    await make(partsText(p.parts, srcOf(p)), url, function (P, skin) {
      return P.card({ parts: cut.parts, title: T(p.title || '印光法师文钞'), book: T(book), note: cut.note, url: lastUrl, skin: skin, T: T });
    });
  }
  // 出图的共同步骤：先开弹层，再把画法、字体、二维码、插画取齐
  var making = 0, lastDraw = null;
  async function make(text, url, draw) {
    ensureModal();
    lastText = text;
    lastUrl = url || (CFG.shareBase || location.origin);
    lastDraw = draw;
    modal.hidden = false; syncPicking();
    await render();
  }
  async function render(swap) {            // swap：换款式时旧图先留着，新图好了再换，不闪
    var my = ++making, tip = $('.sm-tip', modal), text = lastText, draw = lastDraw, skin = style;
    [].forEach.call(modal.querySelectorAll('[data-style]'), function (b) { b.setAttribute('aria-pressed', b.dataset.style === skin); });
    if (!swap) modalImg.removeAttribute('src');
    tip.textContent = '正在做图…';
    try {
      await Promise.all([script('WenchaoPoster', '/js/poster.js?v=' + V), script('qrcode', '/js/qrcode.js')]);
      var P = window.WenchaoPoster;
      if (!P) throw new Error('poster');
      await P.prepare(text + T('扫码恭读全篇进入问文钞出处印光法师白话今译由检索整理以上节录原文前段全与请为回答较长') + '《》（）〔〕—…0123456789AI.', skin);
      if (my !== making || modal.hidden) return;
      modalImg.src = draw(P, skin).toDataURL('image/png');
      tip.textContent = tipText();
    } catch (e) {
      try { console.error('做图失败', e); } catch (x) {}
      if (my === making) tip.textContent = '图没有做成，请联网后再试；也可以先复制文字';
    }
  }

  /* AI 问答卡：问/答分区 + 来源说明 + 出处清单 + 二维码。与选段卡分开，避免把 AI 整理误作文钞原文。
     answer 是带 [n] 角标的原始回答，passages 是检索到的段落，verify 是后端的引用自检结果。
     角标保留为〔n〕并在卡末列出对应篇名；加粗符去掉，小标题/序号/要点留给排版用。 */
  async function showAICard(question, answer, url, passages, verify) {
    ensureModal();
    passages = passages || [];
    question = T(String(question || '').trim());
    var used = {}, warn = !!(verify && verify.cited && !verify.faithful);
    answer = T(String(answer || '').replace(/\*\*/g, '').replace(/\[(\d{1,2})\]/g, function (m, n) {
      if (!passages[n - 1]) return '';
      used[+n] = 1; return '〔' + (+n) + '〕';
    }).replace(/\n{3,}/g, '\n\n').trim());
    var refs = Object.keys(used).map(Number).sort(function (a, b) { return a - b; })
      .map(function (n) { return { n: n, t: T(passages[n - 1].title || '') }; });
    var full = answer, all = refs;
    if (clen(answer) > MAX) {
      answer = cutAtStop(answer, MAX);
      refs = refs.filter(function (x) { return answer.indexOf('〔' + x.n + '〕') >= 0; });
    }
    picked = picked || {}; picked.title = '问文钞';
    await make(T('问：') + question + '\n\n' + full +
      (all.length ? '\n\n' + T('出处') + '\n' + all.map(function (x) { return '〔' + x.n + '〕《' + x.t + '》'; }).join('\n') : '') +
      '\n\n' + T(AI_NOTE) + (warn ? '\n' + T(AI_WARN) : ''), url, function (P, skin) {
      return P.ai({ question: question, blocks: parseAnswerBlocks(answer), refs: refs, note: T(AI_NOTE), warn: warn ? T(AI_WARN) : '',
        cut: answer !== full ? T('（回答较长，以上节录前段）') : '', url: lastUrl, skin: skin, T: T });
    });
  }

  // 暴露给 app.js / ask.js：文钞选段卡(card) 与 AI 问答卡(aiCard)
  window.WenchaoShare = { card: showCard, aiCard: showAICard };

  // 解析回答为结构块：小标题(一、/##) · 序号(1.) · 要点(- ) · 段落，供分享卡分层排版
  function parseAnswerBlocks(answer) {
    var out = [], lines = String(answer || '').split('\n'), m;
    for (var i = 0; i < lines.length; i++) {
      var ln = lines[i].trim();
      if (!ln) continue;
      if ((m = ln.match(/^#{1,4}\s*(.+)$/)) ||
          (m = ln.match(/^((?:[一二三四五六七八九十]+、|（[一二三四五六七八九十]+）)[^\n]{0,40})$/))) {
        out.push({ t: 'h', s: m[1] });
      } else if ((m = ln.match(/^(\d+)[.、)]\s*(.+)$/))) {
        out.push({ t: 'num', n: m[1], s: m[2] });
      } else if ((m = ln.match(/^[-*•●·]\s+(.+)$/))) {
        out.push({ t: 'li', s: m[1] });
      } else {
        out.push({ t: 'p', s: ln });
      }
    }
    return out;
  }

  var AI_NOTE = '回答由 AI 整理，不是大师亲答，请仔细核对《文钞》出处';   // 与问文钞页底的说明同一句
  var AI_WARN = '部分引用请核对原文';                       // 与回答下方的核验提示同一句

  // 画法(poster.js)与二维码库(qrcode.js)按需载入：绝大多数访问不做图。取过就留，离线也能用。
  var _load = {};
  function script(name, src) {
    if (window[name]) return Promise.resolve();
    if (_load[name]) return _load[name];
    _load[name] = new Promise(function (resolve) {
      var s = document.createElement('script');
      s.src = src;
      s.onload = function () { resolve(); };
      s.onerror = function () { _load[name] = null; s.remove(); resolve(); };
      document.head.appendChild(s);
    });
    return _load[name];
  }

  function sliceByChars(s, max) {
    var out = '', c = 0;
    for (var i = 0; i < s.length; i++) {
      out += s[i];
      if (!/\s/.test(s[i])) c++;
      if (c >= max) break;
    }
    return out;
  }

  /* ---------- 复制 / 保存 / 系统分享 ---------- */
  function copyText(text, btn) {
    var ok = function () { flash(btn, '已复制'); };
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(ok, function () { execCopy(text, ok); });
    } else { execCopy(text, ok); }
  }
  function execCopy(text, ok) {
    var ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', '');
    ta.style.position = 'fixed'; ta.style.top = '-1000px'; ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus(); ta.select();
    try { ta.setSelectionRange(0, ta.value.length); } catch (e) {}
    try { document.execCommand('copy'); ok(); } catch (e) {}
    document.body.removeChild(ta);
  }
  function cardName() {
    return '法布施·' + ((picked && picked.title) || '文钞').replace(/[\\/:*?"<>|]/g, '');
  }
  function saveImg(btn) {
    var url = modalImg && modalImg.src; if (!url) return;
    // APP 内交给原生存相册：<a download> 在 WebView 里点了没反应
    if (nativeShareOK()) {
      if (btn) { btn.disabled = true; btn.textContent = '保存中…'; }
      window.__wcCall('saveImage', url, cardName()).then(function (r) {
        // 先把按钮文字复位再 flash——flash 记的是当下的文字，
        // 不复位它 1.3 秒后会把「保存中…」当成原文再写回去
        if (btn) { btn.disabled = false; btn.textContent = '保存图片'; }
        if (r && r.ok) flash(btn, '已存入相册');
        else say((r && r.error) || '保存失败');
      });
      return;
    }
    var a = document.createElement('a');
    a.href = url;
    a.download = cardName() + '.png';
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
  }
  // APP 专用：交给系统分享面板（微信、QQ、相册……）
  function shareImgNative(btn) {
    var url = modalImg && modalImg.src; if (!url || !nativeShareOK()) return;
    if (btn) { btn.disabled = true; btn.textContent = '准备中…'; }
    window.__wcCall('shareImage', url, cardName()).then(function (r) {
      if (btn) { btn.disabled = false; btn.textContent = '分享'; }
      if (!(r && r.ok)) say((r && r.error) || '分享失败');
    });
  }
  /* 出错时给用户一句话。不用 alert：WebView 没装 WebChromeClient 时它是不显示的，
     而这里的失败恰恰只在 APP 内发生——那正是最容易踩空的场合。优先借 app.js 的
     浮条，取不到再退回 alert（浏览器里一定有效）。 */
  function say(msg) {
    if (typeof window.__wcToast === 'function') { window.__wcToast(msg); return; }
    try { alert(msg); } catch (e) { }
  }
  function flash(btn, label) {
    if (!btn) return;
    var o = btn.textContent; btn.disabled = true; btn.textContent = label;
    setTimeout(function () { btn.textContent = o; btn.disabled = false; }, 1300);
  }

  /* ---------- 初始化 ---------- */
  window.__wcSelBarHide = hideBar;   // 供 app.js 在注释卡等弹层打开时收起选段条
  document.addEventListener('selectionchange', onSelChange);
  document.addEventListener('pointerdown', function (e) { pressing = e.pointerType === 'mouse' && !(bar && bar.contains(e.target)); });
  document.addEventListener('pointercancel', function () { pressing = false; });
  document.addEventListener('pointerup', function () { pressing = false; scheduleSelectionEval(90); });
  document.addEventListener('touchend', function () { scheduleSelectionEval(140); }, { passive: true });
  window.addEventListener('popstate', function () { hideBar(); closeModal(); });
  window.addEventListener('hashchange', function () { hideBar(); closeModal(); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { closeModal(); hideBar(); }
  });
})();
