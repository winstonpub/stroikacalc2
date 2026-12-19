/* ============================================================================
 * ФАЙЛ: src/data/grilyato.ts — Товары, артикулы, формулы, план монтажа Грильято и контакты магазина
 * ЗА ЧТО ОТВЕЧАЕТ: Содержит все варианты ячеек, цветов и подвесов потолка Грильято, матрицу артикулов,
 *   расчёт сметы по формуле (calcGrilyato — режим «По формуле»), построение плана монтажа
 *   (buildGrilyatoPlan) и точный расчёт сметы по этому плану (calcGrilyatoByPlan — режимы «Точно» и «3D»),
 *   форматтеры чисел и адрес магазина STORE.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Параметры помещения (CalcInput) приходят из калькулятора
 *   src/components/Calculator.tsx, а актуальные цены и ссылки на товары (PriceMap) — из Google-таблицы
 *   через src/data/prices.ts.
 * КАК ИЗМЕНИТЬ:
 *   — Чтобы поменять артикул любого профиля, угла или подвеса — исправьте его в массивах HANGERS,
 *     CONNECTOR, ANGLE_ART или таблице ART ниже.
 *   — Чтобы поменять адрес магазина в шапке и заводском подвале — отредактируйте объект STORE в самом
 *     низу файла.
 * ========================================================================= */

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

/* БЛОК: Типоразмеры ячейки потолка Грильято (CELL_SIZES)
 * ЗА ЧТО ОТВЕЧАЕТ: Задаёт кнопки выбора ячейки (50×50, 75×75, 100×100), множитель расхода профилей
 *   «мама»/«папа» (momFactor) и подсказку под схемой в калькуляторе.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Значения и коэффициенты взяты из расчётной таблицы Челябинск Стройка.
 * КАК ИЗМЕНИТЬ: Текст подсказки под чертежом ячейки меняется в поле note, а расход профилей на кассету —
 *   в поле momFactor. */
export type CellKey = "50х50" | "75х75" | "100х100";
export type ColorName = "Черный" | "Белый" | "Металлик";

export interface CellSize {
  mm: number;
  key: CellKey;
  label: string;
  momFactor: number;
  note: string;
}

export const CELL_SIZES: CellSize[] = [
  { mm: 50, key: "50х50", label: "50×50", momFactor: 11, note: "11 «мам» и 11 «пап» на блок 590×590" },
  { mm: 75, key: "75х75", label: "75×75", momFactor: 7, note: "7 «мам» и 7 «пап» на блок 590×590" },
  { mm: 100, key: "100х100", label: "100×100", momFactor: 5, note: "5 «мам» и 5 «пап» на блок 590×590" },
];

/* БЛОК: Цвета профилей Грильято (COLORS)
 * ЗА ЧТО ОТВЕЧАЕТ: Выводит кружки выбора цвета в калькуляторе («Черный», «Белый», «Металлик») с подписями RAL.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Прописано прямо здесь.
 * КАК ИЗМЕНИТЬ: Поле hex меняет цвет кружка на кнопке, ral — мелкую подпись под названием цвета.
 *   Поле name должно совпадать с ключами в таблице артикулов ART ниже. */
export interface GrilyatoColor {
  id: "black" | "white" | "metal";
  name: ColorName;
  ral: string;
  hex: string;
}

export const COLORS: GrilyatoColor[] = [
  { id: "black", name: "Черный", ral: "RAL 9005", hex: "#1b1b1c" },
  { id: "white", name: "Белый", ral: "RAL 9003", hex: "#f2f2ef" },
  { id: "metal", name: "Металлик", ral: "металлик", hex: "#c9cdd2" },
];

/* БЛОК: Варианты длины подвеса, соединитель и пристенные углы (HANGERS, CONNECTOR, ANGLE_ART)
 * ЗА ЧТО ОТВЕЧАЕТ: Задаёт кнопки выбора длины подвеса (275, 500, 1000, 1500 мм — используются и в Грильято,
 *   и в Армстронге), а также артикулы соединителя и углов PL19×24 по цветам.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Артикулы соответствуют строкам в Google-таблице цен (src/data/prices.ts).
 * КАК ИЗМЕНИТЬ: При смене поставщика или артикула просто замените строку с цифрами art на новый номер
 *   и добавьте его в Google-таблицу цен. */
export interface HangerOption {
  len: number;
  art: string;
  name: string;
}

export const HANGERS: HangerOption[] = [
  { len: 275, art: "12903338", name: "Евро подвес L-275" },
  { len: 500, art: "82936530", name: "Евро подвес L-500" },
  { len: 1000, art: "82936531", name: "Евро подвес L-1000" },
  { len: 1500, art: "82936532", name: "Евро подвес L-1500" },
];

const CONNECTOR = { art: "82151813", name: "Профиль соединительный H50 b10 (мет.)" };

const ANGLE_ART: Record<ColorName, string> = {
  Черный: "82936536",
  Белый: "82936537",
  Металлик: "82936535",
};

/* БЛОК: Матрица артикулов профилей и направляющих Грильято по ячейке и цвету (ART)
 * ЗА ЧТО ОТВЕЧАЕТ: Подбирает точный артикул профиля «мама» (mom), «папа» (dad) и несущих направляющих
 *   2,4 м (g24), 1,2 м (g12 — нужна только для 100×100) и 0,6 м (g06).
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Справочник артикулов магазина Челябинск Стройка.
 * КАК ИЗМЕНИТЬ: Найдите нужную группу (mom / dad / g24 / g12 / g06), размер ячейки и цвет, и впишите
 *   новый артикул в кавычках. */
const ART: {
  mom: Record<CellKey, Record<ColorName, string>>;
  dad: Record<CellKey, Record<ColorName, string>>;
  g24: Record<CellKey, Record<ColorName, string>>;
  g12: Partial<Record<CellKey, Record<ColorName, string>>>;
  g06: Record<CellKey, Record<ColorName, string>>;
} = {
  mom: {
    "50х50": { Белый: "82151718", Металлик: "82151722", Черный: "82151726" },
    "75х75": { Белый: "82151742", Металлик: "82151746", Черный: "82151750" },
    "100х100": { Белый: "82151769", Металлик: "82151774", Черный: "82151779" },
  },
  dad: {
    "50х50": { Белый: "82151719", Металлик: "82151723", Черный: "82151727" },
    "75х75": { Белый: "82151743", Металлик: "82151747", Черный: "82151751" },
    "100х100": { Белый: "82151770", Металлик: "82151775", Черный: "82151780" },
  },
  g24: {
    "50х50": { Белый: "82151720", Металлик: "82151724", Черный: "82151728" },
    "75х75": { Белый: "82151744", Металлик: "82151748", Черный: "82151752" },
    "100х100": { Белый: "82151772", Металлик: "82151777", Черный: "82151782" },
  },
  g12: {
    "100х100": { Белый: "82151771", Металлик: "82151776", Черный: "82151781" },
  },
  g06: {
    "50х50": { Белый: "82151717", Металлик: "82151721", Черный: "82151725" },
    "75х75": { Белый: "82151741", Металлик: "82151745", Черный: "82151749" },
    "100х100": { Белый: "82151768", Металлик: "82151773", Черный: "82151778" },
  },
};

/* БЛОК: Типы входных параметров и результата расчёта сметы (CalcInput, SpecRow, CalcResult)
 * ЗА ЧТО ОТВЕЧАЕТ: Задаёт единый формат сметы для потолочных калькуляторов (Грильято и Армстронг)
 *   и страниц печати спецификаций.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЯ: Используется в Calculator.tsx и SpecSheet.tsx.
 * КАК ИЗМЕНИТЬ: Менять не требуется, если вы не добавляете новые столбцы в таблицу сметы. */
export interface CalcInput {
  length: number;
  width: number;
  cellMm: number;
  colorId: string;
  hangerLen: number;
  sparePct: number;
}

export interface SpecRow {
  key: string;
  art: string;
  name: string;
  qty: number;
  unit: string;
  price: number;
  sum: number;
  url?: string;
  missing: boolean;
  /** Позиция без цены в прайсе (выводит «—» в цене и сумме и не показывает предупреждение об ошибке). */
  infoOnly?: boolean;
  /** Краткое пояснение расчёта (заполняется в режиме «Точный расчёт» по плану монтажа). */
  note?: string;
}

export interface CalcResult {
  area: number;
  perimeter: number;
  reshetka: number;
  rows: SpecRow[];
  total: number;
  perM2: number;
  positions: number;
  color: GrilyatoColor;
  cell: CellSize;
  hanger: HangerOption;
  needs12: boolean;
}

