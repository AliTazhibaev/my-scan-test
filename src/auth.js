// ============================================================
// AUTH & DEVICE MANAGEMENT (extracted from app.js)
// ============================================================
// Depends on Firebase (global): firebase, auth, db

import { readPass, makePass, clearPass, evaluatePass, passNow, touchPass, daysLeft, OFFLINE_DAYS } from './license.js';
import { showToast } from './ui.js';
import { askConfirm, askPassword } from './dialog.js';
import { watchMessages } from './messages.js';
import { isNative } from './native.js';
import { crewLink, startCrew } from './crew.js';
import { tidyCrews } from './crewadmin.js';

let currentUser = null;
let crewSeats = 0;            // мест по ссылке для сборщиков (мини-админ), 0 = обычный логин
export function getCrewSeats() { return crewSeats; }
let userDeviceLimit = 5;
let loginPromise = null;      // идёт вход: проверка доступа ждёт регистрации устройства
let mainShown = false;
let gateRunning = false;
let lastRefresh = 0;
let watchTimer = null;
let warnedOffline = false;
const WA_NUMBER = '996990551884';

export function getCurrentUser() { return currentUser; }

async function getDeviceFingerprint() {
  const components = [
    navigator.userAgent, navigator.language,
    screen.width + 'x' + screen.height, screen.colorDepth,
    new Date().getTimezoneOffset(), navigator.hardwareConcurrency || 'unknown'
  ];
  const str = components.join('|');
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash = hash & hash;
  }
  return 'fp_' + Math.abs(hash).toString(36);
}

function getDeviceName() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) {
    const m = ua.match(/;\s*([^;]+)\s*Build/);
    return m ? m[1].trim() : 'Android Device';
  }
  if (/Windows/.test(ua)) return 'Windows PC';
  if (/Mac/.test(ua)) return 'Mac';
  if (/Linux/.test(ua)) return 'Linux PC';
  return 'Unknown Device';
}

async function checkDeviceLimit(user) {
  const fingerprint = await getDeviceFingerprint();
  const deviceName = getDeviceName();
  const devicesRef = db.collection('users').doc(user.uid).collection('devices');
  const deviceDoc = await devicesRef.doc(fingerprint).get();
  if (deviceDoc.exists) {
    await devicesRef.doc(fingerprint).update({
      lastAccess: firebase.firestore.FieldValue.serverTimestamp()
    });
    return { allowed: true, id: fingerprint };
  }
  const devicesSnap = await devicesRef.get();
  const deviceCount = devicesSnap.size;
  const userDoc = await db.collection('users').doc(user.uid).get();
  const limit = userDoc.data()?.deviceLimit || 5;
  userDeviceLimit = limit;
  if (deviceCount >= limit) {
    return {
      allowed: false, deviceCount, deviceLimit: limit,
      message: 'Лимит устройств исчерпан (' + deviceCount + '/' + limit + ')'
    };
  }
  await devicesRef.doc(fingerprint).set({
    name: deviceName, fingerprint,
    createdAt: firebase.firestore.FieldValue.serverTimestamp(),
    lastAccess: firebase.firestore.FieldValue.serverTimestamp()
  });
  return { allowed: true, id: fingerprint, deviceCount: deviceCount + 1, deviceLimit: limit };
}

export async function handleLogin() {
  const email = document.getElementById('authEmail').value.trim();
  const password = document.getElementById('authPassword').value;
  const errorEl = document.getElementById('loginError');
  const loginBtn = document.getElementById('loginBtn');
  let problem = '';
  if (!email || !password) problem = 'Введите email и пароль';
  else if (regMode && password.length < 6) problem = 'Пароль: не меньше 6 знаков';
  if (problem) {
    errorEl.textContent = problem;
    errorEl.classList.add('show');
    return;
  }
  loginBtn.disabled = true;
  loginBtn.querySelector('span').textContent = regMode ? 'Создаём аккаунт…' : 'Вход...';
  errorEl.classList.remove('show');
  let finishLogin;
  loginPromise = new Promise(r => { finishLogin = r; });
  try {
    const cred = regMode
      ? await auth.createUserWithEmailAndPassword(email, password)
      : await auth.signInWithEmailAndPassword(email, password);
    // Если запись не создалась (нет связи), её создаст проверка доступа.
    if (regMode) await createTrialDoc(cred.user);
    const deviceResult = await checkDeviceLimit(cred.user);
    if (!deviceResult.allowed) {
      await auth.signOut();
      throw new Error(deviceResult.message);
    }
    setStoredDeviceId(cred.user.uid, deviceResult.id);
    currentUser = cred.user;
    // Дальше доступ проверяет runGate (onAuthStateChanged).
  } catch (authErr) {
    const errMsg = authMessage(authErr);
    errorEl.textContent = errMsg;
    errorEl.classList.add('show');
  } finally {
    loginBtn.disabled = false;
    loginBtn.querySelector('span').textContent = regMode ? 'Зарегистрироваться' : 'Войти';
    finishLogin();
    loginPromise = null;
  }
}

