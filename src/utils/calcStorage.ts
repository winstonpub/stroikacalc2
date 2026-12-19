/* ============================================================================
 * ФАЙЛ: src/utils/calcStorage.ts — Сохранение параметров расчёта Грильято и Армстронга
 * ЗА ЧТО ОТВЕЧАЕТ: Запоминает введённые пользователем размеры помещения, ячейку, цвет, плиту, профиль и запас в памяти браузера, чтобы при повторном визите открывались те же самые данные.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Читает и записывает JSON в localStorage браузера под ключами "grilyato:last-input" и "armstrong:last-setup", а типы берёт из src/data/grilyato.ts.
 * КАК ИЗМЕНИТЬ: Чтобы поменять стартовые размеры помещения, ячейку, цвет или плиту, которые видит новый посетитель при первом входе, отредактируйте объекты DEFAULT_INPUT и DEFAULT_ARMSTRONG_SETUP ниже.
 * ========================================================================= */

import {
  DEFAULT_GRILYATO_FLOOR_COLOR,
  DEFAULT_GRILYATO_FLOOR_TYPE,
  DEFAULT_GRILYATO_PLAN_OPTIONS,
  DEFAULT_GRILYATO_WALL_COLOR,
  DEFAULT_GRILYATO_WALL_TYPE,
  GRILYATO_FLOOR_COLORS,
  GRILYATO_WALL_COLORS,
  GRILYATO_WALL_TYPES,
  type CalcInput,
  type Grilyato3DViewMode,
  type Grilyato3DZoom,
  type GrilyatoCalcMode,
  type GrilyatoExactView,
  type GrilyatoFloorType,
  type GrilyatoWallType,
  type GrilyatoPlanOptions,
} from "../data/grilyato";
import {
  isSimplePolygon,
  type CustomRoomContour,
  type GrilyatoRoomType,
  type RoomPoint,
} from "../data/roomPolygon";

/* БЛОК: Ключи хранения и стартовые параметры калькулятора Грильято (DEFAULT_INPUT)
 * ЗА ЧТО ОТВЕЧАЕТ: Задаёт имена ячеек в памяти браузера и значения по умолчанию для первого открытия калькулятора потолков.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Значения прописаны прямо в этом блоке.
 * КАК ИЗМЕНИТЬ: Поменяйте length (длина, м), width (ширина, м), cellMm (50, 75 или 100), colorId ("black", "white" или "metal"), hangerLen (275, 500, 1000 или 1500) и sparePct (запас в %). */
const KEY = "grilyato:last-input";
const GRILYATO_MODE_KEY = "grilyato:calc-mode";
const GRILYATO_PLAN_KEY = "grilyato:plan-options";
const GRILYATO_3D_VIEW_KEY = "grilyato:3d-view";
const GRILYATO_EXACT_VIEW_KEY = "grilyato:exact-view";
const GRILYATO_3D_ZOOM_KEY = "grilyato:3d-zoom";
const GRILYATO_ROOM_TYPE_KEY = "grilyato:room-type";
const GRILYATO_CUSTOM_ROOM_KEY = "grilyato:custom-room";
const GRILYATO_3D_SURFACES_KEY = "grilyato:3d-surfaces";
const GRILYATO_LIGHTS_KEY = "grilyato:lights";
const ARMSTRONG_KEY = "armstrong:last-setup";

export const DEFAULT_INPUT: CalcInput = {
  length: 2.4,
  width: 2.4,
  cellMm: 50,
  colorId: "black",
  hangerLen: 275,
  sparePct: 0,
};

/* БЛОК: Запись параметров расчёта Грильято в память браузера (saveCalcInput)
 * ЗА ЧТО ОТВЕЧАЕТ: Сохраняет текущие поля калькулятора Грильято при каждом изменении.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Получает объект input из компонента src/components/Calculator.tsx.
 * КАК ИЗМЕНИТЬ: Менять не требуется — работает автоматически, даже если браузер открыт в приватном режиме. */
export function saveCalcInput(input: CalcInput): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(input));
  } catch {}
}

/* БЛОК: Проверка и очистка прочитанных параметров помещения (sanitizeInput)
 * ЗА ЧТО ОТВЕЧАЕТ: Защищает калькулятор от повреждённых или устаревших значений в памяти браузера, подставляя безопасные значения по умолчанию.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Сверяет прочитанные поля со списком допустимых ячеек, цветов, подвесов и объектом DEFAULT_INPUT.
 * КАК ИЗМЕНИТЬ: Если вы добавите в src/data/grilyato.ts новый размер ячейки, новый цвет или новую длину подвеса, добавьте их также в массивы проверки [50, 75, 100], ["black", "white", "metal"] или [275, 500, 1000, 1500] здесь. */
