/* ============================================================================
 * ФАЙЛ: src/data/armstrongPlan.ts — План монтажа и точный расчёт потолка Армстронг
 * ЗА ЧТО ОТВЕЧАЕТ: Строит реальную раскладку потолка Армстронг по тому же принципу, что и
 *   точный расчёт Грильято (src/data/grilyato.ts): сетка модулей 600×600 мм, в которую
 *   укладываются цельные плиты 600×600, несущие направляющие 3,7 м (шаг 1,2 м), поперечные
 *   направляющие 1,2 м между несущими и поперечные 0,6 м между ними (образуют ячейки 600×600),
 *   евро-подвесы на линиях несущих (расстояние ≤ 1,2 м) и пристенный угол 19×19 по 3,0 м.
 *   Одна и та же геометрия используется и для чертежа «План», и для 3D-вида, и для сметы,
 *   поэтому числа в таблице всегда совпадают со схемой.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Параметры помещения CalcInput, настройки раскладки GrilyatoPlanOptions
 *   (общие с Грильято: «От центра» / «От угла», направление несущей, учёт обрезков),
 *   произвольный контур помещения («Построить») и цены PriceMap.
 * КАК ИЗМЕНИТЬ:
 *   — Длины хлыстов — константы MAIN_STOCK_MM (3,7 м), CROSS12_STOCK_MM (1,2 м),
 *     CROSS06_STOCK_MM (0,6 м), ANGLE_STOCK_MM (3,0 м).
 *   — Максимальный шаг подвесов — MAIN_STEP_MM / MAX_HANGER_STEP_MM (1200 мм).
 *   — Нормы запаса в смете — функция withSpare() в конце файла.
 * ========================================================================= */

import {
  fmt,
  fmt1,
  resolveGrilyatoLights,
  type CalcInput,
  type CalcResult,
  type GrilyatoAxisSummary,
  type GrilyatoExactResult,
  type GrilyatoPlanCellRect,
  type GrilyatoPlanLayout,
  type GrilyatoPlanOptions,
  type GrilyatoPlanPoint,
  type GrilyatoPlanSegment,
  type SpecRow,
} from "./grilyato";
import {
  DEFAULT_ARMSTRONG_ANGLE,
  DEFAULT_ARMSTRONG_PROFILE,
  DEFAULT_ARMSTRONG_TILE,
  getArmstrongAngle,
  getArmstrongProfile,
  getArmstrongTile,
} from "./armstrong";
import { HANGERS } from "./grilyato";
import type { PriceMap } from "./prices";
import {
  clipHorizontalLineToPolygon,
  clipPolygonToRect,
  clipVerticalLineToPolygon,
  isSimplePolygon,
  normalizeRoomPoints,
  polygonArea,
  type CustomRoomContour,
} from "./roomPolygon";

/* БЛОК: Геометрия каркаса Армстронг (константы сечений и хлыстов)
 * ЗА ЧТО ОТВЕЧАЕТ: Задаёт размеры Т-профиля и хлыстов, которые используются и в плане, и в 3D.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Каталог src/data/armstrong.ts (24×38×3700 несущая, 24×29×1200 и
 *   24×29×600 поперечные) и описание владельца: Т-профиль — перевёрнутая буква «Т» с толщиной
 *   стенки 2 мм; плиты разной толщины, но на визуализации приняты одинаковыми — 5 мм.
 * КАК ИЗМЕНИТЬ: Поменяйте числа в миллиметрах; 3D-вид подхватит новые значения автоматически. */
export const ARMSTRONG_MODULE_MM = 600;
export const ARMSTRONG_MAIN_STOCK_MM = 3700;
export const ARMSTRONG_CROSS12_STOCK_MM = 1200;
export const ARMSTRONG_CROSS06_STOCK_MM = 600;
export const ARMSTRONG_ANGLE_STOCK_MM = 3000;
/** Шаг несущих направляющих 3,7 м — 1,2 м (два модуля 600 мм). */
export const ARMSTRONG_MAIN_STEP_MM = 1200;
/** Максимальное расстояние между соседними евро-подвесами на линии несущей. */
export const ARMSTRONG_MAX_HANGER_STEP_MM = 1200;
/** Толщина стенки Т-профиля (листовая сталь 2 мм) — для 3D-визуализации. */
export const ARMSTRONG_PROFILE_WEB_MM = 2;
/** Ширина полки Т-профиля (нижняя «перекладина» буквы Т). */
export const ARMSTRONG_PROFILE_FLANGE_MM = 24;
/** Высота несущей направляющей 3,7 м (24×38). */
export const ARMSTRONG_MAIN_HEIGHT_MM = 38;
/** Высота поперечных направляющих 1,2 / 0,6 м (24×29). */
export const ARMSTRONG_CROSS_HEIGHT_MM = 29;
/** Толщина плиты 600×600 на визуализации (все плиты приняты одинаковыми). */
export const ARMSTRONG_TILE_THICKNESS_MM = 5;
/** Высота пристенного уголка 19×19. */
export const ARMSTRONG_ANGLE_HEIGHT_MM = 19;
/** Предел детальной отрисовки (80 модулей по стороне — как в Грильято). */
const MAX_RENDER_MODS = 80;
const MAX_RENDER_HANGERS = 1600;
const RAIL_TOL_MM = 2;
const MOD = ARMSTRONG_MODULE_MM;

const ceil = Math.ceil;
const money = (v: number) => Math.round(v * 100) / 100;
const toMm = (v: number) => Math.max(1, Math.round(Math.max(0.001, v) * 1000));