function showLoginPage() {
  document.getElementById('loginPage').classList.add('active');
  document.getElementById('mainApp').style.display = 'none';
}

function showMainApp() {
  document.getElementById('loginPage').classList.remove('active');
  document.getElementById('mainApp').style.display = 'block';
  // Initialize 3D AFTER canvas is visible
  if (window.init3D) window.init3D();
  window.dispatchEvent(new Event('resize'));
}

// ============================================================
// ПРОВЕРКА ДОСТУПА (пропуск, см. license.js)
// ============================================================
function deviceKey(uid) { return 'aivoDeviceId_' + uid; }
function getStoredDeviceId(uid) { try { return localStorage.getItem(deviceKey(uid)); } catch (e) { return null; } }
function setStoredDeviceId(uid, id) {
  try { if (id) localStorage.setItem(deviceKey(uid), id); else localStorage.removeItem(deviceKey(uid)); } catch (e) {}
}

function withTimeout(promise, ms) {
  return Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
}

// Время сервера из заголовка Date (HEAD-запрос мимо кэша). Нет сети — ошибка.
async function fetchServerTime() {
  const r = await withTimeout(fetch('/manifest.json?t=' + Date.now(), { method: 'HEAD', cache: 'no-store' }), 6000);
  const d = Date.parse(r.headers.get('Date') || '');
  return isNaN(d) ? null : d;
}

// Время сервера через Firestore (в приложении заголовок Date у локальных файлов не годится):
// пишем отметку serverTimestamp в своё устройство и читаем её обратно.
async function firestoreTime(user) {
  const id = getStoredDeviceId(user.uid);
  if (!id) return null;
  const ref = db.collection('users').doc(user.uid).collection('devices').doc(id);
  await withTimeout(ref.update({ lastAccess: firebase.firestore.FieldValue.serverTimestamp() }), 8000);
  const d = await withTimeout(ref.get(), 8000);
  const t = d.exists && d.data().lastAccess;
  return t && t.toDate ? t.toDate().getTime() : null;
}

// Это устройство всё ещё привязано к аккаунту?
async function verifyDevice(user) {
  const ref = db.collection('users').doc(user.uid).collection('devices');
  const id = getStoredDeviceId(user.uid);
  if (id) {
    const d = await withTimeout(ref.doc(id).get(), 8000);
    if (!d.exists) return 'unlinked';
    ref.doc(id).update({ lastAccess: firebase.firestore.FieldValue.serverTimestamp() }).catch(() => {});
    return 'ok';
  }
  // Вошли до обновления: номера устройства ещё нет — находим или регистрируем.
  const r = await checkDeviceLimit(user);
  if (!r.allowed) return 'limit';
  setStoredDeviceId(user.uid, r.id);
  return 'ok';
}

