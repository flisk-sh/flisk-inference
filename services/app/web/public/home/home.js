// The home page (docs/adr/0009). home.html holds the text; this file draws the lists from data.js and runs the motion.
// Chinese: the server puts window.ZH (src/home-zh.ts) in the page at /zh/, and T() swaps every string that has an entry there.
import { LOGO, KINDS, DRIFT, ADDRESSES, RECEIPT, APPS, JOBS, FREE_DAY, MAKERS, CALLS } from './data.js';

const REDUCED = matchMedia('(prefers-reduced-motion: reduce)');
const T = (s) => window.ZH?.[s] ?? s, F = (s, vars) => T(s).replace(/\{(\w+)\}/g, (_, k) => vars[k]);
const LOCALE = window.ZH ? 'zh-CN' : 'en';
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const still = () => REDUCED.matches, wait = (ms) => new Promise((r) => setTimeout(r, ms));
const logo = (id) => id === 'flisk' ? '/icon.svg' : LOGO[id] ? `/vendor/maker-logos/${LOGO[id]}.svg` : '';
const mark = (id, name = id) => `<span class="logo">${logo(id) ? `<img src="${logo(id)}" alt="">` : esc(name.slice(0, 2))}</span>`;
const runs = {}, begin = (k) => { const id = (runs[k] = (runs[k] || 0) + 1); return () => runs[k] === id; };
const seen = (el, f, at = 0.2) => { const o = new IntersectionObserver(([e]) => { if (e.isIntersecting) { o.disconnect(); el.classList.add('seen'); f?.(); } }, { threshold: at }); o.observe(el); };
const choose = (box, names, pick, first = 0) => {
  box.innerHTML = names.map((n, i) => `<button type="button" aria-pressed="${i === first}">${esc(T(n))}</button>`).join('');
  $$('button', box).forEach((b, i, all) => b.addEventListener('click', () => { all.forEach((x) => x.setAttribute('aria-pressed', x === b)); pick(i); }));
};

// ---- hero: one request after another, each to another kind of model
{
  const stage = $('#stage'), svg = $('.wires', stage), cv = $('#tile'), app = $('#app'), key = $('#key'), say = $('#say'), box = $('#kinds'), NS = 'http://www.w3.org/2000/svg';
  box.innerHTML = KINDS.map((k) => { let t = DRIFT[k.id]; while (t.length < 6) t = [...t, ...t]; const row = t.map((m) => mark(m)).join(''); return `<button type="button" class="kind" style="--c:${k.color}"><span class="led"></span><span class="nm">${esc(T(k.name))}</span><span class="drift" aria-hidden="true"><div style="--t:${t.length * 4.2}s">${row}${row}</div></span></button>`; }).join('');
  const rows = $$('.kind', box), leds = rows.map((r) => $('.led', r));
  const add = (c) => { const p = document.createElementNS(NS, 'path'); if (c) { p.setAttribute('class', 'on'); p.style.setProperty('--c', c); } svg.append(p); return p; };
  const line = add(), wires = KINDS.map(() => add());
  const draw = () => {
    const o = svg.getBoundingClientRect(), at = (e) => { const r = e.getBoundingClientRect(); return { l: r.left - o.left, r: r.right - o.left, t: r.top - o.top, b: r.bottom - o.top, x: r.left - o.left + r.width / 2, y: r.top - o.top + r.height / 2 }; };
    const a = at(app), c = at(cv), w = c.r - c.l; line.setAttribute('d', `M${a.r} ${a.y}L${c.l + w * 0.2} ${a.y}`);
    leds.forEach((l, i) => {
      const e = at(l);
      if (e.l > c.r - w * 0.25) { const x = c.r - w * 0.2, m = (e.l - x) * 0.55; wires[i].setAttribute('d', `M${x} ${c.y}C${x + m} ${c.y} ${e.l - m - 8} ${e.y} ${e.l - 8} ${e.y}`); }
      else { const x = e.l - 17, y = c.b - w * 0.1; wires[i].setAttribute('d', `M${c.x} ${y}C${c.x} ${y + 46} ${x} ${y + 4} ${x} ${y + 64}L${x} ${e.y - 11}Q${x} ${e.y} ${x + 11} ${e.y}`); }
    });
  };
  new ResizeObserver(draw).observe(stage); void document.fonts?.ready.then(draw);
  // a short bright dash that runs along a wire
  const send = (path, color, live, ms) => new Promise((done) => {
    const n = path.getTotalLength(), d = add(color); d.classList.add('dash'); d.setAttribute('d', path.getAttribute('d')); const L = 34, t0 = performance.now();
    const step = (now) => { const k = Math.min(1, Math.max(0, now - t0) / ms), e = k < 0.5 ? 2 * k * k : 1 - (2 - 2 * k) ** 2 / 2; if (k === 1 || !live()) { d.remove(); return done(); } d.style.strokeDasharray = `${L} ${n + L}`; d.style.strokeDashoffset = L - e * (n + L); requestAnimationFrame(step); };
    d.style.strokeDasharray = `0 ${n}`; requestAnimationFrame(step);
  });
  const light = (i) => { rows.forEach((r, n) => r.classList.toggle('on', n === i)); wires.forEach((w, n) => { w.setAttribute('class', n === i ? 'on' : ''); w.style.setProperty('--c', KINDS[n].color); }); if (i >= 0) svg.append(wires[i]); };
  const tell = (i) => { const k = KINDS[i], names = k.models.map((m) => m[0]); say.style.setProperty('--c', k.color); say.innerHTML = `<b>${esc(T(k.name))}:</b> ${esc(T(names[0]).split(/[,，]/)[0])} ${esc(T(k.does))}`; };
  const go = async (first, stay) => {
    const live = begin('hero');
    if (still()) { light(first); tell(first); return; }
    for (let i = first; live(); i = (i + 1) % KINDS.length) {
      while (document.hidden && live()) await wait(400);
      const c = KINDS[i].color; light(-1);
      app.classList.add('hit'); await wait(110); app.classList.remove('hit'); key.classList.add('hit');
      await send(line, c, live, 520); key.classList.remove('hit'); if (!live()) return;
      g3d?.kick(c); await wait(170); await send(wires[i], c, live, 620); if (!live()) return;
      light(i); tell(i); await wait(i === first && stay ? 4200 : 1500);
    }
  };
  rows.forEach((r, i) => r.addEventListener('click', () => void go(i, true)));
  cv.addEventListener('click', () => void go((rows.findIndex((r) => r.classList.contains('on')) + 1) % KINDS.length));
  // The glass tile needs three.js (150 KB on the wire), so it comes after the page itself. Until then, and with no WebGL, the flat star stands in.
  let g3d = null;
  const script = (src) => new Promise((ok, no) => document.head.append(Object.assign(document.createElement('script'), { src, onload: ok, onerror: no })));
  const load = () => script('/vendor/three-0.128.0/three.min.js')
    .then(() => import('./tile.js')).then(({ tile }) => { g3d = tile(cv, REDUCED); if (g3d) cv.classList.add('live'); }).catch(() => {});
  if (document.readyState === 'complete') void load(); else addEventListener('load', load);
  tell(0); draw(); void go(0);
}

