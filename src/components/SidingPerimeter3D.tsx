/* ============================================================================
 * ФАЙЛ: src/components/SidingPerimeter3D.tsx — 3D-вид дома, построенного в калькуляторе сайдинга
 * ЗА ЧТО ОТВЕЧАЕТ: Рисует изометрический дом по тому же замкнутому контуру, что и «План фасада».
 *   — Показывает форму каждой стены: «Без фронтона», «С фронтоном» и «С ломаным фронтоном»,
 *     подстраивая 3D-крышу (двускатную, ломаную мансардную, односкатную, вальмовую или многоскатную).
 *   — Точно передаёт выбранные цвета всех элементов: сайдинг, стартовая планка (белая, с разрывом
 *     под дверьми), H-профили (в позициях швов своей стены), финишная планка, J-профиль (по краям,
 *     скатам фронтонов и проёмам), околооконная планка + финишная, наружные и внутренние углы.
 *   — Стены и фронтоны стыкуются с кровлей по общим кромкам из src/data/sidingRoof3D.ts.
 *   — При выборе стены миниатюра автоматически поворачивается на выбранную сторону, поддерживается
 *     ручное вращение перетаскиванием и полноэкранный осмотр (только снаружи, без кнопок камеры).
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: SidingPerimeter, sidingWallInput(), sidingWallGeometry(),
 *   sidingWallHPlacement() из src/data/sidingPerimeter.ts; швы — sidingSeams() из
 *   src/data/sidingPerimeterCalc.ts; палитры — src/data/siding.ts и ROOF_COLORS из src/data/house3D.ts.
 * КАК ИЗМЕНИТЬ: Масштаб проекции — SCALE; класс ceiling-3d-fit ограничивает высоту миниатюры.
 * ========================================================================= */

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Box, Maximize2, Play, RotateCcw, X } from "lucide-react";
import {
  SIDING_ELEMENTS,
  getSidingColor,
  getSidingPanelColor,
  getTrimColor,
  startSegmentsMm,
  type EdgeTrim,
  type FacadeOpening,
  type SidingColor,
  type SidingInput,
} from "../data/siding";
import {
  sidingCornerTrim,
  sidingWallGeometry,
  sidingWallHPlacement,
  sidingWallInput,
  type SidingPerimeter,
} from "../data/sidingPerimeter";
import { sidingSeams } from "../data/sidingPerimeterCalc";
import {
  buildSidingRoof,
  profileHeightAt,
  profileSpansAt,
  sidingWallProfile,
  wallInFrontOfRoof,
  wallPoint,
  type Point3D,
  type WallProfile,
} from "../data/sidingRoof3D";
import type { GableGeometry } from "../data/testFacade";
import { ROOF_COLORS } from "../data/house3D";
import type { PriceMap } from "../data/prices";
import { outwardEdgeNormal, polygonBounds, type RoomPoint } from "../data/roomPolygon";
import { cn } from "../utils/cn";

const SCALE = 42;
const COS30 = Math.cos(Math.PI / 6);
const AUTO_ROTATE_DEG_PER_SEC = 42;
const FOCUS_ANIM_MS = 280;
const clampZoom = (value: number) => Math.min(2.6, Math.max(0.6, value));
const EMPTY_PRICES: PriceMap = {};

type Pt = [number, number];
interface WallData {
  index: number;
  length: number;
  input: SidingInput;
  gable: GableGeometry | null;
  profile: WallProfile;
  seams: number[];
  startSegments: [number, number][];
}

interface PreparedWall extends WallData {
  a: RoomPoint;
  b: RoomPoint;
  normal: RoomPoint;
  outline: Point3D[];
}

/* Изометрическая проекция: X вправо-вниз, Y влево-вниз, Z вверх (камера смотрит со стороны +X, +Y). */
const project = (point: RoomPoint, z: number): Pt => [
  (point.x - point.y) * COS30 * SCALE,
  (point.x + point.y) * 0.5 * SCALE - z * SCALE,
];
const project3 = (point: Point3D): Pt => project(point, point.z);
const pointsAttr = (points: readonly Pt[]) =>
  points.map(([x, y]) => `${x.toFixed(3)},${y.toFixed(3)}`).join(" ");
const poly3Attr = (points: readonly Point3D[]) => pointsAttr(points.map(project3));

type GardenPlant = {
  x: number;
  y: number;
  size: number;
  angle: number;
  tone: number;
};

type GardenSpot = {
  x: number;
  y: number;
  radius: number;
};