// Проверка в сети: новый пропуск + устройство. Нет сети — ошибка.
async function refreshPass(user) {
  let serverNow = isNative() ? null : await fetchServerTime();
  let doc = await withTimeout(db.collection('users').doc(user.uid).get(), 8000);
  // Аккаунт удалён администратором (по заявке или вручную): данных нет, а метка удаления есть.
  if (!doc.exists) {
    let mark = null;
    try { mark = await withTimeout(db.collection('deleteRequests').doc(user.uid).get(), 8000); } catch (e) {}
    if (mark && mark.exists && mark.data().status === 'done') return { deleted: true };
    if (user.email && Date.parse(user.metadata.creationTime) > REG_SINCE) doc = await createTrialDoc(user);
  }
  if (!serverNow) { try { serverNow = await firestoreTime(user); } catch (e) {} }
  const deviceNow = Date.now();
  const data = doc.exists ? doc.data() : {};
  // страница оплаты на этом же сайте подставит email сама
  try { if (user.email) localStorage.setItem('aivoEmail', user.email); } catch (e) {}
  userDeviceLimit = data.deviceLimit || 5;
  crewSeats = data.crewSeats || 0;
  document.body.classList.toggle('crew-admin', crewSeats > 0);
  if (crewSeats) tidyCrews(db, user.uid, crewSeats, serverNow).catch(() => {});
  let exp = null;
  if (data.expiresAt) exp = (data.expiresAt.toDate ? data.expiresAt.toDate() : new Date(data.expiresAt)).getTime();
  const trial = data.trial === true && !data.expiresAt;
  if (trial) exp = (data.createdAt && data.createdAt.toMillis ? data.createdAt.toMillis() : 0) + TRIAL_MIN * 60000 || 1;
  const pass = makePass(user.uid, { expiresAt: exp, frozen: data.frozen === true, trial }, serverNow || deviceNow, deviceNow);
  lastRefresh = Date.now();
  let device = 'ok';
  try { device = await verifyDevice(user); } catch (e) { /* не удалось проверить устройство — не мешаем работать */ }
  return { pass, device };
}

function openApp() {
  if (mainShown) return;
  mainShown = true;
  showMainApp();
  setTimeout(showOnboarding, 500);
}

async function runGate(user) {
  if (gateRunning || !user) return;
  gateRunning = true;
  try {
    if (loginPromise) { try { await loginPromise; } catch (e) {} }
    if (!auth.currentUser || auth.currentUser.uid !== user.uid) return;
    const local = readPass(user.uid);
    let verdict = evaluatePass(local, passNow(local));
    if (verdict.ok) openApp();
    else showGate('checking');
    try {
      const r = await refreshPass(user);
      if (r.deleted) {
        try { await auth.currentUser.delete(); } catch (e) {}
        await leave('Этот аккаунт удалён.', false);
        return;
      }
      if (r.device === 'unlinked') { await leave('Это устройство отвязано от аккаунта. Войдите снова.', false); return; }
      if (r.device === 'limit') { showGate('limit'); return; }
      verdict = evaluatePass(r.pass, passNow(r.pass));
    } catch (e) { /* нет сети — решаем по пропуску */ }
    if (verdict.ok) {
      hideGate();
      openApp();
      warnOffline(verdict);
    } else {
      showGate(verdict.reason, verdict);
    }
    updateAccountInfo();
    paintTrialChip(user);
  } finally {
    gateRunning = false;
  }
}

function warnOffline(verdict) {
  if (warnedOffline || !verdict.offlineLeftMs) return;
  const days = daysLeft(verdict.offlineLeftMs);
  if (days <= 2 && Date.now() - lastRefresh > 60000) {
    warnedOffline = true;
    showToast('Без интернета осталось ' + days + ' дн. Подключитесь, чтобы проверить подписку');
  }
}

function startWatch(user) {
  clearInterval(watchTimer);
  watchTimer = setInterval(() => {
    const p = readPass(user.uid);
    if (!p) return;
    const now = passNow(p);
    touchPass(p, now);
    const v = evaluatePass(p, now);
    paintTrialChip(user);
    if (!v.ok) showGate(v.reason, v);
    else warnOffline(v);
    if (Date.now() - lastRefresh > 3600000) runGate(user);
  }, 60000);
}

