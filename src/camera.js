// ============================================================
// CAMERA CONTROLS + RAYCASTING (extracted from app.js)
// ============================================================
import {
  camera, targetPosition, zoomTarget,
  setTheta, setPhi, setCamDist, setIsDragging, setPrevMouse,
  setAutoRotate, setIsSmoothZoom, setNeedsRender,
  setTouchStartPos, setIsPinching, setPinchStartDist,
  setMouseStartPos, setMouseMovedDistance, setIsPanningMouse, setPanStartMouse,
  theta, phi, camDist, isDragging, prevMouse,
  autoRotate, isSmoothZoom, needsRender,
  touchStartPos, isPinching, pinchStartDist,
  mouseStartPos, mouseMovedDistance, isPanningMouse, panStartMouse,
  parts, selectedId, setSelectedId,
  meshMap, edgeLineMap, isDarkTheme,
  xrayActive, fastenerMeshes, fastenerData, detailMeshes,
  rulerMode, rulerPoints, rulerLine, setRulerLine, setRulerMode

} from './state.js';

// Dependencies injected via init()
let _handleRaycast = null;
let _updateSheet = null;
let _closeSheet = null;
let _renderPartsList = null;
let _applyXray = null;
let _showToast = null;
let _canvas = null;
let _dimEdgePart = null;

export function initCamera(deps) {
  _handleRaycast = deps.handleRaycast;
  _updateSheet = deps.updateSheet;
  _closeSheet = deps.closeSheet;
  _renderPartsList = deps.renderPartsList;
  _applyXray = deps.applyXray;
  _showToast = deps.showToast;
  _canvas = deps.canvas;
  _dimEdgePart = deps.dimEdgePart || null;
  watchLayout();
}

// Поставить камеру по углам и расстоянию (без проверок).
function place() {
  camera.position.x = targetPosition.x + camDist * Math.sin(phi) * Math.sin(theta);
  camera.position.y = targetPosition.y + camDist * Math.cos(phi);
  camera.position.z = targetPosition.z + camDist * Math.sin(phi) * Math.cos(theta);
  camera.lookAt(targetPosition);
  setNeedsRender(true);
}
// Камеру двигает человек (или вращение): плавный полёт прекращается.
export function updateCamera() {
  goal = null;
  setIsSmoothZoom(false);
  place();
}

// === Свободное поле: часть экрана, не закрытая панелями ===
const el = id => document.getElementById(id);
const WIDE = 1100; // шире — список слева и карточка справа закреплены
function freeArea() {
  const W = (_canvas && _canvas.clientWidth) || window.innerWidth || 1;
  const H = (_canvas && _canvas.clientHeight) || window.innerHeight || 1;
  const a = { W, H, l: 0, r: W, t: 0, b: H };
  const bottomOf = e => { if (e && e.offsetHeight) a.t = Math.max(a.t, e.offsetTop + e.offsetHeight); };
  bottomOf(document.querySelector('.top-panel'));
  bottomOf(el('isolationBar'));
  const bar = document.querySelector('.bottom-toolbar');
  if (bar && bar.offsetHeight) a.b = Math.min(a.b, bar.offsetTop);
  const asm = el('assemblyOverlay');
  if (window.innerWidth >= WIDE) bottomOf(asm);
  else if (asm && asm.offsetHeight) a.b = Math.min(a.b, asm.offsetTop); // на телефоне панель сборки внизу
  const sheet = el('bottomSheet'), open = sheet && sheet.classList.contains('open') && sheet.offsetHeight;
  if (window.innerWidth >= WIDE) {
    const d = el('drawer'), list = el('checklistPanel');
    if (d && d.offsetWidth) a.l = d.offsetLeft + d.offsetWidth;
    if (open) a.r = Math.min(a.r, sheet.offsetLeft);
    if (list && list.offsetWidth) a.r = Math.min(a.r, list.offsetLeft);
  } else if (open) a.b = Math.min(a.b, sheet.offsetTop);
  if (a.r - a.l < 160) { a.l = 0; a.r = W; }
  if (a.b - a.t < 120) { a.t = 0; a.b = H; }
  return a;
}

