// ============================================================
// ASSEMBLY MODE (extracted from app.js)
// ============================================================
import {
  assemblyMode, setAssemblyMode,
  assemblyIndex, setAssemblyIndex,
  assemblyPrevIndex, setAssemblyPrevIndex,
  assemblyOrder, setAssemblyOrder,
  assemblyPlaying, setAssemblyPlaying,
  assemblyTimer, setAssemblyTimer,
  parts, moduleMap, meshMap, isolatedModule,
  isDarkTheme, setAutoRotate, setNeedsRender
} from './state.js';
import { STAGES, hardwareBySteps } from './order.js';
import { askConfirm } from './dialog.js';

let _startSmoothZoom = null;
let _tint = function(){}, _flyIn = function(){};
let _updateSheet = null;
let _openSheet = null;
let _renderPartsListDeferred = null;
let _showToast = null;
let _resetAllEdges = null;
let _setEdgeHex = null;
let _dimEdgePart = null;
let _hideEdgePart = null;
let _showEdgePart = null;
let _isHidden = null;
let _onStart = null;
let _plan = null;
let _links = null;
let stageOf = new Map();     // id детали -> этап
let hardwareAt = new Map();  // id детали -> крепёж этого шага
let _onStop = null;
let _projectId = null, _mark = null;
let marked = new Set();      // что отметила сама сборка: только эти отметки снимает «Назад»

export function initAssembly(deps) {
  _startSmoothZoom = deps.startSmoothZoom;
  if (deps.tint) _tint = deps.tint;
  if (deps.flyIn) _flyIn = deps.flyIn;
  _updateSheet = deps.updateSheet;
  _openSheet = deps.openSheet;
  _renderPartsListDeferred = deps.renderPartsListDeferred;
  _showToast = deps.showToast;
  _resetAllEdges = deps.resetAllEdges || function(){};
  _setEdgeHex = deps.setEdgeHex || function(){};
  _dimEdgePart = deps.dimEdgePart || function(){};
  _hideEdgePart = deps.hideEdgePart || function(){};
  _showEdgePart = deps.showEdgePart || function(){};
  _isHidden = deps.isHidden || function(){ return false; };
  _plan = deps.plan;
  _links = deps.links || (() => []);
  _onStart = deps.onStart || function(){};
  _onStop = deps.onStop || function(){};
  _projectId = deps.projectId || (() => null);
  _mark = deps.mark || (() => false);
}

// === Место, где остановились: своё у каждого проекта (и у отдельно показанного модуля) ===
const KEY = 'aivoAsm:';
let placeAt = null; // ключ запоминаем при входе: модуль могут показать отдельно уже посреди сборки
const placeKey = () => { const id = _projectId(); return id ? KEY + id + ':' + (isolatedModule || '') : null; };
function readPlace() {
  try { return JSON.parse(localStorage.getItem(placeAt) || 'null'); } catch (e) { return null; }
}
function savePlace() {
  const k = placeAt, p = assemblyOrder[assemblyIndex];
  if (!k || !p) return;
  try {
    if (assemblyIndex === 0) localStorage.removeItem(k);
    else localStorage.setItem(k, JSON.stringify({ part: p.id, marked: [...marked] }));
  } catch (e) {}
}
function forgetPlace() { try { localStorage.removeItem(placeAt); } catch (e) {} }
// «Снять отметки»: сборка этого проекта начинается заново.
export function resetAssemblyPlace(project) {
  const id = project || _projectId();
  if (id === _projectId()) marked.clear();
  if (!id) return;
  try { Object.keys(localStorage).filter(k => k.startsWith(KEY + id + ':')).forEach(k => localStorage.removeItem(k)); } catch (e) {}
}

// Кнопка «Сборка»: продолжить с места остановки или пройти с начала.
export async function openAssembly() {
  if (assemblyMode) { toggleAssembly(); return; }
  buildAssemblyOrder();
  placeAt = placeKey();
  const place = readPlace(), at = place ? assemblyOrder.findIndex(p => p.id === place.part) : -1;
  marked = new Set();
  if (at > 0) {
    const go = await askConfirm('В прошлый раз остановились на шаге ' + (at + 1) + ' из ' + assemblyOrder.length + '.',
      { ok: 'Продолжить', cancel: 'С начала', dismiss: null });
    if (go === null || assemblyMode) return;
    if (go) { marked = new Set(place.marked || []); toggleAssembly(at); return; }
  }
  toggleAssembly();
}
// «Дальше»: деталь поставлена — отмечаем её собранной.
export function assemblyNext() {
  const p = assemblyOrder[assemblyIndex];
  if (!p) return;
  stopAssemblyPlay();
  const last = assemblyIndex >= assemblyOrder.length - 1;
  if (_mark(p.id, true)) marked.add(p.id);
  if (last) { forgetPlace(); toggleAssembly(); return; }
  setAssemblyIndex(assemblyIndex + 1);
  savePlace();
  updateAssemblyStep();
}
export function assemblyBack() {
  if (assemblyIndex <= 0) return;
  stopAssemblyPlay();
  setAssemblyIndex(assemblyIndex - 1);
  const p = assemblyOrder[assemblyIndex];
  if (marked.delete(p.id)) _mark(p.id, false);
  savePlace();
  updateAssemblyStep();
}

