// Разбор файлов БАЗИС-Мебельщик (.b3d, метка BZ85) прямо в приложении.
// Результат — тот же JSON, что даёт скрипт «Export Aivo v006», поэтому остальное приложение не меняется.
// Формат разобран по собственным файлам (без чужого кода); проверено на «Гардероб.b3d»:
// файл = открытая шапка + два zlib-потока; во втором — таблица названий и дерево узлов.
// Узел: u32 индекс имени, u32 число детей, u8 тег, значение, затем дети.
// Теги: 0/8 список, 1 нет, 2 да, 3 байт, 4 int32, 5 и 9 float64, 6 строка UTF-16, 7 байты.

export class B3DError extends Error {}

const MAX_FILE = 128 * 1024 * 1024;
const MAX_UNPACKED = 256 * 1024 * 1024;
const MAX_NODES = 3000000;

// ---------- распаковка ----------
async function inflateBytes(bytes, maxOut, onlyHead) {
  const ds = new DecompressionStream('deflate');
  const reader = new Blob([bytes]).stream().pipeThrough(ds).getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const r = await reader.read();
      if (r.done) break;
      chunks.push(r.value);
      total += r.value.length;
      if (total > maxOut) throw new B3DError('Модель слишком большая.');
      if (onlyHead && total >= onlyHead) { try { await reader.cancel(); } catch (e) {} break; }
    }
  } catch (e) {
    if (e instanceof B3DError) throw e;
    if (!(onlyHead && total >= onlyHead)) throw e;
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

// Начало потока с моделью: после него таблица названий (счётчик, 4 нулевых байта, затем короткие имена).
function looksLikeModelStream(h) {
  if (h.length < 24) return false;
  const dv = new DataView(h.buffer, h.byteOffset, h.byteLength);
  const n = dv.getUint32(0, true);
  if (n < 20 || n > 200000) return false;
  if (dv.getUint32(4, true) !== 0) return false;
  const len = dv.getUint32(8, true);
  return len > 0 && len < 40;
}

async function findModelStream(bytes) {
  // Кандидаты — заголовки zlib (0x78 + контрольная сумма), модель — последний поток в файле.
  const cands = [];
  for (let i = 4; i < bytes.length - 8; i++) {
    if (bytes[i] === 0x78 && ((bytes[i] << 8) | bytes[i + 1]) % 31 === 0 && (bytes[i + 1] & 0x20) === 0) cands.push(i);
  }
  for (const i of cands) {
    let head;
    try { head = await inflateBytes(bytes.subarray(i), MAX_UNPACKED, 4096); } catch (e) { continue; }
    if (!looksLikeModelStream(head)) continue;
    try { return await inflateBytes(bytes.subarray(i), MAX_UNPACKED, 0); } catch (e) { /* не тот поток */ }
  }
  throw new B3DError('Не удалось найти модель в файле. Возможно, файл защищён или другого формата.');
}

// ---------- дерево ----------
function readNames(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const dec = new TextDecoder('utf-8');
  const total = dv.getUint32(0, true);
  const names = [''];
  let p = 8;
  // Имена идут подряд, пока длина разумная и текст читаем; дальше начинается дерево.
  for (let i = 1; i < total; i++) {
    const L = dv.getUint32(p, true);
    if (L === 0 || L > 80) break;
    names.push(dec.decode(b.subarray(p + 4, p + 4 + L)));
    p += 4 + L;
  }
  return { names, offset: p };
}

function parseTree(b, start, names) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const u16 = new TextDecoder('utf-16le');
  let count = 0;
  function node(p, depth) {
    if (depth > 200 || ++count > MAX_NODES || p + 9 > b.length) throw new B3DError('Файл повреждён.');
    const ni = dv.getUint32(p, true), nc = dv.getUint32(p + 4, true), tag = b[p + 8];
    p += 9;
    let v = null;
    switch (tag) {
      case 0: case 8: break;
      case 1: v = false; break;
      case 2: v = true; break;
      case 3: v = b[p]; p += 1; break;
      case 4: v = dv.getInt32(p, true); p += 4; break;
      case 5: case 9: v = dv.getFloat64(p, true); p += 8; break;
      case 6: { const L = dv.getUint32(p, true); p += 4; v = u16.decode(b.subarray(p, p + 2 * L)); p += 2 * L; break; }
      case 7: { const L = dv.getUint32(p, true); p += 4; v = b.subarray(p, p + L); p += L; break; }
      default: throw new B3DError('Неизвестный тип данных в файле (' + tag + ').');
    }
    if (p > b.length) throw new B3DError('Файл обрезан.');
    const kids = [];
    if (nc > b.length) throw new B3DError('Файл повреждён.');
    for (let i = 0; i < nc; i++) { const r = node(p, depth + 1); kids.push(r.n); p = r.p; }
    return { n: { name: names[ni] != null ? names[ni] : '#' + ni, tag, val: v, kids }, p };
  }
  return node(start, 0).n;
}

