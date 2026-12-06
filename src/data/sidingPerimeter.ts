/* ============================================================================
 * ФАЙЛ: src/data/sidingPerimeter.ts — Периметр фасада и высоты его стен
 * ЗА ЧТО ОТВЕЧАЕТ: Хранит построенный в конструкторе ортогональный периметр
 *   (все стены строго под 90°), индивидуальную высоту каждой стены и выбранную
 *   стену. По этим данным «План фасада» показывает кнопки «Стена 1», «Стена 2»…
 *   и разворачивает фасад выбранной стены с её длиной и высотой.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Конструктор src/components/RoomBuilderModal.tsx
 *   в режиме orthogonalOnly; ввод пользователя — из localStorage страницы
 *   «Сайдинг» или «Тест» (отдельные ключи).
 * КАК ИЗМЕНИТЬ: Стандартная высота новой стены — DEFAULT_WALL_HEIGHT_M;
 *   допустимые высоты — MIN_WALL_HEIGHT_M / MAX_WALL_HEIGHT_M.
 * ========================================================================= */

import {
  edgeLength,
  isOrthogonalPolygon,
  isSimplePolygon,
  simplifyClosedPolygon,
  type RoomPoint,
} from "./roomPolygon";

export type SidingPerimeterVariant = "siding" | "test";

export interface SidingPerimeter {
  /** Углы периметра: каждое ребро строго горизонтально или вертикально. */
  points: RoomPoint[];
  /** Высота каждой стены в метрах; индекс совпадает с номером стены. */
  heights: number[];
  /** Номер выбранной стены (с нуля). */
  selected: number;
  /** Показывать ли стены периметра в плане фасада. */
  active: boolean;
}

export const DEFAULT_WALL_HEIGHT_M = 3;
export const MIN_WALL_HEIGHT_M = 0.5;
export const MAX_WALL_HEIGHT_M = 100;

const STORAGE_KEYS: Record<SidingPerimeterVariant, string> = {
  siding: "siding:perimeter",
  test: "test:perimeter",
};

const round3 = (value: number) => Math.round(value * 1000) / 1000;
const round2 = (value: number) => Math.round(value * 100) / 100;

/** Хранилище браузера: в обычной странице window.localStorage, в проверках — глобальный localStorage. */
function getStorage(): Storage | null {
  try {
    if (typeof window !== "undefined" && window.localStorage) return window.localStorage;
    if (typeof localStorage !== "undefined" && localStorage) return localStorage;
  } catch {}
  return null;
}

/** Высота стены с приведением к допустимому диапазону. */
export function clampWallHeight(value: unknown): number {
  if (value === null || value === undefined) return DEFAULT_WALL_HEIGHT_M;
  if (typeof value === "string" && !value.trim()) return DEFAULT_WALL_HEIGHT_M;
  const parsed = typeof value === "number" ? value : Number(String(value).trim().replace(",", "."));
  if (!Number.isFinite(parsed)) return DEFAULT_WALL_HEIGHT_M;
  /* Ноль и отрицательные значения — это осознанный ввод ниже минимума, а не отсутствие высоты. */
  return round2(Math.min(MAX_WALL_HEIGHT_M, Math.max(MIN_WALL_HEIGHT_M, parsed)));
}

/** Длины стен периметра в метрах в порядке кнопок «Стена 1», «Стена 2»… */
export function sidingWallLengths(points: readonly RoomPoint[]): number[] {
  if (!Array.isArray(points) || points.length < 3) return [];
  return points.map((point, index) => round2(edgeLength(point, points[(index + 1) % points.length])));
}

/** Проверяет, что контур можно использовать как периметр фасада: замкнут, без пересечений, только 90°. */
export function isValidSidingPerimeter(points: readonly RoomPoint[]): boolean {
  if (!Array.isArray(points) || points.length < 3) return false;
  const finite = points.every((point) => point && Number.isFinite(point.x) && Number.isFinite(point.y));
  if (!finite) return false;
  return isSimplePolygon(points, 0.2) && isOrthogonalPolygon(points);
}

/** Приводит сохранённые данные к безопасному виду; битый периметр не восстанавливается. */
export function sanitizeSidingPerimeter(raw: unknown): SidingPerimeter | null {
  if (!raw || typeof raw !== "object") return null;
  const source = raw as { points?: unknown; heights?: unknown; selected?: unknown; active?: unknown };
  if (!Array.isArray(source.points) || source.points.length < 3 || source.points.length > 100) return null;
  const points = source.points.map((value) => {
    const point = (value ?? {}) as { x?: unknown; y?: unknown };
    return { x: round3(Number(point.x)), y: round3(Number(point.y)) };
  });
  const simplified = simplifyClosedPolygon(points);
  if (!isValidSidingPerimeter(simplified)) return null;
  const storedHeights = Array.isArray(source.heights) ? source.heights : [];
  const heights = simplified.map((_, index) => clampWallHeight(storedHeights[index]));
  const selectedRaw = Number(source.selected);
  const selected = Number.isFinite(selectedRaw)
    ? Math.max(0, Math.min(simplified.length - 1, Math.trunc(selectedRaw)))
    : 0;
  return {
    points: simplified.map((point) => ({ x: round3(point.x), y: round3(point.y) })),
    heights,
    selected,
    active: source.active !== false,
  };
}

export function loadSidingPerimeter(variant: SidingPerimeterVariant): SidingPerimeter | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    return sanitizeSidingPerimeter(JSON.parse(storage.getItem(STORAGE_KEYS[variant]) ?? "null"));
  } catch {
    return null;
  }
}

export function saveSidingPerimeter(variant: SidingPerimeterVariant, perimeter: SidingPerimeter | null): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    if (!perimeter) storage.removeItem(STORAGE_KEYS[variant]);
    else storage.setItem(STORAGE_KEYS[variant], JSON.stringify(perimeter));
  } catch {}
}

/** Готовые высоты для сохранения после конструктора: у существующих стен сохраняется своя высота. */
export function heightsForPoints(
  points: readonly RoomPoint[],
  previous: SidingPerimeter | null,
): number[] {
  return points.map((_, index) =>
    clampWallHeight(previous?.heights[index] ?? DEFAULT_WALL_HEIGHT_M),
  );
}
