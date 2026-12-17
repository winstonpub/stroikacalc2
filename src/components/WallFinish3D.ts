/* ============================================================================
 * ФАЙЛ: src/components/WallFinish3D.ts — Отделка стен в 3D-виде потолков: кирпич, бетон, обои, краска
 * ЗА ЧТО ОТВЕЧАЕТ: Строит рисунок отделки стены для 3D-визуализаций страниц «Грильято» и «Армстронг»:
 *   — «Кирпич» — кладка вперевязку: горизонтальные швы рядов и вертикальные швы со сдвигом на полкирпича;
 *   — «Бетон» — опалубочные щиты с лёгкой разницей тона, швы между щитами и отверстия от стяжек;
 *   — «Обои» — вертикальные полосы двух тонов, тонкие линии на стыках полос и ромбики орнамента;
 *   — «Краска» — ровная стена без рисунка.
 *   Рисунок задаётся в координатах самой стены (s — метры вдоль стены от её начала, y — высота),
 *   поэтому он не «плывёт» при вращении камеры и совпадает на всех кусках одной стены.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Вид отделки (кнопки блока «Стены») и цвет стены — из 3D-сцен
 *   src/components/Grilyato3D.tsx и src/components/Armstrong3D.tsx.
 * КАК ИЗМЕНИТЬ: Размеры кирпича, щитов и полос — константы ниже (в метрах); насколько рисунок
 *   темнее или светлее стены — функции jointTone() и contrastTone().
 * ========================================================================= */

import type { GrilyatoWallType } from "../data/grilyato";

/* БЛОК: Размеры рисунка отделки в метрах
 * ЗА ЧТО ОТВЕЧАЕТ: Настоящие размеры кирпича (250×65 мм + шов 10 мм), опалубочного щита и полосы обоев.
 * КАК ИЗМЕНИТЬ: Поменяйте число — рисунок перестроится на обеих страницах. Пределы *_MAX_* ограничивают
 *   количество элементов: в больших залах рисунок укрупняется, чтобы 3D-вид вращался плавно. */
const BRICK_LEN_M = 0.26;
const BRICK_COURSE_M = 0.075;
const BRICK_JOINT_M = 0.012;
const BRICK_MAX_JOINTS = 2000;

const CONCRETE_PANEL_M = 1.2;
const CONCRETE_ROW_M = 1.0;
const CONCRETE_JOINT_M = 0.012;
const CONCRETE_HOLE_R_M = 0.022;
const CONCRETE_MAX_PANELS = 240;
/** Отверстия от стяжек опалубки: доли ширины и высоты щита. */
const CONCRETE_HOLES: readonly (readonly [number, number])[] = [
  [0.18, 0.25],
  [0.82, 0.25],
  [0.18, 0.75],
  [0.82, 0.75],
];

const WALLPAPER_BAND_M = 0.16;
const WALLPAPER_LINE_M = 0.006;
const WALLPAPER_MOTIF_STEP_M = 0.42;
const WALLPAPER_MOTIF_HALF_W_M = 0.026;
const WALLPAPER_MOTIF_HALF_H_M = 0.042;
const WALLPAPER_MAX_MOTIFS = 1200;
const WALLPAPER_MAX_BANDS = 800;

/* БЛОК: Точка и слой рисунка в координатах стены
 * ЗА ЧТО ОТВЕЧАЕТ: WallPoint — точка на стене (s — метры вдоль стены, y — высота от пола).
 *   WallFinishLayer — группа замкнутых контуров одного цвета; сцена рисует слой одним <path>. */
export interface WallPoint {
  s: number;
  y: number;
}

export interface WallFinishLayer {
  polys: WallPoint[][];
  fill: string;
}

/* БЛОК: Работа с цветом (оттенки швов и рисунка от цвета стены) */
type RGB = [number, number, number];

