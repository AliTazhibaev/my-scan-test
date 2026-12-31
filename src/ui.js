// ============================================================
// UI RENDERING (extracted from app.js)
// ============================================================
import {
  parts, selectedId, setSelectedId, scannedSet, hiddenSet,
  idMode, moduleMap, fastenerData, isDarkTheme,
  meshMap, edgeLineMap, xrayActive, blockMode, csgEnabled,
  isolatedModule, needsRender, setNeedsRender,
  setIsolatedModule, setCsgEnabled,
  setXrayActive, setExplodeActive, setExplodeModuleKey,
  setAutoRotate, setBlockMode, setDimsVisible
} from './state.js';
import { getModuleKey, getModuleName, getModuleColor } from './state.js';
import { classifyMaterial } from './materials.js';
import { densityOf } from './stats.js';

// Dependencies injected via initUI()
let _selectPart, _startSmoothZoom, _toggleVisibility, _isolateModule, _applyXray;
let _moduleHardware = null;
let _centerCamera, _exitIsolation, _animateExplodeTo;

export function initUI(deps) {
  _selectPart = deps.selectPart;
  _startSmoothZoom = deps.startSmoothZoom;
  _moduleHardware = deps.moduleHardware || null;
  _toggleVisibility = deps.toggleVisibility;
  _isolateModule = deps.isolateModule;
  _applyXray = deps.applyXray;
  _centerCamera = deps.centerCamera;
  _exitIsolation = deps.exitIsolation;
  _animateExplodeTo = deps.animateExplodeTo;
  initSheetSwipe();
}

