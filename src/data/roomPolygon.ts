/* ============================================================================
 * ФАЙЛ: src/data/roomPolygon.ts — Геометрия произвольного помещения и редактирование размеров с замками
 * ЗА ЧТО ОТВЕЧАЕТ: Описывает замкнутый многоугольник помещения (в метрах), считает его площадь,
 *   периметр и габариты, проверяет корректность (отсутствие самопересечений), выполняет точное
 *   отсечение линий и модулей 600×600 мм по контуру (для плана монтажа и 3D-вида), триангуляцию
 *   вогнутых фигур (Г/Т/П-образных и со скосами), поиск внутренней точки центра/угла для 3D-камеры
 *   и пересчёт вершин при редактировании длины любой стороны с соблюдением зафиксированных замков.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Точки вершин и флаги замков передаются из редактора
 *   src/components/RoomBuilderModal.tsx и сохраняются через src/utils/calcStorage.ts.
 * КАК ИЗМЕНИТЬ: Минимальная и максимальная длина стены задаются константами MIN_EDGE_M и MAX_EDGE_M.
 * ========================================================================= */

export type GrilyatoRoomType = "rect" | "custom";

export interface RoomPoint {
  x: number;
  y: number;
}

export interface CustomRoomContour {
  points: RoomPoint[];
  /** Флаг замка для каждой стороны: lockedEdges[i] относится к стороне points[i] → points[(i+1)%n]. */
  lockedEdges: boolean[];
}

export interface RoomBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

export interface NormalizedRoom {
  points: RoomPoint[];
  bounds: RoomBounds;
  area: number;
  perimeter: number;
  edgeLengths: number[];
}

export interface ResizeEdgeResult {
  ok: boolean;
  points: RoomPoint[];
  changedEdges: number[];
  error?: string;
}

export const MIN_EDGE_M = 0.2;
export const MAX_EDGE_M = 200;

const EPS = 1e-6;
const ORTHO_TOL = 1e-3;
const roundMm = (v: number) => Math.round(v * 1000) / 1000;

export function edgeLength(a: RoomPoint, b: RoomPoint): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** Знаковая площадь многоугольника (формула шнуровки). */
export function signedPolygonArea(points: readonly RoomPoint[]): number {
  const n = points.length;
  if (n < 3) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum * 0.5;
}

export function polygonArea(points: readonly RoomPoint[]): number {
  return Math.abs(signedPolygonArea(points));
}

export function polygonPerimeter(points: readonly RoomPoint[]): number {
  const n = points.length;
  if (n < 2) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += edgeLength(points[i], points[(i + 1) % n]);
  }
  return sum;
}

export function polygonBounds(points: readonly RoomPoint[]): RoomBounds {
  if (points.length === 0) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY),
  };
}

/** Сдвигает вершины так, чтобы minX = 0 и minY = 0, и возвращает метрики контура. */
export function normalizeRoomPoints(points: readonly RoomPoint[]): NormalizedRoom {
  const b = polygonBounds(points);
  const shifted = points.map((p) => ({
    x: roundMm(p.x - b.minX),
    y: roundMm(p.y - b.minY),
  }));
  const nb = polygonBounds(shifted);
  const edgeLengths = shifted.map((p, i) => edgeLength(p, shifted[(i + 1) % shifted.length]));
  return {
    points: shifted,
    bounds: nb,
    area: polygonArea(shifted),
    perimeter: edgeLengths.reduce((acc, v) => acc + v, 0),
    edgeLengths,
  };
}

/** Удаляет нулевые и строго коллинеарные (180°) промежуточные вершины при замыкании контура. */
export function simplifyClosedPolygon(raw: readonly RoomPoint[]): RoomPoint[] {
  const dedup: RoomPoint[] = [];
  for (const p of raw) {
    const rp = { x: roundMm(p.x), y: roundMm(p.y) };
    const prev = dedup[dedup.length - 1];
    if (!prev || edgeLength(prev, rp) > 0.01) dedup.push(rp);
  }
  while (dedup.length > 1 && edgeLength(dedup[0], dedup[dedup.length - 1]) <= 0.01) {
    dedup.pop();
  }
  if (dedup.length < 3) return dedup;

  let cur = dedup;
  let changed = true;
  while (changed && cur.length >= 3) {
    changed = false;
    const next: RoomPoint[] = [];
    const n = cur.length;
    for (let i = 0; i < n; i++) {
      const prev = cur[(i - 1 + n) % n];
      const p = cur[i];
      const nxt = cur[(i + 1) % n];
      const ax = p.x - prev.x;
      const ay = p.y - prev.y;
      const bx = nxt.x - p.x;
      const by = nxt.y - p.y;
      const la = Math.hypot(ax, ay);
      const lb = Math.hypot(bx, by);
      if (la < 0.01 || lb < 0.01) {
        changed = true;
        continue;
      }
      const cross = Math.abs(ax * by - ay * bx) / (la * lb);
      const dot = (ax * bx + ay * by) / (la * lb);
      // Удаляем только продолжение прямой линии вперёд (угол 180°), не острые возвраты
      if (cross < 1e-4 && dot > 0.999) {
        changed = true;
        continue;
      }
      next.push(p);
    }
    cur = next;
  }
  return cur;
}

function orient2d(a: RoomPoint, b: RoomPoint, c: RoomPoint): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function onSegment(a: RoomPoint, b: RoomPoint, p: RoomPoint, tol = 1e-5): boolean {
  return (
    Math.min(a.x, b.x) - tol <= p.x &&
    p.x <= Math.max(a.x, b.x) + tol &&
    Math.min(a.y, b.y) - tol <= p.y &&
    p.y <= Math.max(a.y, b.y) + tol
  );
}

/** Проверяет пересечение (включая касание и наложение) двух несмежных отрезков AB и CD. */
export function segmentsIntersect(a: RoomPoint, b: RoomPoint, c: RoomPoint, d: RoomPoint): boolean {
  const o1 = orient2d(a, b, c);
  const o2 = orient2d(a, b, d);
  const o3 = orient2d(c, d, a);
  const o4 = orient2d(c, d, b);

  if (((o1 > EPS && o2 < -EPS) || (o1 < -EPS && o2 > EPS)) && ((o3 > EPS && o4 < -EPS) || (o3 < -EPS && o4 > EPS))) {
    return true;
  }
  if (Math.abs(o1) <= EPS && onSegment(a, b, c)) return true;
  if (Math.abs(o2) <= EPS && onSegment(a, b, d)) return true;
  if (Math.abs(o3) <= EPS && onSegment(c, d, a)) return true;
  if (Math.abs(o4) <= EPS && onSegment(c, d, b)) return true;
  return false;
}

