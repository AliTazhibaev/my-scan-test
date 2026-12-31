import { findPartByScan } from './src/scanmatch.js';
import { parseB3D, isB3DName } from './src/b3d.js';
import { parseSkpProject, isSkpName } from './src/skp.js';
import { openShare } from './src/share.js';
import { openCrewAdmin } from './src/crewadmin.js';
import {
  init as initMaterials,
  createPartMaterial,
  sRGBFix,
  bakeUV
} from './src/materials.js';
import { applyPockets as csgApplyPockets, buildPocketDecals, clearPocketCache } from './src/csg.js';
import './src/stage.js';
import { handleLogin, initAuth, getCrewSeats } from './src/auth.js';
import { initQR, wireQRListeners, openScanner, closeScanner } from './src/qr.js';
import { initNative } from './src/native.js';
import { fastenerSummary, grooveSummary, holeSummary, materialSummary, massKg } from './src/stats.js';
import {
  initCamera, setupCameraControls, updateCamera,
  startSmoothZoom, startSmoothZoomMany, animateSmoothZoom, deselectPart, flyToBox, boxOf, layoutChanged, isHomeView, invalidateVisibleCache,
  startRulerMode, stopRulerMode
} from './src/camera.js';
import { initAssembly, resetAssemblyPlace, toggleAssembly } from './src/assembly.js';
import { assemblyPlan, fastenerLinks, hardwareOf, neighborsOf } from './src/order.js';
import {
  initUI, showToast, escapeHtml, updateStats, updateSummary, slabStack,
  renderPartsList, renderPartsListDeferred, openSheet, closeSheet,
  openDrawer, closeDrawer, isMobileSheet, resetExpandedModules
} from './src/ui.js';
import { initEvents } from './src/events.js';
import {
  projectId, saveProject, listProjects, getProjectText, deleteProject,
  saveProjectProgress, loadProjectProgress, getLastProject
} from './src/projects.js';
import { askConfirm } from './src/dialog.js';
import {
  // state values
  parts, selectedId, scannedSet, hiddenSet, idMode,
  meshMap, edgeLineMap, originalPositions, moduleMap,
  isDarkTheme, needsRender, blockMode,
  xrayActive, explodeActive, explodeProgress, explodeModuleKey,
  isolatedModule, csgEnabled, autoRotate,
  theta, phi, camDist,
  isDragging, prevMouse, isSmoothZoom,
  targetPosition, zoomTarget,
  assemblyMode, assemblyIndex, assemblyPrevIndex,
  assemblyOrder, assemblyPlaying, assemblyTimer,
  fastenerData, dimsData, dimGroup, dimsVisible, fastenerMeshes,
  scene, camera, renderer, floor, wall,
  wakeLock, layoutMinY,
  MODULE_COLORS, colorCache, colorIdx,
  detailMeshes, holeMeshes, pocketMeshes,
  deviceQuality,
  rulerMode,
  getModulePrefix, getModuleKey, getModuleColor, getModuleName,
  // setters
  setParts, setSelectedId, setIdMode,
  setIsDarkTheme, setNeedsRender, setBlockMode,
  setXrayActive, setExplodeActive, setExplodeProgress, setExplodeModuleKey,
  setIsolatedModule, setCsgEnabled, setAutoRotate,
  setTheta, setPhi, setCamDist,
  setIsDragging, setPrevMouse, setIsSmoothZoom,
  setTargetPosition, setZoomTarget,
  setAssemblyMode, setAssemblyIndex, setAssemblyPrevIndex,
  setAssemblyOrder, setAssemblyPlaying, setAssemblyTimer,
  setFastenerData, setDimsData, setDimGroup, setDimsVisible,
  setScene, setCamera, setRenderer, setFloor, setWall,
  setWakeLock, setLayoutMinY, setColorIdx,
  setDeviceQuality,
  setRulerMode
} from './src/state.js';

// === Wake Lock ===
async function requestWakeLock() {
  try {
    if ("wakeLock" in navigator) {
      setWakeLock(await navigator.wakeLock.request("screen"));
      wakeLock.addEventListener("release", () => { setWakeLock(null); });
    }
  } catch(e) {}
}
function releaseWakeLock() {
  if (wakeLock) { wakeLock.release(); setWakeLock(null); }
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && parts.length > 0) requestWakeLock();
});
// === Main App Logic ===
const CONFIG = {
  FOG_DENSITY: 0.012,
  MAX_PIXEL_RATIO: 2,
  CAMERA_FOV: 45,
  TOUCH_ROTATION_SPEED: 0.008,
  MOUSE_ROTATION_SPEED: 0.005,
  ZOOM_MIN: 0.5,
  ZOOM_MAX: 80,
  EXPLODE_DURATION: 600,
  ASSEMBLY_INTERVAL: 1500,
  QR_SCAN_INTERVAL: 200,
  TOAST_DURATION: 2000,
  MATERIAL_DENSITY: 6.5e-7,
  AUTO_ROTATE_SPEED: 0.0025,
  TAP_THRESHOLD: 5,
  PAN_THRESHOLD: 8,
  SCALE_FACTOR: 0.001,
};

