import { SIDING_ELEMENTS, type SidingInput, type SidingRow } from "./siding";
import {
  sidingCornerTrim,
  sidingWallGeometry,
  sidingWallHPlacement,
  sidingWallInput,
  type SidingPerimeter,
} from "./sidingPerimeter";
import { calcTestFacade, resolveSeamPositions, type GableGeometry, type HProfilePlacement } from "./testFacade";
import type { PriceMap } from "./prices";

// Reuse unchanged walls while another wall is being edited.
const seamCache=new Map<string,number[]>();
const facadeCache=new Map<string,ReturnType<typeof calcTestFacade>>();
function remember<T>(cache:Map<string,T>,key:string,calculate:()=>T):T {
  const cached=cache.get(key);
  if(cached!==undefined){cache.delete(key);cache.set(key,cached);return cached;}
  const value=calculate();
  cache.set(key,value);
  if(cache.size>128)cache.delete(cache.keys().next().value!);
  return value;
}
function cachedFacade(input:SidingInput,geometry:GableGeometry|null,placement:HProfilePlacement,seams:number[]) {
  return remember(facadeCache,JSON.stringify([input,geometry,placement,seams]),
    ()=>calcTestFacade(input,geometry,placement,seams));
}

/** Та же подборка швов по стоимости, что и у открытой стены в плане фасада. */
export function sidingSeams(
  input: SidingInput,
  geometry: GableGeometry | null,
  placement: HProfilePlacement,
  prices: PriceMap,
): number[] {
  if (placement !== "optimal") return resolveSeamPositions(input, geometry, placement);
  return remember(seamCache,JSON.stringify([input,geometry,placement,prices]),()=>{
  let best: number[] = [];
  let bestCost = Infinity;
  let bestPanels = Infinity;
  for (const variant of ["symmetric", "left", "right"] as const) {
    const seams = resolveSeamPositions(input, geometry, variant);
    const result = cachedFacade(input, geometry, variant, seams);
    let cost = 0;
    let panels = 0;
    for (const row of result.table) {
      if (row.qty <= 0) continue;
      cost += row.qty * (row.art ? prices[row.art]?.price ?? 0 : 0);
      panels += row.qty;
    }
    if (cost < bestCost - 0.001 || (Math.abs(cost - bestCost) <= 0.001 && panels < bestPanels)) {
      best = seams;
      bestCost = cost;
      bestPanels = panels;
    }
  }
  return best;
  });
}

/** Суммирует включённые стены; общий угол покупается один раз на стык двух стен. */
export function calcSidingPerimeter(
  perimeter: SidingPerimeter,
  fallback: SidingInput,
  placement: HProfilePlacement,
  prices: PriceMap,
): { table: SidingRow[]; netArea: number; includedCount: number } {
  const rows = new Map<string, SidingRow>();
  const add = (row: SidingRow, qty: number) => {
    if (qty <= 0) return;
    const key = `${row.key}:${row.art}`;
    const existing = rows.get(key);
    rows.set(key, existing ? { ...existing, qty: existing.qty + qty } : { ...row, qty });
  };
  const inputs = perimeter.points.map((_, index) => sidingWallInput(perimeter, index, fallback));
  const results = inputs.map((input, index) => {
    if (perimeter.included[index] === false) return null;
    const wallGeometry = sidingWallGeometry(perimeter, index);
    /* У каждой стены своя раскладка H-профиля; по умолчанию — «Самый выгодный». */
    const wallPlacement = placement === "optimal" ? sidingWallHPlacement(perimeter, index) : placement;
    return cachedFacade(input, wallGeometry, wallPlacement, sidingSeams(input, wallGeometry, wallPlacement, prices));
  });
  let netArea = 0;
  let includedCount = 0;
  results.forEach((result) => {
    if (!result) return;
    includedCount++;
    netArea += result.netArea;
    result.table.forEach((row) => {
      if (row.key !== "inner" && row.key !== "outer") add(row, row.qty);
    });
  });

  perimeter.points.forEach((_, vertex) => {
    const previous = (vertex - 1 + perimeter.points.length) % perimeter.points.length;
    if (!results[previous] || !results[vertex]) return;
    const trim = sidingCornerTrim(perimeter.points, vertex);
    const key = trim === "inner" ? "inner" : "outer";
    const length = trim === "inner" ? SIDING_ELEMENTS.innerCorner.length : SIDING_ELEMENTS.outerCorner.length;
    const height = Math.max(perimeter.heights[previous], perimeter.heights[vertex]);
    const spare = Math.max(inputs[previous].sparePct, inputs[vertex].sparePct);
    const qty = Math.round(Math.ceil((height * 1000) / length) * (1 + spare / 100));
    const row = results[previous]?.table.find((item) => item.key === key);
    if (row) add(row, qty);
  });

  const order = ["panel", "start", "h", "finish", "jamb", "j", "inner", "outer"];
  return {
    table: [...rows.values()].sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key)),
    netArea: Math.round(netArea * 100) / 100,
    includedCount,
  };
}
