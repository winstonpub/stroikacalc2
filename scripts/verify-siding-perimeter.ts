import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_WALL_HEIGHT_M,
  clampWallHeight,
  heightsForPoints,
  isValidSidingPerimeter,
  orientSidingPerimeterClockwise,
  sanitizeSidingPerimeter,
  sidingCornerTrim,
  sidingWallEdges,
  sidingWallGable,
  sidingWallGeometry,
  sidingWallHPlacement,
  sidingWallInput,
  sidingWallLengths,
} from "../src/data/sidingPerimeter";
import { calcSidingPerimeter } from "../src/data/sidingPerimeterCalc";
import { computeWallFocusYaw } from "../src/components/SidingPerimeter3D";
import { outwardEdgeNormal } from "../src/data/roomPolygon";
import { DEFAULT_SIDING } from "../src/data/siding";
import { SNAPSHOT_PRICES } from "../src/data/prices";
import { type RoomPoint } from "../src/data/roomPolygon";

const signedAreaOf = (points: readonly RoomPoint[]) =>
  points.reduce((sum, a, i) => { const b = points[(i + 1) % points.length]; return sum + (a.x * b.y - b.x * a.y); }, 0) / 2;

const rectangle: RoomPoint[] = [
  { x: 0, y: 0 },
  { x: 6, y: 0 },
  { x: 6, y: 3 },
  { x: 0, y: 3 },
];
const lShape: RoomPoint[] = [
  { x: 0, y: 0 },
  { x: 6, y: 0 },
  { x: 6, y: 3 },
  { x: 3, y: 3 },
  { x: 3, y: 6 },
  { x: 0, y: 6 },
];

test("orthogonal perimeter validates and reports each wall length", () => {
  assert.equal(isValidSidingPerimeter(rectangle), true);
  assert.equal(isValidSidingPerimeter(lShape), true);
  assert.deepEqual(sidingWallLengths(rectangle), [6, 3, 6, 3]);
  assert.deepEqual(sidingWallLengths(lShape), [6, 3, 3, 3, 3, 6]);
  assert.deepEqual(sidingWallLengths([]), []);
});

test("diagonal, open and self-intersecting outlines are rejected", () => {
  assert.equal(isValidSidingPerimeter([{ x: 0, y: 0 }, { x: 5, y: 3 }, { x: 5, y: 6 }, { x: 0, y: 6 }]), false);
  assert.equal(isValidSidingPerimeter([{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 3, y: 3 }]), false);
  assert.equal(isValidSidingPerimeter([
    { x: 0, y: 0 }, { x: 4, y: 4 }, { x: 4, y: 0 }, { x: 0, y: 4 },
  ]), false);
});

test("every wall keeps its own height; new walls default to 3 m", () => {
  assert.equal(DEFAULT_WALL_HEIGHT_M, 3);
  const perimeter = sanitizeSidingPerimeter({
    points: rectangle,
    heights: [3, 4.2, 2.7],
    selected: 1,
    active: true,
  });
  assert.ok(perimeter);
  assert.equal(perimeter!.heights.length, 4);
  assert.deepEqual(perimeter!.heights, [3, 4.2, 2.7, 3]);
  assert.equal(perimeter!.selected, 1);
  assert.deepEqual(perimeter!.included, [true, true, true, true]);
  assert.equal(perimeter!.active, true);
  assert.equal(perimeter!.points.length, 4);
  assert.deepEqual(heightsForPoints(rectangle, perimeter), [3, 4.2, 2.7, 3]);
  assert.deepEqual(heightsForPoints([...rectangle, { x: 2, y: 4 }], perimeter), [3, 4.2, 2.7, 3, 3]);
  assert.deepEqual(heightsForPoints(rectangle, null), [3, 3, 3, 3]);
});

test("heights are clamped to safe values and bad perimeters are discarded", () => {
  assert.equal(clampWallHeight(0), 0.5);
  assert.equal(clampWallHeight(4.26), 4.26);
  assert.equal(clampWallHeight(999), 100);
  assert.equal(clampWallHeight("4,5"), 4.5);
  assert.equal(clampWallHeight("abc"), 3);
  assert.equal(sanitizeSidingPerimeter(null), null);
  assert.equal(sanitizeSidingPerimeter({ points: [{ x: 0, y: 0 }] }), null);
  assert.equal(sanitizeSidingPerimeter({ points: [{ x: 0, y: 0 }, { x: 2, y: 1 }, { x: 2, y: 3 }, { x: 0, y: 3 }] }), null);
  assert.equal(sanitizeSidingPerimeter({ points: rectangle, selected: 99 }).selected, 3);
  assert.equal(sanitizeSidingPerimeter({ points: rectangle, active: false }).active, false);
  assert.deepEqual(sanitizeSidingPerimeter({ points: rectangle, included: [false] }).included, [false, true, true, true]);
});