// === Device Capability Detection ===
(function detectDevice() {
  var cores = navigator.hardwareConcurrency || 2;
  var mem = navigator.deviceMemory || 4;
  var pixels = screen.width * screen.height * (window.devicePixelRatio || 1);
  var ua = navigator.userAgent;
  var isMobile = /Android|iPhone|iPad/i.test(ua);
  if (cores <= 2 || mem <= 2) setDeviceQuality('low');
  else if (isMobile || cores <= 4 || mem <= 4 || pixels > 3000000) setDeviceQuality('medium');
})();
// Auth — MUST run before any Three.js code so login works even if 3D fails
initAuth();
// Pre-allocated temp vectors for explode animation (avoids GC pressure per frame)
const _tmpCenter = new THREE.Vector3();
const _tmpDir = new THREE.Vector3();
const _tmpNewPos = new THREE.Vector3();
const _tmpDelta = new THREE.Vector3();
// Темы по кругу. «dark» в памяти телефона — прежнее имя изумрудной: у тех, кто выбирал раньше, вид не сменится.
var THEMES = {
  dark: { name: 'Изумрудная', next: 'night', bar: '#0b7560', icon: '<path d="M6 3h12l4 6-10 12L2 9z"/><path d="M2 9h20"/>' },
  night: { name: 'Тёмная', next: 'light', bar: '#060a09', icon: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>' },
  light: { name: 'Светлая', next: 'dark', bar: '#dff3ec', icon: '<circle cx="12" cy="12" r="5"/><path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42"/>' }
};
var _theme = 'dark';
function _setTheme(t) {
  _theme = Object.prototype.hasOwnProperty.call(THEMES, t) ? t : 'dark';
  setIsDarkTheme(_theme !== 'light');
  applyTheme();
}
function initTheme() { _setTheme(localStorage.getItem("aivoTheme")); }
function toggleTheme() {
  _setTheme(THEMES[_theme].next);
  localStorage.setItem("aivoTheme", _theme);
}
var _dimBaseMat = new THREE.LineBasicMaterial({ color: 0xdfe6ee });
// Сцена вокруг модели: изумрудный цех со светом сверху. Настроение меняется вместе с работой:
// idle — ждём, work — деталь выбрана или идёт сборка (свет приглушён, светится только деталь), done — всё собрано.
// Цвета: верх, середина, низ, свет.
var SCENES = {
  dark: { idle: ['#0b7560', '#0e8a70', '#02352b', '#2fc7a2'], work: ['#0c2f28', '#0b3a31', '#030f0c', '#12705c'], done: ['#0c8a6c', '#25b98c', '#04523f', '#b9f27c'] },
  night: { idle: ['#0a1210', '#0d1714', '#040706', '#0d4336'], work: ['#060a09', '#0a1210', '#020303', '#0a2f27'], done: ['#0b1a15', '#0f241e', '#050b09', '#14694f'] },
  light: { idle: ['#e9f8f2', '#cdeee2', '#8fcfba', '#ffffff'], work: ['#cfe7de', '#b3d6ca', '#6fa796', '#f2fffa'], done: ['#f1fbdf', '#c9f0cf', '#86d3ae', '#ffffff'] }
};
var _sceneNow = null, _sceneTo = null, _sceneT = 1, _sceneTex = null, _mood = '', _lights = null;
function _hexRgb(h) { return [1, 3, 5].map(function(i) { return parseInt(h.substr(i, 2), 16); }); }
function _paintScene(c) {
  var sz = _canvasSize(), k = Math.min(1, 480 / Math.max(sz.w, sz.h));
  var W = Math.max(64, Math.round(sz.w * k)), H = Math.max(64, Math.round(sz.h * k));
  if (_sceneTex && (_sceneTex.image.width !== W || _sceneTex.image.height !== H)) { _sceneTex.dispose(); _sceneTex = null; }
  if (!_sceneTex) {
    var cv0 = document.createElement('canvas'); cv0.width = W; cv0.height = H;
    _sceneTex = new THREE.CanvasTexture(cv0);
    _sceneTex.encoding = THREE.sRGBEncoding; // иначе цвета выходили намного светлее задуманных
    _sceneTex.minFilter = THREE.LinearFilter; _sceneTex.generateMipmaps = false;
  }
  var x = _sceneTex.image.getContext('2d', { willReadFrequently: true });
  function rgba(v, o) { return 'rgba(' + v.map(Math.round).join(',') + ',' + o + ')'; }
  var g = x.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, rgba(c[0], 1)); g.addColorStop(0.42, rgba(c[1], 1)); g.addColorStop(1, rgba(c[2], 1));
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  var R = Math.max(W, H * 0.6), l = x.createRadialGradient(W * 0.36, H * 0.4, 0, W * 0.36, H * 0.4, R * 0.75);
  l.addColorStop(0, rgba(c[3], 0.5)); l.addColorStop(0.5, rgba(c[3], 0.16)); l.addColorStop(1, rgba(c[3], 0));
  x.fillStyle = l; x.fillRect(0, 0, W, H);
  // косые полосы света, как из окна цеха
  x.save(); x.translate(W * 0.5, H * 0.3); x.rotate(-0.55);
  [[-0.42, 0.15, 0.07], [-0.12, 0.26, 0.09], [0.32, 0.1, 0.06]].forEach(function(b) {
    var y = b[0] * R, w = b[1] * R, q = x.createLinearGradient(0, y, 0, y + w);
    q.addColorStop(0, rgba(c[3], 0)); q.addColorStop(0.5, rgba(c[3], b[2] * 2)); q.addColorStop(1, rgba(c[3], 0));
    x.fillStyle = q; x.fillRect(-R * 2, y, R * 4, w);
  });
  x.restore();
  // мелкое зерно: на плавном переходе не видно полос
  var im = x.getImageData(0, 0, W, H), d = im.data;
  for (var i = 0; i < d.length; i += 4) { var n = (Math.random() - 0.5) * 4; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
  x.putImageData(im, 0, 0);
  _sceneTex.needsUpdate = true;
  if (scene) {
    scene.background = _sceneTex;
    if (scene.fog) scene.fog.color.setRGB(c[1][0] / 255, c[1][1] / 255, c[1][2] / 255);
    setNeedsRender(true);
  }
}
function _moodNow() {
  if (assemblyMode || selectedId !== null) return 'work';
  return parts.length && scannedSet.size >= parts.length ? 'done' : 'idle';
}
function _setScene(jump) {
  _mood = _moodNow();
  document.body.classList.toggle('mood-work', _mood === 'work');
  document.body.classList.toggle('mood-done', _mood === 'done');
  if (_contactShadow) _contactShadow.material.opacity = isDarkTheme ? 1 : 0.5;
  _sceneTo = SCENES[_theme][_mood].map(_hexRgb);
  if (jump || !_sceneNow || reducedMotion()) { _sceneNow = _sceneTo; _sceneT = 1; _paintScene(_sceneNow); _dimLights(1); }
  else _sceneT = 0;
}
function _dimLights(e) {
  if (!_lights) return;
  var to = (_mood === 'work' ? 0.8 : 1) * (_theme === 'night' ? 0.82 : 1);
  _lights.k += (to - _lights.k) * e;
  _lights.list.forEach(function(q) { q[0].intensity = q[1] * _lights.k; });
}
// Каждый кадр: сменилось настроение — свет плавно переходит (около трети секунды).
function _tickScene() {
  if (!scene) return;
  if (_moodNow() !== _mood) _setScene(false);
  if (_sceneT >= 1) return;
  _sceneT = Math.min(1, _sceneT + 0.07);
  var e = _sceneT >= 1 ? 1 : 0.18;
  _sceneNow = _sceneNow.map(function(c, i) { return c.map(function(v, j) { return v + (_sceneTo[i][j] - v) * e; }); });
  _paintScene(_sceneNow);
  _dimLights(e);
}
function applyTheme() {
  var t = THEMES[_theme], btn = document.getElementById("themeToggle");
  document.body.classList.toggle("light-theme", _theme === "light");
  document.body.classList.toggle("night-theme", _theme === "night");
  btn.querySelector(".theme-icon").innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + t.icon + '</svg>';
  btn.querySelector(".theme-name").textContent = t.name;
  btn.title = "Тема: " + t.name + ". Нажмите, чтобы сменить";
  var bar = document.querySelector('meta[name="theme-color"]');
  if (bar) bar.content = t.bar;
  if (scene) {
    _setScene(true);
    _setAllEdgesHex(0x000000); // чёрные контуры во всех темах
  }
  if (scene) {
    if (selectedId !== null) _setEdgeHex(selectedId, 0x00D4AA);
    _dimBaseMat.color.setHex(isDarkTheme ? 0xdfe6ee : 0x111111);
    setNeedsRender(true); // иначе фон менялся только после поворота модели
  }
}
const canvas = document.getElementById("canvas3d");
function checkWebGL() {
  try {
    var testCanvas = document.createElement('canvas');
    return !!(testCanvas.getContext('webgl') || testCanvas.getContext('experimental-webgl'));
  } catch(e) { return false; }
}
function initThree() {
  if (!checkWebGL()) {
    var overlay = document.getElementById("loadingOverlay");
    if (overlay) {
      overlay.classList.add("show");
      overlay.querySelector(".load-text").textContent = "WebGL не поддерживается";
      overlay.querySelector(".spinner").style.display = "none";
    }
    showToast("❌ Ваш браузер не поддерживает WebGL");
    return;
  }
  const _renderer = new THREE.WebGLRenderer({
    canvas: canvas,
    // сглаживание краёв оставляем везде, кроме самых слабых телефонов: без него линии идут ступеньками
    antialias: deviceQuality !== 'low',
    alpha: false,
    powerPreference: 'high-performance'
  });
  // Размер — по настоящему размеру поля (CSS 100%), а не по ширине окна в момент запуска:
  // на iPhone после входа ширина окна бывает ещё старой, и справа оставалась чёрная полоса.
  _fitRenderer(_renderer, null);
  _renderer.shadowMap.enabled = false; // No real shadows — use fake contact shadow (DetalQR pattern)
  _renderer.toneMapping = THREE.NoToneMapping; // Simpler pipeline, correct with sRGB textures
  _renderer.outputEncoding = THREE.sRGBEncoding;
  setRenderer(_renderer);
  window.renderer = _renderer;
  initMaterials(deviceQuality, _renderer);
  const _scene = new THREE.Scene();
  // Minimal fog — just enough to fade distant parts, not obscure the model
  _scene.fog = new THREE.FogExp2(0x0e8a70, deviceQuality === 'low' ? 0.001 : 0.0015);
  setScene(_scene);
  _setScene(true);
  var _size = _canvasSize();
  const _camera = new THREE.PerspectiveCamera(50, _size.w / _size.h, 0.01, 500);
  _camera.position.set(3, 2.5, 3);
  setCamera(_camera);
  setTargetPosition(new THREE.Vector3(0, 0.5, 0));
  setZoomTarget(new THREE.Vector3());
  // === Lighting — DetalQR pattern: flat, even studio illumination ===
  // HemisphereLight provides ambient fill so NO surface is fully dark
  var hemiLight = new THREE.HemisphereLight(0xffffff, 0x9aa1ab, 0.60);
  _scene.add(hemiLight);
  // Main light — moderate, from upper-right-front
  const mainLight = new THREE.DirectionalLight(0xffffff, 0.84);
  mainLight.position.set(0.7, 2, 1.9);
  _scene.add(mainLight);
  // Fill light — softer, from left-back
  const fillLight = new THREE.DirectionalLight(0xffffff, 0.24);
  fillLight.position.set(-1.5, 0.6, -1);
  _scene.add(fillLight);
  // Bottom fill — prevents dark undersides (DetalQR pattern)
  const bottomLight = new THREE.DirectionalLight(0xffffff, 0.16);
  bottomLight.position.set(0.2, -1.5, 0.4);
  _scene.add(bottomLight);
  _lights = { k: 1, list: [hemiLight, mainLight, fillLight, bottomLight].map(function(l) { return [l, l.intensity]; }) };
  setFloor(null);
  setWall(null);
  // === Environment Map — realistic reflections on glossy/metal surfaces ===
  if (deviceQuality !== 'low') {
    var pmrem = new THREE.PMREMGenerator(_renderer);
    pmrem.compileEquirectangularShader();
    var envCanvas = document.createElement('canvas');
    envCanvas.width = 64; envCanvas.height = 64;
    var ectx = envCanvas.getContext('2d');
    var envGrad = ectx.createLinearGradient(0, 0, 0, 64);
    envGrad.addColorStop(0, '#d0d8e0');
    envGrad.addColorStop(0.3, '#c0c8d0');
    envGrad.addColorStop(0.7, '#b0b8c0');
    envGrad.addColorStop(1, '#a0a8b0');
    ectx.fillStyle = envGrad;
    ectx.fillRect(0, 0, 64, 64);
    ectx.fillStyle = 'rgba(255,255,255,0.12)';
    ectx.fillRect(0, 0, 64, 16);
    var envTex = new THREE.CanvasTexture(envCanvas);
    envTex.mapping = THREE.EquirectangularReflectionMapping;
    var envRT = pmrem.fromEquirectangular(envTex);
    _scene.environment = envRT.texture;
    envTex.dispose();
    pmrem.dispose();
  }
  setupCameraControls(canvas);
  animate();
}
// Camera controls handled by src/camera.js — wired via setupCameraControls()
// deselectPart and handleRaycast handled by src/camera.js
// Camera controls handled by src/camera.js — wired via setupCameraControls()
// deselectPart and handleRaycast handled by src/camera.js
function autoLayout(partsArr) {
  var hasPlacement = false;
  partsArr.forEach(function(p) {
    if (p.placement && p.placement.origin && typeof p.placement.origin.x === 'number') hasPlacement = true;
  });

  const scaleFactor = 0.001;
  setLayoutMinY(0);

  partsArr.forEach(p => {
    if (hasPlacement && p.placement && p.placement.origin) {
      // v4: placement.origin + quaternion из ax/ay/az
      var o = p.placement.origin;
      p._pos = { x: o.x * scaleFactor, y: o.y * scaleFactor, z: o.z * scaleFactor };
      // Конвертируем базисные векторы в quaternion
      var ax = p.placement.ax || {x:1,y:0,z:0};
      var ay = p.placement.ay || {x:0,y:1,z:0};
      var az = p.placement.az || {x:0,y:0,z:1};
      var m = new THREE.Matrix4();
      m.set(ax.x, ay.x, az.x, 0,
            ax.y, ay.y, az.y, 0,
            ax.z, ay.z, az.z, 0,
            0,    0,    0,    1);
      p._quat = new THREE.Quaternion();
      p._quat.setFromRotationMatrix(m);
    } else if (p.pos && p.gab) {
      // v3: GabMin + gab/2 = центр
      p._pos = {
        x: (p.pos.x + p.gab.w / 2) * scaleFactor,
        y: (p.pos.y + p.gab.h / 2) * scaleFactor,
        z: (p.pos.z + p.gab.d / 2) * scaleFactor
      };
      p._quat = null; // v3 без поворота
    } else {
      var gridSize = Math.ceil(Math.sqrt(partsArr.length));
      var row = Math.floor((p.id || 0) / gridSize);
      var col = (p.id || 0) % gridSize;
      p._pos = { x: (col - gridSize / 2) * 0.15, y: 0, z: (row - gridSize / 2) * 0.15 };
      p._quat = null;
    }
    // Размеры для bounding box и explode
    if (p.gab) {
      p._size = {
        x: Math.max(p.gab.w, 1) * scaleFactor,
        y: Math.max(p.gab.h, 1) * scaleFactor,
        z: Math.max(p.gab.d, 1) * scaleFactor
      };
    } else {
      p._size = { x: 0.1, y: 0.1, z: 0.1 };
    }
  });
}
function buildPartDetails(partInfo, meshObj) {
  const detailArr = [];
  const grooves = partInfo.grooves || [];
  const holes2 = partInfo.holes || [];
  if (!grooves.length && !holes2.length) {
    return detailArr;
  }
  const panelT = (partInfo.T || 16) * sc;

  // --- Grooves: recessed lines on panel surface ---
  grooves.forEach(function(groove) {
    const grooveW = (groove.width || groove.w || 20) * sc;
    const grooveH = (groove.length || groove.h || 20) * sc;
    const grooveD = (groove.depth || groove.d || 4) * sc;
    const grooveGeo = new THREE.BoxGeometry(grooveW, grooveH, grooveD);
    const grooveMat = new THREE.MeshStandardMaterial({
      color: 0x2a1a0a, roughness: 0.9, metalness: 0,
      emissive: 0x1a0a00, emissiveIntensity: 0.15
    });
    const grooveMesh = new THREE.Mesh(grooveGeo, grooveMat);
    grooveMesh.position.set(
      (groove.x || 0) * sc,
      (groove.y || 0) * sc,
      (groove.z || 0) * sc
    );
    grooveMesh.userData = { partId: partInfo.id, detailType: "groove" };
    grooveMesh.castShadow = false;
    grooveMesh.receiveShadow = false;
    meshObj.add(grooveMesh);
    var grooveEdgeGeo = new THREE.EdgesGeometry(grooveGeo, 15);
    var grooveEdgeLine = new THREE.LineSegments(grooveEdgeGeo, new THREE.LineBasicMaterial({ color: 0xF5B800, transparent: true, opacity: 0.9 }));
    grooveEdgeLine.position.copy(grooveMesh.position);
    meshObj.add(grooveEdgeLine);
    detailArr.push(grooveMesh, grooveEdgeLine);
  });

  // --- Holes: cylinders with ring markers ---
  holes2.forEach(function(hole) {
    const holeRadius = (hole.diameter || hole.d || hole.r || 8) / 2 * sc;
    const holeDepth = (hole.depth || panelT) * sc;
    const holeGeo = new THREE.CylinderGeometry(holeRadius, holeRadius, holeDepth, 16);
    const holeMat = new THREE.MeshStandardMaterial({
      color: 0x333333, roughness: 0.6, metalness: 0.4,
      emissive: 0x111111, emissiveIntensity: 0.1
    });
    const holeMesh = new THREE.Mesh(holeGeo, holeMat);
    holeMesh.position.set(
      (hole.x || 0) * sc,
      (hole.y || 0) * sc,
      (hole.z || 0) * sc
    );
    if (hole.angleX) holeMesh.rotation.x = hole.angleX * Math.PI / 180;
    if (hole.angleZ) holeMesh.rotation.z = hole.angleZ * Math.PI / 180;
    holeMesh.userData = { partId: partInfo.id, detailType: "hole" };
    meshObj.add(holeMesh);
    var ringGeo = new THREE.RingGeometry(holeRadius * 0.8, holeRadius, 24);
    var ringMat = new THREE.MeshBasicMaterial({ color: 0x00D4AA, transparent: true, opacity: 0.5, side: THREE.DoubleSide });
    var ringFront = new THREE.Mesh(ringGeo, ringMat);
    ringFront.position.set(
      (hole.x || 0) * sc,
      (hole.y || 0) * sc,
      (hole.z || 0) * sc + panelT / 2 + 0.0002
    );
    meshObj.add(ringFront);
    var ringBack = new THREE.Mesh(ringGeo.clone(), ringMat.clone());
    ringBack.position.set(
      (hole.x || 0) * sc,
      (hole.y || 0) * sc,
      (hole.z || 0) * sc - panelT / 2 - 0.0002
    );
    meshObj.add(ringBack);
    detailArr.push(holeMesh, ringFront, ringBack);
  });

  return detailArr;
}

const FASTENER_COLORS = {
  "Петля": 16753920,
  "Направляющая": 10040064,
  "Ручка": 10079232,
  "Саморез": 8421504,
  "Доводчик": 6737151,
  "Конфирмат": 5592405,
  "Эксцентрик": 16744576,
  "Стяжка": 65535,
  "Ножка": 8388736,
  "Держатель полки": 8421376,
  "Шкант": 13882323,
  "Вытяжка": 16761024,
  "Фурнитура": 12632256
};

function buildFasteners(fasteners) {
  if (!fasteners || !fasteners.length) return;
  var UP = new THREE.Vector3(0, 1, 0);
  var q = new THREE.Quaternion();
  var dir = new THREE.Vector3();
  var tempMatrix = new THREE.Matrix4();
  var UNIT_SCALE = new THREE.Vector3(1, 1, 1);
  // Group instances by (geometryKey, color) for InstancedMesh batching
  var groupMap = new Map();
  function getGroup(geoKey, color, emissiveIntensity) {
    var key = geoKey + '|' + color;
    if (!groupMap.has(key)) groupMap.set(key, { geo: null, color: color, instances: [], emissiveIntensity: emissiveIntensity });
    return groupMap.get(key);
  }
  fasteners.forEach(function(fastener) {
    var color = FASTENER_COLORS[fastener.type] || FASTENER_COLORS["\u0424\u0443\u0440\u043d\u0438\u0442\u0443\u0440\u0430"];
    // Новый формат: sections[] — цилиндры
    if (fastener.sections && fastener.sections.length) {
      fastener.sections.forEach(function(sec) {
        var r = Math.max(0.0016, (sec.r || 3) * sc);
        var len = Math.max(0.001, (sec.len || 14) * sc);
        var geoKey = 'sec_' + r.toFixed(6) + '_' + len.toFixed(6);
        dir.set(sec.d ? sec.d[0] : 0, sec.d ? sec.d[1] : 0, sec.d ? sec.d[2] : 1);
        if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1);
        dir.normalize();
        q.setFromUnitVectors(UP, dir);
        var grp = getGroup(geoKey, color, 0.12);
        if (!grp.geo) grp.geo = new THREE.CylinderGeometry(r, r, len, 12);
        grp.instances.push({
          position: new THREE.Vector3(sec.p[0] * sc + dir.x * len / 2, sec.p[1] * sc + dir.y * len / 2, sec.p[2] * sc + dir.z * len / 2),
          quaternion: q.clone(), fastenerId: fastener.id, type: "fastener", name: fastener.name
        });
      });
      return;
    }
    // Старый формат: pos + type
    var fx = (fastener.pos ? fastener.pos.x : 0) * sc;
    var fy = (fastener.pos ? fastener.pos.y : 0) * sc;
    var fz = (fastener.pos ? fastener.pos.z : 0) * sc;
    var type = (fastener.type || "").toLowerCase();
    var geoKey;
    if (type.indexOf("\u043f\u0435\u0442\u043b") >= 0 || type.indexOf("hinge") >= 0) geoKey = "hinge";
    else if (type.indexOf("\u043d\u0430\u043f\u0440\u0430\u0432\u043b") >= 0 || type.indexOf("slide") >= 0) geoKey = "slide";
    else if (type.indexOf("\u0440\u0443\u0447\u043a") >= 0 || type.indexOf("handle") >= 0) geoKey = "handle";
    else if (type.indexOf("\u0441\u0430\u043c\u043e\u0440\u0435\u0437") >= 0 || type.indexOf("\u043a\u043e\u043d\u0444\u0438\u0440\u043c\u0430\u0442") >= 0 || type.indexOf("\u0435\u0432\u0440\u043e\u0432\u0438\u043d\u0442") >= 0) geoKey = "screw";
    else if (type.indexOf("\u044d\u043a\u0441\u0446\u0435\u043d\u0442\u0440") >= 0 || type.indexOf("\u0441\u0442\u044f\u0436\u043a") >= 0) geoKey = "cam";
    else if (type.indexOf("\u0448\u043a\u0430\u043d\u0442") >= 0) geoKey = "dowel";
    else if (type.indexOf("\u043f\u043e\u043b\u043a\u043e\u0434\u0435\u0440\u0436") >= 0) geoKey = "shelf";
    else if (type.indexOf("\u043d\u043e\u0436\u043a") >= 0) geoKey = "leg";
    else if (type.indexOf("\u0434\u043e\u0432\u043e\u0434\u0447\u0438\u043a") >= 0) geoKey = "damper";
    else geoKey = "default";
    var grp = getGroup(geoKey, color, 0.15);
    if (!grp.geo) {
      switch (geoKey) {
        case "hinge":  grp.geo = new THREE.CylinderGeometry(0.006, 0.006, 0.02, 12); break;
        case "slide":  grp.geo = new THREE.BoxGeometry(0.004, 0.08, 0.004); break;
        case "handle": grp.geo = new THREE.TorusGeometry(0.012, 0.003, 8, 24, Math.PI); break;
        case "screw":  grp.geo = new THREE.CylinderGeometry(0.002, 0.001, 0.015, 8); break;
        case "cam":    grp.geo = new THREE.CylinderGeometry(0.008, 0.008, 0.006, 16); break;
        case "dowel":  grp.geo = new THREE.CylinderGeometry(0.004, 0.004, 0.016, 10); break;
        case "shelf":  grp.geo = new THREE.CylinderGeometry(0.003, 0.003, 0.012, 8); break;
        case "leg":    grp.geo = new THREE.CylinderGeometry(0.008, 0.01, 0.03, 12); break;
        case "damper": grp.geo = new THREE.BoxGeometry(0.006, 0.02, 0.006); break;
        default:       grp.geo = new THREE.BoxGeometry(0.008, 0.008, 0.008); break;
      }
    }
    grp.instances.push({
      position: new THREE.Vector3(fx, fy, fz),
      quaternion: new THREE.Quaternion(), fastenerId: fastener.id, type: "fastener", name: fastener.name
    });
  });
  // Create InstancedMesh for each group — one draw call per (geometry, color) pair
  groupMap.forEach(function(grp) {
    var count = grp.instances.length;
    if (count === 0) return;
    var mat = new THREE.MeshStandardMaterial({
      color: grp.color, roughness: 0.35, metalness: 0.6,
      emissive: grp.color, emissiveIntensity: grp.emissiveIntensity
    });
    sRGBFix(mat);
    if (count === 1) {
      var inst = grp.instances[0];
      var mesh = new THREE.Mesh(grp.geo, mat);
      mesh.position.copy(inst.position);
      mesh.quaternion.copy(inst.quaternion);
      mesh.userData = { fastenerId: inst.fastenerId, type: inst.type, name: inst.name };
      mesh.castShadow = false;
      scene.add(mesh);
      fastenerMeshes.push(mesh);
      return;
    }
    var iMesh = new THREE.InstancedMesh(grp.geo, mat, count);
    for (var i = 0; i < count; i++) {
      var inst = grp.instances[i];
      tempMatrix.compose(inst.position, inst.quaternion, UNIT_SCALE);
      iMesh.setMatrixAt(i, tempMatrix);
    }
    iMesh.instanceMatrix.needsUpdate = true;
    iMesh.castShadow = false;
    iMesh.userData = { fastenerInstances: grp.instances };
    scene.add(iMesh);
    fastenerMeshes.push(iMesh);
  });
}
// --- Визуализация отверстий из holes[] ---
function buildHoles(holes) {
  if (!holes || !holes.length) return;
  var UP = new THREE.Vector3(0, 1, 0);
  var dir = new THREE.Vector3();
  var q = new THREE.Quaternion();
  holes.forEach(function(hole) {
    var r = Math.max(0.001, (hole.diameter || 5) / 2 * sc);
    var len = Math.max(0.001, (hole.depth || 16) * sc);
    var geo = new THREE.CylinderGeometry(r, r, len, 12);
    var mat = new THREE.MeshStandardMaterial({
      color: 0x444444, roughness: 0.7, metalness: 0.3,
      transparent: true, opacity: 0.6
    });
    var mesh = new THREE.Mesh(geo, mat);
    var px = (hole.pos ? hole.pos[0] : 0) * sc;
    var py = (hole.pos ? hole.pos[1] : 0) * sc;
    var pz = (hole.pos ? hole.pos[2] : 0) * sc;
    dir.set(hole.dir ? hole.dir[0] : 0, hole.dir ? hole.dir[1] : 0, hole.dir ? hole.dir[2] : 1);
    if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1);
    dir.normalize();
    q.setFromUnitVectors(UP, dir);
    mesh.quaternion.copy(q);
    mesh.position.set(px + dir.x * len / 2, py + dir.y * len / 2, pz + dir.z * len / 2);
    scene.add(mesh);
    holeMeshes.push(mesh);
  });
}
function clearHoles() {
  holeMeshes.forEach(function(m) { m.geometry.dispose(); m.material.dispose(); scene.remove(m); });
  holeMeshes.length = 0;
}

// --- Визуализация карманов/пазов (pockets) ---
// CSG cutting is now done during buildSceneAsync for ExtrudeGeometry panels.
// This function handles BoxGeometry panels (decals) as fallback.
function buildPockets(partsArr) {
  partsArr.forEach(function(part) {
    if (!part.pockets || !part.pockets.length) return;
    var parentMesh = meshMap.get(part.id);
    if (!parentMesh) return;
    // If CSG was already applied (ExtrudeGeometry), skip decals
    if (parentMesh.geometry._crease || (part.poly && part.poly.length >= 3)) return;
    // BoxGeometry fallback: use decals
    buildPocketDecals(parentMesh, part);
  });
}
function clearPockets() {
  pocketMeshes.forEach(function(m) {
    if (m.parent) m.parent.remove(m);
    m.geometry.dispose();
    m.material.dispose();
  });
  pocketMeshes.length = 0;
}