/** Проверяет, пересекает ли новый отрезок (from → to) уже построенную незамкнутую ломаную. */
export function wouldSegmentCrossChain(
  chain: readonly RoomPoint[],
  to: RoomPoint,
  closingToFirst = false,
): boolean {
  const n = chain.length;
  if (n < 2) return false;
  const from = chain[n - 1];
  if (edgeLength(from, to) < 0.05) return true;

  // Проверка обратного наложения на последний отрезок
  const prev = chain[n - 2];
  const ax = from.x - prev.x;
  const ay = from.y - prev.y;
  const bx = to.x - from.x;
  const by = to.y - from.y;
  const la = Math.hypot(ax, ay);
  const lb = Math.hypot(bx, by);
  if (la > EPS && lb > EPS) {
    const cross = Math.abs(ax * by - ay * bx) / (la * lb);
    const dot = (ax * bx + ay * by) / (la * lb);
    if (cross < 1e-4 && dot < -0.999) return true;
  }

  for (let i = 0; i < n - 2; i++) {
    if (closingToFirst && i === 0) continue;
    if (segmentsIntersect(from, to, chain[i], chain[i + 1])) return true;
  }

  if (closingToFirst && n >= 3) {
    // Проверка обратного наложения замыкающего ребра на первое ребро
    const p0 = chain[0];
    const p1 = chain[1];
    const cx = p1.x - p0.x;
    const cy = p1.y - p0.y;
    const dx = p0.x - from.x;
    const dy = p0.y - from.y;
    const lc = Math.hypot(cx, cy);
    const ld = Math.hypot(dx, dy);
    if (lc > EPS && ld > EPS) {
      const cross = Math.abs(cx * dy - cy * dx) / (lc * ld);
      const dot = (cx * dx + cy * dy) / (lc * ld);
      if (cross < 1e-4 && dot < -0.999) return true;
    }
  }
  return false;
}

/** Проверяет, что многоугольник простой (не самопересекается), без вырожденных сторон и с площадью ≥ 0,04 м². */
export function isSimplePolygon(points: readonly RoomPoint[], minEdge = 0.05): boolean {
  const n = points.length;
  if (n < 3) return false;
  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    if (!Number.isFinite(a.x) || !Number.isFinite(a.y)) return false;
    if (edgeLength(a, b) < minEdge) return false;
  }
  if (polygonArea(points) < 0.04) return false;
  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segmentsIntersect(a, b, points[j], points[(j + 1) % n])) return false;
    }
  }
  return true;
}

/** Внешняя единичная нормаль стороны i → (i+1)%n (в экранных координатах X вправо, Y вниз). */
export function outwardEdgeNormal(points: readonly RoomPoint[], edgeIdx: number): RoomPoint {
  const n = points.length;
  const a = points[edgeIdx];
  const b = points[(edgeIdx + 1) % n];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  // В координатах (X→, Y↓): signedArea > 0 — обход по часовой стрелке,
  // значит правая нормаль (−dy, dx) смотрит внутрь, а (dy, −dx) — наружу.
  const sign = signedPolygonArea(points) >= 0 ? 1 : -1;
  return { x: (sign * dy) / len, y: (-sign * dx) / len };
}

/** Принадлежность точки (x, y) внутренности простого многоугольника (ray casting). */
export function pointInPolygon(x: number, y: number, points: readonly RoomPoint[]): boolean {
  let inside = false;
  const n = points.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = points[i].x;
    const yi = points[i].y;
    const xj = points[j].x;
    const yj = points[j].y;
    const intersects = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

/** Минимальное расстояние от точки до границы многоугольника. */
export function distToPolygonBoundary(x: number, y: number, points: readonly RoomPoint[]): number {
  let best = Infinity;
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    const vx = b.x - a.x;
    const vy = b.y - a.y;
    const len2 = vx * vx + vy * vy;
    let t = 0;
    if (len2 > EPS) t = Math.max(0, Math.min(1, ((x - a.x) * vx + (y - a.y) * vy) / len2));
    const px = a.x + t * vx;
    const py = a.y + t * vy;
    const d = Math.hypot(x - px, y - py);
    if (d < best) best = d;
  }
  return best;
}

/** Отсекает горизонтальную прямую y = const по многоугольнику; возвращает внутренние интервалы [x1, x2]. */
export function clipHorizontalLineToPolygon(y: number, points: readonly RoomPoint[]): [number, number][] {
  const xs: number[] = [];
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    if ((a.y <= y && b.y > y) || (b.y <= y && a.y > y)) {
      const t = (y - a.y) / (b.y - a.y);
      xs.push(a.x + t * (b.x - a.x));
    }
  }
  xs.sort((u, v) => u - v);
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < xs.length; i += 2) {
    const x1 = xs[i];
    const x2 = xs[i + 1];
    if (x2 - x1 > 1e-4) out.push([x1, x2]);
  }
  return out;
}

/** Отсекает вертикальную прямую x = const по многоугольнику; возвращает внутренние интервалы [y1, y2]. */
export function clipVerticalLineToPolygon(x: number, points: readonly RoomPoint[]): [number, number][] {
  const ys: number[] = [];
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    if ((a.x <= x && b.x > x) || (b.x <= x && a.x > x)) {
      const t = (x - a.x) / (b.x - a.x);
      ys.push(a.y + t * (b.y - a.y));
    }
  }
  ys.sort((u, v) => u - v);
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < ys.length; i += 2) {
    const y1 = ys[i];
    const y2 = ys[i + 1];
    if (y2 - y1 > 1e-4) out.push([y1, y2]);
  }
  return out;
}

