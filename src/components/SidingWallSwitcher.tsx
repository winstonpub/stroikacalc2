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
  const current = walls[selected];
  return (
    <section aria-label="Стены периметра" data-testid="siding-wall-switcher"
      className={cn("border-b border-line bg-smoke/40", compact ? "px-3 py-3" : "px-4 py-4 lg:px-5")}>
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-[13px] font-extrabold text-graphite">Стена фасада</span>
          <span className="rounded-full bg-graphite/10 px-2 py-0.5 text-[11px] font-bold text-graphite/65">{walls.length}</span>
        </div>
        <button type="button" onClick={onEdit}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-white px-2.5 text-[11px] font-bold text-graphite/70 hover:border-graphite/40 hover:text-graphite">
          <PenTool size={13}/> Периметр
        </button>
      </div>
      <div role="group" aria-label="Выбрать стену" className="flex flex-wrap gap-1.5">
        {walls.map((wall, index) => {
          const active = selected === index;
          return <button key={index} type="button" aria-pressed={active} data-testid={`siding-wall-${index}`}
            title={`Стена ${index + 1} · ${m2(wall.length)} м`} onClick={() => onSelect(index)}
            className={cn("inline-flex min-h-10 items-center gap-2 rounded-xl border px-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pro",
              active ? "border-graphite bg-graphite text-white shadow-sm" : "border-line bg-white text-graphite hover:border-graphite/40 hover:bg-smoke",
              !wall.included && !active && "text-graphite/50")}>
            <span className={cn("grid size-6 shrink-0 place-items-center rounded-lg text-[11px] font-black tabular-nums",
              active ? "bg-pro text-graphite" : "bg-smoke text-graphite/65")}>{index + 1}</span>
            <span className="flex items-center gap-1 text-[12px] font-bold">
              {m2(wall.length)} м
              {wall.gableShape === "gable" && <House size={12} aria-label="Фронтон"/>}
              {wall.gableShape === "broken" && <Mountain size={12} aria-label="Ломаный фронтон"/>}
              {!wall.included && <EyeOff size={12} aria-label="Вне расчёта"/>}
            </span>
          </button>;
        })}
      </div>
      {current && <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white px-2.5 py-1.5">
        <span className="text-[12px] font-bold text-graphite">Стена {selected + 1}
          <span className="ml-1.5 font-semibold text-graphite/55">{m2(current.length)} × {m2(current.height)} м</span>
        </span>
        <button type="button" onClick={() => onToggleIncluded(selected)}
          aria-pressed={current.included} aria-label={`${current.included ? "Не учитывать" : "Учитывать"} стену ${selected + 1}`}
          data-testid={`siding-wall-include-${selected}`}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-[11px] font-bold text-graphite/70 hover:bg-smoke hover:text-graphite">
          {current.included ? <EyeOff size={14}/> : <Eye size={14}/>}
          {current.included ? "Исключить из расчёта" : "Включить в расчёт"}
        </button>
      </div>}
    </section>
  );
}
