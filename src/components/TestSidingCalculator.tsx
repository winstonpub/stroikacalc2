import MaterialCards from "./MaterialCards";
/* ============================================================================
 * ФАЙЛ: src/components/TestSidingCalculator.tsx — Калькулятор ПВХ сайдинга для страниц «Сайдинг» и «Тест».
 * ЗА ЧТО ОТВЕЧАЕТ: Общий компонент расчёта фасада, планов, раскроя, печати и спецификации.
 *   Используется на странице «Сайдинг» через SidingCalculator.tsx и на странице «Тест» напрямую (src/pages/TestPage.tsx).
 *   Чем страницы отличаются (стартовый фасад без окон и дверей, кнопка «От центра», закреплённый «План фасада») —
 *   перечислено в VARIANT_FEATURES ниже; там же эти отличия можно включить и для страницы «Сайдинг».
 *   Режимы: обычный фасад, фасад с фронтоном, отдельный фронтон, 3D и «Построить» — периметр по стенам
 *   с углами только 90°, независимыми настройками стен и общей сметой по включённым стенам.
 *   Геометрия фронтонов и раскрой находятся в src/data/testFacade.ts, периметр — в src/data/sidingPerimeter.ts.
 *   В режиме 3D доступны изометрия и вид сверху с размерами дома и настройками кровли.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Вся математика раскроя, габариты элементов и стартовый пример приходят из src/data/siding.ts, сохранённый ввод пользователя — из localStorage ("test:siding-input", отдельно от страницы «Сайдинг»), стартовые значения и цвета — из настроек страницы «Сайдинг» в админке, печать — из src/utils/printSidingLayout.ts, полноэкранное окно плана — из src/components/SidingPlanLightbox.tsx.
 * КАК ИЗМЕНИТЬ:
 *   — Габариты панелей/планок и формулы расчёта меняются в файле src/data/siding.ts (общие для обеих страниц).
 *   — Подписи кнопок, заголовки блоков, цвета линий на плане фасада и колонки таблицы меняются в блоках ниже.
 * ========================================================================= */

import { createElement, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement, type ReactNode, type RefObject, type SetStateAction } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { motion } from "framer-motion";
import {
  AppWindow,
  Box,
  ChevronDown,
  DoorOpen,
  Copy,
  Undo2,
  Redo2,
  LayoutGrid,
  MoveHorizontal,
  MoveVertical,
  PackagePlus,
  Palette,
  Plus,
  Printer,
  Ruler,
  Scan,
  Trash2,
} from "lucide-react";
import {
  DEFAULT_SIDING,
  DEFAULT_TRIM_COLORS,
  EDGE_LABELS,
  getSidingColor,
  SIDING_TRIM_PARTS,
  SIDING_TRIM_ROW_KEYS,
  calcSiding,
  getAvailableSidingColors,
  getSidingPanelColor,
  getTrimColor,
  getUnifiedSidingColors,
  normalizeTrimColors,
  clampOpening,
  createOpening,
  getVisibleSidingRects,
  openingLetter,
  type EdgeTrim,
  type FacadeOpening,
  type SidingColor,
  type SidingInput,
  type SidingTrimPart,
} from "../data/siding";
import { fmt, fmtPrice, fmtMoney } from "../data/grilyato";
import { SPEC_PRICE_SHEET, usePrices } from "../data/prices";
import {
  loadSettings,
  useSiteSettings,
  type SidingColorOption,
  type SidingColorPartKey,
} from "../data/siteSettings";
import ArticleCell from "./ArticleCell";
import { printSidingOverlay, printSidingPerimeterOverlay } from "../utils/printSidingLayout";
import {
  clampWallHeight,
  heightsForPoints,
  isValidSidingPerimeter,
  loadSidingPerimeter,
  saveSidingPerimeter,
  sanitizeSidingPerimeter,
  sanitizeWallGable,
  sidingWallGable,
  sidingWallGeometry,
  sidingWallHPlacement,
  sidingWallInput,
  sidingWallLengths,
  type SidingPerimeter,
} from "../data/sidingPerimeter";
import { calcSidingPerimeter, sidingSeams } from "../data/sidingPerimeterCalc";
import SidingPlanLightbox, { PlanZoomHint } from "./SidingPlanLightbox";
import RoomBuilderModal, { RoomContourMiniPreview } from "./RoomBuilderModal";
import SidingWallSwitcher from "./SidingWallSwitcher";
import SidingHouse3D from "./SidingHouse3D";
import SidingPerimeter3D from "./SidingPerimeter3D";
import SidingTopView from "./SidingTopView";
import HouseRoofSelector from "./HouseRoofSelector";
import { resizePolygonEdge, signedPolygonArea, type CustomRoomContour } from "../data/roomPolygon";
import GableFields, { ApexOffsetControl, BreakControls, WallShapeSwitch } from "./GableFields";
import GableFacadeScheme from "./GableFacadeScheme";
import { PriceStatusBar } from "./PriceStatusBar";
import {
  applyGableType,
  calcTestFacade,
  clampApexOffset,
  getGableGeometry,
  getGableType,
  gableSpanAtHeight,
  loadTestFacade,
  maxGableWindowY,
  sanitizeTestFacade,
  saveTestFacade,
  clampGableOpening,
  withStandardFacadeColors,
  TEST_H_PROFILE_PLACEMENTS,
  type BrokenGableParameters,
  type GableType,
  type HProfilePlacement,
  type SideGableParameters,
  type SideGableShape,
  type TestFacadeSettings,
} from "../data/testFacade";
import HProfilePlacementControl from "./HProfilePlacementControl";
import { DEFAULT_HOUSE_3D, loadHouseDimensions, saveHouseDimensions, type HouseDimensions } from "../data/house3D";
import { cn } from "../utils/cn";
import { usePlanStickyTop } from "../hooks/usePlanStickyTop";

/* БЛОК: Загрузка сохранённых параметров фасада из памяти браузера (loadInput)
 * ЗА ЧТО ОТВЕЧАЕТ: Читает предыдущий ввод посетителя из localStorage, чтобы при перезагрузке страницы его окна, двери и размеры фасада не сбрасывались.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Ключ "test:siding-input" в localStorage (своя память страницы «Тест») и стартовый объект DEFAULT_SIDING из src/data/siding.ts.
 * КАК ИЗМЕНИТЬ: Чтобы поменять начальный пример для новых посетителей, отредактируйте DEFAULT_SIDING в src/data/siding.ts. */
const ease = [0.22, 1, 0.36, 1] as const;
const TEST_STORAGE_KEY = "test:siding-input";
const MONO = "'JetBrains Mono', ui-monospace, monospace";

const fmt2 = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const m2 = (v: number) => fmt2.format(Math.round(v * 100) / 100);

/* БЛОК: Строки раскроя панелей (describeCutting)
 * ЗА ЧТО ОТВЕЧАЕТ: Превращает план раскроя стены в строки «Панель N: … · остаток …». Их показывает блок
 *   «Раскрой панелей» на экране, а в режиме «Построить» — и лист каждой стены при печати.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: calc.panelPlan из calcTestFacade(); показываются панели, чьи обрезки использованы повторно.
 * КАК ИЗМЕНИТЬ: Формат строки — шаблон ниже. */
function describeCutting(wallCalc: ReturnType<typeof calcSiding>): string[] {
  return wallCalc.panelPlan
    .filter((panel) => panel.items.length > 1)
    .map((panel) =>
      `Панель ${panel.panel}: ${panel.items
        .map((item) =>
          `${item.label} — ${m2(item.lenMm / 1000)} м · ряд ${item.row + 1} · от ${m2(item.x0 / 1000)} до ${m2(item.x1 / 1000)} м${item.near ? ` · ${item.near}` : ""}`,
        )
        .join("; ")}${panel.wasteMm > 0 ? ` · остаток ${m2(panel.wasteMm / 1000)} м` : " · без остатка"}`,
    );
}

function loadInput(storageKey: string = TEST_STORAGE_KEY, withDefaultOpenings: boolean = true): SidingInput {
  /* Стартовые проёмы: на странице «Сайдинг» — окно и дверь из DEFAULT_SIDING, на странице «Тест» — фасад без проёмов */
  const defaultOpenings = withDefaultOpenings ? DEFAULT_SIDING.openings : [];
  try {
    const raw = localStorage.getItem(storageKey);
    /* Новый посетитель: стартовый фасад из админки («Настройка страниц» → «Сайдинг») */
    if (!raw) {
      const start = loadSettings().calculators.siding;
      /* Новый посетитель получает стандартные цвета тестового фасада: бежевый сайдинг,
         коричневые доборные элементы, окно и дверь с J профилем */
      return withStandardFacadeColors({
        ...DEFAULT_SIDING,
        facadeLength: start.facadeLength,
        facadeHeight: start.facadeHeight,
        sparePct: start.sparePct,
        /* Финишная планка по верху считается всегда — кнопка выбора на странице «Тест» убрана */
        straightTop: true,
        leftEdge: start.leftEdge,
        rightEdge: start.rightEdge,
        /* Режим «Один цвет» отключён — кнопка на странице «Тест» убрана */
        singleColor: false,
        openings: defaultOpenings.map((o) => clampOpening(o, start.facadeLength, start.facadeHeight)),
      });
    }
    const parsed = JSON.parse(raw) as Partial<SidingInput>;
    return {
      ...DEFAULT_SIDING,
      ...parsed,
      /* Финишная планка по верху считается всегда — кнопка выбора на странице «Тест» убрана */
      straightTop: true,
      sparePct:
        typeof parsed.sparePct === "number" && parsed.sparePct >= 0 && parsed.sparePct <= 50
          ? parsed.sparePct
          : DEFAULT_SIDING.sparePct,
      openings: Array.isArray(parsed.openings) ? parsed.openings : defaultOpenings,
      colorId: getSidingPanelColor(String(parsed.colorId ?? "")).id,
      trimColors: normalizeTrimColors(parsed.trimColors),
      /* Режим «Один цвет» отключён — кнопка на странице «Тест» убрана */
      singleColor: false,
    };
  } catch {
    return { ...DEFAULT_SIDING, openings: defaultOpenings };
  }
}

/* БЛОК: Числовое поле ввода размеров стены и проёмов (SidingField)
 * ЗА ЧТО ОТВЕЧАЕТ: Принимает числа в метрах с точкой или запятой как в обычном режиме (длина/высота фасада), так и в компактном (габариты и отступы окна/двери).
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Значение value и подпись label из родительского компонента.
 * КАК ИЗМЕНИТЬ: Ширина и шрифт поля регулируются условием compact ? "w-full text-[15px]" : "w-[110px] text-[17px]". */
