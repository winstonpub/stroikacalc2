import assert from "node:assert/strict";
import test from "node:test";
import { buildGrilyatoPlan, DEFAULT_GRILYATO_PLAN_OPTIONS } from "../src/data/grilyato";
import { buildCeilingRibPositions, buildScene } from "../src/components/Grilyato3D";
import { orderLatticeSideFaces } from "../src/utils/grilyatoOcclusion";

const input = { length: 2.4, width: 2.4, cellMm: 75, colorId: "white", hangerLen: 500, sparePct: 0 };
const options = { ...DEFAULT_GRILYATO_PLAN_OPTIONS, alignment: "center" as const };

// Independent z-buffer oracle: the last painted rail surface at each pixel must
// be the nearest one, not the one whose full-length midpoint happened to be nearer.
function checkRailDepth(scene: ReturnType<typeof buildScene>) {
  const width = 180, height = 120;
  const nearest = new Float64Array(width * height).fill(Infinity);
  const paintedDepth = new Float64Array(width * height).fill(Infinity);
  const nearestColor = Array<string>(width * height).fill("");
  const paintedColor = Array<string>(width * height).fill("");
  let sideFaces = 0;
  for (const item of scene.items) {
    // The room-edge rim is not a lattice rail. It has its own wall/BSP ordering.
    const faces = item.kind === "path" && item.tag === "barSide" ? item.subs
      : item.kind === "poly" && item.tag === "barBottom" ? [item.cam] : [];
    if (!faces.length || item.kind === "line") continue;
    if (item.tag === "barSide") sideFaces += faces.length;
    for (const face of faces) {
      const pts = face.map(([x, y, z]) => ({ x: (scene.cx + scene.K * x / z) / 900 * width, y: (scene.cy - scene.K * y / z) / 600 * height, z }));
      for (let i = 1; i + 1 < pts.length; i++) {
        const [a, b, c] = [pts[0], pts[i], pts[i + 1]];
        const d = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
        if (Math.abs(d) < 1e-9) continue;
        const x0 = Math.max(0, Math.floor(Math.min(a.x, b.x, c.x)));
        const x1 = Math.min(width - 1, Math.ceil(Math.max(a.x, b.x, c.x)));
        const y0 = Math.max(0, Math.floor(Math.min(a.y, b.y, c.y)));
        const y1 = Math.min(height - 1, Math.ceil(Math.max(a.y, b.y, c.y)));
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
          const u = ((b.y - c.y) * (x + 0.5 - c.x) + (c.x - b.x) * (y + 0.5 - c.y)) / d;
          const v = ((c.y - a.y) * (x + 0.5 - c.x) + (a.x - c.x) * (y + 0.5 - c.y)) / d;
          const w = 1 - u - v;
          if (Math.min(u, v, w) < -1e-8) continue;
          const depth = 1 / (u / a.z + v / b.z + w / c.z);
          const pixel = y * width + x;
          paintedDepth[pixel] = depth;
          paintedColor[pixel] = item.fill;
          if (depth < nearest[pixel] - 1e-8) {
            nearest[pixel] = depth;
            nearestColor[pixel] = item.fill;
          }
        }
      }
    }
  }
  assert.ok(sideFaces > 0, "the renderer must retain the vertical faces, not flatten the lattice");
  let errors = 0;
  let covered = 0;
  for (let i = 0; i < nearest.length; i++) {
    if (!nearestColor[i]) continue;
    covered++;
    if (paintedDepth[i] > nearest[i] + 1e-5 && paintedColor[i] !== nearestColor[i]) errors++;
  }
  assert.ok(covered > 100);
  return errors;
}

test("perpendicular faces are split at their intersection instead of sorted by midpoint", () => {
  const ordered = orderLatticeSideFaces([
    { fill: "x", pts: [[1, 2.96, 0], [1, 2.96, 2], [1, 3, 2], [1, 3, 0]] },
    { fill: "z", pts: [[0, 2.96, 1], [2, 2.96, 1], [2, 3, 1], [0, 3, 1]] },
  ], 0, 0);
  assert.deepEqual(ordered.map(f => f.fill), ["z", "x", "z"]);
  assert.equal(ordered[0].pts[0][0], 1, "far half is painted first");
  assert.equal(ordered[2].pts[1][0], 1, "near half is painted last");
});

test("75 mm rail colours match true depth at crossings in all camera modes", () => {
  for (const [length, width] of [[2.4, 2.4], [6, 4.8]]) {
    const room = { ...input, length, width, colorId: "metal" };
    const plan = buildGrilyatoPlan(room, options);
    for (const mode of ["corner", "center", "outside"] as const) {
      for (const yaw of [-35, 0, 35]) {
        for (const pitch of [0.1, 0.65]) {
          const scene = buildScene(room, plan, yaw, pitch, mode, "1x", { wheelZoom: 1.9 });
          assert.equal(checkRailDepth(scene), 0, `${length}x${width}, ${mode}, yaw=${yaw}, pitch=${pitch}`);
        }
      }
    }
  }
});

test("the 75 mm grid keeps exactly 8 cells (7 internal ribs) in each 600 mm module", () => {
  const plan = buildGrilyatoPlan(input, options);
  for (const axis of [plan.axisX, plan.axisY]) {
    const positions = buildCeilingRibPositions(axis, 75);
    assert.equal(positions.length, 33);
    for (let i = 1; i < positions.length; i++) assert.equal(positions[i] - positions[i - 1], 75);
  }
});

test("near 75 mm bars are drawn as 3D rails, without redundant bright centerlines", () => {
  const plan = buildGrilyatoPlan(input, options);
  const scene = buildScene(input, plan, 0, 0.65, "center", "1x", { wheelZoom: 1.9 });
  const bottoms = scene.items.filter((item) => item.kind === "poly" && item.tag === "barBottom");
  const centerlines = scene.items.filter((item) => item.kind === "line" && item.tag === "barBottom");
  assert.ok(bottoms.length > 0, "all profiles still have opaque bottom faces");
  assert.equal(centerlines.length, 0, "the redundant strokes no longer double the 75 mm lattice at close range");
});

test("far 75 mm bars and the other cell sizes remain legible", () => {
  const large = { ...input, length: 30, width: 20 };
  const far = buildScene(large, buildGrilyatoPlan(large, options), 0, 0, "outside");
  assert.ok(far.items.some((item) => item.kind === "line" && item.tag === "barBottom"), "far rails still receive a legibility stroke");

  for (const cellMm of [50, 100]) {
    const other = { ...input, cellMm };
    const scene = buildScene(other, buildGrilyatoPlan(other, options), 0, 0.65, "center", "1x", { wheelZoom: 1.9 });
    assert.ok(scene.items.some((item) => item.kind === "line" && item.tag === "barBottom"), `${cellMm} mm behavior is unchanged`);
  }
});