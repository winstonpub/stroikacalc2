import { finishTile } from "./ArmstrongTileSurface";
import { emitEuroHanger } from "./EuroHanger3D";
/* ============================================================================
 * ФАЙЛ: src/components/Armstrong3D.tsx — 3D-вид помещения с потолком Армстронг
 * ЗА ЧТО ОТВЕЧАЕТ: Строит перспективный 3D-вид помещения (прямоугольного или произвольного
 *   контура) с потолком Армстронг — так же, как Grilyato3D.tsx, но с другой геометрией потолка:
 *   — плиты 600×600 — сплошные панели толщиной 5 мм (все плиты приняты одинаковыми по толщине,
 *     на визуализации разница реальных толщин не видна);
 *   — каркас — Т-профиль в форме перевёрнутой буквы «Т»: тонкая вертикальная стенка 2 мм
 *     (листовая сталь) и плоская полка 24 мм внизу, на которую с двух сторон ложатся плиты;
 *     несущая 3,7 м — высота 38 мм, поперечные 1,2 / 0,6 м — 29 мм;
 *   — несущие 3,7 м идут с шагом 1,2 м, евро-подвесы — на линиях несущих (шаг ≤ 1,2 м),
 *     пристенный угол 19×19 — по периметру;
 *   — три режима осмотра («Из угла», «По центру», «Снаружи»), масштаб «1x»/«0.5x»,
 *     полноэкранный режим, отделка и цвет стен, покрытие/цвет пола — те же, что в Грильято
 *     (рисунок отделки стен строит общий модуль src/components/WallFinish3D.ts).
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Параметры помещения и длина подвеса — из input; контур, сетка
 *   модулей, несущие, поперечные, подвесы — из plan (src/data/armstrongPlan.ts).
 * КАК ИЗМЕНИТЬ: Сечение профиля и толщина плиты — константы ARMSTRONG_*_MM в src/data/armstrongPlan.ts;
 *   цвета — палитра ARMSTRONG_PALETTE ниже.
 * ========================================================================= */

import { useEffect, useId, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import * as THREE from "three";
import { Box, Check, ChevronDown, Compass, Eye, Footprints, Layers, Maximize2, Play, RotateCw, ScanEye, Square, X, Plus, Lightbulb, Ruler, CornerDownRight, ArrowDownToLine } from "lucide-react";
import {
  DEFAULT_GRILYATO_FLOOR_COLOR,
  DEFAULT_GRILYATO_FLOOR_TYPE,
  DEFAULT_GRILYATO_WALL_COLOR,
  DEFAULT_GRILYATO_WALL_TYPE,
  GRILYATO_FLOOR_COLORS,
  GRILYATO_FLOOR_TYPES,
  GRILYATO_WALL_COLORS,
  GRILYATO_WALL_TYPES,
  getGrilyatoFloorColor,
  getGrilyatoWallColor,
  type CalcInput,
  type Grilyato3DViewMode,
  type Grilyato3DZoom,
  type GrilyatoFloorType,
  type GrilyatoPlanLayout,
  type GrilyatoWallType,
} from "../data/grilyato";
import {
  ARMSTRONG_ANGLE_HEIGHT_MM,
  ARMSTRONG_CROSS_HEIGHT_MM,
  ARMSTRONG_MAIN_HEIGHT_MM,
  ARMSTRONG_PROFILE_FLANGE_MM,
  ARMSTRONG_PROFILE_WEB_MM,
  ARMSTRONG_TILE_THICKNESS_MM,
} from "../data/armstrongPlan";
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
  signedPolygonArea,
  triangulatePolygon,
  type RoomPoint,
  type VisibleWallSpan,
} from "../data/roomPolygon";
import { isPerforatedArmstrongTile, type ArmstrongTile } from "../data/armstrong";
import {
  LuminaireDefs, LUMINAIRE_INSET_M, LUMINAIRE_THICKNESS_M,
  LUMINAIRE_BODY_FILL, LUMINAIRE_SIDE_FILL, LUMINAIRE_SIDE_STROKE,
  LUMINAIRE_BACK, LUMINAIRE_DIFFUSER,
} from "./Luminaire3D";
import { emitFloorTrim, addTubeSegment, makeStudioEnvironment, materialFor, profileCameraMatrix, exteriorCamera } from "./Grilyato3D";
import { finishSurface } from "./GrilyatoSurfaces";
import { buildWallFinish, wallFinishScale } from "./WallFinish3D";
import { loadGrilyato3DZoom, saveGrilyato3DZoom } from "../utils/calcStorage";
import { cn } from "../utils/cn";

/* БЛОК: Параметры камеры и холста (идентичны Grilyato3D.tsx, чтобы оба 3D-вида вели себя одинаково) */
const VIEW_W = 900;
const VIEW_H = 600;
const ROOM_HEIGHT_M = 3;
const NEAR = 0.035;
const FOCAL_INSIDE_1X = VIEW_W / 1.38;
const FOCAL_OUTSIDE_1X = 780;
const zoomFocalFactor = (zoom: Grilyato3DZoom): number => (zoom === "0.5x" ? 0.5 : 1);
export const ARMSTRONG_3D_WHEEL_ZOOM_MIN = 0.45;
export const ARMSTRONG_3D_WHEEL_ZOOM_MAX = 1.9;

/* Сечение каркаса и плит в метрах */
const WEB_M = ARMSTRONG_PROFILE_WEB_MM / 1000;
const FLANGE_M = ARMSTRONG_PROFILE_FLANGE_MM / 1000;
const MAIN_H_M = ARMSTRONG_MAIN_HEIGHT_MM / 1000;
const CROSS_H_M = ARMSTRONG_CROSS_HEIGHT_MM / 1000;
const TILE_T_M = ARMSTRONG_TILE_THICKNESS_MM / 1000;
const ANGLE_H_M = ARMSTRONG_ANGLE_HEIGHT_MM / 1000;

/* БЛОК: Палитра потолка Армстронг (белый Т-профиль, белые плиты, плита перекрытия)
 * Плиты чуть светлее профиля, а по обе стороны от каждого Т-профиля — тонкая тень (2 мм),
 * чтобы сетка 600×600 читалась снизу как каркас, на который уложены плиты. */
const PALETTE = {
  tileTop: "#f7f7f4",
  tileSide: "#e4e4df",
  mainWeb: "#ecece8",
  mainFlange: "#e3e3de",
  mainFlangeSide: "#cfcfc9",
  crossWeb: "#e8e8e3",
  crossFlange: "#dedeD8",
  crossFlangeSide: "#cbcbc5",
  seam: "#c9c9c3",
  angle: "#ffffff",
  slab: "#30363c",
  plenumWall: "#282e33",
};
PALETTE.crossFlange = PALETTE.crossFlange.toLowerCase();

/** Цвет контура рамки корпуса светильника 600×600. */


const VIEW_MODES: { id: Grilyato3DViewMode; label: string; hint: string; Icon: typeof ScanEye }[] = [
  { id: "corner", label: "Из угла", hint: "камера в углу помещения", Icon: ScanEye },
  { id: "center", label: "По центру", hint: "камера в центре помещения · обзор 360°", Icon: Compass },
  { id: "outside", label: "Снаружи", hint: "камера сбоку снаружи · передние стены скрыты", Icon: Eye },
];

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
function scaleHex(hex: string, factor: number, add = 0): string {
  const [r, g, b] = parseHex(hex);
  return rgbToHex([r * factor + add, g * factor + add, b * factor + add]);
}
function luminance(hex: string): number {
  const [r, g, b] = parseHex(hex);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}
function shadeWallHex(baseHex: string, nx: number, nz: number): string {
  const lum = luminance(baseHex);
  const light = nx * 0.56 + nz * 0.82;
  if (lum < 0.25) return scaleHex(baseHex, 1, Math.round(light * 10 + 4));
  return scaleHex(baseHex, 0.93 + light * 0.065);
}
function wallEdgeHex(wallFillHex: string): string {
  return luminance(wallFillHex) < 0.22 ? scaleHex(wallFillHex, 1, 20) : scaleHex(wallFillHex, 0.83);
}
function floorSeamHex(baseHex: string, strength: number): string {
  return luminance(baseHex) < 0.28 ? scaleHex(baseHex, 1, Math.round(22 * strength)) : scaleHex(baseHex, 1 - 0.24 * strength);
}

/* БЛОК: Векторная математика и перспективная камера */
type V3 = [number, number, number];
const vsub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vdot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vcross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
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

/** Примитив отрисовки в строгом порядке художника.
 *  Поле pattern: "perfo" — залить полигон экранным узором перфорации вместо сплошного цвета. */
export type ArmstrongPrimitive =
  | { kind: "poly"; cam: V3[]; fill: string; stroke?: string; strokeWidth?: number; pattern?: "perfo"; tag?: "wall" | "floor" | "slab" | "tile" | "light" | "profile" | "whiteFlange" | "steelRib" | "steelWeb" | "angle" | "hangerClip" | "trim" | "shadow" | "plenum" }
  | {
      kind: "path";
      /** Несколько замкнутых контуров одного примитива: фрагменты светильника в невыпуклой комнате
       *  (рисуются одним <path>, поэтому градиент и ореол свечения общие — швов и диагоналей нет)
       *  и рисунок отделки стен (швы кирпича, щиты бетона, полосы обоев). */
      subs: V3[][];
      fill: string;
      stroke?: string;
      strokeWidth?: number;
      pattern?: "light";
      glow?: boolean;
      /** Экранный якорь градиента свечения (общий для всех контуров светильника). */
      grad?: { cx: number; cy: number; r: number };
      tag?: "light" | "wallFinish";
    }
  | { kind: "line"; a: V3; b: V3; color: string; width: number; tag?: "wallEdge" | "floorSeam" | "hanger" | "tileSeam" };

export interface ArmstrongScene {
  items: ArmstrongPrimitive[];
  camera: Cam;
  K: number;
  cx: number;
  cy: number;
  viewMode: Grilyato3DViewMode;
  hiddenWallCount: number;
  tileCount: number;
  /** True, если выбрана перфорированная плита — нижние грани плит заливаются узором отверстий. */
  perforated: boolean;
  tileId: string;
  economy: boolean;
  tileOrigin: [number, number];
  tileGlossy: boolean;
  wallType: GrilyatoWallType;
  floorType: GrilyatoFloorType;
  bounds: [number, number, number, number];
  /** Экранная привязка узора перфорации (проекция начала координат потолка), чтобы точки
   *  не «плавали» по плитам при вращении камеры. */
  perfoOX: number;
  perfoOY: number;
}

export type ArmstrongBuildStageId =
  | "angle"
  | "hangers"
  | "main"
  | "cross12"
  | "cross06"
  | "tiles"
  | "lights";

/** Короткие подписи кнопок этапов построения потолка Армстронг. */
export const ARMSTRONG_BUILD_STAGE_LABELS: Record<ArmstrongBuildStageId, string> = {
  angle: "Угол",
  hangers: "Подвес",
  main: "3.7",
  cross12: "1.2",
  cross06: "0.6",
  tiles: "Плита",
  lights: "Светильник",
};

const ARMSTRONG_PART_GROUPS = [
  { title: "Крепление", items: [
    ["angle", "Пристенный уголок", CornerDownRight],
    ["hangers", "Подвесы", ArrowDownToLine],
  ] },
  { title: "Каркас", items: [
    ["main", "Несущий Т-профиль 3,7 м", Ruler],
    ["cross12", "Т-профиль 1,2 м", Ruler],
    ["cross06", "Т-профиль 0,6 м", Ruler],
  ] },
  { title: "Плиты и свет", items: [
    ["tiles", "Потолочные плиты", Box],
    ["lights", "Светильники", Lightbulb],
  ] },
] as const;

export interface ArmstrongBuildAnimState {
  angleProgress: number;
  hangersProgress: number;
  mainProgress: number;
  cross12Progress: number;
  cross06Progress: number;
  tilesProgress: number;
  lightsProgress: number;
  /** True, если кнопкой выбран отдельный этап (остальные элементы не показываются даже после завершения). */
  isFiltered: boolean;
  activeStage: ArmstrongBuildStageId | "done";
  stageIndex: number;
  stageCount: number;
  stageLabel: string;
  totalProgress: number;
}

const easeOutCubic = (t: number) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
function staggerItemProgress(globalProgress: number, idx: number, count: number, overlap = 0.6): number {
  if (count <= 0) return 1;
  if (globalProgress <= 0) return 0;
  if (globalProgress >= 1) return 1;
  if (count === 1) return clamp(globalProgress, 0, 1);
  const window = 1 / (1 + (count - 1) * (1 - overlap));
  const start = idx * window * (1 - overlap);
  return clamp((globalProgress - start) / window, 0, 1);
}

const ARMSTRONG_STAGE_DETAILS: Record<ArmstrongBuildStageId, { label: string; durationMs: number }> = {
  angle: { label: "Установка пристенного угла 19×19", durationMs: 1350 },
  hangers: { label: "Установка евро-подвесов", durationMs: 1100 },
  main: { label: "Установка несущих 3,7 м", durationMs: 1900 },
  cross12: { label: "Установка поперечных 1,2 м", durationMs: 1350 },
  cross06: { label: "Установка поперечных 0,6 м", durationMs: 1350 },
  tiles: { label: "Укладка плит 600×600", durationMs: 2250 },
  lights: { label: "Установка светильников 600×600", durationMs: 1850 },
};

/** Есть ли в плане элементы выбранного этапа (для доступности кнопки этапа). */
export function armstrongStageHasElements(plan: GrilyatoPlanLayout, id: ArmstrongBuildStageId): boolean {
  switch (id) {
    case "hangers": return plan.hangers.length > 0;
    case "main": return plan.renderSimplified || plan.g24Segments.length > 0;
    case "cross12": return plan.renderSimplified || plan.g12Segments.length > 0;
    case "cross06": return plan.renderSimplified || plan.g06Segments.length > 0;
    case "lights": return plan.lights.length > 0;
    default: return true;
  }
}

/** Этапы монтажа Армстронг для кнопки «Автоматически» в полноэкранном режиме. */
export function getArmstrongBuildTimeline(plan: GrilyatoPlanLayout): { id: ArmstrongBuildStageId; label: string; durationMs: number }[] {
  return (Object.keys(ARMSTRONG_STAGE_DETAILS) as ArmstrongBuildStageId[])
    .filter((id) => armstrongStageHasElements(plan, id))
    .map((id) => ({ id, label: ARMSTRONG_STAGE_DETAILS[id].label, durationMs: ARMSTRONG_STAGE_DETAILS[id].durationMs }));
}

