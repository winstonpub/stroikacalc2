/* ============================================================================
 * ФАЙЛ: src/components/PlanPreview.tsx — Интерактивный план монтажа потолка Грильято (вид сверху)
 * ЗА ЧТО ОТВЕЧАЕТ: Строит точный чертёж потолка сверху в масштабе помещения по данным buildGrilyatoPlan():
 *   раскладку целых и подрезных кассет 600×600 мм, размеры подрезки по краям, несущие направляющие
 *   2,4 / 1,2 / 0,6 м, места стыков (соединитель ПГ), точки евро-подвесов на линиях несущих 2,4 м
 *   (расстояние между ними ≤ 1,2 м) и периметральный угол PL19×24. Поддерживает переключатели раскладки
 *   («От центра» / «От левого верхнего» / «От левого нижнего» / «От правого верхнего» /
 *   «От правого нижнего»), направления несущей («Вдоль длины» / «Вдоль ширины»),
 *   наведение на любую кассету и увеличение на весь экран.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Объект plan (GrilyatoPlanLayout) и настройки из src/data/grilyato.ts
 *   и src/components/Calculator.tsx.
 * КАК ИЗМЕНИТЬ: Цвета направляющих задаются константами MAIN_COLOR, G12_COLOR, G06_COLOR, SPLICE_COLOR,
 *   а палитры заливки потолка по цвету — в словаре PLAN_STYLE ниже. Панель настроек раскладки вынесена
 *   в экспортируемый компонент PlanOptionsBar — его использует и 3D-вид (src/components/Grilyato3D.tsx).
 * ========================================================================= */