const ceil = Math.ceil;
const ceil1 = (v: number) => ceil(v * 10) / 10;

const money = (v: number) => Math.round(v * 100) / 100;

/* БЛОК: Главная функция расчёта потолка Грильято по формуле (calcGrilyato)
 * ЗА ЧТО ОТВЕЧАЕТ: Считает площадь, периметр, количество кассет 600×600, штучное количество всех профилей,
 *   направляющих, соединителей, подвесов и углов с учётом запаса, умножает их на цены и выдаёт итоговую
 *   сумму и цену за 1 м². Используется в режиме «По формуле» и задаёт количество профилей «мама»/«папа»
 *   для режимов «Точно» и «3D».
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЯ: Ввод помещения input из калькулятора и словарь цен prices из Google-таблицы.
 * КАК ИЗМЕНИТЬ:
 *   — Нормы расхода на 1 м² заданы в переменных g24Factor, g06Factor, hangFactor и множителе 2.78.
 *   — Названия строк в таблице спецификации формируются в массиве rows (вызовы mk(...)). */
export function calcGrilyato(
  input: CalcInput,
  prices: PriceMap,
  customContour?: CustomRoomContour | null,
): CalcResult {
  const color = COLORS.find((c) => c.id === input.colorId) ?? COLORS[0];
  const cell = CELL_SIZES.find((c) => c.mm === input.cellMm) ?? CELL_SIZES[2];
  const hanger = HANGERS.find((h) => h.len === input.hangerLen) ?? HANGERS[1];
  const f = 1 + Math.min(50, Math.max(0, input.sparePct)) / 100;

  const customNorm =
    customContour && isSimplePolygon(customContour.points)
      ? normalizeRoomPoints(customContour.points)
      : null;

  const area = customNorm ? customNorm.area : input.length * input.width;
  const perimeter = customNorm ? customNorm.perimeter : 2 * input.length + 2 * input.width;

  const reshetka = ceil1(area * 2.78 * f);

  const is100 = cell.mm === 100;
  const g24Factor = is100 ? 0.35 : 0.7;
  const g06Factor = is100 ? 1.39 : 2.78;
  const hangFactor = is100 ? 0.93 : 1.85;

  const momQty = ceil(area * 2.78 * cell.momFactor * f);
  const g24Qty = ceil(area * g24Factor * f);
  const g12Qty = is100 ? ceil(area * 1.39 * f) : 0;
  const g06Qty = ceil(area * g06Factor * f);
  const connQty = ceil(area * g24Factor * f);
  const hangQty = ceil(area * hangFactor * f);
  const angleQty = ceil((perimeter / 3) * f);

  const N = color.name;
  const sizeTxt = `${cell.key}мм. цвет ${N}`;
  const mk = (key: string, art: string, name: string, qty: number, unit: string): SpecRow => {
    const entry = prices[art];
    const p = entry?.price ?? 0;
    return { key, art, name, qty, unit, price: p, sum: money(qty * p), url: entry?.url, missing: !entry };
  };

  const rows: SpecRow[] = [
    mk("mom", ART.mom[cell.key][N], `Grigliato «мама» ${sizeTxt}`, momQty, "шт"),
    mk("dad", ART.dad[cell.key][N], `Grigliato «папа» ${sizeTxt}`, momQty, "шт"),
    mk("g24", ART.g24[cell.key][N], `Grigliato Несущая направляющая 2,4 м ${sizeTxt}`, g24Qty, "шт"),
  ];
  if (g12Qty > 0) {
    rows.push(
      mk("g12", ART.g12[cell.key]![N], `Grigliato Несущая направляющая 1,2 м ${sizeTxt}`, g12Qty, "шт"),
    );
  }
  rows.push(
    mk("g06", ART.g06[cell.key][N], `Grigliato Несущая направляющая 0,6 м ${sizeTxt}`, g06Qty, "шт"),
    mk("conn", CONNECTOR.art, CONNECTOR.name, connQty, "шт"),
    mk("hang", hanger.art, hanger.name, hangQty, "шт"),
    mk("angle", ANGLE_ART[N], `Угол PL19х24 ${N}`, angleQty, "шт"),
  );

  const total = money(rows.reduce((acc, r) => acc + r.sum, 0));

  return {
    area,
    perimeter,
    reshetka,
    rows,
    total,
    perM2: area > 0 ? total / area : 0,
    positions: rows.length,
    color,
    cell,
    hanger,
    needs12: is100,
  };
}

/* ============================================================================
 * БЛОК: План монтажа и точный расчёт потолка Грильято (режимы «Точно» и «3D»)
 * ЗА ЧТО ОТВЕЧАЕТ: Строит реальную раскладку модулей 600×600 мм, линии несущих направляющих 2,4 м
 *   (хлысты 2400 мм со стыками на границах модулей и соединителями ПГ), поперечные направляющие
 *   1,2 / 0,6 м, точки евро-подвесов и периметральный угол PL19×24, а затем считает по этой схеме
 *   штучное количество материалов. Особенности:
 *   — при раскладке «Симметрично» решётка центрируется относительно несущих направляющих 2,4 м
 *     (линии направляющих располагаются зеркально относительно центра помещения);
 *   — профили «мама» и «папа» считаются по той же формуле, что и в режиме «По формуле»;
 *   — подвесы стоят строго на линиях несущих направляющих 2,4 м, расстояние между ними ≤ 1,2 м.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЯ: Параметры помещения CalcInput, настройки раскладки GrilyatoPlanOptions
 *   и цены PriceMap.
 * КАК ИЗМЕНИТЬ: Максимальный шаг подвесов задаётся константой MAX_HANGER_STEP_MM (1200 мм), длина хлыстов —
 *   G24_STOCK_MM / G12_STOCK_MM / G06_STOCK_MM / ANGLE_STOCK_MM, предел детальной отрисовки —
 *   MAX_RENDER_MODS (80 модулей по стороне).
 * ========================================================================= */

export type GrilyatoCalcMode = "formula" | "exact" | "3d";
export type Grilyato3DViewMode = "corner" | "center" | "outside";
/** Подвид точного расчёта: обычный план монтажа или 3D-осмотр (кнопки «План» / «3D»). */
export type GrilyatoExactView = "plan" | "3d";
/** Масштаб 3D-камеры: «1x» — обычный угол обзора, «0.5x» — сверхширокоугольный (как на смартфоне). */
export type Grilyato3DZoom = "1x" | "0.5x";
/** Раскладка решётки: «От центра» (симметрично относительно несущих 2,4 м) или от одного из углов. */
export type GrilyatoAlignment = "center" | "topLeft" | "bottomLeft" | "topRight" | "bottomRight";

/** Подписи вариантов раскладки решётки в интерфейсе, CSV и печати. */
export const GRILYATO_ALIGNMENT_LABELS: Record<GrilyatoAlignment, string> = {
  center: "От центра",
  topLeft: "От левого верхнего",
  bottomLeft: "От левого нижнего",
  topRight: "От правого верхнего",
  bottomRight: "От правого нижнего",
};
export type GrilyatoRailDirection = "length" | "width";

export interface GrilyatoPlanOptions {
  alignment: GrilyatoAlignment;
  railDirection: GrilyatoRailDirection;
  reuseOffcuts: boolean;
  /** Смещение сетки модулей по осям помещения, с шагом выбранной ячейки. */
  offsetXmm: number;
  offsetYmm: number;
}

export const DEFAULT_GRILYATO_PLAN_OPTIONS: GrilyatoPlanOptions = {
  alignment: "center",
  railDirection: "length",
  reuseOffcuts: true,
  offsetXmm: 0,
  offsetYmm: 0,
};

/* БЛОК: Цвета стен и покрытия/цвета пола для 3D-вида Грильято */
export interface GrilyatoSurfaceColor {
  id: string;
  name: string;
  hex: string;
}

export const GRILYATO_WALL_COLORS: readonly GrilyatoSurfaceColor[] = [
  { id: "white", name: "Белый", hex: "#f2f0ea" },
  { id: "beige", name: "Бежевый", hex: "#e6dbc7" },
  { id: "light-gray", name: "Светло-серый", hex: "#d6dade" },
  { id: "gray", name: "Серый", hex: "#9ca3ab" },
  { id: "graphite", name: "Графит", hex: "#4a5159" },
  { id: "black", name: "Чёрный", hex: "#262a2f" },
  { id: "sand", name: "Жёлтый", hex: "#e8d38a" },
  { id: "green", name: "Зелёный", hex: "#9fb69e" },
  { id: "blue", name: "Синий", hex: "#8fb0cc" },
  { id: "terracotta", name: "Терракота", hex: "#c27d6b" },
];
export const DEFAULT_GRILYATO_WALL_COLOR = GRILYATO_WALL_COLORS[0].id;

