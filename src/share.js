// Ссылка для согласования: мебельщик отправляет клиенту/дизайнеру ссылку, тот смотрит модель
// без входа и нажимает «Согласовать» или «Есть замечания». Данные лежат в Firestore (shares/{код}).
// Ссылка: клиент должен открыть её в течение суток, после первого открытия она живёт 30 минут (посмотрел и всё).
// На один проект — одна ссылка. Её можно отключить раньше.

const WAIT_MS = 24 * 3600000, VIEW_MS = 1800000;
// жива ли ссылка сейчас: {live, text}
function stateOf(rec) {
  const now = Date.now();
  if (rec.off) return { live: false, text: 'Ссылка отключена.' };
  if (rec.opened) {
    const left = Math.ceil((rec.opened + VIEW_MS - now) / 60000);
    return left > 0 ? { live: true, text: 'Открыли: ' + (rec.n || 1) + ' из 2. Просмотр закроется через ' + left + ' мин.' } : { live: false, text: 'Ссылка закрылась: после открытия она действует 30 минут.' };
  }
  return now < rec.exp ? { live: true, text: 'Клиент ещё не открывал. После первого открытия ссылка действует 30 минут.' } : { live: false, text: 'Ссылка закрылась: её не открыли за сутки.' };
}
let box = null;

function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

