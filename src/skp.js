// Чтение файлов SketchUp (.skp) для ПРОСМОТРА: панели корпуса из модели → проект в формате Aivo Scan.
// Сам файл разбирает открытая библиотека OpenSKP (MIT, vendor/openskp.min.js, сборка только parseSkp);
// здесь — правила: что считать деталью, размеры, положение, контур, материал.
// Из SketchUp не берём фурнитуру, технику и посуду: только панели. Сканировать такие детали нельзя
// (кодов, как у Базиса, в файле нет), поэтому проект помечается viewOnly.

export class SkpError extends Error {}

const IN = 25.4; // SketchUp хранит дюймы
const MAX_FILE = 128 * 1024 * 1024;

// матрица в OpenSKP: 13 чисел — поворот 3×3 по строкам (a[0..8]), сдвиг (a[9..11]), масштаб.
// Проверено на файлах: только так вложенные детали встают на место (хдф сзади, фасады спереди).
function mat4(a) {
  return [a[0], a[3], a[6], 0, a[1], a[4], a[7], 0, a[2], a[5], a[8], 0, a[9], a[10], a[11], 1];
}
function mul(a, b) {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
    o[c * 4 + r] = s;
  }
  return o;
}
const apply = (M, v) => [
  M[0] * v[0] + M[4] * v[1] + M[8] * v[2] + M[12],
  M[1] * v[0] + M[5] * v[1] + M[9] * v[2] + M[13],
  M[2] * v[0] + M[6] * v[1] + M[10] * v[2] + M[14]];
