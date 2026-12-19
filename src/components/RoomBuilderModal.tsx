/* ============================================================================
 * ФАЙЛ: src/components/RoomBuilderModal.tsx — Интерактивное окно построения помещения / периметра фасада
 * ЗА ЧТО ОТВЕЧАЕТ: Открывается при выборе типа помещения «Построить» на страницах «Грильято» и «Армстронг»,
 *   а также при постройке периметра фасада на странице «Сайдинг» (в режиме orthogonalOnly — только углы 90°).
 *   Позволяет начертить замкнутый контур по сетке с шагом 1 м (с примагничиванием к сетке и
 *   проверкой пересечений). После замыкания контура план остаётся на экране и отображает все
 *   размеры стен: по клику любой размер можно изменить (остальные незафиксированные стороны
 *   перестраиваются автоматически), а возле каждого размера есть значок замка для фиксации
 *   уже известных размеров.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Геометрия, проверка простоты и решатель размеров с замками —
 *   из src/data/roomPolygon.ts.
 * КАК ИЗМЕНИТЬ: Шаги примагничивания задаются массивом SNAP_STEPS.
 * ========================================================================= */

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  CornerDownLeft,
  Lock,
  Magnet,
  Maximize2,
  Minus,
  PenTool,
  Plus,
  Trash2,
  Undo2,
  Unlock,
  X,
} from "lucide-react";
import {
  edgeLength,
  fmtMeters,
  isSimplePolygon,
  isOrthogonalPolygon,
  MAX_EDGE_M,
  MIN_EDGE_M,
  normalizeRoomPoints,
  outwardEdgeNormal,
  polygonArea,
  polygonBounds,
  polygonPerimeter,
  resizePolygonEdge,
  simplifyClosedPolygon,
  wouldSegmentCrossChain,
  type CustomRoomContour,
  type RoomPoint,
} from "../data/roomPolygon";
import { fmt1 } from "../data/grilyato";
import { cn } from "../utils/cn";

type SnapStep = 1 | 0.5 | 0.1;
const SNAP_STEPS: { value: SnapStep; label: string }[] = [
  { value: 1, label: "1 м" },
  { value: 0.5, label: "0,5 м" },
  { value: 0.1, label: "0,1 м" },
];

interface Camera2D {
  /** Пикселей на 1 метр. */
  scale: number;
  /** Мировые координаты (в метрах), соответствующие левому верхнему углу холста. */
  ox: number;
  oy: number;
}

interface ToastState {
  kind: "ok" | "error" | "info";
  text: string;
}

const MIN_SCALE = 14;
const MAX_SCALE = 180;
const roundSnap = (v: number, step: number) => Math.round(v / step) * step;
const roundMm = (v: number) => Math.round(v * 1000) / 1000;

function fitCameraToPoints(points: readonly RoomPoint[], vw: number, vh: number): Camera2D {
  const safeW = Math.max(300, vw);
  const safeH = Math.max(240, vh);
  if (points.length === 0) {
    // По умолчанию показываем удобное поле примерно 12×8 м с метровой сеткой
    const scale = Math.max(36, Math.min(72, Math.min((safeW - 80) / 12, (safeH - 80) / 8)));
    return { scale, ox: -0.8, oy: -0.8 };
  }
  const b = polygonBounds(points);
  const spanX = Math.max(2, b.width);
  const spanY = Math.max(2, b.height);
  // Оставляем запас по краям под внешние подписи размеров с замками
  const padX = Math.min(180, safeW * 0.22);
  const padY = Math.min(140, safeH * 0.22);
  const scale = Math.max(
    MIN_SCALE,
    Math.min(110, Math.min((safeW - padX * 2) / spanX, (safeH - padY * 2) / spanY)),
  );
  const cx = (b.minX + b.maxX) / 2;
  const cy = (b.minY + b.maxY) / 2;
  return {
    scale,
    ox: cx - safeW / (2 * scale),
    oy: cy - safeH / (2 * scale),
  };
}

function defaultDrawCamera(vw: number, vh: number): Camera2D {
  const safeW = Math.max(300, vw);
  const safeH = Math.max(240, vh);
  const scale = Math.max(38, Math.min(68, Math.min((safeW - 70) / 12, (safeH - 70) / 8)));
  return { scale, ox: -0.9, oy: -0.9 };
}

/** Определяет, образует ли отрезок (from → to) прямой угол 90° с предыдущим ребром (prev → from). */
function isRightAngle(prev: RoomPoint, from: RoomPoint, to: RoomPoint): boolean {
  const ax = from.x - prev.x;
  const ay = from.y - prev.y;
  const bx = to.x - from.x;
  const by = to.y - from.y;
  const la = Math.hypot(ax, ay);
  const lb = Math.hypot(bx, by);
  if (la < 0.05 || lb < 0.05) return false;
  return Math.abs((ax * bx + ay * by) / (la * lb)) < 0.025;
}