/* БЛОК: Отделка стен в 3D-виде (GRILYATO_WALL_TYPES)
 * ЗА ЧТО ОТВЕЧАЕТ: Кнопки «Кирпич», «Бетон», «Обои», «Краска» в блоке «Стены» на страницах «Грильято»
 *   и «Армстронг». Отделка меняет рисунок стен в 3D-виде, цвет стен выбирается кружками ниже.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Задано прямо здесь; сам рисунок строит src/components/WallFinish3D.ts.
 * КАК ИЗМЕНИТЬ: Подпись кнопки — поле label; порядок кнопок — порядок строк в списке.
 *   Отделка по умолчанию — DEFAULT_GRILYATO_WALL_TYPE («Краска» — ровная стена без рисунка). */
export type GrilyatoWallType = "brick" | "concrete" | "wallpaper" | "paint";

export const GRILYATO_WALL_TYPES: readonly { id: GrilyatoWallType; label: string }[] = [
  { id: "brick", label: "Кирпич" },
  { id: "concrete", label: "Бетон" },
  { id: "wallpaper", label: "Обои" },
  { id: "paint", label: "Краска" },
];
export const DEFAULT_GRILYATO_WALL_TYPE: GrilyatoWallType = "paint";

export type GrilyatoFloorType = "laminate" | "tile" | "concrete";

export const GRILYATO_FLOOR_TYPES: readonly { id: GrilyatoFloorType; label: string }[] = [
  { id: "laminate", label: "Ламинат" },
  { id: "tile", label: "Керамогранит" },
  { id: "concrete", label: "Бетон" },
];
export const DEFAULT_GRILYATO_FLOOR_TYPE: GrilyatoFloorType = "laminate";

export const GRILYATO_FLOOR_COLORS: readonly GrilyatoSurfaceColor[] = [
  { id: "white", name: "Белый", hex: "#e8e6e0" },
  { id: "beige", name: "Бежевый", hex: "#d9cdb8" },
  { id: "light-oak", name: "Светлый дуб", hex: "#cfb48e" },
  { id: "oak", name: "Дуб", hex: "#b58d5f" },
  { id: "walnut", name: "Орех", hex: "#825b3d" },
  { id: "wenge", name: "Венге", hex: "#4a372b" },
  { id: "light-gray", name: "Светло-серый", hex: "#c8cbcf" },
  { id: "gray", name: "Серый", hex: "#90959c" },
  { id: "graphite", name: "Графит", hex: "#4b5057" },
];
export const DEFAULT_GRILYATO_FLOOR_COLOR = GRILYATO_FLOOR_COLORS[1].id;

export function getGrilyatoWallColor(id: string): GrilyatoSurfaceColor {
  return GRILYATO_WALL_COLORS.find((c) => c.id === id) ?? GRILYATO_WALL_COLORS[0];
}

export function getGrilyatoFloorColor(id: string): GrilyatoSurfaceColor {
  return GRILYATO_FLOOR_COLORS.find((c) => c.id === id) ?? GRILYATO_FLOOR_COLORS[1];
}

export interface GrilyatoAxisSummary {
  totalMm: number;
  leftEdgeMm: number;
  fullCount: number;
  rightEdgeMm: number;
  totalModules: number;
  /** Суммарные группы ширин модулей (не более 3 уникальных длин). */
  groups: { lenMm: number; count: number }[];
}

export interface GrilyatoPlanSegment {
  x1Mm: number;
  y1Mm: number;
  x2Mm: number;
  y2Mm: number;
  lenMm: number;
  isCut: boolean;
}

export interface GrilyatoPlanPoint {
  xMm: number;
  yMm: number;
}

export interface GrilyatoPlanCounts {
  totalModules: number;
  fullModules: number;
  cutModules: number;
  colsX: number;
  rowsY: number;
  mainLines: number;
  sub06Lines: number;
  crossLines: number;
  hangersPerLine: number;
  hangerStepMm: number;
  hangerMarginMm: number;
  splicesPerLine: number;
  g24PiecesPerLine: number;
  g24: number;
  g24Segments: number;
  g24Saved: number;
  g12: number;
  g12Segments: number;
  g12Saved: number;
  g06: number;
  g06Segments: number;
  g06Saved: number;
  conn: number;
  hang: number;
  angle: number;
  angleSaved: number;
  totalSaved: number;
  /** Количество установленных светильников 600×600 мм. */
  lightCount: number;
  /** Дополнительные подвесы на светильники (по 4 шт на каждый светильник). */
  lightHangers: number;
}

export interface GrilyatoPlanCellRect {
  xMm: number;
  yMm: number;
  wMm: number;
  hMm: number;
}

export interface GrilyatoPlanLightRect extends GrilyatoPlanCellRect {
  key: string;
  col: number;
  row: number;
}

export interface GrilyatoPlanLayout {
  lengthMm: number;
  widthMm: number;
  cellMm: number;
  is100: boolean;
  railStepM: number;
  options: GrilyatoPlanOptions;
  axisX: GrilyatoAxisSummary;
  axisY: GrilyatoAxisSummary;
  /** Массивы ширин колонок/рядов в мм (пустые при упрощённом рендере больших залов). */
  colSpansMm: number[];
  rowSpansMm: number[];
  colBreaksMm: number[];
  rowBreaksMm: number[];
  g24Segments: GrilyatoPlanSegment[];
  g12Segments: GrilyatoPlanSegment[];
  g06Segments: GrilyatoPlanSegment[];
  splices: GrilyatoPlanPoint[];
  hangers: GrilyatoPlanPoint[];
  /** Позиции линий несущих 2,4 м в миллиметрах поперёк их направления. */
  railLinesMm: number[];
  /** True, если план построен по произвольному контуру помещения («Построить»). */
  isCustom: boolean;
  /** Вершины нормализованного произвольного контура в мм (от (0,0)). */
  polygonMm?: GrilyatoPlanPoint[];
  /** Подрезные ячейки сетки (для штриховки внутри произвольного контура). */
  cutCellsMm?: GrilyatoPlanCellRect[];
  /** Ключи «col:row» всех целых модулей 600×600 внутри произвольного контура. */
  fullCellKeys?: string[];
  /** Установленные и проверенные светильники 600×600 мм (только в целых модулях). */
  lights: GrilyatoPlanLightRect[];
  /** Фактическая площадь и периметр контура (для прямоугольника = L×W и 2(L+W)). */
  areaM2: number;
  perimeterM: number;
  /** Длины стен контура в метрах. */
  wallLengthsM?: number[];
  /** True для сверхкрупных залов (> 80 модулей по стороне): чертёж упрощён, расчёт остаётся точным. */
  renderSimplified: boolean;
  counts: GrilyatoPlanCounts;
}

export interface GrilyatoExactResult extends CalcResult {
  plan: GrilyatoPlanLayout;
}

const MOD_MM = 600;
const G24_STOCK_MM = 2400;
const G12_STOCK_MM = 1200;
const G06_STOCK_MM = 600;
const ANGLE_STOCK_MM = 3000;
/** Максимальное расстояние между соседними евро-подвесами на линии несущей 2,4 м. */
const MAX_HANGER_STEP_MM = 1200;
const MAX_RENDER_MODS = 80;
const MAX_RENDER_HANGERS = 1600;
const RAIL_SYMM_TOL_MM = 2;

const toMm = (v: number) => Math.max(1, Math.round(Math.max(0.001, v) * 1000));

function addDemand(map: Map<number, number>, lenMm: number, count: number): void {
  if (lenMm <= 0 || count <= 0) return;
  map.set(lenMm, (map.get(lenMm) ?? 0) + count);
}

/* БЛОК: Раскладка одной оси помещения (оси модулей 600 мм)
 * ЗА ЧТО ОТВЕЧАЕТ: Описывает, как вдоль длины или ширины комнаты чередуются целые модули 600 мм и
 *   подрезанные кассеты у стен.
 * КАК ИЗМЕНИТЬ: Меняйте аргумент edgeMm у axisFromEdgeCut либо логику выбора в buildSymmetricAxis. */