test("walls are always numbered clockwise and per-wall data follows the renumbering", () => {
  /* Прямоугольник, начерченный против часовой стрелки: вниз, вправо, вверх, влево. */
  const counterClockwise: RoomPoint[] = [{ x: 0, y: 0 }, { x: 0, y: 3 }, { x: 6, y: 3 }, { x: 6, y: 0 }];
  const perimeter = sanitizeSidingPerimeter({
    points: counterClockwise,
    heights: [10, 11, 12, 13],
    included: [false, true, true, true],
    selected: 0,
  })!;
  assert.deepEqual(perimeter.points, [{ x: 6, y: 0 }, { x: 6, y: 3 }, { x: 0, y: 3 }, { x: 0, y: 0 }]);
  assert.deepEqual(sidingWallLengths(perimeter.points), [3, 6, 3, 6]);
  assert.deepEqual(perimeter.heights, [12, 11, 10, 13], "each height stays on its own physical wall");
  assert.deepEqual(perimeter.included, [true, true, false, true], "the excluded wall keeps its position");
  assert.equal(perimeter.selected, 2, "the selected wall stays selected");
  assert.equal(signedAreaOf(perimeter.points) > 0, true);

  /* Уже «правильный» контур остаётся как есть, а повторная нормализация ничего не меняет. */
  const clockwise = sanitizeSidingPerimeter({ points: lShape, heights: [1, 2, 3, 4, 5, 6] })!;
  assert.deepEqual(clockwise.points, lShape);
  assert.deepEqual(clockwise.heights, [1, 2, 3, 4, 5, 6]);
  assert.equal(orientSidingPerimeterClockwise(perimeter), perimeter);

  const reversedL = sanitizeSidingPerimeter({ points: [...lShape].reverse(), heights: [6, 5, 4, 3, 2, 1] })!;
  assert.deepEqual(reversedL.points, lShape.map((point) => ({ x: point.x, y: point.y })));
  assert.deepEqual(reversedL.heights, [2, 3, 4, 5, 6, 1], "wall j takes the height of old wall (n - 2 - j) mod n");
  assert.equal(sidingCornerTrim(reversedL.points, 3), "inner");
});

test("convex and concave corners work in either winding order", () => {
  const normal = sanitizeSidingPerimeter({ points: lShape, heights: [3, 3, 3, 3, 3, 3] })!;
  assert.equal(sidingCornerTrim(lShape, 3), "inner");
  assert.equal(sidingCornerTrim([...lShape].reverse(), 2), "inner");
  assert.equal(sidingCornerTrim(lShape, 0), "outer");
  assert.deepEqual(sidingWallEdges(normal, 2), { leftEdge: "inner", rightEdge: "outer" });
  const excluded = { ...normal, included: [true, true, true, false, true, true] };
  assert.deepEqual(sidingWallEdges(excluded, 2), { leftEdge: "j", rightEdge: "outer" });
  assert.deepEqual(sidingWallEdges(excluded, 4), { leftEdge: "outer", rightEdge: "j" });
});

test("each wall retains its own openings and the saved input is clamped to its dimensions", () => {
  const opening = { id: "w-1", kind: "window" as const, trim: "j" as const, width: 1.2, height: 1.4, x: 5, y: 2 };
  const perimeter = sanitizeSidingPerimeter({
    points: rectangle, selected: 0,
    wallInputs: [
      { ...DEFAULT_SIDING, openings: [opening] },
      { ...DEFAULT_SIDING, openings: [] },
    ],
  })!;
  assert.equal(sidingWallInput(perimeter, 0, DEFAULT_SIDING).openings.length, 1);
  assert.equal(sidingWallInput(perimeter, 1, DEFAULT_SIDING).openings.length, 0);
  assert.equal(sidingWallInput(perimeter, 0, DEFAULT_SIDING).openings[0].y, 1.6);
  assert.equal(sidingWallInput(perimeter, 1, DEFAULT_SIDING).facadeLength, 3);
});