// Плашка «сколько осталось пробы».
function paintTrialChip(user) {
  const p = readPass(user.uid);
  const left = p && p.trial && p.expiresAt ? p.expiresAt - passNow(p) : 0;
  let chip = document.getElementById('trialChip');
  if (left <= 0) { if (chip) chip.remove(); return; }
  if (!chip) {
    chip = document.createElement(isNative() ? 'div' : 'a');
    chip.id = 'trialChip';
    chip.className = 'trial-chip';
    if (!isNative()) { chip.href = 'buy.html'; chip.target = '_blank'; chip.rel = 'noopener'; }
    document.getElementById('mainApp').appendChild(chip);
  }
  const m = Math.min(TRIAL_MIN, Math.ceil(left / 60000));
  chip.textContent = 'Проба: ' + (m > 60 ? Math.ceil(m / 60) + ' ч' : m + ' мин');
  chip.classList.toggle('low', m <= 60);
  if (m <= 60 && !trialWarned) { trialWarned = true; showToast('Проба закончится через ' + m + ' мин'); }
}

// Выход: удаляем это устройство из аккаунта (если просили) и перезапускаем страницу.
async function leave(message, unlink) {
  const user = auth.currentUser;
  if (user && unlink) {
    const id = getStoredDeviceId(user.uid);
    if (id) {
      try { await withTimeout(db.collection('users').doc(user.uid).collection('devices').doc(id).delete(), 6000); } catch (e) {}
    }
  }
  if (user) setStoredDeviceId(user.uid, null);
  clearPass();
  try { if (message) sessionStorage.setItem('aivoLoginMsg', message); } catch (e) {}
  try { await auth.signOut(); } catch (e) {}
  location.reload();
}

function askLogout() {
  askConfirm('Выйти из аккаунта на этом устройстве? Устройство освободится, и на его место можно будет войти с другого телефона. Проекты в этом телефоне сохранятся.', { ok: 'Выйти', danger: true })
    .then(ok => { if (ok) leave('', true); });
}

// Заявка на удаление аккаунта (требование App Store / Google Play).
// Сразу не удаляем: аккаунтом цеха пользуются несколько сборщиков, удаляет администратор.
async function askDeleteAccount() {
  const user = auth.currentUser;
  if (!user) return;
  const ok = await askConfirm('Удалить аккаунт ' + (user.email || '') + ' и все его данные? Доступ пропадёт на всех устройствах этого аккаунта, вернуть его будет нельзя.', { ok: 'Продолжить', danger: true });
  if (!ok) return;
  let error = '';
  for (;;) {
    const pass = await askPassword('Для подтверждения введите пароль от аккаунта.', { ok: 'Отправить заявку', error: error });
    if (!pass) return;
    try {
      const cred = firebase.auth.EmailAuthProvider.credential(user.email, pass);
      await user.reauthenticateWithCredential(cred);
      break;
    } catch (e) {
      error = (e && (e.code === 'auth/wrong-password' || e.code === 'auth/invalid-credential' || e.code === 'auth/invalid-login-credentials'))
        ? 'Неверный пароль' : 'Не получилось проверить пароль. Проверьте интернет.';
    }
  }
  try {
    await db.collection('deleteRequests').doc(user.uid).set({
      uid: user.uid,
      email: user.email || '',
      status: 'new',
      device: getDeviceName(),
      createdAt: firebase.firestore.FieldValue.serverTimestamp()
    });
    await askConfirm('Заявка на удаление отправлена. Аккаунт и все данные будут удалены в течение 7 дней. Если передумаете, напишите нам.', { ok: 'Понятно' });
  } catch (e) {
    await askConfirm('Заявка уже отправлена ранее или нет связи. Если аккаунт не удалят в течение 7 дней, напишите нам: +996 990 551 884.', { ok: 'Понятно' });
  }
}

// ---------- экран «нет доступа» ----------
let gateEl = null;
let trialWarned = false;
function fmtDate(ms) { return new Date(ms).toLocaleDateString('ru-RU'); }