const kid = (n, name) => { if (!n) return null; for (const k of n.kids) if (k.name === name) return k; return null; };
const val = (n, name, d) => { const k = kid(n, name); return k && k.val != null ? k.val : d; };

// ---------- геометрия ----------
const qmul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
function rot(q, v) {
  const x = q[0], y = q[1], z = q[2], w = q[3];
  const cx = y * v[2] - z * v[1] + w * v[0], cy = z * v[0] - x * v[2] + w * v[1], cz = x * v[1] - y * v[0] + w * v[2];
  return [v[0] + 2 * (y * cz - z * cy), v[1] + 2 * (z * cx - x * cz), v[2] + 2 * (x * cy - y * cx)];
}
const IDENT = { p: [0, 0, 0], q: [0, 0, 0, 1] };
function localTr(o) {
  const t = kid(o, 'Trans');
  if (!t) return IDENT;
  return { p: [val(t, 'X', 0), val(t, 'Y', 0), val(t, 'Z', 0)], q: [val(t, 'Rx', 0), val(t, 'Ry', 0), val(t, 'Rz', 0), val(t, 'Rw', 1)] };
}
function compose(par, loc) {
  const r = rot(par.q, loc.p);
  return { p: [par.p[0] + r[0], par.p[1] + r[1], par.p[2] + r[2]], q: qmul(par.q, loc.q) };
}
function applyTr(tr, v) { const r = rot(tr.q, v); return [tr.p[0] + r[0], tr.p[1] + r[1], tr.p[2] + r[2]]; }

function* walkObjs(node, parent) {
  for (const k of node.kids) {
    if (k.name === 'Obj') {
      const w = compose(parent, localTr(k));
      yield { o: k, w, parent: node };
      yield* walkObjs(k, w);
    } else if (k.name === 'Objs') {
      yield* walkObjs(k, parent);
    }
  }
}

