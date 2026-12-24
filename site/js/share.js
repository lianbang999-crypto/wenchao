/* 分享：选段 → 底部操作条 → 生成「素简阅读卡」(高度自适应) + 二维码 → 长按转发/保存。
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
  var SERIF = '"Noto Serif SC","Songti SC","STSong","Source Han Serif SC",serif';
  var KAI = '"LXGW WenKai GB Screen","Kaiti SC","STKaiti","KaiTi","Noto Serif SC",serif';
  // CJK 避头尾：不可行首 / 不可行尾 字符
  var FORBID_START = '。，、；：！？）」』】》〕…·.,!?;:)]}％%”’';
  var FORBID_END = '（「『【《〔“‘([{';

  // 卡上由程序补写的字（篇名、书名、标签）随读者当下的简繁；所选正文取自页面，本就是当下所见
  function T(s) {
    var t = window.WenchaoTrad;
    return t && t.isOn && t.isOn() ? t.conv(s) : s;
  }

  var picked = null;     // { parts, id, title, book, pIndex }
  var lastUrl = '', lastText = '';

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
  // 超长时按先原文后白话的次序截到 MAX 字
  function clipParts(parts) {
    var left = MAX, out = [];
    for (var i = 0; i < parts.length && left > 0; i++) {
      var n = clen(parts[i].text);
      out.push({ kind: parts[i].kind, text: n > left ? sliceByChars(parts[i].text, left) + '…' : parts[i].text });
      left -= n;
    }
    return out;
  }
  // 复制用文字：两层都有时各标其名，只有一层时由落款注明
  function partsText(parts, src) {
    var two = parts.length > 1;
    return parts.map(function (x) { return (two ? T(x.kind === 'trans' ? '【白话今译】' : '【原文】') + '\n' : '') + x.text; }).join('\n\n') +
      (src ? '\n——' + src : '');
  }
  // 选区起点所在段落在 .art-body 内的序号（深链定位用，与 app.js scrollToPara 同口径）
  function paraIndexOf(node) {
    var body = $('.art-body', reader());
    if (!body || !node) return null;
    var el = node.nodeType === 1 ? node : node.parentElement;
    var p = el && el.closest ? el.closest('p.p-orig, p.p-trans') : null;
    if (!p) return null;
    var ps = body.querySelectorAll('p.p-orig, p.p-trans');
    for (var i = 0; i < ps.length; i++) if (ps[i] === p) return i;
    return null;
  }

  /* ---------- 底部操作条 ---------- */
  var bar, barCount;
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
    $('.sb-x', bar).addEventListener('click', hideBar);
  }
  function showBar() {
    ensureBar();
    // 朗读条在场时上移堆叠其上，两条底部浮层不叠压
    var rb = document.querySelector('.read-bar');
    bar.style.marginBottom = (rb && !rb.hidden)
      ? (window.innerHeight - rb.getBoundingClientRect().top + 10) + 'px'
      : '';
    bar.hidden = false;
  }
  function hideBar() {
    if (bar) bar.hidden = true;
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
  function onSelChange() { scheduleSelectionEval(220); }
  function evalSelection() {
    var id = curId();
    if (!id) { hideBar(); return; }   // 仅在阅读页
    var sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) { hideBar(); return; }
    var text = sel.toString();
    if (!text || !clen(text)) { hideBar(); return; }
    var body = $('.art-body', reader());
    if (!body || !body.contains(sel.anchorNode) || !body.contains(sel.focusNode)) { hideBar(); return; }
    var range = sel.getRangeAt(0).cloneRange();   // 供「划线」用：点按钮时活动选区可能已收起
    var parts = partsOf(range);
    if (!parts.length) { hideBar(); return; }     // 只选到标签、出处行，没有正文
    var n = partsLen(parts);
    var pIndex = paraIndexOf(sel.anchorNode);
    var key = selectionKey(id, pIndex, text);
    if (key === lastSelKey && bar && !bar.hidden) return;
    lastSelKey = key;
    var meta = window.__wcShare || {};
    picked = {
      parts: parts, id: id,
      title: meta.title || curTitle(), book: meta.book || '',
      pIndex: pIndex, range: range,
    };
    ensureBar();
    barCount.textContent = n > MAX ? '仅取前 ' + MAX + ' 字分享' : '';   // 极简：平时不显字数，仅超限时轻提示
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
  var modal, modalImg;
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
      '  <div class="sm-tip">' + (app ? '可存入相册，或直接分享给好友' : '长按图片可直接转发') + '</div>' +
      '  <div class="sm-imgwrap"><img class="sm-img" alt="法布施卡"></div>' +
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
    $('.sm-save', modal).addEventListener('click', function () { saveImg(this); });
    var sh = $('.sm-share', modal);
    if (sh) sh.addEventListener('click', function () { shareImgNative(this); });
    $('.sm-copy', modal).addEventListener('click', function () { copyText(lastText, this); });
    $('.sm-link', modal).addEventListener('click', function () { copyText(lastUrl, this); });
  }
  function closeModal() { if (modal) modal.hidden = true; }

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
    await showCard(picked, shareUrl(picked.id, picked.pIndex));
    hideBar();
  }

  /* 制作分享卡。p：{ parts:[{kind:'orig'|'trans', text}], title 篇名, book 书名 }；url 进二维码。
     选段分享与篇末「分享本篇」共用。 */
  async function showCard(p, url) {
    ensureModal();
    var parts = clipParts(p.parts);
    picked = picked || {};
    picked.title = p.title;               // 存图文件名用
    lastText = partsText(parts, srcOf({ parts: parts, title: p.title, book: p.book }));
    lastUrl = url || (CFG.shareBase || location.origin);
    modal.hidden = false;
    modalImg.removeAttribute('src');
    var all = parts.map(function (x) { return x.text; }).join('') + T('原文白话今译扫码恭读' + p.title + p.book) + '《》——…';
    await Promise.all([needFonts(all), ensureQR()]);
    modalImg.src = drawCard(parts, T(p.title || '印光法师文钞'), p.book ? T('《' + p.book + '》') : '', lastUrl).toDataURL('image/png');
  }

  /* 网络字体是切片按需载入的：页面上没出现过的字，画布直接写会落到系统字体，
     同一张卡上忽宋忽黑。故先按这张卡要用的字把切片取齐；弱网最多等 4 秒，照样出卡。 */
  function needFonts(text) {
    if (!document.fonts || !document.fonts.load) return Promise.resolve();
    var jobs = Promise.all(['400 40px "Noto Serif SC"', '600 40px "Noto Serif SC"', '40px "LXGW WenKai GB Screen"']
      .map(function (f) { return document.fonts.load(f, text).catch(function () {}); }));
    return Promise.race([jobs, new Promise(function (ok) { setTimeout(ok, 4000); })]);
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
    if (clen(answer) > MAX) {
      answer = sliceByChars(answer, MAX) + '…';
      refs = refs.filter(function (x) { return answer.indexOf('〔' + x.n + '〕') >= 0; });
    }
    picked = picked || {}; picked.title = '问文钞';
    lastText = T('问：') + question + '\n\n' + answer +
      (refs.length ? '\n\n' + T('出处') + '\n' + refs.map(function (x) { return '〔' + x.n + '〕《' + x.t + '》'; }).join('\n') : '') +
      '\n\n' + T(AI_NOTE) + (warn ? '\n' + T(AI_WARN) : '');
    lastUrl = url || (CFG.shareBase || location.origin);
    modal.hidden = false;
    modalImg.removeAttribute('src');
    await Promise.all([needFonts(lastText + T('问答文钞本文由 AI 基于《印光法师文钞》检索整理扫码进入「」')), ensureQR()]);
    modalImg.src = drawAICard(question, answer, lastUrl, refs, warn).toDataURL('image/png');
  }

  // 暴露给 app.js / ask.js：文钞选段卡(card) 与 AI 问答卡(aiCard)
  window.WenchaoShare = { card: showCard, aiCard: showAICard };

  /* ---------- 画「法布施卡」：素纸细框 + 原文 / 白话今译分区 + 出处 + 二维码 ----------
     原文用宋体、白话用楷体并各挂小标签，与阅读器里的分层一致，谁是大师原话一眼分明。
     不加品牌抬头、不加印章；署名只到篇名与书名——集中有他人所作的序跋，不一概署大师。 */
  function drawCard(parts, title, book, url) {
    var W = 1080, M = 104, TW = W - M * 2, FI = 40;   // 宽 / 文字边距 / 界栏内框
    var paper = '#f6f1e6', ink = '#322a1e', ink2 = '#6d5f49', line = '#ddd2b8', cin = '#b03a26';
    var tagFS = 28, qrS = 176, gapTag = 34, gapPart = 58;
    var total = partsLen(parts), two = parts.length > 1;
    var big = total <= 90 ? 54 : total <= 220 ? 48 : 42;     // 字少则大，像一页书；字多则收着

    var probe = document.createElement('canvas').getContext('2d');
    var y = 112, items = [];
    parts.forEach(function (p, i) {
      var tr = p.kind === 'trans';
      var fs = tr && two ? Math.max(34, Math.round(big * 0.8)) : big;
      var lh = Math.round(fs * (tr ? 1.82 : 1.9)), pg = Math.round(fs * 0.55);
      probe.font = fs + 'px ' + (tr ? KAI : SERIF);
      var it = { tr: tr, fs: fs, lh: lh, pg: pg, lines: layout(probe, p.text, TW, fs, true), rule: 0 };
      if (i) { it.rule = y + gapPart - 14; y += gapPart * 2 - 20; }
      it.tagY = y + tagFS; y = it.tagY + gapTag;
      it.top = y;
      y += it.lines.length * lh + it.lines.filter(function (l) { return l.newPara; }).length * pg;
      items.push(it);
    });

    // 底部一行：左二维码，右篇名（至多两行）与书名
    var RW = TW - qrS - 44;
    probe.font = '600 36px ' + SERIF;
    var tl = layout(probe, title, RW, 36, false).map(function (l) { return l.t; });
    if (tl.length > 2) tl = [tl[0], ellipsize(probe, tl.slice(1).join(''), RW)];
    var foot = y + 64;
    var H = Math.round(Math.max(foot + qrS + 108, 1180));    // 短句也留足一页的天地
    foot = H - 108 - qrS;
    var DPR = Math.min(window.devicePixelRatio || 1, H > 4200 ? 1.5 : 2);

    var canvas = document.createElement('canvas');
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
    var ctx = canvas.getContext('2d');
    ctx.scale(DPR, DPR);
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = paper; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = line; ctx.lineWidth = 1;               // 极淡单线界栏
    ctx.strokeRect(FI, FI, W - FI * 2, H - FI * 2);

    items.forEach(function (it) {
      if (it.rule) { ctx.strokeStyle = line; ctx.beginPath(); ctx.moveTo(M, it.rule); ctx.lineTo(W - M, it.rule); ctx.stroke(); }
      ctx.textAlign = 'left';
      ctx.fillStyle = it.tr ? ink2 : cin; ctx.font = tagFS + 'px ' + SERIF;
      ctx.fillText(T(it.tr ? '白话今译' : '原文'), M, it.tagY);
      ctx.fillStyle = ink; ctx.font = it.fs + 'px ' + (it.tr ? KAI : SERIF);
      var ly = it.top + it.fs;
      it.lines.forEach(function (l) {
        if (l.newPara) ly += it.pg;
        ctx.fillText(l.t, M + (l.first ? it.fs * 2 : 0), ly);
        ly += it.lh;
      });
    });

    drawQR(ctx, url, M, foot, qrS);
    ctx.textAlign = 'right';
    var by = foot + qrS - 6;
    ctx.fillStyle = ink2; ctx.font = '26px ' + SERIF;
    ctx.fillText(T('扫码恭读原文'), W - M, by); by -= 46;
    if (book) { ctx.font = '29px ' + SERIF; ctx.fillText(ellipsize(ctx, book, RW), W - M, by); by -= 50; }
    ctx.fillStyle = ink; ctx.font = '600 36px ' + SERIF;
    for (var i = tl.length - 1; i >= 0; i--) { ctx.fillText(tl[i], W - M, by); by -= 50; }
    return canvas;
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  // 问/答 方块标签（朱「问」墨「答」）
  function drawTag(ctx, ch, color, x, y, sz, fs) {
    roundRectPath(ctx, x, y, sz, sz, 9);
    ctx.fillStyle = color; ctx.fill();
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.font = fs + 'px ' + SERIF;
    ctx.fillText(ch, x + sz / 2, y + sz / 2 + fs * 0.36);
  }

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
  /* 画「AI 问答卡」：顶部品牌 +「本文由 AI 基于《印光法师文钞》检索整理」一行；问/答分区，
   * 答案保留小标题/序号/要点的层次以便阅读；底部二维码「扫码进入「问文钞」」。 */
  function drawAICard(question, answer, url, refs, warn) {
    var W = 1080, M = 100, TW = W - M * 2, FI = 44;
    var paper = '#f6f1e6', ink = '#322a1e', ink2 = '#6d5f49', line = '#d9cdb2', cin = '#b03a26';
    var brandFS = 56, subFS = 27, bodyFS = 40, tagFS = 30, capFS = 28, qrS = 196;
    var qLH = Math.round(bodyFS * 1.55), aLH = Math.round(bodyFS * 1.85);
    var tagW = 48, tagGap = 22, colX = M + tagW + tagGap, colW = TW - (tagW + tagGap);
    var numIndent = Math.round(bodyFS * 1.7), liIndent = Math.round(bodyFS * 1.05);
    var hGap = Math.round(aLH * 0.45), bGap = Math.round(aLH * 0.12);

    var probe = document.createElement('canvas').getContext('2d');
    probe.font = bodyFS + 'px ' + SERIF;
    var qLines = layout(probe, question, colW, bodyFS, false);

    // 答区结构化预排版（求高）
    var blocks = parseAnswerBlocks(answer), items = [], aH = 0;
    for (var b = 0; b < blocks.length; b++) {
      var blk = blocks[b], gap = b === 0 ? 0 : (blk.t === 'h' ? hGap : bGap);
      var wide = blk.t === 'num' ? colW - numIndent : (blk.t === 'li' ? colW - liIndent : colW);
      probe.font = (blk.t === 'h' ? '500 ' : '') + bodyFS + 'px ' + SERIF;
      var it = { t: blk.t, n: blk.n, lines: layout(probe, blk.s, wide, bodyFS, false), gap: gap };
      aH += gap + it.lines.length * aLH;
      items.push(it);
    }

    var brandY = 96 + brandFS;
    var subY = brandY + 16 + subFS;
    var topDivY = subY + 34;
    var qBaseY = topDivY + 34 + bodyFS;
    var midDivY = qBaseY + (qLines.length - 1) * qLH + 34;
    var aTop = midDivY + 30;
    // 出处清单与说明：图片离了站点就点不开角标，来源须随图带走
    var refFS = 27, refLH = 44, refLines = [];
    probe.font = refFS + 'px ' + SERIF;
    refs.forEach(function (x) { refLines.push(ellipsize(probe, '〔' + x.n + '〕《' + x.t + '》', colW)); });
    var refTop = aTop + aH + 26;
    var refH = refLines.length ? 26 + refLH * (refLines.length + 1) : 0;
    var noteY = refTop + refH + 30 + subFS;
    var botDivY = noteY + (warn ? 42 : 0) + 34;
    var qrY = botDivY + 34;
    var capY = qrY + qrS + 34 + capFS;
    var H = Math.round(capY + 64);

    var DPR = Math.min(window.devicePixelRatio || 1, H > 4200 ? 1.5 : 2);
    var canvas = document.createElement('canvas');
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
    var ctx = canvas.getContext('2d');
    ctx.scale(DPR, DPR);
    ctx.textBaseline = 'alphabetic';

    ctx.fillStyle = paper; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = line; ctx.lineWidth = 1.5;
    ctx.strokeRect(FI, FI, W - FI * 2, H - FI * 2);

    // 顶部：品牌 + 单行来源说明
    ctx.textAlign = 'center'; ctx.fillStyle = cin; ctx.font = '600 ' + brandFS + 'px ' + SERIF;
    ctx.fillText(T('问文钞'), W / 2, brandY);
    ctx.fillStyle = ink2; ctx.font = subFS + 'px ' + SERIF;
    ctx.fillText(T('本文由 AI 基于《印光法师文钞》检索整理'), W / 2, subY);
    ctx.strokeStyle = line; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(W / 2 - 110, topDivY); ctx.lineTo(W / 2 + 110, topDivY); ctx.stroke();

    // 问区
    drawTag(ctx, T('问'), cin, M, qBaseY - bodyFS + 4, tagW, tagFS);
    ctx.textAlign = 'left'; ctx.fillStyle = ink; ctx.font = '500 ' + bodyFS + 'px ' + SERIF;
    for (var i = 0; i < qLines.length; i++) ctx.fillText(qLines[i].t, colX, qBaseY + i * qLH);

    // 中分隔
    ctx.strokeStyle = '#e6dcc5'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(M, midDivY); ctx.lineTo(W - M, midDivY); ctx.stroke();

    // 答区：分层绘制（小标题加粗、序号悬挂缩进、要点缩进）
    drawTag(ctx, '答', ink2, M, aTop + 4, tagW, tagFS);
    ctx.textAlign = 'left';
    var y = aTop;
    for (var k = 0; k < items.length; k++) {
      var c = items[k]; y += c.gap;
      if (c.t === 'h') {
        ctx.fillStyle = ink; ctx.font = '500 ' + bodyFS + 'px ' + SERIF;
        for (var h = 0; h < c.lines.length; h++) { ctx.fillText(c.lines[h].t, colX, y + bodyFS); y += aLH; }
      } else if (c.t === 'num') {
        ctx.fillStyle = cin; ctx.font = '500 ' + bodyFS + 'px ' + SERIF;
        ctx.fillText(c.n + '.', colX, y + bodyFS);
        ctx.fillStyle = ink; ctx.font = bodyFS + 'px ' + SERIF;
        for (var u = 0; u < c.lines.length; u++) { ctx.fillText(c.lines[u].t, colX + numIndent, y + bodyFS); y += aLH; }
      } else if (c.t === 'li') {
        ctx.fillStyle = cin; ctx.font = bodyFS + 'px ' + SERIF;
        ctx.fillText('·', colX + 10, y + bodyFS);
        ctx.fillStyle = ink; ctx.font = bodyFS + 'px ' + SERIF;
        for (var v = 0; v < c.lines.length; v++) { ctx.fillText(c.lines[v].t, colX + liIndent, y + bodyFS); y += aLH; }
      } else {
        ctx.fillStyle = ink; ctx.font = bodyFS + 'px ' + SERIF;
        for (var w = 0; w < c.lines.length; w++) { ctx.fillText(c.lines[w].t, colX, y + bodyFS); y += aLH; }
      }
    }

    if (refLines.length) {
      ctx.strokeStyle = '#e6dcc5'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(colX, refTop); ctx.lineTo(W - M, refTop); ctx.stroke();
      ctx.fillStyle = ink2; ctx.font = refFS + 'px ' + SERIF; ctx.textAlign = 'left';
      ctx.fillText(T('出处'), colX, refTop + 26 + refFS);
      for (var q = 0; q < refLines.length; q++) ctx.fillText(refLines[q], colX, refTop + 26 + refFS + refLH * (q + 1));
    }
    ctx.textAlign = 'center'; ctx.fillStyle = ink2; ctx.font = subFS + 'px ' + SERIF;
    ctx.fillText(T(AI_NOTE), W / 2, noteY);
    if (warn) { ctx.fillStyle = cin; ctx.fillText(T(AI_WARN), W / 2, noteY + 42); }

    // 底分隔 + 二维码 + 说明
    ctx.strokeStyle = line; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(W / 2 - 110, botDivY); ctx.lineTo(W / 2 + 110, botDivY); ctx.stroke();
    drawQR(ctx, url, (W - qrS) / 2, qrY, qrS);
    ctx.textAlign = 'center'; ctx.fillStyle = ink2; ctx.font = capFS + 'px ' + SERIF;
    ctx.fillText(T('扫码进入「问文钞」'), W / 2, capY);
    return canvas;
  }

  // 折行：保留段落（\n）、首行缩进（indent 为真时）、避头尾（行首禁标点、行尾禁开括号）
  function layout(ctx, text, maxW, fs, indent) {
    var out = [], paras = text.split('\n');
    for (var p = 0; p < paras.length; p++) {
      var s = paras[p].trim();
      if (!s) continue;
      var ln = '', lineNo = 0, np = out.length > 0;   // np：非首段，其首行加段距
      for (var i = 0; i < s.length; i++) {
        var ch = s[i];
        var avail = maxW - (indent && lineNo === 0 ? fs * 2 : 0);
        if (ln && ctx.measureText(ln + ch).width > avail) {
          if (FORBID_START.indexOf(ch) >= 0) {
            ln += ch;                                  // 行首禁则：标点悬挂行尾
          } else {
            var last = ln.charAt(ln.length - 1);
            if (FORBID_END.indexOf(last) >= 0 && ln.length > 1) {
              out.push({ t: ln.slice(0, -1), first: lineNo === 0, newPara: lineNo === 0 && np });
              lineNo++; ln = last + ch;                // 行尾禁则：开括号挪到下一行
            } else {
              out.push({ t: ln, first: lineNo === 0, newPara: lineNo === 0 && np });
              lineNo++; ln = ch;
            }
          }
        } else {
          ln += ch;
        }
      }
      if (ln) out.push({ t: ln, first: lineNo === 0, newPara: lineNo === 0 && np });
    }
    return out;
  }

  // 二维码库(qrcode.js ~55KB)按需加载：绝大多数访问不生成分享卡，故首屏不再同步引入，
  // 首次做卡时才注入；失败也照常出卡（drawQR 有 !window.qrcode 兜底），仅少一枚二维码。
  var _qrLoad = null;
  function ensureQR() {
    if (window.qrcode) return Promise.resolve();
    if (_qrLoad) return _qrLoad;
    _qrLoad = new Promise(function (resolve) {
      var s = document.createElement('script');
      s.src = '/js/qrcode.js';
      s.onload = function () { resolve(); };
      s.onerror = function () { _qrLoad = null; resolve(); };
      document.head.appendChild(s);
    });
    return _qrLoad;
  }

  // 二维码（本地 qrcode.js）
  function drawQR(ctx, text, x, y, size) {
    if (!window.qrcode) return;
    var qr = window.qrcode(0, 'M');
    qr.addData(text); qr.make();
    var n = qr.getModuleCount(), quiet = 4, cell = size / (n + quiet * 2);
    ctx.fillStyle = '#fff'; ctx.fillRect(x, y, size, size);
    ctx.fillStyle = '#1a1a1a';
    for (var r = 0; r < n; r++)
      for (var c = 0; c < n; c++)
        if (qr.isDark(r, c))
          ctx.fillRect(Math.round(x + (c + quiet) * cell), Math.round(y + (r + quiet) * cell),
            Math.ceil(cell), Math.ceil(cell));
  }

  function ellipsize(ctx, s, maxW) {
    if (ctx.measureText(s).width <= maxW) return s;
    while (s.length > 1 && ctx.measureText(s + '…').width > maxW) s = s.slice(0, -1);
    return s + '…';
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
  document.addEventListener('pointerup', function () { scheduleSelectionEval(90); });
  document.addEventListener('touchend', function () { scheduleSelectionEval(140); }, { passive: true });
  window.addEventListener('popstate', function () { hideBar(); closeModal(); });
  window.addEventListener('hashchange', function () { hideBar(); closeModal(); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { closeModal(); hideBar(); }
  });
})();