export function computeArmstrongBuildAnimState(
  plan: GrilyatoPlanLayout,
  elapsedMs: number,
  target?: ArmstrongBuildStageId | null,
): ArmstrongBuildAnimState {
  const all = getArmstrongBuildTimeline(plan);
  const isFiltered = Boolean(target);
  const stages = target ? all.filter((st) => st.id === target) : all;
  const totalDuration = stages.reduce((acc, s) => acc + s.durationMs, 0);
  const clampedMs = Math.max(0, elapsedMs);
  const prog = (id: ArmstrongBuildStageId) => {
    const st = stages.find((s) => s.id === id);
    if (!st) return 0;
    let acc = 0;
    for (const s of stages) {
      if (s === st) return clamp((clampedMs - acc) / st.durationMs, 0, 1);
      acc += s.durationMs;
    }
    return 1;
  };
  let activeStage: ArmstrongBuildStageId | "done" = "done";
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
  return {
    angleProgress: prog("angle"),
    hangersProgress: prog("hangers"),
    mainProgress: prog("main"),
    cross12Progress: prog("cross12"),
    cross06Progress: prog("cross06"),
    tilesProgress: prog("tiles"),
    lightsProgress: prog("lights"),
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
export function buildArmstrongManualAnimState(
  plan: GrilyatoPlanLayout,
  manualProgress: Partial<Record<ArmstrongBuildStageId, number>>,
  lastStage?: ArmstrongBuildStageId | null,
): ArmstrongBuildAnimState {
  const all = getArmstrongBuildTimeline(plan);
  const progressOf = (id: ArmstrongBuildStageId) => clamp(manualProgress[id] ?? 0, 0, 1);
  const activeIds = (Object.keys(ARMSTRONG_BUILD_STAGE_LABELS) as ArmstrongBuildStageId[]).filter(
    (id) => manualProgress[id] !== undefined,
  );
  const animatingId =
    (lastStage && manualProgress[lastStage] !== undefined && manualProgress[lastStage]! < 1 ? lastStage : null) ??
    activeIds.find((id) => (manualProgress[id] ?? 0) < 1) ??
    null;

  let activeStage: ArmstrongBuildStageId | "done" = "done";
  let stageLabel = "Элементы не выбраны";
  let totalProgress = activeIds.length > 0 ? 1 : 0;

  if (animatingId) {
    activeStage = animatingId;
    stageLabel = ARMSTRONG_STAGE_DETAILS[animatingId].label;
    totalProgress = progressOf(animatingId);
  } else if (activeIds.length > 0) {
    stageLabel = activeIds.map((id) => ARMSTRONG_BUILD_STAGE_LABELS[id]).join(" · ");
    totalProgress = 1;
  }

  return {
    angleProgress: progressOf("angle"),
    hangersProgress: progressOf("hangers"),
    mainProgress: progressOf("main"),
    cross12Progress: progressOf("cross12"),
    cross06Progress: progressOf("cross06"),
    tilesProgress: progressOf("tiles"),
    lightsProgress: progressOf("lights"),
    isFiltered: true,
    activeStage,
    stageIndex: activeIds.length,
    stageCount: all.length,
    stageLabel,
    totalProgress,
  };
}

function getRoomPolygon(input: CalcInput, plan: GrilyatoPlanLayout): RoomPoint[] {
  if (plan.polygonMm && plan.polygonMm.length >= 3) return plan.polygonMm.map((p) => ({ x: p.xMm / 1000, y: p.yMm / 1000 }));
  const L = Math.min(200, Math.max(0.3, input.length));
  const W = Math.min(200, Math.max(0.3, input.width));
  return [
    { x: 0, y: 0 },
    { x: L, y: 0 },
    { x: L, y: W },
    { x: 0, y: W },
  ];
}

function sortWallsBackToFront(walls: VisibleWallSpan[], cam2: RoomPoint): VisibleWallSpan[] {
  const n = walls.length;
  if (n <= 1) return walls;
  const midDist2 = walls.map((w) => {
    const mx = (w.a.x + w.b.x) * 0.5 - cam2.x;
    const my = (w.a.y + w.b.y) * 0.5 - cam2.y;
    return mx * mx + my * my;
  });
  /* Топологическая сортировка: стена, за которой стоит другая, рисуется раньше.
     Так ближняя стена всегда перекрывает дальнюю и пол за ней — ничего не просвечивает. */
  const edges: number[][] = Array.from({ length: n }, () => []);
  const indeg = new Array<number>(n).fill(0);
  const sideOfLine = (p: RoomPoint, a: RoomPoint, b: RoomPoint) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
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
          edges[i].push(j);
          indeg[j]++;
          continue;
        }
        if (sa <= eps && sb <= eps && (sa < -eps || sb < -eps)) {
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
  /* Алгоритм Кана: при равной готовности берём самую дальнюю стену. */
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

/* БЛОК: Геометрия каркаса в 2D (метры) — один экземпляр на каждый отрезок профиля */
interface FrameSeg2D {
  axis: "x" | "z";
  pos: number;
  start: number;
  end: number;
  heightM: number;
  kind: "main" | "cross12" | "cross06";
  jointStart?: number;
  jointEnd?: number;
  webFill: string;
  flangeFill: string;
  flangeSide: string;
  /** Прогресс появления при анимации (1 — на своём месте). */
  drop: number;
}
// Cut at actual supporting rails before visibility regions subdivide the runs.
function joinFrame(runs: FrameSeg2D[], outline: RoomPoint[]): FrameSeg2D[] {
  const supports = { x: [] as FrameSeg2D[], z: [] as FrameSeg2D[] };
  const joined: FrameSeg2D[] = [];
  const tolerance = 0.0001;
  const walls = outline.map((a, i) => ({ a, b: outline[(i + 1) % outline.length] }));
  for (const kind of ["main", "cross12", "cross06"] as const) {
    for (const run of runs) {
      if (run.kind !== kind) continue;
      const alongX = run.axis === "x";
      const perpendicular = alongX ? supports.z : supports.x;
      let start = run.start;
      let jointStart: number | undefined;
      const addSpan = (end: number, jointEnd?: number) => {
        if (end - start <= tolerance) return;
        // Leave 5 mm at the wall, giving 14 mm of bearing on the angle.
        const wallGap = (at: number) => {
          const x = alongX ? at : run.pos, z = alongX ? run.pos : at;
          for (const { a, b } of walls) {
            const dx = b.x - a.x, dz = b.y - a.y;
            const t = clamp(((x-a.x)*dx + (z-a.y)*dz) / (dx*dx + dz*dz || 1), 0, 1);
            if (Math.hypot(x-a.x-t*dx, z-a.y-t*dz) < 0.001) return 0.005;
          }
          return 0;
        };
        const a = start + (jointStart == null ? wallGap(start) : 0);
        const b = end - (jointEnd == null ? wallGap(end) : 0);
        if (b > a) joined.push({ ...run, start: a, end: b, jointStart, jointEnd });
      };
      let first = 0, last = perpendicular.length;
      while (first < last) {
        const mid = (first + last) >>> 1;
        if (perpendicular[mid].pos < start - tolerance) first = mid + 1;
        else last = mid;
      }
      for (let index = first; index < perpendicular.length; index++) {
        const support = perpendicular[index];
        if (support.pos > run.end + tolerance) break;
        if (support.pos < start - tolerance || run.pos < support.start - tolerance ||
            run.pos > support.end + tolerance) continue;
        addSpan(support.pos, support.pos);
        start = support.pos;
        jointStart = support.pos;
      }
      addSpan(run.end);
    }
    for (const run of runs) if (run.kind === kind) supports[run.axis].push(run);
    for (const list of [supports.x, supports.z]) list.sort((a,b) => a.pos - b.pos);
  }
  return joined;
}

interface TileQuad2D {
  pts: RoomPoint[];
  /** Смещение по высоте при анимации укладки (0 — на своём месте). */
  lift: number;
  /** False у фрагментов плит в невыпуклых помещениях: контур рисуется цветом заливки,
   *  а швы сетки 600×600 дорисовываются отдельными линиями (иначе были бы видны
   *  диагональные швы по границам треугольников триангуляции). */
  edged: boolean;
}
/** Отрезок шва между плитами (сетка 600×600) для невыпуклых помещений. */
interface SeamSeg2D {
  axis: "x" | "z";
  pos: number;
  start: number;
  end: number;
  lift: number;
}
/** Тон пола (ламинат, керамогранит) и шов покрытия — режутся по листам BSP, чтобы не просвечивать сквозь стены. */
interface FloorPatch2D {
  pts: RoomPoint[];
  fill: string;
}
interface FloorSeam2D {
  a: RoomPoint;
  b: RoomPoint;
  color: string;
  wM: number;
  minPx: number;
  maxPx: number;
}
/** Светильник 600×600: непрозрачный корпус и внутренний светящийся рассеиватель вместо плиты.
 *  Фрагменты body/diffusers — куски одной ячейки, обрезанные видимостью в невыпуклой комнате;
 *  на экране они объединяются в один примитив, поэтому выглядят цельным светильником. */
interface LightQuad2D {
  /** Идентификатор ячейки — группирует фрагменты одного светильника. */
  cell: string;
  /** Границы полной ячейки 600×600 (для контура рамки, обрезанного по видимости). */
  rect: { x0: number; z0: number; x1: number; z1: number };
  /** Центр ячейки в мире и её радиус — якорь непрерывного градиента свечения. */
  ax: number;
  az: number;
  ar: number;
  /** Видимые фрагменты корпуса (внешняя граница ячейки). */
  body: RoomPoint[][];
  /** Видимые фрагменты светящегося рассеивателя (внутренний контур с отступом). */
  diffusers: RoomPoint[][];
  /** Смещение по высоте при анимации укладки (0 — на своём месте). */
  lift: number;
}
interface RegionData {
  floorTris: RoomPoint[][];
  floorPatches: FloorPatch2D[];
  floorSeams: FloorSeam2D[];
  walls: VisibleWallSpan[];
  openRimWalls: [RoomPoint, RoomPoint][];
  hangers: RoomPoint[];
  frame: FrameSeg2D[];
  tiles: TileQuad2D[];
  lights: LightQuad2D[];
  seams: SeamSeg2D[];
}

/* БЛОК: Чистка кольца видимости (cleanRing)
 * ЗА ЧТО ОТВЕЧАЕТ: Убирает подряд идущие почти совпадающие точки многоугольника видимости
 *   (следы ray-cast). Без чистки невыпуклый контур ошибочно считается выпуклым,
 *   и обрезка плит «как по выпуклому» срезает полпотолка (чёрная полоса вместо плит). */
function cleanRing(pts: readonly RoomPoint[]): RoomPoint[] {
  /* Порог 2 мм: джиттер углов ray-cast (2.5e-5 рад × расстояние до ~48 м) даёт повторы
   * со сдвигом до ~1,2 мм — их надо схлопнуть, иначе внутренний угол маскируется
   * микротреугольниками и невыпуклый контур считается выпуклым. */
  const THR = 2e-3;
  const out: RoomPoint[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(p.x - last.x, p.y - last.y) > THR) out.push({ x: p.x, y: p.y });
  }
  while (out.length > 1) {
    const f = out[0];
    const l = out[out.length - 1];
    if (Math.hypot(f.x - l.x, f.y - l.y) > THR) break;
    out.pop();
  }
  return out.length >= 3 ? out : pts.map((p) => ({ x: p.x, y: p.y }));
}

/* БЛОК: Точная обрезка плиты по треугольникам (clipRectToTris)
 * ЗА ЧТО ОТВЕЧАЕТ: Пересекает прямоугольник модуля 600×600 с покрытием из треугольников
 *   (триангуляция комнаты или веер видимости из камеры). Точно для контура любой формы:
 *   плиты не пропадают и не налезают за стены. Возвращает 0+ выпуклых фрагментов. */
function clipRectToTris(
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
    if (cur.length >= 3 && Math.abs(signedPolygonArea(cur)) > 1e-8) out.push(cur);
  }
  return out;
}

function splitRegionByWall(region: RegionData, origin: RoomPoint, normalAwayFromCam: RoomPoint): { back: RegionData; onPlane: VisibleWallSpan[]; front: RegionData } {
  const toward: RoomPoint = { x: -normalAwayFromCam.x, y: -normalAwayFromCam.y };
  const sideVal = (p: RoomPoint) => (p.x - origin.x) * normalAwayFromCam.x + (p.y - origin.y) * normalAwayFromCam.y;
  const empty = (): RegionData => ({ floorTris: [], floorPatches: [], floorSeams: [], walls: [], openRimWalls: [], hangers: [], frame: [], tiles: [], lights: [], seams: [] });
  const back = empty();
  const front = empty();
  const onPlane: VisibleWallSpan[] = [];
  for (const fp of region.floorTris) {
    const bp = clipConvexHalfPlane(fp, origin, normalAwayFromCam);
    if (bp.length >= 3) back.floorTris.push(bp);
    const frp = clipConvexHalfPlane(fp, origin, toward);
    if (frp.length >= 3) front.floorTris.push(frp);
  }
  for (const patch of region.floorPatches) {
    const bp = clipConvexHalfPlane(patch.pts, origin, normalAwayFromCam);
    if (bp.length >= 3) back.floorPatches.push({ pts: bp, fill: patch.fill });
    const frp = clipConvexHalfPlane(patch.pts, origin, toward);
    if (frp.length >= 3) front.floorPatches.push({ pts: frp, fill: patch.fill });
  }
  for (const s of region.floorSeams) {
    const bs = clipSegmentHalfPlane(s.a, s.b, origin, normalAwayFromCam);
    if (bs && Math.hypot(bs[1].x - bs[0].x, bs[1].y - bs[0].y) > 1e-4) back.floorSeams.push({ ...s, a: bs[0], b: bs[1] });
    const fs = clipSegmentHalfPlane(s.a, s.b, origin, toward);
    if (fs && Math.hypot(fs[1].x - fs[0].x, fs[1].y - fs[0].y) > 1e-4) front.floorSeams.push({ ...s, a: fs[0], b: fs[1] });
  }
  for (const w of region.walls) {
    const da = sideVal(w.a);
    const db = sideVal(w.b);
    if (Math.abs(da) <= 1e-3 && Math.abs(db) <= 1e-3) {
      onPlane.push(w);
      continue;
    }
    const bs = clipSegmentHalfPlane(w.a, w.b, origin, normalAwayFromCam);
    if (bs && Math.hypot(bs[1].x - bs[0].x, bs[1].y - bs[0].y) > 2e-3) back.walls.push({ ...w, a: bs[0], b: bs[1], cornerA: false, cornerB: false });
    const fs = clipSegmentHalfPlane(w.a, w.b, origin, toward);
    if (fs && Math.hypot(fs[1].x - fs[0].x, fs[1].y - fs[0].y) > 2e-3) front.walls.push({ ...w, a: fs[0], b: fs[1], cornerA: false, cornerB: false });
  }
  for (const [ra, rb] of region.openRimWalls) {
    const bs = clipSegmentHalfPlane(ra, rb, origin, normalAwayFromCam);
    if (bs && Math.hypot(bs[1].x - bs[0].x, bs[1].y - bs[0].y) > 2e-3) back.openRimWalls.push(bs);
    const fs = clipSegmentHalfPlane(ra, rb, origin, toward);
    if (fs && Math.hypot(fs[1].x - fs[0].x, fs[1].y - fs[0].y) > 2e-3) front.openRimWalls.push(fs);
  }
  for (const h of region.hangers) (sideVal(h) > 1e-4 ? back : front).hangers.push(h);
  for (const f of region.frame) {
    const p1: RoomPoint = f.axis === "z" ? { x: f.pos, y: f.start } : { x: f.start, y: f.pos };
    const p2: RoomPoint = f.axis === "z" ? { x: f.pos, y: f.end } : { x: f.end, y: f.pos };
    const bs = clipSegmentHalfPlane(p1, p2, origin, normalAwayFromCam);
    if (bs) {
      const s0 = f.axis === "z" ? bs[0].y : bs[0].x;
      const s1 = f.axis === "z" ? bs[1].y : bs[1].x;
      if (Math.abs(s1 - s0) > 1e-3) back.frame.push({ ...f, start: Math.min(s0, s1), end: Math.max(s0, s1) });
    }
    const fs = clipSegmentHalfPlane(p1, p2, origin, toward);
    if (fs) {
      const s0 = f.axis === "z" ? fs[0].y : fs[0].x;
      const s1 = f.axis === "z" ? fs[1].y : fs[1].x;
      if (Math.abs(s1 - s0) > 1e-3) front.frame.push({ ...f, start: Math.min(s0, s1), end: Math.max(s0, s1) });
    }
  }
  for (const t of region.tiles) {
    const bp = clipConvexHalfPlane(t.pts, origin, normalAwayFromCam);
    if (bp.length >= 3) back.tiles.push({ pts: bp, lift: t.lift, edged: t.edged });
    const fp = clipConvexHalfPlane(t.pts, origin, toward);
    if (fp.length >= 3) front.tiles.push({ pts: fp, lift: t.lift, edged: t.edged });
  }
  for (const s of region.seams) {
    const p1: RoomPoint = s.axis === "z" ? { x: s.pos, y: s.start } : { x: s.start, y: s.pos };
    const p2: RoomPoint = s.axis === "z" ? { x: s.pos, y: s.end } : { x: s.end, y: s.pos };
    const bs = clipSegmentHalfPlane(p1, p2, origin, normalAwayFromCam);
    if (bs) {
      const s0 = s.axis === "z" ? bs[0].y : bs[0].x;
      const s1 = s.axis === "z" ? bs[1].y : bs[1].x;
      if (Math.abs(s1 - s0) > 1e-3) back.seams.push({ ...s, start: Math.min(s0, s1), end: Math.max(s0, s1) });
    }
    const fs = clipSegmentHalfPlane(p1, p2, origin, toward);
    if (fs) {
      const s0 = s.axis === "z" ? fs[0].y : fs[0].x;
      const s1 = s.axis === "z" ? fs[1].y : fs[1].x;
      if (Math.abs(s1 - s0) > 1e-3) front.seams.push({ ...s, start: Math.min(s0, s1), end: Math.max(s0, s1) });
    }
  }
  for (const lt of region.lights) {
    const cut = (frags: RoomPoint[][], n: RoomPoint): { back: RoomPoint[][]; front: RoomPoint[][] } => {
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

function findSplittingWall(region: RegionData, cam2: RoomPoint): { wall: VisibleWallSpan; away: RoomPoint } | null {
  for (const w of region.walls) {
    const vx = w.b.x - w.a.x;
    const vy = w.b.y - w.a.y;
    const len = Math.hypot(vx, vy);
    if (len < 0.02) continue;
    let ax = -vy / len;
    let ay = vx / len;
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
    for (const fp of region.floorTris) for (const p of fp) checkPt(p);
    for (const ow of region.walls) {
      if (ow === w) continue;
      checkPt(ow.a);
      checkPt(ow.b);
    }
    if (hasBack && hasFront) return { wall: w, away: { x: ax, y: ay } };
  }
  return null;
}

/* БЛОК: Построение 3D-сцены Армстронг (buildArmstrongScene) */
export function buildArmstrongScene(
  input: CalcInput,
  plan: GrilyatoPlanLayout,
  yaw: number,
  pitch: number,
  viewMode: Grilyato3DViewMode = "corner",
  zoom: Grilyato3DZoom = "1x",
  style: { wallType?: GrilyatoWallType; wallColorId?: string; floorType?: GrilyatoFloorType; floorColorId?: string; wheelZoom?: number; tileId?: string; profileId?: string; tileGlossy?: boolean } = {},
  anim?: ArmstrongBuildAnimState | null,
  walkCamera?: { position: RoomPoint; yaw: number; pitch: number } | null,
): ArmstrongScene {
  /* Перфорированная плита: нижние грани плит заливаются узором отверстий. */
  const perforated = isPerforatedArmstrongTile(style.tileId ?? "");
  const poly = getRoomPolygon(input, plan);
  const L = Math.min(200, Math.max(0.3, plan.lengthMm / 1000));
  const W = Math.min(200, Math.max(0.3, plan.widthMm / 1000));
  const H = ROOM_HEIGHT_M;
  const camY = H / 2;
  const plenumM = Math.min(2.5, Math.max(0.12, input.hangerLen / 1000));
  const slabY = H + plenumM;
  /* Плоскость потолка: низ плит на отметке H − MAIN_H (плиты лежат на полках Т-профиля,
     верх стенки несущей — на H). Толщина плит 5 мм — над полками. */
  const ceilTopY = H;
  /* Низ полки несущего Т-профиля (38 мм) — самая нижняя точка каркаса. */
  const economy = style.profileId === "economy";
  // Approximate Economy heights for the preview only, in metres.
  const mainHeight = economy ? 0.032 : MAIN_H_M;
  const crossHeight = economy ? 0.025 : CROSS_H_M;
  const flangeBotY = H - mainHeight;
  /* Плиты лежат НА полках: их низ на 2 мм выше низа полки (толщина листа полки). */
  const flangeThickness = 0.002;
  const tileBotY = flangeBotY + flangeThickness;

  const wallHex = getGrilyatoWallColor(style.wallColorId ?? DEFAULT_GRILYATO_WALL_COLOR).hex;
  /* Отделка стен: кирпич, бетон, обои или краска (блок «Стены» в калькуляторе) — как на странице «Грильято». */
  const wallType: GrilyatoWallType = style.wallType ?? DEFAULT_GRILYATO_WALL_TYPE;
  const floorType: GrilyatoFloorType = style.floorType ?? DEFAULT_GRILYATO_FLOOR_TYPE;
  const floorHex = getGrilyatoFloorColor(style.floorColorId ?? DEFAULT_GRILYATO_FLOOR_COLOR).hex;
  const isCustom = Boolean(plan.polygonMm && plan.polygonMm.length >= 3);
  const focalBase = viewMode === "outside" ? FOCAL_OUTSIDE_1X : FOCAL_INSIDE_1X;
  const K = clamp(focalBase * zoomFocalFactor(zoom) * (style.wheelZoom ?? 1), focalBase * ARMSTRONG_3D_WHEEL_ZOOM_MIN, focalBase * ARMSTRONG_3D_WHEEL_ZOOM_MAX);
  const vHalf = Math.atan2(VIEW_H / 2, K);

  /* 1. Камера — идентична Grilyato3D */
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
    if (eCeil - eFloor < vHalf * 1.9) pitch0 = clamp(pitch0, eCeil - vHalf + 0.05, eFloor + vHalf - 0.03);
    cam = makeCam(camPos, yaw0 + yaw, (clamp(pitch0 + pitch, -0.88, 1.32) * 180) / Math.PI);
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
    cam = makeCam(camPos, yaw0 + yaw, (clamp(pitch0 + pitch, -0.68, 1.26) * 180) / Math.PI);
  }
  const cam2: RoomPoint = { x: camPos[0], y: camPos[2] };

  /* 2. Видимость стен */
  const useInteriorVis = viewMode !== "outside" && !isConvexPolygon(poly);
  const vis2D = useInteriorVis ? computeVisibilityFromPoint(cam2, poly) : null;
  /* Многоугольник видимости чистим от дублирующихся точек ray-cast, иначе проверка
   * выпуклости врёт и обрезка плит срезает полпотолка. */
  const clipPoly = vis2D ? cleanRing(vis2D.polygon) : poly;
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
        hiddenWallCount++;
        openRimWalls.push([a, b]);
      } else {
        visibleWalls.push({ wallIdx: i, a, b, nx: nrm.x, ny: nrm.y, cornerA: true, cornerB: true });
      }
    }
  }
  const floorTris: RoomPoint[][] = vis2D ? vis2D.triangles.map(([a, b, c]) => [a, b, c]) : triangulatePolygon(poly).map(([a, b, c]) => [a, b, c]);

  /* 3. Пол: покрытие и швы (ламинат / керамогранит / бетон) */
  const floorPatches: { pts: RoomPoint[]; fill: string }[] = [];
  const floorSeams: { a: RoomPoint; b: RoomPoint; color: string; wM: number; minPx: number; maxPx: number }[] = [];
  const maxDim = Math.max(L, W);
  const clipRectToPoly = (x1: number, y1: number, x2: number, y2: number): RoomPoint[] | null => {
    const rect: RoomPoint[] = [
      { x: x1, y: y1 },
      { x: x2, y: y1 },
      { x: x2, y: y2 },
      { x: x1, y: y2 },
    ];
    if (!useClipRef()) return rect;
    let anyIn = pointInPolygon((x1 + x2) * 0.5, (y1 + y2) * 0.5, clipPoly);
    if (!anyIn) for (const p of rect) if (pointInPolygon(p.x, p.y, clipPoly)) { anyIn = true; break; }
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
  const useClipRef = () => needClip;
  if (floorType === "laminate") {
    const plankW = maxDim > 24 ? 0.5 : maxDim > 12 ? 0.3 : 0.2;
    const plankL = plankW * 6;
    const seamMain = floorSeamHex(floorHex, 0.92);
    const seamCross = floorSeamHex(floorHex, 0.72);
    const tones = [scaleHex(floorHex, 0.965), floorHex, scaleHex(floorHex, 1.035), scaleHex(floorHex, 0.985)];
    const rowCount = Math.ceil(W / plankW);
    const drawBands = rowCount <= 48 && (!needClip || isConvexPolygon(clipPoly));
    for (let r = 0; r < rowCount; r++) {
      const z1 = r * plankW;
      const z2 = Math.min(W, z1 + plankW);
      if (z2 - z1 < 0.01) continue;
      if (drawBands) {
        const tone = tones[(r * 3 + (r >> 1)) % tones.length];
        if (tone !== floorHex) {
          const patch = clipRectToPoly(0, z1, L, z2);
          if (patch) floorPatches.push({ pts: patch, fill: tone });
        }
      }
      if (r > 0) {
        const intervals = needClip ? clipHorizontalLineToPolygon(z1, clipPoly) : [[0, L] as [number, number]];
        for (const [x1, x2] of intervals) floorSeams.push({ a: { x: x1, y: z1 }, b: { x: x2, y: z1 }, color: seamMain, wM: 0.004, minPx: 0.45, maxPx: 1.45 });
      }
      const offset = ((r % 3) * plankL) / 3 + ((r % 2) * plankL) / 6;
      const startX = offset > 0.05 ? offset % plankL : plankL;
      for (let x = startX; x < L - 0.03; x += plankL) {
        if (needClip && !pointInPolygon(x, (z1 + z2) * 0.5, clipPoly)) continue;
        floorSeams.push({ a: { x, y: z1 }, b: { x, y: z2 }, color: seamCross, wM: 0.0035, minPx: 0.35, maxPx: 1.15 });
      }
    }
  } else if (floorType === "tile") {
    const tileM = maxDim > 24 ? 1.2 : 0.6;
    const grout = floorSeamHex(floorHex, 1.05);
    const altTone = luminance(floorHex) < 0.25 ? scaleHex(floorHex, 1, 7) : scaleHex(floorHex, 0.965);
    const cols = Math.ceil(L / tileM);
    const rows = Math.ceil(W / tileM);
    if (cols * rows <= 160 && (!needClip || isConvexPolygon(clipPoly))) {
      for (let r = 0; r < rows; r++) {
        const z1 = r * tileM;
        const z2 = Math.min(W, z1 + tileM);
        for (let c = 0; c < cols; c++) {
          if ((r + c) % 2 === 0) continue;
          const patch = clipRectToPoly(c * tileM, z1, Math.min(L, (c + 1) * tileM), z2);
          if (patch) floorPatches.push({ pts: patch, fill: altTone });
        }
      }
    }
    for (let x = tileM; x < L - 0.01; x += tileM) {
      const intervals = needClip ? clipVerticalLineToPolygon(x, clipPoly) : [[0, W] as [number, number]];
      for (const [z1, z2] of intervals) floorSeams.push({ a: { x, y: z1 }, b: { x, y: z2 }, color: grout, wM: 0.005, minPx: 0.55, maxPx: 1.8 });
    }
    for (let z = tileM; z < W - 0.01; z += tileM) {
      const intervals = needClip ? clipHorizontalLineToPolygon(z, clipPoly) : [[0, L] as [number, number]];
      for (const [x1, x2] of intervals) floorSeams.push({ a: { x: x1, y: z }, b: { x: x2, y: z }, color: grout, wM: 0.005, minPx: 0.55, maxPx: 1.8 });
    }
  } else {
    const concrete = scaleHex(floorHex, 0.985);
    for (let i = 0; i < 6; i++) {
      const x1 = (L / 6) * i;
      const patch = clipRectToPoly(x1, 0, (L / 6) * (i + 1), W);
      if (patch && i % 2 === 1) floorPatches.push({ pts: patch, fill: concrete });
    }
  }

  const isAnimating = Boolean(anim && (anim.isFiltered || anim.activeStage !== "done"));
  const angleProgress = isAnimating ? clamp(anim!.angleProgress, 0, 1) : 1;
  const hangersProg = isAnimating ? clamp(anim!.hangersProgress, 0, 1) : 1;
  const mainProg = isAnimating ? clamp(anim!.mainProgress, 0, 1) : 1;
  const cross12Prog = isAnimating ? clamp(anim!.cross12Progress, 0, 1) : 1;
  const cross06Prog = isAnimating ? clamp(anim!.cross06Progress, 0, 1) : 1;
  const tilesProg = isAnimating ? clamp(anim!.tilesProgress, 0, 1) : 1;
  const lightsProg = isAnimating ? clamp(anim!.lightsProgress, 0, 1) : 1;

  const wallPerimRanges: [number, number][] = [];
  let totalPerimM = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const el = Math.hypot(b.x - a.x, b.y - a.y);
    wallPerimRanges.push([totalPerimM, totalPerimM + el]);
    totalPerimM += el;
  }
  if (isAnimating && (angleProgress < 0.85 || tilesProg < 0.85)) openRimWalls.length = 0;

  /* 4. Подвесы (отдельный этап «Подвес»; на линиях несущих 3,7 м) */
  const hangers: RoomPoint[] = [];
  const hangStride = Math.max(1, Math.ceil(plan.hangers.length / 260));
  const hangerMeta: { pt: RoomPoint; drop: number }[] = [];
  if (!isAnimating || hangersProg > 0) {
    const hangCount = Math.ceil(plan.hangers.length / hangStride);
    for (let i = 0; i < plan.hangers.length; i += hangStride) {
      const h = plan.hangers[i];
      const pt = { x: h.xMm / 1000, y: h.yMm / 1000 };
      if (vis2D && !pointInPolygon(pt.x, pt.y, clipPoly)) continue;
      let drop = 1;
      if (isAnimating) {
        const u = staggerItemProgress(hangersProg, i / hangStride, hangCount, 0.6);
        if (u <= 0.01) continue;
        drop = easeOutCubic(clamp(u / 0.55, 0, 1));
      }
      hangerMeta.push({ pt, drop });
    }
  }
  for (const hm of hangerMeta) hangers.push(hm.pt);

  /* 5. Каркас: Т-профили (несущие 3,7 м, поперечные 1,2 и 0,6 м) и плиты 600×600 */
  const frame: FrameSeg2D[] = [];
  const tiles: TileQuad2D[] = [];
  const lights: LightQuad2D[] = [];
  const lightKeySet = new Set((plan.lights ?? []).map((l) => l.key));
  const seams: SeamSeg2D[] = [];
  /* Рёбра модулей для швов сетки (только невыпуклые помещения, см. ниже). */
  const seamRects: { x0: number; z0: number; x1: number; z1: number; lift: number }[] = [];
  const clipConvex = isConvexPolygon(clipPoly);

  const pushFrame = (axis: "x" | "z", pos: number, start: number, end: number, heightM: number, kind: "main" | "cross12" | "cross06", drop: number) => {
    const a0 = Math.min(start, end);
    const a1 = Math.max(start, end);
    if (a1 - a0 <= 0.005) return;
    const segs = needClip ? (axis === "z" ? clipVerticalLineToPolygon(pos, clipPoly) : clipHorizontalLineToPolygon(pos, clipPoly)) : ([[0, axis === "z" ? W : L]] as [number, number][]);
    for (const [c0, c1] of segs) {
      const s0 = Math.max(a0, c0);
      const s1 = Math.min(a1, c1);
      if (s1 - s0 > 0.005) {
        frame.push({ axis, pos, kind, start: s0, end: s1, heightM, webFill: kind === "main" ? PALETTE.mainWeb : PALETTE.crossWeb, flangeFill: kind === "main" ? PALETTE.mainFlange : PALETTE.crossFlange, flangeSide: kind === "main" ? PALETTE.mainFlangeSide : PALETTE.crossFlangeSide, drop });
      }
    }
  };

  if (plan.renderSimplified) {
    /* Сверхкрупные залы: упрощённая сетка 600×600 (линии каркаса) и сплошная плоскость потолка */
    const stepM = 0.6;
    const maxLines = 160;
    const stride = Math.max(1, Math.ceil(Math.max(L, W) / stepM / maxLines));
    const horizontal = plan.options.railDirection === "length";
    const mainFrac = easeOutCubic(mainProg);
    const crossFrac = easeOutCubic(Math.max(cross12Prog, cross06Prog));
    if (mainFrac > 0.01) {
      if (horizontal) {
        for (let k = stride; k * stepM < W - 0.01; k += stride * 2) pushFrame("x", k * stepM, 0, L * mainFrac, mainHeight, "main", mainFrac);
      } else {
        for (let i = stride; i * stepM < L - 0.01; i += stride * 2) pushFrame("z", i * stepM, 0, W * mainFrac, mainHeight, "main", mainFrac);
      }
    }
    if (crossFrac > 0.01) {
      for (let i = horizontal ? stride : 2 * stride; i * stepM < L - 0.01; i += horizontal ? stride : 2 * stride) pushFrame("z", i * stepM, 0, W * crossFrac, crossHeight, horizontal ? "cross12" : "cross06", crossFrac);
      for (let k = horizontal ? 2 * stride : stride; k * stepM < W - 0.01; k += horizontal ? 2 * stride : stride) pushFrame("x", k * stepM, 0, L * crossFrac, crossHeight, horizontal ? "cross06" : "cross12", crossFrac);
    }
    if (tilesProg > 0.01) {
      const lift = isAnimating ? -(1 - easeOutCubic(tilesProg)) * 0.24 : 0;
      if (needClip) {
        for (const fpts of clipRectToTris(0, 0, L, W, floorTris)) tiles.push({ pts: fpts, lift, edged: false });
      } else {
        tiles.push({ pts: [{ x: 0, y: 0 }, { x: L, y: 0 }, { x: L, y: W }, { x: 0, y: W }], lift, edged: true });
      }
    }
  } else {
    /* Сегменты из плана: g24Segments → несущие 3,7 м, g12Segments → 1,2 м, g06Segments → 0,6 м */
    const segAxis = (s: { x1Mm: number; y1Mm: number; x2Mm: number; y2Mm: number }): "x" | "z" => (Math.abs(s.x2Mm - s.x1Mm) < Math.abs(s.y2Mm - s.y1Mm) ? "z" : "x");
    const addSegs = (segs: typeof plan.g24Segments, heightM: number, kind: "main" | "cross12" | "cross06", prog: number) => {
      if (prog <= 0) return;
      const sorted = [...segs].sort((u, v) => u.x1Mm - v.x1Mm || u.y1Mm - v.y1Mm);
      for (let i = 0; i < sorted.length; i++) {
        const s = sorted[i];
        const su = easeOutCubic(staggerItemProgress(prog, i, sorted.length, 0.7));
        if (su <= 0.01) continue;
        const axis = segAxis(s);
        const pos = (axis === "z" ? s.x1Mm : s.y1Mm) / 1000;
        const a0 = (axis === "z" ? s.y1Mm : s.x1Mm) / 1000;
        const a1 = (axis === "z" ? s.y2Mm : s.x2Mm) / 1000;
        pushFrame(axis, pos, a0, a0 + (a1 - a0) * su, heightM, kind, su);
      }
    };
    addSegs(plan.g24Segments, mainHeight, "main", mainProg);
    addSegs(plan.g12Segments, crossHeight, "cross12", cross12Prog);
    addSegs(plan.g06Segments, crossHeight, "cross06", cross06Prog);

    /* Плиты 600×600 и светильники 600×600 — раздельные этапы построения («Плита» и «Светильник») */
    const nCols = plan.colSpansMm.length;
    const nRows = plan.rowSpansMm.length;
    const activeTiles: { c: number; r: number }[] = [];
    const activeLights: { c: number; r: number }[] = [];
    for (let r = 0; r < nRows; r++) {
      for (let c = 0; c < nCols; c++) {
        if (isCustom) {
          const x0 = plan.colBreaksMm[c] / 1000;
          const x1 = plan.colBreaksMm[c + 1] / 1000;
          const z0 = plan.rowBreaksMm[r] / 1000;
          const z1 = plan.rowBreaksMm[r + 1] / 1000;
          const inside = pointInPolygon((x0 + x1) * 0.5, (z0 + z1) * 0.5, poly) || pointInPolygon(x0 + 0.05, z0 + 0.05, poly) || pointInPolygon(x1 - 0.05, z0 + 0.05, poly) || pointInPolygon(x1 - 0.05, z1 - 0.05, poly) || pointInPolygon(x0 + 0.05, z1 - 0.05, poly);
          if (!inside) continue;
        }
        if (lightKeySet.has(`${c}:${r}`)) activeLights.push({ c, r });
        else activeTiles.push({ c, r });
      }
    }

    if (tilesProg > 0 && activeTiles.length > 0) {
      const tileOverlap = activeTiles.length > 40 ? 0.82 : 0.65;
      /* Порядок укладки плит: от дальнего угла к ближнему — по сумме индексов */
      activeTiles.sort((a, b) => b.c + b.r - (a.c + a.r));
      for (let mIdx = 0; mIdx < activeTiles.length; mIdx++) {
        const { c, r } = activeTiles[mIdx];
        const u = staggerItemProgress(tilesProg, mIdx, activeTiles.length, tileOverlap);
        if (u <= 0.01) continue;
        const x0 = plan.colBreaksMm[c] / 1000;
        const x1 = plan.colBreaksMm[c + 1] / 1000;
        const z0 = plan.rowBreaksMm[r] / 1000;
        const z1 = plan.rowBreaksMm[r + 1] / 1000;
        const pts: RoomPoint[] = [
          { x: x0, y: z0 },
          { x: x1, y: z0 },
          { x: x1, y: z1 },
          { x: x0, y: z1 },
        ];
        const lift = isAnimating ? -(1 - easeOutCubic(u)) * 0.24 : 0;
        if (!needClip) {
          tiles.push({ pts, lift, edged: true });
        } else if (clipConvex) {
          let cur = pts;
          for (let i = 0; i < clipPoly.length; i++) {
            const a = clipPoly[i];
            const nrm = outwardEdgeNormal(clipPoly, i);
            cur = clipConvexHalfPlane(cur, a, { x: -nrm.x, y: -nrm.y });
            if (cur.length < 3) break;
          }
          if (cur.length < 3) continue;
          tiles.push({ pts: cur, lift, edged: true });
        } else {
          const frags = clipRectToTris(x0, z0, x1, z1, floorTris);
          if (frags.length === 0) continue;
          for (const fpts of frags) tiles.push({ pts: fpts, lift, edged: false });
          seamRects.push({ x0, z0, x1, z1, lift });
        }
      }
    }

    if (lightsProg > 0 && activeLights.length > 0) {
      activeLights.sort((a, b) => b.c + b.r - (a.c + a.r));
      for (let lIdx = 0; lIdx < activeLights.length; lIdx++) {
        const { c, r } = activeLights[lIdx];
        const u = staggerItemProgress(lightsProg, lIdx, activeLights.length, 0.55);
        if (u <= 0.01) continue;
        // Clear the vertical web and leave the panel supported by each 12 mm half-flange.
        const clearance = WEB_M / 2 + 0.003;
        const x0 = plan.colBreaksMm[c] / 1000 + clearance;
        const x1 = plan.colBreaksMm[c + 1] / 1000 - clearance;
        const z0 = plan.rowBreaksMm[r] / 1000 + clearance;
        const z1 = plan.rowBreaksMm[r + 1] / 1000 - clearance;
        const pts: RoomPoint[] = [
          { x: x0, y: z0 },
          { x: x1, y: z0 },
          { x: x1, y: z1 },
          { x: x0, y: z1 },
        ];
        const lift = isAnimating ? -(1 - easeOutCubic(u)) * 0.24 : 0;
        const inset = LUMINAIRE_INSET_M;
        const innerRect: RoomPoint[] = [
          { x: x0 + inset, y: z0 + inset },
          { x: x1 - inset, y: z0 + inset },
          { x: x1 - inset, y: z1 - inset },
          { x: x0 + inset, y: z1 - inset },
        ];
        const body: RoomPoint[][] = [];
        const diffusers: RoomPoint[][] = [];
        if (!needClip) {
          body.push(pts);
          diffusers.push(innerRect);
        } else if (clipConvex) {
          let cur = pts;
          let innerCur = innerRect;
          for (let i = 0; i < clipPoly.length; i++) {
            const a = clipPoly[i];
            const nrm = outwardEdgeNormal(clipPoly, i);
            const inward = { x: -nrm.x, y: -nrm.y };
            cur = clipConvexHalfPlane(cur, a, inward);
            if (cur.length < 3) break;
            if (innerCur.length >= 3) innerCur = clipConvexHalfPlane(innerCur, a, inward);
          }
          if (cur.length < 3) continue;
          body.push(cur);
          if (innerCur.length >= 3) diffusers.push(innerCur);
        } else {
          body.push(...clipRectToTris(x0, z0, x1, z1, floorTris));
          diffusers.push(...clipRectToTris(x0 + inset, z0 + inset, x1 - inset, z1 - inset, floorTris));
        }
        if (body.length === 0) continue;
        lights.push({
          cell: `${c}:${r}`,
          rect: { x0, z0, x1, z1 },
          ax: (x0 + x1) / 2,
          az: (z0 + z1) / 2,
          ar: Math.hypot(x1 - x0, z1 - z0) / 2,
          body,
          diffusers,
          lift,
        });
      }
    }
  }

  /* Швы сетки 600×600 для невыпуклых помещений: рёбра модулей, обрезанные построчными
   * функциями (точный алгоритм для контура любой формы — швы не уходят за стены). */
  for (const r of seamRects) {
    for (const ex of [r.x0, r.x1]) {
      for (const [c0, c1] of clipVerticalLineToPolygon(ex, clipPoly)) {
        const s0 = Math.max(r.z0, c0);
        const s1 = Math.min(r.z1, c1);
        if (s1 - s0 > 0.01) seams.push({ axis: "z", pos: ex, start: s0, end: s1, lift: r.lift });
      }
    }
    for (const ez of [r.z0, r.z1]) {
      for (const [c0, c1] of clipHorizontalLineToPolygon(ez, clipPoly)) {
        const s0 = Math.max(r.x0, c0);
        const s1 = Math.min(r.x1, c1);
        if (s1 - s0 > 0.01) seams.push({ axis: "x", pos: ez, start: s0, end: s1, lift: r.lift });
      }
    }
  }

  /* 6. Примитивы в порядке художника */
  const items: ArmstrongPrimitive[] = [];
  const emitPoly = (pts: V3[], fill: string, opts?: { stroke?: string; strokeWidth?: number; pattern?: "perfo"; tag?: Extract<ArmstrongPrimitive, { kind: "poly" }>["tag"] }) => {
    const clipped = clipPolyNear(pts.map((q) => toCam(q, cam)));
    if (clipped.length < 3) return;
    items.push({ kind: "poly", cam: clipped, fill, stroke: opts?.stroke ?? fill, strokeWidth: opts?.strokeWidth ?? 0.65, pattern: opts?.pattern, tag: opts?.tag });
  };
  /** Несколько контуров одним примитивом: градиент и ореол свечения общие, поэтому швов нет. */
  const emitPath = (subs: RoomPoint[][], y: number, fill: string, opts?: { stroke?: string; strokeWidth?: number; pattern?: "light"; glow?: boolean; grad?: { cx: number; cy: number; r: number }; tag?: "light" }) => {
    const clippedSubs: V3[][] = [];
    for (const sub of subs) {
      const clipped = clipPolyNear(sub.map((p) => toCam([p.x, y, p.y], cam)));
      if (clipped.length >= 3) clippedSubs.push(clipped);
    }
    if (clippedSubs.length === 0) return;
    items.push({ kind: "path", subs: clippedSubs, fill, stroke: opts?.stroke, strokeWidth: opts?.strokeWidth, pattern: opts?.pattern, glow: opts?.glow, grad: opts?.grad, tag: opts?.tag });
  };
  const emitLine = (a: V3, b: V3, color: string, wM: number, opts?: { minPx?: number; maxPx?: number; tag?: "wallEdge" | "floorSeam" | "hanger" | "tileSeam" }) => {
    const seg = clipSegNear(toCam(a, cam), toCam(b, cam));
    if (!seg) return;
    const avgZ = Math.max(NEAR, (seg[0][2] + seg[1][2]) / 2);
    items.push({ kind: "line", a: seg[0], b: seg[1], color, width: clamp((wM * K) / avgZ, opts?.minPx ?? 0.45, opts?.maxPx ?? 6), tag: opts?.tag });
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

  const emitOpaqueWall = (w: VisibleWallSpan) => {
    const { a, b, nx, ny: nz } = w;
    const fill = shadeWallHex(wallHex, nx, nz);
    const edge = wallEdgeHex(fill);
    const plenumEdge = scaleHex(PALETTE.plenumWall, 0.78);
    emitPoly([[a.x, ceilTopY, a.y], [b.x, ceilTopY, b.y], [b.x, slabY, b.y], [a.x, slabY, a.y]], PALETTE.plenumWall, { stroke: PALETTE.plenumWall, strokeWidth: 0.9, tag: "plenum" });
    emitPoly([[a.x, 0, a.y], [b.x, 0, b.y], [b.x, ceilTopY, b.y], [a.x, ceilTopY, a.y]], fill, { stroke: fill, strokeWidth: 0.9, tag: "wall" });
    /* Отделка стены (кирпич / бетон / обои). Рисунок считается от начала всей стены, поэтому совпадает
       на всех её видимых кусках; он лежит точно на стене и перекрывается всем, что нарисовано ближе. */
    if (wallType !== "paint") {
      const wa = poly[w.wallIdx];
      const wb = poly[(w.wallIdx + 1) % poly.length];
      const wl = wa && wb ? Math.hypot(wb.x - wa.x, wb.y - wa.y) : 0;
      if (wl > 1e-6) {
        const dx = (wb.x - wa.x) / wl;
        const dz = (wb.y - wa.y) / wl;
        const sA = (a.x - wa.x) * dx + (a.y - wa.y) * dz;
        const sB = (b.x - wa.x) * dx + (b.y - wa.y) * dz;
        const layers = buildWallFinish(wallType, fill, Math.min(sA, sB), Math.max(sA, sB), ceilTopY, wallFinishK);
        for (const layer of layers) {
          emitWallFinish(
            layer.polys.map((pl) => pl.map((q): V3 => [wa.x + dx * q.s, q.y, wa.y + dz * q.s])),
            layer.fill,
          );
        }
      }
    }
    emitFloorTrim(poly, w, floorHex, emitPoly, emitLine);

    /* Пристенный угол 19×19 — на 1-м этапе анимации монтируется по периметру */
    let angleA: RoomPoint | null = a;
    let angleB: RoomPoint | null = b;
    if (angleProgress < 0.9999 && totalPerimM > 0) {
      const [pStart, pEnd] = wallPerimRanges[w.wallIdx] ?? [0, 0];
      const pLen = Math.max(1e-5, pEnd - pStart);
      const curP = angleProgress * totalPerimM;
      const wallFrac = clamp((curP - pStart) / pLen, 0, 1);
      const lo = Math.min(w.uA ?? 0, w.uB ?? 1);
      const hi = Math.min(Math.max(w.uA ?? 0, w.uB ?? 1), wallFrac);
      if (hi - lo <= 1e-4) {
        angleA = null;
        angleB = null;
      } else if (hi < Math.max(w.uA ?? 0, w.uB ?? 1) - 1e-4) {
        const uMax = Math.max(w.uA ?? 0, w.uB ?? 1);
        const span = Math.max(1e-5, uMax - lo);
        const t = (hi - lo) / span;
        angleB = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      }
    }
    if (angleA && angleB) {
      const outerA = { x: angleA.x - w.nx * ANGLE_H_M, y: angleA.y - w.ny * ANGLE_H_M };
      const outerB = { x: angleB.x - w.nx * ANGLE_H_M, y: angleB.y - w.ny * ANGLE_H_M };
      const shelfY = flangeBotY - 0.001;
      emitPoly([
        [outerA.x, shelfY, outerA.y], [outerB.x, shelfY, outerB.y],
        [outerB.x, flangeBotY, outerB.y], [outerA.x, flangeBotY, outerA.y],
      ], PALETTE.angle, { tag: "angle", strokeWidth: 0.1 });
      const wallTop = shelfY + ANGLE_H_M;
      emitPoly([[angleA.x, shelfY, angleA.y], [angleB.x, shelfY, angleB.y], [angleB.x, wallTop, angleB.y], [angleA.x, wallTop, angleA.y]], PALETTE.angle, { stroke: PALETTE.angle, strokeWidth: 0.5, tag: "angle" });
      emitPoly([[angleA.x, shelfY, angleA.y], [angleB.x, shelfY, angleB.y], [outerB.x, shelfY, outerB.y], [outerA.x, shelfY, outerA.y]], PALETTE.angle, { stroke: PALETTE.angle, strokeWidth: 0.5, tag: "angle" });
    }
    if (w.cornerA) {
      emitLine([a.x, 0, a.y], [a.x, flangeBotY - ANGLE_H_M, a.y], edge, 0.008, { minPx: 0.65, maxPx: 1.5, tag: "wallEdge" });
      if (viewMode === "outside") emitLine([a.x, ceilTopY, a.y], [a.x, slabY, a.y], plenumEdge, 0.009, { minPx: 0.65, maxPx: 1.5, tag: "wallEdge" });
    }
    if (w.cornerB) {
      emitLine([b.x, 0, b.y], [b.x, flangeBotY - ANGLE_H_M, b.y], edge, 0.008, { minPx: 0.65, maxPx: 1.5, tag: "wallEdge" });
      if (viewMode === "outside") emitLine([b.x, ceilTopY, b.y], [b.x, slabY, b.y], plenumEdge, 0.009, { minPx: 0.65, maxPx: 1.5, tag: "wallEdge" });
    }
    emitLine([a.x, 0.006, a.y], [b.x, 0.006, b.y], edge, 0.009, { minPx: 0.7, maxPx: 1.6, tag: "wallEdge" });
    if (viewMode === "outside") emitLine([a.x, slabY, a.y], [b.x, slabY, b.y], plenumEdge, 0.012, { minPx: 0.85, maxPx: 2.0, tag: "wallEdge" });
  };

  const emitLeaf = (reg: RegionData) => {
    if (viewMode === "outside") {
      for (const fp of reg.floorTris) emitPoly(fp.map((p): V3 => [p.x, -0.04, p.y]), "#c5c0b6", { stroke: "#c5c0b6", strokeWidth: 0.6, tag: "shadow" });
    }
    for (const w of sortWallsBackToFront(reg.walls, cam2)) emitOpaqueWall(w);
    for (const fp of reg.floorTris) emitPoly(fp.map((p): V3 => [p.x, 0, p.y]), floorHex, { stroke: floorHex, strokeWidth: 0.8, tag: "floor" });
    /* Покрытие и швы пола — только те, что попали в этот лист BSP (иначе пол просвечивает сквозь стены). */
    for (const patch of reg.floorPatches) emitPoly(patch.pts.map((p): V3 => [p.x, 0.001, p.y]), patch.fill, { stroke: patch.fill, strokeWidth: 0.35, tag: "floor" });
    for (const s of reg.floorSeams) emitLine([s.a.x, 0.002, s.a.y], [s.b.x, 0.002, s.b.y], s.color, s.wM, { minPx: s.minPx, maxPx: s.maxPx, tag: "floorSeam" });
    /* Плита перекрытия на отметке slabY = H + plenumM (как в Grilyato3D: в режиме «Снаружи»
       запотолочное пространство открыто со стороны скрытых стен, видны плита перекрытия,
       задние запотолочные стены и вертикальные евро-подвесы) */
    for (const fp of reg.floorTris) {
      emitPoly(fp.map((p): V3 => [p.x, slabY, p.y]), PALETTE.slab, { stroke: PALETTE.slab, strokeWidth: 0.8, tag: "slab" });
    }
    /* Подвесы: от верха стенки несущей до плиты перекрытия */
    for (const hm of hangerMeta) {
      if (!reg.hangers.includes(hm.pt)) continue;
      const yTop = ceilTopY;
      const yBot = slabY - (slabY - yTop) * hm.drop;
      emitEuroHanger(hm.pt.x, hm.pt.y, yBot, slabY, emitLine, emitPoly);
    }

    // Обе серии опираются на общую плоскость нижних полок.
    for (const f of reg.frame) {
      const su = f.drop;
      const dropY = (1 - su) * 0.12;
      const h = f.heightM;
      const yBotBase = flangeBotY + dropY;
      // Preserve the original joint planes across cuts made for visibility.
      const limits = (inset: number) => [
        Math.max(f.start, (f.jointStart ?? -Infinity) + inset),
        Math.min(f.end, (f.jointEnd ?? Infinity) - inset),
      ];
      // Section coordinates are measured from the centre of the painted underside.
      const point = (along: number, offset: number, up: number): V3 =>
        f.axis === "z" ? [f.pos + offset, yBotBase + up, along]
          : [along, yBotBase + up, f.pos + offset];
      const section = (width: number, low: number, high: number,
        tag: "whiteFlange" | "steelRib" | "steelWeb", color: string) => {
        const r = width / 2;
        const endFace = (along: number) => [
          point(along,-r,low), point(along,r,low),
          point(along,r,high), point(along,-r,high),
        ];
        const [from, to] = limits(r);
        if (to <= from) return;
        const start = endFace(from), end = endFace(to);
        const opts = { tag, strokeWidth: 0.1 };
        for (let i = 0; i < 4; i++) {
          const next = (i + 1) % 4;
          if (tag === "steelWeb" && i % 2 === 0) continue;
          emitPoly([start[i], end[i], end[next], start[next]], color, opts);
        }
        const cap = tag === "steelWeb" ? "steelRib" : tag;
        emitPoly(start, color, { ...opts, tag: cap });
        emitPoly(end, color, { ...opts, tag: cap });
      };
      section(FLANGE_M, 0, flangeThickness, "whiteFlange", "#ffffff");
      const ribHeight = economy ? 0.005 : 0.007;
      section(WEB_M, flangeThickness, h - ribHeight, "steelWeb", "#b8bec3");
      if (economy) {
        const radius = ribHeight / 2;
        const ring = Array.from({ length: 8 }, (_, i) => {
          const angle = i * Math.PI / 4;
          return [radius * Math.cos(angle), h - radius + radius * Math.sin(angle)];
        });
        const [from, to] = limits(radius);
        if (to <= from) continue;
        const start = ring.map(([x, y]) => point(from, x, y));
        const end = ring.map(([x, y]) => point(to, x, y));
        const options = { tag: "steelRib" as const, strokeWidth: 0.1 };
        for (let i = 0; i < ring.length; i++) {
          const next = (i + 1) % ring.length;
          emitPoly([start[i], end[i], end[next], start[next]], "#cbd0d4", options);
        }
        emitPoly(start, "#cbd0d4", options);
        emitPoly(end, "#cbd0d4", options);
      } else {
        section(0.0065, h - ribHeight, h, "steelRib", "#cbd0d4");
      }
    }

    /* Плиты 600×600: боковые грани 5 мм + нижняя поверхность; поднимающиеся — по своей высоте */
    const tileDraws: { yBot: number; dist: number; pts: RoomPoint[]; lift: number; edged: boolean }[] = [];
    for (const t of reg.tiles) {
      const lift = t.lift;
      const cx = t.pts.reduce((acc, p) => acc + p.x, 0) / t.pts.length;
      const cz = t.pts.reduce((acc, p) => acc + p.y, 0) / t.pts.length;
      tileDraws.push({ yBot: tileBotY + lift, dist: Math.hypot(camPos[0] - cx, camPos[2] - cz), pts: t.pts, lift, edged: t.edged });
    }
    tileDraws.sort((u, v) => (Math.abs(v.yBot - u.yBot) > 0.002 ? v.yBot - u.yBot : v.dist - u.dist));
    for (const td of tileDraws) {
      const yb = td.yBot;
      const yt = yb + TILE_T_M;
      /* Боковая грань 5 мм — видна при подъёме плиты (анимация) и у открытого торца снаружи */
      const n = td.pts.length;
      const cx = td.pts.reduce((acc, p) => acc + p.x, 0) / n;
      const cz = td.pts.reduce((acc, p) => acc + p.y, 0) / n;
      for (let i = 0; i < n; i++) {
        const a = td.pts[i];
        const b = td.pts[(i + 1) % n];
        const mx = (a.x + b.x) * 0.5;
        const mz = (a.y + b.y) * 0.5;
        const nx = mz - cz;
        const nz = -(mx - cx);
        const facingCam = (camPos[0] - mx) * nx + (camPos[2] - mz) * nz > 0;
        if (!facingCam && Math.abs(td.lift) < 0.001) continue;
        emitPoly([[a.x, yb, a.y], [b.x, yb, b.y], [b.x, yt, b.y], [a.x, yt, a.y]], PALETTE.tileSide, { stroke: PALETTE.tileSide, strokeWidth: 0.3, tag: "tile" });
      }
      /* Нижняя поверхность плиты: у целых модулей — контур-шов 600×600, у фрагментов —
       * контур цветом заливки (швы дорисовываются линиями ниже); перфорированная плита —
       * узор отверстий вместо сплошной заливки. */
      emitPoly(td.pts.map((p): V3 => [p.x, yb, p.y]), PALETTE.tileTop, {
        stroke: td.edged ? PALETTE.seam : PALETTE.tileTop,
        strokeWidth: td.edged ? 0.9 : 0.5,
        pattern: perforated ? "perfo" : undefined,
        tag: "tile",
      });
    }

    // Нижняя плоскость светильника опирается на полки наравне с плитами.
    const lightDraws: { yBot: number; dist: number; lt: LightQuad2D }[] = [];
    for (const lt of reg.lights) {
      if (lt.body.length === 0 && lt.diffusers.length === 0) continue;
      lightDraws.push({ yBot: tileBotY + lt.lift, dist: Math.hypot(camPos[0] - lt.ax, camPos[2] - lt.az), lt });
    }
    lightDraws.sort((u, v) => (Math.abs(v.yBot - u.yBot) > 0.002 ? v.yBot - u.yBot : v.dist - u.dist));
    for (const ld of lightDraws) {
      const { yBot: yb, lt } = ld;
      const yt = yb + LUMINAIRE_THICKNESS_M;

      /* Боковые стенки корпуса (видны при подъёме плиты в анимации и у открытого торца) */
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
          if (!facingCam && Math.abs(lt.lift) < 0.001) continue;
          emitPoly([[a.x, yb, a.y], [b.x, yb, b.y], [b.x, yt, b.y], [a.x, yt, a.y]], LUMINAIRE_SIDE_FILL, { stroke: LUMINAIRE_SIDE_STROKE, strokeWidth: 0.35, tag: "light" });
        }
      }

      /* Непрозрачный корпус светильника — одним примитивом (без обводки контуров,
         чтобы у фрагментов не появлялось внутренних диагональных линий) */
      if (lt.body.length > 0) emitPath(lt.body, yb + 0.0004, LUMINAIRE_BODY_FILL, { tag: "light" });

      emitPath(lt.body, yt, LUMINAIRE_BACK, { tag: "light" });

      /* Светящийся рассеиватель — одним примитивом с общим градиентом и ореолом */
      if (lt.diffusers.length > 0) {
        const anchorCam = toCam([lt.ax, yb, lt.az], cam);
        const anchorZ = Math.max(anchorCam[2], NEAR);
        emitPath(
          lt.diffusers,
          yb,
          LUMINAIRE_DIFFUSER,
          {
            pattern: "light",
            glow: true,
            grad: {
              cx: VIEW_W / 2 + (K * anchorCam[0]) / anchorZ,
              cy: VIEW_H / 2 - (K * anchorCam[1]) / anchorZ,
              r: Math.max(14, ((K * lt.ar) / anchorZ) * 1.3),
            },
            tag: "light",
          },
        );
      }
    }
  };

  const emitRegion = (reg: RegionData, depth: number) => {
    if (viewMode === "outside" && depth < 12 && reg.walls.length > 1) {
      const split = findSplittingWall(reg, cam2);
      if (split) {
        const { back, onPlane, front } = splitRegionByWall(reg, split.wall.a, split.away);
        if (back.floorTris.length > 0 || back.walls.length > 0) emitRegion(back, depth + 1);
        for (const w of sortWallsBackToFront(onPlane, cam2)) emitOpaqueWall(w);
        if (front.floorTris.length > 0 || front.walls.length > 0) emitRegion(front, depth + 1);
        return;
      }
    }
    emitLeaf(reg);
  };

  emitRegion({ floorTris, floorPatches, floorSeams, walls: visibleWalls, openRimWalls, hangers, frame: joinFrame(frame, poly), tiles, lights, seams }, 0);

  /* Привязка узора перфорации: проекция начала координат потолка на экран,
   * чтобы точки отверстий не «плавали» по плитам при вращении камеры. */
  const anchorCam = toCam([0, tileBotY, 0], cam);
  const anchorZ = Math.max(anchorCam[2], NEAR);
  const perfoOX = VIEW_W / 2 + (K * anchorCam[0]) / anchorZ;
  const perfoOY = VIEW_H / 2 - (K * anchorCam[1]) / anchorZ;

  const xs = poly.map(p => p.x), zs = poly.map(p => p.y);
  return {
    tileId: style.tileId ?? "white-aluminum",
    economy,
    tileOrigin: [(plan.colBreaksMm[1] ?? 0) / 1000, (plan.rowBreaksMm[1] ?? 0) / 1000],
    items, camera: cam, K, cx: VIEW_W / 2, cy: VIEW_H / 2, viewMode, hiddenWallCount, tileCount: tiles.length, perforated,
    tileGlossy: floorType === "tile" && style.tileGlossy === true, wallType, floorType,
    bounds: [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)], perfoOX, perfoOY,
  };
}