function sanitizeInput(parsed: Partial<CalcInput>): CalcInput {
  const num = (v: unknown, fallback: number) =>
    typeof v === "number" && Number.isFinite(v) && v > 0 ? v : fallback;
  return {
    length: num(parsed.length, DEFAULT_INPUT.length),
    width: num(parsed.width, DEFAULT_INPUT.width),
    cellMm: [50, 75, 100].includes(Number(parsed.cellMm)) ? Number(parsed.cellMm) : DEFAULT_INPUT.cellMm,
    colorId: ["black", "white", "metal"].includes(String(parsed.colorId))
      ? String(parsed.colorId)
      : DEFAULT_INPUT.colorId,
    hangerLen: [275, 500, 1000, 1500].includes(Number(parsed.hangerLen))
      ? Number(parsed.hangerLen)
      : DEFAULT_INPUT.hangerLen,
    sparePct:
      typeof parsed.sparePct === "number" && parsed.sparePct >= 0 && parsed.sparePct <= 50
        ? parsed.sparePct
        : DEFAULT_INPUT.sparePct,
  };
}

/* БЛОК: Чтение сохранённых параметров Грильято (loadCalcInput)
 * ЗА ЧТО ОТВЕЧАЕТ: Достаёт последний расчёт Грильято из localStorage или отдаёт стартовый набор DEFAULT_INPUT.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Из localStorage по ключу KEY ("grilyato:last-input").
 * КАК ИЗМЕНИТЬ: Чтобы изменить начальные значения при чистом открытии, редактируйте DEFAULT_INPUT выше. */
export function loadCalcInput(): CalcInput {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULT_INPUT;
    return sanitizeInput(JSON.parse(raw) as Partial<CalcInput>);
  } catch {
    return DEFAULT_INPUT;
  }
}

/* БЛОК: Сохранение режима расчёта Грильято («Быстрый расчёт» / «Точный расчёт») и подвида точного расчёта («План» / «3D») */
export function loadGrilyatoCalcMode(): GrilyatoCalcMode {
  try {
    const raw = localStorage.getItem(GRILYATO_MODE_KEY);
    // Старое значение «3d» (кнопка справа от «Точного расчёта») мигрирует в «exact» + подвид «3D»
    if (raw === "exact" || raw === "3d") return "exact";
    return "formula";
  } catch {
    return "formula";
  }
}

/** Подвид точного расчёта: «План» — обычный план монтажа, «3D» — объёмный осмотр. */
export function loadGrilyatoExactView(): GrilyatoExactView {
  try {
    if (localStorage.getItem(GRILYATO_EXACT_VIEW_KEY) === "3d") return "3d";
    // Миграция со старой кнопки «3D» справа от «Точного расчёта»
    if (localStorage.getItem(GRILYATO_MODE_KEY) === "3d") return "3d";
    return "plan";
  } catch {
    return "plan";
  }
}

export function saveGrilyatoExactView(view: GrilyatoExactView): void {
  try {
    localStorage.setItem(GRILYATO_EXACT_VIEW_KEY, view);
  } catch {}
}

/** Масштаб 3D-камеры: «1x» — обычный, «0.5x» — сверхширокоугольный. */
export function loadGrilyato3DZoom(): Grilyato3DZoom {
  try {
    if (localStorage.getItem(GRILYATO_3D_ZOOM_KEY) === "0.5x") return "0.5x";
    return "1x";
  } catch {
    return "1x";
  }
}

export function saveGrilyato3DZoom(zoom: Grilyato3DZoom): void {
  try {
    localStorage.setItem(GRILYATO_3D_ZOOM_KEY, zoom);
  } catch {}
}

export interface Grilyato3DSurfaces {
  /** Отделка стен: кирпич, бетон, обои или краска (кнопки в блоке «Стены»). */
  wallType: GrilyatoWallType;
  wallColorId: string;
  floorType: GrilyatoFloorType;
  floorColorId: string;
  tileGlossy?: boolean;
}