/* ---------------------------------------------------------------------------
 * Раскладка осей модулей 600 мм — те же правила, что и в Грильято
 * («От центра» — симметрично относительно несущих; «От угла» — целые от выбранного угла).
 * ------------------------------------------------------------------------- */
function axisLayout(totalMm: number, leftEdgeMm: number, fullCount: number, rightEdgeMm: number): GrilyatoAxisSummary {
  const totalModules = (leftEdgeMm > 0 ? 1 : 0) + fullCount + (rightEdgeMm > 0 ? 1 : 0);
  const groupMap = new Map<number, number>();
  if (leftEdgeMm > 0) groupMap.set(leftEdgeMm, (groupMap.get(leftEdgeMm) ?? 0) + 1);
  if (fullCount > 0) groupMap.set(MOD, (groupMap.get(MOD) ?? 0) + fullCount);
  if (rightEdgeMm > 0) groupMap.set(rightEdgeMm, (groupMap.get(rightEdgeMm) ?? 0) + 1);
  return {
    totalMm,
    leftEdgeMm,
    fullCount,
    rightEdgeMm,
    totalModules,
    groups: Array.from(groupMap.entries()).map(([lenMm, count]) => ({ lenMm, count })),
  };
}

function axisFromEdgeCut(totalMm: number, edgeMm: number): GrilyatoAxisSummary {
  if (edgeMm >= totalMm) return axisLayout(totalMm, totalMm, 0, 0);
  const rest = totalMm - edgeMm;
  const full = Math.floor(rest / MOD);
  const right = rest - full * MOD;
  return axisLayout(totalMm, edgeMm, full, right);
}

/** Сдвигает фазу сетки, сохраняя размер модулей и пересчитывая подрезки у обеих стен. */
function shiftAxis(axis: GrilyatoAxisSummary, offsetMm: number): GrilyatoAxisSummary {
  if (!offsetMm) return axis;
  const phase = ((axis.leftEdgeMm + offsetMm) % MOD + MOD) % MOD;
  return axisFromEdgeCut(axis.totalMm, phase);
}

function axisSpans(axis: GrilyatoAxisSummary): number[] {
  const out: number[] = [];
  if (axis.leftEdgeMm > 0) out.push(axis.leftEdgeMm);
  for (let i = 0; i < axis.fullCount; i++) out.push(MOD);
  if (axis.rightEdgeMm > 0) out.push(axis.rightEdgeMm);
  return out;
}

function axisBreaks(axis: GrilyatoAxisSummary): number[] {
  const breaks = [0];
  let acc = 0;
  for (const s of axisSpans(axis)) {
    acc += s;
    breaks.push(acc);
  }
  return breaks;
}

/** Позиции линий несущих 3,7 м: внутренние границы модулей через каждые railEvery модулей. */
function railPositionsMm(axis: GrilyatoAxisSummary, railEvery: number): number[] {
  const breaks = axisBreaks(axis);
  const internal = axis.totalModules - 1;
  const out: number[] = [];
  for (let i = 0; i < internal; i += railEvery) out.push(breaks[i + 1]);
  return out;
}

function isRailSetSymmetric(totalMm: number, positions: number[]): boolean {
  if (positions.length === 0) return true;
  return positions.every((p) => positions.some((q) => Math.abs(q - (totalMm - p)) <= RAIL_TOL_MM));
}

function buildSymmetricAxis(totalMm: number, railEvery: number): GrilyatoAxisSummary {
  const r = totalMm % MOD;
  const half = r / 2;
  const base = Number.isInteger(half) ? half : Math.floor(half);
  const candidates = [base, base + 300].filter((m) => m >= 0 && m < MOD);
  const score = (a: GrilyatoAxisSummary): number => {
    const symmetricRails = isRailSetSymmetric(totalMm, railPositionsMm(a, railEvery));
    const gridSymmetric = Math.abs(a.leftEdgeMm - a.rightEdgeMm) <= RAIL_TOL_MM;
    const minEdge = Math.min(a.leftEdgeMm, a.rightEdgeMm);
    if (!gridSymmetric) return 5;
    if (symmetricRails && minEdge === 0) return 0;
    if (symmetricRails && minEdge >= 300) return 1;
    if (symmetricRails && minEdge >= 150) return 2;
    if (symmetricRails) return 3;
    return 4;
  };
  return [...candidates]
    .map((m) => axisFromEdgeCut(totalMm, m))
    .sort((a, b) => score(a) - score(b) || Math.min(b.leftEdgeMm, b.rightEdgeMm) - Math.min(a.leftEdgeMm, a.rightEdgeMm))[0];
}

function buildCornerAxis(totalMm: number, fromStart: boolean): GrilyatoAxisSummary {
  const full = Math.floor(totalMm / MOD);
  const rem = totalMm - full * MOD;
  return fromStart ? axisLayout(totalMm, 0, full, rem) : axisLayout(totalMm, rem, full, 0);
}

/* ---------------------------------------------------------------------------
 * Раскрой хлыстов (первый подходящий по убыванию длины)
 * ------------------------------------------------------------------------- */
function packStock(lengths: number[], stockMm: number, reuse: boolean): { stock: number; pieces: number; saved: number } {
  const pieces = lengths.length;
  if (pieces === 0) return { stock: 0, pieces: 0, saved: 0 };
  if (!reuse) return { stock: pieces, pieces, saved: 0 };
  const sorted = [...lengths].sort((a, b) => b - a);
  const bins: number[] = [];
  for (const len of sorted) {
    if (len >= stockMm) {
      bins.push(len);
      continue;
    }
    let placed = false;
    for (let i = 0; i < bins.length; i++) {
      if (bins[i] + len <= stockMm) {
        bins[i] += len;
        placed = true;
        break;
      }
    }
    if (!placed) bins.push(len);
  }
  return { stock: bins.length, pieces, saved: pieces - bins.length };
}