/* БЛОК: Отрисовка SVG-сцены (SceneCanvas) */
function SvgSceneCanvas({
  scene,
  ariaLabel,
  onPointerDown,
  onPointerMove,
  onEndDrag,
  onDoubleClick,
  onWheelZoom,
  className,
}: {
  scene: ArmstrongScene;
  ariaLabel: string;
  onPointerDown: (e: ReactPointerEvent<SVGSVGElement>) => void;
  onPointerMove: (e: ReactPointerEvent<SVGSVGElement>) => void;
  onEndDrag: () => void;
  onDoubleClick: () => void;
  onWheelZoom?: (deltaY: number) => void;
  className?: string;
}) {
  const sx = (p: V3) => scene.cx + (scene.K * p[0]) / p[2];
  const sy = (p: V3) => scene.cy - (scene.K * p[1]) / p[2];
  const pt = (p: V3) => `${sx(p).toFixed(1)} ${sy(p).toFixed(1)}`;
  const isOutside = scene.viewMode === "outside";
  /* Уникальные id узора перфорации и свечения светильника (карточка и полный экран). */
  const uid = useId().replace(/:/g, "");
  const perfoId = `a3d-perfo-${uid}`;
  const lightGlowId = `a3d-light-glow-${uid}`;
  /* Градиент свечения каждого светильника — в экранных координатах (userSpaceOnUse),
     привязан к центру ячейки, поэтому непрерывен по всем фрагментам одного светильника. */
  const lightGrads = scene.items
    .map((item, i) => (item.kind === "path" && item.pattern === "light" && item.grad ? { ...item.grad, id: `a3d-lg-${uid}-${i}` } : null))
    .filter((g): g is { cx: number; cy: number; r: number; id: string } => g !== null);
  const lightGradFill = new Map<number, string>();
  scene.items.forEach((item, i) => {
    if (item.kind === "path" && item.pattern === "light" && item.grad) lightGradFill.set(i, `a3d-lg-${uid}-${i}`);
  });
  return (
    <svg
      viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
      className={cn("block w-full cursor-grab touch-none select-none active:cursor-grabbing", className)}
      role="img"
      aria-label={ariaLabel}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onEndDrag}
      onPointerCancel={onEndDrag}
      onDoubleClick={onDoubleClick}
      onWheel={onWheelZoom ? (e) => { e.preventDefault(); onWheelZoom(e.deltaY); } : undefined}
    >
      <defs>
        <linearGradient id={`a3d-floor-gloss-${uid}`} x1="0" y1="0" x2="0.92" y2="1">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.12" />
          <stop offset="40%" stopColor="#ffffff" stopOpacity="0.025" />
          <stop offset="72%" stopColor="#ffffff" stopOpacity="0" />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="0.06" />
        </linearGradient>
        <radialGradient id={`a3d-bg-in-${uid}`} cx="50%" cy="42%" r="78%">
          <stop offset="0%" stopColor="#566166" />
          <stop offset="58%" stopColor="#343e42" />
          <stop offset="100%" stopColor="#20282b" />
        </radialGradient>
        <radialGradient id={`a3d-bg-out-${uid}`} cx="50%" cy="42%" r="78%">
          <stop offset="0%" stopColor="#626d71" />
          <stop offset="58%" stopColor="#394448" />
          <stop offset="100%" stopColor="#20282b" />
        </radialGradient>
        <pattern id={`a3d-stage-grid-${uid}`} width="32" height="32" patternUnits="userSpaceOnUse">
          <path d="M 32 0 L 0 0 0 32" fill="none" stroke="#ffffff" strokeOpacity="0.07" strokeWidth="0.8" />
        </pattern>
        <radialGradient id={`a3d-stage-vignette-${uid}`} cx="50%" cy="46%" r="68%">
          <stop offset="48%" stopColor="#101719" stopOpacity="0" />
          <stop offset="100%" stopColor="#101719" stopOpacity="0.4" />
        </radialGradient>
        {/* Светильники 600×600: те же градиенты и ореол свечения, что и на странице «Грильято» */}
        <LuminaireDefs grads={lightGrads} glowId={lightGlowId} />
        {/* Узор перфорации плиты: сетка мелких отверстий в шахматном порядке. Привязан к проекции
            начала координат потолка, чтобы точки не «плавали» по плитам при вращении камеры. */}
        <pattern id={perfoId} width="9" height="9" patternUnits="userSpaceOnUse" x={scene.perfoOX} y={scene.perfoOY}>
          <rect width="9" height="9" fill="#f7f7f4" />
          <circle cx="2.4" cy="2.4" r="1.25" fill="#b9bdb7" />
          <circle cx="6.9" cy="6.9" r="1.25" fill="#b9bdb7" />
        </pattern>
      </defs>
      <rect x="0" y="0" width={VIEW_W} height={VIEW_H} fill={isOutside ? `url(#a3d-bg-out-${uid})` : `url(#a3d-bg-in-${uid})`} />
      <rect x="0" y="0" width={VIEW_W} height={VIEW_H} fill={`url(#a3d-stage-grid-${uid})`} />
      {scene.items.map((item, i) => {
        if (item.kind === "poly") {
          return (
            <g key={`p-${i}`}>
              <polygon
                points={item.cam.map(pt).join(" ")}
                fill={item.pattern === "perfo" ? `url(#${perfoId})` : item.fill}
                fillOpacity={1}
                stroke={item.stroke ?? item.fill}
                strokeWidth={item.strokeWidth ?? 0.65}
                strokeLinejoin="round"
              />
              {scene.tileGlossy && item.tag === "floor" && <polygon points={item.cam.map(pt).join(" ")} fill={`url(#a3d-floor-gloss-${uid})`} stroke="none" pointerEvents="none" />}
            </g>
          );
        }
        if (item.kind === "path") {
          const gradId = lightGradFill.get(i);
          return (
            <path
              key={`pa-${i}`}
              d={item.subs.map((sub) => `M ${sub.map(pt).join(" L ")} Z`).join(" ")}
              fill={gradId ? `url(#${gradId})` : item.fill}
              fillRule="nonzero"
              fillOpacity={1}
              stroke={item.stroke}
              strokeWidth={item.strokeWidth}
              strokeLinejoin="round"
              filter={item.glow ? `url(#${lightGlowId})` : undefined}
            />
          );
        }
        return (
          <line key={`l-${i}`} x1={sx(item.a).toFixed(1)} y1={sy(item.a).toFixed(1)} x2={sx(item.b).toFixed(1)} y2={sy(item.b).toFixed(1)} stroke={item.color} strokeWidth={item.width.toFixed(2)} strokeLinecap="butt" />
        );
      })}
      <rect x="0" y="0" width={VIEW_W} height={VIEW_H} fill={`url(#a3d-stage-vignette-${uid})`} pointerEvents="none" />
    </svg>
  );
}

