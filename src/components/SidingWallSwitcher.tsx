/* ============================================================================
 * ФАЙЛ: src/components/SidingWallSwitcher.tsx — Стены построенного периметра в «Плане фасада»
 * ЗА ЧТО ОТВЕЧАЕТ: После сохранения периметра на странице «Сайдинг» показывает по одной кнопке
 *   на каждую стену: номер и длину. Нажатие открывает фасад этой стены с её высотой.
 *   У каждой кнопки есть собственная кнопка «Высота»: по ней раскрывается поле высоты
 *   именно этой стены (по умолчанию 3 м), остальные стены не меняются.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Массив стен { length, height } из src/data/sidingPerimeter.ts
 *   (длины считаются по точкам периметра, высоты хранятся отдельно для каждой стены).
 * КАК ИЗМЕНИТЬ: Пределы высоты — MIN_WALL_HEIGHT_M / MAX_WALL_HEIGHT_M и атрибуты min/max ниже;
 *   подписи кнопок и оформление — в разметке.
 * ========================================================================= */

import { useEffect, useId, useState } from "react";
import { ChevronDown, PenTool, Ruler } from "lucide-react";
import {
  clampWallHeight,
  DEFAULT_WALL_HEIGHT_M,
  MAX_WALL_HEIGHT_M,
  MIN_WALL_HEIGHT_M,
} from "../data/sidingPerimeter";
import { cn } from "../utils/cn";

const fmt2 = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const m2 = (value: number) => fmt2.format(Math.round(value * 100) / 100);

export interface SidingWallItem {
  length: number;
  height: number;
}

/** Поле высоты одной стены: ползунок и число в метрах. */
function WallHeightField({
  wallNumber,
  height,
  onChange,
}: {
  wallNumber: number;
  height: number;
  onChange: (value: number) => void;
}) {
  const id = useId();
  const [text, setText] = useState(m2(height));
  useEffect(() => setText(m2(height)), [height]);

  /* Текст правится свободно, а высота применяется по Enter или при уходе из поля:
     иначе форматирование после каждой цифры не давало ввести дробную часть. */
  const commitText = (raw: string) => {
    const parsed = Number(raw.replace(",", "."));
    const next = clampWallHeight(Number.isFinite(parsed) ? parsed : height);
    onChange(next);
    setText(m2(next));
  };

  const sliderMax = Math.max(12, Math.ceil(height));
  return (
    <div className="border-t border-line bg-smoke/45 px-2.5 py-2" data-testid={`siding-wall-height-editor-${wallNumber}`}>
      <div className="flex items-center gap-2">
        <label htmlFor={id} className="shrink-0 text-[10.5px] font-bold uppercase tracking-wider text-graphite/45">
          Высота стены {wallNumber}
        </label>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <input
            id={id}
            value={text}
            inputMode="decimal"
            aria-label={`Высота стены ${wallNumber}, м`}
            onChange={(event) => setText(event.target.value)}
            onBlur={() => commitText(text)}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
            }}
            className="no-spin w-[58px] rounded-md border border-line bg-white px-1.5 py-0.5 text-right text-[12px] font-extrabold tabular outline-none transition-colors focus:border-pro"
          />
          <span className="text-[11px] font-semibold text-graphite/45">м</span>
        </div>
      </div>
      <input
        type="range"
        min={MIN_WALL_HEIGHT_M}
        max={sliderMax}
        step="0.1"
        value={Math.min(height, sliderMax)}
        aria-label={`Высота стены ${wallNumber} ползунком`}
        onChange={(event) => onChange(clampWallHeight(Number(event.target.value)))}
        className="pro-range mt-1.5 w-full"
        style={{
          "--fill": `${((Math.min(height, sliderMax) - MIN_WALL_HEIGHT_M) / Math.max(0.1, sliderMax - MIN_WALL_HEIGHT_M)) * 100}%`,
        } as React.CSSProperties}
      />
      <div className="mt-0.5 flex justify-between text-[9.5px] font-semibold tabular text-graphite/40">
        <span>{m2(MIN_WALL_HEIGHT_M)} м</span>
        <span>стандарт {m2(DEFAULT_WALL_HEIGHT_M)} м · до {m2(MAX_WALL_HEIGHT_M)} м</span>
      </div>
    </div>
  );
}

