import { emitEuroHanger } from "./EuroHanger3D";
/* ============================================================================
 * ФАЙЛ: src/components/Grilyato3D.tsx — 3D-вид помещения с потолком Грильято
 * ЗА ЧТО ОТВЕЧАЕТ: Строит перспективный 3D-вид помещения (прямоугольного или произвольного
 *   построенного контура) с выбранным потолком Грильято.
 *   — Все рейки и несущие направляющие имеют точное сечение: ширина 10 мм, высота 40 мм,
 *     окрашены в цвет выбранного потолка Грильято (жёлтых реек нет).
 *   — Установленные на плане светильники 600×600 отображаются как светящиеся панели без
 *     внутренних реек «мама»/«папа» и с 4 дополнительными подвесами по углам.
 *   — Полностью непрозрачное перекрытие стен (точный 2D-многоугольник видимости внутри
 *     и 2D BSP-разбиение снаружи): за ближней стеной не видно ни задней стены, ни её контура.
 *   — 3 режима осмотра (во всех камера стоит ровно на 1/2 высоты от пола — 1,5 м):
 *       «Из угла», «По центру» (обзор 360°), «Снаружи» (только влево/вправо, стены,
 *       перекрывающие обзор потолка, полностью скрыты, задние стены непрозрачные).
 *   — Масштаб «1x» / «0.5x» меняет угол обзора камеры (фокусное расстояние объектива).
 *   — Отделка стен (кирпич, бетон, обои, краска), цвет стен и покрытие/цвет пола (ламинат,
 *     керамогранит, бетон) применяются синхронно и в окне предпросмотра, и в полноэкранном режиме.
 *     Рисунок отделки стен строит общий модуль src/components/WallFinish3D.ts.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Параметры помещения, цвет потолка и длина подвеса — из input;
 *   контур, сетка модулей, несущие, подвесы и светильники — из plan (src/data/grilyato.ts).
 * КАК ИЗМЕНИТЬ: Сечение реек задаётся константами BAR_WIDTH_M (0,01 м) и BAR_HEIGHT_M (0,04 м),
 *   высота помещения — ROOM_HEIGHT_M (3 м), цвета стен и пола — в src/data/grilyato.ts.
 * ========================================================================= */

import { useEffect, useId, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { finishSurface } from "./GrilyatoSurfaces";
import * as THREE from "three";
import { createPortal } from "react-dom";
import {
  Box,
  Maximize2,
  Check, ChevronDown, Footprints, Layers, Plus, Lightbulb, Ruler, CornerDownRight, ArrowDownToLine, Columns3, Rows3,
  Play,
  RotateCw,
  Square,
  X,
} from "lucide-react";
import {
  DEFAULT_GRILYATO_FLOOR_COLOR,
  DEFAULT_GRILYATO_FLOOR_TYPE,
  DEFAULT_GRILYATO_WALL_COLOR,
  DEFAULT_GRILYATO_WALL_TYPE,
  CELL_SIZES, COLORS,
  GRILYATO_FLOOR_COLORS, GRILYATO_FLOOR_TYPES, GRILYATO_WALL_COLORS, GRILYATO_WALL_TYPES,
  getGrilyatoFloorColor,
  getGrilyatoWallColor,
  countModuleRibs,
  grilyatoAxisSpans,
  type CalcInput,
  type Grilyato3DViewMode,
  type GrilyatoAxisSummary,
  type Grilyato3DZoom,
  type GrilyatoFloorType,
  type GrilyatoPlanLayout,
  type GrilyatoWallType,
} from "../data/grilyato";
import {
  clipConvexHalfPlane,
  clipHorizontalLineToPolygon,
  clipSegmentHalfPlane,
  clipVerticalLineToPolygon,
  computeVisibilityFromPoint,
  findInteriorCenter,
  findInteriorCornerCamera,
  isConvexPolygon,
  outwardEdgeNormal,
  pointInPolygon,
  triangulatePolygon,
  type RoomPoint,
  type VisibleWallSpan,
} from "../data/roomPolygon";
import {
  LUMINAIRE_BODY_FILL,
  LUMINAIRE_INSET_M,
  LUMINAIRE_BACK,
  LUMINAIRE_DIFFUSER,
  LUMINAIRE_SIDE_FILL,
  LUMINAIRE_SIDE_STROKE,
  LUMINAIRE_THICKNESS_M,
  LuminaireDefs,
  type LuminaireFragments,
} from "./Luminaire3D";
import { buildWallFinish, wallFinishScale } from "./WallFinish3D";
import { cn } from "../utils/cn";
import { orderLatticeSideFaces } from "../utils/grilyatoOcclusion";

/* БЛОК: Параметры камеры, холста и точное сечение реек Грильято */
const VIEW_W = 900;
const VIEW_H = 600;
const ROOM_HEIGHT_M = 3;
// Short near plane keeps nearby surfaces visible in first-person corner views.
const NEAR = 0.035;
/** Ширина всех реек и направляющих Грильято — ровно 10 мм. */
export const GRILYATO_BAR_WIDTH_M = 0.01;
/** Высота всех реек и направляющих Грильято — ровно 40 мм. */
export const GRILYATO_BAR_HEIGHT_M = 0.04;
/** Фактическое сечение уголка по запросу пользователя — 19 × 19 мм. */
const ANGLE_HEIGHT_M = 0.019;
const ANGLE_WIDTH_M = 0.019;
/** Узкий 5 мм край корпуса вокруг светящейся части панели 600×600. */

/** Внутренний объектив с естественной перспективой (горизонтальный угол обзора около 69° при «1x»). */
const FOCAL_INSIDE_1X = VIEW_W / 1.38;
/** Наружный архитектурный объектив (~76° при «1x» — естественные пропорции). */
const FOCAL_OUTSIDE_1X = 780;
const zoomFocalFactor = (zoom: Grilyato3DZoom): number => (zoom === "0.5x" ? 0.5 : 1);

/* БЛОК: Палитра потолка Грильято (все рейки и направляющие — одного цвета с лёгкой объёмной светотенью) */
const CEILING_PALETTE: Record<
  string,
  { bottom: string; sideX: string; sideZ: string; angle: string; slab: string; plenumWall: string }
> = {
  black: {
    bottom: "#24292d",
    sideX: "#424a50",
    sideZ: "#343b40",
    angle: "#24292d",
    slab: "#737b81",
    plenumWall: "#545d63",
  },
  white: {
    bottom: "#f3f2ed",
    sideX: "#e2e0da",
    sideZ: "#d3d1ca",
    angle: "#ebeae4",
    slab: "#555d63",
    plenumWall: "#42494f",
  },
  metal: {
    bottom: "#cfd4da",
    sideX: "#b5bcc4",
    sideZ: "#a0a8b1",
    angle: "#bcc2c9",
    slab: "#626d77",
    plenumWall: "#4b5660",
  },
};


/** Соединитель стыков несущих 2,4 м (соединитель ПГ) — как на плане монтажа. */
const SPLICE_MARK_FILL = "#737b81";
const SPLICE_MARK_EDGE = "#657078";
/** Тип соединителя стыков в 3D-сцене. */
type SpliceMark2D = { x: number; y: number; lift: number };

const VIEW_LABELS: Record<Grilyato3DViewMode, string> = {
  corner: "Из угла",
  center: "По центру",
  outside: "Снаружи",
};

/* БЛОК: Работа с цветом (RGB/HEX-оттенки для стен, ламината, керамогранита и бетона) */
type RGB = [number, number, number];

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function parseHex(hex: string): RGB {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [220, 218, 212];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex([r, g, b]: RGB): string {
  const rr = clamp(Math.round(r), 0, 255);
  const gg = clamp(Math.round(g), 0, 255);
  const bb = clamp(Math.round(b), 0, 255);
  return `#${((rr << 16) | (gg << 8) | bb).toString(16).padStart(6, "0")}`;
}

export function emitFloorTrim(
  poly: RoomPoint[], w: VisibleWallSpan, floorHex: string,
  emitPoly: (points: V3[], fill: string, options: { tag: "trim"; stroke?: string; strokeWidth?: number }) => void,
  emitLine: (a: V3, b: V3, color: string, width: number, options: { tag: "wallEdge"; minPx: number; maxPx: number }) => void,
) {
  const { a, b, nx, ny: nz } = w;
  // Напольный плинтус добавляет читаемый масштаб и мягко связывает стену с покрытием.
  const trimTop = 0.095;
  const trimBottom = 0;
  const trimFill = scaleHex(floorHex, 0.69, 6);
  const trimInset = 0.006;
  const trimMiterAt = (cornerIdx: number): RoomPoint => {
    const n = poly.length;
    const idx = ((cornerIdx % n) + n) % n;
    const prevIdx = (idx - 1 + n) % n;
    const corner = poly[idx];
    const prev = poly[prevIdx];
    const next = poly[(idx + 1) % n];
    const prevNormal = outwardEdgeNormal(poly, prevIdx);
    const nextNormal = outwardEdgeNormal(poly, idx);
    const offsetPrev = { x: corner.x - prevNormal.x * trimInset, y: corner.y - prevNormal.y * trimInset };
    const offsetNext = { x: corner.x - nextNormal.x * trimInset, y: corner.y - nextNormal.y * trimInset };
    const prevLen = Math.hypot(corner.x - prev.x, corner.y - prev.y) || 1;
    const nextLen = Math.hypot(next.x - corner.x, next.y - corner.y) || 1;
    const prevDir = { x: (corner.x - prev.x) / prevLen, y: (corner.y - prev.y) / prevLen };
    const nextDir = { x: (next.x - corner.x) / nextLen, y: (next.y - corner.y) / nextLen };
    const cross = prevDir.x * nextDir.y - prevDir.y * nextDir.x;
    if (Math.abs(cross) < 1e-5) return { x: (offsetPrev.x + offsetNext.x) / 2, y: (offsetPrev.y + offsetNext.y) / 2 };
    const t = ((offsetNext.x - offsetPrev.x) * nextDir.y - (offsetNext.y - offsetPrev.y) * nextDir.x) / cross;
    const miter = { x: offsetPrev.x + prevDir.x * t, y: offsetPrev.y + prevDir.y * t };
    return Math.hypot(miter.x - corner.x, miter.y - corner.y) < 0.25
      ? miter
      : { x: (offsetPrev.x + offsetNext.x) / 2, y: (offsetPrev.y + offsetNext.y) / 2 };
  };
  const trimOuterA = w.cornerA ? trimMiterAt(w.wallIdx) : { x: a.x - nx * trimInset, y: a.y - nz * trimInset };
  const trimOuterB = w.cornerB ? trimMiterAt(w.wallIdx + 1) : { x: b.x - nx * trimInset, y: b.y - nz * trimInset };
  emitPoly(
    [
      [trimOuterA.x, trimBottom, trimOuterA.y],
      [trimOuterB.x, trimBottom, trimOuterB.y],
      [trimOuterB.x, trimTop, trimOuterB.y],
      [trimOuterA.x, trimTop, trimOuterA.y],
    ],
    trimFill,
    { stroke: trimFill, strokeWidth: 0.1, tag: "trim" },
  );
  emitPoly([[a.x,trimTop,a.y],[b.x,trimTop,b.y],
    [trimOuterB.x,trimTop,trimOuterB.y],[trimOuterA.x,trimTop,trimOuterA.y]],
    scaleHex(trimFill,1.15), {tag:"trim"});
  emitLine([trimOuterA.x, trimTop, trimOuterA.y], [trimOuterB.x, trimTop, trimOuterB.y], scaleHex(trimFill, 1.15, 8), 0.003, {
    minPx: 0.5,
    maxPx: 1.2,
    tag: "wallEdge",
  });
}

function scaleHex(hex: string, factor: number, add = 0): string {
  const [r, g, b] = parseHex(hex);
  return rgbToHex([r * factor + add, g * factor + add, b * factor + add]);
}

function luminance(hex: string): number {
  const [r, g, b] = parseHex(hex);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

/** Мягкое направленное освещение стены (всегда 100% непрозрачный HEX). */
function shadeWallHex(baseHex: string, nx: number, nz: number): string {
  const lum = luminance(baseHex);
  const light = nx * 0.56 + nz * 0.82; // [-1, 1]
  if (lum < 0.25) {
    // Для тёмных/чёрных стен добавляем лёгкий рассеянный сдвиг, чтобы углы оставались читаемыми
    const shift = Math.round(light * 10 + 4);
    return scaleHex(baseHex, 1, shift);
  }
  const factor = 0.93 + light * 0.065;
  return scaleHex(baseHex, factor);
}

/** Непрозрачный цвет ребра угла/плинтуса, гармонирующий с цветом стены. */
function wallEdgeHex(wallFillHex: string): string {
  const lum = luminance(wallFillHex);
  return lum < 0.22 ? scaleHex(wallFillHex, 1, 20) : scaleHex(wallFillHex, 0.83);
}

/** Контрастный цвет шва для выбранного цвета пола. */
function floorSeamHex(baseHex: string, strength: number): string {
  const lum = luminance(baseHex);
  if (lum < 0.28) return scaleHex(baseHex, 1, Math.round(22 * strength));
  return scaleHex(baseHex, 1 - 0.24 * strength);
}

/* БЛОК: Векторная математика и перспективная камера */
type V3 = [number, number, number];

const vsub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vdot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vcross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const vnorm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

interface Cam {
  pos: V3;
  f: V3;
  r: V3;
  u: V3;
}

function makeCam(pos: V3, yawDeg: number, pitchDeg: number): Cam {
  const yaw = (yawDeg * Math.PI) / 180;
  const pitch = (pitchDeg * Math.PI) / 180;
  const f: V3 = [Math.cos(pitch) * Math.cos(yaw), Math.sin(pitch), Math.cos(pitch) * Math.sin(yaw)];
  const r = vnorm(vcross(f, [0, 1, 0]));
  const u = vcross(r, f);
  return { pos, f, r, u };
}

function toCam(p: V3, cam: Cam): V3 {
  const d = vsub(p, cam.pos);
  return [vdot(d, cam.r), vdot(d, cam.u), vdot(d, cam.f)];
}

function clipPolyNear(pts: V3[]): V3[] {
  const out: V3[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const aIn = a[2] >= NEAR;
    const bIn = b[2] >= NEAR;
    if (aIn) out.push(a);
    if (aIn !== bIn) {
      const t = (NEAR - a[2]) / (b[2] - a[2]);
      out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), NEAR]);
    }
  }
  return out;
}

function clipSegNear(a: V3, b: V3): [V3, V3] | null {
  const aIn = a[2] >= NEAR;
  const bIn = b[2] >= NEAR;
  if (!aIn && !bIn) return null;
  if (aIn && bIn) return [a, b];
  const t = (NEAR - a[2]) / (b[2] - a[2]);
  const mid: V3 = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), NEAR];
  return aIn ? [a, mid] : [mid, b];
}

function subtractIntervals(intervals: [number, number][], cuts: [number, number][]): [number, number][] {
  if (cuts.length === 0) return intervals;
  let res = intervals;
  for (const [c1, c2] of cuts) {
    const next: [number, number][] = [];
    for (const [a, b] of res) {
      if (c2 <= a + 1e-4 || c1 >= b - 1e-4) {
        next.push([a, b]);
      } else {
        if (c1 > a + 1e-4) next.push([a, c1]);
        if (c2 < b - 1e-4) next.push([c2, b]);
      }
    }
    res = next;
  }
  return res;
}

/** Примитив отрисовки в строгом порядке художника (от дальних слоёв к ближним). */
export type ScenePrimitive =
  | {
      kind: "poly";
      cam: V3[];
      fill: string;
      stroke?: string;
      strokeWidth?: number;
      webglFallbackOnly?: boolean;
      tag?: "trim" | "fascia" | "wall" | "plenum" | "angle" | "hangerClip" | "floor" | "slab" | "barSide" | "barBottom" | "light" | "shadow";
    }
  | {
      /* Несколько замкнутых контуров одним <path>. Так рисуются светильники 600×600 (все фрагменты
         одной ячейки с общим градиентом и ореолом — без швов) и рисунок отделки стен
         (швы кирпича, щиты бетона, полосы обоев). Такой же примитив — на странице «Армстронг». */
      kind: "path";
      subs: V3[][];
      fill: string;
      stroke?: string;
      strokeWidth?: number;
      pattern?: "light";
      glow?: boolean;
      webglFallbackOnly?: boolean;
      /** Экранный якорь градиента свечения (общий для всех контуров светильника). */
      grad?: { cx: number; cy: number; r: number };
      tag?: "light" | "wallFinish" | "barSide";
    }
  | {
      kind: "line";
      a: V3;
      b: V3;
      color: string;
      width: number;
      webglFallbackOnly?: boolean;
      tag?: "wallEdge" | "floorSeam" | "hanger" | "lightFrame" | "barBottom";
    };

export interface SceneStyleOptions {
  webgl?: boolean;
  /** Отделка стен: кирпич, бетон, обои или краска (блок «Стены» в калькуляторе). */
  wallType?: GrilyatoWallType;
  wallColorId?: string;
  floorType?: GrilyatoFloorType;
  floorColorId?: string;
  tileGlossy?: boolean;
  /** Дополнительный зум колесом мыши (ограничен 0.45x..1.9x в buildScene). */
  wheelZoom?: number;
}

export interface Scene {
  /** Единый упорядоченный список примитивов (строгий painter's order без просвечивания). */
  items: ScenePrimitive[];
  /** Списки для отладки и автопроверок. */
  polys: Extract<ScenePrimitive, { kind: "poly" }>[];
  lines: Extract<ScenePrimitive, { kind: "line" }>[];
  K: number;
  cx: number;
  cy: number;
  camPos: V3;
  camera: Cam;
  camHeightM: number;
  plenumM: number;
  viewMode: Grilyato3DViewMode;
  hiddenWallCount: number;
  barWidthM: number;
  barHeightM: number;
  wallType: GrilyatoWallType;
  tileGlossy: boolean;
  bounds: number[];
  wallHex: string;
  floorHex: string;
  floorType: GrilyatoFloorType;
  lightCount: number;
  profiles: Bar2D[];
  profileStationsX: number[];
  profileStationsZ: number[];
  profileColor: string;
}

function getRoomPolygon(input: CalcInput, plan: GrilyatoPlanLayout): RoomPoint[] {
  if (plan.polygonMm && plan.polygonMm.length >= 3) {
    return plan.polygonMm.map((p) => ({ x: p.xMm / 1000, y: p.yMm / 1000 }));
  }
  const L = Math.min(200, Math.max(0.3, input.length));
  const W = Math.min(200, Math.max(0.3, input.width));
  return [
    { x: 0, y: 0 },
    { x: L, y: 0 },
    { x: L, y: W },
    { x: 0, y: W },
  ];
}

/** Точная топологическая сортировка вертикальных стен от дальних к ближним относительно 2D-камеры. */
function sortWallsBackToFront(walls: VisibleWallSpan[], cam2: RoomPoint): VisibleWallSpan[] {
  const n = walls.length;
  if (n <= 1) return walls;

  const midDist2 = walls.map((w) => {
    const mx = (w.a.x + w.b.x) * 0.5 - cam2.x;
    const my = (w.a.y + w.b.y) * 0.5 - cam2.y;
    return mx * mx + my * my;
  });

  // Ребро u -> v означает: u должна быть нарисована РАНЬШЕ (дальше), чем v
  const edges: number[][] = Array.from({ length: n }, () => []);
  const indeg = new Array<number>(n).fill(0);

  const sideOfLine = (p: RoomPoint, a: RoomPoint, b: RoomPoint) =>
    (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);

  const eps = 1e-4;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const wi = walls[i];
      const wj = walls[j];
      const ci = sideOfLine(cam2, wi.a, wi.b);
      const ja = sideOfLine(wj.a, wi.a, wi.b);
      const jb = sideOfLine(wj.b, wi.a, wi.b);

      if (Math.abs(ci) > eps) {
        const s = ci > 0 ? 1 : -1;
        const sa = ja * s;
        const sb = jb * s;
        if (sa >= -eps && sb >= -eps && (sa > eps || sb > eps)) {
          // wj со стороны камеры относительно wi => wi рисуем раньше wj
          edges[i].push(j);
          indeg[j]++;
          continue;
        }
        if (sa <= eps && sb <= eps && (sa < -eps || sb < -eps)) {
          // wj с обратной стороны от wi => wj рисуем раньше wi
          edges[j].push(i);
          indeg[i]++;
          continue;
        }
      }

      const cj = sideOfLine(cam2, wj.a, wj.b);
      const ia = sideOfLine(wi.a, wj.a, wj.b);
      const ib = sideOfLine(wi.b, wj.a, wj.b);
      if (Math.abs(cj) > eps) {
        const s = cj > 0 ? 1 : -1;
        const sa = ia * s;
        const sb = ib * s;
        if (sa >= -eps && sb >= -eps && (sa > eps || sb > eps)) {
          edges[j].push(i);
          indeg[i]++;
        } else if (sa <= eps && sb <= eps && (sa < -eps || sb < -eps)) {
          edges[i].push(j);
          indeg[j]++;
        }
      }
    }
  }

  // Алгоритм Кана с выбором самой дальней стены при равной готовности
  const used = new Array<boolean>(n).fill(false);
  const out: VisibleWallSpan[] = [];
  for (let step = 0; step < n; step++) {
    let pick = -1;
    let bestD = -1;
    for (let i = 0; i < n; i++) {
      if (!used[i] && indeg[i] === 0 && midDist2[i] > bestD) {
        bestD = midDist2[i];
        pick = i;
      }
    }
    if (pick === -1) {
      // Редкий циклический случай — берём самую дальнюю оставшуюся стену
      for (let i = 0; i < n; i++) {
        if (!used[i] && midDist2[i] > bestD) {
          bestD = midDist2[i];
          pick = i;
        }
      }
    }
    used[pick] = true;
    out.push(walls[pick]);
    for (const nxt of edges[pick]) indeg[nxt]--;
  }
  return out;
}

interface FloorTilePatch {
  pts: RoomPoint[];
  fill: string;
}

interface Seg2D {
  a: RoomPoint;
  b: RoomPoint;
  color: string;
  wM: number;
  minPx: number;
  maxPx: number;
}

interface Bar2D {
  axis: "x" | "z";
  /** Координата оси рейки (x для axis="z", z для axis="x"). */
  pos: number;
  start: number;
  end: number;
  /** Нижняя и верхняя отметка рейки по высоте (по умолчанию ceilBotY..ceilTopY, высота 40 мм). */
  yBot?: number;
  yTop?: number;
  profileKind?: "carrier" | "mom" | "dad";
}

/** Светильник 600×600 — те же поля, что и на странице «Армстронг» (LuminaireFragments). */
interface LightQuad2D extends LuminaireFragments {
  /** Вертикальная отметка плоскости светильника (по умолчанию ceilBotY). */
  y?: number;
}

interface HangerSeg2D {
  x: number;
  y: number;
  /** Нижняя точка подвеса (в покое = ceilTopY; при спуске едет от slabY вниз). */
  yBot?: number;
}

interface RegionData {
  /** Выпуклые 2D-многоугольники пола/плиты перекрытия внутри области. */
  floorPolys: RoomPoint[][];
  floorPatches: FloorTilePatch[];
  floorSeams: Seg2D[];
  walls: VisibleWallSpan[];
  /** Внешние торцы потолка (40 мм), которые видны при скрытых передних стенах в режиме «Снаружи». */
  openRimWalls: [RoomPoint, RoomPoint][];
  hangers: HangerSeg2D[];
  /** Соединители стыков несущих 2,4 м (свой этап построения «Соединитель»). */
  splices: SpliceMark2D[];
  bars: Bar2D[];
  lights: LightQuad2D[];
}