export function escapeHtml(str) {
  return (str || '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

export function showToast(message) {
  let toastEl = document.getElementById('customToast');
  if (!toastEl) {
    toastEl = document.createElement('div');
    toastEl.id = 'customToast';
    toastEl.className = 'toast';
    document.body.appendChild(toastEl);
  }
  // Значок по смыслу рисуется в стилях: ошибка — красная точка. Смайлики из текста убираем.
  const text = String(message);
  toastEl.classList.toggle('bad', /^❌/.test(text));
  toastEl.textContent = text.replace(/^[\p{Extended_Pictographic}\uFE0F\u200D\s]+/u, '');
  toastEl.classList.add('show');
  clearTimeout(toastEl._timer);
  toastEl._timer = setTimeout(() => toastEl.classList.remove('show'), 2000);
}

export function plural(n, one, few, many) {
  const a = Math.abs(n) % 100, b = a % 10;
  return a > 10 && a < 20 ? many : b === 1 ? one : b > 1 && b < 5 ? few : many;
}
// Стопка плит: на верхней — сколько деталей, собранная доля залита изумрудом снизу вверх.
export function slabStack(done, total) {
  const full = total > 0 && done >= total, lit = full ? 3 : Math.min(2, Math.ceil(done / Math.max(total, 1) * 3));
  let s = '<svg class="slab' + (full ? ' full' : '') + '" width="52" height="46" viewBox="0 0 52 46" aria-hidden="true">';
  for (let i = 0; i < 3; i++) {
    const y = 14 - i * 7 + 14, on = i < lit;
    s += '<g class="' + (on ? 'on' : '') + '"><path class="l" d="M2 ' + y + 'L26 ' + (y + 12) + 'v5L2 ' + (y + 5) + 'z"/><path class="r" d="M50 ' + y + 'L26 ' + (y + 12) + 'v5L50 ' + (y + 5) + 'z"/>' +
      '<path class="t" d="M26 ' + (y - 12) + 'L50 ' + y + 'L26 ' + (y + 12) + 'L2 ' + y + 'z"/></g>';
  }
  return s + (full ? '<path class="ok" d="M18 14.5l5.5 5L34 9.5"/>' : '<text x="26" y="19" text-anchor="middle">' + total + '</text>') + '</svg>';
}

export function openDrawer() {
  document.getElementById('drawer').classList.add('open');
  document.getElementById('drawerBackdrop').style.display = 'block';
}
export function closeDrawer() {
  document.getElementById('drawer').classList.remove('open');
  document.getElementById('drawerBackdrop').style.display = 'none';
}
export function openSheet() { document.getElementById('bottomSheet').classList.add('open'); }
export function closeSheet() {
  var bs = document.getElementById('bottomSheet');
  bs.classList.remove('open');
  bs.removeAttribute('data-state');
}

export function updateStats() {
  const total = parts.length;
  const scanned = scannedSet.size;
  const percent = total > 0 ? Math.round(scanned / total * 100) : 0;
  document.getElementById('totalCount').textContent = total;
  document.getElementById('scannedCount').textContent = scanned;
  document.getElementById('progressFill').style.width = percent + '%';
  const left = total - scanned, all = total > 0 && left <= 0;
  document.getElementById('leftWord').textContent = all ? 'Всё собрано' : 'Осталось';
  document.getElementById('leftCount').textContent = all ? '' : left;
  document.getElementById('ofWord').hidden = all;
  document.getElementById('sceneSub').textContent = (all ? plural(total, 'деталь', 'детали', 'деталей') : plural(total, 'детали', 'деталей', 'деталей')) +
    (moduleMap.size > 1 ? ', ' + moduleMap.size + ' ' + plural(moduleMap.size, 'модуль', 'модуля', 'модулей') : '');
  document.querySelector('.progress-bar').setAttribute('aria-valuenow', percent);
  document.body.classList.toggle('all-done', all);
  const empty = document.getElementById('emptyState');
  if (empty) empty.hidden = total > 0;
}

var _summaryCacheHtml = null;
var _summaryCacheScanned = -1;
var _summaryCachePartCount = -1;

export function updateSummary() {
  if (parts.length === 0) {
    document.getElementById('materialSummary').style.display = 'none';
    _summaryCacheHtml = null;
    _summaryCacheScanned = -1;
    _summaryCachePartCount = -1;
    return;
  }
  if (_summaryCacheHtml !== null && scannedSet.size === _summaryCacheScanned && parts.length === _summaryCachePartCount) {
    document.getElementById('materialSummary').style.display = 'block';
    document.getElementById('summaryContent').innerHTML = _summaryCacheHtml;
    return;
  }
  document.getElementById('materialSummary').style.display = 'block';
  const materialStats = {};
  let totalMass = 0;
  parts.forEach(part => {
    const matName = part.material || 'Неизвестно';
    if (!materialStats[matName]) materialStats[matName] = { count: 0, totalArea: 0 };
    materialStats[matName].count++;
    if (part.L && part.W) materialStats[matName].totalArea += part.L * part.W / 1000000;
    if (part.L && part.W && part.T) totalMass += (part.L * part.W * part.T / 1e9) * densityOf(part.material);
  });
  let html = '<div class="summary-row"><span class="summary-label">Всего деталей:</span><span class="summary-val">' + parts.length + '</span></div>';
  html += '<div class="summary-row"><span class="summary-label">Модулей:</span><span class="summary-val">' + moduleMap.size + '</span></div>';
  html += '<div class="summary-row"><span class="summary-label">Собрано:</span><span class="summary-val" style="color:var(--success)">' + scannedSet.size + ' / ' + parts.length + '</span></div>';
  html += '<div class="summary-row"><span class="summary-label">Масса:</span><span class="summary-val">\u2248 ' + totalMass.toFixed(1) + ' кг</span></div>';
  html += '<div style="margin-top:4px;border-top:1px solid var(--border);padding-top:4px">';
  Object.entries(materialStats).sort((a, b) => b[1].count - a[1].count).slice(0, 6).forEach(([mat, stats]) => {
    html += '<div class="summary-row"><span class="summary-label" style="font-size:8px">' + escapeHtml(mat.substring(0, 30)) + '</span><span class="summary-val" style="font-size:9px">' + stats.count + ' шт</span></div>';
  });
  html += '</div>';
  document.getElementById('summaryContent').innerHTML = html;
  _summaryCacheHtml = html;
  _summaryCacheScanned = scannedSet.size;
  _summaryCachePartCount = parts.length;
}

// === Parts List Rendering ===
let _renderPartsScheduled = false;
let _deferredPartsTimer = null;
var _expandedModules = null;
var _partListDelegated = false;
var _modulePartsObserver = null;

function _getPartsObserver() {
  if (!_modulePartsObserver) {
    _modulePartsObserver = new IntersectionObserver(function(entries) {
      entries.forEach(function(entry) {
        if (entry.isIntersecting) {
          var el = entry.target;
          if (el.dataset.pending === 'true') {
            el.dataset.pending = 'false';
            var mk = el.dataset.moduleParts;
            var mp = moduleMap.get(mk);
            if (mp && !el.hasChildNodes()) {
              var frag = document.createDocumentFragment();
              mp.forEach(function(p) { frag.appendChild(createPartItem(p)); });
              el.appendChild(frag);
            }
            _modulePartsObserver.unobserve(el);
          }
        }
      });
    }, { rootMargin: '200px' });
  }
  return _modulePartsObserver;
}

export function renderPartsList() {
  if (_renderPartsScheduled) return;
  _renderPartsScheduled = true;
  requestAnimationFrame(_doRenderPartsList);
}

export function renderPartsListDeferred() {
  if (_deferredPartsTimer) clearTimeout(_deferredPartsTimer);
  _deferredPartsTimer = setTimeout(renderPartsList, 80);
}

function _doRenderPartsList() {
  _renderPartsScheduled = false;
  const container = document.getElementById('partsList');
  if (!container) return;
  // Event delegation for part item clicks (avoids per-item closures)
  if (!_partListDelegated) {
    _partListDelegated = true;
    container.addEventListener('click', function(e) {
      var partItem = e.target.closest('.part-item');
      if (partItem && partItem.dataset.partId !== undefined) {
        var pid = Number(partItem.dataset.partId);
        if (_selectPart) _selectPart(isNaN(pid) ? partItem.dataset.partId : pid);
      }
    });
  }
  const searchVal = document.getElementById('searchInput')?.value.toLowerCase() || '';
  if (parts.length === 0) {
    container.innerHTML = '<div style="text-align:center;padding:20px;color:var(--text-secondary);font-size:11px">Загрузите проект для начала</div>';
    return;
  }
  const fragment = document.createDocumentFragment();
  if (searchVal) {
    var filteredParts = parts.filter(p => (p.name || '').toLowerCase().includes(searchVal) || (p.code || '').toLowerCase().includes(searchVal) || (p.position || '').toLowerCase().includes(searchVal));
    if (filteredParts.length === 0) {
      container.innerHTML = '<div style="text-align:center;padding:16px;color:var(--text-secondary);font-size:11px">Ничего не найдено</div>';
      return;
    }
    filteredParts.forEach(part => fragment.appendChild(createPartItem(part)));
    container.innerHTML = '';
    container.appendChild(fragment);
    return;
  }
  const sortedModules = Array.from(moduleMap.keys()).sort((a, b) => {
    if (a === 'HARDWARE') return 1;
    if (b === 'HARDWARE') return -1;
    const aPrefix = a.replace(/_\d+$/, '');
    const bPrefix = b.replace(/_\d+$/, '');
    if (aPrefix !== bPrefix) return aPrefix.localeCompare(bPrefix);
    return parseInt(a.match(/\d+$/)?.[0] || '0') - parseInt(b.match(/\d+$/)?.[0] || '0');
  });
  if (!_expandedModules) _expandedModules = new Set();
  sortedModules.forEach(moduleKey => {
    const moduleParts = moduleMap.get(moduleKey);
    if (!moduleParts) return;
    const displayName = (moduleParts[0] && moduleParts[0].groupName) ? moduleParts[0].groupName : getModuleName(moduleKey === 'HARDWARE' ? 'D-000' : moduleKey + '_00');
    const scannedCount = moduleParts.filter(p => scannedSet.has(p.id)).length;
    const isExpanded = _expandedModules.has(moduleKey);
    const groupEl = document.createElement('div');
    groupEl.className = 'module-group';
    groupEl.innerHTML = '<div class="module-header" data-module="' + moduleKey + '">' +
      slabStack(scannedCount, moduleParts.length) +
      '<span class="module-name">' + escapeHtml(displayName) + '</span>' +
      '<span class="module-count"><b>' + scannedCount + '</b> из ' + moduleParts.length + '</span>' +
      '<span class="module-arrow' + (isExpanded ? ' open' : '') + '" aria-hidden="true"></span>' +
      '</div>' +
      '<div class="module-parts' + (isExpanded ? '' : ' collapsed') + '" data-module-parts="' + moduleKey + '"></div><div class="module-hw"></div>';
    if (isExpanded) fillHardware(groupEl.querySelector('.module-hw'), moduleParts);
    const headerEl = groupEl.querySelector('.module-header');
    var isolateBtn = document.createElement('button');
    isolateBtn.className = 'module-isolate-btn';
    isolateBtn.textContent = 'Показать только этот модуль';
    isolateBtn.title = 'Показать в 3D только этот модуль';
    isolateBtn.setAttribute('aria-label', 'Показать в 3D только модуль ' + displayName);
    isolateBtn.addEventListener('click', function(e) { e.stopPropagation(); if (_isolateModule) _isolateModule(moduleKey); });
    // Кнопка — внутри раскрытого модуля: в списке из 20 модулей она повторялась в каждой строке.
    const partsContainer = groupEl.querySelector('.module-parts');
    headerEl.after(isolateBtn);
    isolateBtn.hidden = !isExpanded;
    headerEl.addEventListener('click', (e) => {
      if (e.target.closest('.module-isolate-btn')) return;
      const nowExpanded = partsContainer.classList.contains('collapsed');
      partsContainer.classList.toggle('collapsed');
      isolateBtn.hidden = !nowExpanded;
      headerEl.querySelector('.module-arrow').classList.toggle('open');
      if (nowExpanded) {
        _expandedModules.add(moduleKey);
        fillHardware(groupEl.querySelector('.module-hw'), moduleParts);
        if (!partsContainer.hasChildNodes()) {
          partsContainer.dataset.pending = 'true';
          _getPartsObserver().observe(partsContainer);
        }
      } else {
        _expandedModules.delete(moduleKey);
      }
    });
    var pressTimer = null;
    headerEl.addEventListener('touchstart', () => { pressTimer = setTimeout(() => { if (_isolateModule) _isolateModule(moduleKey); }, 500); }, { passive: true });
    headerEl.addEventListener('touchend', () => clearTimeout(pressTimer), { passive: true });
    headerEl.addEventListener('touchmove', () => clearTimeout(pressTimer), { passive: true });
    if (isExpanded) {
      partsContainer.dataset.pending = 'true';
      _getPartsObserver().observe(partsContainer);
    }
    fragment.appendChild(groupEl);
  });
  container.innerHTML = '';
  container.appendChild(fragment);
}

// «Фурнитура модуля» под списком его деталей.
function fillHardware(box, moduleParts) {
  if (!box || box.hasChildNodes() || !_moduleHardware || !fastenerData.length) return;
  const hw = _moduleHardware(moduleParts);
  const rows = list => list.map(h => '<div class="hw-row"><span>' + escapeHtml(h.name) + '</span><b>' + h.count + ' шт.</b></div>').join('');
  let html = '';
  if (hw.inside.length) html += '<div class="hw-title">Фурнитура внутри модуля</div>' + rows(hw.inside);
  if (hw.outside.length) html += '<div class="hw-title">Соединяет с другими модулями</div>' + rows(hw.outside);
  box.innerHTML = html;
}

function getColor(materialStr, partData) {
  if (partData?.color) return partData.color;
  var info = classifyMaterial(materialStr);
  return info.color;
}

function createPartItem(part) {
  const isHidden = hiddenSet.has(part.id);
  const isScanned = scannedSet.has(part.id);
  const itemEl = document.createElement('div');
  itemEl.className = 'part-item ' + (selectedId === part.id ? 'active' : '');
  itemEl.style.opacity = isHidden ? '0.4' : '1';
  const displayId = idMode === 'position' ? part.position || part.code || '—' : part.code || '—';
  itemEl.innerHTML = '<div class="part-swatch" style="background:' + getColor(part.material, part) + '"></div>' +
    '<div class="part-info"><div class="part-name">' + escapeHtml(part.name || '—') + '</div>' +
    '<div class="part-code">' + escapeHtml(displayId) + '</div>' +
    '<div class="part-dims">' + (part.gab ? part.gab.w + '×' + part.gab.h + '×' + part.gab.d + ' мм' : '') + '</div></div>' +
    '<div class="check ' + (isScanned ? 'done' : '') + '">' + '</div>';
  itemEl.dataset.partId = part.id;
  return itemEl;
}

export function isMobileSheet() { return window.innerWidth <= 600; }

function initSheetSwipe() {
  var sheet = document.getElementById('bottomSheet');
  if (!sheet || !isMobileSheet()) return;

  var COLLAPSED = 92;
  var startY = 0, baseH = 0, dragging = false, startTime = 0, fromCollapsed = false, moved = false;
  // После раскрытия карточки палец ещё на экране: его «клик» не должен
  // попасть в кнопки Скан / Фокус / Скрыть, которые оказались под ним.
  function guardClicks() { sheet._guardUntil = Date.now() + 450; }
  sheet.addEventListener('click', function(e) {
    if (Date.now() < (sheet._guardUntil || 0)) { e.stopPropagation(); e.preventDefault(); }
  }, true);

  function halfH() { return window.innerHeight * 0.40; }
  function fullH() { return window.innerHeight * 0.70; }

  function onStart(e) {
    if (!sheet.classList.contains('open') || e.touches.length !== 1) return;
    // Свёрнутую карточку раскрываем не в момент касания, а когда палец
    // отпущен (простое нажатие) или потянут вверх.
    fromCollapsed = sheet.dataset.state === 'collapsed';
    moved = false;
    startY = e.touches[0].clientY;
    startTime = Date.now();
    baseH = fromCollapsed ? COLLAPSED : (sheet.offsetHeight || halfH());
    dragging = true;
  }

  function onMove(e) {
    if (!dragging) return;
    var dy = startY - e.touches[0].clientY;
    if (!moved) {
      if (Math.abs(dy) < 8) return;
      moved = true;
      if (fromCollapsed) delete sheet.dataset.state;
      sheet.style.transition = 'none';
    }
    var h = Math.max(COLLAPSED * 0.5, Math.min(fullH() + 30, baseH + dy));
    sheet.style.maxHeight = h + 'px';
    sheet.style.minHeight = h + 'px';
    e.preventDefault();
  }

  function onEnd(e) {
    if (!dragging) return;
    dragging = false;
    guardClicks();
    if (!moved) {
      // Простое нажатие: свёрнутая — раскрыть, открытая — ничего.
      if (fromCollapsed) delete sheet.dataset.state;
      else sheet._guardUntil = 0;
      return;
    }
    var touch = e.changedTouches[0];
    var dy = startY - touch.clientY;
    var elapsed = Date.now() - startTime;
    var velocity = dy / Math.max(elapsed, 1);
    var h = baseH + dy;

    sheet.style.transition = '';
    sheet.style.maxHeight = '';
    sheet.style.minHeight = '';

    // Fast flick overrides position-based snap
    if (Math.abs(velocity) > 0.5) {
      var s = sheet.dataset.state;
      if (velocity < 0) {
        // Fast swipe down
        if (s === 'full') { delete sheet.dataset.state; return; }
        if (!s) { sheet.dataset.state = 'collapsed'; return; }
        closeSheet(); return;
      } else {
        // Fast swipe up
        if (s === 'collapsed') { delete sheet.dataset.state; return; }
        if (!s) { sheet.dataset.state = 'full'; return; }
        return;
      }
    }

    // Position-based snap
    var midCH = (COLLAPSED + halfH()) / 2;
    var midHF = (halfH() + fullH()) / 2;
    delete sheet.dataset.state;
    if (h < COLLAPSED * 0.3) {
      closeSheet();
    } else if (h < midCH) {
      sheet.dataset.state = 'collapsed';
    } else if (h >= midHF) {
      sheet.dataset.state = 'full';
    }
  }

  ['.sheet-handle', '.sheet-header', '.sheet-preview'].forEach(function(sel) {
    var el = sheet.querySelector(sel);
    if (el) {
      el.addEventListener('touchstart', onStart, { passive: true });
      el.addEventListener('touchmove', onMove, { passive: false });
      el.addEventListener('touchend', onEnd, { passive: true });
    }
  });
}

export function resetExpandedModules() {
  if (_expandedModules) _expandedModules.clear();
}
