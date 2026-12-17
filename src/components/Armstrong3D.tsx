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
import { Box, Compass, Eye, Maximize2, Play, RotateCw, ScanEye, Square, X } from "lucide-react";
import {
  DEFAULT_GRILYATO_FLOOR_COLOR,
  DEFAULT_GRILYATO_FLOOR_TYPE,
  DEFAULT_GRILYATO_WALL_COLOR,
  DEFAULT_GRILYATO_WALL_TYPE,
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
import { isPerforatedArmstrongTile } from "../data/armstrong";
import { LuminaireDefs, LUMINAIRE_INSET_M } from "./Luminaire3D";
import { buildWallFinish, wallFinishScale } from "./WallFinish3D";
import { loadGrilyato3DZoom, saveGrilyato3DZoom } from "../utils/calcStorage";
import { cn } from "../utils/cn";

/* БЛОК: Параметры камеры и холста (идентичны Grilyato3D.tsx, чтобы оба 3D-вида вели себя одинаково) */
const VIEW_W = 900;
const VIEW_H = 600;
const ROOM_HEIGHT_M = 3;
const NEAR = 0.16;
const FOCAL_INSIDE_1X = VIEW_W / 2;
const FOCAL_OUTSIDE_1X = 570;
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
  angle: "#e9e9e5",
  slab: "#30363c",
  plenumWall: "#282e33",
};
PALETTE.crossFlange = PALETTE.crossFlange.toLowerCase();
const HANGER_COLOR = "#8f98a0";
/** Цвет контура рамки корпуса светильника 600×600. */
const LIGHT_EDGE = "#b0b8c2";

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
  | { kind: "poly"; cam: V3[]; fill: string; stroke?: string; strokeWidth?: number; pattern?: "perfo"; tag?: "wall" | "floor" | "slab" | "tile" | "light" | "profile" | "angle" | "shadow" | "plenum" }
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
  K: number;
  cx: number;
  cy: number;
  viewMode: Grilyato3DViewMode;
  hiddenWallCount: number;
  tileCount: number;
  /** True, если выбрана перфорированная плита — нижние грани плит заливаются узором отверстий. */
  perforated: boolean;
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
  webFill: string;
  flangeFill: string;
  flangeSide: string;
  /** Прогресс появления при анимации (1 — на своём месте). */
  drop: number;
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
  style: { wallType?: GrilyatoWallType; wallColorId?: string; floorType?: GrilyatoFloorType; floorColorId?: string; wheelZoom?: number; tileId?: string } = {},
  anim?: ArmstrongBuildAnimState | null,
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
  const flangeBotY = H - MAIN_H_M;
  /* Плиты лежат НА полках: их низ на 2 мм выше низа полки (толщина листа полки). */
  const tileBotY = flangeBotY + 0.002;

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
  if (viewMode === "center") {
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
    const midX = L / 2;
    const midZ = W / 2;
    const orbitRad = ((-126 + yaw) * Math.PI) / 180;
    const dirX = Math.cos(orbitRad);
    const dirZ = Math.sin(orbitRad);
    const rightX = -dirZ;
    const rightZ = dirX;
    const tanH = (VIEW_W * 0.43) / focalBase;
    const tanV = (VIEW_H * 0.42) / focalBase;
    const targetY = slabY * 0.5;
    let dist = 1.6;
    for (const p of poly) {
      const dx = p.x - midX;
      const dz = p.y - midZ;
      const towardCam = dx * dirX + dz * dirZ;
      const lateral = Math.abs(dx * rightX + dz * rightZ);
      dist = Math.max(dist, towardCam + lateral / tanH);
      for (const y of [-0.04, slabY]) {
        const vert = Math.abs(y - targetY) + Math.abs(targetY - camY) * 0.25;
        dist = Math.max(dist, towardCam + vert / tanV);
      }
      dist = Math.max(dist, towardCam + 0.9);
    }
    dist *= 1.06;
    camPos = [midX + dirX * dist, camY, midZ + dirZ * dist];
    const lookYawDeg = (Math.atan2(midZ - camPos[2], midX - camPos[0]) * 180) / Math.PI;
    cam = makeCam(camPos, lookYawDeg, (Math.atan2(targetY - camY, dist) * 180) / Math.PI);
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
        frame.push({ axis, pos, start: s0, end: s1, heightM, webFill: kind === "main" ? PALETTE.mainWeb : PALETTE.crossWeb, flangeFill: kind === "main" ? PALETTE.mainFlange : PALETTE.crossFlange, flangeSide: kind === "main" ? PALETTE.mainFlangeSide : PALETTE.crossFlangeSide, drop });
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
        for (let k = stride; k * stepM < W - 0.01; k += stride * 2) pushFrame("x", k * stepM, 0, L * mainFrac, MAIN_H_M, "main", mainFrac);
      } else {
        for (let i = stride; i * stepM < L - 0.01; i += stride * 2) pushFrame("z", i * stepM, 0, W * mainFrac, MAIN_H_M, "main", mainFrac);
      }
    }
    if (crossFrac > 0.01) {
      for (let i = stride; i * stepM < L - 0.01; i += stride) pushFrame("z", i * stepM, 0, W * crossFrac, CROSS_H_M, "cross06", crossFrac);
      for (let k = stride; k * stepM < W - 0.01; k += stride) pushFrame("x", k * stepM, 0, L * crossFrac, CROSS_H_M, "cross06", crossFrac);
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
    addSegs(plan.g24Segments, MAIN_H_M, "main", mainProg);
    addSegs(plan.g12Segments, CROSS_H_M, "cross12", cross12Prog);
    addSegs(plan.g06Segments, CROSS_H_M, "cross06", cross06Prog);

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
      emitPoly([[angleA.x, flangeBotY - ANGLE_H_M, angleA.y], [angleB.x, flangeBotY - ANGLE_H_M, angleB.y], [angleB.x, ceilTopY, angleB.y], [angleA.x, ceilTopY, angleA.y]], PALETTE.angle, { stroke: PALETTE.angle, strokeWidth: 0.5, tag: "angle" });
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
      emitLine([hm.pt.x, yBot, hm.pt.y], [hm.pt.x, slabY, hm.pt.y], HANGER_COLOR, 0.008, { minPx: 0.6, maxPx: 2.1, tag: "hanger" });
    }

    /* Каркас: для каждого Т-профиля — стенка 2 мм (вертикальная грань, обращённая к камере) и полка 24 мм (нижняя) */
    const sideDraws: { yBot: number; dist: number; pts: V3[]; fill: string }[] = [];
    const flangeDraws: { yBot: number; dist: number; pts: V3[]; fill: string }[] = [];
    for (const f of reg.frame) {
      const su = f.drop;
      const dropY = -(1 - su) * 0.12;
      const h = f.heightM;
      const yBotBase = ceilTopY - h + dropY;
      const yTop = yBotBase + h;
      const half = FLANGE_M / 2;
      if (f.axis === "z") {
        const midZ = (f.start + f.end) * 0.5;
        const dx = camPos[0] - f.pos;
        if (Math.abs(dx) > WEB_M / 2) {
          const xSide = dx < 0 ? f.pos - WEB_M / 2 : f.pos + WEB_M / 2;
          sideDraws.push({ yBot: yBotBase, dist: Math.hypot(camPos[0] - xSide, camPos[2] - midZ), pts: [[xSide, yBotBase, f.start], [xSide, yBotBase, f.end], [xSide, yTop, f.end], [xSide, yTop, f.start]], fill: f.webFill });
        }
        flangeDraws.push({ yBot: yBotBase, dist: Math.hypot(camPos[0] - f.pos, camPos[2] - midZ), pts: [[f.pos - half, yBotBase, f.start], [f.pos + half, yBotBase, f.start], [f.pos + half, yBotBase, f.end], [f.pos - half, yBotBase, f.end]], fill: f.flangeFill });
      } else {
        const midX = (f.start + f.end) * 0.5;
        const dz = camPos[2] - f.pos;
        if (Math.abs(dz) > WEB_M / 2) {
          const zSide = dz < 0 ? f.pos - WEB_M / 2 : f.pos + WEB_M / 2;
          sideDraws.push({ yBot: yBotBase, dist: Math.hypot(camPos[0] - midX, camPos[2] - zSide), pts: [[f.start, yBotBase, zSide], [f.end, yBotBase, zSide], [f.end, yTop, zSide], [f.start, yTop, zSide]], fill: f.webFill });
        }
        flangeDraws.push({ yBot: yBotBase, dist: Math.hypot(camPos[0] - midX, camPos[2] - f.pos), pts: [[f.start, yBotBase, f.pos - half], [f.end, yBotBase, f.pos - half], [f.end, yBotBase, f.pos + half], [f.start, yBotBase, f.pos + half]], fill: f.flangeFill });
      }
    }
    /* Сначала нижние плоскости плит (они выше полок): рисуем стенки профилей, затем плиты, затем полки */
    sideDraws.sort((u, v) => (Math.abs(v.yBot - u.yBot) > 0.002 ? v.yBot - u.yBot : v.dist - u.dist));
    for (const sd of sideDraws) emitPoly(sd.pts, sd.fill, { stroke: sd.fill, strokeWidth: 0.35, tag: "profile" });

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

    /* Швы сетки 600×600 в невыпуклых помещениях (отрезки, обрезанные по контуру). */
    for (const s of reg.seams) {
      const y = tileBotY + s.lift + 0.0006;
      if (s.axis === "z") emitLine([s.pos, y, s.start], [s.pos, y, s.end], PALETTE.seam, 0.004, { minPx: 0.7, maxPx: 1.6, tag: "tileSeam" });
      else emitLine([s.start, y, s.pos], [s.end, y, s.pos], PALETTE.seam, 0.004, { minPx: 0.7, maxPx: 1.6, tag: "tileSeam" });
    }

    /* Полки 24 мм — нижняя плоскость Т-профиля, на 2 мм НИЖЕ плит (плиты лежат на полках):
       тонкая тень по контуру полки отделяет профиль от плит, сетка 600×600 читается снизу */
    flangeDraws.sort((u, v) => (Math.abs(v.yBot - u.yBot) > 0.002 ? v.yBot - u.yBot : v.dist - u.dist));
    for (const fd of flangeDraws) emitPoly(fd.pts, fd.fill, { stroke: PALETTE.mainFlangeSide, strokeWidth: 0.55, tag: "profile" });

    /* Открытый наружный торец потолка в режиме «Снаружи» на месте скрытых стен (как в Grilyato3D) */
    for (const [ra, rb] of reg.openRimWalls) {
      const dx = rb.x - ra.x;
      const dz = rb.y - ra.y;
      const rimFill = Math.abs(dx) >= Math.abs(dz) ? PALETTE.crossFlangeSide : PALETTE.mainFlangeSide;
      emitPoly([[ra.x, flangeBotY - ANGLE_H_M, ra.y], [rb.x, flangeBotY - ANGLE_H_M, rb.y], [rb.x, ceilTopY, rb.y], [ra.x, ceilTopY, ra.y]], rimFill, { stroke: PALETTE.mainFlangeSide, strokeWidth: 0.55, tag: "profile" });
    }

    /* Светильники 600×600 — рисуются ПОСЛЕДНИМИ: непрозрачный корпус и светящийся рассеиватель
       полностью перекрывают всё, что за ними (полки профилей, плиты, запотолочное пространство),
       поэтому сквозь светильник не видно никаких полос и элементов каркаса.
       Все фрагменты одной ячейки объединяются в один примитив (единый градиент и ореол). */
    const lightDraws: { yBot: number; dist: number; lt: LightQuad2D }[] = [];
    for (const lt of reg.lights) {
      if (lt.body.length === 0 && lt.diffusers.length === 0) continue;
      lightDraws.push({ yBot: tileBotY + lt.lift, dist: Math.hypot(camPos[0] - lt.ax, camPos[2] - lt.az), lt });
    }
    lightDraws.sort((u, v) => (Math.abs(v.yBot - u.yBot) > 0.002 ? v.yBot - u.yBot : v.dist - u.dist));
    for (const ld of lightDraws) {
      const { yBot: yb, lt } = ld;
      const yt = yb + TILE_T_M;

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
          emitPoly([[a.x, yb, a.y], [b.x, yb, b.y], [b.x, yt, b.y], [a.x, yt, a.y]], "#cfd5dc", { stroke: "#b8c0c8", strokeWidth: 0.35, tag: "light" });
        }
      }

      /* Непрозрачный корпус светильника — одним примитивом (без обводки контуров,
         чтобы у фрагментов не появлялось внутренних диагональных линий) */
      if (lt.body.length > 0) emitPath(lt.body, yb, "#e5e9ef", { tag: "light" });

      /* Контур рамки светильника — линии строго по границам СВОЕЙ ячейки (интервалы
         видимости дополнительно ограничиваются диапазоном ячейки), поэтому рамка не
         «вытягивается» через комнату и не ложится поверх соседних светильников. */
      const edgeY = yb - 0.0002;
      const borderOpts = { minPx: 0.9, maxPx: 2.2, tag: "tileSeam" as const };
      const { x0: bx0, z0: bz0, x1: bx1, z1: bz1 } = lt.rect;
      if (!needClip) {
        emitLine([bx0, edgeY, bz0], [bx0, edgeY, bz1], LIGHT_EDGE, 0.005, borderOpts);
        emitLine([bx1, edgeY, bz0], [bx1, edgeY, bz1], LIGHT_EDGE, 0.005, borderOpts);
        emitLine([bx0, edgeY, bz0], [bx1, edgeY, bz0], LIGHT_EDGE, 0.005, borderOpts);
        emitLine([bx0, edgeY, bz1], [bx1, edgeY, bz1], LIGHT_EDGE, 0.005, borderOpts);
      } else {
        const span = (a: number, b: number, lo: number, hi: number): [number, number] | null => {
          const s = Math.max(a, lo);
          const e = Math.min(b, hi);
          return e - s > 0.005 ? [s, e] : null;
        };
        for (const [c0, c1] of clipVerticalLineToPolygon(bx0, clipPoly)) {
          const seg = span(c0, c1, bz0, bz1);
          if (seg) emitLine([bx0, edgeY, seg[0]], [bx0, edgeY, seg[1]], LIGHT_EDGE, 0.005, borderOpts);
        }
        for (const [c0, c1] of clipVerticalLineToPolygon(bx1, clipPoly)) {
          const seg = span(c0, c1, bz0, bz1);
          if (seg) emitLine([bx1, edgeY, seg[0]], [bx1, edgeY, seg[1]], LIGHT_EDGE, 0.005, borderOpts);
        }
        for (const [c0, c1] of clipHorizontalLineToPolygon(bz0, clipPoly)) {
          const seg = span(c0, c1, bx0, bx1);
          if (seg) emitLine([seg[0], edgeY, bz0], [seg[1], edgeY, bz0], LIGHT_EDGE, 0.005, borderOpts);
        }
        for (const [c0, c1] of clipHorizontalLineToPolygon(bz1, clipPoly)) {
          const seg = span(c0, c1, bx0, bx1);
          if (seg) emitLine([seg[0], edgeY, bz1], [seg[1], edgeY, bz1], LIGHT_EDGE, 0.005, borderOpts);
        }
      }

      /* Светящийся рассеиватель — одним примитивом с общим градиентом и ореолом */
      if (lt.diffusers.length > 0) {
        const anchorCam = toCam([lt.ax, yb, lt.az], cam);
        const anchorZ = Math.max(anchorCam[2], NEAR);
        emitPath(
          lt.diffusers,
          yb - 0.0004,
          "#fffbe0",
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

  emitRegion({ floorTris, floorPatches, floorSeams, walls: visibleWalls, openRimWalls, hangers, frame, tiles, lights, seams }, 0);

  /* Привязка узора перфорации: проекция начала координат потолка на экран,
   * чтобы точки отверстий не «плавали» по плитам при вращении камеры. */
  const anchorCam = toCam([0, tileBotY, 0], cam);
  const anchorZ = Math.max(anchorCam[2], NEAR);
  const perfoOX = VIEW_W / 2 + (K * anchorCam[0]) / anchorZ;
  const perfoOY = VIEW_H / 2 - (K * anchorCam[1]) / anchorZ;

  return { items, K, cx: VIEW_W / 2, cy: VIEW_H / 2, viewMode, hiddenWallCount, tileCount: tiles.length, perforated, perfoOX, perfoOY };
}

/* БЛОК: Отрисовка SVG-сцены (SceneCanvas) */
function SceneCanvas({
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
            <polygon
              key={`p-${i}`}
              points={item.cam.map(pt).join(" ")}
              fill={item.pattern === "perfo" ? `url(#${perfoId})` : item.fill}
              fillOpacity={1}
              stroke={item.stroke ?? item.fill}
              strokeWidth={item.strokeWidth ?? 0.65}
              strokeLinejoin="round"
            />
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

/* БЛОК: Карточка «3D-осмотр помещения» с потолком Армстронг (Armstrong3DPreview) */
export default function Armstrong3DPreview({
  input,
  plan,
  viewMode: controlledViewMode,
  onChangeViewMode,
  wallType = DEFAULT_GRILYATO_WALL_TYPE,
  wallColorId = DEFAULT_GRILYATO_WALL_COLOR,
  floorType = DEFAULT_GRILYATO_FLOOR_TYPE,
  floorColorId = DEFAULT_GRILYATO_FLOOR_COLOR,
  compact = false,
  tileId,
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
  compact?: boolean;
  tileId?: string;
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
  /** Скорость автоматического вращения помещения (множитель базовой 42 °/с). */
  const [spinSpeed, setSpinSpeed] = useState(1);
  const buildElapsedRef = useRef(0);
  const manualProgressRef = useRef<Partial<Record<ArmstrongBuildStageId, number>>>({});

  useEffect(() => {
    if (zoomed || viewMode === "outside") return;
    setInternalViewMode("outside");
    onChangeViewMode?.("outside");
  }, [zoomed, viewMode, onChangeViewMode]);
  const dragRef = useRef<{ x: number; y: number; yaw: number; pitch: number } | null>(null);
  const yawRef = useRef(0);
  yawRef.current = yaw;

  useEffect(() => {
    if (!zoomed || !orbitSpin || (viewMode !== "outside" && viewMode !== "center")) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(80, Math.max(0, now - last));
      last = now;
      const dir = viewMode === "outside" ? -1 : 1;
      setYaw(yawRef.current + dir * (dt / 1000) * 42 * spinSpeed);
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [zoomed, viewMode, orbitSpin, spinSpeed]);

  const toggleOrbitSpin = () => {
    if (!orbitSpin && viewMode === "corner") {
      setViewMode("outside");
    }
    setOrbitSpin((v) => !v);
  };

  const handleWheelZoom = (deltaY: number) => setWheelZoom((prev) => clamp(prev * (deltaY < 0 ? 1.11 : 1 / 1.11), ARMSTRONG_3D_WHEEL_ZOOM_MIN, ARMSTRONG_3D_WHEEL_ZOOM_MAX));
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
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setZoomed(false);
    };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [zoomed]);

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

  const styleOpts = useMemo(() => ({ wallType, wallColorId, floorType, floorColorId, wheelZoom, tileId }), [wallType, wallColorId, floorType, floorColorId, wheelZoom, tileId]);
  const scene = useMemo(() => buildArmstrongScene(input, plan, yaw, pitch, viewMode, zoom, styleOpts), [input, plan, yaw, pitch, viewMode, zoom, styleOpts]);
  const fullScene = useMemo(() => (buildAnim ? buildArmstrongScene(input, plan, yaw, pitch, viewMode, zoom, styleOpts, buildAnim) : scene), [buildAnim, input, plan, yaw, pitch, viewMode, zoom, styleOpts, scene]);
  const currentMeta = VIEW_MODES.find((m) => m.id === viewMode) ?? VIEW_MODES[0];

  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { x: e.clientX, y: e.clientY, yaw, pitch };
  };
  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (viewMode === "center") {
      setYaw(d.yaw + dx * 0.34);
      setPitch(clamp(d.pitch - dy * 0.0032, -1.05, 1.05));
    } else if (viewMode === "outside") {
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
    setYaw(0);
    setPitch(0);
  };

  const cameraGroup = (
    <div className="inline-flex rounded-lg border border-line bg-smoke p-0.5" role="group" aria-label="Режим осмотра 3D" data-testid="armstrong-3d-camera-mode">
      {VIEW_MODES.map(({ id, label, hint, Icon }) => {
        const active = viewMode === id;
        return (
          <button
            key={id}
            type="button"
            aria-pressed={active}
            title={hint}
            onClick={() => setViewMode(id)}
            className={cn("inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11.5px] font-extrabold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pro", active ? "bg-graphite text-white shadow-sm" : "text-graphite/65 hover:bg-white hover:text-graphite")}
          >
            <Icon size={12.5} strokeWidth={2.4} className={active ? "text-pro" : "text-graphite/45"} />
            {label}
          </button>
        );
      })}
    </div>
  );
  const zoomGroup = (
    <div className="inline-flex rounded-lg border border-line bg-smoke p-0.5" role="group" aria-label="Масштаб камеры 3D" data-testid="armstrong-3d-zoom">
      {(["1x", "0.5x"] as const).map((z) => (
        <button
          key={z}
          type="button"
          aria-pressed={zoom === z}
          title={z === "1x" ? "Обычный угол обзора камеры" : "Сверхширокоугольный обзор, как на смартфоне 0.5x"}
          onClick={() => setZoom(z)}
          className={cn("inline-flex min-w-[44px] items-center justify-center rounded-md px-2.5 py-1 text-[11.5px] font-extrabold tabular transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pro", zoom === z ? "bg-graphite text-white shadow-sm" : "text-graphite/65 hover:bg-white hover:text-graphite")}
        >
          {z}
        </button>
      ))}
    </div>
  );

  return (
    <>
      <div className="calc-visual-card overflow-hidden rounded-2xl border border-line bg-white shadow-[0_2px_20px_rgba(20,25,27,0.04)] animate-scheme-in" data-testid="armstrong-3d-card">
        <div className={cn("flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-b border-line", compact ? "px-3 py-2 lg:px-4" : "px-4 py-3 lg:px-5")}>
          <div className="flex flex-wrap items-center gap-2">
            <Box size={16} strokeWidth={2.3} className="text-graphite/55" />
            <span className={cn("font-extrabold text-graphite", compact ? "text-[13px]" : "text-[14.5px]")}>3D · {currentMeta.label.toLowerCase()}</span>
          </div>
          <button
            type="button"
            onClick={() => setZoomed(true)}
            title="Открыть 3D-вид на весь экран"
            aria-label="Открыть 3D-вид на весь экран"
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-line bg-white px-2 text-[11.5px] font-bold text-graphite/70 transition-colors hover:border-graphite/45 hover:bg-smoke hover:text-graphite"
          >
            <Maximize2 size={12} strokeWidth={2.4} />
            <span className="hidden sm:inline">На весь экран</span>
          </button>
        </div>
        <div className={cn("flex flex-wrap items-center gap-x-2 gap-y-2 border-b border-line bg-white", compact ? "px-3 py-1.5 lg:px-4" : "px-4 py-2 lg:px-5")}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-graphite/50">Камера</span>
            <div className="inline-flex rounded-lg border border-line bg-smoke p-0.5" role="group" aria-label="Режим осмотра 3D" data-testid="armstrong-3d-camera-mode">
              <button type="button" aria-pressed={true} title="Камера сбоку снаружи помещения" className="inline-flex items-center gap-1.5 rounded-md bg-graphite px-2.5 py-1 text-[11.5px] font-extrabold text-white shadow-sm">
                <Eye size={12.5} strokeWidth={2.4} className="text-pro" />
                Снаружи
              </button>
            </div>
          </div>
          <span className="text-[11px] font-semibold text-graphite/45">остальные режимы — в полноэкранном окне</span>
        </div>
        <div className="relative bg-[#f4f5f5]">
          {/* Колесо мыши в карточке не масштабирует сцену: карточка закреплена при прокрутке, и колесо над ней
              должно просто листать страницу (как над планом фасада на «Сайдинге»). Масштаб колесом — в полноэкранном окне. */}
          <SceneCanvas scene={scene} ariaLabel={`3D-вид помещения (${currentMeta.label}) с потолком Армстронг`} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onEndDrag={endDrag} onDoubleClick={resetView} className={cn("ceiling-3d-fit", compact ? "max-h-[440px]" : "max-h-[540px]")} />
        </div>
      </div>

      {/* Полноэкранное окно вынесено в document.body: карточка 3D-вида стоит в закреплённом при прокрутке
          блоке, и без выноса окно оказалось бы под шапкой сайта */}
      {zoomed && createPortal(
        <div className="fixed inset-0 z-[100] flex flex-col bg-graphite/95 p-3 sm:p-6" role="dialog" aria-modal="true" aria-label="3D-вид помещения Армстронг на весь экран" onClick={() => setZoomed(false)}>
          <div className="flex items-center justify-between gap-4 text-white">
            <div className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-pro">3D-осмотр · {currentMeta.label} · {zoom}</div>
            <button type="button" onClick={() => setZoomed(false)} aria-label="Закрыть" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-white/15 text-white/80 transition-colors hover:bg-white/10 hover:text-white">
              <X size={20} strokeWidth={2.2} />
            </button>
          </div>
          <div className="mt-3 flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl bg-white" onClick={(e) => e.stopPropagation()}>
            <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2 border-b border-line bg-white px-3 py-2 lg:px-4" data-testid="armstrong-3d-fullscreen-bar">
              <div className="flex flex-col gap-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="min-w-[62px] text-[11px] font-bold uppercase tracking-wider text-graphite/50">Камера</span>
                  {cameraGroup}
                </div>
                {viewMode !== "outside" && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="min-w-[62px] text-[11px] font-bold uppercase tracking-wider text-graphite/50">Масштаб</span>
                    {zoomGroup}
                  </div>
                )}
              </div>
              <div className="ml-auto flex min-w-0 flex-col items-end gap-1.5" data-testid="armstrong-3d-build-control">
                {/* Верхняя строка: «Построение» и кнопки отдельных элементов */}
                <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1.5">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-graphite/50">Построение</span>
                  <div className="flex flex-wrap items-center justify-end gap-1">
                    {(Object.keys(ARMSTRONG_BUILD_STAGE_LABELS) as ArmstrongBuildStageId[]).map((id) => {
                      const available = armstrongStageHasElements(plan, id);
                      const active = buildMode === "manual" && manualProgress[id] !== undefined;
                      const emptyHint =
                        id === "lights"
                          ? "Сначала добавьте светильники на плане монтажа"
                          : `В этом помещении нет: ${ARMSTRONG_BUILD_STAGE_LABELS[id]}`;
                      return (
                        <button
                          key={id}
                          type="button"
                          disabled={!available}
                          aria-pressed={active}
                          onClick={() => toggleStageBuild(id)}
                          data-testid={`armstrong-3d-build-stage-${id}`}
                          title={
                            !available
                              ? emptyHint
                              : active
                                ? `Убрать со сцены: ${ARMSTRONG_BUILD_STAGE_LABELS[id]}`
                                : `Построить и оставить на сцене: ${ARMSTRONG_BUILD_STAGE_LABELS[id]}`
                          }
                          className={cn(
                            "inline-flex h-[26px] items-center rounded-md px-2 text-[11.5px] font-extrabold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pro disabled:cursor-not-allowed disabled:opacity-35",
                            active
                              ? "bg-graphite text-pro shadow-sm"
                              : "border border-line bg-white text-graphite/75 hover:bg-smoke hover:text-graphite",
                          )}
                        >
                          {ARMSTRONG_BUILD_STAGE_LABELS[id]}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Нижняя строка: «Автоматически», прокрутка помещения и скорость вращения */}
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <div className="inline-flex items-center gap-1 rounded-lg border border-line bg-smoke p-0.5">
                    <button
                      type="button"
                      aria-pressed={buildMode === "auto" && buildPlaying}
                      onClick={startAutoBuild}
                      data-testid="armstrong-3d-auto-build"
                      title="Запустить пошаговую анимацию монтажа всего потолка Армстронг"
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11.5px] font-extrabold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pro",
                        buildMode === "auto" && buildPlaying
                          ? "bg-graphite text-white shadow-sm"
                          : "bg-pro text-graphite hover:bg-pro-soft",
                      )}
                    >
                      <Play
                        size={11.5}
                        strokeWidth={2.6}
                        className={buildMode === "auto" && buildPlaying ? "fill-pro text-pro" : "fill-graphite text-graphite"}
                      />
                      Автоматически
                    </button>
                    {buildMode !== "idle" && (
                      <button
                        type="button"
                        onClick={resetBuildAnim}
                        data-testid="armstrong-3d-build-reset"
                        title="Сбросить построение и показать готовый потолок"
                        aria-label="Сбросить построение и показать готовый потолок"
                        className="grid h-[26px] w-[26px] place-items-center rounded-md text-graphite/55 transition-colors hover:bg-white hover:text-graphite"
                      >
                        <Square size={10.5} strokeWidth={2.5} className="fill-current" />
                      </button>
                    )}
                  </div>

                  <div className="inline-flex items-center gap-1 rounded-lg border border-line bg-smoke p-0.5">
                    <button
                      type="button"
                      aria-pressed={orbitSpin}
                      onClick={toggleOrbitSpin}
                      data-testid="armstrong-3d-orbit-spin"
                      title={orbitSpin ? "Остановить автоматическое вращение помещения" : "Помещение будет само поворачиваться по часовой стрелке"}
                      aria-label={orbitSpin ? "Остановить автоматическое вращение помещения" : "Включить автоматическое вращение помещения по часовой стрелке"}
                      className={cn(
                        "grid h-[26px] w-[26px] place-items-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pro",
                        orbitSpin ? "bg-graphite text-pro" : "text-graphite/55 hover:bg-white hover:text-graphite",
                      )}
                    >
                      <RotateCw size={11.5} strokeWidth={2.5} className={orbitSpin ? "animate-[spin_2.2s_linear_infinite]" : ""} />
                    </button>
                    <div className="flex items-center gap-1.5 pl-0.5 pr-1.5">
                      <span className="whitespace-nowrap text-[10px] font-bold uppercase tracking-wider text-graphite/50">
                        Скорость
                      </span>
                      <input
                        type="range"
                        min={0.25}
                        max={3}
                        step={0.25}
                        value={spinSpeed}
                        onChange={(e) => setSpinSpeed(Number(e.target.value))}
                        aria-label="Скорость вращения помещения"
                        data-testid="armstrong-3d-spin-speed"
                        className="pro-range pro-range-compact w-[64px]"
                        style={{ "--fill": `${((spinSpeed - 0.25) / 2.75) * 100}%` } as React.CSSProperties}
                      />
                      <span className="w-[34px] text-right text-[11px] font-extrabold tabular text-graphite/70">
                        {spinSpeed}×
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
            <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-[#f4f5f5]">
              <SceneCanvas scene={fullScene} ariaLabel={`3D-вид помещения (${currentMeta.label}) с потолком Армстронг на весь экран`} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onEndDrag={endDrag} onDoubleClick={resetView} onWheelZoom={handleWheelZoom} className="h-full max-h-full w-full" />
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