// Расстояние, с которого коробка целиком видна в свободном поле под данным углом.
function fitAt(box, th, ph, balanced) {
  const a = freeArea();
  const k = Math.tan((camera.fov || 50) * Math.PI / 360);
  const tanV = k * (a.b - a.t) / a.H, tanH = k * (a.r - a.l) / a.H;
  const d = new THREE.Vector3(Math.sin(ph) * Math.sin(th), Math.cos(ph), Math.sin(ph) * Math.cos(th));
  const right = new THREE.Vector3(Math.cos(th), 0, -Math.sin(th));
  const up = new THREE.Vector3().crossVectors(d, right);
  const half = box.getSize(new THREE.Vector3()).multiplyScalar(0.5);
  let dist = 0, r1 = -1e9, r2 = -1e9, u1 = -1e9, u2 = -1e9;
  for (let i = 0; i < 8; i++) {
    const v = new THREE.Vector3(i & 1 ? half.x : -half.x, i & 2 ? half.y : -half.y, i & 4 ? half.z : -half.z);
    const z = v.dot(d), x = v.dot(right) / tanH, y = v.dot(up) / tanV;
    dist = Math.max(dist, Math.abs(x) + z, Math.abs(y) + z);
    r1 = Math.max(r1, z + x); r2 = Math.max(r2, z - x); u1 = Math.max(u1, z + y); u2 = Math.max(u2, z - y);
  }
  if (!balanced) return dist * 1.08;
  // Ближний край из-за перспективы крупнее: сдвигаем центр, чтобы поля слева и справа были равны.
  return {
    dist: Math.max((r1 + r2) / 2, (u1 + u2) / 2) * 1.06,
    target: box.getCenter(new THREE.Vector3()).addScaledVector(right, (r1 - r2) / 2 * tanH).addScaledVector(up, (u1 - u2) / 2 * tanV)
  };
}
function fitSpin(box, ph) { // при вращении модель не должна вылезать ни с одной стороны
  let d = 0;
  for (let i = 0; i < 16; i++) d = Math.max(d, fitAt(box, i * Math.PI / 8, ph));
  return d;
}

// Коробка вокруг деталей по самой 3D-модели (координаты в файле указывают на угол детали, а не на центр).
// at(id, mesh) — где деталь стоит; без него берётся текущее место (во «Взрыве» детали сдвинуты).
export function boxOf(list, at) {
  const box = new THREE.Box3(), v = new THREE.Vector3();
  list.forEach(p => {
    const m = p && meshMap.get(p.id);
    if (!m) return;
    if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
    const b = m.geometry.boundingBox, pos = (at && at(p.id, m)) || m.position;
    for (let i = 0; i < 8; i++) {
      v.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z);
      box.expandByPoint(v.multiply(m.scale).applyQuaternion(m.quaternion).add(pos));
    }
  });
  return box;
}

// === Плавный полёт камеры ===
let goal = null;  // куда летим: { target, dist, theta, phi }
let fit = null;   // что сейчас вписано в экран: { box, dist(th, ph), home }; сбрасывается, когда человек сам приблизил
let offset = { x: 0, y: 0 }, offsetGoal = { x: 0, y: 0 };
let lastTick = 0, wasRotating = false;
const calm = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } };

// Куда смотреть и с какого расстояния, чтобы вписать текущую коробку.
function aim(th, ph) {
  const a = fit.dist ? { dist: fit.dist(th, ph), target: fit.box.getCenter(new THREE.Vector3()) } : fitAt(fit.box, th, ph, true);
  return { target: a.target, dist: Math.max(0.5, Math.min(80, a.dist)) };
}

