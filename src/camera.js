// ============================================================
// CAMERA CONTROLS + RAYCASTING (extracted from app.js)
// ============================================================
import {
  camera, scene, targetPosition, zoomTarget,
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
  bottomOf(el('isolationBar')); bottomOf(el('rulerBar'));
  const bar = document.querySelector('.bottom-toolbar');
  if (bar && bar.offsetHeight) a.b = Math.min(a.b, bar.offsetTop);
  const asm = el('assemblyOverlay');
  const info = el('sceneInfo');
  if (info && info.offsetHeight && info.offsetTop > H / 2) a.b = Math.min(a.b, info.offsetTop); // на телефоне «Осталось» стоит под моделью
  if (asm && asm.offsetHeight) a.b = Math.min(a.b, asm.offsetTop); // панель сборки внизу, под моделью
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
  const list = ['drawer', 'bottomSheet', 'checklistPanel', 'assemblyOverlay', 'isolationBar', 'sceneInfo'].map(el).filter(Boolean);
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

// === Линейка ===
// Точка прилипает к углу или краю детали: пальцем точно в угол не попасть.
let rulerExtras = []; // цифра на линии
const _edgeCache = new WeakMap();
const RULER_COLOR = 0xff8a2a;

function clearRulerVisuals() {
  const drop = o => {
    if (!o) return;
    if (o.parent) o.parent.remove(o);
    if (o.isMesh) o.geometry.dispose(); // у спрайтов геометрия общая
    if (o.material.map) o.material.map.dispose();
    o.material.dispose();
  };
  rulerPoints.forEach(p => drop(p.mesh));
  rulerPoints.length = 0;
  drop(rulerLine); setRulerLine(null);
  rulerExtras.forEach(drop); rulerExtras = [];
  setNeedsRender(true);
}

// Табличка постоянного размера на экране, поверх модели.
function rulerSprite(w, h, scale, draw) {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  draw(cv.getContext('2d'));
  const tex = new THREE.CanvasTexture(cv); tex.minFilter = THREE.LinearFilter; tex.encoding = THREE.sRGBEncoding;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, depthWrite: false, transparent: true, sizeAttenuation: false, toneMapped: false, fog: false }));
  s.scale.set(scale * w / h, scale, 1);
  return s;
}
function rulerDot() {
  return rulerSprite(64, 64, 0.02, ctx => {
    ctx.beginPath(); ctx.arc(32, 32, 26, 0, Math.PI * 2);
    ctx.fillStyle = '#ff8a2a'; ctx.fill(); ctx.lineWidth = 9; ctx.strokeStyle = '#ffffff'; ctx.stroke();
  });
}
function rulerLabel(text) {
  return rulerSprite(320, 112, 0.042, ctx => {
    ctx.font = '700 60px Inter, system-ui, -apple-system, Arial';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const w = Math.min(312, ctx.measureText(text).width + 48);
    roundRect(ctx, 160 - w / 2, 8, w, 96, 24);
    ctx.fillStyle = '#ff8a2a'; ctx.fill();
    ctx.fillStyle = '#12161c'; ctx.fillText(text, 160, 59);
  });
}