import { useEffect, useId, useMemo, useRef, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import {
  AlignCenterHorizontal,
  ArrowLeftRight,
  ArrowUpDown,
  Download,
  LayoutGrid,
  Lightbulb,
  Printer,
  Scissors,
  Trash2,
  X,
} from "lucide-react";
import {
  buildGrilyatoPlan,
  CELL_SIZES,
  countModuleRibs,
  DEFAULT_GRILYATO_PLAN_OPTIONS,
  fmt,
  fmt1,
  isGrilyatoCellFull,
  type CalcInput,
  type GrilyatoPlanLayout,
  type GrilyatoPlanOptions,
} from "../data/grilyato";
import { fmtMeters, outwardEdgeNormal, pointInPolygon } from "../data/roomPolygon";
import { cn } from "../utils/cn";
import { downloadAnnotatedPlan, printAnnotatedPlan, type PlanLegendItem } from "../utils/downloadAnnotatedPlan";

/* БЛОК: Цветовая палитра плана потолка и условных линий направляющих */
const PLAN_STYLE: Record<
  string,
  { fill: string; cell: string; mod: string; wall: string; cutTint: string; cutStroke: string; casing: string }
> = {
  black: {
    fill: "#212326",
    cell: "#3a3d42",
    mod: "#52565e",
    wall: "#0f1113",
    cutTint: "rgba(255, 203, 5, 0.11)",
    cutStroke: "rgba(255, 203, 5, 0.32)",
    casing: "rgba(0, 0, 0, 0.55)",
  },
  white: {
    fill: "#fbfbfa",
    cell: "#e3e3de",
    mod: "#c8c8c1",
    wall: "#4f5458",
    cutTint: "rgba(255, 203, 5, 0.18)",
    cutStroke: "rgba(180, 130, 0, 0.34)",
    casing: "rgba(32, 40, 43, 0.5)",
  },
  metal: {
    fill: "#d4d8dc",
    cell: "#b9bec4",
    mod: "#9ba2a9",
    wall: "#525a61",
    cutTint: "rgba(255, 203, 5, 0.17)",
    cutStroke: "rgba(140, 102, 0, 0.32)",
    casing: "rgba(32, 40, 43, 0.42)",
  },
};

const MAIN_COLOR = "#FFCB05";
const G12_COLOR = "#38BDF8";
const G06_COLOR = "#F472B6";
const SPLICE_COLOR = "#EA580C";

const VW = 760;
const VH = 416;
const PAD_TOP = 50;
const PAD_BOTTOM = 40;
const PAD_LEFT = 58;
const PAD_RIGHT = 44;

interface HoveredModule {
  col: number;
  row: number;
  xMm: number;
  yMm: number;
  wMm: number;
  hMm: number;
  isFull: boolean;
  momRibs: number;
  momLenMm: number;
  dadRibs: number;
  dadLenMm: number;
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
  return parts.length ? `подрезка: ${parts.join(", ")}` : "";
}

/* БЛОК: Панель настроек раскладки (PlanOptionsBar) — общая для плана и 3D-вида
 * ЗА ЧТО ОТВЕЧАЕТ: Переключатели раскладки решётки («От центра» — симметрично относительно
 *   несущих 2,4 м; «От левого верхнего» / «От левого нижнего» / «От правого верхнего» /
 *   «От правого нижнего» — целые модули от выбранного угла) и направление несущей 2,4 м.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЯ: Пропсы options/onChange из калькулятора.
 * КАК ИЗМЕНИТЬ: Подписи кнопок меняются в массивах ниже. */
export interface PlanLightControl {
  active: boolean;
  count: number;
  disabled?: boolean;
  onToggleMode: () => void;
  onClear?: () => void;
}

export function PlanOptionsBar({
  options,
  onChange,
  compact = false,
  lightControl,
  railLabel = "Несущая 2,4 м",
  showOffsetControls = false,
  snapMm = 50,
}: {
  options: GrilyatoPlanOptions;
  onChange: (next: GrilyatoPlanOptions) => void;
  compact?: boolean;
  lightControl?: PlanLightControl;
  /** Подпись ряда «направление несущей»: у Грильято 2,4 м, у Армстронга 3,7 м. */
  railLabel?: string;
  showOffsetControls?: boolean;
  snapMm?: number;
}) {
  const setOpt = <K extends keyof GrilyatoPlanOptions>(k: K, v: GrilyatoPlanOptions[K]) => {
    onChange({ ...options, [k]: v });
  };

  return (
    <div
      className={cn(
        "flex flex-col gap-2 border-b border-line bg-smoke/65",
        compact ? "px-3 py-2" : "px-4 py-2.5 lg:px-5",
      )}
    >
      {/* Базовая раскладка: симметрично или от выбранного угла */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-bold uppercase tracking-wider text-graphite/50">Раскладка</span>
        <div className="inline-flex rounded-xl border border-line bg-white p-1" role="group" aria-label="Базовая раскладка модулей">
          <button
            type="button"
            aria-pressed={options.alignment === "center"}
            onClick={() => onChange({ ...options, alignment: "center", offsetXmm: 0, offsetYmm: 0 })}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11.5px] font-extrabold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pro",
              options.alignment === "center" ? "bg-graphite text-white shadow-sm" : "text-graphite/65 hover:bg-smoke hover:text-graphite",
            )}
          >
            <AlignCenterHorizontal size={13} strokeWidth={2.4} className={options.alignment === "center" ? "text-pro" : "text-graphite/45"} />
            От центра
          </button>
          <button
            type="button"
            aria-pressed={options.alignment !== "center"}
            onClick={() => options.alignment === "center" && setOpt("alignment", "topLeft")}
            className={cn(
              "rounded-lg px-3 py-1.5 text-[11.5px] font-extrabold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pro",
              options.alignment !== "center" ? "bg-graphite text-white shadow-sm" : "text-graphite/65 hover:bg-smoke hover:text-graphite",
            )}
          >
            От угла
          </button>
        </div>
        {options.alignment !== "center" && (
          <select
            aria-label="Выбрать угол начала раскладки"
            value={options.alignment}
            onChange={(event) => setOpt("alignment", event.currentTarget.value as GrilyatoPlanOptions["alignment"])}
            className="h-9 rounded-lg border border-line bg-white px-2.5 text-[11.5px] font-bold text-graphite/75 outline-none transition-colors hover:border-graphite/40 focus:border-graphite/50 focus:ring-2 focus:ring-pro/50"
          >
            <option value="topLeft">Левый верхний угол</option>
            <option value="bottomLeft">Левый нижний угол</option>
            <option value="topRight">Правый верхний угол</option>
            <option value="bottomRight">Правый нижний угол</option>
          </select>
        )}
      </div>

      {showOffsetControls && (
        <div className={cn("rounded-xl border border-line/80 bg-white/80", compact ? "px-2.5 py-2" : "px-3 py-2.5")}>
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-graphite/55">Сдвиг сетки</span>
            {(options.offsetXmm !== 0 || options.offsetYmm !== 0) && (
              <button
                type="button"
                onClick={() => onChange({ ...options, offsetXmm: 0, offsetYmm: 0 })}
                className="rounded-md px-2 py-1 text-[11px] font-bold text-graphite/65 transition-colors hover:bg-smoke hover:text-graphite focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pro"
                title="Обнулить смещение сетки"
              >
                Сбросить сдвиг
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 gap-x-4 gap-y-1.5 sm:grid-cols-2">
            {([
              ["X", "По длине комнаты", options.offsetXmm, "offsetXmm"],
              ["Y", "По ширине комнаты", options.offsetYmm, "offsetYmm"],
            ] as const).map(([axis, label, value, key]) => (
              <label key={axis} className="grid grid-cols-[auto_1fr_auto] items-center gap-2 text-[11px] font-semibold text-graphite/60">
                <span className="min-w-[82px]">{label}</span>
                <input
                  type="range"
                  min={-300}
                  max={300}
                  step={Math.max(1, snapMm)}
                  value={value}
                  aria-label={`Сдвиг сетки ${label.toLowerCase()}`}
                  onChange={(event) => setOpt(key, Number(event.currentTarget.value))}
                  className="h-1.5 w-full cursor-pointer accent-[#ffcb05]"
                />
                <span className="w-12 text-right tabular text-graphite">{value > 0 ? "+" : ""}{value} мм</span>
              </label>
            ))}
          </div>
          <div className="mt-1 text-[10px] font-medium text-graphite/40">Шаг привязки {snapMm} мм · сдвиг пересчитывает подрезки и смету</div>
        </div>
      )}

      {/* Направление несущей 2,4 м */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-bold uppercase tracking-wider text-graphite/50">{railLabel}</span>
        <div className="inline-flex rounded-lg border border-line bg-white p-0.5" role="group" aria-label="Направление несущей направляющей">
          {(
            [
              { id: "length", label: "Вдоль длины", Icon: ArrowLeftRight },
              { id: "width", label: "Вдоль ширины", Icon: ArrowUpDown },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = options.railDirection === id;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={active}
                onClick={() => setOpt("railDirection", id)}
                className={cn(
                  "inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11.5px] font-extrabold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pro",
                  active ? "bg-graphite text-white shadow-sm" : "text-graphite/65 hover:bg-smoke hover:text-graphite",
                )}
              >
                <Icon size={12} strokeWidth={2.4} className={active ? "text-pro" : "text-graphite/45"} />
                {label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Кнопка «Светильники» — прямо под кнопками «Вдоль длины» и «Вдоль ширины» */}
      {lightControl && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={lightControl.active}
            disabled={lightControl.disabled}
            onClick={lightControl.onToggleMode}
            data-testid="grilyato-lights-toggle"
            title="Заменять целые блоки 600×600 на светильники 600×600 кликом по плану"
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg border px-3 py-1 text-[11.5px] font-extrabold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pro disabled:cursor-not-allowed disabled:opacity-45",
              lightControl.active
                ? "border-graphite bg-graphite text-white shadow-sm ring-2 ring-pro/60"
                : "border-line bg-white text-graphite/75 hover:border-graphite/45 hover:text-graphite",
            )}
          >
            <Lightbulb
              size={13}
              strokeWidth={2.4}
              className={lightControl.active ? "text-pro" : "text-graphite/45"}
            />
            Светильники
            {lightControl.count > 0 && (
              <span
                className={cn(
                  "rounded px-1.5 py-px text-[10.5px] font-black tabular",
                  lightControl.active ? "bg-pro text-graphite" : "bg-smoke text-graphite",
                )}
              >
                {fmt.format(lightControl.count)}
              </span>
            )}
          </button>

          {lightControl.count > 0 && lightControl.onClear && (
            <button
              type="button"
              onClick={lightControl.onClear}
              title="Убрать все светильники с плана"
              className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2 py-1 text-[11px] font-bold text-graphite/60 transition-colors hover:border-red-300 hover:bg-red-50 hover:text-red-600"
            >
              <Trash2 size={11.5} strokeWidth={2.3} />
              Убрать все
            </button>
          )}

          {lightControl.active && (
            <span className="text-[11px] font-semibold text-graphite/55">
              нажимайте на целые ячейки 60×60 на плане
            </span>
          )}
        </div>
      )}
    </div>
  );
}

/* БЛОК: Легенда условных обозначений по плану (Legend) — только обозначения, без количеств */
function Legend({
  plan,
  dark = false,
  compact = false,
}: {
  plan: GrilyatoPlanLayout;
  dark?: boolean;
  compact?: boolean;
}) {
  const railLabel = `несущая 2,4 м (шаг ${fmt1(plan.railStepM).replace(".", ",")} м)`;

  return (
    <>
      <span className="inline-flex items-center gap-1.5">
        <span className={cn("w-3.5 h-[3.5px] rounded-full shrink-0", !dark && "ring-1 ring-graphite/25")} style={{ background: MAIN_COLOR }} />
        <span>{railLabel}</span>
      </span>

      {plan.is100 && (
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-[3px] rounded-full shrink-0" style={{ background: G12_COLOR }} />
          <span>несущая 1,2 м</span>
        </span>
      )}

      <span className="inline-flex items-center gap-1.5">
        <span className="w-3 h-[3px] rounded-full shrink-0" style={{ background: G06_COLOR }} />
        <span>несущая 0,6 м</span>
      </span>

      <span className="inline-flex items-center gap-1.5">
        <span
          className="w-2.5 h-2.5 rotate-45 rounded-[1px] shrink-0 border border-white/90"
          style={{ background: SPLICE_COLOR }}
        />
        <span>соединитель</span>
      </span>

      <span className="inline-flex items-center gap-1.5">
        <span className="w-2 h-2 rounded-full bg-graphite ring-2 ring-pro shrink-0" />
        <span>{compact ? "подвес ≤ 1,2 м" : "евро подвес (шаг ≤ 1,2 м)"}</span>
      </span>

      <span className="inline-flex items-center gap-1.5">
        <span className={cn("w-2.5 h-2.5 border-2 shrink-0", dark ? "border-white/60" : "border-graphite/60")} />
        <span>угол PL19×24</span>
      </span>

      <span className="inline-flex items-center gap-1.5">
        <span
          className="w-3 h-2.5 rounded-[2px] border border-amber-500/60 shrink-0"
          style={{
            backgroundImage:
              "repeating-linear-gradient(135deg, rgba(255,203,5,0.45) 0 2px, transparent 2px 4px)",
          }}
        />
        <span>подрезка</span>
      </span>

      {plan.lights.length > 0 && (
        <span className="inline-flex items-center gap-1.5">
          <span
            className="w-3 h-2.5 rounded-[2px] border shrink-0"
            style={{ background: "#fffdf0", borderColor: "#eab308" }}
          />
          <span>светильник 600×600</span>
        </span>
      )}
    </>
  );
}

/* БЛОК: Чертёж плана монтажа SVG (PlanSvg) — используется в карточке, полноэкранном окне и при печати */
function PlanSvg({
  plan,
  colorId,
  lengthM,
  widthM,
  lockedEdges,
  interactive = false,
  lightMode = false,
  onToggleLight,
  hovered,
  onHover,
  onSvgRef,
  className,
}: {
  plan: GrilyatoPlanLayout;
  colorId: string;
  lengthM: number;
  widthM: number;
  lockedEdges?: readonly boolean[];
  interactive?: boolean;
  lightMode?: boolean;
  onToggleLight?: (key: string) => void;
  hovered?: HoveredModule | null;
  onHover?: (mod: HoveredModule | null) => void;
  onSvgRef?: (node: SVGSVGElement | null) => void;
  className?: string;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const st = PLAN_STYLE[colorId] ?? PLAN_STYLE.black;

  const isCustom = Boolean(plan.isCustom && plan.polygonMm && plan.polygonMm.length >= 3);
  const displayL = isCustom ? plan.lengthMm / 1000 : lengthM;
  const displayW = isCustom ? plan.widthMm / 1000 : widthM;
  const polyM = useMemo(
    () => (isCustom && plan.polygonMm ? plan.polygonMm.map((p) => ({ x: p.xMm / 1000, y: p.yMm / 1000 })) : null),
    [isCustom, plan.polygonMm],
  );
  const lightKeySet = useMemo(() => new Set(plan.lights.map((l) => l.key)), [plan.lights]);

  const availW = VW - PAD_LEFT - PAD_RIGHT;
  const availH = VH - PAD_TOP - PAD_BOTTOM;
  const pxPerMm = Math.min(availW / Math.max(plan.lengthMm, 1), availH / Math.max(plan.widthMm, 1));
  const wPx = plan.lengthMm * pxPerMm;
  const hPx = plan.widthMm * pxPerMm;
  const ox = PAD_LEFT + (availW - wPx) / 2;
  const oy = PAD_TOP + (availH - hPx) / 2;

  const polyPointsAttr = useMemo(() => {
    if (!isCustom || !plan.polygonMm) return "";
    return plan.polygonMm
      .map((p) => `${(ox + p.xMm * pxPerMm).toFixed(1)},${(oy + p.yMm * pxPerMm).toFixed(1)}`)
      .join(" ");
  }, [isCustom, plan.polygonMm, ox, oy, pxPerMm]);

  const polyShadowAttr = useMemo(() => {
    if (!isCustom || !plan.polygonMm) return "";
    return plan.polygonMm
      .map((p) => `${(ox + p.xMm * pxPerMm + 4).toFixed(1)},${(oy + p.yMm * pxPerMm + 6).toFixed(1)}`)
      .join(" ");
  }, [isCustom, plan.polygonMm, ox, oy, pxPerMm]);

  const customWallLabels = useMemo(() => {
    if (!polyM || !plan.polygonMm || !plan.wallLengthsM) return [];
    const n = plan.polygonMm.length;
    return plan.polygonMm.map((a, i) => {
      const b = plan.polygonMm![(i + 1) % n];
      const nrm = outwardEdgeNormal(polyM, i);
      const ax = ox + a.xMm * pxPerMm;
      const ay = oy + a.yMm * pxPerMm;
      const bx = ox + b.xMm * pxPerMm;
      const by = oy + b.yMm * pxPerMm;
      const lenPx = Math.hypot(bx - ax, by - ay);
      const mx = (ax + bx) / 2 + nrm.x * 16;
      const my = (ay + by) / 2 + nrm.y * 16;
      const text = `${fmtMeters(plan.wallLengthsM![i])} м`;
      return {
        idx: i,
        x: Math.max(24, Math.min(VW - 24, mx)),
        y: Math.max(14, Math.min(VH - 12, my)),
        lenPx,
        text,
        locked: Boolean(lockedEdges?.[i]),
      };
    });
  }, [polyM, plan.polygonMm, plan.wallLengthsM, ox, oy, pxPerMm, lockedEdges]);

  const cellPx = plan.cellMm * pxPerMm;
  const showCells = cellPx >= 3.2;
  const cellOriginX = ox + plan.axisX.leftEdgeMm * pxPerMm;
  const cellOriginY = oy + plan.axisY.leftEdgeMm * pxPerMm;

  const maxMods = Math.max(plan.counts.colsX, plan.counts.rowsY);
  const densityScale = maxMods > 40 ? 0.55 : maxMods > 22 ? 0.72 : maxMods > 12 ? 0.88 : 1;
  const mainStroke = 2.6 * densityScale;
  const g12Stroke = 1.9 * densityScale;
  const g06Stroke = 1.65 * densityScale;
  const hangerR = Math.max(1.8, 3.2 * densityScale);
  const hangerRing = Math.max(1, 1.7 * densityScale);
  const spliceHalf = Math.max(2.6, 4.1 * densityScale);

  const uid = useId().replace(/:/g, "");
  const idCells = `${uid}-cells`;
  const idCutHatch = `${uid}-cut`;
  const idClip = `${uid}-clip`;
  const idSimpleMod = `${uid}-smod`;

  const horizontal = plan.options.railDirection === "length";

  const getCellAtPointer = (e: MouseEvent<SVGRectElement>): { col: number; row: number; isFull: boolean } | null => {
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
    if (polyM && !pointInPolygon(xMm / 1000, yMm / 1000, polyM)) return null;
    const col = findSpanIndex(plan.colBreaksMm, xMm);
    const row = findSpanIndex(plan.rowBreaksMm, yMm);
    if (col < 0 || row < 0) return null;
    return { col, row, isFull: isGrilyatoCellFull(plan, col, row) };
  };

  const handleMouseMove = (e: MouseEvent<SVGRectElement>) => {
    if (!interactive || !onHover) return;
    const hit = getCellAtPointer(e);
    if (!hit) {
      onHover(null);
      return;
    }
    const { col, row, isFull } = hit;
    if (hovered && hovered.col === col && hovered.row === row) return;
    const cxMm = plan.colBreaksMm[col];
    const cyMm = plan.rowBreaksMm[row];
    const wMm = plan.colSpansMm[col];
    const hMm = plan.rowSpansMm[row];
    const alongMm = horizontal ? wMm : hMm;
    const acrossMm = horizontal ? hMm : wMm;
    onHover({
      col,
      row,
      xMm: cxMm,
      yMm: cyMm,
      wMm,
      hMm,
      isFull,
      momRibs: countModuleRibs(acrossMm, plan.cellMm),
      momLenMm: alongMm,
      dadRibs: countModuleRibs(alongMm, plan.cellMm),
      dadLenMm: acrossMm,
    });
  };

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

  const modPx = Math.max(4, 600 * pxPerMm);
  const simpleRailPx = Math.max(6, plan.railStepM * 1000 * pxPerMm);

  return (
    <svg
      ref={(node) => {
        svgRef.current = node;
        onSvgRef?.(node);
      }}
      viewBox={`0 0 ${VW} ${VH}`}
      className={cn("w-full h-auto block select-none", className)}
      role="img"
      aria-label={`План монтажа потолка ${fmt1(lengthM)} × ${fmt1(widthM)} м, сетка ${plan.counts.colsX} × ${plan.counts.rowsY} модулей`}
    >
      <defs>
        <clipPath id={idClip}>
          {isCustom ? (
            <polygon points={polyPointsAttr} />
          ) : (
            <rect x={ox} y={oy} width={wPx} height={hPx} />
          )}
        </clipPath>
        {showCells && (
          <pattern
            id={idCells}
            x={cellOriginX}
            y={cellOriginY}
            width={cellPx}
            height={cellPx}
            patternUnits="userSpaceOnUse"
          >
            <path d={`M ${cellPx} 0 H 0 V ${cellPx}`} fill="none" stroke={st.cell} strokeWidth="0.8" />
          </pattern>
        )}
        <pattern id={idCutHatch} width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="8" height="8" fill={st.cutTint} />
          <line x1="0" y1="0" x2="0" y2="8" stroke={st.cutStroke} strokeWidth="1.4" />
        </pattern>
        {plan.renderSimplified && (
          <pattern id={idSimpleMod} width={modPx} height={modPx} patternUnits="userSpaceOnUse" x={ox} y={oy}>
            <path d={`M ${modPx} 0 H 0 V ${modPx}`} fill="none" stroke={st.mod} strokeWidth="0.7" />
          </pattern>
        )}
      </defs>

      {/* Внешние размерные линии (Длина сверху, Ширина слева) */}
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
          <text
            x={ox - 31}
            y={oy + hPx / 2}
            textAnchor="middle"
            fontSize="14"
            fontWeight="800"
            fill="#20282b"
            transform={`rotate(-90 ${ox - 31} ${oy + hPx / 2})`}
          >
            {fmt1(displayW)} м
          </text>
        </>
      )}

      {/* Тень и фон помещения */}
      {isCustom ? (
        <>
          <polygon points={polyShadowAttr} fill="rgba(20,25,27,0.10)" />
          <polygon points={polyPointsAttr} fill={st.fill} />
        </>
      ) : (
        <>
          <rect x={ox + 4} y={oy + 6} width={wPx} height={hPx} fill="rgba(20,25,27,0.10)" />
          <rect x={ox} y={oy} width={wPx} height={hPx} fill={st.fill} />
        </>
      )}

      <g clipPath={`url(#${idClip})`}>
        {/* Мелкая сетка ячеек Грильято */}
        {showCells && <rect x={ox} y={oy} width={wPx} height={hPx} fill={`url(#${idCells})`} />}

        {/* Подсветка подрезных ячеек / полос */}
        {isCustom && plan.cutCellsMm
          ? plan.cutCellsMm.map((c, i) => (
              <rect
                key={`cc-${i}`}
                x={ox + c.xMm * pxPerMm}
                y={oy + c.yMm * pxPerMm}
                width={c.wMm * pxPerMm}
                height={c.hMm * pxPerMm}
                fill={`url(#${idCutHatch})`}
              />
            ))
          : cutBands.map((b, i) => (
              <rect key={`cut-${i}`} x={b.x} y={b.y} width={b.w} height={b.h} fill={`url(#${idCutHatch})`} />
            ))}

        {/* Упрощённый предпросмотр для сверхкрупных залов (> 80 модулей по стороне) */}
        {plan.renderSimplified ? (
          <>
            <rect x={ox} y={oy} width={wPx} height={hPx} fill={`url(#${idSimpleMod})`} />
            {Array.from({
              length: Math.min(48, Math.floor((horizontal ? hPx : wPx) / simpleRailPx)),
            }).map((_, i) => {
              const offset = (i + 1) * simpleRailPx;
              return horizontal ? (
                <line
                  key={`sr-${i}`}
                  x1={ox}
                  y1={oy + offset}
                  x2={ox + wPx}
                  y2={oy + offset}
                  stroke={MAIN_COLOR}
                  strokeWidth="1.1"
                  opacity="0.85"
                />
              ) : (
                <line
                  key={`sr-${i}`}
                  x1={ox + offset}
                  y1={oy}
                  x2={ox + offset}
                  y2={oy + hPx}
                  stroke={MAIN_COLOR}
                  strokeWidth="1.1"
                  opacity="0.85"
                />
              );
            })}
            <rect x={ox + wPx / 2 - 150} y={oy + hPx / 2 - 22} width="300" height="44" rx="10" fill="rgba(32,40,43,0.88)" />
            <text x={ox + wPx / 2} y={oy + hPx / 2 - 3} textAnchor="middle" fontSize="12" fontWeight="800" fill="#FFCB05">
              {fmt.format(plan.counts.colsX)} × {fmt.format(plan.counts.rowsY)} модулей (упрощённый вид)
            </text>
            <text x={ox + wPx / 2} y={oy + hPx / 2 + 13} textAnchor="middle" fontSize="10.5" fontWeight="600" fill="#ffffff">
              Спецификация рассчитана точно по полной схеме
            </text>
          </>
        ) : (
          <>
            {/* Тонкие направляющие 0,6 м */}
            <g stroke={G06_COLOR} strokeWidth={g06Stroke} strokeLinecap="butt">
              {plan.g06Segments.map((s, i) => (
                <line
                  key={`g06-${i}`}
                  x1={ox + s.x1Mm * pxPerMm}
                  y1={oy + s.y1Mm * pxPerMm}
                  x2={ox + s.x2Mm * pxPerMm}
                  y2={oy + s.y2Mm * pxPerMm}
                />
              ))}
            </g>

            {/* Поперечные направляющие 1,2 м (только для 100×100) */}
            {plan.is100 && (
              <g stroke={G12_COLOR} strokeWidth={g12Stroke} strokeLinecap="butt">
                {plan.g12Segments.map((s, i) => (
                  <line
                    key={`g12-${i}`}
                    x1={ox + s.x1Mm * pxPerMm}
                    y1={oy + s.y1Mm * pxPerMm}
                    x2={ox + s.x2Mm * pxPerMm}
                    y2={oy + s.y2Mm * pxPerMm}
                  />
                ))}
              </g>
            )}

            {/* Несущие направляющие 2,4 м (с контрастной подложкой для читаемости на белом потолке) */}
            <g stroke={st.casing} strokeWidth={mainStroke + 1.4} strokeLinecap="butt">
              {plan.g24Segments.map((s, i) => (
                <line
                  key={`g24c-${i}`}
                  x1={ox + s.x1Mm * pxPerMm}
                  y1={oy + s.y1Mm * pxPerMm}
                  x2={ox + s.x2Mm * pxPerMm}
                  y2={oy + s.y2Mm * pxPerMm}
                />
              ))}
            </g>
            <g stroke={MAIN_COLOR} strokeWidth={mainStroke} strokeLinecap="butt">
              {plan.g24Segments.map((s, i) => (
                <line
                  key={`g24-${i}`}
                  x1={ox + s.x1Mm * pxPerMm}
                  y1={oy + s.y1Mm * pxPerMm}
                  x2={ox + s.x2Mm * pxPerMm}
                  y2={oy + s.y2Mm * pxPerMm}
                />
              ))}
            </g>

            {/* Точки стыков несущих 2,4 м (соединитель ПГ) */}
            {plan.splices.length > 0 && (
              <g>
                {plan.splices.map((p, i) => {
                  const sx = ox + p.xMm * pxPerMm;
                  const sy = oy + p.yMm * pxPerMm;
                  return (
                    <polygon
                      key={`sp-${i}`}
                      points={`${sx},${sy - spliceHalf} ${sx + spliceHalf},${sy} ${sx},${sy + spliceHalf} ${sx - spliceHalf},${sy}`}
                      fill={SPLICE_COLOR}
                      stroke="#ffffff"
                      strokeWidth="1.1"
                    />
                  );
                })}
              </g>
            )}

            {/* Установленные светильники 600×600 (заменяют целые кассеты, +4 угловых подвеса каждый) */}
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
                  const hOff = Math.max(3, lw * 0.14);
                  const lhR = Math.max(1.3, hangerR * 0.72);
                  return (
                    <g key={`lt-${lt.key}`} data-testid={`plan-light-${lt.key}`}>
                      <rect
                        x={lx + pad}
                        y={ly + pad}
                        width={iw}
                        height={ih}
                        rx={Math.min(2, iw * 0.06)}
                        fill="#fffdf2"
                        stroke="#eab308"
                        strokeWidth={Math.max(1, 1.5 * densityScale)}
                      />
                      {showInner && (
                        <>
                          <rect
                            x={lx + pad + iw * 0.14}
                            y={ly + pad + ih * 0.14}
                            width={iw * 0.72}
                            height={ih * 0.72}
                            fill="#fef9c3"
                            fillOpacity="0.45"
                            stroke="#e5c749"
                            strokeWidth="0.7"
                          />
                          <line
                            x1={lx + pad + iw * 0.26}
                            y1={ly + pad + ih * 0.74}
                            x2={lx + pad + iw * 0.74}
                            y2={ly + pad + ih * 0.26}
                            stroke="#d4a717"
                            strokeWidth="0.85"
                            strokeOpacity="0.65"
                          />
                        </>
                      )}
                      {/* 4 угловых подвеса светильника */}
                      {lw >= 16 &&
                        (
                          [
                            [lx + hOff, ly + hOff],
                            [lx + lw - hOff, ly + hOff],
                            [lx + lw - hOff, ly + lh - hOff],
                            [lx + hOff, ly + lh - hOff],
                          ] as const
                        ).map(([cx, cy], ci) => (
                          <circle
                            key={ci}
                            cx={cx}
                            cy={cy}
                            r={lhR}
                            fill="#20282b"
                            stroke={MAIN_COLOR}
                            strokeWidth={Math.max(0.75, hangerRing * 0.75)}
                          />
                        ))}
                    </g>
                  );
                })}
              </g>
            )}

            {/* Подсветка кассеты под курсором */}
            {hovered && (() => {
              const hk = `${hovered.col}:${hovered.row}`;
              const isLight = lightKeySet.has(hk);
              const fill = lightMode
                ? !hovered.isFull
                  ? "rgba(220, 38, 38, 0.22)"
                  : isLight
                    ? "rgba(239, 68, 68, 0.26)"
                    : "rgba(255, 232, 112, 0.52)"
                : "rgba(255, 203, 5, 0.24)";
              const stroke = lightMode
                ? !hovered.isFull || isLight
                  ? "#dc2626"
                  : "#eab308"
                : "#FFCB05";
              return (
                <rect
                  x={ox + hovered.xMm * pxPerMm}
                  y={oy + hovered.yMm * pxPerMm}
                  width={hovered.wMm * pxPerMm}
                  height={hovered.hMm * pxPerMm}
                  fill={fill}
                  stroke={stroke}
                  strokeWidth="2.4"
                  pointerEvents="none"
                />
              );
            })()}

            {/* Точки евро-подвесов на линиях несущих 2,4 м */}
            {plan.hangers.length > 0 && (
              <g>
                {plan.hangers.map((p, i) => (
                  <circle
                    key={`h-${i}`}
                    cx={ox + p.xMm * pxPerMm}
                    cy={oy + p.yMm * pxPerMm}
                    r={hangerR}
                    fill="#20282b"
                    stroke={MAIN_COLOR}
                    strokeWidth={hangerRing}
                  />
                ))}
              </g>
            )}
          </>
        )}
      </g>

      {/* Контур пристенного угла PL19×24 */}
      {isCustom ? (
        <polygon points={polyPointsAttr} fill="none" stroke={st.wall} strokeWidth="5" strokeLinejoin="round" />
      ) : (
        <rect x={ox} y={oy} width={wPx} height={hPx} fill="none" stroke={st.wall} strokeWidth="5" />
      )}

      {/* Длины стен произвольного контура */}
      {isCustom && customWallLabels.length > 0 && (
        <g className="pointer-events-none">
          {customWallLabels.map((lb) => {
            if (lb.lenPx < 18 && customWallLabels.length > 10) return null;
            const boxW = Math.max(38, lb.text.length * 6.4 + 10);
            return (
              <g key={`wl-${lb.idx}`} transform={`translate(${lb.x.toFixed(1)}, ${lb.y.toFixed(1)})`}>
                <rect
                  x={-boxW / 2}
                  y={-9}
                  width={boxW}
                  height={18}
                  rx={5}
                  fill={lb.locked ? "#fffbeb" : "rgba(255,255,255,0.94)"}
                  stroke={lb.locked ? "#d97706" : "#d6d5d1"}
                  strokeWidth="1"
                />
                <text
                  x={0}
                  y={3.2}
                  textAnchor="middle"
                  fontSize="10"
                  fontWeight="800"
                  fill={lb.locked ? "#92400e" : "#20282b"}
                >
                  {lb.text}
                </text>
              </g>
            );
          })}
        </g>
      )}

      {/* Нижние засечки и размеры модулей (в мм) — для прямоугольного помещения */}
      {!isCustom && colDimLabels.length > 0 && (
        <g>
          {plan.colBreaksMm.length <= 28 &&
            plan.colBreaksMm.map((b, i) => {
              const bx = ox + b * pxPerMm;
              return <line key={`ct-${i}`} x1={bx} y1={oy + hPx + 4} x2={bx} y2={oy + hPx + 10} stroke="#b2b5b0" strokeWidth="1" />;
            })}
          {colDimLabels.map((l, i) => (
            <text
              key={`cl-${i}`}
              x={l.x}
              y={oy + hPx + 22}
              textAnchor="middle"
              fontSize={l.w < 30 ? "9" : "10"}
              fontWeight={l.isCut ? "800" : "600"}
              fill={l.isCut ? "#b45309" : "#6c7173"}
            >
              {l.text}
            </text>
          ))}
        </g>
      )}

      {/* Правые засечки и размеры рядов (в мм) — для прямоугольного помещения */}
      {!isCustom && rowDimLabels.length > 0 && (
        <g>
          {plan.rowBreaksMm.length <= 24 &&
            plan.rowBreaksMm.map((b, i) => {
              const by = oy + b * pxPerMm;
              return <line key={`rt-${i}`} x1={ox + wPx + 4} y1={by} x2={ox + wPx + 10} y2={by} stroke="#b2b5b0" strokeWidth="1" />;
            })}
          {rowDimLabels.map((l, i) => (
            <text
              key={`rl-${i}`}
              x={ox + wPx + 13}
              y={l.y + 3.5}
              textAnchor="start"
              fontSize={l.h < 22 ? "9" : "10"}
              fontWeight={l.isCut ? "800" : "600"}
              fill={l.isCut ? "#b45309" : "#6c7173"}
            >
              {l.text}
            </text>
          ))}
        </g>
      )}

      {/* Невидимая область отслеживания курсора и клика по ячейке (O(1) DOM-узлов для любого размера зала) */}
      {interactive && !plan.renderSimplified && (
        <rect
          x={ox}
          y={oy}
          width={wPx}
          height={hPx}
          fill="transparent"
          className={
            lightMode
              ? hovered && !hovered.isFull
                ? "cursor-not-allowed"
                : "cursor-pointer"
              : undefined
          }
          onMouseMove={handleMouseMove}
          onMouseLeave={() => onHover?.(null)}
          onClick={handleRectClick}
        />
      )}
    </svg>
  );
}