function packSideAngles(sidesMm: readonly number[], reuse: boolean): { stock: number; saved: number } {
  let whole = 0;
  const rems: number[] = [];
  for (const raw of sidesMm) {
    const s = Math.max(0, Math.round(raw));
    if (s <= 0) continue;
    whole += Math.floor(s / ARMSTRONG_ANGLE_STOCK_MM);
    const rem = s % ARMSTRONG_ANGLE_STOCK_MM;
    if (rem > 0) rems.push(rem);
  }
  const rawStock = whole + rems.length;
  if (!reuse || rems.length <= 1) return { stock: rawStock, saved: 0 };
  rems.sort((a, b) => b - a);
  const bins: number[] = [];
  for (const r of rems) {
    const idx = bins.findIndex((left) => left >= r);
    if (idx >= 0) bins[idx] -= r;
    else bins.push(ARMSTRONG_ANGLE_STOCK_MM - r);
  }
  const stock = whole + bins.length;
  return { stock, saved: rawStock - stock };
}

/** Разбивает отрезок [start, end] по границам сетки breaks на участки ≤ maxLen (стыки только на границах модулей). */
function splitIntervalByBreaks(startMm: number, endMm: number, breaksMm: readonly number[], maxLenMm: number): { stops: number[]; splices: number[] } {
  const inner: number[] = [];
  for (const b of breaksMm) if (b > startMm + 2 && b < endMm - 2) inner.push(b);
  const pts = [startMm, ...inner, endMm];
  const stops: number[] = [startMm];
  const splices: number[] = [];
  let segStart = startMm;
  for (let i = 1; i < pts.length; i++) {
    const cur = pts[i];
    if (cur - segStart > maxLenMm + 0.5) {
      const prev = pts[i - 1];
      if (prev > segStart + 1) {
        stops.push(prev);
        splices.push(prev);
        segStart = prev;
      }
    }
    while (cur - segStart > maxLenMm + 0.5) {
      const cut = segStart + maxLenMm;
      stops.push(cut);
      splices.push(cut);
      segStart = cut;
    }
  }
  if (endMm > stops[stops.length - 1] + 0.5) stops.push(endMm);
  return { stops, splices };
}

/** Подвесы на одной линии несущей: равномерно, расстояние ≤ 1,2 м. */
function calcHangerLine(spanMm: number): { count: number; stepMm: number; marginMm: number; positionsMm: number[] } {
  if (spanMm <= 0) return { count: 0, stepMm: 0, marginMm: 0, positionsMm: [] };
  const count = Math.max(1, Math.ceil(spanMm / ARMSTRONG_MAX_HANGER_STEP_MM));
  const stepMm = spanMm / count;
  const marginMm = stepMm / 2;
  const positionsMm = count <= 200 ? Array.from({ length: count }, (_, i) => marginMm + i * stepMm) : [];
  return { count, stepMm, marginMm, positionsMm };
}

function pluralRu(n: number, one: string, few: string, many: string): string {
  const abs = Math.abs(n) % 100;
  const mod10 = abs % 10;
  if (abs > 10 && abs < 20) return many;
  if (mod10 === 1) return one;
  if (mod10 >= 2 && mod10 <= 4) return few;
  return many;
}

/* ============================================================================
 * БЛОК: Построение плана монтажа Армстронг (buildArmstrongPlan)
 * ЗА ЧТО ОТВЕЧАЕТ: Считает геометрию потолка в миллиметрах и точные базовые количества
 *   всех позиций (до добавления запаса %). Формат результата GrilyatoPlanLayout совпадает
 *   с Грильято, поэтому чертёж, 3D и печать работают на тех же компонентах:
 *   g24Segments → несущая 3,7 м, g12Segments → поперечная 1,2 м, g06Segments → поперечная 0,6 м.
 *   Каркас: несущие 3,7 м через 1,2 м; между соседними несущими — поперечные 1,2 м через 0,6 м
 *   (от стены до первой несущей — тоже 1,2 м, если пролёт ≤ 1,2 м); между поперечными 1,2 м —
 *   поперечные 0,6 м. Так получаются ячейки 600×600, в которые ложится цельная плита 600×600.
 * ========================================================================= */