function axisLayout(
  totalMm: number,
  leftEdgeMm: number,
  fullCount: number,
  rightEdgeMm: number,
): GrilyatoAxisSummary {
  const totalModules = (leftEdgeMm > 0 ? 1 : 0) + fullCount + (rightEdgeMm > 0 ? 1 : 0);
  const groupMap = new Map<number, number>();
  addDemand(groupMap, leftEdgeMm, 1);
  addDemand(groupMap, MOD_MM, fullCount);
  addDemand(groupMap, rightEdgeMm, 1);
  return {
    totalMm,
    leftEdgeMm,
    fullCount,
    rightEdgeMm,
    totalModules,
    groups: Array.from(groupMap.entries()).map(([lenMm, count]) => ({ lenMm, count })),
  };
}

/** Раскладка с подрезкой edgeMm у левой стены и остатком у правой (симметричная, если позволяет длина). */
function axisFromEdgeCut(totalMm: number, edgeMm: number): GrilyatoAxisSummary {
  if (edgeMm >= totalMm) {
    return axisLayout(totalMm, totalMm, 0, 0);
  }
  const rest = totalMm - edgeMm;
  const full = Math.floor(rest / MOD_MM);
  const right = rest - full * MOD_MM;
  return axisLayout(totalMm, edgeMm, full, right);
}

/** Ширины модулей вдоль оси (в мм). */
export function grilyatoAxisSpans(axis: GrilyatoAxisSummary): number[] {
  const out: number[] = [];
  if (axis.leftEdgeMm > 0) out.push(axis.leftEdgeMm);
  for (let i = 0; i < axis.fullCount; i++) out.push(MOD_MM);
  if (axis.rightEdgeMm > 0) out.push(axis.rightEdgeMm);
  return out;
}

/** Границы модулей вдоль оси, включая 0 и полную длину (в мм). */
export function grilyatoAxisBreaks(axis: GrilyatoAxisSummary): number[] {
  const breaks = [0];
  let acc = 0;
  for (const s of grilyatoAxisSpans(axis)) {
    acc += s;
    breaks.push(acc);
  }
  return breaks;
}

/** Позиции линий несущих 2,4 м: внутренние границы модулей через каждые railEvery модулей. */
function railPositionsMm(axis: GrilyatoAxisSummary, railEvery: number): number[] {
  const breaks = grilyatoAxisBreaks(axis);
  const internal = axis.totalModules - 1;
  const out: number[] = [];
  for (let i = 0; i < internal; i += railEvery) out.push(breaks[i + 1]);
  return out;
}

/** Проверяет, зеркальны ли линии несущих 2,4 м относительно центра помещения. */
function isRailSetSymmetric(totalMm: number, positions: number[]): boolean {
  if (positions.length === 0) return true;
  return positions.every((p) =>
    positions.some((q) => Math.abs(q - (totalMm - p)) <= RAIL_SYMM_TOL_MM),
  );
}

/* БЛОК: Симметричная раскладка относительно несущих 2,4 м (buildSymmetricAxis)
 * ЗА ЧТО ОТВЕЧАЕТ: Подбирает такую раскладку модулей, при которой линии несущих направляющих 2,4 м
 *   стоят зеркально относительно центра помещения. Из двух возможных центрованных вариантов выбирается
 *   лучший: сначала без подрезки вообще, затем с широкой подрезкой (≥ 300 мм), затем ≥ 150 мм.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЯ: Полная длина оси и шаг несущих (1 модуль для 50/75, 2 модуля для 100×100).
 * КАК ИЗМЕНИТЬ: Пороги отбора вариантов меняются в функции score() ниже. */
function buildSymmetricAxis(totalMm: number, railEvery: number): GrilyatoAxisSummary {
  const r = totalMm % MOD_MM;
  const half = r / 2;
  const base = Number.isInteger(half) ? half : Math.floor(half);
  const candidates = [base, base + 300].filter((m) => m >= 0 && m < MOD_MM);

  const score = (a: GrilyatoAxisSummary): number => {
    const symmetricRails = isRailSetSymmetric(totalMm, railPositionsMm(a, railEvery));
    const gridSymmetric = Math.abs(a.leftEdgeMm - a.rightEdgeMm) <= RAIL_SYMM_TOL_MM;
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

/** Раскладка от угла: целые модули от стартового края (левого/верхнего), подрезка у дальнего края.
 *  При fromStart=false — наоборот: целые модули от дальнего края (правого/нижнего), подрезка у стартового. */
function buildCornerAxis(totalMm: number, fromStart: boolean): GrilyatoAxisSummary {
  const full = Math.floor(totalMm / MOD_MM);
  const rem = totalMm - full * MOD_MM;
  return fromStart ? axisLayout(totalMm, 0, full, rem) : axisLayout(totalMm, rem, full, 0);
}

/** Сдвигает фазу сетки, сохраняя размер модулей и пересчитывая подрезки у обеих стен. */
function shiftAxis(axis: GrilyatoAxisSummary, offsetMm: number): GrilyatoAxisSummary {
  if (!offsetMm) return axis;
  const phase = ((axis.leftEdgeMm + offsetMm) % MOD_MM + MOD_MM) % MOD_MM;
  return axisFromEdgeCut(axis.totalMm, phase);
}

/* БЛОК: Упаковка отрезков в хлысты (packStock) — раскрой с учётом обрезков
 * ЗА ЧТО ОТВЕЧАЕТ: Считает, сколько хлыстов stockMm нужно, чтобы нарезать все отрезки из списка lengths.
 *   При reuse=false каждый отрезок берётся из своего хлыста; при reuse=true пригодные остатки
 *   используются повторно (алгоритм «первый подходящий» по убыванию длины).
 * КАК ИЗМЕНИТЬ: Менять не требуется. */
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
  const stock = bins.length;
  return { stock, pieces, saved: pieces - stock };
}

/** Раскрой пристенного угла PL19×24 (хлысты 3,0 м) по произвольному списку длин стен. */
function packSideAngles(sidesMm: readonly number[], reuse: boolean): { stock: number; saved: number } {
  let whole = 0;
  const rems: number[] = [];

  for (const raw of sidesMm) {
    const s = Math.max(0, Math.round(raw));
    if (s <= 0) continue;
    whole += Math.floor(s / ANGLE_STOCK_MM);
    const rem = s % ANGLE_STOCK_MM;
    if (rem > 0) rems.push(rem);
  }

  const rawStock = whole + rems.length;
  if (!reuse || rems.length <= 1) {
    return { stock: rawStock, saved: 0 };
  }

  rems.sort((a, b) => b - a);
  const bins: number[] = [];
  for (const r of rems) {
    const idx = bins.findIndex((left) => left >= r);
    if (idx >= 0) bins[idx] -= r;
    else bins.push(ANGLE_STOCK_MM - r);
  }

  const stock = whole + bins.length;
  return { stock, saved: rawStock - stock };
}

/** Раскрой пристенного угла PL19×24 (хлысты 3,0 м) по 4 стенам прямоугольника. */
function packWallAngles(lengthMm: number, widthMm: number, reuse: boolean): { stock: number; saved: number } {
  return packSideAngles([lengthMm, lengthMm, widthMm, widthMm], reuse);
}

/** Разбивает внутренний отрезок [startMm, endMm] на участки ≤ maxLenMm по границам сетки breaksMm. */
function splitIntervalByBreaks(
  startMm: number,
  endMm: number,
  breaksMm: readonly number[],
  maxLenMm: number,
): { stops: number[]; splices: number[] } {
  const inner: number[] = [];
  for (const b of breaksMm) {
    if (b > startMm + 2 && b < endMm - 2) inner.push(b);
  }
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
      while (cur - segStart > maxLenMm + 0.5) {
        const cut = segStart + maxLenMm;
        stops.push(cut);
        splices.push(cut);
        segStart = cut;
      }
    }
  }
  if (endMm > stops[stops.length - 1] + 0.5) stops.push(endMm);
  return { stops, splices };
}

/* БЛОК: Расстановка подвесов на одной линии несущей 2,4 м (calcHangerLine)
 * ЗА ЧТО ОТВЕЧАЕТ: Подвесы стоят строго по линии несущей направляющей 2,4 м; расстояние между соседними
 *   подвесами не превышает 1,2 м. Подвесы распределяются равномерно по длине линии.
 * КАК ИЗМЕНИТЬ: Максимальный шаг меняется константой MAX_HANGER_STEP_MM. */
function calcHangerLine(spanMm: number): {
  count: number;
  stepMm: number;
  marginMm: number;
  positionsMm: number[];
} {
  if (spanMm <= 0) return { count: 0, stepMm: 0, marginMm: 0, positionsMm: [] };
  const count = Math.max(1, Math.ceil(spanMm / MAX_HANGER_STEP_MM));
  const stepMm = spanMm / count;
  const marginMm = stepMm / 2;
  const positionsMm =
    count <= 200 ? Array.from({ length: count }, (_, i) => marginMm + i * stepMm) : [];
  return { count, stepMm, marginMm, positionsMm };
}