export const isHomeView = () => !!(fit && fit.home);
export function flyToBox(box, o = {}) {
  if (!camera || !box || box.isEmpty()) return;
  fit = { box: box.clone(), dist: o.dist || null, home: !!o.home };
  const th = o.theta === undefined ? theta : o.theta, ph = o.phi === undefined ? phi : o.phi;
  goal = {
    ...aim(th, ph),
    theta: o.theta === undefined ? null : theta + Math.atan2(Math.sin(th - theta), Math.cos(th - theta)),
    phi: o.phi === undefined ? null : ph
  };
  measureOffset();
  if (!o.keepRotation) setAutoRotate(false);
  if (o.jump || calm()) arrive(); else setIsSmoothZoom(true);
}
function arrive() {
  if (goal) {
    targetPosition.copy(goal.target);
    setCamDist(goal.dist);
    if (goal.theta !== null) setTheta(goal.theta);
    if (goal.phi !== null) setPhi(goal.phi);
  }
  offset = { x: offsetGoal.x, y: offsetGoal.y };
  goal = null;
  setIsSmoothZoom(false);
  applyOffset();
  place();
}
function measureOffset() {
  const a = freeArea();
  offsetGoal = { x: (a.l + a.r) / 2 - a.W / 2, y: (a.t + a.b) / 2 - a.H / 2 };
}
function applyOffset() {
  const a = { W: (_canvas && _canvas.clientWidth) || 1, H: (_canvas && _canvas.clientHeight) || 1 };
  camera.setViewOffset(a.W, a.H, -offset.x, -offset.y, a.W, a.H);
  setNeedsRender(true);
}
// Панель открылась, закрылась или поменяла размер — модель сдвигается в свободное место.
export function layoutChanged(jump) {
  if (!camera) return;
  measureOffset();
  if (fit) {
    const g = goal || {};
    const th = typeof g.theta === 'number' ? g.theta : theta, ph = typeof g.phi === 'number' ? g.phi : phi;
    goal = { ...aim(th, ph),
      theta: typeof g.theta === 'number' ? g.theta : null, phi: typeof g.phi === 'number' ? g.phi : null };
    setIsSmoothZoom(true);
  }
  if (jump || calm()) arrive();
}
function watchLayout() {
  let queued = false;
  const later = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; layoutChanged(false); }); };
  const list = ['drawer', 'bottomSheet', 'checklistPanel', 'assemblyOverlay', 'isolationBar'].map(el).filter(Boolean);
  if (window.ResizeObserver) { const ro = new ResizeObserver(later); list.forEach(e => ro.observe(e)); }
  if (window.MutationObserver) {
    const s = el('bottomSheet');
    if (s) new MutationObserver(later).observe(s, { attributes: true, attributeFilter: ['class', 'data-state'] });
  }
}
// Один шаг плавного движения; вызывается каждый кадр.
export function animateSmoothZoom(now) {
  const dt = Math.min(0.05, Math.max(0.001, (now - lastTick) / 1000));
  lastTick = now;
  if (!camera) return;
  if (autoRotate !== wasRotating) {
    wasRotating = autoRotate;
    if (autoRotate && fit) { const b = fit.box; flyToBox(b, { dist: (th, ph) => fitSpin(b, ph), home: fit.home, keepRotation: true }); }
  }
  const k = 1 - Math.exp(-dt * 7);
  const dx = offsetGoal.x - offset.x, dy = offsetGoal.y - offset.y;
  if (dx || dy) {
    if (Math.abs(dx) + Math.abs(dy) < 0.5) offset = { x: offsetGoal.x, y: offsetGoal.y };
    else offset = { x: offset.x + dx * k, y: offset.y + dy * k };
    applyOffset();
  }
  if (!goal) return;
  targetPosition.lerp(goal.target, k);
  setCamDist(camDist + (goal.dist - camDist) * k);
  if (goal.theta !== null) setTheta(theta + (goal.theta - theta) * k);
  if (goal.phi !== null) setPhi(phi + (goal.phi - phi) * k);
  const left = targetPosition.distanceTo(goal.target) + Math.abs(goal.dist - camDist) +
    (goal.theta !== null ? Math.abs(goal.theta - theta) * camDist : 0) + (goal.phi !== null ? Math.abs(goal.phi - phi) * camDist : 0);
  if (left < camDist * 0.002) {
    targetPosition.copy(goal.target); setCamDist(goal.dist);
    if (goal.theta !== null) setTheta(goal.theta);
    if (goal.phi !== null) setPhi(goal.phi);
    goal = null; setIsSmoothZoom(false);
  }
  place();
}

// Подлететь к детали. around = true — показать её вместе с соседями, чтобы было видно, где она в шкафу.
export function startSmoothZoom(partId, around) {
  startSmoothZoomMany([partId], around === true);
}
export function startSmoothZoomMany(ids, around) {
  const list = parts.filter(p => ids.indexOf(p.id) >= 0);
  if (!list.length) return;
  const box = boxOf(list);
  const whole = visibleBox();
  // around — показать, где деталь в шкафу: шкаф целиком. К совсем мелкой детали подлетаем, иначе её не найти.
  if (around && !whole.isEmpty() && fitAt(box, theta, phi) * 8 >= fitAt(whole, theta, phi)) { flyToBox(whole); return; }
  flyToBox(box, { dist: (th, ph) => {
    const near = fitAt(box, th, ph), all = whole.isEmpty() ? near : fitAt(whole, th, ph);
    return around ? near * 6 : Math.max(near * 1.15, all * 0.42);
  } });
}

