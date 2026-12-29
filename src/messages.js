// Сообщения от Aivo Scan: всплывают при входе, хранятся в меню «Сообщения». Пишутся в админке.
const API = 'https://diary.aivoscan.work/api/me/messages';
const native = () => !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
let user = null, list = [], loadedAt = 0, box = null;

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

function style() {
  if (document.getElementById('msgStyle')) return;
  const s = el('style');
  s.id = 'msgStyle';
  s.textContent = `
.msg-bg{position:fixed;inset:0;z-index:600;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;padding:16px}
.msg-card{width:100%;max-width:420px;max-height:85dvh;display:flex;flex-direction:column;background:var(--s-panel,#15181d);color:var(--text-primary,#eef1f4);border-radius:20px;padding:20px;font-size:15px;line-height:1.5;text-align:left}
.msg-scroll{overflow-y:auto;overscroll-behavior:contain}
.msg-item+.msg-item{border-top:1px solid var(--line,rgba(255,255,255,.08));margin-top:16px;padding-top:16px}
.msg-item h3{font-size:17px;margin:0 0 2px}
.msg-item small{color:var(--text-tertiary,#858e9a)}
.msg-item p{white-space:pre-wrap;overflow-wrap:anywhere;margin:8px 0 0}
.msg-item a{color:var(--accent-text,#00d4aa)}
.msg-item.new h3::before{content:'';display:inline-block;width:8px;height:8px;border-radius:4px;background:var(--accent,#00d4aa);margin-right:8px;vertical-align:middle}
.msg-ok{margin-top:16px;min-height:46px;border:0;border-radius:12px;background:var(--accent,#00d4aa);color:var(--accent-ink,#04120e);font:inherit;font-weight:700}
.msg-dot{position:relative}
.msg-dot::after{content:'';position:absolute;top:4px;right:4px;width:9px;height:9px;border-radius:5px;background:var(--danger,#f0605d)}`;
  document.head.appendChild(s);
}

// В приложении на телефоне ссылок на оплату не показываем: так требует Apple
function body(text) {
  const p = el('p');
  if (native()) text = text.split('\n').filter(line => !/buy\.html/i.test(line)).join('\n');
  text.split(/(https:\/\/[^\s]+[^\s.,;:!?)])/).forEach((part, i) => {
    if (i % 2 === 0 || native()) return p.append(part);
    const a = el('a', '', part);
    a.href = part; a.target = '_blank'; a.rel = 'noopener';
    p.append(a);
  });
  return p;
}

function close() { if (box) box.remove(); box = null; }

function show(items) {
  close();
  style();
  box = el('div', 'msg-bg');
  box.id = 'msgBox';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', 'Сообщения');
  const card = el('div', 'msg-card'), scroll = el('div', 'msg-scroll'), ok = el('button', 'msg-ok', 'Понятно');
  items.forEach(m => {
    const item = el('div', 'msg-item' + (m.read ? '' : ' new'));
    item.append(el('h3', '', m.subject), el('small', '', new Date(m.at).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })), body(m.text));
    scroll.append(item);
  });
  if (!items.length) scroll.append(el('p', '', 'Сообщений пока нет.'));
  ok.type = 'button';
  ok.addEventListener('click', () => { close(); markRead(items); });
  card.append(scroll, ok);
  box.append(card);
  document.body.append(box);
}

async function call(path, data) {
  const token = await user.getIdToken();
  const r = await fetch(API + path, {
    method: data ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + token, ...(data ? { 'content-type': 'application/json' } : {}) },
    body: data ? JSON.stringify(data) : undefined
  });
  if (!r.ok) throw new Error('messages ' + r.status);
  return r.json();
}

// кнопка в меню и точки «есть непрочитанное»
function badge() {
  const unread = list.filter(m => !m.read).length;
  let btn = document.getElementById('msgBtn');
  const actions = document.getElementById('themeToggle')?.parentElement;
  if (!btn && actions && list.length) {
    btn = el('button', 'drawer-action-btn');
    btn.id = 'msgBtn';
    btn.type = 'button';
    btn.addEventListener('click', () => show(list));
    actions.append(btn);
  }
  if (btn) {
    btn.textContent = 'Сообщения' + (unread ? ' · ' + unread : '');
    btn.hidden = !list.length;
  }
  document.getElementById('menuBtn')?.classList.toggle('msg-dot', !!unread);
}

function markRead(items) {
  const ids = items.filter(m => !m.read).map(m => m.id);
  if (!ids.length) return;
  items.forEach(m => { m.read = true; });
  badge();
  call('/read', { ids }).catch(() => {});
}

async function load() {
  if (!user) return;
  const who = user;
  loadedAt = Date.now();
  try {
    const data = await call('');
    if (user !== who) return;
    list = data.messages;
    style();
    badge();
    const fresh = list.filter(m => !m.read);
    if (fresh.length && !box) show(fresh);
  } catch (e) { /* без сети сообщения просто подождут */ }
}

/** Вызывается при каждом входе и выходе. Гостей по ссылке (без почты) не касается. */
export function watchMessages(next) {
  user = next && !next.isAnonymous ? next : null;
  list = [];
  close();
  badge();
  load();
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && Date.now() - loadedAt > 10 * 60000) load();
});
