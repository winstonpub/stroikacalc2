import type { GableGeometry } from "./testFacade";
import type { RoomPoint } from "./roomPolygon";

/* ============================================================================
 * ФАЙЛ: src/data/sidingWall3D.ts — Геометрия стен для 3D-вида «Сайдинг»
 * ЗА ЧТО ОТВЕЧАЕТ: Точки на стене, профиль её верхней кромки (прямой верх или фронтон)
 *   и участки рядов панелей. Кровли в 3D-виде нет — дом показывается открытым сверху.
 *   Также считает внутренний контур дома: стены имеют толщину WALL_THICKNESS_M,
 *   направленную внутрь, поэтому наружные размеры дома не меняются.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Контур дома и геометрия фронтонов из src/data/sidingPerimeter.ts.
 * КАК ИЗМЕНИТЬ: Толщина стены — константа WALL_THICKNESS_M.
 * ========================================================================= */

export interface Point3D extends RoomPoint {
  z: number;
}

export type WallProfile = { x: number; z: number }[];

const EPS = 1e-8;

/** Толщина стены, направленная внутрь дома, м (200 мм). */
export const WALL_THICKNESS_M = 0.2;

export function wallPoint(a: RoomPoint, b: RoomPoint, fraction: number, z: number): Point3D {
  if (fraction <= 0) return { ...b, z };
  if (fraction >= 1) return { ...a, z };
  return { x: b.x + (a.x - b.x) * fraction, y: b.y + (a.y - b.y) * fraction, z };
}

/** x is the fraction across the facade, from its left corner (b) to its right corner (a). */
export function sidingWallProfile(height: number, geometry: GableGeometry | null): WallProfile {
  if (!geometry) return [{ x: 0, z: height }, { x: 1, z: height }];
  const steps: WallProfile = [];
  for (const point of geometry.profile) {
    const x = Math.max(0, Math.min(1, point.x / geometry.width));
    const previous = steps[steps.length - 1];
    if (previous && Math.abs(previous.x - x) <= EPS) previous.z = Math.max(previous.z, point.y);
    else steps.push({ x, z: point.y });
  }
  return steps;
}

export function profileHeightAt(profile: WallProfile, x: number): number {
  const right = profile.findIndex((point) => point.x >= x);
  if (right < 0) return profile[profile.length - 1].z;
  if (right === 0) return profile[0].z;
  const a = profile[right - 1];
  const b = profile[right];
  return a.z + (b.z - a.z) * ((x - a.x) / (b.x - a.x));
}

export function profileSpansAt(profile: WallProfile, z: number): [number, number][] {
  const spans: [number, number][] = [];
  for (let i = 1; i < profile.length; i++) {
    const a = profile[i - 1];
    const b = profile[i];
    if (a.z < z && b.z < z) continue;
    let left = a.x;
    let right = b.x;
    if (a.z < z) left += ((z - a.z) / (b.z - a.z)) * (b.x - a.x);
    else if (b.z < z) right = a.x + ((z - a.z) / (b.z - a.z)) * (b.x - a.x);
    if (right - left <= EPS) continue;
    const previous = spans[spans.length - 1];
    if (previous && left - previous[1] <= EPS) previous[1] = right;
    else spans.push([left, right]);
  }
  return spans;
}

/* БЛОК: Внутренний контур дома (innerContour)
 * ЗА ЧТО ОТВЕЧАЕТ: Смещает каждую стену внутрь на толщину thickness и находит новые углы
 *   как пересечения соседних смещённых линий. Получается контур внутренней поверхности стен.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Наружный контур points и функция outward(i), возвращающая единичную
 *   нормаль i-й стены, направленную наружу.
 * КАК ИЗМЕНИТЬ: Слишком короткие стены ограничивают толщину, чтобы контур не «выворачивался». */
export function innerContour(
  points: readonly RoomPoint[],
  outward: (index: number) => RoomPoint,
  thickness = WALL_THICKNESS_M,
): RoomPoint[] {
  const n = points.length;
  if (n < 3) return points.map((point) => ({ ...point }));
  const normals = points.map((_, i) => outward(i));
  const offsets = points.map(() => thickness);
  // Ограничиваем только встречные грани в проходах уже двух толщин стены.
  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    const normal = normals[i];
    const along = (p: RoomPoint) => normal.x * p.y - normal.y * p.x;
    for (let j = i + 1; j < n; j++) {
      if (normal.x * normals[j].x + normal.y * normals[j].y > -0.999999) continue;
      const c = points[j];
      const d = points[(j + 1) % n];
      const gap = (a.x - c.x) * normal.x + (a.y - c.y) * normal.y;
      if (gap <= EPS || gap > 2 * thickness) continue;
      const start = Math.max(Math.min(along(a), along(b)), Math.min(along(c), along(d)));
      const end = Math.min(Math.max(along(a), along(b)), Math.max(along(c), along(d)));
      if (end - start <= EPS) continue;
      offsets[i] = Math.min(offsets[i], gap * 0.499);
      offsets[j] = Math.min(offsets[j], gap * 0.499);
    }
  }
  const lines = points.map((p, i) => {
    const q = points[(i + 1) % n];
    const normal = normals[i];
    const t = offsets[i];
    const length = Math.hypot(q.x - p.x, q.y - p.y) || 1;
    return {
      x: p.x - normal.x * t,
      y: p.y - normal.y * t,
      dx: (q.x - p.x) / length,
      dy: (q.y - p.y) / length,
    };
  });
  return points.map((_, i) => {
    const previous = lines[(i + n - 1) % n];
    const current = lines[i];
    const denominator = previous.dx * current.dy - previous.dy * current.dx;
    if (Math.abs(denominator) < 1e-9) return { x: current.x, y: current.y };
    const s = ((current.x - previous.x) * current.dy - (current.y - previous.y) * current.dx) / denominator;
    return { x: previous.x + previous.dx * s, y: previous.y + previous.dy * s };
  });
}
