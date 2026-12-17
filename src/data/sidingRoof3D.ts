import { findInteriorCenter, outwardEdgeNormal, triangulatePolygon, type RoomPoint } from "./roomPolygon";
import type { GableGeometry } from "./testFacade";

export interface Point3D extends RoomPoint {
  z: number;
}

export type WallProfile = { x: number; z: number }[];
type RoofKind = "gable" | "mansard" | "hip" | "shed" | "flat" | "half-hip" | "half-mansard" | "multi";

interface RoofFace {
  key: string;
  points: [Point3D, Point3D, Point3D];
  shaded: boolean;
}

const EPS = 1e-8;
const FLAT_TOLERANCE_M = 0.03;

export function wallPoint(a: RoomPoint, b: RoomPoint, fraction: number, z: number): Point3D {
  if (fraction <= 0) return { ...b, z };
  if (fraction >= 1) return { ...a, z };
  return { x: b.x + (a.x - b.x) * fraction, y: b.y + (a.y - b.y) * fraction, z };
}

/** x is the fraction across the facade, from its left corner (b) to its right corner (a). */
export function sidingWallProfile(height: number, geometry: GableGeometry | null): WallProfile {
  if (!geometry) return [{ x: 0, z: height }, { x: 1, z: height }];
  const steps: WallProfile = [];
  for (const point of geometry.profile) {
    const x = Math.max(0, Math.min(1, point.x / geometry.width));
    const previous = steps[steps.length - 1];
    if (previous && Math.abs(previous.x - x) <= EPS) previous.z = Math.max(previous.z, point.y);
    else steps.push({ x, z: point.y });
  }
  return steps;
}

export function profileHeightAt(profile: WallProfile, x: number): number {
  const right = profile.findIndex((point) => point.x >= x);
  if (right < 0) return profile[profile.length - 1].z;
  if (right === 0) return profile[0].z;
  const a = profile[right - 1];
  const b = profile[right];
  return a.z + (b.z - a.z) * ((x - a.x) / (b.x - a.x));
}

export function profileSpansAt(profile: WallProfile, z: number): [number, number][] {
  const spans: [number, number][] = [];
  for (let i = 1; i < profile.length; i++) {
    const a = profile[i - 1];
    const b = profile[i];
    if (a.z < z && b.z < z) continue;
    let left = a.x;
    let right = b.x;
    if (a.z < z) left += ((z - a.z) / (b.z - a.z)) * (b.x - a.x);
    else if (b.z < z) right = a.x + ((z - a.z) / (b.z - a.z)) * (b.x - a.x);
    if (right - left <= EPS) continue;
    const previous = spans[spans.length - 1];
    if (previous && left - previous[1] <= EPS) previous[1] = right;
    else spans.push([left, right]);
  }
  return spans;
}

export function triangleNormal([a, b, c]: RoofFace["points"]): Point3D {
  const u = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
  const v = { x: c.x - a.x, y: c.y - a.y, z: c.z - a.z };
  return { x: u.y * v.z - u.z * v.y, y: u.z * v.x - u.x * v.z, z: u.x * v.y - u.y * v.x };
}