// Контур: u32 число сегментов; круг = метка 17 + центр и радиус (29 байт); отрезок = метка 16 + x1 y1 x2 y2 (33 байта);
// дуга = метка 18 + центр, начало, конец (6 чисел) + байт направления (0 — по часовой), 50 байт.
// Дугу заменяем короткими отрезками (ошибка меньше 0.1 мм). Пятый элемент сегмента — промежуточные точки.
function arcPoints(cx, cy, x1, y1, x2, y2, cw) {
  const a1 = Math.atan2(y1 - cy, x1 - cx), a2 = Math.atan2(y2 - cy, x2 - cx);
  let sw = a2 - a1;
  if (cw) { while (sw > 0) sw -= 2 * Math.PI; while (sw <= -2 * Math.PI) sw += 2 * Math.PI; }
  else { while (sw < 0) sw += 2 * Math.PI; while (sw >= 2 * Math.PI) sw -= 2 * Math.PI; }
  const r = Math.hypot(x1 - cx, y1 - cy);
  const step = r > 0.2 ? 2 * Math.acos(Math.max(0, 1 - 0.1 / r)) : Math.PI / 2;
  const n = Math.max(2, Math.ceil(Math.abs(sw) / Math.min(step, Math.PI / 12)));
  const pts = [];
  for (let i = 1; i < n; i++) { const a = a1 + sw * i / n; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
  return pts;
}
function readSegments(bytes) {
  if (!bytes || bytes.length < 4) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = dv.getUint32(0, true);
  const segs = [];
  let o = 4;
  for (let i = 0; i < n; i++) {
    const t = bytes[o];
    if (t === 16 && o + 33 <= bytes.length) {
      segs.push([dv.getFloat64(o + 1, true), dv.getFloat64(o + 9, true), dv.getFloat64(o + 17, true), dv.getFloat64(o + 25, true), []]);
      o += 33;
    } else if (t === 18 && o + 50 <= bytes.length) {
      const f = []; for (let k = 0; k < 6; k++) f.push(dv.getFloat64(o + 1 + k * 8, true));
      const cw = bytes[o + 49] === 0;
      segs.push([f[2], f[3], f[4], f[5], arcPoints(f[0], f[1], f[2], f[3], f[4], f[5], cw)]);
      o += 50;
    } else if (t === 17 && o + 29 <= bytes.length) {
      // Круг: центр, радиус и 4 байта цвета (29 байт). Замыкаем сами, пятый элемент — все точки, шестой — «целый контур».
      const cx = dv.getFloat64(o + 1, true), cy = dv.getFloat64(o + 9, true), r = Math.abs(dv.getFloat64(o + 17, true));
      if (!(r > 0)) return null;
      const n = Math.max(16, Math.ceil(Math.PI / Math.acos(Math.max(0, 1 - 0.1 / r)) || 16));
      const pts = [];
      for (let k = 1; k < n; k++) { const a = 2 * Math.PI * k / n; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
      segs.push([cx + r, cy, cx + r, cy, pts, true, [cx, cy, r]]);
      o += 29;
    } else return null; // другие кривые пока не поддерживаем
  }
  return o === bytes.length ? segs : null;
}

// Склеиваем сегменты в замкнутые контуры по совпадающим концам.
function chainLoops(segs) {
  const eq = (a, b, c, d) => Math.abs(a - c) < 0.01 && Math.abs(b - d) < 0.01;
  const left = segs.slice(), loops = [];
  while (left.length) {
    const s = left.shift();
    const pts = [[s[0], s[1]]];
    for (const m of s[4] || []) pts.push(m);
    if (s[5]) { loops.push(pts); continue; } // круг — уже замкнутый контур
    let cx = s[2], cy = s[3];
    for (let guard = 0; guard < 100000; guard++) {
      if (eq(cx, cy, pts[0][0], pts[0][1])) break;
      let found = -1, rev = false;
      for (let i = 0; i < left.length; i++) {
        if (eq(left[i][0], left[i][1], cx, cy)) { found = i; break; }
        if (eq(left[i][2], left[i][3], cx, cy)) { found = i; rev = true; break; }
      }
      if (found < 0) break;
      const t = left.splice(found, 1)[0];
      pts.push([cx, cy]);
      const mids = (t[4] || []).slice();
      if (rev) { mids.reverse(); for (const m of mids) pts.push(m); cx = t[0]; cy = t[1]; }
      else { for (const m of mids) pts.push(m); cx = t[2]; cy = t[3]; }
    }
    loops.push(pts);
  }
  return loops;
}
const area = (pts) => { let a = 0; for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1]; } return Math.abs(a / 2); };

const r1 = (v) => Math.round(v * 10) / 10;
const r3 = (v) => Math.round(v * 1000) / 1000;
const v3r1 = (v) => [r1(v[0]) + 0, r1(v[1]) + 0, r1(v[2]) + 0];

export function classifyFastener(name) {
  const n = (name || '').toLowerCase();
  const has = (...a) => a.some((s) => n.indexOf(s) >= 0);
  if (has('петл', 'hinge')) return 'Петля';
  if (has('направл', 'slide', 'rail')) return 'Направляющая';
  if (has('ручк', 'handle')) return 'Ручка';
  if (has('саморез', 'screw', 'шуруп')) return 'Саморез';
  if (has('доводчик', 'damper')) return 'Доводчик';
  if (has('конфирмат', 'confirmat', 'евровинт')) return 'Конфирмат';
  if (has('эксцентрик', 'cam')) return 'Эксцентрик';
  if (has('стяжка', 'minifix')) return 'Стяжка';
  if (has('ножк', 'leg')) return 'Ножка';
  if (has('полкодерж', 'shelf', 'pk5')) return 'Держатель полки';
  if (has('шкант', 'dowel')) return 'Шкант';
  return 'Фурнитура';
}