// === Raycasting ===
let prevClickKey = null;
// Pre-allocated raycast objects (avoid GC pressure per click)
const _rcMouse = new THREE.Vector2();
const _rcRaycaster = new THREE.Raycaster();
let _rcVisibleCache = null;
let _rcVisibleCacheDirty = true;

export function invalidateVisibleCache() {
  _rcVisibleCacheDirty = true;
}

export function deselectPart() {
  // Нажали в пустое место: снимаем и подсветку блока, если она была.
  if (window._clearModuleHighlight) window._clearModuleHighlight();
  if (selectedId === null) return;
  var prevMesh = meshMap.get(selectedId);
  if (prevMesh) {
    prevMesh.material.emissive.setHex(0);
    prevMesh.material.emissiveIntensity = 0;
    prevMesh.material.transparent = true; // как у всех панелей (было false — другой порядок отрисовки)
    prevMesh.material.opacity = 1;
    prevMesh.material.depthWrite = true;
    prevMesh.material.needsUpdate = true;
  }
  if (_dimEdgePart) _dimEdgePart(selectedId);
  setSelectedId(null);
  if (xrayActive && _applyXray) _applyXray();
  if (_updateSheet) _updateSheet(null);
  if (_closeSheet) _closeSheet();
  if (_renderPartsList) _renderPartsList();
  setNeedsRender(true);
}

export function handleRaycast(clickX, clickY, rect) {
  _rcMouse.x = (clickX - rect.left) / rect.width * 2 - 1;
  _rcMouse.y = -((clickY - rect.top) / rect.height) * 2 + 1;
  _rcRaycaster.setFromCamera(_rcMouse, camera);
  if (_rcVisibleCacheDirty || !_rcVisibleCache) {
    _rcVisibleCache = Array.from(meshMap.values()).filter(m => m.visible === true);
    _rcVisibleCacheDirty = false;
  }
  const meshes = _rcVisibleCache.slice();
  detailMeshes.forEach(arr => {
    arr.forEach(m => { if (m.visible && m.userData && m.userData.partId) meshes.push(m); });
  });
  fastenerMeshes.forEach(m => { if (m.visible && m.userData && m.userData.fastenerId !== undefined) meshes.push(m); });
  const hits = _rcRaycaster.intersectObjects(meshes);
  if (hits.length === 0) { deselectPart(); return; }
  for (let i = 0; i < hits.length; i++) {
    const ud = hits[i].object.userData;
    // Handle InstancedMesh fasteners (batched by geometry+color)
    if (ud && ud.fastenerInstances && hits[i].instanceId !== undefined) {
      const instData = ud.fastenerInstances[hits[i].instanceId];
      if (instData) {
        const f = fastenerData.find(fd => fd.id === instData.fastenerId);
        if (f && _showToast) { _showToast("\uD83D\uDD27 " + (f.name || "Фурнитура") + " [" + (f.type || "?") + "]"); }
      }
      return;
    }
    if (ud && ud.fastenerId !== undefined) {
      const f = fastenerData.find(fd => fd.id === ud.fastenerId);
      if (f && _showToast) { _showToast("\uD83D\uDD27 " + (f.name || "Фурнитура") + " [" + (f.type || "?") + "]"); }
      return;
    }
  }
  const seen = {};
  const unique = [];
  for (let i = 0; i < hits.length; i++) {
    const pid = hits[i].object.userData.partId;
    if (pid !== undefined && !seen[pid]) { seen[pid] = true; unique.push({ id: pid, dist: hits[i].distance, obj: hits[i].object }); }
  }
  if (unique.length === 0) return;
  let bestId = unique[0].id;
  let bestVol = Infinity;
  const closestDist = unique[0].dist;
  for (let k = 0; k < unique.length; k++) {
    if (unique[k].dist - closestDist > 0.01) break;
    const geo = unique[k].obj.geometry;
    const params = geo.parameters || {};
    const vol = (params.width || 1) * (params.height || 1) * (params.depth || 1);
    if (vol < bestVol) { bestVol = vol; bestId = unique[k].id; }
  }
  const clickKey = Math.round(clickX * 10) + ',' + Math.round(clickY * 10);
  if (clickKey === prevClickKey && unique.length > 1) {
    let idx = 0;
    for (let m = 0; m < unique.length; m++) { if (unique[m].id === bestId) { idx = m; break; } }
    bestId = unique[(idx + 1) % unique.length].id;
  }
  prevClickKey = clickKey;
  // Delegate to main app for selection logic (block mode, module highlight, etc.)
  if (_handleRaycast) _handleRaycast(bestId);
}

