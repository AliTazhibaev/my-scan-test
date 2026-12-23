// ============================================================
// ПРОБА: TRIAL_MIN минут без регистрации, один раз на устройство (только сайт).
// Отметка хранится в самом браузере (localStorage + cookie), на сервер ничего не уходит.
// Обойти можно, только очистив данные браузера или открыв окно инкогнито.
// ============================================================
export const TRIAL_MIN = 30;
const KEY = 'aivoTrial', SALT = 'aivo-trial-v1', MS = TRIAL_MIN * 60000;

function sign(t) {
  var s = [SALT, t.start, t.seen, t.offset].join('|'), h = 2166136261 >>> 0;
  for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h.toString(36);
}
function save(t) {
  var v = [t.start, t.seen, t.offset, sign(t)].join('.');
  try { localStorage.setItem(KEY, v); } catch (e) {}
  try { document.cookie = KEY + '=' + v + '; max-age=34560000; path=/; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : ''); } catch (e) {}
}
function parse(v) {
  var a = String(v || '').split('.');
  if (a.length !== 4) return null;
  var t = { start: +a[0], seen: +a[1], offset: +a[2] };
  return sign(t) === a[3] ? t : { start: 1, seen: 1, offset: 0 };   // отметку правили руками: проба закончена
}
function read() {
  var a = null, b = null;
  try { a = parse(localStorage.getItem(KEY)); } catch (e) {}
  try { var m = document.cookie.match(/(?:^|; )aivoTrial=([^;]+)/); b = m ? parse(m[1]) : null; } catch (e) {}
  if (!a || !b) return a || b;
  return { start: Math.min(a.start, b.start), seen: Math.max(a.seen, b.seen), offset: a.offset };
}

// { state: 'new' | 'active' | 'over', left: мс }
export function trialState() {
  var t = read();
  if (!t) return { state: 'new', left: MS };
  var now = Math.max(Date.now() + t.offset, t.seen);        // часы назад не помогают
  var left = t.start + MS - now;
  return left > 0 ? { state: 'active', left: left } : { state: 'over', left: 0 };
}
export function startTrial(serverNow) {
  if (read()) return trialState();
  var dev = Date.now(), now = Math.round(serverNow || dev);
  save({ start: now, seen: now, offset: now - dev });
  return trialState();
}
export function touchTrial() {
  var t = read();
  if (!t) return;
  t.seen = Math.max(t.seen, Date.now() + t.offset);
  save(t);
}
