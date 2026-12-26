/* 只给旧版安卓应用（org.foyue.wenchao，1.1.x）用：把收藏、划线、进度、设置搬到新应用。
   ------------------------------------------------------------------
   旧应用的签名密钥已经遗失，不能再覆盖更新，只能请读者另装新应用。旧应用按「检查更新」时会照
   /app/content-manifest.json 下载 js/offline.js 与本文件；offline.js 开头那几行认出旧应用后载入本文件。
   网站与新应用都不会载入它。

   怎么搬：把 localStorage 里读者自己的那几样编成一条 foyue-wenchao:// 链接交给系统，
   新应用（见 app-android 的 MainActivity 与 web/move-in.js）收下，读者点头后并进去。
   这边一样东西都不删，搬不成、重复搬都无妨。

   旧应用里的 app.js 可能是几个月来的任何一版，故这里不依赖它，只用原生接口与回调约定。
   写法守住 Chrome 61 的下限。 */
(function () {
  'use strict';
  var N = window.__wcNative;
  if (!N || window.__wcMove) return;
  window.__wcMove = true;
  var NEW_NAME = '印光文钞', OLD_NAME = '印祖文钞';
  var LINK = 'foyue-wenchao://move/1';
  var PART = 240000;                       // 一条链接最多带这么多字；系统一次约能传 1MB，字串按两倍算，留一半余地
  // 要搬的：读者自己留下的东西与阅读设置。问文钞的对话、译文缓存不搬（前者私密，后者可重取）
  var KEEP = ['bookmarks', 'progress', 'lastRead', 'fs', 'theme', 'fontOrig', 'fontTrans', 'mode', 'trad', 'skin', 'ttsRate', 'ttsVoice', 'ttsEngine'];

  function get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  function set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }

  /* ---------- 收集与分份 ---------- */
  function collect() {
    var d = {}, i, k;
    for (i = 0; i < KEEP.length; i++) { k = get('wc.' + KEEP[i]); if (k !== null && k !== undefined) d[KEEP[i]] = k; }
    for (i = 0; i < localStorage.length; i++) {
      k = localStorage.key(i);
      if (k && k.indexOf('wc.hl.') === 0) { var h = get(k); if (h && h.length) d[k.slice(3)] = h; }
    }
    return d;
  }
  /* 新版的经文勘误过，有的段落拆开、有的字增减，只记「第几段第几字」会划偏。
     趁旧经文还在手边，给每条划线补上前后各 16 字与句尾，新版照字认回原处（app.js 的 anchorHl）。
     旧版转成繁体时划的，摘句是繁体，也一并换回底文。这里只改要带走的那一份，旧版存着的不动。 */
  function paragraphs(art) {
    var out = [], notes = art.segments.some(function (g) { return g.notes && g.notes.length; });
    var put = function (x) { out.push(notes && !art.plain ? x.replace(/\[(\d{1,3})\]/g, '$1') : x); };
    art.segments.forEach(function (g) {
      if (!art.plain && g.trans.length === g.orig.length) g.orig.forEach(function (x, i) { put(x); put(g.trans[i]); });
      else { g.orig.forEach(put); if (!art.plain) g.trans.forEach(put); }
    });
    return out;
  }
  function addContext(d) {
    var ids = Object.keys(d).filter(function (k) { return k.indexOf('hl.') === 0; });
    function next() {
      var k = ids.shift();
      if (!k) return Promise.resolve();
      return fetch('/data/articles/' + k.slice(3) + '.json').then(function (r) { return r.json(); }).then(function (art) {
        var ps = paragraphs(art);
        d[k] = d[k].map(function (h) {
          var x = ps[h.p], t = h.t || '', same = 0, i, c = {};
          if (!x || h.e > x.length || !t) return h;
          var src = x.slice(h.s, h.s + t.length);
          for (i = 0; i < t.length; i++) if (src.charAt(i) === t.charAt(i)) same++;
          if (same * 2 < t.length) return h;
          for (i in h) c[i] = h[i];
          c.t = src; c.b = x.slice(Math.max(0, h.s - 16), h.s); c.a = x.slice(h.e, h.e + 16);
          if (h.e - h.s > 40) c.z = x.slice(h.e - 20, h.e);
          return c;
        });
      }).catch(function () {}).then(next);                  // 取不到就照原样带走，不挡路
    }
    return Promise.all([next(), next(), next(), next()]).then(function () { return d; });
  }
  function encode(o) {
    return btoa(unescape(encodeURIComponent(JSON.stringify(o)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  // 每一份自己就能并进去，少了哪份都不影响别的份。划线多的篇目再按条拆
  function split(d) {
    var parts = [{}], size = 0, limit = PART * 0.7;
    function put(k, v, map) {
      var n = unescape(encodeURIComponent(JSON.stringify(v))).length + k.length + 8;
      if (size + n > limit && size) { parts.push({}); size = 0; }
      var p = parts[parts.length - 1];
      if (map) { p[map] = p[map] || {}; p[map][k] = v; } else if (p[k]) p[k] = p[k].concat(v); else p[k] = v;
      size += n;
    }
    Object.keys(d).forEach(function (k) {
      if (k === 'bookmarks' || k === 'progress') Object.keys(d[k]).forEach(function (id) { put(id, d[k][id], k); });
      else if (k.indexOf('hl.') === 0) d[k].forEach(function (h) { put(k, [h]); });
      else put(k, d[k]);
    });
    return parts;
  }
  function sum(s) { var h = 5381; for (var i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h.toString(36); }
  function links() {
    return addContext(collect()).then(function (d) {
      var ps = split(d), batch = Date.now().toString(36);
      return ps.map(function (p, i) {
        var s = encode(p);
        return LINK + '?b=' + batch + '&n=' + (i + 1) + '&of=' + ps.length + '&c=' + sum(s) + '&d=' + s;
      });
    });
  }
  function counts() {
    var d = collect(), hl = 0;
    Object.keys(d).forEach(function (k) { if (k.indexOf('hl.') === 0) hl += d[k].length; });
    return { bk: Object.keys(d.bookmarks || {}).length, hl: hl };
  }

  /* ---------- 交给新应用 ----------
     没装新应用时，旧应用的原生那边会静静地什么也不做；等一会儿还停在本页，就是没有接的人。 */
  function hand(url, done) {
    var left = false;
    function gone() { if (document.visibilityState === 'hidden') left = true; }
    document.addEventListener('visibilitychange', gone);
    location.href = url;
    var t = Date.now();
    (function wait() {
      if (!left && Date.now() - t < 6000) { setTimeout(wait, 200); return; }
      document.removeEventListener('visibilitychange', gone);
      done(left);
    })();
  }

  /* ---------- 画面 ---------- */
  var css = '.mv{position:fixed;top:0;right:0;bottom:0;left:0;z-index:2147482000;background:var(--paper,#f6f1e6);color:var(--ink,#322a1e);overflow-y:auto;-webkit-overflow-scrolling:touch;font-family:var(--serif,serif)}' +
    '.mv-in{max-width:30rem;margin:0 auto;padding:52px 22px 40px;box-sizing:border-box}' +
    '.mv h2{font-size:24px;line-height:1.4;margin:0 0 10px}.mv p{font-size:17px;line-height:1.75;margin:0 0 14px}' +
    '.mv-step{border:1px solid var(--line,#d9cdb2);border-radius:12px;padding:16px;margin:0 0 14px}' +
    '.mv-step b{display:block;font-size:19px;margin-bottom:4px}.mv-step p{font-size:16px;margin:0 0 12px;color:var(--ink-2,#5b4f3c)}.mv-step p:last-child{margin:0}' +
    '.mv button{font-family:inherit;font-size:18px;min-height:50px;width:100%;border-radius:999px;border:1px solid var(--cinnabar,#b03a26);background:var(--cinnabar,#b03a26);color:#f8f3e8;cursor:pointer}' +
    '.mv button:disabled{opacity:.55}.mv .mv-no{background:none;border:0;color:var(--ink-2,#5b4f3c);text-decoration:underline}' +
    '.mv .mv-step .mv-say{font-size:16px;margin:12px 0 0;color:var(--cinnabar,#b03a26)}.mv .mv-step .mv-say:empty{display:none}' +
    '.mv-bar{position:fixed;left:12px;right:12px;bottom:14px;z-index:2147481000;display:flex;align-items:center;background:var(--paper-2,#efe7d5);color:var(--ink,#322a1e);border:1px solid var(--cinnabar,#b03a26);border-radius:14px;padding:10px 8px 10px 14px;font:16px/1.5 var(--serif,serif);box-shadow:0 6px 24px rgba(0,0,0,.18)}' +
    '.mv-bar span{flex:1}.mv-bar button{font:inherit;min-height:44px;border-radius:999px;border:0;background:var(--cinnabar,#b03a26);color:#f8f3e8;padding:0 16px;margin-left:8px}.mv-bar .mv-x{background:none;color:inherit;padding:0 12px;margin-left:0}';
  function addCss() {
    if (document.getElementById('mv-css')) return;
    var s = document.createElement('style'); s.id = 'mv-css'; s.textContent = css; document.head.appendChild(s);
  }
  var panel = null, queue = null;
  function open() {
    addCss(); closeBar();
    if (panel) return;
    var c = counts(), has = [];
    if (c.bk) has.push('收藏 ' + c.bk + ' 篇');
    if (c.hl) has.push('划线 ' + c.hl + ' 处');
    has.push('阅读进度', '字号与底色');
    panel = document.createElement('div');
    panel.className = 'mv'; panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'true'); panel.setAttribute('aria-label', '搬到新版');
    panel.innerHTML = '<div class="mv-in"><h2>文钞应用换新了</h2>' +
      '<p>这一版（' + OLD_NAME + '）不再更新。新版叫「' + NEW_NAME + '」，您的' + has.join('、') + '都能一起搬过去。</p>' +
      '<div class="mv-step"><b>一、装上新版</b><p>约 21 MB，建议连着无线网下载。</p><button type="button" class="mv-get">下载并安装</button><p class="mv-say" id="mv-s1" role="status"></p></div>' +
      '<div class="mv-step"><b>二、搬过去</b><p>装好后先回到这里，再点下面这一键。</p><button type="button" class="mv-go">搬到新版</button><p class="mv-say" id="mv-s2" role="status"></p></div>' +
      '<div class="mv-step"><b>三、旧版请先留着</b><p>到新版的「我的」对一对收藏和划线。这一版不要移除，里面的东西一样都不会动。</p></div>' +
      '<button type="button" class="mv-no">以后再说</button></div>';
    document.body.appendChild(panel);
    panel.querySelector('.mv-get').onclick = function () { getNew(this); };
    panel.querySelector('.mv-go').onclick = function () { move(this); };
    panel.querySelector('.mv-no').onclick = close;
  }
  function close() { if (panel) { panel.parentNode.removeChild(panel); panel = null; } }
  function say(id, t) { var e = document.getElementById(id); if (e) e.textContent = t; }

  function getNew(btn) {
    var call = window.__wcCall;
    if (!call) { say('mv-s1', '请用浏览器打开 wenchao.foyue.org，在「我的」下载新版。'); return; }
    btn.disabled = true; say('mv-s1', '正在联网…');
    call('checkUpdate').then(function (r) {
      if (!r || !r.ok || !r.appUrl) throw new Error((r && r.error) || '现在连不上，请稍后再试');
      window.__wcProgress = function (got, total) {
        if (total > 0) say('mv-s1', '已下载 ' + (got / 1048576).toFixed(1) + ' / ' + (total / 1048576).toFixed(1) + ' MB');
      };
      return call('installApk', r.appUrl);
    }).then(function (r) {
      window.__wcProgress = null; btn.disabled = false;
      if (!r || !r.ok) throw new Error((r && r.error) || '下载没有成功，请再试一次');
      set('wc.moveGot', Date.now());
      say('mv-s1', '请在系统弹出的画面点「安装」。装好后先回到这里做第二步。');
    }).catch(function (e) {
      window.__wcProgress = null; btn.disabled = false;
      say('mv-s1', /允许/.test(e.message) ? '请在刚才打开的设置里允许本应用安装应用，回到这里再点一次「下载并安装」。' : e.message);
    });
  }
  function move(btn) {
    btn.disabled = true; say('mv-s2', '正在交给新版…');
    if (queue && queue.length) { send(btn); return; }
    links().then(function (l) { queue = l; send(btn); });
  }
  function send(btn) {
    var url = queue[0], of = +(/[?&]of=(\d+)/.exec(url) || [])[1], n = of - queue.length + 1;
    hand(url, function (ok) {
      btn.disabled = false;
      if (!ok) { queue = null; btn.textContent = '搬到新版'; say('mv-s2', '没有找到新版。请先做第一步，装好「' + NEW_NAME + '」再点一次。'); return; }
      queue.shift();
      if (queue.length) { btn.textContent = '继续搬（还有 ' + queue.length + ' 份）'; say('mv-s2', '东西较多，分 ' + of + ' 份搬，这是第 ' + n + ' 份。请在新版点「搬进来」，再回到这里继续。'); return; }
      queue = null; btn.textContent = '再搬一次';
      set('wc.moveSent', Date.now());
      say('mv-s2', '已交给新版，请在新版点「搬进来」。没看到的话，可以再搬一次，不会重复。');
    });
  }

  var bar = null;
  function closeBar() { if (bar) { bar.parentNode.removeChild(bar); bar = null; } }
  function showBar() {
    if (bar || panel) return;
    addCss();
    bar = document.createElement('div'); bar.className = 'mv-bar'; bar.setAttribute('role', 'status');
    bar.innerHTML = '<span>' + (get('wc.moveSent') ? '东西交给新版了，这一版请先留着' : '文钞有新版了，收藏能一起搬过去') + '</span><button type="button" class="mv-open">去看看</button><button type="button" class="mv-x" aria-label="关闭">✕</button>';
    document.body.appendChild(bar);
    bar.querySelector('.mv-open').onclick = open;
    bar.querySelector('.mv-x').onclick = closeBar;
  }
  // 「我的」页也留一个入口
  function row() {
    var u = document.getElementById('chk-update');
    if (!u || document.getElementById('mv-row')) return;
    var r = u; while (r && !(r.classList && r.classList.contains('set-row'))) r = r.parentNode;
    if (!r) return;
    var b = document.createElement('button');
    b.className = 'set-line'; b.id = 'mv-row'; b.type = 'button';
    b.innerHTML = '<span class="set-k">搬到新版</span><span class="set-v">收藏、划线一起带走</span>';
    b.onclick = open;
    r.parentNode.insertBefore(b, r);
  }
  // 装好新版回来，上一回「没有找到新版」的话就不必再挂着
  document.addEventListener('visibilitychange', function () {
    var e = document.getElementById('mv-s2');
    if (document.visibilityState === 'visible' && e && /没有找到新版/.test(e.textContent)) say('mv-s2', '');
  });
  function start() {
    row();
    new MutationObserver(row).observe(document.body, { childList: true, subtree: true });
    setTimeout(function () {
      // 正在搬的半路上（装新版时这边可能被系统收掉），回来直接接着做
      if (!get('wc.moveSeen') || (get('wc.moveGot') && !get('wc.moveSent'))) { set('wc.moveSeen', Date.now()); open(); } else showBar();
    }, 1200);
  }
  window.__wcMoveTest = { links: links, collect: collect };     // 试跑脚本要用
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();
