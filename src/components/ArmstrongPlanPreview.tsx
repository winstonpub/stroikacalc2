/* ============================================================================
 * ФАЙЛ: src/components/ArmstrongPlanPreview.tsx — План монтажа потолка Армстронг (вид сверху)
 * ЗА ЧТО ОТВЕЧАЕТ: Строит точный чертёж потолка Армстронг сверху по данным buildArmstrongPlan():
 *   сетку ячеек 600×600 с цельными плитами и подрезкой у стен, несущие направляющие 3,7 м
 *   (шаг 1,2 м), поперечные 1,2 м и 0,6 м (образуют ячейки под плиту 600×600), места стыков
 *   несущих, точки евро-подвесов (шаг ≤ 1,2 м) и пристенный угол 19×19. Поддерживает
 *   переключатели раскладки («От центра» / «От угла»), направления несущей, наведение на плиту
 *   и полноэкранный режим. Карточка выглядит так же, как план Грильято (PlanPreview.tsx).
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Объект plan (GrilyatoPlanLayout из src/data/armstrongPlan.ts),
 *   настройки раскладки GrilyatoPlanOptions и подпись выбранной плиты.
 * КАК ИЗМЕНИТЬ: Цвета профилей — константы MAIN_COLOR / CROSS12_COLOR / CROSS06_COLOR / SPLICE_COLOR,
 *   заливка плит — TILE_FILL; подписи — в теле компонента.
 * ========================================================================= */

import { useEffect, useId, useMemo, useRef, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { Download, LayoutGrid, Printer, Scissors, X } from "lucide-react";
import {
  ARMSTRONG_CROSS06_STOCK_MM,
  ARMSTRONG_CROSS12_STOCK_MM,
  ARMSTRONG_MAIN_STOCK_MM,
} from "../data/armstrongPlan";
import { fmt, fmt1, type GrilyatoPlanLayout, type GrilyatoPlanOptions } from "../data/grilyato";
import { cn } from "../utils/cn";
import { downloadAnnotatedPlan, printAnnotatedPlan, type PlanLegendItem } from "../utils/downloadAnnotatedPlan";
import { PlanOptionsBar, type PlanLightControl } from "./PlanPreview";

const MAIN_COLOR = "#FFCB05";
const CROSS12_COLOR = "#38BDF8";
const CROSS06_COLOR = "#F472B6";
const SPLICE_COLOR = "#EA580C";
const TILE_FILL = "#fbfbfa";
const TILE_TONE = "#f3f3ef";
const CUT_TINT = "rgba(255, 203, 5, 0.18)";
const CUT_STROKE = "rgba(180, 130, 0, 0.36)";

const VW = 760;
const VH = 416;
const PAD_TOP = 50;
const PAD_BOTTOM = 40;
const PAD_LEFT = 58;
const PAD_RIGHT = 44;

/** Плита под курсором на плане. */
interface HoveredTile {
  col: number;
  row: number;
  xMm: number;
  yMm: number;
  wMm: number;
  hMm: number;
  isFull: boolean;
}

function findSpanIndex(breaksMm: number[], posMm: number): number {
  if (breaksMm.length < 2) return -1;
  let lo = 0;
  let hi = breaksMm.length - 2;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (posMm < breaksMm[mid]) hi = mid - 1;
    else if (posMm >= breaksMm[mid + 1]) lo = mid + 1;
    else return mid;
  }
  return Math.max(0, Math.min(breaksMm.length - 2, lo));
}

function formatEdgeNote(plan: GrilyatoPlanLayout): string {
  if (plan.isCustom) return "";
  const edgesX: number[] = [];
  if (plan.axisX.leftEdgeMm > 0) edgesX.push(plan.axisX.leftEdgeMm);
  if (plan.axisX.rightEdgeMm > 0) edgesX.push(plan.axisX.rightEdgeMm);
  const edgesY: number[] = [];
  if (plan.axisY.leftEdgeMm > 0) edgesY.push(plan.axisY.leftEdgeMm);
  if (plan.axisY.rightEdgeMm > 0) edgesY.push(plan.axisY.rightEdgeMm);
  const uniq = (arr: number[]) => Array.from(new Set(arr)).map((v) => `${fmt.format(v)}`).join("/");
  const parts: string[] = [];
  if (edgesX.length) parts.push(`по длине ${uniq(edgesX)} мм`);
  if (edgesY.length) parts.push(`по ширине ${uniq(edgesY)} мм`);
  return parts.length ? `подрезка плит: ${parts.join(", ")}` : "";
}