// --- Размерные линии (dims) — по образцу DetalQR ---
// Рисует линейные размеры из БАЗИС в 3D: выноски, стрелки, цифры.
function buildDimLines() {
  if (!dimsData || !dimsData.length) return;
  setDimGroup(new THREE.Group());
  var HL = 0.03;   // длина стрелки (м)
  var HW = 0.008;  // полудлина наконечника (м)
  var DIM_MIN_OFF = 0.12; // минимальное смещение от детали (м)
  var V = function(p) { return new THREE.Vector3(p[0] * sc, p[1] * sc, p[2] * sc); };
  var defaultMat = _dimBaseMat;
  defaultMat.color.setHex(isDarkTheme ? 0xdfe6ee : 0x111111);
  var dimMatCache = {};
  function dimMat(col) {
    if (!col) return defaultMat;
    if (!dimMatCache[col]) {
      var c = new THREE.Color(col);
      var lum = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
      dimMatCache[col] = (lum > 0.86 || lum < 0.02) ? defaultMat : new THREE.LineBasicMaterial({ color: c });
    }
    return dimMatCache[col];
  }
  // Центр модели для определения направления выноса
  var cx = 0, cy = 0, cz = 0;
  if (parts.length) {
    parts.forEach(function(p) { if (p._pos) { cx += p._pos.x; cy += p._pos.y; cz += p._pos.z; } });
    cx /= parts.length; cy /= parts.length; cz /= parts.length;
  }
  var ctr = new THREE.Vector3(cx, cy, cz);

  for (var di = 0; di < dimsData.length; di++) {
    var d = dimsData[di];
    var dg = new THREE.Group();
    var a = V(d.a), b = V(d.b);
    var ea = V(d.ea), eb = V(d.eb);

    // Минимальное смещение: если размер слишком близко к детали — отодвигаем
    var off = new THREE.Vector3().subVectors(a, ea);
    var ol = off.length();
    if (ol < DIM_MIN_OFF) {
      var od;
      if (ol > 0.0005) {
        od = off.clone().normalize();
      } else {
        var dd = new THREE.Vector3().subVectors(eb, ea);
        if (dd.lengthSq() < 1e-10) od = new THREE.Vector3(0, 1, 0);
        else {
          var u = Math.abs(dd.clone().normalize().y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
          od = new THREE.Vector3().crossVectors(dd, u).normalize();
          var m = ea.clone().add(eb).multiplyScalar(0.5);
          if (m.clone().add(od).distanceTo(ctr) < m.clone().sub(od).distanceTo(ctr)) od.negate();
        }
      }
      var add = od.multiplyScalar(DIM_MIN_OFF - ol);
      a = a.clone().add(add);
      b = b.clone().add(add);
    }

    var dm = dimMat(d.col);
    // Линии: размерная + две выноски
    var g = new THREE.BufferGeometry().setFromPoints([a, b, ea, a, eb, b]);
    dg.add(new THREE.LineSegments(g, dm));
    // Стрелки
    var dir = new THREE.Vector3().subVectors(b, a).normalize();
    var upV = Math.abs(dir.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    var perp = new THREE.Vector3().crossVectors(dir, upV).normalize();
    var diV = dir.clone().multiplyScalar(HL), pe = perp.clone().multiplyScalar(HW);
    var ar = new THREE.BufferGeometry().setFromPoints([
      a, a.clone().add(diV).add(pe), a, a.clone().add(diV).sub(pe),
      b, b.clone().sub(diV).add(pe), b, b.clone().sub(diV).sub(pe)
    ]);
    dg.add(new THREE.LineSegments(ar, dm));
    // Цифра — спрайт посередине размерной линии
    var mid = a.clone().add(b).multiplyScalar(0.5);
    var nud = new THREE.Vector3().subVectors(a, ea);
    if (nud.lengthSq() < 0.0001) nud.copy(perp);
    nud.normalize().multiplyScalar(0.026);
    var label = makeDimLabel(String(Math.round(d.value)), 0.032);
    label.position.copy(mid).add(nud);
    dg.add(label);
    dimGroup.add(dg);
  }
  scene.add(dimGroup);
  setNeedsRender(true);
}

function makeDimLabel(text, worldSize) {
  var cv = document.createElement('canvas');
  cv.width = 256; cv.height = 128;
  var ctx = cv.getContext('2d');
  // Белая табличка с тёмной цифрой: читается и на тёмном, и на светлом фоне.
  ctx.font = '600 64px Inter, system-ui, -apple-system, Arial';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  var bw = Math.min(252, ctx.measureText(text).width + 44), bx = 128 - bw / 2, r = 22;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(bx + r, 18); ctx.arcTo(bx + bw, 18, bx + bw, 110, r); ctx.arcTo(bx + bw, 110, bx, 110, r);
  ctx.arcTo(bx, 110, bx, 18, r); ctx.arcTo(bx, 18, bx + bw, 18, r); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#12161c';
  ctx.fillText(text, 128, 67);
  var tex = new THREE.CanvasTexture(cv);
  tex.minFilter = THREE.LinearFilter;
  // Размер на экране постоянный (около 24 px): раньше на большом шкафу цифры превращались в точки.
  var spr = new THREE.Sprite(new THREE.SpriteMaterial({
    map: tex, depthTest: false, depthWrite: false, transparent: true, sizeAttenuation: false, toneMapped: false, fog: false
  }));
  spr.renderOrder = 20;
  spr.scale.set(0.074, 0.037, 1);
  return spr;
}

function toggleDims() {
  setDimsVisible(!dimsVisible);
  if (dimsVisible && !dimGroup) buildDimLines();
  if (dimGroup) dimGroup.visible = dimsVisible;
  var btn = document.getElementById("dimsBtn");
  if (btn) btn.classList.toggle("active", dimsVisible);
  if (isHomeView()) centerCamera('keep');
  showToast(dimsVisible ? (dimsData && dimsData.length ? "Размеры показаны" : "В этом проекте нет размеров") : "Размеры скрыты");
  setNeedsRender(true);
}
function toggleRuler() {
  if (rulerMode) stopRulerMode();
  else {
    if (!parts.length) { showToast("Сначала откройте проект"); return; }
    if (explodeActive) toggleExplode(); // в разобранном виде размеры были бы неверными
    closeDrawer(); closeSheet();
    startRulerMode();
  }
  document.getElementById("rulerBtn").classList.toggle("active", rulerMode);
}

function buildContourShape(contour, sc) {
  var shape = new THREE.Shape();
  var first = true;
  for (var ci = 0; ci < contour.length; ci++) {
    var el = contour[ci];
    if (el.t === 'line') {
      if (first) { shape.moveTo(el.x1 * sc, el.y1 * sc); first = false; }
      shape.lineTo(el.x2 * sc, el.y2 * sc);
    } else if (el.t === 'arc') {
      var cx = el.cx * sc, cy = el.cy * sc;
      var r = Math.sqrt((el.x1 - el.cx) * (el.x1 - el.cx) + (el.y1 - el.cy) * (el.y1 - el.cy)) * sc;
      var a1 = Math.atan2(el.y1 - el.cy, el.x1 - el.cx);
      var a2 = Math.atan2(el.y2 - el.cy, el.x2 - el.cx);
      var da = a2 - a1;
      if (da > Math.PI) da -= 2 * Math.PI;
      if (da < -Math.PI) da += 2 * Math.PI;
      var steps = Math.max(4, Math.floor(Math.abs(da) / 0.15) + 1);
      for (var ai = 0; ai <= steps; ai++) {
        var angle = a1 + da * ai / steps;
        var px = cx + r * Math.cos(angle);
        var py = cy + r * Math.sin(angle);
        if (first) { shape.moveTo(px, py); first = false; }
        else shape.lineTo(px, py);
      }
    } else if (el.t === 'circle') {
      var holePath = new THREE.Path();
      holePath.absarc(el.cx * sc, el.cy * sc, el.r * sc, 0, Math.PI * 2, false);
      shape.holes.push(holePath);
    }
  }
  if (!first) shape.closePath();
  return shape;
}

// === Merged Edge Helpers ===
function _setEdgeColor(partId, r, g, b) {
  if (!_mergedEdgeColors || !_mergedEdgePartRanges.has(partId)) return;
  var range = _mergedEdgePartRanges.get(partId);
  for (var i = range.start; i < range.start + range.count; i++) {
    _mergedEdgeColors.setXYZ(i, r, g, b);
  }
  _mergedEdgeColors.needsUpdate = true;
  setNeedsRender(true);
}
function _setEdgeHex(partId, hex) {
  var c = new THREE.Color(hex);
  _setEdgeColor(partId, c.r, c.g, c.b);
}
function _setAllEdgesHex(hex) {
  if (!_mergedEdgeColors) return;
  var c = new THREE.Color(hex);
  var arr = _mergedEdgeColors.array;
  for (var i = 0; i < arr.length; i += 3) {
    arr[i] = c.r; arr[i+1] = c.g; arr[i+2] = c.b;
  }
  _mergedEdgeColors.needsUpdate = true;
}
function _resetAllEdges() {
  _setAllEdgesHex(0x000000);
  _showAllEdgeGeometry();
}
// Collapse a part's edge segments to zero length (both endpoints -> same point) so they
// draw nothing, in BOTH the plain-border line and the accent (cuts/pockets) line. This is
// true geometric hiding, unlike the old approach of recoloring lines to match the scene
// background — that left a visibly wrong-colored line whenever anything else (another
// panel, a different-colored background region) was behind it.
function _collapseEdgeRange(positionAttr, range) {
  if (!positionAttr || !range || range.count === 0) return;
  var x = positionAttr.getX(range.start), y = positionAttr.getY(range.start), z = positionAttr.getZ(range.start);
  for (var i = range.start; i < range.start + range.count; i++) {
    positionAttr.setXYZ(i, x, y, z);
  }
  positionAttr.needsUpdate = true;
}
function _restoreEdgeRange(positionAttr, originalArray, range) {
  if (!positionAttr || !originalArray || !range || range.count === 0) return;
  for (var i = range.start; i < range.start + range.count; i++) {
    positionAttr.setXYZ(i, originalArray[i * 3], originalArray[i * 3 + 1], originalArray[i * 3 + 2]);
  }
  positionAttr.needsUpdate = true;
}
function _hideEdgePart(partId) {
  if (_mergedEdgeLine && _mergedEdgePartRanges.has(partId)) {
    _collapseEdgeRange(_mergedEdgeLine.geometry.attributes.position, _mergedEdgePartRanges.get(partId));
  }
  if (_accentEdgeLine && _accentEdgePartRanges.has(partId)) {
    _collapseEdgeRange(_accentEdgeLine.geometry.attributes.position, _accentEdgePartRanges.get(partId));
  }
  setNeedsRender(true);
}
function _showEdgePart(partId) {
  if (_mergedEdgeLine && _mergedEdgeOriginalPositions && _mergedEdgePartRanges.has(partId)) {
    _restoreEdgeRange(_mergedEdgeLine.geometry.attributes.position, _mergedEdgeOriginalPositions, _mergedEdgePartRanges.get(partId));
  }
  if (_accentEdgeLine && _accentEdgeOriginalPositions && _accentEdgePartRanges.has(partId)) {
    _restoreEdgeRange(_accentEdgeLine.geometry.attributes.position, _accentEdgeOriginalPositions, _accentEdgePartRanges.get(partId));
  }
  _syncEdgePart(partId);
  setNeedsRender(true);
}
// Bulk restore — used by "show all" / isolate-module flows which previously relied on
// _resetAllEdges() only touching colors (and thus leaving collapsed geometry hidden).
function _showAllEdgeGeometry() {
  if (_mergedEdgeLine && _mergedEdgeOriginalPositions) {
    _restoreEdgeRange(_mergedEdgeLine.geometry.attributes.position, _mergedEdgeOriginalPositions, { start: 0, count: _mergedEdgeOriginalPositions.length / 3 });
  }
  if (_accentEdgeLine && _accentEdgeOriginalPositions) {
    _restoreEdgeRange(_accentEdgeLine.geometry.attributes.position, _accentEdgeOriginalPositions, { start: 0, count: _accentEdgeOriginalPositions.length / 3 });
  }
  _syncAllEdgeOffsets();
}
// Outlines live in two merged line buffers in WORLD space (baked at build time), so they do not follow
// a mesh when it moves. Explode moves meshes only, which left every outline behind in the middle of the
// model. Re-place a part's segments at (original + current mesh offset).
function _syncEdgeOffset(positionAttr, originalArray, range, dx, dy, dz) {
  if (!positionAttr || !originalArray || !range || range.count === 0) return;
  for (var i = range.start; i < range.start + range.count; i++) {
    positionAttr.setXYZ(i, originalArray[i * 3] + dx, originalArray[i * 3 + 1] + dy, originalArray[i * 3 + 2] + dz);
  }
  positionAttr.needsUpdate = true;
}
function _syncEdgePart(partId) {
  var mesh = meshMap.get(partId), orig = originalPositions.get(partId);
  if (!mesh || !orig || !mesh.visible) return; // hidden parts stay collapsed
  var dx = mesh.position.x - orig.x, dy = mesh.position.y - orig.y, dz = mesh.position.z - orig.z;
  if (_mergedEdgeLine && _mergedEdgeOriginalPositions && _mergedEdgePartRanges.has(partId)) {
    _syncEdgeOffset(_mergedEdgeLine.geometry.attributes.position, _mergedEdgeOriginalPositions, _mergedEdgePartRanges.get(partId), dx, dy, dz);
  }
  if (_accentEdgeLine && _accentEdgeOriginalPositions && _accentEdgePartRanges.has(partId)) {
    _syncEdgeOffset(_accentEdgeLine.geometry.attributes.position, _accentEdgeOriginalPositions, _accentEdgePartRanges.get(partId), dx, dy, dz);
  }
}
function _syncAllEdgeOffsets() {
  meshMap.forEach(function(m, id) { _syncEdgePart(id); });
}
function _dimEdgePart(partId) {
  // Back to the normal black outline. Was gray (0x888888 / 0x333333), which made every panel
  // look washed out after it had been selected once.
  _setEdgeHex(partId, 0x000000);
}

const sc = 0.001;
// Lazy CSG build flags — fasteners, holes, pockets built on first CSG toggle, not during initial build
var _fastenersBuilt = false;
var _holesBuilt = false;
var _pocketsBuilt = false;
// Merged edge line system — single draw call for all edges
var _mergedEdgeLine = null;
var _mergedEdgePartRanges = new Map(); // partId → { start, count }
var _mergedEdgeColors = null; // Float32Array reference for color updates
// Accent edge line (cuts/вырезы + pocket contours) — separate draw call, fixed color,
// so cuts/grooves stay visually distinct from the plain panel border and are NOT
// overwritten by theme/selection recoloring of _mergedEdgeLine.
var _accentEdgeLine = null;
var ACCENT_EDGE_COLOR = 0xF5B800; // groove/cut contours: yellow (deep enough to read on light and dark backgrounds)
var _accentEdgePartRanges = new Map(); // partId → { start, count }
// Backups of original (un-collapsed) vertex positions, captured right after build, so
// hiding a part can collapse its segments to zero length and showing it can restore
// the exact original coordinates — real hide/show instead of color-matching the
// background (which left lines visible whenever something else was behind them).
var _mergedEdgeOriginalPositions = null;
var _accentEdgeOriginalPositions = null;
async function buildSceneAsync() {
  // Reset module color assignment for new project
  colorCache.clear();
  setColorIdx(0);
  resetExpandedModules();
  meshMap.forEach(function(oldMesh) {
    if (oldMesh.material.map) oldMesh.material.map.dispose();
    oldMesh.material.dispose();
    oldMesh.geometry.dispose();
    scene.remove(oldMesh);
  });
  // edgeLineMap cleanup (now handled by merged edge cleanup above)
  detailMeshes.forEach(function(oldArr) { oldArr.forEach(function(oldObj) { if (oldObj.geometry) oldObj.geometry.dispose(); if (oldObj.material) oldObj.material.dispose(); scene.remove(oldObj); }); });
  // Clean up fastener meshes
  fastenerMeshes.forEach(function(fm) {
    if (fm.geometry) fm.geometry.dispose();
    if (fm.material) { if (fm.material.map) fm.material.map.dispose(); fm.material.dispose(); }
    scene.remove(fm);
  });
  fastenerMeshes.length = 0;
  clearHoles();
  clearPockets();
  if (dimGroup) {
    scene.remove(dimGroup);
    dimGroup.traverse(function(obj) {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) { if (obj.material.map) obj.material.map.dispose(); obj.material.dispose(); }
    });
    setDimGroup(null);
    setDimsVisible(false);
  }
  meshMap.clear();
  edgeLineMap.clear();
  _mergedEdgePartRanges.clear();
  detailMeshes.clear();
  originalPositions.clear();
  // Reset lazy CSG build flags
  _fastenersBuilt = false;
  _holesBuilt = false;
  _pocketsBuilt = false;
  clearPocketCache();
  // Cleanup merged edge line
  if (_mergedEdgeLine) {
    _mergedEdgeLine.geometry.dispose();
    _mergedEdgeLine.material.dispose();
    scene.remove(_mergedEdgeLine);
    _mergedEdgeLine = null;
  }
  if (_accentEdgeLine) {
    _accentEdgeLine.geometry.dispose();
    _accentEdgeLine.material.dispose();
    scene.remove(_accentEdgeLine);
    _accentEdgeLine = null;
  }
  _mergedEdgePartRanges.clear();
  _mergedEdgeColors = null;
  // Edge vertex collection for merged edge line
  var _edgePositions = [];
  var _edgeColors = [];
  var _edgeCurVertex = 0;
  // Dark theme: light gray border reads clearly against dark panels (pure black
  // disappeared into dark material tones). Light theme keeps crisp black.
  var _defaultEdgeColor = new THREE.Color(0x000000);
  // Accent-colored contours (cuts/вырезы + CSG pocket outlines) — collected separately
  // so they read as "this is a cut/groove", not just more panel border.
  var _accentEdgePositions = [];
  var _accentEdgeCurVertex = 0;
  _accentEdgePartRanges.clear();
  function _pushAccentVerts(partId, pos, position, quaternion) {
    var v = new THREE.Vector3();
    var verts = pos.count;
    var range = _accentEdgePartRanges.get(partId);
    if (range) range.count += verts;
    else _accentEdgePartRanges.set(partId, { start: _accentEdgeCurVertex, count: verts });
    for (var ev = 0; ev < verts; ev++) {
      v.set(pos.getX(ev), pos.getY(ev), pos.getZ(ev));
      if (quaternion) v.applyQuaternion(quaternion);
      if (position) v.add(position);
      _accentEdgePositions.push(v.x, v.y, v.z);
    }
    _accentEdgeCurVertex += verts;
  }
  // For a solid shape geometry (e.g. a tiny extrude built from a cut's own hole path) —
  // derive its outline via EdgesGeometry.
  function _collectAccentMeshEdges(partId, geo, position, quaternion) {
    if (!geo) return;
    var edgeGeo = new THREE.EdgesGeometry(geo, 15);
    _pushAccentVerts(partId, edgeGeo.attributes.position, position, quaternion);
    edgeGeo.dispose();
  }
  // For an already-segmented line geometry (CSG pocket crease: raw position pairs, no faces).
  function _collectAccentRawSegments(partId, geo, position, quaternion) {
    if (!geo || !geo.attributes || !geo.attributes.position) return;
    _pushAccentVerts(partId, geo.attributes.position, position, quaternion);
  }
  function _collectEdgeVerts(panelGeo, partId, position, quaternion) {
    var edgeGeo = new THREE.EdgesGeometry(panelGeo, parts.length > 2000 ? 30 : 15);
    var pos = edgeGeo.attributes.position;
    var verts = pos.count;
    _mergedEdgePartRanges.set(partId, { start: _edgeCurVertex, count: verts });
    var v = new THREE.Vector3();
    for (var ev = 0; ev < verts; ev++) {
      v.set(pos.getX(ev), pos.getY(ev), pos.getZ(ev));
      if (quaternion) v.applyQuaternion(quaternion);
      if (position) v.add(position);
      _edgePositions.push(v.x, v.y, v.z);
      _edgeColors.push(_defaultEdgeColor.r, _defaultEdgeColor.g, _defaultEdgeColor.b);
    }
    _edgeCurVertex += verts;
    edgeGeo.dispose();
  }
  // Split CSG crease segments (panel-local meters) into "inside a pocket footprint" (accent) and the
  // rest (plain outline). Pocket pts are panel-local mm; test the segment midpoint against each
  // pocket's bounding box padded by 0.2 mm.
  function _splitCreaseByPockets(creaseGeo, pockets) {
    var boxes = [];
    (pockets || []).forEach(function(pk) {
      if (!pk || !((+pk.depth || 0) > 0.3)) return;
      var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      if (pk.t === 'circle') { x0 = pk.x - pk.r; x1 = pk.x + pk.r; y0 = pk.y - pk.r; y1 = pk.y + pk.r; }
      else if (pk.pts) pk.pts.forEach(function(q) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); });
      if (isFinite(x0)) boxes.push([x0 * sc - 0.0002, y0 * sc - 0.0002, x1 * sc + 0.0002, y1 * sc + 0.0002]);
    });
    var src = creaseGeo.attributes.position.array, acc = [], pl = [];
    for (var i = 0; i + 5 < src.length; i += 6) {
      var mx = (src[i] + src[i + 3]) / 2, my = (src[i + 1] + src[i + 4]) / 2, inside = false;
      for (var k = 0; k < boxes.length; k++) {
        var bx = boxes[k];
        if (mx >= bx[0] && mx <= bx[2] && my >= bx[1] && my <= bx[3]) { inside = true; break; }
      }
      var dst = inside ? acc : pl;
      for (var j = 0; j < 6; j++) dst.push(src[i + j]);
    }
    function mk(arr) {
      if (!arr.length) return null;
      var g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
      return g;
    }
    return { accent: mk(acc), plain: mk(pl) };
  }
  // Collect CSG crease edges (pocket outlines) into merged edge buffer
  function _collectCreaseVerts(creaseGeo, partId, position, quaternion) {
    if (!creaseGeo || !creaseGeo.attributes || !creaseGeo.attributes.position) return;
    var pos = creaseGeo.attributes.position;
    var verts = pos.count;
    if (verts === 0) return;
    // Extend the existing range for this part
    var range = _mergedEdgePartRanges.get(partId);
    if (range) {
      range.count += verts;
    } else {
      _mergedEdgePartRanges.set(partId, { start: _edgeCurVertex, count: verts });
    }
    var v = new THREE.Vector3();
    for (var i = 0; i < verts; i++) {
      v.set(pos.getX(i), pos.getY(i), pos.getZ(i));
      if (quaternion) v.applyQuaternion(quaternion);
      if (position) v.add(position);
      _edgePositions.push(v.x, v.y, v.z);
      _edgeColors.push(_defaultEdgeColor.r, _defaultEdgeColor.g, _defaultEdgeColor.b);
    }
    _edgeCurVertex += verts;
  }
  // Async per-part build — yield to browser every 50 parts
  var _totalParts = parts.length;
  var _loadText = document.querySelector("#loadingOverlay .load-text");
  for (var _pi = 0; _pi < _totalParts; _pi++) {
    var part = parts[_pi];
    try {
    if (!part._pos) continue; // skip parts without layout
    var shapeW = Math.max(part.L || 100, 1) * sc;
    var shapeH = Math.max(part.W || 100, 1) * sc;
    var panelT = Math.max(part.T || 16, 1) * sc;
    var shape;
    if (part.poly && part.poly.length >= 3) {
      // poly: нормализованный контур от (0,0), origin уже скомпенсирован
      shape = new THREE.Shape();
      var started = false;
      for (var pi = 0; pi < part.poly.length; pi++) {
        var pt = part.poly[pi];
        if (typeof pt[0] === 'string' && pt[0] === 'circle') {
          var hp = new THREE.Path();
          hp.absarc(pt[1] * sc, pt[2] * sc, pt[3] * sc, 0, Math.PI * 2, false);
          shape.holes.push(hp);
          continue;
        }
        if (!started) { shape.moveTo(pt[0] * sc, pt[1] * sc); started = true; }
        else shape.lineTo(pt[0] * sc, pt[1] * sc);
      }
      if (started) shape.closePath();
      var holeArr = part.polyHoles || [];
      for (var hi = 0; hi < holeArr.length; hi++) {
        var holeLoop = holeArr[hi];
        if (!holeLoop || holeLoop.length < 3) continue;
        var holePath2 = new THREE.Path();
        holePath2.moveTo(holeLoop[0][0] * sc, holeLoop[0][1] * sc);
        for (var hj = 1; hj < holeLoop.length; hj++) {
          holePath2.lineTo(holeLoop[hj][0] * sc, holeLoop[hj][1] * sc);
        }
        holePath2.closePath();
        shape.holes.push(holePath2);
      }
    } else if (part.contour && part.contour.length >= 2 && part.contour[0].t) {
      shape = buildContourShape(part.contour, sc);
    } else {
      // Fallback: прямоугольник — проверяем, можно ли использовать быстрый BoxGeometry
      var cutouts = part.cuts || part.cutouts || [];
      var hasCutouts = cutouts.length > 0;
      if (!hasCutouts) {
        // Simple rectangle — use BoxGeometry (much faster than ExtrudeGeometry)
        var panelGeo = new THREE.BoxGeometry(shapeW, shapeH, panelT);
        // Bake UV for correct texture tiling (DetalQR pattern)
        var bGrain = part.grain || 0;
        var bSwapUV = (bGrain === 2);
        bakeUV(panelGeo, 1/1.3, 1/2.8, !bSwapUV, true, part.id); // photo tile 1.3 x 2.8 m (meters), grain along W when TextureOrientation=2
        var panelMat = createPartMaterial(part, 'box');
        var panelMesh = new THREE.Mesh(panelGeo, panelMat);
        if (part.placement) {
          panelMesh.position.set(
            part._pos.x + shapeW / 2,
            part._pos.y + shapeH / 2,
            part._pos.z + panelT / 2
          );
        } else {
          panelMesh.position.set(part._pos.x, part._pos.y, part._pos.z);
        }
        if (part._quat) panelMesh.quaternion.copy(part._quat);
        panelMesh.userData = { partId: part.id };
        panelMesh.castShadow = false;
        panelMesh.receiveShadow = false;
        panelMesh.material.transparent = true;
        panelMesh.material.opacity = 1;
        panelMesh.material.depthWrite = true;
        scene.add(panelMesh);
        originalPositions.set(part.id, panelMesh.position.clone());
        meshMap.set(part.id, panelMesh);
        _collectEdgeVerts(panelGeo, part.id, panelMesh.position, panelMesh.quaternion);
        var details = buildPartDetails(part, panelMesh);
        if (details.length) detailMeshes.set(part.id, details);
        continue; // Skip the ExtrudeGeometry path
      }
      // Has cutouts but no poly/contour — build a plain rectangle shape so the
      // ExtrudeGeometry path below has something to extrude (previously `shape` was
      // left undefined here and the part silently failed to render).
      shape = new THREE.Shape();
      shape.moveTo(0, 0);
      shape.lineTo(shapeW, 0);
      shape.lineTo(shapeW, shapeH);
      shape.lineTo(0, shapeH);
      shape.closePath();
    }
    // Вырезы (для poly и contour форм)
    var cutouts = part.cuts || part.cutouts || [];
    if (shape) {
    cutouts.forEach(function(cut) {
      var pth = new THREE.Path();
      if (cut.t === 'circle' && cut.r > 0) {
        pth.absarc(cut.x * sc, cut.y * sc, cut.r * sc, 0, Math.PI * 2, true);
        shape.holes.push(pth);
      } else if (cut.pts && cut.pts.length >= 3) {
        pth.moveTo(cut.pts[0][0] * sc, cut.pts[0][1] * sc);
        for (var ci = 1; ci < cut.pts.length; ci++) {
          pth.lineTo(cut.pts[ci][0] * sc, cut.pts[ci][1] * sc);
        }
        pth.closePath();
        shape.holes.push(pth);
      }
    });
    }
    var extrudeSettings = { depth: panelT, bevelEnabled: false };
    var panelGeo = new THREE.ExtrudeGeometry(shape, extrudeSettings);
    // CSG pocket cutting — real 3D depth (DetalQR pattern)
    if (part.pockets && part.pockets.length) {
      panelGeo = csgApplyPockets(panelGeo, part, panelT);
    }
    // Bake UV for correct texture tiling (DetalQR pattern)
    var grain = part.grain || 0;
    var swapUV = (grain === 2);
    bakeUV(panelGeo, 1/1.3, 1/2.8, !swapUV, false, part.id); // photo tile 1.3 x 2.8 m (meters), grain along W when TextureOrientation=2
    var panelMat = createPartMaterial(part);
    var panelMesh = new THREE.Mesh(panelGeo, panelMat);
    // Позиция + поворот (DetalQR: pos + quat)
    panelMesh.position.set(part._pos.x, part._pos.y, part._pos.z);
    if (part._quat) {
      panelMesh.quaternion.copy(part._quat);
    }
    panelMesh.userData = { partId: part.id };
    panelMesh.castShadow = false;
    panelMesh.receiveShadow = false;
    scene.add(panelMesh);
    // Wireframe edges — collect for merged edge line
    originalPositions.set(part.id, new THREE.Vector3(part._pos.x, part._pos.y, part._pos.z));
    meshMap.set(part.id, panelMesh);
    // CSG panels: the crease set is the WHOLE outline + the groove. Segments inside a pocket's
    // footprint get the accent (yellow) color; the rest form the regular black outline (previously
    // everything went to the accent layer, so whole panel outlines turned yellow). For these panels
    // the outline comes only from the crease set, so no black EdgesGeometry duplicate sits on the groove.
    var _split = panelGeo._crease ? _splitCreaseByPockets(panelGeo._crease, part.pockets) : null;
    if (_split && _split.plain) {
      _collectCreaseVerts(_split.plain, part.id, panelMesh.position, panelMesh.quaternion);
    } else {
      _collectEdgeVerts(panelGeo, part.id, panelMesh.position, panelMesh.quaternion);
    }
    if (_split && _split.accent) _collectAccentRawSegments(part.id, _split.accent, panelMesh.position, panelMesh.quaternion);
    // Collect cut/вырез contours (shape.holes) with the accent color so they read as
    // "this is a cut", distinct from the plain panel border (same color otherwise).
    if (shape && shape.holes && shape.holes.length) {
      shape.holes.forEach(function(holePath) {
        try {
          var hpts = holePath.getPoints(32);
          if (hpts.length < 3) return;
          var hShape = new THREE.Shape();
          hShape.moveTo(hpts[0].x, hpts[0].y);
          for (var hpi = 1; hpi < hpts.length; hpi++) hShape.lineTo(hpts[hpi].x, hpts[hpi].y);
          hShape.closePath();
          var hGeo = new THREE.ExtrudeGeometry(hShape, { depth: panelT, bevelEnabled: false });
          _collectAccentMeshEdges(part.id, hGeo, panelMesh.position, panelMesh.quaternion);
          hGeo.dispose();
        } catch (eHole) { /* malformed hole path — skip accent outline, panel still renders */ }
      });
    }
    // Выемки в самом контуре (скос, дуга, угол): рёбра контура, которые не лежат на прямоугольнике детали, — жёлтым.
    if (part.poly && part.poly.length >= 4) {
      try {
        var _nb = _notchEdgeSegments(part.poly, panelT, sc);
        if (_nb) {
          var _ng = new THREE.BufferGeometry();
          _ng.setAttribute('position', new THREE.Float32BufferAttribute(_nb, 3));
          _collectAccentRawSegments(part.id, _ng, panelMesh.position, panelMesh.quaternion);
          _ng.dispose();
        }
      } catch (eNotch) { /* контур без выемок остаётся обычным */ }
    }
    // Build detail overlays (grooves, holes, edges — cutouts are now in the shape)
    var details = buildPartDetails(part, panelMesh);
    if (details.length) {
      detailMeshes.set(part.id, details);
    }
    } catch(partErr) {
      console.warn("Skipping part " + (part.id || '?') + " (" + (part.code || '?') + "): " + partErr.message);
    }
    // Yield to browser every 50 parts to prevent UI freeze
    if ((_pi + 1) % 50 === 0 && _pi + 1 < _totalParts) {
      if (_loadText) _loadText.textContent = "Построение 3D (" + (_pi + 1) + "/" + _totalParts + ")...";
      var _loadProg = document.getElementById("loadProgressFill");
      if (_loadProg) _loadProg.style.width = Math.round(20 + ((_pi + 1) / _totalParts) * 75) + "%";
      await new Promise(function(r) { requestAnimationFrame(r); });
    }
  }
  // Create merged edge line — single draw call for ALL edges
  if (_edgePositions.length > 0) {
    var mergedGeo = new THREE.BufferGeometry();
    mergedGeo.setAttribute('position', new THREE.Float32BufferAttribute(_edgePositions, 3));
    mergedGeo.setAttribute('color', new THREE.Float32BufferAttribute(_edgeColors, 3));
    var mergedMat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.72 });
    _mergedEdgeLine = new THREE.LineSegments(mergedGeo, mergedMat);
    _mergedEdgeLine.frustumCulled = false;
    scene.add(_mergedEdgeLine);
    _mergedEdgeColors = mergedGeo.attributes.color;
    _mergedEdgeOriginalPositions = mergedGeo.attributes.position.array.slice();
  } else {
    _mergedEdgeOriginalPositions = null;
  }
  // Accent edge line — cuts/вырезы + pocket contours, fixed color, drawn on top of the
  // plain border line so they stay readable regardless of theme/selection recoloring.
  if (_accentEdgePositions.length > 0) {
    var accentGeo = new THREE.BufferGeometry();
    accentGeo.setAttribute('position', new THREE.Float32BufferAttribute(_accentEdgePositions, 3));
    var accentMat = new THREE.LineBasicMaterial({ color: ACCENT_EDGE_COLOR, transparent: false, depthTest: true });
    _accentEdgeLine = new THREE.LineSegments(accentGeo, accentMat);
    _accentEdgeLine.frustumCulled = false;
    _accentEdgeLine.renderOrder = 2;
    scene.add(_accentEdgeLine);
    _accentEdgeOriginalPositions = accentGeo.attributes.position.array.slice();
  } else {
    _accentEdgeOriginalPositions = null;
  }
  centerCamera('jump');
  setNeedsRender(true);
  updateStats();
  buildModuleMap();
  renderPartsList();
  updateSummary();
}
function buildModuleMap() {
  moduleMap.clear();
  parts.forEach(part => {
    // Use explicit group field if available, otherwise parse from code
    let groupName;
    if (part.group) {
      groupName = part.group;
    } else {
      const idCode = idMode === "position" ? part.position || part.code || "" : part.code || "";
      groupName = getModuleKey(idCode);
    }
    if (!moduleMap.has(groupName)) {
      moduleMap.set(groupName, []);
    }
    moduleMap.get(groupName).push(part);
  });
}
// === Fake contact shadow — soft dark blob under the model so it doesn't look like it's
// floating (real shadow maps are disabled for performance, see initThree()). ===
var _contactShadow = null;
var _contactShadowTex = null;
function _getContactShadowTexture() {
  if (_contactShadowTex) return _contactShadowTex;
  var cv = document.createElement('canvas');
  cv.width = cv.height = 256;
  var g = cv.getContext('2d');
  var grad = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  grad.addColorStop(0, 'rgba(0,12,9,0.62)');
  grad.addColorStop(0.6, 'rgba(0,12,9,0.30)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 256);
  _contactShadowTex = new THREE.CanvasTexture(cv);
  return _contactShadowTex;
}
function _ensureContactShadow() {
  if (_contactShadow || !scene) return;
  var geo = new THREE.PlaneGeometry(1, 1);
  var mat = new THREE.MeshBasicMaterial({
    map: _getContactShadowTexture(), transparent: true, depthWrite: false,
    toneMapped: false
  });
  _contactShadow = new THREE.Mesh(geo, mat);
  _contactShadow.material.opacity = isDarkTheme ? 1 : 0.5;
  _contactShadow.rotation.x = -Math.PI / 2;
  _contactShadow.renderOrder = -1;
  scene.add(_contactShadow);
}
// Resize/reposition the shadow blob to sit under the current model's footprint.
function _updateContactShadow(minX, maxX, minY, minZ, maxZ, cx, cz) {
  _ensureContactShadow();
  if (!_contactShadow) return;
  // Ellipse sized to the real footprint (a square sized by the longer side put a huge
  // disc under long, shallow models like kitchens).
  var w = Math.max(maxX - minX, 0.2), d = Math.max(maxZ - minZ, 0.2);
  _contactShadow.scale.set(w * 1.15 + 0.3, d * 1.3 + 0.3, 1);
  _contactShadow.position.set(cx, minY + 0.001, cz);
}
// Показать модель целиком. mode: 'jump' — сразу (открыли проект), 'keep' — плавно, не меняя угла.
var HOME_THETA = 0.62, HOME_PHI = 1.16;
function centerCamera(mode) {
  if (!parts.length) return;
  var list = isolatedModule && moduleMap.has(isolatedModule) ? moduleMap.get(isolatedModule) : parts;
  var box = explodeActive ? _explodedBox() : _homeBox(list);
  if (box.isEmpty()) return;
  if (list === parts) {
    var b = _homeBox(parts);
    _updateContactShadow(b.min.x, b.max.x, b.min.y, b.min.z, b.max.z, (b.min.x + b.max.x) / 2, (b.min.z + b.max.z) / 2);
    if (dimsVisible && dimsData) dimsData.forEach(function(d) {
      [d.a, d.b].forEach(function(p) { box.expandByPoint(new THREE.Vector3(p[0] * sc, p[1] * sc, p[2] * sc)); });
    });
  }
  if (list === parts && dimsVisible) box.expandByScalar(box.getSize(new THREE.Vector3()).length() * 0.035); // место для табличек с цифрами
  var o = { home: true, jump: mode === 'jump' };
  if (mode !== 'keep') { o.theta = HOME_THETA; o.phi = HOME_PHI; }
  flyToBox(box, o);
}
// Коробка собранной модели (без сдвигов «Взрыва»).
function _homeBox(list) {
  return boxOf(list, function(id) { return originalPositions.get(id); });
}
// Коробка полностью разобранной модели: камера отъезжает сразу на нужное расстояние.
function _explodedBox() {
  var list = explodeModuleKey && moduleMap.has(explodeModuleKey) ? moduleMap.get(explodeModuleKey) : parts;
  var center = new THREE.Vector3(), n = 0;
  list.forEach(function(p) { var o = originalPositions.get(p.id); if (o) { center.add(o); n++; } });
  if (n) center.divideScalar(n);
  return boxOf(list, function(id) {
    var o = originalPositions.get(id);
    return o && o.clone().sub(center).multiplyScalar(EXPLODE_K).add(o);
  });
}
var EXPLODE_K = 0.8;
// Место детали в собранной модели, в миллиметрах.
function _boxMm(p) {
  var b = _homeBox([p]);
  return b.isEmpty() ? null : { min: b.min.toArray().map(function(v) { return v / sc; }), max: b.max.toArray().map(function(v) { return v / sc; }) };
}
// Какие детали соединяет каждый крепёж; считаем один раз на проект.
var _links = null, _linksFor = null;
function getLinks() {
  if (_links && _linksFor === fastenerData && _links.meshes === meshMap.size) return _links;
  var boxes = new Map();
  parts.forEach(function(p) { var b = _boxMm(p); if (b) boxes.set(p.id, b); });
  _links = fastenerLinks(fastenerData, boxes);
  _links.meshes = meshMap.size;
  _linksFor = fastenerData;
  return _links;
}
function planAssembly(list) {
  var items = [], rest = [];
  list.forEach(function(p) { var b = _boxMm(p); if (b) items.push({ id: p.id, name: p.name, min: b.min, max: b.max }); else rest.push({ id: p.id, stage: 0 }); });
  return assemblyPlan(items).concat(rest);
}

// === Подсветка: одно «нормальное» состояние панели и сброс подсветки блока ===
// Раньше после режима блоков вся модель оставалась полупрозрачной и без рёбер,
// а выделенная панель была прозрачной на 15%, и сквозь неё просвечивали рёбра деталей позади.
var _moduleHighlightActive = false;
function _setNormalMaterial(mesh) {
  mesh.material.emissive.setHex(0);
  mesh.material.emissiveIntensity = 0;
  mesh.material.transparent = true;
  mesh.material.opacity = 1;
  mesh.material.depthWrite = true;
  mesh.material.needsUpdate = true;
}
function _setSelectedMaterial(mesh, strong) {
  mesh.material.emissive.setHex(0x00B48C);
  mesh.material.emissiveIntensity = strong ? 0.5 : 0.36; // ярче, чтобы выбранная деталь была хорошо видна среди одинаковых
  mesh.material.transparent = true;
  mesh.material.opacity = 1;
  mesh.material.depthWrite = true;
  mesh.material.needsUpdate = true;
  _tintPart(mesh, !strong);
}
// Подсвеченная деталь окрашивается в изумруд целиком: одного свечения на светлом дереве почти не видно.
// Свечение погасили (где угодно в коде) — на следующем кадре деталь получает свой цвет обратно.
var _tinted = new Map();
function _tintPart(mesh, soft) {
  if (_tinted.has(mesh)) { mesh.material.color.copy(_tinted.get(mesh)); _tinted.delete(mesh); }
  _tinted.set(mesh, mesh.material.color.clone());
  mesh.material.color.multiply(soft ? new THREE.Color(0.42, 0.95, 0.8) : new THREE.Color(0.12, 0.92, 0.7));
}
function _tickTint() {
  _tinted.forEach(function(color, mesh) {
    if (mesh.material.emissiveIntensity > 0) return;
    mesh.material.color.copy(color);
    _tinted.delete(mesh);
    setNeedsRender(true);
  });
}
// Шаг сборки: деталь подлетает и встаёт на своё место.
var _fly = null;
function flyIn(id) {
  if (_fly) { _fly.t = 1; _tickFly(); }
  var mesh = meshMap.get(id), orig = originalPositions.get(id);
  if (!mesh || !orig || reducedMotion() || deviceQuality === 'low') return;
  var box = _homeBox(parts), size = box.getSize(new THREE.Vector3()).length();
  var off = new THREE.Vector3().subVectors(boxOf([{ id: id }], function() { return orig; }).getCenter(new THREE.Vector3()), box.getCenter(new THREE.Vector3()));
  if (off.length() < 0.02) off.set(0, 1, 0);
  off.normalize().multiplyScalar(Math.min(0.55, size * 0.16));
  _fly = { id: id, mesh: mesh, orig: orig, off: off, t: 0, at: performance.now() };
  _tickFly();
}
function _tickFly() {
  if (!_fly) return;
  var f = _fly, t = f.t = Math.max(f.t, Math.min(1, (performance.now() - f.at) / 620)), k = Math.pow(1 - t, 3);
  if (t >= 1) { f.mesh.position.copy(f.orig); _fly = null; } else f.mesh.position.copy(f.orig).addScaledVector(f.off, k);
  _syncEdgePart(f.id);
  setNeedsRender(true);
}
function clearModuleHighlight() {
  if (!_moduleHighlightActive) return;
  _moduleHighlightActive = false;
  meshMap.forEach(function(mesh, id) {
    _setNormalMaterial(mesh);
    if (mesh.visible && !hiddenSet.has(id)) _showEdgePart(id);
    _setEdgeHex(id, 0x000000);
  });
  invalidateVisibleCache();
  if (xrayActive) applyXray();
  setNeedsRender(true);
}
window._clearModuleHighlight = clearModuleHighlight;
// Режим блоков выключили: убираем подсветку блока, выделенная деталь остаётся выделенной.
window._onBlockModeOff = function() {
  var keep = selectedId;
  clearModuleHighlight();
  if (keep !== null && meshMap.has(keep)) selectPart(keep);
};
// Подсветить набор деталей (блок или одинаковые панели), остальное — полупрозрачно.
function _highlightSet(ids, primaryId) {
  _moduleHighlightActive = true;
  meshMap.forEach(function(mesh, id) {
    if (ids.has(id)) {
      _setSelectedMaterial(mesh, id === primaryId);
    } else {
      mesh.material.emissive.setHex(0);
      mesh.material.emissiveIntensity = 0;
      mesh.material.transparent = true;
      mesh.material.opacity = 0.3;
      mesh.material.depthWrite = false;
      mesh.material.needsUpdate = true;
    }
  });
  meshMap.forEach(function(mesh, id) {
    if (ids.has(id)) {
      if (!hiddenSet.has(id) && mesh.visible) _showEdgePart(id);
      _setEdgeHex(id, 0x00D4AA);
    } else {
      _hideEdgePart(id);
    }
  });
  invalidateVisibleCache();
  setNeedsRender(true);
}
// Скан детали, у которой есть одинаковые копии: показываем все места, куда она подходит.
function selectCopies(found) {
  if (!found || !found.all || found.all.length < 2) {
    selectPart(found.part.id);
    startSmoothZoom(found.part.id, true);
    return;
  }
  var ids = found.all.map(function(p) { return p.id; });
  _currentSheetPartId = null;
  setSelectedId(found.part.id);
  _highlightSet(new Set(ids), found.part.id);
  updateSheet(found.part);
  renderPartsList();
  openSheet();
  startSmoothZoomMany(ids, true);
}
function selectModuleHighlight(moduleKey, clickedId) {
  _currentSheetPartId = null;
  setSelectedId(clickedId);
  var moduleParts = moduleMap.get(moduleKey);
  if (!moduleParts) { selectPart(clickedId); return; }
  var moduleIds = new Set(moduleParts.map(function(p) { return p.id; }));
  _moduleHighlightActive = true;
  meshMap.forEach(function(mesh, id) {
    if (moduleIds.has(id)) {
      _setSelectedMaterial(mesh, id === clickedId);
    } else {
      mesh.material.emissive.setHex(0);
      mesh.material.emissiveIntensity = 0;
      mesh.material.transparent = true;
      mesh.material.opacity = 0.3;
      mesh.material.depthWrite = false;
    }
  });
  // Update merged edge colors for module highlight
  meshMap.forEach(function(mesh, id) {
    if (moduleIds.has(id)) {
      if (!hiddenSet.has(id) && mesh.visible) _showEdgePart(id);
      _setEdgeHex(id, id === clickedId ? 0x00D4AA : 0x000000);
    } else {
      _hideEdgePart(id);
    }
  });
  scene.traverse(function(obj) {
    if (obj.isMesh && obj.material) obj.material.needsUpdate = true;
  });
  invalidateVisibleCache();
  updateSheet(parts.find(function(p) { return p.id === clickedId; }));
  // Add isolate button when in block mode
  var sheetContent = document.getElementById("sheetContent");
  if (sheetContent && moduleKey) {
    var isolateBtn = document.createElement("div");
    isolateBtn.className = "action-btn";
    isolateBtn.style.marginTop = "8px";
    isolateBtn.style.background = "rgba(0,212,170,0.12)";
    isolateBtn.style.borderColor = "rgba(0,212,170,0.25)";
    isolateBtn.textContent = "\u2299 \u0418золировать \u0431лок";
    isolateBtn.onclick = function() { isolateModule(moduleKey); };
    sheetContent.appendChild(isolateBtn);
  }
  renderPartsList();
  openSheet();

  setNeedsRender(true);
}
function selectPart(partId) {
  clearModuleHighlight();
  var prevId = selectedId;
  setSelectedId(partId);
  // Only reset previous selected (not all meshes — saves O(N) per click)
  if (prevId !== null && prevId !== partId) {
    var prevMesh = meshMap.get(prevId);
    if (prevMesh) _setNormalMaterial(prevMesh);
    _dimEdgePart(prevId);
  }
  var selectedMesh = meshMap.get(partId);
  if (selectedMesh) _setSelectedMaterial(selectedMesh, true);
  _setEdgeHex(partId, 0x00D4AA);
  if (xrayActive) {
    applyXray();
  }
  updateSheet(parts.find(part => part.id === partId));
  renderPartsList();
  openSheet();

  setNeedsRender(true);
}
function renderProcessingInfo(partData) {
  // Show only summary counts — no detailed pocket/groove/hole/fastener lists
  var pockets = partData.pockets || [];
  var holes2 = partData.holes || [];
  var cutouts2 = partData.cuts || partData.cutouts || [];
  var counts = [];
  if (pockets.length) counts.push("Пазы: " + pockets.length);
  if (holes2.length) counts.push("Отверстия: " + holes2.length);
  if (cutouts2.length) counts.push("Вырезы: " + cutouts2.length);
  if (!counts.length) return "";
  return '<div style="margin-top:6px;font-size:10px;color:var(--text-tertiary)">' + counts.join(" · ") + '</div>';
}
// Рёбра контура детали вне её прямоугольника (выемка, скос, дуга). Возвращает пары точек в метрах
// (верх и низ толщины + вертикали на концах участка и на острых углах) или null, если контур прямоугольный.
function _notchEdgeSegments(poly, panelT, sc) {
  var n = poly.length, i, maxX = 0, maxY = 0;
  for (i = 0; i < n; i++) { if (poly[i][0] > maxX) maxX = poly[i][0]; if (poly[i][1] > maxY) maxY = poly[i][1]; }
  var eps = 0.05;
  function onBox(a, b) {
    return (Math.abs(a[0]) < eps && Math.abs(b[0]) < eps) || (Math.abs(a[0] - maxX) < eps && Math.abs(b[0] - maxX) < eps) ||
           (Math.abs(a[1]) < eps && Math.abs(b[1]) < eps) || (Math.abs(a[1] - maxY) < eps && Math.abs(b[1] - maxY) < eps);
  }
  var off = [];
  for (i = 0; i < n; i++) off.push(!onBox(poly[i], poly[(i + 1) % n]));
  var out = [], any = false;
  function seg(a, b, z) { out.push(a[0] * sc, a[1] * sc, z, b[0] * sc, b[1] * sc, z); }
  function vert(p) { out.push(p[0] * sc, p[1] * sc, 0, p[0] * sc, p[1] * sc, panelT); }
  for (i = 0; i < n; i++) {
    if (!off[i]) continue;
    any = true;
    var a = poly[i], b = poly[(i + 1) % n];
    seg(a, b, 0); seg(a, b, panelT);
    var prev = (i + n - 1) % n;
    // вертикаль в начале ребра: начало участка или острый угол (более 15°)
    var startRun = !off[prev];
    var sharp = false;
    if (!startRun) {
      var p0 = poly[prev], ax = a[0] - p0[0], ay = a[1] - p0[1], bx = b[0] - a[0], by = b[1] - a[1];
      var la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
      if (la > 0 && lb > 0) sharp = (ax * bx + ay * by) / (la * lb) < Math.cos(15 * Math.PI / 180);
    }
    if (startRun || sharp) vert(a);
    if (!off[(i + 1) % n]) vert(b);
  }
  return any ? out : null;
}
// Детали, с которыми эта скреплена фурнитурой.
function findNeighbors(part) {
  if (!fastenerData.length || !part) return [];
  return neighborsOf(part.id, getLinks()).map(function(id) { return parts.find(function(p) { return p.id === id; }); }).filter(Boolean);
}
function navigateToNeighbor(id) {
  if (parts.some(function(p) { return p.id === id; })) { selectPart(id); startSmoothZoom(id, true); }
}
var sheetCollapsed = false;
var _currentSheetPartId = null;
// Мини-чертёж детали для карточки: контур (с вырезами), размеры по сторонам, отверстия/пазы если есть координаты.
function _partDrawing(part) {
  var L = +part.L || 0, W = +part.W || 0;
  if (!(L > 0 && W > 0)) return '';
  var poly = (part.poly && part.poly.length >= 3) ? part.poly : [[0, 0], [L, 0], [L, W], [0, W]];
  var vw = 330, vh = L > W * 2.4 ? 150 : 204, padX = 62, padY = 34;
  var sc = Math.min((vw - padX * 2) / L, (vh - padY - 24) / W);
  var ox = (vw - L * sc) / 2, oy = padY + (vh - padY - 24 - W * sc) / 2;
  function pt(q) { return (ox + q[0] * sc).toFixed(1) + ',' + (oy + (W - q[1]) * sc).toFixed(1); }
  var d = 'M' + poly.map(pt).join(' L') + ' Z';
  (part.polyHoles || []).forEach(function(h) { if (h && h.length >= 3) d += ' M' + h.map(pt).join(' L') + ' Z'; });
  var x1 = ox, x2 = ox + L * sc, y1 = oy, y2 = oy + W * sc;
  // плита с торцом: лицо детали, под ним видна толщина ДСП
  return '<div class="pp-draw"><svg viewBox="0 0 ' + vw + ' ' + vh + '" role="img" aria-label="Чертёж детали">' +
    '<path class="edge" d="' + d + '" transform="translate(0 9)" fill-rule="evenodd"/><path class="edge" d="' + d + '" transform="translate(0 4.5)" fill-rule="evenodd"/>' +
    '<path class="face" d="' + d + '" stroke-width="1.25" stroke-linejoin="round" fill-rule="evenodd"/>' +
    '<g class="pp-dim" stroke-width="1">' +
    '<path class="ln" d="M' + x1 + ' ' + (y1 - 4) + 'V' + (y1 - 17) + 'M' + x2 + ' ' + (y1 - 4) + 'V' + (y1 - 17) + 'M' + x1 + ' ' + (y1 - 12) + 'H' + x2 + '"/>' +
    '<path class="ln" d="M' + (x2 + 4) + ' ' + y1 + 'H' + (x2 + 17) + 'M' + (x2 + 4) + ' ' + y2 + 'H' + (x2 + 17) + 'M' + (x2 + 12) + ' ' + y1 + 'V' + y2 + '"/>' +
    '<text x="' + ((x1 + x2) / 2) + '" y="' + (y1 - 19) + '" text-anchor="middle">' + L + '</text>' +
    '<text x="' + (x2 + 20) + '" y="' + ((y1 + y2) / 2 + 5) + '">' + W + '</text></g>' +
    '</svg></div>';
}

function updateSheet(part) {
  if (part && _currentSheetPartId === part.id) return;
  _currentSheetPartId = part ? part.id : null;
  var sheetEl = document.getElementById("sheetContent");
  var previewCodeEl = document.getElementById("sheetPreviewCode");
  var bottomSheet = document.getElementById("bottomSheet");
  if (!part) {
    sheetEl.innerHTML = '<div style="text-align:center;color:var(--text-secondary);padding:10px;font-size:11px;">Нажмите на деталь</div>';
    if (previewCodeEl) previewCodeEl.textContent = '—';
    bottomSheet.removeAttribute('data-state');
    sheetCollapsed = false;
    return;
  }
  var isScanned = scannedSet.has(part.id);
  var displayCode = idMode === "position" ? part.position || part.code || "" : part.code || "";
  var displayCode2 = idMode === "position" ? (part.code || "") : (part.position || "");
  var modKey = getModuleKey(displayCode);
  var modName = part.groupName || getModuleName(displayCode);
  var modColor = getModuleColor(displayCode);
  var neighbors = findNeighbors(part);
  if (previewCodeEl) {
    var dims = (part.L || '?') + ' × ' + (part.W || '?') + ' × ' + (part.T || '?');
    previewCodeEl.innerHTML = '<b class="pv-name">' + escapeHtml(part.name || '—') + '</b><span class="pv-dims">' + dims + '</span>' +
      '<span class="pv-code">' + escapeHtml([displayCode, isScanned ? 'собрано' : '', part.notes ? 'есть заметка' : ''].filter(Boolean).join(', ') || '—') + '</span>';
  }
  var _h = ['<div class="detail-card">'];
  var pk = escapeHtml;
  var edgesArr = part.edges || [];
  var edgeTxt = edgesArr.length ? (edgesArr.length + ' ' + (edgesArr.length === 1 ? 'сторона' : (edgesArr.length < 5 ? 'стороны' : 'сторон')) + (edgesArr[0] && edgesArr[0].thickness ? ' · ' + edgesArr[0].thickness + ' мм' : '')) : '';
  var modParts0 = (modKey !== 'HARDWARE' && modKey !== 'OTHER') ? (moduleMap.get(modKey) || []) : [];
  var partIndex0 = modParts0.indexOf(part) + 1;
  _h.push('<div class="pp-top"><span class="pp-code">' + pk(displayCode || '—') + '</span><span class="status-badge ' + (isScanned ? 'scanned' : 'waiting') + '">' + (isScanned ? 'Собрано' : 'Осталось') + '</span></div>');
  _h.push('<div class="pp-name">' + pk(part.name || '—') + '</div>');
  _h.push('<div class="pp-sub">' + pk(modName || '') + (partIndex0 > 0 ? ' · деталь ' + partIndex0 + ' из ' + modParts0.length : '') + (displayCode2 ? ' · ' + (/^\d+$/.test(displayCode2) ? 'поз. ' : '') + pk(displayCode2) : '') + '</div>');
  _h.push('<div class="pp-dims"><div><b>' + (part.L || '—') + '</b><i>длина, мм</i></div><div><b>' + (part.W || '—') + '</b><i>ширина, мм</i></div><div><b>' + (part.T || '—') + '</b><i>толщина, мм</i></div></div>');
  _h.push(_partDrawing(part));
  _h.push('<div class="pp-rows">');
  _h.push('<div class="pp-row"><span>Материал</span><b>' + pk(part.material || '—') + '</b></div>');
  if (edgeTxt) _h.push('<div class="pp-row"><span>Кромка</span><b>' + edgeTxt + '</b></div>');
  var pcs = [];
  if ((part.holes || []).length) pcs.push('отверстий ' + part.holes.length);
  if ((part.pockets || []).length) pcs.push('пазов ' + part.pockets.length);
  if ((part.cuts || part.cutouts || []).length) pcs.push('вырезов ' + (part.cuts || part.cutouts).length);
  if (pcs.length) _h.push('<div class="pp-row"><span>Обработка</span><b>' + pcs.join(' · ') + '</b></div>');
  _h.push('</div>');
  if (part.notes) {
    // Заметка конструктора из Базиса (например, «кромить с двух сторон»): показываем как есть, текстом.
    _h.push('<div class="part-note"><div class="part-note-title">Заметка</div><div class="part-note-text">' + pk(String(part.notes)) + '</div></div>');
  }
  if (neighbors.length) {
    _h.push('<div class="pp-nbs">');
    _h.push('<div class="pp-nb-title">Соседи</div>');
    _h.push('<div class="pp-nb-list">');
    neighbors.forEach(function(nb) {
      _h.push('<span class="pp-nb" onclick="navigateToNeighbor(' + Number(nb.id) + ')">' + escapeHtml(nb.code || nb.name || '—') + '</span>');
    });
    _h.push('</div></div>');
  }
  _h.push('<div class="action-buttons">');
  var safeCodeAttr = JSON.stringify(displayCode || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  _h.push('<div class="action-btn" onclick="handleScan(' + safeCodeAttr + ')">Скан</div>');
  _h.push('<div class="action-btn" onclick="startSmoothZoom(' + part.id + ')">Фокус</div>');
  _h.push('<div class="action-btn" onclick="toggleVisibility(' + part.id + ')">' + (hiddenSet.has(part.id) ? 'Показать' : 'Скрыть') + '</div>');
  _h.push('</div>');
  _h.push('</div>');
  sheetEl.innerHTML = _h.join('');
  if (isMobileSheet()) {
    bottomSheet.setAttribute('data-state', 'collapsed');
    sheetCollapsed = true;
  } else {
    bottomSheet.removeAttribute('data-state');
    sheetCollapsed = false;
  }
}

// Вернуть всем деталям обычный вид; выбранная (если есть) остаётся подсвеченной.
function _refreshHighlight() {
  clearModuleHighlight();
  meshMap.forEach(function(mesh, id) {
    if (id === selectedId) { _setSelectedMaterial(mesh, true); _setEdgeHex(id, 0x00D4AA); }
    else if (mesh.material.emissiveIntensity) { _setNormalMaterial(mesh); _setEdgeHex(id, 0x000000); }
  });
}
function toggleVisibility(partId) {
  const visMesh = meshMap.get(partId);
  if (!visMesh) {
    return;
  }
  if (hiddenSet.has(partId)) {
    hiddenSet.delete(partId);
    visMesh.visible = true;
    _showEdgePart(partId);
  } else {
    hiddenSet.add(partId);
    visMesh.visible = false;
    _hideEdgePart(partId);
    if (selectedId === partId) {
      setSelectedId(null);
      _refreshHighlight(); // иначе деталь вернётся подсвеченной, будто она выбрана
      updateSheet(null);
      closeSheet();
    }
  }
  renderPartsList();
  invalidateVisibleCache();
  if (xrayActive) {
    applyXray();
  }
  saveProgress();
  setNeedsRender(true);
  showToast((hiddenSet.has(partId) ? "🙈" : "👁") + " Деталь " + (hiddenSet.has(partId) ? "скрыта" : "показана"));
}
function ensureCSGBuilt() {
  if (!_fastenersBuilt) { buildFasteners(fastenerData); _fastenersBuilt = true; }
  if (!_holesBuilt) { buildHoles(window._loadedHoles || []); _holesBuilt = true; }
  if (!_pocketsBuilt) { buildPockets(parts); _pocketsBuilt = true; }
}
function toggleCSGVisibility() {
  setCsgEnabled(!csgEnabled);
  if (csgEnabled) ensureCSGBuilt();
  detailMeshes.forEach(function(arr) {
    arr.forEach(function(obj) {
      obj.visible = csgEnabled;
      if (obj.material) {
        obj.material.transparent = !csgEnabled;
        obj.material.opacity = csgEnabled ? 1 : 0;
      }
    });
  });
  fastenerMeshes.forEach(function(fm) {
    fm.visible = csgEnabled;
    if (fm.material) {
      fm.material.transparent = !csgEnabled;
      fm.material.opacity = csgEnabled ? 1 : 0;
    }
  });
  holeMeshes.forEach(function(hm) {
    hm.visible = csgEnabled;
  });
  pocketMeshes.forEach(function(pm) {
    pm.visible = csgEnabled;
  });
  const btn = document.getElementById("csgBtn");
  btn.classList.toggle("active", csgEnabled);
  setNeedsRender(true);
  showToast(csgEnabled ? "Фурнитура показана" : "Фурнитура скрыта");
}
function showAllParts() {
  var wasPartial = !!isolatedModule || explodeActive;
  hiddenSet.clear();
  setIsolatedModule(null);
  setExplodeModuleKey(null);
  meshMap.forEach(m => {
    m.visible = true;
    m.material.transparent = true;
    m.material.opacity = 1;
    m.material.depthWrite = true;
    m.material.roughness = 0.78;
  });
  _resetAllEdges();
  _refreshHighlight();
  detailMeshes.forEach(arr => {
    arr.forEach(obj => { obj.visible = true; });
  });
  scene.traverse(function(obj) {
    if (obj.isMesh && obj.material) obj.material.needsUpdate = true;
  });
  invalidateVisibleCache();
  renderPartsList();
  if (xrayActive) { applyXray(); }
  if (explodeActive) {
    animateExplodeTo(0);
    setExplodeActive(false);
    document.getElementById("explodeBtn").classList.remove("active");
  }
  document.getElementById("isolationBar").style.display = "none";
  if (wasPartial) centerCamera("keep");
  showToast("Все детали показаны");

  setNeedsRender(true);
}

// === Module Isolation ===
function isolateModule(moduleKey) {
  if (!moduleMap.has(moduleKey)) return;
  clearModuleHighlight();
  setIsolatedModule(moduleKey);
  if (window.innerWidth < 1100) closeDrawer();
  var moduleParts = moduleMap.get(moduleKey);
  var moduleIds = new Set(moduleParts.map(p => p.id));
  meshMap.forEach((m, id) => {
    if (moduleIds.has(id)) {
      m.visible = true;
      m.material.transparent = true;
      m.material.opacity = 1;
      m.material.depthWrite = true;
      m.material.roughness = 0.78;
    } else {
      m.visible = false;
    }
  });
  meshMap.forEach((m, id) => {
    if (moduleIds.has(id)) {
      if (!hiddenSet.has(id)) _showEdgePart(id);
      _setEdgeHex(id, 0x000000);
    } else {
      _hideEdgePart(id);
    }
  });
  detailMeshes.forEach((arr, id) => {
    arr.forEach(obj => { obj.visible = moduleIds.has(id); });
  });
  scene.traverse(function(obj) {
    if (obj.isMesh && obj.material) obj.material.needsUpdate = true;
  });
  invalidateVisibleCache();
  // Show isolation bar
  var bar = document.getElementById("isolationBar");
  var firstPart = moduleParts[0];
  var displayName = (firstPart && firstPart.groupName) ? firstPart.groupName : getModuleName(moduleKey + "_00");
  if (xrayActive) applyXray();
  var modColor = getModuleColor(moduleKey + "_00");
  bar.querySelector(".isolation-name").textContent = displayName;
  bar.querySelector(".isolation-name").style.color = modColor;
  bar.querySelector(".isolation-count").textContent = moduleParts.length + " деталей";
  bar.style.display = "flex";
  centerCameraOnParts(moduleParts);
  renderPartsList();
  showToast("Показан только модуль " + displayName);

  setNeedsRender(true);
}
function exitIsolation() {
  setIsolatedModule(null);
  setExplodeModuleKey(null);
  meshMap.forEach((m, id) => {
    // Детали, скрытые кнопкой «глаз», остаются скрытыми (раньше появлялись снова).
    m.visible = !hiddenSet.has(id);
    m.material.transparent = true;
    m.material.opacity = 1;
    m.material.depthWrite = true;
    m.material.roughness = 0.78;
  });
  _resetAllEdges();
  hiddenSet.forEach(function(id) { _hideEdgePart(id); });
  if (selectedId !== null && meshMap.has(selectedId) && !hiddenSet.has(selectedId)) {
    _setSelectedMaterial(meshMap.get(selectedId), true);
    _setEdgeHex(selectedId, 0x00D4AA);
  }
  detailMeshes.forEach(arr => {
    arr.forEach(obj => { obj.visible = true; });
  });
  scene.traverse(function(obj) {
    if (obj.isMesh && obj.material) obj.material.needsUpdate = true;
  });
  invalidateVisibleCache();
  if (explodeActive) {
    animateExplodeTo(0);
    setExplodeActive(false);
    document.getElementById("explodeBtn").classList.remove("active");
  }
  document.getElementById("isolationBar").style.display = "none";
  if (xrayActive) applyXray();
  centerCamera('keep');
  renderPartsList();
  showToast("Показан весь проект");

  setNeedsRender(true);
}
function centerCameraOnParts(partsArr) {
  if (partsArr.length) flyToBox(boxOf(partsArr), { home: true });
}
function explodeIsolatedModule() {
  if (!isolatedModule) return;
  if (rulerMode) toggleRuler();
  setExplodeModuleKey(isolatedModule);
  setExplodeActive(true);
  document.getElementById("explodeBtn").classList.add("active");
  // Reset positions for non-module parts to original
  parts.forEach(function(p) {
    var pg = p.group || getModuleKey(p.code || "");
    if (pg !== explodeModuleKey) {
      var m = meshMap.get(p.id);
      var orig = originalPositions.get(p.id);
      if (m && orig) m.position.copy(orig);
    }
  });
  setExplodeProgress(0);
  animateExplodeTo(1);
  centerCamera('keep');
}
function applyXray() {
  meshMap.forEach((xrayMesh, xrayId) => {
    if (!xrayActive) {
      // Normal mode: opaque, depthWrite on
      xrayMesh.material.transparent = true;
      xrayMesh.material.opacity = 1;
      xrayMesh.material.depthWrite = true;
      xrayMesh.material.roughness = 0.78;
      return;
    }
    if (selectedId !== null && xrayId === selectedId) {
      // Selected part: fully visible
      xrayMesh.material.transparent = true;
      xrayMesh.material.opacity = 1;
      xrayMesh.material.depthWrite = true;
      xrayMesh.material.roughness = 0.78;
    } else {
      // Xray: see-through, no depth write
      xrayMesh.material.transparent = true;
      xrayMesh.material.opacity = 0.25;
      xrayMesh.material.depthWrite = false;
      xrayMesh.material.roughness = 0.92;
    }
  });
  scene.traverse(function(obj) {
    if (obj.isMesh && obj.material) obj.material.needsUpdate = true;
  });
  setNeedsRender(true);
}
function toggleXray() {
  setXrayActive(!xrayActive);
  document.getElementById("xrayBtn").classList.toggle("active", xrayActive);
  if (!xrayActive) {
    meshMap.forEach(m => {
      m.material.transparent = true;
      m.material.opacity = 1;
      m.material.depthWrite = true;
      m.material.roughness = 0.78;
    });
    scene.traverse(function(obj) {
      if (obj.isMesh && obj.material) obj.material.needsUpdate = true;
    });
    setNeedsRender(true); // без этого картинка обновлялась только после нажатия на пустое поле
  } else {
    applyXray();
  }
}
function toggleExplode() {
  _introToken++; // останавливаем анимацию сборки
  if (rulerMode) toggleRuler();
  setExplodeActive(!explodeActive);
  document.getElementById("explodeBtn").classList.toggle("active", explodeActive);
  if (!explodeActive) {
    setExplodeModuleKey(null);
    animateExplodeTo(0);
  } else {
    if (isolatedModule) { setExplodeModuleKey(isolatedModule); }
    else { setExplodeModuleKey(null); }
    animateExplodeTo(1);
  }
  centerCamera('keep');
}
function animateExplodeTo(target, duration, easeOut) {
  const startVal = explodeProgress;
  const startTime = performance.now();
  duration = duration || 600;
  function step(now) {
    const progress = Math.min((now - startTime) / duration, 1);
    const eased = easeOut ? 1 - Math.pow(1 - progress, 4)
      : progress < 0.5 ? progress * 2 * progress : 1 - Math.pow(progress * -2 + 2, 2) / 2;
    setExplodeProgress(startVal + (target - startVal) * eased);
    applyExplode();
    setNeedsRender(true);
    if (progress < 1) {
      requestAnimationFrame(step);
    }
  }
  requestAnimationFrame(step);
}
function applyExplode() {
  if (!originalPositions.size) return;
  _tmpCenter.set(0, 0, 0);
  var count = 0;
  var targetParts;
  if (explodeModuleKey && moduleMap.has(explodeModuleKey)) {
    targetParts = moduleMap.get(explodeModuleKey);
    targetParts.forEach(p => {
      var pos = originalPositions.get(p.id);
      if (pos) { _tmpCenter.add(pos); count++; }
    });
  } else {
    targetParts = parts;
    originalPositions.forEach(origCenter => {
      _tmpCenter.add(origCenter);
      count++;
    });
  }
  if (count > 0) _tmpCenter.divideScalar(count);
  targetParts.forEach(part => {
    const explodeMesh = meshMap.get(part.id);
    const origPos = originalPositions.get(part.id);
    if (!explodeMesh || !origPos) return;
    _tmpDir.subVectors(origPos, _tmpCenter);
    const dist = _tmpDir.length();
    if (dist > 0.001) _tmpDir.normalize();
    const offset = explodeProgress * dist * EXPLODE_K;
    _tmpNewPos.copy(origPos).addScaledVector(_tmpDir, offset);
    explodeMesh.position.copy(_tmpNewPos);
    // Detail meshes are children of panel mesh — they move automatically
  });
  _syncAllEdgeOffsets(); // outlines are baked in world space: move them with their parts

  setNeedsRender(true);
}
// Assembly mode handled by src/assembly.js
// updateSummary handled by src/ui.js
// updateStats handled by src/ui.js
// renderPartsList, renderPartsListDeferred handled by src/ui.js
// _doRenderPartsList, createPartItem handled by src/ui.js
function showStats() {
  if (parts.length === 0) {
    showToast("📁 Сначала загрузите проект");
    return;
  }
  var totalMass = massKg(parts);
  var mats = materialSummary(parts);
  var furn = fastenerSummary(fastenerData);
  var grooves = grooveSummary(parts);
  var holes = holeSummary(window._loadedHoles || []);
  function tile(value, label, color) {
    return '<div class="stat-tile"><div class="stat-tile-num" style="color:' + color + '">' + value + '</div><div class="stat-tile-label">' + label + '</div></div>';
  }
  function head(title, total, color) {
    return '<div class="stat-head" style="color:' + color + '"><span>' + title + '</span><span>' + total + '</span></div>';
  }
  function row(name, value, color) {
    return '<div class="stat-row"><span>' + escapeHtml(name) + '</span><span style="color:' + color + '">' + value + '</span></div>';
  }
  var m = function(mm) { return (mm / 1000).toFixed(2) + ' м'; };
  var html = '<div class="stat-tiles">' +
    tile(parts.length, 'деталей', 'var(--accent)') +
    tile(moduleMap.size, 'модулей', 'var(--accent)') +
    tile(scannedSet.size, 'собрано', 'var(--success)') +
    tile('≈' + totalMass.toFixed(1), 'кг масса', 'var(--warning)') +
    '</div>';
  html += head('Материалы', mats.reduce(function(s, x) { return s + x.area; }, 0).toFixed(2) + ' м²', 'var(--accent)');
  mats.forEach(function(x) { html += row(x.name, x.count + ' шт · ' + x.area.toFixed(2) + ' м²', 'var(--accent)'); });
  html += head('Фурнитура', furn.total + ' шт', '#ff9800');
  if (furn.list.length) furn.list.forEach(function(x) { html += row(x.name, x.count + ' шт', '#ff9800'); });
  else html += '<div class="stat-empty">В файле нет фурнитуры</div>';
  html += head('Пазы', grooves.count ? grooves.count + ' шт · ' + m(grooves.totalLen) : '0', '#F5B800');
  if (grooves.list.length) grooves.list.forEach(function(x) { html += row(x.name, x.count + ' шт · ' + m(x.len), '#F5B800'); });
  else html += '<div class="stat-empty">Пазов нет</div>';
  if (grooves.cups.length) {
    html += head('Выборки', grooves.cupCount + ' шт', '#F5B800');
    grooves.cups.forEach(function(x) { html += row(x.name, x.count + ' шт', '#F5B800'); });
  }
  if (holes.total) {
    html += head('Отверстия (Ø × глубина, мм)', holes.total + ' шт', 'var(--text-secondary)');
    holes.list.forEach(function(x) { html += row(x.name, x.count + ' шт', 'var(--text-secondary)'); });
  }
  document.getElementById("statsContent").innerHTML = html;
  document.getElementById("statsModal").classList.remove("hidden");
}
function printSpecification() {
  if (document.body.classList.contains("crew-mode")) return;
  if (parts.length === 0) {
    showToast("📁 Сначала загрузите проект");
    return;
  }
  let printHtml = "<html><head><title>Спецификация</title><style>body{font-family:sans-serif;padding:20px}table{width:100%;border-collapse:collapse;font-size:11px}th,td{border:1px solid #ccc;padding:4px 6px;text-align:left}th{background:#f0f0f0;font-weight:700}.mod{background:#e8e8ff;font-weight:700}</style></head><body>";
  printHtml += "<h2>Спецификация — " + escapeHtml(document.getElementById("projectTitle").textContent) + "</h2>";
  printHtml += "<p>Всего деталей: " + parts.length + " | Собрано: " + scannedSet.size + "</p>";
  printHtml += "<table><tr><th>#</th><th>Обозначение</th><th>Позиция</th><th>Наименование</th><th>Материал</th><th>Размеры (мм)</th><th>Статус</th></tr>";
  let lastModule = "";
  parts.forEach((part, idx) => {
    const partCode = idMode === "position" ? part.position || part.code || "" : part.code || "";
    const modKey = getModuleKey(partCode);
    if (modKey !== lastModule) {
      lastModule = modKey;
      printHtml += "<tr><td colspan=\"7\" class=\"mod\">" + escapeHtml(getModuleName(modKey === "HARDWARE" ? "D-000" : modKey + "_0")) + "</td></tr>";
    }
    const statusIcon = scannedSet.has(part.id) ? "✓" : "—";
    const dims = part.gab ? part.gab.w + "×" + part.gab.h + "×" + part.gab.d : (part.L || "—") + "×" + (part.W || "—") + "×" + (part.T || "—");
    printHtml += "<tr><td>" + (idx + 1) + "</td><td>" + escapeHtml(part.code || "") + "</td><td>" + escapeHtml(part.position || "") + "</td><td>" + escapeHtml(part.name || "") + "</td><td>" + escapeHtml(part.material || "") + "</td><td>" + dims + "</td><td>" + statusIcon + "</td></tr>";
  });
  printHtml += "</table>";
  if (fastenerData.length) {
    // одинаковая фурнитура одной строкой с количеством (как «Мини смета» в Базисе)
    const furn = fastenerSummary(fastenerData);
    printHtml += "<h3 style=\"margin-top:20px\">Фурнитура, всего " + furn.total + " шт.</h3>";
    printHtml += "<table><tr><th>#</th><th>Наименование</th><th>Тип</th><th>Артикул</th><th>Кол-во, шт.</th></tr>";
    furn.list.forEach((f, idx) => {
      printHtml += "<tr><td>" + (idx + 1) + "</td><td>" + escapeHtml(f.name) + "</td><td>" + escapeHtml(f.type) + "</td><td>" + escapeHtml(f.articles.join(", ") || "—") + "</td><td><b>" + f.count + "</b></td></tr>";
    });
    printHtml += "</table>";
  }
  printHtml += "</body></html>";
  // Печать через скрытую рамку: всплывающие окна блокируются, а в приложении их нет вовсе.
  // В окне печати можно выбрать «Сохранить как PDF» и отправить файл.
  var old = document.getElementById("printFrame");
  if (old) old.remove();
  var frame = document.createElement("iframe");
  frame.id = "printFrame";
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
  document.body.appendChild(frame);
  var doc = frame.contentWindow.document;
  doc.open();
  doc.write(printHtml);
  doc.close();
  setTimeout(function() {
    try { frame.contentWindow.focus(); frame.contentWindow.print(); }
    catch (e) { showToast("❌ Печать недоступна на этом устройстве"); }
  }, 250);
}
// QR scanner handled by src/qr.js
function scanToast(found) {
  var name = found.part.name || found.part.code || "Деталь";
  if (found.allDone) return name + ": все " + found.copies + " шт. уже отмечены";
  return name + " — отмечено" + (found.copies > 1 ? " (" + found.copiesDone + " из " + found.copies + ") — подсвечены все " + found.copies : "");
}
// Вспышка при скане: изумрудное кольцо по краям экрана, плашка «найдено», лёгкая вибрация.
function scanPulse(ok, title, sub) {
  var el = document.getElementById("scanPulse");
  if (!el) {
    el = document.createElement("div");
    el.id = "scanPulse";
    el.setAttribute("aria-hidden", "true");
    el.innerHTML = '<div class="sp-edge"></div><div class="sp-pill"><i></i><div><b></b><span></span></div></div>';
    document.body.appendChild(el);
  }
  el.classList.remove("show", "bad");
  void el.offsetWidth; // перезапуск анимации
  el.classList.toggle("bad", !ok);
  el.querySelector("i").textContent = ok ? "✓" : "✕";
  el.querySelector("b").textContent = title || "";
  el.querySelector("span").textContent = sub || "";
  el.classList.add("show");
  clearTimeout(el._t);
  el._t = setTimeout(function() { el.classList.remove("show"); }, 1700);
  try { if (navigator.vibrate) navigator.vibrate(ok ? 25 : [40, 40, 40]); } catch (e) {}
  var sv = document.querySelector(".stat-value");
  if (ok && sv) { sv.classList.remove("bump"); void sv.offsetWidth; sv.classList.add("bump"); }
}
function handleScan(scanData) {
  var found = findPartByScan(parts, scannedSet, scanData, idMode);
  if (!found) {
    scanPulse(false, "Деталь не найдена", String(scanData).slice(0, 40));
    showToast("❌ Деталь не найдена: «" + String(scanData).slice(0, 40) + "»");
    return;
  }
  var foundPart = found.part;
  scannedSet.add(foundPart.id);
  updateStats();
  selectCopies(found);
  scanPulse(true, (foundPart.code || foundPart.position || "Деталь") + " найдено", (foundPart.name || "") + "  ·  " + scannedSet.size + " / " + parts.length);
  showToast(scanToast(found));
  saveProgress();
  renderPartsList();
}
// Прогресс хранится отдельно у каждого проекта (src/projects.js).
var currentProjectId = null;
var _saveProgressTimer = null;
function saveProgress() {
  clearTimeout(_saveProgressTimer);
  _saveProgressTimer = setTimeout(flushProgress, 500);
}
// Записать отметки сразу: телефон закрыли или открывают другой проект.
function flushProgress() {
  if (!_saveProgressTimer) return;
  clearTimeout(_saveProgressTimer);
  _saveProgressTimer = null;
  saveProjectProgress(currentProjectId, Array.from(scannedSet), Array.from(hiddenSet)).then(renderProjects);
}
window.addEventListener("pagehide", flushProgress);
document.addEventListener("visibilitychange", function() { if (document.visibilityState === "hidden") flushProgress(); });
function loadProgress(id, title) {
  scannedSet.clear();
  hiddenSet.clear();
  return loadProjectProgress(id, title).then(function(saved) {
    var known = new Set(parts.map(function(p) { return p.id; }));
    saved.scanned.forEach(function(pid) { if (known.has(pid)) scannedSet.add(pid); });
    saved.hidden.forEach(function(pid) { if (known.has(pid)) hiddenSet.add(pid); });
    hiddenSet.forEach(function(pid) { var m = meshMap.get(pid); if (m) { m.visible = false; _hideEdgePart(pid); } });
    invalidateVisibleCache();
    setNeedsRender(true);
  }).catch(function() {});
}
function resetProgress() {
  askConfirm("Снять отметки «собрано» со всех деталей этого проекта? Скрытые детали снова появятся.", { ok: "Снять отметки", danger: true }).then(function(ok) {
  if (ok) {
    scannedSet.clear();
    hiddenSet.clear();
    meshMap.forEach(m => m.visible = true);
    _resetAllEdges();
    invalidateVisibleCache();
    setSelectedId(null);
    _refreshHighlight();
    updateSheet(null);
    closeSheet();
    updateStats();
    renderPartsList();
    resetAssemblyPlace();
    saveProjectProgress(currentProjectId, [], []).then(renderProjects);
    showToast("Отметки сняты");
  }
  });
}
// UI functions handled by src/ui.js

// === Checklist (ОТК / проверка сборки) ===
var _checklistOpen = false;
function openChecklist() {
  if (parts.length === 0) { showToast("📁 Сначала загрузите проект"); return; }
  closeDrawer();
  _checklistOpen = true;
  document.getElementById("checklistPanel").style.display = "flex";
  renderChecklist();
}
function closeChecklist() {
  _checklistOpen = false;
  document.getElementById("checklistPanel").style.display = "none";
}
function renderChecklist() {
  var body = document.getElementById("checklistBody");
  if (!body || parts.length === 0) return;
  var total = parts.length;
  var scanned = scannedSet.size;
  document.getElementById("checklistScanned").textContent = scanned;
  document.getElementById("checklistTotal").textContent = total;
  document.getElementById("checklistBarFill").style.width = (total > 0 ? Math.round(scanned / total * 100) : 0) + "%";
  document.getElementById("checklistDone").style.display = (scanned >= total && total > 0) ? "block" : "none";
  var left = total - scanned;
  var leftBtn = document.getElementById("checklistLeftBtn");
  if (left <= 0) _clOnlyLeft = false;
  leftBtn.disabled = left <= 0;
  leftBtn.setAttribute("aria-pressed", String(_clOnlyLeft));
  leftBtn.textContent = _clOnlyLeft ? "Показать все" : "Только оставшиеся: " + left;
  var openAll = _clOnlyLeft && left <= 30; // осталось немного — сразу показываем строки, без открывания модулей
  var frag = document.createDocumentFragment();
  function addRow(part, target) {
    if (_clOnlyLeft && scannedSet.has(part.id)) return;
    var displayCode = idMode === "position" ? part.position || part.code || "—" : part.code || "—";
    var isChecked = scannedSet.has(part.id);
    var row = document.createElement("div");
    row.className = "checklist-row" + (isChecked ? " checked" : "") + (isChecked && part.id === _clJustChecked ? " just-checked" : "");
    row.innerHTML = '<button type="button" class="cl-status" aria-pressed="' + isChecked + '" aria-label="' + (isChecked ? 'Снять отметку' : 'Отметить вручную') + '">' + (isChecked ? "✓" : "") + '</button>' +
      '<div class="cl-code">' + escapeHtml(displayCode) + '</div>' +
      '<div class="cl-name">' + escapeHtml(part.name || "—") + '</div>';
    // Галочка — отметить/снять вручную (деталь нашли без QR); остальная строка — показать деталь.
    row.querySelector(".cl-status").addEventListener("click", function(e) {
      e.stopPropagation();
      toggleScannedManually(part.id);
    });
    row.addEventListener("click", function() { selectPart(part.id); startSmoothZoom(part.id); });
    target.appendChild(row);
  }
  if (moduleMap.size === 0) buildModuleMap();
  if (moduleMap.size <= 1) {
    parts.forEach(function(part) { addRow(part, frag); });
  } else {
    // По модулям: у каждого свой счётчик, модуль открывается по нажатию.
    moduleMap.forEach(function(list, name) {
      var done = 0;
      list.forEach(function(p) { if (scannedSet.has(p.id)) done++; });
      var full = done >= list.length;
      if (_clOnlyLeft && full) return;
      var open = openAll || _clOpenModules.has(name);
      var group = document.createElement("div");
      group.className = "cl-group" + (open ? " open" : "") + (full ? " full" : "");
      var head = document.createElement("button");
      head.type = "button";
      head.className = "cl-group-head";
      head.setAttribute("aria-expanded", open);
      head.innerHTML = slabStack(done, list.length) +
        '<span class="cl-group-name">' + escapeHtml(name) + '</span>' +
        '<span class="cl-group-count">' + (full ? "готов" : "<b>" + done + "</b> из " + list.length) + '</span><span class="cl-group-arrow" aria-hidden="true"></span>' +
        '<span class="cl-group-bar"><i style="width:' + Math.round(done / list.length * 100) + '%"></i></span>';
      head.addEventListener("click", function() {
        if (_clOpenModules.has(name)) _clOpenModules.delete(name); else { _clOpenModules.add(name); _clJustOpened = name; }
        renderChecklist();
      });
      group.appendChild(head);
      if (open) {
        var rows = document.createElement("div");
        rows.className = "cl-group-rows" + (_clJustOpened === name ? " appear" : "");
        list.forEach(function(part) { addRow(part, rows); });
        group.appendChild(rows);
      }
      frag.appendChild(group);
    });
  }
  var scrollTop = body.scrollTop;
  body.innerHTML = "";
  body.appendChild(frag);
  body.scrollTop = scrollTop;
  _clJustChecked = null;
  _clJustOpened = null;
}
var _clJustChecked = null, _clJustOpened = null;
var _clOnlyLeft = false; // показывать только неотмеченные детали
document.getElementById("checklistLeftBtn").addEventListener("click", function() {
  _clOnlyLeft = !_clOnlyLeft;
  renderChecklist();
  document.getElementById("checklistBody").scrollTop = 0;
});
// Модули, открытые в чеклисте (остальные свёрнуты).
var _clOpenModules = new Set();
function openChecklistModuleOf(partId) {
  moduleMap.forEach(function(list, name) {
    if (list.some(function(p) { return p.id === partId; })) _clOpenModules.add(name);
  });
}
function toggleScannedManually(partId) {
  if (scannedSet.has(partId)) scannedSet.delete(partId);
  else { scannedSet.add(partId); afterChecked(partId); }
  updateStats();
  saveProgress();
  renderChecklist();
  renderPartsList();
  setNeedsRender(true);
}
// Отметка из пошаговой сборки. true — если что-то изменилось.
function markFromAssembly(id, on) {
  if (document.body.classList.contains("view-only") || scannedSet.has(id) === on) return false;
  if (on) scannedSet.add(id); else scannedSet.delete(id);
  updateStats();
  saveProgress();
  if (_checklistOpen) renderChecklist();
  if (on && scannedSet.size >= parts.length) { celebrate(true); showToast("Все детали собраны"); }
  return true;
}
function handleChecklistScan(scanData) {
  var found = findPartByScan(parts, scannedSet, scanData, idMode);
  var foundPart = found ? found.part : null;
  if (!foundPart) {
    showChecklistFlash(null, true, scanData);
    return;
  }
  var wasChecked = scannedSet.has(foundPart.id);
  scannedSet.add(foundPart.id);
  if (!wasChecked) afterChecked(foundPart.id);
  openChecklistModuleOf(foundPart.id);
  updateStats();
  saveProgress();
  selectCopies(found);
  showChecklistFlash(foundPart, false, found);
  if (_checklistOpen) renderChecklist();
}
function showChecklistFlash(part, isError, extra) {
  var flash = document.getElementById("checklistFlash");
  var icon = flash.querySelector(".flash-icon");
  var name = document.getElementById("flashName");
  var sub = document.getElementById("flashSub");
  flash.classList.toggle("error", isError);
  if (isError) {
    icon.textContent = "✕";
    name.textContent = "Деталь не найдена";
    sub.textContent = extra ? "«" + String(extra).slice(0, 40) + "»" : "";
  } else {
    icon.textContent = "✓";
    name.textContent = part.name || part.code || "Деталь";
    sub.textContent = (part.code || "") + (extra && extra.copies > 1 ? "  •  " + extra.copiesDone + " из " + extra.copies + " шт." : "") + "  •  " + scannedSet.size + " / " + parts.length;
    if (extra && extra.allDone) name.textContent = (part.name || part.code || "Деталь") + " — уже все";
  }
  flash.style.display = "flex";
  clearTimeout(flash._timer);
  flash._timer = setTimeout(function() { flash.style.display = "none"; }, 800);
}
function resetChecklist() {
  askConfirm("Снять отметки «собрано» со всех деталей этого проекта?", { ok: "Снять отметки", danger: true }).then(function(ok) {
  if (!ok) return;
  scannedSet.clear();
  hiddenSet.clear();
  meshMap.forEach(function(m) { m.visible = true; });
  _resetAllEdges();
  setSelectedId(null);
  updateSheet(null);
  closeSheet();
  updateStats();
  renderChecklist();
  renderPartsList();
  resetAssemblyPlace();
  saveProjectProgress(currentProjectId, [], []).then(renderProjects);
  showToast("🔄 Чеклист сброшен");
  });
}
// Open checklist scanner (reuses QR scanner with checklist callback)
function openChecklistScanner() {
  // Temporarily swap the QR scan callback
  var origScan = window._checklistScanActive;
  window._checklistScanActive = true;
  openScanner();
  // The QR scanner will call handleScan normally, but we intercept in the scanner close
}

// Event wiring handled by src/events.js
initEvents({
  toggleTheme, toggleVisibility, showAllParts, toggleXray, toggleExplode,
  toggleCSGVisibility, toggleDims, toggleRuler, resetProgress, showStats, printSpecification,
  selectPart, buildModuleMap, centerCamera, handleFileLoad: function(file) {
    if (document.body.classList.contains("crew-mode")) return; // сборщик по ссылке: только присланный проект
    if (isSkpName(file.name)) {
      // SketchUp: только панели корпуса и только для просмотра (кодов деталей в файле нет)
      showToast("Читаю файл SketchUp…");
      var skpTitle = file.name.replace(/\.skp$/i, "");
      file.arrayBuffer().then(function(buf) { return parseSkpProject(buf, { title: skpTitle }); }).then(function(res) {
        var text = JSON.stringify(res);
        openProjectText(text, skpTitle, projectId(file.name, text));
      }).catch(function(err) {
        showToast("❌ " + (err && err.message ? err.message : "Не удалось прочитать файл SketchUp"));
      });
      return;
    }
    if (isB3DName(file.name)) {
      // Файл Базиса читаем сами, без скрипта экспорта: превращаем в тот же JSON и открываем как обычно.
      showToast("Читаю файл Базиса…");
      file.arrayBuffer().then(function(buf) { return parseB3D(buf); }).then(function(res) {
        var text = JSON.stringify(res);
        var title = file.name.replace(/\.b3d$/i, "");
        openProjectText(text, title, projectId(file.name, text));
      }).catch(function(err) {
        showToast("❌ " + (err && err.message ? err.message : "Не удалось прочитать файл Базиса"));
      });
      return;
    }
    if (!file.name.toLowerCase().endsWith('.json')) {
      showToast("❌ Поддерживаются файлы .json, .b3d (Базис) и .skp (SketchUp)");
      return;
    }
    var reader = new FileReader();
    reader.onload = function(ev) {
      var text = String(ev.target.result).replace(/^\uFEFF/, "");
      var title = file.name.replace(/\.json$/i, "");
      openProjectText(text, title, projectId(file.name, text));
    };
    reader.onerror = function() { showToast("❌ Не удалось прочитать файл"); };
    reader.readAsText(file, "UTF-8");
  }
});

document.addEventListener("click", function(e) {
  if (!e.target.closest || !e.target.closest("#shareBtn")) return;
  var c = window.__shareCtx;
  if (!c) { showToast("Сначала откройте проект"); return; }
  openShare({ db: db, auth: auth, getText: function() { return c.text; }, title: c.title, projectKey: c.key, toast: showToast });
});

// Мини-админ: ссылка на этот проект для сборщиков
document.getElementById("crewBtn").addEventListener("click", function() {
  var c = window.__shareCtx;
  openCrewAdmin({ db: db, uid: auth.currentUser.uid, seats: getCrewSeats(), toast: showToast, project: c ? { text: c.text, title: c.title, key: c.key } : null });
});
// Сборщик открыл проект по ссылке: ждём, пока поднимется 3D
window.openCrewProject = function(text, title, id) {
  (function go() { if (_3dInitialized) openProjectText(text, title, id); else setTimeout(go, 50); })();
};

// Открыть проект из текста JSON (из файла или из «Моих проектов») и запомнить его в «Моих проектах».
function openProjectText(text, title, id) {
  document.getElementById("loadingOverlay").classList.add("show");
  var loadText = document.querySelector("#loadingOverlay .load-text");
  var progressFill = document.getElementById("loadProgressFill");
  if (loadText) loadText.textContent = "Загрузка...";
  if (progressFill) { progressFill.classList.remove("indeterminate"); progressFill.style.width = "0%"; }
  function hideOverlay() {
    if (progressFill) progressFill.classList.add("indeterminate");
    document.getElementById("loadingOverlay").classList.remove("show");
  }
  // Safety timeout — force-hide overlay if something hangs
  var _loadSafetyTimer = setTimeout(function() {
    hideOverlay();
    showToast("❌ Превышено время загрузки");
  }, 15000);
  var data, loadedParts;
  try {
    data = JSON.parse(text);
    loadedParts = data.parts || data;
  } catch (err) {
    clearTimeout(_loadSafetyTimer);
    hideOverlay();
    showToast("❌ Ошибка файла: " + err.message);
    return;
  }
  if (!Array.isArray(loadedParts) || loadedParts.length === 0) {
    clearTimeout(_loadSafetyTimer);
    showToast("❌ Неверный формат файла — деталей нет");
    hideOverlay();
    return;
  }
  // Прежний проект закрываем начисто: дописываем его отметки и выходим из сборки.
  flushProgress();
  if (assemblyMode) toggleAssembly();
  if (isolatedModule) exitIsolation();
  if (rulerMode) toggleRuler();
  // Проект из SketchUp — только просмотр: без скана, прогресса и чеклиста
  document.body.classList.toggle("view-only", !!data.viewOnly);
  if (String(id).indexOf("crew_") !== 0) window.__shareCtx = { text: text, title: title || data.projectName || "Проект", key: id };
  setParts(loadedParts);
  setFastenerData(data.fasteners || []);
  setDimsData(data.dims || []);
  window._loadedHoles = data.holes || [];
  parts.forEach(function(p, i) { if (p.id === undefined) p.id = i; });
  if (loadText) loadText.textContent = "Подготовка данных...";
  if (progressFill) progressFill.style.width = "10%";
  autoLayout(parts);
  if (loadText) loadText.textContent = "Построение 3D (" + parts.length + " деталей)...";
  if (progressFill) progressFill.style.width = "20%";
  currentProjectId = id;
  setTimeout(function() {
    buildSceneAsync().then(function() {
      setSelectedId(null);
      var titleEl = document.getElementById("projectTitle");
      titleEl.textContent = title;
      titleEl.classList.toggle("long", String(title || "").length > 14); // длинное имя: мельче, в две строки
      return saveProject(id, title, text, parts.length).then(function() { return loadProgress(id, title); });
    }).then(function() {
      centerCamera('jump');
      closeDrawer();
      updateStats();
      renderPartsList();
      renderProjects();
      playAssembleIntro();
      if (progressFill) progressFill.style.width = "100%";
      showToast("✅ Загружено " + parts.length + " деталей" + (scannedSet.size ? " · собрано " + scannedSet.size : ""));
      if (dimsData.length) showToast("📐 " + dimsData.length + " размеров из БАЗИС");
    }).catch(function(buildErr) {
      showToast("❌ Ошибка 3D: " + buildErr.message);
      if (loadText) {
        loadText.innerHTML = '<div class="error-container"><div class="error-message">Ошибка построения 3D</div><div class="error-detail">' + escapeHtml(buildErr.message) + '</div><button class="retry-btn" onclick="this.closest(\'#loadingOverlay\').classList.remove(\'show\')">🔄 Попробовать снова</button></div>';
      }
    }).finally(function() {
      clearTimeout(_loadSafetyTimer);
      hideOverlay();
    });
  }, 30);
}

// Эффект при открытии проекта: детали слетаются из разлёта на свои места.
function reducedMotion() {
  try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) { return false; }
}
var _introToken = 0;
function playAssembleIntro() {
  if (explodeActive || reducedMotion() || !originalPositions.size) return;
  // на слабых телефонах и в больших проектах сборку не показываем: она только нагружает
  if (deviceQuality === 'low' || (deviceQuality !== 'high' && parts.length > 250)) return;
  setExplodeModuleKey(null);
  setExplodeProgress(0);
  var token = ++_introToken;
  var center = new THREE.Vector3(), n = 0;
  originalPositions.forEach(function(p) { center.add(p); n++; });
  if (!n) return;
  center.divideScalar(n);
  var minY = Infinity, maxY = -Infinity;
  originalPositions.forEach(function(p) { if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y; });
  var span = Math.max(maxY - minY, 0.0001);
  var items = [];
  parts.forEach(function(part) {
    var mesh = meshMap.get(part.id), orig = originalPositions.get(part.id);
    if (!mesh || !orig) return;
    var dir = new THREE.Vector3().subVectors(orig, center), dist = dir.length();
    if (dist > 0.001) dir.normalize();
    // волна снизу вверх: нижние детали собираются первыми
    items.push({ mesh: mesh, orig: orig, off: dir.multiplyScalar(dist * 0.9 + 0.05), delay: ((orig.y - minY) / span) * 800 + Math.random() * 120 });
  });
  var DUR = 1000, start = performance.now() + 150;
  items.forEach(function(it) { it.mesh.position.copy(it.orig).add(it.off); it.mesh.material.emissive.setHex(0x00D4AA); it.mesh.material.emissiveIntensity = 0.5; });
  _syncAllEdgeOffsets();
  setNeedsRender(true);
  function frame(now) {
    if (token !== _introToken) return; // открыли другой проект или запустили взрыв
    var alive = false;
    items.forEach(function(it) {
      var t = Math.min(Math.max((now - start - it.delay) / DUR, 0), 1);
      var e = 1 - Math.pow(1 - t, 4);
      it.mesh.position.set(it.orig.x + it.off.x * (1 - e), it.orig.y + it.off.y * (1 - e), it.orig.z + it.off.z * (1 - e));
      // изумрудное свечение гаснет, когда деталь встала на место
      it.mesh.material.emissiveIntensity = 0.5 * (1 - e) * (1 - e);
      if (t < 1) alive = true;
    });
    _syncAllEdgeOffsets();
    setNeedsRender(true);
    if (alive) requestAnimationFrame(frame);
    else items.forEach(function(it) { it.mesh.position.copy(it.orig); it.mesh.material.emissive.setHex(0); it.mesh.material.emissiveIntensity = 0; _syncAllEdgeOffsets(); setNeedsRender(true); });
  }
  requestAnimationFrame(frame);
}

// Праздник: короткий салют, когда модуль или весь проект проверен.
function celebrate(big) {
  if (reducedMotion()) return;
  var cv = document.createElement("canvas");
  cv.className = "confetti-canvas";
  var dpr = Math.min(window.devicePixelRatio || 1, 2);
  var w = window.innerWidth, h = window.innerHeight;
  cv.width = w * dpr; cv.height = h * dpr;
  document.body.appendChild(cv);
  var g = cv.getContext("2d");
  g.scale(dpr, dpr);
  var colors = ["#00D4AA", "#3dffd0", "#F5C542", "#ffffff", "#4ade80"];
  var n = big ? 140 : 60, bits = [];
  for (var i = 0; i < n; i++) {
    var a = -Math.PI / 2 + (Math.random() - 0.5) * (big ? 2.2 : 1.4);
    var v = (big ? 9 : 7) + Math.random() * 6;
    bits.push({ x: w / 2, y: h * 0.62, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
      r: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.4,
      s: 5 + Math.random() * 6, c: colors[i % colors.length], round: Math.random() < 0.3 });
  }
  var start = performance.now(), life = big ? 2200 : 1500;
  function frame(now) {
    var t = now - start;
    g.clearRect(0, 0, w, h);
    g.globalAlpha = Math.max(0, 1 - t / life);
    bits.forEach(function(b) {
      b.vy += 0.28; b.vx *= 0.985; b.x += b.vx; b.y += b.vy; b.r += b.vr;
      g.save(); g.translate(b.x, b.y); g.rotate(b.r); g.fillStyle = b.c;
      if (b.round) { g.beginPath(); g.arc(0, 0, b.s / 2.4, 0, 7); g.fill(); }
      else g.fillRect(-b.s / 2, -b.s / 4, b.s, b.s / 2);
      g.restore();
    });
    if (t < life) requestAnimationFrame(frame); else cv.remove();
  }
  requestAnimationFrame(frame);
}
// Сколько проверено в модуле детали (для салюта на последней детали модуля).
function moduleDoneOf(partId) {
  var res = null;
  moduleMap.forEach(function(list, name) {
    if (res || !list.some(function(p) { return p.id === partId; })) return;
    var done = 0;
    list.forEach(function(p) { if (scannedSet.has(p.id)) done++; });
    res = { name: name, done: done, total: list.length };
  });
  return res;
}
function afterChecked(partId) {
  _clJustChecked = partId;
  if (navigator.vibrate) { try { navigator.vibrate(18); } catch (e) {} }
  if (scannedSet.size >= parts.length && parts.length) { celebrate(true); showToast("🎉 Все детали проверены!"); return; }
  var m = moduleMap.size > 1 ? moduleDoneOf(partId) : null;
  if (m && m.done >= m.total) { celebrate(false); showToast("✓ Модуль " + m.name + " проверен"); }
}

// === Мои проекты (список в меню) ===
function formatWhen(ts) {
  if (!ts) return "";
  var d = new Date(ts);
  var today = new Date();
  var sameDay = d.toDateString() === today.toDateString();
  return sameDay ? "сегодня " + d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })
                 : d.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" });
}
function renderProjects() {
  var box = document.getElementById("projectsList");
  if (!box) return Promise.resolve();
  return listProjects().then(function(list) {
    var wrap = document.getElementById("projectsBlock");
    if (wrap) wrap.style.display = list.length ? "" : "none";
    var emptyProjects = document.getElementById("emptyProjectsBtn");
    if (emptyProjects) emptyProjects.hidden = !list.length;
    box.textContent = "";
    list.forEach(function(p) {
      var done = (p.scanned || []).length;
      var total = p.partsCount || 0;
      var pct = total ? Math.min(100, Math.round(done / total * 100)) : 0;
      var row = document.createElement("div");
      row.className = "project-row" + (p.id === currentProjectId ? " current" : "");
      var open = document.createElement("button");
      open.type = "button";
      open.className = "project-open";
      open.innerHTML = '<span class="project-name"></span><span class="project-meta"></span>' +
        '<span class="project-bar"><i style="width:' + pct + '%"></i></span>';
      open.querySelector(".project-name").textContent = p.title || "Проект";
      open.querySelector(".project-meta").textContent = "собрано " + done + " из " + total + " · " + formatWhen(p.openedAt);
      open.addEventListener("click", function() { openSavedProject(p.id); });
      var del = document.createElement("button");
      del.type = "button";
      del.className = "project-del";
      del.setAttribute("aria-label", "Удалить проект из списка");
      del.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>';
      del.addEventListener("click", function() {
        askConfirm("Удалить «" + (p.title || "проект") + "» из списка? Прогресс сборки этого проекта тоже удалится.", { ok: "Удалить", danger: true })
          .then(function(ok) {
            if (!ok) return;
            resetAssemblyPlace(p.id);
            if (p.id === currentProjectId) currentProjectId = null;
            deleteProject(p.id).then(renderProjects);
          });
      });
      row.appendChild(open);
      row.appendChild(del);
      box.appendChild(row);
    });
  });
}
function openSavedProject(id) {
  if (id === currentProjectId && parts.length) { closeDrawer(); return; }
  getProjectText(id).then(function(text) {
    if (!text) { showToast("❌ Проект не найден, загрузите файл заново"); renderProjects(); return; }
    listProjects().then(function(list) {
      var meta = list.find(function(p) { return p.id === id; });
      openProjectText(text, (meta && meta.title) || "Проект", id);
    });
  });
}
window._openLastProject = function() {
  if (document.body.classList.contains("crew-mode")) return;
  // Файл прислали через «Поделиться → Aivo Scan» до входа — открываем его.
  if (window._pendingShared) {
    var sh = window._pendingShared;
    window._pendingShared = null;
    openSharedProject(sh.text, sh.name);
    return;
  }
  var last = getLastProject();
  if (last && !parts.length) openSavedProject(last);
};