/** Точное отсечение многоугольника прямоугольником (алгоритм Сазерленда — Ходжмана). */
export function clipPolygonToRect(
  points: readonly RoomPoint[],
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): RoomPoint[] {
  const clipHalf = (
    poly: RoomPoint[],
    inside: (p: RoomPoint) => boolean,
    intersect: (a: RoomPoint, b: RoomPoint) => RoomPoint,
  ): RoomPoint[] => {
    if (poly.length === 0) return [];
    const out: RoomPoint[] = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const aIn = inside(a);
      const bIn = inside(b);
      if (aIn && bIn) {
        out.push(b);
      } else if (aIn && !bIn) {
        out.push(intersect(a, b));
      } else if (!aIn && bIn) {
        out.push(intersect(a, b));
        out.push(b);
      }
    }
    return out;
  };

  let cur = [...points];
  cur = clipHalf(
    cur,
    (p) => p.x >= x1,
    (a, b) => ({ x: x1, y: a.y + ((x1 - a.x) / (b.x - a.x || 1)) * (b.y - a.y) }),
  );
  cur = clipHalf(
    cur,
    (p) => p.x <= x2,
    (a, b) => ({ x: x2, y: a.y + ((x2 - a.x) / (b.x - a.x || 1)) * (b.y - a.y) }),
  );
  cur = clipHalf(
    cur,
    (p) => p.y >= y1,
    (a, b) => ({ x: a.x + ((y1 - a.y) / (b.y - a.y || 1)) * (b.x - a.x), y: y1 }),
  );
  cur = clipHalf(
    cur,
    (p) => p.y <= y2,
    (a, b) => ({ x: a.x + ((y2 - a.y) / (b.y - a.y || 1)) * (b.x - a.x), y: y2 }),
  );
  return cur;
}

/** Триангуляция простого (в том числе вогнутого) многоугольника методом отрезания ушей (для 3D). */
export function triangulatePolygon(points: readonly RoomPoint[]): [RoomPoint, RoomPoint, RoomPoint][] {
  const n = points.length;
  if (n < 3) return [];
  if (n === 3) return [[points[0], points[1], points[2]]];

  // Приводим к положительной знаковой площади (CCW в математической системе)
  const ccw = signedPolygonArea(points) >= 0;
  const idx = Array.from({ length: n }, (_, i) => (ccw ? i : n - 1 - i));
  const tris: [RoomPoint, RoomPoint, RoomPoint][] = [];

  const inTri = (p: RoomPoint, a: RoomPoint, b: RoomPoint, c: RoomPoint) => {
    const c1 = orient2d(a, b, p);
    const c2 = orient2d(b, c, p);
    const c3 = orient2d(c, a, p);
    return c1 >= -1e-7 && c2 >= -1e-7 && c3 >= -1e-7;
  };

  let guard = n * n * 2;
  while (idx.length > 3 && guard-- > 0) {
    let earFound = false;
    const m = idx.length;
    for (let i = 0; i < m; i++) {
      const a = points[idx[(i - 1 + m) % m]];
      const b = points[idx[i]];
      const c = points[idx[(i + 1) % m]];
      if (orient2d(a, b, c) <= 1e-7) continue;
      let containsOther = false;
      for (let j = 0; j < m; j++) {
        if (j === i || j === (i - 1 + m) % m || j === (i + 1) % m) continue;
        if (inTri(points[idx[j]], a, b, c)) {
          containsOther = true;
          break;
        }
      }
      if (!containsOther) {
        tris.push([a, b, c]);
        idx.splice(i, 1);
        earFound = true;
        break;
      }
    }
    if (!earFound) break;
  }
  if (idx.length === 3) {
    tris.push([points[idx[0]], points[idx[1]], points[idx[2]]]);
  }
  return tris;
}

/** Находит точку «по центру» гарантированно внутри помещения (учитывает вогнутые Г/П-формы). */
export function findInteriorCenter(points: readonly RoomPoint[]): RoomPoint {
  const b = polygonBounds(points);
  const boxCenter = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
  const minMargin = Math.min(0.25, Math.min(b.width, b.height) * 0.15);

  if (pointInPolygon(boxCenter.x, boxCenter.y, points) && distToPolygonBoundary(boxCenter.x, boxCenter.y, points) >= minMargin) {
    return boxCenter;
  }

  // Центроид площади
  const sa = signedPolygonArea(points);
  if (Math.abs(sa) > EPS) {
    let cx = 0;
    let cy = 0;
    for (let i = 0; i < points.length; i++) {
      const a = points[i];
      const c = points[(i + 1) % points.length];
      const f = a.x * c.y - c.x * a.y;
      cx += (a.x + c.x) * f;
      cy += (a.y + c.y) * f;
    }
    cx /= 6 * sa;
    cy /= 6 * sa;
    if (pointInPolygon(cx, cy, points) && distToPolygonBoundary(cx, cy, points) >= minMargin) {
      return { x: cx, y: cy };
    }
  }

  // Поиск максимально удалённой от стен внутренней точки по сетке 16×16
  let best = boxCenter;
  let bestDist = -1;
  const steps = 16;
  for (let iy = 1; iy < steps; iy++) {
    const y = b.minY + (b.height * iy) / steps;
    for (let ix = 1; ix < steps; ix++) {
      const x = b.minX + (b.width * ix) / steps;
      if (!pointInPolygon(x, y, points)) continue;
      const d = distToPolygonBoundary(x, y, points);
      if (d > bestDist) {
        bestDist = d;
        best = { x, y };
      }
    }
  }
  return best;
}

