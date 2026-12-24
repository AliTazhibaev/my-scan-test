// ============================================================
// СБОРЩИК ПО ССЫЛКЕ: app.html#p=<код>.<ключ>
// Без почты и пароля: человек пишет имя и занимает одно из мест (5 или 10, решает главный админ).
// Модель лежит на сервере зашифрованной, ключ есть только в самой ссылке.
// Лимит мест проверяет база (firestore.rules.crews), а не эта страница.
// ============================================================
const LINK = /^#p=([a-z2-9]{24})\.([a-z2-9]{32})$/;
const OFFLINE_MS = 24 * 3600000;        // без интернета открытый заказ работает сутки
const NAME_KEY = 'aivoCrewName';
const ABC = 'abcdefghijkmnpqrstuvwxyz23456789';

export function randomCode(n) {
  return Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => ABC[b % 32]).join('');
}
export function crewLink() {
  const m = LINK.exec(location.hash || '');
  return m ? { id: m[1], key: m[2] } : null;
}

// ---------- шифрование ----------
async function aesKey(secret) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('aivo-crew|' + secret));
  return crypto.subtle.importKey('raw', h, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
async function pipe(bytes, stream) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}
export async function lock(text, secret) {
  const packed = await pipe(new TextEncoder().encode(text), new CompressionStream('gzip'));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(secret), packed));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv); out.set(ct, 12);
  return out;
}
export async function unlock(bytes, secret) {
  const packed = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, await aesKey(secret), bytes.slice(12));
  return new TextDecoder().decode(await pipe(new Uint8Array(packed), new DecompressionStream('gzip')));
}

// ---------- копия на телефоне (тоже зашифрованная) ----------
function store(mode, work) {
  return new Promise((res, rej) => {
    const r = indexedDB.open('aivo-crew', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('c', { keyPath: 'id' });
    r.onerror = () => rej(r.error);
    r.onsuccess = () => {
      const t = r.result.transaction('c', mode), q = work(t.objectStore('c'));
      t.oncomplete = () => { r.result.close(); res(q && q.result); };
      t.onerror = t.onabort = () => { r.result.close(); rej(t.error); };
    };
  });
}
const readCopy = (id) => store('readonly', (s) => s.get(id)).catch(() => null);
const saveCopy = (row) => store('readwrite', (s) => s.put(row)).catch(() => {});
const dropCopy = (id) => store('readwrite', (s) => s.delete(id)).catch(() => {});

function wait(p, ms) {
  return Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('timeout')), ms))]);
}

// ---------- экран ----------
let gate = null;
function screen(title, text, extra) {
  if (!gate) {
    gate = document.createElement('div');
    gate.className = 'gate crew-gate';
    gate.setAttribute('role', 'dialog');
    gate.setAttribute('aria-modal', 'true');
    gate.innerHTML = '<div class="gate-box"><img class="crew-logo" src="logo.svg" alt="Aivo Scan" width="56" height="56">' +
      '<h2 class="gate-title"></h2><p class="gate-text"></p><div class="gate-actions"></div></div>';
    document.body.appendChild(gate);
  }
  gate.querySelector('.gate-title').textContent = title;
  gate.querySelector('.gate-text').textContent = text;
  const box = gate.querySelector('.gate-actions');
  box.innerHTML = '';
  if (extra) extra(box);
  gate.classList.add('show');
}
function button(box, label, onClick) {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'gate-btn primary'; b.textContent = label;
  b.onclick = onClick;
  box.appendChild(b);
  return b;
}
const retry = (box) => button(box, 'Проверить снова', () => location.reload());

const STOP = {
  closed: ['Ссылка закрыта', 'Заказ сдан или ссылку закрыли. Если работа ещё идёт, попросите новую ссылку у того, кто её прислал.'],
  missing: ['Ссылка неверная', 'Возможно, она скопирована не целиком. Попросите прислать её ещё раз.'],
  expired: ['Срок ссылки закончился', 'Ссылка действует 30 дней. Попросите того, кто её прислал, продлить её или прислать новую.'],
  full: ['Все места заняты', 'По этой ссылке уже работает разрешённое число человек. Попросите освободить место.'],
  blocked: ['Доступ закрыт', 'Вас убрали из этого проекта. Если это ошибка, напишите тому, кто прислал ссылку.'],
  paused: ['Доступ приостановлен', 'У цеха закончился срок доступа. Напишите тому, кто прислал ссылку.'],
  net: ['Нужен интернет', 'Подключитесь на минуту, чтобы проверить доступ. Без интернета проект работает сутки после последней проверки.'],
  setup: ['Вход по ссылке пока не включён', 'Напишите тому, кто прислал ссылку.']
};
let stopped = false;
async function stop(reason, wipe) {
  stopped = true;
  if (wipe) await dropCopy(crewLink() ? crewLink().id : '');
  const s = STOP[reason];
  // модель убираем со страницы, чтобы под окном ничего не осталось
  const app = document.getElementById('mainApp');
  if (app) app.style.display = 'none';
  screen(s[0], s[1], retry);
}

