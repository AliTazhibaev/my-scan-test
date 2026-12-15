// ============================================================
// ПРИЛОЖЕНИЕ ДЛЯ ANDROID / iPhone (Capacitor). На сайте ничего не делает.
// - кнопка «назад»: закрывает открытое окно, иначе сворачивает приложение;
// - «Поделиться → Aivo Scan» (файл JSON из WhatsApp и др.) открывает проект;
// - в приложении для магазинов нет ссылок на оплату (правила Google/Apple).
// ============================================================

import { parseB3D } from './b3d.js';
import { parseSkpProject } from './skp.js';

// Файл Базиса (.b3d) → тот же JSON, что у скрипта экспорта; дальше всё как с обычным проектом.
function b3dToProject(bytes, name, opts) {
  return parseB3D(bytes).then(function (res) {
    opts.openShared(JSON.stringify(res), String(name || 'Проект.b3d').replace(/\.b3d$/i, '.json'));
  }).catch(function (err) {
    if (opts.onShareError) opts.onShareError(err && err.message ? err.message : 'Не удалось прочитать файл Базиса');
  });
}

// Файл SketchUp (.skp) → проект только для просмотра (без сканирования).
function skpToProject(bytes, name, opts) {
  var title = String(name || 'Проект.skp').replace(/\.skp$/i, '');
  return parseSkpProject(bytes, { title: title }).then(function (res) {
    opts.openShared(JSON.stringify(res), title + '.json');
  }).catch(function (err) {
    if (opts.onShareError) opts.onShareError(err && err.message ? err.message : 'Не удалось прочитать файл SketchUp');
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
      var isB3d = /\.b3d$/i.test(name), isSkp = /\.skp$/i.test(name);
      name = name.replace(/-\d+(\.(b3d|skp))$/i, '$1');
      var binary = isB3d || isSkp;
      fetch(window.Capacitor.convertFileSrc(url))
        .then(function (r) { if (!r.ok) throw new Error('read'); return binary ? r.arrayBuffer() : r.text(); })
        .then(function (body) {
          if (isB3d) return b3dToProject(new Uint8Array(body), name, opts);
          if (isSkp) return skpToProject(new Uint8Array(body), name, opts);
          return opts.openShared(body, name);
        })
        .catch(function () { if (opts.onShareError) opts.onShareError('Не удалось открыть файл'); });
    };
    App.addListener('appUrlOpen', function (e) { openFileUrl(e && e.url); });
    App.getLaunchUrl().then(function (r) { if (r && r.url) openFileUrl(r.url); }).catch(function () {});
  }

  var Share = plugin('AivoShare');
  if (Share) {
    var deliver = function (data) {
      if (data && data.error && opts.onShareError) { opts.onShareError(data.error); return; }
      if (data && (data.b3d || data.skp)) {
        // Android присылает файл Базиса или SketchUp как base64
        var bin = atob(data.b3d || data.skp), bytes = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        if (data.skp) skpToProject(bytes, data.name, opts); else b3dToProject(bytes, data.name, opts);
        return;
      }
      if (!data || !data.text) return;
      opts.openShared(data.text, data.name || 'Проект.json');
    };
    Share.addListener('shared', deliver);
    Share.getPending().then(deliver).catch(function () {});
  }
}