/** Находит точку для камеры «из угла» чуть внутри выпуклого угла и направление взгляда вглубь комнаты. */
export function findInteriorCornerCamera(points: readonly RoomPoint[]): { pos: RoomPoint; target: RoomPoint } {
  const b = polygonBounds(points);
  const center = findInteriorCenter(points);
  const n = points.length;
  const sign = signedPolygonArea(points) >= 0 ? 1 : -1;

  let bestIdx = 0;
  let bestScore = Infinity;
  for (let i = 0; i < n; i++) {
    const prev = points[(i - 1 + n) % n];
    const cur = points[i];
    const next = points[(i + 1) % n];
    const isConvex = orient2d(prev, cur, next) * sign > EPS;
    const distOrigin = Math.hypot(cur.x - b.minX, cur.y - b.minY);
    const score = (isConvex ? 0 : 1000) + distOrigin;
    if (score < bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  const prev = points[(bestIdx - 1 + n) % n];
  const corner = points[bestIdx];
  const next = points[(bestIdx + 1) % n];
  const u1Len = edgeLength(corner, prev) || 1;
  const u2Len = edgeLength(corner, next) || 1;
  const u1 = { x: (prev.x - corner.x) / u1Len, y: (prev.y - corner.y) / u1Len };
  const u2 = { x: (next.x - corner.x) / u2Len, y: (next.y - corner.y) / u2Len };
  let bx = u1.x + u2.x;
  let by = u1.y + u2.y;
  const bl = Math.hypot(bx, by);
  if (bl < 1e-4) {
    bx = center.x - corner.x;
    by = center.y - corner.y;
  }
  const bn = Math.hypot(bx, by) || 1;
  bx /= bn;
  by /= bn;

  const maxInset = Math.min(0.38, Math.min(u1Len, u2Len) * 0.25);
  let pos = center;
  for (const frac of [1, 0.65, 0.35, 0.15]) {
    const cand = { x: corner.x + bx * maxInset * frac, y: corner.y + by * maxInset * frac };
    if (pointInPolygon(cand.x, cand.y, points)) {
      pos = cand;
      break;
    }
  }

  // Направляем взгляд на самую дальнюю точку-ориентир (смесь центра и самого дальнего угла)
  let far = center;
  let farDist = 0;
  for (const p of points) {
    const d = edgeLength(pos, p);
    if (d > farDist) {
      farDist = d;
      far = p;
    }
  }
  const target = {
    x: center.x * 0.55 + far.x * 0.45,
    y: center.y * 0.55 + far.y * 0.45,
  };
  return { pos, target };
}

/** Проверяет, что все стороны многоугольника строго горизонтальны или вертикальны. */
export function isOrthogonalPolygon(points: readonly RoomPoint[]): boolean {
  const n = points.length;
  if (n < 4) return false;
  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    const dx = Math.abs(b.x - a.x);
    const dy = Math.abs(b.y - a.y);
    const len = Math.hypot(dx, dy);
    if (len < EPS) return false;
    if (Math.min(dx, dy) / len > ORTHO_TOL) return false;
  }
  return true;
}

function diffChangedEdges(before: readonly RoomPoint[], after: readonly RoomPoint[]): number[] {
  const changed: number[] = [];
  const n = before.length;
  for (let i = 0; i < n; i++) {
    const l0 = edgeLength(before[i], before[(i + 1) % n]);
    const l1 = edgeLength(after[i], after[(i + 1) % n]);
    if (Math.abs(l1 - l0) > 0.002) changed.push(i);
  }
  return changed;
}

/** Точное перестроение ортогонального контура с учётом замков на параллельных стенах. */
function resizeOrthogonalEdge(
  points: readonly RoomPoint[],
  lockedEdges: readonly boolean[],
  edgeIdx: number,
  newLen: number,
): ResizeEdgeResult {
  const n = points.length;
  const axes: ("h" | "v")[] = [];
  const signs: number[] = [];
  const lens: number[] = [];

  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    if (Math.abs(dx) >= Math.abs(dy)) {
      axes.push("h");
      signs.push(dx >= 0 ? 1 : -1);
      lens.push(Math.abs(dx));
    } else {
      axes.push("v");
      signs.push(dy >= 0 ? 1 : -1);
      lens.push(Math.abs(dy));
    }
  }

  const targetAxis = axes[edgeIdx];
  const targetSign = signs[edgeIdx];
  const delta = newLen - lens[edgeIdx]; // >0 — удлиняем, <0 — укорачиваем
  // Сумма signed dx/dy должна остаться 0 ⇒ sum(sign[k] * dL[k]) = -targetSign * delta
  const nextLens = [...lens];
  nextLens[edgeIdx] = newLen;

  const oppUnlocked: number[] = [];
  const sameUnlocked: number[] = [];
  for (let k = 0; k < n; k++) {
    if (k === edgeIdx || axes[k] !== targetAxis || lockedEdges[k]) continue;
    if (signs[k] === -targetSign) oppUnlocked.push(k);
    else sameUnlocked.push(k);
  }

  if (oppUnlocked.length === 0 && sameUnlocked.length === 0) {
    return {
      ok: false,
      points: [...points],
      changedEdges: [],
      error: "Все параллельные стороны зафиксированы замком. Снимите замок хотя бы с одной из них.",
    };
  }

  const distributeGrow = (indices: number[], amount: number) => {
    if (indices.length === 0 || amount <= EPS) return;
    if (indices.length === 1) {
      nextLens[indices[0]] = roundMm(nextLens[indices[0]] + amount);
      return;
    }
    const total = indices.reduce((acc, k) => acc + nextLens[k], 0) || 1;
    let applied = 0;
    for (let i = 0; i < indices.length; i++) {
      const k = indices[i];
      const part = i === indices.length - 1 ? roundMm(amount - applied) : roundMm((amount * nextLens[k]) / total);
      nextLens[k] = roundMm(nextLens[k] + part);
      applied += part;
    }
  };

  const distributeShrink = (indices: number[], amount: number): number => {
    if (indices.length === 0 || amount <= EPS) return amount;
    const totalSlack = indices.reduce((acc, k) => acc + Math.max(0, nextLens[k] - MIN_EDGE_M), 0);
    if (totalSlack <= EPS) return amount;
    const take = Math.min(amount, totalSlack);
    let applied = 0;
    for (let i = 0; i < indices.length; i++) {
      const k = indices[i];
      const slack = Math.max(0, nextLens[k] - MIN_EDGE_M);
      let part = i === indices.length - 1 ? roundMm(take - applied) : roundMm((take * slack) / totalSlack);
      part = Math.min(part, slack);
      nextLens[k] = roundMm(nextLens[k] - part);
      applied += part;
    }
    // Если из-за округления остались миллиметры, добираем из стороны с наибольшим запасом
    let rem = roundMm(take - applied);
    if (Math.abs(rem) > 0.0005) {
      for (const k of indices) {
        const slack = Math.max(0, nextLens[k] - MIN_EDGE_M);
        if (slack >= rem) {
          nextLens[k] = roundMm(nextLens[k] - rem);
          rem = 0;
          break;
        }
      }
    }
    return roundMm(amount - take);
  };

  const tryApply = (preferSameFirst: boolean): RoomPoint[] | null => {
    for (let k = 0; k < n; k++) nextLens[k] = lens[k];
    nextLens[edgeIdx] = newLen;

    if (delta > 0) {
      // Удлиняем сторону idx: нужно либо удлинить противоположные (opp +delta), либо укоротить сонаправленные (same -delta)
      if (!preferSameFirst && oppUnlocked.length > 0) {
        distributeGrow(oppUnlocked, delta);
      } else {
        const leftover = distributeShrink(sameUnlocked, delta);
        if (leftover > 0.001) {
          if (oppUnlocked.length === 0) return null;
          distributeGrow(oppUnlocked, leftover);
        }
      }
    } else {
      // Укорачиваем сторону idx (need = |delta|): либо укорачиваем противоположные (opp -need), либо удлиняем сонаправленные (same +need)
      const need = -delta;
      if (!preferSameFirst && oppUnlocked.length > 0) {
        const leftover = distributeShrink(oppUnlocked, need);
        if (leftover > 0.001) {
          if (sameUnlocked.length === 0) return null;
          distributeGrow(sameUnlocked, leftover);
        }
      } else if (sameUnlocked.length > 0) {
        distributeGrow(sameUnlocked, need);
      } else {
        const leftover = distributeShrink(oppUnlocked, need);
        if (leftover > 0.001) return null;
      }
    }

    // Проверка точного замыкания по оси и компенсация погрешности округления (≤ 2 мм)
    let sum = 0;
    for (let k = 0; k < n; k++) {
      if (axes[k] === targetAxis) sum += signs[k] * nextLens[k];
    }
    if (Math.abs(sum) > 0.0001) {
      const pool = [...oppUnlocked, ...sameUnlocked];
      for (const k of pool) {
        const cand = roundMm(nextLens[k] - signs[k] * sum);
        if (cand >= MIN_EDGE_M) {
          nextLens[k] = cand;
          break;
        }
      }
    }

    // Проверка ограничений длин
    for (let k = 0; k < n; k++) {
      if (nextLens[k] < MIN_EDGE_M - 0.001 || nextLens[k] > MAX_EDGE_M + 0.001) return null;
    }

    // Восстановление вершин с сохранением начала редактируемой стороны на месте
    const out: RoomPoint[] = new Array(n);
    out[edgeIdx] = { x: roundMm(points[edgeIdx].x), y: roundMm(points[edgeIdx].y) };
    for (let step = 0; step < n - 1; step++) {
      const k = (edgeIdx + step) % n;
      const nxt = (k + 1) % n;
      const cur = out[k];
      out[nxt] =
        axes[k] === "h"
          ? { x: roundMm(cur.x + signs[k] * nextLens[k]), y: cur.y }
          : { x: cur.x, y: roundMm(cur.y + signs[k] * nextLens[k]) };
    }

    // Проверка замыкания последнего ребра
    const lastIdx = (edgeIdx + n - 1) % n;
    const expectedClose = edgeLength(out[lastIdx], out[edgeIdx]);
    if (Math.abs(expectedClose - nextLens[lastIdx]) > 0.005) return null;
    if (!isSimplePolygon(out, MIN_EDGE_M - 0.005)) return null;
    return out;
  };

  // Сначала пробуем естественный вариант (компенсация противоположной стеной), если вызывает самопересечение — альтернативный
  const candidate = tryApply(false) ?? tryApply(true);
  if (!candidate) {
    if (delta > 0 && oppUnlocked.length === 0) {
      const maxAdd = sameUnlocked.reduce((acc, k) => acc + Math.max(0, lens[k] - MIN_EDGE_M), 0);
      const maxPossible = roundMm(lens[edgeIdx] + maxAdd);
      return {
        ok: false,
        points: [...points],
        changedEdges: [],
        error: `Слишком большой размер: при текущих замках максимум ${String(maxPossible).replace(".", ",")} м. Снимите замок с противоположной стены.`,
      };
    }
    if (delta < 0 && sameUnlocked.length === 0) {
      const maxSub = oppUnlocked.reduce((acc, k) => acc + Math.max(0, lens[k] - MIN_EDGE_M), 0);
      const minPossible = roundMm(Math.max(MIN_EDGE_M, lens[edgeIdx] - maxSub));
      return {
        ok: false,
        points: [...points],
        changedEdges: [],
        error: `Слишком малый размер: при текущих замках минимум ${String(minPossible).replace(".", ",")} м. Снимите замок с другой параллельной стены.`,
      };
    }
    return {
      ok: false,
      points: [...points],
      changedEdges: [],
      error: "Такой размер приводит к пересечению стен. Уменьшите изменение или разблокируйте соседнюю стену.",
    };
  }

  return {
    ok: true,
    points: candidate,
    changedEdges: diffChangedEdges(points, candidate),
  };
}