// === Ruler / Measurement ===
function clearRulerVisuals() {
  const _scene = rulerLine ? rulerLine.parent : null;
  rulerPoints.forEach(function(p) {
    if (p.mesh && p.mesh.parent) p.mesh.parent.remove(p.mesh);
    if (p.mesh && p.mesh.geometry) p.mesh.geometry.dispose();
    if (p.mesh && p.mesh.material) p.mesh.material.dispose();
  });
  rulerPoints.length = 0;
  if (rulerLine) {
    if (rulerLine.parent) rulerLine.parent.remove(rulerLine);
    if (rulerLine.geometry) rulerLine.geometry.dispose();
    if (rulerLine.material) rulerLine.material.dispose();
    setRulerLine(null);
  }
  // Remove ruler label sprite (stored on canvas as __rulerLabel)
  if (_canvas && _canvas.__rulerLabel) {
    var lbl = _canvas.__rulerLabel;
    if (lbl.parent) lbl.parent.remove(lbl);
    if (lbl.material && lbl.material.map) lbl.material.map.dispose();
    if (lbl.material) lbl.material.dispose();
    _canvas.__rulerLabel = null;
  }
  if (_scene) setNeedsRender(true);
}

function createRulerLabel(distance) {
  var cv = document.createElement('canvas');
  cv.width = 256; cv.height = 128;
  var ctx = cv.getContext('2d');
  // Dark background pill
  ctx.fillStyle = 'rgba(20,20,26,0.85)';
  roundRect(ctx, 8, 20, 240, 88, 16);
  ctx.fill();
  // Orange border
  ctx.strokeStyle = '#ff8a2a';
  ctx.lineWidth = 3;
  roundRect(ctx, 8, 20, 240, 88, 16);
  ctx.stroke();
  // Text
  ctx.font = 'bold 48px system-ui, -apple-system, Arial';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(distance.toFixed(0) + ' mm', 128, 64);
  var tex = new THREE.CanvasTexture(cv);
  tex.minFilter = THREE.LinearFilter;
  var spr = new THREE.Sprite(new THREE.SpriteMaterial({
    map: tex, depthTest: true, depthWrite: false, transparent: true
  }));
  spr.scale.set(0.12, 0.06, 1);
  return spr;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function getRulerHitPoint(clickX, clickY, rect) {
  _rcMouse.x = (clickX - rect.left) / rect.width * 2 - 1;
  _rcMouse.y = -((clickY - rect.top) / rect.height) * 2 + 1;
  _rcRaycaster.setFromCamera(_rcMouse, camera);
  if (_rcVisibleCacheDirty || !_rcVisibleCache) {
    _rcVisibleCache = Array.from(meshMap.values()).filter(function(m) { return m.visible === true; });
    _rcVisibleCacheDirty = false;
  }
  var meshes = _rcVisibleCache.slice();
  detailMeshes.forEach(function(arr) {
    arr.forEach(function(m) { if (m.visible && m.userData && m.userData.partId) meshes.push(m); });
  });
  var hits = _rcRaycaster.intersectObjects(meshes);
  if (hits.length === 0) return null;
  return hits[0].point.clone();
}

export function addRulerPoint(clickX, clickY, rect) {
  var hitPt = getRulerHitPoint(clickX, clickY, rect);
  if (!hitPt) return;

  // If 2 points already, clear and start over
  if (rulerPoints.length >= 2) {
    clearRulerVisuals();
  }

  // Create marker sphere
  var sphereGeo = new THREE.SphereGeometry(0.005, 12, 12);
  var sphereMat = new THREE.MeshBasicMaterial({ color: 0xff8a2a });
  var sphere = new THREE.Mesh(sphereGeo, sphereMat);
  sphere.position.copy(hitPt);
  scene.add(sphere);
  rulerPoints.push({ point: hitPt, mesh: sphere });

  if (rulerPoints.length === 2) {
    var p1 = rulerPoints[0].point;
    var p2 = rulerPoints[1].point;
    // Create line
    var lineGeo = new THREE.BufferGeometry().setFromPoints([p1, p2]);
    var lineMat = new THREE.LineBasicMaterial({ color: 0xff8a2a, linewidth: 2 });
    var line = new THREE.Line(lineGeo, lineMat);
    scene.add(line);
    setRulerLine(line);
    // Distance in mm (model units are meters, scale 0.001)
    var distM = p1.distanceTo(p2);
    var distMm = distM * 1000;
    // Label at midpoint
    var mid = p1.clone().add(p2).multiplyScalar(0.5);
    var label = createRulerLabel(distMm);
    label.position.copy(mid);
    label.position.y += 0.02;
    scene.add(label);
    if (_canvas) _canvas.__rulerLabel = label;
    // Toast
    if (_showToast) _showToast('📏 ' + distMm.toFixed(0) + ' мм');
  } else {
    if (_showToast) _showToast('📍 Точка 1 — нажмите вторую точку');
  }
  setNeedsRender(true);
}

export function startRulerMode() {
  setRulerMode(true);
  if (_canvas) _canvas.style.cursor = 'crosshair';
  clearRulerVisuals();
  if (_showToast) _showToast('📏 Режим линейки — нажмите на поверхность');
}

export function stopRulerMode() {
  setRulerMode(false);
  if (_canvas) _canvas.style.cursor = '';
  clearRulerVisuals();
}

// === Touch Controls ===
export function onTouchStart(touchEvent) {
  touchEvent.preventDefault();
  const touches = touchEvent.touches;
  if (touches.length === 1) {
    setTouchStartPos({ x: touches[0].clientX, y: touches[0].clientY });
    setIsDragging(true);
    setPrevMouse({ x: touches[0].clientX, y: touches[0].clientY });
    setAutoRotate(false);
    turnDue = true;
  } else if (touches.length === 2) {
    setIsPinching(true);
    setIsDragging(false);
    const dx = touches[0].clientX - touches[1].clientX;
    const dy = touches[0].clientY - touches[1].clientY;
    setPinchStartDist(Math.hypot(dx, dy));
    startGrip((touches[0].clientX + touches[1].clientX) / 2, (touches[0].clientY + touches[1].clientY) / 2);
  }
}

// === За что держится камера ===
// Поворот идёт вокруг места, на которое человек смотрит, а сдвиг и приближение держат точку под пальцами.
// Раньше поворот шёл вокруг невидимой точки: после сдвига она оставалась в стороне, и модель улетала с экрана.
let pivot = null; // поворот: { point, x, y, z } — точка модели и где от неё стоит центр взгляда
let grip = null;  // сдвиг/приближение: { point, depth }
const _pickRay = new THREE.Raycaster(), _pickAt = new THREE.Vector2();

function axes() {
  const d = new THREE.Vector3(Math.sin(phi) * Math.sin(theta), Math.cos(phi), Math.sin(phi) * Math.cos(theta));
  const right = new THREE.Vector3(Math.cos(theta), 0, -Math.sin(theta));
  return { d, right, up: new THREE.Vector3().crossVectors(d, right) };
}
const viewW = () => (_canvas && _canvas.clientWidth) || 1, viewH = () => (_canvas && _canvas.clientHeight) || 1;
const viewCenter = () => ({ x: viewW() / 2 + offset.x, y: viewH() / 2 + offset.y });
const pixelAt = depth => 2 * Math.tan((camera.fov || 50) * Math.PI / 360) * depth / viewH(); // размер пикселя на этой глубине
const solidMeshes = () => {
  const all = Array.from(meshMap.values()).filter(m => m.visible), solid = all.filter(m => m.material.opacity > 0.25);
  return solid.length ? solid : all;
};
function pickPoint(x, y, meshes) {
  _pickAt.set(x / viewW() * 2 - 1, 1 - y / viewH() * 2);
  _pickRay.setFromCamera(_pickAt, camera);
  const hit = _pickRay.intersectObjects(meshes, false)[0];
  return hit ? hit.point.clone() : null;
}
const visibleBox = () => boxOf(parts.filter(p => { const m = meshMap.get(p.id); return m && m.visible; }));
// Сколько коробки видно в свободном поле: w и h — видимый кусок, part — его доля. null — камера внутри модели.
function onScreen(box) {
  camera.updateMatrixWorld();
  const a = freeArea(), v = new THREE.Vector3(), d = axes().d;
  let x1 = 1e9, x2 = -1e9, y1 = 1e9, y2 = -1e9;
  for (let i = 0; i < 8; i++) {
    v.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z);
    if (camera.position.clone().sub(v).dot(d) <= 0) return null;
    v.project(camera);
    const x = (v.x + 1) / 2 * a.W, y = (1 - v.y) / 2 * a.H;
    x1 = Math.min(x1, x); x2 = Math.max(x2, x); y1 = Math.min(y1, y); y2 = Math.max(y2, y);
  }
  const w = Math.min(a.r, x2) - Math.max(a.l, x1), h = Math.min(a.b, y2) - Math.max(a.t, y1);
  return { w, h, part: Math.max(0, w) * Math.max(0, h) / Math.max(1, (x2 - x1) * (y2 - y1)),
    zoomed: x2 - x1 > (a.r - a.l) * 1.25 || y2 - y1 > (a.b - a.t) * 1.25 };
}
let turnDue = false; // точку поворота ищем при первом движении, чтобы простое нажатие не ждало
function startTurn() {
  pivot = null; turnDue = false;
  if (fit || !meshMap.size) return; // модель или деталь стоит по центру — крутим вокруг её середины
  const whole = visibleBox();
  if (whole.isEmpty()) return;
  const seen = onScreen(whole);
  // Модель не приближали и её видно — вокруг её середины; приблизили — вокруг того места, на которое смотрят.
  let point = seen && !seen.zoomed && seen.part > 0.3 ? whole.getCenter(new THREE.Vector3()) : null;
  camera.updateMatrixWorld();
  const meshes = solidMeshes(), a = freeArea(), c = viewCenter();
  const stepX = (a.r - a.l) / 9, stepY = (a.b - a.t) / 9;
  for (let ring = 0; ring <= 4 && !point; ring++) { // от центра экрана наружу: ближайшее к центру место модели
    for (let i = -ring; i <= ring && !point; i++) for (let j = -ring; j <= ring && !point; j++) {
      if (Math.max(Math.abs(i), Math.abs(j)) === ring) point = pickPoint(c.x + i * stepX, c.y + j * stepY, meshes);
    }
  }
  if (!point) point = whole.getCenter(new THREE.Vector3());
  const v = targetPosition.clone().sub(point), b = axes();
  pivot = { point, x: v.dot(b.right), y: v.dot(b.up), z: v.dot(b.d) };
}
function turned() {
  if (goal) { goal.theta = null; goal.phi = null; }
  if (pivot) {
    const b = axes();
    targetPosition.copy(pivot.point).addScaledVector(b.right, pivot.x).addScaledVector(b.up, pivot.y).addScaledVector(b.d, pivot.z);
  }
  place();
}
function startGrip(clientX, clientY) {
  const r = _canvas.getBoundingClientRect(), x = clientX - r.left, y = clientY - r.top;
  camera.updateMatrixWorld();
  const b = axes(), c = viewCenter();
  let point = meshMap.size ? pickPoint(x, y, solidMeshes()) : null;
  let depth = point ? camera.position.clone().sub(point).dot(b.d) : 0;
  if (!(depth > 0)) {
    depth = camDist;
    point = targetPosition.clone().addScaledVector(b.right, (x - c.x) * pixelAt(depth)).addScaledVector(b.up, -(y - c.y) * pixelAt(depth));
  }
  grip = { point, depth };
}
function moveGrip(clientX, clientY, scale) {
  if (!grip) return;
  const r = _canvas.getBoundingClientRect(), b = axes(), c = viewCenter();
  const depth = Math.max(Math.min(grip.depth, 0.3), Math.min(80, grip.depth / scale));
  const k = pixelAt(depth);
  fit = null;
  setCamDist(depth);
  targetPosition.copy(grip.point).addScaledVector(b.right, -(clientX - r.left - c.x) * k).addScaledVector(b.up, (clientY - r.top - c.y) * k);
  updateCamera();
}
// Увели модель за край экрана — возвращаем её целиком, угол не меняем.
function keepInSight() {
  if (fit || !meshMap.size) return;
  const whole = visibleBox(), s = whole.isEmpty() ? null : onScreen(whole);
  if (s && (s.w < 40 || s.h < 40)) flyToBox(whole, { home: true });
}