// === Приложение Android/iPhone: «Поделиться → Aivo Scan» и кнопка «назад» ===
function openSharedProject(text, name) {
  text = String(text).replace(/^\uFEFF/, "");
  name = String(name || "Проект.json");
  var title = name.replace(/\.json$/i, "");
  closeDrawer();
  openProjectText(text, title, projectId(name, text));
}
function isShown(id) {
  var el = document.getElementById(id);
  return !!el && !el.classList.contains("hidden") && el.style.display !== "none";
}
function handleBackButton() {
  var confirmBox = document.querySelector(".confirm-modal:not(.hidden) .confirm-cancel");
  if (confirmBox) { confirmBox.click(); return true; }
  if (isShown("scannerModal")) { closeScanner(); return true; }
  if (isShown("statsModal")) { document.getElementById("statsModal").classList.add("hidden"); return true; }
  if (_checklistOpen) { closeChecklist(); return true; }
  if (document.getElementById("drawer").classList.contains("open")) { closeDrawer(); return true; }
  if (document.getElementById("bottomSheet").classList.contains("open")) { closeSheet(); return true; }
  if (rulerMode) { toggleRuler(); return true; }
  if (document.getElementById("isolationBar").style.display && document.getElementById("isolationBar").style.display !== "none") { exitIsolation(); return true; }
  return false;
}
initNative({
  onBack: handleBackButton,
  onShareError: function(msg) { showToast("❌ " + msg); },
  openShared: function(text, name) {
    if (_3dInitialized) openSharedProject(text, name);
    else window._pendingShared = { text: text, name: name };
  }
});
// Пример проекта (шкаф): чтобы посмотреть приложение без своего файла из Базиса.
// Стартовый экран (проект не открыт): те же действия, что в меню.
document.getElementById("emptyUploadBtn").addEventListener("click", function() { document.getElementById("fileInput").click(); });
document.getElementById("emptyDemoBtn").addEventListener("click", function() { document.getElementById("demoBtn").click(); });
document.getElementById("emptyProjectsBtn").addEventListener("click", function() { openDrawer(); });
document.getElementById("demoBtn").addEventListener("click", function() {
  showToast("Открываем пример…");
  fetch("demo/primer-shkaf.json")
    .then(function(r) { if (!r.ok) throw new Error("load"); return r.text(); })
    .then(function(text) { openSharedProject(text, "Пример.json"); })
    .catch(function() { showToast("❌ Не удалось открыть пример"); });
});
renderProjects();

