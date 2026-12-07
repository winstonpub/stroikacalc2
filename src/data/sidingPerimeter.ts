/* ============================================================================
 * ФАЙЛ: src/data/sidingPerimeter.ts — Периметр фасада и высоты его стен
 * ЗА ЧТО ОТВЕЧАЕТ: Хранит построенный в конструкторе ортогональный периметр
 *   (все стены строго под 90°), высоту, включение и настройки каждой стены.
 *   По точкам определяет внешние/внутренние углы и края рядом с исключёнными стенами.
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
  signedPolygonArea,
  simplifyClosedPolygon,
  type RoomPoint,
} from "./roomPolygon";
import {
  DEFAULT_SIDING,
  clampOpening,
  getSidingPanelColor,
  normalizeTrimColors,
  type EdgeTrim,
  type FacadeOpening,
  type SidingInput,
} from "./siding";
import {
  BROKEN_GABLE_LIMITS,
  DEFAULT_TEST_FACADE,
  boundedNumber,
  clampApexOffset,
  clampGableOpening,
  getGableGeometry,
  maxBrokenApexOffset,
  maxBrokenInset,
  sanitizeHProfilePlacement,
  type GableGeometry,
  type HProfilePlacement,
  type SideGableParameters,
  type SideGableShape,
} from "./testFacade";

export type SidingPerimeterVariant = "siding" | "test";

export interface SidingPerimeter {
  /** Углы периметра: каждое ребро строго горизонтально или вертикально. */
  points: RoomPoint[];
  /** Высота каждой стены в метрах; индекс совпадает с номером стены. */
  heights: number[];
  /** Стены, которые входят в общий расчёт. */
  included: boolean[];
  /** Независимые проёмы, цвета и запас каждой стены. Отсутствует у старых сохранений. */
  wallInputs?: SidingInput[];
  /** Независимые настройки фронтона каждой стены («Без фронтона», «С фронтоном», «С ломаным фронтоном»). */
  wallGables?: SideGableParameters[];
  /** Независимая раскладка H-профиля каждой стены; по умолчанию — «Самый выгодный». */
  wallHPlacements?: HProfilePlacement[];
  /** Номер выбранной стены (с нуля). */
  selected: number;
  /** Показывать ли стены периметра в плане фасада. */
  active: boolean;
}

export const DEFAULT_WALL_HEIGHT_M = 3;
export const MIN_WALL_HEIGHT_M = 0.5;
export const MAX_WALL_HEIGHT_M = 100;

export const DEFAULT_WALL_GABLE: SideGableParameters = {
  shape: "none",
  height: DEFAULT_TEST_FACADE.sideGable.height,
  apexOffset: 0,
  breakHeight: DEFAULT_TEST_FACADE.sideGable.breakHeight,
  breakInset: DEFAULT_TEST_FACADE.sideGable.breakInset,
};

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

/** Выпуклая вершина — наружный угол, вогнутая — внутренний, независимо от обхода контура. */
export function sidingCornerTrim(points: readonly RoomPoint[], vertex: number): EdgeTrim {
  const n = points.length;
  const before = points[(vertex - 1 + n) % n];
  const at = points[vertex];
  const after = points[(vertex + 1) % n];
  const cross = (at.x - before.x) * (after.y - at.y) - (at.y - before.y) * (after.x - at.x);
  return cross * signedPolygonArea(points) < 0 ? "inner" : "outer";
}

/** Край рядом с исключённой стеной обрамляется J-профилем вместо общего угла. */
export function sidingWallEdges(perimeter: SidingPerimeter, index: number): { leftEdge: EdgeTrim; rightEdge: EdgeTrim } {
  const n = perimeter.points.length;
  const prev = (index - 1 + n) % n;
  const next = (index + 1) % n;
  const start = perimeter.included[prev] === false ? "j" : sidingCornerTrim(perimeter.points, index);
  const end = perimeter.included[next] === false ? "j" : sidingCornerTrim(perimeter.points, next);
  // При обходе по часовой стрелке наблюдатель снаружи видит конец ребра слева.
  return signedPolygonArea(perimeter.points) > 0
    ? { leftEdge: end, rightEdge: start }
    : { leftEdge: start, rightEdge: end };
}