/* БЛОК: Компактная миниатюра построенного помещения для левой панели калькулятора (RoomContourMiniPreview) */
export function RoomContourMiniPreview({
  contour,
  compact = false,
  showEditHint = true,
  showEditAction = true,
  edgeLabels = "length",
  selectedEdge,
  excludedEdges,
  onEdit,
}: {
  contour: CustomRoomContour;
  compact?: boolean;
  showEditHint?: boolean;
  showEditAction?: boolean;
  /** На плане сайдинга вместо длин показываются номера стен в порядке обхода периметра. */
  edgeLabels?: "length" | "number";
  selectedEdge?: number;
  excludedEdges?: readonly number[];
  onEdit: () => void;
}) {
  const norm = useMemo(() => normalizeRoomPoints(contour.points), [contour.points]);
  const gridId = `mini-room-grid-${useId()}`;
  const numbered = edgeLabels === "number";
  const VW = 320;
  const VH = numbered ? (compact ? 224 : 288) : compact ? 112 : 144;
  const PAD = 22;
  const scale = Math.min(
    (VW - PAD * 2) / Math.max(norm.bounds.width, 0.2),
    (VH - PAD * 2) / Math.max(norm.bounds.height, 0.2),
  );
  const wPx = norm.bounds.width * scale;
  const hPx = norm.bounds.height * scale;
  const ox = (VW - wPx) / 2;
  const oy = (VH - hPx) / 2;

  const polyStr = norm.points
    .map((p) => `${(ox + p.x * scale).toFixed(1)},${(oy + p.y * scale).toFixed(1)}`)
    .join(" ");

  return (
    <div className="overflow-hidden rounded-xl border border-line bg-smoke/70">
      <button
        type="button"
        onClick={onEdit}
        title={numbered ? "Изменить периметр фасада" : "Открыть план помещения и изменить размеры или замки"}
        aria-label={numbered ? "Открыть конструктор периметра фасада" : undefined}
        className="group relative block w-full cursor-pointer bg-white transition-colors hover:bg-[#fcfcf9] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-pro"
      >
        <svg
          viewBox={`0 0 ${VW} ${VH}`}
          className="block w-full h-auto select-none"
          role={numbered ? "img" : undefined}
          aria-label={numbered ? "Схема периметра с номерами стен" : undefined}
          aria-hidden={numbered ? undefined : true}
        >
          <defs>
            <pattern
              id={gridId}
              x={ox}
              y={oy}
              width={Math.max(8, scale)}
              height={Math.max(8, scale)}
              patternUnits="userSpaceOnUse"
            >
              <path
                d={`M ${Math.max(8, scale)} 0 H 0 V ${Math.max(8, scale)}`}
                fill="none"
                stroke="#ecebe7"
                strokeWidth="0.9"
              />
            </pattern>
          </defs>
          <rect width={VW} height={VH} fill={`url(#${gridId})`} />
          <polygon points={polyStr} fill="rgba(255, 203, 5, 0.22)" stroke="#20282b" strokeWidth="2.4" strokeLinejoin="round" />
          {norm.points.map((a, i) => {
            const b = norm.points[(i + 1) % norm.points.length];
            const isLocked = Boolean(contour.lockedEdges[i]);
            const active = numbered && selectedEdge === i;
            const excluded = numbered && excludedEdges?.includes(i);
            if (!isLocked && !active && !excluded) return null;
            return (
              <line
                key={`lk-${i}`}
                data-selected-wall={active ? i + 1 : undefined}
                data-excluded-wall={excluded ? i + 1 : undefined}
                x1={ox + a.x * scale}
                y1={oy + a.y * scale}
                x2={ox + b.x * scale}
                y2={oy + b.y * scale}
                stroke={excluded ? "#9ca3a6" : active ? "#e0a800" : "#d97706"}
                strokeWidth={active ? 4 : 3.2}
                strokeDasharray={excluded ? "5 4" : undefined}
                strokeLinecap="round"
              />
            );
          })}
          {(numbered || norm.points.length <= 10) &&
            norm.points.map((a, i) => {
              const b = norm.points[(i + 1) % norm.points.length];
              const lenPx = Math.hypot((b.x - a.x) * scale, (b.y - a.y) * scale);
              if (!numbered && lenPx < 30) return null;
              const nrm = outwardEdgeNormal(norm.points, i);
              const mx = ox + ((a.x + b.x) / 2) * scale + nrm.x * 11;
              const my = oy + ((a.y + b.y) / 2) * scale + nrm.y * 11;
              const isLocked = Boolean(contour.lockedEdges[i]);
              return (
                <text
                  key={`lb-${i}`}
                  data-wall-number={numbered ? i + 1 : undefined}
                  x={mx}
                  y={my + 3}
                  textAnchor="middle"
                  fontSize={numbered ? 10 : 9}
                  fontWeight="800"
                  fill={numbered && excludedEdges?.includes(i) ? "#9ca3a6" : numbered && selectedEdge === i ? "#9a6700" : isLocked ? "#b45309" : "#3b4245"}
                  stroke={numbered ? "#ffffff" : undefined}
                  strokeWidth={numbered ? 3 : undefined}
                  strokeLinejoin={numbered ? "round" : undefined}
                  paintOrder={numbered ? "stroke" : undefined}
                >
                  {numbered ? i + 1 : fmtMeters(norm.edgeLengths[i])}
                </text>
              );
            })}
          {norm.points.map((p, i) => (
            <circle key={`pt-${i}`} cx={ox + p.x * scale} cy={oy + p.y * scale} r="2.8" fill="#20282b" stroke="#fff" strokeWidth="1" />
          ))}
        </svg>
        {showEditHint && <span className="pointer-events-none absolute right-2 top-2 rounded-md bg-graphite/85 px-2 py-0.5 text-[10px] font-bold text-pro opacity-0 transition-opacity group-hover:opacity-100">
          Изменить
        </span>}
      </button>

      <div className={cn("flex flex-wrap items-center justify-between gap-2 border-t border-line", compact ? "px-2.5 py-1.5" : "px-3 py-2")}>
        <div className="text-[11px] font-semibold text-graphite/60 tabular">
          {numbered
            ? `Стены: ${norm.points.length}`
            : <>{norm.points.length} стен · {fmtMeters(norm.bounds.width)} × {fmtMeters(norm.bounds.height)} м</>}
        </div>
        {showEditAction && <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onEdit}
            className="inline-flex h-7 items-center gap-1 rounded-lg bg-graphite px-2.5 text-[11px] font-extrabold text-white transition-colors hover:bg-graphite/90"
          >
            <PenTool size={11} strokeWidth={2.5} className="text-pro" />
            {numbered ? "Изменить периметр" : "Размеры и план"}
          </button>
        </div>}
      </div>
    </div>
  );
}