async function gzipB64(text) {
  const st = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  const buf = new Uint8Array(await new Response(st).arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  return btoa(bin);
}

function token() {
  const a = new Uint8Array(24);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('');
}

function ensureBox() {
  if (box) return box;
  box = document.createElement('div');
  box.className = 'modal hidden confirm-modal';
  box.innerHTML = '<div class="modal-box confirm-box" style="max-width:440px;width:92%"><div class="share-body"></div>' +
    '<div class="confirm-actions"><button type="button" class="modal-btn secondary share-close">Закрыть</button></div></div>';
  document.body.appendChild(box);
  box.querySelector('.share-close').onclick = () => box.classList.add('hidden');
  box.addEventListener('click', (e) => { if (e.target === box) box.classList.add('hidden'); });
  return box;
}

const LS = 'aivoShares';
const loadMap = () => { try { return JSON.parse(localStorage.getItem(LS) || '{}'); } catch (e) { return {}; } };

export async function openShare(opts) {
  // opts: { db, auth, getText, title, projectKey, toast }
  const b = ensureBox();
  const body = b.querySelector('.share-body');
  b.classList.remove('hidden');
  const user = opts.auth.currentUser;
  if (!user) { body.innerHTML = '<p style="margin-bottom:14px">Войдите в аккаунт, чтобы поделиться проектом.</p>'; return; }
  const map = loadMap();
  let known = map[opts.projectKey];
  // состояние берём из базы (там время открытия клиентом); нет сети — по памяти устройства
  try {
    const q = await opts.db.collection('shares').where('ownerUid', '==', user.uid).where('projectKey', '==', opts.projectKey).limit(1).get();
    if (q.size) { const x = q.docs[0].data(); known = { id: q.docs[0].id, exp: x.expiresAt.toMillis(), opened: x.v1At && x.v1At.toMillis ? x.v1At.toMillis() : 0, n: (x.v1 ? 1 : 0) + (x.v2 ? 1 : 0), off: x.revoked === true }; }
  } catch (e) {}
  if (known) return showLink(body, opts, known);
  body.innerHTML = '<h3 style="margin-bottom:8px">Поделиться для согласования</h3>' +
    '<p style="opacity:.8;margin-bottom:14px;line-height:1.4">Клиент или дизайнер откроет ссылку без входа, посмотрит модель и нажмёт «Согласовать» или «Есть замечания». Клиент открывает её без входа: ссылку откроют не больше двух человек. После первого открытия просмотр идёт 30 минут, потом закрывается. Ссылка делается один раз для проекта.</p>' +
    '<button type="button" class="modal-btn share-make" style="width:100%">Создать ссылку</button>';
  body.querySelector('.share-make').onclick = async function () {
    this.disabled = true; this.textContent = 'Создаю…';
    try {
      const model = await gzipB64(opts.getText());
      if (model.length > 850000) throw new Error('Проект слишком большой для ссылки');
      const id = token();
      const exp = new Date(Date.now() + WAIT_MS);
      await opts.db.collection('shares').doc(id).set({
        ownerUid: user.uid, projectKey: String(opts.projectKey || ''), title: opts.title || 'Проект', model,
        createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        expiresAt: firebase.firestore.Timestamp.fromDate(exp), revoked: false
      });
      const rec = { id, exp: exp.getTime() };
      map[opts.projectKey] = rec;
      localStorage.setItem(LS, JSON.stringify(map));
      showLink(body, opts, rec);
    } catch (e) {
      body.innerHTML = '<p>❌ ' + esc(e && e.message ? e.message : 'Не получилось создать ссылку') + '</p>';
    }
  };
}

function showLink(body, opts, rec) {
  // Ссылка всегда на сайт: внутри приложения (Android/iPhone) location.origin — это «localhost», такая ссылка у клиента не откроется.
  const base = /(^|\.)aivoscan\.work$/.test(location.hostname) ? location.origin : 'https://aivoscan.work';
  const url = base.replace(/\/$/, '') + '/view.html#' + rec.id;
  const st = stateOf(rec);
  if (!st.live) {
    body.innerHTML = '<h3 style="margin-bottom:8px">Ссылка для клиента</h3>' +
      '<p style="opacity:.8;margin-bottom:12px;line-height:1.4">' + st.text + ' Для этого проекта ссылка делается один раз.</p>' +
      '<div class="share-res" style="margin-bottom:6px;font-size:14px;line-height:1.4">Ответы клиента: загружаю…</div>';
    return loadResponses(body, opts, rec);
  }
  body.innerHTML = '<h3 style="margin-bottom:8px">Ссылка для клиента</h3>' +
    '<input readonly class="share-url" value="' + esc(url) + '" style="width:100%;padding:11px;border-radius:10px;border:1px solid #3b5d7c;background:transparent;color:inherit;margin-bottom:10px">' +
    '<div style="display:flex;gap:8px;margin-bottom:6px"><button type="button" class="modal-btn share-copy" style="flex:1">Копировать</button>' +
    (navigator.share ? '<button type="button" class="modal-btn share-send" style="flex:1">Отправить</button>' : '') + '</div>' +
    '<p style="opacity:.7;font-size:13px;margin-bottom:12px">' + esc(st.text) + '</p>' +
    '<div class="share-res" style="margin-bottom:12px;font-size:14px;line-height:1.4">Ответы клиента: загружаю…</div>' +
    '<button type="button" class="modal-btn secondary share-off" style="width:100%">Отключить ссылку</button>';
  body.querySelector('.share-copy').onclick = () => {
    const i = body.querySelector('.share-url'); i.select();
    (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(() => opts.toast('Ссылка скопирована'), () => { document.execCommand('copy'); opts.toast('Ссылка скопирована'); });
  };
  const sn = body.querySelector('.share-send');
  if (sn) sn.onclick = () => navigator.share({ title: opts.title || 'Проект', url }).catch(() => {});
  body.querySelector('.share-off').onclick = async () => {
    try {
      await opts.db.collection('shares').doc(rec.id).update({ revoked: true });
      const m = loadMap(); m[opts.projectKey] = { id: rec.id, exp: rec.exp, off: true }; localStorage.setItem(LS, JSON.stringify(m));
      body.innerHTML = '<p>Ссылка отключена. Клиент её больше не откроет, новую для этого проекта сделать нельзя.</p>';
    } catch (e) { opts.toast('❌ Не удалось отключить'); }
  };
  loadResponses(body, opts, rec);
}

function loadResponses(body, opts, rec) {
  opts.db.collection('shares').doc(rec.id).collection('responses').orderBy('createdAt', 'desc').limit(30).get().then((s) => {
    const el = body.querySelector('.share-res');
    if (!s.size) { el.textContent = 'Ответов пока нет.'; return; }
    el.innerHTML = s.docs.map((d) => {
      const x = d.data(); const t = x.createdAt && x.createdAt.toDate ? x.createdAt.toDate().toLocaleString('ru-RU') : '';
      return '<div style="margin-bottom:8px;padding:8px 10px;border-radius:10px;background:' + (x.status === 'approved' ? '#12a87422' : '#e0a02022') + '">' +
        '<b>' + (x.status === 'approved' ? '✓ Согласовано' : '✎ Замечания') + '</b> — ' + esc(x.name) + ' <span style="opacity:.6">' + esc(t) + '</span>' +
        (x.comment ? '<div>' + esc(x.comment) + '</div>' : '') + '</div>';
    }).join('');
  }).catch(() => { body.querySelector('.share-res').textContent = 'Ответы пока недоступны.'; });
}