function parseHex(hex: string): RGB {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [220, 218, 212];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex([r, g, b]: RGB): string {
  const c = (v: number) => Math.min(255, Math.max(0, Math.round(v)));
  return `#${((c(r) << 16) | (c(g) << 8) | c(b)).toString(16).padStart(6, "0")}`;
}

function luminance(hex: string): number {
  const [r, g, b] = parseHex(hex);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

function mixHex(a: string, b: string, t: number): string {
  const [ar, ag, ab] = parseHex(a);
  const [br, bg, bb] = parseHex(b);
  return toHex([ar + (br - ar) * t, ag + (bg - ag) * t, ab + (bb - ab) * t]);
}

/** Оттенок рисунка: на светлой стене — темнее на долю amount, на тёмной — светлее. */
function contrastTone(fill: string, amount: number): string {
  return luminance(fill) < 0.3 ? mixHex(fill, "#ffffff", amount * 1.25) : mixHex(fill, "#000000", amount);
}

/** Цвет шва кладки: на светлом кирпиче швы темнее (тень), на цветном и тёмном — светлый раствор. */
function jointTone(fill: string): string {
  const lum = luminance(fill);
  if (lum > 0.72) return mixHex(fill, "#000000", 0.17);
  return mixHex(fill, "#f1eee8", lum < 0.3 ? 0.34 : 0.52);
}

/* БЛОК: Простейшие контуры (все обходятся в одну сторону, чтобы пересечения швов не давали «дырок») */
function rect(sA: number, yA: number, sB: number, yB: number): WallPoint[] {
  return [
    { s: sA, y: yA },
    { s: sB, y: yA },
    { s: sB, y: yB },
    { s: sA, y: yB },
  ];
}

function hexagon(cs: number, cy: number, r: number): WallPoint[] {
  const pts: WallPoint[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i;
    pts.push({ s: cs + Math.cos(a) * r, y: cy + Math.sin(a) * r });
  }
  return pts;
}

function diamond(cs: number, cy: number, halfW: number, halfH: number): WallPoint[] {
  return [
    { s: cs - halfW, y: cy },
    { s: cs, y: cy - halfH },
    { s: cs + halfW, y: cy },
    { s: cs, y: cy + halfH },
  ];
}

/* БЛОК: Масштаб рисунка для больших помещений (wallFinishScale)
 * ЗА ЧТО ОТВЕЧАЕТ: В обычной комнате рисунок имеет настоящий размер (масштаб 1). В больших залах элементы
 *   укрупняются, чтобы их общее число оставалось в разумных пределах и 3D-вид не тормозил.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Периметр помещения и высота стен из 3D-сцены. Масштаб зависит только от
 *   размеров комнаты, поэтому при вращении камеры рисунок не меняется.
 * КАК ИЗМЕНИТЬ: Пределы количества элементов — константы *_MAX_* выше. */
export function wallFinishScale(type: GrilyatoWallType, perimeterM: number, heightM: number): number {
  const perim = Math.max(0, perimeterM);
  const h = Math.max(0, heightM);
  if (type === "brick") {
    const joints = (perim / BRICK_LEN_M) * (h / BRICK_COURSE_M);
    return Math.max(1, Math.sqrt(joints / BRICK_MAX_JOINTS));
  }
  if (type === "concrete") {
    const rows = Math.max(1, Math.round(h / CONCRETE_ROW_M));
    return Math.max(1, ((perim / CONCRETE_PANEL_M) * rows) / CONCRETE_MAX_PANELS);
  }
  if (type === "wallpaper") {
    const motifs = (perim / (2 * WALLPAPER_BAND_M)) * (h / WALLPAPER_MOTIF_STEP_M);
    /* Число полос растёт вместе с периметром, поэтому в очень длинных залах оно ограничивается отдельно. */
    const bands = perim / WALLPAPER_BAND_M;
    return Math.max(1, Math.sqrt(motifs / WALLPAPER_MAX_MOTIFS), bands / WALLPAPER_MAX_BANDS);
  }
  return 1;
}

/* БЛОК: Кирпичная кладка
 * ЗА ЧТО ОТВЕЧАЕТ: Горизонтальные швы через каждый ряд и вертикальные швы, сдвинутые в соседних рядах
 *   на полкирпича (перевязка). */
function brickLayers(fill: string, s0: number, s1: number, height: number, scale: number): WallFinishLayer[] {
  const len = BRICK_LEN_M * scale;
  const course = BRICK_COURSE_M * scale;
  const half = (BRICK_JOINT_M * scale) / 2;
  const rows = Math.ceil(height / course - 1e-6);
  const polys: WallPoint[][] = [];

  for (let n = 1; n < rows; n++) {
    const y = n * course;
    if (y + half >= height) break;
    polys.push(rect(s0, y - half, s1, y + half));
  }

  for (let n = 0; n < rows; n++) {
    const y0 = n * course;
    const y1 = Math.min(height, y0 + course);
    if (y1 - y0 < 1e-4) continue;
    const offset = n % 2 === 0 ? 0 : len / 2;
    for (let m = Math.ceil((s0 - offset) / len); ; m++) {
      const s = offset + m * len;
      if (s >= s1 - 1e-6) break;
      if (s <= s0 + 1e-6) continue;
      polys.push(rect(Math.max(s0, s - half), y0, Math.min(s1, s + half), y1));
    }
  }

  return [{ polys, fill: jointTone(fill) }];
}

/* БЛОК: Бетон
 * ЗА ЧТО ОТВЕЧАЕТ: Щиты опалубки в шахматном порядке слегка отличаются тоном, между щитами — швы,
 *   на каждом щите — четыре отверстия от стяжек. */
function concreteLayers(fill: string, s0: number, s1: number, height: number, scale: number): WallFinishLayer[] {
  const panel = CONCRETE_PANEL_M * scale;
  const rows = Math.max(1, Math.round(height / CONCRETE_ROW_M));
  const rowH = height / rows;
  const half = CONCRETE_JOINT_M / 2;
  /* В укрупнённом рисунке (большие залы) отверстия стяжек слишком мелкие — не рисуем. */
  const drawHoles = scale < 1.6;
  const tone: WallPoint[][] = [];
  const joints: WallPoint[][] = [];
  const holes: WallPoint[][] = [];

  const firstCol = Math.max(0, Math.floor(s0 / panel));
  const lastCol = Math.ceil(s1 / panel);
  for (let c = firstCol; c < lastCol; c++) {
    const a = Math.max(s0, c * panel);
    const b = Math.min(s1, (c + 1) * panel);
    if (b - a < 1e-4) continue;
    for (let r = 0; r < rows; r++) {
      if ((c + r) % 2 === 1) tone.push(rect(a, r * rowH, b, (r + 1) * rowH));
      if (!drawHoles) continue;
      for (const [fs, fy] of CONCRETE_HOLES) {
        const hs = (c + fs) * panel;
        if (hs - CONCRETE_HOLE_R_M <= s0 || hs + CONCRETE_HOLE_R_M >= s1) continue;
        holes.push(hexagon(hs, (r + fy) * rowH, CONCRETE_HOLE_R_M));
      }
    }
    const sj = c * panel;
    if (sj > s0 + 1e-6 && sj < s1 - 1e-6) joints.push(rect(Math.max(s0, sj - half), 0, Math.min(s1, sj + half), height));
  }
  for (let r = 1; r < rows; r++) joints.push(rect(s0, r * rowH - half, s1, r * rowH + half));

  return [
    { polys: tone, fill: contrastTone(fill, 0.04) },
    { polys: joints, fill: contrastTone(fill, 0.2) },
    { polys: holes, fill: contrastTone(fill, 0.3) },
  ].filter((layer) => layer.polys.length > 0);
}

/* БЛОК: Обои
 * ЗА ЧТО ОТВЕЧАЕТ: Вертикальные полосы через одну слегка темнее, на стыках полос — тонкие линии,
 *   в светлых полосах — ромбики орнамента в шахматном порядке. */
function wallpaperLayers(fill: string, s0: number, s1: number, height: number, scale: number): WallFinishLayer[] {
  const band = WALLPAPER_BAND_M * scale;
  const lineHalf = (WALLPAPER_LINE_M * scale) / 2;
  const step = WALLPAPER_MOTIF_STEP_M * scale;
  const halfW = WALLPAPER_MOTIF_HALF_W_M * scale;
  const halfH = WALLPAPER_MOTIF_HALF_H_M * scale;
  const bands: WallPoint[][] = [];
  const marks: WallPoint[][] = [];

  const first = Math.max(0, Math.floor(s0 / band));
  const last = Math.ceil(s1 / band);
  for (let i = first; i < last; i++) {
    const a = Math.max(s0, i * band);
    const b = Math.min(s1, (i + 1) * band);
    if (b - a < 1e-4) continue;
    if (i % 2 === 0) {
      bands.push(rect(a, 0, b, height));
    } else {
      const cs = (i + 0.5) * band;
      if (cs - halfW > s0 && cs + halfW < s1) {
        /* Соседние полосы с орнаментом сдвинуты на полшага — получается шахматный рисунок. */
        const start = ((i - 1) / 2) % 2 === 0 ? step * 0.5 : step;
        for (let y = start; y + halfH < height; y += step) marks.push(diamond(cs, y, halfW, halfH));
      }
    }
    const sl = i * band;
    if (sl > s0 + 1e-6 && sl < s1 - 1e-6) marks.push(rect(Math.max(s0, sl - lineHalf), 0, Math.min(s1, sl + lineHalf), height));
  }

  return [
    { polys: bands, fill: contrastTone(fill, 0.05) },
    { polys: marks, fill: contrastTone(fill, 0.14) },
  ].filter((layer) => layer.polys.length > 0);
}

/* БЛОК: Рисунок отделки для видимого участка стены (buildWallFinish)
 * ЗА ЧТО ОТВЕЧАЕТ: Возвращает слои рисунка для участка стены от s0 до s1 (метры вдоль стены от её начала)
 *   и высотой height. Для «Краски» слоёв нет — стена остаётся ровной.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: type — выбранная отделка, fill — цвет стены с учётом освещения,
 *   scale — масштаб из wallFinishScale().
 * КАК ИЗМЕНИТЬ: Новый вид отделки — добавьте его в GRILYATO_WALL_TYPES (src/data/grilyato.ts),
 *   напишите функцию слоёв по образцу выше и подключите её здесь. */
export function buildWallFinish(
  type: GrilyatoWallType,
  fill: string,
  s0: number,
  s1: number,
  height: number,
  scale: number,
): WallFinishLayer[] {
  if (!(s1 - s0 > 1e-4) || !(height > 1e-4)) return [];
  const k = Math.max(1, scale);
  if (type === "brick") return brickLayers(fill, s0, s1, height, k);
  if (type === "concrete") return concreteLayers(fill, s0, s1, height, k);
  if (type === "wallpaper") return wallpaperLayers(fill, s0, s1, height, k);
  return [];
}