export function onTouchMove(moveEvent) {
  moveEvent.preventDefault();
  const moveTouches = moveEvent.touches;
  if (moveTouches.length === 1 && isDragging) {
    if (turnDue) startTurn();
    setTheta(theta - (moveTouches[0].clientX - prevMouse.x) * 0.008);
    setPhi(Math.max(0.2, Math.min(Math.PI - 0.2, phi - (moveTouches[0].clientY - prevMouse.y) * 0.008)));
    setPrevMouse({ x: moveTouches[0].clientX, y: moveTouches[0].clientY });
    turned();
  } else if (moveTouches.length === 2 && isPinching) {
    const pinchDx = moveTouches[0].clientX - moveTouches[1].clientX;
    const pinchDy = moveTouches[0].clientY - moveTouches[1].clientY;
    const currentDist = Math.hypot(pinchDx, pinchDy);
    moveGrip((moveTouches[0].clientX + moveTouches[1].clientX) / 2, (moveTouches[0].clientY + moveTouches[1].clientY) / 2,
      pinchStartDist > 0 ? currentDist / pinchStartDist : 1);
  }
}

export function onTouchEnd(endEvent) {
  if (touchStartPos && !isPinching) {
    const canvasRect = _canvas.getBoundingClientRect();
    const changedTouch = endEvent.changedTouches[0];
    if (Math.abs(changedTouch.clientX - touchStartPos.x) < 5 && Math.abs(changedTouch.clientY - touchStartPos.y) < 5) {
      if (rulerMode) {
        addRulerPoint(changedTouch.clientX, changedTouch.clientY, canvasRect);
      } else {
        handleRaycast(changedTouch.clientX, changedTouch.clientY, canvasRect);
      }
    }
  }
  if (isPinching) keepInSight();
  setIsDragging(false);
  setIsPinching(false);
  setTouchStartPos(null);
  grip = null; pivot = null; turnDue = false;
}