/** Перестроение произвольного (включая наклонного/треугольного) многоугольника с учётом замков. */
function resizeGeneralEdge(
  points: readonly RoomPoint[],
  lockedEdges: readonly boolean[],
  edgeIdx: number,
  newLen: number,
): ResizeEdgeResult {
  const n = points.length;
  const i = edgeIdx;
  const j = (edgeIdx + 1) % n;
  const prevEdge = (edgeIdx - 1 + n) % n;
  const a = points[i];
  const b = points[j];
  const oldLen = edgeLength(a, b) || 1;
  const ux = (b.x - a.x) / oldLen;
  const uy = (b.y - a.y) / oldLen;

  // 1. Быстрый локальный сдвиг, если следующая сторона свободна
  if (!lockedEdges[j]) {
    const cand = points.map((p) => ({ ...p }));
    cand[j] = { x: roundMm(a.x + ux * newLen), y: roundMm(a.y + uy * newLen) };
    if (isSimplePolygon(cand, MIN_EDGE_M - 0.005)) {
      return { ok: true, points: cand, changedEdges: diffChangedEdges(points, cand) };
    }
  }

  // 2. Быстрый локальный сдвиг, если предыдущая сторона свободна
  if (!lockedEdges[prevEdge]) {
    const cand = points.map((p) => ({ ...p }));
    cand[i] = { x: roundMm(b.x - ux * newLen), y: roundMm(b.y - uy * newLen) };
    if (isSimplePolygon(cand, MIN_EDGE_M - 0.005)) {
      return { ok: true, points: cand, changedEdges: diffChangedEdges(points, cand) };
    }
  }

  // 3. Точное решение для треугольника с двумя зафиксированными сторонами (теорема косинусов)
  if (n === 3) {
    const k = (edgeIdx + 2) % 3;
    const lenJK = edgeLength(points[j], points[k]);
    const lenKI = edgeLength(points[k], points[i]);
    const c = newLen;
    if (lenJK + lenKI <= c + 0.01 || lenJK + c <= lenKI + 0.01 || lenKI + c <= lenJK + 0.01) {
      return {
        ok: false,
        points: [...points],
        changedEdges: [],
        error: "Невозможно построить треугольник с такими длинами сторон. Измените размер или снимите замок.",
      };
    }
    const newB = { x: roundMm(a.x + ux * c), y: roundMm(a.y + uy * c) };
    const xProj = (lenKI * lenKI - lenJK * lenJK + c * c) / (2 * c);
    const h2 = Math.max(0, lenKI * lenKI - xProj * xProj);
    const h = Math.sqrt(h2);
    const sideSign = orient2d(a, b, points[k]) >= 0 ? 1 : -1;
    const nx = -uy * sideSign;
    const ny = ux * sideSign;
    const newK = {
      x: roundMm(a.x + ux * xProj + nx * h),
      y: roundMm(a.y + uy * xProj + ny * h),
    };
    const cand = points.map((p) => ({ ...p }));
    cand[j] = newB;
    cand[k] = newK;
    if (isSimplePolygon(cand, MIN_EDGE_M - 0.005)) {
      return { ok: true, points: cand, changedEdges: diffChangedEdges(points, cand) };
    }
  }

  // 4. Итерационный решатель длин (PBD / Gauss-Seidel) для произвольного контура с замками
  const targetLens = points.map((p, idx) =>
    idx === edgeIdx ? newLen : edgeLength(p, points[(idx + 1) % n]),
  );
  const hard = points.map((_, idx) => idx === edgeIdx || Boolean(lockedEdges[idx]));

  const cur = points.map((p) => ({ ...p }));
  // Начальный сдвиг редактируемой стороны
  cur[j] = { x: a.x + ux * newLen, y: a.y + uy * newLen };

  for (let iter = 0; iter < 320; iter++) {
    let maxErr = 0;
    for (let e = 0; e < n; e++) {
      if (!hard[e]) {
        // Не даём свободной стороне схлопнуться короче MIN_EDGE_M
        const p1 = cur[e];
        const p2 = cur[(e + 1) % n];
        const d = edgeLength(p1, p2);
        if (d < MIN_EDGE_M && d > EPS) {
          const push = (MIN_EDGE_M - d) * 0.5;
          const dx = ((p2.x - p1.x) / d) * push;
          const dy = ((p2.y - p1.y) / d) * push;
          if (e !== i) { p1.x -= dx; p1.y -= dy; }
          if ((e + 1) % n !== i) { p2.x += dx; p2.y += dy; }
        }
        continue;
      }
      const p1 = cur[e];
      const p2 = cur[(e + 1) % n];
      const d = edgeLength(p1, p2);
      if (d < EPS) continue;
      const err = d - targetLens[e];
      if (Math.abs(err) > maxErr) maxErr = Math.abs(err);
      const w1 = e === i ? 0 : 0.5;
      const w2 = (e + 1) % n === i ? 0 : 0.5;
      const wSum = w1 + w2;
      if (wSum === 0) continue;
      const corrX = ((p2.x - p1.x) / d) * err;
      const corrY = ((p2.y - p1.y) / d) * err;
      p1.x += corrX * (w1 / wSum);
      p1.y += corrY * (w1 / wSum);
      p2.x -= corrX * (w2 / wSum);
      p2.y -= corrY * (w2 / wSum);
    }
    if (maxErr < 1e-4) break;
  }

  const rounded = cur.map((p) => ({ x: roundMm(p.x), y: roundMm(p.y) }));
  for (let e = 0; e < n; e++) {
    if (!hard[e]) continue;
    const actual = edgeLength(rounded[e], rounded[(e + 1) % n]);
    if (Math.abs(actual - targetLens[e]) > 0.008) {
      return {
        ok: false,
        points: [...points],
        changedEdges: [],
        error: "Не удалось перестроить контур с текущими замками. Снимите замок с одной из соседних сторон.",
      };
    }
  }
  if (!isSimplePolygon(rounded, MIN_EDGE_M - 0.005)) {
    return {
      ok: false,
      points: [...points],
      changedEdges: [],
      error: "При таком размере стены пересекаются или схлопываются. Снимите замок с соседней стороны или выберите другой размер.",
    };
  }
  return {
    ok: true,
    points: rounded,
    changedEdges: diffChangedEdges(points, rounded),
  };
}

