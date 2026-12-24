// ============================================================
// ПОРЯДОК СБОРКИ И ФУРНИТУРА ПО МЕСТАМ
// Коды деталей в Базисе не равны шкафам: один код бывает в разных местах,
// а детали одного ящика — под разными кодами. Поэтому считаем по положению.
// ============================================================
import { cleanName } from './stats.js';

const near = (v, a, b) => Math.max(a - v, 0, v - b); // насколько v вне отрезка [a, b]

export const STAGES = ['Корпус', 'Планки и цоколь', 'Ящики', 'Фасады'];

// Что это за деталь: stage — этап, rank — место внутри этапа.
function kindOf(p) {
  const n = String(p.name || '').toLowerCase().replace(/ё/g, 'е');
  const s = [0, 1, 2].map(i => p.max[i] - p.min[i]);
  const thin = s.indexOf(Math.min(...s)); // 0 — стоит боком, 1 — лежит, 2 — смотрит вперёд
  if (/фальшпанел/.test(n) && /ящик/.test(n)) return { stage: 2, rank: 4 };
  if (/фасад|двер|фронтал/.test(n)) return { stage: 3, rank: 0 };
  if (/ящик/.test(n)) return { stage: 2, rank: /дно/.test(n) ? 0 : /бок/.test(n) ? 1 : /задн/.test(n) ? 2 : 3 };
  if (/цокол|накл|нак\.? |фальш|плинтус|карниз/.test(n)) return { stage: 1, rank: 0 };
  if (/планк|царг/.test(n)) return { stage: 0, rank: 3, rail: true };
  if (/хдф|двп|задн/.test(n)) return { stage: 0, rank: 4 };
  if (/полк/.test(n)) return { stage: 0, rank: 5 };
  if (/дно|низ|основан/.test(n)) return { stage: 0, rank: 0, base: true };
  if (/крыш|верх|топ|столешн/.test(n)) return { stage: 0, rank: 2 };
  if (/бок|стойк|стенк|перегород/.test(n)) return { stage: 0, rank: 1 };
  return { stage: 0, rank: thin === 0 ? 1 : thin === 1 ? 5 : 4 };
}

// parts: [{ id, name, min: [x,y,z], max: [x,y,z] }] в миллиметрах, y — вверх.
// Возвращает [{ id, stage }] в порядке сборки: корпуса снизу вверх и слева направо
// (дно, бока, верх, планки, задняя стенка, полки), затем планки, ящики, фасады.
export function assemblyPlan(parts) {
  const list = parts.map((p, i) => ({ ...kindOf(p), p, i, c: [0, 1, 2].map(k => (p.min[k] + p.max[k]) / 2) }));
  const flat = (d, base) => Math.max(near(d.c[0], base.p.min[0], base.p.max[0]), near(d.c[2], base.p.min[2], base.p.max[2]));
  const sides = list.filter(d => d.stage === 0 && d.rank === 1);
  // «Дно» между двумя боками по высоте — это внутренняя полка, а не начало нового корпуса.
  list.forEach(d => {
    if (d.base && sides.some(s => s.p.min[1] + 50 < d.c[1] && d.c[1] < s.p.max[1] - 50 && flat(s, d) <= 40)) { d.base = false; d.rank = 5; }
  });
  const bases = list.filter(d => d.base), boxes = list.filter(d => d.stage === 2 && d.rank === 0);
  const pick = (d, anchors, score, limit) => {
    let best = null, bs = Infinity;
    anchors.forEach(a => { const f = flat(d, a); if (f > limit) return; const v = score(a, f); if (v < bs) { bs = v; best = a; } });
    return best;
  };
  list.forEach(d => {
    if (d.stage === 0 && !d.base) {
      d.home = pick(d, bases.filter(a => d.c[1] >= a.c[1] + (d.rank === 2 ? 50 : -20)), (a, f) => f * 50 + Math.max(0, d.p.min[1] - a.p.min[1]), 120);
      // длинная планка поперёк нескольких корпусов — отделка, её ставят после них
      if (d.rail && (!d.home || d.p.max[0] - d.p.min[0] > (d.home.p.max[0] - d.home.p.min[0]) * 1.3 && d.p.max[2] - d.p.min[2] < 200)) { d.stage = 1; d.home = null; }
    } else if (d.stage === 2 && d.rank) d.home = pick(d, boxes, (a, f) => f * 5 + Math.abs(d.p.min[1] - a.p.min[1]), 120);
    if (d.base || (d.stage === 2 && !d.rank)) d.home = d;
  });
  // Невысокая перегородка внутри корпуса ставится после его боков и верха, вместе с полками.
  const tall = new Map();
  sides.forEach(d => { if (d.home) tall.set(d.home, Math.max(tall.get(d.home) || 0, d.p.max[1] - d.p.min[1])); });
  sides.forEach(d => { if (d.home && d.p.max[1] - d.p.min[1] < tall.get(d.home) * 0.85) d.rank = 5; });
  const key = d => {
    const h = d.home || d, lost = d.home ? 0 : 1, y = Math.round(h.p.min[1] / 300), x = Math.round(h.p.min[0] / 50);
    const place = d.stage === 0 ? [lost, y, x, h.p.min[2], h.i] : d.stage === 2 ? [lost, x, h.p.min[1], h.i] : [0, x, d.p.min[1], 0];
    return [d.stage, ...place, d.rank, ...(d.rank === 5 ? [d.p.min[1], d.p.min[0]] : [d.p.min[0], d.p.min[1]]), d.i];
  };
  const keyed = list.map(d => ({ d, k: key(d) }));
  keyed.sort((a, b) => { for (let i = 0; i < Math.min(a.k.length, b.k.length); i++) if (a.k[i] !== b.k[i]) return a.k[i] - b.k[i]; return 0; });
  return keyed.map(({ d }) => ({ id: d.p.id, stage: d.stage }));
}