// === Mouse Controls ===
export function onMouseDown(mouseEvent) {
  if (mouseEvent.button === 0) {
    setMouseStartPos({ x: mouseEvent.clientX, y: mouseEvent.clientY });
    setMouseMovedDistance(0);
    setIsDragging(true);
    setPrevMouse({ x: mouseEvent.clientX, y: mouseEvent.clientY });
    setAutoRotate(false);
    turnDue = true;
  } else if (mouseEvent.button === 2) {
    setIsPanningMouse(true);
    setPanStartMouse({ x: mouseEvent.clientX, y: mouseEvent.clientY });
    startGrip(mouseEvent.clientX, mouseEvent.clientY);
  }
}

export function onMouseMove(moveEvt) {
  if (isPanningMouse && grip) { moveGrip(moveEvt.clientX, moveEvt.clientY, 1); return; }
  if (!isDragging) return;
  if (turnDue) startTurn();
  const deltaX = moveEvt.clientX - prevMouse.x;
  const deltaY = moveEvt.clientY - prevMouse.y;
  setMouseMovedDistance(mouseMovedDistance + Math.abs(deltaX) + Math.abs(deltaY));
  setTheta(theta - deltaX * 0.005);
  setPhi(Math.max(0.2, Math.min(Math.PI - 0.2, phi - deltaY * 0.005)));
  setPrevMouse({ x: moveEvt.clientX, y: moveEvt.clientY });
  turned();
}