/* БЛОК: Легенда условных обозначений плана Армстронг */
function Legend({ dark = false, compact = false, lights = 0 }: { dark?: boolean; compact?: boolean; lights?: number }) {
  return (
    <>
      <span className="inline-flex items-center gap-1.5">
        <span className={cn("w-3.5 h-[3.5px] rounded-full shrink-0", !dark && "ring-1 ring-graphite/25")} style={{ background: MAIN_COLOR }} />
        <span>несущая 3,7 м (шаг 1,2 м)</span>
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="w-3 h-[3px] rounded-full shrink-0" style={{ background: CROSS12_COLOR }} />
        <span>поперечная 1,2 м</span>
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="w-3 h-[3px] rounded-full shrink-0" style={{ background: CROSS06_COLOR }} />
        <span>поперечная 0,6 м</span>
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="w-2.5 h-2.5 rotate-45 rounded-[1px] shrink-0 border border-white/90" style={{ background: SPLICE_COLOR }} />
        <span>стык несущей</span>
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="w-2 h-2 rounded-full bg-graphite ring-2 ring-pro shrink-0" />
        <span>{compact ? "подвес ≤ 1,2 м" : "евро подвес (шаг ≤ 1,2 м)"}</span>
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className={cn("w-2.5 h-2.5 border-2 shrink-0", dark ? "border-white/60" : "border-graphite/60")} />
        <span>угол 19×19</span>
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="w-3 h-2.5 rounded-[2px] border border-amber-500/60 shrink-0" style={{ backgroundImage: "repeating-linear-gradient(135deg, rgba(255,203,5,0.45) 0 2px, transparent 2px 4px)" }} />
        <span>подрезка</span>
      </span>

      {lights > 0 && (
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-2.5 rounded-[2px] border shrink-0" style={{ background: "#fffdf0", borderColor: "#eab308" }} />
          <span>светильник 600×600</span>
        </span>
      )}
    </>
  );
}