function gateContent(reason, v) {
  const buy = { label: 'Продлить доступ', href: 'buy.html', primary: true };
  const retry = { label: 'Проверить снова', action: 'retry' };
  const site = { label: 'На сайт', href: 'https://aivoscan.work/' };
  const wa = { label: 'Написать в WhatsApp', href: 'https://wa.me/' + WA_NUMBER };
  switch (reason) {
    case 'checking': return { icon: '', title: 'Проверяем доступ…', text: 'Это займёт пару секунд.', buttons: [] };
    case 'first': return { icon: '', title: 'Нужен интернет', text: 'Для первого запуска на этом устройстве подключитесь к интернету. Потом приложение будет работать и без него до ' + OFFLINE_DAYS + ' дней.', buttons: [Object.assign({}, retry, { primary: true })] };
    case 'offline': return { icon: '', title: 'Подключитесь к интернету', text: 'Без интернета Aivo Scan работает до ' + OFFLINE_DAYS + ' дней. Этот срок прошёл: подключитесь на минуту, чтобы проверить подписку. Проекты и отметки сохранены.', buttons: [Object.assign({}, retry, { primary: true })] };
    case 'clock': return { icon: '', title: 'Проверьте дату и время', text: 'Похоже, часы на устройстве переведены назад. Включите автоматическую дату и время и подключитесь к интернету.', buttons: [Object.assign({}, retry, { primary: true })] };
    case 'expired':
      if (v.trial) return { icon: '', title: 'Пробный день закончился', text: isNative() ? 'Открытые проекты и отметки сохранены. Когда доступ продлят, нажмите «Проверить снова».' : 'Чтобы работать дальше, выберите тариф и укажите тот же email. Проекты и отметки сохранены. Если уже оплатили, нажмите «Проверить снова» после подтверждения.', buttons: isNative() ? [Object.assign({}, retry, { primary: true }), site] : [Object.assign({}, buy, { label: 'Выбрать тариф' }), retry] };
      // В приложении из магазинов ссылок на оплату быть не должно (правила Google/Apple).
      if (isNative()) return { icon: '', title: 'Срок доступа закончился', text: 'Доступ был до ' + fmtDate(v.expiresAt) + '. Чтобы продлить, обратитесь к администратору вашего аккаунта. Когда доступ продлят, нажмите «Проверить снова».', buttons: [Object.assign({}, retry, { primary: true }), site] };
      return { icon: '', title: 'Срок доступа закончился', text: 'Доступ был оплачен до ' + fmtDate(v.expiresAt) + '. Продлите его на сайте. Если уже оплатили, нажмите «Проверить снова» после подтверждения.', buttons: [buy, retry] };
    case 'frozen': return { icon: '', title: 'Доступ приостановлен', text: 'Свяжитесь с нами, чтобы возобновить доступ.', buttons: [Object.assign({}, wa, { primary: true }), retry] };
    case 'limit': return { icon: '', title: 'Лимит устройств', text: 'На этом аккаунте уже занято ' + userDeviceLimit + ' из ' + userDeviceLimit + ' устройств. Выйдите из аккаунта на старом телефоне или попросите администратора отвязать его.', buttons: [retry] };
  }
  return { icon: '', title: 'Нет доступа', text: '', buttons: [retry] };
}

function showGate(reason, v) {
  if (!gateEl) {
    gateEl = document.createElement('div');
    gateEl.className = 'gate';
    gateEl.setAttribute('role', 'alertdialog');
    gateEl.setAttribute('aria-modal', 'true');
    document.body.appendChild(gateEl);
    gateEl.addEventListener('click', e => {
      const b = e.target.closest('[data-action]');
      if (!b) return;
      if (b.dataset.action === 'retry' && auth.currentUser) runGate(auth.currentUser);
      if (b.dataset.action === 'logout') askLogout();
    });
  }
  const c = gateContent(reason, v || {});
  let html = '<div class="gate-box"><h2 class="gate-title">' + c.title + '</h2><p class="gate-text">' + c.text + '</p><div class="gate-actions">';
  c.buttons.forEach(b => {
    const cls = 'gate-btn' + (b.primary ? ' primary' : '');
    html += b.href
      ? '<a class="' + cls + '" href="' + b.href + '"' + (b.href.startsWith('http') ? ' target="_blank" rel="noopener"' : '') + '>' + b.label + '</a>'
      : '<button type="button" class="' + cls + '" data-action="' + b.action + '">' + b.label + '</button>';
  });
  html += '</div>';
  if (reason !== 'checking') html += '<button type="button" class="gate-logout" data-action="logout">Выйти из аккаунта</button>';
  html += '</div>';
  gateEl.innerHTML = html;
  gateEl.classList.add('show');
}

function hideGate() { if (gateEl) gateEl.classList.remove('show'); }

