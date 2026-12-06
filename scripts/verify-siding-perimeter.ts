import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_WALL_HEIGHT_M,
  clampWallHeight,
  heightsForPoints,
  isValidSidingPerimeter,
  sanitizeSidingPerimeter,
  sidingWallLengths,
} from "../src/data/sidingPerimeter";
import { type RoomPoint } from "../src/data/roomPolygon";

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
  const perimeter = { points: lShape, heights: [3, 4, 5, 3, 4, 3], selected: 2, active: true };
  module.saveSidingPerimeter("siding", perimeter);
  assert.deepEqual(module.loadSidingPerimeter("siding"), perimeter);
  assert.equal(module.loadSidingPerimeter("test"), null);
  module.saveSidingPerimeter("siding", null);
  assert.equal(module.loadSidingPerimeter("siding"), null);
  delete (globalThis as unknown as { window?: unknown }).window;
});
