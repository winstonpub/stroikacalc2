/* ============================================================================
 * ФАЙЛ: src/components/Luminaire3D.tsx — Общий вид светильников 600×600 в 3D
 * ЗА ЧТО ОТВЕЧАЕТ: Хранит единые цвета, толщину корпуса, отступ рассеивателя, градиент
 *   и ореол свечения светильника для 3D-визуализаций страниц «Армстронг» и «Грильято».
 *   Благодаря общему модулю светильники на обеих страницах выглядят абсолютно одинаково.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Константы заданы здесь; геометрию ячеек передают
 *   buildArmstrongScene (src/components/Armstrong3D.tsx) и buildScene (src/components/Grilyato3D.tsx).
 * КАК ИЗМЕНИТЬ: Цвета корпуса/рамки — LUMINAIRE_*; оттенки свечения — LUMINAIRE_GRADIENT_STOPS.
 * ========================================================================= */

import type { RoomPoint } from "../data/roomPolygon";

/* БЛОК: Единые цвета и размеры светильника */
/** Непрозрачный корпус (лицевая панель рамки) светильника. */
export const LUMINAIRE_BODY_FILL = "#e5e9ef";
/** Контур рамки корпуса светильника. */
export const LUMINAIRE_EDGE = "#b0b8c2";
/** Боковая грань корпуса светильника. */
export const LUMINAIRE_SIDE_FILL = "#cfd5dc";
/** Обводка боковой грани корпуса. */
export const LUMINAIRE_SIDE_STROKE = "#b8c0c8";
/** Толщина корпуса светильника в метрах (боковые грани при подъёме в анимации). */
export const LUMINAIRE_THICKNESS_M = 0.005;
/** Отступ светящегося рассеивателя от края ячейки 600×600 в метрах. */
export const LUMINAIRE_INSET_M = 0.005;
export const LUMINAIRE_BACK = "#444a4f";
export const LUMINAIRE_DIFFUSER = "#fffbe0";

/** Стопы радиального градиента рассеивателя: [offset, цвет] — все непрозрачные (opacity 1). */
export const LUMINAIRE_GRADIENT_STOPS: readonly (readonly [string, string])[] = [
  ["0%", "#ffffff"],
  ["45%", "#fffbeb"],
  ["82%", "#fef08a"],
  ["100%", "#fde047"],
];

/* БЛОК: Данные одного светильника для сцены (общие для Армстронга и Грильято)
 * ЗА ЧТО ОТВЕЧАЕТ: Все видимые фрагменты корпуса (body) и светящегося рассеивателя (diffusers)
 *   одной ячейки. Фрагменты рисуются одним <path>, поэтому градиент и ореол общие — без швов.
 * КАК ИЗМЕНИТЬ: Структура заполняется в buildArmstrongScene / buildScene. */
export interface LuminaireFragments {
  /** Ключ ячейки «col:row» — группирует фрагменты одного светильника. */
  cell: string;
  /** Границы полной ячейки 600×600 в метрах (для контура рамки). */
  rect: { x0: number; z0: number; x1: number; z1: number };
  /** Центр ячейки в мире и её радиус — якорь непрерывного градиента свечения. */
  ax: number;
  az: number;
  ar: number;
  /** Видимые фрагменты непрозрачного корпуса. */
  body: RoomPoint[][];
  /** Видимые фрагменты светящегося рассеивателя. */
  diffusers: RoomPoint[][];
}

/** Параметры экранного градиента одного светильника (userSpaceOnUse). */
export interface LuminaireGradient {
  id: string;
  cx: number;
  cy: number;
  r: number;
}

/* БЛОК: SVG-определения светильников (LuminaireDefs)
 * ЗА ЧТО ОТВЕЧАЕТ: Рисует по одному непрозрачному радиальному градиенту на светильник
 *   (в экранных координатах, привязан к центру ячейки) и общий тёплый ореол свечения.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Массив grads (считается в SceneCanvas каждой страницы) и glowId.
 * КАК ИЗМЕНИТЬ: Цвета стопов — LUMINAIRE_GRADIENT_STOPS; размытие ореола — stdDeviation. */
export function LuminaireDefs({ grads, glowId }: { grads: readonly LuminaireGradient[]; glowId: string }) {
  return (
    <>
      {grads.map((g) => (
        <radialGradient
          key={g.id}
          id={g.id}
          gradientUnits="userSpaceOnUse"
          cx={g.cx.toFixed(1)}
          cy={g.cy.toFixed(1)}
          r={g.r.toFixed(1)}
        >
          {LUMINAIRE_GRADIENT_STOPS.map(([offset, color]) => (
            <stop key={offset} offset={offset} stopColor={color} stopOpacity="1" />
          ))}
        </radialGradient>
      ))}
      {/* Тёплый ореол свечения поверх непрозрачного светильника */}
      <filter id={glowId} filterUnits="userSpaceOnUse" x="0" y="0" width="900" height="600">
        <feGaussianBlur in="SourceAlpha" stdDeviation="5" result="blur" />
        <feFlood floodColor="#facc15" floodOpacity="0.85" result="glowColor" />
        <feComposite in="glowColor" in2="blur" operator="in" result="softGlow" />
        <feMerge>
          <feMergeNode in="softGlow" />
          <feMergeNode in="SourceGraphic" />
        </feMerge>
      </filter>
    </>
  );
}
