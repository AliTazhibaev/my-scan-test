// Вкладка «Написать»: кому, что и отправить. Сообщение видно клиенту в Aivo Scan, письмо — по желанию.
// Отправляет сервер (aivo-scan-pay, mail.py).
// Использует clients, esc, q, toast, ruDate, plural, DAY, auth из admin.html.
const MAIL_API = window.AIVO_PAY.finikApi.replace(/\/finik$/, '/admin/mail');
const picked = new Set();
let mailFilter = 'all', mailHistory = [], mailReady = null, mailId = null;

const MAIL_FILTERS = [
  ['all', 'Все', () => true],
  ['trial', 'Проба', c => c.status.kind === 'trial'],
  ['new', 'Новые за неделю', c => c.born && Date.now() - c.born < 7 * DAY],
  ['soon', 'Скоро кончится', c => c.status.kind === 'soon'],
  ['expired', 'Без доступа', c => c.status.kind === 'expired' || c.status.kind === 'frozen'],
  ['active', 'Работают', c => c.status.kind === 'active' || c.status.kind === 'soon']
];

const TEMPLATES = {
  own: { label: 'Свой текст', subject: '', text: 'Здравствуйте, {имя}!\n\n', service: false },
  welcome: { label: 'Новому на пробе', subject: 'Aivo Scan: с чего начать', service: false,
    text: 'Здравствуйте, {имя}!\n\nСпасибо, что попробовали Aivo Scan. Откройте приложение: https://aivoscan.work/app.html\n\nЕсли что-то непонятно, ответьте на это письмо, поможем.' },
  offer: { label: 'Предложение', subject: 'Aivo Scan: предложение для вашего цеха', service: false,
    text: 'Здравствуйте, {имя}!\n\n(напишите предложение)\n\nТарифы: https://aivoscan.work/buy.html' },
  remind: { label: 'Напоминание о доступе', subject: 'Aivo Scan: ваш доступ', service: true,
    text: 'Здравствуйте, {имя}!\n\nНапоминаем: срок вашего доступа к Aivo Scan заканчивается или уже закончился. Продлить можно здесь: https://aivoscan.work/buy.html\n\nЕсли есть вопросы, ответьте на это письмо.' },
  news: { label: 'Новости', subject: 'Aivo Scan: что нового', service: false,
    text: 'Здравствуйте, {имя}!\n\n(напишите новость)' }
};

const mailable = c => !c.admin && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.data.email || '');

// когда этому клиенту писали в последний раз
function mailedAt(uid) {
  const m = mailHistory.find(x => x.uids.includes(uid));
  return m ? 'писали ' + ruDate(new Date(m.at)) : '';
}

function mailShown() {
  const text = document.getElementById('mailSearch').value.trim().toLowerCase();
  const f = MAIL_FILTERS.find(x => x[0] === mailFilter)[2];
  return clients.filter(c => mailable(c) && f(c) && (!text || [c.email, c.data.name, c.data.phone].join(' ').toLowerCase().includes(text)));
}

function renderMail() {
  const all = clients.filter(mailable);
  for (const uid of picked) if (!all.some(c => c.uid === uid)) picked.delete(uid);
  document.getElementById('mailChips').innerHTML = MAIL_FILTERS.map(([key, label, f]) =>
    '<button class="chip" aria-pressed="' + (key === mailFilter) + '" onclick="mailFilter=\'' + key + '\'; renderMail()">' + label + ' ' + all.filter(f).length + '</button>').join('');
  const shown = mailShown();
  const every = shown.length && shown.every(c => picked.has(c.uid));
  document.getElementById('mailAll').textContent = every ? 'Снять отметки' : 'Отметить всех: ' + shown.length;
  document.getElementById('mailAll').disabled = !shown.length;
  document.getElementById('mailList').innerHTML = shown.map(c =>
    '<label class="row pick"><input type="checkbox" ' + (picked.has(c.uid) ? 'checked ' : '') + 'onchange="pickOne(\'' + q(c.uid) + '\', this.checked)">' +
    '<span class="who"><b>' + esc(c.data.name || c.email) + '</b><span>' +
    esc([c.data.name ? c.email : '', c.status.until, c.data.noNews ? 'отписался от писем' : '', mailedAt(c.uid)].filter(Boolean).join(' · ')) +
    '</span></span></label>').join('') || '<div class="calm"><b>Никого не нашлось</b>Смените фильтр или поиск.</div>';
  document.getElementById('mailBar').classList.toggle('hidden', !picked.size);
  document.getElementById('mailGo').textContent = 'Написать: ' + plural(picked.size, 'человек', 'человека', 'человек');
}