/** Количество внутренних профилей ячейки cellMm в пролёте spanMm. */
export function countModuleRibs(spanMm: number, cellMm: number): number {
  return Math.max(0, Math.ceil(spanMm / cellMm) - 1);
}

/* БЛОК: Позиции решётки Грильято вдоль оси (grilyatoCellLines)
 * ЗА ЧТО ОТВЕЧАЕТ: Возвращает отсортированные позиции U-профилей («мама»/«папа») в миллиметрах —
 *   внутри каждого модуля профили стоят с шагом ячейки, на границе модуля профиль есть всегда.
 *   Используется 3D-видом для отрисовки потолка.
 * КАК ИЗМЕНИТЬ: Шаг задаётся аргументом cellMm (50, 75 или 100 мм). */
export function grilyatoCellLines(axis: GrilyatoAxisSummary, cellMm: number): number[] {
  const out: number[] = [];
  let pos = 0;
  const spans = grilyatoAxisSpans(axis);
  for (let spanIndex = 0; spanIndex < spans.length; spanIndex++) {
    const span = spans[spanIndex];
    const end = pos + span;
    const firstOffset = spanIndex === 0 && axis.leftEdgeMm > 0
      ? (span % cellMm || cellMm)
      : cellMm;
    for (let p = pos + firstOffset; p < end; p += cellMm) out.push(p);
    if (end < axis.totalMm) out.push(end);
    pos = end;
  }
  return out;
}

/* БЛОК: Построение плана монтажа Грильято (buildGrilyatoPlan)
 * ЗА ЧТО ОТВЕЧАЕТ: Считает геометрию потолка в миллиметрах и точные базовые количества всех позиций
 *   (до добавления запаса %). Одна и та же геометрия используется и для чертежа, и для сметы,
 *   поэтому числа в таблице всегда совпадают со схемой.
 * КАК ИЗМЕНИТЬ: Правила раскладки — в buildSymmetricAxis / buildEdgeAxis, шаг подвесов —
 *   в MAX_HANGER_STEP_MM, раскрой хлыстов — в packStock. */
/** Проверяет, является ли ячейка (col, row) целым модулем 600×600 мм, доступным для установки светильника. */
export function isGrilyatoCellFull(
  plan: Pick<GrilyatoPlanLayout, "renderSimplified" | "isCustom" | "colSpansMm" | "rowSpansMm" | "fullCellKeys">,
  col: number,
  row: number,
): boolean {
  if (plan.renderSimplified) return false;
  if (col < 0 || row < 0 || col >= plan.colSpansMm.length || row >= plan.rowSpansMm.length) return false;
  if (plan.colSpansMm[col] !== MOD_MM || plan.rowSpansMm[row] !== MOD_MM) return false;
  if (plan.isCustom) {
    return Boolean(plan.fullCellKeys?.includes(`${col}:${row}`));
  }
  return true;
}

/** Преобразует список ключей «col:row» в проверенный массив целых 600×600 светильников (без дублей). */
export function resolveGrilyatoLights(
  colSpansMm: readonly number[],
  rowSpansMm: readonly number[],
  colBreaksMm: readonly number[],
  rowBreaksMm: readonly number[],
  lightKeys: readonly string[] | undefined,
  customFullSet?: ReadonlySet<string> | null,
): GrilyatoPlanLightRect[] {
  if (!lightKeys?.length || colSpansMm.length === 0 || rowSpansMm.length === 0) return [];
  const seen = new Set<string>();
  const out: GrilyatoPlanLightRect[] = [];
  for (const raw of lightKeys) {
    const m = /^(\d+):(\d+)$/.exec(String(raw).trim());
    if (!m) continue;
    const col = Number(m[1]);
    const row = Number(m[2]);
    const key = `${col}:${row}`;
    if (seen.has(key)) continue;
    if (col < 0 || row < 0 || col >= colSpansMm.length || row >= rowSpansMm.length) continue;
    if (colSpansMm[col] !== MOD_MM || rowSpansMm[row] !== MOD_MM) continue;
    if (customFullSet && !customFullSet.has(key)) continue;
    seen.add(key);
    out.push({
      key,
      col,
      row,
      xMm: colBreaksMm[col],
      yMm: rowBreaksMm[row],
      wMm: MOD_MM,
      hMm: MOD_MM,
    });
  }
  return out;
}

