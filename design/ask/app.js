/* 问文钞 新版样稿的操作。回答是录好的示例，不连服务器。上线时的对应处见 說明.md */
{
const $ = (s, r) => (r || document).querySelector(s), root = document.documentElement, app = $('#app'), log = $('#log');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const D = window.ASK_DEMO, CHK = window.ASK_CHECK, BOOK = { '增广': '增广印光法师文钞', '三编补': '印光法师文钞三编补', '三编': '印光法师文钞三编', '续编': '印光法师文钞续编' };
const book = (v) => '《' + BOOK[Object.keys(BOOK).find((k) => v.indexOf(k) === 0)] + '》';
const I = (d) => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>';
const IC = {
  speak: I('<path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/>'), copy: I('<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H3V5a2 2 0 0 1 2-2h10v2"/>'),
  share: I('<path d="M12 15V3M7.5 7.5 12 3l4.5 4.5M5 12v8h14v-8"/>'), good: I('<path d="M20 6 9 17l-5-5"/>'), bad: I('<path d="M12 8v5M12 16.5v.1"/><circle cx="12" cy="12" r="9"/>'), x: I('<path d="M6 6l12 12M18 6 6 18"/>'),
};
const QS = ['初学净土，应如何下手？', '念佛时妄念纷飞，应如何对治？', '临终助念有哪些要点？', '如何才能生起真信切愿？', '出声念好，还是默念好？', '为什么要戒杀吃素？', '在家居士应如何修持净业？', '遇到病苦逆境时应如何用心？'];
let old = [{ q: D[0].q, d: '今天', n: 2 }, { q: '初学净土，应如何下手？', d: '今天', n: 1 }, { q: '临终助念有哪些要点？', d: '12 月 21 日', n: 3 }, { q: '在家居士应如何修持净业？', d: '12 月 18 日', n: 1 }];
let turns = [], timer = 0, cur = null, page = 0, fast = false, swap = 0;
const later = (f, ms) => { timer = setTimeout(f, fast ? 0 : ms); };

/* ---------- 小件 ---------- */
function toast(t, act, fn) {
  const o = $('.toast'); if (o) o.remove();
  const e = document.createElement('div'); e.className = 'toast'; e.setAttribute('role', 'status'); e.innerHTML = '<span>' + esc(t) + '</span>' + (act ? '<button>' + act + '</button>' : '');
  app.appendChild(e); if (act) $('button', e).onclick = () => { fn(); e.remove(); }; setTimeout(() => e.remove(), act ? 6000 : 3200);
}
function mask(close) { unmask(); const m = document.createElement('div'); m.className = 'mask'; m.onclick = close; app.appendChild(m); }
function unmask() { const m = $('.mask'); if (m) m.remove(); }
const wide = () => matchMedia('(min-width:1180px)').matches && app.dataset.state === 'chat';
function closeAll() { unmask(); $('#src').hidden = $('#old').hidden = true; const s = $('#share'); if (s) s.remove(); const p = $('.pop'); if (p) p.remove(); }
function state(s) { app.dataset.state = s; if (s === 'home') $('#slot').appendChild($('#ask')); else $('main').appendChild($('#ask')); $('#title').textContent = '问文钞'; }

/* ---------- 首页 ---------- */
function drawQs() { $('#qs').innerHTML = [0, 1, 2, 3].map((i) => '<li><button>' + QS[(swap + i) % QS.length] + '</button></li>').join(''); $('#qs').querySelectorAll('button').forEach((b, i) => { b.onclick = () => ask(QS[(swap + i) % QS.length]); }); }
$('#swap').onclick = () => { swap = (swap + 4) % QS.length; drawQs(); };
$('#last b').textContent = D[0].q; $('#last').onclick = () => show('answer');

/* ---------- 问答 ---------- */
const head = (q) => '<div class="q"><small>所问</small><h2>' + esc(q) + '</h2></div>';
const lq = (d, i, k) => { const q = d.quotes[i], s = d.src[q.n - 1], c = CHK(q.s, s.o); return '<div class="lq"><p>' + esc(q.s) + '</p><button class="src go" data-k="' + k + '" data-n="' + q.n + '"><span class="no">' + q.n + '</span><span>' + esc(s.title) + '<em class="' + c + '">' + ({ ok: '与原文逐字相符', cut: '中间有省略，请看整段', bad: '与原文对不上，请核对' })[c] + '</em></span></button></div>'; };
const say = (d, k) => d.ai.split(/(?<=\[\d\]。)/).map((p) => '<p>' + esc(p).replace(/(.)\[(\d)\]([。，；])/g, '<span class="nb">$1$3<button class="c" data-k="' + k + '" data-n="$2" aria-label="看第 $2 处出处">$2</button></span>') + '</p>').join('');
const secA = (d) => '<div class="sec"><b class="tag">大师原文</b><span>共 ' + d.quotes.length + ' 段</span><button class="link" data-j="1">先看大意 ↓</button></div>';
const secB = '<div class="sec ais"><b class="tag ai">AI 整理</b><span>不是大师亲答</span></div>';
function tail(d, k) {
  return '<div class="acts"><button data-a="speak">' + IC.speak + '朗读</button><button data-a="copy">' + IC.copy + '复制</button><button data-a="share">' + IC.share + '分享</button><button data-a="good">' + IC.good + '有帮助</button><button data-a="bad">' + IC.bad + '有误</button></div>' +
    '<div class="more"><h3>接着问</h3><ul class="qs">' + d.more.map((m) => '<li><button data-q="' + m + '">' + m + '</button></li>').join('') + '</ul></div>';
}
function wire(el, k) {
  const j = $('[data-j]', el); if (j) j.onclick = () => log.scrollTo({ top: log.scrollTop + $('.ais', el).getBoundingClientRect().top - log.getBoundingClientRect().top - 8, behavior: 'smooth' });
  el.querySelectorAll('[data-n]').forEach((b) => { b.onclick = () => source(k, +b.dataset.n); });
  el.querySelectorAll('[data-q]').forEach((b) => { b.onclick = () => ask(b.dataset.q); });
  el.querySelectorAll('[data-a]').forEach((b) => { b.onclick = () => act(b, k, el); });
}
function act(b, k, el) {
  const a = b.dataset.a, d = turns[k];
  if (a === 'share') return share(k);
  if (a === 'speak') { b.classList.toggle('on'); return toast(b.classList.contains('on') ? '样稿：这里会开始朗读，再点一下停下' : '已停下'); }
  if (a === 'copy') { const t = '问：' + d.q + '\n\n' + d.quotes.map((q) => '「' + q.s + '」\n——' + book(d.src[q.n - 1].vol) + d.src[q.n - 1].title).join('\n\n') + '\n\n【AI 整理，不是大师亲答】\n' + d.ai.replace(/\[\d\]/g, ''); try { navigator.clipboard.writeText(t).catch(() => {}); } catch (e) {} return toast('已复制，每段原文都带着出处'); }
  if (a === 'good') { b.classList.add('on'); return toast('多谢告知。南无阿弥陀佛'); }
  let w = $('.why', el); if (w) return w.remove();
  w = document.createElement('div'); w.className = 'why'; w.innerHTML = ['引文不对', '答非所问', '太难懂', '别的问题'].map((x) => '<button>' + x + '</button>').join(''); $('.acts', el).after(w);
  w.querySelectorAll('button').forEach((x) => { x.onclick = () => { w.remove(); b.classList.add('on'); toast('已记下，会有人来核对。多谢指正'); }; });
}
function top(el) { log.scrollTop = el.offsetTop - log.offsetTop; }
function busy(on) { const s = $('#send'); s.textContent = on ? '停下' : '发送'; s.classList.toggle('stop', on); }
function ask(q, stopAt) {
  clearTimeout(timer); closeAll(); state('chat');
  const d = D.find((x) => x.q === q), k = turns.length; turns.push(d || { q, quotes: [], src: [] });
  const el = document.createElement('article'); el.className = 'qa'; el.innerHTML = head(q) + '<div class="body"></div>'; log.appendChild(el);
  el.style.minHeight = log.clientHeight + 'px'; top(el);
  const b = $('.body', el); if (cur) cur.style.minHeight = ''; cur = el;
  if (stopAt === 'offline') { b.innerHTML = '<div class="card"><h3>现在没有网络</h3><p>这一题先替你留着，连上网再问一次就好。装了文钞应用的话，断网也能读正文。</p><div class="btns"><button class="btn p" data-q="' + esc(q) + '">再问一次</button><a class="btn" href="https://wenchao.foyue.org/">先去读文钞</a></div></div>'; wire(el, k); return; }
  if (stopAt === 'none') { b.innerHTML = '<div class="card"><h3>《文钞》里没找到相关的开示</h3><p>没有依据，就不替大师回答。可以换个说法，或者问得具体些，比如念佛、信愿、因果、临终这些方面。</p><div class="btns"><button class="btn p" id="again">改一改再问</button><a class="btn" href="https://wenchao.foyue.org/">自己搜文钞</a></div></div>'; $('#again', b).onclick = () => { $('#text').value = q; $('#text').focus(); }; return; }
  busy(true);
  b.innerHTML = '<div class="wait"><div class="leaf"><h3>正在翻检《文钞》</h3><div class="ln"></div><div class="ln"></div><div class="ln"></div></div></div>';
  if (stopAt === 'wait') return;
  later(() => {
    if (!d) { busy(false); b.innerHTML = '<div class="card"><h3>样稿里没备这一题</h3><p>这份样稿不连服务器，只备了两题：「' + D[0].q + '」和「' + D[1].q + '」。</p><div class="btns"><button class="btn p" data-q="' + D[0].q + '">看第一题</button></div></div>'; wire(el, k); return; }
    b.innerHTML = '<div class="sec"><b class="tag">大师原文</b><span>找到 ' + d.src.length + ' 段，可以先看</span></div><div class="leaf"></div><div class="tailer">' + secB + '<div class="say"><p style="color:var(--ink-2)">正在整理，请稍候……</p></div></div>';
    const lf = $('.leaf', b); d.src.forEach((s, i) => { lf.insertAdjacentHTML('beforeend', '<div class="lq"><button class="src go" data-k="' + k + '" data-n="' + (i + 1) + '"><span class="no">' + (i + 1) + '</span><span>' + esc(s.title) + '<em>' + esc(s.vol) + '</em></span></button></div>'); }); wire(el, k); if (wide()) source(k, 1);
    if (stopAt === 'found') return;
    later(() => {
      let i = 0; lf.innerHTML = '';
      const step = () => {
        if (i < d.quotes.length) { lf.insertAdjacentHTML('beforeend', lq(d, i++, k)); wire(el, k); pill(); return later(step, 700); }
        if (stopAt === 'broken') { busy(false); $('.tailer', b).innerHTML = '<div class="card"><h3>写到一半断了</h3><p>上面的原文是完整的，可以照常点开。AI 整理的部分还没写完。</p><div class="btns"><button class="btn p" data-q="' + esc(q) + '">接着写完</button></div></div>'; return wire(el, k); }
        const t = $('.tailer', b); t.innerHTML = secB + '<div class="say"></div>'; const ps = say(d, k).split('</p>').filter(Boolean); let j = 0;
        const s2 = () => { if (j < ps.length) { $('.say', t).insertAdjacentHTML('beforeend', ps[j++] + '</p>'); wire(el, k); pill(); return later(s2, 700); } b.innerHTML = secA(d) + '<div class="leaf">' + d.quotes.map((x, n) => lq(d, n, k)).join('') + '</div>' + secB + '<div class="say">' + say(d, k) + '</div>' + tail(d, k); wire(el, k); busy(false); $('#pill').hidden = true; };
        s2();
      }; step();
    }, 2600);
  }, 2200);
}
/* 写的时候不拖着画面跑；下面还有没看到的，就浮一颗按钮 */
function pill() { const r = cur.getBoundingClientRect(), l = log.getBoundingClientRect(), e = $('.tailer', cur); $('#pill').hidden = fast || !e || e.getBoundingClientRect().bottom < l.bottom || !r.height; }
$('#pill').onclick = () => { log.scrollBy({ top: log.clientHeight * .75, behavior: 'smooth' }); $('#pill').hidden = true; };
log.onscroll = () => { let t = '问文钞'; log.querySelectorAll('.qa').forEach((a, i) => { const q = $('.q', a), y = q.getBoundingClientRect(), h = log.getBoundingClientRect().top; if (y.bottom < h && a.getBoundingClientRect().bottom > h) t = turns[i].q; }); $('#title').textContent = t; };

/* ---------- 出处 ---------- */
function marked(o, qs) {                       // 把回答里引过的字句在整段里标出来（不计标点）
  const idx = [], pure = []; [...o].forEach((c, i) => { if (/[\u3400-\u9fffA-Za-z0-9]/.test(c)) { idx.push(i); pure.push(c); } });
  const p = pure.join(''), on = new Array(o.length).fill(false);
  qs.forEach((q) => q.split(/…+/).forEach((x) => { const y = x.replace(/[^\u3400-\u9fffA-Za-z0-9]/g, ''), a = y ? p.indexOf(y) : -1; if (a >= 0) { let e = idx[a + y.length - 1]; while (e + 1 < o.length && /[。，；！？、]/.test(o[e + 1])) e++; for (let i = idx[a]; i <= e; i++) on[i] = true; } }));
  let h = '', m = false; for (let i = 0; i < o.length; i++) { if (on[i] !== m) { h += on[i] ? '<mark>' : '</mark>'; m = on[i]; } h += esc(o[i]); } return h + (m ? '</mark>' : '');
}
function source(k, n) {
  const d = turns[k], s = d.src[n - 1], qs = d.quotes.filter((q) => q.n === n), c = qs.length ? CHK(qs[0].s, s.o) : '', e = $('#src');
  e.innerHTML = '<div class="ph"><h3>出处 ' + n + ' / ' + d.src.length + '</h3><button class="hb" id="pv"' + (n < 2 ? ' disabled' : '') + '>上一处</button><button class="hb" id="nx"' + (n >= d.src.length ? ' disabled' : '') + '>下一处</button><button class="hb side" id="cx" aria-label="关闭">' + IC.x + '</button></div>' +
    '<div class="pb"><h4>' + esc(s.title) + '</h4><div class="m">' + book(s.vol) + '　' + esc(s.juan) + '　第 ' + (s.p / 2 + 1) + ' 段</div>' +
    (c ? '<div class="st ' + c + '">' + (c === 'cut' ? '回答里引的中间有省略，整段在这里' : '回答里引的字句，与原文逐字相符') + '</div>' : '<div class="st cut">回答参考了这一段，没有直接引用</div>') +
    '<p class="o">' + marked(s.o, qs.map((q) => q.s)) + '</p><p class="tr"><b>白话今译</b>' + esc(s.t) + '</p></div>' +
    '<div class="pf"><a class="btn p" href="https://wenchao.foyue.org/a/' + s.aid + '/?p=' + s.p + '">翻到这一篇</a><small>看完按返回，会回到刚才读的地方</small></div>';
  if (!wide()) mask(closeAll); e.hidden = false;
  $('#pv').onclick = () => source(k, n - 1); $('#nx').onclick = () => source(k, n + 1); $('#cx').onclick = closeAll;
}

/* ---------- 旧问 ---------- */
function drawOld() {
  const e = $('#old'); let h = '<div class="ph"><h3>旧问</h3><button class="hb bo" aria-label="关闭">' + IC.x + '</button></div><div class="pb"><button class="btn p" id="on">另起一问</button>', g = '';
  old.forEach((o, i) => { if (o.d !== g) h += '<h5>' + (g = o.d) + '</h5>'; h += '<div class="or"><button class="a" data-i="' + i + '">' + o.q + '<small>' + (o.n > 1 ? '问了 ' + o.n + ' 题' : '') + '</small></button><button class="hb" data-x="' + i + '" aria-label="删掉这一条">删</button></div>'; });
  e.innerHTML = h + '<p class="trust">旧问只存在这台设备上，换手机就看不到。</p></div>';
  $('.bo', e).onclick = closeAll; $('#on').onclick = fresh;
  e.querySelectorAll('[data-i]').forEach((b) => { b.onclick = () => { const q = old[b.dataset.i].q; closeAll(); turns = []; log.innerHTML = ''; cur = null; if (q === D[0].q) show('answer'); else ask(q); }; });
  e.querySelectorAll('[data-x]').forEach((b) => { b.onclick = () => { const i = +b.dataset.x, o = old[i]; old.splice(i, 1); drawOld(); toast('删掉了一条', '恢复', () => { old.splice(i, 0, o); drawOld(); }); }; });
}
$('#b-old').onclick = () => { closeAll(); mask(closeAll); $('#old').hidden = false; };
function fresh() { clearTimeout(timer); closeAll(); busy(false); turns = []; log.innerHTML = ''; cur = null; $('#pill').hidden = true; state('home'); $('#text').value = ''; }
$('#new').onclick = () => { fresh(); toast('刚才的问答收进「旧问」了'); };

/* ---------- 字号 ---------- */
$('#size').onclick = () => { if ($('.pop')) return closeAll(); closeAll(); const p = document.createElement('div'); p.className = 'pop'; p.innerHTML = ['标准', '大', '特大'].map((t, i) => '<button style="font-size:' + (17 + i * 4) + 'px"' + (root.dataset.fs === String(i) ? ' class="on"' : '') + '>' + t + '</button>').join(''); app.appendChild(p); p.querySelectorAll('button').forEach((b, i) => { b.onclick = () => { root.dataset.fs = i; closeAll(); }; }); };

/* ---------- 分享 ---------- */
const load = (src) => new Promise((ok) => { if ($('script[src="' + src + '"]')) return ok(); const s = document.createElement('script'); s.src = src; s.onload = s.onerror = ok; document.head.appendChild(s); });
async function share(k, one = 3) {
  const d = turns[k]; if (one > d.quotes.length) one = 1; closeAll(); mask(closeAll);
  const e = document.createElement('div'); e.id = 'share'; e.className = 'pan'; app.appendChild(e); let my = 0;
  const draw = async () => {
    e.innerHTML = '<div class="ph"><h3>分享</h3><button class="hb" id="sx" aria-label="关闭">' + IC.x + '</button></div><div class="pb"><div class="seg"><button' + (one ? ' class="on"' : '') + '>一段原文</button><button' + (one ? '' : ' class="on"') + '>整篇问答</button></div>' + (one ? '<div class="pick"><span>选第几段</span>' + d.quotes.map((q, i) => '<button' + (i + 1 === one ? ' class="on"' : '') + '>' + (i + 1) + '</button>').join('') + '</div>' : '') + '<img alt="分享图"></div><div class="pf"><button class="btn p">保存图片</button><button class="btn">复制文字</button><button class="btn">复制链接</button></div>';
    $('#sx', e).onclick = closeAll; const g = e.querySelectorAll('.seg button'); g[0].onclick = () => { one = 1; draw(); }; g[1].onclick = () => { one = 0; draw(); };
    e.querySelectorAll('.pick button').forEach((b, i) => { b.onclick = () => { one = i + 1; draw(); }; });
    e.querySelectorAll('.pf button').forEach((b, i) => { b.onclick = () => toast(['样稿：上线后会存进相册', '样稿：上线后会复制问题、原文和出处', '样稿：链接会带着这一题'][i]); });
    const me = ++my; window.POSTER_IMG = 'img/'; await load('vendor/qrcode.js'); await load('poster.js');
    const T = (s) => (window.__conv ? window.__conv(s) : s), P = window.WenchaoPoster, Q = (one ? [d.quotes[one - 1]] : d.quotes);
    const o = { question: T(d.q), quotes: Q.map((q) => ({ s: T(q.s), title: T(d.src[q.n - 1].title), book: T(book(d.src[q.n - 1].vol)) })), says: one ? [] : d.ai.split(/(?<=\[\d\]。)/).map((x) => ({ s: T(x.replace(/\[\d\]/g, '')) })), one: !!one, note: T('问题由读者提出。AI 整理的部分仅供参考，请以《文钞》原文为准。'), url: 'https://wenchao.foyue.org/ask/?q=' + encodeURIComponent(d.q), skin: 'zhu', T };
    await P.prepare(JSON.stringify(o) + T('问文钞读者提问检索大师原文整理不是亲答印光法师扫码这一题继续由《》'), 'zhu'); if (me !== my || !e.isConnected) return; $('img', e).src = P.ai(o).toDataURL('image/png'); e.dataset.ready = 1;
  }; await draw();
}

/* ---------- 输入 ---------- */
const ta = $('#text'); ta.oninput = () => { ta.style.height = ''; if (ta.scrollHeight > ta.clientHeight + 4) ta.style.height = Math.min(ta.scrollHeight + 3, 160) + 'px'; };
ta.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(pointer:fine)').matches) { e.preventDefault(); $('#ask').requestSubmit(); } };
$('#ask').onsubmit = (e) => { e.preventDefault(); if ($('#send').classList.contains('stop')) { clearTimeout(timer); busy(false); $('#pill').hidden = true; const t = cur && ($('.tailer', cur) || $('.body', cur)); if (t) { t.innerHTML = '<div class="card"><h3>已停下</h3><div class="btns"><button class="btn p" data-q="' + esc(turns[turns.length - 1].q) + '">再问一次</button></div></div>'; wire(cur, turns.length - 1); } return; } const q = ta.value.trim(); if (!q) return ta.focus(); ta.value = ''; ta.style.height = ''; ask(q); };

/* ---------- 样稿条 ---------- */
async function show(v) {
  fresh(); fast = true; const done = () => new Promise((r) => { const t = setInterval(() => { if (!$('#send').classList.contains('stop')) { clearInterval(t); r(); } }, 20); });
  if (v !== 'home') { ask(D[0].q, ['wait', 'found', 'offline', 'none', 'broken'].includes(v) ? v : ''); if (!['wait', 'found'].includes(v)) await done(); else await new Promise((r) => setTimeout(r, 60)); }
  if (v === 'none') $('.q h2').textContent = turns[0].q = '明年的股市会涨吗？';
  if (v === 'source') source(0, 4); if (v === 'follow') { ask(D[1].q); await done(); } if (v === 'old') { mask(closeAll); $('#old').hidden = false; } if (v === 'share') await share(0);
  if (wide() && !['source', 'none', 'offline', 'wait'].includes(v)) source(turns.length - 1, 1);
  fast = false; $('#s-view').value = v; root.dataset.ready = v;
}
$('#s-view').onchange = (e) => { location.hash = e.target.value; };
for (const k of ['look', 'skin', 'theme']) $('#s-' + k).onchange = (e) => { root.dataset[k] = e.target.value; };
$('#s-tr').onchange = async (e) => { if (e.target.value) { await load('vendor/opencc.js'); await load('vendor/trad.js'); await window.WenchaoTrad.on(); window.__conv = window.WenchaoTrad.conv; } else { window.WenchaoTrad.off(); window.__conv = null; } };
const go = () => { const h = location.hash.slice(1); show([...$('#s-view').options].some((o) => o.value === h) ? h : 'home'); };
addEventListener('hashchange', go);
drawQs(); drawOld(); go();
}