/* БЛОК: Модальное окно построения помещения (RoomBuilderModal) */
export default function RoomBuilderModal({
  open,
  initialContour,
  startFresh = false,
  orthogonalOnly = false,
  title,
  applyLabel,
  onApply,
  onClose,
}: {
  open: boolean;
  initialContour: CustomRoomContour | null;
  startFresh?: boolean;
  /** Периметр фасада: каждый следующий отрезок идёт строго по горизонтали или вертикали. */
  orthogonalOnly?: boolean;
  /** Заголовок окна. По умолчанию «Построение помещения». */
  title?: string;
  /** Подпись кнопки сохранения. По умолчанию «Применить к расчёту». */
  applyLabel?: string;
  onApply: (contour: CustomRoomContour) => void;
  onClose: () => void;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [stageSize, setStageSize] = useState({ w: 920, h: 520 });

  const [points, setPoints] = useState<RoomPoint[]>([]);
  const [lockedEdges, setLockedEdges] = useState<boolean[]>([]);
  const [closed, setClosed] = useState(false);
  const [history, setHistory] = useState<{ points: RoomPoint[]; lockedEdges: boolean[]; closed: boolean }[]>([]);

  const [snapEnabled, setSnapEnabled] = useState(true);
  const [snapStep, setSnapStep] = useState<SnapStep>(1);
  const [cam, setCam] = useState<Camera2D>(() => defaultDrawCamera(920, 520));
  const [hoverWorld, setHoverWorld] = useState<RoomPoint | null>(null);

  const [editingEdge, setEditingEdge] = useState<number | null>(null);
  const [editText, setEditText] = useState("");
  const [changedEdges, setChangedEdges] = useState<number[]>([]);
  const [pulsingLock, setPulsingLock] = useState<number | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);

  const editInputRef = useRef<HTMLInputElement>(null);
  const panRef = useRef<{ startX: number; startY: number; ox: number; oy: number } | null>(null);
  const dragVertexRef = useRef<{ idx: number; origin: RoomPoint[]; moved: boolean } | null>(null);
  const [isPanning, setIsPanning] = useState(false);

  const showToast = useCallback((kind: ToastState["kind"], text: string) => {
    setToast({ kind, text });
  }, []);

  // Автоматически скрываем уведомление через 4.5 сек (кроме ошибок — 6 сек)
  useEffect(() => {
    if (!toast) return;
    const ms = toast.kind === "error" ? 6000 : 4200;
    const t = window.setTimeout(() => setToast(null), ms);
    return () => window.clearTimeout(t);
  }, [toast]);

  // Снимаем подсветку пересчитанных сторон через 2.8 сек
  useEffect(() => {
    if (changedEdges.length === 0) return;
    const t = window.setTimeout(() => setChangedEdges([]), 2800);
    return () => window.clearTimeout(t);
  }, [changedEdges]);

  useEffect(() => {
    if (pulsingLock === null) return;
    const t = window.setTimeout(() => setPulsingLock(null), 900);
    return () => window.clearTimeout(t);
  }, [pulsingLock]);

  // Инициализация состояния при открытии окна
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const rect = stageRef.current?.getBoundingClientRect();
    const vw = rect?.width && rect.width > 100 ? rect.width : 920;
    const vh = rect?.height && rect.height > 100 ? rect.height : 520;
    setStageSize({ w: vw, h: vh });

    if (!startFresh && initialContour && isSimplePolygon(initialContour.points)) {
      const pts = initialContour.points.map((p) => ({ ...p }));
      const locks = pts.map((_, i) => Boolean(initialContour.lockedEdges[i]));
      setPoints(pts);
      setLockedEdges(locks);
      setClosed(true);
      setCam(fitCameraToPoints(pts, vw, vh));
    } else {
      setPoints([]);
      setLockedEdges([]);
      setClosed(false);
      setCam(defaultDrawCamera(vw, vh));
    }
    setHistory([]);
    setHoverWorld(null);
    setEditingEdge(null);
    setChangedEdges([]);
    setToast(null);

    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open, initialContour, startFresh]);

  // Отслеживание размеров холста (для точного совпадения SVG и HTML-подписей размеров)
  useEffect(() => {
    if (!open || !stageRef.current) return;
    const el = stageRef.current;
    const update = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 50 && r.height > 50) {
        setStageSize({ w: r.width, h: r.height });
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open]);

  // Фокус на поле ввода размера при открытии
  useEffect(() => {
    if (editingEdge === null) return;
    const id = window.requestAnimationFrame(() => {
      editInputRef.current?.focus();
      editInputRef.current?.select();
    });
    return () => window.cancelAnimationFrame(id);
  }, [editingEdge]);

  const worldToScreen = useCallback(
    (p: RoomPoint) => ({
      x: (p.x - cam.ox) * cam.scale,
      y: (p.y - cam.oy) * cam.scale,
    }),
    [cam],
  );

  const screenToWorld = useCallback(
    (sx: number, sy: number): RoomPoint => ({
      x: cam.ox + sx / cam.scale,
      y: cam.oy + sy / cam.scale,
    }),
    [cam],
  );

  const snapPoint = useCallback(
    (raw: RoomPoint): RoomPoint => {
      if (!snapEnabled) return { x: roundMm(raw.x), y: roundMm(raw.y) };
      return {
        x: roundMm(roundSnap(raw.x, snapStep)),
        y: roundMm(roundSnap(raw.y, snapStep)),
      };
    },
    [snapEnabled, snapStep],
  );

  /** В режиме периметра каждый отрезок идёт от предыдущего угла строго по горизонтали или вертикали. */
  const orthogonalPoint = useCallback(
    (from: RoomPoint | null, raw: RoomPoint): RoomPoint => {
      if (!orthogonalOnly || !from) return raw;
      return Math.abs(raw.x - from.x) >= Math.abs(raw.y - from.y)
        ? { x: raw.x, y: from.y }
        : { x: from.x, y: raw.y };
    },
    [orthogonalOnly],
  );

  const pushHistory = useCallback(() => {
    setHistory((prev) => [
      ...prev.slice(-29),
      { points: points.map((p) => ({ ...p })), lockedEdges: [...lockedEdges], closed },
    ]);
  }, [points, lockedEdges, closed]);

  const handleUndo = useCallback(() => {
    setEditingEdge(null);
    if (!closed && points.length > 0 && history.length === 0) {
      setPoints((p) => p.slice(0, -1));
      return;
    }
    setHistory((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setPoints(last.points);
      setLockedEdges(last.lockedEdges);
      setClosed(last.closed);
      return prev.slice(0, -1);
    });
  }, [closed, points.length, history.length]);

  const closeContour = useCallback(() => {
    if (closed || points.length < 3) return;
    if (wouldSegmentCrossChain(points, points[0], true)) {
      showToast("error", "Замыкающая стена пересекает уже построенные линии. Добавьте или отмените последнюю точку.");
      return;
    }
    const simplified = simplifyClosedPolygon(points);
    if (!isSimplePolygon(simplified, MIN_EDGE_M - 0.01)) {
      showToast("error", "Контур должен иметь не менее 3 сторон длиной от 0,2 м без самопересечений.");
      return;
    }
    if (orthogonalOnly && !isOrthogonalPolygon(simplified)) {
      showToast("error", "В этом конструкторе все стены должны быть под углом 90°. Поставьте последнюю точку на одной линии с первой.");
      return;
    }
    pushHistory();
    setPoints(simplified);
    setLockedEdges(simplified.map(() => false));
    setClosed(true);
    setHoverWorld(null);
    setEditingEdge(null);
    setCam(fitCameraToPoints(simplified, stageSize.w, stageSize.h));
    showToast("ok", "Контур построен! Нажмите на любой размер для изменения или на замок для фиксации.");
  }, [closed, orthogonalOnly, points, pushHistory, showToast, stageSize.w, stageSize.h]);

  const startClear = useCallback(() => {
    if (points.length > 0) pushHistory();
    setPoints([]);
    setLockedEdges([]);
    setClosed(false);
    setEditingEdge(null);
    setChangedEdges([]);
    setHoverWorld(null);
    setCam(defaultDrawCamera(stageSize.w, stageSize.h));
    setToast(null);
  }, [points.length, pushHistory, stageSize.w, stageSize.h]);

  // Горячие клавиши: Esc, Enter, Backspace, Ctrl+Z
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (editingEdge !== null) {
        if (e.key === "Escape") {
          e.preventDefault();
          setEditingEdge(null);
        }
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        handleUndo();
      } else if (!closed && e.key === "Backspace" && points.length > 0) {
        e.preventDefault();
        handleUndo();
      } else if (!closed && e.key === "Enter" && points.length >= 3) {
        e.preventDefault();
        closeContour();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, editingEdge, closed, points.length, onClose, handleUndo, closeContour]);

  // Зум около заданной экранной точки
  const zoomAt = useCallback(
    (factor: number, sx: number, sy: number) => {
      setCam((prev) => {
        const nextScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, prev.scale * factor));
        const wx = prev.ox + sx / prev.scale;
        const wy = prev.oy + sy / prev.scale;
        return {
          scale: nextScale,
          ox: wx - sx / nextScale,
          oy: wy - sy / nextScale,
        };
      });
    },
    [],
  );

  const handleWheel = (e: ReactWheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return;
    const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14;
    zoomAt(factor, e.clientX - rect.left, e.clientY - rect.top);
  };

  // Определяем, примагничен ли курсор к первой точке для замыкания контура
  const hoveringCloseTarget = useMemo(() => {
    if (closed || points.length < 3 || !hoverWorld) return false;
    const first = points[0];
    const last = points[points.length - 1];
    /* Замыкающая стена тоже должна быть прямой: последняя точка совпадает по X или Y с первой. */
    if (orthogonalOnly && Math.abs(last.x - first.x) > 1e-6 && Math.abs(last.y - first.y) > 1e-6) return false;
    const sFirst = worldToScreen(first);
    const sCur = worldToScreen(hoverWorld);
    return Math.hypot(sFirst.x - sCur.x, sFirst.y - sCur.y) <= 22;
  }, [closed, orthogonalOnly, points, hoverWorld, worldToScreen]);

  const activePreviewPoint = useMemo(() => {
    if (closed || !hoverWorld) return null;
    return hoveringCloseTarget ? points[0] : hoverWorld;
  }, [closed, hoverWorld, hoveringCloseTarget, points]);

  const previewCrosses = useMemo(() => {
    if (closed || !activePreviewPoint || points.length === 0) return false;
    return wouldSegmentCrossChain(points, activePreviewPoint, hoveringCloseTarget);
  }, [closed, activePreviewPoint, points, hoveringCloseTarget]);

  const getLocalCoords = (clientX: number, clientY: number) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return { sx: 0, sy: 0 };
    return { sx: clientX - rect.left, sy: clientY - rect.top };
  };

  const handleStagePointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    // Средняя/правая кнопка или Shift+левая — панорамирование
    if (e.button === 1 || e.button === 2 || (e.button === 0 && e.shiftKey)) {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      panRef.current = { startX: e.clientX, startY: e.clientY, ox: cam.ox, oy: cam.oy };
      setIsPanning(true);
      return;
    }
    if (e.button !== 0) return;

    if (closed) {
      // В замкнутом режиме перетаскивание пустого фона двигает холст
      setEditingEdge(null);
      e.currentTarget.setPointerCapture(e.pointerId);
      panRef.current = { startX: e.clientX, startY: e.clientY, ox: cam.ox, oy: cam.oy };
      setIsPanning(true);
      return;
    }

    // Режим рисования: ставим точку или замыкаем контур
    const { sx, sy } = getLocalCoords(e.clientX, e.clientY);
    const raw = screenToWorld(sx, sy);

    if (points.length >= 3) {
      const sFirst = worldToScreen(points[0]);
      if (Math.hypot(sFirst.x - sx, sFirst.y - sy) <= 22) {
        closeContour();
        return;
      }
    }

    const pt = orthogonalPoint(points[points.length - 1] ?? null, snapPoint(raw));
    if (points.length >= 3 && edgeLength(pt, points[0]) < 0.02) {
      closeContour();
      return;
    }
    if (points.length > 0 && edgeLength(pt, points[points.length - 1]) < MIN_EDGE_M - 0.001) {
      showToast("info", `Минимальная длина стены — ${String(MIN_EDGE_M).replace(".", ",")} м.`);
      return;
    }
    if (wouldSegmentCrossChain(points, pt, false)) {
      showToast("error", "Стены не могут пересекаться. Выберите другую точку на сетке.");
      return;
    }

    pushHistory();
    setPoints((prev) => [...prev, pt]);
    setToast(null);
  };

  const handleStagePointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (panRef.current) {
      const dx = (e.clientX - panRef.current.startX) / cam.scale;
      const dy = (e.clientY - panRef.current.startY) / cam.scale;
      setCam((prev) => ({
        ...prev,
        ox: panRef.current!.ox - dx,
        oy: panRef.current!.oy - dy,
      }));
      return;
    }

    if (dragVertexRef.current) {
      const { idx, origin } = dragVertexRef.current;
      const { sx, sy } = getLocalCoords(e.clientX, e.clientY);
      const nextPt = snapPoint(screenToWorld(sx, sy));
      const cand = origin.map((p) => ({ ...p }));
      cand[idx] = nextPt;
      if (isSimplePolygon(cand, MIN_EDGE_M - 0.005)) {
        dragVertexRef.current.moved = true;
        setPoints(cand);
      }
      return;
    }

    if (!closed) {
      const { sx, sy } = getLocalCoords(e.clientX, e.clientY);
      const raw = screenToWorld(sx, sy);
      if (points.length >= 3) {
        const sFirst = worldToScreen(points[0]);
        if (Math.hypot(sFirst.x - sx, sFirst.y - sy) <= 22) {
          setHoverWorld(points[0]);
          return;
        }
      }
      setHoverWorld(orthogonalPoint(points[points.length - 1] ?? null, snapPoint(raw)));
    }
  };

  const handleStagePointerUp = () => {
    if (panRef.current) {
      panRef.current = null;
      setIsPanning(false);
    }
    if (dragVertexRef.current) {
      if (dragVertexRef.current.moved) {
        const prevPts = dragVertexRef.current.origin;
        setHistory((h) => [...h.slice(-29), { points: prevPts, lockedEdges: [...lockedEdges], closed: true }]);
      }
      dragVertexRef.current = null;
    }
  };

  const handleVertexPointerDown = (idx: number, e: ReactPointerEvent<SVGCircleElement>) => {
    if (!closed || e.button !== 0) return;
    e.stopPropagation();
    if (orthogonalOnly) {
      showToast("info", "В режиме 90° углы не перетаскиваются: нажмите на размер стены, чтобы изменить его.");
      return;
    }
    const n = points.length;
    const prevEdge = (idx - 1 + n) % n;
    if (lockedEdges[prevEdge] || lockedEdges[idx]) {
      const lockedIdx = lockedEdges[idx] ? idx : prevEdge;
      setPulsingLock(lockedIdx);
      showToast("info", "Угол примыкает к зафиксированной стене — снимите замок, чтобы двигать вершину.");
      return;
    }
    setEditingEdge(null);
    e.currentTarget.ownerSVGElement?.setPointerCapture(e.pointerId);
    dragVertexRef.current = { idx, origin: points.map((p) => ({ ...p })), moved: false };
  };

  const toggleLock = (edgeIdx: number, e: ReactMouseEvent) => {
    e.stopPropagation();
    setLockedEdges((prev) => {
      const next = [...prev];
      const willLock = !next[edgeIdx];
      next[edgeIdx] = willLock;
      if (willLock && editingEdge === edgeIdx) setEditingEdge(null);
      return next;
    });
  };

  const startEditEdge = (edgeIdx: number, e: ReactMouseEvent) => {
    e.stopPropagation();
    if (lockedEdges[edgeIdx]) {
      setPulsingLock(edgeIdx);
      showToast("info", `Стена ${edgeIdx + 1} зафиксирована замком — нажмите на замок, чтобы изменить её размер.`);
      return;
    }
    const len = edgeLength(points[edgeIdx], points[(edgeIdx + 1) % points.length]);
    setEditingEdge(edgeIdx);
    setEditText(fmtMeters(len));
  };

  const commitEdgeEdit = () => {
    if (editingEdge === null) return;
    const edgeIdx = editingEdge;
    const parsed = parseFloat(editText.replace(/\s+/g, "").replace(",", "."));
    if (!Number.isFinite(parsed) || parsed < MIN_EDGE_M || parsed > MAX_EDGE_M) {
      showToast("error", `Введите число от ${String(MIN_EDGE_M).replace(".", ",")} до ${MAX_EDGE_M} м.`);
      return;
    }

    const res = resizePolygonEdge(points, lockedEdges, edgeIdx, parsed);
    if (!res.ok) {
      showToast("error", res.error ?? "Не удалось изменить размер.");
      return;
    }

    if (res.changedEdges.length > 0) {
      pushHistory();
      setPoints(res.points);
      setChangedEdges(res.changedEdges);

      const alsoChanged = res.changedEdges.filter((k) => k !== edgeIdx);
      if (alsoChanged.length > 0) {
        const desc = alsoChanged
          .slice(0, 3)
          .map((k) => {
            const nl = edgeLength(res.points[k], res.points[(k + 1) % res.points.length]);
            return `№${k + 1} → ${fmtMeters(nl)} м`;
          })
          .join(", ");
        const more = alsoChanged.length > 3 ? ` и ещё ${alsoChanged.length - 3}` : "";
        showToast("ok", `Стена №${edgeIdx + 1}: ${fmtMeters(parsed)} м · скорректированы: ${desc}${more}`);
      } else {
        showToast("ok", `Стена №${edgeIdx + 1}: ${fmtMeters(parsed)} м`);
      }

      // Если обновлённый контур вышел за край экрана — плавно подгоняем масштаб
      const margin = 80;
      const outOfView = res.points.some((p) => {
        const s = worldToScreen(p);
        return s.x < margin || s.y < margin || s.x > stageSize.w - margin || s.y > stageSize.h - margin;
      });
      if (outOfView) {
        setCam(fitCameraToPoints(res.points, stageSize.w, stageSize.h));
      }
    }
    setEditingEdge(null);
  };

  // Расчёт линий метровой сетки, попадающих в видимую область
  const grid = useMemo(() => {
    const startX = Math.floor(cam.ox) - 1;
    const endX = Math.ceil(cam.ox + stageSize.w / cam.scale) + 1;
    const startY = Math.floor(cam.oy) - 1;
    const endY = Math.ceil(cam.oy + stageSize.h / cam.scale) + 1;
    const xs: number[] = [];
    const ys: number[] = [];
    // Если очень сильно отдалено, подписи ставим через 2 или 5 м, а линии сетки прореживаем безопасно
    const lineStep = cam.scale < 18 ? 2 : 1;
    const labelStep = cam.scale < 24 ? 5 : cam.scale < 38 ? 2 : 1;
    const sx0 = Math.floor(startX / lineStep) * lineStep;
    const sy0 = Math.floor(startY / lineStep) * lineStep;
    for (let x = sx0; x <= endX; x += lineStep) xs.push(x);
    for (let y = sy0; y <= endY; y += lineStep) ys.push(y);
    return { xs, ys, lineStep, labelStep, showHalf: cam.scale >= 56 && snapStep === 0.5 };
  }, [cam, stageSize.w, stageSize.h, snapStep]);

  // Метрики замкнутого контура
  const metrics = useMemo(() => {
    if (!closed || points.length < 3) return null;
    const b = polygonBounds(points);
    return {
      area: polygonArea(points),
      perimeter: polygonPerimeter(points),
      width: b.width,
      height: b.height,
      walls: points.length,
      lockedCount: lockedEdges.filter(Boolean).length,
      valid: isSimplePolygon(points),
    };
  }, [closed, points, lockedEdges]);

  // Позиции плашек размеров и замков (с лёгким разведением при наложении на коротких стенах)
  const edgeBadges = useMemo(() => {
    if (!closed || points.length < 3) return [];
    const n = points.length;
    const raw = points.map((a, i) => {
      const b = points[(i + 1) % n];
      const len = edgeLength(a, b);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const sm = worldToScreen(mid);
      const nrm = outwardEdgeNormal(points, i);
      const isHoriz = Math.abs(b.x - a.x) > Math.abs(b.y - a.y) * 1.4;
      const offsetPx = isHoriz ? 27 : 44;
      return {
        idx: i,
        len,
        x: sm.x + nrm.x * offsetPx,
        y: sm.y + nrm.y * offsetPx,
        ax: sm.x,
        ay: sm.y,
        nrm,
      };
    });

    // Простое 3-проходное разведение слишком близких плашек
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < raw.length; i++) {
        for (let j = i + 1; j < raw.length; j++) {
          const dx = raw[j].x - raw[i].x;
          const dy = raw[j].y - raw[i].y;
          if (Math.abs(dx) < 82 && Math.abs(dy) < 30) {
            const push = (30 - Math.abs(dy)) * 0.55;
            const sy = dy >= 0 ? 1 : -1;
            raw[i].y -= sy * push;
            raw[j].y += sy * push;
          }
        }
      }
    }

    // Удерживаем плашки внутри видимой области холста, если ребро рядом с границей
    return raw.map((item) => ({
      ...item,
      x: Math.max(54, Math.min(stageSize.w - 54, item.x)),
      y: Math.max(36, Math.min(stageSize.h - 24, item.y)),
    }));
  }, [closed, points, worldToScreen, stageSize.w, stageSize.h]);

  // Вычисление ортогональных направляющих подсказок при рисовании
  const alignGuides = useMemo(() => {
    if (closed || !activePreviewPoint || points.length === 0) return [];
    const guides: { x1: number; y1: number; x2: number; y2: number }[] = [];
    const first = points[0];
    if (points.length >= 2 && !hoveringCloseTarget) {
      if (Math.abs(activePreviewPoint.x - first.x) < 0.01) {
        const s1 = worldToScreen(first);
        const s2 = worldToScreen(activePreviewPoint);
        guides.push({ x1: s1.x, y1: s1.y, x2: s2.x, y2: s2.y });
      }
      if (Math.abs(activePreviewPoint.y - first.y) < 0.01) {
        const s1 = worldToScreen(first);
        const s2 = worldToScreen(activePreviewPoint);
        guides.push({ x1: s1.x, y1: s1.y, x2: s2.x, y2: s2.y });
      }
    }
    return guides;
  }, [closed, activePreviewPoint, points, hoveringCloseTarget, worldToScreen]);

  const handleApply = () => {
    if (!closed || !metrics?.valid) return;
    if (orthogonalOnly && !isOrthogonalPolygon(points)) {
      showToast("error", "Периметр должен состоять только из прямых стен под углом 90°.");
      return;
    }
    onApply({
      points: points.map((p) => ({ x: roundMm(p.x), y: roundMm(p.y) })),
      lockedEdges: points.map((_, i) => Boolean(lockedEdges[i])),
    });
  };

  if (!open) return null;

  const canCloseNow = !closed && points.length >= 3 && !wouldSegmentCrossChain(points, points[0], true);
  const canUndo = history.length > 0 || (!closed && points.length > 0);
  const lastPt = points.length > 0 ? points[points.length - 1] : null;
  const previewLen = lastPt && activePreviewPoint ? edgeLength(lastPt, activePreviewPoint) : 0;
  const previewIs90 =
    points.length >= 2 && activePreviewPoint
      ? isRightAngle(points[points.length - 2], points[points.length - 1], activePreviewPoint)
      : false;

  return (
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-graphite/80 p-2 backdrop-blur-[2px] sm:p-4 lg:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Построение помещения"
      data-testid="room-builder-modal"
    >
      <div
        className="flex h-[94vh] max-h-[860px] w-full max-w-[1220px] flex-col overflow-hidden rounded-2xl border border-white/15 bg-white shadow-[0_30px_90px_rgba(10,14,16,0.55)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* БЛОК: Верхняя тёмная шапка окна */}
        <div className="flex flex-wrap items-center justify-between gap-3 bg-graphite px-4 py-3 text-white sm:px-5">
          <div className="flex items-center gap-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-pro text-graphite">
              <PenTool size={18} strokeWidth={2.5} />
            </span>
            <div>
              <h3 className="text-[15.5px] font-black leading-tight sm:text-[17px]">
                {title ?? "Построение помещения"}
              </h3>
              <p className="text-[11.5px] font-medium text-white/60">
                {closed
                  ? "Нажмите на любой размер для правки · значок замка фиксирует сторону"
                  : orthogonalOnly
                    ? "Только прямые углы 90° · ставьте углы по порядку и нажмите на первую точку для замыкания"
                    : "Сетка 1 м · ставьте углы по порядку и нажмите на первую точку для замыкания"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {metrics && (
              <div className="hidden items-center gap-2 rounded-xl border border-white/10 bg-white/[0.06] px-3 py-1.5 text-[12px] font-bold tabular md:flex">
                <span className="text-white/55">S:</span>
                <span className="text-pro">{fmt1(metrics.area)} м²</span>
                <span className="text-white/25">·</span>
                <span className="text-white/55">P:</span>
                <span className="text-white">{fmt1(metrics.perimeter)} м</span>
              </div>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Закрыть окно построения"
              className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-white/15 text-white/80 transition-colors hover:bg-white/10 hover:text-white"
            >
              <X size={18} strokeWidth={2.3} />
            </button>
          </div>
        </div>

        {/* БЛОК: Панель инструментов (примагничивание, шаг, шаблоны, действия, масштаб) */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line bg-smoke px-3 py-2 sm:px-4">
          {/* Примагничивание к сетке */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-pressed={snapEnabled}
              onClick={() => setSnapEnabled((v) => !v)}
              title="Примагничивание точек к узлам сетки"
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[12px] font-extrabold transition-colors",
                snapEnabled
                  ? "border-graphite bg-graphite text-white"
                  : "border-line bg-white text-graphite/60 hover:border-graphite/40",
              )}
            >
              <Magnet size={13} strokeWidth={2.5} className={snapEnabled ? "text-pro" : "text-graphite/45"} />
              Магнит
            </button>
            <div
              className={cn(
                "inline-flex rounded-lg border border-line bg-white p-0.5 transition-opacity",
                !snapEnabled && "pointer-events-none opacity-40",
              )}
              role="group"
              aria-label="Шаг примагничивания"
            >
              {SNAP_STEPS.map((s) => (
                <button
                  key={s.value}
                  type="button"
                  aria-pressed={snapStep === s.value}
                  onClick={() => setSnapStep(s.value)}
                  className={cn(
                    "rounded-md px-2 py-1 text-[11px] font-extrabold tabular transition-colors",
                    snapStep === s.value
                      ? "bg-pro text-graphite"
                      : "text-graphite/60 hover:bg-smoke hover:text-graphite",
                  )}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          <span className="hidden h-5 w-px bg-line sm:block" />

          {/* Действия рисования / редактирования */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={!canUndo}
              onClick={handleUndo}
              title="Отменить последнее действие (Ctrl+Z)"
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-white px-2.5 text-[12px] font-bold text-graphite/75 transition-colors hover:border-graphite/40 hover:text-graphite disabled:opacity-40"
            >
              <Undo2 size={13} strokeWidth={2.4} />
              <span className="hidden sm:inline">Отменить</span>
            </button>

            {!closed && (
              <button
                type="button"
                disabled={!canCloseNow}
                onClick={closeContour}
                className={cn(
                  "inline-flex h-8 items-center gap-1 rounded-lg px-3 text-[12px] font-extrabold transition-colors disabled:opacity-40",
                  canCloseNow
                    ? "bg-pro text-graphite hover:bg-pro-soft"
                    : "border border-line bg-white text-graphite/60",
                )}
              >
                <Check size={13} strokeWidth={2.8} />
                Замкнуть
              </button>
            )}

            <button
              type="button"
              disabled={points.length === 0}
              onClick={startClear}
              title="Очистить холст и нарисовать заново"
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-white px-2.5 text-[12px] font-bold text-graphite/75 transition-colors hover:border-red-300 hover:bg-red-50 hover:text-red-600 disabled:opacity-40"
            >
              <Trash2 size={13} strokeWidth={2.3} />
              <span className="hidden sm:inline">Очистить</span>
            </button>
          </div>

          <span className="hidden h-5 w-px bg-line lg:block" />

          {/* Управление масштабом */}
          <div className="ml-auto flex items-center gap-1">
            <button
              type="button"
              onClick={() => zoomAt(1 / 1.22, stageSize.w / 2, stageSize.h / 2)}
              aria-label="Уменьшить сетку"
              title="Уменьшить"
              className="grid h-8 w-8 place-items-center rounded-lg border border-line bg-white text-graphite/70 hover:border-graphite/45 hover:text-graphite"
            >
              <Minus size={14} strokeWidth={2.5} />
            </button>
            <button
              type="button"
              onClick={() =>
                setCam(
                  points.length >= 2
                    ? fitCameraToPoints(points, stageSize.w, stageSize.h)
                    : defaultDrawCamera(stageSize.w, stageSize.h),
                )
              }
              aria-label="Показать весь контур"
              title="Вписать контур в экран"
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-white px-2 text-[11px] font-bold text-graphite/70 hover:border-graphite/45 hover:text-graphite"
            >
              <Maximize2 size={12} strokeWidth={2.4} />
              <span className="hidden sm:inline tabular">1 клетка = {grid.lineStep} м</span>
            </button>
            <button
              type="button"
              onClick={() => zoomAt(1.22, stageSize.w / 2, stageSize.h / 2)}
              aria-label="Увеличить сетку"
              title="Увеличить"
              className="grid h-8 w-8 place-items-center rounded-lg border border-line bg-white text-graphite/70 hover:border-graphite/45 hover:text-graphite"
            >
              <Plus size={14} strokeWidth={2.5} />
            </button>
          </div>
        </div>

        {/* БЛОК: Интерактивный холст с метровой сеткой и оверлеем размеров с замками */}
        <div
          ref={stageRef}
          onWheel={handleWheel}
          onContextMenu={(e) => e.preventDefault()}
          className="relative min-h-0 flex-1 overflow-hidden bg-[#fbfbfa] select-none"
        >
          <svg
            width={stageSize.w}
            height={stageSize.h}
            viewBox={`0 0 ${stageSize.w} ${stageSize.h}`}
            className={cn(
              "block h-full w-full touch-none",
              isPanning ? "cursor-grabbing" : closed ? "cursor-grab" : "cursor-crosshair",
            )}
            onPointerDown={handleStagePointerDown}
            onPointerMove={handleStagePointerMove}
            onPointerUp={handleStagePointerUp}
            onPointerCancel={handleStagePointerUp}
            onPointerLeave={() => {
              if (!panRef.current && !dragVertexRef.current) setHoverWorld(null);
            }}
            onDoubleClick={(e) => {
              if (!closed && points.length >= 3) {
                e.preventDefault();
                closeContour();
              }
            }}
          >
            {/* Полуметровая подсетка при выборе шага 0,5 м и крупном масштабе */}
            {grid.showHalf && (
              <g stroke="#f0efea" strokeWidth="0.8">
                {grid.xs.map((x) => {
                  const sx = (x + 0.5 - cam.ox) * cam.scale;
                  return <line key={`hx-${x}`} x1={sx} y1={0} x2={sx} y2={stageSize.h} />;
                })}
                {grid.ys.map((y) => {
                  const sy = (y + 0.5 - cam.oy) * cam.scale;
                  return <line key={`hy-${y}`} x1={0} y1={sy} x2={stageSize.w} y2={sy} />;
                })}
              </g>
            )}

            {/* Основная метровая сетка (шаг 1 м) */}
            <g>
              {grid.xs.map((x) => {
                const sx = (x - cam.ox) * cam.scale;
                const major = x % 5 === 0;
                return (
                  <line
                    key={`gx-${x}`}
                    x1={sx}
                    y1={0}
                    x2={sx}
                    y2={stageSize.h}
                    stroke={major ? "#d6d5cf" : "#e7e6e1"}
                    strokeWidth={major ? 1.2 : 0.9}
                  />
                );
              })}
              {grid.ys.map((y) => {
                const sy = (y - cam.oy) * cam.scale;
                const major = y % 5 === 0;
                return (
                  <line
                    key={`gy-${y}`}
                    x1={0}
                    y1={sy}
                    x2={stageSize.w}
                    y2={sy}
                    stroke={major ? "#d6d5cf" : "#e7e6e1"}
                    strokeWidth={major ? 1.2 : 0.9}
                  />
                );
              })}
            </g>

            {/* Линейки с подписями метров сверху и слева */}
            <g className="pointer-events-none">
              <rect x={0} y={0} width={stageSize.w} height={22} fill="rgba(244,244,242,0.9)" />
              <rect x={0} y={0} width={30} height={stageSize.h} fill="rgba(244,244,242,0.9)" />
              <line x1={0} y1={22} x2={stageSize.w} y2={22} stroke="#e5e4e0" strokeWidth="1" />
              <line x1={30} y1={0} x2={30} y2={stageSize.h} stroke="#e5e4e0" strokeWidth="1" />
              {grid.xs.map((x) => {
                if (x % grid.labelStep !== 0) return null;
                const sx = (x - cam.ox) * cam.scale;
                if (sx < 34 || sx > stageSize.w - 14) return null;
                return (
                  <text key={`lx-${x}`} x={sx} y={14} textAnchor="middle" fontSize="10" fontWeight="700" fill="#7c807e">
                    {x} м
                  </text>
                );
              })}
              {grid.ys.map((y) => {
                if (y % grid.labelStep !== 0) return null;
                const sy = (y - cam.oy) * cam.scale;
                if (sy < 30 || sy > stageSize.h - 10) return null;
                return (
                  <text key={`ly-${y}`} x={15} y={sy + 3.5} textAnchor="middle" fontSize="10" fontWeight="700" fill="#7c807e">
                    {y}
                  </text>
                );
              })}
              <text x={15} y={14} textAnchor="middle" fontSize="9.5" fontWeight="800" fill="#20282b">
                м
              </text>
            </g>

            {/* Вспомогательные ортогональные направляющие к первой точке при рисовании */}
            {alignGuides.map((g, i) => (
              <line
                key={`ag-${i}`}
                x1={g.x1}
                y1={g.y1}
                x2={g.x2}
                y2={g.y2}
                stroke="#ffcb05"
                strokeWidth="1.2"
                strokeDasharray="4 4"
                opacity="0.9"
              />
            ))}

            {/* Замкнутый контур */}
            {closed && points.length >= 3 && (
              <>
                <polygon
                  points={points
                    .map((p) => {
                      const s = worldToScreen(p);
                      return `${s.x.toFixed(1)},${s.y.toFixed(1)}`;
                    })
                    .join(" ")}
                  fill="rgba(255, 203, 5, 0.16)"
                />

                {/* Тонкие выносные линии от середины стены к плашке размера */}
                {edgeBadges.map((b) => (
                  <line
                    key={`ldr-${b.idx}`}
                    x1={b.ax}
                    y1={b.ay}
                    x2={b.x}
                    y2={b.y}
                    stroke={lockedEdges[b.idx] ? "#d97706" : "#b8bab5"}
                    strokeWidth="1"
                    strokeDasharray="2 2"
                  />
                ))}

                {/* Стены контура с подсветкой выбранной, зафиксированных и пересчитанных */}
                {points.map((a, i) => {
                  const b = points[(i + 1) % points.length];
                  const sa = worldToScreen(a);
                  const sb = worldToScreen(b);
                  const isEditing = editingEdge === i;
                  const isLocked = Boolean(lockedEdges[i]);
                  const isChanged = changedEdges.includes(i);
                  const stroke = isEditing
                    ? "#ffcb05"
                    : isChanged
                      ? "#eab308"
                      : isLocked
                        ? "#b45309"
                        : "#20282b";
                  return (
                    <g key={`edge-${i}`}>
                      {(isEditing || isChanged) && (
                        <line
                          x1={sa.x}
                          y1={sa.y}
                          x2={sb.x}
                          y2={sb.y}
                          stroke="rgba(255, 203, 5, 0.45)"
                          strokeWidth="10"
                          strokeLinecap="round"
                        />
                      )}
                      <line
                        x1={sa.x}
                        y1={sa.y}
                        x2={sb.x}
                        y2={sb.y}
                        stroke={stroke}
                        strokeWidth={isEditing || isLocked ? 4 : 3.2}
                        strokeLinecap="round"
                      />
                    </g>
                  );
                })}

                {/* Перетаскиваемые вершины контура */}
                {points.map((p, i) => {
                  const s = worldToScreen(p);
                  const n = points.length;
                  const vertexLocked = Boolean(lockedEdges[i] || lockedEdges[(i - 1 + n) % n]) || orthogonalOnly;
                  return (
                    <circle
                      key={`v-${i}`}
                      cx={s.x}
                      cy={s.y}
                      r={6.5}
                      fill={vertexLocked ? "#b45309" : "#20282b"}
                      stroke="#ffffff"
                      strokeWidth={2.2}
                      className={vertexLocked ? "cursor-not-allowed" : "cursor-move hover:fill-[#ffcb05]"}
                      onPointerDown={(e) => handleVertexPointerDown(i, e)}
                    >
                      <title>
                        {orthogonalOnly
                          ? "В режиме 90° углы не перетаскиваются — измените длину нажатием на размер"
                          : vertexLocked
                            ? "Угол рядом с зафиксированной стеной"
                            : "Потяните, чтобы сдвинуть угол по сетке"}
                      </title>
                    </circle>
                  );
                })}
              </>
            )}

            {/* Незамкнутая ломаная в процессе рисования */}
            {!closed && points.length > 0 && (
              <>
                {points.length >= 2 &&
                  points.slice(0, -1).map((a, i) => {
                    const b = points[i + 1];
                    const sa = worldToScreen(a);
                    const sb = worldToScreen(b);
                    const len = edgeLength(a, b);
                    const mx = (sa.x + sb.x) / 2;
                    const my = (sa.y + sb.y) / 2;
                    return (
                      <g key={`seg-${i}`}>
                        <line
                          x1={sa.x}
                          y1={sa.y}
                          x2={sb.x}
                          y2={sb.y}
                          stroke="#20282b"
                          strokeWidth="3.2"
                          strokeLinecap="round"
                        />
                        <rect
                          x={mx - 26}
                          y={my - 11}
                          width={52}
                          height={20}
                          rx={6}
                          fill="#ffffff"
                          stroke="#d6d5d1"
                          strokeWidth="1"
                        />
                        <text x={mx} y={my + 3} textAnchor="middle" fontSize="11" fontWeight="800" fill="#20282b">
                          {fmtMeters(len)} м
                        </text>
                      </g>
                    );
                  })}

                {/* Предпросмотр текущей строящейся стены («резиновая нить») */}
                {lastPt && activePreviewPoint && previewLen > 0.01 && (() => {
                  const sa = worldToScreen(lastPt);
                  const sb = worldToScreen(activePreviewPoint);
                  const mx = (sa.x + sb.x) / 2;
                  const my = (sa.y + sb.y) / 2;
                  const tagText = previewCrosses
                    ? "Пересечение"
                    : `${fmtMeters(previewLen)} м${previewIs90 ? " · 90°" : ""}`;
                  const tagW = previewCrosses ? 90 : previewIs90 ? 82 : 56;
                  return (
                    <g className="pointer-events-none">
                      <line
                        x1={sa.x}
                        y1={sa.y}
                        x2={sb.x}
                        y2={sb.y}
                        stroke={previewCrosses ? "#dc2626" : hoveringCloseTarget ? "#16a34a" : "#20282b"}
                        strokeWidth="2.6"
                        strokeDasharray="7 5"
                        strokeLinecap="round"
                      />
                      <rect
                        x={mx - tagW / 2}
                        y={my - 12}
                        width={tagW}
                        height={22}
                        rx={7}
                        fill={previewCrosses ? "#dc2626" : "#20282b"}
                      />
                      <text
                        x={mx}
                        y={my + 3}
                        textAnchor="middle"
                        fontSize="11"
                        fontWeight="800"
                        fill={previewCrosses ? "#ffffff" : "#ffcb05"}
                      >
                        {tagText}
                      </text>
                    </g>
                  );
                })()}

                {/* Поставленные точки (первая точка подсвечена для замыкания) */}
                {points.map((p, i) => {
                  const s = worldToScreen(p);
                  const isFirst = i === 0;
                  const canSnapClose = isFirst && points.length >= 3;
                  return (
                    <g key={`dp-${i}`} className="pointer-events-none">
                      {canSnapClose && (
                        <circle
                          cx={s.x}
                          cy={s.y}
                          r={hoveringCloseTarget ? 16 : 12}
                          fill={hoveringCloseTarget ? "rgba(255, 203, 5, 0.42)" : "rgba(255, 203, 5, 0.22)"}
                          stroke="#ffcb05"
                          strokeWidth="2"
                        />
                      )}
                      <circle
                        cx={s.x}
                        cy={s.y}
                        r={isFirst ? 6.5 : 5}
                        fill={isFirst ? "#ffcb05" : "#20282b"}
                        stroke={isFirst ? "#20282b" : "#ffffff"}
                        strokeWidth={2}
                      />
                      {canSnapClose && hoveringCloseTarget && (
                        <g transform={`translate(${s.x}, ${s.y - 28})`}>
                          <rect x={-64} y={-11} width={128} height={22} rx={7} fill="#20282b" />
                          <text x={0} y={3.5} textAnchor="middle" fontSize="10.5" fontWeight="800" fill="#ffcb05">
                            Замкнуть контур
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}
              </>
            )}

            {/* Прицел примагниченной точки под курсором */}
            {!closed && activePreviewPoint && !hoveringCloseTarget && (() => {
              const s = worldToScreen(activePreviewPoint);
              return (
                <g className="pointer-events-none">
                  <circle
                    cx={s.x}
                    cy={s.y}
                    r={snapEnabled ? 9 : 6}
                    fill={previewCrosses ? "rgba(220,38,38,0.18)" : "rgba(255,203,5,0.28)"}
                    stroke={previewCrosses ? "#dc2626" : "#ffcb05"}
                    strokeWidth="1.8"
                  />
                  <circle cx={s.x} cy={s.y} r={3} fill={previewCrosses ? "#dc2626" : "#20282b"} />
                </g>
              );
            })()}
          </svg>

          {/* HTML-оверлей: кликабельные плашки размеров + значки замка возле каждой стены */}
          {closed && points.length >= 3 && (
            <div className="pointer-events-none absolute inset-0 overflow-hidden">
              {edgeBadges.map((b) => {
                const isLocked = Boolean(lockedEdges[b.idx]);
                const isEditing = editingEdge === b.idx;
                const isChanged = changedEdges.includes(b.idx);
                const isPulsing = pulsingLock === b.idx;

                return (
                  <div
                    key={`badge-${b.idx}`}
                    style={{
                      left: `${b.x}px`,
                      top: `${b.y}px`,
                      transform: "translate(-50%, -50%)",
                    }}
                    className={cn(
                      "pointer-events-auto absolute flex items-center rounded-lg border shadow-[0_2px_10px_rgba(20,25,27,0.12)] transition-all",
                      isEditing
                        ? "z-30 border-graphite bg-white ring-2 ring-pro"
                        : isChanged
                          ? "z-20 border-amber-500 bg-[#fff8d6] ring-2 ring-pro/70"
                          : isLocked
                            ? "z-10 border-amber-600/60 bg-amber-50"
                            : "z-10 border-line bg-white hover:border-graphite/60",
                      isPulsing && "scale-110 ring-2 ring-amber-500",
                    )}
                    data-testid={`room-edge-badge-${b.idx}`}
                  >
                    {isEditing ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          commitEdgeEdit();
                        }}
                        className="flex items-center gap-0.5 px-1 py-0.5"
                      >
                        <input
                          ref={editInputRef}
                          value={editText}
                          onChange={(e) => setEditText(e.target.value)}
                          inputMode="decimal"
                          aria-label={`Длина стены ${b.idx + 1}, м`}
                          className="no-spin w-[58px] rounded bg-smoke px-1.5 py-0.5 text-right text-[12px] font-extrabold text-graphite tabular outline-none"
                        />
                        <span className="pr-0.5 text-[10.5px] font-bold text-graphite/50">м</span>
                        <button
                          type="submit"
                          aria-label="Применить размер"
                          title="Применить (Enter)"
                          className="grid h-6 w-6 place-items-center rounded bg-graphite text-pro hover:bg-graphite/90"
                        >
                          <CornerDownLeft size={11} strokeWidth={2.8} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingEdge(null)}
                          aria-label="Отменить ввод"
                          title="Отмена (Esc)"
                          className="grid h-6 w-5 place-items-center rounded text-graphite/50 hover:bg-smoke hover:text-graphite"
                        >
                          <X size={11} strokeWidth={2.5} />
                        </button>
                      </form>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={(e) => startEditEdge(b.idx, e)}
                          title={
                            isLocked
                              ? `Стена ${b.idx + 1} зафиксирована замком`
                              : `Нажмите, чтобы изменить длину стены ${b.idx + 1}`
                          }
                          className={cn(
                            "flex items-center gap-1 rounded-l-lg px-2 py-1 text-[11.5px] font-extrabold tabular leading-none transition-colors",
                            isLocked
                              ? "cursor-pointer text-amber-900"
                              : "cursor-pointer text-graphite hover:bg-smoke/80",
                          )}
                        >
                          <span>{fmtMeters(b.len)} м</span>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => toggleLock(b.idx, e)}
                          aria-pressed={isLocked}
                          aria-label={
                            isLocked
                              ? `Разблокировать размер стены ${b.idx + 1}`
                              : `Зафиксировать размер стены ${b.idx + 1}`
                          }
                          title={isLocked ? "Снять замок с размера" : "Зафиксировать размер замком"}
                          data-testid={`room-edge-lock-${b.idx}`}
                          className={cn(
                            "grid h-[24px] w-[24px] shrink-0 place-items-center rounded-r-[7px] border-l transition-colors",
                            isLocked
                              ? "border-amber-600/30 bg-graphite text-pro hover:bg-graphite/90"
                              : "border-line/80 text-graphite/40 hover:bg-smoke hover:text-graphite",
                          )}
                        >
                          {isLocked ? (
                            <Lock size={11} strokeWidth={2.6} />
                          ) : (
                            <Unlock size={11} strokeWidth={2.3} />
                          )}
                        </button>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Подсказка на пустом холсте */}
          {!closed && points.length === 0 && (
            <div className="pointer-events-none absolute inset-x-4 bottom-4 flex justify-center">
              <div className="rounded-xl border border-graphite/10 bg-graphite/90 px-4 py-2 text-center text-[12px] font-bold text-white shadow-lg backdrop-blur-sm">
                Кликайте по узлам сетки (<span className="text-pro">шаг 1 м</span>), чтобы построить стены помещения
                <span className="hidden text-white/55 sm:inline"> · Колёсико — масштаб, Shift+мышь — сдвиг</span>
              </div>
            </div>
          )}

          {/* Уведомление об изменениях / ошибках замков */}
          {toast && (
            <div className="pointer-events-none absolute inset-x-4 bottom-3 z-40 flex justify-center">
              <div
                role="status"
                className={cn(
                  "pointer-events-auto flex max-w-[680px] items-center gap-2 rounded-xl border px-3.5 py-2 text-[12px] font-bold shadow-lg",
                  toast.kind === "error"
                    ? "border-red-300 bg-red-600 text-white"
                    : toast.kind === "ok"
                      ? "border-graphite bg-graphite text-white"
                      : "border-line bg-white text-graphite",
                )}
              >
                {toast.kind === "error" ? (
                  <AlertCircle size={15} strokeWidth={2.5} className="shrink-0" />
                ) : (
                  <CheckCircle2
                    size={15}
                    strokeWidth={2.5}
                    className={cn("shrink-0", toast.kind === "ok" ? "text-pro" : "text-graphite/55")}
                  />
                )}
                <span>{toast.text}</span>
              </div>
            </div>
          )}
        </div>

        {/* БЛОК: Нижняя панель итогов и кнопок */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-smoke px-4 py-3 sm:px-5">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] font-semibold text-graphite/65 tabular">
            {metrics ? (
              <>
                <span>
                  Площадь: <b className="text-graphite">{fmt1(metrics.area)} м²</b>
                </span>
                <span>
                  Периметр: <b className="text-graphite">{fmt1(metrics.perimeter)} м</b>
                </span>
                <span className="hidden sm:inline">
                  Габариты: <b className="text-graphite">{fmtMeters(metrics.width)} × {fmtMeters(metrics.height)} м</b>
                </span>
                <span>
                  Стен: <b className="text-graphite">{metrics.walls}</b>
                  {metrics.lockedCount > 0 && (
                    <span className="ml-1.5 inline-flex items-center gap-0.5 font-bold text-amber-700">
                      (<Lock size={10} strokeWidth={2.6} /> {metrics.lockedCount})
                    </span>
                  )}
                </span>
              </>
            ) : (
              <span>
                Поставлено углов: <b className="text-graphite">{points.length}</b>
                {points.length >= 3 && " · нажмите на жёлтую первую точку, чтобы замкнуть"}
              </span>
            )}
          </div>

          <div className="ml-auto flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-10 items-center rounded-xl border border-line bg-white px-4 text-[12.5px] font-bold text-graphite/75 transition-colors hover:border-graphite/45 hover:text-graphite"
            >
              Отмена
            </button>
            <button
              type="button"
              disabled={!closed || !metrics?.valid}
              onClick={handleApply}
              data-testid="room-builder-apply"
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-pro px-5 text-[13px] font-extrabold text-graphite transition-colors hover:bg-pro-soft disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Check size={15} strokeWidth={2.8} />
              {applyLabel ?? "Применить к расчёту"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