export function buildGrilyatoPlan(
  input: CalcInput,
  options: GrilyatoPlanOptions = DEFAULT_GRILYATO_PLAN_OPTIONS,
  customContour?: CustomRoomContour | null,
  lightKeys?: readonly string[],
): GrilyatoPlanLayout {
  const cell = CELL_SIZES.find((c) => c.mm === input.cellMm) ?? CELL_SIZES[2];
  const is100 = cell.mm === 100;
  const railStepM = is100 ? 1.2 : 0.6;
  /** Сколько модулей 600 мм между соседними линиями несущих 2,4 м. */
  const railEvery = is100 ? 2 : 1;
  const horizontal = options.railDirection === "length";

  const customNorm =
    customContour && isSimplePolygon(customContour.points)
      ? normalizeRoomPoints(customContour.points)
      : null;

  const lengthM = customNorm ? customNorm.bounds.width : input.length;
  const widthM = customNorm ? customNorm.bounds.height : input.width;
  const alongM = horizontal ? lengthM : widthM;
  const acrossM = horizontal ? widthM : lengthM;

  /* Раскладка осей: «От центра» — симметрично относительно несущих 2,4 м;
     угловые варианты — целые модули от выбранного угла, подрезка у противоположных стен. */
  const align = options.alignment;
  const fromLeft = align === "topLeft" || align === "bottomLeft";
  const fromTop = align === "topLeft" || align === "topRight";
  const buildAxis = (totalMm: number, railEveryN: number, fromStart: boolean) =>
    align === "center" ? buildSymmetricAxis(totalMm, railEveryN) : buildCornerAxis(totalMm, fromStart);

  /* Ось вдоль несущей 2,4 м. */
  const axisAlongBase = buildAxis(toMm(alongM), 1, horizontal ? fromLeft : fromTop);
  /* Ось поперёк несущей: при «От центра» решётка центрируется относительно несущих 2,4 м. */
  const axisAcrossBase = buildAxis(toMm(acrossM), railEvery, horizontal ? fromTop : fromLeft);
  const axisAlong = shiftAxis(axisAlongBase, horizontal ? options.offsetXmm : options.offsetYmm);
  const axisAcross = shiftAxis(axisAcrossBase, horizontal ? options.offsetYmm : options.offsetXmm);

  const axisX = horizontal ? axisAlong : axisAcross;
  const axisY = horizontal ? axisAcross : axisAlong;

  const alongSpans = grilyatoAxisSpans(axisAlong);
  const acrossSpans = grilyatoAxisSpans(axisAcross);
  const alongBreaks = grilyatoAxisBreaks(axisAlong);
  const acrossBreaks = grilyatoAxisBreaks(axisAcross);
  const alongInternal = alongBreaks.slice(1, -1);
  const acrossInternal = acrossBreaks.slice(1, -1);
  const alongInternalCount = alongInternal.length;

  /* Линии несущих 2,4 м — на внутренних границах модулей (каждая railEvery-я). */
  const mainAcrossPos = railPositionsMm(axisAcross, railEvery);
  const mainLines = mainAcrossPos.length;
  const sub06AcrossPos = is100 ? acrossInternal.filter((p) => !mainAcrossPos.includes(p)) : [];
  const sub06Lines = sub06AcrossPos.length;

  const renderSimplified = axisX.totalModules > MAX_RENDER_MODS || axisY.totalModules > MAX_RENDER_MODS;
  const colSpansMm = renderSimplified ? [] : grilyatoAxisSpans(axisX);
  const rowSpansMm = renderSimplified ? [] : grilyatoAxisSpans(axisY);
  const colBreaksMm = renderSimplified ? [] : grilyatoAxisBreaks(axisX);
  const rowBreaksMm = renderSimplified ? [] : grilyatoAxisBreaks(axisY);

  const mapSeg = (u1: number, v1: number, u2: number, v2: number, stockMm: number): GrilyatoPlanSegment => {
    const lenMm = Math.abs(u2 - u1) + Math.abs(v2 - v1);
    return horizontal
      ? { x1Mm: u1, y1Mm: v1, x2Mm: u2, y2Mm: v2, lenMm, isCut: lenMm < stockMm }
      : { x1Mm: v1, y1Mm: u1, x2Mm: v2, y2Mm: u2, lenMm, isCut: lenMm < stockMm };
  };
  const mapPt = (u: number, v: number): GrilyatoPlanPoint =>
    horizontal ? { xMm: u, yMm: v } : { xMm: v, yMm: u };

  /* Ветка для произвольного построенного помещения («Построить») */
  if (customNorm) {
    const polyPts = customNorm.points;
    const polygonMm: GrilyatoPlanPoint[] = polyPts.map((p) => ({
      xMm: Math.round(p.x * 1000),
      yMm: Math.round(p.y * 1000),
    }));
    const clipAlong = (vMm: number): [number, number][] =>
      (horizontal
        ? clipHorizontalLineToPolygon(vMm / 1000, polyPts)
        : clipVerticalLineToPolygon(vMm / 1000, polyPts)
      )
        .map(([a, b]): [number, number] => [Math.round(a * 1000), Math.round(b * 1000)])
        .filter(([a, b]) => b - a > 10);

    const clipAcross = (uMm: number): [number, number][] =>
      (horizontal
        ? clipVerticalLineToPolygon(uMm / 1000, polyPts)
        : clipHorizontalLineToPolygon(uMm / 1000, polyPts)
      )
        .map(([a, b]): [number, number] => [Math.round(a * 1000), Math.round(b * 1000)])
        .filter(([a, b]) => b - a > 10);

    const g24Demand: number[] = [];
    const g12Demand: number[] = [];
    const g06Demand: number[] = [];
    const g24Segments: GrilyatoPlanSegment[] = [];
    const g12Segments: GrilyatoPlanSegment[] = [];
    const g06Segments: GrilyatoPlanSegment[] = [];
    const splices: GrilyatoPlanPoint[] = [];
    const hangers: GrilyatoPlanPoint[] = [];
    const activeRailLinesMm: number[] = [];
    let conn = 0;
    let hang = 0;
    let maxHangerStepMm = 0;
    let activeMainRuns = 0;
    let activeSub06Lines = 0;
    let activeCrossLines = 0;

    // 1. Несущие 2,4 м, стыки и подвесы (строго по линиям несущей, шаг ≤ 1,2 м)
    for (const v of mainAcrossPos) {
      const runs = clipAlong(v);
      if (runs.length === 0) continue;
      activeRailLinesMm.push(v);
      for (const [u1, u2] of runs) {
        activeMainRuns++;
        const { stops, splices: sp } = splitIntervalByBreaks(u1, u2, alongBreaks, G24_STOCK_MM);
        for (let s = 0; s < stops.length - 1; s++) {
          const len = stops[s + 1] - stops[s];
          g24Demand.push(len);
          if (!renderSimplified) {
            g24Segments.push(mapSeg(stops[s], v, stops[s + 1], v, G24_STOCK_MM));
          }
        }
        conn += sp.length;
        if (!renderSimplified) {
          for (const sx of sp) splices.push(mapPt(sx, v));
        }

        const hl = calcHangerLine(u2 - u1);
        hang += hl.count;
        if (hl.stepMm > maxHangerStepMm) maxHangerStepMm = hl.stepMm;
        if (!renderSimplified && hang <= MAX_RENDER_HANGERS) {
          for (const hu of hl.positionsMm) hangers.push(mapPt(u1 + hu, v));
        }
      }
    }

    // 2. Поперечные 1,2 м (для 100×100) и 0,6 м
    if (is100) {
      for (const u of alongInternal) {
        const runs = clipAcross(u);
        if (runs.length === 0) continue;
        activeCrossLines++;
        for (const [v1, v2] of runs) {
          const innerMain = mainAcrossPos.filter((m) => m > v1 + 2 && m < v2 - 2);
          const stops = [v1, ...innerMain, v2];
          for (let s = 0; s < stops.length - 1; s++) {
            const sub = splitIntervalByBreaks(stops[s], stops[s + 1], acrossBreaks, G12_STOCK_MM);
            for (let k = 0; k < sub.stops.length - 1; k++) {
              g12Demand.push(sub.stops[k + 1] - sub.stops[k]);
              if (!renderSimplified) {
                g12Segments.push(mapSeg(u, sub.stops[k], u, sub.stops[k + 1], G12_STOCK_MM));
              }
            }
          }
        }
      }
      for (const v of sub06AcrossPos) {
        const runs = clipAlong(v);
        if (runs.length === 0) continue;
        activeSub06Lines++;
        for (const [u1, u2] of runs) {
          const inner = alongInternal.filter((m) => m > u1 + 2 && m < u2 - 2);
          const stops = [u1, ...inner, u2];
          for (let s = 0; s < stops.length - 1; s++) {
            g06Demand.push(stops[s + 1] - stops[s]);
            if (!renderSimplified) {
              g06Segments.push(mapSeg(stops[s], v, stops[s + 1], v, G06_STOCK_MM));
            }
          }
        }
      }
    } else {
      for (const u of alongInternal) {
        const runs = clipAcross(u);
        if (runs.length === 0) continue;
        activeCrossLines++;
        for (const [v1, v2] of runs) {
          const inner = acrossInternal.filter((m) => m > v1 + 2 && m < v2 - 2);
          const stops = [v1, ...inner, v2];
          for (let s = 0; s < stops.length - 1; s++) {
            g06Demand.push(stops[s + 1] - stops[s]);
            if (!renderSimplified) {
              g06Segments.push(mapSeg(u, stops[s], u, stops[s + 1], G06_STOCK_MM));
            }
          }
        }
      }
    }

    const g24Pack = packStock(g24Demand, G24_STOCK_MM, options.reuseOffcuts);
    const g12Pack = packStock(g12Demand, G12_STOCK_MM, options.reuseOffcuts);
    const g06Pack = packStock(g06Demand, G06_STOCK_MM, options.reuseOffcuts);
    const anglePack = packSideAngles(
      customNorm.edgeLengths.map((l) => l * 1000),
      options.reuseOffcuts,
    );

    // 3. Точный подсчёт целых и подрезных кассет внутри многоугольника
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
          const isFull = wMm === MOD_MM && hMm === MOD_MM && overlap >= 0.359;
          if (isFull) {
            fullModules++;
            const k = `${cIdx}:${r}`;
            fullCellKeys.push(k);
            fullCellSet.add(k);
          } else {
            cutModules++;
            cutCellsMm.push({ xMm: x1Mm, yMm: y1Mm, wMm, hMm });
          }
        }
      }
    } else {
      const estTotal = Math.max(1, Math.ceil(customNorm.area / 0.36));
      const estPerimCuts = Math.min(estTotal, Math.ceil(customNorm.perimeter / 0.6));
      fullModules = Math.max(0, estTotal - estPerimCuts);
      cutModules = estTotal - fullModules;
    }

    const lights = renderSimplified
      ? []
      : resolveGrilyatoLights(colSpansMm, rowSpansMm, colBreaksMm, rowBreaksMm, lightKeys, fullCellSet);
    const lightCount = lights.length;
    const lightHangers = lightCount * 4;

    const totalModules = fullModules + cutModules;
    const totalSaved = g24Pack.saved + g12Pack.saved + g06Pack.saved + anglePack.saved;
    const avgHangersPerLine = activeMainRuns > 0 ? Math.round(hang / activeMainRuns) : 0;
    const avgSplicesPerLine = activeMainRuns > 0 ? Math.round(conn / activeMainRuns) : 0;

    return {
      lengthMm: axisX.totalMm,
      widthMm: axisY.totalMm,
      cellMm: cell.mm,
      is100,
      railStepM,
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
      railLinesMm: activeRailLinesMm,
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
        sub06Lines: activeSub06Lines,
        crossLines: activeCrossLines,
        hangersPerLine: avgHangersPerLine,
        hangerStepMm: Math.min(MAX_HANGER_STEP_MM, Math.round(maxHangerStepMm)),
        hangerMarginMm: Math.round(maxHangerStepMm / 2),
        splicesPerLine: avgSplicesPerLine,
        g24PiecesPerLine: activeMainRuns > 0 ? Math.ceil(g24Pack.pieces / activeMainRuns) : 0,
        g24: g24Pack.stock,
        g24Segments: g24Pack.pieces,
        g24Saved: g24Pack.saved,
        g12: g12Pack.stock,
        g12Segments: g12Pack.pieces,
        g12Saved: g12Pack.saved,
        g06: g06Pack.stock,
        g06Segments: g06Pack.pieces,
        g06Saved: g06Pack.saved,
        conn,
        hang,
        angle: anglePack.stock,
        angleSaved: anglePack.saved,
        totalSaved,
        lightCount,
        lightHangers,
      },
    };
  }

  /* Ветка для стандартного прямоугольного помещения */
  /* Хлысты несущей 2,4 м: режем по 2400 мм, стыки — только на границах модулей. */
  const segEnds: number[] = [];
  let railPos = 0;
  let railSegStart = 0;
  for (const span of alongSpans) {
    if (railPos > railSegStart && railPos + span - railSegStart > G24_STOCK_MM) {
      segEnds.push(railPos);
      railSegStart = railPos;
    }
    railPos += span;
  }
  const lineStops = [0, ...segEnds, axisAlong.totalMm];
  const g24Lengths = lineStops.slice(1).map((to, i) => to - lineStops[i]);
  const splicesPerLine = segEnds.length;
  const g24PiecesPerLine = g24Lengths.length;

  const g24Demand: number[] = [];
  for (let i = 0; i < mainLines; i++) g24Demand.push(...g24Lengths);
  const g24Pack = packStock(g24Demand, G24_STOCK_MM, options.reuseOffcuts);
  const conn = mainLines * splicesPerLine;

  /* Поперечные несущие 1,2 м (только 100×100): между линиями 2,4 м и от стены до первой линии. */
  const crossStops = [0, ...mainAcrossPos, axisAcross.totalMm];
  const g12Lengths = crossStops.slice(1).map((to, i) => to - crossStops[i]);
  const g12Demand: number[] = [];
  if (is100) for (let i = 0; i < alongInternalCount; i++) g12Demand.push(...g12Lengths);
  const g12Pack = packStock(g12Demand, G12_STOCK_MM, options.reuseOffcuts);

  /* Несущие 0,6 м: для 100×100 — параллельно 2,4 м между ними, для 50/75 — поперёк на каждой границе. */
  const g06Demand: number[] = [];
  if (is100) {
    for (let i = 0; i < sub06Lines; i++) g06Demand.push(...alongSpans);
  } else {
    for (let i = 0; i < alongInternalCount; i++) g06Demand.push(...acrossSpans);
  }
  const g06Pack = packStock(g06Demand, G06_STOCK_MM, options.reuseOffcuts);

  /* Подвесы: строго на линиях несущих 2,4 м, расстояние между ними ≤ 1,2 м. */
  const hangerLine = calcHangerLine(axisAlong.totalMm);
  const hang = mainLines * hangerLine.count;

  const anglePack = packWallAngles(axisX.totalMm, axisY.totalMm, options.reuseOffcuts);

  const totalModules = axisX.totalModules * axisY.totalModules;
  const fullModules = axisX.fullCount * axisY.fullCount;
  const cutModules = totalModules - fullModules;
  const totalSaved = g24Pack.saved + g12Pack.saved + g06Pack.saved + anglePack.saved;

  const g24Segments: GrilyatoPlanSegment[] = [];
  const g12Segments: GrilyatoPlanSegment[] = [];
  const g06Segments: GrilyatoPlanSegment[] = [];
  const splices: GrilyatoPlanPoint[] = [];
  const hangers: GrilyatoPlanPoint[] = [];

  if (!renderSimplified) {
    const drawHangers = hang > 0 && hang <= MAX_RENDER_HANGERS;

    for (const v of mainAcrossPos) {
      for (let s = 0; s < lineStops.length - 1; s++) {
        g24Segments.push(mapSeg(lineStops[s], v, lineStops[s + 1], v, G24_STOCK_MM));
      }
      for (const e of segEnds) splices.push(mapPt(e, v));
      if (drawHangers) {
        for (const hu of hangerLine.positionsMm) hangers.push(mapPt(hu, v));
      }
    }

    if (is100) {
      for (const u of alongInternal) {
        for (let s = 0; s < crossStops.length - 1; s++) {
          g12Segments.push(mapSeg(u, crossStops[s], u, crossStops[s + 1], G12_STOCK_MM));
        }
      }
      for (const v of sub06AcrossPos) {
        for (let s = 0; s < alongBreaks.length - 1; s++) {
          g06Segments.push(mapSeg(alongBreaks[s], v, alongBreaks[s + 1], v, G06_STOCK_MM));
        }
      }
    } else {
      for (const u of alongInternal) {
        for (let s = 0; s < acrossBreaks.length - 1; s++) {
          g06Segments.push(mapSeg(u, acrossBreaks[s], u, acrossBreaks[s + 1], G06_STOCK_MM));
        }
      }
    }
  }

  const lights = renderSimplified
    ? []
    : resolveGrilyatoLights(colSpansMm, rowSpansMm, colBreaksMm, rowBreaksMm, lightKeys, null);
  const lightCount = lights.length;
  const lightHangers = lightCount * 4;

  return {
    lengthMm: axisX.totalMm,
    widthMm: axisY.totalMm,
    cellMm: cell.mm,
    is100,
    railStepM,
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
      sub06Lines,
      crossLines: alongInternalCount,
      hangersPerLine: hangerLine.count,
      hangerStepMm: Math.round(hangerLine.stepMm),
      hangerMarginMm: Math.round(hangerLine.marginMm),
      splicesPerLine,
      g24PiecesPerLine,
      g24: g24Pack.stock,
      g24Segments: g24Pack.pieces,
      g24Saved: g24Pack.saved,
      g12: g12Pack.stock,
      g12Segments: g12Pack.pieces,
      g12Saved: g12Pack.saved,
      g06: g06Pack.stock,
      g06Segments: g06Pack.pieces,
      g06Saved: g06Pack.saved,
      conn,
      hang,
      angle: anglePack.stock,
      angleSaved: anglePack.saved,
      totalSaved,
      lightCount,
      lightHangers,
    },
  };
}