/**
 * Меняет длину стороны edgeIdx на newLenMeters, автоматически корректируя незафиксированные стороны.
 * Если сторона edgeIdx зафиксирована замком, возвращает ошибку (замок нужно сначала снять).
 */
export function resizePolygonEdge(
  points: readonly RoomPoint[],
  lockedEdges: readonly boolean[],
  edgeIdx: number,
  newLenMeters: number,
): ResizeEdgeResult {
  const n = points.length;
  if (edgeIdx < 0 || edgeIdx >= n || n < 3) {
    return { ok: false, points: [...points], changedEdges: [], error: "Некорректная сторона." };
  }
  if (!Number.isFinite(newLenMeters) || newLenMeters < MIN_EDGE_M || newLenMeters > MAX_EDGE_M) {
    return {
      ok: false,
      points: [...points],
      changedEdges: [],
      error: `Длина стороны должна быть от ${String(MIN_EDGE_M).replace(".", ",")} до ${MAX_EDGE_M} м.`,
    };
  }
  if (lockedEdges[edgeIdx]) {
    return {
      ok: false,
      points: [...points],
      changedEdges: [],
      error: "Размер зафиксирован замком — нажмите на значок замка, чтобы разблокировать.",
    };
  }

  const cleanLen = roundMm(newLenMeters);
  const oldLen = edgeLength(points[edgeIdx], points[(edgeIdx + 1) % n]);
  if (Math.abs(cleanLen - oldLen) < 0.0005) {
    return { ok: true, points: points.map((p) => ({ ...p })), changedEdges: [] };
  }

  if (isOrthogonalPolygon(points)) {
    return resizeOrthogonalEdge(points, lockedEdges, edgeIdx, cleanLen);
  }
  return resizeGeneralEdge(points, lockedEdges, edgeIdx, cleanLen);
}