// Drag-and-drop handled by initEvents


function animate(now) {
  requestAnimationFrame(animate);
  if (document.hidden) return;
  if (autoRotate && !isDragging && !isSmoothZoom) {
    setTheta(theta + 0.0025);
    updateCamera();
  }
  animateSmoothZoom(now);
  _tickScene();
  _tickTint();
  _tickFly();
  if (needsRender) {
    // Dynamic near/far: tighter frustum = better depth buffer precision
    var _camDistToTarget = camera.position.distanceTo(targetPosition);
    var newNear = Math.max(0.001, _camDistToTarget * 0.005);
    var newFar = Math.max(200, _camDistToTarget * 100);
    if (Math.abs(camera.near - newNear) > 0.0001 || Math.abs(camera.far - newFar) > 1) {
      camera.near = newNear;
      camera.far = newFar;
      camera.updateProjectionMatrix();
    }
    renderer.render(scene, camera);
    setNeedsRender(false);
    // следим за плавностью: идут кадры подряд (вращение) и каждый дольше ~34 мс — снижаем разрешение
    if (_lastRendered && _lastFrame) {
      var dt = now - _lastFrame;
      if (dt > 34) _slow++; else if (dt < 26 && _slow > 0) _slow--;
      if (_slow > 18) {
        _slow = 0;
        var cur = Math.min(renderer.getPixelRatio(), _adaptCap);
        if (cur > 1) { _adaptCap = Math.max(1, cur - 0.25); _fitRenderer(renderer, camera); setNeedsRender(true); }
      }
    }
    _lastRendered = true; _lastFrame = now;
  } else { _lastRendered = false; }
}
// Настоящий размер поля 3D (CSS 100% экрана); пока поле скрыто — размер окна.
function _canvasSize() {
  var cv = document.getElementById('canvas3d');
  var w = (cv && cv.clientWidth) || window.innerWidth || 1;
  var h = (cv && cv.clientHeight) || window.innerHeight || 1;
  return { w: w, h: h };
}
var _adaptCap = 9; // если телефон не успевает, разрешение понижается само (не ниже 1)
var _slow = 0, _lastFrame = 0, _lastRendered = false;
function _fitRenderer(r, cam) {
  var size = _canvasSize();
  // DetalQR-style pixel ratio cap: sqrt(6M pixels) — saves fill rate on 4K/retina
  var bestPR = Math.min(window.devicePixelRatio, Math.max(1.75, Math.sqrt(6000000 / (size.w * size.h))));
  // телефоны рисуют в меньшем разрешении: резкость почти та же, а нагрузка в разы меньше
  bestPR = Math.min(bestPR, deviceQuality === 'low' ? 1 : deviceQuality === 'medium' ? 1.5 : 9, _adaptCap);
  r.setPixelRatio(bestPR);
  r.setSize(size.w, size.h, false); // false: не трогаем CSS, поле всегда на весь экран
  if (cam) { cam.aspect = size.w / size.h; cam.updateProjectionMatrix(); }
}
let _resizeTimer = null;
function _scheduleFit() {
  clearTimeout(_resizeTimer);
  _resizeTimer = setTimeout(() => {
    if (!renderer || !camera) return; // 3D ещё не создан (экран входа)
    _fitRenderer(renderer, camera);
    layoutChanged(true);
    if (_sceneNow) _paintScene(_sceneNow);
    setNeedsRender(true);
  }, 100);
}
window.addEventListener("resize", _scheduleFit);
window.addEventListener("orientationchange", _scheduleFit);
if (window.visualViewport) window.visualViewport.addEventListener("resize", _scheduleFit);
// Поле 3D поменяло размер (появилось после входа, поворот, панели) — подгоняем картинку.
if (window.ResizeObserver) {
  var _cv = document.getElementById('canvas3d');
  if (_cv) new ResizeObserver(_scheduleFit).observe(_cv);
}
initTheme();
// 3D initialization is deferred until after login (showMainApp calls init3D)
var _3dInitialized = false;
function init3D() {
  if (_3dInitialized) return;
  _3dInitialized = true;
  try {
    initThree();
    if (renderer && scene && camera) renderer.render(scene, camera);
    // Сборщик вернулся в приложение — сразу открываем проект, с которым он работал.
    setTimeout(function() { if (window._openLastProject) window._openLastProject(); }, 50);
  } catch(e) {
    var overlay = document.getElementById("loadingOverlay");
    if (overlay) {
      overlay.classList.add("show");
      overlay.querySelector(".spinner").style.display = "none";
      overlay.querySelector(".load-text").innerHTML = '<div class="error-container"><div class="error-message">Ошибка инициализации 3D</div><div class="error-detail">' + escapeHtml(e.message) + '</div><button class="retry-btn" onclick="this.closest(\'#loadingOverlay\').classList.remove(\'show\');location.reload()">🔄 Перезагрузить</button></div>';
    }
  }
  updateStats();
}
// Expose for auth.js to call after showing mainApp
window.init3D = init3D;