function withSpare(baseQty: number, sparePct: number): number {
  if (baseQty <= 0) return 0;
  const pct = Math.min(50, Math.max(0, sparePct));
  if (pct === 0) return baseQty;
  return ceil(baseQty * (1 + pct / 100));
}

function pluralRu(n: number, one: string, few: string, many: string): string {
  const abs = Math.abs(n) % 100;
  const mod10 = abs % 10;
  if (abs > 10 && abs < 20) return many;
  if (mod10 === 1) return one;
  if (mod10 >= 2 && mod10 <= 4) return few;
  return many;
}

/* БЛОК: Точная смета по плану монтажа (calcGrilyatoByPlan)
 * ЗА ЧТО ОТВЕЧАЕТ: Рассчитывает смету по построенному плану монтажа. Профили «мама» и «папа»
 *   считаются по формуле режима «Быстрый расчёт»; несущие, соединители, подвесы и угол — по плану.
 * КАК ИЗМЕНИТЬ: Формулы подсчёта каждой позиции — в теле функции; артикулы — в таблице ART выше. */
export function calcGrilyatoByPlan(
  input: CalcInput,
  prices: PriceMap,
  options: GrilyatoPlanOptions = DEFAULT_GRILYATO_PLAN_OPTIONS,
  customContour?: CustomRoomContour | null,
  lightKeys?: readonly string[],
): GrilyatoExactResult {
  const color = COLORS.find((c) => c.id === input.colorId) ?? COLORS[0];
  const cell = CELL_SIZES.find((c) => c.mm === input.cellMm) ?? CELL_SIZES[2];
  const hanger = HANGERS.find((h) => h.len === input.hangerLen) ?? HANGERS[1];
  const pct = Math.min(50, Math.max(0, input.sparePct));

  const plan = buildGrilyatoPlan(input, options, customContour, lightKeys);
  const c = plan.counts;
  const area = plan.areaM2;
  const perimeter = plan.perimeterM;
  const lightCount = c.lightCount;
  const lightHangers = c.lightHangers;
  const removedProfiles = lightCount * cell.momFactor;

  const latticeModules = Math.max(0, c.totalModules - lightCount);
  const reshetka = withSpare(latticeModules, pct);

  /* «Мама» и «папа» — по формуле «Быстрый расчёт» за вычетом кассет, заменённых светильниками 600×600. */
  const profileQty =
    lightCount === 0
      ? ceil(area * 2.78 * cell.momFactor * (1 + pct / 100))
      : lightCount >= c.totalModules
        ? 0
        : Math.max(0, ceil(Math.max(0, area * 2.78 - lightCount) * cell.momFactor * (1 + pct / 100)));

  const g24Qty = withSpare(c.g24, pct);
  const g12Qty = plan.is100 ? withSpare(c.g12, pct) : 0;
  const g06Qty = withSpare(c.g06, pct);
  const connQty = withSpare(c.conn, pct);
  /* На каждый светильник 600×600 добавляется по 4 евро-подвеса. */
  const railHangWithSpare = withSpare(c.hang, pct);
  const hangQty = railHangWithSpare + lightHangers;
  const angleQty = withSpare(c.angle, pct);

  const spareSuffix = (base: number, final: number) =>
    pct > 0 && final !== base ? ` · по плану ${fmt.format(base)} + запас ${pct}%` : "";
  const savedSuffix = (saved: number) => (saved > 0 ? `, из обрезков −${fmt.format(saved)} шт` : "");

  const N = color.name;
  const sizeTxt = `${cell.key}мм. цвет ${N}`;
  const mk = (key: string, art: string, name: string, qty: number, unit: string, note: string): SpecRow => {
    const entry = prices[art];
    const p = entry?.price ?? 0;
    return { key, art, name, qty, unit, price: p, sum: money(qty * p), url: entry?.url, missing: !entry, note };
  };

  const spanAlongM = options.railDirection === "length" ? input.length : input.width;
  const formulaNote = `формула «Быстрый расчёт»: S × 2,78 × ${cell.momFactor}`;
  const lightSubNote =
    lightCount > 0
      ? ` · −${fmt.format(removedProfiles)} шт (${fmt.format(lightCount)} ${pluralRu(lightCount, "светильник", "светильника", "светильников")})`
      : "";

  const rows: SpecRow[] = [
    mk(
      "mom",
      ART.mom[cell.key][N],
      `Grigliato «мама» ${sizeTxt}`,
      profileQty,
      "шт",
      `${formulaNote}${lightSubNote}${pct > 0 ? ` · запас ${pct}%` : ""}`,
    ),
    mk(
      "dad",
      ART.dad[cell.key][N],
      `Grigliato «папа» ${sizeTxt}`,
      profileQty,
      "шт",
      `${formulaNote}${lightSubNote}${pct > 0 ? ` · запас ${pct}%` : ""}`,
    ),
    mk(
      "g24",
      ART.g24[cell.key][N],
      `Grigliato Несущая направляющая 2,4 м ${sizeTxt}`,
      g24Qty,
      "шт",
      c.mainLines === 0
        ? "пролёт ≤ 0,6 м — решётка опирается на пристенный угол"
        : plan.isCustom
          ? `${fmt.format(c.mainLines)} ${pluralRu(c.mainLines, "линия", "линии", "линий")} по контуру → ${fmt.format(c.g24Segments)} ${pluralRu(c.g24Segments, "участок", "участка", "участков")}${savedSuffix(c.g24Saved)} · стыков ${fmt.format(c.conn)}${spareSuffix(c.g24, g24Qty)}`
          : `${fmt.format(c.mainLines)} ${pluralRu(c.mainLines, "линия", "линии", "линий")} по ${fmt1(spanAlongM)} м → ${fmt.format(c.g24Segments)} ${pluralRu(c.g24Segments, "хлыст", "хлыста", "хлыстов")}${savedSuffix(c.g24Saved)} · стыков ${fmt.format(c.conn)}${spareSuffix(c.g24, g24Qty)}`,
    ),
  ];

  if (plan.is100) {
    rows.push(
      mk(
        "g12",
        ART.g12[cell.key]![N],
        `Grigliato Несущая направляющая 1,2 м ${sizeTxt}`,
        g12Qty,
        "шт",
        c.g12Segments === 0
          ? "поперечных линий нет"
          : `${fmt.format(c.g12Segments)} ${pluralRu(c.g12Segments, "пролёт", "пролёта", "пролётов")} поперёк несущих 2,4 м${savedSuffix(c.g12Saved)}${spareSuffix(c.g12, g12Qty)}`,
      ),
    );
  }

  rows.push(
    mk(
      "g06",
      ART.g06[cell.key][N],
      `Grigliato Несущая направляющая 0,6 м ${sizeTxt}`,
      g06Qty,
      "шт",
      c.g06Segments === 0
        ? "промежуточных линий нет"
        : `${fmt.format(c.g06Segments)} ${pluralRu(c.g06Segments, "пролёт", "пролёта", "пролётов")} ${plan.is100 ? `на ${fmt.format(c.sub06Lines)} ${pluralRu(c.sub06Lines, "линии", "линиях", "линиях")} между несущими 2,4 м` : `поперёк на ${fmt.format(c.crossLines)} ${pluralRu(c.crossLines, "линии", "линиях", "линиях")}`}${savedSuffix(c.g06Saved)}${spareSuffix(c.g06, g06Qty)}`,
    ),
    mk(
      "conn",
      CONNECTOR.art,
      CONNECTOR.name,
      connQty,
      "шт",
      c.conn === 0
        ? "стыков нет (линия ≤ 2,4 м)"
        : plan.isCustom
          ? `${fmt.format(c.conn)} ${pluralRu(c.conn, "стык", "стыка", "стыков")} на линиях несущей 2,4 м${spareSuffix(c.conn, connQty)}`
          : `${fmt.format(c.mainLines)} × ${fmt.format(c.splicesPerLine)} ${pluralRu(c.splicesPerLine, "стык", "стыка", "стыков")} хлыстов 2,4 м${spareSuffix(c.conn, connQty)}`,
    ),
    mk(
      "hang",
      hanger.art,
      hanger.name,
      hangQty,
      "шт",
      (() => {
        const basePart =
          c.hang === 0
            ? lightHangers > 0
              ? "на несущие 0 шт"
              : "подвесы не требуются"
            : plan.isCustom
              ? `на ${fmt.format(c.mainLines)} ${pluralRu(c.mainLines, "линии", "линиях", "линиях")} несущей 2,4 м, шаг ≤ ${fmt.format(c.hangerStepMm || 1200)} мм${spareSuffix(c.hang, railHangWithSpare)}`
              : `на линиях несущей 2,4 м: ${fmt.format(c.mainLines)} × ${fmt.format(c.hangersPerLine)} шт, шаг ${fmt.format(c.hangerStepMm)} мм (≤ 1,2 м)${spareSuffix(c.hang, railHangWithSpare)}`;
        return lightHangers > 0
          ? `${basePart} + ${fmt.format(lightHangers)} шт на светильники (${fmt.format(lightCount)} × 4)`
          : basePart;
      })(),
    ),
    mk(
      "angle",
      ANGLE_ART[N],
      `Угол PL19х24 ${N}`,
      angleQty,
      "шт",
      `периметр ${fmt1(perimeter)} м, хлысты по 3,0 м${savedSuffix(c.angleSaved)}${spareSuffix(c.angle, angleQty)}`,
    ),
  );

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
      note: `по плану монтажа · +${fmt.format(lightHangers)} подвесов, −${fmt.format(removedProfiles)} «мам» и «пап»`,
    });
  }

  const total = money(rows.reduce((acc, r) => acc + r.sum, 0));

  return {
    area,
    perimeter,
    reshetka,
    rows,
    total,
    perM2: area > 0 ? total / area : 0,
    positions: rows.filter((r) => r.qty > 0).length,
    color,
    cell,
    hanger,
    needs12: plan.is100,
    plan,
  };
}