export function onMouseUp() {
  if (isDragging && mouseStartPos && mouseMovedDistance < 5) {
    const canvasRect = _canvas.getBoundingClientRect();
    if (rulerMode) {
      addRulerPoint(mouseStartPos.x, mouseStartPos.y, canvasRect);
    } else {
      handleRaycast(mouseStartPos.x, mouseStartPos.y, canvasRect);
    }
  }
  if (isPanningMouse) keepInSight();
  grip = null; pivot = null; turnDue = false;
  setIsDragging(false);
  setIsPanningMouse(false);
  setPanStartMouse(null);
  setMouseStartPos(null);
  setMouseMovedDistance(0);
}

export function onWheel(wheelEvent) {
  wheelEvent.preventDefault();
  // Приближаем то, на что показывает курсор.
  startGrip(wheelEvent.clientX, wheelEvent.clientY);
  moveGrip(wheelEvent.clientX, wheelEvent.clientY, Math.exp(-Math.max(-300, Math.min(300, wheelEvent.deltaY)) * 0.001));
  if (!isPanningMouse) grip = null; if (isDragging) turnDue = true;
}

export function setupCameraControls(canvasEl) {
  _canvas = canvasEl;
  canvasEl.addEventListener('touchstart', onTouchStart, { passive: false });
  canvasEl.addEventListener('touchmove', onTouchMove, { passive: false });
  canvasEl.addEventListener('touchend', onTouchEnd, { passive: false });
  canvasEl.addEventListener('mousedown', onMouseDown);
  window.addEventListener('mousemove', onMouseMove);
  window.addEventListener('mouseup', onMouseUp);
  canvasEl.addEventListener('wheel', onWheel, { passive: false });
  canvasEl.addEventListener('contextmenu', function(e) { e.preventDefault(); });
}
