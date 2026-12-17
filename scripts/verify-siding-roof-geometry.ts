import assert from "node:assert/strict";
import test from "node:test";
import { pointInPolygon, polygonArea } from "../src/data/roomPolygon";
import { sanitizeSidingPerimeter, sidingWallGeometry } from "../src/data/sidingPerimeter";
import { buildSidingRoof, sidingWallProfile, profileSpansAt, wallInFrontOfRoof, wallPoint, type Point3D } from "../src/data/sidingRoof3D";

const rectangle = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 10 }, { x: 0, y: 10 }];

test("both shifted gable outlines are present in the roof mesh, even with different offsets", () => {
  const perimeter = sanitizeSidingPerimeter({
    points: rectangle,
    heights: [3, 3, 3.5, 3],
    wallGables: [{ shape: "gable", height: 2, apexOffset: -0.8 }, null, { shape: "gable", height: 1.5, apexOffset: 0.35 }, null],
  })!;
  const gables = rectangle.map((_, i) => sidingWallGeometry(perimeter, i));
  const profiles = gables.map((gable, i) => sidingWallProfile(perimeter.heights[i], gable));
  const roof = buildSidingRoof(rectangle, perimeter.heights, gables, profiles);
  const roofVertices = roof.faces.flatMap(({ points }) => points);
  for (const index of [0, 2]) {
    const gable = gables[index]!;
    const peak = wallPoint(rectangle[index], rectangle[index + 1], gable.apexX / gable.width, gable.totalHeight);
    assert.ok(roofVertices.some(({ x, y, z }) => Math.hypot(x - peak.x, y - peak.y, z - peak.z) < 1e-7), `missing peak of wall ${index + 1}`);
  }
  assert.ok(Math.abs(roof.faces.reduce((sum, face) => sum + polygonArea(face.points), 0) - 40) < 1e-7);
});

test("a gable with its peak at the corner joins neighboring siding at that height", () => {
  const perimeter = sanitizeSidingPerimeter({
    points: rectangle,
    heights: [3, 3, 3, 3],
    wallGables: [{ shape: "gable", height: 2, apexOffset: -2 }],
  })!;
  const gables = rectangle.map((_, i) => sidingWallGeometry(perimeter, i));
  const profiles = gables.map((gable, i) => sidingWallProfile(3, gable));
  const { eaves } = buildSidingRoof(rectangle, perimeter.heights, gables, profiles);
  assert.deepEqual(eaves[0], [{ x: 0, z: 5 }, { x: 1, z: 3 }]);
  assert.deepEqual(eaves[1], [{ x: 0, z: 3 }, { x: 1, z: 5 }]);
  assert.deepEqual(profileSpansAt(eaves[1], 4), [[0.5, 1]], "siding above 3 m reaches the common corner");
  eaves.forEach((edge, i) => assert.equal(edge[0].z, eaves[(i + 1) % eaves.length].at(-1)?.z));
});

test("a U-shaped roof does not fill the courtyard when an apex is shifted", () => {
  const points = [
    { x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 8 }, { x: 6, y: 8 },
    { x: 6, y: 3 }, { x: 2, y: 3 }, { x: 2, y: 8 }, { x: 0, y: 8 },
  ];
  const perimeter = sanitizeSidingPerimeter({ points, wallGables: [{ shape: "gable", height: 2, apexOffset: -1.3 }] })!;
  const gables = points.map((_, i) => sidingWallGeometry(perimeter, i));
  const profiles = gables.map((gable, i) => sidingWallProfile(perimeter.heights[i], gable));
  const { faces } = buildSidingRoof(points, perimeter.heights, gables, profiles);
  for (const { points: [a, b, c] } of faces) {
    assert.equal(pointInPolygon((a.x + b.x + c.x) / 3, (a.y + b.y + c.y) / 3, points), true);
  }
  assert.ok(Math.abs(faces.reduce((sum, face) => sum + polygonArea(face.points), 0) - polygonArea(points)) < 1e-7);
});

test("roof masking follows viewing depth, not SVG paint order or triangle winding", () => {
  const slope: [Point3D, Point3D, Point3D] = [{ x: 0, y: 0, z: 3 }, { x: 4, y: 0, z: 3 }, { x: 0, y: 4, z: 3 }];
  const facade = [{ x: 2, y: 0, z: 0 }, { x: 2, y: 2, z: 0 }, { x: 2, y: 2, z: 5 }, { x: 2, y: 0, z: 5 }];
  const visible = wallInFrontOfRoof(facade, slope);
  assert.equal(visible.length, 4);
  assert.ok(visible.every(({ z }) => z >= 3 - 1.1e-8));
  assert.deepEqual(wallInFrontOfRoof(facade, [slope[0], slope[2], slope[1]]), visible);
  assert.deepEqual(wallInFrontOfRoof(facade.map((p) => ({ ...p, z: p.z - 4 })), slope), []);
});