// Какие детали соединяет каждый крепёж. В файле Базиса этого нет, поэтому смотрим,
// в какие детали входят его отверстия. boxes: Map(id -> { min, max }) в миллиметрах.
export function fastenerLinks(fasteners, boxes) {
  const all = [...boxes].map(([id, b]) => ({ id, min: b.min, max: b.max }));
  const inside = (q, e) => all.filter(b => q.every((v, k) => v >= b.min[k] - e && v <= b.max[k] + e)).map(b => b.id);
  return (fasteners || []).map(f => {
    const ids = new Set(), secs = (f.sections || []).filter(s => s && s.p && s.d);
    secs.forEach(s => {
      const at = t => s.p.map((v, k) => v + s.d[k] * t);
      inside(at((s.len || 1) / 2), 0.3).forEach(id => ids.add(id));
      if (secs.length === 1) inside(at(-3), 0.3).forEach(id => ids.add(id)); // деталь с другой стороны
    });
    if (!ids.size) { // отверстие чуть мимо детали — берём ближайшую
      const q = secs.length ? secs[0].p : f.pos ? [f.pos.x, f.pos.y, f.pos.z] : null;
      let best = null, bd = 20;
      if (q) all.forEach(b => { const d = Math.hypot(...q.map((v, k) => near(v, b.min[k], b.max[k]))); if (d < bd) { bd = d; best = b.id; } });
      if (best !== null) ids.add(best);
    }
    return { name: cleanName(f.name || f.type), count: f.count || 1, ids: [...ids] };
  });
}

// Детали, скреплённые с данной.
export function neighborsOf(id, links) {
  const out = new Set();
  links.forEach(l => { if (l.ids.includes(id)) l.ids.forEach(v => { if (v !== id) out.add(v); }); });
  return [...out];
}

function tally(links) {
  const m = new Map();
  links.forEach(l => m.set(l.name, (m.get(l.name) || 0) + l.count));
  return [...m].map(([name, count]) => ({ name, count })).sort((x, y) => y.count - x.count || x.name.localeCompare(y.name));
}

// Крепёж набора деталей: inside — целиком внутри набора, outside — соединяет с деталью снаружи.
export function hardwareOf(ids, links) {
  const set = new Set(ids), mine = links.filter(l => l.ids.some(v => set.has(v)));
  return { inside: tally(mine.filter(l => l.ids.every(v => set.has(v)))), outside: tally(mine.filter(l => !l.ids.every(v => set.has(v)))) };
}

// Крепёж по шагам: ставится, когда на месте все его детали. Вернёт Map(id детали шага -> список).
export function hardwareBySteps(order, links) {
  const at = new Map(order.map((id, i) => [id, i])), steps = new Map();
  links.forEach(l => {
    if (!l.ids.length || l.ids.some(v => !at.has(v))) return;
    const id = order[Math.max(...l.ids.map(v => at.get(v)))];
    if (!steps.has(id)) steps.set(id, []);
    steps.get(id).push(l);
  });
  steps.forEach((v, k) => steps.set(k, tally(v)));
  return steps;
}