/* БЛОК: Чертёж плана монтажа Армстронг (PlanSvg) — карточка, полный экран и печать */
export function ArmstrongPlanSvg({
  plan,
  lengthM,
  widthM,
  interactive = false,
  lightMode = false,
  onToggleLight,
  hovered,
  onHover,
  onSvgRef,
  className,
}: {
  plan: GrilyatoPlanLayout;
  lengthM: number;
  widthM: number;
  hovered: HoveredTile | null;
  onHover?: (mod: HoveredTile | null) => void;
  onSvgRef?: (node: SVGSVGElement | null) => void;
  interactive?: boolean;
  /** Режим расстановки светильников: клик по целой плите ставит или убирает светильник 600×600. */
  lightMode?: boolean;
  onToggleLight?: (key: string) => void;
  className?: string;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const isCustom = Boolean(plan.isCustom && plan.polygonMm && plan.polygonMm.length >= 3);
  const displayL = isCustom ? plan.lengthMm / 1000 : lengthM;
  const displayW = isCustom ? plan.widthMm / 1000 : widthM;

  const availW = VW - PAD_LEFT - PAD_RIGHT;
  const availH = VH - PAD_TOP - PAD_BOTTOM;
  const pxPerMm = Math.min(availW / Math.max(plan.lengthMm, 1), availH / Math.max(plan.widthMm, 1));
  const wPx = plan.lengthMm * pxPerMm;
  const hPx = plan.widthMm * pxPerMm;
  const ox = PAD_LEFT + (availW - wPx) / 2;
  const oy = PAD_TOP + (availH - hPx) / 2;

  const polyPointsAttr = useMemo(
    () => (isCustom && plan.polygonMm ? plan.polygonMm.map((p) => `${(ox + p.xMm * pxPerMm).toFixed(1)},${(oy + p.yMm * pxPerMm).toFixed(1)}`).join(" ") : ""),
    [isCustom, plan.polygonMm, ox, oy, pxPerMm],
  );

  const maxMods = Math.max(plan.counts.colsX, plan.counts.rowsY);
  const densityScale = maxMods > 40 ? 0.55 : maxMods > 22 ? 0.72 : maxMods > 12 ? 0.88 : 1;
  const mainStroke = 2.6 * densityScale;
  const c12Stroke = 1.9 * densityScale;
  const c06Stroke = 1.65 * densityScale;
  const hangerR = Math.max(1.8, 3.2 * densityScale);
  const hangerRing = Math.max(1, 1.7 * densityScale);
  const spliceHalf = Math.max(2.6, 4.1 * densityScale);
  const modPx = Math.max(4, 600 * pxPerMm);
  const simpleRailPx = Math.max(6, plan.railStepM * 1000 * pxPerMm);
  const horizontal = plan.options.railDirection === "length";
  const uid = useId().replace(/:/g, "");
  const idClip = `${uid}-clip`;
  const idCutHatch = `${uid}-cut`;
  const idSimpleMod = `${uid}-smod`;

  /* Ключи «col:row» ячеек, где вместо плиты стоит светильник 600×600. */
  const lightKeySet = useMemo(() => new Set(plan.lights.map((l) => l.key)), [plan.lights]);

  /* Шахматный полутон плит — чтобы сетка 600×600 читалась как отдельные плиты */
  const tiles = useMemo(() => {
    if (plan.renderSimplified || plan.colSpansMm.length === 0) return [] as { x: number; y: number; w: number; h: number; alt: boolean }[];
    const out: { x: number; y: number; w: number; h: number; alt: boolean }[] = [];
    const limit = plan.colSpansMm.length * plan.rowSpansMm.length <= 1600;
    for (let r = 0; r < plan.rowSpansMm.length && limit; r++) {
      for (let c = 0; c < plan.colSpansMm.length; c++) {
        if ((r + c) % 2 === 1) continue;
        if (lightKeySet.has(`${c}:${r}`)) continue;
        out.push({ x: ox + plan.colBreaksMm[c] * pxPerMm, y: oy + plan.rowBreaksMm[r] * pxPerMm, w: plan.colSpansMm[c] * pxPerMm, h: plan.rowSpansMm[r] * pxPerMm, alt: true });
      }
    }
    return out;
  }, [plan, ox, oy, pxPerMm, lightKeySet]);

  /** Цельная плита 600×600 (в построенном контуре — только из списка полных ячеек): сюда можно поставить светильник. */
  const isFullCell = (col: number, row: number): boolean => {
    if (plan.renderSimplified) return false;
    if (col < 0 || row < 0 || col >= plan.colSpansMm.length || row >= plan.rowSpansMm.length) return false;
    if (plan.colSpansMm[col] !== 600 || plan.rowSpansMm[row] !== 600) return false;
    if (plan.isCustom) return Boolean(plan.fullCellKeys?.includes(`${col}:${row}`));
    return true;
  };

  const getCellAtPointer = (e: MouseEvent<SVGRectElement>) => {
    if (plan.renderSimplified || !svgRef.current) return null;
    const svg = svgRef.current;
    const ctm = svg.getScreenCTM();
    if (!ctm) return null;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const local = pt.matrixTransform(ctm.inverse());
    const xMm = (local.x - ox) / pxPerMm;
    const yMm = (local.y - oy) / pxPerMm;
    if (xMm < 0 || yMm < 0 || xMm > plan.lengthMm || yMm > plan.widthMm) return null;
    const col = findSpanIndex(plan.colBreaksMm, xMm);
    const row = findSpanIndex(plan.rowBreaksMm, yMm);
    if (col < 0 || row < 0) return null;
    return { col, row, isFull: isFullCell(col, row) };
  };

  const handleMouseMove = (e: MouseEvent<SVGRectElement>) => {
    if (!interactive || !onHover) return;
    const hit = getCellAtPointer(e);
    if (!hit) {
      onHover(null);
      return;
    }
    const { col, row } = hit;
    if (hovered && hovered.col === col && hovered.row === row) return;
    onHover({
      col,
      row,
      xMm: plan.colBreaksMm[col],
      yMm: plan.rowBreaksMm[row],
      wMm: plan.colSpansMm[col],
      hMm: plan.rowSpansMm[row],
      isFull: hit.isFull,
    });
  };

  /* Клик в режиме светильников: целая плита → поставить или вернуть плиту вместо светильника. */
  const handleRectClick = (e: MouseEvent<SVGRectElement>) => {
    if (!lightMode || !onToggleLight) return;
    e.stopPropagation();
    const hit = getCellAtPointer(e);
    if (!hit || !hit.isFull) return;
    onToggleLight(`${hit.col}:${hit.row}`);
  };

  const colDimLabels = useMemo(() => {
    if (plan.renderSimplified || plan.colSpansMm.length === 0) return [];
    const labels: { x: number; w: number; text: string; isCut: boolean }[] = [];
    const minLabelPx = 28;
    const showAll = plan.colSpansMm.every((s) => s * pxPerMm >= minLabelPx);
    for (let i = 0; i < plan.colSpansMm.length; i++) {
      const s = plan.colSpansMm[i];
      const isCut = s < 600;
      const isEdge = i === 0 || i === plan.colSpansMm.length - 1;
      if (!showAll && !(isCut && isEdge)) continue;
      const cx = ox + (plan.colBreaksMm[i] + s / 2) * pxPerMm;
      const sw = s * pxPerMm;
      if (!showAll && sw < 14) continue;
      labels.push({ x: cx, w: sw, text: String(s), isCut });
    }
    return labels;
  }, [plan, ox, pxPerMm]);

  const rowDimLabels = useMemo(() => {
    if (plan.renderSimplified || plan.rowSpansMm.length === 0) return [];
    const labels: { y: number; h: number; text: string; isCut: boolean }[] = [];
    const minLabelPx = 24;
    const showAll = plan.rowSpansMm.every((s) => s * pxPerMm >= minLabelPx);
    for (let i = 0; i < plan.rowSpansMm.length; i++) {
      const s = plan.rowSpansMm[i];
      const isCut = s < 600;
      const isEdge = i === 0 || i === plan.rowSpansMm.length - 1;
      if (!showAll && !(isCut && isEdge)) continue;
      const cy = oy + (plan.rowBreaksMm[i] + s / 2) * pxPerMm;
      const sh = s * pxPerMm;
      if (!showAll && sh < 12) continue;
      labels.push({ y: cy, h: sh, text: String(s), isCut });
    }
    return labels;
  }, [plan, oy, pxPerMm]);

  const cutBands = useMemo(() => {
    const bands: { x: number; y: number; w: number; h: number }[] = [];
    const lx = plan.axisX.leftEdgeMm * pxPerMm;
    const rx = plan.axisX.rightEdgeMm * pxPerMm;
    const ty = plan.axisY.leftEdgeMm * pxPerMm;
    const by = plan.axisY.rightEdgeMm * pxPerMm;
    if (lx > 0) bands.push({ x: ox, y: oy, w: lx, h: hPx });
    if (rx > 0) bands.push({ x: ox + wPx - rx, y: oy, w: rx, h: hPx });
    const midX = ox + lx;
    const midW = Math.max(0, wPx - lx - rx);
    if (midW > 0 && ty > 0) bands.push({ x: midX, y: oy, w: midW, h: ty });
    if (midW > 0 && by > 0) bands.push({ x: midX, y: oy + hPx - by, w: midW, h: by });
    return bands;
  }, [plan.axisX, plan.axisY, ox, oy, wPx, hPx, pxPerMm]);

  return (
    <svg
      ref={(node) => {
        svgRef.current = node;
        onSvgRef?.(node);
      }}
      viewBox={`0 0 ${VW} ${VH}`}
      className={cn("w-full h-auto block select-none", className)}
      role="img"
      aria-label={`План монтажа потолка Армстронг ${fmt1(displayL)} × ${fmt1(displayW)} м, сетка ${plan.counts.colsX} × ${plan.counts.rowsY} плит 600×600`}
    >
      <defs>
        <clipPath id={idClip}>{isCustom ? <polygon points={polyPointsAttr} /> : <rect x={ox} y={oy} width={wPx} height={hPx} />}</clipPath>
        <pattern id={idCutHatch} width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="8" height="8" fill={CUT_TINT} />
          <line x1="0" y1="0" x2="0" y2="8" stroke={CUT_STROKE} strokeWidth="1.4" />
        </pattern>
        <pattern id={idSimpleMod} width={modPx} height={modPx} patternUnits="userSpaceOnUse" x={ox} y={oy}>
          <path d={`M ${modPx} 0 H 0 V ${modPx}`} fill="none" stroke="#c8c8c1" strokeWidth="0.7" />
        </pattern>
      </defs>

      {/* Внешние размерные линии */}
      {!isCustom && (
        <>
          <g stroke="#8e928f" strokeWidth="1.3">
            <line x1={ox} y1={oy - 22} x2={ox + wPx} y2={oy - 22} />
            <line x1={ox} y1={oy - 28} x2={ox} y2={oy - 16} />
            <line x1={ox + wPx} y1={oy - 28} x2={ox + wPx} y2={oy - 16} />
            <line x1={ox - 22} y1={oy} x2={ox - 22} y2={oy + hPx} />
            <line x1={ox - 28} y1={oy} x2={ox - 16} y2={oy} />
            <line x1={ox - 28} y1={oy + hPx} x2={ox - 16} y2={oy + hPx} />
          </g>
          <text x={ox + wPx / 2} y={oy - 30} textAnchor="middle" fontSize="14" fontWeight="800" fill="#20282b">
            {fmt1(displayL)} м ({fmt.format(plan.lengthMm)} мм)
          </text>
          <text x={ox - 31} y={oy + hPx / 2} textAnchor="middle" fontSize="14" fontWeight="800" fill="#20282b" transform={`rotate(-90 ${ox - 31} ${oy + hPx / 2})`}>
            {fmt1(displayW)} м
          </text>
        </>
      )}

      {/* Тень и фон помещения */}
      {isCustom ? (
        <>
          <polygon points={plan.polygonMm ? plan.polygonMm.map((p) => `${(ox + p.xMm * pxPerMm + 4).toFixed(1)},${(oy + p.yMm * pxPerMm + 6).toFixed(1)}`).join(" ") : ""} fill="rgba(20,25,27,0.10)" />
          <polygon points={polyPointsAttr} fill={TILE_FILL} />
        </>
      ) : (
        <>
          <rect x={ox + 4} y={oy + 6} width={wPx} height={hPx} fill="rgba(20,25,27,0.10)" />
          <rect x={ox} y={oy} width={wPx} height={hPx} fill={TILE_FILL} />
        </>
      )}

      <g clipPath={`url(#${idClip})`}>
        {/* Плиты 600×600 — шахматный полутон */}
        {!plan.renderSimplified && tiles.map((t, i) => <rect key={`t-${i}`} x={t.x} y={t.y} width={t.w} height={t.h} fill={TILE_TONE} />)}
        {/* Подрезка у стен */}
        {isCustom && plan.cutCellsMm
          ? plan.cutCellsMm.map((c, i) => <rect key={`cc-${i}`} x={ox + c.xMm * pxPerMm} y={oy + c.yMm * pxPerMm} width={c.wMm * pxPerMm} height={c.hMm * pxPerMm} fill={`url(#${idCutHatch})`} />)
          : cutBands.map((b, i) => <rect key={`cut-${i}`} x={b.x} y={b.y} width={b.w} height={b.h} fill={`url(#${idCutHatch})`} />)}

        {plan.renderSimplified ? (
          <>
            <rect x={ox} y={oy} width={wPx} height={hPx} fill={`url(#${idSimpleMod})`} />
            {Array.from({ length: Math.min(48, Math.floor((horizontal ? hPx : wPx) / simpleRailPx)) }).map((_, i) => {
              const offset = (i + 1) * simpleRailPx;
              return horizontal ? (
                <line key={`sr-${i}`} x1={ox} y1={oy + offset} x2={ox + wPx} y2={oy + offset} stroke={MAIN_COLOR} strokeWidth="1.1" opacity="0.85" />
              ) : (
                <line key={`sr-${i}`} x1={ox + offset} y1={oy} x2={ox + offset} y2={oy + hPx} stroke={MAIN_COLOR} strokeWidth="1.1" opacity="0.85" />
              );
            })}
            <rect x={ox + wPx / 2 - 150} y={oy + hPx / 2 - 22} width="300" height="44" rx="10" fill="rgba(32,40,43,0.88)" />
            <text x={ox + wPx / 2} y={oy + hPx / 2 - 3} textAnchor="middle" fontSize="12" fontWeight="800" fill="#FFCB05">
              {fmt.format(plan.counts.colsX)} × {fmt.format(plan.counts.rowsY)} плит (упрощённый вид)
            </text>
            <text x={ox + wPx / 2} y={oy + hPx / 2 + 13} textAnchor="middle" fontSize="10.5" fontWeight="600" fill="#ffffff">
              Спецификация рассчитана точно по полной схеме
            </text>
          </>
        ) : (
          <>
            {/* Поперечные 0,6 м */}
            <g stroke={CROSS06_COLOR} strokeWidth={c06Stroke} strokeLinecap="butt">
              {plan.g06Segments.map((s, i) => (
                <line key={`g06-${i}`} x1={ox + s.x1Mm * pxPerMm} y1={oy + s.y1Mm * pxPerMm} x2={ox + s.x2Mm * pxPerMm} y2={oy + s.y2Mm * pxPerMm} />
              ))}
            </g>
            {/* Поперечные 1,2 м */}
            <g stroke={CROSS12_COLOR} strokeWidth={c12Stroke} strokeLinecap="butt">
              {plan.g12Segments.map((s, i) => (
                <line key={`g12-${i}`} x1={ox + s.x1Mm * pxPerMm} y1={oy + s.y1Mm * pxPerMm} x2={ox + s.x2Mm * pxPerMm} y2={oy + s.y2Mm * pxPerMm} />
              ))}
            </g>
            {/* Несущие 3,7 м с контрастной подложкой */}
            <g stroke="rgba(32,40,43,0.5)" strokeWidth={mainStroke + 1.4} strokeLinecap="butt">
              {plan.g24Segments.map((s, i) => (
                <line key={`g24c-${i}`} x1={ox + s.x1Mm * pxPerMm} y1={oy + s.y1Mm * pxPerMm} x2={ox + s.x2Mm * pxPerMm} y2={oy + s.y2Mm * pxPerMm} />
              ))}
            </g>
            <g stroke={MAIN_COLOR} strokeWidth={mainStroke} strokeLinecap="butt">
              {plan.g24Segments.map((s, i) => (
                <line key={`g24-${i}`} x1={ox + s.x1Mm * pxPerMm} y1={oy + s.y1Mm * pxPerMm} x2={ox + s.x2Mm * pxPerMm} y2={oy + s.y2Mm * pxPerMm} />
              ))}
            </g>
            {/* Стыки несущих */}
            {plan.splices.length > 0 && (
              <g>
                {plan.splices.map((p, i) => {
                  const sx = ox + p.xMm * pxPerMm;
                  const sy = oy + p.yMm * pxPerMm;
                  return <polygon key={`sp-${i}`} points={`${sx},${sy - spliceHalf} ${sx + spliceHalf},${sy} ${sx},${sy + spliceHalf} ${sx - spliceHalf},${sy}`} fill={SPLICE_COLOR} stroke="#ffffff" strokeWidth="1.1" />;
                })}
              </g>
            )}
            {/* Подсветка плиты под курсором (в режиме светильников красная — подрезка или уже стоит светильник) */}
            {hovered && (() => {
              const bad = lightMode && (!hovered.isFull || lightKeySet.has(`${hovered.col}:${hovered.row}`));
              return (
                <rect x={ox + hovered.xMm * pxPerMm} y={oy + hovered.yMm * pxPerMm} width={hovered.wMm * pxPerMm} height={hovered.hMm * pxPerMm} fill={bad ? "rgba(220, 38, 38, 0.22)" : "rgba(255, 203, 5, 0.26)"} stroke={bad ? "#dc2626" : "#FFCB05"} strokeWidth="2.4" pointerEvents="none" />
              );
            })()}

            {/* Установленные светильники 600×600 (заменяют целые плиты, без дополнительных подвесов) */}
            {plan.lights.length > 0 && (
              <g pointerEvents="none">
                {plan.lights.map((lt) => {
                  const lx = ox + lt.xMm * pxPerMm;
                  const ly = oy + lt.yMm * pxPerMm;
                  const lw = lt.wMm * pxPerMm;
                  const lh = lt.hMm * pxPerMm;
                  const pad = Math.min(2.2, lw * 0.06);
                  const iw = Math.max(2, lw - pad * 2);
                  const ih = Math.max(2, lh - pad * 2);
                  const showInner = iw >= 14;
                  return (
                    <g key={`lt-${lt.key}`} data-testid={`plan-light-${lt.key}`}>
                      <rect x={lx + pad} y={ly + pad} width={iw} height={ih} rx={Math.min(2, iw * 0.06)} fill="#fffdf2" stroke="#eab308" strokeWidth={Math.max(1, 1.5 * densityScale)} />
                      {showInner && (
                        <>
                          <rect x={lx + pad + iw * 0.14} y={ly + pad + ih * 0.14} width={iw * 0.72} height={ih * 0.72} fill="#fef9c3" fillOpacity="0.45" stroke="#e5c749" strokeWidth="0.7" />
                          <line x1={lx + pad + iw * 0.26} y1={ly + pad + ih * 0.74} x2={lx + pad + iw * 0.74} y2={ly + pad + ih * 0.26} stroke="#d4a717" strokeWidth="0.85" strokeOpacity="0.65" />
                        </>
                      )}
                    </g>
                  );
                })}
              </g>
            )}
            {/* Евро-подвесы */}
            {plan.hangers.length > 0 && (
              <g>
                {plan.hangers.map((p, i) => (
                  <circle key={`h-${i}`} cx={ox + p.xMm * pxPerMm} cy={oy + p.yMm * pxPerMm} r={hangerR} fill="#20282b" stroke={MAIN_COLOR} strokeWidth={hangerRing} />
                ))}
              </g>
            )}
          </>
        )}
      </g>

      {/* Контур пристенного угла */}
      {isCustom ? (
        <polygon points={polyPointsAttr} fill="none" stroke="#4f5458" strokeWidth="5" strokeLinejoin="round" />
      ) : (
        <rect x={ox} y={oy} width={wPx} height={hPx} fill="none" stroke="#4f5458" strokeWidth="5" />
      )}

      {/* Размеры модулей */}
      {!isCustom && colDimLabels.length > 0 && (
        <g>
          {plan.colBreaksMm.length <= 28 &&
            plan.colBreaksMm.map((b, i) => <line key={`ct-${i}`} x1={ox + b * pxPerMm} y1={oy + hPx + 4} x2={ox + b * pxPerMm} y2={oy + hPx + 10} stroke="#b2b5b0" strokeWidth="1" />)}
          {colDimLabels.map((l, i) => (
            <text key={`cl-${i}`} x={l.x} y={oy + hPx + 22} textAnchor="middle" fontSize={l.w < 30 ? "9" : "10"} fontWeight={l.isCut ? "800" : "600"} fill={l.isCut ? "#b45309" : "#6c7173"}>
              {l.text}
            </text>
          ))}
        </g>
      )}
      {!isCustom && rowDimLabels.length > 0 && (
        <g>
          {plan.rowBreaksMm.length <= 24 &&
            plan.rowBreaksMm.map((b, i) => <line key={`rt-${i}`} x1={ox + wPx + 4} y1={oy + b * pxPerMm} x2={ox + wPx + 10} y2={oy + b * pxPerMm} stroke="#b2b5b0" strokeWidth="1" />)}
          {rowDimLabels.map((l, i) => (
            <text key={`rl-${i}`} x={ox + wPx + 13} y={l.y + 3.5} textAnchor="start" fontSize={l.h < 22 ? "9" : "10"} fontWeight={l.isCut ? "800" : "600"} fill={l.isCut ? "#b45309" : "#6c7173"}>
              {l.text}
            </text>
          ))}
        </g>
      )}

      {interactive && !plan.renderSimplified && (
        <rect
          x={ox}
          y={oy}
          width={wPx}
          height={hPx}
          fill="transparent"
          className={lightMode ? (hovered && !hovered.isFull ? "cursor-not-allowed" : "cursor-pointer") : undefined}
          onMouseMove={handleMouseMove}
          onMouseLeave={() => onHover?.(null)}
          onClick={handleRectClick}
        />
      )}
    </svg>
  );
}

/* БЛОК: Карточка «План монтажа · вид сверху» Армстронг с переключателями раскладки и полноэкранным режимом */
export default function ArmstrongPlanPreview({
  plan,
  options,
  onChangeOptions,
  input,
  compact = false,
  onToggleLight,
  onClearLights,
}: {
  plan: GrilyatoPlanLayout;
  options: GrilyatoPlanOptions;
  onChangeOptions: (next: GrilyatoPlanOptions) => void;
  input: { length: number; width: number; sparePct: number };
  compact?: boolean;
  /** Клик по целой плите в режиме светильников ставит или убирает светильник 600×600. */
  onToggleLight?: (key: string) => void;
  onClearLights?: () => void;
}) {
  const [hovered, setHovered] = useState<HoveredTile | null>(null);
  const [zoomed, setZoomed] = useState(false);
  const [lightMode, setLightMode] = useState(false);
  const downloadSvgRef = useRef<SVGSVGElement | null>(null);
  const c = plan.counts;
  const edgeNote = useMemo(() => formatEdgeNote(plan), [plan]);
  const sparePct = Math.min(50, Math.max(0, input.sparePct));
  const lightKeySet = useMemo(() => new Set(plan.lights.map((l) => l.key)), [plan.lights]);
  const canEditLights = Boolean(onToggleLight) && !plan.renderSimplified;
  const planLegend = (): PlanLegendItem[] => [
      { label: "несущая 3,7 м · шаг 1,2 м", color: MAIN_COLOR },
      { label: "поперечная 1,2 м", color: CROSS12_COLOR },
      { label: "поперечная 0,6 м", color: CROSS06_COLOR },
      { label: "стык несущей", color: SPLICE_COLOR, shape: "diamond" },
      { label: "евро подвес · шаг ≤ 1,2 м", color: "#20282b", shape: "circle" },
      { label: "пристенный угол 19×19", color: "#6b7280", shape: "square" },
      { label: "подрезка", color: "#d8a400", shape: "cut" },
      ...(plan.lights.length ? [{ label: "светильник 600×600", color: "#fffdf0", shape: "square" as const }] : []),
    ];
  const planTitle = `План монтажа · Армстронг · ${fmt1(input.length)} × ${fmt1(input.width)} м`;
  const downloadPlan = () => {
    const slug = `${fmt1(input.length)}x${fmt1(input.width)}`.replaceAll(",", "-");
    downloadAnnotatedPlan(downloadSvgRef.current, `plan-armstrong-${slug}m.jpg`, planTitle, planLegend());
  };
  const printPlan = () => printAnnotatedPlan(downloadSvgRef.current, planLegend());

  /* Кнопка «Светильники» под рядом «Несущая 3,7 м» — как на плане Грильято. */
  const lightControl: PlanLightControl | undefined = onToggleLight
    ? {
        active: lightMode && canEditLights,
        count: plan.lights.length,
        disabled: plan.renderSimplified || c.fullModules === 0,
        onToggleMode: () => setLightMode((v) => !v),
        onClear: onClearLights,
      }
    : undefined;

  useEffect(() => {
    setHovered(null);
  }, [plan.lengthMm, plan.widthMm, options.alignment, options.railDirection, options.offsetXmm, options.offsetYmm]);

  useEffect(() => {
    if (!zoomed) return;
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

  const hoverText = (() => {
    if (lightMode && canEditLights) {
      if (!hovered) return "Режим светильников: нажмите на любую цельную плиту 600×600 на плане";
      if (!hovered.isFull) return `Плита ${hovered.col + 1}×${hovered.row + 1} (${fmt.format(hovered.wMm)}×${fmt.format(hovered.hMm)} мм) — подрезка, светильник ставится только в цельную плиту 600×600`;
      return lightKeySet.has(`${hovered.col}:${hovered.row}`)
        ? `Светильник ${hovered.col + 1}×${hovered.row + 1} · нажмите, чтобы вернуть плиту`
        : `Плита ${hovered.col + 1}×${hovered.row + 1} (600×600) · нажмите, чтобы поставить светильник (−1 плита)`;
    }
    return hovered
      ? `Плита ${hovered.col + 1}×${hovered.row + 1} · ${fmt.format(hovered.wMm)} × ${fmt.format(hovered.hMm)} мм · ${hovered.isFull ? "цельная 600×600" : "подрезка из целой плиты"}`
      : "";
  })();

  const svgProps = { plan, lengthM: input.length, widthM: input.width, hovered, onHover: setHovered, interactive: true, lightMode: lightMode && canEditLights, onToggleLight };

  return (
    <>
      <div className="overflow-hidden rounded-2xl border border-line bg-white shadow-[0_2px_20px_rgba(20,25,27,0.04)] animate-scheme-in" data-testid="armstrong-plan-card">
        <div className={cn("flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-b border-line", compact ? "px-3 py-2 lg:px-4" : "px-4 py-3 lg:px-5")}>
          <div className="flex flex-wrap items-center gap-2">
            <LayoutGrid size={16} strokeWidth={2.3} className="text-graphite/55" />
            <span className={cn("font-extrabold text-graphite", compact ? "text-[13px]" : "text-[14.5px]")}>План монтажа</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={downloadPlan} title="Скачать план в формате JPEG с размерами и условными обозначениями" aria-label="Скачать план в формате JPEG" className="inline-flex h-7 items-center gap-1 rounded-lg border border-line bg-white px-2 text-[11.5px] font-bold text-graphite/70 transition-colors hover:border-graphite/45 hover:bg-smoke hover:text-graphite">
              <Download size={12} strokeWidth={2.4} /><span>Скачать JPEG</span>
            </button>
            <button type="button" onClick={printPlan} title="Печатать план на листе A4 в альбомной ориентации" aria-label="Печатать план на A4, альбомная ориентация" className="inline-flex h-7 items-center gap-1 rounded-lg border border-line bg-white px-2 text-[11.5px] font-bold text-graphite/70 transition-colors hover:border-graphite/45 hover:bg-smoke hover:text-graphite">
              <Printer size={12} strokeWidth={2.4} /><span>Печатать план</span>
            </button>
          </div>
        </div>

        <PlanOptionsBar options={options} onChange={onChangeOptions} compact={compact} lightControl={lightControl} railLabel="Т-профиль 3.7 м" showOffsetControls snapMm={50} />

        {lightMode && canEditLights ? (
          <div className="relative block w-full bg-white text-left" aria-label="Редактирование светильников 600×600 на плане монтажа">
            <div className={cn("ceiling-plan-fit mx-auto w-full", compact ? "max-h-[340px] flex items-center justify-center p-1.5" : "p-2 lg:p-3")}>
              <ArmstrongPlanSvg {...svgProps} onSvgRef={(node) => { downloadSvgRef.current = node; }} className={compact ? "max-h-[328px] w-full" : "max-h-[420px] w-full"} />
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setZoomed(true)}
            title="Открыть план монтажа на весь экран"
            aria-label="Открыть план монтажа на весь экран"
            className="group relative block w-full cursor-zoom-in bg-white text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-pro"
          >
            <div className={cn("ceiling-plan-fit mx-auto w-full", compact ? "max-h-[340px] flex items-center justify-center p-1.5" : "p-2 lg:p-3")}>
              <ArmstrongPlanSvg {...svgProps} onSvgRef={(node) => { downloadSvgRef.current = node; }} className={compact ? "max-h-[328px] w-full" : "max-h-[420px] w-full"} />
            </div>
          </button>
        )}

        {(hoverText || edgeNote) && (
          <div className={cn("flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-line bg-smoke text-[11.5px] font-semibold", compact ? "px-3 py-1.5 lg:px-4" : "px-4 py-2 lg:px-5")}>
            {hoverText && (
              <span className="flex items-center gap-1.5 text-graphite/75 tabular">
                <Scissors size={12.5} strokeWidth={2.4} className="shrink-0 text-graphite/45" />
                {hoverText}
              </span>
            )}
            {edgeNote && <span className="ml-auto text-graphite/55 tabular">{edgeNote}</span>}
          </div>
        )}

        <div className={cn("flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-line font-semibold text-graphite/65", compact ? "px-3 py-2 text-[11px] lg:px-4" : "px-4 py-2.5 text-[11.5px] lg:px-5")}>
          <Legend compact={compact} lights={plan.lights.length} />
          {sparePct > 0 && (
            <span className="ml-auto text-[11px] font-semibold text-graphite/45 tabular">
              в смете +{sparePct}%
            </span>
          )}
        </div>
      </div>

      {/* Полноэкранное окно вынесено в document.body: карточка плана стоит в закреплённом при прокрутке
          блоке, и без выноса окно оказалось бы под шапкой сайта */}
      {zoomed && createPortal(
        <div className="fixed inset-0 z-[100] flex flex-col bg-graphite/95 p-3 sm:p-6" role="dialog" aria-modal="true" aria-label="План монтажа потолка Армстронг на весь экран" onClick={() => setZoomed(false)}>
          <div className="flex items-start justify-between gap-4 text-white">
            <div>
              <div className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-pro">План монтажа · Армстронг · вид сверху</div>
              <div className="mt-1 text-[15px] font-bold tabular">
                {fmt1(input.length)} × {fmt1(input.width)} м · сетка {fmt.format(c.colsX)} × {fmt.format(c.rowsY)} · плит: {fmt.format(c.totalModules)} шт
                {c.cutModules > 0 && ` (${fmt.format(c.fullModules)} целых + ${fmt.format(c.cutModules)} подр.)`}
              </div>
            </div>
            <button type="button" onClick={() => setZoomed(false)} aria-label="Закрыть" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-white/15 text-white/80 transition-colors hover:bg-white/10 hover:text-white">
              <X size={20} strokeWidth={2.2} />
            </button>
          </div>
          <div className="mt-3 flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl bg-white" onClick={(e) => e.stopPropagation()}>
            <PlanOptionsBar options={options} onChange={onChangeOptions} compact={compact} lightControl={lightControl} railLabel="Т-профиль 3.7 м" showOffsetControls snapMm={50} />
            <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-3 sm:p-5">
              <div className="w-full max-w-[1400px]">
                <ArmstrongPlanSvg {...svgProps} />
              </div>
            </div>
            {(hoverText || edgeNote) && (
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-line bg-smoke px-4 py-2 text-[12px] font-semibold text-graphite/75 tabular">
                {hoverText && (
                  <span className="flex items-center gap-1.5">
                    <Scissors size={13} strokeWidth={2.4} className="text-graphite/45" />
                    {hoverText}
                  </span>
                )}
                {edgeNote && <span className="ml-auto text-graphite/55">{edgeNote}</span>}
              </div>
            )}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[12px] font-semibold text-white/75">
            <Legend dark lights={plan.lights.length} />
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

/* БЛОК: Компактная версия плана для печати на листе A4 (используется в SpecPrintPortal) */
export function ArmstrongPlanPrintFigure({ plan, lengthM, widthM }: { plan: GrilyatoPlanLayout; lengthM: number; widthM: number }) {
  return (
    <div className="spec-print-plan mb-3 border border-line bg-white p-2.5">
      <ArmstrongPlanSvg plan={plan} lengthM={lengthM} widthM={widthM} hovered={null} className="spec-print-plan-svg mx-auto" />
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3.5 gap-y-1 border-t border-line pt-1.5 text-[7.8pt] font-semibold text-graphite/75">
        <Legend compact lights={plan.lights.length} />
      </div>
    </div>
  );
}

/* Длины хлыстов — для подписей в легенде и подсказок */
export const ARMSTRONG_STOCK_LABELS = {
  main: `${ARMSTRONG_MAIN_STOCK_MM / 1000} м`.replace(".", ","),
  cross12: `${ARMSTRONG_CROSS12_STOCK_MM / 1000} м`.replace(".", ","),
  cross06: `${ARMSTRONG_CROSS06_STOCK_MM / 1000} м`.replace(".", ","),
};