export const DEFAULT_GRILYATO_3D_SURFACES: Grilyato3DSurfaces = {
  wallType: DEFAULT_GRILYATO_WALL_TYPE,
  wallColorId: DEFAULT_GRILYATO_WALL_COLOR,
  floorType: DEFAULT_GRILYATO_FLOOR_TYPE,
  floorColorId: DEFAULT_GRILYATO_FLOOR_COLOR,
};

/** Отделка стен из памяти браузера; у прежних посетителей её ещё нет — тогда «Краска», как было раньше. */
function parseWallType(value: unknown): GrilyatoWallType {
  return GRILYATO_WALL_TYPES.find((t) => t.id === value)?.id ?? DEFAULT_GRILYATO_WALL_TYPE;
}

export function loadGrilyato3DSurfaces(): Grilyato3DSurfaces {
  try {
    const raw = localStorage.getItem(GRILYATO_3D_SURFACES_KEY);
    if (!raw) return DEFAULT_GRILYATO_3D_SURFACES;
    const parsed = JSON.parse(raw) as Partial<Grilyato3DSurfaces>;
    const wallColorId = GRILYATO_WALL_COLORS.some((c) => c.id === parsed.wallColorId)
      ? String(parsed.wallColorId)
      : DEFAULT_GRILYATO_WALL_COLOR;
    const floorType: GrilyatoFloorType =
      parsed.floorType === "tile" || parsed.floorType === "concrete" ? parsed.floorType : "laminate";
    const floorColorId = GRILYATO_FLOOR_COLORS.some((c) => c.id === parsed.floorColorId)
      ? String(parsed.floorColorId)
      : DEFAULT_GRILYATO_FLOOR_COLOR;
    return { wallType: parseWallType(parsed.wallType), wallColorId, floorType, floorColorId, tileGlossy: parsed.tileGlossy === true };
  } catch {
    return DEFAULT_GRILYATO_3D_SURFACES;
  }
}

export function saveGrilyato3DSurfaces(surfaces: Grilyato3DSurfaces): void {
  try {
    localStorage.setItem(GRILYATO_3D_SURFACES_KEY, JSON.stringify(surfaces));
  } catch {}
}

export function loadGrilyatoLights(): string[] {
  try {
    const raw = localStorage.getItem(GRILYATO_LIGHTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v): v is string => typeof v === "string" && /^\d+:\d+$/.test(v));
  } catch {
    return [];
  }
}

export function saveGrilyatoLights(keys: readonly string[]): void {
  try {
    if (keys.length === 0) localStorage.removeItem(GRILYATO_LIGHTS_KEY);
    else localStorage.setItem(GRILYATO_LIGHTS_KEY, JSON.stringify(keys));
  } catch {}
}

export function saveGrilyatoCalcMode(mode: GrilyatoCalcMode): void {
  try {
    localStorage.setItem(GRILYATO_MODE_KEY, mode);
  } catch {}
}

export function loadGrilyato3DView(): Grilyato3DViewMode {
  try {
    const raw = localStorage.getItem(GRILYATO_3D_VIEW_KEY);
    if (raw === "center" || raw === "outside") return raw;
    return "corner";
  } catch {
    return "corner";
  }
}

export function saveGrilyato3DView(view: Grilyato3DViewMode): void {
  try {
    localStorage.setItem(GRILYATO_3D_VIEW_KEY, view);
  } catch {}
}

export function loadGrilyatoRoomType(): GrilyatoRoomType {
  try {
    const raw = localStorage.getItem(GRILYATO_ROOM_TYPE_KEY);
    if (raw === "custom" && loadGrilyatoCustomRoom()) return "custom";
    return "rect";
  } catch {
    return "rect";
  }
}

export function saveGrilyatoRoomType(roomType: GrilyatoRoomType): void {
  try {
    localStorage.setItem(GRILYATO_ROOM_TYPE_KEY, roomType);
  } catch {}
}