/* ============================================================================
 * БЛОК: Поэтапная анимация монтажа потолка Грильято (кнопка «Автоматически»)
 * ЗА ЧТО ОТВЕЧАЕТ: Определяет строгий порядок монтажа:
 *   1. Установка периметрального угла PL19×24
 *   2. Установка направляющих 2,4 м и евро-подвесов
 *   3. Установка направляющих 1,2 м (только при наличии — для ячейки 100×100)
 *   4. Установка направляющих 0,6 м
 *   5. Установка светильников 600×600 (с их 4 подвесами) и блоков 600×600
 * ========================================================================= */
export type GrilyatoBuildStageId =
  | "angle"
  | "hangers"
  | "g24"
  | "splices"
  | "g12"
  | "g06"
  | "mom"
  | "dad"
  | "lights";

/** Короткие подписи кнопок выбора этапа построения (в том же порядке, что и монтаж). */
const partGroups = [
  { title: "Крепление", items: [
    ["angle", "Пристенный уголок", CornerDownRight],
    ["hangers", "Подвесы", ArrowDownToLine],
  ] },
  { title: "Каркас", items: [
    ["g24", "Профиль 2,4 м", Ruler],
    ["g12", "Профиль 1,2 м", Ruler],
    ["g06", "Профиль 0,6 м", Ruler],
  ] },
  { title: "Решётка и свет", items: [
    ["mom", "Профиль «Мама»", Columns3],
    ["dad", "Профиль «Папа»", Rows3],
    ["lights", "Светильники", Lightbulb],
  ] },
] as const;

export const GRILYATO_BUILD_STAGE_LABELS: Record<GrilyatoBuildStageId, string> = {
  angle: "Уголок",
  hangers: "Подвес",
  g24: "Профиль 2,4 м",
  splices: "Стык профилей",
  g12: "Профиль 1,2 м",
  g06: "Профиль 0,6 м",
  mom: "Мама",
  dad: "Папа",
  lights: "Светильник",
};

export interface GrilyatoBuildStage {
  id: GrilyatoBuildStageId;
  label: string;
  durationMs: number;
}

export interface GrilyatoBuildAnimState {
  angleProgress: number;
  hangersProgress: number;
  g24Progress: number;
  splicesProgress: number;
  g12Progress: number;
  g06Progress: number;
  momProgress: number;
  dadProgress: number;
  lightsProgress: number;
  /** Совместимость: блоки 600×600 собраны, когда готовы и «мама», и «папа». */
  modulesProgress: number;
  /** True, если кнопкой выбран отдельный этап (остальные элементы не показываются даже после завершения). */
  isFiltered: boolean;
  activeStage: GrilyatoBuildStageId | "done";
  stageIndex: number;
  stageCount: number;
  stageLabel: string;
  totalProgress: number;
}

const easeOutCubic = (t: number) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);

/** Вычисляет локальный прогресс (0..1) для i-го элемента из n с мягким перекрытием волн. */
function staggerItemProgress(globalProgress: number, idx: number, count: number, overlap = 0.6): number {
  if (count <= 0) return 1;
  if (globalProgress <= 0) return 0;
  if (globalProgress >= 1) return 1;
  if (count === 1) return clamp(globalProgress, 0, 1);
  const window = 1 / (1 + (count - 1) * (1 - overlap));
  const start = idx * window * (1 - overlap);
  return clamp((globalProgress - start) / window, 0, 1);
}

/** Объединяет смежные отрезки [a, b] на одной линии. */
function mergeIntervals(spans: [number, number][]): [number, number][] {
  if (spans.length <= 1) return spans;
  const sorted = [...spans].sort((u, v) => u[0] - v[0]);
  const out: [number, number][] = [[sorted[0][0], sorted[0][1]]];
  for (let i = 1; i < sorted.length; i++) {
    const last = out[out.length - 1];
    if (sorted[i][0] <= last[1] + 2e-3) {
      last[1] = Math.max(last[1], sorted[i][1]);
    } else {
      out.push([sorted[i][0], sorted[i][1]]);
    }
  }
  return out;
}

/** Возвращает упорядоченный список этапов монтажа для текущего плана Грильято. */
const GRILYATO_STAGE_DETAILS: Record<GrilyatoBuildStageId, { label: string; durationMs: number }> = {
  angle: { label: "Установка периметрального угла PL19×24", durationMs: 1350 },
  hangers: { label: "Установка евро-подвесов", durationMs: 1100 },
  g24: { label: "Установка несущих направляющих 2,4 м", durationMs: 1900 },
  splices: { label: "Установка соединителей стыков", durationMs: 900 },
  g12: { label: "Установка направляющих 1,2 м", durationMs: 1350 },
  g06: { label: "Установка направляющих 0,6 м", durationMs: 1450 },
  mom: { label: "Установка профилей «мама»", durationMs: 1600 },
  dad: { label: "Установка профилей «папа»", durationMs: 1600 },
  lights: { label: "Установка светильников 600×600", durationMs: 1900 },
};

/** Есть ли в плане элементы выбранного этапа (для доступности кнопки этапа). */
export function grilyatoStageHasElements(plan: GrilyatoPlanLayout, id: GrilyatoBuildStageId): boolean {
  switch (id) {
    case "hangers": return plan.hangers.length > 0;
    case "g24": return plan.g24Segments.length > 0;
    case "splices": return false;
    case "g12": return plan.is100 && plan.g12Segments.length > 0;
    case "g06": return plan.g06Segments.length > 0;
    case "lights": return plan.lights.length > 0;
    default: return true;
  }
}

/** Полный порядок этапов монтажа потолка Грильято. */
export function getBuildAnimationTimeline(plan: GrilyatoPlanLayout): GrilyatoBuildStage[] {
  return (Object.keys(GRILYATO_STAGE_DETAILS) as GrilyatoBuildStageId[])
    .filter((id) => grilyatoStageHasElements(plan, id))
    .map((id) => ({ id, label: GRILYATO_STAGE_DETAILS[id].label, durationMs: GRILYATO_STAGE_DETAILS[id].durationMs }));
}

/**
 * Вычисляет прогресс каждого этапа анимации по прошедшему времени elapsedMs.
 * target — выбранный кнопкой отдельный этап (null = полный поэтапный монтаж).
 */
export function computeBuildAnimState(
  plan: GrilyatoPlanLayout,
  elapsedMs: number,
  target?: GrilyatoBuildStageId | null,
): GrilyatoBuildAnimState {
  const all = getBuildAnimationTimeline(plan);
  const isFiltered = Boolean(target);
  const stages = target ? all.filter((st) => st.id === target) : all;
  const totalDuration = stages.reduce((acc, s) => acc + s.durationMs, 0);
  const clampedMs = Math.max(0, elapsedMs);
  const progressOf = (id: GrilyatoBuildStageId) => {
    const st = stages.find((u) => u.id === id);
    if (!st) return 0;
    let acc = 0;
    for (const u of stages) {
      if (u === st) return clamp((clampedMs - acc) / u.durationMs, 0, 1);
      acc += u.durationMs;
    }
    return 1;
  };

  let activeStage: GrilyatoBuildStageId | "done" = "done";
  let stageIndex = stages.length;
  let stageLabel = isFiltered && stages[0] ? stages[0].label : "Монтаж завершён";
  let acc = 0;
  for (let i = 0; i < stages.length; i++) {
    const end = acc + stages[i].durationMs;
    if (clampedMs < end) {
      activeStage = stages[i].id;
      stageIndex = i + 1;
      stageLabel = stages[i].label;
      break;
    }
    acc = end;
  }

  const momProgress = progressOf("mom");
  const dadProgress = progressOf("dad");
  return {
    angleProgress: progressOf("angle"),
    hangersProgress: progressOf("hangers"),
    g24Progress: progressOf("g24"),
    splicesProgress: progressOf("splices"),
    g12Progress: progressOf("g12"),
    g06Progress: progressOf("g06"),
    momProgress,
    dadProgress,
    lightsProgress: progressOf("lights"),
    modulesProgress: Math.min(momProgress, dadProgress),
    isFiltered,
    activeStage,
    stageIndex,
    stageCount: stages.length,
    stageLabel,
    totalProgress: totalDuration > 0 ? clamp(clampedMs / totalDuration, 0, 1) : 1,
  };
}

/**
 * Собирает состояние для ручного построения по кнопкам элементов:
 * каждый выбранный элемент анимируется 0→1 и остаётся на сцене, пока его кнопку не нажмут повторно.
 */
export function buildManualAnimState(
  plan: GrilyatoPlanLayout,
  manualProgress: Partial<Record<GrilyatoBuildStageId, number>>,
  lastStage?: GrilyatoBuildStageId | null,
): GrilyatoBuildAnimState {
  const all = getBuildAnimationTimeline(plan);
  const progressOf = (id: GrilyatoBuildStageId) => clamp(manualProgress[id] ?? 0, 0, 1);
  const activeIds = (Object.keys(GRILYATO_BUILD_STAGE_LABELS) as GrilyatoBuildStageId[]).filter(
    (id) => manualProgress[id] !== undefined,
  );
  const animatingId =
    (lastStage && manualProgress[lastStage] !== undefined && manualProgress[lastStage]! < 1 ? lastStage : null) ??
    activeIds.find((id) => (manualProgress[id] ?? 0) < 1) ??
    null;

  let activeStage: GrilyatoBuildStageId | "done" = "done";
  let stageLabel = "Элементы не выбраны";
  let totalProgress = activeIds.length > 0 ? 1 : 0;

  if (animatingId) {
    activeStage = animatingId;
    stageLabel = GRILYATO_STAGE_DETAILS[animatingId].label;
    totalProgress = progressOf(animatingId);
  } else if (activeIds.length > 0) {
    stageLabel = activeIds.map((id) => GRILYATO_BUILD_STAGE_LABELS[id]).join(" · ");
    totalProgress = 1;
  }

  const momProgress = progressOf("mom");
  const dadProgress = progressOf("dad");
  return {
    angleProgress: progressOf("angle"),
    hangersProgress: progressOf("hangers"),
    g24Progress: progressOf("g24"),
    splicesProgress: progressOf("splices"),
    g12Progress: progressOf("g12"),
    g06Progress: progressOf("g06"),
    momProgress,
    dadProgress,
    lightsProgress: progressOf("lights"),
    modulesProgress: Math.min(momProgress, dadProgress),
    isFiltered: true,
    activeStage,
    stageIndex: activeIds.length,
    stageCount: all.length,
    stageLabel,
    totalProgress,
  };
}

/* БЛОК: Точная обрезка ячейки светильника по треугольникам видимости (clipCellToTris)
 * ЗА ЧТО ОТВЕЧАЕТ: Пересекает прямоугольник светильника с покрытием из треугольников комнаты
 *   или веера видимости. Возвращает 0+ выпуклых фрагментов — по ним строится один общий <path>. */
function clipCellToTris(
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  tris: readonly (readonly RoomPoint[])[],
): RoomPoint[][] {
  const out: RoomPoint[][] = [];
  for (const tri of tris) {
    if (tri.length < 3) continue;
    const [a, b, c] = tri;
    if (Math.max(a.x, b.x, c.x) < x0 || Math.min(a.x, b.x, c.x) > x1) continue;
    if (Math.max(a.y, b.y, c.y) < z0 || Math.min(a.y, b.y, c.y) > z1) continue;
    let cur: RoomPoint[] = [
      { x: x0, y: z0 },
      { x: x1, y: z0 },
      { x: x1, y: z1 },
      { x: x0, y: z1 },
    ];
    const edges = [[a, b, c], [b, c, a], [c, a, b]] as const;
    for (const [p, q, r] of edges) {
      let nx = -(q.y - p.y);
      let ny = q.x - p.x;
      const len = Math.hypot(nx, ny);
      if (len < 1e-12) {
        cur = [];
        break;
      }
      nx /= len;
      ny /= len;
      if ((r.x - p.x) * nx + (r.y - p.y) * ny < 0) {
        nx = -nx;
        ny = -ny;
      }
      cur = clipConvexHalfPlane(cur, p, { x: nx, y: ny });
      if (cur.length < 3) break;
    }
    if (cur.length >= 3) out.push(cur);
  }
  return out;
}

function splitRegionByWall(
  region: RegionData,
  origin: RoomPoint,
  normalAwayFromCam: RoomPoint,
): { back: RegionData; onPlane: VisibleWallSpan[]; front: RegionData } {
  const normalTowardCam: RoomPoint = { x: -normalAwayFromCam.x, y: -normalAwayFromCam.y };
  const sideVal = (p: RoomPoint) =>
    (p.x - origin.x) * normalAwayFromCam.x + (p.y - origin.y) * normalAwayFromCam.y;

  const back: RegionData = {
    floorPolys: [],
    floorPatches: [],
    floorSeams: [],
    walls: [],
    openRimWalls: [],
    hangers: [],
    splices: [],
    bars: [],
    lights: [],
  };
  const front: RegionData = {
    floorPolys: [],
    floorPatches: [],
    floorSeams: [],
    walls: [],
    openRimWalls: [],
    hangers: [],
    splices: [],
    bars: [],
    lights: [],
  };
  const onPlane: VisibleWallSpan[] = [];

  for (const fp of region.floorPolys) {
    const bp = clipConvexHalfPlane(fp, origin, normalAwayFromCam);
    if (bp.length >= 3) back.floorPolys.push(bp);
    const frp = clipConvexHalfPlane(fp, origin, normalTowardCam);
    if (frp.length >= 3) front.floorPolys.push(frp);
  }

  for (const patch of region.floorPatches) {
    const bp = clipConvexHalfPlane(patch.pts, origin, normalAwayFromCam);
    if (bp.length >= 3) back.floorPatches.push({ pts: bp, fill: patch.fill });
    const frp = clipConvexHalfPlane(patch.pts, origin, normalTowardCam);
    if (frp.length >= 3) front.floorPatches.push({ pts: frp, fill: patch.fill });
  }

  for (const s of region.floorSeams) {
    const bs = clipSegmentHalfPlane(s.a, s.b, origin, normalAwayFromCam);
    if (bs && Math.hypot(bs[1].x - bs[0].x, bs[1].y - bs[0].y) > 1e-4) {
      back.floorSeams.push({ ...s, a: bs[0], b: bs[1] });
    }
    const fs = clipSegmentHalfPlane(s.a, s.b, origin, normalTowardCam);
    if (fs && Math.hypot(fs[1].x - fs[0].x, fs[1].y - fs[0].y) > 1e-4) {
      front.floorSeams.push({ ...s, a: fs[0], b: fs[1] });
    }
  }

  for (const w of region.walls) {
    const da = sideVal(w.a);
    const db = sideVal(w.b);
    if (Math.abs(da) <= 1e-3 && Math.abs(db) <= 1e-3) {
      onPlane.push(w);
      continue;
    }
    const wDx = w.b.x - w.a.x;
    const wDy = w.b.y - w.a.y;
    const wLen2 = wDx * wDx + wDy * wDy || 1;
    const uA0 = w.uA ?? 0;
    const uB0 = w.uB ?? 1;
    const subU = (p: RoomPoint) => {
      const t = clamp(((p.x - w.a.x) * wDx + (p.y - w.a.y) * wDy) / wLen2, 0, 1);
      return uA0 + (uB0 - uA0) * t;
    };

    const bs = clipSegmentHalfPlane(w.a, w.b, origin, normalAwayFromCam);
    if (bs && Math.hypot(bs[1].x - bs[0].x, bs[1].y - bs[0].y) > 2e-3) {
      back.walls.push({
        ...w,
        a: bs[0],
        b: bs[1],
        cornerA: w.cornerA && Math.hypot(bs[0].x - w.a.x, bs[0].y - w.a.y) < 2e-3,
        cornerB: w.cornerB && Math.hypot(bs[1].x - w.b.x, bs[1].y - w.b.y) < 2e-3,
        uA: subU(bs[0]),
        uB: subU(bs[1]),
      });
    }
    const fs = clipSegmentHalfPlane(w.a, w.b, origin, normalTowardCam);
    if (fs && Math.hypot(fs[1].x - fs[0].x, fs[1].y - fs[0].y) > 2e-3) {
      front.walls.push({
        ...w,
        a: fs[0],
        b: fs[1],
        cornerA: w.cornerA && Math.hypot(fs[0].x - w.a.x, fs[0].y - w.a.y) < 2e-3,
        cornerB: w.cornerB && Math.hypot(fs[1].x - w.b.x, fs[1].y - w.b.y) < 2e-3,
        uA: subU(fs[0]),
        uB: subU(fs[1]),
      });
    }
  }

  for (const [ra, rb] of region.openRimWalls) {
    const bs = clipSegmentHalfPlane(ra, rb, origin, normalAwayFromCam);
    if (bs && Math.hypot(bs[1].x - bs[0].x, bs[1].y - bs[0].y) > 2e-3) back.openRimWalls.push(bs);
    const fs = clipSegmentHalfPlane(ra, rb, origin, normalTowardCam);
    if (fs && Math.hypot(fs[1].x - fs[0].x, fs[1].y - fs[0].y) > 2e-3) front.openRimWalls.push(fs);
  }

  for (const h of region.hangers) {
    if (sideVal(h) > 1e-4) back.hangers.push(h);
    else front.hangers.push(h);
  }
  for (const sp of region.splices) {
    if (sideVal(sp) > 1e-4) back.splices.push(sp);
    else front.splices.push(sp);
  }

  for (const bar of region.bars) {
    const p1: RoomPoint = bar.axis === "z" ? { x: bar.pos, y: bar.start } : { x: bar.start, y: bar.pos };
    const p2: RoomPoint = bar.axis === "z" ? { x: bar.pos, y: bar.end } : { x: bar.end, y: bar.pos };
    const bs = clipSegmentHalfPlane(p1, p2, origin, normalAwayFromCam);
    if (bs) {
      const s0 = bar.axis === "z" ? bs[0].y : bs[0].x;
      const s1 = bar.axis === "z" ? bs[1].y : bs[1].x;
      if (Math.abs(s1 - s0) > 1e-3) {
        back.bars.push({ ...bar, start: Math.min(s0, s1), end: Math.max(s0, s1) });
      }
    }
    const fs = clipSegmentHalfPlane(p1, p2, origin, normalTowardCam);
    if (fs) {
      const s0 = bar.axis === "z" ? fs[0].y : fs[0].x;
      const s1 = bar.axis === "z" ? fs[1].y : fs[1].x;
      if (Math.abs(s1 - s0) > 1e-3) {
        front.bars.push({ ...bar, start: Math.min(s0, s1), end: Math.max(s0, s1) });
      }
    }
  }

  /* Светильники: фрагменты корпуса и рассеивателя режутся по листу BSP. Все они остаются
     частями ОДНОГО светильника (cell), поэтому на экране склеиваются в единый <path>. */
  for (const lt of region.lights) {
    const cut = (frags: RoomPoint[][], n: RoomPoint) => {
      const b: RoomPoint[][] = [];
      const f: RoomPoint[][] = [];
      for (const frag of frags) {
        const bp = clipConvexHalfPlane(frag, origin, n);
        if (bp.length >= 3) b.push(bp);
        const fp = clipConvexHalfPlane(frag, origin, { x: -n.x, y: -n.y });
        if (fp.length >= 3) f.push(fp);
      }
      return { back: b, front: f };
    };
    const bodySplit = cut(lt.body, normalAwayFromCam);
    const diffSplit = cut(lt.diffusers, normalAwayFromCam);
    if (bodySplit.back.length > 0 || diffSplit.back.length > 0) {
      back.lights.push({ ...lt, body: bodySplit.back, diffusers: diffSplit.back });
    }
    if (bodySplit.front.length > 0 || diffSplit.front.length > 0) {
      front.lights.push({ ...lt, body: bodySplit.front, diffusers: diffSplit.front });
    }
  }

  return { back, onPlane, front };
}

/** Находит непрозрачную стену, за плоскостью которой есть часть комнаты (для 2D BSP в режиме «Снаружи»). */
function findSplittingWall(region: RegionData, cam2: RoomPoint): { wall: VisibleWallSpan; away: RoomPoint } | null {
  for (const w of region.walls) {
    const vx = w.b.x - w.a.x;
    const vy = w.b.y - w.a.y;
    const len = Math.hypot(vx, vy);
    if (len < 0.02) continue;
    let ax = -vy / len;
    let ay = vx / len;
    // Выбираем нормаль, направленную ОТ камеры
    if ((cam2.x - w.a.x) * ax + (cam2.y - w.a.y) * ay > 0) {
      ax = -ax;
      ay = -ay;
    }
    let hasBack = false;
    let hasFront = false;
    const checkPt = (p: RoomPoint) => {
      const d = (p.x - w.a.x) * ax + (p.y - w.a.y) * ay;
      if (d > 0.015) hasBack = true;
      else if (d < -0.015) hasFront = true;
    };
    for (const fp of region.floorPolys) {
      for (const p of fp) {
        checkPt(p);
        if (hasBack && hasFront) return { wall: w, away: { x: ax, y: ay } };
      }
    }
    for (const ow of region.walls) {
      if (ow === w) continue;
      checkPt(ow.a);
      checkPt(ow.b);
      if (hasBack && hasFront) return { wall: w, away: { x: ax, y: ay } };
    }
  }
  return null;
}