// ---------- сборка JSON для приложения ----------
function convert(root, notes) {
  const model = kid(root, 'Model');
  if (!model) throw new B3DError('В файле нет модели.');
  const lib = new Map();
  const fl = kid(root, 'FurnList');
  if (fl) for (const f of fl.kids) { const id = val(f, 'FastID', null); if (id != null) lib.set(id, f); }

  const parts = [], fasteners = [], holes = [], dims = [];
  const holeSeen = new Set(), fastSeen = new Map();
  const unsupported = { contours: 0, cuts: 0 };

  for (const { o, w, parent } of walkObjs(model, IDENT)) {
    const type = val(o, 'Type', 0);

    if (type === 4002) {
      const segs = readSegments(val(o, 'Contour', null));
      const T = val(o, 'Thick', 0);
      let poly, polyHoles = [], W, H, mnx, mny;
      if (segs && segs.length) {
        const xs = [], ys = [];
        for (const s of segs) { xs.push(s[0], s[2]); ys.push(s[1], s[3]); for (const m of s[4]) { xs.push(m[0]); ys.push(m[1]); } }
        mnx = Math.min(...xs); mny = Math.min(...ys);
        W = Math.max(...xs) - mnx; H = Math.max(...ys) - mny;
        const loops = chainLoops(segs).sort((a, b) => area(b) - area(a));
        const sh = (l) => l.map((p) => [r3(p[0] - mnx), r3(p[1] - mny)]);
        poly = sh(loops[0]);
        for (let i = 1; i < loops.length; i++) polyHoles.push(sh(loops[i]));
      } else {
        unsupported.contours++;
        mnx = 0; mny = 0; W = val(o, 'Length', 0); H = val(o, 'Width', 0);
        poly = [[0, 0], [W, 0], [W, H], [0, H]];
      }
      const origin = applyTr(w, [mnx, mny, 0]);
      const corners = [];
      for (const a of [0, W]) for (const b of [0, H]) for (const c of [0, T]) corners.push(applyTr({ p: origin, q: w.q }, [a, b, c]));
      const mn = [0, 1, 2].map((i) => Math.min(...corners.map((c) => c[i])));
      const mx = [0, 1, 2].map((i) => Math.max(...corners.map((c) => c[i])));
      const ax = rot(w.q, [1, 0, 0]), ay = rot(w.q, [0, 1, 0]), az = rot(w.q, [0, 0, 1]);
      const O = (v) => ({ x: r3(v[0]) + 0, y: r3(v[1]) + 0, z: r3(v[2]) + 0 });
      const edges = [];
      const butts = kid(o, 'Butts');
      if (butts) butts.kids.forEach((b, i) => {
        const mat = val(b, 'Mat', '');
        if (mat) edges.push({ side: 'butt_' + (i + 1), material: mat, thickness: Math.round(val(b, 'Thick', 0)) });
      });
      // Резы из Базиса. Толщина реза решает, что это:
      //   ~0 — паз по траектории (сечение вдоль линии), глубина в параметрах;
      //   на всю толщину детали — вырез насквозь (part.cuts), в приложении подсвечивается жёлтым;
      //   меньше толщины — карман по контуру (круглый или многоугольный).
      const pockets = [], cutouts = [];
      const cuts = kid(o, 'Cuts');
      if (cuts) for (const cu of cuts.kids) {
        const sec = readSegments(val(cu, 'Contour', null));
        const th = Math.abs(val(cu, 'Thickness', 0));
        const face = val(cu, 'Front', false) ? 'B' : 'A';
        if (!sec || !sec.length) { unsupported.cuts++; continue; }
        if (th < 0.2) {
          const trj = readSegments(val(cu, 'Trajectory', null));
          if (!trj || trj.length !== 1 || trj[0][4].length || sec.some((q) => q[4].length)) { unsupported.cuts++; continue; }
          const pr = kid(cu, 'Params');
          const depth = val(pr, 'depth', 0);
          const sx = sec.flatMap((q) => [q[0], q[2]]), sy = sec.flatMap((q) => [q[1], q[3]]);
          const sx0 = Math.min(...sx), sx1 = Math.max(...sx), sy1 = Math.max(...sy);
          const t = trj[0];
          const dx = t[2] - t[0], dy = t[3] - t[1], len = Math.hypot(dx, dy);
          if (!(len > 0) || !(depth > 0)) { unsupported.cuts++; continue; }
          const ux = dx / len, uy = dy / len, nx = -uy, ny = ux;
          const P = (a, b) => [r3(t[0] + ux * a + nx * b - mnx) + 0, r3(t[1] + uy * a + ny * b - mny) + 0];
          pockets.push({
            t: 'poly', face: sy1 >= T - 0.01 ? 'B' : 'A', depth: r3(depth),
            pts: [P(0, sx0), P(0, sx1), P(len, sx1), P(len, sx0)],
            name: val(cu, 'Name', ''), len: r3(len)
          });
          continue;
        }
        const shift = (l) => l.map((q) => [r3(q[0] - mnx) + 0, r3(q[1] - mny) + 0]);
        if (th >= T - 0.5) {
          for (const lp of chainLoops(sec)) if (lp.length >= 3) cutouts.push({ pts: shift(lp), depth: r1(th), name: val(cu, 'Name', '') });
        } else if (sec.length === 1 && sec[0][5] && sec[0][6]) {
          const c = sec[0][6];
          pockets.push({ t: 'circle', x: r3(c[0] - mnx) + 0, y: r3(c[1] - mny) + 0, r: r3(c[2]), face, depth: r1(th), name: val(cu, 'Name', '') });
        } else {
          for (const lp of chainLoops(sec)) if (lp.length >= 3) pockets.push({ t: 'poly', pts: shift(lp), face, depth: r1(th), name: val(cu, 'Name', '') });
        }
      }
      const grain = val(o, 'TexDir', 0) || (W > H ? 1 : 2);
      const part = {
        id: parts.length, code: val(o, 'Des', '') || ('D-' + String(parts.length + 1).padStart(3, '0')),
        position: String(val(o, 'ArtPos', '')), name: val(o, 'Name', '') || ('Деталь ' + (parts.length + 1)),
        L: Math.round(W), W: Math.round(H), T, material: val(o, 'Mat', ''), qty: 1,
        pos: { x: Math.round(w.p[0]), y: Math.round(w.p[1]), z: Math.round(w.p[2]) },
        gab: { w: Math.round(mx[0] - mn[0]), h: Math.round(mx[1] - mn[1]), d: Math.round(mx[2] - mn[2]) },
        gabMin: { x: Math.round(mn[0]), y: Math.round(mn[1]), z: Math.round(mn[2]) },
        grain,
        placement: { origin: O(origin), ax: O(ax), ay: O(ay), az: O(az) },
        edges, polyHoles, poly
      };
      if (pockets.length) part.pockets = pockets;
      if (cutouts.length) part.cuts = cutouts;
      const n = notesOf(o); if (n) part.notes = n;
      parts.push(part);
    }

    if (type === 9000) {
      // Размер: начало (ea), конец (eb) по оси X узла на длину Size; линия размера смещена по оси Y на Length.
      const size = val(o, 'Size', 0) || val(o, 'Value', 0), off = val(o, 'Length', 0);
      if (size) {
        const ea = applyTr(w, [0, 0, 0]), eb = applyTr(w, [size, 0, 0]);
        const dy = rot(w.q, [0, off, 0]);
        const c = val(o, 'Color', 0), hex = (n) => n.toString(16).padStart(2, '0'); // цвет в Базисе хранится как BGR
        dims.push({
          value: r1(val(o, 'Value', size)),
          a: [ea[0] + dy[0], ea[1] + dy[1], ea[2] + dy[2]].map((x) => r3(x) + 0),
          b: [eb[0] + dy[0], eb[1] + dy[1], eb[2] + dy[2]].map((x) => r3(x) + 0),
          ea: ea.map((x) => r3(x) + 0), eb: eb.map((x) => r3(x) + 0),
          col: '#' + hex(c & 255) + hex((c >> 8) & 255) + hex((c >> 16) & 255)
        });
      }
    }

    // Отверстия и фурнитура: узел 3001 ссылается на библиотечную запись (FastID) со списком отверстий.
    if (type === 3001) {
      const f = lib.get(val(o, 'FastID', null));
      const hs = f && kid(f, 'Holes');
      if (!hs) continue;
      const secs = [];
      for (const h of hs.kids) {
        const rad = val(h, 'Radius', 0), d = rad * 2;
        if (d < 1.5) continue;
        const p = applyTr(w, [val(h, 'X', 0), val(h, 'Y', 0), val(h, 'Z', 0)]);
        const dr = rot(w.q, [val(h, 'DirX', 0), val(h, 'DirY', 0), val(h, 'DirZ', 0)]);
        const key = Math.round(p[0] * 10) + '_' + Math.round(p[1] * 10) + '_' + Math.round(p[2] * 10) + '_' + Math.round(d * 10);
        const fname = (val(f, 'Name', '') || '').split(/\r\n|\r|\n/)[0];
        if (!holeSeen.has(key)) {
          holeSeen.add(key);
          holes.push({ pos: v3r1(p), dir: dr.map((x) => Math.round(x * 1000) / 1000 + 0), diameter: r1(d), depth: r1(val(h, 'Depth', 0)), name: fname });
        }
        secs.push({ p: v3r1(p), d: dr.map((x) => Math.round(x * 1000) / 1000 + 0), r: r1(d / 2), len: r1(val(h, 'Depth', 0)) });
      }
      if (!secs.length) continue;
      let nm = val(f, 'Name', '') || '', article = '';
      const parts2 = nm.split(/\r\n|\r|\n/);
      if (parts2.length > 1) { nm = parts2[0]; article = parts2.slice(1).join(' ').trim(); }
      const fkey = nm + '_' + secs[0].p.join(',');
      const seen = fastSeen.get(fkey);
      if (seen) { seen.count = (seen.count || 1) + 1; continue; }
      const c = [0, 1, 2].map((i) => Math.round(secs.reduce((s, q) => s + q.p[i], 0) / secs.length));
      const fo = { id: fasteners.length, name: nm, type: classifyFastener(nm), sections: secs, pos: { x: c[0], y: c[1], z: c[2] } };
      if (article) fo.article = article;
      fastSeen.set(fkey, fo);
      fasteners.push(fo);
    }
  }

  // Ближайшие детали к фурнитуре (как делает скрипт экспорта).
  for (const f of fasteners) {
    let b1 = Infinity, b2 = Infinity, c1 = '', c2 = '';
    for (const p of parts) {
      const dx = f.pos.x - p.pos.x, dy = f.pos.y - p.pos.y, dz = f.pos.z - p.pos.z, d = dx * dx + dy * dy + dz * dz;
      if (d < b1) { b2 = b1; c2 = c1; b1 = d; c1 = p.code; } else if (d < b2) { b2 = d; c2 = p.code; }
    }
    if (c1) f.ownerCode = c1;
    if (c2) f.neighborCode = c2;
  }

  const meta = kid(root, 'ModelParams');
  return {
    version: 7, source: 'b3d', exportDate: new Date().toISOString(),
    projectName: val(meta, 'Name', ''), projectCode: val(meta, 'Des', ''),
    parts, fasteners, holes, dims,
    _debug: 'B3D: деталей ' + parts.length + ', фурнитуры ' + fasteners.length + ', отверстий ' + holes.length +
      (unsupported.contours || unsupported.cuts ? ' | не прочитано: контуров ' + unsupported.contours + ', пазов ' + unsupported.cuts : '')
  };
}