function pickOne(uid, on) { on ? picked.add(uid) : picked.delete(uid); renderMail(); }

function pickShown() {
  const shown = mailShown();
  const every = shown.every(c => picked.has(c.uid));
  shown.forEach(c => every ? picked.delete(c.uid) : picked.add(c.uid));
  renderMail();
}

// из карточки клиента: письмо только ему
function writeTo(uid) {
  closeClient();
  picked.clear(); picked.add(uid);
  showPage('mail');
  openCompose();
}

function openCompose() {
  if (!picked.size) return;
  mailId = null;
  document.getElementById('mailTemplate').innerHTML = Object.entries(TEMPLATES).map(([k, t]) => '<option value="' + k + '">' + t.label + '</option>').join('');
  applyTemplate();
  composeStep(false);
  openModal('mailModal');
}

function applyTemplate() {
  const t = TEMPLATES[document.getElementById('mailTemplate').value];
  document.getElementById('mailSubject').value = t.subject;
  document.getElementById('mailText').value = t.text;
  document.getElementById('mailService').checked = t.service;
  document.getElementById('mailByMail').checked = false;
  mailOptions();
}

function mailOptions() {
  document.getElementById('mailByMailRow').classList.toggle('hidden', !mailReady);
  document.getElementById('mailServiceRow').classList.toggle('hidden', !document.getElementById('mailByMail').checked);
}

function composeStep(preview) {
  document.getElementById('mailEdit').classList.toggle('hidden', preview);
  document.getElementById('mailPreview').classList.toggle('hidden', !preview);
  document.getElementById('mailError').textContent = '';
}

const personal = (text, name) => name ? text.split('{имя}').join(name) : text.replace(/,?[ \t]*\{имя\}/g, '');

function mailTargets() {
  const go = clients.filter(c => picked.has(c.uid));
  const byMail = document.getElementById('mailByMail').checked;
  const service = document.getElementById('mailService').checked;
  return { go, byMail, noLetter: byMail && !service ? go.filter(c => c.data.noNews) : [] };
}

function previewMail() {
  const subject = document.getElementById('mailSubject').value.trim();
  const text = document.getElementById('mailText').value.trim();
  const error = t => { document.getElementById('mailError').textContent = t; };
  if (!subject || !text) return error('Напишите тему и текст.');
  if (/\(напишите [^)]*\)/.test(text)) return error('В тексте осталась подсказка в скобках, замените её.');
  const { go, byMail, noLetter } = mailTargets();
  if (go.length > 500) return error('За один раз можно не больше 500 человек.');
  composeStep(true);
  const sample = go[0];
  document.getElementById('mailSample').innerHTML = '<b>' + esc(personal(subject, sample.data.name)) + '</b>\n\n' + esc(personal(text, sample.data.name));
  document.getElementById('mailTo').textContent = 'Кому: ' + go.slice(0, 8).map(c => c.data.name || c.email).join(', ') +
    (go.length > 8 ? ' и ещё ' + (go.length - 8) : '') + '. Увидят в Aivo Scan' + (byMail ? ' и получат письмом' : '') +
    (noLetter.length ? '. Без письма (отписались): ' + noLetter.length : '');
  document.getElementById('mailSend').textContent = 'Отправить: ' + plural(go.length, 'человеку', 'людям', 'людям');
}