/** Готовые шаблоны помещений для быстрого старта в окне построения (сетка 1 м). */
export const ROOM_PRESETS: { id: string; label: string; points: RoomPoint[] }[] = [
  {
    id: "rect",
    label: "Прямоугольник",
    points: [
      { x: 2, y: 2 },
      { x: 8, y: 2 },
      { x: 8, y: 6 },
      { x: 2, y: 6 },
    ],
  },
  {
    id: "l-shape",
    label: "Г-форма",
    points: [
      { x: 2, y: 2 },
      { x: 8, y: 2 },
      { x: 8, y: 5 },
      { x: 5, y: 5 },
      { x: 5, y: 8 },
      { x: 2, y: 8 },
    ],
  },
  {
    id: "u-shape",
    label: "П-форма",
    points: [
      { x: 1, y: 2 },
      { x: 9, y: 2 },
      { x: 9, y: 7 },
      { x: 7, y: 7 },
      { x: 7, y: 4 },
      { x: 3, y: 4 },
      { x: 3, y: 7 },
      { x: 1, y: 7 },
    ],
  },
  {
    id: "t-shape",
    label: "Т-форма",
    points: [
      { x: 1, y: 2 },
      { x: 9, y: 2 },
      { x: 9, y: 5 },
      { x: 6, y: 5 },
      { x: 6, y: 8 },
      { x: 4, y: 8 },
      { x: 4, y: 5 },
      { x: 1, y: 5 },
    ],
  },
];

/** Проверяет, является ли простой многоугольник выпуклым. */
export function isConvexPolygon(points: readonly RoomPoint[]): boolean {
  const n = points.length;
  if (n < 3) return false;
  let sign = 0;
  for (let i = 0; i < n; i++) {
    const c = orient2d(points[i], points[(i + 1) % n], points[(i + 2) % n]);
    if (Math.abs(c) <= 1e-6) continue;
    const s = c > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (sign !== s) return false;
  }
  return true;
}

/** Отсекает выпуклый 2D-многоугольник полуплоскостью (p - origin) · normal >= 0. */
export function clipConvexHalfPlane(
  poly: readonly RoomPoint[],
  origin: RoomPoint,
  normal: RoomPoint,
): RoomPoint[] {
  if (poly.length === 0) return [];
  const side = (p: RoomPoint) => (p.x - origin.x) * normal.x + (p.y - origin.y) * normal.y;
  const out: RoomPoint[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const da = side(a);
    const db = side(b);
    const aIn = da >= -1e-6;
    const bIn = db >= -1e-6;
    if (aIn && bIn) {
      out.push(b);
    } else if (aIn && !bIn) {
      const denom = da - db;
      const t = Math.abs(denom) > EPS ? da / denom : 0;
      out.push({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) });
    } else if (!aIn && bIn) {
      const denom = da - db;
      const t = Math.abs(denom) > EPS ? da / denom : 0;
      out.push({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) });
      out.push(b);
    }
  }
  return out;
}

/** Отсекает 2D-отрезок AB полуплоскостью (p - origin) · normal >= 0. */
export function clipSegmentHalfPlane(
  a: RoomPoint,
  b: RoomPoint,
  origin: RoomPoint,
  normal: RoomPoint,
): [RoomPoint, RoomPoint] | null {
  const da = (a.x - origin.x) * normal.x + (a.y - origin.y) * normal.y;
  const db = (b.x - origin.x) * normal.x + (b.y - origin.y) * normal.y;
  if (da < -1e-6 && db < -1e-6) return null;
  if (da >= -1e-6 && db >= -1e-6) return [a, b];
  const denom = da - db;
  const t = Math.abs(denom) > EPS ? Math.max(0, Math.min(1, da / denom)) : 0;
  const mid = { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
  return da >= -1e-6 ? [a, mid] : [mid, b];
}

export interface VisibleWallSpan {
  wallIdx: number;
  a: RoomPoint;
  b: RoomPoint;
  nx: number;
  ny: number;
  /** True, если точка a совпадает с исходным углом комнаты (нужна вертикальная линия угла). */
  cornerA: boolean;
  /** True, если точка b совпадает с исходным углом комнаты (нужна вертикальная линия угла). */
  cornerB: boolean;
  /** Параметры начала и конца участка [0..1] вдоль исходной стены. */
  uA?: number;
  uB?: number;
}

export interface Visibility2D {
  /** Замкнутый 2D-многоугольник видимости из точки камеры. */
  polygon: RoomPoint[];
  /** Точная веерная триангуляция многоугольника видимости [origin, a, b]. */
  triangles: [RoomPoint, RoomPoint, RoomPoint][];
  /** Только видимые (не перекрытые другими стенами) участки стен комнаты. */
  walls: VisibleWallSpan[];
}

function rayCastPolygon(
  origin: RoomPoint,
  angle: number,
  poly: readonly RoomPoint[],
): { pt: RoomPoint; t: number; wallIdx: number } | null {
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  const n = poly.length;
  let bestT = Infinity;
  let bestIdx = -1;

  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const sx = b.x - a.x;
    const sy = b.y - a.y;
    const denom = dx * sy - dy * sx;
    if (Math.abs(denom) < 1e-10) continue;
    const qpx = a.x - origin.x;
    const qpy = a.y - origin.y;
    const t = (qpx * sy - qpy * sx) / denom;
    const u = (qpx * dy - qpy * dx) / denom;
    if (t > 1e-6 && u >= -1e-5 && u <= 1 + 1e-5 && t < bestT) {
      bestT = t;
      bestIdx = i;
    }
  }

  if (bestIdx < 0 || !Number.isFinite(bestT)) return null;
  return {
    pt: { x: origin.x + dx * bestT, y: origin.y + dy * bestT },
    t: bestT,
    wallIdx: bestIdx,
  };
}

function projectParamOnEdge(p: RoomPoint, a: RoomPoint, b: RoomPoint): number {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const len2 = vx * vx + vy * vy;
  if (len2 <= EPS) return 0;
  return Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / len2));
}