// ---- every model
{
  const all = new Set(KINDS.flatMap((k) => k.models.map((m) => m[4] || m[0])).filter((n) => !/^-$|^4 of/.test(n)));
  const num = (el, n) => { el.textContent = n; seen(el, () => { if (still()) return; const t0 = performance.now(), f = (now) => { const k = Math.min(1, Math.max(0, now - t0) / 900); el.textContent = Math.round(n * (1 - (1 - k) ** 3)); if (k < 1) requestAnimationFrame(f); }; requestAnimationFrame(f); }, 1); };
  num($('[data-count]'), all.size); num($('[data-makers]'), MAKERS.length);
  $('#dir').innerHTML = KINDS.map((k) => `<div style="--c:${k.color}"><div><h3><span class="led"></span>${esc(T(k.name))}</h3><p class="cap">${esc(T(k.does))}</p></div><ul>${k.models.map(([n, m, p, a, by], i) => `<li style="--i:${i}">${mark(m, n)}<div><b>${esc(T(n))}</b>${by && by !== '-' ? `<span class="p">${esc(T(by))}</span>` : ''}<span class="p${/free/.test(p) ? ' g' : ''}">${esc(a ? F('called by {app}', { app: a }) : T(p))}</span></div></li>`).join('')}</ul></div>`).join('');
  $$('#dir>div').forEach((d) => seen(d));
  $('#makers').innerHTML = MAKERS.map(([n, m]) => `<li>${mark(m, n)}${esc(n)}</li>`).join('');
}

// ---- prices
$('#addr').innerHTML = ADDRESSES.map(([n, m, u], i) => `<li style="--i:${i}">${mark(m, n)}${esc(n)}<span>${esc(u)}</span></li>`).join('');
$('#rcpt').innerHTML = RECEIPT.map(([c, n, m, p], i) => `<div class="r" style="--i:${i}">${esc(c)} <img src="${logo(m)}" alt=""><em>${esc(n)}</em><span>${esc(T(p))}</span></div>`).join('');
seen($('.duo'), null, 0.35);
$('#apps').innerHTML = APPS.map(([n, i, m, t, d]) => `<li><div class="thumb${d ? ' dk' : ''}"><img src="/home/apps/${i}.svg" alt=""><span>${esc(m)}</span></div><b>${esc(n)}</b><p>› ${esc(T(t))}</p></li>`).join('');