// Заметки к объекту Базиса — обычный текст; RTF/HTML не показываем.
function notesOf(o) {
  const pr = kid(o, 'Params');
  const n = pr && kid(pr, 'ObjectNotes');
  if (!n || typeof n.val !== 'string') return '';
  const s = n.val.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  if (!s || s.length > 65536 || /^\s*\{\\rtf/i.test(s) || /^\s*(<!doctype\s+html|<html\b)/i.test(s)) return '';
  return s;
}

// Главная функция: ArrayBuffer/Uint8Array файла .b3d → объект как у скрипта экспорта.
export async function parseB3D(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 64 || bytes.length > MAX_FILE) throw new B3DError('Файл слишком маленький или слишком большой.');
  if (String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) !== 'BZ85') throw new B3DError('Это не файл БАЗИС (.b3d).');
  if (typeof DecompressionStream === 'undefined') throw new B3DError('Это устройство не умеет распаковывать файлы. Обновите систему или браузер.');
  const model = await findModelStream(bytes);
  const { names, offset } = readNames(model);
  const root = parseTree(model, offset, names);
  if (root.name !== 'Document') throw new B3DError('Неожиданное устройство файла.');
  return convert(root);
}

export function isB3DName(name) { return /\.b3d$/i.test(name || ''); }