/** Генерирует фактуру и швы пола в зависимости от покрытия: «Ламинат», «Керамогранит» или «Бетон». */
function buildFloorCovering(
  floorType: GrilyatoFloorType,
  floorHex: string,
  L: number,
  W: number,
  clipPoly: readonly RoomPoint[],
  useClip: boolean,
): { patches: FloorTilePatch[]; seams: Seg2D[] } {
  const patches: FloorTilePatch[] = [];
  const seams: Seg2D[] = [];
  const maxDim = Math.max(L, W);

  const clipRectToPoly = (x1: number, y1: number, x2: number, y2: number): RoomPoint[] | null => {
    const rect: RoomPoint[] = [
      { x: x1, y: y1 },
      { x: x2, y: y1 },
      { x: x2, y: y2 },
      { x: x1, y: y2 },
    ];
    if (!useClip) return rect;
    // Быстрая проверка, если центр и углы снаружи
    let anyIn = pointInPolygon((x1 + x2) * 0.5, (y1 + y2) * 0.5, clipPoly);
    if (!anyIn) {
      for (const p of rect) {
        if (pointInPolygon(p.x, p.y, clipPoly)) {
          anyIn = true;
          break;
        }
      }
    }
    if (!anyIn) return null;
    if (isConvexPolygon(clipPoly)) {
      let cur = rect;
      for (let i = 0; i < clipPoly.length; i++) {
        const a = clipPoly[i];
        const nrm = outwardEdgeNormal(clipPoly, i);
        cur = clipConvexHalfPlane(cur, a, { x: -nrm.x, y: -nrm.y });
        if (cur.length < 3) return null;
      }
      return cur;
    }
    return null;
  };

  if (floorType === "laminate") {
    // Ламинат: доски 0,20 × 1,20 м со смещением стыков вразбежку (1/3) и мягкой разницей оттенков
    const plankW = maxDim > 24 ? 0.5 : maxDim > 12 ? 0.3 : 0.2;
    const plankL = plankW * 6;
    const seamMain = floorSeamHex(floorHex, 0.92);
    const seamCross = floorSeamHex(floorHex, 0.72);
    const tones = [
      scaleHex(floorHex, 0.965),
      floorHex,
      scaleHex(floorHex, 1.035),
      scaleHex(floorHex, 0.985),
    ];

    const rowCount = Math.ceil(W / plankW);
    const drawBands = rowCount <= 48 && (!useClip || isConvexPolygon(clipPoly));

    for (let r = 0; r < rowCount; r++) {
      const z1 = r * plankW;
      const z2 = Math.min(W, z1 + plankW);
      if (z2 - z1 < 0.01) continue;

      if (drawBands) {
        const tone = tones[(r * 3 + (r >> 1)) % tones.length];
        if (tone !== floorHex) {
          const patch = clipRectToPoly(0, z1, L, z2);
          if (patch) patches.push({ pts: patch, fill: tone });
        }
      }

      if (r > 0) {
        const intervals = useClip ? clipHorizontalLineToPolygon(z1, clipPoly) : [[0, L] as [number, number]];
        for (const [x1, x2] of intervals) {
          seams.push({
            a: { x: x1, y: z1 },
            b: { x: x2, y: z1 },
            color: seamMain,
            wM: 0.004,
            minPx: 0.45,
            maxPx: 1.45,
          });
        }
      }

      // Поперечные торцевые стыки досок вразбежку (смещение на 1/3 длины доски)
      const offset = ((r % 3) * plankL) / 3 + ((r % 2) * plankL) / 6;
      const startX = offset > 0.05 ? offset % plankL : plankL;
      for (let x = startX; x < L - 0.03; x += plankL) {
        if (useClip) {
          const midZ = (z1 + z2) * 0.5;
          if (!pointInPolygon(x, midZ, clipPoly)) continue;
        }
        seams.push({
          a: { x, y: z1 },
          b: { x, y: z2 },
          color: seamCross,
          wM: 0.0035,
          minPx: 0.35,
          maxPx: 1.15,
        });
      }
    }
  } else if (floorType === "tile") {
    // Керамогранит: плитка 600×600 мм с аккуратными швами затирки и деликатным шахматным полутоном
    const tileM = maxDim > 24 ? 1.2 : 0.6;
    const grout = floorSeamHex(floorHex, 1.05);
    const altTone = luminance(floorHex) < 0.25 ? scaleHex(floorHex, 1, 7) : scaleHex(floorHex, 0.965);
    const cols = Math.ceil(L / tileM);
    const rows = Math.ceil(W / tileM);

    if (cols * rows <= 160 && (!useClip || isConvexPolygon(clipPoly))) {
      for (let r = 0; r < rows; r++) {
        const z1 = r * tileM;
        const z2 = Math.min(W, z1 + tileM);
        for (let c = 0; c < cols; c++) {
          if ((r + c) % 2 === 0) continue;
          const x1 = c * tileM;
          const x2 = Math.min(L, x1 + tileM);
          const patch = clipRectToPoly(x1, z1, x2, z2);
          if (patch) patches.push({ pts: patch, fill: altTone });
        }
      }
    }

    for (let x = tileM; x < L - 0.01; x += tileM) {
      const intervals = useClip ? clipVerticalLineToPolygon(x, clipPoly) : [[0, W] as [number, number]];
      for (const [z1, z2] of intervals) {
        seams.push({
          a: { x, y: z1 },
          b: { x, y: z2 },
          color: grout,
          wM: 0.005,
          minPx: 0.55,
          maxPx: 1.8,
        });
      }
    }
    for (let z = tileM; z < W - 0.01; z += tileM) {
      const intervals = useClip ? clipHorizontalLineToPolygon(z, clipPoly) : [[0, L] as [number, number]];
      for (const [x1, x2] of intervals) {
        seams.push({
          a: { x: x1, y: z },
          b: { x: x2, y: z },
          color: grout,
          wM: 0.005,
          minPx: 0.55,
          maxPx: 1.8,
        });
      }
    }
  } else {
    // Бетон: монолитная матовая плита с редкими деформационными швами (шаг 2,4 м) и лёгким тоном затирки
    const jointM = maxDim > 30 ? 4.8 : 2.4;
    const jointColor = floorSeamHex(floorHex, 0.78);
    const sheenColor = luminance(floorHex) < 0.25 ? scaleHex(floorHex, 1, 5) : scaleHex(floorHex, 0.978);

    const cols = Math.ceil(L / jointM);
    const rows = Math.ceil(W / jointM);
    if (cols * rows <= 48 && (!useClip || isConvexPolygon(clipPoly))) {
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          if ((r + c) % 2 === 1) {
            const patch = clipRectToPoly(
              c * jointM,
              r * jointM,
              Math.min(L, (c + 1) * jointM),
              Math.min(W, (r + 1) * jointM),
            );
            if (patch) patches.push({ pts: patch, fill: sheenColor });
          }
        }
      }
    }

    for (let x = jointM; x < L - 0.05; x += jointM) {
      const intervals = useClip ? clipVerticalLineToPolygon(x, clipPoly) : [[0, W] as [number, number]];
      for (const [z1, z2] of intervals) {
        seams.push({
          a: { x, y: z1 },
          b: { x, y: z2 },
          color: jointColor,
          wM: 0.0045,
          minPx: 0.45,
          maxPx: 1.35,
        });
      }
    }
    for (let z = jointM; z < W - 0.05; z += jointM) {
      const intervals = useClip ? clipHorizontalLineToPolygon(z, clipPoly) : [[0, L] as [number, number]];
      for (const [x1, x2] of intervals) {
        seams.push({
          a: { x: x1, y: z },
          b: { x: x2, y: z },
          color: jointColor,
          wM: 0.0045,
          minPx: 0.45,
          maxPx: 1.35,
        });
      }
    }
  }

  return { patches, seams };
}

/* БЛОК: Сборка 3D-сцены помещения (buildScene)
 * ЗА ЧТО ОТВЕЧАЕТ: Строит камеру (строго на высоте 1/2 от пола = 1,5 м) и всю геометрию:
 *   — 100% непрозрачные стены с точным удалением/перекрытием скрытых стен и их контуров;
 *   — пол с выбранным покрытием («Ламинат», «Керамогранит», «Бетон») и цветом;
 *   — потолок Грильято с реальными 3D-рейками сечением 10 × 40 мм в цвет потолка;
 *   — светильники 600×600 с вырезом внутренних реек «мама»/«папа» и 4 угловыми подвесами. */
/* БЛОК: Точные позиции рёбер решётки по каждому модулю 600×600 (buildCeilingRibPositions)
 * ЗА ЧТО ОТВЕЧАЕТ: Возвращает отсортированные позиции всех рёбер вдоль оси в миллиметрах:
 *   границы каждого модуля 600×600 + внутренние рёбра с шагом ячейки точно по спецификации
 *   «Размер ячейки» (50×50 — 11 рёбер, 75×75 — 7, 100×100 — 5 на блок). Границы модулей
 *   присутствуют ВСЕГДА. В первом подрезном модуле остаток шага оставляется у стены,
 *   а не у внутреннего стыка модулей.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: GrilyatoAxisSummary (раскладка модулей) и размер ячейки cellMm.
 * КАК ИЗМЕНИТЬ: Менять не требуется — число рёбер вычисляется по шагу ячейки. */
export function buildCeilingRibPositions(axis: GrilyatoAxisSummary, cellMm: number): number[] {
  const out = new Set<number>();
  let pos = 0;
  const spans = grilyatoAxisSpans(axis);
  for (let spanIndex = 0; spanIndex < spans.length; spanIndex++) {
    const span = spans[spanIndex];
    out.add(Math.round(pos));
    // Keep every interior bay on the nominal cell pitch. If the first edge
    // cassette is cut, put its leftover width against the wall instead of
    // creating a short bay at the joint with the next 600 mm cassette.
    const firstOffset = spanIndex === 0 && axis.leftEdgeMm > 0
      ? (span % cellMm || cellMm)
      : cellMm;
    for (let offset = firstOffset; offset < span - 0.5; offset += cellMm) {
      out.add(Math.round(pos + offset));
    }
    pos += span;
    out.add(Math.round(pos));
  }
  return Array.from(out).sort((a, b) => a - b);
}

export const GRILYATO_3D_WHEEL_ZOOM_MIN = 0.45;
export const GRILYATO_3D_WHEEL_ZOOM_MAX = 1.9;

// Fit the bounding cylinder once for every azimuth. A level camera keeps verticals parallel.
export function exteriorCamera(poly: RoomPoint[], L: number, W: number, slabY: number, yaw: number): Cam {
  const x = L / 2, z = W / 2;
  let radius = 0;
  for (const p of poly) radius = Math.max(radius, Math.hypot(p.x - x, p.y - z));
  const halfAngle = Math.atan2(VIEW_W * 0.43, FOCAL_OUTSIDE_1X);
  const distance = Math.max(radius + 0.9, radius / Math.sin(halfAngle),
    radius + (slabY + 0.04) * FOCAL_OUTSIDE_1X / (VIEW_H * 0.84));
  const angle = (yaw - 126) * Math.PI / 180;
  return makeCam([x + Math.cos(angle) * distance, (slabY - 0.04) / 2,
    z + Math.sin(angle) * distance], yaw + 54, 0);
}