// ---- routing
{
  let job = 0, busy = new Set([0]);
  const box = $('#j-rows'), list = $('#j-list'), mode = $('#j-mode');
  list.insertAdjacentHTML('beforeend', JOBS.map((j, i) => `<button type="button" aria-pressed="${!i}"><b>${esc(T(j.name))}</b><i>${j.order.length}</i><small>${esc(F('{model} first', { model: j.order[0][0] }))}</small></button>`).join(''));
  const show = () => {
    const j = JOBS[job]; $('#j-name').textContent = T(j.name); $('#j-by').textContent = F('{n} models · asked by {app}', { n: j.order.length, app: j.by }); $('#j-note').textContent = `${T(j.note)} ${T('Tap a model to make it busy.')}`;
    box.innerHTML = j.order.map(([n, m], i) => `<button type="button" class="mr" aria-pressed="false"><span>0${i + 1}</span>${mark(m, n)}<b>${esc(n)}</b><span class="ticks"><i></i></span><span class="res"></span></button>`).join('');
    $$('.mr', box).forEach((r, i) => r.addEventListener('click', () => { if (busy.has(i)) busy.delete(i); else busy.add(i); void run(); }));
    void run();
  };
  const run = async () => {
    const live = begin('job'), rows = $$('.mr', box), set = (i, c, t) => { rows[i].className = 'mr ' + c; $('.res', rows[i]).textContent = T(t); };
    rows.forEach((r, i) => { set(i, '', 'waiting'); r.setAttribute('aria-pressed', busy.has(i)); });
    $$('button', mode).forEach((b, i) => b.setAttribute('aria-pressed', i === (busy.size === 0 ? 0 : busy.size === 1 && busy.has(0) ? 1 : busy.size >= rows.length ? 2 : -1)));
    for (let i = 0; i < rows.length; i++) {
      if (!still()) { void rows[i].offsetWidth; set(i, 'try', 'asking'); await wait(busy.has(i) ? 420 : 850); if (!live()) return; }
      if (busy.has(i)) { set(i, 'bad', 'busy'); if (!still()) await wait(260); if (!live()) return; continue; }
      set(i, 'ok', 'answers'); for (let n = i + 1; n < rows.length; n++) set(n, '', 'not needed'); return;
    }
  };
  choose(mode, ['None busy', 'First one busy', 'All busy'], (i) => { busy = new Set(i === 0 ? [] : i === 1 ? [0] : JOBS[job].order.map((_, n) => n)); void run(); }, 1);
  $$('button', list).forEach((b, i, all) => b.addEventListener('click', () => { all.forEach((x) => x.setAttribute('aria-pressed', x === b)); job = i; busy = new Set([0]); show(); }));
  show(); seen($('.board'), run, 0.3);
}

// ---- free limits, each line ten times the one below
{
  const y = (n) => Math.log10(n) / 3.5 * 100;
  $('#chart').innerHTML = [10, 100, 1000].map((n) => `<hr data-n="${n.toLocaleString(LOCALE)}" style="--y:${y(n)}%">`).join('') + FREE_DAY.map(([n, v, who], i) => `<div class="col${i ? '' : ' top'}" style="--h:${y(v)}%;--i:${i}"><i></i><b>${v.toLocaleString(LOCALE)}</b><p>${esc(T(n))}<span>${esc(T(who))}</span></p></div>`).join('');
  seen($('#chart'), null, 0.3);
  $('#use').innerHTML = [['Chat', 13, 20], ['Listen', 4, 20], ['See', 7, 10], ['Draw', 6, 6]].map(([n, a, b]) => `<li class="${a === b ? 'full' : ''}">${esc(T(n))}<span class="ticks" style="--v:${a / b * 100}%"><i></i></span><span>${a}/${b}</span></li>`).join('');
}
{
  const names = Object.keys(CALLS), put = (i) => { $('#code').innerHTML = esc(CALLS[names[i]]).replace(/&quot;(?:(?!&quot;|\n).)*&quot;/g, '<span class="s">$&</span>'); };
  choose($('#c-tabs'), names, put, 2); put(2);
  $('#code').tabIndex = 0; // long lines scroll sideways: reachable with the keyboard
}

// ---- the bar and the header
{
  // Sections of the page before this one: they live in the console now, and links to them still work.
  if (['#demos', '#jobs', '#how'].includes(location.hash)) location.replace('?section=usecases');
  document.addEventListener('click', (e) => { const t = e.target.closest('[data-to]'); if (t) document.getElementById(t.dataset.to).scrollIntoView(); });
  addEventListener('scroll', () => $('.nav').classList.toggle('on', scrollY > 60), { passive: true });
  const root = document.documentElement, lang = $('#lang');
  $('#theme').addEventListener('click', () => {
    const now = root.dataset.theme || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'), next = now === 'light' ? 'dark' : 'light';
    root.dataset.theme = next; try { localStorage.setItem('fi-theme', next); } catch { /* private window: the choice lasts for this page */ }
  });
  // The other language keeps the same query and section.
  lang.addEventListener('toggle', () => $$('a', lang).forEach((a) => { a.search = location.search; a.hash = location.hash; }));
  document.addEventListener('click', (e) => { if (!lang.contains(e.target)) lang.open = false; });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && lang.open) { lang.open = false; $('summary', lang).focus(); } });
  fetch('/api/status').then((r) => r.json()).then((s) => { $('#status').textContent = T(s.ok ? 'Model online' : 'Model offline right now'); $('#status').classList.toggle('bad', !s.ok); }).catch(() => {});
  fetch('/api/me').then((r) => (r.ok ? r.json() : null)).then((me) => { if (me?.login) $('#signin').textContent = T('Console'); }).catch(() => {});
}