export function loadGrilyatoCustomRoom(): CustomRoomContour | null {
  try {
    const raw = localStorage.getItem(GRILYATO_CUSTOM_ROOM_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CustomRoomContour>;
    if (!Array.isArray(parsed.points) || parsed.points.length < 3) return null;
    const points: RoomPoint[] = [];
    for (const item of parsed.points) {
      if (
        !item ||
        typeof item.x !== "number" ||
        typeof item.y !== "number" ||
        !Number.isFinite(item.x) ||
        !Number.isFinite(item.y)
      ) {
        return null;
      }
      points.push({ x: item.x, y: item.y });
    }
    if (!isSimplePolygon(points)) return null;
    const lockedEdges = points.map((_, i) => Boolean(parsed.lockedEdges?.[i]));
    return { points, lockedEdges };
  } catch {
    return null;
  }
}

export function saveGrilyatoCustomRoom(contour: CustomRoomContour | null): void {
  try {
    if (!contour) localStorage.removeItem(GRILYATO_CUSTOM_ROOM_KEY);
    else localStorage.setItem(GRILYATO_CUSTOM_ROOM_KEY, JSON.stringify(contour));
  } catch {}
}

export function loadGrilyatoPlanOptions(): GrilyatoPlanOptions {
  try {
    const raw = localStorage.getItem(GRILYATO_PLAN_KEY);
    if (!raw) return DEFAULT_GRILYATO_PLAN_OPTIONS;
    const parsed = JSON.parse(raw) as Partial<GrilyatoPlanOptions>;
    return {
      alignment:
        parsed.alignment === "center" ||
        parsed.alignment === "topLeft" ||
        parsed.alignment === "bottomLeft" ||
        parsed.alignment === "topRight" ||
        parsed.alignment === "bottomRight"
          ? parsed.alignment
          : parsed.alignment === "edge"
            ? "topLeft"
            : "center",
      railDirection: parsed.railDirection === "width" ? "width" : "length",
      offsetXmm: Number.isFinite(parsed.offsetXmm) ? Math.max(-300, Math.min(300, Math.round(parsed.offsetXmm!))) : 0,
      offsetYmm: Number.isFinite(parsed.offsetYmm) ? Math.max(-300, Math.min(300, Math.round(parsed.offsetYmm!))) : 0,
      reuseOffcuts:
        typeof parsed.reuseOffcuts === "boolean"
          ? parsed.reuseOffcuts
          : DEFAULT_GRILYATO_PLAN_OPTIONS.reuseOffcuts,
    };
  } catch {
    return DEFAULT_GRILYATO_PLAN_OPTIONS;
  }
}

export function saveGrilyatoPlanOptions(options: GrilyatoPlanOptions): void {
  try {
    localStorage.setItem(GRILYATO_PLAN_KEY, JSON.stringify(options));
  } catch {}
}

/* БЛОК: Светильники 600×600 на плане Армстронг (armstrong:lights)
 * ЗА ЧТО ОТВЕЧАЕТ: Хранит ключи «col:row» целых плит, заменённых светильниками, для страницы «Армстронг»
 *   (у Грильято — свой ключ GRILYATO_LIGHTS_KEY, выборы страниц не влияют друг на друга). */
const ARMSTRONG_LIGHTS_KEY = "armstrong:lights";

export function loadArmstrongLights(): string[] {
  try {
    const raw = localStorage.getItem(ARMSTRONG_LIGHTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v): v is string => typeof v === "string" && /^\d+:\d+$/.test(v));
  } catch {
    return [];
  }
}

export function saveArmstrongLights(keys: readonly string[]): void {
  try {
    if (keys.length === 0) localStorage.removeItem(ARMSTRONG_LIGHTS_KEY);
    else localStorage.setItem(ARMSTRONG_LIGHTS_KEY, JSON.stringify(keys));
  } catch {}
}

/* БЛОК: Структура и стартовый набор расчёта Армстронг (ArmstrongSetup, DEFAULT_ARMSTRONG_SETUP)
 * ЗА ЧТО ОТВЕЧАЕТ: Описывает полный выбор пользователя в калькуляторе Армстронг (размеры комнаты + выбранная плита, профиль и пристенный угол) и задаёт вариант по умолчанию.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Идентификаторы tileId, profileId и angleId соответствуют id товаров из файла src/data/armstrong.ts.
 * КАК ИЗМЕНИТЬ: Чтобы при первом входе на страницу «Армстронг» по умолчанию выбиралась другая плита или профиль, замените tileId ("pharaon", "baikal", "white-aluminum" и др.), profileId ("premium" или "economy") или angleId ("steel" или "aluminum"). */
export interface ArmstrongSetup {
  input: CalcInput;
  tileId: string;
  profileId: string;
  angleId: string;
}

export const DEFAULT_ARMSTRONG_SETUP: ArmstrongSetup = {
  input: DEFAULT_INPUT,
  /* По умолчанию выбран «Комплект Pharaon 24шт.» (id pharaon в ARMSTRONG_TILES) */
  tileId: "pharaon",
  profileId: "premium",
  angleId: "steel",
};