// === Isolation bar handlers ===
document.getElementById("isolationExitBtn").addEventListener("click", exitIsolation);
document.getElementById("isolationExplodeBtn").addEventListener("click", explodeIsolatedModule);

// Camera controls — wire dependencies
initCamera({
  handleRaycast: function(bestId) {
    if (!hiddenSet.has(bestId)) {
      if (blockMode) {
        var partData = parts.find(function(p) { return p.id === bestId; });
        if (partData) {
          var partGroup = partData.group || getModuleKey(partData.code || '');
          selectModuleHighlight(partGroup, bestId);
        } else { selectPart(bestId); }
      } else { selectPart(bestId); }
    }
  },
  updateSheet: updateSheet,
  closeSheet: closeSheet,
  renderPartsList: renderPartsList,
  applyXray: applyXray,
  showToast: showToast,
  canvas: document.getElementById('canvas3d'),
  dimEdgePart: _dimEdgePart
});

// Assembly mode — wire dependencies
initAssembly({
  startSmoothZoom: startSmoothZoom,
  showEdgePart: _showEdgePart,
  plan: planAssembly,
  projectId: function() { return currentProjectId; },
  mark: markFromAssembly,
  links: getLinks,
  isHidden: function(id) { return hiddenSet.has(id); },
  onStart: function() { closeDrawer(); if (explodeActive) toggleExplode(); deselectPart(); closeSheet(); },
  onStop: function() {
    hiddenSet.forEach(function(id) { _hideEdgePart(id); });
    if (isolatedModule) isolateModule(isolatedModule);
    else { if (xrayActive) applyXray(); centerCamera('keep'); }
    closeSheet();
  },
  updateSheet: updateSheet,
  openSheet: openSheet,
  renderPartsListDeferred: renderPartsListDeferred,
  showToast: showToast,
  resetAllEdges: _resetAllEdges,
  tint: function(mesh) { _tintPart(mesh); },
  flyIn: flyIn,
  setEdgeHex: function(id, hex) { if (id === null) _setAllEdgesHex(hex); else _setEdgeHex(id, hex); },
  dimEdgePart: _dimEdgePart,
  hideEdgePart: _hideEdgePart
});