test("totals include every active wall, count shared corners once and use the taller height", () => {
  const rectanglePerimeter = sanitizeSidingPerimeter({ points: rectangle, heights: [3, 3, 3, 3] })!;
  const rectangleTotal = calcSidingPerimeter(rectanglePerimeter, { ...DEFAULT_SIDING, openings: [] }, "left", SNAPSHOT_PRICES);
  assert.equal(rectangleTotal.includedCount, 4);
  assert.equal(rectangleTotal.netArea, 54);
  assert.equal(rectangleTotal.table.find((row) => row.key === "outer")?.qty, 4);
  assert.equal(rectangleTotal.table.find((row) => row.key === "inner"), undefined);

  const lPerimeter = sanitizeSidingPerimeter({ points: lShape, heights: [3, 4.2, 2.5, 6.2, 3, 3] })!;
  const all = calcSidingPerimeter(lPerimeter, { ...DEFAULT_SIDING, openings: [] }, "left", SNAPSHOT_PRICES);
  assert.equal(all.includedCount, 6);
  assert.equal(all.table.find((row) => row.key === "inner")?.qty, 3, "one inside corner, with the taller wall's height");
  assert.equal(all.table.find((row) => row.key === "outer")?.qty, 9);

  const withoutWall = { ...lPerimeter, included: [true, true, true, false, true, true] };
  const reduced = calcSidingPerimeter(withoutWall, { ...DEFAULT_SIDING, openings: [] }, "left", SNAPSHOT_PRICES);
  assert.equal(reduced.includedCount, 5);
  assert.equal(reduced.table.find((row) => row.key === "inner"), undefined);
  assert.equal(reduced.table.find((row) => row.key === "j")?.qty, 2, "two exposed ends receive J profiles");
  assert.ok(reduced.netArea < all.netArea);
  const empty = calcSidingPerimeter({ ...lPerimeter, included: lShape.map(() => false) }, DEFAULT_SIDING, "left", SNAPSHOT_PRICES);
  assert.deepEqual(empty, { table: [], netArea: 0, includedCount: 0 });
});

test("each perimeter wall stores its own gable, keeps gable windows, reorders clockwise and enters totals", () => {
  const flatPerimeter = sanitizeSidingPerimeter({ points: rectangle, heights: [3, 3, 3, 3] })!;
  const flatTotal = calcSidingPerimeter(flatPerimeter, { ...DEFAULT_SIDING, openings: [] }, "left", SNAPSHOT_PRICES);

  const gablePerimeter = sanitizeSidingPerimeter({
    points: rectangle,
    heights: [3, 3, 3, 3],
    wallGables: [
      { shape: "gable", height: 2.4, apexOffset: 0.5, breakHeight: 1.4, breakInset: 0.8 },
      { shape: "none", height: 2.4, apexOffset: 0, breakHeight: 1.4, breakInset: 0.8 },
      { shape: "broken", height: 3, apexOffset: 0, breakHeight: 1.8, breakInset: 1 },
      { shape: "none", height: 2.4, apexOffset: 0, breakHeight: 1.4, breakInset: 0.8 },
    ],
    wallInputs: [
      { ...DEFAULT_SIDING, openings: [{ id: "gw", kind: "window", trim: "j", width: 1, height: 1, x: 2.5, y: 3.1 }] },
      { ...DEFAULT_SIDING, openings: [] },
      { ...DEFAULT_SIDING, openings: [] },
      { ...DEFAULT_SIDING, openings: [] },
    ],
  })!;
  assert.equal(sidingWallGable(gablePerimeter, 0).shape, "gable");
  assert.equal(sidingWallGable(gablePerimeter, 1).shape, "none");
  assert.equal(sidingWallGable(gablePerimeter, 2).shape, "broken");
  assert.equal(sidingWallGeometry(gablePerimeter, 0)?.gableArea, 7.2);
  assert.equal(sidingWallGeometry(gablePerimeter, 1), null);
  assert.equal(sidingWallGeometry(gablePerimeter, 2)?.shape, "broken");
  /* Окно внутри фронтона (y = 3.1 м > wallHeight = 3 м) не сбрасывается вниз в прямоугольник стены. */
  assert.ok(sidingWallInput(gablePerimeter, 0, DEFAULT_SIDING).openings[0].y > 3);

  const gableTotal = calcSidingPerimeter(gablePerimeter, { ...DEFAULT_SIDING, openings: [] }, "left", SNAPSHOT_PRICES);
  assert.ok(gableTotal.netArea > flatTotal.netArea + 15, "both gable areas are added to the total");
  assert.ok((gableTotal.table.find((row) => row.key === "j")?.qty ?? 0) > 0, "gable slopes add J profiles");

  /* Разворот контура против часовой стрелки переносит фронтоны на ту же физическую стену. */
  const ccw: RoomPoint[] = [{ x: 0, y: 0 }, { x: 0, y: 3 }, { x: 6, y: 3 }, { x: 6, y: 0 }];
  const oriented = sanitizeSidingPerimeter({
    points: ccw,
    wallGables: [
      { shape: "gable", height: 2, apexOffset: 0, breakHeight: 1, breakInset: 0.5 },
      { shape: "none" },
      { shape: "broken", height: 2.8, apexOffset: 0, breakHeight: 1.5, breakInset: 0.6 },
      { shape: "none" },
    ],
  })!;
  assert.equal(sidingWallGable(oriented, 2).shape, "gable");
  assert.equal(sidingWallGable(oriented, 0).shape, "broken");
});