function askName(title, max, taken) {
  return new Promise((done) => {
    screen(title, 'Напишите своё имя, и проект откроется. Почта и пароль не нужны. Занято мест: ' + taken + ' из ' + max + '.', (box) => {
      const f = document.createElement('form');
      f.className = 'crew-form';
      f.innerHTML = '<label for="crewName">Ваше имя</label><input id="crewName" maxlength="40" autocomplete="given-name" enterkeyhint="go">' +
        '<button type="submit" class="gate-btn primary">Открыть проект</button>';
      const i = f.querySelector('input');
      try { i.value = localStorage.getItem(NAME_KEY) || ''; } catch (e) {}
      f.onsubmit = (e) => {
        e.preventDefault();
        const n = i.value.trim();
        if (!n) { i.focus(); return; }
        try { localStorage.setItem(NAME_KEY, n); } catch (e2) {}
        f.querySelector('button').disabled = true;
        done(n);
      };
      box.appendChild(f);
    });
  });
}

function showWho(name) {
  const w = document.createElement('div');
  w.className = 'crew-mark';
  w.setAttribute('aria-hidden', 'true');
  for (let k = 0; k < 6; k++) { const s = document.createElement('span'); s.textContent = name; w.appendChild(s); }
  document.getElementById('mainApp').appendChild(w);
}

// deps: { deviceName, showApp(), openText(text, title, id) }
export async function startCrew(deps) {
  const link = crewLink();
  document.body.classList.add('crew-mode');
  document.getElementById('loginPage').classList.remove('active');
  document.getElementById('mainApp').style.display = 'none';
  screen('Открываем проект…', 'Это займёт пару секунд.');

  // отдельный вход: не мешает обычному логину на этом же устройстве
  const app = firebase.initializeApp(firebaseConfig, 'crew');
  const cAuth = app.auth(), cDb = app.firestore();
  const ref = cDb.collection('crews').doc(link.id);
  const stamp = () => firebase.firestore.FieldValue.serverTimestamp();
  const copy = await readCopy(link.id);

  function open(text, title, name) {
    gate.classList.remove('show');
    deps.showApp();
    showWho(name);
    deps.openText(text, title, 'crew_' + link.id);
  }
  async function openOffline() {
    const age = copy ? Date.now() - copy.ok : -1;
    if (!copy || age > OFFLINE_MS || age < -600000) return stop('net');
    if (copy.exp && Date.now() > copy.exp) return stop('expired');
    let text;
    try { text = await unlock(copy.b, link.key); } catch (e) { return stop('missing'); }
    open(text, copy.title, copy.name);
    window.addEventListener('online', () => location.reload(), { once: true });
    setTimeout(() => stop('net'), OFFLINE_MS - Math.max(age, 0));
  }

  let me, head;
  try {
    me = await wait(new Promise((res, rej) => {
      const off = cAuth.onAuthStateChanged((u) => {
        off();
        if (u) res(u.uid); else cAuth.signInAnonymously().then((c) => res(c.user.uid), rej);
      }, rej);
    }), 12000);
    const d = await wait(ref.get({ source: 'server' }), 12000);
    head = d.exists ? d.data() : null;
  } catch (e) {
    const c = String((e && e.code) || '');
    if (/operation-not-allowed|admin-restricted/.test(c)) return stop('setup');
    return openOffline();
  }
  if (!head) return stop('missing', true);
  if (head.revoked) return stop('closed', true);
  if ((head.blocked || []).includes(me)) return stop('blocked', true);

  const mine = head.seats[me], taken = Object.keys(head.seats).length;
  if (!mine && taken >= head.max) return stop('full', true);
  const name = mine ? mine.n : await askName(head.title, head.max, taken);
  const checkIn = () => ref.update(new firebase.firestore.FieldPath('seats', me), { n: name, d: deps.deviceName.slice(0, 40), at: stamp() });
  // база отказала: разбираемся почему
  async function why() {
    try {
      const x = (await wait(ref.get({ source: 'server' }), 8000)).data();
      if (!x) return 'missing';
      if (x.revoked) return 'closed';
      if ((x.blocked || []).includes(me)) return 'blocked';
      if (!x.seats[me] && Object.keys(x.seats).length >= x.max) return 'full';
      if (x.expiresAt && x.expiresAt.toMillis() < Date.now()) return 'expired';
    } catch (e) {}
    return 'paused';
  }
  const denied = (e) => e && e.code === 'permission-denied';

  let bytes, text;
  try {
    await wait(checkIn(), 12000);
    const m = await wait(ref.collection('model').doc('data').get({ source: 'server' }), 30000);
    if (!m.exists) return stop('closed', true);
    bytes = m.data().b.toUint8Array();
  } catch (e) {
    if (denied(e)) return stop(await why(), true);
    return openOffline();
  }
  try { text = await unlock(bytes, link.key); } catch (e) { return stop('missing', true); }
  const keep = () => saveCopy({ id: link.id, b: bytes, title: head.title, name, ok: Date.now(), exp: head.expiresAt ? head.expiresAt.toMillis() : 0 });
  await keep();
  open(text, head.title, name);

  // закрыли ссылку или убрали человека: проект закрывается сразу
  ref.onSnapshot((d) => {
    if (stopped || d.metadata.fromCache || d.metadata.hasPendingWrites) return;
    const x = d.data();
    if (x) head = x;       // главный мог продлить срок
    if (!x || x.revoked) stop('closed', true);
    else if (!x.seats[me]) stop('blocked', true);
  }, () => {});
  setInterval(() => {
    if (stopped) return;
    if (!navigator.onLine) return;
    checkIn().then(keep,
      async (e) => { if (denied(e)) stop(await why(), true); });
  }, 20 * 60000);
  // связь пропала больше чем на сутки, а страницу не закрывали
  setInterval(async () => {
    const c = await readCopy(link.id);
    if (!stopped && c && Date.now() - c.ok > OFFLINE_MS) stop('net');
  }, 10 * 60000);
}
