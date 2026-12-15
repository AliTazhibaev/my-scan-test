// Ссылка для согласования: мебельщик отправляет клиенту/дизайнеру ссылку, тот смотрит модель
// без входа и нажимает «Согласовать» или «Есть замечания». Данные лежат в Firestore (shares/{код}).
// Ссылка действует 30 дней, её можно отключить.

const DAYS = 30;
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
  if (!user) { body.innerHTML = '<p>Войдите в аккаунт, чтобы поделиться проектом.</p>'; return; }
  const map = loadMap();
  const known = map[opts.projectKey];
  if (known) return showLink(body, opts, known);
  body.innerHTML = '<h3 style="margin-bottom:8px">Поделиться для согласования</h3>' +
    '<p style="opacity:.8;margin-bottom:14px;line-height:1.4">Клиент или дизайнер откроет ссылку без входа, посмотрит модель и нажмёт «Согласовать» или «Есть замечания». Ссылка действует ' + DAYS + ' дней.</p>' +
    '<button type="button" class="modal-btn share-make" style="width:100%">Создать ссылку</button>';
  body.querySelector('.share-make').onclick = async function () {
    this.disabled = true; this.textContent = 'Создаю…';
    try {
      const model = await gzipB64(opts.getText());
      if (model.length > 850000) throw new Error('Проект слишком большой для ссылки');
      const id = token();
      const exp = new Date(Date.now() + DAYS * 86400000);
      await opts.db.collection('shares').doc(id).set({
        ownerUid: user.uid, title: opts.title || 'Проект', model,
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
  const left = Math.max(0, Math.ceil((rec.exp - Date.now()) / 86400000));
  body.innerHTML = '<h3 style="margin-bottom:8px">Ссылка для клиента</h3>' +
    '<input readonly class="share-url" value="' + esc(url) + '" style="width:100%;padding:11px;border-radius:10px;border:1px solid #3b5d7c;background:transparent;color:inherit;margin-bottom:10px">' +
    '<div style="display:flex;gap:8px;margin-bottom:6px"><button type="button" class="modal-btn share-copy" style="flex:1">Копировать</button>' +
    (navigator.share ? '<button type="button" class="modal-btn share-send" style="flex:1">Отправить</button>' : '') + '</div>' +
    '<p style="opacity:.7;font-size:13px;margin-bottom:12px">Осталось дней: ' + left + '</p>' +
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
      const m = loadMap(); delete m[opts.projectKey]; localStorage.setItem(LS, JSON.stringify(m));
      body.innerHTML = '<p>Ссылка отключена. Клиент её больше не откроет.</p>';
    } catch (e) { opts.toast('❌ Не удалось отключить'); }
  };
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
