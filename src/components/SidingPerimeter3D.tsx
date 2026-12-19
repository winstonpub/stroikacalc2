import SidingExteriorWebGL from "./SidingExteriorWebGL";
import { getConcretePreview } from "./GrilyatoSurfaces";
import { getGrilyatoWallColor } from "../data/grilyato";
import SidingCladdingSurface from "./SidingCladdingSurface";
/* ============================================================================
 * ФАЙЛ: src/components/SidingPerimeter3D.tsx — 3D-вид дома, построенного в калькуляторе сайдинга
 * ЗА ЧТО ОТВЕЧАЕТ: Рисует изометрический дом по тому же замкнутому контуру, что и «План фасада».
 *   — Показывает форму каждой стены: «Без фронтона», «С фронтоном» и «С ломаным фронтоном».
 *     Кровли в 3D-виде нет: дом открыт сверху, видно внутреннюю сторону стен и пол.
 *   — Стены имеют толщину 200 мм, направленную внутрь (наружные размеры не меняются). Внутри стены
 *     серые, пол внутри дома — серый, чуть темнее стен.
 *   — Точно передаёт выбранные цвета всех элементов: сайдинг, стартовая планка (белая, с разрывом
 *     под дверьми), H-профили (в позициях швов своей стены), финишная планка, J-профиль (по краям,
 *     скатам фронтонов и проёмам), околооконная планка + финишная, наружные и внутренние углы.
 *   — При выборе стены миниатюра автоматически поворачивается на выбранную сторону, поддерживается
 *     ручное вращение перетаскиванием и полноэкранный осмотр (только снаружи, без кнопок камеры).
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: SidingPerimeter, sidingWallInput(), sidingWallGeometry(),
 *   sidingWallHPlacement() из src/data/sidingPerimeter.ts; швы — sidingSeams() из
 *   src/data/sidingPerimeterCalc.ts; палитра — src/data/siding.ts; профиль стен и толщина — src/data/sidingWall3D.ts.
 * КАК ИЗМЕНИТЬ: Масштаб проекции — SCALE; класс ceiling-3d-fit ограничивает высоту миниатюры.
 * ========================================================================= */

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";
import { Box, ChevronDown, Maximize2, Palette, RotateCw, Square, X } from "lucide-react";
import {
  SIDING_ELEMENTS,
  getSidingColor,
  getSidingPanelColor,
  getTrimColor,
  startSegmentsMm,
  type EdgeTrim,
  type FacadeOpening,
  type SidingColor,
  type SidingTrimPart,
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
  innerContour,
  profileHeightAt,
  sidingWallProfile,
  wallPoint,
  type Point3D,
  type WallProfile,
} from "../data/sidingWall3D";
import type { GableGeometry } from "../data/testFacade";
import type { PriceMap } from "../data/prices";
import { outwardEdgeNormal, polygonBounds, type RoomPoint } from "../data/roomPolygon";
import { cn } from "../utils/cn";

const SCALE = 42;
const COS30 = Math.cos(Math.PI / 6);
const AUTO_ROTATE_DEG_PER_SEC = 42;
const DEFAULT_ELEVATION=20;
const ALL_SIDING_PARTS={cladding:true,openings:true,profiles:true};
const FOCUS_ANIM_MS = 280;
const clampZoom = (value: number) => Math.min(2.6, Math.max(0.6, value));
const EMPTY_PRICES: PriceMap = {};