export function buildScene(
  input: CalcInput,
  plan: GrilyatoPlanLayout,
  yaw: number,
  pitch: number,
  viewMode: Grilyato3DViewMode = "corner",
  zoom: Grilyato3DZoom = "1x",
  style: SceneStyleOptions = {},
  anim?: GrilyatoBuildAnimState | null,
  walkCamera?: { position: RoomPoint; yaw: number; pitch: number } | null,
): Scene {
  const poly = getRoomPolygon(input, plan);
  const L = Math.min(200, Math.max(0.3, plan.lengthMm / 1000));
  const W = Math.min(200, Math.max(0.3, plan.widthMm / 1000));
  const H = ROOM_HEIGHT_M;
  const camY = H / 2;
  const plenumM = Math.min(2.5, Math.max(0.12, input.hangerLen / 1000));
  const slabY = H + plenumM;
  const ceilTopY = H;
  const ceilBotY = H - GRILYATO_BAR_HEIGHT_M;
  const halfBarW = GRILYATO_BAR_WIDTH_M * 0.5;

  const pal = CEILING_PALETTE[input.colorId] ?? CEILING_PALETTE.black;
  const wallHex = getGrilyatoWallColor(style.wallColorId ?? DEFAULT_GRILYATO_WALL_COLOR).hex;
  const wallType: GrilyatoWallType = style.wallType ?? DEFAULT_GRILYATO_WALL_TYPE;
  const floorType: GrilyatoFloorType = style.floorType ?? DEFAULT_GRILYATO_FLOOR_TYPE;
  const floorHex = getGrilyatoFloorColor(style.floorColorId ?? DEFAULT_GRILYATO_FLOOR_COLOR).hex;

  const isCustom = Boolean(plan.polygonMm && plan.polygonMm.length >= 3);
  const focalBase = viewMode === "outside" ? FOCAL_OUTSIDE_1X : FOCAL_INSIDE_1X;
  /** Масштаб колесом мыши ограничен: не слишком крупно и не слишком мелко (0.45x..1.9x от базового фокуса). */
  const K = clamp(focalBase * zoomFocalFactor(zoom) * (style.wheelZoom ?? 1), focalBase * GRILYATO_3D_WHEEL_ZOOM_MIN, focalBase * GRILYATO_3D_WHEEL_ZOOM_MAX);
  const vHalf = Math.atan2(VIEW_H / 2, K);

  // 1. Положение и ориентация камеры
  let camPos: V3;
  let cam: Cam;

  if (walkCamera) {
    camPos = [walkCamera.position.x, camY, walkCamera.position.y];
    cam = makeCam(camPos, walkCamera.yaw, (walkCamera.pitch * 180) / Math.PI);
  } else if (viewMode === "center") {
    const centerPt = isCustom ? findInteriorCenter(poly) : { x: L / 2, y: W / 2 };
    camPos = [centerPt.x, camY, centerPt.y];
    const yaw0 = (Math.atan2(W - centerPt.y, L - centerPt.x) * 180) / Math.PI;
    const dHalf = Math.max(0.35, Math.hypot(L / 2, W / 2));
    const eCeil = Math.atan2(ceilTopY - camY, dHalf);
    const eFloor = Math.atan2(-camY, dHalf);
    let pitch0 = clamp(eCeil * 0.55 + 0.14, 0.12, 0.78);
    if (eCeil - eFloor < vHalf * 1.9) {
      pitch0 = clamp(pitch0, eCeil - vHalf + 0.05, eFloor + vHalf - 0.03);
    }
    const finalPitchDeg = (clamp(pitch0 + pitch, -0.88, 1.32) * 180) / Math.PI;
    cam = makeCam(camPos, yaw0 + yaw, finalPitchDeg);
  } else if (viewMode === "outside") {
    cam = exteriorCamera(poly, L, W, slabY, yaw);
    camPos = cam.pos;
  } else {
    let cornerPos: RoomPoint;
    let targetPt: RoomPoint;
    if (isCustom) {
      const found = findInteriorCornerCamera(poly);
      cornerPos = found.pos;
      targetPt = found.target;
    } else {
      const inset = Math.min(0.32, L * 0.12, W * 0.12);
      cornerPos = { x: inset, y: inset };
      targetPt = { x: L, y: W };
    }
    camPos = [cornerPos.x, camY, cornerPos.y];
    const yaw0 = (Math.atan2(targetPt.y - cornerPos.y, targetPt.x - cornerPos.x) * 180) / Math.PI;
    const dFar = Math.max(0.35, Math.hypot(targetPt.x - cornerPos.x, targetPt.y - cornerPos.y));
    const dCenter = Math.max(0.25, dFar * 0.52);
    const aimCeil = Math.atan2(ceilTopY - camY, dCenter);
    const lo = Math.atan2(ceilTopY - camY, dFar) - vHalf + 0.04;
    const hi = Math.atan2(-camY, dFar) + vHalf - 0.04;
    let pitch0 = lo <= hi ? clamp(aimCeil * 0.72, lo, hi) : Math.max(lo, aimCeil * 0.85);
    pitch0 = clamp(pitch0, 0.08, 1.05);
    const finalPitchDeg = (clamp(pitch0 + pitch, -0.68, 1.26) * 180) / Math.PI;
    cam = makeCam(camPos, yaw0 + yaw, finalPitchDeg);
  }

  const cam2: RoomPoint = { x: camPos[0], y: camPos[2] };

  // 2. Определяем область видимости (внутри — точный 2D visibility polygon, снаружи — без передних стен)
  // WebGL resolves occlusion with its depth buffer. Trimming walls to the
  // SVG visibility polygon can leave gaps beside a concave corner.
  const useInteriorVis = !style.webgl && viewMode !== "outside" && !isConvexPolygon(poly);
  const vis2D = useInteriorVis ? computeVisibilityFromPoint(cam2, poly) : null;
  const clipPoly = vis2D ? vis2D.polygon : poly;
  const needClip = isCustom || Boolean(vis2D);

  let visibleWalls: VisibleWallSpan[] = [];
  const openRimWalls: [RoomPoint, RoomPoint][] = [];
  let hiddenWallCount = 0;

  if (vis2D) {
    visibleWalls = vis2D.walls;
    hiddenWallCount = Math.max(0, poly.length - new Set(vis2D.walls.map((w) => w.wallIdx)).size);
  } else {
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const nrm = outwardEdgeNormal(poly, i);
      const mx = (a.x + b.x) * 0.5;
      const mz = (a.y + b.y) * 0.5;
      const facing = nrm.x * (camPos[0] - mx) + nrm.y * (camPos[2] - mz);
      if (viewMode === "outside" && facing > 0.002) {
        // Передняя стена перекрывает обзор потолка — полностью скрываем её
        hiddenWallCount++;
        openRimWalls.push([a, b]);
      } else {
        visibleWalls.push({
          wallIdx: i,
          a,
          b,
          nx: nrm.x,
          ny: nrm.y,
          cornerA: true,
          cornerB: true,
        });
      }
    }
  }

  const floorTris: RoomPoint[][] = vis2D
    ? vis2D.triangles.map(([a, b, c]) => [a, b, c])
    : triangulatePolygon(poly).map(([a, b, c]) => [a, b, c]);

  // 3. Покрытие и швы пола
  const { patches: floorPatches, seams: floorSeams } = style.webgl ? { patches: [], seams: [] } : buildFloorCovering(
    floorType,
    floorHex,
    L,
    W,
    clipPoly,
    needClip,
  );

  const isAnimating = Boolean(anim && (anim.isFiltered || anim.activeStage !== "done"));
  const angleProgress = isAnimating ? clamp(anim!.angleProgress, 0, 1) : 1;

  // Предрасчёт интервалов периметра по стенам для анимации пристенного угла PL19×24
  const wallPerimRanges: [number, number][] = [];
  let totalPerimM = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const el = Math.hypot(b.x - a.x, b.y - a.y);
    wallPerimRanges.push([totalPerimM, totalPerimM + el]);
    totalPerimM += el;
  }

  // В режиме «Снаружи» при анимации открытый торец появляется только когда собраны угол и блоки 600×600
  if (isAnimating && (anim!.angleProgress < 0.85 || Math.min(anim!.momProgress, anim!.dadProgress) < 0.85)) {
    openRimWalls.length = 0;
  }

  // 4. Светильники 600×600 (в метрах)
  const lightRectsM = (plan.lights ?? []).map((lt) => ({
    key: lt.key,
    x1: lt.xMm / 1000,
    z1: lt.yMm / 1000,
    x2: (lt.xMm + lt.wMm) / 1000,
    z2: (lt.yMm + lt.hMm) / 1000,
  }));

  const lights2D: LightQuad2D[] = [];
  const visibleLightProgress: number[] = [];
  const lightsProg = isAnimating ? anim!.lightsProgress : 1;
  /* Фрагменты ячейки светильника, обрезанные по видимому контуру помещения (как в Armstrong3D). */
  const clipCell = (x0: number, z0: number, x1: number, z1: number): RoomPoint[][] => {
    const rect: RoomPoint[] = [
      { x: x0, y: z0 },
      { x: x1, y: z0 },
      { x: x1, y: z1 },
      { x: x0, y: z1 },
    ];
    if (!needClip) return [rect];
    if (isConvexPolygon(clipPoly)) {
      let cur = rect;
      for (let i = 0; i < clipPoly.length; i++) {
        const a = clipPoly[i];
        const nrm = outwardEdgeNormal(clipPoly, i);
        cur = clipConvexHalfPlane(cur, a, { x: -nrm.x, y: -nrm.y });
        if (cur.length < 3) break;
      }
      return cur.length >= 3 ? [cur] : [];
    }
    return clipCellToTris(x0, z0, x1, z1, floorTris);
  };
  for (let idx = 0; idx < lightRectsM.length; idx++) {
    const lr = lightRectsM[idx];
    const u = isAnimating ? staggerItemProgress(lightsProg, idx, lightRectsM.length, 0.55) : 1;
    visibleLightProgress.push(u);
    if (u <= 0.01) continue;
    if (vis2D) {
      const cx = (lr.x1 + lr.x2) * 0.5;
      const cz = (lr.z1 + lr.z2) * 0.5;
      const anyVis =
        pointInPolygon(cx, cz, clipPoly) ||
        pointInPolygon(lr.x1 + 0.02, lr.z1 + 0.02, clipPoly) ||
        pointInPolygon(lr.x2 - 0.02, lr.z1 + 0.02, clipPoly) ||
        pointInPolygon(lr.x2 - 0.02, lr.z2 - 0.02, clipPoly) ||
        pointInPolygon(lr.x1 + 0.02, lr.z2 - 0.02, clipPoly);
      if (!anyVis) continue;
    }
    // Сначала опускаются 4 подвеса (u 0..0.35), затем корпус светильника поднимается на место (u 0.2..1)
    const bodyU = clamp((u - 0.2) / 0.8, 0, 1);
    if (bodyU <= 0.01) continue;
    const yLift = isAnimating ? -(1 - easeOutCubic(bodyU)) * 0.22 : 0;
    // Plan edges run along rail centres. Leave 1 mm clear of each inner face.
    const inset = halfBarW + 0.001;
    const x0 = lr.x1 + inset, x1 = lr.x2 - inset;
    const z0 = lr.z1 + inset, z1 = lr.z2 - inset;
    if (Math.min(x1 - x0, z1 - z0) <= 2 * LUMINAIRE_INSET_M) continue;
    const body = clipCell(x0, z0, x1, z1);
    const diffusers = clipCell(
      x0 + LUMINAIRE_INSET_M, z0 + LUMINAIRE_INSET_M,
      x1 - LUMINAIRE_INSET_M, z1 - LUMINAIRE_INSET_M,
    );
    if (body.length === 0 && diffusers.length === 0) continue;
    lights2D.push({
      cell: lr.key,
      rect: { x0, z0, x1, z1 },
      ax: (x0 + x1) / 2,
      az: (z0 + z1) / 2,
      ar: Math.hypot(x1 - x0, z1 - z0) / 2,
      body,
      diffusers,
      y: ceilBotY + yLift,
    });
  }

  // 5. Подвесы и бары (статический режим или поэтапная сборка)
  const hangers: HangerSeg2D[] = [];
  /** Соединители стыков несущих 2,4 м — свой этап построения. */
  const spliceMarks: { x: number; y: number; lift: number }[] = [];
  const bars: Bar2D[] = [];
  /* Точные рёбра по каждому модулю согласно «Размеру ячейки»: границы 600×600 всегда,
     внутри — 11 / 7 / 5 рёбер с шагом 50 / 75 / 100 мм. */
  const ribXs = buildCeilingRibPositions(plan.axisX, plan.cellMm);
  const ribZs = buildCeilingRibPositions(plan.axisY, plan.cellMm);
  const modSetX = new Set(plan.colBreaksMm);
  const modSetZ = new Set(plan.rowBreaksMm);
  /* Предел числа решёточных линий для отрисовки. Важно: лимит общий для ОБЕИХ осей,
     поэтому сетка всегда остаётся двумерной (и продольные, и поперечные рейки),
     а не превращается в «односторонние» полосы. Границы модулей 600×600 сохраняются всегда. */
  const maxBarsPerAxis = viewMode === "outside" ? 320 : 380;
  const ribStride = Math.max(
    1,
    Math.ceil(Math.max(ribXs.length, ribZs.length) / maxBarsPerAxis),
  );
  /* Внутренние рёбра прореживаем одинаково по обеим осям. Дополнительно гарантируем,
     что в КАЖДОМ блоке 600×600 остаётся хотя бы одно внутреннее ребро каждого направления,
     иначе при ячейке 50×50 блоки выглядели бы «односторонними» (только рамка или только
     линии одного направления). При обычных помещениях до ~19 м шаг = 1 — видны ВСЕ рёбра. */
  const buildKeptRibs = (ribs: number[], modSet: Set<number>): Set<number> => {
    const kept = new Set<number>();
    let justAfterBoundary = false;
    for (let i = 0; i < ribs.length; i++) {
      const mm = ribs[i];
      if (modSet.has(mm)) {
        kept.add(mm);
        justAfterBoundary = true;
        continue;
      }
      const isFirstInner = justAfterBoundary;
      justAfterBoundary = false;
      if (i % ribStride === 0 || isFirstInner) kept.add(mm);
    }
    return kept;
  };
  const keptX = buildKeptRibs(ribXs, modSetX);
  const keptZ = buildKeptRibs(ribZs, modSetZ);
  const keepX = (mm: number) => keptX.has(mm);
  const keepZ = (mm: number) => keptZ.has(mm);
  const horizontal = plan.options.railDirection === "length";

  /* Отсечение линии по контуру помещения. Для линий, лежащих ровно на границе
     (стены построенного помещения), обычный clip возвращает пусто — сдвигаем луч
     на половину толщины рейки внутрь, чтобы рамка 600×600 у стены не пропадала. */
  const clipAxisLine = (axis: "x" | "z", pos: number): [number, number][] => {
    const base = axis === "z"
      ? clipVerticalLineToPolygon(pos, clipPoly)
      : clipHorizontalLineToPolygon(pos, clipPoly);
    if (base.length > 0 || !needClip) return base;
    const eps = halfBarW * 0.9;
    const nudged = axis === "z"
      ? [...clipVerticalLineToPolygon(pos + eps, clipPoly), ...clipVerticalLineToPolygon(pos - eps, clipPoly)]
      : [...clipHorizontalLineToPolygon(pos + eps, clipPoly), ...clipHorizontalLineToPolygon(pos - eps, clipPoly)];
    return mergeIntervals(nudged);
  };

  const pushClippedBar = (
    axis: "x" | "z",
    pos: number,
    start: number,
    end: number,
    yBot?: number,
    yTop?: number,
    profileKind?: Bar2D["profileKind"],
  ) => {
    const a0 = Math.min(start, end);
    const a1 = Math.max(start, end);
    if (a1 - a0 <= 0.005) return;
    const segs = needClip ? clipAxisLine(axis, pos) : ([[0, axis === "z" ? W : L]] as [number, number][]);
    for (const [c0, c1] of segs) {
      let s0 = Math.max(a0, c0);
      let s1 = Math.min(a1, c1);
      // The 19 mm horizontal leg of the perimeter angle is the bearing shelf.
      // Settle all lattice rails on its inner edge with a 10 mm tolerance clearance.
      if (profileKind && viewMode !== "outside") {
        for (const endpoint of [s0, s1]) {
          const point = axis === "z" ? {x:pos,y:endpoint} : {x:endpoint,y:pos};
          for (let edgeIdx=0;edgeIdx<poly.length;edgeIdx++) {
            const a=poly[edgeIdx],b=poly[(edgeIdx+1)%poly.length];
            const edgeDx=b.x-a.x,edgeDy=b.y-a.y;
            const edgeLen=Math.hypot(edgeDx,edgeDy)||1;
            const normal=outwardEdgeNormal(poly,edgeIdx);
            const t=((point.x-a.x)*edgeDx+(point.y-a.y)*edgeDy)/(edgeLen*edgeLen);
            const distance=Math.abs((point.x-a.x)*normal.x+(point.y-a.y)*normal.y);
            if(t < -1e-5 || t > 1.00001 || distance > GRILYATO_BAR_WIDTH_M*0.75) continue;
            const inwardNormal=axis === "z" ? normal.x : normal.y;
            if(Math.abs(inwardNormal)<0.5) continue;
            const delta=ANGLE_WIDTH_M/Math.abs(inwardNormal)+GRILYATO_BAR_WIDTH_M*0.5;
            if(endpoint===s0) s0 += delta;
            else s1 -= delta;
            break;
          }
        }
      }
      if (s1 - s0 > 0.005) bars.push({ axis, pos, start: s0, end: s1, yBot, yTop, profileKind });
    }
  };

  if (!isAnimating) {
    // Обычный режим: весь собранный потолок целиком
    const hangStride = Math.max(1, Math.ceil(plan.hangers.length / 260));
    for (let i = 0; i < plan.hangers.length; i += hangStride) {
      const h = plan.hangers[i];
      const pt = { x: h.xMm / 1000, y: h.yMm / 1000 };
      if (vis2D && !pointInPolygon(pt.x, pt.y, clipPoly)) continue;
      hangers.push(pt);
    }
    const lightHangStride = Math.max(1, Math.ceil((lightRectsM.length * 4) / 160));
    let lhIdx = 0;
    for (const lr of lightRectsM) {
      const offs: RoomPoint[] = [
        { x: lr.x1 + 0.045, y: lr.z1 + 0.045 },
        { x: lr.x2 - 0.045, y: lr.z1 + 0.045 },
        { x: lr.x2 - 0.045, y: lr.z2 - 0.045 },
        { x: lr.x1 + 0.045, y: lr.z2 - 0.045 },
      ];
      for (const pt of offs) {
        if (lhIdx++ % lightHangStride !== 0) continue;
        if (vis2D && !pointInPolygon(pt.x, pt.y, clipPoly)) continue;
        hangers.push(pt);
      }
    }

    for (const xMm of ribXs) {
      if (!keepX(xMm)) continue;
      const x = xMm / 1000;
      let intervals = needClip ? clipAxisLine("z", x) : ([[0, W]] as [number, number][]);
      if (lightRectsM.length > 0 && intervals.length > 0) {
        const cuts: [number, number][] = [];
        for (const lr of lightRectsM) {
          if (x > lr.x1 + 0.008 && x < lr.x2 - 0.008) {
            cuts.push([lr.z1 + halfBarW, lr.z2 - halfBarW]);
          }
        }
        intervals = subtractIntervals(intervals, cuts);
      }
      for (const [z1, z2] of intervals) {
        if (z2 - z1 > 0.005) bars.push({ axis: "z", pos: x, start: z1, end: z2, profileKind: "mom" });
      }
    }
    for (const zMm of ribZs) {
      if (!keepZ(zMm)) continue;
      const z = zMm / 1000;
      let intervals = needClip ? clipAxisLine("x", z) : ([[0, L]] as [number, number][]);
      if (lightRectsM.length > 0 && intervals.length > 0) {
        const cuts: [number, number][] = [];
        for (const lr of lightRectsM) {
          if (z > lr.z1 + 0.008 && z < lr.z2 - 0.008) {
            cuts.push([lr.x1 + halfBarW, lr.x2 - halfBarW]);
          }
        }
        intervals = subtractIntervals(intervals, cuts);
      }
      for (const [x1, x2] of intervals) {
        if (x2 - x1 > 0.005) bars.push({ axis: "x", pos: z, start: x1, end: x2, profileKind: "dad" });
      }
    }
  } else {
    // ПОЭТАПНАЯ СБОРКА
    const hangersProg = anim!.hangersProgress;
    const g24Prog = anim!.g24Progress;
    const g12Prog = anim!.g12Progress;
    const g06Prog = anim!.g06Progress;
    const momProg = anim!.momProgress;
    const dadProg = anim!.dadProgress;

    // Этап «Подвес»: евро-подвесы опускаются сверху вниз (свой отдельный этап построения)
    if (hangersProg > 0 && plan.hangers.length > 0) {
      const hangStride = Math.max(1, Math.ceil(plan.hangers.length / 260));
      const hangCount = Math.ceil(plan.hangers.length / hangStride);
      for (let i = 0; i < plan.hangers.length; i += hangStride) {
        const h = plan.hangers[i];
        const u = staggerItemProgress(hangersProg, i / hangStride, hangCount, 0.6);
        if (u <= 0.01) continue;
        const dropU = easeOutCubic(clamp(u / 0.55, 0, 1));
        const x = h.xMm / 1000;
        const y = h.yMm / 1000;
        if (vis2D && !pointInPolygon(x, y, clipPoly)) continue;
        hangers.push({ x, y, yBot: slabY - (slabY - ceilTopY) * dropU });
      }
    }

    // Этап «2.4»: несущие направляющие 2,4 м по линиям
    if (g24Prog > 0) {
      const lineKeys = Array.from(
        new Set(plan.g24Segments.map((s) => (horizontal ? s.y1Mm : s.x1Mm))),
      ).sort((a, b) => a - b);
      const lineRank = new Map(lineKeys.map((k, idx) => [k, idx] as const));
      const nLines = Math.max(1, lineKeys.length);

      // Сегменты несущих 2,4 м (устанавливаются вдоль каждой линии)
      const segsByLine = new Map<number, typeof plan.g24Segments>();
      for (const s of plan.g24Segments) {
        const key = horizontal ? s.y1Mm : s.x1Mm;
        const arr = segsByLine.get(key) ?? [];
        arr.push(s);
        segsByLine.set(key, arr);
      }
      for (const [key, segs] of segsByLine.entries()) {
        segs.sort((u, v) => (horizontal ? u.x1Mm - v.x1Mm : u.y1Mm - v.y1Mm));
        const lIdx = lineRank.get(key) ?? 0;
        const railLineU = staggerItemProgress(g24Prog, lIdx, nLines, 0.55);
        if (railLineU <= 0.01) continue;
        for (let si = 0; si < segs.length; si++) {
          const su = easeOutCubic(staggerItemProgress(railLineU, si, segs.length, 0.35));
          if (su <= 0.01) continue;
          const s = segs[si];
          const axis: "x" | "z" = horizontal ? "x" : "z";
          const pos = (horizontal ? s.y1Mm : s.x1Mm) / 1000;
          const a0 = (horizontal ? s.x1Mm : s.y1Mm) / 1000;
          const a1 = (horizontal ? s.x2Mm : s.y2Mm) / 1000;
          pushClippedBar(axis, pos, a0, a0 + (a1 - a0) * su, undefined, undefined, "carrier");
        }
      }
    }

    // Этап 3: Направляющие 1,2 м (только для ячейки 100×100, при наличии)
    if (plan.is100 && plan.g12Segments.length > 0 && g12Prog > 0) {
      const segs = [...plan.g12Segments].sort((u, v) =>
        horizontal ? u.x1Mm - v.x1Mm || u.y1Mm - v.y1Mm : u.y1Mm - v.y1Mm || u.x1Mm - v.x1Mm,
      );
      for (let i = 0; i < segs.length; i++) {
        const su = easeOutCubic(staggerItemProgress(g12Prog, i, segs.length, 0.68));
        if (su <= 0.01) continue;
        const s = segs[i];
        const axis: "x" | "z" = horizontal ? "z" : "x";
        const pos = (horizontal ? s.x1Mm : s.y1Mm) / 1000;
        const a0 = (horizontal ? s.y1Mm : s.x1Mm) / 1000;
        const a1 = (horizontal ? s.y2Mm : s.x2Mm) / 1000;
        const dy = -(1 - su) * 0.12;
        pushClippedBar(axis, pos, a0, a0 + (a1 - a0) * su, ceilBotY + dy, ceilTopY + dy, "carrier");
      }
    }

    // Этап 4: Направляющие 0,6 м
    if (plan.g06Segments.length > 0 && g06Prog > 0) {
      const segs = [...plan.g06Segments].sort((u, v) =>
        u.x1Mm - v.x1Mm || u.y1Mm - v.y1Mm,
      );
      for (let i = 0; i < segs.length; i++) {
        const su = easeOutCubic(staggerItemProgress(g06Prog, i, segs.length, 0.72));
        if (su <= 0.01) continue;
        const s = segs[i];
        const isVert = Math.abs(s.x2Mm - s.x1Mm) < Math.abs(s.y2Mm - s.y1Mm);
        const axis: "x" | "z" = isVert ? "z" : "x";
        const pos = (isVert ? s.x1Mm : s.y1Mm) / 1000;
        const a0 = (isVert ? s.y1Mm : s.x1Mm) / 1000;
        const a1 = (isVert ? s.y2Mm : s.x2Mm) / 1000;
        const dy = -(1 - su) * 0.12;
        pushClippedBar(axis, pos, a0, a0 + (a1 - a0) * su, ceilBotY + dy, ceilTopY + dy, "carrier");
      }
    }

    // 4 угловых подвеса для каждого светильника (появляются на этапе 5 при установке светильника)
    if (lightsProg > 0 && lightRectsM.length > 0) {
      const lightHangStride = Math.max(1, Math.ceil((lightRectsM.length * 4) / 160));
      let lhIdx = 0;
      for (let idx = 0; idx < lightRectsM.length; idx++) {
        const lr = lightRectsM[idx];
        const u = visibleLightProgress[idx];
        if (u <= 0.01) continue;
        const dropU = easeOutCubic(clamp(u / 0.42, 0, 1));
        const offs: RoomPoint[] = [
          { x: lr.x1 + 0.045, y: lr.z1 + 0.045 },
          { x: lr.x2 - 0.045, y: lr.z1 + 0.045 },
          { x: lr.x2 - 0.045, y: lr.z2 - 0.045 },
          { x: lr.x1 + 0.045, y: lr.z2 - 0.045 },
        ];
        for (const pt of offs) {
          if (lhIdx++ % lightHangStride !== 0) continue;
          if (vis2D && !pointInPolygon(pt.x, pt.y, clipPoly)) continue;
          hangers.push({ ...pt, yBot: slabY - (slabY - ceilTopY) * dropU });
        }
      }
    }

    // Этапы «Мама» и «Папа»: блоки 600×600 собираются из профилей «мама» (вдоль помещения)
    // и «папа» (поперёк). Каждый этап анимируется отдельно своими кнопками построения.
    if (momProg > 0 || dadProg > 0) {
      const lightKeySet = new Set(lightRectsM.map((lr) => lr.key));
      if (!plan.renderSimplified && plan.colSpansMm.length > 0 && plan.rowSpansMm.length > 0) {
        const nCols = plan.colSpansMm.length;
        const nRows = plan.rowSpansMm.length;
        const activeModules: { col: number; row: number }[] = [];
        for (let r = 0; r < nRows; r++) {
          const zMid = (plan.rowBreaksMm[r] + plan.rowBreaksMm[r + 1]) * 0.0005;
          for (let c = 0; c < nCols; c++) {
            const key = `${c}:${r}`;
            if (lightKeySet.has(key)) continue;
            if (isCustom) {
              const x0 = plan.colBreaksMm[c] / 1000;
              const x1 = plan.colBreaksMm[c + 1] / 1000;
              const z0 = plan.rowBreaksMm[r] / 1000;
              const z1 = plan.rowBreaksMm[r + 1] / 1000;
              const xMid = (x0 + x1) * 0.5;
              const inside =
                pointInPolygon(xMid, zMid, poly) ||
                pointInPolygon(x0 + 0.05, z0 + 0.05, poly) ||
                pointInPolygon(x1 - 0.05, z0 + 0.05, poly) ||
                pointInPolygon(x1 - 0.05, z1 - 0.05, poly) ||
                pointInPolygon(x0 + 0.05, z1 - 0.05, poly);
              if (!inside) continue;
            }
            activeModules.push({ col: c, row: r });
          }
        }

        const settledX = new Map<number, [number, number][]>();
        const settledZ = new Map<number, [number, number][]>();

        // Внутренние рёбра каждого модуля (без границ 600×600 — они рисуются отдельно).
        const xInnerLines = ribXs.filter((xMm) => !modSetX.has(xMm) && keepX(xMm));
        const zInnerLines = ribZs.filter((zMm) => !modSetZ.has(zMm) && keepZ(zMm));

        // Index ribs once per row/column instead of scanning the entire room for every module.
        const groupRibs = (ribs: number[], breaks: readonly number[]) => {
          const groups: number[][] = [];
          let j = 0;
          for (let i = 1; i < breaks.length; i++) {
            const group: number[] = [];
            while (j < ribs.length && ribs[j] < breaks[i]) {
              if (ribs[j] > breaks[i-1]) group.push(ribs[j]);
              j++;
            }
            groups.push(group);
          }
          return groups;
        };
        const columns = groupRibs(xInnerLines, plan.colBreaksMm);
        const rows = groupRibs(zInnerLines, plan.rowBreaksMm);
        const overlap = activeModules.length > 40 ? 0.82 : 0.65;
        for (let mIdx = 0; mIdx < activeModules.length; mIdx++) {
          const { col, row } = activeModules[mIdx];
          // Профили «мама» и «папа» ставятся в своей очереди — независимо друг от друга.
          const momU = staggerItemProgress(momProg, mIdx, activeModules.length, overlap);
          const dadU = staggerItemProgress(dadProg, mIdx, activeModules.length, overlap);
          if (momU <= 0.01 && dadU <= 0.01) continue;

          const x0 = plan.colBreaksMm[col] / 1000;
          const x1 = plan.colBreaksMm[col + 1] / 1000;
          const z0 = plan.rowBreaksMm[row] / 1000;
          const z1 = plan.rowBreaksMm[row + 1] / 1000;

          // Профили «мама» — рейки вдоль одного направления внутри модулей 600×600
          if (momU > 0.01) {
            if (momU >= 0.999) {
              for (const xMm of columns[col]) {
                if (xMm > plan.colBreaksMm[col] && xMm < plan.colBreaksMm[col + 1]) {
                  const arr = settledX.get(xMm) ?? [];
                  arr.push([z0, z1]);
                  settledX.set(xMm, arr);
                }
              }
            } else {
              const dy = -(1 - easeOutCubic(momU)) * 0.24;
              const yb = ceilBotY + dy;
              const yt = ceilTopY + dy;
              for (const xMm of columns[col]) {
                if (xMm > plan.colBreaksMm[col] && xMm < plan.colBreaksMm[col + 1]) {
                  pushClippedBar("z", xMm / 1000, z0, z1, yb, yt, "mom");
                }
              }
            }
          }

          // Профили «папа» — перпендикулярные рейки внутри модулей 600×600
          if (dadU > 0.01) {
            if (dadU >= 0.999) {
              for (const zMm of rows[row]) {
                if (zMm > plan.rowBreaksMm[row] && zMm < plan.rowBreaksMm[row + 1]) {
                  const arr = settledZ.get(zMm) ?? [];
                  arr.push([x0, x1]);
                  settledZ.set(zMm, arr);
                }
              }
            } else {
              const dy = -(1 - easeOutCubic(dadU)) * 0.24;
              const yb = ceilBotY + dy;
              const yt = ceilTopY + dy;
              for (const zMm of rows[row]) {
                if (zMm > plan.rowBreaksMm[row] && zMm < plan.rowBreaksMm[row + 1]) {
                  pushClippedBar("x", zMm / 1000, x0, x1, yb, yt, "dad");
                }
              }
            }
          }
        }

        // Установленные кассеты объединяются в длинные рейки по каждой линии (для 60 fps)
        for (const [xMm, raw] of settledX.entries()) {
          const x = xMm / 1000;
          for (const [z0, z1] of mergeIntervals(raw)) pushClippedBar("z", x, z0, z1, undefined, undefined, "mom");
        }
        for (const [zMm, raw] of settledZ.entries()) {
          const z = zMm / 1000;
          for (const [x0, x1] of mergeIntervals(raw)) pushClippedBar("x", z, x0, x1, undefined, undefined, "dad");
        }

        // Пограничные линии модулей дорисовываются только при полной сборке (не при показе одной «Мамы»/«Папы»)
        if (!anim!.isFiltered && momProg >= 0.999) {
          for (const xMm of ribXs) {
            if (!modSetX.has(xMm)) continue;
            const x = xMm / 1000;
            let intervals = needClip ? clipAxisLine("z", x) : ([[0, W]] as [number, number][]);
            if (lightRectsM.length > 0 && intervals.length > 0) {
              const cuts: [number, number][] = [];
              for (const lr of lightRectsM) {
                if (x > lr.x1 + 0.008 && x < lr.x2 - 0.008) cuts.push([lr.z1 + halfBarW, lr.z2 - halfBarW]);
              }
              intervals = subtractIntervals(intervals, cuts);
            }
            for (const [z1, z2] of intervals) {
              if (z2 - z1 > 0.005) bars.push({ axis: "z", pos: x, start: z1, end: z2, profileKind: "mom" });
            }
          }
        }
        if (!anim!.isFiltered && dadProg >= 0.999) {
          for (const zMm of ribZs) {
            if (!modSetZ.has(zMm)) continue;
            const z = zMm / 1000;
            let intervals = needClip ? clipAxisLine("x", z) : ([[0, L]] as [number, number][]);
            if (lightRectsM.length > 0 && intervals.length > 0) {
              const cuts: [number, number][] = [];
              for (const lr of lightRectsM) {
                if (z > lr.z1 + 0.008 && z < lr.z2 - 0.008) cuts.push([lr.x1 + halfBarW, lr.x2 - halfBarW]);
              }
              intervals = subtractIntervals(intervals, cuts);
            }
            for (const [x1, x2] of intervals) {
              if (x2 - x1 > 0.005) bars.push({ axis: "x", pos: z, start: x1, end: x2, profileKind: "dad" });
            }
          }
        }
      } else {
        // Fallback для сверхбольших залов (> 80 модулей): «мама», затем «папа»
        if (momProg > 0) {
          for (const xMm of ribXs) {
            if (!keepX(xMm) || (anim!.isFiltered && modSetX.has(xMm))) continue;
            const x = xMm / 1000;
            pushClippedBar("z", x, 0, W * easeOutCubic(momProg), undefined, undefined, "mom");
          }
        }
        if (dadProg > 0) {
          for (const zMm of ribZs) {
            if (!keepZ(zMm) || (anim!.isFiltered && modSetZ.has(zMm))) continue;
            const z = zMm / 1000;
            pushClippedBar("x", z, 0, L * easeOutCubic(dadProg), undefined, undefined, "dad");
          }
        }
      }
    }
  }

  // 7. Хелперы добавления отсечённых примитивов в общий список painter's order
  const items: ScenePrimitive[] = [];
  const polys: Extract<ScenePrimitive, { kind: "poly" }>[] = [];
  const lines: Extract<ScenePrimitive, { kind: "line" }>[] = [];

  const emitPoly = (
    pts: V3[],
    fill: string,
    opts?: {
      stroke?: string;
      strokeWidth?: number;
      webglFallbackOnly?: boolean;
      tag?: Extract<ScenePrimitive, { kind: "poly" }>["tag"];
    },
  ) => {
    const clipped = clipPolyNear(pts.map((q) => toCam(q, cam)));
    if (clipped.length < 3) return;
    const item: Extract<ScenePrimitive, { kind: "poly" }> = {
      kind: "poly",
      cam: clipped,
      fill,
      stroke: opts?.stroke ?? fill,
      strokeWidth: opts?.strokeWidth ?? 0.65,
      webglFallbackOnly: opts?.webglFallbackOnly,
      tag: opts?.tag,
    };
    items.push(item);
    polys.push(item);
  };

  const emitLine = (
    a: V3,
    b: V3,
    color: string,
    wM: number,
    opts?: {
      minPx?: number;
      maxPx?: number;
      webglFallbackOnly?: boolean;
      tag?: Extract<ScenePrimitive, { kind: "line" }>["tag"];
    },
  ) => {
    if (style.webgl && opts?.tag === "wallEdge") return;
    const seg = clipSegNear(toCam(a, cam), toCam(b, cam));
    if (!seg) return;
    const avgZ = Math.max(NEAR, (seg[0][2] + seg[1][2]) / 2);
    const width = clamp((wM * K) / avgZ, opts?.minPx ?? 0.45, opts?.maxPx ?? 6);
    const item: Extract<ScenePrimitive, { kind: "line" }> = {
      kind: "line",
      a: seg[0],
      b: seg[1],
      color,
      width,
      webglFallbackOnly: opts?.webglFallbackOnly,
      tag: opts?.tag,
    };
    items.push(item);
    lines.push(item);
  };

  /** Несколько контуров одним примитивом: у светильника общий градиент и ореол — без швов. */
  const emitPath = (
    subs: RoomPoint[][],
    y: number,
    fill: string,
    opts?: {
      stroke?: string;
      strokeWidth?: number;
      pattern?: "light";
      glow?: boolean;
      grad?: { cx: number; cy: number; r: number };
      tag?: "light";
    },
  ) => {
    const clippedSubs: V3[][] = [];
    for (const sub of subs) {
      const clipped = clipPolyNear(sub.map((p) => toCam([p.x, y, p.y], cam)));
      if (clipped.length >= 3) clippedSubs.push(clipped);
    }
    if (clippedSubs.length === 0) return;
    items.push({
      kind: "path",
      subs: clippedSubs,
      fill,
      stroke: opts?.stroke,
      strokeWidth: opts?.strokeWidth,
      pattern: opts?.pattern,
      glow: opts?.glow,
      grad: opts?.grad,
      tag: opts?.tag,
    });
  };

  /* Отделка стен (кирпич / бетон / обои): масштаб рисунка зависит только от размеров помещения,
     поэтому при вращении камеры рисунок не меняется. */
  const wallFinishK = wallFinishScale(wallType, totalPerimM, ceilTopY);

  /** Слой рисунка отделки стены: много мелких контуров одним примитивом. Контуры, которые целиком
   *  ушли далеко за кадр, не рисуются — сцена остаётся лёгкой при вращении. */
  const emitWallFinish = (subs: V3[][], fill: string) => {
    const kept: V3[][] = [];
    for (const sub of subs) {
      const clipped = clipPolyNear(sub.map((q) => toCam(q, cam)));
      if (clipped.length < 3) continue;
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const q of clipped) {
        const px = VIEW_W / 2 + (K * q[0]) / q[2];
        const py = VIEW_H / 2 - (K * q[1]) / q[2];
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
      }
      /* Запас в целый кадр с каждой стороны: на широких экранах 3D-вид показывает поля за рамкой кадра. */
      if (maxX < -VIEW_W || minX > VIEW_W * 2 || maxY < -VIEW_H || minY > VIEW_H * 2) continue;
      kept.push(clipped);
    }
    if (kept.length === 0) return;
    items.push({ kind: "path", subs: kept, fill, tag: "wallFinish" });
  };

  /** Отрисовывает одну непрозрачную стену целиком (запотолочная часть + стена + уголок + её собственные рёбра). */
  const emitOpaqueWall = (w: VisibleWallSpan) => {
    const { a, b, nx, ny: nz } = w;
    const fill = shadeWallHex(wallHex, nx, nz);
    const edge = wallEdgeHex(fill);
    const plenumEdge = scaleHex(pal.plenumWall, 0.78);

    // Запотолочная стена (полностью непрозрачная)
    emitPoly(
      [
        [a.x, ceilTopY, a.y],
        [b.x, ceilTopY, b.y],
        [b.x, slabY, b.y],
        [a.x, slabY, a.y],
      ],
      pal.plenumWall,
      { stroke: pal.plenumWall, strokeWidth: 0.9, tag: "plenum" },
    );

    // Основная стена помещения (полностью непрозрачная, перекрывает всё позади без щелей)
    emitPoly(
      [
        [a.x, 0, a.y],
        [b.x, 0, b.y],
        [b.x, ceilTopY, b.y],
        [a.x, ceilTopY, a.y],
      ],
      fill,
      { stroke: fill, strokeWidth: 0.9, tag: "wall" },
    );

    // Отделка стены (кирпич / бетон / обои). Рисунок считается от начала всей стены, поэтому совпадает
    // на всех её видимых кусках; он лежит точно на стене и перекрывается всем, что нарисовано ближе.
    if (!style.webgl && wallType === "brick") {
      const wa = poly[w.wallIdx];
      const wb = poly[(w.wallIdx + 1) % poly.length];
      const wl = wa && wb ? Math.hypot(wb.x - wa.x, wb.y - wa.y) : 0;
      if (wl > 1e-6) {
        const dx = (wb.x - wa.x) / wl;
        const dz = (wb.y - wa.y) / wl;
        const sA = (a.x - wa.x) * dx + (a.y - wa.y) * dz;
        const sB = (b.x - wa.x) * dx + (b.y - wa.y) * dz;
        const layers = buildWallFinish(wallType, fill, Math.min(sA, sB), Math.max(sA, sB), ceilTopY, wallFinishK);
        for (const [index, layer] of layers.entries()) {
          const inset = 0.0006 + index * 0.0002;
          emitWallFinish(
            layer.polys.map((pl) => pl.map((q): V3 => [wa.x + dx * q.s - nx * inset, q.y, wa.y + dz * q.s - nz * inset])),
            layer.fill,
          );
        }
      }
    }

    emitFloorTrim(poly, w, floorHex, emitPoly, emitLine);

    // Пристенный угол 19×19 мм: вертикальная полка к стене, горизонтальная выступает внутрь.
    let angleA: RoomPoint | null = a;
    let angleB: RoomPoint | null = b;
    if (angleProgress < 0.9999 && totalPerimM > 0) {
      const [pStart, pEnd] = wallPerimRanges[w.wallIdx] ?? [0, 0];
      const pLen = Math.max(1e-5, pEnd - pStart);
      const curP = angleProgress * totalPerimM;
      const wallFrac = clamp((curP - pStart) / pLen, 0, 1);
      const uA = w.uA ?? 0;
      const uB = w.uB ?? 1;
      const uMin = Math.min(uA, uB);
      const uMax = Math.max(uA, uB);
      const lo = uMin;
      const hi = Math.min(uMax, wallFrac);
      if (hi - lo <= 1e-4) {
        angleA = null;
        angleB = null;
      } else if (hi < uMax - 1e-4) {
        const span = Math.max(1e-5, uMax - uMin);
        const t = (hi - uMin) / span;
        angleB = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      }
    }
    if (angleA && angleB) {
      const outerA = { x: angleA.x - w.nx * ANGLE_WIDTH_M, y: angleA.y - w.ny * ANGLE_WIDTH_M };
      const outerB = { x: angleB.x - w.nx * ANGLE_WIDTH_M, y: angleB.y - w.ny * ANGLE_WIDTH_M };
      // The grid rails sit on the angle shelf: its top is level with the rail underside.
      // The wall flange rises 19 mm from that bearing surface, giving the angle its true 19×19 section.
      const shelfY = ceilBotY;
      const wallTop = shelfY + ANGLE_HEIGHT_M;
      const angleFill = pal.angle;
      // Vertical leg sits flush on the room-facing wall surface.
      emitPoly([
        [angleA.x, shelfY, angleA.y], [angleB.x, shelfY, angleB.y],
        [angleB.x, wallTop, angleB.y], [angleA.x, wallTop, angleA.y],
      ], angleFill, { stroke: angleFill, strokeWidth: 0.5, tag: "angle" });
      // Horizontal leg projects inward so the ceiling grid rests on top of it.
      emitPoly([
        [angleA.x, shelfY, angleA.y], [angleB.x, shelfY, angleB.y],
        [outerB.x, shelfY, outerB.y], [outerA.x, shelfY, outerA.y],
      ], angleFill, { stroke: angleFill, strokeWidth: 0.5, tag: "angle" });
    }

    // Собственные рёбра ТОЛЬКО этой стены (рисуются внутри неё, поэтому перекрываются любой ближней стеной)
    if (w.cornerA) {
      emitLine([a.x, 0, a.y], [a.x, ceilBotY, a.y], edge, 0.008, {
        minPx: 0.65,
        maxPx: 1.5,
        tag: "wallEdge",
      });
      if (viewMode === "outside") {
        emitLine([a.x, ceilTopY, a.y], [a.x, slabY, a.y], plenumEdge, 0.009, {
          minPx: 0.65,
          maxPx: 1.5,
          tag: "wallEdge",
        });
      }
    }
    if (w.cornerB) {
      emitLine([b.x, 0, b.y], [b.x, ceilBotY, b.y], edge, 0.008, {
        minPx: 0.65,
        maxPx: 1.5,
        tag: "wallEdge",
      });
      if (viewMode === "outside") {
        emitLine([b.x, ceilTopY, b.y], [b.x, slabY, b.y], plenumEdge, 0.009, {
          minPx: 0.65,
          maxPx: 1.5,
          tag: "wallEdge",
        });
      }
    }
    emitLine([a.x, 0.006, a.y], [b.x, 0.006, b.y], edge, 0.009, {
      minPx: 0.7,
      maxPx: 1.6,
      tag: "wallEdge",
    });
    if (viewMode === "outside") {
      emitLine([a.x, slabY, a.y], [b.x, slabY, b.y], plenumEdge, 0.012, {
        minPx: 0.85,
        maxPx: 2.0,
        tag: "wallEdge",
      });
    }
  };

  /** Отрисовывает одну неперекрытую область (выпуклую комнату, видимость внутри или лист BSP снаружи). */
  const emitLeaf = (reg: RegionData) => {
    // 1. Основание-подложка в режиме «Снаружи» (нейтральный светло-серый на белом фоне)
    if (viewMode === "outside") {
      for (const fp of reg.floorPolys) {
        emitPoly(
          fp.map((p): V3 => [p.x, -0.04, p.y]),
          "#d8dce0",
          { stroke: "#d8dce0", strokeWidth: 0.6, tag: "shadow" },
        );
      }
    }

    // 2. Непрозрачные задние стены области (строго от дальних к ближним, атомарно со своими рёбрами)
    const sortedWalls = sortWallsBackToFront(reg.walls, cam2);
    for (const w of sortedWalls) emitOpaqueWall(w);

    // 3. Пол + фактура и швы покрытия (ламинат / керамогранит / бетон)
    for (const fp of reg.floorPolys) {
      emitPoly(
        fp.map((p): V3 => [p.x, 0, p.y]),
        floorHex,
        { stroke: floorHex, strokeWidth: 0.8, tag: "floor" },
      );
    }
    for (const patch of reg.floorPatches) {
      emitPoly(
        patch.pts.map((p): V3 => [p.x, 0.001, p.y]),
        patch.fill,
        { stroke: patch.fill, strokeWidth: 0.35, tag: "floor", webglFallbackOnly: true },
      );
    }
    for (const s of reg.floorSeams) {
      emitLine([s.a.x, 0.002, s.a.y], [s.b.x, 0.002, s.b.y], s.color, s.wM, {
        minPx: s.minPx,
        maxPx: s.maxPx,
        tag: "floorSeam",
      });
    }

    // 4. Плита перекрытия (видна сквозь открытые ячейки Грильято)
    for (const fp of reg.floorPolys) {
      emitPoly(
        fp.map((p): V3 => [p.x, slabY, p.y]),
        pal.slab,
        { stroke: pal.slab, strokeWidth: 0.8, tag: "slab" },
      );
    }

    // 5. Евро-подвесы (от верха блока Грильято H или текущей точки спуска до плиты перекрытия slabY)
    for (const h of reg.hangers) {
      const bottom = h.yBot ?? ceilTopY;
      emitEuroHanger(h.x, h.y, bottom, slabY, emitLine, emitPoly);
    }

    /* Соединители стыков несущих 2,4 м рисуются поверх реек после bottomDraws ниже. */

    // 6. Боковые грани (высота 40 мм) и нижние полки (ширина 10 мм) всех реек и направляющих.
    // При анимации элементы с разными высотами (установленный каркас на H и поднимающиеся снизу блоки)
    // сортируются от более высоких/дальних к более низким/ближним, чтобы блоки не просвечивали.
    const emitSvgProfiles = () => {
      const sideDraws: { yBot: number; dist: number; pts: V3[]; fill: string }[] = [];
      const bottomDraws: { yBot: number; dist: number; pts: V3[]; line: { a: V3; b: V3 }; frame: boolean }[] = [];
      for (const bar of reg.bars) {
        const yb = bar.yBot ?? ceilBotY;
        const yt = bar.yTop ?? ceilTopY;
        if (bar.axis === "z") {
          const midZ = (bar.start + bar.end) * 0.5;
          const dx = camPos[0] - bar.pos;
          if (Math.abs(dx) > halfBarW) {
            const xSide = dx < 0 ? bar.pos - halfBarW : bar.pos + halfBarW;
            const d = Math.hypot(camPos[0] - xSide, camPos[2] - midZ);
            sideDraws.push({
              yBot: yb,
              dist: d,
              pts: [
                [xSide, yb, bar.start],
                [xSide, yb, bar.end],
                [xSide, yt, bar.end],
                [xSide, yt, bar.start],
              ],
              fill: pal.sideX,
            });
          }
          const x1 = bar.pos - halfBarW;
          const x2 = bar.pos + halfBarW;
          bottomDraws.push({
            yBot: yb,
            dist: Math.hypot(camPos[0] - bar.pos, camPos[2] - midZ),
            pts: [
              [x1, yb, bar.start],
              [x2, yb, bar.start],
              [x2, yb, bar.end],
              [x1, yb, bar.end],
            ],
            line: { a: [bar.pos, yb, bar.start], b: [bar.pos, yb, bar.end] },
            frame: modSetX.has(Math.round(bar.pos * 1000)),
          });
        } else {
          const midX = (bar.start + bar.end) * 0.5;
          const dz = camPos[2] - bar.pos;
          if (Math.abs(dz) > halfBarW) {
            const zSide = dz < 0 ? bar.pos - halfBarW : bar.pos + halfBarW;
            const d = Math.hypot(camPos[0] - midX, camPos[2] - zSide);
            sideDraws.push({
              yBot: yb,
              dist: d,
              pts: [
                [bar.start, yb, zSide],
                [bar.end, yb, zSide],
                [bar.end, yt, zSide],
                [bar.start, yt, zSide],
              ],
              fill: pal.sideZ,
            });
          }
          const z1 = bar.pos - halfBarW;
          const z2 = bar.pos + halfBarW;
          bottomDraws.push({
            yBot: yb,
            dist: Math.hypot(camPos[0] - midX, camPos[2] - bar.pos),
            pts: [
              [bar.start, yb, z1],
              [bar.end, yb, z1],
              [bar.end, yb, z2],
              [bar.start, yb, z2],
            ],
            line: { a: [bar.start, yb, bar.pos], b: [bar.end, yb, bar.pos] },
            frame: modSetZ.has(Math.round(bar.pos * 1000)),
          });
        }
      }

      // BSP resolves crossing rails. Consecutive faces of the same colour share one fill
      // so the partition edges do not acquire a stroke or an antialiasing seam.
      let sideBatch: Extract<ScenePrimitive, { kind: "path" }> | undefined;
      for (const sd of orderLatticeSideFaces(sideDraws, camPos[0], camPos[2])) {
        const clipped = clipPolyNear(sd.pts.map((p) => toCam(p, cam)));
        if (clipped.length < 3) continue;
        polys.push({ kind: "poly", cam: clipped, fill: sd.fill, strokeWidth: 0, tag: "barSide" });
        if (sideBatch?.fill === sd.fill) sideBatch.subs.push(clipped);
        else {
          sideBatch = { kind: "path", subs: [clipped], fill: sd.fill, tag: "barSide", webglFallbackOnly: true };
          items.push(sideBatch);
        }
      }

      // 7. Нижние грани всех реек и направляющих шириной ровно 10 мм
      bottomDraws.sort((u, v) => (Math.abs(v.yBot - u.yBot) > 0.002 ? v.yBot - u.yBot : v.dist - u.dist));
      for (const bd of bottomDraws) {
        emitPoly(bd.pts, pal.bottom, { stroke: pal.bottom, strokeWidth: 0.42, tag: "barBottom", webglFallbackOnly: true });
      }
      /* На дальнем плане полки реек могут стать тоньше пикселя. Подчёркиваем их осевой линией,
         но у ячейки 75×75 на ближнем плане полки уже достаточно широкие: дополнительная линия
         ложилась поверх пересечений объёмных реек и давала светлые диагональные полосы. */
      for (const bd of bottomDraws) {
        if (plan.cellMm === 75) {
          const middle: V3 = [
            (bd.line.a[0] + bd.line.b[0]) / 2,
            bd.line.a[1],
            (bd.line.a[2] + bd.line.b[2]) / 2,
          ];
          const projectedWidth = (GRILYATO_BAR_WIDTH_M * K) / Math.max(NEAR, toCam(middle, cam)[2]);
          if (projectedWidth >= 1.1) continue;
        }
        emitLine(bd.line.a, bd.line.b, pal.bottom, GRILYATO_BAR_WIDTH_M, {
          /* Рамки модулей 600×600 чуть толще внутренних рёбер: при ячейке 50×50
             (10 мм профиль) решётка на дальнем плане не «слипается» в одну сторону. */
          minPx: bd.frame ? 1.55 : 1.1,
          maxPx: 6,
          tag: "barBottom",
          webglFallbackOnly: true,
        });
      }

      // 7б. Соединители стыков несущих 2,4 м — объёмные накладки по оси несущей
    };
    if (!style.webgl) emitSvgProfiles();

    if (reg.splices.length > 0) {
      const spHalfLen = 0.005;
      const spHalfW = 0.005;
      const sortedSplices = [...reg.splices].sort(
        (u, v) =>
          Math.hypot(camPos[0] - v.x, camPos[2] - v.y) - Math.hypot(camPos[0] - u.x, camPos[2] - u.y),
      );
      for (const sp of sortedSplices) {
        const dy = -sp.lift * 0.16;
        const yb = ceilBotY - 0.005 + dy;
        const yt = yb + 0.01;
        const hx = horizontal ? spHalfLen : spHalfW;
        const hz = horizontal ? spHalfW : spHalfLen;
        const x0 = sp.x - hx;
        const x1 = sp.x + hx;
        const z0 = sp.y - hz;
        const z1 = sp.y + hz;
        // Боковые стенки соединителя, обращённые к камере
        if (camPos[0] < sp.x) {
          emitPoly([[x0, yb, z0], [x0, yb, z1], [x0, yt, z1], [x0, yt, z0]], SPLICE_MARK_FILL, { stroke: SPLICE_MARK_EDGE, strokeWidth: 0.6, tag: "barSide" });
        } else {
          emitPoly([[x1, yb, z0], [x1, yb, z1], [x1, yt, z1], [x1, yt, z0]], SPLICE_MARK_FILL, { stroke: SPLICE_MARK_EDGE, strokeWidth: 0.6, tag: "barSide" });
        }
        if (camPos[2] < sp.y) {
          emitPoly([[x0, yb, z0], [x1, yb, z0], [x1, yt, z0], [x0, yt, z0]], SPLICE_MARK_FILL, { stroke: SPLICE_MARK_EDGE, strokeWidth: 0.6, tag: "barSide" });
        } else {
          emitPoly([[x0, yb, z1], [x1, yb, z1], [x1, yt, z1], [x0, yt, z1]], SPLICE_MARK_FILL, { stroke: SPLICE_MARK_EDGE, strokeWidth: 0.6, tag: "barSide" });
        }
        // Нижняя грань соединителя
        emitPoly([[x0, yb, z0], [x1, yb, z0], [x1, yb, z1], [x0, yb, z1]], SPLICE_MARK_FILL, { stroke: SPLICE_MARK_EDGE, strokeWidth: 0.35, tag: "barBottom" });
      }
    }

    // 8. Открытый наружный торец блока Грильято (высота ровно 40 мм) на месте скрытых стен в режиме «Снаружи»
    for (const [ra, rb] of reg.openRimWalls) {
      const dx = rb.x - ra.x;
      const dz = rb.y - ra.y;
      const rimFill = Math.abs(dx) >= Math.abs(dz) ? pal.sideZ : pal.sideX;
      emitPoly(
        [
          [ra.x, ceilBotY, ra.y],
          [rb.x, ceilBotY, rb.y],
          [rb.x, ceilTopY, rb.y],
          [ra.x, ceilTopY, ra.y],
        ],
        rimFill,
        { stroke: pal.bottom, strokeWidth: 0.55, tag: "barSide" },
      );
    }

    /* 9. Светильники 600×600 — рисуются ПОСЛЕДНИМИ, ровно как на странице «Армстронг»:
       непрозрачный корпус + непрозрачный светящийся рассеиватель с общим градиентом и ореолом.
       Все фрагменты одной ячейки объединены в один примитив — никаких швов и полос. */
    const lightDraws: { yTop: number; dist: number; lt: LightQuad2D }[] = [];
    for (const lt of reg.lights) {
      if (lt.body.length === 0 && lt.diffusers.length === 0) continue;
      lightDraws.push({
        yTop: lt.y ?? ceilBotY,
        dist: Math.hypot(camPos[0] - lt.ax, camPos[2] - lt.az),
        lt,
      });
    }
    lightDraws.sort((u, v) => (Math.abs(v.yTop - u.yTop) > 0.002 ? v.yTop - u.yTop : v.dist - u.dist));
    for (const ld of lightDraws) {
      const { yTop: yb, lt } = ld;
      const yt = yb + LUMINAIRE_THICKNESS_M;

      /* Боковые стенки непрозрачного корпуса (видны при подъёме светильника в анимации) */
      for (const frag of lt.body) {
        const n = frag.length;
        if (n < 3) continue;
        let cx = 0;
        let cz = 0;
        for (const p of frag) { cx += p.x; cz += p.y; }
        cx /= n;
        cz /= n;
        for (let i = 0; i < n; i++) {
          const a = frag[i];
          const b = frag[(i + 1) % n];
          const mx = (a.x + b.x) * 0.5;
          const mz = (a.y + b.y) * 0.5;
          const nx = mz - cz;
          const nz = -(mx - cx);
          const facingCam = (camPos[0] - mx) * nx + (camPos[2] - mz) * nz > 0;
          if (!facingCam && Math.abs(yb - ceilBotY) < 0.001) continue;
          emitPoly(
            [[a.x, yb, a.y], [b.x, yb, b.y], [b.x, yt, b.y], [a.x, yt, a.y]],
            LUMINAIRE_SIDE_FILL,
            { stroke: LUMINAIRE_SIDE_STROKE, strokeWidth: 0.35, tag: "light" },
          );
        }
      }

      /* Непрозрачный корпус — одним примитивом, без обводки контуров (без диагоналей) */
      if (lt.body.length > 0) emitPath(lt.body, yb + 0.0004, LUMINAIRE_BODY_FILL, { tag: "light" });
      // Closed upper back of the luminaire: from above, the diffuser must be hidden
      // behind the unlit housing instead of shining through the open grid cell.
      if (lt.body.length > 0) emitPath(lt.body, yt, LUMINAIRE_BACK, { tag: "light" });

      /* Светящийся рассеиватель — единый примитив с общим градиентом и ореолом */
      if (lt.diffusers.length > 0) {
        const anchorCam = toCam([lt.ax, yb, lt.az], cam);
        const anchorZ = Math.max(anchorCam[2], NEAR);
        emitPath(lt.diffusers, yb, LUMINAIRE_DIFFUSER, {
          pattern: "light",
          glow: true,
          grad: {
            cx: VIEW_W / 2 + (K * anchorCam[0]) / anchorZ,
            cy: VIEW_H / 2 - (K * anchorCam[1]) / anchorZ,
            r: Math.max(14, ((K * lt.ar) / anchorZ) * 1.3),
          },
          tag: "light",
        });
      }
    }
  };

  /** Рекурсивный рендер 2D BSP: гарантирует 100% перекрытие дальних стен и их контуров в вогнутых комнатах снаружи. */
  const emitRegion = (reg: RegionData, depth: number) => {
    if (!style.webgl && viewMode === "outside" && depth < 12 && reg.walls.length > 1) {
      const split = findSplittingWall(reg, cam2);
      if (split) {
        const { back, onPlane, front } = splitRegionByWall(reg, split.wall.a, split.away);
        if (back.floorPolys.length > 0 || back.walls.length > 0) emitRegion(back, depth + 1);
        for (const w of sortWallsBackToFront(onPlane, cam2)) emitOpaqueWall(w);
        if (front.floorPolys.length > 0 || front.walls.length > 0) emitRegion(front, depth + 1);
        return;
      }
    }
    emitLeaf(reg);
  };

  emitRegion(
    {
      floorPolys: floorTris,
      floorPatches,
      floorSeams,
      walls: visibleWalls,
      openRimWalls,
      hangers,
      splices: spliceMarks,
      bars,
      lights: lights2D,
    },
    0,
  );

  if (viewMode === "outside") {
    for (let i=0;i<poly.length;i++) {
      const a=poly[i], b=poly[(i+1)%poly.length];
      emitPoly([[a.x,0,a.y],[b.x,0,b.y],[b.x,-0.04,b.y],[a.x,-0.04,a.y]],
        scaleHex(floorHex,0.65), {tag:"fascia"});
    }
  }

  return {
    items,
    polys,
    lines,
    K,
    cx: VIEW_W / 2,
    cy: VIEW_H / 2,
    camPos,
    camera: cam,
    camHeightM: camY,
    plenumM,
    viewMode,
    hiddenWallCount,
    barWidthM: GRILYATO_BAR_WIDTH_M,
    barHeightM: GRILYATO_BAR_HEIGHT_M,
    wallHex,
    wallType,
    tileGlossy: style.tileGlossy === true,
    bounds: isCustom ? [-500,500,-500,500] : [
      visibleWalls.some(w=>w.nx < -0.99) ? 0 : -500,
      visibleWalls.some(w=>w.nx > 0.99) ? L : 500,
      visibleWalls.some(w=>w.ny < -0.99) ? 0 : -500,
      visibleWalls.some(w=>w.ny > 0.99) ? W : 500,
    ],
    floorHex,
    floorType,
    lightCount: lightRectsM.length,
    profiles: bars,
    profileStationsX: Array.from(keptX, (mm) => mm / 1000),
    profileStationsZ: Array.from(keptZ, (mm) => mm / 1000),
    profileColor: pal.bottom,
  };
}

