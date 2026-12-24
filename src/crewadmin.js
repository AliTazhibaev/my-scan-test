// ============================================================
// МИНИ-АДМИН: одна ссылка на один проект для сборщиков.
// Сколько человек помещается (5 или 10), решает главный админ: users/{uid}.crewSeats.
// ============================================================
import { lock, randomCode } from './crew.js';
import { askConfirm } from './dialog.js';

const KEYS = 'aivoCrewKeys';     // ключи ссылок: только на устройстве, где ссылку создали
const loadKeys = () => { try { return JSON.parse(localStorage.getItem(KEYS) || '{}'); } catch (e) { return {}; } };
function saveKey(id, key) {
  const k = loadKeys();
  if (key) k[id] = key; else delete k[id];
  try { localStorage.setItem(KEYS, JSON.stringify(k)); } catch (e) {}
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let box = null, off = null, opts = null, rows = [], openIds = new Set();

function urlOf(id, key) {
  const base = /(^|\.)aivoscan\.work$/.test(location.hostname) ? location.origin : 'https://aivoscan.work';
  return base + '/app.html#p=' + id + '.' + key;
}
function close() {
  box.classList.add('hidden');
  if (off) { off(); off = null; }
}
function ensureBox() {
  if (box) return;
  box = document.createElement('div');
  box.className = 'modal hidden confirm-modal';
  box.innerHTML = '<div class="modal-box confirm-box crew-box" role="dialog" aria-modal="true" aria-label="Ссылки для сборщиков"><div class="share-body"></div>' +
    '<div class="confirm-actions"><button type="button" class="modal-btn secondary confirm-cancel">Закрыть окно</button></div></div>';
  document.body.appendChild(box);
  box.querySelector('.confirm-cancel').onclick = close;
  box.addEventListener('click', (e) => {
    if (e.target === box) { close(); return; }
    const b = e.target.closest('[data-act]');
    if (b) act(b);
  });
}

// opts: { db, uid, seats, project: { text, title, key } | null, toast }
export function openCrewAdmin(o) {
  opts = o;
  ensureBox();
  box.classList.remove('hidden');
  body().innerHTML = '<h3>Ссылки для сборщиков</h3><p class="share-text">Загружаю…</p>';
  if (off) off();
  off = opts.db.collection('crews').where('ownerUid', '==', opts.uid).onSnapshot((s) => {
    rows = s.docs.map((d) => Object.assign({ id: d.id }, d.data())).filter((r) => !r.revoked)
      .sort((a, b) => (b.createdAt ? b.createdAt.toMillis() : 9e15) - (a.createdAt ? a.createdAt.toMillis() : 9e15));
    paint();
  }, () => { body().innerHTML = '<h3>Ссылки для сборщиков</h3><p class="share-text">Не загрузилось. Проверьте интернет и откройте окно ещё раз.</p>'; });
}
const body = () => box.querySelector('.share-body');

function when(t) {
  if (!t || !t.toDate) return 'сейчас';
  return t.toDate().toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}
function card(r) {
  const key = loadKeys()[r.id], seats = Object.entries(r.seats || {});
  let h = '<p class="share-state">Занято мест: ' + seats.length + ' из ' + r.max + '</p>';
  if (key) {
    h += '<input readonly class="share-url" aria-label="Ссылка для сборщиков" value="' + esc(urlOf(r.id, key)) + '">' +
      '<div class="share-row"><button type="button" class="modal-btn" data-act="wa" data-id="' + r.id + '">В WhatsApp</button>' +
      '<button type="button" class="modal-btn secondary" data-act="copy" data-id="' + r.id + '">Копировать</button></div>';
  } else {
    h += '<p class="share-text">Ссылка видна только на том устройстве, где вы её создали.</p>';
  }
  h += seats.length
    ? '<ul class="crew-seats">' + seats.map(([uid, s]) => '<li><span><b>' + esc(s.n) + '</b><small>' + esc(s.d) + ', был(а) ' + esc(when(s.at)) + '</small></span>' +
      '<button type="button" class="crew-kick" data-act="kick" data-id="' + r.id + '" data-uid="' + esc(uid) + '" aria-label="Убрать: ' + esc(s.n) + '">Убрать</button></li>').join('') + '</ul>'
    : '<p class="share-text">Пока никто не открывал.</p>';
  return h + '<button type="button" class="modal-btn secondary crew-end" data-act="end" data-id="' + r.id + '">Заказ сдан, закрыть ссылку</button>';
}
function paint() {
  const p = opts.project, cur = p && rows.find((r) => r.projectKey === p.key), rest = rows.filter((r) => r !== cur);
  let h = '<h3>' + (p ? esc(p.title) : 'Ссылки для сборщиков') + '</h3>';
  if (!p) h += '<p class="share-text">Чтобы создать ссылку, сначала откройте проект.</p>';
  else if (cur) h += card(cur);
  else h += '<p class="share-text">По одной ссылке этот проект откроют до ' + opts.seats + ' человек, без почты и пароля. Файл Базиса остаётся у вас: сборщики видят только модель.</p>' +
    '<button type="button" class="modal-btn" data-act="make">Создать ссылку</button>';
  if (rest.length) h += '<h3 class="crew-rest">Другие проекты</h3>' + rest.map((r) =>
    '<details class="crew-card" data-id="' + r.id + '"' + (openIds.has(r.id) ? ' open' : '') + '><summary><b>' + esc(r.title) + '</b><span>' + Object.keys(r.seats || {}).length + ' из ' + r.max + '</span></summary>' + card(r) + '</details>').join('');
  body().innerHTML = h;
  body().querySelectorAll('details').forEach((d) => { d.ontoggle = () => { if (d.open) openIds.add(d.dataset.id); else openIds.delete(d.dataset.id); }; });
}

async function act(b) {
  const id = b.dataset.id, r = rows.find((x) => x.id === id), col = opts.db.collection('crews');
  const F = firebase.firestore;
  if (b.dataset.act === 'make') {
    b.disabled = true; b.textContent = 'Создаю…';
    try {
      const nid = randomCode(24), key = randomCode(32), p = opts.project;
      const bytes = await lock(p.text, key);
      if (bytes.length > 990000) throw new Error('Проект слишком большой для ссылки');
      saveKey(nid, key);
      const w = opts.db.batch();
      w.set(col.doc(nid), {
        ownerUid: opts.uid, projectKey: String(p.key), title: String(p.title || 'Проект').slice(0, 200), max: opts.seats,
        revoked: false, seats: {}, blocked: [], createdAt: F.FieldValue.serverTimestamp()
      });
      w.set(col.doc(nid).collection('model').doc('data'), { b: F.Blob.fromUint8Array(bytes) });
      await w.commit();
    } catch (e) {
      b.disabled = false; b.textContent = 'Создать ссылку';
      opts.toast('❌ ' + (e && e.code === 'permission-denied' ? 'Нет права создавать ссылки или закончился срок доступа' : e && !e.code ? e.message : 'Не получилось. Проверьте интернет'));
    }
    return;
  }
  if (!r) return;
  const key = loadKeys()[id];
  if (b.dataset.act === 'copy') {
    const i = b.closest('.share-row').previousElementSibling;
    try { await navigator.clipboard.writeText(urlOf(id, key)); } catch (e) { i.select(); document.execCommand('copy'); }
    opts.toast('Ссылка скопирована');
  }
  if (b.dataset.act === 'wa') {
    window.open('https://wa.me/?text=' + encodeURIComponent('Проект «' + r.title + '» для сборки. Откройте ссылку и напишите своё имя: ' + urlOf(id, key)), '_blank', 'noopener');
  }
  try {
    if (b.dataset.act === 'kick') {
      const uid = b.dataset.uid;
      if (!await askConfirm('Убрать «' + r.seats[uid].n + '»? Проект на этом телефоне закроется, место освободится.', { ok: 'Убрать', danger: true })) return;
      await col.doc(id).update(new F.FieldPath('seats', uid), F.FieldValue.delete(), 'blocked', F.FieldValue.arrayUnion(uid));
      opts.toast('Место освободилось');
    }
    if (b.dataset.act === 'end') {
      if (!await askConfirm('Закрыть ссылку на «' + r.title + '»? У всех сборщиков проект закроется, модель удалится с сервера. Ваш файл останется у вас.', { ok: 'Закрыть ссылку', danger: true })) return;
      const w = opts.db.batch();
      w.update(col.doc(id), { revoked: true });
      w.delete(col.doc(id).collection('model').doc('data'));
      await w.commit();
      saveKey(id, null);
      opts.toast('Ссылка закрыта');
    }
  } catch (e) { opts.toast('❌ Не получилось. Проверьте интернет'); }
}

// Главный админ поменял 5 на 10 (или обратно): обновляем число в уже созданных ссылках.
export async function syncSeats(db, uid, seats) {
  const s = await db.collection('crews').where('ownerUid', '==', uid).get();
  await Promise.all(s.docs.filter((d) => !d.data().revoked && d.data().max !== seats).map((d) => d.ref.update({ max: seats })));
}