type Pt = [number, number];
interface WallData {
  included: boolean;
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
  /** Внутренние углы стены (с учётом толщины 200 мм) и признак «обращена к зрителю». */
  ia: RoomPoint;
  ib: RoomPoint;
  front: boolean;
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

/* БЛОК: Подписи длин стен на плоскости (WALL_LABEL_*)
 * ЗА ЧТО ОТВЕЧАЕТ: У каждой стены на земле, снаружи дома, стоит плашка с её длиной в метрах.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Длина стены — из контура дома (perimeter.points). */
const WALL_LABEL_OFFSET_M = 0.85;
const wallLengthFmt = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
/** Угол подписи вдоль стены приводится к читаемому виду (текст не переворачивается вверх ногами). */
function wallLabelAngle(from: Pt, to: Pt): number {
  const deg = (Math.atan2(to[1] - from[1], to[0] - from[0]) * 180) / Math.PI;
  const norm = ((deg + 180) % 360 + 360) % 360 - 180;
  return norm > 90 ? norm - 180 : norm < -90 ? norm + 180 : norm;
}
/** Глубина утапливания проёма при обрамлении «Околооконная + финиш» (м). */
const OPENING_RECESS_M = 0.11;

/* БЛОК: Цвета внутренних поверхностей дома (INNER_*)
 * ЗА ЧТО ОТВЕЧАЕТ: Внутри дома стены просто серые, пол под домом — тоже серый, но чуть темнее;
 *   верхний торец стены (толщина 200 мм) светлее, чтобы читалась толщина.
 * КАК ИЗМЕНИТЬ: Поменяйте цвета ниже. */
const INNER_WALL_STROKE = "#9aa1a5";
const WALL_TOP_FILL = "#cdd1d3";
const FLOOR_FILL = "#aeb3b5";
const FLOOR_STROKE = "#9da3a5";

function projectedBounds(points: readonly Point3D[]) {
  return polygonBounds(points.map((point) => {
    const [x, y] = project3(point);
    return { x, y };
  }));
}

function fitViewBox(
  bounds: ReturnType<typeof projectedBounds>,
  frame: { width: number; height: number; offsetX?: number; offsetY?: number },
  zoom: number,
  viewport?: { width: number; height: number; controlsHeight: number } | null,
) {
  const centerX = frame.offsetY === undefined ? (bounds.minX + bounds.maxX) / 2 : 0;
  const centerY = frame.offsetY ?? (bounds.minY + bounds.maxY) / 2;
  let width = frame.width / zoom;
  let height = frame.height / zoom;
  if (viewport && viewport.width > 16 && viewport.height > 0) {
    const topMargin = viewport.controlsHeight + 52;
    const safeHeight = Math.max(120, viewport.height - topMargin - 10);
    const scale = Math.min((viewport.width - 32) / frame.width, (safeHeight - 80) / frame.height) * zoom;
    width = viewport.width / scale;
    height = viewport.height / scale;
    const shiftX = (frame.offsetX ?? 0) * width / viewport.width;
    const viewCenterX = centerX - shiftX;
    const viewCenterY = centerY - height * 12 / viewport.height;
    return `${viewCenterX - width / 2} ${viewCenterY - height / 2} ${width} ${height}`;
  }
  return `${centerX - width / 2} ${centerY - height / 2} ${width} ${height}`;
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
  prices = EMPTY_PRICES,
  focusTick = 0,
  colorRows = [],
  onChooseColor,
  onSelectWall,
  colorsAllWalls = false,
  onColorsAllWallsChange,
}: {
  perimeter: SidingPerimeter;
  fallback: SidingInput;
  /** Цены для подбора «Самый выгодный» раскладки H-профиля каждой стены. */
  prices?: PriceMap;
  /** Счётчик кликов по кнопкам стен — позволяет повернуть сцену повторным кликом на ту же стену. */
  focusTick?: number;
  /** Кнопки стен: остаются доступны и в 3D-режиме, чтобы выбирать и исключать стены. */
  colorRows?: { part: "panel" | SidingTrimPart; name: string; current: SidingColor; colors: SidingColor[] }[];
  onChooseColor?: (part: "panel" | SidingTrimPart, id: string) => void;
  onSelectWall?: (index: number, fullscreen?: boolean) => void;
  colorsAllWalls?: boolean;
  onColorsAllWallsChange?: (value: boolean) => void;
}) {
  const targetFocusYaw = useMemo(
    () => computeWallFocusYaw(perimeter.points, perimeter.selected),
    [perimeter.points, perimeter.selected],
  );
  const [webglReady, setWebglReady] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [yaw, setYaw] = useState<number>(() => targetFocusYaw);
  const [autoRotate, setAutoRotate] = useState(false);
  const [wheelZoom, setWheelZoom] = useState(1);
  const [elevation, setElevation] = useState(DEFAULT_ELEVATION);
  const [spinSpeed,setSpinSpeed]=useState(.25);
  const speedRef=useRef(spinSpeed);speedRef.current=spinSpeed;
  const [colorsOpen, setColorsOpen] = useState(false);
  const [colorPart, setColorPart] = useState<"panel" | SidingTrimPart>("panel");
  useEffect(() => { if (!zoomed) setColorsOpen(false); }, [zoomed]);
  const colorRow = colorRows.find((row) => row.part === colorPart) ?? colorRows[0];
  const angle=elevation*Math.PI/180, projectionScale=SCALE*Math.sqrt(1.5);
  const project = (point:RoomPoint,z:number):Pt => [
    (point.x-point.y)*COS30*SCALE,
    (point.x+point.y)/Math.SQRT2*Math.sin(angle)*projectionScale-z*Math.cos(angle)*projectionScale
  ];
  const projectedBounds = (points:readonly Point3D[]) => polygonBounds(points.map(p=>{
    const [x,y]=project(p,p.z);return {x,y};
  }));
  const [fullscreenViewport, setFullscreenViewport] = useState<{ width: number; height: number; controlsHeight: number } | null>(null);
  const fullscreenRef = useRef<HTMLDivElement>(null);
  const controlsRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ x: number; y: number; yaw: number; moved: boolean } | null>(null);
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
      setYaw(normalizeDeg(yawRef.current - (dt / 1000) * AUTO_ROTATE_DEG_PER_SEC*speedRef.current));
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [zoomed, autoRotate]);

  const model = useMemo(() => {
    const n = perimeter.points.length;
    const { minX, minY, maxX, maxY } = polygonBounds(perimeter.points);
    const points = perimeter.points.map(({ x, y }) => ({ x: x - (minX + maxX) / 2, y: y - (minY + maxY) / 2 }));
    const included = points.map((_, index) => perimeter.included[index] !== false);
    const includedCount = included.filter(Boolean).length;
    const gables = points.map((_, index) => sidingWallGeometry(perimeter, index));
    const eaves = gables.map((geometry, index) => sidingWallProfile(perimeter.heights[index], geometry));
    /* Внутренний контур: каждая стена утолщается на 200 мм внутрь дома. */
    const inner = innerContour(points, (index) => outwardEdgeNormal(points, index));
    const inputs = points.map((_, index) => sidingWallInput(perimeter, index, fallback));
    const walls: WallData[] = inputs.map((input, index) => ({
      included: included[index],
      index,
      input,
      length: gables[index]?.width ?? input.facadeLength,
      gable: gables[index],
      profile: eaves[index],
      seams: included[index] ? sidingSeams(input, gables[index], sidingWallHPlacement(perimeter, index), prices) : [],
      startSegments: included[index] ? startSegmentsMm(Math.round((gables[index]?.width ?? input.facadeLength) * 1000), input.openings) : [],
    }));

    const vertexTrims = points.map((_, vertex) => {
      const previous = (vertex + n - 1) % n;
      if (!included[previous] && !included[vertex]) return null;
      const trim = included[previous] && included[vertex] ? sidingCornerTrim(perimeter.points, vertex) : "j";
      const part = trim === "j" ? "jProfile" : trim === "inner" ? "innerCorner" : "outerCorner";
      return { trim, color: getTrimColor(inputs[included[previous] ? previous : vertex], part) };
    });

    // Use a rotation-independent scale and center each frame on the projected house and wall labels.
    const shadow = points.map(({ x, y }) => ({ x: x * 1.06, y: y * 1.06, z: -0.03 }));
    /* Подписи длин стен лежат на земле вокруг дома: чтобы масштаб не зависел от поворота,
       берём окружность, описанную вокруг всех плашек. */
    const labelRadius = Math.max(...points.map(({ x, y }) => Math.hypot(x, y))) + WALL_LABEL_OFFSET_M + 1.2;
    const labelRing = Array.from({ length: 48 }, (_, i) => {
      const angle = (i * Math.PI * 2) / 48;
      return { x: Math.cos(angle) * labelRadius, y: Math.sin(angle) * labelRadius, z: 0 };
    });
    const visibleBounds = projectedBounds([...shadow, ...labelRing]);
    const highest = Math.max(
      0,
      ...walls.flatMap(({ index, profile }) => profile.map(({ x, z }) => {
        const point = wallPoint(points[index], points[(index + 1) % n], x, z);
        return z + Math.hypot(point.x, point.y) / Math.SQRT2;
      })),
    );
    const frame = {
      width: (visibleBounds.maxX - visibleBounds.minX + 14) * 1.16,
      height: (Math.max(visibleBounds.maxY - visibleBounds.minY, highest * SCALE + 14) + 42) * 1.18,
      offsetX: 0,
      offsetY: -Math.max(0,...walls.flatMap(w=>w.profile.map(p=>p.z))) * SCALE * .5,
    };
    return { points, inner, walls, shadow, vertexTrims, includedCount, frame };
  }, [perimeter, fallback, prices]);

  const concreteTexture = useMemo(() => model.includedCount < model.points.length
    ? getConcretePreview(getGrilyatoWallColor("light-gray").hex) : "", [model.includedCount, model.points.length]);

  const scene = useMemo(() => {
    const rad = yaw * Math.PI / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const centered = model.points.map((point) => rotatePoint(point, cos, sin));
    const rotate3 = (point: Point3D) => ({ ...rotatePoint(point, cos, sin), z: point.z });
    const shadow = model.shadow.map(rotate3);
    const innerRotated = model.inner.map((point) => rotatePoint(point, cos, sin));
    /* Рисуются все стены: обращённые к зрителю — снаружи, остальные — изнутри (дом открыт сверху). */
    const walls = sortWallsBackToFront(model.walls.map((wall) => {
      const { index, profile } = wall;
      const normal = outwardEdgeNormal(centered, index);
      const a = centered[index];
      const b = centered[(index + 1) % centered.length];
      return { ...wall, a, b, normal, front: normal.x + normal.y > 1e-6,
        ia: innerRotated[index], ib: innerRotated[(index + 1) % innerRotated.length],
        outline: [{ ...a, z: 0 }, { ...b, z: 0 }, ...profile.map(({ x, z }) => wallPoint(a, b, x, z))] };
    }));

    /* Подписи длин стен: на земле, у середины каждой стены, снаружи дома. */
    const wallLabels = model.points.map((_, index) => {
      const a = centered[index];
      const b = centered[(index + 1) % centered.length];
      const normal = outwardEdgeNormal(centered, index);
      return {
        index,
        facesViewer: normal.x + normal.y > 1e-6,
        length: Math.hypot(b.x - a.x, b.y - a.y),
        anchor: { x: (a.x + b.x) / 2 + normal.x * WALL_LABEL_OFFSET_M, y: (a.y + b.y) / 2 + normal.y * WALL_LABEL_OFFSET_M, z: 0 },
        from: project(a, 0),
        to: project(b, 0),
      };
    });
    const bounds = projectedBounds([
      ...shadow, ...walls.flatMap((wall) => wall.outline),
      ...wallLabels.map((label) => label.anchor),
    ]);
    return { centered, shadow, walls, wallLabels, bounds };
  }, [model, yaw, elevation]);

  const onPointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!event.isPrimary || event.button !== 0) return;
    if (focusAnimRef.current) {
      window.cancelAnimationFrame(focusAnimRef.current);
      focusAnimRef.current = 0;
    }
    setAutoRotate(false);
    dismissOnClick.current = event.target === event.currentTarget;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { x: event.clientX, y: event.clientY, yaw, moved: false };
  };

  const onPointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const distance = event.clientX - drag.x;
    if (Math.hypot(distance, event.clientY - drag.y) > 5) { drag.moved = true; dismissOnClick.current = false; }
    setYaw(normalizeDeg(drag.yaw - distance * 0.36));
  };

  const endDrag = () => {
    dragRef.current = null;
  };
  const selectWallAtPointer = (event: ReactPointerEvent<SVGSVGElement>, fullscreen: boolean) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag || drag.moved || !onSelectWall || Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 5) return;
    const matrix = event.currentTarget.getScreenCTM();
    if (!matrix) return;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    const contains = (vertices: Pt[]) => {
      let inside = false;
      for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
        const [xi, yi] = vertices[i], [xj, yj] = vertices[j];
        if ((yi > point.y) !== (yj > point.y) && point.x < (xj - xi) * (point.y - yi) / (yj - yi) + xi) inside = !inside;
      }
      return inside;
    };
    const wall = [...scene.walls].reverse().find((w) => w.front && w.included && contains(w.outline.map((p) => project(p, p.z))));
    if (!wall) return;
    dismissOnClick.current = false;
    setAutoRotate(false);
    onSelectWall(wall.index, fullscreen);
  };


  const resetView = () => {
    setAutoRotate(false);
    setYaw(targetFocusYaw);
    setWheelZoom(1);
    setElevation(DEFAULT_ELEVATION);
  };

  const openFullscreen = () => {
    setWheelZoom(1);
    setElevation(DEFAULT_ELEVATION);
    setZoomed(true);
  };

  const whiteStart = trimPalette(getSidingColor("white"));

  /* Одна и та же 3D-сцена используется и в миниатюре, и в полноэкранном окне. */
  const renderScene = (fullscreen: boolean) => {
    const sceneId = `siding-3d-${patternBase}-${fullscreen ? "full" : "card"}`;

    const frame={...model.frame,height:model.frame.height*Math.max(1,.8+.4*Math.sin(angle)),offsetY:-Math.max(0,...model.walls.flatMap(w=>w.profile.map(p=>p.z)))*projectionScale*Math.cos(angle)*.5};
    const viewBox = fitViewBox(scene.bounds, frame, fullscreen ? wheelZoom : 1, fullscreen ? fullscreenViewport : null);
    return (
      <div className={fullscreen ? "absolute inset-0" : "relative"} data-siding-webgl-ready={webglReady}>
      <SidingExteriorWebGL model={model} yaw={yaw} elevation={elevation} selected={perimeter.selected} viewBox={viewBox} onReady={setWebglReady}
        parts={ALL_SIDING_PARTS}/>
      <svg
        viewBox={viewBox}
        preserveAspectRatio="xMidYMid meet"
        style={{ background: webglReady ? "transparent" : "radial-gradient(ellipse at 48% 36%, #ffffff 0%, #f0f3f3 60%, #dce3e5 100%)" }}
        className={cn(
          "relative z-10 block w-full select-none cursor-grab touch-none active:cursor-grabbing",
          fullscreen ? "absolute inset-0 h-full overflow-visible" : "ceiling-3d-fit mx-auto h-auto max-h-[440px]",
        )}
        role="img"
        aria-label={`3D-вид построенного дома: ${model.includedCount} стен, стена ${perimeter.selected + 1}`}
        xmlns="http://www.w3.org/2000/svg"
        data-testid={fullscreen ? "siding-perimeter-3d-fullscreen-svg" : "siding-perimeter-3d-svg"}
        data-yaw={Math.round(yaw)}
        data-focused-wall={perimeter.selected + 1}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(event) => selectWallAtPointer(event, fullscreen)}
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
          <filter id={sceneId + "-shadow"} x="-15%" y="-30%" width="130%" height="160%">
            <feGaussianBlur stdDeviation="3"/>
          </filter>
          {!webglReady && scene.walls.map((wall) => (
            <clipPath key={wall.index} id={`${sceneId}-wall-${wall.index}`}>
              <polygon points={poly3Attr(wall.outline)} />
            </clipPath>
          ))}
        </defs>

        <g data-siding-3d-model="true">
          <polygon visibility={webglReady ? "hidden" : undefined} points={poly3Attr(scene.shadow)} fill="#20282b" fillOpacity="0.15" filter={`url(#${sceneId}-shadow)`}/>
          {/* БЛОК: Пол внутри дома | ЗА ЧТО ОТВЕЧАЕТ: Серое основание под домом, чуть темнее внутренних стен */}
          <polygon
            data-siding-3d-floor="true"
            visibility={webglReady ? "hidden" : undefined}
            points={pointsAttr(scene.centered.map((point) => project(point, 0)))}
            fill={FLOOR_FILL}
            stroke={FLOOR_STROKE}
            strokeWidth="1"
            strokeLinejoin="round"
          />

          {/* БЛОК: Подписи длин стен на плоскости | ЗА ЧТО ОТВЕЧАЕТ: У каждой стены снаружи дома — плашка с длиной в метрах | ОТКУДА ДАННЫЕ: scene.wallLabels (контур дома) */}
          {!fullscreen && (
          <g
            data-testid="siding-3d-wall-lengths"
            fontFamily="'Onest', 'Montserrat', ui-sans-serif, system-ui, sans-serif"
            fontSize="13"
            fontWeight="800"
            textAnchor="middle"
            pointerEvents="none"
          >
            {scene.wallLabels.filter((label) => label.facesViewer).map(({ index, length, anchor, from, to }) => {
              const [x, y] = project(anchor, 0);
              const angle = wallLabelAngle(from, to);
              const text = `${wallLengthFmt.format(length)} м`;
              const width = text.length * 8 + 14;
              return (
                <g
                  key={index}
                  data-wall-length={index + 1}
                  data-wall-length-value={wallLengthFmt.format(length)}
                  transform={`translate(${x.toFixed(2)} ${y.toFixed(2)}) rotate(${angle.toFixed(1)})`}
                >
                  <rect x={-width / 2} y={-10} width={width} height={20} rx={6} fill="#ffffff" fillOpacity="0.95" stroke="#c9cdca" strokeWidth={0.8} />
                  <text x={0} y={4.3} fill="#20282b">{text}</text>
                </g>
              );
            })}
          </g>
          )}
          {!webglReady && scene.walls.map((wall) => (
            <g key={wall.index} visibility={webglReady ? "hidden" : undefined}>
              {!wall.included
                ? renderConcreteWall(wall, `${sceneId}-concrete-${wall.index}`)
                : wall.front
                  ? renderWall(wall, `${sceneId}-wall-${wall.index}`)
                  : renderInnerWall(wall, `${sceneId}-inside-${wall.index}`)}
              {renderWallTop(wall)}
            </g>
          ))}
        </g>
      </svg>
      </div>
    );
  };

  function renderConcreteWall(wall: PreparedWall, id: string) {
    const a = wall.front ? wall.a : wall.ia;
    const b = wall.front ? wall.b : wall.ib;
    const face: Point3D[] = [
      { ...a, z: 0 }, { ...b, z: 0 },
      ...wall.profile.map(({ x, z }) => wallPoint(a, b, x, z)),
    ];
    const origin = project(a, 0);
    const along = project(wallPoint(a, b, 1 / wall.length, 0), 0);
    const up = project(a, 1);
    const matrix = `matrix(${along[0] - origin[0]} ${along[1] - origin[1]} ${up[0] - origin[0]} ${up[1] - origin[1]} ${origin[0]} ${origin[1]})`;
    const height = Math.max(...wall.profile.map(point => point.z));
    return (
      <g data-siding-3d-concrete={wall.index + 1}>
        <defs>
          <clipPath id={id + "-clip"}><polygon points={poly3Attr(face)}/></clipPath>
          <pattern id={id + "-map"} width="3.2" height="3.2" patternUnits="userSpaceOnUse">
            <image href={concreteTexture} width="3.2" height="3.2" preserveAspectRatio="none"/>
          </pattern>
        </defs>
        <polygon points={poly3Attr(face)} fill="#d6dade" stroke="#a3a9ae" strokeWidth="1"/>
        <g clipPath={`url(#${id}-clip)`}>
          <g transform={matrix}>
            <rect width={wall.length} height={height} fill={`url(#${id}-map)`}/>
          </g>
          {wall.input.openings.map((opening, i) => renderOpening(wall, opening, `${id}-opening-${i}`))}
        </g>
      </g>
    );
  }

  function renderInnerWall(wall: PreparedWall, clipId: string) {
    const face: Point3D[] = [
      { ...wall.ia, z: 0 }, { ...wall.ib, z: 0 },
      ...wall.profile.map(({ x, z }) => wallPoint(wall.ia, wall.ib, x, z)),
    ];
    const insideWall = { ...wall, a: wall.ia, b: wall.ib };
    return (
      <g data-siding-3d-inner-wall={wall.index + 1}>
        <defs><clipPath id={clipId}><polygon points={poly3Attr(face)}/></clipPath></defs>
        <polygon points={poly3Attr(face)} fill="#c4c8ca"
          stroke={INNER_WALL_STROKE} strokeWidth="1" strokeLinejoin="round"/>
        <g clipPath={`url(#${clipId})`}>
          {wall.input.openings.map((opening, i) => renderOpening(insideWall, opening, `${clipId}-opening-${i}`))}
        </g>
      </g>
    );
  }

  /* БЛОК: Верхний торец стены (renderWallTop)
   * ЗА ЧТО ОТВЕЧАЕТ: Полоса толщиной 200 мм между наружной и внутренней гранью по верху стены
   *   (по ломаной линии фронтона, если он есть). Видна, потому что дом открыт сверху. */
  function renderWallTop(wall: PreparedWall) {
    const strips = wall.profile.slice(0, -1).map((point, i) => {
      const next = wall.profile[i + 1];
      return [
        wallPoint(wall.a, wall.b, point.x, point.z),
        wallPoint(wall.a, wall.b, next.x, next.z),
        wallPoint(wall.ia, wall.ib, next.x, next.z),
        wallPoint(wall.ia, wall.ib, point.x, point.z),
      ];
    });
    return (
      <g data-siding-3d-wall-top={wall.index + 1}>
        {strips.map((quad, i) => (
          <polygon
            key={i}
            points={poly3Attr(quad)}
            fill={WALL_TOP_FILL}
            stroke={INNER_WALL_STROKE}
            strokeWidth="0.8"
            strokeLinejoin="round"
          />
        ))}
      </g>
    );
  }

  function renderOpening(wall: PreparedWall, opening: FacadeOpening, cutoutId: string) {
    const x0 = opening.x;
    const x1 = opening.x + opening.width;
    const y0 = opening.y;
    const y1 = opening.y + opening.height;
    const isJamb = opening.trim === "jamb";
    const trimColor = getTrimColor(wall.input, isJamb ? "jamb" : "jProfile");
    const finishColor = getTrimColor(wall.input, "finish");
    const trimPal = wall.front ? trimPalette(trimColor) : { fill: WALL_TOP_FILL, stroke: "#828b91" };
    const finishPal = wall.front ? trimPalette(finishColor) : { fill: "#f5f6f7", stroke: "#899398" };
    // Обе стороны используют один отсчёт вдоль фасада, без сжатия проёма на внутренних углах.
    const thickness = Math.abs((wall.ia.x - wall.a.x) * wall.normal.x + (wall.ia.y - wall.a.y) * wall.normal.y);
    const pointAt = (depth: number) => (distance: number, z: number): Point3D => {
      const p = wallPoint(wall.a, wall.b, distance / wall.length, z);
      return { x: p.x - wall.normal.x * depth, y: p.y - wall.normal.y * depth, z };
    };
    const at = pointAt(wall.front ? 0 : thickness);
    const inset = pointAt(isJamb ? Math.min(OPENING_RECESS_M, thickness * 0.8) : 0);
    const recessed = !wall.front || isJamb;
    const outerQuads = wall.front ? openingTrimQuads(at, opening, wall.length, 0.065) : [];
    const fill = opening.kind === "door" ? "#7a5a43" : "#cfe3f1";
    const frameStroke = opening.kind === "door" ? "#4d3826" : "#6b859e";
    const isDoor = opening.kind === "door";
    const midX = (x0 + x1) / 2;
    const midY = (y0 + y1) / 2;
    const handlePos = project3(inset(x0 + opening.width * 0.82, midY));
    /* Направление вдоль стены (от b к a) решает, какой боковой откос обращён к камере. */
    const alongX = (wall.a.x - wall.b.x) / wall.length;
    const alongY = (wall.a.y - wall.b.y) / wall.length;
    const leftRevealVisible = alongX + alongY > 0;
    const frameW = 0.035;
    const lowFrame = isDoor ? 0 : frameW;
    const frameQuads: Point3D[][] = [
      [inset(x0 - frameW, y0 - lowFrame), inset(x0, y0 - lowFrame), inset(x0, y1 + frameW), inset(x0 - frameW, y1 + frameW)],
      [inset(x0 - frameW, y1), inset(x1 + frameW, y1), inset(x1 + frameW, y1 + frameW), inset(x0 - frameW, y1 + frameW)],
      [inset(x1, y0 - lowFrame), inset(x1 + frameW, y0 - lowFrame), inset(x1 + frameW, y1 + frameW), inset(x1, y1 + frameW)],
      [inset(x0 - frameW, y0 - lowFrame), inset(x1 + frameW, y0 - lowFrame), inset(x1 + frameW, y0), inset(x0 - frameW, y0)],
    ];
    const sideReveal = leftRevealVisible
      ? [at(x0, y0), at(x0, y1), inset(x0, y1), inset(x0, y0)]
      : [at(x1, y0), at(x1, y1), inset(x1, y1), inset(x1, y0)];
    const sillReveal = [at(x0, y0), at(x1, y0), inset(x1, y0), inset(x0, y0)];
    const aperture = poly3Attr([at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)]);
    return (
      <g
        key={opening.id}
        data-siding-3d-opening={opening.kind}
        data-opening-side={wall.front ? "outside" : "inside"}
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
        {recessed && (
          <g data-opening-trim-part="recess" clipPath={`url(#${cutoutId})`}>
            <clipPath id={cutoutId}>
              <polygon points={aperture} />
            </clipPath>
            <polygon points={aperture} fill={trimPal.fill} />
            <polygon data-opening-trim-part="reveal" points={poly3Attr(sideReveal)} fill={trimPal.fill} stroke={trimPal.stroke} strokeWidth="0.55" strokeLinejoin="round" />
            <polygon data-opening-trim-part="reveal" points={poly3Attr(sillReveal)} fill={trimPal.fill} stroke={trimPal.stroke} strokeWidth="0.55" strokeLinejoin="round" />
            <polygon points={poly3Attr(sillReveal)} fill="#20282b" fillOpacity="0.12" />
            <polygon points={poly3Attr(sideReveal)} fill="#20282b" fillOpacity="0.07" />
            {/* Внутренняя рамка — финишная планка */}
            {frameQuads.map((quad, qIdx) => (
              <polygon
                key={`ff-${qIdx}`}
                data-opening-trim-part="finish"
                points={poly3Attr(quad)}
                fill={finishPal.fill}
                stroke={finishPal.stroke}
                strokeWidth="0.5"
                strokeLinejoin="round"
              />
            ))}
          </g>
        )}
        <polygon data-opening-body="true" points={poly3Attr([inset(x0, y0), inset(x1, y0), inset(x1, y1), inset(x0, y1)])} fill={fill} stroke={frameStroke} strokeWidth="1" strokeLinejoin="round" clipPath={recessed ? `url(#${cutoutId})` : undefined} />
        {opening.kind === "window" ? (
          <g stroke="#8ea8c2" strokeWidth="0.85" clipPath={recessed ? `url(#${cutoutId})` : undefined}>
            <line x1={project3(inset(midX, y0))[0]} y1={project3(inset(midX, y0))[1]} x2={project3(inset(midX, y1))[0]} y2={project3(inset(midX, y1))[1]} />
            <line x1={project3(inset(x0, midY))[0]} y1={project3(inset(x0, midY))[1]} x2={project3(inset(x1, midY))[0]} y2={project3(inset(x1, midY))[1]} />
          </g>
        ) : (
          <circle cx={handlePos[0]} cy={handlePos[1]} r="1.9" fill="#e6d3a3" stroke="#4d3826" strokeWidth="0.5" clipPath={recessed ? `url(#${cutoutId})` : undefined} />
        )}
        {!wall.front && <polygon points={aperture} fill="none" stroke="#78848b" strokeWidth="0.75" />}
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
    const hPal = trimPalette(hColor);
    const finishPal = trimPalette(finishColor);
    const jPal = trimPalette(jColor);
    const isSelected = wall.index === perimeter.selected;
    const facePoints = poly3Attr(wall.outline);
    const sloped = Boolean(wall.gable) || Math.abs(topAt(0) - topAt(wall.length)) > 1e-8;

    const rowPitch = SIDING_ELEMENTS.panel.height / 1000;
    const totalH = Math.max(...wall.profile.map(({ z }) => z));
    const origin = project3(at(0, 0));
    const right = project3(at(1, 0));
    const top = project3(at(0, 1));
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
          <SidingCladdingSurface origin={origin}
            along={[right[0] - origin[0], right[1] - origin[1]]}
            up={[top[0] - origin[0], top[1] - origin[1]]}
            width={wall.length} height={totalH} pitch={rowPitch} color={scheme.panel}/>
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
          {wall.input.openings.map((opening, i) => renderOpening(wall, opening, `${clipId}-opening-${i}`))}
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
      {renderScene(true)}

      <div
        ref={controlsRef}
        className="absolute inset-x-0 top-0 z-20 flex flex-wrap items-center gap-2 bg-graphite px-3 py-2.5 text-xs font-bold text-white shadow-md sm:px-5"
      >
        <button type="button" aria-pressed={autoRotate} onClick={()=>setAutoRotate(v=>!v)}
          data-testid="siding-3d-orbit-spin"
          className={cn("flex h-10 items-center gap-2 rounded-xl border px-3 transition-colors",autoRotate?"border-pro bg-pro text-graphite":"border-white/20 hover:bg-white/10")}>
          {autoRotate?<Square size={13} fill="currentColor"/>:<RotateCw size={16}/>}
          {autoRotate?"Стоп":"Автоповорот"}
        </button>
        <label className="flex items-center gap-2 px-1 text-white/80">
          <input type="range" min={.1} max={1} step={.05} value={spinSpeed}
            aria-label="Скорость автоповорота" onChange={e=>setSpinSpeed(Number(e.target.value))}
            className="w-20 cursor-pointer accent-pro"/>
          <span className="w-10 tabular-nums">{spinSpeed.toLocaleString("ru-RU")}×</span>
        </label>
        <label className="flex items-center gap-2 text-white/80">
          Угол <input type="range" min={10} max={60} step={1} value={elevation}
            disabled={!webglReady} aria-label="Высота угла обзора"
            onChange={event=>setElevation(Number(event.target.value))} className="w-20 accent-pro"/>
          <span className="w-7 tabular-nums">{elevation}°</span>
        </label>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {onChooseColor && colorRow && (
            <button type="button" aria-expanded={colorsOpen} onClick={() => setColorsOpen((v) => !v)}
              data-testid="siding-3d-colors"
              className={cn("flex h-10 items-center gap-2 rounded-xl border px-3 transition-colors", colorsOpen ? "border-pro bg-pro text-graphite" : "border-white/20 hover:bg-white/10")}>
              <Palette size={16}/> Цвета <ChevronDown size={15}/>
            </button>
          )}
          <button type="button" onClick={()=>setZoomed(false)} aria-label="Закрыть"
            data-testid="siding-3d-fullscreen-close" className="grid size-10 place-items-center rounded-xl hover:bg-white/10"><X size={20}/></button>
        </div>
        {colorsOpen && colorRow && onChooseColor && <aside aria-label="Цвета материалов"
          className="absolute right-3 top-full mt-2 max-h-[65vh] w-72 max-w-[94%] overflow-y-auto rounded-2xl bg-white p-3 text-graphite shadow-xl ring-1 ring-black/10">
          <div className="mb-3 flex items-center justify-between">
            <strong className="text-sm">Цвета материалов</strong>
            <button type="button" aria-label="Закрыть цвета" className="rounded-lg p-2 hover:bg-smoke" onClick={() => setColorsOpen(false)}><X size={16}/></button>
          </div>
          {onColorsAllWallsChange && <button type="button" role="switch" aria-checked={colorsAllWalls}
            onClick={() => onColorsAllWallsChange(!colorsAllWalls)}
            className="mb-3 flex min-h-10 w-full items-center gap-2 rounded-lg border border-line px-2 text-left text-xs aria-checked:border-pro aria-checked:bg-pro/20">
            <span className={cn("relative h-5 w-9 shrink-0 rounded-full transition-colors", colorsAllWalls ? "bg-pro" : "bg-graphite/20")}>
              <span className={cn("absolute top-0.5 size-4 rounded-full bg-white shadow transition-all", colorsAllWalls ? "left-[18px]" : "left-0.5")}/>
            </span>
            <span className="font-bold">Менять на всех стенах</span>
          </button>}
          <label className="mb-3 block text-xs text-graphite/65">{colorsAllWalls ? "Материал · все стены" : `Материал · стена ${perimeter.selected + 1}`}
            <select value={colorRow.part} onChange={(e) => setColorPart(e.target.value as "panel" | SidingTrimPart)}
              className="mt-1 h-10 w-full rounded-lg border border-line bg-white px-2 text-sm text-graphite">
              {colorRows.map((row) => <option key={row.part} value={row.part}>{row.name}</option>)}
            </select>
          </label>
          <div className="mb-2 text-xs font-semibold">{colorRow.current.name}</div>
          <div role="radiogroup" aria-label={`Цвет: ${colorRow.name}`} className="grid grid-cols-2 gap-1">
            {colorRow.colors.map((color) => <button key={color.id} type="button" role="radio"
              aria-checked={colorRow.current.id === color.id} onClick={() => onChooseColor(colorRow.part, color.id)}
              className="flex min-h-9 items-center gap-2 rounded-lg px-2 text-left text-xs hover:bg-smoke aria-checked:bg-pro/20">
              <span className="size-5 shrink-0 rounded-full border border-graphite/20" style={{ background: color.hex }}/>{color.name}
            </button>)}
          </div>
        </aside>}
      </div>
    </div>,
    document.body,
  );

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


        <div className="relative bg-[#f4f5f5]">{renderScene(false)}</div>

        <div className="border-t border-line px-3 py-1.5 text-[10.5px] font-semibold text-graphite/45 lg:px-4">
          Вид снаружи · потяните мышью для вращения · двойной клик вернёт на выбранную стену
        </div>
      </div>
      {fullscreen}
    </>
  );
}
