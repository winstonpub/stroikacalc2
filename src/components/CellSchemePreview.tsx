/* ============================================================================
 * ФАЙЛ: src/components/CellSchemePreview.tsx — Миниатюра схемы кассеты Грильято с увеличением
 * ЗА ЧТО ОТВЕЧАЕТ: Выводит под кнопками выбора размера ячейки в калькуляторе Грильято карточку: слева — миниатюра технического чертежа кассеты (того же размера, что фото в блоке «Профиль» на странице «Армстронг»), справа — подписи «Схема ячейки», размер и пояснение. По клику чертёж разворачивается на весь экран.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Получает выбранный размер ячейки mm, цвет профилей colorId, подпись label и пояснение note из src/components/Calculator.tsx, а сам чертёж рисует компонент CellScheme из src/components/CellScheme.tsx.
 * КАК ИЗМЕНИТЬ: Подпись «Схема ячейки» справа от миниатюры и оформление полноэкранного диалога меняются прямо здесь; размер миниатюры — классы w-[88px] / w-[132px]; сам векторный чертёж — в src/components/CellScheme.tsx.
 * ========================================================================= */

import { useEffect, useState } from "react";
import { Maximize2, X } from "lucide-react";
import { CellScheme } from "./CellScheme";
import { cn } from "../utils/cn";

/* БЛОК: Компонент превью и полноэкранного окна схемы ячейки (CellSchemePreview)
 * ЗА ЧТО ОТВЕЧАЕТ: При смене размера или цвета сбрасывает зум, а при открытии на весь экран блокирует прокрутку страницы и закрывает окно по клавише Escape или клику по фону.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Пропсы mm, colorId, label, note (пояснение справа от схемы), compact (уплотнённый вид калькулятора) и дочерний чертёж <CellScheme />.
 * КАК ИЗМЕНИТЬ: Максимальная ширина увеличенного чертежа задана классом max-w-[900px]. */
export default function CellSchemePreview({
  mm,
  colorId,
  label,
  note,
  compact = false,
}: {
  mm: number;
  colorId: string;
  label: string;
  /** Пояснение к выбранной ячейке — выводится справа от схемы, под размером. */
  note?: string;
  /** Уплотнённый вид: миниатюра 88 px, как у фото комплектующих на странице «Армстронг». */
  compact?: boolean;
}) {
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => setZoomed(false), [mm, colorId]);

  useEffect(() => {
    if (!zoomed) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setZoomed(false);
    };
    const previousOverflow = document.body.style.overflow;
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [zoomed]);

  return (
    <>
      {/* БЛОК: Карточка схемы в левой панели калькулятора | ЗА ЧТО ОТВЕЧАЕТ: Слева — кликабельная миниатюра чертежа (размером как фото в блоке «Профиль» на странице «Армстронг»), справа — подпись «Схема ячейки», размер ячейки и пояснение | ОТКУДА ДАННЫЕ: <CellScheme />, строки label и note | КАК ИЗМЕНИТЬ: Текст «Схема ячейки» меняется в верхнем <div> справа; размер миниатюры — классы w-[88px] / w-[132px] */}
      <div
        className={cn("overflow-hidden rounded-xl border border-line bg-white", compact ? "mt-2" : "mt-3")}
        data-testid="grilyato-cell-scheme-card"
      >
        <div className={cn("flex items-stretch gap-2", compact ? "p-1.5" : "p-2")}>
          <button
            type="button"
            onClick={() => setZoomed(true)}
            title="Открыть схему на весь экран"
            aria-label={`Открыть схему ячейки ${label} на весь экран`}
            className={cn(
              "group relative block shrink-0 cursor-zoom-in overflow-hidden rounded-lg border border-line bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-pro",
              compact ? "w-[88px]" : "w-[132px]",
            )}
          >
            <CellScheme
              key={`${mm}-${colorId}`}
              mm={mm}
              colorId={colorId}
              className="block aspect-square h-auto w-full animate-scheme-in transition-transform duration-300 group-hover:scale-[1.04]"
            />
            <span className="pointer-events-none absolute right-1.5 top-1.5 grid h-6 w-6 place-items-center rounded-md bg-white/90 text-graphite/60 opacity-0 shadow-sm transition-opacity group-hover:opacity-100">
              <Maximize2 size={12} strokeWidth={2.2} />
            </span>
          </button>

          {/* Подписи справа от схемы: название, размер ячейки и пояснение */}
          <div className="flex min-w-0 flex-1 flex-col justify-between gap-2 py-0.5">
            <div className="min-w-0">
              <div className="text-[10.5px] font-bold uppercase tracking-wider text-graphite/45">Схема ячейки</div>
              <div className="mt-0.5 truncate text-[12.5px] font-extrabold text-graphite" title={label}>
                {label}
              </div>
            </div>
            {note && (
              <div className={cn("font-medium leading-snug text-graphite/50", compact ? "text-[11px]" : "text-[12px]")}>
                {note}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* БЛОК: Полноэкранное модальное окно схемы ячейки | ЗА ЧТО ОТВЕЧАЕТ: Показывает крупный чертёж кассеты поверх страницы | ОТКУДА ДАННЫЕ: Состояние zoomed и <CellScheme /> | КАК ИЗМЕНИТЬ: Заголовок окна меняется в <div>Схема ячейки {label}</div> */}
      {zoomed && (
        <div
          className="fixed inset-0 z-[100] flex flex-col bg-graphite/95 p-3 sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-label={`Схема ячейки на весь экран: ${label}`}
          onClick={() => setZoomed(false)}
        >
          <div className="flex items-center justify-between gap-4 text-white">
            <div className="text-[13px] font-bold">Схема ячейки {label}</div>
            <button
              type="button"
              onClick={() => setZoomed(false)}
              aria-label="Закрыть"
              className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-white/15 text-white/80 transition-colors hover:bg-white/10 hover:text-white"
            >
              <X size={20} strokeWidth={2.2} />
            </button>
          </div>
          <div className="mt-3 flex min-h-0 flex-1 items-center justify-center p-2">
            <div
              className="max-h-full w-full max-w-[900px]"
              onClick={(e) => e.stopPropagation()}
            >
              <CellScheme
                mm={mm}
                colorId={colorId}
                className="max-h-full w-full rounded-xl bg-white p-3 shadow-2xl"
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