/* SVG оставлен запасным режимом для браузеров без WebGL. */
type SceneCanvasProps = {
  paused?: boolean;
  orbitCamera?: Cam;
  svgScene?: () => Scene;
  scene: Scene;
  ariaLabel: string;
  onPointerDown: (e: ReactPointerEvent<Element>) => void;
  onPointerMove: (e: ReactPointerEvent<Element>) => void;
  onEndDrag: () => void;
  onDoubleClick: () => void;
  onWheelZoom?: (deltaY: number) => void;
  className?: string;
  fillViewport?: boolean;
};

function SvgSceneCanvas({
  scene,
  ariaLabel,
  onPointerDown,
  onPointerMove,
  onEndDrag,
  onDoubleClick,
  onWheelZoom,
  className,
  fillViewport,
}: SceneCanvasProps) {
  const sx = (p: V3) => scene.cx + (scene.K * p[0]) / p[2];
  const sy = (p: V3) => scene.cy - (scene.K * p[1]) / p[2];
  const pt = (p: V3) => `${sx(p).toFixed(1)} ${sy(p).toFixed(1)}`;

  /* Светильники 600×600 — те же градиенты и ореол, что на странице «Армстронг»:
     по одному непрозрачному радиальному градиенту на светильник (userSpaceOnUse). */
  const uid = useId().replace(/:/g, "");
  const lightGlowId = `g3d-light-glow-${uid}`;
  const lightGrads = scene.items
    .map((item, i) => (item.kind === "path" && item.pattern === "light" && item.grad ? { ...item.grad, id: `g3d-lg-${uid}-${i}` } : null))
    .filter((g): g is { cx: number; cy: number; r: number; id: string } => g !== null);
  const lightGradFill = new Map<number, string>();
  scene.items.forEach((item, i) => {
    if (item.kind === "path" && item.pattern === "light" && item.grad) lightGradFill.set(i, `g3d-lg-${uid}-${i}`);
  });
  // Материальные градиенты сохраняют выбранный пользователем цвет, добавляя только
  // мягкий световой перепад по поверхности. Это именно оформление SVG-геометрии,
  // координаты и расчётные размеры модели не меняются.
  const materialGradients = scene.items.map((item, i) => {
    if (item.kind !== "poly") return null;
    const base = item.fill;
    const tag = item.tag;
    if (!["wall", "floor", "plenum", "slab", "angle", "barSide", "barBottom"].includes(tag ?? "")) return null;
    const top = tag === "floor" ? scaleHex(base, 1.08, 7) : scaleHex(base, 1.12, 8);
    const mid = base;
    const bottom = tag === "floor" ? scaleHex(base, 0.88, -3) : scaleHex(base, 0.78, -5);
    return { id: `g3d-material-${uid}-${i}`, top, mid, bottom };
  });
  const materialFill = new Map<number, string>();
  materialGradients.forEach((g, i) => { if (g) materialFill.set(i, g.id); });
  const metalGradients = scene.items.map((item, i) => {
    if (item.kind !== "path" || item.tag !== "barSide") return null;
    const dark = luminance(item.fill) < 0.25;
    return {
      id: `g3d-metal-${uid}-${i}`,
      top: dark ? scaleHex(item.fill, 1.48, 16) : scaleHex(item.fill, 1.2, 8),
      mid: item.fill,
      bottom: dark ? scaleHex(item.fill, 0.58, -4) : scaleHex(item.fill, 0.72, -3),
    };
  });
  const metalFill = new Map<number, string>();
  metalGradients.forEach((g, i) => { if (g) metalFill.set(i, g.id); });

  return (
    <svg
      viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
      preserveAspectRatio={fillViewport ? "none" : "xMidYMid meet"}
      className={cn("block w-full cursor-grab touch-none select-none active:cursor-grabbing", className)}
      role="img"
      aria-label={ariaLabel}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onEndDrag}
      onPointerCancel={onEndDrag}
      onDoubleClick={onDoubleClick}
      onWheel={
        onWheelZoom
          ? (e) => {
              e.preventDefault();
              onWheelZoom(e.deltaY);
            }
          : undefined
      }
    >
      <defs>
        {/* Тонкая инженерная сетка сцены: подчёркивает объём, не вмешиваясь в геометрию модели. */}
        <pattern id={`g3d-stage-grid-${uid}`} width="32" height="32" patternUnits="userSpaceOnUse">
          <path d="M 32 0 L 0 0 0 32" fill="none" stroke="#ffffff" strokeOpacity="0.075" strokeWidth="0.8" />
        </pattern>
        <radialGradient id={`g3d-stage-wash-${uid}`} cx="50%" cy="42%" r="78%">
          <stop offset="0%" stopColor="#566166" />
          <stop offset="54%" stopColor="#343e42" />
          <stop offset="100%" stopColor="#20282b" />
        </radialGradient>
        <radialGradient id={`g3d-stage-vignette-${uid}`} cx="50%" cy="46%" r="68%">
          <stop offset="48%" stopColor="#101719" stopOpacity="0" />
          <stop offset="100%" stopColor="#101719" stopOpacity="0.42" />
        </radialGradient>
        <filter id={`g3d-stage-shadow-${uid}`} x="-30%" y="-50%" width="160%" height="200%">
          <feGaussianBlur stdDeviation="17" />
        </filter>
        <filter id={`g3d-surface-shadow-${uid}`} x="-25%" y="-25%" width="150%" height="160%" colorInterpolationFilters="sRGB">
          <feGaussianBlur in="SourceAlpha" stdDeviation="2.2" result="blur" />
          <feOffset in="blur" dx="0" dy="2.5" result="offset" />
          <feComponentTransfer in="offset" result="shadow"><feFuncA type="linear" slope="0.22" /></feComponentTransfer>
          <feMerge><feMergeNode in="shadow" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
        <filter id={`g3d-metal-shadow-${uid}`} x="-40%" y="-40%" width="180%" height="180%" colorInterpolationFilters="sRGB">
          <feGaussianBlur in="SourceAlpha" stdDeviation="1.1" result="blur" />
          <feOffset in="blur" dx="0.5" dy="1" result="offset" />
          <feComponentTransfer in="offset"><feFuncA type="linear" slope="0.28" /></feComponentTransfer>
          <feMerge><feMergeNode /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
        {materialGradients.map((g) => g ? (
          <linearGradient key={g.id} id={g.id} x1="0" y1="0" x2="0.86" y2="1">
            <stop offset="0%" stopColor={g.top} />
            <stop offset="48%" stopColor={g.mid} />
            <stop offset="100%" stopColor={g.bottom} />
          </linearGradient>
        ) : null)}
        {metalGradients.map((g) => g ? (
          <linearGradient key={g.id} id={g.id} x1="0" y1="0" x2="0.92" y2="0.38">
            <stop offset="0%" stopColor={g.bottom} />
            <stop offset="24%" stopColor={g.mid} />
            <stop offset="43%" stopColor={g.top} />
            <stop offset="54%" stopColor={g.mid} />
            <stop offset="100%" stopColor={g.bottom} />
          </linearGradient>
        ) : null)}
        {/* Светильники 600×600: общий с «Армстронгом» вид (градиенты + ореол) */}
        <LuminaireDefs grads={lightGrads} glowId={lightGlowId} />
      </defs>

      <rect x="0" y="0" width={VIEW_W} height={VIEW_H} fill={`url(#g3d-stage-wash-${uid})`} />
      <rect x="0" y="0" width={VIEW_W} height={VIEW_H} fill={`url(#g3d-stage-grid-${uid})`} />
      <ellipse cx="450" cy="438" rx="255" ry="58" fill="#080d0f" opacity="0.34" filter={`url(#g3d-stage-shadow-${uid})`} />

      {scene.items.map((item, i) => {
        if (item.kind === "poly") {
          return (
            <polygon
              key={`p-${i}`}
              points={item.cam.map(pt).join(" ")}
              fill={materialFill.has(i) ? `url(#${materialFill.get(i)})` : item.fill}
              stroke={item.stroke ?? item.fill}
              strokeWidth={item.strokeWidth ?? 0.65}
              strokeLinejoin="round"
              filter={item.tag === "wall" || item.tag === "floor" ? `url(#g3d-surface-shadow-${uid})` : item.tag === "barSide" || item.tag === "angle" ? `url(#g3d-metal-shadow-${uid})` : undefined}
            />
          );
        }
        if (item.kind === "path") {
          const gradId = lightGradFill.get(i);
          return (
            <path
              key={`pa-${i}`}
              d={item.subs.map((sub) => `M ${sub.map(pt).join(" L ")} Z`).join(" ")}
              fill={gradId ? `url(#${gradId})` : metalFill.has(i) ? `url(#${metalFill.get(i)})` : item.fill}
              fillRule="nonzero"
              fillOpacity={1}
              stroke={item.stroke}
              strokeWidth={item.strokeWidth}
              strokeLinejoin="round"
              filter={item.glow ? `url(#${lightGlowId})` : item.tag === "barSide" ? `url(#g3d-metal-shadow-${uid})` : undefined}
            />
          );
        }
        return (
          <g key={`l-${i}`} filter={item.tag === "barBottom" || item.tag === "hanger" ? `url(#g3d-metal-shadow-${uid})` : undefined}>
            {(item.tag === "barBottom" || item.tag === "lightFrame") && (
              <line x1={sx(item.a).toFixed(1)} y1={sy(item.a).toFixed(1)} x2={sx(item.b).toFixed(1)} y2={sy(item.b).toFixed(1)} stroke="#ffffff" strokeOpacity="0.22" strokeWidth={(item.width * 0.34).toFixed(2)} strokeLinecap="round" />
            )}
            <line
              x1={sx(item.a).toFixed(1)}
              y1={sy(item.a).toFixed(1)}
              x2={sx(item.b).toFixed(1)}
              y2={sy(item.b).toFixed(1)}
              stroke={item.color}
              strokeWidth={item.width.toFixed(2)}
              strokeLinecap="butt"
            />
          </g>
        );
      })}
      <rect x="0" y="0" width={VIEW_W} height={VIEW_H} fill={`url(#g3d-stage-vignette-${uid})`} pointerEvents="none" />
    </svg>
  );
}