function distPointToEdge(p: RoomPoint, a: RoomPoint, b: RoomPoint): number {
  const t = projectParamOnEdge(p, a, b);
  return Math.hypot(p.x - (a.x + t * (b.x - a.x)), p.y - (a.y + t * (b.y - a.y)));
}

/**
 * Вычисляет точный 2D-многоугольник видимости из внутренней точки origin внутри простого
 * многоугольника poly (учитывает вогнутые Г/П/Т-формы: стены и их контуры, оказавшиеся
 * за ближней стеной, полностью исключаются из видимости).
 */
export function computeVisibilityFromPoint(
  origin: RoomPoint,
  poly: readonly RoomPoint[],
): Visibility2D {
  const n = poly.length;
  const normals = poly.map((_, i) => outwardEdgeNormal(poly, i));

  // Для выпуклого помещения видимы все стены целиком
  if (isConvexPolygon(poly)) {
    const walls: VisibleWallSpan[] = poly.map((a, i) => ({
      wallIdx: i,
      a,
      b: poly[(i + 1) % n],
      nx: normals[i].x,
      ny: normals[i].y,
      cornerA: true,
      cornerB: true,
    }));
    const triangles: [RoomPoint, RoomPoint, RoomPoint][] = walls
      .filter((w) => edgeLength(w.a, w.b) > 1e-5)
      .map((w) => [origin, w.a, w.b]);
    return { polygon: [...poly], triangles, walls };
  }

  // Собираем углы лучей на все вершины ± малый сдвиг (чтобы обойти внутренние углы)
  const rawAngles: number[] = [];
  const dA = 2.5e-5;
  for (const p of poly) {
    const base = Math.atan2(p.y - origin.y, p.x - origin.x);
    for (const off of [-dA, 0, dA]) {
      let a = base + off;
      while (a <= -Math.PI) a += Math.PI * 2;
      while (a > Math.PI) a -= Math.PI * 2;
      rawAngles.push(a);
    }
  }
  rawAngles.sort((a, b) => a - b);

  // Сливаем почти совпадающие углы
  const angles: number[] = [];
  for (const a of rawAngles) {
    if (angles.length === 0 || a - angles[angles.length - 1] > 1e-6) {
      angles.push(a);
    }
  }

  const hits: { angle: number; pt: RoomPoint; wallIdx: number }[] = [];
  for (const a of angles) {
    const h = rayCastPolygon(origin, a, poly);
    if (h) hits.push({ angle: a, pt: h.pt, wallIdx: h.wallIdx });
  }

  if (hits.length < 3) {
    const tris = triangulatePolygon(poly);
    const walls: VisibleWallSpan[] = poly.map((a, i) => ({
      wallIdx: i,
      a,
      b: poly[(i + 1) % n],
      nx: normals[i].x,
      ny: normals[i].y,
      cornerA: true,
      cornerB: true,
    }));
    return { polygon: [...poly], triangles: tris, walls };
  }

  const polygon: RoomPoint[] = [];
  const triangles: [RoomPoint, RoomPoint, RoomPoint][] = [];
  const wallIntervals = new Map<number, [number, number][]>();

  const m = hits.length;
  for (let i = 0; i < m; i++) {
    const h1 = hits[i];
    const h2 = hits[(i + 1) % m];
    if (polygon.length === 0 || edgeLength(polygon[polygon.length - 1], h1.pt) > 1e-4) {
      polygon.push(h1.pt);
    }
    let step = h2.angle - h1.angle;
    if (step <= 0) step += Math.PI * 2;
    if (step < 1e-6 || step > Math.PI) continue;

    if (edgeLength(h1.pt, h2.pt) > 1e-4) {
      triangles.push([origin, h1.pt, h2.pt]);
    }

    const mid = h1.angle + step * 0.5;
    const mh = rayCastPolygon(origin, mid, poly);
    if (!mh) continue;
    const wi = mh.wallIdx;
    const ea = poly[wi];
    const eb = poly[(wi + 1) % n];
    if (distPointToEdge(h1.pt, ea, eb) <= 0.008 && distPointToEdge(h2.pt, ea, eb) <= 0.008) {
      const u1 = projectParamOnEdge(h1.pt, ea, eb);
      const u2 = projectParamOnEdge(h2.pt, ea, eb);
      const lo = Math.min(u1, u2);
      const hi = Math.max(u1, u2);
      if (hi - lo > 1e-5) {
        const list = wallIntervals.get(wi) ?? [];
        list.push([lo, hi]);
        wallIntervals.set(wi, list);
      }
    }
  }
  while (polygon.length > 1 && edgeLength(polygon[0], polygon[polygon.length - 1]) <= 1e-4) {
    polygon.pop();
  }

  // Сливаем смежные видимые интервалы одной и той же стены
  const walls: VisibleWallSpan[] = [];
  for (const [wi, rawList] of wallIntervals.entries()) {
    rawList.sort((u, v) => u[0] - v[0]);
    const merged: [number, number][] = [];
    for (const [lo, hi] of rawList) {
      const last = merged[merged.length - 1];
      if (last && lo <= last[1] + 2e-3) {
        last[1] = Math.max(last[1], hi);
      } else {
        merged.push([lo, hi]);
      }
    }
    const ea = poly[wi];
    const eb = poly[(wi + 1) % n];
    const edgeLen = edgeLength(ea, eb);
    for (const [lo, hi] of merged) {
      if ((hi - lo) * edgeLen < 0.005) continue;
      const a = { x: ea.x + lo * (eb.x - ea.x), y: ea.y + lo * (eb.y - ea.y) };
      const b = { x: ea.x + hi * (eb.x - ea.x), y: ea.y + hi * (eb.y - ea.y) };
      walls.push({
        wallIdx: wi,
        a,
        b,
        nx: normals[wi].x,
        ny: normals[wi].y,
        cornerA: lo <= 0.005,
        cornerB: hi >= 0.995,
        uA: lo,
        uB: hi,
      });
    }
  }

  return { polygon, triangles, walls };
}

/** Форматирование длины стены в метрах (до 2 знаков после запятой, без лишних нулей). */
export function fmtMeters(v: number): string {
  return new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(roundMm(v));
}
