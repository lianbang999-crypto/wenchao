/* 法布施图（分享海报）的画法。只在读者真要做图时才由 share.js 载入。
   两款主题各一款，骨架相同：
   · 所选原文是主角，字号随长短走——一两句直排大字，像书封上的题字；一段以上横排；
   · 白话今译另起一区，标明「白话今译」，用楷体、字小一号，不与原文相混；
   · 书名篇名写全，不省略；所选太长没有全放上时，图上写明「节录」；
   · 末尾一行：书名、网址、二维码。
   原版＝素纸、宋体、朱栏文武边，如翻开的一叶书；海山一灯＝青绿山水在下、文字题在天上，书名用传印长老手书。
   不用佛菩萨像作装饰。图是给人转发、打印的纸，一律用日间的纸色，不随墨夜变暗。 */
(function () {
  'use strict';
  var SERIF = '"Noto Serif SC","Songti SC","STSong","Source Han Serif SC",serif';
  var KAI = '"LXGW WenKai GB Screen","Kaiti SC","STKaiti","KaiTi","Noto Serif SC",serif';
  // CJK 避头尾：不可行首 / 不可行尾 字符
  var FORBID_START = '。，、；：！？）」』】》〕…·.,!?;:)]}％%”’';
  var FORBID_END = '（「『【《〔“‘([{';
  var W = 1080, M = 108, TW = W - M * 2;
  var SITE = 'wenchao.foyue.org';

  var SKINS = {
    yuan: { paper: '#f6f1e6', ink: '#2f281d', ink2: '#5f523d', line: '#cbbd9d', rule: '#d6b592', main: '#b03a26' },
    hai: { paper: '#f6f1e4', ink: '#22302f', ink2: '#465754', line: '#b9c4b2', rule: '#cfd6c4', main: '#1f5f63', sun: '#d5603a', art: true },
  };
  var _img = {};
  function img(src) {                    // 取图：弱网最多等 4 秒，没取到就不画，照样出图
    if (_img[src]) return Promise.resolve(_img[src]);
    return new Promise(function (ok) {
      var im = new Image();
      im.onload = function () { _img[src] = im; ok(im); };
      im.onerror = function () { ok(null); };
      setTimeout(function () { ok(null); }, 4000);
      im.src = src;
    });
  }
  var ART = '/img/skin/hai-card.webp', TIZI = '/img/skin/tizi.svg';
  /* 网络字体按字切片、用到才取：页面上没出现过的字，画布直接写会落到系统字体，
     同一张图上忽宋忽黑。故先按这张图要用的字把切片取齐；弱网最多等 4 秒。 */
  function fonts(text) {
    if (!document.fonts || !document.fonts.load) return Promise.resolve();
    var jobs = Promise.all(['400 40px "Noto Serif SC"', '500 40px "Noto Serif SC"', '700 40px "Noto Serif SC"', '40px "LXGW WenKai GB Screen"']
      .map(function (f) { return document.fonts.load(f, text).catch(function () {}); }));
    return Promise.race([jobs, new Promise(function (ok) { setTimeout(ok, 4000); })]);
  }
  function prepare(text, skin) {
    var jobs = [fonts(text)];
    if (SKINS[skin] && SKINS[skin].art) jobs.push(img(ART), img(TIZI));
    return Promise.all(jobs);
  }

  /* ---------- 小件 ---------- */
  function clen(s) { return s.replace(/\s/g, '').length; }
  function f(w, px, fam) { return w + ' ' + px + 'px ' + (fam || SERIF); }
  function sheet(H, sk) {
    // 固定出 1620 宽：各种手机出的图一样清楚；极长的图缩一点，免得旧手机画布超限变白
    var S = H * W * 2.25 > 15e6 ? Math.sqrt(15e6 / (H * W)) : 1.5;
    var c = document.createElement('canvas');
    c.width = Math.round(W * S); c.height = Math.round(H * S);
    var ctx = c.getContext('2d');
    ctx.scale(c.width / W, c.height / H);
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = sk.paper; ctx.fillRect(0, 0, W, H);
    return { c: c, ctx: ctx, S: c.width / W };
  }
  function hline(ctx, x1, x2, y, col, w) {
    ctx.strokeStyle = col; ctx.lineWidth = w || 1.5;
    ctx.beginPath(); ctx.moveTo(x1, y); ctx.lineTo(x2, y); ctx.stroke();
  }
  function spaced(ctx, s, x, y, gap) {   // 逐字加字距；返回末端 x
    for (var i = 0; i < s.length; i++) { ctx.fillText(s[i], x, y); x += ctx.measureText(s[i]).width + gap; }
    return x - gap;
  }
  function spacedW(ctx, s, gap) { return ctx.measureText(s).width + gap * (s.length - 1); }
  // 线装书的文武边：外粗内细
  function frame(ctx, H, sk) {
    ctx.strokeStyle = sk.main; ctx.lineWidth = 5; ctx.strokeRect(38, 38, W - 76, H - 76);
    ctx.lineWidth = 1.5; ctx.strokeRect(50, 50, W - 100, H - 100);
  }
  function seal(ctx, x, y, sz, T, sk) {
    ctx.fillStyle = '#b03a26'; ctx.fillRect(x, y, sz, sz);
    ctx.strokeStyle = 'rgba(246,241,230,.55)'; ctx.lineWidth = Math.max(1, sz / 40);
    ctx.strokeRect(x + sz * .07, y + sz * .07, sz * .86, sz * .86);
    ctx.fillStyle = '#f9f3e6'; ctx.textAlign = 'center'; ctx.font = f(600, sz * .36);
    var t = T('文钞');
    ctx.fillText(t[0], x + sz / 2, y + sz * .45); ctx.fillText(t[1], x + sz / 2, y + sz * .82);
    ctx.textAlign = 'left';
  }
  // 传印长老手书「印光法師文鈔」：原件是竖写的一条，按字切开横着排
  var TZ = [0, 690, 1409, 1964, 2651, 3243, 3952];
  function tizi(ctx, x, y, h) {
    var im = _img[TIZI]; if (!im) return 0;
    var k = h / 700, w = 860 * k * .86, r = im.naturalHeight / 3952;
    for (var i = 0; i < 6; i++) {
      var g = TZ[i + 1] - TZ[i];
      ctx.drawImage(im, 0, TZ[i] * r, im.naturalWidth, g * r, x + i * w - 860 * k * .07, y + (h - g * k) / 2, 860 * k, g * k);
    }
    return w * 6;
  }
  // 二维码：每格取整数个像素，边缘才利落；留足四格空白
  function drawQR(ctx, S, text, x, y, size, sk) {
    if (!window.qrcode) return;
    var qr = window.qrcode(0, 'M');
    qr.addData(text); qr.make();
    var n = qr.getModuleCount(), cell = Math.floor(size * S / n), off = Math.round((size * S - cell * n) / 2);
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = sk.ink;
    var X = Math.round(x * S) + off, Y = Math.round(y * S) + off;
    for (var r = 0; r < n; r++) for (var c = 0; c < n; c++)
      if (qr.isDark(r, c)) ctx.fillRect(X + c * cell, Y + r * cell, cell, cell);
    ctx.restore();
  }

  /* ---------- 横排折行：保留段落、避头尾；indent 为真时每段首行缩进二字 ---------- */
  function layout(ctx, text, maxW, fs, indent) {
    var out = [], paras = text.split('\n');
    for (var p = 0; p < paras.length; p++) {
      var s = paras[p].trim();
      if (!s) continue;
      var ln = '', no = 0, np = out.length > 0;
      var push = function (t) { out.push({ t: t, first: indent && no === 0, newPara: no === 0 && np }); no++; };
      for (var i = 0; i < s.length; i++) {
        var ch = s[i], avail = maxW + 1 - (indent && no === 0 ? fs * 2 : 0);
        if (ln && ctx.measureText(ln + ch).width > avail) {
          if (FORBID_START.indexOf(ch) >= 0) ln += ch;           // 行首禁则：标点悬在行尾
          else {
            var last = ln.charAt(ln.length - 1);
            if (FORBID_END.indexOf(last) >= 0 && ln.length > 1) { push(ln.slice(0, -1)); ln = last + ch; }
            else { push(ln); ln = ch; }
          }
        } else ln += ch;
      }
      if (ln) push(ln);
      // 段末只剩一两个字最难看：从上一行匀一个下来
      var L = out.length;
      if (no > 1 && out[L - 1].t.replace(/[^\u3400-\u9fffA-Za-z0-9]/g, '').length <= 1) {
        var a = out[L - 2], k = a.t.length - 1;
        while (k > 4 && (FORBID_START.indexOf(a.t[k]) >= 0 || FORBID_END.indexOf(a.t[k - 1]) >= 0)) k--;
        if (k > 4) { out[L - 1].t = a.t.slice(k) + out[L - 1].t; a.t = a.t.slice(0, k); }
      }
    }
    return out;
  }

  /* ---------- 直排 ---------- */
  var SOFT = '，。、；：！？', TURN = '《》〈〉「」『』（）—…〔〕【】·';
  var VQ = { '“': '『', '”': '』', '‘': '「', '’': '」' };
  function adv(ch) { return SOFT.indexOf(ch) >= 0 ? .62 : 1; }
  function vlen(s) { var n = 0; for (var i = 0; i < s.length; i++) n += adv(s[i]); return n; }
  function vtext(ctx, s, cx, top, fs, sp) {     // cx 是这一行的中线；sp 是每字占高（倍数）
    var y = top;
    for (var i = 0; i < s.length; i++) {
      var ch = VQ[s[i]] || s[i], a = adv(ch) * fs * sp;
      if (TURN.indexOf(ch) >= 0) {
        ctx.save(); ctx.translate(cx, y + a / 2); ctx.rotate(Math.PI / 2);
        ctx.textAlign = 'center'; ctx.fillText(ch, 0, fs * .36); ctx.restore();
      } else if (SOFT.indexOf(ch) >= 0) {
        // 横排字体里标点偏在字格左下，直排应落在右上：量出墨迹实际位置再挪
        ctx.textAlign = 'left';
        var m = ctx.measureText(ch), l = m.actualBoundingBoxLeft, r = m.actualBoundingBoxRight, up = m.actualBoundingBoxAscent, dn = m.actualBoundingBoxDescent;
        if (r === undefined) ctx.fillText(ch, cx + fs * .1, y + fs * .3);
        else if ('，。、'.indexOf(ch) >= 0) ctx.fillText(ch, cx + fs * .44 - r, y + up + fs * .02);
        else ctx.fillText(ch, cx - (r - l) / 2, y + a / 2 + (up - dn) / 2);
      } else { ctx.textAlign = 'center'; ctx.fillText(ch, cx, y + fs * (.86 + (sp - 1) / 2)); }
      y += a;
    }
    ctx.textAlign = 'left';
    return y;
  }
  /* 短句直排：尽量一个句读一行，字取能放下的最大号。放不下、或夹着西文数字的，返回 null 改横排。 */
  function planV(text, availW, availH) {
    if (/\n|[A-Za-z0-9]/.test(text) || clen(text) > 48) return null;
    var cl = text.match(/[^，。；！？、：]+[，。；！？、：]*[”’」』）》]*|[，。；！？、：”’」』）》]+/g) || [text];
    for (var fs = 104; fs >= 58; fs -= 2) {
      var pitch = fs * 1.72, sp = 1.14, maxC = Math.floor((availW + pitch - fs) / pitch), maxR = availH / (fs * sp);
      for (var R = 4; R <= Math.min(12.7, maxR); R += .5) {
        var cols = [], cur = '';
        for (var i = 0; i < cl.length; i++) {
          if (vlen(cl[i]) > R + .62) { cols = null; break; }
          if (cur && vlen(cur + cl[i]) > R + .62) { cols.push(cur); cur = ''; }
          cur += cl[i];
        }
        if (!cols) continue;
        cols.push(cur);
        if (cols.length <= Math.min(maxC, 6) && (cols.length > 1 || cl.length === 1))
          return { fs: fs, pitch: pitch, sp: sp, cols: cols, h: Math.max.apply(0, cols.map(vlen)) * fs * sp, w: (cols.length - 1) * pitch + fs };
      }
    }
    return null;
  }

  /* ---------- 页脚：书名 · 网址 · 二维码 ---------- */
  var FOOT = 200;
  function foot(ctx, S, y, url, sk, T, cap) {
    drawQR(ctx, S, url, W - M - FOOT, y, FOOT, sk);
    if (sk.art) {
      if (!tizi(ctx, M, y + 4, 74)) { ctx.fillStyle = sk.ink; ctx.font = f(700, 52); ctx.fillText(T('印光法师文钞'), M, y + 58); }
    } else {
      seal(ctx, M, y + 4, 74, T, sk);
      ctx.fillStyle = sk.ink; ctx.font = f(700, 52); spaced(ctx, T('印光法师文钞'), M + 96, y + 60, 4);
    }
    ctx.fillStyle = sk.ink2; ctx.font = f(500, 32); spaced(ctx, T(cap), M, y + 136, 2);
    ctx.fillStyle = sk.main; ctx.font = f(500, 34); ctx.fillText(SITE, M, y + 188);
  }
  // 山水落在页脚之上，左右出血
  function scenery(ctx, bottom, sk) {
    var im = _img[ART]; if (!im) return;
    var h = W * im.naturalHeight / im.naturalWidth;
    ctx.fillStyle = sk.sun; ctx.globalAlpha = .9;            // 红日在两岸之间，半落在远山后面
    ctx.beginPath(); ctx.arc(655, bottom - h + 142, 58, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
    ctx.drawImage(im, 0, bottom - h, W, h);
  }
  function artH() { var im = _img[ART]; return im ? Math.round(W * im.naturalHeight / im.naturalWidth) : 0; }
  // 「—— 白话今译 ——」：横贯版心的一道线，字嵌在当中
  function band(ctx, label, y, sk) {
    ctx.font = f(500, 32);
    var w = spacedW(ctx, label, 8), cx = W / 2;
    hline(ctx, M, cx - w / 2 - 26, y - 11, sk.line); hline(ctx, cx + w / 2 + 26, W - M, y - 11, sk.line);
    ctx.fillStyle = sk.main; spaced(ctx, label, cx - w / 2, y, 8);
  }

  /* ---------- 选段图 ----------
     o：{ parts:[{kind:'orig'|'trans', text}], title 篇名, book 《书名》, url, skin, note 节录说明, T 简繁 } */
  function card(o) {
    var sk = SKINS[o.skin] || SKINS.yuan, T = o.T || function (s) { return s; };
    var probe = document.createElement('canvas').getContext('2d');
    var only = o.parts.length === 1, cap = '扫码恭读全篇';
    var plan = only && o.parts[0].kind === 'orig' && !o.note ? planV(o.parts[0].text, 700, 790) : null;
    return plan ? cardV(o, sk, T, probe, plan, cap) : cardH(o, sk, T, probe, cap);
  }

  // 《精选读本》的篇名前带着排序的号码，单张图上用不着
  function titleOf(o) { return /[读讀]本/.test(o.book || '') ? (o.title || '').replace(/^\d+、/, '') : o.title || ''; }

  function cardV(o, sk, T, probe, p, cap) {
    var ah = sk.art ? artH() : 0, H = sk.art ? 1560 + Math.max(0, Math.round(p.h - 640)) : 1440;   // 行太长就把天留高些，不压到山
    var pg = sheet(H, sk), ctx = pg.ctx, fy = H - 84 - FOOT - (sk.art ? 0 : 16);
    var top = sk.art ? 124 : 122, botm = sk.art ? fy - ah + 40 : fy - 88;
    // 落款：书名、篇名各成小字一行，一右一左，像刻本里的双行小注；长了就往左再起
    var sfs = 34, sp = 1.12, src = [], y0 = top + (sk.art ? 0 : 46 + Math.max(0, Math.min(90, (botm - top - 92 - p.h) * .4)));
    var rows = Math.floor((botm - y0 - 60 - (sk.art ? 40 : 30)) / (sfs * sp));
    [o.book || '', titleOf(o)].forEach(function (s, k) {
      while (s) { src.push({ t: s.slice(0, rows), b: k === 1 }); s = s.slice(rows); }
    });
    var sgap = 54, right, pitch = p.pitch;
    if (sk.art) {
      // 字少时往当中收一收，不全挤在右边
      var bw = p.w + (pitch - p.fs) / 2 + 30 + src.length * sgap;
      right = Math.min(W - M, W / 2 + bw / 2 + 40);
      scenery(ctx, fy - 26, sk);
    } else {
      // 朱丝栏：满版界行，字填在行里，如旧刻本的一叶
      frame(ctx, H, sk);
      var need = p.cols.length + Math.ceil(src.length * sgap / pitch), N = Math.max(need, Math.floor(TW / pitch));
      pitch = TW / N;
      var blank = N - need;
      right = W - M - Math.floor(blank / 2) * pitch - (pitch - p.fs) / 2;
      ctx.strokeStyle = sk.rule; ctx.lineWidth = 1.8; ctx.strokeRect(M, top, TW, botm - top);
      ctx.beginPath();
      for (var g = 1; g < N; g++) { ctx.moveTo(M + g * pitch, top); ctx.lineTo(M + g * pitch, botm); }
      ctx.stroke();
    }
    ctx.fillStyle = sk.ink; ctx.font = f(600, p.fs);
    p.cols.forEach(function (s, i) { vtext(ctx, s, right - p.fs / 2 - i * pitch, y0, p.fs, p.sp); });
    // 小注从正文左边那一行起，两小行并在一栏里
    var edge = right + (pitch - p.fs) / 2 - p.cols.length * pitch;
    var cx0 = sk.art ? edge - 28 : edge - (pitch * Math.ceil(src.length * sgap / pitch) - src.length * sgap) / 2 - sgap / 2;
    src.forEach(function (x, i) {
      ctx.fillStyle = x.b ? sk.ink : sk.ink2; ctx.font = f(x.b ? 600 : 500, sfs);
      vtext(ctx, x.t, cx0 - i * sgap, y0 + 60, sfs, sp);
    });
    foot(ctx, pg.S, fy, o.url, sk, T, cap);
    return pg.c;
  }

  function cardH(o, sk, T, probe, cap) {
    var ah = sk.art ? artH() : 0, two = o.parts.length > 1;
    var n = o.parts.reduce(function (a, x) { return a + clen(x.text); }, 0), n1 = clen(o.parts[0].text);
    var per = n1 <= 60 ? 13 : n1 <= 130 && n <= 260 ? 15 : n1 <= 260 ? 17 : n <= 520 ? 18 : 20;   // 每行几个字
    var big = TW / per, y = sk.art ? 132 : 150, items = [];
    /* 长篇：篇名书名放在最前当题目，微信里只露出上半截也知道是哪一篇；
       短的仍放在文后落款，让文字先说话。 */
    var long = n > 260 || !!o.note, title = titleOf(o);
    probe.font = f(700, 54);
    var head = long ? layout(probe, title, TW, 54, false).map(function (l) { return l.t; }) : [];
    if (long) y += 20 + head.length * 74 + (o.book ? 56 : 0) + 56;
    o.parts.forEach(function (p, i) {
      var tr = p.kind === 'trans', fs = tr && two ? Math.max(38, big * .8) : big;
      var fam = tr ? KAI : SERIF, w = tr ? 400 : 500, many = p.text.indexOf('\n') > 0;
      probe.font = f(w, fs, fam);
      var it = { tr: tr, fs: fs, lh: Math.round(fs * (tr ? 1.72 : 1.8)), pg: Math.round(fs * .5), font: probe.font, lines: layout(probe, p.text, TW, fs, many) };
      if (tr) { y += i ? 74 : long ? 26 : 0; it.band = y; y += 44; }
      it.top = y;
      y += it.lines.length * it.lh + it.lines.filter(function (l) { return l.newPara; }).length * it.pg;
      items.push(it);
    });
    var textEnd = y;
    if (o.note) y += 56;
    // 出处：书名一行，篇名写全、可折行
    probe.font = f(600, 42);
    var tl = long ? [] : layout(probe, title, TW - 40, 42, false).map(function (l) { return l.t; });
    var srcTop = y + 66;
    if (!long) y = srcTop + (o.book ? 58 : 0) + (tl.length - 1) * 60;
    var gapArt = sk.art ? ah + (long && !o.note ? 10 : 40) : 110;
    var H = Math.max(y + gapArt + FOOT + 100, sk.art ? 1560 : 1440), slack = H - (y + gapArt + FOOT + 100);
    var pg = sheet(H, sk), ctx = pg.ctx, fy = H - 84 - FOOT - (sk.art ? 0 : 16), dy = Math.round(slack * (sk.art ? .3 : .42));
    if (sk.art) scenery(ctx, fy - 26, sk);
    else { frame(ctx, H, sk); hline(ctx, M, W - M, fy - 46, sk.line); }
    ctx.save(); ctx.translate(0, dy);
    if (long) {
      var hy = (sk.art ? 132 : 150) + 54;
      ctx.fillStyle = sk.ink; ctx.font = f(700, 54);
      head.forEach(function (t) { ctx.fillText(t, M, hy); hy += 74; });
      if (o.book) { ctx.fillStyle = sk.ink2; ctx.font = f(500, 34); ctx.fillText(o.book, M - 6, hy - 8); hy += 56; }
      ctx.fillStyle = sk.main; ctx.fillRect(M, hy - 22, 72, 5);
    }
    items.forEach(function (it) {
      if (it.band) band(ctx, T('白话今译'), it.band, sk);
      ctx.textAlign = 'left'; ctx.fillStyle = it.tr && two ? sk.ink2 : sk.ink; ctx.font = it.font;
      var ly = it.top + it.fs;
      it.lines.forEach(function (l) {
        if (l.newPara) ly += it.pg;
        ctx.fillText(l.t, M + (l.first ? it.fs * 2 : 0), ly);
        ly += it.lh;
      });
    });
    ctx.textAlign = 'right';
    if (o.note) { ctx.fillStyle = sk.main; ctx.font = f(500, 30); ctx.fillText(T(o.note), W - M + 12, textEnd + 50); }
    var sy = srcTop;
    if (!long && o.book) { ctx.fillStyle = sk.ink2; ctx.font = f(500, 34); ctx.fillText(o.book, W - M + (/》$/.test(o.book) ? 14 : 0), sy); sy += 58; }
    ctx.fillStyle = sk.ink; ctx.font = f(600, 42);
    tl.forEach(function (t) { ctx.fillText(t, W - M, sy); sy += 60; });
    ctx.textAlign = 'left'; ctx.restore();
    foot(ctx, pg.S, fy, o.url, sk, T, cap);
    return pg.c;
  }

  /* ---------- 问文钞图 ----------
     o：{ question, blocks:[{t:'h'|'num'|'li'|'p', n, s}], refs:[{n,t}], note 说明, warn 核对提示, cut 节录说明, url, skin, T }
     问是读者的话，答是 AI 整理，都标在明处，与大师原文的图一眼可分。 */
  function ai(o) {
    var sk = SKINS[o.skin] || SKINS.yuan, T = o.T || function (s) { return s; };
    var ah = sk.art ? artH() : 0, probe = document.createElement('canvas').getContext('2d');
    var fs = TW / 20, lh = Math.round(fs * 1.78), top = sk.art ? 128 : 142;
    probe.font = f(700, 58);
    var ql = layout(probe, o.question, TW, 58, false), qTop = top + 96, y = qTop + ql.length * 82 + 40;
    var bTop = y + 66;
    y = bTop;
    var items = o.blocks.map(function (b, i) {
      var ind = b.t === 'num' ? fs * 1.5 : b.t === 'li' ? fs : 0, h = b.t === 'h';
      probe.font = f(h ? 700 : 400, fs);
      var it = { b: b, ind: ind, y: y + (i ? (h ? 34 : 14) : 0), lines: layout(probe, b.s, TW - ind, fs, false) };
      y = it.y + it.lines.length * lh;
      return it;
    });
    if (o.cut) y += 52;
    var refs = []; probe.font = f(500, 30);
    (o.refs || []).forEach(function (r) {
      layout(probe, '〔' + r.n + '〕《' + r.t + '》', TW - 66, 30, false).forEach(function (l, i) { refs.push({ t: l.t, x: i ? 66 : 0 }); });
    });
    var rTop = y + 44, noteY = rTop + (refs.length ? 54 + refs.length * 48 + 30 : 0) + 34;
    probe.font = f(500, 29);
    var nl = layout(probe, o.note, TW, 29, false).map(function (l) { return { t: l.t }; });
    if (o.warn) nl.push({ t: o.warn, w: 1 });
    var end = noteY + (nl.length - 1) * 46;
    var H = Math.max(end + (sk.art ? ah + 10 : 100) + FOOT + 100, sk.art ? 1560 : 1440);
    var pg = sheet(H, sk), ctx = pg.ctx, fy = H - 84 - FOOT - (sk.art ? 0 : 16);
    if (sk.art) scenery(ctx, fy - 26, sk);
    else { frame(ctx, H, sk); hline(ctx, M, W - M, fy - 46, sk.line); }

    // 抬头：问文钞 ＋ 一句来历
    ctx.font = f(700, 34);
    var tag = T('问文钞'), tw = spacedW(ctx, tag, 4) + 36;
    ctx.fillStyle = sk.main; ctx.fillRect(M, top - 12, tw, 58);
    ctx.fillStyle = sk.paper; spaced(ctx, tag, M + 18, top + 29, 4);
    ctx.fillStyle = sk.ink2; ctx.font = f(500, 29); ctx.fillText(T('由 AI 检索《印光法师文钞》整理'), M + tw + 22, top + 28);
    ctx.fillStyle = sk.ink; ctx.font = f(700, 58);
    ql.forEach(function (l, i) { ctx.fillText(l.t, M, qTop + 58 + i * 82); });
    ctx.fillStyle = sk.main; ctx.fillRect(M, bTop - 48, 72, 5);
    items.forEach(function (it) {
      var ly = it.y + fs, b = it.b;
      if (b.t === 'num') { ctx.fillStyle = sk.main; ctx.font = f(600, fs); ctx.fillText(b.n + '.', M, ly); }
      if (b.t === 'li') { ctx.fillStyle = sk.main; ctx.beginPath(); ctx.arc(M + fs * .4, ly - fs * .36, 5, 0, Math.PI * 2); ctx.fill(); }
      ctx.fillStyle = sk.ink; ctx.font = f(b.t === 'h' ? 700 : 400, fs);
      it.lines.forEach(function (l) { ctx.fillText(l.t, M + it.ind, ly); ly += lh; });
    });
    if (o.cut) { ctx.textAlign = 'right'; ctx.fillStyle = sk.main; ctx.font = f(500, 30); ctx.fillText(o.cut, W - M + 12, y - 12); ctx.textAlign = 'left'; }
    if (refs.length) {
      band(ctx, T('出处'), rTop + 12, sk);
      ctx.fillStyle = sk.ink2; ctx.font = f(500, 30);
      refs.forEach(function (r, i) { ctx.fillText(r.t, M + r.x, rTop + 66 + i * 48); });
    }
    ctx.font = f(500, 29);
    nl.forEach(function (l, i) { ctx.fillStyle = l.w ? '#b03a26' : sk.ink2; ctx.fillText(l.t, M, noteY + i * 46); });
    foot(ctx, pg.S, fy, o.url, sk, T, '扫码进入问文钞');
    return pg.c;
  }

  window.WenchaoPoster = { prepare: prepare, card: card, ai: ai };
})();