type ArmstrongCanvasProps = {
  scene: ArmstrongScene;
  ariaLabel: string;
  onPointerDown: (e: ReactPointerEvent<Element>) => void;
  onPointerMove: (e: ReactPointerEvent<Element>) => void;
  onEndDrag: () => void;
  onDoubleClick: () => void;
  onWheelZoom?: (deltaY: number) => void;
  className?: string;
  fillViewport?: boolean;
  paused?: boolean;
  orbitCamera?: Cam;
};

type ArmstrongWebGLEngine = {
  renderer: THREE.WebGLRenderer;
  world: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  environment: THREE.Texture;
  materials: Map<string, THREE.Material>;
  maps: Map<string, THREE.Texture>;
  canvas: HTMLCanvasElement;
  resize: ResizeObserver;
  group: THREE.Group | null;
  lastDraw: number;
  render: () => void;
  onContextLost: (event: Event) => void;
};

function ArmstrongWebGLCanvas({scene, orbitCamera, ariaLabel, onPointerDown, onPointerMove, onEndDrag, onDoubleClick, onWheelZoom, className, fillViewport, paused, onUnavailable}: ArmstrongCanvasProps & {onUnavailable:()=>void}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<ArmstrongWebGLEngine | null>(null);
  const sceneRef = useRef(scene);
  sceneRef.current = scene;
  const unavailableRef = useRef(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    const host = hostRef.current;
    if (!canvas || !host) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({canvas, alpha: true, antialias: true, powerPreference: "high-performance"});
    } catch {
      unavailableRef.current = true;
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
    camera.matrixAutoUpdate = false;
    camera.matrix.identity();
    camera.matrixWorldNeedsUpdate = true;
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
    const fillLight = new THREE.DirectionalLight("#c8d8e6", 1.15);
    fillLight.position.set(5, 1, -8);
    const rimLight = new THREE.DirectionalLight("#ffe7ab", 0.85);
    rimLight.position.set(-6, 2, -10);
    world.add(keyLight, keyLight.target, fillLight, rimLight);

    const engine: ArmstrongWebGLEngine = {
      renderer, world, camera, environment, materials: new Map(), maps: new Map(), canvas, group: null, lastDraw: 0,
      resize: new ResizeObserver(() => engine.render()),
      render: () => {
        const current = sceneRef.current;
        const width = canvas.clientWidth, height = canvas.clientHeight;
        if (!width || !height || !current) return;
        const full = fillViewport ?? false;
        const scale = full ? 1 : Math.min(width / VIEW_W, height / VIEW_H);
        const vw = full ? width : Math.round(VIEW_W * scale), vh = full ? height : Math.round(VIEW_H * scale);
        const left = Math.round((width - vw) / 2), bottom = Math.round((height - vh) / 2);
        if (canvas.width !== Math.floor(width * renderer.getPixelRatio()) || canvas.height !== Math.floor(height * renderer.getPixelRatio())) renderer.setSize(width, height, false);
        renderer.setScissorTest(false);
        renderer.setClearColor("#d9dfe0", 1);
        renderer.clear(true, true, true);
        renderer.setScissorTest(true);
        renderer.setViewport(left, bottom, vw, vh);
        renderer.setScissor(left, bottom, vw, vh);
        camera.aspect = full ? width / Math.max(1, height) : VIEW_W / VIEW_H;
        camera.fov = (2 * Math.atan(VIEW_H / (2 * current.K)) * 180) / Math.PI;
        camera.updateProjectionMatrix();
        renderer.render(world, camera);
        renderer.setScissorTest(false);
      },
      onContextLost: (event) => { event.preventDefault(); unavailableRef.current = true; onUnavailable(); },
    };
    engineRef.current = engine;
    engine.resize.observe(host);
    canvas.addEventListener("webglcontextlost", engine.onContextLost, false);
    return () => {
      engine.resize.disconnect();
      canvas.removeEventListener("webglcontextlost", engine.onContextLost);
      for (const child of [...world.children]) if (child !== hemi && child !== keyLight && child !== keyLight.target && child !== fillLight && child !== rimLight) world.remove(child);
      for (const material of engine.materials.values()) material.dispose();
      for (const map of engine.maps.values()) map.dispose();
      engine.maps.clear();
      environment.dispose();
      renderer.dispose();
      engineRef.current = null;
    };
  }, [fillViewport]);

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || paused || unavailableRef.current) return;
    if (engine.group) {
      engine.world.remove(engine.group);
      engine.group.traverse(obj => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
      });
    }
    const group = new THREE.Group();
    const buckets = new Map<string,{tag:string;fill:string;glow:boolean;positions:number[]}>();
    const lines = new Map<string,{tag:string;fill:string;positions:number[]}>();
    const panelLights: {light:THREE.SpotLight;target:THREE.Object3D}[] = [];
    const tri = (target:number[], a:V3, b:V3, c:V3) => target.push(a[0],a[1],-a[2],b[0],b[1],-b[2],c[0],c[1],-c[2]);
    const append = (pts:V3[], target:number[]) => { if(pts.length<3)return; for(let i=1;i<pts.length-1;i++) tri(target,pts[0],pts[i],pts[i+1]); };
    const bucket = (tag:string,fill:string,glow=false) => { const key=`${tag}|${fill}|${glow}`; let b=buckets.get(key); if(!b){b={tag,fill,glow,positions:[]};buckets.set(key,b);} return b.positions; };
    for (const item of scene.items) {
      if (item.kind === "poly") {
        append(item.cam, bucket(item.tag === "tile" && item.fill === PALETTE.tileTop ? "tileFace" : item.tag ?? "surface", item.fill));
      } else if (item.kind === "path") {
        if (item.tag === "wallFinish") continue;
        const target=bucket(item.tag ?? "surface",item.fill,Boolean(item.glow));
        for(const sub of item.subs) append(sub,target);
        if(item.glow && panelLights.length<6){
          const points=item.subs.flat(); if(!points.length)continue;
          const center=points.reduce((sum,p)=>sum.add(new THREE.Vector3(p[0],p[1],-p[2])),new THREE.Vector3()).multiplyScalar(1/points.length);
          const light=new THREE.SpotLight("#fff5db",2.1,4.5,Math.PI/2.7,0.7,2);
          const down=new THREE.Vector3(0,-1,0).transformDirection(profileCameraMatrix(scene.camera));
          light.position.copy(center).addScaledVector(down,0.16);
          light.target.position.copy(light.position).addScaledVector(down,2.2);
          panelLights.push({light,target:light.target});
        }
      } else if (item.tag !== "floorSeam" && item.tag !== "wallEdge") {
        const key=`${item.tag ?? "line"}|${item.color}`;
        let line=lines.get(key);if(!line){line={tag:item.tag ?? "line",fill:item.color,positions:[]};lines.set(key,line);}
        addTubeSegment(line.positions,item.a,item.b,item.width,scene.K);
      }
    }
    const active=new Set<string>();
    const acquire=(tag:string,fill:string,glow:boolean)=>{
      const finish=tag==="steelWeb" ? scene.economy : tag==="tileFace" ? scene.tileId : tag==="floor"?`${scene.floorType}${scene.tileGlossy}`:tag==="wall"?scene.wallType:"";
      const key=[tag,fill,glow,finish].join("|");active.add(key);
      if(!engine.materials.has(key))engine.materials.set(key,materialFor(tag,fill,glow));
      return engine.materials.get(key)!;
    };
    const renderBucket=(entry:{tag:string;fill:string;glow:boolean;positions:number[]})=>{
      if(entry.positions.length<9)return;
      const geometry=new THREE.BufferGeometry();
      geometry.setAttribute("position",new THREE.Float32BufferAttribute(entry.positions,3));
      geometry.computeVertexNormals();
      const matTag=entry.tag==="profile"?"barSide":entry.tag;
      const material=acquire(matTag,entry.fill,entry.glow);
      if (matTag === "whiteFlange" || matTag === "steelWeb" || matTag === "steelRib") {
        const metal = material as THREE.MeshStandardMaterial;
        const painted = matTag === "whiteFlange";
        metal.metalness = painted ? 0.12 : 0.65;
        metal.roughness = painted ? 0.39 : 0.46;
        if (matTag === "steelWeb") {
          // Each side is a strip. Keep the punches fixed to it during installation.
          const inverse = profileCameraMatrix(scene.camera).invert();
          const positions = geometry.getAttribute("position");
          const uv = new Float32Array(positions.count * 2);
          const point = new THREE.Vector3();
          for (let i = 0; i < positions.count; i += 3) {
            let base = Infinity;
            for (let j = i; j < i + 3; j++) {
              point.fromBufferAttribute(positions, j).applyMatrix4(inverse);
              uv[2*j] = (point.x + point.z) / 0.15;
              uv[2*j+1] = point.y;
              base = Math.min(base, point.y);
            }
            for (let j = i; j < i + 3; j++) uv[2*j+1] = (uv[2*j+1] - base) / 0.03;
          }
          geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
          const maskKey = scene.economy ? "economyPunches" : "webPunches";
          if (!engine.maps.has(maskKey)) {
            const canvas = document.createElement("canvas");
            canvas.width = 600;
            canvas.height = 120;
            const ctx = canvas.getContext("2d")!;
            ctx.fillStyle = "white";
            ctx.fillRect(0, 0, 600, 120);
            ctx.fillStyle = "black";
            ctx.beginPath();
            if (scene.economy) {
              ctx.roundRect(126, 67, 48, 34, 12);
              ctx.fill();
            } else {
              ctx.arc(150, 80, 14, 0, Math.PI * 2);
              ctx.fill();
              ctx.fillRect(444, 51, 12, 57);
              ctx.fillRect(440, 96, 20, 12);
            }
            const mask = new THREE.CanvasTexture(canvas);
            mask.wrapS = THREE.RepeatWrapping;
            engine.maps.set(maskKey, mask);
          }
          metal.alphaMap = engine.maps.get(maskKey)!;
          metal.alphaTest = 0.5;
        }
      }
      if (matTag === "tileFace") {
        const inverse = profileCameraMatrix(scene.camera).invert();
        const position = geometry.getAttribute("position");
        const uv = new Float32Array(position.count * 2);
        const point = new THREE.Vector3();
        for (let i = 0; i < position.count; i++) {
          point.fromBufferAttribute(position, i).applyMatrix4(inverse);
          uv[i * 2] = (point.x - scene.tileOrigin[0]) / 0.6;
          uv[i * 2 + 1] = (point.z - scene.tileOrigin[1]) / 0.6;
        }
        geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
        finishTile(material as THREE.MeshStandardMaterial, scene.tileId, engine.maps, engine.render);
      }
      if(matTag==="floor"||matTag==="wall"){
        const floor=matTag==="floor";
        finishSurface(material,geometry,profileCameraMatrix(scene.camera).invert(),
          floor?scene.floorType:scene.wallType==="paint"?null:scene.wallType==="concrete"?"castConcrete":scene.wallType,
          floor,engine.maps,[...scene.bounds],scene.tileGlossy);
      }
      const mesh=new THREE.Mesh(geometry,material);
      mesh.castShadow=matTag!=="shadow"&&matTag!=="light"&&matTag!=="wallFinish";
      mesh.receiveShadow=matTag==="floor"||matTag==="slab"||matTag==="plenum";
      group.add(mesh);
    };
    for(const entry of buckets.values())renderBucket(entry);
    for(const entry of lines.values()){
      if(entry.positions.length<9)continue;
      const geometry=new THREE.BufferGeometry();geometry.setAttribute("position",new THREE.Float32BufferAttribute(entry.positions,3));geometry.computeVertexNormals();
      const tag = entry.tag;
      const mesh=new THREE.Mesh(geometry,acquire(tag,entry.fill,false));mesh.castShadow=entry.tag==="hanger";group.add(mesh);
    }
    for(const light of panelLights)group.add(light.light,light.target);
    for(const [key,material] of engine.materials)if(!active.has(key)){material.dispose();engine.materials.delete(key);}
    engine.world.add(group);engine.group=group;engine.renderer.shadowMap.needsUpdate=true;
    engine.render();
    return ()=>{engine.world.remove(group);group.traverse(obj=>{const mesh=obj as THREE.Mesh;if(mesh.geometry)mesh.geometry.dispose();});};
  }, [scene, paused]);

  // Outside geometry is expressed in the camera frame in which it was built.
  // Move the eye through that frame without rebuilding the ceiling on every tick.
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || paused) return;
    const { camera } = engine;
    camera.matrixAutoUpdate = false;
    camera.matrix.identity();
    if (scene.viewMode === "outside") {
      camera.matrix.copy(profileCameraMatrix(scene.camera))
        .multiply(profileCameraMatrix(orbitCamera ?? scene.camera).invert());
    }
    camera.matrixWorldNeedsUpdate = true;
    const now = performance.now();
    const moving = now - engine.lastDraw < 240;
    engine.lastDraw = now;
    const fullRatio = Math.min(window.devicePixelRatio || 1, 1.35);
    const pixels = engine.canvas.clientWidth * engine.canvas.clientHeight;
    const ratio = moving ? Math.min(fullRatio, 0.65, Math.sqrt(620000 / Math.max(1, pixels))) : fullRatio;
    if (engine.renderer.getPixelRatio() !== ratio) engine.renderer.setPixelRatio(ratio);
    engine.render();
    if (ratio === fullRatio) return;
    const restore = window.setTimeout(() => {
      engine.renderer.setPixelRatio(fullRatio);
      engine.render();
    }, 200);
    return () => window.clearTimeout(restore);
  }, [scene, orbitCamera, paused]);

  if(unavailableRef.current) return <SvgSceneCanvas scene={scene} ariaLabel={ariaLabel} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onEndDrag={onEndDrag} onDoubleClick={onDoubleClick} onWheelZoom={onWheelZoom} className={className}/>;
  return <div ref={hostRef} className={cn("relative block w-full touch-none select-none overflow-hidden",className)} style={{aspectRatio:fillViewport?"auto":"3 / 2",backgroundColor:"#d9dfe0",backgroundImage:"radial-gradient(ellipse at 50% 38%, rgba(255,255,255,.78), transparent 72%), linear-gradient(180deg, #cdd5d7, #e6e9e9)",backgroundSize:"auto, 100% 100%"}} role="img" aria-label={ariaLabel} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onEndDrag} onPointerCancel={onEndDrag} onDoubleClick={onDoubleClick} onWheel={onWheelZoom?(e)=>{e.preventDefault();onWheelZoom(e.deltaY);}:undefined}><canvas ref={canvasRef} className="absolute inset-0 h-full w-full" aria-hidden="true"/></div>;
}

