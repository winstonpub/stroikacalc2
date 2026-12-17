/* ============================================================================
 * ФАЙЛ: src/hooks/usePlanStickyTop.ts — Отступ закреплённого блока плана от верха экрана
 * ЗА ЧТО ОТВЕЧАЕТ: Измеряет настоящую высоту шапки сайта (она меняется на телефоне и при выключенной
 *   бегущей строке), чтобы закреплённый при прокрутке блок вставал ровно под шапкой с зазором 12 px
 *   и не прятался под неё. Один и тот же расчёт используют страницы «Сайдинг» (план фасада),
 *   «Грильято» и «Армстронг» (план монтажа и 3D-вид в режиме «Точный расчёт»).
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Элемент <header> страницы (src/components/Header.tsx).
 *   Правила закрепления — класс .plan-sticky в src/index.css.
 * КАК ИЗМЕНИТЬ: Зазор под шапкой — число PLAN_STICKY_GAP ниже.
 * ========================================================================= */

import { useEffect, useState } from "react";

/** Зазор между шапкой сайта и закреплённым блоком, px. */
const PLAN_STICKY_GAP = 12;

/* БЛОК: Хук отступа закреплённого блока (usePlanStickyTop)
 * ЗА ЧТО ОТВЕЧАЕТ: Возвращает число пикселей для CSS-переменной --plan-sticky-top и обновляет его,
 *   когда высота шапки меняется.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Высота <header>; enabled = false отключает измерение там, где блок не закрепляется.
 * КАК ИЗМЕНИТЬ: Не требуется. */
export function usePlanStickyTop(enabled = true): number {
  const [top, setTop] = useState(140 + PLAN_STICKY_GAP);

  useEffect(() => {
    if (!enabled) return;
    const header = document.querySelector("header");
    if (!header) return;
    const update = () => setTop(Math.round(header.getBoundingClientRect().height) + PLAN_STICKY_GAP);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(header);
    return () => observer.disconnect();
  }, [enabled]);

  return top;
}