/* Реальный WebGL-рендер поверх той же точной 3D-геометрии, которую строит buildScene. */
export function makeStudioEnvironment() {
  const image = document.createElement("canvas");
  image.width = 1024;
  image.height = 512;
  const ctx = image.getContext("2d");
  if (!ctx) throw new Error("Canvas environment is unavailable");

  const sky = ctx.createLinearGradient(0, 0, 0, image.height);
  sky.addColorStop(0, "#182126");
  sky.addColorStop(0.28, "#5c6870");
  sky.addColorStop(0.52, "#d8dfe0");
  sky.addColorStop(0.68, "#818b8e");
  sky.addColorStop(1, "#252d31");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, image.width, image.height);

  const softbox = (x: number, y: number, width: number, height: number, alpha: number) => {
    ctx.save();
    ctx.shadowColor = `rgba(255, 247, 225, ${alpha})`;
    ctx.shadowBlur = 34;
    ctx.fillStyle = `rgba(255, 248, 229, ${alpha})`;
    ctx.fillRect(x, y, width, height);
    ctx.restore();
  };
  softbox(112, 95, 190, 18, 0.88);
  softbox(405, 72, 220, 14, 0.82);
  softbox(741, 112, 156, 20, 0.7);
  softbox(318, 336, 240, 13, 0.32);
  const texture = new THREE.CanvasTexture(image);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function toThreePoint(point: V3) {
  return new THREE.Vector3(point[0], point[1], -point[2]);
}

function pushTriangle(target: number[], a: any, b: any, c: any) {
  target.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
}

// One unit box is shared by all plates, including the webs around half-depth slots.
type PlatePool = { mesh: any; count: number; capacity: number };
function appendProfilePlate(
  target: PlatePool,
  x0: number, y0: number, z0: number,
  x1: number, y1: number, z1: number,
) {
  if (x1 - x0 < 1e-6 || y1 - y0 < 1e-6 || z1 - z0 < 1e-6) return;
  if (target.count === target.capacity) {
    const old = target.mesh;
    target.capacity *= 2;
    target.mesh = new THREE.InstancedMesh(old.geometry, old.material, target.capacity);
    target.mesh.instanceMatrix.array.set(old.instanceMatrix.array);
    old.dispose();
  }
  const m = target.mesh.instanceMatrix.array;
  const i = target.count++ * 16;
  // All matrices start as identities. Only the diagonal and translation vary.
  m[i] = x1-x0; m[i+5] = y1-y0; m[i+10] = z1-z0;
  m[i+12] = (x0+x1)/2; m[i+13] = (y0+y1)/2; m[i+14] = (z0+z1)/2;
}

/** Splits a rail span around the half-lap slots that receive the perpendicular profile. */
function profileIntervals(start: number, end: number, stations: number[], slotWidth: number): [number, number][] {
  const half = slotWidth / 2;
  let cursor = start;
  const visible: [number, number][] = [];
  const cuts = stations
    .filter((station) => station - half > start + 0.0005 && station + half < end - 0.0005)
    .sort((a, b) => a - b);
  for (const station of cuts) {
    const cutStart = station - half;
    const cutEnd = station + half;
    if (cutStart > cursor + 1e-5) visible.push([cursor, cutStart]);
    cursor = Math.max(cursor, cutEnd);
  }
  if (end > cursor + 1e-5) visible.push([cursor, end]);
  return visible;
}

/** Thin U channels; the two grid directions receive matching half-height slots. */
function appendGrilyatoProfile(target: PlatePool, scene: Scene, bar: Bar2D) {
  const sheet = 0.00035;
  const width = scene.barWidthM;
  const half = width / 2;
  const yBot = bar.yBot ?? ROOM_HEIGHT_M - scene.barHeightM;
  const yTop = bar.yTop ?? ROOM_HEIGHT_M;
  const middle = (yBot + yTop) / 2;
  if (yTop - yBot < sheet * 4 || bar.end - bar.start < 0.005) return;

  // Mama and papa lock through complementary half-height slots in their side walls.
  const lowerBase = bar.profileKind !== "dad";
  const slotsVisible = scene.profiles.length <= 240 && scene.viewMode !== "outside";
  const stations = !slotsVisible
    ? []
    : bar.profileKind === "mom"
    ? scene.profileStationsZ
    : bar.profileKind === "dad"
      ? scene.profileStationsX
      : [];
  // The cut is only as wide as the sheet thickness; a 10 mm notch would be physically wrong.
  const clearSpans = profileIntervals(bar.start, bar.end, stations, sheet * 1.35);
  const fullSpan: [number, number][] = [[bar.start, bar.end]];
  const lowerWebSpans = lowerBase ? fullSpan : clearSpans;
  const upperWebSpans = lowerBase ? clearSpans : fullSpan;
  // Both profile types keep an uninterrupted lower web. The complementary half-lap
  // is cut into the side walls only, so the papa's underside never appears hollow.
  const baseY0 = yBot;
  const baseY1 = yBot + sheet;

  const addSideWebs = (lo: number, hi: number, spans: [number, number][]) => {
    for (const [a, b] of spans) {
      if (bar.axis === "z") {
        appendProfilePlate(target, bar.pos - half, lo, a, bar.pos - half + sheet, hi, b);
        appendProfilePlate(target, bar.pos + half - sheet, lo, a, bar.pos + half, hi, b);
      } else {
        appendProfilePlate(target, a, lo, bar.pos - half, b, hi, bar.pos - half + sheet);
        appendProfilePlate(target, a, lo, bar.pos + half - sheet, b, hi, bar.pos + half);
      }
    }
  };

  if (bar.axis === "z") {
    appendProfilePlate(target, bar.pos - half, baseY0, bar.start, bar.pos + half, baseY1, bar.end);
  } else {
    appendProfilePlate(target, bar.start, baseY0, bar.pos - half, bar.end, baseY1, bar.pos + half);
  }
  if (!slotsVisible) {
    addSideWebs(yBot + sheet, yTop, fullSpan);
    return;
  }
  addSideWebs(yBot + sheet, middle, lowerWebSpans);
  addSideWebs(middle, yTop, upperWebSpans);
}

function updateProfileInstances(pool: PlatePool | undefined, scene: Scene): PlatePool {
  if (!pool) {
    const capacity = Math.max(64, scene.profiles.length * 3);
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), materialFor("barSide",scene.profileColor,false), capacity);
    pool = { mesh, capacity, count: 0 };
  }
  pool.count = 0;
  for (const bar of scene.profiles) appendGrilyatoProfile(pool, scene, bar);
  const { mesh, count } = pool;
  mesh.count = count;
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.instanceMatrix.clearUpdateRanges();
  if (count) mesh.instanceMatrix.addUpdateRange(0, count * 16);
  mesh.instanceMatrix.needsUpdate = true;
  return pool;
}

export function profileCameraMatrix(camera: Cam) {
  return new THREE.Matrix4().set(
    camera.r[0], camera.r[1], camera.r[2], -vdot(camera.pos, camera.r),
    camera.u[0], camera.u[1], camera.u[2], -vdot(camera.pos, camera.u),
    -camera.f[0], -camera.f[1], -camera.f[2], vdot(camera.pos, camera.f),
    0, 0, 0, 1,
  );
}

export function addTubeSegment(target: number[], aCam: V3, bCam: V3, pixelWidth: number, focal: number) {
  const a = toThreePoint(aCam);
  const b = toThreePoint(bCam);
  const axis = b.clone().sub(a);
  const depth = Math.max(0.16, (aCam[2] + bCam[2]) / 2);
  const radius = Math.max(0.0007, (pixelWidth * depth) / focal / 2);
  if (axis.lengthSq() < 1e-10) return;
  const direction = axis.clone().normalize();
  const reference = Math.abs(direction.y) < 0.92
    ? new THREE.Vector3(0, 1, 0)
    : new THREE.Vector3(1, 0, 0);
  const u = new THREE.Vector3().crossVectors(direction, reference).normalize().multiplyScalar(radius);
  const v = new THREE.Vector3().crossVectors(direction, u).normalize().multiplyScalar(radius);
  const sides = 6;
  for (let i = 0; i < sides; i++) {
    const a0 = (i / sides) * Math.PI * 2;
    const a1 = ((i + 1) / sides) * Math.PI * 2;
    const o0 = u.clone().multiplyScalar(Math.cos(a0)).addScaledVector(v, Math.sin(a0));
    const o1 = u.clone().multiplyScalar(Math.cos(a1)).addScaledVector(v, Math.sin(a1));
    pushTriangle(target, a.clone().add(o0), b.clone().add(o0), b.clone().add(o1));
    pushTriangle(target, a.clone().add(o0), b.clone().add(o1), a.clone().add(o1));
  }
}

export function materialFor(tag: string, fill: string, glowing: boolean) {
  const color = new THREE.Color(fill);
  if (tag === "hangerClip" || tag === "hanger") {
    return new THREE.MeshStandardMaterial({ color, metalness: 0.62, roughness: 0.39, side: THREE.DoubleSide });
  }
  if (glowing) {
    // The light diffuser faces down into the room; its upper/rear face is a solid, unlit panel.
    return new THREE.MeshBasicMaterial({ color, toneMapped: false, side: tag === "light" ? THREE.FrontSide : THREE.DoubleSide });
  }

  // The cavity above a Grilyato grid receives only stray fixture light. Keep the
  // slab and plenum surfaces dark so the room does not read as an illuminated ceiling.
  if (tag === "slab") color.multiplyScalar(0.28);
  else if (tag === "plenum") color.multiplyScalar(0.48);

  const metal = tag === "barSide" || tag === "barBottom" || tag === "angle";
  const darkMetal = metal && luminance(fill) < 0.25;
  return new THREE.MeshStandardMaterial({
    color,
    metalness: metal ? (darkMetal ? 0.4 : 0.79) : 0.02,
    roughness: metal ? (darkMetal ? 0.3 : 0.2) : tag === "floor" ? 0.58 : 0.86,
    side: THREE.DoubleSide,
    flatShading: true,
  });
}