function SceneCanvas(props:ArmstrongCanvasProps){
  const [unavailable,setUnavailable]=useState(false);
  return unavailable?<SvgSceneCanvas {...props}/>:<ArmstrongWebGLCanvas {...props} onUnavailable={()=>setUnavailable(true)}/>;
}

/* БЛОК: Карточка «3D-осмотр помещения» с потолком Армстронг (Armstrong3DPreview) */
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
  const xs = polygon.map(p => p.x), ys = polygon.map(p => p.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  let best = findInteriorCenter(polygon), bestClearance = -1;
  for (let iy = 1; iy < 32; iy++) for (let ix = 1; ix < 32; ix++) {
    const point = { x: minX + ((maxX - minX) * ix) / 32, y: minY + ((maxY - minY) * iy) / 32 };
    if (!pointInPolygon(point.x, point.y, polygon)) continue;
    let nearest = Infinity;
    for (let i = 0; i < polygon.length; i++) {
      const a = polygon[i], b = polygon[(i + 1) % polygon.length], dx = b.x - a.x, dy = b.y - a.y;
      const t = clamp(((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
      nearest = Math.min(nearest, Math.hypot(point.x - a.x - dx * t, point.y - a.y - dy * t));
    }
    if (nearest > bestClearance) { best = point; bestClearance = nearest; }
  }
  return best;
}

export default function Armstrong3DPreview({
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
  compact = false,
  tileId,
  profileId,
  profileOptions,
  onChangeProfile,
  tileOptions,
  onChangeTile,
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
  compact?: boolean;
  tileId?: string;
  profileId?: string;
  profileOptions: readonly Pick<ArmstrongTile, "id" | "image" | "label">[];
  onChangeProfile: (id: string) => void;
  tileOptions: readonly ArmstrongTile[];
  onChangeTile: (id: string) => void;
}) {
  const [internalViewMode, setInternalViewMode] = useState<Grilyato3DViewMode>("corner");
  const viewMode = controlledViewMode ?? internalViewMode;
  const setViewMode = (next: Grilyato3DViewMode) => {
    setInternalViewMode(next);
    onChangeViewMode?.(next);
    setYaw(0);
    setPitch(0);
  };
  const [yaw, setYaw] = useState(0);
  const [pitch, setPitch] = useState(0);
  const [zoomed, setZoomed] = useState(false);
  const [fullscreenView, setFullscreenView] = useState<"inside" | "outside">("inside");
  const [walkPosition, setWalkPosition] = useState<RoomPoint | null>(null);
  const [walkYaw, setWalkYaw] = useState(0);
  const [walkPitch, setWalkPitch] = useState(0);
  const [zoom, setZoom] = useState<Grilyato3DZoom>(() => loadGrilyato3DZoom());
  /** Режим построения: idle — готовый потолок, auto — «Автоматически», manual — выбор кнопок элементов. */
  const [buildMode, setBuildMode] = useState<"idle" | "auto" | "manual">("idle");
  const [buildPlaying, setBuildPlaying] = useState(false);
  const [buildElapsedMs, setBuildElapsedMs] = useState(0);
  const [buildRunId, setBuildRunId] = useState(0);
  /** Включённые кнопками элементы и их локальный прогресс анимации 0..1 (остаются до повторного нажатия). */
  const [manualProgress, setManualProgress] = useState<Partial<Record<ArmstrongBuildStageId, number>>>({});
  const [lastManualStage, setLastManualStage] = useState<ArmstrongBuildStageId | null>(null);
  const [wheelZoom, setWheelZoom] = useState(1);
  const [orbitSpin, setOrbitSpin] = useState(false);
  const [panel, setPanel] = useState<"finish" | "tile" | "profile" | null>(null);
  const finishOpen = panel === "finish";
  const tileOpen = panel === "tile";
  const profileOpen = panel === "profile";
  const selection = profileOpen
    ? { title: "Т-профиль", label: "выбор профиля", options: profileOptions, id: profileId, change: onChangeProfile }
    : { title: "Потолочная плита", label: "выбор плиты", options: tileOptions, id: tileId, change: onChangeTile };
  const [detailsOpen, setDetailsOpen] = useState(false);
  /** Скорость автоматического вращения помещения (множитель базовой 42 °/с). */
  const [spinSpeed, setSpinSpeed] = useState(0.35);
  const buildElapsedRef = useRef(0);
  const manualProgressRef = useRef<Partial<Record<ArmstrongBuildStageId, number>>>({});
  const walkPositionRef = useRef<RoomPoint | null>(null);
  walkPositionRef.current = walkPosition;
  const walkYawRef = useRef(0);
  walkYawRef.current = walkYaw;
  const walkKeysRef = useRef(new Set<string>());
  const wheelZoomRef = useRef(1);
  const wheelZoomTargetRef = useRef(1);
  const wheelZoomRafRef = useRef(0);
  const outline = useMemo(() => getRoomPolygon(input, plan), [input, plan]);

  useEffect(() => {
    if (zoomed || viewMode === "outside") return;
    setInternalViewMode("outside");
    onChangeViewMode?.("outside");
  }, [zoomed, viewMode, onChangeViewMode]);
  const dragRef = useRef<{ x: number; y: number; yaw: number; pitch: number } | null>(null);
  const yawRef = useRef(0);
  yawRef.current = yaw;

  useEffect(() => {
    if (!zoomed || !orbitSpin) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(80, Math.max(0, now - last));
      last = now;
      if (fullscreenView === "inside") setWalkYaw(walkYawRef.current + (dt / 1000) * 42 * spinSpeed);
      else setYaw(yawRef.current + (dt / 1000) * 42 * spinSpeed);
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [zoomed, fullscreenView, orbitSpin, spinSpeed]);

  const toggleOrbitSpin = () => {
    setOrbitSpin((v) => !v);
  };

  const handleWheelZoom = (deltaY: number) => {
    wheelZoomTargetRef.current = clamp(wheelZoomTargetRef.current * Math.exp(-deltaY * 0.00115), ARMSTRONG_3D_WHEEL_ZOOM_MIN, ARMSTRONG_3D_WHEEL_ZOOM_MAX);
    if (wheelZoomRafRef.current) return;
    let last = performance.now();
    const animateZoom = (now: number) => {
      const dt = Math.min(50, Math.max(0, now - last)); last = now;
      const current = wheelZoomRef.current, target = wheelZoomTargetRef.current;
      const next = current + (target - current) * (1 - Math.exp(-dt / 90));
      if (Math.abs(target - next) < 0.002) {
        wheelZoomRef.current = wheelZoomTargetRef.current; setWheelZoom(wheelZoomTargetRef.current); wheelZoomRafRef.current = 0; return;
      }
      wheelZoomRef.current = next; setWheelZoom(next); wheelZoomRafRef.current = requestAnimationFrame(animateZoom);
    };
    wheelZoomRafRef.current = requestAnimationFrame(animateZoom);
  };
  const timeline = useMemo(() => getArmstrongBuildTimeline(plan), [plan]);
  const totalAnimMs = useMemo(() => timeline.reduce((acc, s) => acc + s.durationMs, 0), [timeline]);
  const hasManualAnimating =
    buildMode === "manual" &&
    Object.values(manualProgress).some((v) => v !== undefined && v < 1);
  const buildAnim = useMemo(() => {
    if (!zoomed || buildMode === "idle") return null;
    if (buildMode === "manual") return buildArmstrongManualAnimState(plan, manualProgress, lastManualStage);
    return computeArmstrongBuildAnimState(plan, buildElapsedMs, null);
  }, [zoomed, buildMode, plan, manualProgress, lastManualStage, buildElapsedMs]);

  useEffect(() => {
    saveGrilyato3DZoom(zoom);
  }, [zoom]);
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
      const angle = walkYawRef.current * Math.PI / 180;
      const fx = Math.cos(angle), fz = Math.sin(angle), rx = -fz, rz = fx;
      const forward = Number(keys.has("arrowup")) - Number(keys.has("arrowdown"));
      const strafe = Number(keys.has("arrowright")) - Number(keys.has("arrowleft"));
      const magnitude = Math.hypot(forward, strafe) || 1;
      const speed = keys.has("shift") ? 3.2 : 1.4;
      const dx = (fx * forward + rx * strafe) / magnitude * speed * dt;
      const dz = (fz * forward + rz * strafe) / magnitude * speed * dt;
      const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.035));
      const sx = dx / steps, sz = dz / steps;
      let next = current;
      for (let i = 0; i < steps; i++) {
        const candidate = { x: next.x + sx, y: next.y + sz };
        if (isWalkablePoint(candidate, outline, 0.6)) { next = candidate; continue; }
        const slideX = { x: next.x + sx, y: next.y }, slideZ = { x: next.x, y: next.y + sz };
        const slide = isWalkablePoint(slideX, outline, 0.6) ? slideX : isWalkablePoint(slideZ, outline, 0.6) ? slideZ : null;
        if (!slide) break;
        next = slide;
      }
      if (next.x !== current.x || next.y !== current.y) { walkPositionRef.current = next; setWalkPosition(next); }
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
    const onKeyUp = (e: KeyboardEvent) => walkKeysRef.current.delete(e.key.toLowerCase());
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
      const next: Partial<Record<ArmstrongBuildStageId, number>> = { ...prev };
      let stillRunning = false;
      for (const key of Object.keys(prev) as ArmstrongBuildStageId[]) {
        const cur = prev[key];
        if (cur === undefined || cur >= 1) continue;
        const dur = ARMSTRONG_STAGE_DETAILS[key].durationMs;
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
  const toggleStageBuild = (id: ArmstrongBuildStageId) => {
    setBuildPlaying(false);
    const base = buildMode === "manual" ? manualProgressRef.current : {};
    const next: Partial<Record<ArmstrongBuildStageId, number>> = { ...base };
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

  const styleOpts = useMemo(() => ({ wallType, wallColorId, floorType, floorColorId, tileGlossy, wheelZoom: zoomed ? wheelZoom : 1, tileId, profileId }), [wallType, wallColorId, floorType, floorColorId, tileGlossy, wheelZoom, zoomed, tileId, profileId]);
  const renderViewMode: Grilyato3DViewMode = zoomed ? fullscreenView === "inside" ? "center" : "outside" : viewMode;
  const walkCamera = useMemo(() => zoomed && fullscreenView === "inside" ? { position: walkPosition ?? findWalkCameraStart(outline), yaw: walkYaw, pitch: walkPitch } : null, [zoomed, fullscreenView, walkPosition, outline, walkYaw, walkPitch]);
  const orbitCamera = useMemo(() => (zoomed ? fullscreenView === "outside" : viewMode === "outside")
    ? exteriorCamera(outline, clamp(plan.lengthMm / 1000, 0.3, 200),
        clamp(plan.widthMm / 1000, 0.3, 200), ROOM_HEIGHT_M + clamp(input.hangerLen / 1000, 0.12, 2.5), yaw)
    : undefined, [outline, plan.lengthMm, plan.widthMm, input.hangerLen, yaw, viewMode, zoomed, fullscreenView]);
  const visibleKey = orbitCamera ? outline.map((a, i) => {
    const b = outline[(i + 1) % outline.length];
    const n = outwardEdgeNormal(outline, i);
    return n.x * (orbitCamera.pos[0] - (a.x + b.x) / 2) +
      n.y * (orbitCamera.pos[2] - (a.y + b.y) / 2) > 0.002 ? "1" : "0";
  }).join("") : yaw;
  const scene = useMemo(() => buildArmstrongScene(input, plan, zoomed && fullscreenView === "inside" ? walkYaw : yaw, zoomed && fullscreenView === "inside" ? walkPitch : pitch, renderViewMode, "1x", styleOpts, null, walkCamera),
    [input, plan, visibleKey, pitch, walkYaw, walkPitch, walkPosition, zoomed, fullscreenView, renderViewMode, styleOpts, walkCamera]);
  const fullScene = useMemo(() => (buildAnim ? buildArmstrongScene(input, plan, zoomed && fullscreenView === "inside" ? walkYaw : yaw, zoomed && fullscreenView === "inside" ? walkPitch : pitch, renderViewMode, "1x", styleOpts, buildAnim, walkCamera) : scene), [buildAnim, input, plan, yaw, pitch, walkYaw, walkPitch, walkCamera, zoomed, fullscreenView, renderViewMode, styleOpts, scene]);
  const currentMeta = VIEW_MODES.find((m) => m.id === viewMode) ?? VIEW_MODES[0];

  const resetWheelZoom = () => {
    wheelZoomRef.current = wheelZoomTargetRef.current = 1;
    setWheelZoom(1);
  };
  const openWalkView = () => {
    setDetailsOpen(false);
    setPanel(null);
    setFullscreenView("inside");
    const start = findWalkCameraStart(outline);
    const target = findInteriorCenter(outline);
    const startYaw = Math.atan2(target.y - start.y, target.x - start.x) * 180 / Math.PI;
    walkPositionRef.current = start;
    walkYawRef.current = startYaw;
    setWalkPosition(start);
    setWalkYaw(startYaw);
    setWalkPitch(0.1);
    setOrbitSpin(false);
    resetWheelZoom();
    setZoomed(true);
  };
  const switchFullscreenView = (mode: "inside" | "outside") => {
    if (fullscreenView === mode) return;
    walkKeysRef.current.clear();
    setOrbitSpin(false);
    if (mode === "inside") {
      const start = findWalkCameraStart(outline), target = findInteriorCenter(outline);
      const startYaw = Math.atan2(target.y - start.y, target.x - start.x) * 180 / Math.PI;
      walkPositionRef.current = start;
      walkYawRef.current = startYaw;
      setWalkPosition(start);
      setWalkYaw(startYaw);
      setWalkPitch(0.1);
    } else {
      setYaw(0);
      setPitch(0);
    }
    resetWheelZoom();
    setFullscreenView(mode);
  };

  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { x: e.clientX, y: e.clientY, yaw: zoomed && fullscreenView === "inside" ? walkYaw : yaw, pitch: zoomed && fullscreenView === "inside" ? walkPitch : pitch };
  };
  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (zoomed && fullscreenView === "inside") {
      const nextYaw = d.yaw + dx * 0.24;
      const nextPitch = clamp(d.pitch - dy * 0.0025, -0.75, 0.75);
      walkYawRef.current = nextYaw;
      setWalkYaw(nextYaw);
      setWalkPitch(nextPitch);
    } else if (viewMode === "center" && !zoomed) {
      setYaw(d.yaw + dx * 0.34);
      setPitch(clamp(d.pitch - dy * 0.0032, -1.05, 1.05));
    } else if ((zoomed && fullscreenView === "outside") || viewMode === "outside") {
      setYaw(d.yaw - dx * 0.36);
    } else {
      setYaw(clamp(d.yaw + dx * 0.3, -68, 68));
      setPitch(clamp(d.pitch - dy * 0.0028, -0.78, 0.85));
    }
  };
  const endDrag = () => {
    dragRef.current = null;
  };
  const resetView = () => {
    if (zoomed && fullscreenView === "inside") { setWalkPitch(0); return; }
    setYaw(0);
    setPitch(0);
  };

  return (
    <>
      <div className="calc-visual-card overflow-hidden rounded-2xl border border-line bg-white shadow-[0_2px_20px_rgba(20,25,27,0.04)] animate-scheme-in" data-testid="armstrong-3d-card">
        <div className={cn("flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-b border-line", compact ? "px-3 py-2 lg:px-4" : "px-4 py-3 lg:px-5")}>
          <div className="flex flex-wrap items-center gap-2">
            <Box size={16} strokeWidth={2.3} className="text-graphite/55" />
            <span className={cn("font-extrabold text-graphite", compact ? "text-[13px]" : "text-[14.5px]")}>3D</span>
          </div>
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
        <div className="relative bg-[#f4f5f5]">
          {/* Колесо мыши в карточке не масштабирует сцену: карточка закреплена при прокрутке, и колесо над ней
              должно просто листать страницу (как над планом фасада на «Сайдинге»). Масштаб колесом — в полноэкранном окне. */}
          <SceneCanvas scene={scene} orbitCamera={orbitCamera} paused={zoomed} ariaLabel={`3D-вид помещения (${currentMeta.label}) с потолком Армстронг`} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onEndDrag={endDrag} onDoubleClick={resetView} className={cn("ceiling-3d-fit", compact ? "max-h-[440px]" : "max-h-[540px]")} />
        </div>
      </div>

      {/* Полноэкранное окно вынесено в document.body: карточка 3D-вида стоит в закреплённом при прокрутке
          блоке, и без выноса окно оказалось бы под шапкой сайта */}
      {zoomed && createPortal(
        <div className="fixed inset-0 z-[100] flex flex-col bg-graphite" role="dialog" aria-modal="true" aria-label="3D-вид помещения Армстронг на весь экран" onClick={() => setZoomed(false)}>
          <div className="flex min-h-0 flex-1 flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="relative z-20 flex flex-wrap items-center gap-2 bg-graphite px-3 py-2.5 text-xs font-bold text-white shadow-md sm:px-5" data-testid="armstrong-3d-fullscreen-bar">
              <div className="flex rounded-xl bg-black/25 p-1" role="group" aria-label="Режим осмотра">
                {(["inside", "outside"] as const).map(mode => <button key={mode} type="button" aria-pressed={fullscreenView === mode} onClick={() => switchFullscreenView(mode)} className={cn("flex h-8 items-center gap-2 rounded-lg px-3 transition-colors", fullscreenView === mode ? "bg-white text-graphite" : "text-white/70 hover:bg-white/10")}>{mode === "inside" ? <><Footprints size={16}/>Внутри</> : <><Box size={16}/>Снаружи</>}</button>)}
              </div>
              <button type="button" aria-pressed={orbitSpin} onClick={toggleOrbitSpin} data-testid="armstrong-3d-orbit-spin" className={cn("flex h-10 items-center gap-2 rounded-xl border px-3 transition-colors", orbitSpin ? "border-pro bg-pro text-graphite" : "border-white/20 hover:bg-white/10")}>{orbitSpin ? <Square size={13} fill="currentColor"/> : <RotateCw size={16}/>} {orbitSpin ? "Стоп" : "Автоповорот"}</button>
              <label className="flex items-center gap-2 px-1 text-white/80"><input type="range" min={0.1} max={1} step={0.05} value={spinSpeed} onChange={e => setSpinSpeed(Number(e.target.value))} aria-label="Скорость автоповорота" data-testid="armstrong-3d-spin-speed" className="w-20 cursor-pointer accent-pro"/><span className="w-10 tabular-nums">{spinSpeed.toLocaleString("ru-RU")}×</span></label>
              <button type="button" aria-expanded={finishOpen} onClick={() => setPanel(finishOpen ? null : "finish")} className={cn("flex h-10 items-center gap-2 rounded-xl border px-3", finishOpen ? "border-white bg-white text-graphite" : "border-white/20 hover:bg-white/10")}>Отделка <ChevronDown size={15} className={finishOpen ? "rotate-180" : ""}/></button>
              <button type="button" aria-expanded={tileOpen}
                onClick={() => { setDetailsOpen(false); setPanel(tileOpen ? null : "tile"); }}
                className={cn("flex h-10 items-center gap-2 rounded-xl border px-3",
                  tileOpen ? "border-white bg-white text-graphite" : "border-white/20 hover:bg-white/10")}>
                Плита <ChevronDown size={15} className={tileOpen ? "rotate-180" : ""}/>
              </button>
              <button type="button" aria-expanded={profileOpen}
                onClick={() => { setDetailsOpen(false); setPanel(profileOpen ? null : "profile"); }}
                className={cn("flex h-10 items-center gap-2 rounded-xl border px-3",
                  profileOpen ? "border-white bg-white text-graphite" : "border-white/20 hover:bg-white/10")}>
                Профиль <ChevronDown size={15} className={profileOpen ? "rotate-180" : ""}/>
              </button>
              <div className="ml-auto flex items-center gap-2">
                <button type="button" data-testid="armstrong-3d-auto-build" onClick={() => {setDetailsOpen(false); if (buildPlaying) resetBuildAnim(); else startAutoBuild();}} className="flex h-10 items-center gap-2 rounded-xl bg-pro px-3 text-graphite hover:bg-pro-soft">{buildPlaying ? <><Square size={13} fill="currentColor"/>Остановить монтаж</> : <><Play size={14} fill="currentColor"/>Показать монтаж</>}</button>
                <button type="button" aria-expanded={detailsOpen} onClick={() => { setPanel(null); setDetailsOpen(v => !v); }} className={cn("flex h-10 items-center gap-2 rounded-xl border px-3", detailsOpen ? "border-white bg-white text-graphite" : "border-white/20 hover:bg-white/10")}><Layers size={16}/>Детали{buildMode === "manual" && ` · ${Object.keys(manualProgress).length}`}<ChevronDown size={15} className={detailsOpen ? "rotate-180" : ""}/></button>
                <button type="button" onClick={() => setZoomed(false)} aria-label="Закрыть" className="grid size-10 place-items-center rounded-xl hover:bg-white/10"><X size={20}/></button>
              </div>
            </div>
            <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-white">
              {(tileOpen || profileOpen) && (
                <aside aria-label={selection.title} className="absolute left-3 top-3 z-10 max-h-[calc(100%-1.5rem)] w-80 max-w-[94%] overflow-y-auto overscroll-contain rounded-2xl bg-white p-3 text-graphite shadow-xl ring-1 ring-black/10">
                  <div className="mb-2 flex items-center justify-between">
                    <strong className="text-sm">{selection.title}</strong>
                    <button type="button" aria-label={"Закрыть " + selection.label} className="rounded-lg p-2 hover:bg-smoke" onClick={() => setPanel(null)}><X size={16}/></button>
                  </div>
                  <div className="grid gap-1">
                    {selection.options.map(option => (
                      <button key={option.id} type="button" aria-pressed={option.id === selection.id}
                        onClick={() => selection.change(option.id)}
                        className={cn("flex items-center gap-3 rounded-xl p-2 text-left text-xs font-bold transition-colors",
                          option.id === selection.id ? "bg-graphite text-white" : "hover:bg-smoke")}>
                        <img src={option.image} alt="" className="size-10 shrink-0 rounded-lg bg-white object-cover ring-1 ring-black/10"/>
                        <span className="flex-1">{option.label}</span>
                        {option.id === selection.id && <Check size={17} className="text-pro"/>}
                      </button>
                    ))}
                  </div>
                </aside>
              )}
              {finishOpen && onChangeSurfaces && (
                <aside data-testid="armstrong-3d-finish-control" aria-label="Отделка помещения" className="absolute left-3 top-3 z-10 max-h-[calc(100%-1.5rem)] w-80 max-w-[94%] overflow-y-auto rounded-2xl bg-white p-3 text-graphite shadow-xl ring-1 ring-black/10">
                  <div className="mb-2 flex items-center justify-between"><strong className="text-sm">Отделка помещения</strong><button type="button" aria-label="Закрыть отделку" className="rounded-lg p-2 hover:bg-smoke" onClick={() => setPanel(null)}><X size={16}/></button></div>
                  <div className="mb-1 text-[11px] font-extrabold uppercase tracking-wider text-graphite/50">Стены · {getGrilyatoWallColor(wallColorId).name}</div>
                  <div className="grid grid-cols-4 gap-1 rounded-xl bg-smoke p-1" role="group" aria-label="Отделка стен">{GRILYATO_WALL_TYPES.map(wt => <button key={wt.id} type="button" aria-pressed={wallType === wt.id} onClick={() => onChangeSurfaces({wallType:wt.id,wallColorId,floorType,floorColorId})} className={cn("rounded-lg px-1.5 py-1 text-[11px] font-bold",wallType === wt.id ? "bg-graphite text-white" : "text-graphite/65 hover:bg-white")}>{wt.label}</button>)}</div>
                  <div className="mt-1.5 flex flex-wrap gap-1 rounded-lg border border-line px-2 py-1.5" role="radiogroup" aria-label="Цвет стен">{GRILYATO_WALL_COLORS.map(c => <button key={c.id} type="button" role="radio" aria-checked={wallColorId === c.id} aria-label={`Цвет стен: ${c.name}`} title={c.name} onClick={() => onChangeSurfaces({wallType,wallColorId:c.id,floorType,floorColorId})} className={cn("size-[18px] rounded-full border border-graphite/15",wallColorId === c.id && "ring-2 ring-pro")} style={{background:c.hex}}/>)}</div>
                  <div className="mb-1 mt-3 text-[11px] font-extrabold uppercase tracking-wider text-graphite/50">Пол · {getGrilyatoFloorColor(floorColorId).name}</div>
                  <div className="grid grid-cols-3 gap-1 rounded-xl bg-smoke p-1" role="group" aria-label="Покрытие пола">{GRILYATO_FLOOR_TYPES.map(ft => <button key={ft.id} type="button" aria-pressed={floorType === ft.id} onClick={() => onChangeSurfaces({wallType,wallColorId,floorType:ft.id,floorColorId})} className={cn("rounded-lg px-1.5 py-1 text-[11px] font-bold",floorType === ft.id ? "bg-graphite text-white" : "text-graphite/65 hover:bg-white")}>{ft.label}</button>)}</div>
                  <div className="mt-1.5 flex flex-wrap gap-1 rounded-lg border border-line px-2 py-1.5" role="radiogroup" aria-label="Цвет пола">{GRILYATO_FLOOR_COLORS.map(c => <button key={c.id} type="button" role="radio" aria-checked={floorColorId === c.id} aria-label={`Цвет пола: ${c.name}`} title={c.name} onClick={() => onChangeSurfaces({wallType,wallColorId,floorType,floorColorId:c.id})} className={cn("size-[18px] rounded-full border border-graphite/15",floorColorId === c.id && "ring-2 ring-pro")} style={{background:c.hex}}/>)}</div>
                  {floorType === "tile" && <div className="mt-3 grid grid-cols-2 gap-1 rounded-lg border border-line bg-smoke p-1" role="group" aria-label="Поверхность керамогранита">{[false,true].map(glossy => <button key={String(glossy)} type="button" aria-pressed={tileGlossy === glossy} onClick={() => onChangeSurfaces({wallType,wallColorId,floorType,floorColorId,tileGlossy:glossy})} className={cn("rounded-md py-1.5 text-xs font-bold",tileGlossy === glossy ? "bg-graphite text-white" : "text-graphite/70 hover:bg-white")}>{glossy ? "Глянцевый" : "Матовый"}</button>)}</div>}
                </aside>
              )}
              {detailsOpen && (
                <aside data-testid="armstrong-3d-parts" aria-label="Ручная сборка" className="absolute right-3 top-3 z-10 max-h-[calc(100%-1.5rem)] w-72 max-w-[94%] overflow-y-auto overscroll-contain rounded-2xl bg-white p-3 text-graphite shadow-xl ring-1 ring-black/10">
                  <div className="flex items-center justify-between px-1">
                    <strong className="text-sm">Собрать по деталям</strong>
                    <button type="button" aria-label="Свернуть детали" className="rounded-lg p-2 hover:bg-smoke" onClick={() => setDetailsOpen(false)}><X size={16}/></button>
                  </div>
                  <button type="button" data-testid="armstrong-3d-build-reset" onClick={resetBuildAnim}
                    aria-pressed={buildMode !== "manual" && !buildPlaying}
                    className="mt-1 flex h-10 w-full items-center gap-2 rounded-xl border border-line px-3 text-xs font-bold hover:bg-smoke aria-pressed:bg-graphite aria-pressed:text-white">
                    <Layers size={16}/>Весь потолок
                    {buildMode !== "manual" && !buildPlaying && <Check size={16} className="ml-auto text-pro"/>}
                  </button>
                  {ARMSTRONG_PART_GROUPS.map(group => (
                    <div key={group.title} className="mt-3">
                      <h3 className="mb-1 px-2 text-[10px] font-extrabold uppercase tracking-widest text-graphite/55">{group.title}</h3>
                      {group.items.map(([id, label, Icon]) => {
                        const active = buildMode === "manual" && manualProgress[id] !== undefined;
                        const available = armstrongStageHasElements(plan, id);
                        return <button key={id} type="button" disabled={!available} aria-pressed={active}
                          data-testid={`armstrong-3d-build-stage-${id}`} onClick={() => toggleStageBuild(id)}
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
              <SceneCanvas scene={fullScene} orbitCamera={fullscreenView === "outside" ? orbitCamera : undefined} ariaLabel={`3D-вид помещения ${fullscreenView === "inside" ? "внутри" : "снаружи"} с потолком Армстронг на весь экран`} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onEndDrag={endDrag} onDoubleClick={resetView} onWheelZoom={handleWheelZoom} className="h-full max-h-full w-full" />
              {buildAnim && (
                <div className="pointer-events-none absolute top-3 left-1/2 flex w-max max-w-[92%] -translate-x-1/2 flex-col gap-1.5 rounded-xl bg-graphite/90 px-3.5 py-2 text-white shadow-lg backdrop-blur-sm" role="status" aria-live="polite" data-testid="armstrong-3d-build-status">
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
                    <div className="h-full rounded-full bg-pro transition-[width] duration-75" style={{ width: `${Math.round(buildAnim.totalProgress * 100)}%` }} />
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