/* БЛОК: Форматирование чисел и цен + контакты магазина (fmt, fmtMoney, fmtPrice, fmt1, STORE)
 * ЗА ЧТО ОТВЕЧАЕТ: Выводит красивые числа с пробелами между тысячами и хранит город, адрес и часы
 *   работы магазина в Челябинске.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЯ: Объект STORE используется в верхней полосе шапки (src/components/Header.tsx)
 *   и в заводских настройках подвала (src/data/siteSettings.ts).
 * КАК ИЗМЕНИТЬ: Поменяйте строки city, address, fullAddress или hours в объекте STORE, чтобы обновить
 *   адрес и режим работы в шапке сайта. */
export const fmt = new Intl.NumberFormat("ru-RU");
export const fmtMoney = (v: number) => `${fmt.format(Math.round(v))} ₽`;
export const fmtPrice = (v: number) =>
  new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(v);
export const fmt1 = (v: number) =>
  new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 }).format(v);

export const SHEET_URL =
  "https://docs.google.com/spreadsheets/d/16SWWagWF6RLSaoCezFa2J09J1n-RPQ4QDG3b8SpubZg/edit?usp=drivesdk";

export const STORE = {
  city: "Челябинск",
  address: "Копейское шоссе, 64",
  fullAddress: "Челябинск, Копейское шоссе, 64",
  hours: "ежедневно 08:00–22:00",
};