function seededRandom(seed: number) {
  let value = seed >>> 0;
  return () => {
    value = (1664525 * value + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

/** A deterministic decorative grove in model coordinates, outside the building footprint. */
function makeGarden(points: readonly RoomPoint[]): { center: RoomPoint; radius: number; grass: GardenPlant[]; bushes: GardenPlant[]; flowers: GardenPlant[] } {
  const bounds = polygonBounds(points);
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cy = (bounds.minY + bounds.maxY) / 2;
  const radius = Math.max(bounds.width, bounds.height) * 0.66 + 1.1;
  const random = seededRandom(Math.round((cx + cy + radius) * 1000));
  const spots: GardenSpot[] = [];
  const grass: GardenPlant[] = [];
  const bushes: GardenPlant[] = [];
  const flowers: GardenPlant[] = [];
  const houseRadius = Math.max(bounds.width, bounds.height) * 0.52 + 0.25;
  for (let i = 0; i < 200; i++) {
    const angle = random() * Math.PI * 2;
    const distance = Math.sqrt(random()) * radius * 0.94;
    const x = Math.cos(angle) * distance;
    const y = Math.sin(angle) * distance;
    if (Math.hypot(x - cx, y - cy) < houseRadius) continue;
    if (random() < 0.09 && spots.every((spot) => Math.hypot(spot.x - x, spot.y - y) > 0.75)) {
      spots.push({ x, y, radius: 0.18 + random() * 0.08 });
    } else if (grass.length < 130) {
      grass.push({ x, y, size: 0.12 + random() * 0.09, angle: random() * Math.PI * 2, tone: random() });
    }
  }
  spots.forEach((spot, i) => {
    bushes.push({ ...spot, size: spot.radius, angle: i * 1.7, tone: i % 3 });
    flowers.push({ x: spot.x + spot.radius * 0.3, y: spot.y - spot.radius * 0.2, size: spot.radius * 0.45, angle: i * 2.3, tone: i % 4 });
  });
  return { center: { x: cx, y: cy }, radius, grass, bushes, flowers };
}

function gardenEllipse(center: RoomPoint, radius: number) {
  return Array.from({ length: 48 }, (_, i) => {
    const angle = (i * Math.PI * 2) / 48;
    const p = project({ x: center.x + Math.cos(angle) * radius, y: center.y + Math.sin(angle) * radius }, -0.015);
    return p;
  });
}

function projectedBounds(points: readonly Point3D[]) {
  return polygonBounds(points.map((point) => {
    const [x, y] = project3(point);
    return { x, y };
  }));
}

function boundsOverlap(a: ReturnType<typeof projectedBounds>, b: ReturnType<typeof projectedBounds>) {
  return a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY;
}

function fitViewBox(
  bounds: ReturnType<typeof projectedBounds>,
  frame: { width: number; height: number; offsetX?: number },
  zoom: number,
  viewport?: { width: number; height: number; controlsHeight: number } | null,
) {
  let width = frame.width / zoom;
  let height = frame.height / zoom;
  if (viewport && viewport.width > 16 && viewport.height > 0) {
    const topMargin = viewport.controlsHeight + 52;
    const safeHeight = Math.max(120, viewport.height - topMargin - 10);
    const scale = Math.min((viewport.width - 32) / frame.width, (safeHeight - 80) / frame.height) * zoom;
    width = viewport.width / scale;
    height = viewport.height / scale;
    const shiftX = (frame.offsetX ?? 0) * width / viewport.width;
    const viewCenterX = (bounds.minX + bounds.maxX) / 2 - shiftX;
    const viewCenterY = (bounds.minY + bounds.maxY) / 2 - height * topMargin / viewport.height;
    return `${viewCenterX - width / 2} ${viewCenterY - height / 2} ${width} ${height}`;
  }
  return `${(bounds.minX + bounds.maxX - width) / 2} ${(bounds.minY + bounds.maxY - height) / 2} ${width} ${height}`;
}

const normalizeDeg = (deg: number): number => {
  const mod = ((deg + 180) % 360 + 360) % 360 - 180;
  return mod === -180 ? 180 : mod;
};

const shortestAngleDelta = (from: number, to: number): number =>
  ((to - from + 540) % 360 + 360) % 360 - 180;

const rotatePoint = (point: RoomPoint, cos: number, sin: number): RoomPoint => ({
  x: point.x * cos - point.y * sin,
  y: point.x * sin + point.y * cos,
});

/* Точная заливка и тонкий контур доборного элемента: белый остаётся чисто белым,
   бежевый — бежевым, коричневый — коричневым и т. д. (без «серения» от trimEdge). */
function trimPalette(color: SidingColor): { fill: string; stroke: string } {
  return {
    fill: color.id === "white" ? "#f9f9f6" : color.hex,
    stroke: color.scheme.trimEdge,
  };
}

const screenU = (point: RoomPoint) => (point.x - point.y) * COS30;
const screenDepth = (point: RoomPoint) => point.x + point.y;

function depthAtU(a: RoomPoint, b: RoomPoint, u: number): number {
  const ua = screenU(a);
  const ub = screenU(b);
  const span = ub - ua;
  if (Math.abs(span) < 1e-6) return (screenDepth(a) + screenDepth(b)) / 2;
  const t = Math.max(0, Math.min(1, (u - ua) / span));
  return screenDepth(a) + (screenDepth(b) - screenDepth(a)) * t;
}

/* БЛОК: Выбор угла поворота на выбранную стену (computeWallFocusYaw)
 * ЗА ЧТО ОТВЕЧАЕТ: Подбирает угол поворота 3/4 (±20° от фронтального направления 45°),
 *   при котором выбранная стена смотрит прямо на зрителя и не перекрыта выступающими крыльями
 *   Г- или П-образного контура (если оба 3/4 перекрыты, берётся фронтальный 45°). */
export function computeWallFocusYaw(points: readonly RoomPoint[], wallIndex: number): number {
  const n = points.length;
  if (n < 3) return 0;
  const idx = ((wallIndex % n) + n) % n;
  const normal = outwardEdgeNormal(points, idx);
  const normalAngle = (Math.atan2(normal.y, normal.x) * 180) / Math.PI;
  const minX = Math.min(...points.map((point) => point.x));
  const maxX = Math.max(...points.map((point) => point.x));
  const minY = Math.min(...points.map((point) => point.y));
  const maxY = Math.max(...points.map((point) => point.y));
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;

  const candidates = [25, 65, 45];
  let bestYaw = normalizeDeg(25 - normalAngle);
  let bestScore = -Infinity;

  for (const target of candidates) {
    const yaw = normalizeDeg(target - normalAngle);
    const rad = (yaw * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const rotated = points.map((point) => rotatePoint({ x: point.x - cx, y: point.y - cy }, cos, sin));
    const a = rotated[idx];
    const b = rotated[(idx + 1) % n];
    const uLo = Math.min(screenU(a), screenU(b));
    const uHi = Math.max(screenU(a), screenU(b));
    const totalSpan = Math.max(1e-5, uHi - uLo);

    const blocked: [number, number][] = [];
    for (let j = 0; j < n; j++) {
      if (j === idx) continue;
      const ja = rotated[j];
      const jb = rotated[(j + 1) % n];
      const jLo = Math.max(uLo, Math.min(screenU(ja), screenU(jb)));
      const jHi = Math.min(uHi, Math.max(screenU(ja), screenU(jb)));
      if (jHi - jLo <= 1e-4) continue;
      const mid = (jLo + jHi) / 2;
      if (depthAtU(ja, jb, mid) > depthAtU(a, b, mid) + 1e-3) {
        blocked.push([jLo, jHi]);
      }
    }
    blocked.sort((l, r) => l[0] - r[0]);
    let occluded = 0;
    let curLo = -Infinity;
    let curHi = -Infinity;
    for (const [lo, hi] of blocked) {
      if (lo > curHi) {
        if (curHi > curLo) occluded += curHi - curLo;
        curLo = lo;
        curHi = hi;
      } else {
        curHi = Math.max(curHi, hi);
      }
    }
    if (curHi > curLo) occluded += curHi - curLo;

    const visibleRatio = Math.max(0, 1 - occluded / totalSpan);
    const anglePenalty = target === 45 ? 0.5 : target === 65 ? 0.02 : 0;
    const score = visibleRatio * 100 - anglePenalty;
    if (score > bestScore) {
      bestScore = score;
      bestYaw = yaw;
    }
  }
  return Math.round(bestYaw * 10) / 10;
}

/* БЛОК: Точная сортировка стен от дальних к ближним (sortWallsBackToFront)
 * ЗА ЧТО ОТВЕЧАЕТ: Исключает неверное перекрытие стен на вогнутых (Г/П/Т-образных) домах при любом
 *   угле поворота: для перекрывающихся по экрану стен сравнивается их глубина в середине перекрытия. */
function sortWallsBackToFront(walls: readonly PreparedWall[]): PreparedWall[] {
  const count = walls.length;
  if (count <= 1) return [...walls];
  const avgDepth = walls.map((wall) => (screenDepth(wall.a) + screenDepth(wall.b)) / 2);
  const after: number[][] = Array.from({ length: count }, () => []);
  const inDegree = new Array<number>(count).fill(0);

  for (let i = 0; i < count; i++) {
    const wi = walls[i];
    const iLo = Math.min(screenU(wi.a), screenU(wi.b));
    const iHi = Math.max(screenU(wi.a), screenU(wi.b));
    for (let j = i + 1; j < count; j++) {
      const wj = walls[j];
      const lo = Math.max(iLo, Math.min(screenU(wj.a), screenU(wj.b)));
      const hi = Math.min(iHi, Math.max(screenU(wj.a), screenU(wj.b)));
      if (hi - lo <= 1e-4) continue;
      const mid = (lo + hi) / 2;
      const di = depthAtU(wi.a, wi.b, mid);
      const dj = depthAtU(wj.a, wj.b, mid);
      if (di < dj - 1e-4) {
        after[i].push(j);
        inDegree[j]++;
      } else if (dj < di - 1e-4) {
        after[j].push(i);
        inDegree[i]++;
      }
    }
  }

  const ordered: number[] = [];
  const used = new Array<boolean>(count).fill(false);
  while (ordered.length < count) {
    let pick = -1;
    for (let i = 0; i < count; i++) {
      if (used[i] || inDegree[i] > 0) continue;
      if (pick === -1 || avgDepth[i] < avgDepth[pick]) pick = i;
    }
    if (pick === -1) {
      for (let i = 0; i < count; i++) {
        if (!used[i] && (pick === -1 || avgDepth[i] < avgDepth[pick])) pick = i;
      }
    }
    used[pick] = true;
    ordered.push(pick);
    for (const next of after[pick]) inDegree[next]--;
  }
  return ordered.map((index) => walls[index]);
}

/* Полоса J-профиля вдоль наклонного ската фронтона в 3D-координатах стены. */
function slopeStripQuad(
  at: (distance: number, z: number) => Point3D,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  widthM: number,
): Point3D[] {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const len = Math.hypot(dx, dz) || 1;
  /* Внутренняя нормаль вниз внутрь фронтона (dz > 0 на левом скате, dz < 0 на правом). */
  let nx = dz / len;
  let nz = -dx / len;
  if (nz > 0) {
    nx = -nx;
    nz = -nz;
  }
  return [
    at(x0, z0),
    at(x1, z1),
    at(x1 + nx * widthM, z1 + nz * widthM),
    at(x0 + nx * widthM, z0 + nz * widthM),
  ];
}

/* П-образная рамка обрамления проёма (лево, верх, право) в 3D-координатах стены. */
function openingTrimQuads(
  at: (distance: number, z: number) => Point3D,
  opening: FacadeOpening,
  wallLength: number,
  thickness: number,
): Point3D[][] {
  const x0 = opening.x;
  const x1 = opening.x + opening.width;
  const y0 = opening.y;
  const y1 = opening.y + opening.height;
  const ox0 = Math.max(0, x0 - thickness);
  const ox1 = Math.min(wallLength, x1 + thickness);
  const oy1 = y1 + thickness;
  return [
    [at(ox0, y0), at(x0, y0), at(x0, y1), at(ox0, oy1)],
    [at(ox0, oy1), at(x0, y1), at(x1, y1), at(ox1, oy1)],
    [at(x1, y0), at(ox1, y0), at(ox1, oy1), at(x1, y1)],
  ];
}

export default function SidingPerimeter3D({
  perimeter,
  fallback,
  roofColorId,
  showRoof = true,
  prices = EMPTY_PRICES,
  focusTick = 0,
  switcher,
}: {
  perimeter: SidingPerimeter;
  fallback: SidingInput;
  roofColorId?: string;
  showRoof?: boolean;
  /** Цены для подбора «Самый выгодный» раскладки H-профиля каждой стены. */
  prices?: PriceMap;
  /** Счётчик кликов по кнопкам стен — позволяет повернуть сцену повторным кликом на ту же стену. */
  focusTick?: number;
  /** Кнопки стен: остаются доступны и в 3D-режиме, чтобы выбирать и исключать стены. */
  switcher?: ReactNode;
}) {
  const targetFocusYaw = useMemo(
    () => computeWallFocusYaw(perimeter.points, perimeter.selected),
    [perimeter.points, perimeter.selected],
  );
  const [zoomed, setZoomed] = useState(false);
  const [yaw, setYaw] = useState<number>(() => targetFocusYaw);
  const [autoRotate, setAutoRotate] = useState(false);
  const [wheelZoom, setWheelZoom] = useState(1);
  const [fullscreenViewport, setFullscreenViewport] = useState<{ width: number; height: number; controlsHeight: number } | null>(null);
  const fullscreenRef = useRef<HTMLDivElement>(null);
  const controlsRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ x: number; yaw: number } | null>(null);
  const dismissOnClick = useRef(false);
  const yawRef = useRef(yaw);
  yawRef.current = yaw;
  const focusAnimRef = useRef(0);
  const lastSelectionRef = useRef<{ selected: number; count: number; tick: number }>({
    selected: perimeter.selected,
    count: perimeter.points.length,
    tick: focusTick,
  });
  const patternBase = useId().replace(/[^a-zA-Z0-9_-]/g, "");

  /* БЛОК: Автоматический поворот миниатюры на выбранную стену
   * ЗА ЧТО ОТВЕЧАЕТ: При нажатии на кнопку «Стена 1», «Стена 2»… плавно поворачивает дом
   *   по кратчайшей дуге к выбранной стороне (при prefers-reduced-motion — сразу). */
  useEffect(() => {
    const prev = lastSelectionRef.current;
    if (
      prev.selected === perimeter.selected &&
      prev.count === perimeter.points.length &&
      prev.tick === focusTick
    ) return;
    lastSelectionRef.current = {
      selected: perimeter.selected,
      count: perimeter.points.length,
      tick: focusTick,
    };
    setAutoRotate(false);
    if (focusAnimRef.current) {
      window.cancelAnimationFrame(focusAnimRef.current);
      focusAnimRef.current = 0;
    }
    const reduced =
      typeof window === "undefined" ||
      typeof window.requestAnimationFrame !== "function" ||
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const startYaw = yawRef.current;
    const delta = shortestAngleDelta(startYaw, targetFocusYaw);
    if (reduced || Math.abs(delta) < 0.2) {
      setYaw(targetFocusYaw);
      return;
    }
    const startTime = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - startTime) / FOCUS_ANIM_MS);
      const eased = 1 - Math.pow(1 - t, 3);
      setYaw(normalizeDeg(startYaw + delta * eased));
      if (t < 1) {
        focusAnimRef.current = window.requestAnimationFrame(step);
      } else {
        focusAnimRef.current = 0;
        setYaw(targetFocusYaw);
      }
    };
    focusAnimRef.current = window.requestAnimationFrame(step);
    return () => {
      if (focusAnimRef.current) {
        window.cancelAnimationFrame(focusAnimRef.current);
        focusAnimRef.current = 0;
      }
    };
  }, [perimeter.selected, perimeter.points.length, focusTick, targetFocusYaw]);

  useEffect(() => {
    if (!zoomed) {
      setAutoRotate(false);
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setZoomed(false);
    };
    document.addEventListener("keydown", onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [zoomed]);

  useEffect(() => {
    const viewport = fullscreenRef.current;
    const controls = controlsRef.current;
    if (!zoomed || !viewport || !controls) return;
    const update = () => setFullscreenViewport({
      width: viewport.clientWidth,
      height: viewport.clientHeight,
      controlsHeight: controls.offsetHeight,
    });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(viewport);
    observer.observe(controls);
    return () => observer.disconnect();
  }, [zoomed]);

  /* Автовращение в полноэкранном режиме снаружи; при закрытии окна останавливается. */
  useEffect(() => {
    if (!zoomed || !autoRotate) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(80, Math.max(0, now - last));
      last = now;
      setYaw(normalizeDeg(yawRef.current - (dt / 1000) * AUTO_ROTATE_DEG_PER_SEC));
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [zoomed, autoRotate]);

  const roof = ROOF_COLORS.find((item) => item.id === roofColorId) ?? ROOF_COLORS[3];
  const model = useMemo(() => {
    const n = perimeter.points.length;
    const { minX, minY, maxX, maxY } = polygonBounds(perimeter.points);
    const points = perimeter.points.map(({ x, y }) => ({ x: x - (minX + maxX) / 2, y: y - (minY + maxY) / 2 }));
    const included = points.map((_, index) => perimeter.included[index] !== false);
    const includedCount = included.filter(Boolean).length;
    const gables = points.map((_, index) => sidingWallGeometry(perimeter, index));
    const profiles = points.map((_, index) => sidingWallProfile(perimeter.heights[index], gables[index]));
    const roof = includedCount === n ? buildSidingRoof(points, perimeter.heights, gables, profiles) : null;
    const eaves = roof?.eaves ?? profiles;
    const inputs = points.map((_, index) => sidingWallInput(perimeter, index, fallback));
    const walls: WallData[] = inputs.flatMap((input, index) => included[index] ? [{
      index,
      input,
      length: gables[index]?.width ?? input.facadeLength,
      gable: gables[index],
      profile: eaves[index],
      seams: sidingSeams(input, gables[index], sidingWallHPlacement(perimeter, index), prices),
      startSegments: startSegmentsMm(Math.round((gables[index]?.width ?? input.facadeLength) * 1000), input.openings),
    }] : []);

    const garden = makeGarden(points);
    const vertexTrims = points.map((_, vertex) => {
      const previous = (vertex + n - 1) % n;
      if (!included[previous] && !included[vertex]) return null;
      const trim = included[previous] && included[vertex] ? sidingCornerTrim(perimeter.points, vertex) : "j";
      const part = trim === "j" ? "jProfile" : trim === "inner" ? "innerCorner" : "outerCorner";
      return { trim, color: getTrimColor(inputs[included[previous] ? previous : vertex], part) };
    });

    // Use a rotation-independent scale and center each frame on the projected house and garden.
    const shadow = points.map(({ x, y }) => ({ x: x * 1.06, y: y * 1.06, z: -0.03 }));
    const ring = (radius: number, z: number) => Array.from({ length: 48 }, (_, i) => {
      const angle = i * Math.PI * 2 / 48;
      return { x: garden.center.x + Math.cos(angle) * radius, y: garden.center.y + Math.sin(angle) * radius, z };
    });
    const gardenBounds = [
      ...ring(garden.radius, -0.02),
      ...garden.grass.map((plant) => ({ ...plant, z: plant.size })),
      ...garden.bushes.map((plant) => ({ ...plant, z: plant.size })),
      ...garden.flowers.map((plant) => ({ ...plant, z: plant.size })),
    ];
    const visibleBounds = projectedBounds([...shadow, ...gardenBounds]);
    const highest = Math.max(
      0,
      ...walls.flatMap(({ index, profile }) => profile.map(({ x, z }) => {
        const point = wallPoint(points[index], points[(index + 1) % n], x, z);
        return z + Math.hypot(point.x, point.y) / Math.SQRT2;
      })),
      ...(roof?.faces.flatMap(({ points }) => points.map(({ x, y, z }) => z + Math.hypot(x, y) / Math.SQRT2)) ?? []),
    );
    const frame = {
      width: visibleBounds.maxX - visibleBounds.minX + 14,
      height: Math.max(visibleBounds.maxY - visibleBounds.minY, highest * SCALE + 14) + 42,
      offsetX: 0,
    };
    return { points, walls, shadow, vertexTrims, roof, includedCount, frame, garden };
  }, [perimeter, fallback, prices]);

  const scene = useMemo(() => {
    const rad = yaw * Math.PI / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const centered = model.points.map((point) => rotatePoint(point, cos, sin));
    const rotate3 = (point: Point3D) => ({ ...rotatePoint(point, cos, sin), z: point.z });
    const shadow = model.shadow.map(rotate3);
    const garden = {
      ...model.garden,
      center: rotatePoint(model.garden.center, cos, sin),
      grass: model.garden.grass.map((plant) => ({ ...plant, ...rotatePoint(plant, cos, sin) })),
      bushes: model.garden.bushes.map((plant) => ({ ...plant, ...rotatePoint(plant, cos, sin) })),
      flowers: model.garden.flowers.map((plant) => ({ ...plant, ...rotatePoint(plant, cos, sin) })),
    };
    const walls = sortWallsBackToFront(model.walls.flatMap((wall) => {
      const { index, profile } = wall;
      const normal = outwardEdgeNormal(centered, index);
      if (normal.x + normal.y <= 1e-6) return [];
      const a = centered[index];
      const b = centered[(index + 1) % centered.length];
      return [{ ...wall, a, b, normal, outline: [
        { ...a, z: 0 }, { ...b, z: 0 }, ...profile.map(({ x, z }) => wallPoint(a, b, x, z)),
      ] }];
    }));

    const wallBounds = walls.map((wall) => projectedBounds(wall.outline));
    const roofFaces = (showRoof ? model.roof?.faces ?? [] : []).map((face) => {
      const points = face.points.map(rotate3) as typeof face.points;
      const bounds = projectedBounds(points);
      // A wall masks only the parts of a slope that are behind it along the camera ray.
      const occluders = walls.flatMap((wall, i) => {
        if (!boundsOverlap(bounds, wallBounds[i])) return [];
        const front = wallInFrontOfRoof(wall.outline, points);
        return front.length >= 3 && boundsOverlap(bounds, projectedBounds(front)) ? [front] : [];
      });
      const depth = points.reduce((sum, point) => sum + point.x + point.y + point.z, 0) / 3;
      return { ...face, points, depth, occluders, bounds };
    }).sort((a, b) => a.depth - b.depth);
    const ringNow = (radius: number, z: number) => Array.from({ length: 48 }, (_, i) => {
      const angle = i * Math.PI * 2 / 48;
      const p = project({ x: garden.center.x + Math.cos(angle) * radius, y: garden.center.y + Math.sin(angle) * radius }, z);
      return { ...garden.center, z: 0, x: p[0], y: p[1] };
    });
    const gardenEdge = [
      ...ringNow(garden.radius, -0.015),
      ...garden.grass.map((plant) => ({ ...plant, z: plant.size * 1.15 })),
      ...garden.bushes.map((plant) => ({ ...plant, z: plant.size * 1.3 })),
      ...garden.flowers.map((plant) => ({ ...plant, z: plant.size * 2 })),
    ];
    const bounds = projectedBounds([
      ...shadow, ...walls.flatMap((wall) => wall.outline), ...roofFaces.flatMap((face) => face.points), ...gardenEdge,
    ]);
    return { centered, shadow, walls, roofFaces, garden, bounds };
  }, [model, showRoof, yaw]);

  const onPointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!event.isPrimary || event.button !== 0) return;
    if (focusAnimRef.current) {
      window.cancelAnimationFrame(focusAnimRef.current);
      focusAnimRef.current = 0;
    }
    setAutoRotate(false);
    dismissOnClick.current = event.target === event.currentTarget;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { x: event.clientX, yaw };
  };

  const onPointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const distance = event.clientX - drag.x;
    if (Math.abs(distance) > 3) dismissOnClick.current = false;
    setYaw(normalizeDeg(drag.yaw - distance * 0.36));
  };

  const endDrag = () => {
    dragRef.current = null;
  };

  const resetView = () => {
    setAutoRotate(false);
    setYaw(targetFocusYaw);
    setWheelZoom(1);
  };

  const openFullscreen = () => {
    setWheelZoom(1);
    setZoomed(true);
  };

  const whiteStart = trimPalette(getSidingColor("white"));

  /* Одна и та же 3D-сцена используется и в миниатюре, и в полноэкранном окне. */
  const renderScene = (fullscreen: boolean) => {
    const sceneId = `siding-3d-${patternBase}-${fullscreen ? "full" : "card"}`;
    const patternId = `${sceneId}-ground`;
    const kind = model.roof?.kind;

    return (
      <svg
        viewBox={fitViewBox(scene.bounds, model.frame, fullscreen ? wheelZoom : 1, fullscreen ? fullscreenViewport : null)}
        preserveAspectRatio="xMidYMid meet"
        className={cn(
          "block w-full select-none cursor-grab touch-none active:cursor-grabbing",
          fullscreen ? "absolute inset-0 h-full overflow-visible" : "ceiling-3d-fit mx-auto h-auto max-h-[440px]",
        )}
        role="img"
        aria-label={`3D-вид построенного дома: ${model.includedCount} стен, стена ${perimeter.selected + 1}${scene.roofFaces.length ? "" : ", без крыши"}`}
        xmlns="http://www.w3.org/2000/svg"
        data-testid={fullscreen ? "siding-perimeter-3d-fullscreen-svg" : "siding-perimeter-3d-svg"}
        data-yaw={Math.round(yaw)}
        data-roof-kind={kind}
        data-focused-wall={perimeter.selected + 1}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
        onDoubleClick={resetView}
        onClick={fullscreen ? (event) => {
          if (event.target === event.currentTarget && dismissOnClick.current) setZoomed(false);
        } : undefined}
        onWheel={fullscreen ? (event) => {
          if (event.deltaY !== 0) setWheelZoom((current) => clampZoom(current * (event.deltaY < 0 ? 1.1 : 1 / 1.1)));
        } : undefined}
      >
        <defs>
          <pattern id={patternId} width="24" height="24" patternUnits="userSpaceOnUse">
            <path d="M 24 0 H 0 V 24" fill="none" stroke="#20282b" strokeOpacity="0.045" strokeWidth="1" />
          </pattern>
          {scene.walls.map((wall) => (
            <clipPath key={wall.index} id={`${sceneId}-wall-${wall.index}`}>
              <polygon points={poly3Attr(wall.outline)} />
            </clipPath>
          ))}
          {scene.roofFaces.filter((face) => face.occluders.length > 0).map((face) => {
            const { minX, minY, width, height } = face.bounds;
            const region = { x: minX - 2, y: minY - 2, width: width + 4, height: height + 4 };
            return (
              <mask key={face.key} id={`${sceneId}-roof-${face.key}`} maskUnits="userSpaceOnUse" {...region}>
                <rect {...region} fill="white" />
                {face.occluders.map((outline, i) => (
                  <polygon key={i} points={poly3Attr(outline)} fill="black" stroke="black" strokeWidth="0.6" strokeLinejoin="round" />
                ))}
              </mask>
            );
          })}
        </defs>

        <g data-siding-3d-model="true">
          <g data-testid="siding-3d-garden" data-grass-count={scene.garden.grass.length} data-bush-count={scene.garden.bushes.length} data-flower-count={scene.garden.flowers.length}>
            <polygon points={pointsAttr(gardenEllipse(scene.garden.center, scene.garden.radius))} fill="#d8e9a9" stroke="#a8c86a" strokeWidth="1.4" />
            <polygon points={pointsAttr(gardenEllipse(scene.garden.center, scene.garden.radius * 0.97))} fill="#e8f3c9" fillOpacity="0.5" />
            {scene.garden.grass.map((plant, i) => renderGrass(plant, i))}
            {scene.garden.bushes.map((plant, i) => renderBush(plant, i))}
            {scene.garden.flowers.map((plant, i) => renderFlower(plant, i))}
          </g>
          <polygon points={poly3Attr(scene.shadow)} fill="#20282b" fillOpacity="0.08" />
          <polygon
            points={pointsAttr(scene.centered.map((point) => project(point, 0)))}
            fill={`url(#${patternId})`}
            stroke="#c9cdca"
            strokeWidth="1"
            strokeDasharray="4 3"
          />
          {scene.walls.map((wall) => (
            <g key={wall.index}>{renderWall(wall, `${sceneId}-wall-${wall.index}`)}</g>
          ))}
          {scene.roofFaces.length > 0 && (
            <g data-siding-3d-roof={kind} data-roof-color={roof.id}>
              {scene.roofFaces.map((face) => (
                <polygon
                  key={face.key}
                  points={poly3Attr(face.points)}
                  fill={face.shaded ? roof.shade : roof.hex}
                  mask={face.occluders.length ? `url(#${sceneId}-roof-${face.key})` : undefined}
                  stroke={roof.edge}
                  strokeWidth="1"
                  strokeLinejoin="round"
                />
              ))}
            </g>
          )}
        </g>
      </svg>
    );
  };

  function renderGrass(plant: GardenPlant, index: number) {
    const blades = [0, 1, 2].map((blade) => {
      const angle = plant.angle + blade * 2.1;
      const lean = Math.cos(angle) * plant.size * 0.32;
      const base = { x: plant.x + Math.sin(angle) * plant.size * 0.14, y: plant.y, z: -0.01 };
      const tip = { x: base.x + lean, y: base.y + Math.sin(angle) * plant.size * 0.1, z: plant.size * (0.8 + blade * 0.16) };
      return [project3({ ...base }), project3({ ...tip })];
    });
    return (
      <g key={`grass-${index}`} data-siding-3d-grass={index} stroke={["#4f8f35", "#6da844", "#3f7b2e"][index % 3]} strokeWidth={Math.max(0.8, plant.size * 0.16)} strokeLinecap="round">
        {blades.map(([a, b], i) => <line key={i} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} />)}
      </g>
    );
  }

  function renderBush(plant: GardenPlant, index: number) {
    const shades = [["#3e8b40", "#6dba56", "#2f7135"], ["#418943", "#70bd58", "#316f38"], ["#4b8c3e", "#7cc25f", "#39732f"]][plant.tone % 3];
    const spheres = [
      { dx: 0, dy: 0, dz: 0.72, r: 0.95 },
      { dx: -0.52, dy: 0.08, dz: 0.56, r: 0.7 },
      { dx: 0.5, dy: -0.05, dz: 0.58, r: 0.72 },
      { dx: 0, dy: 0.48, dz: 0.52, r: 0.66 },
    ];
    return (
      <g key={`bush-${index}`} data-siding-3d-bush={index}>
        <ellipse cx={project(plant, -0.01)[0]} cy={project(plant, -0.01)[1]} rx={plant.size * 1.35 * COS30 * SCALE} ry={plant.size * 0.68 * SCALE} fill="#2f5a2c" fillOpacity="0.25" />
        <path d={`M ${project3({ ...plant, z: 0 })[0]} l ${-plant.size * 0.16 * COS30 * SCALE} ${-plant.size * 0.3 * SCALE} l ${plant.size * 0.32 * COS30 * SCALE} 0 Z`} fill="#7a5336" />
        {spheres.map((sphere, i) => {
          const center = project({ x: plant.x + sphere.dx * plant.size, y: plant.y + sphere.dy * plant.size }, sphere.dz * plant.size);
          const rx = sphere.r * plant.size * SCALE * 0.82;
          const ry = sphere.r * plant.size * SCALE * 0.72;
          return (
            <g key={i}>
              <ellipse cx={center[0]} cy={center[1] + ry * 0.18} rx={rx} ry={ry * 0.84} fill={shades[2]} />
              <ellipse cx={center[0]} cy={center[1]} rx={rx} ry={ry} fill={shades[0]} />
              <ellipse cx={center[0] - rx * 0.24} cy={center[1] - ry * 0.3} rx={rx * 0.62} ry={ry * 0.55} fill={shades[1]} fillOpacity="0.85" />
              {[0, 1, 2].map((leaf) => {
                const a = plant.angle + i + leaf * 2.2;
                const lx = center[0] + Math.cos(a) * rx * 0.52;
                const ly = center[1] + Math.sin(a) * ry * 0.5;
                return <ellipse key={leaf} cx={lx} cy={ly} rx={rx * 0.26} ry={ry * 0.18} fill={shades[leaf % 2]} transform={`rotate(${a * 30} ${lx} ${ly})`} />;
              })}
            </g>
          );
        })}
      </g>
    );
  }

  function renderFlower(plant: GardenPlant, index: number) {
    const center = project(plant, plant.size * 1.5);
    const petals = ["#ffcb05", "#f47fa8", "#fff5df", "#a78bfa"][plant.tone % 4];
    const radius = plant.size * 0.62 * SCALE;
    const stemBase = project(plant, 0);
    return (
      <g key={`flower-${index}`} data-siding-3d-flower={index}>
        <line x1={stemBase[0]} y1={stemBase[1]} x2={center[0]} y2={center[1] + radius * 0.35} stroke="#3f8437" strokeWidth={Math.max(0.8, plant.size * 0.22)} strokeLinecap="round" />
        {[0, 1, 2, 3, 4].map((petal) => {
          const angle = (petal * Math.PI * 2) / 5 + plant.angle;
          return <ellipse key={petal} cx={center[0] + Math.cos(angle) * radius * 0.62} cy={center[1] + Math.sin(angle) * radius * 0.48} rx={radius * 0.52} ry={radius * 0.42} fill={petals} stroke="#ffffff" strokeOpacity="0.5" strokeWidth="0.4" />;
        })}
        <ellipse cx={center[0] - radius * 0.14} cy={center[1] - radius * 0.16} rx={radius * 0.42} ry={radius * 0.36} fill="#fff6c9" fillOpacity="0.7" />
        <circle cx={center[0]} cy={center[1]} r={radius * 0.34} fill="#e39f12" />
        <circle cx={center[0] - radius * 0.1} cy={center[1] - radius * 0.1} r={radius * 0.1} fill="#fff7cd" />
      </g>
    );
  }

  function renderWall(wall: PreparedWall, clipId: string) {
    const n = perimeter.points.length;
    const at = (distance: number, z: number) => wallPoint(wall.a, wall.b, distance / wall.length, z);
    const topAt = (distance: number) => profileHeightAt(wall.profile, distance / wall.length);
    const panelColor = getSidingPanelColor(wall.input.colorId);
    const scheme = panelColor.scheme;
    const hColor = getTrimColor(wall.input, "hProfile");
    const finishColor = getTrimColor(wall.input, "finish");
    const jColor = getTrimColor(wall.input, "jProfile");
    const jambColor = getTrimColor(wall.input, "jamb");
    const hPal = trimPalette(hColor);
    const finishPal = trimPalette(finishColor);
    const jPal = trimPalette(jColor);
    const jambPal = trimPalette(jambColor);
    const isSelected = wall.index === perimeter.selected;
    const facePoints = poly3Attr(wall.outline);
    const sloped = Boolean(wall.gable) || Math.abs(topAt(0) - topAt(wall.length)) > 1e-8;

    const rowPitch = SIDING_ELEMENTS.panel.height / 1000;
    const totalH = Math.max(...wall.profile.map(({ z }) => z));
    const rowHeights: number[] = [];
    for (let z = rowPitch; z < totalH - 0.015; z += rowPitch) rowHeights.push(z);

    /* Лёгкая светотень (до 6%) для объёма без искажения выбранного оттенка сайдинга. */
    const lightDot = wall.normal.x * 0.8 + wall.normal.y * 0.2;
    const shadeOpacity = lightDot < 0.35 ? 0.06 : lightDot < 0.7 ? 0.03 : 0;

    const rightVertex = wall.index;
    const leftVertex = (wall.index + 1) % n;
    const leftTrimInfo = model.vertexTrims[leftVertex];
    const rightTrimInfo = model.vertexTrims[rightVertex];
    const trimWidthFor = (trim: EdgeTrim) =>
      Math.min(wall.length * 0.16, trim === "outer" ? 0.098 : 0.058);

    return (
      <g
        data-siding-3d-wall={wall.index + 1}
        data-wall-depth={screenDepth(wall.a) + screenDepth(wall.b)}
        data-panel-color={panelColor.id}
        data-siding-3d-gable={wall.gable?.shape}
        data-selected-3d-wall={isSelected ? "true" : undefined}
      >
        <polygon
          data-siding-3d-face={wall.index + 1}
          points={facePoints}
          fill={scheme.panel}
          stroke={scheme.outline}
          strokeWidth="1.25"
          strokeLinejoin="round"
        />
        <g clipPath={`url(#${clipId})`}>
          {rowHeights.flatMap((z) => profileSpansAt(wall.profile, z).map(([left, right], i) => {
            const p0 = project3(wallPoint(wall.a, wall.b, left, z));
            const p1 = project3(wallPoint(wall.a, wall.b, right, z));
            return (
              <line key={`r-${z.toFixed(3)}-${i}`} x1={p0[0]} y1={p0[1]} x2={p1[0]} y2={p1[1]} stroke={scheme.panelLine} strokeWidth="0.7" />
            );
          }))}
          {shadeOpacity > 0 && (
            <polygon points={facePoints} fill="#20282b" fillOpacity={shadeOpacity} className="pointer-events-none" />
          )}
          {wall.startSegments.map(([fromMm, toMm], segIndex) => {
            const x0 = fromMm / 1000;
            const x1 = toMm / 1000;
            if (x1 - x0 <= 0.01) return null;
            return (
              <polygon
                key={`start-${segIndex}`}
                data-siding-3d-start="white"
                points={poly3Attr([at(x0, 0), at(x1, 0), at(x1, 0.055), at(x0, 0.055)])}
                fill={whiteStart.fill}
                stroke={whiteStart.stroke}
                strokeWidth="0.5"
              />
            );
          })}
          {wall.seams.map((seamMm) => {
            const sx = seamMm / 1000;
            const hw = 0.0365;
            const x0 = Math.max(0, sx - hw);
            const x1 = Math.min(wall.length, sx + hw);
            const h0 = topAt(x0);
            const h1 = topAt(x1);
            return (
              <polygon
                key={`h-${seamMm}`}
                data-siding-3d-h-profile={hColor.id}
                points={poly3Attr([at(x0, 0), at(x1, 0), at(x1, h1), at(x0, h0)])}
                fill={hPal.fill}
                stroke={hPal.stroke}
                strokeWidth="0.55"
                strokeLinejoin="round"
              />
            );
          })}
          {wall.input.openings.map((opening) => {
            const x0 = opening.x;
            const x1 = opening.x + opening.width;
            const y0 = opening.y;
            const y1 = opening.y + opening.height;
            const body = [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];
            const isJamb = opening.trim === "jamb";
            const trimColor = isJamb ? jambColor : jColor;
            const trimPal = isJamb ? jambPal : jPal;
            const outerQuads = openingTrimQuads(at, opening, wall.length, isJamb ? 0.095 : 0.065);
            const fill = opening.kind === "door" ? "#7a5a43" : "#cfe3f1";
            const frameStroke = opening.kind === "door" ? "#4d3826" : "#6b859e";
            const midX = (x0 + x1) / 2;
            const midY = (y0 + y1) / 2;
            const handlePos = project3(at(x0 + opening.width * 0.82, midY));
            return (
              <g
                key={opening.id}
                data-siding-3d-opening={opening.kind}
                data-siding-3d-opening-trim={opening.trim}
                data-trim-color={trimColor.id}
                data-trim-finish-color={isJamb ? finishColor.id : undefined}
              >
                {outerQuads.map((quad, qIdx) => (
                  <polygon
                    key={`ot-${qIdx}`}
                    data-opening-trim-part="outer"
                    points={poly3Attr(quad)}
                    fill={trimPal.fill}
                    stroke={trimPal.stroke}
                    strokeWidth="0.55"
                    strokeLinejoin="round"
                  />
                ))}
                {isJamb && (
                  <polyline
                    data-opening-trim-part="finish"
                    points={poly3Attr([
                      at(Math.max(0, x0 - 0.095), y0),
                      at(Math.max(0, x0 - 0.095), y1 + 0.095),
                      at(Math.min(wall.length, x1 + 0.095), y1 + 0.095),
                      at(Math.min(wall.length, x1 + 0.095), y0),
                    ])}
                    fill="none"
                    stroke={finishPal.fill}
                    strokeWidth="1.6"
                    strokeLinejoin="round"
                  />
                )}
                <polygon data-opening-body="true" points={poly3Attr(body)} fill={fill} stroke={frameStroke} strokeWidth="1" strokeLinejoin="round" />
                {opening.kind === "window" ? (
                  <g stroke="#8ea8c2" strokeWidth="0.85">
                    <line x1={project3(at(midX, y0))[0]} y1={project3(at(midX, y0))[1]} x2={project3(at(midX, y1))[0]} y2={project3(at(midX, y1))[1]} />
                    <line x1={project3(at(x0, midY))[0]} y1={project3(at(x0, midY))[1]} x2={project3(at(x1, midY))[0]} y2={project3(at(x1, midY))[1]} />
                  </g>
                ) : (
                  <circle cx={handlePos[0]} cy={handlePos[1]} r="1.9" fill="#e6d3a3" stroke="#4d3826" strokeWidth="0.5" />
                )}
              </g>
            );
          })}
          {sloped ? (
            wall.profile.slice(0, -1).map((pt, segIdx) => {
              const next = wall.profile[segIdx + 1];
              return (
                <polygon
                  key={`sj-${segIdx}`}
                  data-siding-3d-slope-j={jColor.id}
                  points={poly3Attr(slopeStripQuad(at, pt.x * wall.length, pt.z, next.x * wall.length, next.z, 0.075))}
                  fill={jPal.fill}
                  stroke={jPal.stroke}
                  strokeWidth="0.55"
                  strokeLinejoin="round"
                />
              );
            })
          ) : (
            <polygon
              data-siding-3d-finish={finishColor.id}
              points={poly3Attr([
                at(0, Math.max(0, totalH - 0.06)),
                at(wall.length, Math.max(0, totalH - 0.06)),
                at(wall.length, totalH),
                at(0, totalH),
              ])}
              fill={finishPal.fill}
              stroke={finishPal.stroke}
              strokeWidth="0.55"
              strokeLinejoin="round"
            />
          )}

          {leftTrimInfo && (() => {
            const pal = trimPalette(leftTrimInfo.color);
            const w = trimWidthFor(leftTrimInfo.trim);
            return (
              <polygon
                data-siding-3d-corner={leftTrimInfo.trim}
                data-corner-color={leftTrimInfo.color.id}
                data-corner-vertex={leftVertex}
                points={poly3Attr([at(0, 0), at(w, 0), at(w, topAt(w)), at(0, topAt(0))])}
                fill={pal.fill}
                stroke={pal.stroke}
                strokeWidth="0.6"
                strokeLinejoin="round"
              />
            );
          })()}
          {rightTrimInfo && (() => {
            const pal = trimPalette(rightTrimInfo.color);
            const w = trimWidthFor(rightTrimInfo.trim);
            return (
              <polygon
                data-siding-3d-corner={rightTrimInfo.trim}
                data-corner-color={rightTrimInfo.color.id}
                data-corner-vertex={rightVertex}
                points={poly3Attr([
                  at(wall.length - w, 0),
                  at(wall.length, 0),
                  at(wall.length, topAt(wall.length)),
                  at(wall.length - w, topAt(wall.length - w)),
                ])}
                fill={pal.fill}
                stroke={pal.stroke}
                strokeWidth="0.6"
                strokeLinejoin="round"
              />
            );
          })()}
        </g>
        {isSelected && (
          <line
            x1={project(wall.a, -0.02)[0]}
            y1={project(wall.a, -0.02)[1]}
            x2={project(wall.b, -0.02)[0]}
            y2={project(wall.b, -0.02)[1]}
            stroke="#ffcb05"
            strokeWidth="3.8"
            strokeLinecap="round"
          />
        )}
      </g>
    );
  }
  const fullscreenButton = (
    <button
      type="button"
      onClick={openFullscreen}
      title="Открыть 3D-вид на весь экран"
      aria-label="Открыть 3D-вид на весь экран"
      data-testid="siding-perimeter-3d-fullscreen-button"
      className="inline-flex h-7 items-center gap-1 rounded-lg border border-line bg-white px-2 text-[11.5px] font-bold text-graphite/70 transition-colors hover:border-graphite/45 hover:bg-smoke hover:text-graphite"
    >
      <Maximize2 size={12} strokeWidth={2.4} />
      <span className="hidden sm:inline">На весь экран</span>
    </button>
  );

  const fullscreen = zoomed && createPortal(
    <div
      ref={fullscreenRef}
      className="fixed inset-0 z-[100] isolate overscroll-none bg-[#f4f5f5]"
      role="dialog"
      aria-modal="true"
      aria-label="3D-вид построенного дома на весь экран"
      data-testid="siding-perimeter-3d-fullscreen"
      onClick={(event) => {
        if (event.target === event.currentTarget) setZoomed(false);
      }}
    >
      {model.includedCount === 0 ? (
        <div className="pointer-events-none absolute inset-0 grid place-items-center px-4 text-center text-[13px] font-semibold text-graphite/60">
          Нет учитываемых стен. Включите стену, чтобы увидеть дом.
        </div>
      ) : renderScene(true)}

      <div
        ref={controlsRef}
        className="pointer-events-none absolute inset-x-0 top-0 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 p-3 md:flex md:justify-between md:px-5"
      >
        <div className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-graphite/80">
          3D-осмотр · снаружи · {model.includedCount} стен
        </div>
        <div className="col-span-2 row-start-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 md:mr-auto">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-graphite/60">Масштаб</span>
            <div className="pointer-events-auto inline-flex rounded-lg border border-line bg-white/80 p-0.5" role="group" aria-label="Масштаб 3D">
              {[1, 1.5].map((zoom) => {
                const active = Math.abs(wheelZoom - zoom) < 0.01;
                return (
                  <button
                    key={zoom}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setWheelZoom(zoom)}
                    className={cn(
                      "inline-flex min-w-[44px] items-center justify-center rounded-md px-2.5 py-1 text-[11.5px] font-extrabold tabular transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pro",
                      active ? "bg-graphite text-white" : "text-graphite/65 hover:bg-smoke hover:text-graphite",
                    )}
                  >
                    {zoom}x
                  </button>
                );
              })}
            </div>
          </div>
          <div className="pointer-events-auto inline-flex items-center gap-1 rounded-lg border border-line bg-white/80 p-0.5">
            <button
              type="button"
              aria-pressed={autoRotate}
              onClick={() => setAutoRotate((value) => !value)}
              data-testid="siding-3d-auto-rotate"
              title="Вращать дом автоматически"
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11.5px] font-extrabold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pro",
                autoRotate ? "bg-graphite text-white" : "bg-pro text-graphite hover:bg-pro-soft",
              )}
            >
              <Play size={11.5} strokeWidth={2.6} className={cn("fill-current", autoRotate ? "text-pro" : "text-graphite")} />
              Автоматически
            </button>
            <button
              type="button"
              onClick={resetView}
              title="Сбросить вид"
              aria-label="Сбросить вид"
              className="grid h-[26px] w-[26px] place-items-center rounded-md text-graphite/60 transition-colors hover:bg-smoke hover:text-graphite focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pro"
            >
              <RotateCcw size={10.5} strokeWidth={2.5} />
            </button>
          </div>
        </div>
        <button
          type="button"
          autoFocus
          onClick={() => setZoomed(false)}
          aria-label="Закрыть"
          data-testid="siding-3d-fullscreen-close"
          className="pointer-events-auto col-start-2 row-start-1 grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-line bg-white/80 text-graphite/80 transition-colors hover:bg-white hover:text-graphite focus:outline-none focus-visible:ring-2 focus-visible:ring-pro"
        >
          <X size={19} strokeWidth={2.2} />
        </button>
      </div>
    </div>,
    document.body,
  );

  if (model.includedCount === 0) {
    return (
      <>
        <div
          className="overflow-hidden rounded-2xl border border-line bg-white shadow-[0_2px_20px_rgba(20,25,27,0.04)]"
          data-testid="siding-perimeter-3d-card"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2 lg:px-4">
            <div className="flex items-center gap-2">
              <Box size={16} strokeWidth={2.3} className="text-graphite/55" />
              <span className="text-[13px] font-extrabold text-graphite">3D · построенный дом</span>
            </div>
            {fullscreenButton}
          </div>
          {switcher}
          <div className="flex min-h-[260px] items-center justify-center bg-[#f4f5f5] px-4 text-center text-[13px] font-semibold text-graphite/50">
            Нет учитываемых стен — включите стену, чтобы увидеть дом.
          </div>
        </div>
        {fullscreen}
      </>
    );
  }

  return (
    <>
      <div
        className="overflow-hidden rounded-2xl border border-line bg-white shadow-[0_2px_20px_rgba(20,25,27,0.04)] animate-scheme-in"
        data-testid="siding-perimeter-3d-card"
      >
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-b border-line px-3 py-2 lg:px-4">
          <div className="flex flex-wrap items-center gap-2">
            <Box size={16} strokeWidth={2.3} className="text-graphite/55" />
            <span className="text-[13px] font-extrabold text-graphite">3D · построенный дом</span>
            <span className="rounded bg-pro/25 px-1.5 py-0.5 text-[10.5px] font-black tabular text-graphite/80">
              Стена {perimeter.selected + 1}
            </span>
            <span className="rounded bg-smoke px-1.5 py-0.5 text-[10.5px] font-bold tabular text-graphite/50">
              {model.includedCount} стен
            </span>
          </div>
          {fullscreenButton}
        </div>

        {switcher}

        <div className="relative bg-[#f4f5f5]">{renderScene(false)}</div>

        <div className="border-t border-line px-3 py-1.5 text-[10.5px] font-semibold text-graphite/45 lg:px-4">
          Вид снаружи · потяните мышью для вращения · двойной клик вернёт на выбранную стену
        </div>
      </div>
      {fullscreen}
    </>
  );
}