/* БЛОК: Сохранение и загрузка расчёта Армстронг (saveArmstrongSetup, loadArmstrongSetup)
 * ЗА ЧТО ОТВЕЧАЕТ: Передаёт выбранные материалы со страницы калькулятора «Армстронг» в память браузера для повторного визита.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Читает и записывает данные в localStorage по ключу ARMSTRONG_KEY ("armstrong:last-setup").
 * КАК ИЗМЕНИТЬ: Менять не требуется — новые плиты и профили из src/data/armstrong.ts подхватываются по строковому id автоматически. */
export function saveArmstrongSetup(setup: ArmstrongSetup): void {
  try {
    localStorage.setItem(ARMSTRONG_KEY, JSON.stringify(setup));
  } catch {}
}

/* БЛОК: Сохранение режима расчёта, вида, раскладки и 3D-настроек Армстронг
 * ЗА ЧТО ОТВЕЧАЕТ: Запоминает для страницы «Армстронг» те же настройки, что и для Грильято
 *   (способ расчёта «Быстрый» / «Точный», вид «План» / «3D», раскладка, тип помещения, контур,
 *   камера 3D, цвет стен и пол), но под отдельными ключами — чтобы выборы на двух страницах
 *   не влияли друг на друга.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: localStorage браузера (ключи с префиксом "armstrong:").
 * КАК ИЗМЕНИТЬ: Менять не требуется. */
const ARMSTRONG_MODE_KEY = "armstrong:calc-mode";
const ARMSTRONG_EXACT_VIEW_KEY = "armstrong:exact-view";
const ARMSTRONG_PLAN_KEY = "armstrong:plan-options";
const ARMSTRONG_3D_VIEW_KEY = "armstrong:3d-view";
const ARMSTRONG_ROOM_TYPE_KEY = "armstrong:room-type";
const ARMSTRONG_CUSTOM_ROOM_KEY = "armstrong:custom-room";
const ARMSTRONG_3D_SURFACES_KEY = "armstrong:3d-surfaces";

export function loadArmstrongCalcMode(): GrilyatoCalcMode {
  try {
    const raw = localStorage.getItem(ARMSTRONG_MODE_KEY);
    if (raw === "exact" || raw === "3d") return "exact";
    return "formula";
  } catch {
    return "formula";
  }
}

export function saveArmstrongCalcMode(mode: GrilyatoCalcMode): void {
  try {
    localStorage.setItem(ARMSTRONG_MODE_KEY, mode);
  } catch {}
}

export function loadArmstrongExactView(): GrilyatoExactView {
  try {
    if (localStorage.getItem(ARMSTRONG_EXACT_VIEW_KEY) === "3d") return "3d";
    return "plan";
  } catch {
    return "plan";
  }
}

export function saveArmstrongExactView(view: GrilyatoExactView): void {
  try {
    localStorage.setItem(ARMSTRONG_EXACT_VIEW_KEY, view);
  } catch {}
}

export function loadArmstrongPlanOptions(): GrilyatoPlanOptions {
  try {
    const raw = localStorage.getItem(ARMSTRONG_PLAN_KEY);
    if (!raw) return DEFAULT_GRILYATO_PLAN_OPTIONS;
    const parsed = JSON.parse(raw) as Partial<GrilyatoPlanOptions>;
    return {
      alignment:
        parsed.alignment === "center" ||
        parsed.alignment === "topLeft" ||
        parsed.alignment === "bottomLeft" ||
        parsed.alignment === "topRight" ||
        parsed.alignment === "bottomRight"
          ? parsed.alignment
          : "center",
      railDirection: parsed.railDirection === "width" ? "width" : "length",
      offsetXmm: Number.isFinite(parsed.offsetXmm) ? Math.max(-300, Math.min(300, Math.round(parsed.offsetXmm!))) : 0,
      offsetYmm: Number.isFinite(parsed.offsetYmm) ? Math.max(-300, Math.min(300, Math.round(parsed.offsetYmm!))) : 0,
      reuseOffcuts: typeof parsed.reuseOffcuts === "boolean" ? parsed.reuseOffcuts : DEFAULT_GRILYATO_PLAN_OPTIONS.reuseOffcuts,
    };
  } catch {
    return DEFAULT_GRILYATO_PLAN_OPTIONS;
  }
}

export function saveArmstrongPlanOptions(options: GrilyatoPlanOptions): void {
  try {
    localStorage.setItem(ARMSTRONG_PLAN_KEY, JSON.stringify(options));
  } catch {}
}