function ThreeSceneCanvas({
  paused,
  orbitCamera,
  scene,
  ariaLabel,
  onPointerDown,
  onPointerMove,
  onEndDrag,
  onDoubleClick,
  onWheelZoom,
  className,
  fillViewport,
  onUnavailable,
}: SceneCanvasProps & { onUnavailable: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<any>(null);
  const sceneRef = useRef(scene);
  const profilePool = useRef<PlatePool | undefined>(undefined);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (paused) return;
    sceneRef.current = scene;
    if (!engineRef.current) {
      let renderer: any;
      try {
        renderer = new THREE.WebGLRenderer({
          canvas,
          alpha: true,
          antialias: true,
          powerPreference: "high-performance",
        });
      } catch {
        onUnavailable();
        return;
      }

      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.35));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.02;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.autoUpdate = false;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;

      const world = new THREE.Scene();
      const environment = makeStudioEnvironment();
      world.environment = environment;
      world.environmentIntensity = 0.78;

      const camera = new THREE.PerspectiveCamera(1, VIEW_W / VIEW_H, NEAR, 1200);
      camera.position.set(0, 0, 0);
      camera.up.set(0, 1, 0);
      camera.lookAt(0, 0, -1);

      const hemi = new THREE.HemisphereLight("#f4f7f8", "#30353a", 1.7);
      hemi.position.set(0, 8, 0);
      world.add(hemi);

      const keyLight = new THREE.DirectionalLight("#fff4d8", 3.3);
      keyLight.position.set(-4, 7, 5);
      keyLight.target.position.set(0, 0, -3);
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(768, 768);
      keyLight.shadow.camera.near = 0.1;
      keyLight.shadow.camera.far = 45;
      keyLight.shadow.camera.left = -12;
      keyLight.shadow.camera.right = 12;
      keyLight.shadow.camera.top = 12;
      keyLight.shadow.camera.bottom = -12;
      keyLight.shadow.bias = -0.00018;
      keyLight.shadow.normalBias = 0.035;
      world.add(keyLight, keyLight.target);

      const fillLight = new THREE.DirectionalLight("#c8d8e6", 1.15);
      fillLight.position.set(5, 1, -8);
      world.add(fillLight);
      const rimLight = new THREE.DirectionalLight("#ffe7ab", 0.85);
      rimLight.position.set(-6, 2, -10);
      world.add(rimLight);

      const render = () => {
        const width = canvas.clientWidth;
        const height = canvas.clientHeight;
        const currentScene = sceneRef.current;
        if (!width || !height || !currentScene) return;
        if (canvas.width !== Math.floor(width * renderer.getPixelRatio()) ||
            canvas.height !== Math.floor(height * renderer.getPixelRatio())) renderer.setSize(width, height, false);
        renderer.setScissorTest(false);
        renderer.setClearColor("#d9dfe0", 1);
        renderer.clear(true, true, true);
        const scale = fillViewport ? 1 : Math.min(width / VIEW_W, height / VIEW_H);
        const viewWidth = fillViewport ? width : Math.round(VIEW_W * scale);
        const viewHeight = fillViewport ? height : Math.round(VIEW_H * scale);
        const left = fillViewport ? 0 : Math.round((width - viewWidth) / 2);
        const bottom = fillViewport ? 0 : Math.round((height - viewHeight) / 2);
        renderer.setScissorTest(true);
        renderer.setViewport(left, bottom, viewWidth, viewHeight);
        renderer.setScissor(left, bottom, viewWidth, viewHeight);
        camera.aspect = fillViewport ? width / Math.max(1, height) : VIEW_W / VIEW_H;
        camera.fov = (2 * Math.atan(VIEW_H / (2 * currentScene.K)) * 180) / Math.PI;
        camera.updateProjectionMatrix();
        renderer.render(world, camera);
        renderer.setScissorTest(false);
      };
      const resizeObserver = new ResizeObserver(render);
      resizeObserver.observe(canvas);
      const onContextLost = (event: Event) => {
        event.preventDefault();
        onUnavailable();
      };
      canvas.addEventListener("webglcontextlost", onContextLost, false);
      engineRef.current = { materials: new Map(), maps: new Map(), renderer, world, camera, environment, render, resizeObserver, onContextLost, canvas };
    }

    const engine = engineRef.current;
    const { world } = engine;
    const dynamicGroup = new THREE.Group();
    // Anchor the room and panel lights in world coordinates, even when a wall disappears.
    if (scene.viewMode === "outside") {
      dynamicGroup.matrixAutoUpdate = false;
      dynamicGroup.matrix.copy(profileCameraMatrix(scene.camera)).invert();
      dynamicGroup.matrixWorldNeedsUpdate = true;
    }
    world.add(dynamicGroup);
    engine.renderer.shadowMap.needsUpdate = true;

    const materialBuckets = new Map<string, {
      tag: string;
      fill: string;
      glowing: boolean;
      positions: number[];
    }>();
    const lineBuckets = new Map<string, { tag: string; fill: string; positions: number[] }>();
    const panelLights: { light: any; target: any }[] = [];

    const bucket = (tag: string, fill: string, glowing = false) => {
      const key = `${tag}|${fill}|${glowing ? "emissive" : "surface"}`;
      let found = materialBuckets.get(key);
      if (!found) {
        found = { tag, fill, glowing, positions: [] };
        materialBuckets.set(key, found);
      }
      return found.positions;
    };

    const appendPolygon = (points: V3[], target: number[]) => {
      if (points.length < 3) return;
      // Wall finishes share the wall plane. Pull the decorative layer a few millimetres
      // toward the camera so the depth buffer cannot alternate pixels between both faces.
      const pointFor = toThreePoint;
      const first = pointFor(points[0]);
      for (let i = 1; i < points.length - 1; i++) {
        pushTriangle(target, first, pointFor(points[i]), pointFor(points[i + 1]));
      }
    };

    for (const item of scene.items) {
      if (item.webglFallbackOnly || item.tag === "floorSeam" || item.tag === "wallEdge" ||
          item.tag === "wallFinish") continue;
      if (item.kind === "poly") {
        appendPolygon(item.cam, bucket(item.tag ?? "surface", item.fill));
      } else if (item.kind === "path") {
        const target = bucket(item.tag ?? "surface", item.fill, Boolean(item.glow));
        for (const sub of item.subs) {
          appendPolygon(sub, target);
        }
        if (item.glow && panelLights.length < 6) {
          const points = item.subs.flat();
          if (!points.length) continue;
          const center = points.reduce((sum, p) => sum.add(toThreePoint(p)), new THREE.Vector3())
            .multiplyScalar(1 / points.length);
          const lamp = new THREE.SpotLight("#fff5db", 2.1, 4.5, Math.PI / 2.7, 0.7, 2);
          const down = new THREE.Vector3(0, -1, 0).transformDirection(profileCameraMatrix(scene.camera));
          lamp.position.copy(center).addScaledVector(down, 0.16);
          lamp.target.position.copy(lamp.position).addScaledVector(down, 2.2);
          panelLights.push({ light: lamp, target: lamp.target });
        }
      } else {
        const key = `${item.tag ?? "line"}|${item.color}`;
        let target = lineBuckets.get(key);
        if (!target) {
          target = { tag: item.tag ?? "line", fill: item.color, positions: [] };
          lineBuckets.set(key, target);
        }
        addTubeSegment(target.positions, item.a, item.b, item.width, scene.K);
      }
    }

    if (profilePool.current && profilePool.current.mesh.userData.color !== scene.profileColor) {
      profilePool.current.mesh.material.dispose();
      profilePool.current.mesh.material = materialFor("barSide", scene.profileColor, false);
    }
    const pool = profilePool.current = updateProfileInstances(profilePool.current, scene);
    pool.mesh.userData.color = scene.profileColor;

    const resources: any[] = [];
    // Retain compiled materials across animation frames and wall visibility changes.
    const materials: Map<string, any> = engine.materials;
    const active = new Set<string>();
    const acquire = (tag: string, fill: string, glow: boolean) => {
      const finish = tag === "floor" ? scene.floorType + scene.tileGlossy : tag === "wall" ? scene.wallType : "";
      const key = [tag,fill,glow,finish].join("|");
      active.add(key);
      if (!materials.has(key)) materials.set(key,materialFor(tag,fill,glow));
      return materials.get(key);
    };
    for (const entry of materialBuckets.values()) {
      if (entry.positions.length < 9) continue;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(entry.positions, 3));
      geometry.computeVertexNormals();
      const material = acquire(entry.tag, entry.fill, entry.glowing);
      if (entry.tag === "angle") {
        material.polygonOffset = true;
        material.polygonOffsetFactor = -1;
        material.polygonOffsetUnits = -2;
      }
      if (entry.tag === "floor" || entry.tag === "wall") {
        const floor = entry.tag === "floor";
        finishSurface(material, geometry, profileCameraMatrix(scene.camera).invert(),
          floor ? scene.floorType : scene.wallType === "paint" ? null :
            scene.wallType === "concrete" ? "castConcrete" : scene.wallType,
          floor, engine.maps, scene.bounds, scene.tileGlossy);
      }
      const mesh = new THREE.Mesh(geometry, material);
      // Wallpaper/brick/concrete layers are visual decoration, not physical geometry.
      // Letting them cast shadows onto their own wall creates diagonal shadow acne.
      mesh.castShadow = entry.tag !== "shadow" && entry.tag !== "light" && entry.tag !== "wallFinish";
      // Fine Grilyato rails produce unstable shadow-map moiré on tall walls.
      // The walls already have baked directional shading from buildScene().
      mesh.receiveShadow = entry.tag === "floor" || entry.tag === "slab" || entry.tag === "plenum";
      dynamicGroup.add(mesh);
      resources.push(geometry);
    }
    for (const entry of lineBuckets.values()) {
      if (entry.positions.length < 9) continue;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(entry.positions, 3));
      geometry.computeVertexNormals();
      const material = acquire(entry.tag, entry.fill, false);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.castShadow = entry.tag === "hanger" || entry.tag === "barBottom";
      dynamicGroup.add(mesh);
      resources.push(geometry);
    }
    if (pool.count) {
      const mesh = pool.mesh;
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(profileCameraMatrix(scene.camera));
      mesh.matrixWorldNeedsUpdate = true;
      dynamicGroup.add(mesh);
    }
    for (const lamp of panelLights) dynamicGroup.add(lamp.light, lamp.target);
    for (const [key, material] of materials) {
      if (!active.has(key)) {
        material.dispose();
        materials.delete(key);
      }
    }

    return () => {
      world.remove(dynamicGroup);
      for (const geometry of resources) geometry.dispose();

    };
  }, [scene, onUnavailable, paused]);

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || paused) return;
    // Geometry is expressed in the original camera frame. Only move the eye between wall changes.
    const { camera } = engine;
    camera.matrixAutoUpdate = false;
    camera.matrix.identity();
    if (scene.viewMode === "outside") camera.matrix.copy(profileCameraMatrix(orbitCamera ?? scene.camera)).invert();
    camera.matrixWorldNeedsUpdate = true;
    // Reduce fragment work during a continuous orbit. Restore detail once motion stops.
    const now = performance.now();
    const moving = now - engine.lastDraw < 240;
    engine.lastDraw = now;
    const fullRatio = Math.min(window.devicePixelRatio || 1, 1.35);
    // Bound fragment shading during motion, including fullscreen on high-DPI displays.
    const pixels = engine.canvas.clientWidth * engine.canvas.clientHeight;
    const ratio = moving ? Math.min(fullRatio, 0.65, Math.sqrt(620000 / Math.max(1,pixels))) : fullRatio;
    if (engine.renderer.getPixelRatio() !== ratio) engine.renderer.setPixelRatio(ratio);
    engine.render();
    if (ratio === fullRatio) return;
    const restore = window.setTimeout(() => {
      engine.renderer.setPixelRatio(fullRatio);
      engine.render();
    }, 200);
    return () => window.clearTimeout(restore);
  }, [scene, orbitCamera, paused]);

  useEffect(() => () => {
    const engine = engineRef.current;
    if (engine) {
      engine.resizeObserver.disconnect();
      engine.canvas.removeEventListener("webglcontextlost", engine.onContextLost);
      for (const material of engine.materials.values()) material.dispose();
      for (const map of engine.maps.values()) map.dispose();
      engine.environment.dispose();
      engine.renderer.dispose();
      engineRef.current = null;
    }
    const mesh = profilePool.current?.mesh;
    mesh?.geometry.dispose();
    mesh?.material.dispose();
    mesh?.dispose();
    profilePool.current = undefined;
  }, []);

  return (
    <div
      className={cn("relative block w-full touch-none select-none overflow-hidden", className)}
      style={{
        aspectRatio: fillViewport ? "auto" : "3 / 2",
        backgroundColor: "#d9dfe0",
        backgroundImage: "radial-gradient(ellipse at 50% 38%, rgba(255,255,255,.78), transparent 72%), linear-gradient(180deg, #cdd5d7, #e6e9e9)",
        backgroundSize: "auto, 100% 100%",
      }}
      role="img"
      aria-label={ariaLabel}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onEndDrag}
      onPointerCancel={onEndDrag}
      onDoubleClick={onDoubleClick}
      onWheel={onWheelZoom ? (e) => { e.preventDefault(); onWheelZoom(e.deltaY); } : undefined}
    >
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" aria-hidden="true" />
    </div>
  );
}

function SceneCanvas(props: SceneCanvasProps) {
  const [unavailable, setUnavailable] = useState(false);
  const onUnavailable = useMemo(() => () => setUnavailable(true), []);
  return unavailable
    ? <SvgSceneCanvas {...props} scene={props.svgScene?.() ?? props.scene} />
    : <ThreeSceneCanvas {...props} onUnavailable={onUnavailable} />;
}