// Линия одной толщины на экране при любом приближении (обычная линия WebGL — волосок в 1 точку).
function rulerStroke(p1, p2) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 8, 1, true),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(RULER_COLOR).convertSRGBToLinear(), depthTest: false, depthWrite: false, transparent: true, toneMapped: false, fog: false }));
  const len = p1.distanceTo(p2);
  m.position.copy(p1).add(p2).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), p2.clone().sub(p1).normalize());
  m.onBeforeRender = (r, s, cam) => {
    const k = cam.position.distanceTo(m.position) * 0.0016;
    m.scale.set(k, len, k); m.updateMatrixWorld(true);
  };
  m.frustumCulled = false;
  return m;
}
// Цифра стоит над серединой линии, но за край экрана не уходит.
function keepLabelInView(r, s, cam) {
  const a = freeArea(), v = this.position.clone().project(cam), P = cam.projectionMatrix.elements;
  const w = this.scale.x * P[0], h = this.scale.y * P[5]; // размер таблички в долях экрана
  const fit1 = (x, lo, hi) => lo < hi ? Math.max(lo, Math.min(hi, x)) : x;
  const x = fit1(v.x, a.l / a.W * 2 - 1 + w / 2, a.r / a.W * 2 - 1 - w / 2), y = fit1(v.y + h * 0.85, 1 - a.b / a.H * 2 + h / 2, 1 - a.t / a.H * 2 - h / 2);
  this.center.set(0.5 - (x - v.x) / w, 0.5 - (y - v.y) / h);
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function edgesOf(geometry) {
  let e = _edgeCache.get(geometry);
  if (!e) { const g = new THREE.EdgesGeometry(geometry, 30); e = g.attributes.position.array; g.dispose(); _edgeCache.set(geometry, e); }
  return e;
}

function getRulerHitPoint(clickX, clickY, rect, touch) {
  const meshes = Array.from(meshMap.values()).filter(m => m.visible);
  detailMeshes.forEach(arr => arr.forEach(m => { if (m.visible && m.userData && m.userData.partId) meshes.push(m); }));
  camera.updateMatrixWorld();
  const shoot = (x, y) => {
    _rcMouse.set((x - rect.left) / rect.width * 2 - 1, 1 - (y - rect.top) / rect.height * 2);
    _rcRaycaster.setFromCamera(_rcMouse, camera);
    return _rcRaycaster.intersectObjects(meshes)[0] || null;
  };
  let hit = shoot(clickX, clickY);
  const miss = touch ? 14 : 7; // чуть мимо края — тоже попали
  for (let i = 0; i < 8 && !hit; i++) hit = shoot(clickX + Math.cos(i * Math.PI / 4) * miss, clickY + Math.sin(i * Math.PI / 4) * miss);
  if (!hit) return null;
  shoot(clickX, clickY); // луч снова туда, куда нажали
  const ray = _rcRaycaster.ray, e = edgesOf(hit.object.geometry), mw = hit.object.matrixWorld;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), on = new THREE.Vector3(), v = new THREE.Vector3();
  let corner = null, cs = touch ? 24 : 13, edge = null, es = touch ? 14 : 8;
  // Расстояние на экране; дальний угол той же детали уступает ближнему.
  const score = p => {
    v.copy(p).project(camera);
    if (v.z > 1) return Infinity;
    const px = Math.hypot((v.x + 1) / 2 * rect.width + rect.left - clickX, (1 - v.y) / 2 * rect.height + rect.top - clickY);
    return px + Math.max(0, camera.position.distanceTo(p) - hit.distance) * 60;
  };
  for (let i = 0; i < e.length; i += 6) {
    a.set(e[i], e[i + 1], e[i + 2]).applyMatrix4(mw); b.set(e[i + 3], e[i + 4], e[i + 5]).applyMatrix4(mw);
    let s = score(a); if (s < cs) { cs = s; corner = a.clone(); }
    s = score(b); if (s < cs) { cs = s; corner = b.clone(); }
    ray.distanceSqToSegment(a, b, null, on);
    s = score(on); if (s < es) { es = s; edge = on.clone(); }
  }
  return corner || edge || hit.point.clone();
}

function rulerSay(main, more) {
  const bar = el('rulerBar');
  bar.querySelector('.ruler-main').textContent = main;
  bar.querySelector('.ruler-more').textContent = more || '';
}

export function addRulerPoint(clickX, clickY, rect, touch) {
  const point = getRulerHitPoint(clickX, clickY, rect, touch);
  if (!point) { if (rulerPoints.length !== 2) rulerSay('Мимо', 'Нажмите на саму деталь'); return; }
  if (rulerPoints.length >= 2) clearRulerVisuals(); // третье нажатие — новый замер
  if (rulerPoints.length === 1 && rulerPoints[0].point.distanceTo(point) < 0.0005) return;

  const dot = rulerDot(); dot.position.copy(point); dot.renderOrder = 31;
  scene.add(dot);
  rulerPoints.push({ point, mesh: dot });

  if (rulerPoints.length === 2) {
    const p1 = rulerPoints[0].point, p2 = rulerPoints[1].point;
    const line = rulerStroke(p1, p2);
    line.renderOrder = 30;
    scene.add(line); setRulerLine(line);
    const text = Math.round(p1.distanceTo(p2) * 1000) + ' мм';
    const label = rulerLabel(text);
    label.position.copy(p1).add(p2).multiplyScalar(0.5); label.renderOrder = 32;
    label.onBeforeRender = keepLabelInView;
    scene.add(label); rulerExtras.push(label);
    // Замер наискосок: сразу видно, сколько по каждой стороне.
    const by = [['ширина', 'x'], ['высота', 'y'], ['глубина', 'z']].map(([n, k]) => [n, Math.round(Math.abs(p1[k] - p2[k]) * 1000)]).filter(x => x[1] > 0);
    rulerSay(text, by.length > 1 ? by.map(x => x[0] + ' ' + x[1]).join(' · ') : by.length ? 'по стороне «' + by[0][0] + '»' : '');
  } else rulerSay('Вторая точка', 'Нажмите, докуда мерить');
  setNeedsRender(true);
}

export function startRulerMode() {
  setRulerMode(true);
  if (_canvas) _canvas.style.cursor = 'crosshair';
  clearRulerVisuals();
  el('rulerBar').hidden = false;
  rulerSay('Первая точка', 'Нажмите на угол детали. Чтобы попасть точнее, приблизьте');
}

export function stopRulerMode() {
  setRulerMode(false);
  if (_canvas) _canvas.style.cursor = '';
  clearRulerVisuals();
  el('rulerBar').hidden = true;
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
        addRulerPoint(changedTouch.clientX, changedTouch.clientY, canvasRect, true);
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