function SidingField({
  label,
  value,
  unit = "м",
  onChange,
  icon: Icon,
  compact = false,
  micro = false,
  min = 0,
  max = Infinity,
}: {
  label: string;
  value: number;
  unit?: string;
  onChange: (v: number) => void;
  icon?: typeof Ruler;
  compact?: boolean;
  /** Ультракомпактный вид для 3-колоночной строки размеров внутри карточки окна/двери. */
  micro?: boolean;
  min?: number;
  max?: number;
}) {
  const [text, setText] = useState(String(value).replace(".", ","));
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(String(value).replace(".", ","));
  }, [value, focused]);

  const commit = (raw: string) => {
    setText(raw);
    const parsed = parseFloat(raw.replace(",", "."));
    if (Number.isFinite(parsed) && parsed >= min) onChange(Math.min(max, parsed));
  };

  return (
    <div className="min-w-0">
      <div className={cn("flex items-end justify-between gap-3", (compact || micro) && "flex-col items-stretch", micro ? "gap-0.5" : compact && "gap-1")}>
        <label className={cn("flex items-center gap-1 font-bold text-graphite/70", micro ? "text-[10px]" : "gap-1.5 text-[13px]")}>
          {Icon && <Icon size={micro ? 11 : 14} strokeWidth={2.4} aria-hidden="true" className="shrink-0 text-graphite/40" />}
          <span className={cn(micro ? "truncate text-[9.5px] uppercase tracking-wide text-graphite/50" : compact && "text-[11px] uppercase tracking-wide text-graphite/50")}>{label}</span>
        </label>
        <div className={cn("flex items-baseline", micro ? "gap-0.5" : "gap-1")}>
          <input
            value={text}
            onFocus={() => setFocused(true)}
            onChange={(e) => commit(e.target.value)}
            onBlur={() => {
              setFocused(false);
              const parsed = parseFloat(text.replace(",", "."));
              if (Number.isFinite(parsed)) {
                const clamped = Math.min(max, Math.max(min, parsed));
                onChange(clamped);
                setText(String(clamped).replace(".", ","));
              } else {
                setText(String(value).replace(".", ","));
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
            inputMode="decimal"
            aria-label={label}
            className={cn(
              "no-spin rounded-lg border outline-none transition-colors focus:border-pro font-extrabold tabular text-right",
              micro
                ? "w-full min-w-0 border-line bg-white px-1.5 py-0.5 text-[12.5px]"
                : compact
                  ? "w-full border-transparent bg-smoke px-2 py-1 text-[15px]"
                  : "w-[110px] border-transparent bg-smoke px-2 py-1 text-[17px]",
            )}
          />
          <span className={cn("shrink-0 font-semibold text-graphite/50", micro ? "text-[10.5px]" : "text-[13px]")}>{unit}</span>
        </div>
      </div>
    </div>
  );
}

/* БЛОК: Окно ввода расстояния до края (SideDistanceInput)
 * ЗА ЧТО ОТВЕЧАЕТ: Заменяет текстовые подписи «Слева / Справа» под бегунком положения проёма
 *   окнами ввода, такими же по размеру, как кнопка «По центру». Принимает метры с запятой или точкой,
 *   при некорректном вводе возвращает предыдущее значение.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Значение value (метры) и допустимый диапазон min/max от родителя.
 * КАК ИЗМЕНИТЬ: Внешний вид — в классах input; валидация — в commit(). */
function SideDistanceInput({
  label,
  value,
  min,
  max,
  onCommit,
  compact = false,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onCommit: (value: number) => void;
  compact?: boolean;
}) {
  const [text, setText] = useState(m2(value));
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(m2(value));
  }, [value, focused]);

  const commit = (raw: string) => {
    const parsed = parseFloat(raw.replace(",", "."));
    if (Number.isFinite(parsed)) onCommit(Math.min(max, Math.max(min, parsed)));
  };

  return (
    <span className="flex items-center gap-1 whitespace-nowrap">
      <span>{label}</span>
      <input
        type="text"
        inputMode="decimal"
        value={text}
        aria-label={`${label} от края, метры`}
        title="Метры до края фасада"
        onFocus={() => setFocused(true)}
        onChange={(event) => {
          setText(event.target.value);
          commit(event.target.value);
        }}
        onBlur={() => {
          setFocused(false);
          commit(text);
          setText(m2(value));
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
        className={cn(
          "no-spin rounded-md border border-line bg-white text-right font-bold tabular text-graphite outline-none transition-colors focus:border-pro",
          compact ? "w-[54px] px-1.5 py-0.5 text-[10.5px]" : "w-[72px] rounded-lg px-2.5 py-1 text-[11px]",
        )}
      />
      <span>м</span>
    </span>
  );
}

/* БЛОК: Переключатель профиля для левого и правого края фасада (EDGE_OPTIONS, EdgePicker)
 * ЗА ЧТО ОТВЕЧАЕТ: Выводит три кнопки выбора завершения стены сбоку: «J профиль», «Внутр. угол» или «Наруж. угол».
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Текущее значение value (input.leftEdge или input.rightEdge).
 * КАК ИЗМЕНИТЬ: Короткие подписи на кнопках меняются в массиве EDGE_OPTIONS ниже. */
const EDGE_OPTIONS: { key: EdgeTrim; label: string }[] = [
  { key: "j", label: "J профиль" },
  { key: "inner", label: "Внутр. угол" },
  { key: "outer", label: "Наруж. угол" },
];

function EdgePicker({
  title,
  value,
  onChange,
  locked = false,
}: {
  title: string;
  value: EdgeTrim;
  onChange: (v: EdgeTrim) => void;
  locked?: boolean;
}) {
  return (
    <div>
      <div className="mb-1.5 text-[11.5px] font-bold uppercase tracking-wider text-graphite/50">{title}</div>
      <div className="grid grid-cols-3 gap-1 rounded-xl bg-smoke p-1">
        {EDGE_OPTIONS.map((opt) => (
          <button
            key={opt.key}
            type="button"
            disabled={locked}
            onClick={() => onChange(opt.key)}
            aria-pressed={value === opt.key}
            className={cn(
              "rounded-lg px-2 py-2 text-[11.5px] font-extrabold transition-all",
              value === opt.key
                ? "bg-graphite text-white shadow-sm"
                : "text-graphite/55 hover:bg-white hover:text-graphite",
              locked && "cursor-default",
            )}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/* БЛОК: Векторный чертёж «План фасада» (EDGE_COLORS, FacadeScheme)
 * ЗА ЧТО ОТВЕЧАЕТ: Рисует стену в масштабе, горизонтальные ряды по 203 мм, номера заготовок с жёлтой подсветкой панелей, где обрезки пошли в дело, пунктирные линии H-профиля каждые 3 м, стартовую и финишную планки, цветные края фасада и окна/двери с буквенными метками А, Б, В…
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Рассчитанный объект calc (из calcSiding) и параметры input.
 * КАК ИЗМЕНИТЬ: Палитра панелей, планок, H-профилей и штриховки задаётся в SidingColor.scheme (src/data/siding.ts); окна и размерные линии не зависят от цвета сайдинга. */

function FacadeScheme({
  calc,
  input,
  svgRef,
  seams,
  dense = false,
}: {
  calc: ReturnType<typeof calcSiding>;
  input: SidingInput;
  svgRef: React.RefObject<SVGSVGElement | null>;
  /** Позиции вертикальных стыков H-профиля в мм (см. src/data/testFacade.ts) */
  seams: number[];
  /** Компактный вид: холст чертежа ниже, чтобы вокруг фасада не оставалось больших пустых полей */
  dense?: boolean;
}) {
  const color = getSidingPanelColor(input.colorId);
  const scheme = color.scheme;
  /* Цвета комплектующих соответствуют выбранным вариантам товаров MONLID. */
  const hTone = getTrimColor(input, "hProfile").scheme;
  const finishTone = getTrimColor(input, "finish").scheme;
  const jTone = getTrimColor(input, "jProfile").scheme;
  const jambColor = getTrimColor(input, "jamb");
  const edgeTone = (edge: EdgeTrim) =>
    getTrimColor(input, edge === "j" ? "jProfile" : edge === "inner" ? "innerCorner" : "outerCorner").scheme;
  const VIEW_W = 680;
  /* В компактном виде холст чертежа обрезан по высоте: фасад занимает почти всю карточку */
  const VIEW_H = dense ? 300 : 470;
  const M_LEFT = dense ? 42 : 52;
  const M_RIGHT = 16;
  const M_TOP = dense ? 30 : 24;
  const M_BOTTOM = dense ? 48 : 54;

  const Lm = calc.L / 1000;
  const Hm = calc.H / 1000;
  const availW = VIEW_W - M_LEFT - M_RIGHT;
  const availH = VIEW_H - M_TOP - M_BOTTOM;
  const scale = Math.min(availW / Lm, availH / Hm);

  const W = Lm * scale;
  const H = Hm * scale;
  const ox = M_LEFT + (availW - W) / 2;
  const oy = M_TOP + (availH - H) / 2;
  const right = ox + W;
  const bottom = oy + H;

  const rowH = (203 / 1000) * scale;
  const edgeW = Math.max(4, Math.min(9, 0.09 * scale));

  const xToPx = (m: number) => ox + m * scale;
  const yToPx = (m: number) => bottom - m * scale;

  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
      className="siding-facade-drawing mx-auto block h-auto w-full"
      role="img"
      aria-label={`Фасад ${m2(Lm)} на ${m2(Hm)} метров, рядов панелей ${calc.rows}, проёмов ${calc.openings.length}, цвет сайдинга ${color.name}`}
      xmlns="http://www.w3.org/2000/svg"
      data-siding-color={input.colorId}
      data-seams={seams.join(",")}
    >
      <defs>
        <marker id="dim-a" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 2 L 8 5 L 0 8" fill="none" stroke="#1f4f8a" strokeWidth="1.4" />
        </marker>
        <pattern id="h-seam-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="6" stroke={hTone.trimEdge} strokeWidth="1.6" />
        </pattern>
      </defs>

      <rect x={ox} y={oy} width={W} height={H} fill={scheme.panel} stroke={scheme.outline} strokeWidth="1.4" />

      {Array.from({ length: calc.rows - 1 }, (_, i) => {
        const y = bottom - (i + 1) * rowH;
        if (y <= oy + 1) return null;
        return <line key={`row-${i}`} x1={ox} y1={y} x2={right} y2={y} stroke={scheme.panelLine} strokeWidth="0.8" />;
      })}

      {calc.pieces.map((p) => {
        const x = ox + (p.x0 / 1000) * scale;
        const w = ((p.x1 - p.x0) / 1000) * scale;
        const yTop = Math.max(oy, bottom - (p.row + 1) * rowH);
        const yBottom = bottom - p.row * rowH;
        const multi = (calc.panelPlan[p.panel - 1]?.items.length ?? 0) > 1;
        const visible = getVisibleSidingRects(p, calc.H, calc.openings);
        const labelArea = visible
          .filter((rect) =>
            ((rect.x1 - rect.x0) / 1000) * scale >= Math.max(26, p.label.length * 5.2 + 4) &&
            ((rect.y1 - rect.y0) / 1000) * scale >= 11,
          )
          .sort((a, b) =>
            (b.x1 - b.x0) * (b.y1 - b.y0) - (a.x1 - a.x0) * (a.y1 - a.y0),
          )[0];
        return (
          <g
            key={`${p.panel}-${p.row}-${p.x0}`}
            data-siding-piece={p.label}
            data-panel-number={p.panel}
            data-row={p.row}
          >
            <title>{`Панель ${p.label}: заготовка ${p.lenMm} мм, ряд ${p.row + 1}${p.near ? `, ${p.near}` : ""}`}</title>
            {visible.map((rect, index) => (
              <rect
                key={index}
                x={xToPx(rect.x0 / 1000)}
                y={yToPx(rect.y1 / 1000)}
                width={((rect.x1 - rect.x0) / 1000) * scale}
                height={((rect.y1 - rect.y0) / 1000) * scale}
                fill={multi ? scheme.tint : "transparent"}
                fillOpacity={multi ? 0.38 : 1}
              />
            ))}
            {p.x1 < calc.L && (
              <line x1={x + w} y1={yTop} x2={x + w} y2={yBottom} stroke={scheme.seam} strokeWidth="0.8" />
            )}
            {labelArea && (
              <text
                x={xToPx((labelArea.x0 + labelArea.x1) / 2000)}
                y={yToPx((labelArea.y0 + labelArea.y1) / 2000) + 3}
                textAnchor="middle"
                fontSize="8.5"
                fontWeight="700"
                fill={scheme.label}
                fontFamily={MONO}
              >
                {p.label}
              </text>
            )}
          </g>
        );
      })}

      {/* H-профиль: две параллельные пунктирные линии по краям полосы и диагональная штриховка между ними (реальная ширина профиля 73 мм в масштабе чертежа) */}
      {seams.map((sx) => {
        const x = xToPx(sx / 1000);
        const hw = Math.max(2.5, (0.073 / 2) * scale);
        return (
          <g key={`seam-${sx}`}>
            <rect x={x - hw} y={oy} width={hw * 2} height={H} fill={hTone.trim} />
            <rect x={x - hw} y={oy} width={hw * 2} height={H} fill="url(#h-seam-hatch)" fillOpacity="0.55" />
            <line x1={x - hw} y1={oy} x2={x - hw} y2={bottom} stroke={hTone.seam} strokeWidth="1.2" strokeDasharray="5 4" />
            <line x1={x + hw} y1={oy} x2={x + hw} y2={bottom} stroke={hTone.seam} strokeWidth="1.2" strokeDasharray="5 4" />
          </g>
        );
      })}

      {/* Стартовая планка идёт только по свободным участкам у пола, не через дверные проёмы. */}
      {calc.startSegments.map(([from, to], index) => (
        <rect key={`start-${index}`} data-testid={`siding-start-${index}`}
          x={xToPx(from / 1000)} y={bottom - 3.5} width={((to - from) / 1000) * scale} height={3.5}
          fill={scheme.trim} stroke={scheme.trimEdge} strokeWidth="0.6" />
      ))}
      {input.straightTop && <rect x={ox} y={oy} width={W} height={3} fill={finishTone.trim} stroke={finishTone.trimEdge} strokeWidth="0.6" />}

      <rect x={ox} y={oy} width={edgeW} height={H} fill={edgeTone(input.leftEdge).trim} stroke={edgeTone(input.leftEdge).trimEdge} strokeWidth="0.8" />
      <rect x={right - edgeW} y={oy} width={edgeW} height={H} fill={edgeTone(input.rightEdge).trim} stroke={edgeTone(input.rightEdge).trimEdge} strokeWidth="0.8" />

      {calc.openings.map((o, i) => {
        const x = xToPx(o.x);
        const y = yToPx(o.y + o.height);
        const w = o.width * scale;
        const h = o.height * scale;
        const cx = x + w / 2;
        const cy = y + h / 2;
        const isJamb = o.trim === "jamb";
        const trimW = Math.max(6.5, Math.min(10.5, 0.085 * scale));
        const trimFill = isJamb ? (jambColor.id === "white" ? "#ffffff" : jambColor.scheme.trim) : jTone.trim;
        const trimStroke = isJamb ? (jambColor.id === "white" ? "#98a6b5" : jambColor.scheme.trimEdge) : jTone.trimEdge;
        const label = `${o.kind === "window" ? "Окно" : "Дверь"} ${openingLetter(i)}`;
        const trimPath = `M ${x - trimW} ${y + h} V ${y - trimW} H ${x + w + trimW} V ${y + h} H ${x + w} V ${y} H ${x} V ${y + h} Z`;

        return (
          <g key={o.id}>
            {/* Обрамление проёма с трёх сторон (лево, верх, право) наружу от окна/двери */}
            <path
              d={trimPath}
              fill={trimFill}
              stroke={trimStroke}
              strokeWidth="0.8"
            />
            {/* Угловые стыки профилей под 45° */}
            <line x1={x - trimW} y1={y - trimW} x2={x} y2={y} stroke={trimStroke} strokeWidth="0.8" />
            <line x1={x + w + trimW} y1={y - trimW} x2={x + w} y2={y} stroke={trimStroke} strokeWidth="0.8" />

            <rect x={x} y={y} width={w} height={h} fill="#fff" stroke="#1f4f8a" strokeWidth="1.2">
              <title>{`${label}: ${m2(o.width)} × ${m2(o.height)} м · от левого края ${m2(o.x)} м · от земли ${m2(o.y)} м`}</title>
            </rect>
            {o.kind === "window" ? (
              <g stroke="#9db4cc" strokeWidth="0.9">
                <line x1={cx} y1={y} x2={cx} y2={y + h} />
                <line x1={x} y1={cy} x2={x + w} y2={cy} />
              </g>
            ) : (
              <circle cx={x + w - Math.min(9, w * 0.18)} cy={cy} r={2.2} fill="#1f4f8a" />
            )}
            {w > 20 && h > 18 && (
              <text
                x={cx}
                y={cy + 5.5}
                textAnchor="middle"
                fontSize="13"
                fontWeight="900"
                fill="#20282b"
                fontFamily={MONO}
              >
                {openingLetter(i)}
              </text>
            )}
          </g>
        );
      })}

      <g fontFamily={MONO}>
        <line
          x1={ox}
          y1={bottom + 22}
          x2={right}
          y2={bottom + 22}
          stroke="#1f4f8a"
          strokeWidth="1"
          markerStart="url(#dim-a)"
          markerEnd="url(#dim-a)"
        />
        <text
          x={(ox + right) / 2}
          y={bottom + 37}
          textAnchor="middle"
          fontSize="11.5"
          fontWeight="800"
          fill="#1f4f8a"
        >
          длина {m2(Lm)} м
        </text>
        <line x1={ox - 18} y1={oy} x2={ox - 18} y2={bottom} stroke="#1f4f8a" strokeWidth="1" markerStart="url(#dim-a)" markerEnd="url(#dim-a)" />
        <text
          x={ox - 26}
          y={(oy + bottom) / 2}
          textAnchor="middle"
          fontSize="11.5"
          fontWeight="800"
          fill="#1f4f8a"
          transform={`rotate(-90 ${ox - 26} ${(oy + bottom) / 2})`}
        >
          высота {m2(Hm)} м
        </text>
      </g>

      <text x={ox} y={oy - 6} fontSize="9.5" fontWeight="700" fill={scheme.label} fontFamily={MONO}>
        ← {EDGE_LABELS[input.leftEdge]}
      </text>
      <text x={right} y={oy - 6} textAnchor="end" fontSize="9.5" fontWeight="700" fill={scheme.label} fontFamily={MONO}>
        {EDGE_LABELS[input.rightEdge]} →
      </text>
    </svg>
  );
}

/* БЛОК: Готовая SVG-разметка схемы без показа на странице (renderSvgMarkup)
 * ЗА ЧТО ОТВЕЧАЕТ: Для печати каждой стены нужна её схема, а на экране видна только одна. Функция рисует схему
 *   во временном невидимом контейнере, забирает готовый SVG-текст и сразу убирает контейнер.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: React-элемент схемы (FacadeScheme) нужной стены.
 * КАК ИЗМЕНИТЬ: Не требуется. */
function renderSvgMarkup(element: ReactElement): string {
  const host = document.createElement("div");
  const root = createRoot(host);
  flushSync(() => root.render(element));
  const markup = host.innerHTML;
  root.unmount();
  return markup;
}

/* БЛОК: Главный компонент копии калькулятора ПВХ сайдинга для страницы «Тест» (TestSidingCalculator)
 * ЗА ЧТО ОТВЕЧАЕТ: Управляет состоянием стены и проёмов, вызывает расчёт calcSiding(input), сохраняет параметры в браузер и собирает левую панель настроек и правую колонку результатов.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Функция calcSiding() из src/data/siding.ts и сохранённое состояние loadInput().
 * КАК ИЗМЕНИТЬ: Каждый визуальный узел подписан в JSX ниже — редактируйте нужные заголовки и подписи прямо на месте (изменения коснутся только страницы «Тест»). */
/* БЛОК: Независимая память значений для каждого типа фасада (perTypeStore)
 * ЗА ЧТО ОТВЕЧАЕТ: Для «Без фронтона», «С фронтоном», «С ломаным фронтоном», «Фронтон» и «Ломаный фронтон»
 *   хранит свой набор размеров, проёмов, цветов и настроек кровли. Изменения в одном типе не влияют на другие.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Ключ "test:per-type" в localStorage.
 * КАК ИЗМЕНИТЬ: Чтобы сбросить память, очистите этот ключ в браузере. */
type PerTypeSnapshot = { input: SidingInput; facadeSettings: TestFacadeSettings };
type PerTypeStore = Partial<Record<GableType, PerTypeSnapshot>>;
const PER_TYPE_STORAGE_KEY = "test:per-type";
function loadPerTypeStore(storageKey: string = PER_TYPE_STORAGE_KEY): PerTypeStore {
  try {
    const raw = localStorage.getItem(storageKey);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" ? (parsed as PerTypeStore) : {};
  } catch {
    return {};
  }
}
function savePerTypeStore(store: PerTypeStore, storageKey: string = PER_TYPE_STORAGE_KEY): void {
  try {
    localStorage.setItem(storageKey, JSON.stringify(store));
  } catch {}
}

export type SidingCalculatorVariant = "test" | "siding";

/* БЛОК: Отличия страницы «Тест» от страницы «Сайдинг» (VARIANT_FEATURES)
 * ЗА ЧТО ОТВЕЧАЕТ: Один и тот же калькулятор работает на двух страницах. Здесь перечислено, чем они отличаются:
 *   defaultOpenings — стартовый фасад с окном и дверью (true) или пустой, без проёмов (false);
 *   centerPlacement — показывать ли кнопку «От центра» в «Смещении H профиля»;
 *   stickyPlan — закреплять ли блок «План фасада» (вместе с «Раскроем панелей» под ним) при прокрутке,
 *     пока листается левая колонка с настройками («Итого материалы» и «Спецификация» идут ниже на всю ширину).
 *   Переключателя «Компактно / Подробно» больше нет: калькулятор всегда показывается в компактном виде.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Задано прямо здесь.
 * КАК ИЗМЕНИТЬ: Чтобы перенести новинку со страницы «Тест» на страницу «Сайдинг», поменяйте нужное значение
 *   в строке siding на такое же, как в строке test. */
const VARIANT_FEATURES: Record<
  SidingCalculatorVariant,
  { defaultOpenings: boolean; centerPlacement: boolean; stickyPlan: boolean }
> = {
  test: { defaultOpenings: false, centerPlacement: true, stickyPlan: true },
  siding: { defaultOpenings: false, centerPlacement: true, stickyPlan: true },
};

/* БЛОК: Одноразовая очистка сохранённых проёмов (clearSavedOpenings)
 * ЗА ЧТО ОТВЕЧАЕТ: Стандартный фасад на страницах «Сайдинг» и «Тест» без окон и дверей. Чтобы это увидели и те,
 *   кто открывал страницу раньше, сохранённые в браузере окна и двери один раз убираются у всех типов фасада.
 *   Размеры, цвета и остальные настройки остаются; проёмы, добавленные после этого, сохраняются как обычно.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Ключи памяти страницы в localStorage и свой флаг storage.openingsCleared.
 * КАК ИЗМЕНИТЬ: Чтобы очистка повторилась у всех посетителей, увеличьте OPENINGS_CLEARED_VERSION на 1. */
const OPENINGS_CLEARED_VERSION = 1;

function clearSavedOpenings(storage: { input: string; perType: string; openingsCleared: string }): void {
  try {
    if (Number(localStorage.getItem(storage.openingsCleared)) >= OPENINGS_CLEARED_VERSION) return;

    const savedInput: unknown = JSON.parse(localStorage.getItem(storage.input) ?? "null");
    if (savedInput && typeof savedInput === "object") {
      localStorage.setItem(storage.input, JSON.stringify({ ...savedInput, openings: [] }));
    }

    const savedTypes: unknown = JSON.parse(localStorage.getItem(storage.perType) ?? "null");
    if (savedTypes && typeof savedTypes === "object") {
      const cleaned = Object.fromEntries(
        Object.entries(savedTypes as Record<string, { input?: unknown } | null>).map(([type, snapshot]) => [
          type,
          snapshot && typeof snapshot === "object" && snapshot.input && typeof snapshot.input === "object"
            ? { ...snapshot, input: { ...snapshot.input, openings: [] } }
            : snapshot,
        ]),
      );
      localStorage.setItem(storage.perType, JSON.stringify(cleaned));
    }

    localStorage.setItem(storage.openingsCleared, String(OPENINGS_CLEARED_VERSION));
  } catch {}
}

/* БЛОК: Необязательная обёртка (OptionalDiv)
 * ЗА ЧТО ОТВЕЧАЕТ: Оборачивает содержимое в <div> только там, где это нужно конкретной странице. Так страница
 *   «Тест» получает свою раскладку (закреплённый план, результаты на всю ширину), а разметка страницы «Сайдинг»
 *   остаётся в точности прежней.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Условие when и оформление className/style от места вызова.
 * КАК ИЗМЕНИТЬ: Не требуется. */
function OptionalDiv({
  when,
  className,
  id,
  style,
  containerRef,
  children,
}: {
  when: boolean;
  className?: string;
  id?: string;
  style?: CSSProperties;
  containerRef?: RefObject<HTMLDivElement | null>;
  children: ReactNode;
}) {
  return when ? (
    <div id={id} className={className} style={style} ref={containerRef}>
      {children}
    </div>
  ) : (
    <>{children}</>
  );
}

const CALCULATOR_STORAGE: Record<
  SidingCalculatorVariant,
  { input: string; perType: string; facade: string; planView: string; house: string; openingsCleared: string; buildView: string }
> = {
  test: {
    input: "test:siding-input",
    perType: "test:per-type",
    facade: "test:facade-shape",
    planView: "test:plan-view",
    house: "test:house-3d",
    openingsCleared: "test:openings-cleared",
    buildView: "test:build-view",
  },
  siding: {
    input: "siding:input",
    perType: "siding:per-type",
    facade: "siding:facade-shape",
    planView: "siding:plan-view",
    house: "siding:house-3d",
    openingsCleared: "siding:openings-cleared",
    buildView: "siding:build-view",
  },
};

/** Keep pointer movement local until the user finishes positioning an opening. */
function OpeningPositionRange({value,min,max,step,label,valueText,onCommit}: {
  value:number;min:number;max:number;step:number;label:string;
  valueText:(value:number)=>string;onCommit:(value:number)=>void;
}) {
  const [draft,setDraft]=useState(value);
  const latest=useRef(value);
  const committed=useRef(value);
  useEffect(()=>{
    latest.current=value;committed.current=value;setDraft(value);
  },[value]);
  const commit=()=>{
    if(latest.current===committed.current)return;
    committed.current=latest.current;onCommit(latest.current);
  };
  const shown=Math.max(min,Math.min(draft,max));
  return <><input type="range" aria-label={label} aria-valuetext={valueText(shown)}
    title="План и смета обновятся после отпускания ползунка"
    min={min} max={max} step={step} value={shown}
    onChange={event=>{latest.current=Number(event.target.value);setDraft(latest.current);}}
    onPointerUp={commit} onPointerCancel={commit} onKeyUp={commit} onBlur={commit}
    className="pro-range pro-range-compact"
    style={{"--fill":`${max>min?(shown-min)/(max-min)*100:0}%`} as CSSProperties}/>
    {draft!==value && <span className="block text-[10px] text-graphite/60">{valueText(shown)} · обновление после отпускания</span>}
  </>;
}

/** Schematic placement editor. Commit once on release to keep calculations responsive. */
function OpeningPositionSketch({ opening, width, height, others, onCommit }: {
  opening: FacadeOpening; width: number; height: number; others: FacadeOpening[];
  onCommit: (position: { x: number; y: number }) => void;
}) {
  const [draft, setDraft] = useState<{ x: number; y: number } | null>(null);
  const drag = useRef<{ dx: number; dy: number; x: number; y: number } | null>(null);
  const [guides, setGuides] = useState<{ x?: number; y?: number }>({});
  const w = Math.max(0.1, width), h = Math.max(0.1, height);
  const sx = 284 / w, sy = 114 / h;
  const position = draft ?? opening;
  const finish = () => {
    if (!drag.current) return;
    const { x, y } = drag.current;
    drag.current = null;
    setDraft(null);
    setGuides({});
    onCommit({ x, y });
  };
  return <div className="rounded-xl border border-line bg-smoke/50 p-2.5">
    <div className="mb-1.5 flex items-center justify-between gap-2">
      <span className="text-xs font-bold text-graphite">Положение на фасаде</span>
      <span className="text-[10px] text-graphite/55">Перетащите проём</span>
    </div>
    <svg viewBox="0 0 300 130" preserveAspectRatio="none" className="block h-28 w-full touch-none rounded-lg bg-white"
      onPointerMove={(event) => {
        if (!drag.current) return;
        const rect = event.currentTarget.getBoundingClientRect();
        // The SVG uses a fixed coordinate system, including its margins.
        const px = (event.clientX - rect.left) / rect.width * 300;
        const py = (event.clientY - rect.top) / rect.height * 130;
        let x = Math.max(0, Math.min(w - opening.width, (px - 8) / sx - drag.current.dx));
        let y = opening.kind === "door" ? opening.y : Math.max(0, Math.min(h - opening.height, (122 - py) / sy - drag.current.dy));
        const xs = [0, w / 2, w, ...others.flatMap((o) => [o.x, o.x + o.width / 2, o.x + o.width])];
        const ys = [0, h / 2, h, ...others.flatMap((o) => [o.y, o.y + o.height / 2, o.y + o.height])];
        const snap = (value: number, size: number, max: number, targets: number[], threshold: number) => {
          let result = value, guide: number | undefined, best = threshold;
          for (const target of targets) for (const offset of [0, size / 2, size]) {
            const candidate = target - offset, distance = Math.abs(candidate - value);
            if (candidate >= 0 && candidate <= max && distance < best) {
              result = candidate; guide = target; best = distance;
            }
          }
          return { result, guide };
        };
        const horizontal = snap(x, opening.width, w - opening.width, xs, 6 / sx);
        const vertical = opening.kind === "door" ? { result: y, guide: undefined }
          : snap(y, opening.height, h - opening.height, ys, 6 / sy);
        x = horizontal.result; y = vertical.result;
        setGuides({ x: horizontal.guide, y: vertical.guide });
        drag.current.x = Math.round(x * 100) / 100;
        drag.current.y = Math.round(y * 100) / 100;
        setDraft({ x: drag.current.x, y: drag.current.y });
      }}
      onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}>
      <rect x="8" y="8" width="284" height="114" rx="3" fill="#e7ebed" stroke="#aab4ba"/>
      <path d="M8 122H292" stroke="#67747c" strokeWidth="2"/>
      {others.map((other) => <rect key={other.id} x={8 + other.x * sx} y={122 - (other.y + other.height) * sy}
        width={other.width * sx} height={other.height * sy} fill="#b9c3c9" stroke="#89969e" strokeWidth="1"/>)}
      {guides.x !== undefined && <line x1={8 + guides.x * sx} x2={8 + guides.x * sx} y1="8" y2="122" stroke="#dc7c21" strokeDasharray="3 2" pointerEvents="none"/>}
      {guides.y !== undefined && <line x1="8" x2="292" y1={122 - guides.y * sy} y2={122 - guides.y * sy} stroke="#dc7c21" strokeDasharray="3 2" pointerEvents="none"/>}
      <rect x={8 + position.x * sx} y={122 - (position.y + opening.height) * sy}
        width={opening.width * sx} height={opening.height * sy} rx="2" fill="#ffcc21" stroke="#997300" strokeWidth="1.5"
        className="cursor-move" onPointerDown={(event) => {
          const svg = event.currentTarget.ownerSVGElement;
          if (!svg) return;
          const rect = svg.getBoundingClientRect();
          const px = (event.clientX - rect.left) / rect.width * 300;
          const py = (event.clientY - rect.top) / rect.height * 130;
          drag.current = { dx: (px - 8) / sx - opening.x, dy: (122 - py) / sy - opening.y, x: opening.x, y: opening.y };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}/>
    </svg>
  </div>;
}

export default function TestSidingCalculator({
  background = "smoke",
  variant = "test",
}: {
  background?: "white" | "smoke";
  variant?: SidingCalculatorVariant;
}) {
  const storage = CALCULATOR_STORAGE[variant];
  const features = VARIANT_FEATURES[variant];

  /* БЛОК: Вид калькулятора (dense, dc)
   * ЗА ЧТО ОТВЕЧАЕТ: Калькулятор всегда показывается в компактном виде — кнопка «Подробно» убрана,
   *   а сохранённый раньше выбор просторного вида больше не учитывается. dc — помощник, который
   *   подставляет компактные классы отступов.
   * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Задано прямо здесь.
   * КАК ИЗМЕНИТЬ: Значения отступов и размеров — второй (компактный) набор классов в dc("обычный", "компактный"). */
  const dense = true;
  const dc = (normal: string, compact: string) => (dense ? compact : normal);

  /* БЛОК: Построенный периметр фасада и его стены | ЗА ЧТО ОТВЕЧАЕТ: Конструктор с шагом 90°,
     кнопки «Стена 1», «Стена 2»… в плане фасада и индивидуальная высота каждой стены (по умолчанию 3 м).
     ОТКУДА ДАННЫЕ: src/data/sidingPerimeter.ts; конструктор — RoomBuilderModal с orthogonalOnly. */
  const [perimeter, setPerimeter] = useState<SidingPerimeter | null>(() => loadSidingPerimeter(variant));
  const [buildActive, setBuildActive] = useState<boolean>(() => Boolean(perimeter?.active));
  const [perimeterOpen, setPerimeterOpen] = useState(false);

  const [normalInput, setNormalInput] = useState<SidingInput>(() => {
    /* До чтения памяти один раз убираем сохранённые ранее стандартные окна и двери */
    if (!features.defaultOpenings) clearSavedOpenings(storage);
    const base = loadInput(storage.input, features.defaultOpenings);
    return base;
  });
  // Keep immutable project snapshots. Selecting a wall alone does not create an undo step.
  type ProjectSnapshot = { normal: SidingInput; perimeter: SidingPerimeter | null };
  const history = useRef<{ present: ProjectSnapshot; past: ProjectSnapshot[]; future: ProjectSnapshot[] }>({
    present: { normal: normalInput, perimeter }, past: [], future: [],
  });
  const [, refreshHistory] = useState(0);
  const snapshotKey = (snapshot: ProjectSnapshot) => JSON.stringify({
    normal: snapshot.normal,
    perimeter: snapshot.perimeter ? { ...snapshot.perimeter, selected: 0, active: false } : null,
  });
  useEffect(() => {
    const next = { normal: normalInput, perimeter };
    const h = history.current;
    if (snapshotKey(h.present) !== snapshotKey(next)) {
      h.past.push(h.present);
      if (h.past.length > 50) h.past.shift();
      h.future = [];
      refreshHistory((n) => n + 1);
    }
    h.present = next;
  }, [normalInput, perimeter]);
  const travelHistory = (direction: "undo" | "redo") => {
    const h = history.current;
    const source = direction === "undo" ? h.past : h.future;
    const next = source.pop();
    if (!next) return;
    (direction === "undo" ? h.future : h.past).push(h.present);
    h.present = next;
    setNormalInput(next.normal);
    setPerimeter(next.perimeter);
    refreshHistory((n) => n + 1);
  };
  const input = useMemo(
    () => buildActive && perimeter ? sidingWallInput(perimeter, perimeter.selected, normalInput) : normalInput,
    [buildActive, perimeter, normalInput],
  );
  const setInput = useCallback((action: SetStateAction<SidingInput>) => {
    if (!buildActive) {
      setNormalInput(action);
      return;
    }
    setPerimeter((current) => {
      if (!current) return current;
      const selected = current.selected;
      const previous = sidingWallInput(current, selected, normalInput);
      const next = typeof action === "function" ? action(previous) : action;
      if (next === previous) return current;
      return {
        ...current,
        wallInputs: current.points.map((_, index) =>
          index === selected ? next : current.wallInputs?.[index] ?? sidingWallInput(current, index, normalInput),
        ),
      };
    });
  }, [buildActive, normalInput]);
  const [facadeSettings, setFacadeSettings] = useState<TestFacadeSettings>(() => loadTestFacade(storage.facade));

  /* БЛОК: Отступ закреплённого «Плана фасада» от верха экрана (planStickyTop)
   * ЗА ЧТО ОТВЕЧАЕТ: Измеряет настоящую высоту шапки сайта (она меняется на телефоне и при выключенной бегущей
   *   строке), чтобы закреплённый план вставал ровно под шапкой с зазором 12 px и не прятался под неё.
   *   Тот же расчёт используют страницы «Грильято» и «Армстронг» для плана монтажа и 3D-вида.
   * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: src/hooks/usePlanStickyTop.ts; правила закрепления — класс .plan-sticky в src/index.css.
   * КАК ИЗМЕНИТЬ: Зазор под шапкой — число PLAN_STICKY_GAP в src/hooks/usePlanStickyTop.ts. */
  const planStickyTop = usePlanStickyTop(features.stickyPlan);
  const [printError, setPrintError] = useState(false);
  const [planZoomed, setPlanZoomed] = useState(false);
  /* Режим блока «План фасада»: «Сторона 1» — обычный план фасада, «3D вид» — изометрия, «Вид сверху» — план с редактируемыми размерами дома */
  /* Режим вида плана фасада запоминается в памяти браузера, чтобы не сбрасывался при перезагрузке */
  const PLAN_VIEW_STORAGE_KEY = storage.planView;
  /* Кнопка «3D» убрана: вид плана всегда «Одна сторона», сохранённое ранее значение игнорируем */
  const savedPlanView = (() => {
    try { localStorage.removeItem(PLAN_VIEW_STORAGE_KEY); } catch {}
    return null;
  })();
  const [planView, setPlanView] = useState<"side1" | "3d" | "top">(savedPlanView ?? "side1");
  const [houseDims, setHouseDims] = useState<HouseDimensions>(() => loadHouseDimensions(storage.house));
  useEffect(() => {
    saveHouseDimensions(houseDims, storage.house);
  }, [houseDims, storage.house]);

  useEffect(() => {
    saveSidingPerimeter(variant, perimeter);
  }, [perimeter, variant]);

  useEffect(() => {
    try { localStorage.setItem(PLAN_VIEW_STORAGE_KEY, planView); } catch {}
  }, [planView, PLAN_VIEW_STORAGE_KEY]);

  /* Память по типам фасада: каждое изменение записывается только под текущим типом */
  const perTypeRef = useRef<PerTypeStore>(loadPerTypeStore(storage.perType));
  useEffect(() => {
    if (buildActive) return;
    const type = getGableType(facadeSettings);
    perTypeRef.current = { ...perTypeRef.current, [type]: { input: normalInput, facadeSettings } };
    savePerTypeStore(perTypeRef.current, storage.perType);
  }, [normalInput, facadeSettings, storage.perType, buildActive]);
  const houseFmt = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 });
  const [cutPlanOpen, setCutPlanOpen] = useState(false);
  const [highlightedPanel, setHighlightedPanel] = useState<number | null>(null);
  const [pinnedPanel, setPinnedPanel] = useState<number | null>(null);
  const [colorsAllWalls, setColorsAllWalls] = useState(false);
  const [activeOpening, setActiveOpening] = useState<string | null>(null);
  const [wallFocusTick, setWallFocusTick] = useState(0);
  /* Режим просмотра построенного дома: «План» показывает «План фасада», «3D» — «3D построенный дом». */
  const [buildView, setBuildView] = useState<"plan" | "3d">(() => {
    try {
      return localStorage.getItem(storage.buildView) === "3d" ? "3d" : "plan";
    } catch {
      return "plan";
    }
  });
  useEffect(() => {
    try { localStorage.setItem(storage.buildView, buildView); } catch {}
  }, [buildView, storage.buildView]);
  const svgRef = useRef<SVGSVGElement>(null);
  const planStickyRef = useRef<HTMLDivElement>(null);
  const { prices, status: priceStatus, updatedAt, refreshing, refresh, changed, checkedCount } = usePrices(SPEC_PRICE_SHEET);

  const selectedWallIndex = perimeter ? Math.min(perimeter.selected, Math.max(0, perimeter.points.length - 1)) : 0;
  /* В режиме «Построить» у каждой стены своя форма верха: без фронтона, с фронтоном или с ломаным фронтоном. */
  const geometry = useMemo(
    () => (buildActive && perimeter ? sidingWallGeometry(perimeter, selectedWallIndex) : getGableGeometry(input, facadeSettings)),
    [buildActive, perimeter, selectedWallIndex, input, facadeSettings],
  );
  /* Раскладка H-профиля активного фасада: в режиме «Построить» у каждой стены своя,
     по умолчанию для всей страницы — «Самый выгодный». */
  const selectedWallPlacement = buildActive && perimeter
    ? sidingWallHPlacement(perimeter, selectedWallIndex)
    : facadeSettings.hPlacement;
  /* Позиции швов H-профиля: «Самый выгодный» минимизирует остатки, «Симметрично» даёт зеркальную раскладку */
  /* «Самый выгодный»: считаются варианты «Симметрично», «Слева» и «Справа», выбирается самый дешёвый
     по сумме спецификации (цены из Google-таблицы); при равной цене — меньше панелей. */
  const seamPositions = useMemo(() => {
    return sidingSeams(input, geometry, selectedWallPlacement, prices);
  }, [input, geometry, selectedWallPlacement, prices]);
  const calc = useMemo(
    () => calcTestFacade(input, geometry, selectedWallPlacement, seamPositions),
    [input, geometry, selectedWallPlacement, seamPositions],
  );
  const standaloneGable = !(buildActive && perimeter) && (facadeSettings.mode === "gable" || facadeSettings.mode === "broken-gable");
  useEffect(() => {
    if (features.stickyPlan && planStickyRef.current) planStickyRef.current.scrollTop = 0;
  }, [features.stickyPlan, buildActive, selectedWallIndex, perimeter?.included]);
  const facadeLabel =
    buildActive && perimeter
      ? `Стена ${selectedWallIndex + 1} · ${m2(input.facadeLength)} × ${m2(input.facadeHeight)} м`
      : facadeSettings.mode === "gable"
        ? "Фронтон"
        : facadeSettings.mode === "broken-gable"
          ? "Ломаный фронтон"
          : facadeSettings.sideGable.shape === "none"
            ? "Фасад без фронтона"
            : facadeSettings.sideGable.shape === "broken"
              ? "Фасад с ломаным фронтоном"
              : "Фасад с фронтоном";
  /* Блок «Тип фасада»: «Одна стена» и «Построить»; в «Одна стена» доступны 5 вариантов,
     в «Построить» — 3 варианта («Без фронтона», «С фронтоном», «С ломаным фронтоном») для выбранной стены. */
  const gableType = getGableType(facadeSettings);
  const selectedWallGable = buildActive && perimeter ? sidingWallGable(perimeter, selectedWallIndex) : null;
  const activeGableType: GableType = selectedWallGable
    ? selectedWallGable.shape === "broken"
      ? "with-broken"
      : selectedWallGable.shape === "gable"
        ? "with-gable"
        : "none"
    : gableType;

  const selectSingleWall = () => {
    setPlanZoomed(false);
    setBuildActive(false);
    setPerimeter((previous) => (previous ? { ...previous, active: false } : previous));
    setPerimeterOpen(false);
    setPlanView("side1");
  };

  const updateSelectedWallGable = (changes: Partial<SideGableParameters>) => {
    setPerimeter((current) => {
      if (!current) return current;
      const idx = Math.min(current.selected, Math.max(0, current.points.length - 1));
      const lengths = sidingWallLengths(current.points);
      const nextGables = current.points.map((_, wallIndex) => {
        const existing = sidingWallGable(current, wallIndex);
        return wallIndex === idx
          ? sanitizeWallGable({ ...existing, ...changes }, lengths[wallIndex] ?? 3)
          : existing;
      });
      const withGables: SidingPerimeter = { ...current, wallGables: nextGables };
      const nextWallGeom = sidingWallGeometry(withGables, idx);
      const wallLength = Math.max(0.2, lengths[idx] ?? 3);
      const wallHeight = clampWallHeight(current.heights[idx]);
      const nextWallInputs = current.wallInputs
        ? current.wallInputs.map((wall, wallIndex) => {
          if (wallIndex !== idx) return wall;
          return {
            ...wall,
            openings: wall.openings.map((opening) => {
              if (nextWallGeom && opening.kind === "window") {
                const clamped = clampOpening(opening, wallLength, nextWallGeom.totalHeight);
                return clampGableOpening(clamped, nextWallGeom, clamped);
              }
              return clampOpening(opening, wallLength, wallHeight);
            }),
          };
        })
        : undefined;
      return { ...withGables, ...(nextWallInputs ? { wallInputs: nextWallInputs } : {}) };
    });
  };

  const chooseGableType = (type: GableType) => {
    setPlanZoomed(false);
    /* В режиме «Построить» 3 кнопки меняют форму выбранной стены, не выходя из периметра. */
    if (buildActive && perimeter && (type === "none" || type === "with-gable" || type === "with-broken")) {
      const shape: SideGableShape = type === "none" ? "none" : type === "with-broken" ? "broken" : "gable";
      updateSelectedWallGable({ shape });
      setPlanView("side1");
      return;
    }
    const wasBuilt = buildActive;
    setBuildActive(false);
    setPerimeter((previous) => (previous ? { ...previous, active: false } : previous));
    setPerimeterOpen(false);
    const currentType = getGableType(facadeSettings);
    if (wasBuilt && type === currentType) {
      setPlanView("side1");
      return;
    }
    if (!wasBuilt && type !== currentType) {
      perTypeRef.current = { ...perTypeRef.current, [currentType]: { input: normalInput, facadeSettings } };
      savePerTypeStore(perTypeRef.current, storage.perType);
    }
    const saved = type !== currentType ? perTypeRef.current[type] : undefined;
    if (saved) {
      /* У этого типа уже есть свои значения — восстанавливаем их, стандартные не подставляем */
      setFacadeSettings(applyGableType(sanitizeTestFacade(saved.facadeSettings), type));
      setNormalInput(saved.input);
      setPlanView("side1");
      return;
    }
    setFacadeSettings((previous) => applyGableType(previous, type));
    /* Стандарт для вариантов со стеной: бежевый сайдинг, коричневые доборные элементы,
       окно и дверь с J профилем. Отдельные фронтоны цветов не меняют. */
    if (type === "none" || type === "with-gable" || type === "with-broken") {
      setNormalInput((previous) => {
        const withColors = withStandardFacadeColors(previous);
        const L = withColors.facadeLength;
        const H = withColors.facadeHeight;
        /* Стандартные проёмы: окно 1,2×1,4 м, 0,9 м от земли, 1 м слева;
           дверь 0,9×2,1 м, от земли, 1,5 м справа */
        const stamp = Date.now();
        const win: FacadeOpening = {
          id: `o-${stamp}-w`,
          kind: "window",
          trim: "j",
          width: 1.2,
          height: 1.4,
          x: 1,
          y: 0.9,
        };
        const door: FacadeOpening = {
          id: `o-${stamp}-d`,
          kind: "door",
          trim: "j",
          width: 0.9,
          height: 2.1,
          x: Math.max(0, L - 1.5 - 0.9),
          y: 0,
        };
        return {
          ...withColors,
          /* Страница «Тест»: стандартный фасад без окон и дверей (features.defaultOpenings = false) */
          openings: features.defaultOpenings ? [clampOpening(win, L, H), clampOpening(door, L, H)] : [],
        };
      });
    }
    /* «Фронтон» и «Ломаный фронтон»: стандартное окно 1×1 м, 0,3 м от низа, 2,5 м слева и справа
       (по центру основания; при ширине 6 м отступы ровно 2,5 м) */
    if (type === "gable" || type === "broken-gable") {
      const next = applyGableType(facadeSettings, type);
      const g = getGableGeometry(normalInput, next);
      const w = g ? g.width : 6;
      const base: FacadeOpening = {
        id: `o-${Date.now()}`,
        kind: "window",
        trim: "j",
        width: 1,
        height: 1,
        x: Math.round(Math.max(0, (w - 1) / 2) * 100) / 100,
        y: 0.3,
      };
      /* Страница «Тест»: стандартный фронтон без окна (features.defaultOpenings = false) */
      setNormalInput((previous) => ({
        ...previous,
        openings: features.defaultOpenings ? [g ? clampGableOpening(base, g, base) : base] : [],
      }));
    }
    setPlanView("side1");
  };
  /* БЛОК: Раскладка H-профиля для активного фасада (setHPlacementFor)
   * ЗА ЧТО ОТВЕЧАЕТ: В режиме «Построить» меняет раскладку только выбранной стены
     (у каждой стены своё значение, по умолчанию «Самый выгодный»); в «Одна стена» — общую раскладку. */
  const setHPlacementFor = (placement: HProfilePlacement) => {
    if (buildActive && perimeter) {
      setPerimeter((current) => current ? {
        ...current,
        wallHPlacements: current.points.map((_, index) =>
          index === Math.min(current.selected, Math.max(0, current.points.length - 1))
            ? placement
            : sidingWallHPlacement(current, index)),
      } : current);
      return;
    }
    setHPlacement(placement);
  };

  /* Правки формы уходят в активный режим: в «Построить» — в фронтон выбранной стены, в «Одна стена» — в facadeSettings */
  const patchGable = (changes: Partial<SideGableParameters & BrokenGableParameters>) => {
    if (buildActive && perimeter) {
      updateSelectedWallGable(changes);
      return;
    }
    setFacadeSettings((previous) => {
      const key =
        previous.mode === "broken-gable" ? "brokenGable" : previous.mode === "gable" ? "gable" : "sideGable";
      return sanitizeTestFacade({ ...previous, [key]: { ...previous[key], ...changes } });
    });
  };
  const setHPlacement = (hPlacement: HProfilePlacement) =>
    setFacadeSettings((previous) => ({ ...previous, hPlacement }));
  useEffect(() => {
    saveTestFacade(facadeSettings, storage.facade);
  }, [facadeSettings, storage.facade]);

  useEffect(() => {
    if (buildActive) return;
    setFacadeSettings((previous) => {
      const apexOffset = clampApexOffset(previous.sideGable.apexOffset, input.facadeLength);
      return apexOffset === previous.sideGable.apexOffset ? previous
        : { ...previous, sideGable: { ...previous.sideGable, apexOffset } };
    });
  }, [input.facadeLength, buildActive]);
  const unifiedColors = useMemo(() => getUnifiedSidingColors(calc.table), [calc.table]);

  /* БЛОК: Цвета сайдинга из админки | ЗА ЧТО ОТВЕЧАЕТ: Применяет к кружкам цветов каждого материала видимость и порядок, заданные в «Администрирование» → «Настройка страниц» → «Сайдинг» | ОТКУДА ДАННЫЕ: settings.calculators.siding.colors (отдельный список для панели и каждой доборной планки) */
  const sidingSettings = useSiteSettings().calculators.siding;
  const colorAppliers = useMemo(() => {
    const map = sidingSettings.colors ?? {};
    const make = (options: SidingColorOption[]) => {
      if (!options.length) return null;
      const enabled = new Set(options.filter((item) => item.enabled).map((item) => item.id));
      const rank = new Map(options.map((item, index) => [item.id, index] as const));
      return (list: readonly SidingColor[]) => {
        const filtered = list.filter((item) => enabled.has(item.id));
        const base = filtered.length ? filtered : list;
        return [...base].sort((a, b) => (rank.get(a.id) ?? 999) - (rank.get(b.id) ?? 999));
      };
    };
    return (part: SidingColorPartKey) => make(map[part] ?? []);
  }, [sidingSettings.colors]);
  const applyColorSettings = (part: SidingColorPartKey, list: readonly SidingColor[]): SidingColor[] => {
    const apply = colorAppliers(part);
    return apply ? apply(list) : [...list];
  };

  // В режиме «Один цвет» сохраняем только оттенок, доступный для всех нужных товаров.
  // Например, околооконная планка бывает только белой и коричневой, а панели — не коричневые.
  useEffect(() => {
    if (input.singleColor && !unifiedColors.some((item) => item.id === input.colorId)) {
      setInput((prev) => (prev.singleColor ? { ...prev, colorId: "white" } : prev));
    }
  }, [input.singleColor, input.colorId, unifiedColors]);

  /* БЛОК: Автопереключение на доступный цвет, если выбранный оттенок скрыт в админке | ЗА ЧТО ОТВЕЧАЕТ: Цвет панели и цвета комплектующих не могут остаться на скрытом оттенке — подставляется первый видимый вариант | ОТКУДА ДАННЫЕ: applyColorSettings и список материалов SIDING_TRIM_PARTS */
  useEffect(() => {
    setInput((prev) => {
      let next = prev;
      const allowedPanel = applyColorSettings("panel", getAvailableSidingColors("panel"));
      const currentPanel = getSidingPanelColor(prev.colorId);
      const candidates = prev.singleColor
        ? allowedPanel.filter((item) => unifiedColors.some((option) => option.id === item.id))
        : allowedPanel;
      if (!candidates.some((item) => item.id === currentPanel.id)) {
        const fallback = candidates[0] ?? allowedPanel[0];
        if (fallback) next = { ...next, colorId: fallback.id };
      }
      const trim = normalizeTrimColors(next.trimColors);
      let trimChanged = false;
      for (const { key } of SIDING_TRIM_PARTS) {
        const allowedTrim = applyColorSettings(key, getAvailableSidingColors(key));
        const currentTrim = getSidingColor(trim[key] ?? DEFAULT_TRIM_COLORS[key]);
        if (!allowedTrim.some((item) => item.id === currentTrim.id)) {
          const fallback = allowedTrim[0];
          if (fallback) {
            trim[key] = fallback.id;
            trimChanged = true;
          }
        }
      }
      if (trimChanged) next = { ...next, trimColors: trim };
      return next;
    });
  }, [applyColorSettings, unifiedColors]);

  /* В режиме «Построить» спецификация суммирует включённые стены, а план остаётся планом выбранной стены. */
  const perimeterCalc = useMemo(
    () => buildActive && perimeter
      ? /* В «Построить» каждая стена считает раскладку H-профиля по своему значению. */
        calcSidingPerimeter(perimeter, normalInput, "optimal", prices)
      : null,
    [buildActive, perimeter, normalInput, prices],
  );
  const specRows = useMemo(
    () =>
      (perimeterCalc?.table ?? calc.table)
        .filter((r) => r.qty > 0)
        .map((r) => {
          const entry = r.art ? prices[r.art] : undefined;
          const price = entry?.price ?? 0;
          return { ...r, price, sum: Math.round(r.qty * price * 100) / 100, url: entry?.url, missing: !entry };
        }),
    [perimeterCalc, calc.table, prices],
  );
  const specTotal = specRows.reduce((sum, r) => sum + (r.missing ? 0 : r.sum), 0);
  const specMissing = specRows.filter((r) => r.missing).length;
  /* От площади фактической обшивки (без окон и дверей) — те же значения в карточке и на печати. */
  const facadeArea = perimeterCalc?.netArea ?? calc.netArea;
  const specPerM2 = facadeArea > 0 ? specTotal / facadeArea : 0;
  /* Те же строки, что в раскрытом блоке «Раскрой панелей», — их получает и экран, и печать. */
  const cuttingDetails = describeCutting(calc);

  useEffect(() => {
    setPlanZoomed(false);
  }, [input, facadeSettings, planView]);

  useEffect(() => {
    try {
      localStorage.setItem(storage.input, JSON.stringify(normalInput));
    } catch {}
  }, [normalInput, storage.input]);

  const set = <K extends keyof SidingInput>(key: K, value: SidingInput[K]) => {
    /* В режиме «Построить» запас один на весь периметр: он ложится на каждую стену, а не только на выбранную. */
    if (key === "sparePct" && buildActive && perimeter) {
      setPerimeter((current) => current ? {
        ...current,
        wallInputs: current.points.map((_, index) => ({
          ...sidingWallInput(current, index, normalInput),
          sparePct: value as number,
        })),
      } : current);
      return;
    }
    setInput((prev) => {
      const next = { ...prev, [key]: value };
      if (key === "facadeLength" || key === "facadeHeight") {
        next.openings = next.openings.map((o) => clampOpening(o, next.facadeLength, next.facadeHeight));
      }
      return next;
    });
  };

  /* Эффективная ширина фасада для ползунков проёмов. */
  const effWidth = geometry ? geometry.width : input.facadeLength;

  const patchOpening = (id: string, changes: Partial<FacadeOpening>) =>
    setInput((prev) => {
      const width = geometry ? geometry.width : prev.facadeLength;
      return {
        ...prev,
        openings: prev.openings.map((o) => {
          if (o.id !== id) return o;
          const height = geometry && o.kind === "window"
            ? geometry.totalHeight
            : geometry && geometry.mode === "side-gable"
              ? geometry.wallHeight
              : prev.facadeHeight;
          const clamped = clampOpening({ ...o, ...changes }, width, height);
          return geometry && o.kind === "window" ? clampGableOpening(clamped, geometry, clamped) : clamped;
        }),
      };
    });

  /* Ползунки положения окна учитывают не только основание, но и сужающийся к вершине контур кровли. */
  const openingMaxX = (o: FacadeOpening) => Math.max(0, effWidth - o.width);
  const openingXRange = (o: FacadeOpening) => {
    const max = openingMaxX(o);
    if (!geometry || o.kind !== "window") return { min: 0, max };
    const [bottomLeft, bottomRight] = gableSpanAtHeight(geometry, o.y);
    const [topLeft, topRight] = gableSpanAtHeight(geometry, o.y + o.height);
    const min = Math.min(max, Math.max(0, Math.ceil(Math.max(bottomLeft, topLeft) * 1000 - 1e-6) / 1000));
    const edge = Math.floor((Math.min(bottomRight, topRight) - o.width) * 1000 + 1e-6) / 1000;
    return { min, max: Math.max(min, Math.min(max, edge)) };
  };
  const openingMaxY = (o: FacadeOpening) => geometry && o.kind === "window"
    ? maxGableWindowY(geometry, o.width, o.height)
    : Math.max(0, input.facadeHeight - o.height);

  const addOpening = (kind: FacadeOpening["kind"], preset?: "standard" | "panoramic" | "entry") => {
    const width = geometry ? geometry.width : input.facadeLength;
    const height = geometry
      ? geometry.mode === "side-gable" ? Math.max(0.1, geometry.wallHeight) : Math.max(0.1, geometry.gableHeight)
      : input.facadeHeight;
    const base = createOpening(kind, width, height);
    const dimensions = preset === "panoramic" ? { width: 2.4, height: 2.1, y: 0.2 }
      : preset === "entry" ? { width: 1, height: 2.1, y: 0 } : {};
    const created = clampOpening({ ...base, ...dimensions, id: `o-${crypto.randomUUID()}` }, width, height);
    const opening = geometry && kind === "window" ? clampGableOpening(created, geometry, created) : created;
    setInput((prev) => ({ ...prev, openings: [...prev.openings, opening] }));
    setActiveOpening(opening.id);
  };

  const duplicateOpening = (opening: FacadeOpening) => {
    const copy = clampOpening({
      ...opening, id: `o-${crypto.randomUUID()}`,
      x: opening.x + opening.width + 0.1 <= effWidth - opening.width
        ? opening.x + opening.width + 0.1 : Math.max(0, opening.x - opening.width - 0.1),
    }, effWidth, geometry?.totalHeight ?? input.facadeHeight);
    const valid = geometry && copy.kind === "window" ? clampGableOpening(copy, geometry, copy) : copy;
    setInput((prev) => ({ ...prev, openings: [...prev.openings, valid] }));
    setActiveOpening(valid.id);
  };

  const removeOpening = (id: string) => {
    setInput((prev) => ({ ...prev, openings: prev.openings.filter((o) => o.id !== id) }));
    setActiveOpening((current) => current === id ? null : current);
  };

  /* БЛОК: Стены периметра — длины и индивидуальные высоты | ЗА ЧТО ОТВЕЧАЕТ: Данные для кнопок
     «Стена 1», «Стена 2»… и кнопок «Высота» в «Плане фасада» | ОТКУДА ДАННЫЕ: perimeter.points и perimeter.heights */
  const perimeterWalls = useMemo(() => {
    if (!perimeter) return [];
    return sidingWallLengths(perimeter.points).map((length, index) => ({
      length,
      height: clampWallHeight(perimeter.heights[index]),
      included: perimeter.included[index] !== false,
      gableShape: sidingWallGable(perimeter, index).shape,
    }));
  }, [perimeter]);

  const wallSelectionScroll = useRef<number | null>(null);
  useLayoutEffect(() => {
    const top = wallSelectionScroll.current;
    if (top === null) return;
    wallSelectionScroll.current = null;
    // Flush layout before restoring the viewport when the selected wall has a different number of openings.
    document.documentElement.getBoundingClientRect();
    if (Math.abs(window.scrollY - top) > 1) window.scrollTo({ top, behavior: "instant" });
  }, [selectedWallIndex, wallFocusTick]);

  const selectPerimeterWall = (index: number) => {
    if (!perimeter || index < 0 || index >= perimeterWalls.length) return;
    wallSelectionScroll.current = window.scrollY;
    const next = { ...perimeter, selected: index, active: true };
    setPerimeter(next);
    setBuildActive(true);
    setWallFocusTick((tick) => tick + 1);
    setPlanZoomed(false);
    setPlanView("side1");
  };

  /* Высота меняется только у своей стены; если она открыта, план фасада сразу пересчитывается. */
  const changeWallHeight = (index: number, value: number) => {
    const height = clampWallHeight(value);
    setPerimeter((current) => {
      if (!current) return current;
      const nextHeights = current.heights.map((old, wallIndex) => (wallIndex === index ? height : old));
      const previewPerimeter: SidingPerimeter = { ...current, heights: nextHeights };
      const wallGeom = sidingWallGeometry(previewPerimeter, index);
      return {
        ...current,
        heights: nextHeights,
        wallInputs: current.wallInputs?.map((wall, wallIndex) => wallIndex === index
          ? {
            ...wall,
            facadeHeight: height,
            openings: wall.openings.map((opening) => {
              if (wallGeom && opening.kind === "window") {
                const clamped = clampOpening(opening, wall.facadeLength, wallGeom.totalHeight);
                return clampGableOpening(clamped, wallGeom, clamped);
              }
              return clampOpening(opening, wall.facadeLength, height);
            }),
          }
          : wall),
      };
    });
  };

  /* Длина выбранной стены в режиме «Построить»: перестраивает ортогональный контур, сохраняя 90° и замкнутость. */
  const changeWallLength = (index: number, value: number) => {
    const targetLen = Math.round(Math.min(100, Math.max(0.5, value)) * 100) / 100;
    setPerimeter((current) => {
      if (!current || index < 0 || index >= current.points.length) return current;
      const resized = resizePolygonEdge(
        current.points,
        current.points.map(() => false),
        index,
        targetLen,
      );
      if (!resized.ok || !isValidSidingPerimeter(resized.points)) return current;
      if (signedPolygonArea(resized.points) <= 0) return current;
      const nextLengths = sidingWallLengths(resized.points);
      const nextGables = current.wallGables
        ? resized.points.map((_, wallIndex) => sanitizeWallGable(current.wallGables?.[wallIndex], nextLengths[wallIndex] ?? 3))
        : undefined;
      const previewPerimeter: SidingPerimeter = {
        ...current,
        points: resized.points,
        ...(nextGables ? { wallGables: nextGables } : {}),
      };
      const nextWallInputs = current.wallInputs
        ? current.wallInputs.map((wall, wallIndex) => {
          const wallLength = Math.max(0.2, nextLengths[wallIndex] ?? wall.facadeLength);
          const wallHeight = clampWallHeight(current.heights[wallIndex]);
          const wallGeom = sidingWallGeometry(previewPerimeter, wallIndex);
          return {
            ...wall,
            facadeLength: wallLength,
            openings: wall.openings.map((opening) => {
              if (wallGeom && opening.kind === "window") {
                const clamped = clampOpening(opening, wallLength, wallGeom.totalHeight);
                return clampGableOpening(clamped, wallGeom, clamped);
              }
              return clampOpening(opening, wallLength, wallHeight);
            }),
          };
        })
        : undefined;
      return {
        ...previewPerimeter,
        ...(nextWallInputs ? { wallInputs: nextWallInputs } : {}),
      };
    });
  };

  const togglePerimeterWall = (index: number) => {
    setPerimeter((current) => current ? {
      ...current,
      included: current.included.map((included, wallIndex) => wallIndex === index ? !included : included),
    } : current);
  };

  const openPerimeterBuilder = () => {
    setPerimeterOpen(true);
    if (perimeter && perimeter.points.length >= 3) {
      /* Сохранённый периметр уже есть — сразу показываем его стены, не дожидаясь повторного сохранения. */
      const index = Math.min(perimeter.selected, perimeter.points.length - 1);
      const next = { ...perimeter, selected: index, active: true };
      setPerimeter(next);
      setBuildActive(true);
    }
  };

  const handlePerimeterApply = (contour: CustomRoomContour) => {
    const heights = heightsForPoints(contour.points, perimeter);
    const selected = Math.max(0, Math.min(perimeter?.selected ?? 0, contour.points.length - 1));
    const lengths = sidingWallLengths(contour.points);
    const wallGables = contour.points.map((_, index) =>
      sanitizeWallGable(
        perimeter && index < perimeter.points.length ? sidingWallGable(perimeter, index) : undefined,
        lengths[index] ?? 3,
      ),
    );
    const wallHPlacements = contour.points.map((_, index) =>
      perimeter && index < perimeter.points.length
        ? sidingWallHPlacement(perimeter, index)
        : "optimal",
    );
    const candidate = sanitizeSidingPerimeter({
      points: contour.points,
      heights,
      included: contour.points.map((_, index) => perimeter?.included[index] !== false),
      wallGables,
      wallHPlacements,
      wallInputs: contour.points.map((_, index) => {
        const previous = perimeter && index < perimeter.points.length
          ? sidingWallInput(perimeter, index, normalInput)
          : { ...normalInput, openings: index === selected ? normalInput.openings : [] };
        return {
          ...previous,
          facadeLength: lengths[index],
          facadeHeight: heights[index],
        };
      }),
      selected,
      active: true,
    });
    if (!candidate) return;
    setPerimeter(candidate);
    setBuildActive(true);
    setPerimeterOpen(false);
    setPlanZoomed(false);
    setPlanView("side1");
  };

  const perimeterContour = useMemo<CustomRoomContour | null>(
    () => (perimeter
      ? { points: perimeter.points.map((point) => ({ ...point })), lockedEdges: perimeter.points.map(() => false) }
      : null),
    [perimeter],
  );

  const color = getSidingPanelColor(input.colorId);
  /* Кнопки стен нужны в обоих режимах просмотра: ими выбирают и исключают стены. */
  const wallSwitcher = buildActive && perimeter && perimeterWalls.length > 0 ? (
    <SidingWallSwitcher
      walls={perimeterWalls}
      selected={selectedWallIndex}
      onSelect={selectPerimeterWall}
      onToggleIncluded={togglePerimeterWall}
      onEdit={openPerimeterBuilder}
      compact={dense}
    />
  ) : null;
  /* «3D построенный дом» занимает место «Плана фасада»: показывается ровно один блок предпросмотра. */
  const build3dPerimeter = variant === "siding" && buildActive && perimeter && buildView === "3d" ? perimeter : null;
  const totalColor = (() => {
    if (!perimeterCalc || !perimeter) return color.name;
    const names = new Set(perimeter.points.flatMap((_, index) => perimeter.included[index] === false
      ? [] : [getSidingPanelColor(sidingWallInput(perimeter, index, normalInput).colorId).name]));
    return names.size > 1 ? "Разные цвета" : [...names][0] ?? "—";
  })();
  const hColor = getTrimColor(input, "hProfile");
  const jColor = getTrimColor(input, "jProfile");
  const jambColor = getTrimColor(input, "jamb");

  const setTrimColor = (part: SidingTrimPart, colorId: string) =>
    setInput((prev) => ({ ...prev, trimColors: { ...normalizeTrimColors(prev.trimColors), [part]: colorId } }));

  /* БЛОК: Переключатель «Все стены» в блоке «Цвета» (chooseColor)
   * ЗА ЧТО ОТВЕЧАЕТ: В режиме «Построить» при включённом переключателе выбранный цвет сайдинга или доборного
   *   элемента ставится сразу на всех стенах периметра; при выключенном меняется только открытая стена.
   * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: colorsAllWalls и настройки стен perimeter.wallInputs.
   * КАК ИЗМЕНИТЬ: Подпись переключателя — в блоке «Цвета» ниже. */
  const chooseColor = (part: "panel" | SidingTrimPart, colorId: string) => {
    if (buildActive && perimeter && colorsAllWalls) {
      setPerimeter((current) => current ? {
        ...current,
        wallInputs: current.points.map((_, index) => {
          const wall = sidingWallInput(current, index, normalInput);
          return part === "panel"
            ? { ...wall, colorId }
            : { ...wall, trimColors: { ...normalizeTrimColors(wall.trimColors), [part]: colorId } };
        }),
      } : current);
      return;
    }
    if (part === "panel") set("colorId", colorId);
    else setTrimColor(part, colorId);
  };

  /* Печать: как на странице «Грильято» — системное окно печати открывается сразу, без новой вкладки.
     В режиме «Построить» печатаются отдельные листы: схема и раскрой каждой учитываемой стены по порядку номеров,
     а последним листом — «Итого материалы» всех стен. */
  const handlePrint = () => {
    if (buildActive && perimeter && perimeterCalc) {
      const walls = perimeter.points.flatMap((_, index) => {
        if (perimeter.included[index] === false) return [];
        const wallInput = sidingWallInput(perimeter, index, normalInput);
        const wallGeometry = sidingWallGeometry(perimeter, index);
        /* У каждой стены своя раскладка H-профиля. */
        const wallPlacement = sidingWallHPlacement(perimeter, index);
        const seams = sidingSeams(wallInput, wallGeometry, wallPlacement, prices);
        const wallCalc = calcTestFacade(wallInput, wallGeometry, wallPlacement, seams);
        const svg = renderSvgMarkup(
          wallGeometry
            ? createElement(GableFacadeScheme, {
              calc: wallCalc,
              input: wallInput,
              geometry: wallGeometry,
              seams,
              svgRef: { current: null },
            })
            : createElement(FacadeScheme, {
              calc: wallCalc,
              input: wallInput,
              svgRef: { current: null },
              seams,
            }),
        );
        const shapeSuffix = wallGeometry
          ? wallGeometry.shape === "broken"
            ? ` · ломаный фронтон ${m2(wallGeometry.gableHeight)} м`
            : ` · фронтон ${m2(wallGeometry.gableHeight)} м`
          : "";
        return [{
          number: index + 1,
          calc: wallCalc,
          svg,
          colorName: getSidingPanelColor(wallInput.colorId).name,
          subtitle: `Левый край: ${EDGE_LABELS[wallInput.leftEdge]} · правый край: ${EDGE_LABELS[wallInput.rightEdge]}${shapeSuffix}`,
          cuttingDetails: describeCutting(wallCalc),
        }];
      });
      const excluded = perimeter.included.flatMap((included, index) => included ? [] : [index + 1]);
      const ok = printSidingPerimeterOverlay(walls, {
        title: "Итого материалы",
        subtitle: `Стены в расчёте: ${walls.map((wall) => wall.number).join(", ")}${excluded.length > 0 ? ` · не учитываются: ${excluded.join(", ")}` : ""}`,
        params: [
          { label: "Стен в расчёте", value: `${perimeterCalc.includedCount} из ${perimeterWalls.length}` },
          { label: "Площадь обшивки", value: `${m2(facadeArea)} м²` },
          { label: "Позиций в смете", value: String(specRows.length) },
          { label: "Цена за м²", value: fmtMoney(specPerM2) },
          { label: "Цвет фасада", value: totalColor },
        ],
        specification: { rows: specRows, total: specTotal, perM2: specPerM2, cuttingDetails: [] },
      });
      setPrintError(!ok);
      return;
    }
    const ok = printSidingOverlay(calc, svgRef.current?.outerHTML ?? "", color.name, {
      title: `${facadeLabel} · ПВХ сайдинг`,
      specification: {
        rows: specRows,
        total: specTotal,
        perM2: specPerM2,
        cuttingDetails,
      },
    });
    setPrintError(!ok);
  };

  const placementControl = (
    <HProfilePlacementControl
      value={selectedWallPlacement}
      seams={seamPositions}
      onChange={setHPlacementFor}
      options={features.centerPlacement ? TEST_H_PROFILE_PLACEMENTS : undefined}
      dense={dense}
      badge={buildActive && perimeter ? `Стена ${selectedWallIndex + 1}` : undefined}
    />
  );

  return (
    <section
      id="calc"
      className={cn(
        dc("scroll-mt-[130px] py-12 lg:py-16", "scroll-mt-[130px] py-5 lg:py-7"),
        background === "white" ? "bg-white" : "bg-smoke",
        dense && "calc-dense",
        "calc-studio-section",
      )}
      data-calculator={variant === "siding" ? "siding" : "test-facade"}
    >
      <div className="mx-auto max-w-[1400px] px-4 lg:px-8">
        {/* БЛОК: Заголовок калькулятора | ЗА ЧТО ОТВЕЧАЕТ: Шапка раздела расчёта | КАК ИЗМЕНИТЬ: Текст заголовка — в <h2> */}
        <motion.div
          initial={{ opacity: 0, y: 22 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.65, ease }}
          className={dc("mb-8", "mb-4")}
        >
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <div className={dc("mb-2 text-[12.5px]", "mb-1 text-[11px]") + " font-extrabold uppercase tracking-[0.18em] text-graphite/45"}>
                Калькулятор · Фасад
              </div>
              <h2 className={dc("text-[32px] font-black leading-[1.02] tracking-[-0.01em] lg:text-[46px]", "text-[24px] font-black leading-[1.05] tracking-[-0.01em] lg:text-[30px]")}>
                Расчёт ПВХ сайдинга
              </h2>
            </div>
          </div>
        </motion.div>

        <div className={cn("grid items-start lg:grid-cols-[400px_minmax(0,1fr)] xl:grid-cols-[440px_minmax(0,1fr)]", dc("gap-5", "gap-3"))}>
          {/* БЛОК: Левая колонка — размеры фасада, запас %, верхняя планка, края и редактор проёмов | ЗА ЧТО ОТВЕЧАЕТ: Все элементы ввода пользователя | ОТКУДА ДАННЫЕ: Состояние input | КАК ИЗМЕНИТЬ: Стандартные размеры добавляемых окон/дверей меняются в createOpening() в src/data/siding.ts */}
          <motion.div
            initial={{ opacity: 0, y: 26 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.7, ease }}
            className={dc(
              variant === "siding"
                ? "calc-input-panel calc-input-panel--clean space-y-5 rounded-3xl border border-line bg-white p-5 shadow-[0_8px_28px_rgba(20,25,27,0.06)] lg:p-6"
                : "calc-input-panel space-y-6 rounded-3xl border border-line bg-white p-5 shadow-[0_2px_20px_rgba(20,25,27,0.05)] lg:p-6",
              variant === "siding"
                ? "calc-input-panel--clean space-y-3 rounded-2xl border border-line bg-white p-3 shadow-[0_4px_18px_rgba(20,25,27,0.05)] lg:p-4"
                : "space-y-3 rounded-2xl border border-line bg-white p-3 shadow-[0_2px_20px_rgba(20,25,27,0.05)] lg:p-4",
            )}
          >
            {variant === "siding" && <div className="flex items-center justify-between gap-3 px-1">
              <h3 className="text-[15px] font-black tracking-tight text-graphite">Настройки проекта</h3>
              <div className="flex items-center gap-1">
                <button type="button" aria-label="Отменить изменение" title="Отменить" disabled={!history.current.past.length}
                  onClick={() => travelHistory("undo")} className="grid size-8 place-items-center rounded-lg border border-line hover:bg-smoke disabled:opacity-35"><Undo2 size={15}/></button>
                <button type="button" aria-label="Повторить изменение" title="Повторить" disabled={!history.current.future.length}
                  onClick={() => travelHistory("redo")} className="grid size-8 place-items-center rounded-lg border border-line hover:bg-smoke disabled:opacity-35"><Redo2 size={15}/></button>
              </div>
            </div>}
            <div id="siding-wall-settings" className={variant === "siding" ? cn("rounded-2xl border border-white bg-white p-3.5 shadow-[0_2px_8px_rgba(20,25,27,0.035)]", dc("space-y-5", "space-y-2.5")) : undefined}>
            {gableType && (
              <div>
                <GableFields
                  geometry={geometry}
                  gableType={activeGableType}
                  onGableType={chooseGableType}
                  onWidth={(width) => patchGable({ width })}
                  onHeight={(height) => patchGable({ height })}
                  onOffset={(apexOffset) => patchGable({ apexOffset })}
                  onBreakHeight={(breakHeight) => patchGable({ breakHeight })}
                  onBreakInset={(breakInset) => patchGable({ breakInset })}
                  buildActive={Boolean(buildActive && perimeter)}
                  onSingleWall={selectSingleWall}
                  onBuild={openPerimeterBuilder}
                  perimeterWalls={perimeterWalls.length}
                />

                {/* БЛОК: Вид построенного дома | ЗА ЧТО ОТВЕЧАЕТ: Кнопки «План» и «3D» переключают
                    блок предпросмотра между «Планом фасада» и «3D построенный дом» (дом без кровли, открыт сверху) |
                    ОТКУДА ДАННЫЕ: buildView */}
                {buildActive && perimeter && variant === "siding" && (
                  <div className="mt-3">
                    <div className={dc("text-[12px]", "text-[11px]") + " mb-1.5 font-extrabold uppercase tracking-wider text-graphite/50"}>
                      Вид
                    </div>
                    <div
                      className="grid grid-cols-2 gap-1 rounded-xl bg-smoke p-1"
                      role="group"
                      aria-label="Вид построенного дома: план фасада или 3D-осмотр"
                      data-testid="siding-build-view"
                    >
                      <button
                        type="button"
                        aria-pressed={buildView === "plan"}
                        onClick={() => setBuildView("plan")}
                        className={cn(
                          "inline-flex min-h-8 items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-[12px] font-extrabold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pro",
                          buildView === "plan"
                            ? "bg-graphite text-white shadow-sm"
                            : "text-graphite/65 hover:bg-white hover:text-graphite",
                        )}
                      >
                        <LayoutGrid size={13.5} strokeWidth={2.4} className={buildView === "plan" ? "text-pro" : "text-graphite/45"} />
                        План
                      </button>
                      <button
                        type="button"
                        aria-pressed={buildView === "3d"}
                        onClick={() => setBuildView("3d")}
                        className={cn(
                          "inline-flex min-h-8 items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-[12px] font-extrabold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pro",
                          buildView === "3d"
                            ? "bg-graphite text-white shadow-sm"
                            : "text-graphite/65 hover:bg-white hover:text-graphite",
                        )}
                      >
                        <Box size={13.5} strokeWidth={2.4} className={buildView === "3d" ? "text-pro" : "text-graphite/45"} />
                        3D
                      </button>
                    </div>

                  </div>
                )}

                {buildActive && perimeterContour && (
                  <div className="mt-3" data-testid="siding-perimeter-preview">
                    <RoomContourMiniPreview
                      contour={perimeterContour}
                      compact={dense}
                      edgeLabels="number"
                      selectedEdge={selectedWallIndex}
                      excludedEdges={perimeter?.included.flatMap((included, index) => included ? [] : [index])}
                      onEdit={openPerimeterBuilder}
                    />
                  </div>
                )}

                {/* БЛОК: «Форма стены» в режиме «Построить» — под блоком изменения периметра */}
                {buildActive && perimeter && (
                  <div className="mt-3">
                    <WallShapeSwitch
                      value={activeGableType}
                      onChange={chooseGableType}
                      selectedWallNumber={selectedWallIndex + 1}
                    />
                  </div>
                )}
              </div>
            )}

            {/* БЛОК: Размеры фасада | Порядок: длина, общая высота (сразу под длиной), высота фасада,
                высота фронтона, а для ломаного — излом и смещение вершины под высотой фронтона.
                Работает одинаково в режиме «Одна стена» и для выбранной стены в режиме «Построить». */}
            {!standaloneGable && (
              <div
                className={dc("space-y-5 border-t border-line pt-5", "space-y-2 border-t border-line pt-3")}
                data-testid={buildActive && perimeter ? "siding-wall-dimensions" : undefined}
              >
                <div className={dc("text-[12px]", "text-[11px]") + " flex items-baseline justify-between gap-2 font-extrabold uppercase tracking-wider text-graphite/50"}>
                  <span>Размеры</span>
                  {buildActive && perimeter && (
                    <span className="tabular text-graphite/60">Стена {selectedWallIndex + 1}</span>
                  )}
                </div>
                <div className={cn(dense ? "grid grid-cols-2 gap-x-3 gap-y-2" : "space-y-5")}>
                  <SidingField
                    compact={dense}
                    label="Длина фасада"
                    value={input.facadeLength}
                    min={0.5}
                    max={100}
                    onChange={(v) =>
                      buildActive && perimeter
                        ? changeWallLength(selectedWallIndex, Math.min(100, Math.max(0.5, v)))
                        : set("facadeLength", Math.min(100, Math.max(0.5, v)))
                    }
                    icon={MoveHorizontal}
                  />
                  {geometry && (
                    <SidingField
                      compact={dense}
                      label="Общая высота"
                      value={geometry.totalHeight}
                      min={Math.round((geometry.wallHeight + (geometry.shape === "broken" ? 0.3 : 0.1)) * 100) / 100}
                      max={geometry.wallHeight + 20}
                      onChange={(v) =>
                        patchGable({
                          height: Math.max(geometry.shape === "broken" ? 0.3 : 0.1, Math.min(20, v - geometry.wallHeight)),
                        })
                      }
                      icon={MoveVertical}
                    />
                  )}
                  <SidingField
                    compact={dense}
                    label="Высота фасада"
                    value={input.facadeHeight}
                    min={0.5}
                    max={100}
                    onChange={(v) =>
                      buildActive && perimeter
                        ? changeWallHeight(selectedWallIndex, Math.min(100, Math.max(0.5, v)))
                        : set("facadeHeight", Math.min(100, Math.max(0.5, v)))
                    }
                    icon={MoveVertical}
                  />
                  {geometry && (
                    <>
                      <SidingField
                        compact={dense}
                        label="Высота фронтона"
                        value={geometry.gableHeight}
                        min={geometry.shape === "broken" ? 0.3 : 0.1}
                        max={20}
                        onChange={(v) =>
                          patchGable({ height: Math.max(geometry.shape === "broken" ? 0.3 : 0.1, Math.min(20, v)) })
                        }
                        icon={MoveVertical}
                      />
                      <div
                        className={cn(dense ? "col-span-2" : undefined, "space-y-2")}
                        data-testid={buildActive && perimeter ? "siding-wall-gable-settings" : undefined}
                      >
                        {geometry.shape === "broken" && (
                          <BreakControls
                            compact={dense}
                            geometry={geometry}
                            onBreakHeight={(breakHeight) => patchGable({ breakHeight })}
                            onBreakInset={(breakInset) => patchGable({ breakInset })}
                          />
                        )}
                        <ApexOffsetControl
                          compact={dense}
                          geometry={geometry}
                          onOffset={(apexOffset) => patchGable({ apexOffset })}
                        />
                      </div>
                    </>
                  )}
                </div>
              </div>
            )}

            {/* БЛОК: Компактный редактор проёмов | ЗА ЧТО ОТВЕЧАЕТ: На стене — окна и двери; на отдельных фронтонах
                («Фронтон», «Ломаный фронтон») — только окна, вписанные в контур кровли (дверь не добавляется).
                Все три размера (ширина, высота, от земли) стоят в одной строке, бегунки уплотнены, карточку можно свернуть. */}
            <div data-testid="siding-openings-block" className="border-t border-line pt-3">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[14px] font-extrabold text-graphite">
                  <AppWindow size={16} strokeWidth={2.2} className="text-graphite/55" />
                  {standaloneGable ? "Окна" : "Окна и двери"}
                </div>
                <div className="flex items-center gap-1">
                  <span className="rounded-md bg-smoke px-1.5 py-0.5 text-[10.5px] font-bold tabular text-graphite/60">
                    {calc.openings.length} шт
                  </span>
                  <button
                    type="button"
                    onClick={() => addOpening("window")}
                    className="inline-flex h-9 min-w-[84px] items-center justify-center gap-1 rounded-lg border border-line bg-white px-2 text-[12px] font-bold text-graphite transition-colors hover:border-pro hover:bg-pro/10"
                  >
                    <Plus size={11.5} strokeWidth={2.6} />
                    Окно
                  </button>
                  {!standaloneGable && (
                    <button
                      type="button"
                      onClick={() => addOpening("door")}
                      className="inline-flex h-9 min-w-[84px] items-center justify-center gap-1 rounded-lg border border-line bg-white px-2 text-[12px] font-bold text-graphite transition-colors hover:border-pro hover:bg-pro/10"
                    >
                      <Plus size={11.5} strokeWidth={2.6} />
                      Дверь
                    </button>
                  )}
                </div>
              </div>

              <label className="mb-2 flex items-center gap-2 text-xs font-semibold text-graphite/65">
                Шаблон
                <select value="" onChange={(event) => {
                  const value = event.target.value as "standard" | "panoramic" | "entry";
                  if (value) addOpening(value === "entry" ? "door" : "window", value);
                }} className="h-8 min-w-0 flex-1 rounded-lg border border-line bg-white px-2 text-graphite">
                  <option value="">Добавить по шаблону</option>
                  <option value="standard">Стандартное окно · 1 × 1 м</option>
                  <option value="panoramic">Панорамное окно · 2,4 × 2,1 м</option>
                  {!standaloneGable && <option value="entry">Входная дверь · 1 × 2,1 м</option>}
                </select>
              </label>
              {calc.openings.length > 0 && (
                <div className="space-y-1.5">
                  {calc.openings.map((o, i) => {
                    const xRange = openingXRange(o);
                    const maxY = openingMaxY(o);
                    const collapsed = activeOpening !== o.id;
                    const centered = Math.abs(o.x - (xRange.min + xRange.max) / 2) < 0.005;
                    return (
                      <div
                        key={o.id}
                        data-testid={`siding-opening-card-${i}`}
                        className={cn("rounded-xl border bg-white p-2.5", collapsed ? "border-line" : "border-graphite/25 shadow-sm")}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <button type="button" onClick={() => setActiveOpening(collapsed ? o.id : null)}
                            aria-expanded={!collapsed} className="flex min-w-0 items-center gap-1.5 text-left">
                            <span className="grid h-5 w-5 shrink-0 place-items-center rounded-md bg-graphite text-[10.5px] font-black text-white">
                              {openingLetter(i)}
                            </span>
                            <span className="inline-flex items-center gap-1 rounded-md border border-line bg-white px-1.5 py-0.5 text-[10.5px] font-extrabold text-graphite">
                              {o.kind === "window" ? (
                                <AppWindow size={10.5} strokeWidth={2.4} className="text-graphite/45" />
                              ) : (
                                <DoorOpen size={10.5} strokeWidth={2.4} className="text-graphite/45" />
                              )}
                              {o.kind === "window" ? "Окно" : "Дверь"}
                            </span>
                            <span className="truncate text-[10.5px] font-semibold tabular text-graphite/50">
                                {m2(o.width)} × {m2(o.height)} м · {m2(o.y)} м
                            </span>
                          </button>
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setActiveOpening(collapsed ? o.id : null)}
                              aria-expanded={!collapsed}
                              aria-label={`${collapsed ? "Развернуть" : "Свернуть"} проём ${i + 1}`}
                              title={collapsed ? "Развернуть настройки" : "Свернуть настройки"}
                              className="grid size-8 place-items-center rounded-lg border border-line bg-white text-graphite/50 transition-colors hover:border-graphite/40 hover:text-graphite"
                            >
                              <ChevronDown size={12} strokeWidth={2.5} className={cn("transition-transform", !collapsed && "rotate-180")} />
                            </button>
                            <button type="button" onClick={() => duplicateOpening(o)}
                              aria-label={`Дублировать проём ${i + 1}`} title="Дублировать проём"
                              className="grid size-8 place-items-center rounded-lg border border-line bg-white text-graphite/55 hover:border-graphite/40 hover:text-graphite">
                              <Copy size={14}/>
                            </button>
                            <button
                              type="button"
                              onClick={() => removeOpening(o.id)}
                              aria-label={`Удалить проём ${i + 1}`}
                              title="Удалить проём"
                              className="grid size-8 place-items-center rounded-lg border border-line bg-white text-graphite/50 transition-colors hover:border-red-300 hover:bg-red-50 hover:text-red-600"
                            >
                              <Trash2 size={11.5} strokeWidth={2.4} />
                            </button>
                          </div>
                        </div>

                        {!collapsed && (
                          <div className="mt-3 space-y-3 border-t border-line pt-3">
                            {/* Все 3 размера в одну строку: Ширина · Высота · От земли */}
                            <div className="grid grid-cols-3 gap-1.5">
                              <SidingField micro label="Ширина" icon={MoveHorizontal} value={o.width} onChange={(v) => patchOpening(o.id, { width: v })} />
                              <SidingField micro label="Высота" icon={MoveVertical} value={o.height} onChange={(v) => patchOpening(o.id, { height: v })} />
                              <SidingField micro label={standaloneGable ? "От низа" : "От земли"} icon={MoveVertical} value={o.y} onChange={(v) => patchOpening(o.id, { y: v })} />
                            </div>

                            <OpeningPositionSketch opening={o} width={effWidth}
                              height={geometry?.totalHeight ?? input.facadeHeight}
                              others={calc.openings.filter((other) => other.id !== o.id)}
                              onCommit={(position) => patchOpening(o.id, position)}/>
                            {/* Горизонтальное положение */}
                            <div>
                              <div className="flex items-center justify-between gap-1 text-[9.5px] font-bold uppercase tracking-wide text-graphite/45">
                                <span className="truncate">По горизонтали</span>
                                <button
                                  type="button"
                                  onClick={() => patchOpening(o.id, { x: (xRange.min + xRange.max) / 2 })}
                                  disabled={centered}
                                  className="shrink-0 rounded border border-line bg-white px-1.5 py-px text-[9.5px] font-bold normal-case tracking-normal text-graphite transition-colors hover:bg-smoke disabled:opacity-40"
                                >
                                  По центру
                                </button>
                              </div>
                              <OpeningPositionRange
                                label={`Положение ${o.kind === "window" ? "окна" : "двери"} по фасаду горизонтально`}
                                valueText={v=>`${m2(v)} м от левого края`}
                                min={xRange.min}
                                max={xRange.max}
                                step={geometry && o.kind === "window" ? 0.001 : 0.01}
                                value={Math.max(xRange.min, Math.min(o.x, xRange.max))}
                                onCommit={v=>patchOpening(o.id,{x:v})}
                              />
                              <div className="flex items-center justify-between gap-1.5 text-[10px] font-semibold text-graphite/55">
                                <SideDistanceInput
                                  compact
                                  label="Слева"
                                  value={o.x}
                                  min={0}
                                  max={openingMaxX(o)}
                                  onCommit={(v) => patchOpening(o.id, { x: v })}
                                />
                                <SideDistanceInput
                                  compact
                                  label="Справа"
                                  value={Math.max(0, openingMaxX(o) - o.x)}
                                  min={0}
                                  max={openingMaxX(o)}
                                  onCommit={(v) => patchOpening(o.id, { x: Math.max(0, Math.min(openingMaxX(o), openingMaxX(o) - v)) })}
                                />
                              </div>
                            </div>

                            {/* Вертикальное положение (только окна) */}
                            {o.kind === "window" && (
                              <div>
                                <div className="flex items-center justify-between gap-1 text-[9.5px] font-bold text-graphite/45">
                                  <span className="truncate uppercase tracking-wide">По вертикали</span>
                                  <span className="shrink-0 font-semibold tabular text-graphite/55">
                                    ↑ {m2(Math.max(0, (geometry?.totalHeight ?? input.facadeHeight) - o.y - o.height))} м
                                  </span>
                                </div>
                                <OpeningPositionRange
                                  label="Положение окна по фасаду вертикально"
                                  valueText={v=>`${m2(v)} м ${standaloneGable ? "от основания фронтона" : "от земли"}`}
                                  min={0}
                                  max={maxY}
                                  step={geometry ? 0.001 : 0.01}
                                  value={Math.min(o.y, maxY)}
                                  onCommit={v=>patchOpening(o.id,{y:v})}
                                />
                              </div>
                            )}

                            {/* Обрамление (3 стороны) в одну компактную строку */}
                            <div className="grid grid-cols-2 gap-1 rounded-lg bg-white p-0.5" role="group" aria-label="Обрамление проёма (3 стороны)">
                              <button
                                type="button"
                                onClick={() => patchOpening(o.id, { trim: "j" })}
                                aria-pressed={o.trim === "j"}
                                className={cn(
                                  "rounded-md px-1.5 py-1 text-[10.5px] font-extrabold leading-tight transition-colors",
                                  o.trim === "j" ? "bg-graphite text-white" : "text-graphite/55 hover:text-graphite",
                                )}
                              >
                                J профиль
                              </button>
                              <button
                                type="button"
                                onClick={() => patchOpening(o.id, { trim: "jamb" })}
                                aria-pressed={o.trim === "jamb"}
                                className={cn(
                                  "rounded-md px-1.5 py-1 text-[10.5px] font-extrabold leading-tight transition-colors",
                                  o.trim === "jamb" ? "bg-graphite text-white" : "text-graphite/55 hover:text-graphite",
                                )}
                              >
                                Околооконная + финиш
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* БЛОК: Выбор профилей для левой и правой стороны фасада — под блоком добавления окон и дверей | ЗА ЧТО ОТВЕЧАЕТ: J профиль, внутренний или наружный угол по краям стены | ОТКУДА ДАННЫЕ: Компонент EdgePicker выше | КАК ИЗМЕНИТЬ: Названия вариантов — в EDGE_OPTIONS */}
            {!standaloneGable && <div className={dc("space-y-4", "space-y-2")}>
              {/* Разделительная линия под блоком окон и дверей и заголовок «Углы фасада» */}
              <div className={dc("border-t border-line pt-4", "border-t border-line pt-2")}>
                <div className="text-[14px] font-extrabold text-graphite">Углы фасада</div>
              </div>
              <EdgePicker title="Левая сторона фасада" value={input.leftEdge} onChange={(v) => set("leftEdge", v)} locked={Boolean(buildActive && perimeter)} />
              <EdgePicker title="Правая сторона фасада" value={input.rightEdge} onChange={(v) => set("rightEdge", v)} locked={Boolean(buildActive && perimeter)} />
            </div>}

            {/* БЛОК: Цвета материалов | ОТКУДА ДАННЫЕ: SIDING_TRIM_PARTS и каталог SIDING_PRODUCTS | КАК ИЗМЕНИТЬ: Товары и доступные оттенки задаются в src/data/sidingCatalog.ts. */}
            <div className={dc("mt-6 border-t border-line pt-5", "mt-3 border-t border-line pt-3")}>
              <div className={dc("mb-2.5", "mb-2") + " flex items-center justify-between gap-3"}>
                <div className="flex items-center gap-2 text-[14px] font-extrabold text-graphite">
                  <Palette size={14} strokeWidth={2.4} className="text-graphite/40" />
                  Цвета
                </div>
                {buildActive && perimeter && (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={colorsAllWalls}
                    data-testid="siding-colors-all-walls"
                    onClick={() => setColorsAllWalls((value) => !value)}
                    title={colorsAllWalls ? "Цвета меняются на всех стенах" : "Цвета меняются только на открытой стене"}
                    className={cn(
                      "inline-flex h-7 items-center gap-1.5 rounded-lg border px-2 text-[11px] font-extrabold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pro",
                      colorsAllWalls
                        ? "border-graphite bg-graphite text-white"
                        : "border-line bg-white text-graphite/60 hover:border-graphite/45 hover:text-graphite",
                    )}
                  >
                    <span
                      className={cn(
                        "relative h-3.5 w-6 shrink-0 rounded-full transition-colors",
                        colorsAllWalls ? "bg-pro" : "bg-graphite/20",
                      )}
                    >
                      <span
                        className={cn(
                          "absolute top-0.5 h-2.5 w-2.5 rounded-full bg-white shadow transition-all",
                          colorsAllWalls ? "left-[calc(100%-0.875rem)]" : "left-0.5",
                        )}
                      />
                    </span>
                    Все стены
                  </button>
                )}
              </div>

              <div className={dc("space-y-1.5", "space-y-1")}>
                {([
                  {
                    key: "siding",
                    name: "Сайдинг ПВХ",
                    current: color,
                    colors: applyColorSettings("panel", getAvailableSidingColors("panel")),
                    unused: false,
                    choose: (id: string) => chooseColor("panel", id),
                  },
                  /* У отдельного фронтона углов нет — строки «Угол внутренний/наружный» скрыты */
                  ...SIDING_TRIM_PARTS.filter((part) => !standaloneGable || (part.key !== "innerCorner" && part.key !== "outerCorner")).map((part) => ({
                    key: part.key as string,
                    name: part.name,
                    current: getTrimColor(input, part.key),
                    colors: applyColorSettings(part.key, getAvailableSidingColors(part.key)),
                    unused: (calc.table.find((r) => r.key === SIDING_TRIM_ROW_KEYS[part.key])?.qty ?? 0) === 0,
                    choose: (id: string) => chooseColor(part.key, id),
                  })),
                ]).map((row) => (
                  <div
                    key={row.key}
                    className={dc(
                      "flex min-h-[69px] items-center justify-between gap-2 rounded-xl border border-line px-3 py-2 min-[375px]:min-h-[52px]",
                      "flex items-center justify-between gap-2 rounded-lg border border-line px-2 py-1",
                    )}
                  >
                    <div className={cn("min-w-0", dense && "flex items-baseline gap-1.5")}>
                      <div className={dc("text-[12.5px] font-bold leading-snug", "text-[11px] font-bold leading-tight")}>{row.name}</div>
                      <div className={dc("text-[11px] font-semibold text-graphite/45", "text-[10px] font-semibold text-graphite/45 leading-tight")}>
                        {row.current.name}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1 sm:gap-1.5" role="radiogroup" aria-label={`Цвет: ${row.name}`}>
                      {row.colors.map((c) => {
                        const active = row.current.id === c.id;
                        const unavailable = Boolean(input.singleColor && !unifiedColors.some((option) => option.id === c.id));
                        return (
                          <button
                            key={c.id}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            aria-label={`${row.name}: ${c.name}`}
                            title={unavailable ? `${c.name} — нет для всех необходимых материалов` : c.name}
                            disabled={unavailable}
                            onClick={() => row.choose(c.id)}
                            className={cn(
                              dc(
                                "h-5 w-5 rounded-full border border-graphite/15 transition-transform min-[360px]:h-6 min-[360px]:w-6",
                                "h-[18px] w-[18px] rounded-full border border-graphite/15 transition-transform",
                              ),
                              unavailable ? "cursor-not-allowed opacity-30" : active ? (dense ? "scale-110 ring-2 ring-pro" : "scale-110 ring-[3px] ring-pro") : "hover:scale-110",
                            )}
                            style={{ background: c.hex }}
                          />
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* БЛОК: Ползунок и поле процентного запаса | ЗА ЧТО ОТВЕЧАЕТ: Добавляет выбранный процент запаса ко всем позициям таблицы | ОТКУДА ДАННЫЕ: input.sparePct | КАК ИЗМЕНИТЬ: Формула округления запаса задана в withSpare() в src/data/siding.ts */}
            <div className={dc("mt-6 border-t border-line pt-5", "mt-3 border-t border-line pt-3")}>
              <div className={dc("mb-2 text-[13px]", "mb-1 text-[12px]") + " flex items-center gap-1.5 font-bold text-graphite/70"}>
                <PackagePlus size={14} strokeWidth={2.4} className="text-graphite/40" />
                Запас
              </div>
              <div className="flex items-center gap-3">
                <input
                  type="range" min={0} max={20} step={1} value={input.sparePct}
                  onChange={(e) => set("sparePct", parseInt(e.target.value, 10))}
                  aria-label="Запас, процентов"
                  className="pro-range flex-1"
                  style={{ "--fill": `${(input.sparePct / 20) * 100}%` } as React.CSSProperties}
                />
                <div className="flex items-center gap-1 shrink-0">
                  <input
                    value={String(input.sparePct)}
                    onChange={(e) => {
                      const digits = e.target.value.replace(/\D/g, "");
                      if (digits === "") {
                        set("sparePct", 0);
                        return;
                      }
                      const v = parseInt(digits, 10);
                      if (!Number.isNaN(v)) set("sparePct", Math.min(50, Math.max(0, v)));
                    }}
                    inputMode="numeric"
                    aria-label="Запас, процентов"
                    className="no-spin w-[64px] text-center text-[15px] font-extrabold bg-smoke rounded-lg px-2 py-1.5 outline-none border border-transparent focus:border-pro transition-colors tabular"
                  />
                  <span className="text-[13px] font-bold text-graphite/50">%</span>
                </div>
              </div>
              <div className={dc("mt-2 text-[12px]", "mt-1 text-[11px]") + " font-medium text-graphite/50"}>
                Добавляется к количеству всего рассчитываемого товара
              </div>
            </div>
            </div>
          </motion.div>

          {/* БЛОК: Правая колонка — план фасада, список проёмов, раскрой и спецификация | ЗА ЧТО ОТВЕЧАЕТ: Показывает все результаты расчёта | ОТКУДА ДАННЫЕ: Объект calc из calcSiding() | КАК ИЗМЕНИТЬ: Каждый блок подписан ниже */}
          {/* Страница «Сайдинг»: одна правая колонка, как раньше. Страница «Тест» (features.stickyPlan): план стоит
              в своей ячейке во всю высоту левой колонки и закрепляется под шапкой, а «Раскрой панелей»,
              «Итого материалы» и «Спецификация» идут ниже на всю ширину, чтобы не наезжать на закреплённый план */}
          <OptionalDiv when={!features.stickyPlan} className="min-w-0 space-y-5">
          <OptionalDiv when={features.stickyPlan} className="min-w-0 lg:self-stretch">
          <OptionalDiv
            when={features.stickyPlan}
            className={cn("plan-sticky thin-scroll", dc("space-y-5", "space-y-3"))}
            style={{ "--plan-sticky-top": `${planStickyTop}px` } as CSSProperties}
            containerRef={planStickyRef}
          >
            {/* БЛОК: Карточка «План фасада» с печатью, кликом на весь экран и списком проёмов | ЗА ЧТО ОТВЕЧАЕТ: Рисует схему стены и выводит под ней точные размеры и отступы всех проёмов от четырёх краёв фасада | ОТКУДА ДАННЫЕ: FacadeScheme и calc.openings | КАК ИЗМЕНИТЬ: Печатный шаблон настраивается в src/utils/printSidingLayout.ts */}
            {build3dPerimeter ? (
              <motion.div
                initial={{ opacity: 0, y: 26 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.7, delay: 0.1, ease }}
              >
                <SidingPerimeter3D
                  perimeter={build3dPerimeter}
                  fallback={normalInput}
                  prices={prices}
                  focusTick={wallFocusTick}
                  onSelectWall={selectPerimeterWall}
                  colorsAllWalls={colorsAllWalls}
                  onColorsAllWallsChange={setColorsAllWalls}
                  onChooseColor={(part, id) => chooseColor(part === "panel" || !input.singleColor ? part : "panel", id)}
                  colorRows={[
                    { part: "panel", name: "Сайдинг ПВХ", current: getSidingPanelColor(input.colorId), colors: input.singleColor ? unifiedColors : applyColorSettings("panel", getAvailableSidingColors("panel")) },
                    ...SIDING_TRIM_PARTS.map(({ key, name }) => ({
                      part: key, name, current: getTrimColor(input, key),
                      colors: input.singleColor ? unifiedColors : applyColorSettings(key, getAvailableSidingColors(key)),
                    })),
                  ]}
                />
              </motion.div>
            ) : (
            <motion.div
              initial={{ opacity: 0, y: 26 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.7, delay: 0.1, ease }}
            >
              <div
                className={cn(
                  "calc-visual-card overflow-hidden rounded-2xl border border-line bg-white",
                  features.stickyPlan && "plan-sticky-card thin-scroll",
                )}
                data-testid="facade-plan-card"
              >
                <div className={dc("gap-x-4 gap-y-2 border-b border-line px-4 py-2.5 lg:px-5", "gap-x-3 gap-y-1 border-b border-line px-3 py-2 lg:px-4") + " flex flex-wrap items-center justify-between"}>
                  <div className="flex flex-wrap items-center gap-3">
                    <div className={dc("text-[13px]", "text-[12.5px]") + " flex items-center gap-2 font-extrabold"}>
                      <LayoutGrid size={15} strokeWidth={2.3} className="text-graphite/50" />
                      План фасада
                      {buildActive && perimeter && (
                        <span className="rounded bg-pro/20 px-1.5 py-px text-[10.5px] font-black text-graphite/75">
                          {facadeLabel}
                        </span>
                      )}
                      {buildActive && perimeter && !perimeterWalls[selectedWallIndex]?.included && (
                        <span className="text-[10.5px] font-bold text-graphite/45">Не учитывается в расчёте</span>
                      )}
                    </div>
                  </div>
                </div>

                {/* БЛОК: Кнопки выбора стен периметра и кнопка «Не учитывать» */}
                {wallSwitcher}

                {/* БЛОК: Смещение H-профиля — всегда над визуализацией */}
                {placementControl}

                {planView !== "side1" && <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5 lg:px-5" role="tablist" aria-label="Вид дома">
                  {([
                    { id: "3d", label: "3D вид", Icon: Box },
                    { id: "top", label: "Вид сверху", Icon: Scan },
                  ] as const).map((tab, index, tabs) => (
                    <button
                      key={tab.id}
                      id={`plan-tab-${tab.id}`}
                      type="button"
                      role="tab"
                      aria-selected={planView === tab.id}
                      aria-controls={`plan-panel-${tab.id}`}
                      tabIndex={planView === tab.id ? 0 : -1}
                      onClick={() => setPlanView(tab.id)}
                      onKeyDown={(e) => {
                        let next = index;
                        if (e.key === "ArrowRight") next = (index + 1) % tabs.length;
                        else if (e.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
                        else if (e.key === "Home") next = 0;
                        else if (e.key === "End") next = tabs.length - 1;
                        else return;
                        e.preventDefault();
                        setPlanView(tabs[next].id);
                        document.getElementById(`plan-tab-${tabs[next].id}`)?.focus();
                      }}
                      className={cn(
                        "inline-flex h-8 items-center gap-1.5 rounded-lg border px-3.5 text-[12px] font-extrabold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-pro",
                        planView === tab.id
                          ? "border-graphite bg-graphite text-white"
                          : "border-line bg-white text-graphite/70 hover:border-graphite/50 hover:bg-smoke",
                      )}
                    >
                      <tab.Icon size={13} strokeWidth={2.5} className={planView === tab.id ? "text-pro" : "text-graphite/45"} />
                      {tab.label}
                    </button>
                  ))}
                </div>}

                {planView !== "side1" && <HouseRoofSelector dims={houseDims} onChange={setHouseDims} />}

                {/* План фасада остаётся в разметке и в других видах (скрыт), чтобы кнопка «Печать» всегда печатала план */}
                <div id="plan-panel-side1" role="region" aria-label={facadeLabel} className={cn(dc("relative p-3", "relative p-2"), planView !== "side1" && "hidden")} data-testid="siding-panel-highlight">
                  <button
                    type="button"
                    onClick={() => setPlanZoomed(true)}
                    title="Открыть план на весь экран"
                    aria-label="Открыть план фасада на весь экран"
                    className="group/plan relative block w-full cursor-zoom-in overflow-x-auto text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-pro"
                    onMouseMove={(event) => {
                      const piece = (event.target as Element).closest("[data-panel-number]");
                      setHighlightedPanel(piece ? Number(piece.getAttribute("data-panel-number")) : null);
                    }}
                    onMouseLeave={() => setHighlightedPanel(null)}
                  >
                    {highlightedPanel !== null && <style>{`
                      [data-testid="siding-panel-highlight"] [data-panel-number="${highlightedPanel}"] rect {
                        fill: #ffcb05 !important; fill-opacity: .65 !important;
                        stroke: #9c6900 !important; stroke-width: 1.5px !important;
                      }`}</style>}
                    {geometry
                      ? <GableFacadeScheme calc={calc} input={input} geometry={geometry} seams={seamPositions} svgRef={svgRef} dense={dense} />
                      : <FacadeScheme calc={calc} input={input} seams={seamPositions} svgRef={svgRef} dense={dense} />}
                    <PlanZoomHint className="group-hover/plan:opacity-100 group-focus-visible/plan:opacity-100" />
                  </button>
                </div>

                {/* БЛОК: Цвета элементов (легенда) под визуализацией — в стиле страницы «Грильято» */}
                {planView === "side1" && (
                  <div
                    data-testid="siding-plan-legend"
                    className={cn(
                      "flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-line font-semibold text-graphite/65",
                      dense ? "px-3 py-2 text-[11px] lg:px-4" : "px-4 py-2.5 text-[11.5px] lg:px-5",
                    )}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-4 shrink-0 rounded-sm border" style={{ background: color.scheme.trim, borderColor: color.scheme.trimEdge }} />
                      <span>стартовая планка</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-4 shrink-0 rounded-sm border border-dashed" style={{ background: hColor.scheme.trim, borderColor: hColor.scheme.seam }} />
                      <span>H профиль</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        className="h-2.5 w-4 shrink-0 rounded-sm border"
                        style={{
                          background: jambColor.id === "white" ? "#fff" : jambColor.scheme.trim,
                          borderColor: jambColor.id === "white" ? "#98a6b5" : jambColor.scheme.trimEdge,
                        }}
                      />
                      <span>околооконная планка</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-4 shrink-0 rounded-sm border" style={{ background: jColor.scheme.trim, borderColor: jColor.scheme.trimEdge }} />
                      <span>J профиль</span>
                    </span>
                    {input.sparePct > 0 && (
                      <span className="ml-auto text-[11px] font-semibold text-graphite/45 tabular">
                        в смете +{input.sparePct}%
                      </span>
                    )}
                  </div>
                )}

                {planView === "3d" && (
                  <div id="plan-panel-3d" role="tabpanel" aria-labelledby="plan-tab-3d" className="p-3">
                    <SidingHouse3D color={color} dims={houseDims} />
                    <p className="mt-1 text-center text-[11.5px] font-semibold text-graphite/50">
                      Изометрический вид дома · длина {houseFmt.format(houseDims.length)} м · ширина {houseFmt.format(houseDims.width)} м · высота {houseFmt.format(houseDims.height)} м · цвет: {color.name.toLowerCase()}
                    </p>
                    <p className="mt-1 text-center text-[11px] font-medium text-graphite/40">
                      Размеры меняются во вкладке{" "}
                      <button type="button" onClick={() => setPlanView("top")} className="font-bold text-graphite/70 underline decoration-pro decoration-2 underline-offset-2 hover:text-graphite">
                        «Вид сверху»
                      </button>
                    </p>
                  </div>
                )}

                {planView === "top" && (
                  <div id="plan-panel-top" role="tabpanel" aria-labelledby="plan-tab-top" className="p-3 lg:p-4">
                    <SidingTopView
                      dims={houseDims}
                      color={color}
                      onChange={setHouseDims}
                      onReset={() => setHouseDims({ ...DEFAULT_HOUSE_3D })}
                      onShow3D={() => setPlanView("3d")}
                    />
                  </div>
                )}

                {planView === "side1" && calc.openings.length > 0 && (
                  <div className="border-t border-line px-3 py-2 lg:px-4">
                    <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-graphite/45">
                      Проёмы: размеры и положение
                    </div>
                    <ul className="grid gap-x-4 gap-y-1 md:grid-cols-2">
                      {calc.openings.map((o, i) => (
                        <li key={o.id} className="flex items-start gap-1.5 text-[11.5px] leading-snug text-graphite/70">
                          <span className="mt-px grid h-4 w-4 shrink-0 place-items-center rounded bg-graphite text-[10px] font-black text-pro">
                            {openingLetter(i)}
                          </span>
                          <span>
                            <b className="text-graphite">
                              {o.kind === "window" ? "Окно" : "Дверь"} {m2(o.width)}×{m2(o.height)} м
                            </b>{" "}
                            · слева {m2(o.x)} · справа {m2(calc.L / 1000 - o.x - o.width)} · низ {m2(o.y)} · верх{" "}
                            {m2(Math.max(0, (geometry?.totalHeight ?? calc.H / 1000) - o.y - o.height))} м ·{" "}
                            {o.trim === "jamb" ? "околоок. + финиш" : "J профиль"}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

              </div>
            </motion.div>
            )}

            {/* БЛОК: Ведомость «Раскрой панелей» со сворачиванием — расположена сразу под «Планом фасада» | ЗА ЧТО ОТВЕЧАЕТ: Перечисляет панели, обрезки которых использованы повторно; по умолчанию свёрнута, разворачивается кнопкой справа | ОТКУДА ДАННЫЕ: Массив calc.panelPlan из src/data/siding.ts | КАК ИЗМЕНИТЬ: Стартовое состояние задаётся в useState(false) у cutPlanOpen */}
            {(() => {
              const reusedCount = cuttingDetails.length;
              const wasteTotal = calc.panelPlan.reduce((sum, p) => sum + p.wasteMm, 0);
              if (reusedCount === 0) return null;
              return (
                <motion.div
                  initial={{ opacity: 0, y: 26 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.7, delay: 0.12, ease }}
                  data-testid="cutting-plan-card"
                  className="overflow-hidden rounded-2xl border border-line bg-white shadow-[0_2px_20px_rgba(20,25,27,0.04)]"
                >
                  <div
                    className={cn(
                      "flex flex-wrap items-center justify-between gap-3",
                      dc("px-4 py-3.5 lg:px-5", "px-3 py-2.5 lg:px-4"),
                      cutPlanOpen && "border-b border-line",
                    )}
                  >
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <div className={dc("text-[15px] font-extrabold", "text-[13px] font-extrabold")}>Раскрой панелей</div>
                      <div className={dc("text-[12px] font-semibold text-graphite/50", "text-[11.5px] font-semibold text-graphite/50")}>
                        обрезки {reusedCount} панелей использованы повторно · остаток всего {m2(wasteTotal / 1000)} м
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setCutPlanOpen((v) => !v)}
                      aria-expanded={cutPlanOpen}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-lg border border-line bg-white font-bold text-graphite/75 transition-colors hover:border-graphite/50 hover:bg-smoke",
                        dc("h-8 px-3 text-[12px]", "h-7 px-2.5 text-[11.5px]"),
                      )}
                    >
                      {cutPlanOpen ? "Свернуть" : "Развернуть"}
                      <ChevronDown
                        size={14}
                        strokeWidth={2.6}
                        className={cn("transition-transform duration-300", cutPlanOpen && "rotate-180")}
                      />
                    </button>
                  </div>
                  {cutPlanOpen && (
                    <div className={cn("thin-scroll max-h-[240px] overflow-y-auto", dc("px-4 py-3 lg:px-5", "px-3 py-2.5 lg:px-4"))}>
                      <ul className="space-y-1.5">
                        {cuttingDetails.map((detail, index) => {
                          const separator = detail.indexOf(":");
                          const panelLabel = detail.slice(0, separator);
                          const description = detail.slice(separator + 1);
                          const panel = calc.panelPlan.filter((p) => p.items.length > 1)[index]?.panel;
                          return (
                            <li key={`cutting-${index}`}>
                              <button type="button" onMouseEnter={() => setHighlightedPanel(panel ?? null)}
                                onMouseLeave={() => setHighlightedPanel(pinnedPanel)} onFocus={() => setHighlightedPanel(panel ?? null)}
                                onBlur={() => setHighlightedPanel(pinnedPanel)}
                                aria-pressed={pinnedPanel === panel}
                                onClick={() => {
                                  const next = pinnedPanel === panel ? null : panel ?? null;
                                  setPinnedPanel(next); setHighlightedPanel(next); setPlanView("side1");
                                  requestAnimationFrame(() => document.getElementById("plan-panel-side1")?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
                                }}
                                className="w-full rounded-lg px-2 py-1 text-left text-[12px] leading-relaxed text-graphite/70 hover:bg-pro/20 focus-visible:bg-pro/20">
                                <b className="text-graphite">{panelLabel}:</b>{description}
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}
                </motion.div>
              );
            })()}

          </OptionalDiv>
          </OptionalDiv>

          {/* Страница «Тест»: итог и спецификация отдельным блоком на всю ширину под калькулятором и планом */}
          <OptionalDiv when={features.stickyPlan} id="calc-results" className={cn("min-w-0 scroll-mt-[152px] lg:col-span-2", dc("space-y-5", "space-y-3"))}>
            {/* БЛОК: Тёмная карточка «Итого материалы» — отдельным блоком над «Спецификацией материалов», как на странице «Грильято» | ОТКУДА ДАННЫЕ: specTotal и specRows */}
            <motion.div
              initial={{ opacity: 0, y: 26 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.7, delay: 0.12, ease }}
              className={cn("calc-total-card relative overflow-hidden rounded-2xl bg-graphite text-white shadow-[0_16px_40px_rgba(20,25,27,0.35)]", dc("p-5", "p-4"))}
            >
              <div className="absolute -top-16 -right-16 h-48 w-48 rounded-full bg-pro/15 blur-2xl" />
              <div className="relative md:flex md:items-center md:justify-between md:gap-10">
                <div className="shrink-0">
                  <div className="text-[11.5px] font-extrabold uppercase tracking-[0.16em] text-white/50">
                    Итого материалы
                  </div>
                  <div className="mt-1.5 text-[40px] font-black leading-none tabular text-pro">
                    {fmt.format(Math.round(specTotal))} <span className="text-[24px]">₽</span>
                  </div>
                </div>
                {/* Цена за м² и площадь слева; количество позиций и цвет фасада справа. */}
                <div className="mt-3 space-y-1.5 text-[13px] font-semibold text-white/65 md:mt-0 md:grid md:max-w-[460px] md:flex-1 md:grid-cols-2 md:gap-x-10 md:gap-y-1.5 md:space-y-0">
                  <div className="flex justify-between gap-3">
                    <span>Цена за м²</span>
                    <span className="whitespace-nowrap text-white tabular">{fmtMoney(specPerM2)}</span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span>Позиций в смете</span>
                    <span className="text-white tabular">{specRows.length}</span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span>Площадь фасада</span>
                    <span className="whitespace-nowrap text-white tabular">{m2(facadeArea)} м²</span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span>Цвет фасада</span>
                    <span className="text-right text-white">{totalColor}</span>
                  </div>
                </div>
              </div>
            </motion.div>

            {/* БЛОК: Итоговая таблица «Спецификация материалов» | ОТКУДА ДАННЫЕ: specRows; товары и артикулы — в sidingCatalog.ts, цены — в Google-таблице. */}
            <motion.div
              initial={{ opacity: 0, y: 26 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.7, delay: 0.14, ease }}
              className="calc-spec-card overflow-hidden rounded-2xl border border-line bg-white shadow-[0_2px_20px_rgba(20,25,27,0.04)]"
              data-testid={variant === "siding" ? "siding-facade-specification" : "test-facade-specification"}
            >
              <div className={dc("gap-x-4 gap-y-2 border-b border-line px-4 py-3.5 lg:px-5", "gap-x-3 gap-y-1.5 border-b border-line px-3 py-2.5 lg:px-4") + " flex flex-wrap items-center justify-between"}>
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className={dc("text-[15px]", "text-[13px]") + " font-extrabold"}>Спецификация материалов</span>
                </div>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={handlePrint}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line px-3.5 text-[12.5px] font-bold text-graphite/75 transition-colors hover:border-graphite/50 hover:bg-smoke"
                  >
                    <Printer size={14} strokeWidth={2.4} />
                    Печать
                  </button>
                  {printError && (
                    <span role="alert" className="text-[11px] font-semibold text-red-600">
                      Не удалось подготовить лист печати
                    </span>
                  )}
                </div>
              </div>
              {/* Плашка статуса онлайн-проверки цен — тот же компонент, что на странице «Грильято» */}
              <PriceStatusBar
                status={priceStatus}
                updatedAt={updatedAt}
                refreshing={refreshing}
                changed={changed}
                onRefresh={refresh}
                autoCheck
                checkedCount={checkedCount}
              />
              {specMissing > 0 && (
                <div className="border-b border-amber-100 bg-amber-50 px-4 py-2 text-[12.5px] font-semibold text-amber-900 lg:px-5">
                  Для {specMissing} поз. нет цены — их стоимость не включена в итог.
                </div>
              )}
              <MaterialCards rows={specRows} />
              <div className="material-desktop-table overflow-x-auto thin-scroll">
                <table className="w-full min-w-[720px] text-[13.5px]">
                  <thead>
                    <tr className="border-b border-line text-left text-[11px] uppercase tracking-wider text-graphite/45">
                      <th className="px-4 py-2.5 font-bold lg:px-5">Артикул</th>
                      <th className="px-3 py-2.5 font-bold">Наименование</th>
                      <th className="px-3 py-2.5 text-right font-bold">Кол-во</th>
                      <th className="px-3 py-2.5 text-right font-bold">Цена, ₽</th>
                      <th className="px-4 py-2.5 text-right font-bold lg:px-5">Сумма, ₽</th>
                    </tr>
                  </thead>
                  <tbody>
                    {specRows.length === 0 && <tr><td colSpan={5} className="px-4 py-6 text-center text-graphite/50">Нет учитываемых стен</td></tr>}
                    {specRows.map((r, i) => (
                      <tr key={`${r.key}-${r.art}`} data-material-key={r.key} className={cn("border-b border-line/70", i % 2 === 1 && "bg-smoke/60")}>
                        <td className="whitespace-nowrap px-4 py-3 font-bold tabular lg:px-5">
                          <ArticleCell art={r.art} url={r.url} />
                        </td>
                        <td className="px-3 py-3 font-semibold text-graphite/90">{r.name}</td>
                        <td className="px-3 py-3 text-right font-bold tabular">
                          {fmt.format(r.qty)} <span className="font-semibold text-graphite/40">шт</span>
                        </td>
                        <td className="px-3 py-3 text-right tabular text-graphite/70">
                          {r.missing ? <span className="font-bold text-red-600">нет цены</span> : fmtPrice(r.price)}
                        </td>
                        <td className="px-4 py-3 text-right font-extrabold tabular lg:px-5">
                          {r.missing ? <span className="text-red-600">нет цены</span> : fmtPrice(r.sum)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </motion.div>
          </OptionalDiv>
          </OptionalDiv>
        </div>
      </div>

      {/* БЛОК: Модальное окно полноэкранного просмотра плана фасада | ЗА ЧТО ОТВЕЧАЕТ: Открывается при клике на чертёж плана | ОТКУДА ДАННЫЕ: SidingPlanLightbox.tsx | КАК ИЗМЕНИТЬ: В файле src/components/SidingPlanLightbox.tsx */}
      {/* БЛОК: Конструктор периметра фасада | ЗА ЧТО ОТВЕЧАЕТ: Строится только с поворотами на 90°;
          после сохранения в плане появляются кнопки стен и индивидуальные высоты */}
      <RoomBuilderModal
        open={perimeterOpen}
        initialContour={perimeterContour}
        startFresh={!perimeter}
        orthogonalOnly
        title="Построение периметра фасада"
        applyLabel="Сохранить периметр"
        onApply={handlePerimeterApply}
        onClose={() => setPerimeterOpen(false)}
      />

      {planZoomed && (
        <SidingPlanLightbox
          calc={calc}
          input={input}
          details={geometry ? `Основание ${fmt.format(geometry.width)} м · фронтон ${fmt.format(geometry.gableHeight)} м · смещение ${fmt.format(geometry.apexOffset)} м${
            geometry.shape === "broken"
              ? ` · излом ${fmt.format(geometry.breakHeight)} м / отступ ${fmt.format(geometry.breakInset)} м`
              : ""
          }` : undefined}
          svg={svgRef.current?.outerHTML ?? ""}
          onClose={() => setPlanZoomed(false)}
        />
      )}
    </section>
  );
}