async function mailApi(body, path = '') {
  const token = await auth.currentUser.getIdToken();
  const r = await fetch(MAIL_API + path, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + token, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  if (!r.ok) throw new Error({ 403: 'Сервер не узнал вас как админа.', 503: 'Почта на сервере ещё не подключена, снимите галочку «письмом».' }[r.status] || 'Сервер ответил ошибкой ' + r.status);
  return r.json();
}

async function sendMail() {
  const btn = document.getElementById('mailSend');
  btn.disabled = true;
  mailId = mailId || crypto.randomUUID(); // повтор после обрыва связи не отправит второй раз
  try {
    const done = await mailApi({
      id: mailId, uids: mailTargets().go.map(c => c.uid),
      subject: document.getElementById('mailSubject').value.trim(),
      text: document.getElementById('mailText').value.trim(),
      service: document.getElementById('mailService').checked,
      mail: document.getElementById('mailByMail').checked
    });
    closeModal('mailModal');
    toast('Отправлено: ' + plural(done.total, 'человеку', 'людям', 'людям'));
    picked.clear();
    await loadMail();
  } catch (e) {
    document.getElementById('mailError').textContent = e.message === 'Failed to fetch' ? 'Нет связи с сервером. Нажмите ещё раз: дважды не отправится.' : e.message;
  }
  btn.disabled = false;
}

let mailTimer = null;
async function loadMail() {
  clearTimeout(mailTimer);
  const note = document.getElementById('mailNote');
  try {
    const data = await mailApi();
    mailHistory = data.mailings;
    mailReady = data.ready;
    note.textContent = '';
  } catch (e) {
    note.textContent = 'История и отправка недоступны: ' + (e.message === 'Failed to fetch' ? 'нет связи с сервером.' : e.message);
  }
  note.classList.toggle('hidden', !note.textContent);
  renderMailLog();
  renderMail();
  if (mailHistory.some(m => m.status === 'sending')) mailTimer = setTimeout(loadMail, 3000);
}

function renderMailLog() {
  const open = new Set([...document.querySelectorAll('#mailLog details[open]')].map(d => d.dataset.id));
  document.getElementById('mailLog').innerHTML = mailHistory.map(m => {
    const skipped = m.skipped.map(s => s.email + ' (' + s.why + ')').join(', ');
    const line = [ruDate(new Date(m.at)), m.hidden ? 'убрано из приложения' : 'прочитали ' + m.read.length + ' из ' + m.total,
      m.mail ? (m.status === 'sending' ? 'письма отправляются' : 'писем ушло ' + m.sent + ' из ' + m.letters) : '',
      m.failed.length ? 'не ушло ' + m.failed.length : ''].filter(Boolean).join(' · ');
    const names = m.uids.map((uid, i) => (m.read.includes(uid) ? '✓ ' : '') + m.emails[i]).join(', ');
    return '<details class="card" data-id="' + esc(m.id) + '"' + (open.has(m.id) ? ' open' : '') + '><summary><b>' + esc(m.subject) + '</b><div class="meta">' + esc(line) + '</div></summary>' +
      '<p class="mail-body">' + esc(m.text) + '</p><div class="meta">Кому (✓ — прочитал): ' + esc(names) + '</div>' +
      (m.failed.length ? '<div class="hint warn">Письмо не ушло: ' + esc(m.failed.join(', ')) + '</div>' : '') +
      (skipped ? '<div class="hint warn">Пропущены: ' + esc(skipped) + '</div>' : '') +
      (m.hidden ? '' : '<div class="actions"><button class="btn btn-danger" onclick="hideMail(\'' + q(m.id) + '\')">Убрать из приложения</button></div>') + '</details>';
  }).join('') || '<div class="calm">Пока ничего не отправляли.</div>';
}

async function hideMail(id) {
  if (!confirm('Убрать это сообщение у всех получателей? Уже отправленные письма это не вернёт.')) return;
  try {
    await mailApi({ id }, '/hide');
    toast('Убрано');
    loadMail();
  } catch (e) { toast('❌ ' + e.message); }
}
