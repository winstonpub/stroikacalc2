type Vertex3D = [number, number, number];

export interface LatticeSideFace {
  pts: Vertex3D[];
  fill: string;
}

function upperBound(values: number[], value: number): number {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (values[middle] <= value) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** Axis-aligned BSP for the vertical faces of intersecting ceiling rails.
 * A single midpoint distance cannot order crossing faces. Split Z-constant faces
 * at every X-constant face, then visit the resulting slabs from far to near. */
export function orderLatticeSideFaces<T extends LatticeSideFace>(faces: readonly T[], cameraX: number, cameraZ: number): T[] {
  const planes = [...new Set(faces
    .filter((face) => Math.abs(face.pts[0][0] - face.pts[1][0]) < 1e-9)
    .map((face) => face.pts[0][0]))].sort((a, b) => a - b);
  const planeIndex = new Map(planes.map((x, i) => [x, i]));
  // Even slots are open slabs; odd slots are the faces on the partition plane.
  const slots: T[][] = Array.from({ length: planes.length * 2 + 1 }, () => []);
  for (const face of faces) {
    const [a, b, c] = face.pts;
    if (Math.abs(a[0] - b[0]) < 1e-9) {
      slots[planeIndex.get(a[0])! * 2 + 1].push(face);
      continue;
    }
    const start = Math.min(a[0], b[0]);
    const end = Math.max(a[0], b[0]);
    let left = start;
    let slab = upperBound(planes, start);
    while (left < end - 1e-9) {
      const right = Math.min(end, planes[slab] ?? end);
      if (right > left + 1e-9) {
        slots[slab * 2].push({
          ...face,
          pts: [[left, a[1], a[2]], [right, a[1], a[2]], [right, c[1], a[2]], [left, c[1], a[2]]],
        });
      }
      left = right;
      slab++;
    }
  }

  const ordered: T[] = [];
  const visit = (slot: number) => {
    // Within a slab, the remaining faces are parallel, so their plane distance is exact.
    if (slot % 2 === 0) slots[slot].sort((a, b) => Math.abs(b.pts[0][2] - cameraZ) - Math.abs(a.pts[0][2] - cameraZ));
    for (const face of slots[slot]) ordered.push(face);
  };
  const cameraSlot = upperBound(planes, cameraX) * 2;
  for (let slot = 0; slot < cameraSlot; slot++) visit(slot);
  for (let slot = slots.length - 1; slot > cameraSlot; slot--) visit(slot);
  visit(cameraSlot);
  return ordered;
}