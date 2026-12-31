// ============================================================
// Сцена на входе и на пустом экране: шкаф собирается из плит, последней деталью
// становится дверца с QR-кодом, по которой проходит луч сканера.
// Рисуется только пока её видно; открыли проект — освобождаем видеопамять.
// ============================================================
const T = window.THREE;
const CREAM = 0xf4e7d2, EDGE = 0x9a6238, GLOW = 0x00d4aa;
const still = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } };

// Рисунок QR для дверцы (украшение, не настоящий код).
function qrTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 252;
  const x = c.getContext('2d'), n = 21, s = 252 / n;
  x.fillStyle = '#fffaf0'; x.fillRect(0, 0, 252, 252); x.fillStyle = '#06352b';
  let r = 7;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    r = (r * 73 + 41) % 1009;
    if (r % 2 && !((i < 8 && j < 8) || (i < 8 && j > 12) || (i > 12 && j < 8))) x.fillRect(i * s, j * s, s + .5, s + .5);
  }
  [[0, 0], [14, 0], [0, 14]].forEach(([i, j]) => {
    x.fillStyle = '#06352b'; x.fillRect(i * s, j * s, 7 * s, 7 * s);
    x.fillStyle = '#fffaf0'; x.fillRect((i + 1) * s, (j + 1) * s, 5 * s, 5 * s);
    x.fillStyle = '#06352b'; x.fillRect((i + 2) * s, (j + 2) * s, 3 * s, 3 * s);
  });
  const t = new T.CanvasTexture(c); t.encoding = T.sRGBEncoding; return t;
}

// [ширина, высота, глубина, x, y, z, откуда прилетает]
const W = 1.9, H = 2.1, D = .62, t = .055;
const PLAN = [
  [W, t, D, 0, t / 2, 0, [0, -.5, 0]],
  [t, H, D, -W / 2 + t / 2, H / 2, 0, [-1.1, .1, 0]],
  [t, H, D, W / 2 - t / 2, H / 2, 0, [1.1, .1, 0]],
  [t, H - 2 * t, D - .04, .02, H / 2, -.01, [0, 1.4, 0]],
  [W, H, .03, 0, H / 2, -D / 2 - .015, [0, .2, -1.2]],
  [W / 2 - 1.5 * t, t, D - .06, W / 4, .72, -.01, [.3, 0, 1.3]],
  [W / 2 - 1.5 * t, t, D - .06, W / 4, 1.18, -.01, [.3, 0, 1.6]],
  [W / 2 - 1.5 * t, t, D - .06, W / 4, 1.62, -.01, [.3, 0, 1.9]],
  [W, t, D, 0, H - t / 2, 0, [0, 1.1, 0]],
  [W / 2 - t, .3, .05, W / 4 + .01, .22, D / 2 + .02, [.4, 0, 1.5]],
  [W / 2 - t, .3, .05, W / 4 + .01, .54, D / 2 + .02, [.4, 0, 1.8]]
];