// ---------- строка аккаунта в меню ----------
function updateAccountInfo() {
  const box = document.getElementById('accountInfo');
  const user = auth.currentUser;
  if (!box || !user) return;
  const p = readPass(user.uid);
  let line = '';
  if (p) {
    line = p.trial ? 'пробный доступ' : p.expiresAt ? 'доступ до ' + fmtDate(p.expiresAt) : 'доступ бессрочный';
    const v = evaluatePass(p, passNow(p));
    if (v.ok && Date.now() - lastRefresh > 3600000) line += ' · без интернета ещё ' + daysLeft(v.offlineLeftMs) + ' дн.';
  }
  box.querySelector('.account-email').textContent = user.email || '';
  box.querySelector('.account-meta').textContent = line;
  box.style.display = '';
  const del = document.getElementById('deleteAccountBtn');
  if (del) del.style.display = '';
}

// ============================================================
// РЕГИСТРАЦИЯ И ПРОБА. Новый аккаунт получает TRIAL_MIN минут; начало пробы — createdAt
// в users/{uid}, его ставит сервер (см. firestore.rules). Оплата ставит expiresAt, он главнее.
// ============================================================
export const TRIAL_MIN = 24 * 60;          // 1 день
const TRIAL_DEVICES = 2;
// Аккаунты старше этой даты без записи users не трогаем: они заведены до регистрации.
const REG_SINCE = Date.parse('2026-12-26T00:00:00Z');
let regMode = false;

async function createTrialDoc(user) {
  const ref = db.collection('users').doc(user.uid);
  await withTimeout(ref.set({
    email: user.email,
    trial: true,
    deviceLimit: TRIAL_DEVICES,
    createdAt: firebase.firestore.FieldValue.serverTimestamp()
  }), 8000);
  return withTimeout(ref.get(), 8000);
}

function setRegMode(on) {
  regMode = on;
  const set = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text; };
  document.getElementById('forgotBtn').hidden = on;
  const pass = document.getElementById('authPassword');
  pass.autocomplete = on ? 'new-password' : 'current-password';
  pass.placeholder = on ? 'Не меньше 6 знаков' : '••••••••';
  set('authPasswordLabel', on ? 'Придумайте пароль' : 'Пароль');
  set('loginBtnText', on ? 'Зарегистрироваться' : 'Войти');
  set('regBtn', on ? 'Уже есть аккаунт? Войти' : 'Регистрация: 1 день бесплатно');
  document.getElementById('regNote').hidden = !on;
  document.getElementById('loginError').classList.remove('show');
}

async function forgotPassword() {
  const email = document.getElementById('authEmail').value.trim();
  const box = document.getElementById('loginError');
  const say = text => { box.textContent = text; box.classList.add('show'); };
  if (!email) { say('Впишите email, на который регистрировались, и нажмите ещё раз.'); return; }
  try {
    auth.languageCode = 'ru';
    await auth.sendPasswordResetEmail(email);
  } catch (e) {
    if (e.code !== 'auth/user-not-found') { say(authMessage(e)); return; }
  }
  say('Если такой email зарегистрирован, на него ушло письмо для смены пароля. Проверьте и папку «Спам».');
}

function authMessage(e) {
  switch (e.code) {
    case 'auth/user-not-found': return 'Пользователь не найден';
    case 'auth/wrong-password': return 'Неверный пароль';
    case 'auth/invalid-credential':
    case 'auth/invalid-login-credentials': return 'Неверный email или пароль';
    case 'auth/invalid-email': return 'Некорректный email';
    case 'auth/email-already-in-use': return 'Этот email уже зарегистрирован. Нажмите «Войти».';
    case 'auth/weak-password': return 'Пароль слишком простой: не меньше 6 знаков';
    case 'auth/too-many-requests': return 'Слишком много попыток. Подождите';
    case 'auth/network-request-failed': return 'Нет интернета';
  }
  return e.message || 'Ошибка авторизации';
}

// === Onboarding ===
let onboardStep = 0;
let onboardSteps, onboardDots, onboardBtn;

function showOnboarding() {
  if (localStorage.getItem('aivoOnboarded')) return;
  document.getElementById('onboardingModal').classList.remove('hidden');
}

