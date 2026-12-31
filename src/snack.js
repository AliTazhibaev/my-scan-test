// ============================================================
// Снекбар: одно место для всех коротких сообщений. Стоит снизу, над кнопками,
// и сам находит свободную полосу: кнопки, карточку детали и поля ввода не закрывает.
// Вид — v3.css (.snack).
// ============================================================
const ICONS = {
  ok: '<path d="M5.5 12.5l4.2 4.2L18.5 8"/>',
  info: '<path d="M12 11v6"/><path d="M12 7v.01"/>',
  bad: '<path d="M12 6.5v6.5"/><path d="M12 17v.01"/>'
};
const WIDE = 1100, GAP = 12;
let el = null, now = null, since = 0, lastAsk = 0, timer = 0, watch = 0;
const queue = [];
const $ = id => document.getElementById(id);
const seen = e => !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';

function make() {
  el = document.createElement('div');
  el.id = 'customToast'; el.className = 'snack';
  el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite');
  document.body.appendChild(el);
}

// Смысл: из второго аргумента или по значку в начале текста; сами смайлики не показываем.
function parse(message, opt) {
  const raw = String(message), o = opt || {};
  const kind = o.kind || (/^❌/.test(raw) ? 'bad' : /^[✅✓🎉]/u.test(raw) ? 'ok' : 'info');
  return { kind, text: raw.replace(/^[\p{Extended_Pictographic}\u2713\uFE0F\u200D\s]+/u, ''), sub: o.sub || '' };
}
const readTime = m => Math.min(6000, (m.kind === 'bad' ? 3200 : 1900) + (m.text.length + m.sub.length) * 28);

export function showToast(message, opt) {
  if (!el) make();
  const m = parse(message, opt), t = performance.now();
  // Сообщения подряд, без нового нажатия (открытие файла), ждут очереди. Новое нажатие — новый ответ сразу.
  const together = t - lastAsk < 400;
  lastAsk = t;
  const last = queue[queue.length - 1] || now;
  if (last && last.text === m.text && last.sub === m.sub && together) return;
  if (now && (together || queue.length)) {
    queue.push(m);
    if (queue.length > 3) queue.shift();
    plan();
    return;
  }
  put(m);
}

function put(m) {
  now = m; since = performance.now();
  el.className = 'snack ' + m.kind + (el.classList.contains('show') ? ' show' : '');
  el.innerHTML = '<div class="snack-in"><i class="snack-ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICONS[m.kind] + '</svg></i><div class="snack-t"><b></b></div></div>';
  el.querySelector('b').textContent = m.text;
  if (m.sub) { const s = document.createElement('span'); s.textContent = m.sub; el.querySelector('.snack-t').appendChild(s); }
  plan();
  clearInterval(watch);
  // место ищем после того, как закроются или откроются панели этого же нажатия
  requestAnimationFrame(() => { if (now !== m) return; place(); void el.offsetWidth; el.classList.add('show'); });
  watch = setInterval(place, 120);
}
function plan() {
  clearTimeout(timer);
  const full = readTime(now), need = queue.length ? Math.min(full, 2000) : full;
  timer = setTimeout(next, Math.max(0, need - (performance.now() - since)));
}
function next() {
  if (queue.length) { put(queue.shift()); return; }
  now = null;
  el.classList.remove('show');
  clearInterval(watch);
  document.body.classList.remove('snack-room');
}

// Свободная полоса: [слева, справа, низ]. Размеры берём по разметке, а не по картинке: панель ещё едет, а место уже известно.
function spot(h) {
  const W = window.innerWidth, H = window.innerHeight, wide = W >= WIDE;
  const o = { l: 0, r: W, b: H, room: false };
  const scan = $('scannerModal');
  if (seen(scan)) {
    const v = $('scanView').getBoundingClientRect(), z = $('scanZoom');
    o.l = v.left; o.r = v.right; o.b = seen(z) ? z.getBoundingClientRect().top : v.bottom;
    return o;
  }
  const win = [...document.querySelectorAll('.modal:not(.hidden) .modal-box, .gate.show .gate-box')].filter(seen).pop();
  if (win) {
    const q = win.getBoundingClientRect();
    if (H - q.bottom < h + 2 * GAP) o.b = q.top >= h + 2 * GAP ? q.top : h + 2 * GAP;
    return o;
  }
  if (seen($('loginPage'))) return o;
  const empty = $('emptyState');
  if (seen(empty)) {
    if (!wide) o.b = empty.querySelector('.empty-formats').getBoundingClientRect().top;
    return o;
  }
  const drawer = $('drawer'), list = $('checklistPanel'), sheet = $('bottomSheet');
  if (!wide && (drawer.classList.contains('open') || seen(list))) { o.room = true; return o; } // список на это время короче
  const top = (e, add) => { if (seen(e)) o.b = Math.min(o.b, e.offsetTop + (add || 0)); };
  top(document.querySelector('.bottom-toolbar')); top($('assemblyOverlay'));
  const open = sheet.classList.contains('open') && seen(sheet);
  if (wide) {
    if (seen(drawer)) o.l = drawer.offsetLeft + drawer.offsetWidth;
    if (open) o.r = Math.min(o.r, sheet.offsetLeft);
    if (seen(list)) o.r = Math.min(o.r, list.offsetLeft);
  } else {
    top($('sceneInfo'), 14);
    if (open) top(sheet);
    o.b = Math.max(o.b, h + 2 * GAP); // карточка раскрыта во весь экран: выше неё, у верхнего края
  }
  return o;
}
function place() {
  const h = el.offsetHeight, s = spot(h), H = window.innerHeight, edge = s.b >= H;
  el.style.left = s.l + GAP + 'px';
  el.style.right = window.innerWidth - s.r + GAP + 'px';
  el.style.bottom = H - s.b + GAP + 'px';
  el.classList.toggle('edge', edge);
  document.body.style.setProperty('--snack-h', h + GAP + 'px');
  document.body.classList.toggle('snack-room', s.room && !!now);
}