function build(canvas) {
  const r = new T.WebGLRenderer({ canvas, alpha: true, antialias: true });
  r.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  r.outputEncoding = T.sRGBEncoding; r.shadowMap.enabled = true; r.shadowMap.type = T.PCFSoftShadowMap;
  const sc = new T.Scene(), cam = new T.PerspectiveCamera(26, 1, .1, 40);
  const sky = new T.HemisphereLight(0xfffaf0, 0x0b6b57, .62); sc.add(sky);
  const sun = new T.DirectionalLight(0xfff2de, .85); sun.position.set(-3, 5.5, 4.2); sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024); sun.shadow.radius = 5; sun.shadow.bias = -.0006;
  Object.assign(sun.shadow.camera, { left: -3.4, right: 3.4, top: 3.4, bottom: -3.4, near: .5, far: 14 });
  sc.add(sun);
  const floor = new T.Mesh(new T.PlaneGeometry(16, 16), new T.ShadowMaterial({ color: 0x011f18, opacity: .5 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; sc.add(floor);
  const face = new T.MeshLambertMaterial({ color: CREAM }), edge = new T.MeshLambertMaterial({ color: EDGE });
  // лицо плиты кремовое, торцы — цвет ДСП
  const slab = (w, h, d, mat) => {
    const m = Math.min(w, h, d), f = mat || face;
    const x = w === m ? f : edge, y = h === m ? f : edge, z = d === m ? f : edge;
    const o = new T.Mesh(new T.BoxGeometry(w, h, d), [x, x, y, y, z, z]);
    o.castShadow = o.receiveShadow = true; return o;
  };
  const group = new T.Group(); sc.add(group);
  const items = PLAN.map((p, i) => { const o = slab(p[0], p[1], p[2]); group.add(o); return { o, to: p.slice(3, 6), from: p[6], at: .1 + i * .13 }; });
  // дверца с QR: сначала светится, потом встаёт на место
  const hot = new T.MeshLambertMaterial({ color: CREAM, emissive: GLOW, emissiveIntensity: 0 });
  const door = slab(W / 2 - .02, H - .02, .05, hot), dz = D / 2 + .03;
  const qr = new T.Mesh(new T.PlaneGeometry(.52, .52), new T.MeshBasicMaterial({ map: qrTexture() })); qr.position.set(0, .28, .028); door.add(qr);
  const beam = new T.Mesh(new T.PlaneGeometry(W / 2 + .16, .05), new T.MeshBasicMaterial({ color: 0x7dffe0, transparent: true, opacity: 0 })); beam.position.z = .05; door.add(beam);
  group.add(door);
  const lamp = new T.PointLight(GLOW, 0, 4, 1.5); sc.add(lamp);
  const out = v => 1 - Math.pow(1 - Math.min(1, Math.max(0, v)), 4), io = v => { v = Math.min(1, Math.max(0, v)); return v * v * (3 - 2 * v); };
  let w0 = 0, h0 = 0;
  return {
    draw(sec) {
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (w !== w0 || h !== h0) { w0 = w; h0 = h; r.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); }
      const night = document.body.classList.contains('night-theme'); // в тёмной теме плиты не слепят
      sky.intensity = night ? .26 : .62; sun.intensity = night ? .42 : .85; qr.material.color.setScalar(night ? .6 : 1); floor.material.color.setHex(night ? 0x000000 : 0x011f18);
      const c = sec % 9.5, away = io((c - 8.6) / .8);
      items.forEach(q => {
        const e = out((c - q.at) / .9) * (1 - away), k = 1 - e;
        q.o.position.set(q.to[0] + q.from[0] * k, q.to[1] + q.from[1] * k, q.to[2] + q.from[2] * k);
        q.o.scale.setScalar(.001 + .999 * Math.min(1, e * 2.2));
      });
      const come = out((c - 1.7) / .9), dock = io((c - 4.7) / .8), lit = io((c - 2.6) / .3) * (1 - io((c - 5.6) / .7));
      door.position.set(-W / 4 - .34 * (1 - dock), H / 2 + (1 - come) * .5 + .1 * (1 - dock), dz + 1.0 * (1 - dock) + (1 - come) * 1.4);
      door.rotation.y = -.34 * (1 - dock);
      door.scale.setScalar(.001 + .999 * Math.min(come * 2, 1) * (1 - away));
      const run = (c - 2.6) / 1.8;
      beam.position.y = .62 - .78 * (run < 0 ? 0 : run > 1 ? 1 : .5 - .5 * Math.cos(run * Math.PI * 3)); beam.material.opacity = run > 0 && run < 1 ? .95 : 0;
      hot.emissiveIntensity = lit * .16;
      lamp.intensity = lit * (night ? .4 : .75); lamp.position.set(door.position.x, 1, door.position.z + .5);
      group.rotation.y = Math.sin(sec * .32) * .1;
      const fit = Math.max(6.7, 7.7 / cam.aspect);
      cam.position.set(fit * .47, fit * .36 + .9, fit * .82); cam.lookAt(-.08, .98, .1);
      r.render(sc, cam);
    },
    end() { sc.traverse(o => { if (o.geometry) o.geometry.dispose(); }); r.dispose(); r.forceContextLoss(); canvas.remove(); }
  };
}

let live = null, host = null, t0 = 0;
const shown = () => [...document.querySelectorAll('[data-stage]')].find(e => e.clientHeight > 40 && getComputedStyle(e).visibility !== 'hidden');
function frame(now) {
  if (!live) return;
  if (!document.hidden && host.clientHeight) live.draw(still() ? 3.4 : (now - t0) / 1000);
  if (!still()) requestAnimationFrame(frame);
}
function look() {
  const h = shown() || null;
  if (h === host) return;
  if (live) { live.end(); live = null; }
  host = h;
  if (!host || !T) return;
  try {
    const cv = document.createElement('canvas'); cv.setAttribute('aria-hidden', 'true'); host.appendChild(cv);
    live = build(cv); t0 = performance.now(); requestAnimationFrame(frame);
  } catch (e) { live = null; } // нет 3D — остаётся цветной фон и кнопки
}
setInterval(look, 400);
window.addEventListener('resize', () => { if (live && still()) requestAnimationFrame(frame); });