export function buildSidingRoof(
  footprint: readonly RoomPoint[],
  heights: readonly number[],
  geometries: readonly (GableGeometry | null)[],
  profiles: readonly WallProfile[],
): { kind: RoofKind; faces: RoofFace[]; eaves: WallProfile[] } {
  const n = footprint.length;
  const next = (index: number) => (index + 1) % n;
  const corners = profiles.map((profile, index) => Math.max(profile[profile.length - 1].z, profiles[(index + n - 1) % n][0].z));
  const gables = geometries.flatMap((geometry, index) => geometry ? [index] : []);
  const broken = geometries.some((geometry) => geometry?.shape === "broken");
  const hip = n === 4 && gables.length === 0 && Math.max(...heights) - Math.min(...heights) < FLAT_TOLERANCE_M;
  const hipEave = Math.max(...heights);
  // Use one eave for the roof and the cladding. Both walls end at the same roof vertex.
  const eaves = profiles.map((profile, index) => profile.map((point, i) => ({
    x: point.x,
    z: hip ? hipEave : i === 0 ? corners[next(index)] : i === profile.length - 1 ? corners[index] : point.z,
  })));
  const faces: RoofFace[] = [];
  const addFace = (key: string, outline: Point3D[]) => {
    for (let i = 1; i < outline.length - 1; i++) {
      const points: RoofFace["points"] = [outline[0], outline[i], outline[i + 1]];
      const normal = triangleNormal(points);
      const size = Math.hypot(normal.x, normal.y, normal.z);
      if (size <= EPS) continue;
      const light = (normal.x * 0.52 - normal.y * 0.34 + normal.z * 0.78) * Math.sign(normal.z) / size;
      faces.push({ key: `${key}-${i}`, points, shaded: light < 0.72 });
    }
  };
  const at = (wall: number, x: number) => wallPoint(footprint[wall], footprint[next(wall)], x, profileHeightAt(eaves[wall], x));

  if (n === 4 && (gables.length === 1 || (gables.length === 2 && gables[1] - gables[0] === 2))) {
    const first = gables[0];
    const opposite = (first + 2) % n;
    // The opposite facade reads in reverse. Mirror its breakpoints before sampling either eave.
    const steps = [...eaves[first].map(({ x }) => x), ...eaves[opposite].map(({ x }) => 1 - x)]
      .sort((a, b) => a - b)
      .filter((x, i, list) => i === 0 || x - list[i - 1] > EPS);
    for (let i = 1; i < steps.length; i++) {
      const a = steps[i - 1];
      const b = steps[i];
      addFace(`slope-${i}`, [at(first, a), at(first, b), at(opposite, 1 - b), at(opposite, 1 - a)]);
    }
    if (gables.length === 1) return { kind: broken ? "half-mansard" : "half-hip", faces, eaves };

    const levelWithRidge = (height: number) => gables.every((index) => Math.abs(height - geometries[index]!.totalHeight) < FLAT_TOLERANCE_M);
    const highLeft = levelWithRidge(heights[next(first)]);
    const highRight = levelWithRidge(heights[(first + 3) % n]);
    const kind = highLeft && highRight ? "flat" : highLeft || highRight ? "shed" : broken ? "mansard" : "gable";
    return { kind, faces, eaves };
  }

  if (hip) {
    const length = (i: number) => Math.hypot(footprint[next(i)].x - footprint[i].x, footprint[next(i)].y - footprint[i].y);
    const i = length(0) >= length(1) ? 0 : 1;
    const [a, b, c, d] = Array.from({ length: n }, (_, j) => ({ ...footprint[(i + j) % n], z: hipEave }));
    const axis = length(i);
    const width = length(next(i));
    const ridge = {
      x: (a.x + c.x) / 2,
      y: (a.y + c.y) / 2,
      z: hipEave + Math.max(0.75, Math.min(1.6, width * 0.24)),
    };
    const f = 0.5 - Math.min(width * 0.45 / axis, 0.34);
    const offset = { x: (b.x - a.x) * f, y: (b.y - a.y) * f };
    const r0 = { ...ridge, x: ridge.x - offset.x, y: ridge.y - offset.y };
    const r1 = { ...ridge, x: ridge.x + offset.x, y: ridge.y + offset.y };
    addFace("hip-0", [a, b, r1, r0]);
    addFace("hip-1", [b, c, r1]);
    addFace("hip-2", [c, d, r0, r1]);
    addFace("hip-3", [d, a, r0]);
    return { kind: "hip", faces, eaves };
  }

  const ridgeHeight = Math.max(...eaves.flatMap((profile) => profile.map(({ z }) => z))) + 1.05;
  const addFan = (key: string, edge: Point3D[], ridge: Point3D) => {
    for (let i = 1; i < edge.length; i++) addFace(`${key}-${i}`, [edge[i - 1], edge[i], ridge]);
  };
  const center = findInteriorCenter(footprint);
  const centerSeesAllEdges = footprint.every((point, i) => {
    const normal = outwardEdgeNormal(footprint, i);
    return normal.x * (center.x - point.x) + normal.y * (center.y - point.y) < -EPS;
  });
  if (centerSeesAllEdges) {
    eaves.forEach((profile, i) => addFan(`eave-${i}`, profile.map(({ x }) => at(i, x)), { ...center, z: ridgeHeight }));
  } else {
    // A single fan can cross the courtyard of a U-shaped footprint. Split it into interior sections.
    const indices = new Map(footprint.map((point, index) => [point, index]));
    triangulatePolygon(footprint).forEach((section, i) => {
      const ridge = {
        x: (section[0].x + section[1].x + section[2].x) / 3,
        y: (section[0].y + section[1].y + section[2].y) / 3,
        z: ridgeHeight,
      };
      section.forEach((point, j) => {
        const a = indices.get(point)!;
        const b = indices.get(section[(j + 1) % 3])!;
        const wall = next(a) === b ? a : next(b) === a ? b : null;
        const edge = wall === null
          ? [{ ...footprint[a], z: corners[a] }, { ...footprint[b], z: corners[b] }]
          : eaves[wall].map(({ x }) => at(wall, x));
        addFan(`section-${i}-${j}`, edge, ridge);
      });
    });
  }

  return { kind: n === 4 && gables.length > 0 ? broken ? "mansard" : "gable" : "multi", faces, eaves };
}

/** In the SVG projection, (x + t, y + t, z + t) lies on the same ray, closer to the camera. */
export function wallInFrontOfRoof(wall: readonly Point3D[], triangle: RoofFace["points"]): Point3D[] {
  const normal = triangleNormal(triangle);
  const facing = normal.x + normal.y + normal.z;
  if (Math.abs(facing) <= EPS * Math.hypot(normal.x, normal.y, normal.z)) return [];
  const origin = triangle[0];
  const depth = (p: Point3D) => ((p.x - origin.x) * normal.x + (p.y - origin.y) * normal.y + (p.z - origin.z) * normal.z) / facing;
  const clipped: Point3D[] = [];
  for (let i = 0; i < wall.length; i++) {
    const a = wall[i];
    const b = wall[(i + 1) % wall.length];
    const da = depth(a) + EPS;
    const db = depth(b) + EPS;
    if (da >= 0) clipped.push(a);
    if ((da >= 0) !== (db >= 0)) {
      const t = da / (da - db);
      clipped.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t });
    }
  }
  return clipped;
}