/* БЛОК: Компактная версия плана монтажа для печати на одном листе A4 (SpecPrintPortal) */
export function PlanPrintFigure({
  input,
  plan,
  lockedEdges,
}: {
  input: CalcInput;
  plan: GrilyatoPlanLayout;
  lockedEdges?: readonly boolean[];
}) {
  return (
    <div className="spec-print-plan mb-3 border border-line bg-white p-2.5">
      <PlanSvg
        plan={plan}
        colorId={input.colorId}
        lengthM={input.length}
        widthM={input.width}
        lockedEdges={lockedEdges}
        className="spec-print-plan-svg mx-auto"
      />
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3.5 gap-y-1 border-t border-line pt-1.5 text-[7.8pt] font-semibold text-graphite/75">
        <Legend plan={plan} compact />
      </div>
    </div>
  );
}

/* БЛОК: Карточка «План монтажа · вид сверху» с переключателями раскладки и полноэкранным режимом */
export default function PlanPreview({
  input,
  blocks,
  plan: providedPlan,
  options,
  onChangeOptions,
  onToggleLight,
  onClearLights,
  lockedEdges,
  compact = false,
}: {
  input: CalcInput;
  blocks?: number;
  railStep?: number;
  plan?: GrilyatoPlanLayout;
  options?: GrilyatoPlanOptions;
  onChangeOptions?: (next: GrilyatoPlanOptions) => void;
  onToggleLight?: (key: string) => void;
  onClearLights?: () => void;
  lockedEdges?: readonly boolean[];
  compact?: boolean;
}) {
  const activeOptions = options ?? providedPlan?.options ?? DEFAULT_GRILYATO_PLAN_OPTIONS;
  const plan = useMemo(
    () => providedPlan ?? buildGrilyatoPlan(input, activeOptions),
    [providedPlan, input, activeOptions],
  );

  const [hovered, setHovered] = useState<HoveredModule | null>(null);
  const [zoomed, setZoomed] = useState(false);
  const [lightMode, setLightMode] = useState(false);
  const downloadSvgRef = useRef<SVGSVGElement | null>(null);

  const lightKeySet = useMemo(() => new Set(plan.lights.map((l) => l.key)), [plan.lights]);
  const momFactor = useMemo(
    () => (CELL_SIZES.find((cs) => cs.mm === plan.cellMm) ?? CELL_SIZES[2]).momFactor,
    [plan.cellMm],
  );

  // Сбрасываем наведённую кассету при изменении размеров или опций
  useEffect(() => {
    setHovered(null);
  }, [plan.lengthMm, plan.widthMm, plan.cellMm, activeOptions.alignment, activeOptions.railDirection, activeOptions.offsetXmm, activeOptions.offsetYmm]);

  useEffect(() => {
    if (plan.renderSimplified && lightMode) setLightMode(false);
  }, [plan.renderSimplified, lightMode]);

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

  const c = plan.counts;
  const edgeNote = useMemo(() => formatEdgeNote(plan), [plan]);
  const sparePct = Math.min(50, Math.max(0, input.sparePct));
  const totalBlocksLabel = blocks ?? c.totalModules;
  const canEditLights = Boolean(onToggleLight) && !plan.renderSimplified;
  const planLegend = (): PlanLegendItem[] => {
    const railStep = fmt1(plan.railStepM).replace(".", ",");
    return [
      { label: `несущая 2,4 м · шаг ${railStep} м`, color: MAIN_COLOR },
      ...(plan.is100 ? [{ label: "несущая 1,2 м", color: G12_COLOR }] : []),
      { label: "несущая 0,6 м", color: G06_COLOR },
      { label: "соединитель", color: SPLICE_COLOR, shape: "diamond" },
      { label: "евро подвес · шаг ≤ 1,2 м", color: "#20282b", shape: "circle" },
      { label: "пристенный угол PL19×24", color: "#6b7280", shape: "square" },
      { label: "подрезка", color: "#d8a400", shape: "cut" },
      ...(plan.lights.length ? [{ label: "светильник 600×600", color: "#fffdf0", shape: "square" as const }] : []),
    ];
  };
  const planTitle = `План монтажа · Грильято · ${fmt1(plan.lengthMm / 1000)} × ${fmt1(plan.widthMm / 1000)} м`;
  const downloadPlan = () => {
    const length = plan.lengthMm / 1000;
    const width = plan.widthMm / 1000;
    const slug = `${fmt1(length)}x${fmt1(width)}`.replaceAll(",", "-");
    downloadAnnotatedPlan(downloadSvgRef.current, `plan-grilyato-${slug}m.jpg`, planTitle, planLegend());
  };
  const printPlan = () => printAnnotatedPlan(downloadSvgRef.current, planLegend());

  const hoverBarText = (() => {
    if (plan.renderSimplified) {
      return "Упрощённый вид для большого помещения · расчёт выполнен точно";
    }
    if (hovered) {
      const hk = `${hovered.col}:${hovered.row}`;
      const isLight = lightKeySet.has(hk);
      if (lightMode && canEditLights) {
        if (!hovered.isFull) {
          return `Ячейка ${hovered.col + 1}×${hovered.row + 1} (${fmt.format(hovered.wMm)}×${fmt.format(hovered.hMm)} мм) — подрезка, светильник ставится только в целый блок 600×600`;
        }
        return isLight
          ? `Светильник ${hovered.col + 1}×${hovered.row + 1} · нажмите, чтобы вернуть ячейку Грильято`
          : `Блок ${hovered.col + 1}×${hovered.row + 1} (600×600) · нажмите, чтобы поставить светильник (+4 подвеса, −${momFactor} «мам»/«пап»)`;
      }
      if (isLight) {
        return `Светильник 600×600 (${hovered.col + 1}×${hovered.row + 1}) · +4 подвеса, без «мам» и «пап»`;
      }
      return `Кассета ${hovered.col + 1}×${hovered.row + 1} · ${fmt.format(hovered.wMm)} × ${fmt.format(hovered.hMm)} мм · ${
        hovered.isFull ? "целая" : "подрезка"
      } · профилей в кассете: ${hovered.momRibs + hovered.dadRibs}`;
    }
    if (lightMode && canEditLights) {
      return "Режим светильников: нажмите на любой целый блок 600×600 на плане";
    }
    return "";
  })();

  const lightControl: PlanLightControl | undefined = onToggleLight
    ? {
        active: lightMode && canEditLights,
        count: plan.lights.length,
        disabled: plan.renderSimplified || c.fullModules === 0,
        onToggleMode: () => setLightMode((v) => !v),
        onClear: onClearLights,
      }
    : undefined;

  const optionsBar = onChangeOptions ? (
    <PlanOptionsBar
      options={activeOptions}
      onChange={onChangeOptions}
      compact={compact}
      lightControl={lightControl}
      showOffsetControls
      snapMm={plan.cellMm}
    />
  ) : null;

  return (
    <>
      <div
        className="overflow-hidden rounded-2xl border border-line bg-white shadow-[0_2px_20px_rgba(20,25,27,0.04)] animate-scheme-in"
        data-testid="grilyato-plan-card"
      >
        {/* Шапка карточки плана монтажа */}
        <div
          className={cn(
            "flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-b border-line",
            compact ? "px-3 py-2 lg:px-4" : "px-4 py-3 lg:px-5",
          )}
        >
          <div className="flex flex-wrap items-center gap-2">
            <LayoutGrid size={16} strokeWidth={2.3} className="text-graphite/55" />
            <span className={cn("font-extrabold text-graphite", compact ? "text-[13px]" : "text-[14.5px]")}>
              План монтажа
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={downloadPlan}
              title="Скачать план в формате JPEG с размерами и условными обозначениями"
              aria-label="Скачать план в формате JPEG"
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-line bg-white px-2 text-[11.5px] font-bold text-graphite/70 transition-colors hover:border-graphite/45 hover:bg-smoke hover:text-graphite"
            >
              <Download size={12} strokeWidth={2.4} />
              <span>Скачать JPEG</span>
            </button>
            <button
              type="button"
              onClick={printPlan}
              title="Печатать план на листе A4 в альбомной ориентации"
              aria-label="Печатать план на A4, альбомная ориентация"
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-line bg-white px-2 text-[11.5px] font-bold text-graphite/70 transition-colors hover:border-graphite/45 hover:bg-smoke hover:text-graphite"
            >
              <Printer size={12} strokeWidth={2.4} />
              <span>Печатать план</span>
            </button>
          </div>
        </div>

        {/* Панель настроек раскладки */}
        {optionsBar}

        {/* Интерактивный SVG-чертёж */}
        {lightMode && canEditLights ? (
          <div
            className="relative block w-full bg-white text-left"
            aria-label="Редактирование светильников 600×600 на плане монтажа"
          >
            <div className={cn("ceiling-plan-fit mx-auto w-full", compact ? "max-h-[340px] flex items-center justify-center p-1.5" : "p-2 lg:p-3")}>
              <PlanSvg
                plan={plan}
                colorId={input.colorId}
                lengthM={input.length}
                widthM={input.width}
                lockedEdges={lockedEdges}
                interactive
                lightMode
                onToggleLight={onToggleLight}
                hovered={hovered}
                onHover={setHovered}
                onSvgRef={(node) => { downloadSvgRef.current = node; }}
                className={compact ? "max-h-[328px] w-full" : "max-h-[420px] w-full"}
              />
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
              <PlanSvg
                plan={plan}
                colorId={input.colorId}
                lengthM={input.length}
                widthM={input.width}
                lockedEdges={lockedEdges}
                interactive
                hovered={hovered}
                onHover={setHovered}
                onSvgRef={(node) => { downloadSvgRef.current = node; }}
                className={compact ? "max-h-[328px] w-full" : "max-h-[420px] w-full"}
              />
            </div>
          </button>
        )}

        {/* Строка состояния при наведении / инфо о подрезке (показывается только при наличии текста) */}
        {(hoverBarText || edgeNote) && (
          <div
            className={cn(
              "flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-line bg-smoke text-[11.5px] font-semibold",
              compact ? "px-3 py-1.5 lg:px-4" : "px-4 py-2 lg:px-5",
            )}
          >
            {hoverBarText && (
              <span className="flex items-center gap-1.5 text-graphite/75 tabular">
                <Scissors size={12.5} strokeWidth={2.4} className="shrink-0 text-graphite/45" />
                {hoverBarText}
              </span>
            )}
            {edgeNote && <span className="ml-auto text-graphite/55 tabular">{edgeNote}</span>}
          </div>
        )}

        {/* Легенда с точным количеством по плану */}
        <div
          className={cn(
            "flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-line font-semibold text-graphite/65",
            compact ? "px-3 py-2 text-[11px] lg:px-4" : "px-4 py-2.5 text-[11.5px] lg:px-5",
          )}
        >
          <Legend plan={plan} compact={compact} />
          {sparePct > 0 && (
            <span className="ml-auto text-[11px] font-semibold text-graphite/45">
              на схеме без запаса · в смете +{sparePct}%
            </span>
          )}
        </div>
      </div>

      {/* Полноэкранный просмотр плана монтажа. Окно вынесено в document.body: карточка плана стоит
          в закреплённом при прокрутке блоке, и без выноса окно оказалось бы под шапкой сайта */}
      {zoomed && createPortal(
        <div
          className="fixed inset-0 z-[100] flex flex-col bg-graphite/95 p-3 sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-label="План монтажа потолка на весь экран"
          onClick={() => setZoomed(false)}
        >
          <div className="flex items-start justify-between gap-4 text-white">
            <div>
              <div className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-pro">
                План монтажа · вид сверху
              </div>
              <div className="mt-1 text-[15px] font-bold tabular">
                {plan.isCustom
                  ? `Контур (${plan.polygonMm?.length ?? 0} стен) · ${fmtMeters(plan.lengthMm / 1000)} × ${fmtMeters(plan.widthMm / 1000)} м`
                  : `${fmt1(input.length)} × ${fmt1(input.width)} м · сетка ${fmt.format(c.colsX)} × ${fmt.format(c.rowsY)}`}{" "}
                · кассет: {fmt1(totalBlocksLabel)} шт
                {c.cutModules > 0 && ` (${fmt.format(c.fullModules)} целых + ${fmt.format(c.cutModules)} подрез.)`}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setZoomed(false)}
              aria-label="Закрыть"
              className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-white/15 text-white/80 transition-colors hover:bg-white/10 hover:text-white"
            >
              <X size={20} strokeWidth={2.2} />
            </button>
          </div>

          <div
            className="mt-3 flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl bg-white"
            onClick={(e) => e.stopPropagation()}
          >
            {optionsBar}
            <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-3 sm:p-5">
              <div className="w-full max-w-[1400px]">
                <PlanSvg
                  plan={plan}
                  colorId={input.colorId}
                  lengthM={input.length}
                  widthM={input.width}
                  lockedEdges={lockedEdges}
                  interactive
                  lightMode={lightMode && canEditLights}
                  onToggleLight={onToggleLight}
                  hovered={hovered}
                  onHover={setHovered}
                />
              </div>
            </div>
            {(hoverBarText || edgeNote) && (
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-line bg-smoke px-4 py-2 text-[12px] font-semibold text-graphite/75 tabular">
                {hoverBarText && (
                  <span className="flex items-center gap-1.5">
                    <Scissors size={13} strokeWidth={2.4} className="text-graphite/45" />
                    {hoverBarText}
                  </span>
                )}
                {edgeNote && <span className="ml-auto text-graphite/55">{edgeNote}</span>}
              </div>
            )}
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[12px] font-semibold text-white/75">
            <Legend plan={plan} dark />
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