export function buildArmstrongPlan(
  input: CalcInput,
  options: GrilyatoPlanOptions,
  customContour?: CustomRoomContour | null,
  lightKeys?: readonly string[],
): GrilyatoPlanLayout {
  const horizontal = options.railDirection === "length";
  const railEvery = Math.max(1, Math.round(ARMSTRONG_MAIN_STEP_MM / MOD));

  const customNorm =
    customContour && isSimplePolygon(customContour.points) ? normalizeRoomPoints(customContour.points) : null;

  const lengthM = customNorm ? customNorm.bounds.width : input.length;
  const widthM = customNorm ? customNorm.bounds.height : input.width;
  const alongM = horizontal ? lengthM : widthM;
  const acrossM = horizontal ? widthM : lengthM;

  const align = options.alignment;
  const fromLeft = align === "topLeft" || align === "bottomLeft";
  const fromTop = align === "topLeft" || align === "topRight";
  const buildAxis = (totalMm: number, railEveryN: number, fromStart: boolean) =>
    align === "center" ? buildSymmetricAxis(totalMm, railEveryN) : buildCornerAxis(totalMm, fromStart);

  const axisAlongBase = buildAxis(toMm(alongM), 1, horizontal ? fromLeft : fromTop);
  const axisAcrossBase = buildAxis(toMm(acrossM), railEvery, horizontal ? fromTop : fromLeft);
  const axisAlong = shiftAxis(axisAlongBase, horizontal ? options.offsetXmm : options.offsetYmm);
  const axisAcross = shiftAxis(axisAcrossBase, horizontal ? options.offsetYmm : options.offsetXmm);
  const axisX = horizontal ? axisAlong : axisAcross;
  const axisY = horizontal ? axisAcross : axisAlong;

  const alongBreaks = axisBreaks(axisAlong);
  const acrossBreaks = axisBreaks(axisAcross);
  const alongInternal = alongBreaks.slice(1, -1);
  const alongInternalCount = alongInternal.length;

  const mainAcrossPos = railPositionsMm(axisAcross, railEvery);
  const mainLines = mainAcrossPos.length;
  /* Поперечные 1,2 м стоят на каждой внутренней границе модуля вдоль несущей (через 0,6 м друг от друга). */
  const cross12AlongPos = alongInternal;

  const renderSimplified = axisX.totalModules > MAX_RENDER_MODS || axisY.totalModules > MAX_RENDER_MODS;
  const colSpansMm = renderSimplified ? [] : axisSpans(axisX);
  const rowSpansMm = renderSimplified ? [] : axisSpans(axisY);
  const colBreaksMm = renderSimplified ? [] : axisBreaks(axisX);
  const rowBreaksMm = renderSimplified ? [] : axisBreaks(axisY);

  const mapSeg = (u1: number, v1: number, u2: number, v2: number, stockMm: number): GrilyatoPlanSegment => {
    const lenMm = Math.abs(u2 - u1) + Math.abs(v2 - v1);
    return horizontal
      ? { x1Mm: u1, y1Mm: v1, x2Mm: u2, y2Mm: v2, lenMm, isCut: lenMm < stockMm }
      : { x1Mm: v1, y1Mm: u1, x2Mm: v2, y2Mm: u2, lenMm, isCut: lenMm < stockMm };
  };
  const mapPt = (u: number, v: number): GrilyatoPlanPoint => (horizontal ? { xMm: u, yMm: v } : { xMm: v, yMm: u });
  /* Светильники 600×600 ставятся только в целых модулях (в построенном контуре — из списка полных ячеек). */
  const resolveLights = (keys: readonly string[] | undefined, customFullSet: ReadonlySet<string> | null) =>
    renderSimplified ? [] : resolveGrilyatoLights(colSpansMm, rowSpansMm, colBreaksMm, rowBreaksMm, keys, customFullSet);

  /* Поперечные 1,2 м: на каждой внутренней границе вдоль несущей, участки между несущими (≤ 1,2 м). */
  const crossStops = [0, ...mainAcrossPos, axisAcross.totalMm];
  const cross12Lengths = crossStops.slice(1).map((to, i) => to - crossStops[i]);
  /* Поперечные 0,6 м: линии между поперечными 1,2 м. В Армстронге поперечные 1,2 м чередуются
     через 0,6 м (каждая внутренняя граница модуля вдоль несущей), поэтому ячейка между двумя
     соседними 1,2 м — это 0,6 × (пролёт до 1,2 м). Поперечные 0,6 м ставятся на середине
     каждого пролёта поперёк несущих (> 0,6 м), чтобы получились ячейки 600×600. */
  const sub06AcrossPos: number[] = [];
  for (let s = 0; s < crossStops.length - 1; s++) {
    const a = crossStops[s];
    const b = crossStops[s + 1];
    if (b - a > MOD + 1) {
      let p = a;
      while (p + MOD < b - 1) {
        p += MOD;
        if (crossStops.some((m) => Math.abs(m - p) <= 1)) continue;
        sub06AcrossPos.push(p);
      }
    }
  }

  /* ------- Ветка «Построить» (произвольный контур) ------- */
  if (customNorm) {
    const polyPts = customNorm.points;
    const polygonMm: GrilyatoPlanPoint[] = polyPts.map((p) => ({ xMm: Math.round(p.x * 1000), yMm: Math.round(p.y * 1000) }));
    const clipAlong = (vMm: number): [number, number][] =>
      (horizontal ? clipHorizontalLineToPolygon(vMm / 1000, polyPts) : clipVerticalLineToPolygon(vMm / 1000, polyPts))
        .map(([a, b]): [number, number] => [Math.round(a * 1000), Math.round(b * 1000)])
        .filter(([a, b]) => b - a > 10);
    const clipAcross = (uMm: number): [number, number][] =>
      (horizontal ? clipVerticalLineToPolygon(uMm / 1000, polyPts) : clipHorizontalLineToPolygon(uMm / 1000, polyPts))
        .map(([a, b]): [number, number] => [Math.round(a * 1000), Math.round(b * 1000)])
        .filter(([a, b]) => b - a > 10);

    const mainDemand: number[] = [];
    const cross12Demand: number[] = [];
    const cross06Demand: number[] = [];
    const g24Segments: GrilyatoPlanSegment[] = [];
    const g12Segments: GrilyatoPlanSegment[] = [];
    const g06Segments: GrilyatoPlanSegment[] = [];
    const splices: GrilyatoPlanPoint[] = [];
    const hangers: GrilyatoPlanPoint[] = [];
    const railLinesMm: number[] = [];
    let conn = 0;
    let hang = 0;
    let maxHangerStepMm = 0;
    let activeMainRuns = 0;
    let activeCrossLines = 0;

    // 1. Несущие 3,7 м, стыки и подвесы
    for (const v of mainAcrossPos) {
      const runs = clipAlong(v);
      if (runs.length === 0) continue;
      railLinesMm.push(v);
      for (const [u1, u2] of runs) {
        activeMainRuns++;
        const { stops, splices: sp } = splitIntervalByBreaks(u1, u2, alongBreaks, ARMSTRONG_MAIN_STOCK_MM);
        for (let s = 0; s < stops.length - 1; s++) {
          mainDemand.push(stops[s + 1] - stops[s]);
          if (!renderSimplified) g24Segments.push(mapSeg(stops[s], v, stops[s + 1], v, ARMSTRONG_MAIN_STOCK_MM));
        }
        conn += sp.length;
        if (!renderSimplified) for (const sx of sp) splices.push(mapPt(sx, v));
        const hl = calcHangerLine(u2 - u1);
        hang += hl.count;
        if (hl.stepMm > maxHangerStepMm) maxHangerStepMm = hl.stepMm;
        if (!renderSimplified && hang <= MAX_RENDER_HANGERS) for (const hu of hl.positionsMm) hangers.push(mapPt(u1 + hu, v));
      }
    }

    // 2. Поперечные 1,2 м — на внутренних границах модулей вдоль несущей, между несущими
    for (const u of cross12AlongPos) {
      const runs = clipAcross(u);
      if (runs.length === 0) continue;
      activeCrossLines++;
      for (const [v1, v2] of runs) {
        const innerMain = mainAcrossPos.filter((m) => m > v1 + 2 && m < v2 - 2);
        const stops = [v1, ...innerMain, v2];
        for (let s = 0; s < stops.length - 1; s++) {
          const sub = splitIntervalByBreaks(stops[s], stops[s + 1], acrossBreaks, ARMSTRONG_CROSS12_STOCK_MM);
          for (let k = 0; k < sub.stops.length - 1; k++) {
            cross12Demand.push(sub.stops[k + 1] - sub.stops[k]);
            if (!renderSimplified) g12Segments.push(mapSeg(u, sub.stops[k], u, sub.stops[k + 1], ARMSTRONG_CROSS12_STOCK_MM));
          }
        }
      }
    }

    // 3. Поперечные 0,6 м — параллельно несущим, между поперечными 1,2 м, участки по 0,6 м вдоль несущей
    for (const v of sub06AcrossPos) {
      const runs = clipAlong(v);
      if (runs.length === 0) continue;
      for (const [u1, u2] of runs) {
        const { stops } = splitIntervalByBreaks(u1, u2, alongBreaks, ARMSTRONG_CROSS06_STOCK_MM);
        for (let s = 0; s < stops.length - 1; s++) {
          cross06Demand.push(stops[s + 1] - stops[s]);
          if (!renderSimplified) g06Segments.push(mapSeg(stops[s], v, stops[s + 1], v, ARMSTRONG_CROSS06_STOCK_MM));
        }
      }
    }

    const mainPack = packStock(mainDemand, ARMSTRONG_MAIN_STOCK_MM, options.reuseOffcuts);
    const cross12Pack = packStock(cross12Demand, ARMSTRONG_CROSS12_STOCK_MM, options.reuseOffcuts);
    const cross06Pack = packStock(cross06Demand, ARMSTRONG_CROSS06_STOCK_MM, options.reuseOffcuts);
    const anglePack = packSideAngles(customNorm.edgeLengths.map((l) => l * 1000), options.reuseOffcuts);

    // 4. Цельные и подрезные плиты внутри контура
    let fullModules = 0;
    let cutModules = 0;
    const cutCellsMm: GrilyatoPlanCellRect[] = [];
    const fullCellKeys: string[] = [];
    const fullCellSet = new Set<string>();
    if (!renderSimplified) {
      for (let r = 0; r < rowSpansMm.length; r++) {
        const y1Mm = rowBreaksMm[r];
        const hMm = rowSpansMm[r];
        const y1 = y1Mm / 1000;
        const y2 = (y1Mm + hMm) / 1000;
        for (let cIdx = 0; cIdx < colSpansMm.length; cIdx++) {
          const x1Mm = colBreaksMm[cIdx];
          const wMm = colSpansMm[cIdx];
          const x1 = x1Mm / 1000;
          const x2 = (x1Mm + wMm) / 1000;
          const clipped = clipPolygonToRect(polyPts, x1, y1, x2, y2);
          if (clipped.length < 3) continue;
          const overlap = polygonArea(clipped);
          if (overlap <= 0.0005) continue;
          if (wMm === MOD && hMm === MOD && overlap >= 0.359) {
            fullModules++;
            fullCellKeys.push(`${cIdx}:${r}`);
            fullCellSet.add(`${cIdx}:${r}`);
          } else {
            cutModules++;
            cutCellsMm.push({ xMm: x1Mm, yMm: y1Mm, wMm, hMm });
          }
        }
      }
    } else {
      const estTotal = Math.max(1, ceil(customNorm.area / 0.36));
      const estPerimCuts = Math.min(estTotal, ceil(customNorm.perimeter / 0.6));
      fullModules = Math.max(0, estTotal - estPerimCuts);
      cutModules = estTotal - fullModules;
    }

    const totalModules = fullModules + cutModules;
    const lights = resolveLights(lightKeys, fullCellSet);
    const totalSaved = mainPack.saved + cross12Pack.saved + cross06Pack.saved + anglePack.saved;

    return {
      lengthMm: axisX.totalMm,
      widthMm: axisY.totalMm,
      cellMm: MOD,
      is100: true,
      railStepM: ARMSTRONG_MAIN_STEP_MM / 1000,
      options,
      axisX,
      axisY,
      colSpansMm,
      rowSpansMm,
      colBreaksMm,
      rowBreaksMm,
      g24Segments,
      g12Segments,
      g06Segments,
      splices,
      hangers,
      railLinesMm,
      isCustom: true,
      polygonMm,
      cutCellsMm,
      fullCellKeys,
      lights,
      areaM2: customNorm.area,
      perimeterM: customNorm.perimeter,
      wallLengthsM: customNorm.edgeLengths,
      renderSimplified,
      counts: {
        totalModules,
        fullModules,
        cutModules,
        colsX: axisX.totalModules,
        rowsY: axisY.totalModules,
        mainLines: activeMainRuns,
        sub06Lines: 0,
        crossLines: activeCrossLines,
        hangersPerLine: activeMainRuns > 0 ? Math.round(hang / activeMainRuns) : 0,
        hangerStepMm: Math.min(ARMSTRONG_MAX_HANGER_STEP_MM, Math.round(maxHangerStepMm)),
        hangerMarginMm: Math.round(maxHangerStepMm / 2),
        splicesPerLine: activeMainRuns > 0 ? Math.round(conn / activeMainRuns) : 0,
        g24PiecesPerLine: activeMainRuns > 0 ? ceil(mainPack.pieces / activeMainRuns) : 0,
        g24: mainPack.stock,
        g24Segments: mainPack.pieces,
        g24Saved: mainPack.saved,
        g12: cross12Pack.stock,
        g12Segments: cross12Pack.pieces,
        g12Saved: cross12Pack.saved,
        g06: cross06Pack.stock,
        g06Segments: cross06Pack.pieces,
        g06Saved: cross06Pack.saved,
        conn,
        hang,
        angle: anglePack.stock,
        angleSaved: anglePack.saved,
        totalSaved,
        lightCount: lights.length,
        lightHangers: 0,
      },
    };
  }

  /* ------- Ветка прямоугольного помещения ------- */
  /* Несущие 3,7 м: режем по границам модулей, стыки — на границах. */
  const segEnds: number[] = [];
  let railPos = 0;
  let railSegStart = 0;
  for (const span of axisSpans(axisAlong)) {
    if (railPos > railSegStart && railPos + span - railSegStart > ARMSTRONG_MAIN_STOCK_MM) {
      segEnds.push(railPos);
      railSegStart = railPos;
    }
    railPos += span;
  }
  const lineStops = [0, ...segEnds, axisAlong.totalMm];
  const mainLengths = lineStops.slice(1).map((to, i) => to - lineStops[i]);
  const splicesPerLine = segEnds.length;
  const g24PiecesPerLine = mainLengths.length;

  const mainDemand: number[] = [];
  for (let i = 0; i < mainLines; i++) mainDemand.push(...mainLengths);
  const mainPack = packStock(mainDemand, ARMSTRONG_MAIN_STOCK_MM, options.reuseOffcuts);
  const conn = mainLines * splicesPerLine;

  /* Поперечные 1,2 м: на каждой внутренней границе вдоль несущей — участки между несущими (≤ 1,2 м). */
  const cross12Demand: number[] = [];
  for (let i = 0; i < alongInternalCount; i++) cross12Demand.push(...cross12Lengths);
  const cross12Pack = packStock(cross12Demand, ARMSTRONG_CROSS12_STOCK_MM, options.reuseOffcuts);

  /* Поперечные 0,6 м: параллельно несущим, на линиях sub06AcrossPos (посередине пролётов
     между несущими 3,7 м и поперечными 1,2 м). Каждая линия — участки по 0,6 м вдоль несущей
     (по границам модулей между поперечными 1,2 м). */
  const cross06Lines = sub06AcrossPos.length;
  const cross06LengthsAlong = alongBreaks.slice(1).map((to, i) => to - alongBreaks[i]);
  const cross06Demand: number[] = [];
  for (let i = 0; i < cross06Lines; i++) cross06Demand.push(...cross06LengthsAlong);
  const cross06Pack = packStock(cross06Demand, ARMSTRONG_CROSS06_STOCK_MM, options.reuseOffcuts);

  const hangerLine = calcHangerLine(axisAlong.totalMm);
  const hang = mainLines * hangerLine.count;
  const anglePack = packSideAngles([axisX.totalMm, axisX.totalMm, axisY.totalMm, axisY.totalMm], options.reuseOffcuts);

  const totalModules = axisX.totalModules * axisY.totalModules;
  const fullModules = axisX.fullCount * axisY.fullCount;
  const cutModules = totalModules - fullModules;
  const lights = resolveLights(lightKeys, null);
  const totalSaved = mainPack.saved + cross12Pack.saved + cross06Pack.saved + anglePack.saved;

  const g24Segments: GrilyatoPlanSegment[] = [];
  const g12Segments: GrilyatoPlanSegment[] = [];
  const g06Segments: GrilyatoPlanSegment[] = [];
  const splices: GrilyatoPlanPoint[] = [];
  const hangers: GrilyatoPlanPoint[] = [];

  if (!renderSimplified) {
    const drawHangers = hang > 0 && hang <= MAX_RENDER_HANGERS;
    for (const v of mainAcrossPos) {
      for (let s = 0; s < lineStops.length - 1; s++) g24Segments.push(mapSeg(lineStops[s], v, lineStops[s + 1], v, ARMSTRONG_MAIN_STOCK_MM));
      for (const e of segEnds) splices.push(mapPt(e, v));
      if (drawHangers) for (const hu of hangerLine.positionsMm) hangers.push(mapPt(hu, v));
    }
    for (const u of cross12AlongPos) {
      for (let s = 0; s < crossStops.length - 1; s++) g12Segments.push(mapSeg(u, crossStops[s], u, crossStops[s + 1], ARMSTRONG_CROSS12_STOCK_MM));
    }
    /* Линии 0,6 м — параллельно несущим, участки по 0,6 м вдоль несущей между поперечными 1,2 м. */
    for (const v of sub06AcrossPos) {
      for (let s = 0; s < alongBreaks.length - 1; s++) g06Segments.push(mapSeg(alongBreaks[s], v, alongBreaks[s + 1], v, ARMSTRONG_CROSS06_STOCK_MM));
    }
  }

  return {
    lengthMm: axisX.totalMm,
    widthMm: axisY.totalMm,
    cellMm: MOD,
    is100: true,
    railStepM: ARMSTRONG_MAIN_STEP_MM / 1000,
    options,
    axisX,
    axisY,
    colSpansMm,
    rowSpansMm,
    colBreaksMm,
    rowBreaksMm,
    g24Segments,
    g12Segments,
    g06Segments,
    splices,
    hangers,
    railLinesMm: mainAcrossPos,
    isCustom: false,
    lights,
    areaM2: input.length * input.width,
    perimeterM: 2 * input.length + 2 * input.width,
    renderSimplified,
    counts: {
      totalModules,
      fullModules,
      cutModules,
      colsX: axisX.totalModules,
      rowsY: axisY.totalModules,
      mainLines,
      sub06Lines: cross06Lines,
      crossLines: alongInternalCount,
      hangersPerLine: hangerLine.count,
      hangerStepMm: Math.round(hangerLine.stepMm),
      hangerMarginMm: Math.round(hangerLine.marginMm),
      splicesPerLine,
      g24PiecesPerLine,
      g24: mainPack.stock,
      g24Segments: mainPack.pieces,
      g24Saved: mainPack.saved,
      g12: cross12Pack.stock,
      g12Segments: cross12Pack.pieces,
      g12Saved: cross12Pack.saved,
      g06: cross06Pack.stock,
      g06Segments: cross06Pack.pieces,
      g06Saved: cross06Pack.saved,
      conn,
      hang,
      angle: anglePack.stock,
      angleSaved: anglePack.saved,
      totalSaved,
      lightCount: lights.length,
      lightHangers: 0,
    },
  };
}

