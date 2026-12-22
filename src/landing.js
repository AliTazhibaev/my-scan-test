/* Живой лендинг: шкаф из 134 деталей в 3D (three.js), сцена по прокрутке, фреза на ЧПУ, появление заголовков. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); }, root = document.documentElement;
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; }, mix = function (a, b, t) { return a + (b - a) * t; };
  var smooth = function (t) { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }, out3 = function (t) { t = 1 - clamp(t, 0, 1); return 1 - t * t * t; };

  /* ---------- заголовки поднимаются по словам ---------- */
  document.querySelectorAll('h2.rise').forEach(function (h) {
    var words = h.textContent.trim().split(/\s+/); h.setAttribute('aria-label', words.join(' ')); h.textContent = '';
    words.forEach(function (w, i) { var o = document.createElement('span'), s = document.createElement('span'); o.className = 'w'; o.setAttribute('aria-hidden', 'true'); s.textContent = w; s.style.setProperty('--i', i); o.appendChild(s); h.appendChild(o); h.appendChild(document.createTextNode(' ')); });
  });
  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (en) { en.forEach(function (e) { if (e.isIntersecting || e.boundingClientRect.top < 0) { e.target.classList.add('in'); io.unobserve(e.target); } }); }, { rootMargin: '0px 0px -12% 0px' });
    document.querySelectorAll('h2.rise, .play').forEach(function (e) { io.observe(e); });
  } else document.querySelectorAll('h2.rise, .play').forEach(function (e) { e.classList.add('in'); });

  /* ---------- общий счёт прокрутки ---------- */
  var onScroll = [], queued = false;
  function runScroll() { queued = false; onScroll.forEach(function (f) { f(); }); }
  function ask() { if (!queued) { queued = true; requestAnimationFrame(runScroll); } }
  addEventListener('scroll', ask, { passive: true }); addEventListener('resize', ask);

  /* ---------- ЧПУ: фреза идёт по фасаду, потом добирает углы ---------- */
  (function () {
    var box = $('mill'); if (!box) return;
    var big = $('mBig'), fin = $('mFin'), cut = $('mCut'), note = $('mNote'), L1 = big.getTotalLength(), L2 = fin.getTotalLength(), sheet = $('sheetImg');
    big.style.strokeDasharray = L1; fin.style.strokeDasharray = L2;
    var last = -1;
    onScroll.push(function () {
      var r = box.getBoundingClientRect(), vh = innerHeight; if (r.bottom < -100 || r.top > vh + 100) return;
      var p = reduce ? 1 : clamp((vh * 0.88 - r.top) / (vh * 0.75), 0, 1); if (Math.abs(p - last) < 0.0005) return; last = p;
      var a = clamp(p / 0.72, 0, 1), b = clamp((p - 0.74) / 0.26, 0, 1);
      big.style.strokeDashoffset = L1 * (1 - a); fin.style.strokeDashoffset = L2 * (1 - b);
      var second = p >= 0.74, q = second ? fin.getPointAtLength(L2 * b) : big.getPointAtLength(L1 * a);
      cut.setAttribute('transform', 'translate(' + q.x.toFixed(1) + ' ' + q.y.toFixed(1) + ')'); cut.classList.toggle('thin', second);
      cut.style.opacity = p >= 0.999 || p <= 0.001 ? 0 : 1;
      var t = second ? 'Ø4 добирает углы' : 'Ø35 выбирает поле'; if (note.textContent !== t) note.textContent = t;
      if (sheet) sheet.style.transform = 'translateY(' + (-p * 34).toFixed(2) + '%)';
    });
  })();

  /* ---------- 3D-шкаф ---------- */
  var live = $('live'), cv = $('liveCv');
  function no3d() { live.classList.add('no3d'); live.querySelectorAll('img[data-src]').forEach(function (i) { i.src = i.dataset.src; }); }
  function hasGL() { try { var c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch (e) { return false; } }
  function script(src) { return new Promise(function (ok, no) { var s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = no; document.head.appendChild(s); }); }
  if (!live) return;
  if (!hasGL()) no3d();
  else Promise.all([script('vendor/three.min.js'), script('src/landing-model.js')]).then(start).catch(no3d);
  runScroll();

  function start() {
    var T = window.THREE, M = window.AIVO_SHKAF, weak = innerWidth < 700 || (navigator.hardwareConcurrency || 4) <= 4;
    var gl = new T.WebGLRenderer({ canvas: cv, antialias: true, alpha: true, powerPreference: 'high-performance' });
    gl.setClearColor(0, 0); gl.outputEncoding = T.sRGBEncoding; gl.setPixelRatio(Math.min(devicePixelRatio || 1, weak ? 1.6 : 2));
    gl.shadowMap.enabled = !weak; gl.shadowMap.type = T.PCFSoftShadowMap;
    var scene = new T.Scene(), cam = new T.PerspectiveCamera(26, 1, 0.1, 100), grp = new T.Group(); scene.add(grp);
    scene.add(new T.HemisphereLight(0xdfeaff, 0x1b2440, 0.62));
    var sun = new T.DirectionalLight(0xfff1dc, 0.95); sun.position.set(-3.2, 5, 6); scene.add(sun);
    var rim = new T.DirectionalLight(0x9fd8ff, 0.28); rim.position.set(5, 1, -3); scene.add(rim);
    if (!weak) { sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.012; var sc = sun.shadow.camera; sc.left = -5; sc.right = 5; sc.top = 4; sc.bottom = -4; sc.near = 1; sc.far = 18; }
    var tex = new T.TextureLoader().load('img/oak.webp', function () { dirty = true; }); tex.wrapS = tex.wrapT = T.RepeatWrapping; tex.encoding = T.sRGBEncoding; tex.anisotropy = 4;

    var K = 0.001, C = [2.3675, 1.5825, 0.29], GLOW = new T.Color(0x00d4aa), BASE = new T.Color(0xffe0b8), VEN = new T.Color(0xb98556);
    // текстура в настоящем масштабе, волокно вдоль длинной стороны каждой грани
    function boxGeo(w, h, d, seed) {
      var g = new T.BoxGeometry(w, h, d), uv = g.attributes.uv, dim = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
      for (var f = 0; f < 6; f++) for (var k = 0; k < 4; k++) { var i = f * 4 + k, a = uv.getX(i) * dim[f][0], b = uv.getY(i) * dim[f][1], s = dim[f][0] > dim[f][1]; uv.setXY(i, (s ? b : a) / 0.9 + seed, (s ? a : b) / 1.8 + seed * 1.7); }
      return g;
    }
    var mods = {}, parts = M.parts.map(function (r, i) {
      var w = r[6] * K, h = r[7] * K, d = r[8] * K, c = new T.Vector3(r[3] * K + w / 2 - C[0], r[4] * K + h / 2 - C[1], r[5] * K + d / 2 - C[2]);
      var mat = new T.MeshStandardMaterial({ map: tex, color: (r[12] ? VEN : BASE).clone(), roughness: 0.74, metalness: 0, emissive: GLOW.clone(), emissiveIntensity: 0 });
      var m = new T.Mesh(boxGeo(w - 0.001, h - 0.001, d - 0.001, (i * 0.37) % 1), mat); m.castShadow = m.receiveShadow = !weak; m.position.copy(c); grp.add(m);
      (mods[r[0]] = mods[r[0]] || []).push(c);
      return { m: m, mat: mat, c: c, r: r, i: i, glow: 0, op: 1, code: 'GAR_' + ('0' + r[0]).slice(-2) + '_' + r[1], name: M.names[r[2]], size: r[9] + ' × ' + r[10] + ' × ' + r[11] };
    });
    // куда деталь уходит во «взрыве»: модуль от середины шкафа, деталь от середины модуля
    parts.forEach(function (p) {
      var a = mods[p.r[0]], q = new T.Vector3(); a.forEach(function (v) { q.add(v); }); q.multiplyScalar(1 / a.length);
      p.ex = new T.Vector3(q.x * 0.42 + (p.c.x - q.x) * 0.55, q.y * 0.42 + (p.c.y - q.y) * 0.6, q.z * 1.4 + (p.c.z - q.z) * 2.6);
      if (/Фасад|Фальш|ящик/i.test(p.name)) p.ex.z += 0.5;
      // откуда прилетает при первой сборке
      var h = Math.sin(p.i * 91.7) * 43758.5; h -= Math.floor(h); var h2 = Math.sin(p.i * 12.9) * 9631.1; h2 -= Math.floor(h2);
      p.from = new T.Vector3((h - 0.5) * 5, 1.6 + h2 * 2.2, 1.5 + h * 2.5); p.rot = [(h - 0.5) * 2.4, (h2 - 0.5) * 2.4, (h - h2) * 1.6];
    });
    var order = parts.slice().sort(function (a, b) { return a.r[0] - b.r[0] || a.c.y - b.c.y; }); order.forEach(function (p, i) { p.ord = i; });
    var HERO = parts.filter(function (p) { return p.code === 'GAR_01_003'; }).sort(function (a, b) { return b.c.x - a.c.x; })[0], sel = null, hover = null, touched = false;

    /* состояния: поворот, наклон, доля экрана под шкаф, сдвиг, приближение к детали, рентген, взрыв */
    function states() {
      var wide = innerWidth > 1000;
      return wide ? [
        { ry: -0.62, rx: 0.3, w: 0.44, h: 0.62, sx: 0.245, sy: -0.03, f: 0, x: 0, e: 0 },
        { ry: 0.5, rx: 0.16, w: 0.54, h: 0.74, sx: 0.215, sy: 0.02, f: 0, x: 0, e: 0 },
        { ry: 0.86, rx: 0.14, w: 0.72, h: 0.95, sx: 0.23, sy: 0, f: 0.75, x: 1, e: 0 },
        { ry: -0.42, rx: 0.12, w: 0.55, h: 0.76, sx: 0.215, sy: 0.02, f: 0, x: 1, e: 0 },
        { ry: -0.6, rx: 0.3, w: 0.36, h: 0.5, sx: 0.215, sy: 0.02, f: 0, x: 0, e: 1 }
      ] : [
        { ry: -0.5, rx: 0.3, w: 0.98, h: 0.4, sx: 0, sy: 0.17, f: 0, x: 0, e: 0 },
        { ry: 0.45, rx: 0.18, w: 0.98, h: 0.5, sx: 0, sy: -0.12, f: 0, x: 0, e: 0 },
        { ry: 0.8, rx: 0.14, w: 1.7, h: 0.8, sx: 0, sy: -0.12, f: 0.8, x: 1, e: 0 },
        { ry: -0.4, rx: 0.14, w: 0.98, h: 0.5, sx: 0, sy: -0.12, f: 0, x: 1, e: 0 },
        { ry: -0.6, rx: 0.3, w: 0.66, h: 0.34, sx: 0, sy: -0.1, f: 0, x: 0, e: 1 }
      ];
    }
    var ST = states(), beats = [].slice.call(live.querySelectorAll('.beat')), marks = [], W = 0, H = 0;
    function measure() {
      var r = cv.getBoundingClientRect(); W = Math.round(r.width); H = Math.round(r.height); gl.setSize(W, H, false); cam.aspect = W / H; ST = states();
      var top = live.getBoundingClientRect().top + scrollY; marks = [top];
      beats.forEach(function (b) { var q = b.getBoundingClientRect(); marks.push(q.top + scrollY + q.height / 2 - innerHeight / 2); }); dirty = true;
    }
    function where() { var y = scrollY; if (y <= marks[0]) return 0; for (var i = 1; i < marks.length; i++) if (y < marks[i]) return i - 1 + (y - marks[i - 1]) / (marks[i] - marks[i - 1]); return marks.length - 1; }

    var s = 0, goal = 0, dirty = true, t0 = performance.now(), intro = reduce ? 1 : 0, userRy = 0, userRx = 0, mx = 0, my = 0, px = 0, py = 0, drag = null, seen = true, cur = {}, tmp = new T.Vector3(), done = $('count'), bar = $('countBar');
    var tag = $('tag'), tagLine = $('tagLine'), tagDot = $('tagDot');
    measure(); s = goal = where();
    if (s > 0.6) intro = 1; // открыли страницу не с начала
    addEventListener('resize', measure); if (document.fonts && document.fonts.ready) document.fonts.ready.then(measure);
    addEventListener('load', measure);
    onScroll.push(function () { goal = where(); });
    if ('IntersectionObserver' in window) new IntersectionObserver(function (e) { seen = e[0].isIntersecting; if (seen) dirty = true; }).observe(live);

    function plateau(f) { return smooth((f - 0.18) / 0.64); }
    function lay(dt, now) {
      var i = Math.min(ST.length - 2, Math.floor(s)), f = plateau(s - i), a = ST[i], b = ST[i + 1];
      Object.keys(a).forEach(function (k) { cur[k] = mix(a[k], b[k], f); });
      // сборка по чеклисту: считаем детали от третьего шага
      var chk = clamp((s - 2.72) / 0.62, 0, 1), n = Math.round(chk * parts.length), scan = s > 1.5 && s < 2.6, calm = clamp(1 - Math.abs(s) * 2, 0, 1);
      if (s > 2.6) { var nn = Math.max(1, n); if (done.textContent !== String(nn)) { done.textContent = nn; bar.style.transform = 'scaleX(' + (nn / parts.length) + ')'; } }
      var lit = scan ? HERO : sel, move = 0;
      parts.forEach(function (p) {
        var it = out3((intro * 1.75 - p.ord / parts.length * 0.75)), e = cur.e;
        p.m.position.set(p.c.x + p.ex.x * e + p.from.x * (1 - it), p.c.y + p.ex.y * e + p.from.y * (1 - it), p.c.z + p.ex.z * e + p.from.z * (1 - it));
        p.m.rotation.set(p.rot[0] * (1 - it), p.rot[1] * (1 - it), p.rot[2] * (1 - it));
        var solid = p.ord < n || cur.x < 0.01, gx = p.ord < n && n < parts.length && n - p.ord < 9 ? 1 - (n - p.ord) / 9 : 0;
        var want = p === lit ? 1 : p === hover ? 0.45 : gx, wop = p === lit || solid ? 1 : mix(1, 0.13, cur.x);
        if (!solid) wop = Math.max(wop, 0.13);
        wop *= clamp(it * 3, 0, 1);
        var g0 = p.glow, o0 = p.op, k = reduce ? 1 : Math.min(1, dt * 9); p.glow += (want - p.glow) * k; p.op += (wop - p.op) * k;
        move = Math.max(move, Math.abs(p.glow - g0), Math.abs(p.op - o0));
        p.mat.emissiveIntensity = p.glow * 0.62; p.m.visible = p.op > 0.01;
        var tr = p.op < 0.985; if (tr !== p.mat.transparent) { p.mat.transparent = tr; p.mat.depthWrite = !tr; p.mat.needsUpdate = true; } p.mat.opacity = p.op; if (!weak) p.m.castShadow = p.op > 0.6;
      });
      var sway = reduce ? 0 : Math.sin(now * 0.00035) * 0.1 * calm;
      grp.rotation.y = cur.ry + sway + userRy + px * 0.12; grp.rotation.x = cur.rx + userRx + py * 0.06;
      // камера: шкаф занимает заданную долю экрана
      var tn = Math.tan(cam.fov * Math.PI / 360), D = Math.max(4.75 * Math.cos(Math.min(0.9, Math.abs(cur.ry))) + 0.6, 2.6) / (2 * tn * cam.aspect * cur.w), D2 = 3.5 / (2 * tn * cur.h); D = Math.max(D, D2);
      grp.updateMatrixWorld(); tmp.copy(HERO.c).applyMatrix4(grp.matrixWorld).multiplyScalar(cur.f);
      cam.position.set(tmp.x, tmp.y, D + tmp.z); cam.lookAt(tmp.x, tmp.y, tmp.z);
      cam.setViewOffset(W, H, -cur.sx * W, -cur.sy * H, W, H); cam.updateProjectionMatrix(); cam.updateMatrixWorld();
      return { lit: lit, busy: move > 0.002 || calm > 0.01 };
    }
    function label(p) {
      var on = !!p && intro > 0.96; tag.classList.toggle('on', on); tagLine.style.opacity = tagDot.style.opacity = on ? 1 : 0; if (!on) return;
      if (tag.dataset.c !== p.code + p.i) { tag.dataset.c = p.code + p.i; $('tagCode').textContent = p.code; $('tagName').textContent = p.name; $('tagSize').textContent = p.size; }
      var v = p.m.getWorldPosition(new T.Vector3()).project(cam), x = (v.x + 1) / 2 * W, y = (1 - v.y) / 2 * H, tw = tag.offsetWidth, th = tag.offsetHeight, head = innerWidth > 1000 ? 90 : 130;
      var lx = x + 56 + tw < W - 16 ? x + 56 : x - 56 - tw, ly = clamp(y - th - 44, head, H - th - 20); lx = clamp(lx, 16, W - tw - 16);
      if (innerWidth <= 1000) ly = clamp(y - th - 30, head, H - th - 20);
      tag.style.transform = 'translate(' + lx.toFixed(1) + 'px,' + ly.toFixed(1) + 'px)';
      var ax = lx > x ? lx : lx + tw < x ? lx + tw : clamp(x, lx + 12, lx + tw - 12), ay = clamp(y, ly + 24, ly + th - 14); if (ax !== lx && ax !== lx + tw) ay = ly > y ? ly : ly + th;
      tagLine.setAttribute('d', 'M' + x.toFixed(1) + ' ' + y.toFixed(1) + 'L' + ax.toFixed(1) + ' ' + ay.toFixed(1)); tagDot.setAttribute('cx', x); tagDot.setAttribute('cy', y);
    }
    var lastT = t0, nextDemo = 0, demo = 0, DEMO = [HERO].concat(order.filter(function (p) { return /Фасад|Полка|Крышка|Левый/.test(p.name); }).filter(function (p, i) { return i % 7 === 3; }));
    function frame(now) {
      requestAnimationFrame(frame);
      var dt = Math.min(0.05, (now - lastT) / 1000); lastT = now; if (!seen || document.hidden) return;
      if (intro < 1) { intro = Math.min(1, intro + dt / 2.6); dirty = true; if (intro >= 1) nextDemo = now + 300; }
      // пока шкаф не трогали, детали загораются сами
      if (!touched && intro >= 1 && s < 0.5 && now > nextDemo && !reduce) { sel = DEMO[demo++ % DEMO.length]; nextDemo = now + 3400; dirty = true; }
      if (reduce && !touched && s < 0.5 && !sel) { sel = HERO; dirty = true; }
      if (s >= 0.5 && sel) { sel = null; dirty = true; }
      var g = reduce ? Math.round(goal) : goal; if (Math.abs(g - s) > 0.0004) { s = reduce ? g : s + (g - s) * Math.min(1, dt * 7.5); dirty = true; }
      if (s > 0.5 && !drag && (Math.abs(userRy) > 0.001 || Math.abs(userRx) > 0.001)) { userRy *= 0.93; userRx *= 0.93; dirty = true; }
      if (Math.abs(mx - px) + Math.abs(my - py) > 0.002) { px += (mx - px) * 0.06; py += (my - py) * 0.06; dirty = true; }
      if (!dirty) return;
      var r = lay(dt, now); gl.render(scene, cam); label(r.lit); dirty = r.busy && !reduce;
      if (!live.classList.contains('ready')) live.classList.add('ready');
    }
    requestAnimationFrame(frame);

    /* палец и мышь: крутить и нажимать на детали */
    var ray = new T.Raycaster(), v2 = new T.Vector2(), fine = matchMedia('(hover: hover) and (pointer: fine)').matches;
    function pick(e) { var r = cv.getBoundingClientRect(); v2.set((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2); ray.setFromCamera(v2, cam); var h = ray.intersectObjects(grp.children)[0]; return h ? parts[grp.children.indexOf(h.object)] : null; }
    cv.addEventListener('pointerdown', function (e) { drag = { x: e.clientX, y: e.clientY, ry: userRy, rx: userRx, far: 0 }; });
    addEventListener('pointermove', function (e) {
      if (drag) { var dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.far = Math.max(drag.far, Math.abs(dx) + Math.abs(dy)); if (drag.far > 6) { userRy = drag.ry + dx * 0.006; if (e.pointerType === 'mouse') userRx = clamp(drag.rx + dy * 0.004, -0.5, 0.6); dirty = true; } return; }
      if (!fine || reduce) return; mx = (e.clientX / innerWidth - 0.5) * 2; my = (e.clientY / innerHeight - 0.5) * 2;
      if (e.target === cv && s < 0.5 && intro >= 1) { var p = pick(e); if (p !== hover) { hover = p; cv.style.cursor = p ? 'pointer' : 'grab'; dirty = true; } } else if (hover) { hover = null; dirty = true; }
    }, { passive: true });
    addEventListener('pointerup', function (e) { if (drag && drag.far <= 6 && s < 0.5 && e.target === cv) { var p = pick(e); touched = true; sel = p === sel ? null : p; dirty = true; } drag = null; });
    addEventListener('pointercancel', function () { drag = null; });
    window.__live = { set: function (v) { s = goal = v; intro = 1; dirty = true; }, get: function () { return { s: s, intro: intro, sel: sel && sel.code, n: parts.length }; } };
  }
})();