/* БЛОК: Кнопки стен и индивидуальные высоты (SidingWallSwitcher) */
export default function SidingWallSwitcher({
  walls,
  selected,
  onSelect,
  onHeight,
  onEdit,
  compact = false,
}: {
  walls: readonly SidingWallItem[];
  selected: number;
  onSelect: (index: number) => void;
  onHeight: (index: number, height: number) => void;
  onEdit: () => void;
  compact?: boolean;
}) {
  const [heightEditor, setHeightEditor] = useState<number | null>(null);

  useEffect(() => {
    setHeightEditor(null);
  }, [walls.length]);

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
          <span className="hidden text-[11px] font-semibold text-graphite/45 sm:inline">
            · выберите стену, чтобы открыть её фасад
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

      <div className={cn("mt-2 grid gap-1.5", compact ? "grid-cols-1 sm:grid-cols-2 xl:grid-cols-3" : "grid-cols-1 sm:grid-cols-2 xl:grid-cols-4")}>
        {walls.map((wall, index) => {
          const active = selected === index;
          const open = heightEditor === index;
          return (
            <div
              key={`wall-${index}`}
              data-testid={`siding-wall-card-${index}`}
              className={cn(
                "overflow-hidden rounded-lg border bg-white transition-colors",
                active ? "border-graphite shadow-[0_2px_10px_rgba(20,25,27,0.10)] ring-1 ring-pro/70" : "border-line",
              )}
            >
              <div className="flex items-stretch">
                <button
                  type="button"
                  aria-pressed={active}
                  data-testid={`siding-wall-${index}`}
                  onClick={() => {
                    onSelect(index);
                    setHeightEditor(null);
                  }}
                  title={`Открыть фасад стены ${index + 1} длиной ${m2(wall.length)} м`}
                  className={cn(
                    "flex min-w-0 flex-1 items-center justify-between gap-1.5 px-2.5 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-pro",
                    active ? "bg-graphite text-white" : "text-graphite hover:bg-smoke",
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
                  </span>
                  <span className={cn("shrink-0 text-[11.5px] font-black tabular", active ? "text-pro" : "text-graphite/70")}>
                    {m2(wall.length)} м
                  </span>
                </button>
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={`wall-height-${index}`}
                  aria-label={`Высота стены ${index + 1}`}
                  data-testid={`siding-wall-height-${index}`}
                  onClick={() => {
                    setHeightEditor((current) => (current === index ? null : index));
                    if (!active) onSelect(index);
                  }}
                  title={`Изменить высоту стены ${index + 1}`}
                  className={cn(
                    "flex shrink-0 flex-col items-center justify-center gap-0.5 border-l px-2 py-1 text-[9px] font-extrabold uppercase tracking-wide transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-pro",
                    open
                      ? "border-graphite bg-pro text-graphite"
                      : active
                        ? "border-white/15 bg-graphite text-white/75 hover:bg-graphite/90 hover:text-pro"
                        : "border-line text-graphite/55 hover:bg-smoke hover:text-graphite",
                  )}
                >
                  <span className="flex items-center gap-1">
                    <Ruler size={10.5} strokeWidth={2.4} />
                    Высота
                  </span>
                  <span className={cn("flex items-center gap-0.5 text-[10.5px] font-black tabular", open ? "text-graphite" : active ? "text-pro" : "text-graphite/75")}>
                    {m2(wall.height)} м
                    <ChevronDown size={10} strokeWidth={2.6} className={cn("transition-transform", open && "rotate-180")} />
                  </span>
                </button>
              </div>
              {open && (
                <div id={`wall-height-${index}`}>
                  <WallHeightField
                    wallNumber={index + 1}
                    height={wall.height}
                    onChange={(value) => onHeight(index, value)}
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