/* ============================================================================
 * БЛОК: Точная смета по плану монтажа Армстронг (calcArmstrongByPlan)
 * ЗА ЧТО ОТВЕЧАЕТ: Считает смету по построенному плану: плиты — по числу моделей
 *   (целых + подрезных, каждая из цельной плиты 600×600), несущие 3,7 м, поперечные 1,2 и 0,6 м,
 *   подвесы и угол — по плану с учётом раскройных обрезков, плюс заданный запас %.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: buildArmstrongPlan(), каталог src/data/armstrong.ts и цены PriceMap.
 * КАК ИЗМЕНИТЬ: Нормы запаса — withSpare(); подписи строк — в теле функции.
 * ========================================================================= */
export function calcArmstrongByPlan(
  input: CalcInput,
  prices: PriceMap,
  options: GrilyatoPlanOptions,
  customContour?: CustomRoomContour | null,
  tileId = DEFAULT_ARMSTRONG_TILE.id,
  profileId = DEFAULT_ARMSTRONG_PROFILE.id,
  angleId = DEFAULT_ARMSTRONG_ANGLE.id,
  lightKeys?: readonly string[],
): GrilyatoExactResult & { tileSets: number; tilePieces: number } {
  const tile = getArmstrongTile(tileId);
  const profile = getArmstrongProfile(profileId);
  const angle = getArmstrongAngle(angleId);
  const hanger = HANGERS.find((h) => h.len === input.hangerLen) ?? HANGERS[1];
  const pct = Math.min(50, Math.max(0, input.sparePct));

  const plan = buildArmstrongPlan(input, options, customContour, lightKeys);
  const c = plan.counts;
  const area = plan.areaM2;
  const perimeter = plan.perimeterM;
  /* Светильники 600×600 заменяют целую плиту в ячейке; дополнительные подвесы для них не учитываются. */
  const lightCount = c.lightCount;
  const lightSuffix = lightCount > 0 ? ` · −${fmt.format(lightCount)} под светильники` : "";

  const tilePieces = withSpare(Math.max(0, c.totalModules - lightCount), pct);
  const tileSets = tile.packQty ? ceil(tilePieces / tile.packQty) : tilePieces;

  const mainQty = withSpare(c.g24, pct);
  const cross12Qty = withSpare(c.g12, pct);
  const cross06Qty = withSpare(c.g06, pct);
  const hangQty = withSpare(c.hang, pct);
  const angleQty = withSpare(c.angle, pct);

  const spareSuffix = (base: number, final: number) => (pct > 0 && final !== base ? ` · по плану ${fmt.format(base)} + запас ${pct}%` : "");
  const savedSuffix = (saved: number) => (saved > 0 ? `, из обрезков −${fmt.format(saved)} шт` : "");

  const mk = (key: string, art: string, name: string, qty: number, unit: string, note: string): SpecRow => {
    const entry = art ? prices[art] : undefined;
    const p = entry?.price ?? 0;
    return { key, art, name, qty, unit, price: p, sum: money(qty * p), url: entry?.url, missing: !entry, note };
  };

  const tileNote = tile.packQty
    ? `${fmt.format(c.totalModules)} ${pluralRu(c.totalModules, "плита", "плиты", "плит")} 600×600 по плану (${fmt.format(c.fullModules)} целых${c.cutModules ? ` + ${fmt.format(c.cutModules)} подр.` : ""})${tileSets !== tilePieces ? ` · фасовка ${tile.packQty} шт` : ""}${pct > 0 ? ` · запас ${pct}%` : ""}`
    : `${fmt.format(c.totalModules)} ${pluralRu(c.totalModules, "плита", "плиты", "плит")} 600×600 по плану (${fmt.format(c.fullModules)} целых${c.cutModules ? ` + ${fmt.format(c.cutModules)} подр.` : ""})${pct > 0 ? ` · запас ${pct}%` : ""}`;

  const rows: SpecRow[] = [
    mk("tile", tile.art, tile.name, tile.packQty ? tileSets : tilePieces, "шт", tileNote + lightSuffix),
    mk(
      "main37",
      profile.arts.main37,
      `Несущая направляющая 3,7 м — Т-профиль ${profile.label} 24x38x3700 мм цвет белый`,
      mainQty,
      "шт",
      c.mainLines === 0
        ? "пролёт ≤ 1,2 м — каркас опирается на пристенный угол"
        : plan.isCustom
          ? `${fmt.format(c.mainLines)} ${pluralRu(c.mainLines, "линия", "линии", "линий")} по контуру → ${fmt.format(c.g24Segments)} ${pluralRu(c.g24Segments, "участок", "участка", "участков")}${savedSuffix(c.g24Saved)} · стыков ${fmt.format(c.conn)}${spareSuffix(c.g24, mainQty)}`
          : `${fmt.format(c.mainLines)} ${pluralRu(c.mainLines, "линия", "линии", "линий")} по ${fmt1(options.railDirection === "length" ? input.length : input.width)} м → ${fmt.format(c.g24Segments)} ${pluralRu(c.g24Segments, "хлыст", "хлыста", "хлыстов")}${savedSuffix(c.g24Saved)} · стыков ${fmt.format(c.conn)}${spareSuffix(c.g24, mainQty)}`,
    ),
    mk(
      "cross12",
      profile.arts.cross12,
      `Поперечная направляющая 1,2 м — Т-профиль ${profile.label} 24x29x1200 мм цвет белый`,
      cross12Qty,
      "шт",
      c.g12Segments === 0
        ? "поперечных линий нет"
        : `${fmt.format(c.g12Segments)} ${pluralRu(c.g12Segments, "пролёт", "пролёта", "пролётов")} между несущими 3,7 м${savedSuffix(c.g12Saved)}${spareSuffix(c.g12, cross12Qty)}`,
    ),
    mk(
      "cross06",
      profile.arts.cross06,
      `Поперечная направляющая 0,6 м — Т-профиль ${profile.label} 24x29x600 мм цвет белый`,
      cross06Qty,
      "шт",
      c.g06Segments === 0
        ? "промежуточных линий нет"
        : `${fmt.format(c.g06Segments)} ${pluralRu(c.g06Segments, "пролёт", "пролёта", "пролётов")} между поперечными 1,2 м (ячейки 600×600)${savedSuffix(c.g06Saved)}${spareSuffix(c.g06, cross06Qty)}`,
    ),
    mk("angle", angle.art, angle.name, angleQty, "шт", `периметр ${fmt1(perimeter)} м, хлысты по 3,0 м${savedSuffix(c.angleSaved)}${spareSuffix(c.angle, angleQty)}`),
    mk(
      "hang",
      hanger.art,
      hanger.name,
      hangQty,
      "шт",
      c.hang === 0
        ? "подвесы не требуются"
        : plan.isCustom
          ? `на ${fmt.format(c.mainLines)} ${pluralRu(c.mainLines, "линии", "линиях", "линиях")} несущей 3,7 м, шаг ≤ ${fmt.format(c.hangerStepMm || 1200)} мм${spareSuffix(c.hang, hangQty)}`
          : `на линиях несущей 3,7 м: ${fmt.format(c.mainLines)} × ${fmt.format(c.hangersPerLine)} шт, шаг ${fmt.format(c.hangerStepMm)} мм (≤ 1,2 м)${spareSuffix(c.hang, hangQty)}`,
    ),
  ];

  if (lightCount > 0) {
    rows.push({
      key: "lights",
      art: "",
      name: "Светильник 600х600",
      qty: lightCount,
      unit: "шт",
      price: 0,
      sum: 0,
      missing: false,
      infoOnly: true,
      note: `по плану монтажа · −${fmt.format(lightCount)} плит`,
    });
  }

  const total = money(rows.reduce((acc, r) => acc + r.sum, 0));
  const TILE_COLOR = { id: "white" as const, name: "Белый" as const, ral: tile.label, hex: "#f2f2ef" };

  const result: CalcResult = {
    area,
    perimeter,
    reshetka: tilePieces,
    rows,
    total,
    perM2: area > 0 ? total / area : 0,
    positions: rows.filter((r) => r.qty > 0).length,
    color: { ...TILE_COLOR },
    cell: { mm: 600, key: "100х100", label: "600×600", momFactor: 0, note: "Потолочная панель 600×600" },
    hanger,
    needs12: true,
  };

  return { ...result, plan, tileSets, tilePieces };
}

function withSpare(baseQty: number, sparePct: number): number {
  if (baseQty <= 0) return 0;
  const pct = Math.min(50, Math.max(0, sparePct));
  if (pct === 0) return baseQty;
  return ceil(baseQty * (1 + pct / 100));
}