/** Безопасные параметры фронтона для одной стены периметра заданной длины. */
export function sanitizeWallGable(value: unknown, wallLength: number): SideGableParameters {
  const raw = value && typeof value === "object" ? (value as Partial<SideGableParameters>) : {};
  const shape: SideGableShape =
    raw.shape === "broken" ? "broken" : raw.shape === "gable" ? "gable" : "none";
  const width = Math.max(0.5, wallLength);
  const minHeight = shape === "broken" ? BROKEN_GABLE_LIMITS.height.min : 0.1;
  const height = boundedNumber(raw.height, DEFAULT_WALL_GABLE.height, minHeight, 20);
  const breakInset = boundedNumber(
    raw.breakInset,
    DEFAULT_WALL_GABLE.breakInset,
    BROKEN_GABLE_LIMITS.breakInsetMin,
    maxBrokenInset(width),
  );
  const breakHeight = boundedNumber(
    raw.breakHeight,
    DEFAULT_WALL_GABLE.breakHeight,
    BROKEN_GABLE_LIMITS.breakHeightMin,
    Math.max(BROKEN_GABLE_LIMITS.breakHeightMin, round2(height - 0.05)),
  );
  const apexLimit = shape === "broken" ? maxBrokenApexOffset(width, breakInset) : width / 2;
  const apexOffset = clampApexOffset(
    boundedNumber(raw.apexOffset, 0, -apexLimit, apexLimit),
    apexLimit * 2,
  );
  return { shape, height, apexOffset, breakHeight, breakInset };
}

/** Настройки фронтона конкретной стены; у стен без сохранённого фронтона — «Без фронтона». */
export function sidingWallGable(perimeter: SidingPerimeter, index: number): SideGableParameters {
  const length = Math.max(0.2, sidingWallLengths(perimeter.points)[index] ?? 3);
  return sanitizeWallGable(perimeter.wallGables?.[index], length);
}

/** Раскладка H-профиля конкретной стены; у стен без сохранённого значения — «Самый выгодный». */
export function sidingWallHPlacement(perimeter: SidingPerimeter, index: number): HProfilePlacement {
  const stored = perimeter.wallHPlacements?.[index];
  return stored ? sanitizeHProfilePlacement(stored) : sanitizeHProfilePlacement(undefined);
}

/** Рассчитанная геометрия фронтона стены периметра (null, если стена «Без фронтона»). */
export function sidingWallGeometry(perimeter: SidingPerimeter, index: number): GableGeometry | null {
  const gable = sidingWallGable(perimeter, index);
  if (gable.shape === "none") return null;
  const length = Math.max(0.2, sidingWallLengths(perimeter.points)[index] ?? 3);
  const height = clampWallHeight(perimeter.heights[index]);
  return getGableGeometry(
    { ...DEFAULT_SIDING, facadeLength: length, facadeHeight: height },
    { ...DEFAULT_TEST_FACADE, mode: "side-gable", sideGable: gable },
  );
}

function clampWallOpening(opening: FacadeOpening, length: number, height: number, geometry: GableGeometry | null): FacadeOpening {
  if (geometry && opening.kind === "window") {
    const clamped = clampOpening(opening, length, geometry.totalHeight);
    return clampGableOpening(clamped, geometry, clamped);
  }
  return clampOpening(opening, length, height);
}

/** Восстанавливает ввод одной стены, но размеры и углы всегда берёт из актуального периметра. */
export function sidingWallInput(perimeter: SidingPerimeter, index: number, fallback: SidingInput): SidingInput {
  const saved = perimeter.wallInputs?.[index];
  const length = Math.max(0.2, sidingWallLengths(perimeter.points)[index] ?? 3);
  const height = clampWallHeight(perimeter.heights[index]);
  const geometry = sidingWallGeometry(perimeter, index);
  const source = saved ?? { ...fallback, openings: index === perimeter.selected && !perimeter.wallInputs ? fallback.openings : [] };
  return {
    ...source,
    facadeLength: length,
    facadeHeight: height,
    openings: source.openings.map((opening) => clampWallOpening(opening, length, height, geometry)),
    ...sidingWallEdges(perimeter, index),
  };
}

function sanitizeWallInput(value: unknown, length: number, height: number, geometry: GableGeometry | null): SidingInput | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<SidingInput>;
  const openings: FacadeOpening[] = Array.isArray(raw.openings)
    ? raw.openings.slice(0, 100).filter((opening): opening is FacadeOpening =>
      Boolean(opening && (opening.kind === "window" || opening.kind === "door") &&
        Number.isFinite(opening.width) && Number.isFinite(opening.height) &&
        Number.isFinite(opening.x) && Number.isFinite(opening.y)),
    ).map((opening, index) => clampWallOpening({
      ...opening,
      id: typeof opening.id === "string" ? opening.id : `wall-opening-${index}`,
      trim: opening.trim === "jamb" ? "jamb" : "j",
    }, length, height, geometry))
    : [];
  return {
    ...DEFAULT_SIDING,
    facadeLength: length,
    facadeHeight: height,
    colorId: getSidingPanelColor(String(raw.colorId ?? DEFAULT_SIDING.colorId)).id,
    trimColors: normalizeTrimColors(raw.trimColors),
    singleColor: false,
    straightTop: true,
    sparePct: Number.isFinite(raw.sparePct) ? Math.min(50, Math.max(0, raw.sparePct!)) : 0,
    leftEdge: raw.leftEdge === "j" || raw.leftEdge === "inner" ? raw.leftEdge : "outer",
    rightEdge: raw.rightEdge === "j" || raw.rightEdge === "inner" ? raw.rightEdge : "outer",
    openings,
  };
}