test("computeWallFocusYaw always faces the selected wall toward the isometric camera", () => {
  for (const poly of [rectangle, lShape]) {
    for (let i = 0; i < poly.length; i++) {
      const yaw = computeWallFocusYaw(poly, i);
      const rad = (yaw * Math.PI) / 180;
      const n = outwardEdgeNormal(poly, i);
      const rx = n.x * Math.cos(rad) - n.y * Math.sin(rad);
      const ry = n.x * Math.sin(rad) + n.y * Math.cos(rad);
      assert.ok(rx + ry > 1.25, `wall ${i + 1} faces camera prominently (got ${(rx + ry).toFixed(2)})`);
    }
  }
  /* Внутренняя стена 3 Г-образного дома выбирает ракурс +65° (yaw = -25°), чтобы крыло стены 4 не перекрывало её. */
  assert.equal(computeWallFocusYaw(lShape, 2), -25);
});

test("every wall keeps its own H-profile placement, defaulting to «Самый выгодный»", () => {
  const perimeter = sanitizeSidingPerimeter({
    points: rectangle,
    wallHPlacements: ["left", "bogus" as unknown as string, undefined, "symmetric"],
  })!;
  assert.equal(sidingWallHPlacement(perimeter, 0), "left");
  assert.equal(sidingWallHPlacement(perimeter, 1), "optimal", "an unknown value falls back to «Самый выгодный»");
  assert.equal(sidingWallHPlacement(perimeter, 2), "optimal", "a missing value falls back to «Самый выгодный»");
  assert.equal(sidingWallHPlacement(perimeter, 3), "symmetric");
  assert.equal(
    sidingWallHPlacement(sanitizeSidingPerimeter({ points: rectangle })!, 0),
    "optimal",
    "walls without stored placements use «Самый выгодный»",
  );

  /* Разворот контура против часовой стрелки переносит раскладку на ту же физическую стену. */
  const ccw: RoomPoint[] = [{ x: 0, y: 0 }, { x: 0, y: 3 }, { x: 6, y: 3 }, { x: 6, y: 0 }];
  const oriented = sanitizeSidingPerimeter({ points: ccw, wallHPlacements: ["left", "right", "symmetric", "center"] })!;
  assert.equal(sidingWallHPlacement(oriented, 2), "left");
  assert.equal(sidingWallHPlacement(oriented, 0), "symmetric");
});

test("per-wall placements change the H-profile count of each wall independently", () => {
  /* Прямоугольник 5×4: у стены 5 м «Симметрично» даёт два стыка, «Слева» — один. */
  const rectangle54: RoomPoint[] = [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 4 }, { x: 0, y: 4 }];
  const mixed = sanitizeSidingPerimeter({
    points: rectangle54,
    heights: [5, 3, 5, 3],
    wallHPlacements: ["symmetric", "left", "left", "left"],
  })!;
  const mixedTotal = calcSidingPerimeter(mixed, { ...DEFAULT_SIDING, openings: [] }, "optimal", SNAPSHOT_PRICES);
  const allLeft = calcSidingPerimeter(
    sanitizeSidingPerimeter({ points: rectangle54, heights: [5, 3, 5, 3] })!,
    { ...DEFAULT_SIDING, openings: [] },
    "left",
    SNAPSHOT_PRICES,
  );
  assert.ok(
    (mixedTotal.table.find((row) => row.key === "h")?.qty ?? 0) > (allLeft.table.find((row) => row.key === "h")?.qty ?? 0),
    "a wall with «Симметрично» needs more H profiles than the same wall with «Слева»",
  );
});

test("saving and loading uses separate page keys and a complete round trip", async () => {
  const store = new Map<string, string>();
  (globalThis as unknown as { window: unknown }).window = {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, String(value)),
      removeItem: (key: string) => void store.delete(key),
    },
  };
  const module = await import("../src/data/sidingPerimeter");
  const perimeter = { points: lShape, heights: [3, 4, 5, 3, 4, 3], included: [true, false, true, true, true, true], selected: 2, active: true };
  module.saveSidingPerimeter("siding", perimeter);
  assert.deepEqual(module.loadSidingPerimeter("siding"), perimeter);
  assert.equal(module.loadSidingPerimeter("test"), null);
  module.saveSidingPerimeter("siding", null);
  assert.equal(module.loadSidingPerimeter("siding"), null);
  delete (globalThis as unknown as { window?: unknown }).window;
});