export function toggleAssembly(from) {
  setAssemblyMode(!assemblyMode);
  document.getElementById('assembleBtn').classList.toggle('active', assemblyMode);
  document.body.classList.toggle('asm-on', assemblyMode);
  document.getElementById('assemblyOverlay').classList.toggle('active', assemblyMode);
  if (assemblyMode) {
    _onStart();
    buildAssemblyOrder();
    setAssemblyIndex(from > 0 ? from : 0);
    setAssemblyPrevIndex(-1);
    updateAssemblyStep();
    setAutoRotate(false);
  } else {
    stopAssemblyPlay();
    // Restore all mesh opacities when exiting assembly mode
    meshMap.forEach(m => {
      m.material.emissive.setHex(0);
      m.material.emissiveIntensity = 0;
      m.material.transparent = true;
      m.material.opacity = 1;
      m.material.depthWrite = true;
      m.material.needsUpdate = true;
    });
    _resetAllEdges();
    _onStop();
    setNeedsRender(true);
  }
}

function buildAssemblyOrder() {
  const list = isolatedModule && moduleMap.has(isolatedModule) ? moduleMap.get(isolatedModule) : parts;
  const byId = new Map(list.map(p => [p.id, p])), plan = _plan(list);
  stageOf = new Map(plan.map(s => [s.id, STAGES[s.stage]]));
  hardwareAt = hardwareBySteps(plan.map(s => s.id), _links());
  setAssemblyOrder(plan.map(s => byId.get(s.id)));
}

function dress(part, state) {
  const mesh = part && meshMap.get(part.id);
  if (!mesh) return;
  const mat = mesh.material, later = state === 'later', now = state === 'now';
  mat.emissive.setHex(now ? 0x00D4AA : 0);
  mat.emissiveIntensity = now ? 0.42 : 0;
  if (now) _tint(mesh);
  mat.transparent = true;
  mat.opacity = later ? 0.17 : 1;
  mat.depthWrite = !later;
  mat.needsUpdate = true;
  if (later || _isHidden(part.id)) _hideEdgePart(part.id);
  else { _showEdgePart(part.id); _setEdgeHex(part.id, now ? 0x00D4AA : 0x000000); }
}

export function updateAssemblyStep() {
  if (assemblyOrder.length === 0) return;
  const currentPart = assemblyOrder[assemblyIndex];
  if (!currentPart) return;
  const last = assemblyIndex >= assemblyOrder.length - 1, forward = assemblyIndex > assemblyPrevIndex;
  document.getElementById('assemblyStepLabel').innerHTML = '<span>Шаг</span> <b>' + (assemblyIndex + 1) + '</b> <span>из ' + assemblyOrder.length + ' · ' + (stageOf.get(currentPart.id) || STAGES[0]) + '</span>';
  document.getElementById('assemblyOverlay').style.setProperty('--p', (assemblyIndex + 1) / assemblyOrder.length);
  document.getElementById('assemblyName').textContent = currentPart.name || currentPart.code || 'Деталь';
  document.getElementById('assemblyCode').textContent = [currentPart.code, currentPart.position ? 'поз. ' + currentPart.position : '',
    [currentPart.L, currentPart.W, currentPart.T].filter(Boolean).map(v => Math.round(v * 10) / 10).join('×')].filter(Boolean).join(' · ');
  const hw = hardwareAt.get(currentPart.id) || [], hwEl = document.getElementById('assemblyHardware');
  hwEl.textContent = hw.map(h => h.name + ' — ' + h.count + ' шт.').join(', ');
  hwEl.hidden = !hw.length;
  document.getElementById('asmPrev').disabled = assemblyIndex === 0;
  document.getElementById('asmNextText').textContent = last ? 'Готово' : 'Дальше';

  // Поставленные детали — обычные, текущая — зелёная, будущие — едва видны.
  if (assemblyPrevIndex < 0) assemblyOrder.forEach((p, i) => dress(p, i < assemblyIndex ? 'done' : 'later'));
  else {
    const from = Math.min(assemblyPrevIndex, assemblyIndex), to = Math.max(assemblyPrevIndex, assemblyIndex);
    for (let i = from; i <= to; i++) dress(assemblyOrder[i], i < assemblyIndex ? 'done' : 'later');
  }
  setAssemblyPrevIndex(assemblyIndex);
  dress(currentPart, 'now');
  if (forward) _flyIn(currentPart.id);
  if (_startSmoothZoom) _startSmoothZoom(currentPart.id, true);
  if (_updateSheet) _updateSheet(currentPart);
  // На телефоне название и размеры уже есть в панели сборки, карточку открывают нажатием на название.
  if (_openSheet && window.innerWidth >= 1100) _openSheet();
  if (_renderPartsListDeferred) _renderPartsListDeferred();
  setNeedsRender(true);
}

export function stopAssemblyPlay() {
  setAssemblyPlaying(false);
  if (assemblyTimer) clearInterval(assemblyTimer);
  setAssemblyTimer(null);
  document.getElementById('asmPlay').innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" stroke="none"><polygon points="5 3 19 12 5 21 5 3"/></svg>';
}

export function toggleAssemblyPlay() {
  if (assemblyPlaying) {
    stopAssemblyPlay();
  } else {
    setAssemblyPlaying(true);
    document.getElementById('asmPlay').innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" stroke="none"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>';
    setAssemblyTimer(setInterval(() => {
      if (assemblyIndex >= assemblyOrder.length - 1) { stopAssemblyPlay(); return; } // дошли до конца — остановились
      setAssemblyIndex(assemblyIndex + 1);
      updateAssemblyStep();
    }, 1500));
  }
}

export function openAssemblyCard() {
  document.getElementById('bottomSheet').removeAttribute('data-state');
  if (_openSheet) _openSheet();
}