/** Приводит сохранённые данные к безопасному виду; битый периметр не восстанавливается. */
export function sanitizeSidingPerimeter(raw: unknown): SidingPerimeter | null {
  if (!raw || typeof raw !== "object") return null;
  const source = raw as {
    points?: unknown;
    heights?: unknown;
    included?: unknown;
    wallInputs?: unknown;
    wallGables?: unknown;
    wallHPlacements?: unknown;
    selected?: unknown;
    active?: unknown;
  };
  if (!Array.isArray(source.points) || source.points.length < 3 || source.points.length > 100) return null;
  const points = source.points.map((value) => {
    const point = (value ?? {}) as { x?: unknown; y?: unknown };
    return { x: round3(Number(point.x)), y: round3(Number(point.y)) };
  });
  const simplified = simplifyClosedPolygon(points);
  if (!isValidSidingPerimeter(simplified)) return null;
  const storedHeights = Array.isArray(source.heights) ? source.heights : [];
  const heights = simplified.map((_, index) => clampWallHeight(storedHeights[index]));
  const storedIncluded = Array.isArray(source.included) ? source.included : [];
  const included = simplified.map((_, index) => storedIncluded[index] !== false);
  const lengths = sidingWallLengths(simplified);
  const storedWallGables = Array.isArray(source.wallGables) ? source.wallGables : null;
  const wallGables = storedWallGables
    ? simplified.map((_, index) => sanitizeWallGable(storedWallGables[index], lengths[index]))
    : undefined;
  const storedWallHPlacements = Array.isArray(source.wallHPlacements) ? source.wallHPlacements : null;
  const wallHPlacements = storedWallHPlacements
    ? simplified.map((_, index) => sanitizeHProfilePlacement(storedWallHPlacements[index]))
    : undefined;
  const storedWallInputs = Array.isArray(source.wallInputs) ? source.wallInputs : null;
  const wallInputs = storedWallInputs
    ? simplified.map((_, index) => {
      const gable = wallGables?.[index];
      const geometry = gable && gable.shape !== "none"
        ? getGableGeometry(
          { ...DEFAULT_SIDING, facadeLength: Math.max(0.2, lengths[index]), facadeHeight: heights[index] },
          { ...DEFAULT_TEST_FACADE, mode: "side-gable", sideGable: gable },
        )
        : null;
      return sanitizeWallInput(storedWallInputs[index], lengths[index], heights[index], geometry) ?? {
        ...DEFAULT_SIDING, facadeLength: lengths[index], facadeHeight: heights[index], openings: [],
      };
    })
    : undefined;
  const selectedRaw = Number(source.selected);
  const selected = Number.isFinite(selectedRaw)
    ? Math.max(0, Math.min(simplified.length - 1, Math.trunc(selectedRaw)))
    : 0;
  const result: SidingPerimeter = {
    points: simplified.map((point) => ({ x: round3(point.x), y: round3(point.y) })),
    heights,
    included,
    ...(wallInputs ? { wallInputs } : {}),
    ...(wallGables ? { wallGables } : {}),
    ...(wallHPlacements ? { wallHPlacements } : {}),
    selected,
    active: source.active !== false,
  };
  return orientSidingPerimeterClockwise(result);
}

/* БЛОК: Нумерация стен по часовой стрелке (orientSidingPerimeterClockwise)
 * ЗА ЧТО ОТВЕЧАЕТ: Стены «Стена 1», «Стена 2»… всегда идут по часовой стрелке, как их видно на плане.
 *   Если контур начерчен против часовой стрелки, точки разворачиваются, а высоты, признак «Не учитывать»,
 *   настройки и фронтоны каждой стены, а также выбранная стена переносятся вместе с ними на новые номера.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Знак площади контура (экранные координаты: ось Y направлена вниз).
 * КАК ИЗМЕНИТЬ: Не требуется. */
export function orientSidingPerimeterClockwise(perimeter: SidingPerimeter): SidingPerimeter {
  const n = perimeter.points.length;
  if (n < 3 || signedPolygonArea(perimeter.points) >= 0) return perimeter;
  /* После разворота точек стена j — это прежняя стена (n − 2 − j) mod n, пройденная в обратную сторону. */
  const oldIndex = (index: number) => (((n - 2 - index) % n) + n) % n;
  const reorder = <T,>(items: readonly T[]): T[] => items.map((_, index) => items[oldIndex(index)]);
  return {
    ...perimeter,
    points: [...perimeter.points].reverse(),
    heights: reorder(perimeter.heights),
    included: reorder(perimeter.included),
    ...(perimeter.wallInputs ? { wallInputs: reorder(perimeter.wallInputs) } : {}),
    ...(perimeter.wallGables ? { wallGables: reorder(perimeter.wallGables) } : {}),
    ...(perimeter.wallHPlacements ? { wallHPlacements: reorder(perimeter.wallHPlacements) } : {}),
    selected: oldIndex(perimeter.selected),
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
