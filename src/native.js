// ============================================================
// ПРИЛОЖЕНИЕ ДЛЯ ANDROID / iPhone (Capacitor). На сайте ничего не делает.
// - кнопка «назад»: закрывает открытое окно, иначе сворачивает приложение;
// - «Поделиться → Aivo Scan» (файл JSON из WhatsApp и др.) открывает проект;
// - в приложении для магазинов нет ссылок на оплату (правила Google/Apple).
// ============================================================

import { parseB3D } from './b3d.js';

// Файл Базиса (.b3d) → тот же JSON, что у скрипта экспорта; дальше всё как с обычным проектом.
function b3dToProject(bytes, name, opts) {
  return parseB3D(bytes).then(function (res) {
    opts.openShared(JSON.stringify(res), String(name || 'Проект.b3d').replace(/\.b3d$/i, '.json'));
  }).catch(function (err) {
    if (opts.onShareError) opts.onShareError(err && err.message ? err.message : 'Не удалось прочитать файл Базиса');
  });
}

export function isNative() {
  try { return !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()); }
  catch (e) { return false; }
}

// Плагин по имени. Без сборщика (как у нас) Capacitor кладёт плагины в Capacitor.Plugins.
function plugin(name) {
  var C = window.Capacitor;
  if (!C) return null;
  if (C.Plugins && C.Plugins[name]) return C.Plugins[name];
  try { return typeof C.registerPlugin === 'function' ? C.registerPlugin(name) : null; } catch (e) { return null; }
}

// onBack() -> true, если что-то закрыли; openShared(text, name) — открыть присланный JSON.
export function initNative(opts) {
  if (!isNative()) return;
  document.documentElement.classList.add('is-native');

  var App = plugin('App');
  if (App) {
    App.addListener('backButton', function () {
      var handled = false;
      try { handled = opts.onBack && opts.onBack(); } catch (e) {}
      if (!handled) App.minimizeApp();
    });
  }

  // iPhone: «Поделиться / Открыть в → Aivo Scan» приходит как ссылка на файл (appUrlOpen).
  if (App && window.Capacitor.getPlatform && window.Capacitor.getPlatform() === 'ios') {
    var openFileUrl = function (url) {
      if (!url || !/^file:/i.test(url)) return;
      var name = decodeURIComponent(url.split('/').pop() || 'Проект.json');
      // iPhone кладёт повторно открытый файл как «имя-1.json», «имя-2.json» — это тот же проект.
      name = name.replace(/-\d+(\.json)$/i, '$1');
      var isB3d = /\.b3d$/i.test(name);
      name = name.replace(/-\d+(\.b3d)$/i, '$1');
      fetch(window.Capacitor.convertFileSrc(url))
        .then(function (r) { if (!r.ok) throw new Error('read'); return isB3d ? r.arrayBuffer() : r.text(); })
        .then(function (body) { return isB3d ? b3dToProject(new Uint8Array(body), name, opts) : opts.openShared(body, name); })
        .catch(function () { if (opts.onShareError) opts.onShareError('Не удалось открыть файл'); });
    };
    App.addListener('appUrlOpen', function (e) { openFileUrl(e && e.url); });
    App.getLaunchUrl().then(function (r) { if (r && r.url) openFileUrl(r.url); }).catch(function () {});
  }

  var Share = plugin('AivoShare');
  if (Share) {
    var deliver = function (data) {
      if (data && data.error && opts.onShareError) { opts.onShareError(data.error); return; }
      if (data && data.b3d) {
        // Android присылает файл Базиса как base64
        var bin = atob(data.b3d), bytes = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        b3dToProject(bytes, data.name, opts);
        return;
      }
      if (!data || !data.text) return;
      opts.openShared(data.text, data.name || 'Проект.json');
    };
    Share.addListener('shared', deliver);
    Share.getPending().then(deliver).catch(function () {});
  }
}