/* БЛОК: Карточка «3D-осмотр помещения» (Grilyato3DPreview) */
/** Keep first-person movement inside the room and a little clear of the walls. */
/** Start the walk camera in the broadest open part of the room, away from corners. */
function isWalkablePoint(point: RoomPoint, polygon: RoomPoint[], clearance: number): boolean {
  if (!pointInPolygon(point.x, point.y, polygon)) return false;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i], b = polygon[(i + 1) % polygon.length];
    const dx = b.x - a.x, dy = b.y - a.y;
    const t = clamp(((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
    if (Math.hypot(point.x - a.x - dx * t, point.y - a.y - dy * t) < clearance) return false;
  }
  return true;
}

function findWalkCameraStart(polygon: RoomPoint[]): RoomPoint {
  const xs = polygon.map((p) => p.x);
  const ys = polygon.map((p) => p.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  let best = findInteriorCenter(polygon);
  let bestClearance = -1;
  const steps = 32;
  for (let iy = 1; iy < steps; iy++) {
    for (let ix = 1; ix < steps; ix++) {
      const point = {
        x: minX + ((maxX - minX) * ix) / steps,
        y: minY + ((maxY - minY) * iy) / steps,
      };
      if (!pointInPolygon(point.x, point.y, polygon)) continue;
      let nearest = Infinity;
      for (let i = 0; i < polygon.length; i++) {
        const a = polygon[i], b = polygon[(i + 1) % polygon.length];
        const dx = b.x - a.x, dy = b.y - a.y;
        const t = clamp(((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
        nearest = Math.min(nearest, Math.hypot(point.x - a.x - dx * t, point.y - a.y - dy * t));
      }
      if (nearest > bestClearance) {
        best = point;
        bestClearance = nearest;
      }
    }
  }
  return best;
}

export default function Grilyato3DPreview({
  input,
  plan,
  viewMode: controlledViewMode,
  onChangeViewMode,
  wallType = DEFAULT_GRILYATO_WALL_TYPE,
  wallColorId = DEFAULT_GRILYATO_WALL_COLOR,
  floorType = DEFAULT_GRILYATO_FLOOR_TYPE,
  floorColorId = DEFAULT_GRILYATO_FLOOR_COLOR,
  tileGlossy = false,
  onChangeSurfaces,
  cellOptions = CELL_SIZES,
  colorOptions = COLORS,
  cellMm = 50,
  colorId = "black",
  onChangeCellMm,
  onChangeColorId,
  compact = false,
}: {
  input: CalcInput;
  plan: GrilyatoPlanLayout;
  viewMode?: Grilyato3DViewMode;
  onChangeViewMode?: (mode: Grilyato3DViewMode) => void;
  /** Отделка стен: кирпич, бетон, обои или краска. */
  wallType?: GrilyatoWallType;
  wallColorId?: string;
  floorType?: GrilyatoFloorType;
  floorColorId?: string;
  tileGlossy?: boolean;
  onChangeSurfaces?: (next: { wallType: GrilyatoWallType; wallColorId: string; floorType: GrilyatoFloorType; floorColorId: string; tileGlossy?: boolean }) => void;
  cellOptions?: typeof CELL_SIZES;
  colorOptions?: typeof COLORS;
  cellMm?: number;
  colorId?: string;
  onChangeCellMm?: (mm: number) => void;
  onChangeColorId?: (id: string) => void;
  compact?: boolean;
}) {
  const [internalViewMode, setInternalViewMode] = useState<Grilyato3DViewMode>("corner");
  const viewMode = controlledViewMode ?? internalViewMode;

  const [yaw, setYaw] = useState(0);
  const [pitch, setPitch] = useState(0);
  const [zoomed, setZoomed] = useState(false);
  const [fullscreenView, setFullscreenView] = useState<"inside" | "outside">("inside");
  const [walkPosition, setWalkPosition] = useState<RoomPoint | null>(null);
  const [walkYaw, setWalkYaw] = useState(0);
  const [walkPitch, setWalkPitch] = useState(0);
  /** Режим построения: idle — готовый потолок, auto — «Автоматически», manual — выбор кнопок элементов. */
  const [buildMode, setBuildMode] = useState<"idle" | "auto" | "manual">("idle");
  const [partsOpen, setPartsOpen] = useState(() => typeof window !== "undefined" && window.innerWidth >= 1024);
  const [finishOpen, setFinishOpen] = useState(false);
  const [gridOpen, setGridOpen] = useState(false);
  const [buildPlaying, setBuildPlaying] = useState(false);
  const [buildElapsedMs, setBuildElapsedMs] = useState(0);
  const [buildRunId, setBuildRunId] = useState(0);
  /** Включённые кнопками элементы и их локальный прогресс анимации 0..1 (остаются до повторного нажатия). */
  const [manualProgress, setManualProgress] = useState<Partial<Record<GrilyatoBuildStageId, number>>>({});
  const [lastManualStage, setLastManualStage] = useState<GrilyatoBuildStageId | null>(null);
  const [wheelZoom, setWheelZoom] = useState(1);
  const [orbitSpin, setOrbitSpin] = useState(false);
  /** Скорость автоматического вращения помещения (множитель базовой 42 °/с). */
  const [selectedSpeed, setSpinSpeed] = useState(0.25);
  const spinSpeed = clamp(selectedSpeed, 0.1, 1);
  const buildElapsedRef = useRef(0);
  const manualProgressRef = useRef<Partial<Record<GrilyatoBuildStageId, number>>>({});
  const walkPositionRef = useRef<RoomPoint | null>(null);
  walkPositionRef.current = walkPosition;
  const walkKeysRef = useRef(new Set<string>());
  const walkYawRef = useRef(0);
  walkYawRef.current = walkYaw;
  const wheelZoomRef = useRef(1);
  wheelZoomRef.current = wheelZoom;
  const wheelZoomTargetRef = useRef(1);
  const wheelZoomRafRef = useRef(0);
  const outline = useMemo(() => getRoomPolygon(input, plan), [input, plan]);

  /* В обычном (не полноэкранном) 3D-виде доступна только камера «Снаружи». */
  useEffect(() => {
    if (zoomed || viewMode === "outside") return;
    setInternalViewMode("outside");
    onChangeViewMode?.("outside");
  }, [zoomed, viewMode, onChangeViewMode]);
  const dragRef = useRef<{ x: number; y: number; yaw: number; pitch: number } | null>(null);
  // Вращение камеры на месте, пока включено автоматическое вращение.
  useEffect(() => {
    if (!zoomed || !orbitSpin) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(80, Math.max(0, now - last));
      last = now;
      if (fullscreenView === "inside") setWalkYaw(walkYawRef.current + (dt / 1000) * 42 * spinSpeed);
      else setYaw((v) => v + (dt / 1000) * 42 * spinSpeed);
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [zoomed, orbitSpin, spinSpeed, fullscreenView]);

  const toggleOrbitSpin = () => {
    setOrbitSpin((v) => !v);
  };

  const handleWheelZoom = (deltaY: number) => {
    // Exponential wheel scaling with a short eased transition avoids the old stepped 11% jumps.
    wheelZoomTargetRef.current = clamp(
      wheelZoomTargetRef.current * Math.exp(-deltaY * 0.00115),
      GRILYATO_3D_WHEEL_ZOOM_MIN,
      GRILYATO_3D_WHEEL_ZOOM_MAX,
    );
    if (wheelZoomRafRef.current) return;
    let last = performance.now();
    const animateZoom = (now: number) => {
      const dt = Math.min(50, Math.max(0, now - last));
      last = now;
      const current = wheelZoomRef.current;
      const target = wheelZoomTargetRef.current;
      const next = current + (target - current) * (1 - Math.exp(-dt / 85));
      if (Math.abs(target - next) < 0.002) {
        wheelZoomRafRef.current = 0;
        wheelZoomRef.current = target;
        setWheelZoom(target);
        return;
      }
      wheelZoomRef.current = next;
      setWheelZoom(next);
      wheelZoomRafRef.current = window.requestAnimationFrame(animateZoom);
    };
    wheelZoomRafRef.current = window.requestAnimationFrame(animateZoom);
  };

  const timeline = useMemo(() => getBuildAnimationTimeline(plan), [plan]);
  const totalAnimMs = useMemo(
    () => timeline.reduce((acc, st) => acc + st.durationMs, 0),
    [timeline],
  );

  const hasManualAnimating =
    buildMode === "manual" &&
    Object.values(manualProgress).some((v) => v !== undefined && v < 1);

  const buildAnim = useMemo(() => {
    if (!zoomed || buildMode === "idle") return null;
    if (buildMode === "manual") return buildManualAnimState(plan, manualProgress, lastManualStage);
    return computeBuildAnimState(plan, buildElapsedMs, null);
  }, [zoomed, buildMode, plan, manualProgress, lastManualStage, buildElapsedMs]);

  useEffect(() => {
    if (!zoomed) {
      buildElapsedRef.current = 0;
      manualProgressRef.current = {};
      setBuildMode("idle");
      setBuildPlaying(false);
      setBuildElapsedMs(0);
      setManualProgress({});
      setLastManualStage(null);
      setOrbitSpin(false);
      walkKeysRef.current.clear();
      return;
    }
    let raf = 0;
    let last = 0;
    const directions = new Set(["arrowup", "arrowdown", "arrowleft", "arrowright"]);
    const frame = (now: number) => {
      raf = 0;
      const keys = walkKeysRef.current;
      if (!keys.size || fullscreenView !== "inside") return;
      const dt = last ? Math.min(0.06, (now - last) / 1000) : 1 / 60;
      last = now;
      const current = walkPositionRef.current ?? findWalkCameraStart(outline);
      const angle = (walkYawRef.current * Math.PI) / 180;
      const fx = Math.cos(angle), fz = Math.sin(angle), rx = -fz, rz = fx;
      const forward = Number(keys.has("arrowup")) - Number(keys.has("arrowdown"));
      const strafe = Number(keys.has("arrowright")) - Number(keys.has("arrowleft"));
      const magnitude = Math.hypot(forward, strafe) || 1;
      const speed = keys.has("shift") ? 3.2 : 1.4;
      const dx = (fx * forward + rx * strafe) / magnitude * speed * dt;
      const dz = (fz * forward + rz * strafe) / magnitude * speed * dt;
      // Sweep in short segments so a fast frame cannot tunnel through a thin wall corner.
      const stepCount = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.035));
      const stepX = dx / stepCount, stepZ = dz / stepCount;
      let next = current;
      for (let step = 0; step < stepCount; step++) {
        const candidate = { x: next.x + stepX, y: next.y + stepZ };
        if (isWalkablePoint(candidate, outline, 0.6)) {
          next = candidate;
          continue;
        }
        // Slide along either face of a corner, keeping the same 60 cm clearance.
        const slideX = { x: next.x + stepX, y: next.y };
        const slideZ = { x: next.x, y: next.y + stepZ };
        const slide = isWalkablePoint(slideX, outline, 0.6) ? slideX : isWalkablePoint(slideZ, outline, 0.6) ? slideZ : null;
        if (!slide) break;
        next = slide;
      }
      if (next.x !== current.x || next.y !== current.y) {
        walkPositionRef.current = next;
        setWalkPosition(next);
      }
      raf = window.requestAnimationFrame(frame);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") { setZoomed(false); return; }
      if (fullscreenView !== "inside") return;
      const target = e.target as HTMLElement | null;
      if (target?.isContentEditable || target?.closest("input, textarea, select")) return;
      const key = e.key.toLowerCase();
      if (!directions.has(key) && key !== "shift") return;
      e.preventDefault(); walkKeysRef.current.add(key);
      if (!raf) raf = window.requestAnimationFrame(frame);
    };
    const onKeyUp = (e: KeyboardEvent) => { walkKeysRef.current.delete(e.key.toLowerCase()); };
    const clearKeys = () => walkKeysRef.current.clear();
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", clearKeys);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", clearKeys);
      walkKeysRef.current.clear();
      if (raf) window.cancelAnimationFrame(raf);
      document.body.style.overflow = prev;
    };
  }, [zoomed, outline, fullscreenView]);

  // Автоматическая последовательная анимация всего потолка («Автоматически»)
  useEffect(() => {
    if (!zoomed || buildMode !== "auto" || !buildPlaying) return;
    if (totalAnimMs <= 0) {
      setBuildPlaying(false);
      return;
    }
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(80, Math.max(0, now - last));
      last = now;
      const next = Math.min(totalAnimMs, buildElapsedRef.current + dt);
      buildElapsedRef.current = next;
      setBuildElapsedMs(next);
      if (next >= totalAnimMs) {
        setBuildPlaying(false);
        return;
      }
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [zoomed, buildMode, buildPlaying, totalAnimMs, buildRunId]);

  // Анимация добавленных вручную элементов (каждый строится 0→1 и остаётся на сцене)
  useEffect(() => {
    if (!zoomed || !hasManualAnimating) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(80, Math.max(0, now - last));
      last = now;
      const prev = manualProgressRef.current;
      const next: Partial<Record<GrilyatoBuildStageId, number>> = { ...prev };
      let stillRunning = false;
      for (const key of Object.keys(prev) as GrilyatoBuildStageId[]) {
        const cur = prev[key];
        if (cur === undefined || cur >= 1) continue;
        const dur = GRILYATO_STAGE_DETAILS[key].durationMs;
        const updated = Math.min(1, cur + dt / dur);
        next[key] = updated;
        if (updated < 1) stillRunning = true;
      }
      manualProgressRef.current = next;
      setManualProgress(next);
      if (stillRunning) {
        raf = window.requestAnimationFrame(tick);
      }
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [zoomed, hasManualAnimating]);

  const startAutoBuild = () => {
    buildElapsedRef.current = 0;
    manualProgressRef.current = {};
    setManualProgress({});
    setLastManualStage(null);
    setBuildElapsedMs(0);
    setBuildMode("auto");
    setBuildPlaying(true);
    setBuildRunId((n) => n + 1);
  };

  /** Переключает элемент в ручном построении: при первом нажатии строит и оставляет, при повторном — убирает. */
  const toggleStageBuild = (id: GrilyatoBuildStageId) => {
    setBuildPlaying(false);
    const base = buildMode === "manual" ? manualProgressRef.current : {};
    const next: Partial<Record<GrilyatoBuildStageId, number>> = { ...base };
    if (next[id] !== undefined) {
      delete next[id];
      manualProgressRef.current = next;
      setManualProgress(next);
      if (lastManualStage === id) setLastManualStage(null);
    } else {
      next[id] = 0;
      manualProgressRef.current = next;
      setManualProgress(next);
      setLastManualStage(id);
    }
    setBuildMode("manual");
  };

  const resetBuildAnim = () => {
    buildElapsedRef.current = 0;
    manualProgressRef.current = {};
    setManualProgress({});
    setLastManualStage(null);
    setBuildPlaying(false);
    setBuildMode("idle");
    setBuildElapsedMs(0);
  };

  const styleOpts = useMemo(
    () => ({ wallType, wallColorId, floorType, floorColorId, tileGlossy, wheelZoom: zoomed ? wheelZoom : 1, webgl: true }),
    [wallType, wallColorId, floorType, floorColorId, tileGlossy, wheelZoom, zoomed],
  );

  const walkCamera = zoomed && fullscreenView === "inside"
    ? {
        position: walkPosition ?? findInteriorCenter(outline),
        yaw: walkYaw,
        pitch: walkPitch,
      }
    : null;
  const renderViewMode: Grilyato3DViewMode = zoomed ? fullscreenView === "inside" ? "center" : "outside" : viewMode;
  const orbitCamera = useMemo(() => (zoomed ? fullscreenView === "outside" : viewMode === "outside")
    ? exteriorCamera(outline, clamp(plan.lengthMm / 1000, 0.3, 200),
        clamp(plan.widthMm / 1000, 0.3, 200), ROOM_HEIGHT_M + clamp(input.hangerLen / 1000, 0.12, 2.5), yaw)
    : undefined, [outline, plan, input.hangerLen, yaw, viewMode, zoomed, fullscreenView]);
  const visibleKey = orbitCamera ? outline.map((a, i) => {
    const b = outline[(i + 1) % outline.length];
    const n = outwardEdgeNormal(outline, i);
    return n.x * (orbitCamera.pos[0] - (a.x + b.x) / 2) +
      n.y * (orbitCamera.pos[2] - (a.y + b.y) / 2) > 0.002 ? "1" : "0";
  }).join("") : walkCamera
    ? `${walkCamera.position.x}:${walkCamera.position.y}:${walkCamera.yaw}:${walkCamera.pitch}`
    : yaw;
  const makeSvgScene = (anim?: GrilyatoBuildAnimState | null) =>
    buildScene(input, plan, zoomed && fullscreenView === "inside" ? walkYaw : yaw, zoomed && fullscreenView === "inside" ? walkPitch : pitch, renderViewMode, "1x", {...styleOpts, webgl:false}, anim, walkCamera);
  const makeScene = () => buildScene(input, plan, zoomed && fullscreenView === "inside" ? walkYaw : yaw, zoomed && fullscreenView === "inside" ? walkPitch : pitch, renderViewMode, "1x", styleOpts, null, walkCamera);
  // Outside, no near-plane clipping occurs. Reuse buffers until another wall opens.
  const scene = useMemo(
    makeScene,
    [input, plan, visibleKey, pitch, walkYaw, walkPitch, walkPosition, zoomed, renderViewMode, styleOpts],
  );
  const fullScene = useMemo(
    () =>
      buildAnim
        ? buildScene(input, plan, zoomed && fullscreenView === "inside" ? walkYaw : yaw, zoomed && fullscreenView === "inside" ? walkPitch : pitch, renderViewMode, "1x", styleOpts, buildAnim, walkCamera)
        : scene,
    [buildAnim, input, plan, yaw, pitch, walkYaw, walkPitch, walkCamera, zoomed, renderViewMode, styleOpts, scene],
  );
  const cameraLabel = zoomed ? fullscreenView === "inside" ? "Внутри · свободный осмотр" : "Снаружи · обзор вокруг комнаты" : VIEW_LABELS[viewMode];

  const openWalkView = () => {
    setPartsOpen(false);
    setFullscreenView("inside");
    const start = findWalkCameraStart(outline);
    const target = findInteriorCenter(outline);
    const startYaw = (Math.atan2(target.y - start.y, target.x - start.x) * 180) / Math.PI;
    // Start in the broadest part of the room with a balanced view of the ceiling and floor.
    const far = Math.max(0.35, Math.hypot(target.x - start.x, target.y - start.y));
    const dCenter = Math.max(0.25, far * 0.72);
    const aimCeil = Math.atan2(1.5, dCenter);
    const vHalf = Math.atan2(VIEW_H / 2, FOCAL_INSIDE_1X * wheelZoomRef.current);
    const lo = Math.atan2(1.5, far) - vHalf + 0.04;
    const hi = Math.atan2(-1.5, far) + vHalf - 0.04;
    let startPitch = lo <= hi ? clamp(aimCeil * 0.72, lo, hi) : Math.max(lo, aimCeil * 0.85);
    startPitch = clamp(startPitch, 0.08, 1.05);
    walkPositionRef.current = start;
    walkYawRef.current = startYaw;
    setWalkPosition(start);
    setWalkYaw(startYaw);
    setWalkPitch(startPitch);
    setZoomed(true);
  };

  const onPointerDown = (e: ReactPointerEvent<Element>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      x: e.clientX,
      y: e.clientY,
      yaw: zoomed && fullscreenView === "inside" ? walkYaw : yaw,
      pitch: zoomed && fullscreenView === "inside" ? walkPitch : pitch,
    };
  };

  const moveFrame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(moveFrame.current), []);
  const onPointerMove = (e: ReactPointerEvent<Element>) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    cancelAnimationFrame(moveFrame.current);
    moveFrame.current = requestAnimationFrame(() => {
      if (zoomed && fullscreenView === "inside") {
        const nextYaw = d.yaw + dx * 0.24;
        const nextPitch = clamp(d.pitch - dy * 0.0025, -0.75, 0.75);
        walkYawRef.current = nextYaw;
        setWalkYaw(nextYaw);
        setWalkPitch(nextPitch);
      } else if (!zoomed && viewMode === "center") {
        setYaw(d.yaw + dx * 0.34);
        setPitch(clamp(d.pitch - dy * 0.0032, -1.05, 1.05));
      } else if ((zoomed && fullscreenView === "outside") || viewMode === "outside") {
        // Только вращение влево/вправо — вверх/вниз просмотра нет
        setYaw(d.yaw - dx * 0.36);
      } else {
        setYaw(clamp(d.yaw + dx * 0.3, -68, 68));
        setPitch(clamp(d.pitch - dy * 0.0028, -0.78, 0.85));
      }
    });
  };

  const endDrag = () => {
    dragRef.current = null;
  };

  const resetView = () => {
    if (zoomed && fullscreenView === "inside") {
      setWalkPitch(0);
      return;
    }
    setYaw(0);
    setPitch(0);
  };
  const cameraSelector = (
    null
  );

  return (
    <>
      <div
        className="calc-visual-card overflow-hidden rounded-2xl border border-line bg-white shadow-[0_2px_20px_rgba(20,25,27,0.04)] animate-scheme-in"
        data-testid="grilyato-3d-card"
      >
        {/* Шапка карточки 3D-вида */}
        <div
          className={cn(
            "flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-b border-line",
            compact ? "px-3 py-2 lg:px-4" : "px-4 py-3 lg:px-5",
          )}
        >
          <div className="flex flex-wrap items-center gap-2">
            <Box size={16} strokeWidth={2.3} className="text-graphite/55" />
            <span className={cn("font-extrabold text-graphite", compact ? "text-[13px]" : "text-[14.5px]")}>
              3D
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={openWalkView}
              title="Открыть свободный осмотр на весь экран"
              aria-label="Открыть 3D-вид на весь экран"
              className="inline-flex h-9 items-center gap-2 rounded-xl border border-graphite/15 bg-graphite px-3.5 text-xs font-extrabold text-white shadow-sm transition-all hover:-translate-y-px hover:bg-graphite/90 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pro"
            >
              <Maximize2 size={15} strokeWidth={2.4} />
              <span>На весь экран</span>
            </button>
          </div>
        </div>

        {/* Переключатель камеры и масштаба */}
        {cameraSelector}

        {/* 3D-чертёж (без нижней информационной полосы под визуализацией) */}
        <div className="relative bg-white">
          <SceneCanvas
            paused={zoomed} scene={scene} orbitCamera={orbitCamera} svgScene={() => makeSvgScene()}
            ariaLabel={`3D-вид помещения (${cameraLabel}) с потолком Грильято`}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onEndDrag={endDrag}
            onDoubleClick={resetView}
            /* Колесо мыши в карточке не масштабирует сцену: карточка закреплена при прокрутке, и колесо
               над ней должно просто листать страницу (как над планом фасада на «Сайдинге»).
               Масштаб колесом работает в полноэкранном окне. */
            className={cn("ceiling-3d-fit", compact ? "max-h-[440px]" : "max-h-[540px]")}
          />

        </div>
      </div>

      {/* Полноэкранный 3D-просмотр */}
      {/* Полноэкранное окно вынесено в document.body: карточка 3D-вида стоит в закреплённом при прокрутке
          блоке, и без выноса окно оказалось бы под шапкой сайта */}
      {zoomed && createPortal(
        <div
          className="fixed inset-0 z-[100] flex flex-col bg-graphite"
          role="dialog"
          aria-modal="true"
          aria-label="3D-вид помещения на весь экран"
          onClick={() => setZoomed(false)}
        >
          <div className="flex min-h-0 flex-1 flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="relative z-20 flex flex-wrap items-center gap-2 bg-graphite px-3 py-2.5 text-xs font-bold text-white shadow-md sm:px-5" data-testid="grilyato-3d-fullscreen-bar">
              <div className="flex rounded-xl bg-black/25 p-1" role="group" aria-label="Режим осмотра">
                {(["inside", "outside"] as const).map(mode => (
                  <button key={mode} type="button" aria-pressed={fullscreenView === mode}
                    onClick={() => {
                      if (fullscreenView === mode) return;
                      setFullscreenView(mode);
                      setOrbitSpin(false);
                      walkKeysRef.current.clear();
                      wheelZoomRef.current = wheelZoomTargetRef.current = 1;
                      setWheelZoom(1);
                    }}
                    className={cn("flex h-8 items-center gap-2 rounded-lg px-3 transition-colors", fullscreenView === mode ? "bg-white text-graphite" : "text-white/70 hover:bg-white/10")}>
                    {mode === "inside" ? <><Footprints size={16}/>Внутри</> : <><Box size={16}/>Снаружи</>}
                  </button>
                ))}
              </div>
              <button type="button" aria-pressed={orbitSpin} onClick={toggleOrbitSpin} data-testid="grilyato-3d-orbit-spin"
                className={cn("flex h-10 items-center gap-2 rounded-xl border px-3 transition-colors", orbitSpin ? "border-pro bg-pro text-graphite" : "border-white/20 hover:bg-white/10")}>
                {orbitSpin ? <Square size={13} fill="currentColor"/> : <RotateCw size={16}/>}
                {orbitSpin ? "Стоп" : "Автоповорот"}
              </button>
              <label className="flex items-center gap-2 px-1 text-white/80">
                <input type="range" min={0.1} max={1} step={0.05} value={spinSpeed}
                  onChange={e => setSpinSpeed(Number(e.target.value))}
                  aria-label="Скорость автоповорота" data-testid="grilyato-3d-spin-speed"
                  className="w-20 cursor-pointer accent-pro"/>
                <span className="w-10 tabular-nums">{spinSpeed.toLocaleString("ru-RU")}×</span>
              </label>
              <button type="button" aria-expanded={finishOpen} onClick={() => { setFinishOpen((v) => !v); setGridOpen(false); }}
                className={cn("flex h-10 items-center gap-2 rounded-xl border px-3", finishOpen ? "border-white bg-white text-graphite" : "border-white/20 hover:bg-white/10")}>
                Отделка <ChevronDown size={15} className={finishOpen ? "rotate-180" : ""}/>
              </button>
              <button type="button" aria-expanded={gridOpen} onClick={() => { setGridOpen((v) => !v); setFinishOpen(false); }}
                className={cn("flex h-10 items-center gap-2 rounded-xl border px-3", gridOpen ? "border-white bg-white text-graphite" : "border-white/20 hover:bg-white/10")}>
                Ячейка и цвет <ChevronDown size={15} className={gridOpen ? "rotate-180" : ""}/>
              </button>
              <div className="ml-auto flex items-center gap-2">
                <button type="button" data-testid="grilyato-3d-auto-build"
                  onClick={() => {setPartsOpen(false); if (buildPlaying) resetBuildAnim(); else startAutoBuild();}}
                  className="flex h-10 items-center gap-2 rounded-xl bg-pro px-3 text-graphite hover:bg-pro-soft">
                  {buildPlaying ? <><Square size={13} fill="currentColor"/>Остановить монтаж</> : <><Play size={14} fill="currentColor"/>Показать монтаж</>}
                </button>
                <button type="button" aria-expanded={partsOpen} onClick={() => setPartsOpen(v => !v)}
                  className={cn("flex h-10 items-center gap-2 rounded-xl border px-3", partsOpen ? "border-white bg-white text-graphite" : "border-white/20 hover:bg-white/10")}>
                  <Layers size={16}/>Детали{buildMode === "manual" && ` · ${Object.keys(manualProgress).length}`}
                  <ChevronDown size={15} className={partsOpen ? "rotate-180" : ""}/>
                </button>
                <button type="button" onClick={() => setZoomed(false)} aria-label="Закрыть" className="grid size-10 place-items-center rounded-xl hover:bg-white/10"><X size={20}/></button>
              </div>
            </div>

            <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-white">
              {gridOpen && onChangeCellMm && onChangeColorId && (
                <aside data-testid="grilyato-3d-grid-control" aria-label="Размер ячейки и цвет профилей" className="absolute left-3 top-3 z-10 w-72 max-w-[94%] rounded-2xl bg-white p-3 text-graphite shadow-xl ring-1 ring-black/10">
                  <div className="mb-2 flex items-center justify-between px-1"><strong className="text-sm">Потолок Грильято</strong><button type="button" aria-label="Закрыть настройки ячейки и цвета" className="rounded-lg p-2 hover:bg-smoke" onClick={() => setGridOpen(false)}><X size={16}/></button></div>
                  <div className="mb-1.5 text-[11px] font-extrabold uppercase tracking-wider text-graphite/50">Размер ячейки, мм</div>
                  <div className="grid grid-cols-3 gap-1 rounded-xl bg-smoke p-1" role="group" aria-label="Размер ячейки">
                    {cellOptions.map((cell) => <button key={cell.mm} type="button" aria-pressed={cellMm === cell.mm} onClick={() => onChangeCellMm(cell.mm)} className={cn("rounded-lg px-1 py-2 text-xs font-extrabold", cellMm === cell.mm ? "bg-graphite text-white" : "text-graphite/65 hover:bg-white")}>{cell.label}</button>)}
                  </div>
                  <div className="mb-1.5 mt-3 text-[11px] font-extrabold uppercase tracking-wider text-graphite/50">Цвет профилей</div>
                  <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Цвет профилей">
                    {colorOptions.map((color) => <button key={color.id} type="button" aria-pressed={colorId === color.id} onClick={() => onChangeColorId(color.id)} className={cn("flex flex-col items-center gap-1 rounded-lg border py-2 transition-colors", colorId === color.id ? "border-graphite bg-smoke" : "border-line hover:border-graphite/40")}><span className={cn("size-6 rounded-full border border-graphite/15", colorId === color.id && "ring-2 ring-pro")} style={{ background: color.hex }}/><span className="text-[10px] font-bold leading-none">{color.name}</span><span className="text-[9px] text-graphite/45 leading-none">{color.ral}</span></button>)}
                  </div>
                </aside>
              )}
              {finishOpen && onChangeSurfaces && (
                <aside data-testid="grilyato-3d-finish-control" aria-label="Отделка помещения" className="absolute left-3 top-3 z-10 max-h-[calc(100%-1.5rem)] w-80 max-w-[94%] overflow-y-auto overscroll-contain rounded-2xl bg-white p-3 text-graphite shadow-xl ring-1 ring-black/10">
                  <div className="mb-2 flex items-center justify-between px-1"><strong className="text-sm">Отделка помещения</strong><button type="button" aria-label="Закрыть отделку" className="rounded-lg p-2 hover:bg-smoke" onClick={() => setFinishOpen(false)}><X size={16}/></button></div>
                  <div data-testid="grilyato-3d-wall-colors">
                    <div className="mb-1 flex items-baseline justify-between gap-2"><span className="text-[11px] font-extrabold uppercase tracking-wider text-graphite/50">Стены</span><span className="text-[10.5px] font-semibold text-graphite/45">{getGrilyatoWallColor(wallColorId).name}</span></div>
                    <div className="grid grid-cols-4 gap-1 rounded-xl bg-smoke p-1" role="group" aria-label="Отделка стен" data-testid="grilyato-3d-wall-types">
                      {GRILYATO_WALL_TYPES.map((wt) => <button key={wt.id} type="button" aria-pressed={wallType === wt.id} onClick={() => onChangeSurfaces({ wallType: wt.id, wallColorId, floorType, floorColorId })} className={cn("rounded-lg px-1.5 py-1 text-[11px] font-extrabold", wallType === wt.id ? "bg-graphite text-white" : "text-graphite/65 hover:bg-white")}>{wt.label}</button>)}
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-1 rounded-lg border border-line bg-white px-2 py-1.5" role="radiogroup" aria-label="Цвет стен">
                      {GRILYATO_WALL_COLORS.map((c) => <button key={c.id} type="button" role="radio" aria-checked={wallColorId === c.id} aria-label={`Цвет стен: ${c.name}`} title={c.name} onClick={() => onChangeSurfaces({ wallType, wallColorId: c.id, floorType, floorColorId })} className={cn("h-[18px] w-[18px] rounded-full border border-graphite/15", wallColorId === c.id && "scale-110 ring-2 ring-pro")} style={{ background: c.hex }}/>) }
                    </div>
                  </div>
                  <div className="mt-3" data-testid="grilyato-3d-floor">
                    <div className="mb-1 flex items-baseline justify-between gap-2"><span className="text-[11px] font-extrabold uppercase tracking-wider text-graphite/50">Пол</span><span className="text-[10.5px] font-semibold text-graphite/45">{getGrilyatoFloorColor(floorColorId).name}</span></div>
                    <div className="grid grid-cols-3 gap-1 rounded-xl bg-smoke p-1" role="group" aria-label="Покрытие пола">
                      {GRILYATO_FLOOR_TYPES.map((ft) => <button key={ft.id} type="button" aria-pressed={floorType === ft.id} onClick={() => onChangeSurfaces({ wallType, wallColorId, floorType: ft.id, floorColorId })} className={cn("rounded-lg px-1.5 py-1 text-[11px] font-extrabold", floorType === ft.id ? "bg-graphite text-white" : "text-graphite/65 hover:bg-white")}>{ft.label}</button>)}
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-1 rounded-lg border border-line bg-white px-2 py-1.5" role="radiogroup" aria-label="Цвет пола">
                      {GRILYATO_FLOOR_COLORS.map((c) => <button key={c.id} type="button" role="radio" aria-checked={floorColorId === c.id} aria-label={`Цвет пола: ${c.name}`} title={c.name} onClick={() => onChangeSurfaces({ wallType, wallColorId, floorType, floorColorId: c.id })} className={cn("h-[18px] w-[18px] rounded-full border border-graphite/15", floorColorId === c.id && "scale-110 ring-2 ring-pro")} style={{ background: c.hex }}/>) }
                    </div>
                  </div>
                  {floorType === "tile" && <div className="mt-3 grid grid-cols-2 gap-1 rounded-lg border border-line bg-smoke p-1" role="group" aria-label="Поверхность керамогранита">{[false,true].map((glossy) => <button key={String(glossy)} type="button" aria-pressed={Boolean(tileGlossy) === glossy} onClick={() => onChangeSurfaces({ wallType, wallColorId, floorType, floorColorId, tileGlossy: glossy })} className={cn("rounded-md py-1.5 text-xs font-bold", Boolean(tileGlossy) === glossy ? "bg-graphite text-white" : "text-graphite/70 hover:bg-white")}>{glossy ? "Глянцевый" : "Матовый"}</button>)}</div>}
                </aside>
              )}
              {partsOpen && (
                <aside data-testid="grilyato-3d-build-control" aria-label="Ручная сборка" className="absolute right-3 top-3 z-10 max-h-[calc(100%-1.5rem)] w-72 max-w-[94%] overflow-y-auto overscroll-contain rounded-2xl bg-white p-3 text-graphite shadow-xl ring-1 ring-black/10">
                  <div className="flex items-center justify-between px-1">
                    <strong className="text-sm">Собрать по деталям</strong>
                    <button type="button" aria-label="Свернуть детали" className="rounded-lg p-2 hover:bg-smoke" onClick={() => setPartsOpen(false)}><X size={16}/></button>
                  </div>
                  <button type="button" data-testid="grilyato-3d-build-reset" onClick={resetBuildAnim}
                    aria-pressed={buildMode !== "manual" && !buildPlaying}
                    className="mt-1 flex h-10 w-full items-center gap-2 rounded-xl border border-line px-3 text-xs font-bold hover:bg-smoke aria-pressed:bg-graphite aria-pressed:text-white">
                    <Layers size={16}/>Весь потолок
                    {buildMode !== "manual" && !buildPlaying && <Check size={16} className="ml-auto text-pro"/>}
                  </button>
                  {partGroups.map(group => (
                    <div key={group.title} className="mt-3">
                      <h3 className="mb-1 px-2 text-[10px] font-extrabold uppercase tracking-widest text-graphite/55">{group.title}</h3>
                      {group.items.map(([id,label,Icon]) => {
                        const active = buildMode === "manual" && manualProgress[id] !== undefined;
                        const available = grilyatoStageHasElements(plan,id);
                        return <button key={id} type="button" disabled={!available} aria-pressed={active}
                          data-testid={`grilyato-3d-build-stage-${id}`} onClick={() => toggleStageBuild(id)}
                          title={!available ? "Нет в текущем плане" : active ? "Убрать из сборки" : buildMode === "manual" ? "Добавить в сборку" : "Показать только эту деталь"}
                          className="flex min-h-9 w-full items-center gap-3 rounded-lg px-2 text-left text-xs font-semibold transition-colors hover:bg-smoke disabled:opacity-40 aria-pressed:bg-pro/20">
                          <Icon size={17} strokeWidth={1.7}/>{label}
                          <span className={cn("ml-auto grid size-6 place-items-center rounded-md", active ? "bg-pro" : "bg-smoke")}>
                            {!available ? "—" : active ? <Check size={15}/> : <Plus size={14}/>}
                          </span>
                        </button>;
                      })}
                    </div>
                  ))}
                </aside>
              )}
              <SceneCanvas
                scene={fullScene} svgScene={() => makeSvgScene(buildAnim)}
                ariaLabel={`3D-вид помещения (${cameraLabel}) на весь экран`}
                orbitCamera={fullscreenView === "outside" ? orbitCamera : undefined}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onEndDrag={endDrag}
                onDoubleClick={resetView}
                onWheelZoom={handleWheelZoom}
                className="h-full max-h-full w-full"
                fillViewport
              />

              {buildAnim && buildAnim.activeStage !== "done" && (
                <div
                  className="pointer-events-none absolute top-3 left-1/2 flex w-max max-w-[92%] -translate-x-1/2 flex-col gap-1.5 rounded-xl bg-graphite/90 px-3.5 py-2 text-white shadow-lg backdrop-blur-sm"
                  role="status"
                  aria-live="polite"
                  data-testid="grilyato-3d-build-status"
                >
                  <div className="flex items-center justify-between gap-4 text-[11.5px] font-bold">
                    <span className="text-pro tabular">
                      {buildMode === "manual"
                        ? buildAnim.activeStage !== "done"
                          ? "Построение"
                          : buildAnim.stageIndex > 0
                            ? `Выбрано ${buildAnim.stageIndex}/${buildAnim.stageCount}`
                            : "Пусто"
                        : buildAnim.activeStage === "done"
                          ? "Готово"
                          : `Этап ${buildAnim.stageIndex}/${buildAnim.stageCount}`}
                    </span>
                    <span className="truncate">{buildAnim.stageLabel}</span>
                  </div>
                  <div className="h-1.5 w-full min-w-[200px] overflow-hidden rounded-full bg-white/15">
                    <div
                      className="h-full rounded-full bg-pro transition-[width] duration-75"
                      style={{ width: `${Math.round(buildAnim.totalProgress * 100)}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