export function loadArmstrong3DView(): Grilyato3DViewMode {
  try {
    const raw = localStorage.getItem(ARMSTRONG_3D_VIEW_KEY);
    if (raw === "center" || raw === "outside") return raw;
    return "corner";
  } catch {
    return "corner";
  }
}

export function saveArmstrong3DView(view: Grilyato3DViewMode): void {
  try {
    localStorage.setItem(ARMSTRONG_3D_VIEW_KEY, view);
  } catch {}
}

export function loadArmstrongRoomType(): GrilyatoRoomType {
  try {
    const raw = localStorage.getItem(ARMSTRONG_ROOM_TYPE_KEY);
    if (raw === "custom" && loadArmstrongCustomRoom()) return "custom";
    return "rect";
  } catch {
    return "rect";
  }
}

export function saveArmstrongRoomType(roomType: GrilyatoRoomType): void {
  try {
    localStorage.setItem(ARMSTRONG_ROOM_TYPE_KEY, roomType);
  } catch {}
}

export function loadArmstrongCustomRoom(): CustomRoomContour | null {
  try {
    const raw = localStorage.getItem(ARMSTRONG_CUSTOM_ROOM_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CustomRoomContour>;
    if (!Array.isArray(parsed.points) || parsed.points.length < 3) return null;
    const points: RoomPoint[] = [];
    for (const item of parsed.points) {
      if (!item || typeof item.x !== "number" || typeof item.y !== "number" || !Number.isFinite(item.x) || !Number.isFinite(item.y)) return null;
      points.push({ x: item.x, y: item.y });
    }
    if (!isSimplePolygon(points)) return null;
    const lockedEdges = points.map((_, i) => Boolean(parsed.lockedEdges?.[i]));
    return { points, lockedEdges };
  } catch {
    return null;
  }
}

export function saveArmstrongCustomRoom(contour: CustomRoomContour | null): void {
  try {
    if (!contour) localStorage.removeItem(ARMSTRONG_CUSTOM_ROOM_KEY);
    else localStorage.setItem(ARMSTRONG_CUSTOM_ROOM_KEY, JSON.stringify(contour));
  } catch {}
}

export function loadArmstrong3DSurfaces(): Grilyato3DSurfaces {
  try {
    const raw = localStorage.getItem(ARMSTRONG_3D_SURFACES_KEY);
    if (!raw) return DEFAULT_GRILYATO_3D_SURFACES;
    const parsed = JSON.parse(raw) as Partial<Grilyato3DSurfaces>;
    const wallColorId = GRILYATO_WALL_COLORS.some((c) => c.id === parsed.wallColorId) ? String(parsed.wallColorId) : DEFAULT_GRILYATO_WALL_COLOR;
    const floorType: GrilyatoFloorType = parsed.floorType === "tile" || parsed.floorType === "concrete" ? parsed.floorType : "laminate";
    const floorColorId = GRILYATO_FLOOR_COLORS.some((c) => c.id === parsed.floorColorId) ? String(parsed.floorColorId) : DEFAULT_GRILYATO_FLOOR_COLOR;
    return { wallType: parseWallType(parsed.wallType), wallColorId, floorType, floorColorId };
  } catch {
    return DEFAULT_GRILYATO_3D_SURFACES;
  }
}

export function saveArmstrong3DSurfaces(surfaces: Grilyato3DSurfaces): void {
  try {
    localStorage.setItem(ARMSTRONG_3D_SURFACES_KEY, JSON.stringify(surfaces));
  } catch {}
}

export function loadArmstrongSetup(): ArmstrongSetup {
  try {
    const raw = localStorage.getItem(ARMSTRONG_KEY);
    if (!raw) return DEFAULT_ARMSTRONG_SETUP;
    const parsed = JSON.parse(raw) as Partial<ArmstrongSetup>;
    const str = (v: unknown, fallback: string) =>
      typeof v === "string" && v.trim() ? v : fallback;
    return {
      input: sanitizeInput((parsed.input ?? {}) as Partial<CalcInput>),
      tileId: str(parsed.tileId, DEFAULT_ARMSTRONG_SETUP.tileId),
      profileId: str(parsed.profileId, DEFAULT_ARMSTRONG_SETUP.profileId),
      angleId: str(parsed.angleId, DEFAULT_ARMSTRONG_SETUP.angleId),
    };
  } catch {
    return DEFAULT_ARMSTRONG_SETUP;
  }
}
