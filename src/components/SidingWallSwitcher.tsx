/* ============================================================================
 * ФАЙЛ: src/components/SidingWallSwitcher.tsx — Стены построенного периметра в «Плане фасада»
 * ЗА ЧТО ОТВЕЧАЕТ: После сохранения периметра на странице «Сайдинг» показывает по одной кнопке
 *   на каждую стену (номер и длина) и дополнительную кнопку «Не учитывать» / «Учитывать стену».
 *   Нажатие открывает фасад этой стены; исключённая стена остаётся доступной для редактирования,
 *   но не попадает в общую смету. Размеры и высота выбранной стены редактируются в блоке «Размеры» слева.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Массив стен { length, included, gableShape } из src/data/sidingPerimeter.ts.
 * КАК ИЗМЕНИТЬ: Подписи кнопок и оформление — в разметке ниже.
 * ========================================================================= */

import { Eye, EyeOff, House, Mountain, PenTool } from "lucide-react";
import type { SideGableShape } from "../data/testFacade";
import { cn } from "../utils/cn";

const fmt2 = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const m2 = (value: number) => fmt2.format(Math.round(value * 100) / 100);

export interface SidingWallItem {
  length: number;
  height: number;
  included: boolean;
  gableShape?: SideGableShape;
}

/* БЛОК: Кнопки выбора стен периметра и исключения из расчёта (SidingWallSwitcher) */
export default function SidingWallSwitcher({
  walls,
  selected,
  onSelect,
  onToggleIncluded,
  onEdit,
  compact = false,
}: {
  walls: readonly SidingWallItem[];
  selected: number;
  onSelect: (index: number) => void;
  onToggleIncluded: (index: number) => void;
  onEdit: () => void;
  compact?: boolean;
}) {
  return (
    <section
      className={cn("border-b border-line bg-smoke/55", compact ? "px-3 py-2" : "px-4 py-2.5 lg:px-5")}
      aria-label="Стены периметра"
      data-testid="siding-wall-switcher"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-graphite text-[11px] font-black text-pro">
            {walls.length}
          </span>
          <span className="text-[12px] font-extrabold text-graphite/75">
            Стены периметра
          </span>
        </div>
        <button
          type="button"
          onClick={onEdit}
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-line bg-white px-2.5 text-[11px] font-extrabold text-graphite/70 transition-colors hover:border-graphite/45 hover:text-graphite"
        >
          <PenTool size={11.5} strokeWidth={2.4} className="text-graphite/45" />
          Изменить периметр
        </button>
      </div>

      <div className={cn("mt-2 grid gap-1.5", compact ? "grid-cols-2 sm:grid-cols-3 xl:grid-cols-4" : "grid-cols-2 sm:grid-cols-3 xl:grid-cols-4")}>
        {walls.map((wall, index) => {
          const active = selected === index;
          return (
            <div
              key={`wall-${index}`}
              data-testid={`siding-wall-card-${index}`}
              className={cn(
                "overflow-hidden rounded-lg border bg-white transition-colors",
                active ? "border-graphite shadow-[0_2px_10px_rgba(20,25,27,0.10)] ring-1 ring-pro/70" : "border-line",
                !wall.included && "bg-smoke/50",
              )}
            >
              <button
                type="button"
                aria-pressed={active}
                data-testid={`siding-wall-${index}`}
                onClick={() => onSelect(index)}
                title={`Открыть фасад стены ${index + 1} длиной ${m2(wall.length)} м`}
                className={cn(
                  "flex w-full min-w-0 items-center justify-between gap-1.5 px-2.5 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-pro",
                  active ? "bg-graphite text-white" : wall.included ? "text-graphite hover:bg-smoke" : "text-graphite/50 hover:bg-smoke",
                )}
              >
                <span className="flex min-w-0 items-center gap-1">
                  <span
                    className={cn(
                      "grid h-[18px] w-[18px] shrink-0 place-items-center rounded text-[9.5px] font-black tabular",
                      active ? "bg-pro text-graphite" : "bg-smoke text-graphite/65",
                    )}
                  >
                    {index + 1}
                  </span>
                  <span className="truncate text-[11.5px] font-extrabold">Стена {index + 1}</span>
                  {wall.gableShape === "gable" && (
                    <House size={11} strokeWidth={2.4} aria-hidden="true" className={cn("shrink-0", active ? "text-pro" : "text-graphite/45")} />
                  )}
                  {wall.gableShape === "broken" && (
                    <Mountain size={11} strokeWidth={2.4} aria-hidden="true" className={cn("shrink-0", active ? "text-pro" : "text-graphite/45")} />
                  )}
                </span>
                <span className={cn("shrink-0 text-[11.5px] font-black tabular", active ? "text-pro" : "text-graphite/70")}>
                  {m2(wall.length)} м
                </span>
              </button>
              <button
                type="button"
                aria-pressed={wall.included}
                aria-label={`${wall.included ? "Не учитывать" : "Учитывать"} стену ${index + 1}`}
                data-testid={`siding-wall-include-${index}`}
                onClick={() => onToggleIncluded(index)}
                className={cn(
                  "flex w-full items-center justify-center gap-1 border-t border-line px-2 py-1 text-[10.5px] font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-pro",
                  wall.included ? "text-graphite/55 hover:bg-smoke hover:text-graphite" : "bg-smoke text-graphite hover:bg-pro/20",
                )}
              >
                {wall.included ? <EyeOff size={12} strokeWidth={2.3} /> : <Eye size={12} strokeWidth={2.3} />}
                {wall.included ? "Не учитывать" : "Учитывать стену"}
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}