// UI — wire dependencies for parts list click handlers and module isolate buttons
initUI({
  moduleHardware: function(list) { return hardwareOf(list.map(function(p) { return p.id; }), getLinks()); },
  selectPart: selectPart,
  startSmoothZoom: startSmoothZoom,
  toggleVisibility: toggleVisibility,
  isolateModule: isolateModule,
  applyXray: applyXray,
  centerCamera: centerCamera,
  exitIsolation: exitIsolation,
  animateExplodeTo: animateExplodeTo
});

// Expose functions used by inline HTML onclick handlers
window.handleScan = handleScan;
window.startSmoothZoom = startSmoothZoom;
window.toggleVisibility = toggleVisibility;
window.navigateToNeighbor = navigateToNeighbor;

// QR scanner — routes to checklist or normal mode
window._checklistScanActive = false;
initQR(function(code) {
  if (window._checklistScanActive) {
    window._checklistScanActive = false;
    handleChecklistScan(code);
  } else {
    handleScan(code);
  }
}, showToast);
wireQRListeners();

// === Checklist event wiring ===
document.getElementById("checklistBtn").addEventListener("click", function() {
  closeDrawer();
  openChecklist();
});
document.getElementById("checklistCloseBtn").addEventListener("click", closeChecklist);
document.getElementById("checklistScanBtn").addEventListener("click", function() {
  window._checklistScanActive = true;
  openScanner();
});
document.getElementById("checklistResetBtn").addEventListener("click", resetChecklist);
// Keyboard shortcut: C to toggle checklist
document.addEventListener("keydown", function(e) {
  if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;
  if (e.key === "c" || e.key === "C") {
    if (!e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      if (_checklistOpen) closeChecklist();
      else openChecklist();
    }
  }
});
