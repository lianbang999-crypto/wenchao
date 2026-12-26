/* 收下旧版应用（印祖文钞 1.1.x）交来的收藏、划线、进度与设置。只在新应用里有，排在各页脚本最前面。
   原生那边把收到的链接存成文件，读者没点头、中途关掉应用，下次打开都还在。

   分两步，是怕 app.js 把内存里的旧进度写回来盖掉：读者点「搬进来」只记一笔并重新载入，
   真正并入在下一次载入的最开头、app.js 还没跑的时候做。并入是「只添不减」，做一半再来一遍也一样。
   写法守住 Chrome 61 的下限。 */
(function () {
  'use strict';
  var N = window.__wcNative;
  if (!N || !N.incoming) return;
  var SETTINGS = ['fs', 'theme', 'fontOrig', 'fontTrans', 'mode', 'trad', 'skin', 'ttsRate', 'ttsVoice', 'ttsEngine'];
  function get(k) { try { return JSON.parse(localStorage.getItem('wc.' + k)); } catch (e) { return null; } }
  function set(k, v) { localStorage.setItem('wc.' + k, JSON.stringify(v)); }
  function isMap(o) { return !!o && typeof o === 'object' && !Array.isArray(o); }
  function sum(s) { var h = 5381; for (var i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h.toString(36); }

  // 一条链接 → { b 批次, n 第几份, of 共几份, d 内容 }；残缺或看不懂的一律当没收到
  function parse(url) {
    try {
      var q = {}, m = /^foyue-wenchao:\/\/move\/1\?(.*)$/.exec(url);
      if (!m) return null;
      m[1].split('&').forEach(function (kv) { var i = kv.indexOf('='); q[kv.slice(0, i)] = kv.slice(i + 1); });
      if (!q.d || sum(q.d) !== q.c) return null;
      var d = JSON.parse(decodeURIComponent(escape(atob(q.d.replace(/-/g, '+').replace(/_/g, '/')))));
      return isMap(d) ? { b: q.b, n: +q.n, of: +q.of, d: d } : null;
    } catch (e) { return null; }
  }
  function read() {
    var list = [];
    try { list = JSON.parse(N.incoming()) || []; } catch (e) {}
    var good = list.map(parse).filter(Boolean);
    good.sort(function (a, b) { return a.b === b.b ? a.n - b.n : (a.b < b.b ? -1 : 1); });      // 新的一批排在后
    return { got: list.length, parts: good };
  }
  function count(parts) {
    var bk = {}, hl = {};
    parts.forEach(function (p) {
      Object.keys(isMap(p.d.bookmarks) ? p.d.bookmarks : {}).forEach(function (id) { bk[id] = 1; });
      Object.keys(p.d).forEach(function (k) { if (k.indexOf('hl.') === 0 && Array.isArray(p.d[k])) p.d[k].forEach(function (h) { if (isMap(h)) hl[k + h.p + '|' + h.s + '|' + h.e] = 1; }); });
    });
    return { bk: Object.keys(bk).length, hl: Object.keys(hl).length };
  }
  var okId = function (id) { return /^[A-Za-z0-9-]{1,40}$/.test(id); };

  function merge(d) {
    var id, cur, inn;
    if (isMap(d.bookmarks)) {
      cur = get('bookmarks'); cur = isMap(cur) ? cur : {};
      for (id in d.bookmarks) { inn = d.bookmarks[id]; if (okId(id) && isMap(inn) && !cur[id]) cur[id] = { t: String(inn.t || ''), v: String(inn.v || ''), ts: +inn.ts || 0 }; }
      set('bookmarks', cur);
    }
    var newer = false;
    if (isMap(d.progress)) {
      cur = get('progress'); cur = isMap(cur) ? cur : {};
      for (id in d.progress) {
        inn = d.progress[id];
        if (okId(id) && isMap(inn) && isFinite(inn.pct) && (!cur[id] || (+inn.t || 0) > (+cur[id].t || 0))) cur[id] = { pct: +inn.pct, t: +inn.t || 0 };
      }
      set('progress', cur);
    }
    Object.keys(d).forEach(function (k) {
      if (k.indexOf('hl.') !== 0 || !okId(k.slice(3)) || !Array.isArray(d[k])) return;
      var have = get(k), out = Array.isArray(have) ? have : [], seen = {};
      out.forEach(function (h) { seen[h.p + '|' + h.s + '|' + h.e] = 1; if (h.o) seen[h.o] = 1; });   // o：勘误后挪过位置的，记着原来在哪
      d[k].forEach(function (h) {
        if (!isMap(h) || !isFinite(h.p) || !isFinite(h.s) || !isFinite(h.e) || seen[h.p + '|' + h.s + '|' + h.e]) return;
        var x = { p: +h.p, s: +h.s, e: +h.e, t: String(h.t || '') };
        ['b', 'a', 'z'].forEach(function (f) { if (typeof h[f] === 'string') x[f] = h[f]; });    // 前后文，见 app.js 的 anchorHl
        out.push(x);
      });
      out.sort(function (a, b) { return a.p - b.p || a.s - b.s; });
      set(k, out);
    });
    // 在新版里已经读过、调过的，以新版为准
    if (isMap(d.lastRead) && okId(String(d.lastRead.id)) && !get('lastRead')) set('lastRead', { id: d.lastRead.id, title: String(d.lastRead.title || '') });
    SETTINGS.forEach(function (k) {
      var v = d[k];
      if ((typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') && localStorage.getItem('wc.' + k) === null) set(k, v);
    });
  }

  var name = function (p) { return p.b + '.' + p.n; };
  // 已经并好的不再问（moveDone 只记最近一批；更早的批次在并好时就清掉了）
  function fresh(p) { var d = get('moveDone'); return !(isMap(d) && d.b === p.b && d.n.indexOf(p.n) >= 0); }
  // 页面存盘要几秒：晚一点再清原生那份，这期间被关掉，下次打开还能补上
  function clearLater(names) { if (names.length) setTimeout(function () { N.clearIncoming(names.join(',')); }, 12000); }

  var parts = read().parts, todo = parts.filter(fresh), ok = get('moveOk') || [];
  var now = todo.filter(function (p) { return ok.indexOf(name(p)) >= 0; });
  clearLater(parts.filter(function (p) { return !fresh(p); }).map(name));
  if (now.length) {
    try {
      now.forEach(function (p) { merge(p.d); });
      var last = now[now.length - 1], d = get('moveDone'), c = count(now);
      var same = isMap(d) && d.b === last.b ? d : { n: [], bk: 0, hl: 0 };
      var n = same.n.concat(now.filter(function (p) { return p.b === last.b; }).map(function (p) { return p.n; }));
      set('moveDone', { b: last.b, n: n, of: last.of, bk: same.bk + c.bk, hl: same.hl + c.hl });
      localStorage.removeItem('wc.moveOk');
      window.__wcMoved = get('moveDone');
      clearLater(now.map(name));
    } catch (e) { window.__wcMoveFull = true; }          // 手机存储满了；原生那份还在，下次再试
  }
  window.__wcMoveIn = {
    // 等着读者点头的：{ got 收到几份, parts 其中看得懂的 }
    pending: function () { var b = read(), p = b.parts.filter(fresh); return { got: b.got - b.parts.length + p.length, parts: p }; },
    count: count,
    accept: function (ps) { set('moveOk', ps.map(name)); location.href = '/index.html'; },
    refuse: function () { N.clearIncoming('*'); }
  };
})();