function updateOnboardStep() {
  onboardSteps.forEach((step, idx) => step.style.display = idx === onboardStep ? 'block' : 'none');
  onboardDots.forEach((dot, idx) => {
    dot.style.background = idx === onboardStep ? 'var(--accent)' : 'var(--bg-tertiary)';
    dot.style.width = idx === onboardStep ? '20px' : '8px';
  });
  onboardBtn.textContent = onboardStep === onboardSteps.length - 1 ? 'Начать!' : 'Далее';
}

// Wire up all auth-related event listeners and state
export function initAuth() {
  onboardSteps = document.querySelectorAll('.onboard-step');
  onboardDots = document.querySelectorAll('.onboard-dot');
  onboardBtn = document.getElementById('onboardNext');

  if (onboardBtn) {
    onboardBtn.addEventListener('click', () => {
      onboardStep++;
      if (onboardStep >= onboardSteps.length) {
        localStorage.setItem('aivoOnboarded', '1');
        document.getElementById('onboardingModal').classList.add('hidden');
        onboardStep = 0;
      } else {
        updateOnboardStep();
      }
    });
  }

  var onboardSkip = document.getElementById('onboardSkip');
  if (onboardSkip) {
    onboardSkip.addEventListener('click', () => {
      localStorage.setItem('aivoOnboarded', '1');
      document.getElementById('onboardingModal').classList.add('hidden');
      onboardStep = 0;
    });
  }

  // Сборщик пришёл по ссылке: свой вход, обычный логин на этом устройстве не трогаем.
  if (crewLink()) {
    startCrew({
      deviceName: getDeviceName(),
      showApp: () => { mainShown = true; showMainApp(); },
      openText: (text, title, id) => window.openCrewProject(text, title, id)
    });
    return;
  }
  window.addEventListener('hashchange', () => { if (crewLink()) location.reload(); });

  auth.onAuthStateChanged(authUser => {
    watchMessages(authUser);
    if (authUser) {
      currentUser = authUser;
      runGate(authUser);
      startWatch(authUser);
    } else {
      currentUser = null;
      clearInterval(watchTimer);
      hideGate();
      if (mainShown) { location.reload(); return; }
      // пришли с лендинга по кнопке «Попробовать»: сразу регистрация
      const want = location.hash === '#proba';
      if (want) history.replaceState(null, '', location.pathname + location.search);
      showLoginPage();
      if (want) setRegMode(true);
    }
  });

  // Сеть появилась / вернулись в приложение — проверяем подписку.
  window.addEventListener('online', () => { if (auth.currentUser) runGate(auth.currentUser); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && auth.currentUser && Date.now() - lastRefresh > 10 * 60000) runGate(auth.currentUser);
  });

  const logoutBtn = document.getElementById('logoutBtn');
  if (logoutBtn) logoutBtn.addEventListener('click', askLogout);
  const regBtn = document.getElementById('regBtn');
  if (regBtn) regBtn.addEventListener('click', () => setRegMode(!regMode));
  const deleteBtn = document.getElementById('deleteAccountBtn');
  if (deleteBtn) deleteBtn.addEventListener('click', askDeleteAccount);

  // Сообщение после выхода (например, «устройство отвязано»).
  try {
    const msg = sessionStorage.getItem('aivoLoginMsg');
    if (msg) {
      sessionStorage.removeItem('aivoLoginMsg');
      const errorEl = document.getElementById('loginError');
      errorEl.textContent = msg;
      errorEl.classList.add('show');
    }
  } catch (e) {}

  document.getElementById('authPassword').addEventListener('keypress', e => {
    if (e.key === 'Enter') handleLogin();
  });
  const eye = document.getElementById('eyeBtn');
  eye.addEventListener('click', () => {
    const f = document.getElementById('authPassword'), show = f.type === 'password';
    f.type = show ? 'text' : 'password';
    eye.setAttribute('aria-pressed', show);
    eye.setAttribute('aria-label', show ? 'Скрыть пароль' : 'Показать пароль');
  });
  document.getElementById('forgotBtn').addEventListener('click', forgotPassword);
  document.getElementById('authEmail').addEventListener('keypress', e => {
    if (e.key === 'Enter') document.getElementById('authPassword').focus();
  });

  // Expose for inline HTML onclick handler
  window.handleLogin = handleLogin;
}