const IDENT = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
// SketchUp: Z вверх. Приложение (как Базис): Y вверх. (x, y, z) → (x, z, -y) — поворот без зеркала.
const toApp = (v) => [v[0], v[2], -v[1]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (v) => Math.hypot(v[0], v[1], v[2]);
const unit = (v) => { const l = len(v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const r1 = (v) => Math.round(v * 10) / 10;
const r3 = (v) => Math.round(v * 1000) / 1000;

function localBox(def) {
  const a = [Infinity, Infinity, Infinity], b = [-Infinity, -Infinity, -Infinity];
  for (const v of def.vertices) {
    const p = [v.x, v.y, v.z];
    for (let i = 0; i < 3; i++) { if (p[i] < a[i]) a[i] = p[i]; if (p[i] > b[i]) b[i] = p[i]; }
  }
  return def.vertices.length ? { min: a, max: b } : null;
}

// Контур самой большой грани, перпендикулярной толщине: внешний контур и внутренние вырезы.
function faceLoops(def, iu, iv, it, min, su, sv) {
  const vmap = new Map();
  for (const v of def.vertices) vmap.set(v.id, v);
  const emap = new Map();
  for (const e of def.edges) emap.set(e.id, e);
  let best = null, bestArea = 0;
  const flats = []; // все плоские грани поперёк толщины: нужны, чтобы отличить глухую чашку от сквозного отверстия
  for (const f of def.faces) {
    if (f.hidden || !f.loops || !f.loops.length) continue;
    const n = [Math.abs(f.normal[0]), Math.abs(f.normal[1]), Math.abs(f.normal[2])];
    if (n[it] < 0.99) continue;
    const loop = f.loops[0];
    const pts = [];
    let tRaw = null;
    for (const ce of loop) {
      const e = emap.get(ce.edgeId);
      if (!e) continue;
      const v = vmap.get(ce.orientation ? e.v1Id : e.v2Id) || vmap.get(e.v1Id);
      if (v) { pts.push([(([v.x, v.y, v.z])[iu] - min[iu]) * su, (([v.x, v.y, v.z])[iv] - min[iv]) * sv]); tRaw = ([v.x, v.y, v.z])[it]; }
    }
    if (pts.length < 3) continue;
    flats.push({ t: tRaw, u0: Math.min(...pts.map((q) => q[0])), u1: Math.max(...pts.map((q) => q[0])), v0: Math.min(...pts.map((q) => q[1])), v1: Math.max(...pts.map((q) => q[1])) });
    let ar = 0;
    for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; ar += p[0] * q[1] - q[0] * p[1]; }
    ar = Math.abs(ar / 2);
    if (ar > bestArea) {
      bestArea = ar;
      const holes = [];
      for (let li = 1; li < f.loops.length; li++) {
        const hp = [];
        for (const ce of f.loops[li]) {
          const e = emap.get(ce.edgeId);
          if (!e) continue;
          const v = vmap.get(ce.orientation ? e.v1Id : e.v2Id) || vmap.get(e.v1Id);
          if (v) hp.push([(([v.x, v.y, v.z])[iu] - min[iu]) * su, (([v.x, v.y, v.z])[iv] - min[iv]) * sv]);
        }
        if (hp.length >= 3) holes.push(hp);
      }
      best = { pts, holes, tBest: tRaw };
    }
  }
  if (best) best.flats = flats;
  return best;
}

const HARDWARE_RE = /петл|ручк|направляющ|ножк|крепеж|крепёж|болт|винт|шуруп|шкант|эксцентрик|стяжк|доводчик|подъемник|подъёмник|газлифт|hinge|handle|slide|screw|\bleg\b|fastener|bolt|dowel/i;

const hex2 = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');

export async function parseSkpProject(input, opts) {
  opts = opts || {};
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 64 || bytes.length > MAX_FILE) throw new SkpError('Файл слишком маленький или слишком большой.');
  let lib;
  try { lib = await import('../vendor/openskp.min.js'); } catch (e) { throw new SkpError('Не загрузился модуль чтения SketchUp.'); }
  let model;
  try { model = lib.parseSkp(bytes); } catch (e) { throw new SkpError('Не удалось прочитать файл SketchUp: ' + (e && e.message ? e.message : 'неизвестный формат')); }

  const mats = model.materialsById;
  const found = [];
  const byName = (def) => /^панел/i.test(def.name || '');

  // 1) панели по имени «Панель…» (так называет детали плагин мебельщиков);
  // 2) если таких нет — любые «тонкие коробки» (толщина до 60 мм) без подкомпонентов
  function walk(def, M, mat, mode, depth) {
    if (depth > 30) return;
    for (const ins of def.instances) {
      const d = model.definitions.get(ins.refIdx);
      if (!d || ins.hidden) continue;
      if (ins.layer && /^holes?$/i.test(ins.layer)) continue;
      // фурнитуру (петли, ручки, направляющие, ножки, крепёж) не берём: в просмотре только панели
      if (HARDWARE_RE.test((ins.name || '') + ' ' + (d.name || ''))) continue;
      const W = mul(M, mat4(ins.matrix));
      const im = ins.materialId != null ? ins.materialId : mat;
      let take = false;
      if (mode === 'name') take = byName(d);
      else if (!d.instances.length && d.faces.length >= 6 && !/^hole/i.test(d.name || '')) {
        const bx = localBox(d);
        if (bx) {
          const dims = [0, 1, 2].map((i) => (bx.max[i] - bx.min[i]) * IN * len([W[i * 4], W[i * 4 + 1], W[i * 4 + 2]])).sort((x, y) => x - y);
          take = dims[0] >= 2 && dims[0] <= 60 && dims[1] >= 40 && dims[2] >= 100;
        }
      }
      if (take) found.push({ ins, d, W, im });
      else walk(d, W, im, mode, depth + 1);
    }
  }
  walk(model.root, IDENT, null, 'name', 0);
  if (!found.length) walk(model.root, IDENT, null, 'thin', 0);
  if (!found.length) throw new SkpError('В файле не нашлось деталей (панелей). Нужен корпус из панелей.');

  const parts = [];
  const counters = {};
  for (const { ins, d, W, im } of found) {
    const bx = localBox(d);
    if (!bx) continue;
    // три ребра коробки в мире (мм)
    const o = apply(W, bx.min);
    const edge = [0, 1, 2].map((i) => { const p = bx.min.slice(); p[i] = bx.max[i]; return sub(apply(W, p), o).map((x) => x * IN); });
    const dim = edge.map(len);
    const it = dim.indexOf(Math.min(...dim));
    const rest = [0, 1, 2].filter((i) => i !== it);
    const iu = dim[rest[0]] >= dim[rest[1]] ? rest[0] : rest[1];
    const iv = rest[0] === iu ? rest[1] : rest[0];
    const L = dim[iu], Wd = dim[iv], T = dim[it];
    const oMm = o.map((x) => x * IN);
    let Au = unit(edge[iu]), Av = unit(edge[iv]), At = unit(edge[it]);
    // правая система: ось толщины — векторное произведение осей панели
    let origin = oMm.slice();
    let az = cross(Au, Av);
    if (dot(az, At) < 0) origin = [origin[0] + edge[it][0], origin[1] + edge[it][1], origin[2] + edge[it][2]];
    const A = toApp(Au), B = toApp(Av), Z = toApp(az), O = toApp(origin);
    // габарит в мире
    const corners = [];
    for (const a of [0, 1]) for (const b of [0, 1]) for (const c of [0, 1]) {
      corners.push(toApp([oMm[0] + edge[0][0] * a + edge[1][0] * b + edge[2][0] * c, oMm[1] + edge[0][1] * a + edge[1][1] * b + edge[2][1] * c, oMm[2] + edge[0][2] * a + edge[1][2] * b + edge[2][2] * c]));
    }
    const mn = [0, 1, 2].map((i) => Math.min(...corners.map((c) => c[i]))), mx = [0, 1, 2].map((i) => Math.max(...corners.map((c) => c[i])));
    // контур
    const su = dim[iu] / ((bx.max[iu] - bx.min[iu]) || 1), sv = dim[iv] / ((bx.max[iv] - bx.min[iv]) || 1);
    let poly = [[0, 0], [r3(L), 0], [r3(L), r3(Wd)], [0, r3(Wd)]], polyHoles = [];
    const fl = faceLoops(d, iu, iv, it, bx.min, su, sv);
    let pockets = [];
    if (fl && fl.pts.length > 4 || fl && fl.holes.length) {
      poly = fl.pts.map((p) => [r3(p[0]), r3(p[1])]);
      const st = dim[it] / ((bx.max[it] - bx.min[it]) || 1);
      const flip = dot(az, At) < 0; // локальная ось Z детали направлена против оси толщины файла
      const zOf = (t) => (flip ? (bx.max[it] - t) : (t - bx.min[it])) * st;
      const Tl = dim[it];
      const faceSide = zOf(fl.tBest) > Tl / 2 ? 'B' : 'A';
      for (const h of fl.holes) {
        const hu0 = Math.min(...h.map((q) => q[0])), hu1 = Math.max(...h.map((q) => q[0]));
        const hv0 = Math.min(...h.map((q) => q[1])), hv1 = Math.max(...h.map((q) => q[1]));
        // дно чашки: плоская грань на промежуточной глубине, лежащая внутри отверстия по размеру
        const tol = 1.5;
        const bottom = (fl.flats || []).find((g) => Math.abs(zOf(g.t) - zOf(fl.tBest)) > 0.3 && Math.abs(zOf(g.t) - (faceSide === 'B' ? 0 : Tl)) > 0.3
          && Math.abs(g.u0 - hu0) < tol && Math.abs(g.u1 - hu1) < tol && Math.abs(g.v0 - hv0) < tol && Math.abs(g.v1 - hv1) < tol);
        const pts = h.map((q) => [r3(q[0]), r3(q[1])]);
        if (bottom) pockets.push({ t: 'poly', pts, face: faceSide, depth: r3(Math.abs(zOf(fl.tBest) - zOf(bottom.t))), name: 'чашка' });
        else polyHoles.push(pts);
      }
    }
    const mt = im != null ? mats.get(im) : null;
    const name = (ins.name || d.name || 'Деталь').trim();
    const block = (name.match(/№\s*(\d+)/) || [])[1] || '0';
    const key = block;
    counters[key] = (counters[key] || 0) + 1;
    const code = 'BL' + block.padStart(2, '0') + '_01_' + String(counters[key]).padStart(3, '0');
    const part = {
      id: parts.length, code, position: String(counters[key]), name: name.replace(/^№\s*\d+\s*/, '') || name,
      L: Math.round(L), W: Math.round(Wd), T: Math.round(T * 10) / 10, material: mt ? mt.name : '', qty: 1,
      pos: { x: Math.round(O[0]), y: Math.round(O[1]), z: Math.round(O[2]) },
      gab: { w: Math.round(mx[0] - mn[0]), h: Math.round(mx[1] - mn[1]), d: Math.round(mx[2] - mn[2]) },
      gabMin: { x: Math.round(mn[0]), y: Math.round(mn[1]), z: Math.round(mn[2]) },
      grain: L >= Wd ? 1 : 2,
      placement: {
        origin: { x: r3(O[0]), y: r3(O[1]), z: r3(O[2]) }, ax: { x: r3(A[0]), y: r3(A[1]), z: r3(A[2]) },
        ay: { x: r3(B[0]), y: r3(B[1]), z: r3(B[2]) }, az: { x: r3(Z[0]), y: r3(Z[1]), z: r3(Z[2]) }
      },
      edges: [], polyHoles, poly
    };
    if (pockets.length) part.pockets = pockets;
    if (mt && mt.color) part.color = '#' + hex2(mt.color.r) + hex2(mt.color.g) + hex2(mt.color.b);
    parts.push(part);
  }
  if (!parts.length) throw new SkpError('В файле нет деталей, которые можно показать.');
  return {
    version: 7, source: 'skp', viewOnly: true, exportDate: new Date().toISOString(),
    projectName: opts.title || '', parts, fasteners: [], holes: [], dims: [],
    _debug: 'SKP: деталей ' + parts.length + ' из ' + model.definitions.size + ' описаний (только просмотр)'
  };
}

export function isSkpName(name) { return /\.skp$/i.test(name || ''); }
