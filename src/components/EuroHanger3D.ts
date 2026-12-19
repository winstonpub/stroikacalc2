type Point = [number, number, number];
type Rod = (a: Point, b: Point, color: string, width: number,
  options: { tag: "hanger"; minPx: number }) => void;
type Plate = (vertices: Point[], color: string,
  options: { tag: "hangerClip"; strokeWidth: number }) => void;

// Local dimensions in mm. Only the overlap contracts during the installation animation.
export function emitEuroHanger(x: number, z: number, bottom: number, top: number,
  rod: Rod, plate: Plate) {
  const height = (top - bottom) * 1000;
  if (height < 1) return;
  const mid = (top + bottom) / 2;
  const scale = Math.min(1, height / 120);
  const point = (u: number, v: number, depth: number): Point =>
    [x + u * scale / 1000, mid + v * scale / 1000, z + depth * scale / 1000];

  // Two opposed wires pass through the folded ends of the spring.
  const wire = { tag: "hanger", minPx: 0.55 } as const;
  const face = { tag: "hangerClip", strokeWidth: 0.12 } as const;
  for (const sign of [-1, 1]) {
    const u = sign * 7;
    const end = point(u, -sign * 54, 0);
    const anchor: Point = [end[0], sign > 0 ? top : bottom, z];
    rod(anchor, end, "#c5cbd0", 0.004, wire);

    // Each leaf has a flat back, a radiused bend and a tapered lip at both ends.
    const left = u - 6.4, right = u + 6.4;
    plate([point(left,-17,-9), point(right,-17,-9), point(right,17,-9),
      point(left,17,-9)], "#848d95", face);
    for (const direction of [-1, 1]) {
      const row = (y: number, depth: number, halfWidth: number) =>
        [point(u-halfWidth, direction*y, depth), point(u+halfWidth, direction*y, depth)];
      const bend = [row(17,-9,6.4), row(19,-8,6.4), row(20,-6,6.4),
        row(25,6,6.4), row(26,9,4.2)];
      for (let i = 1; i < bend.length; i++) {
        const [a,b] = bend[i-1], [c,d] = bend[i];
        plate([a,b,d,c], i === 1 ? "#b3bbc1" : "#59626b", face);
      }
    }
  }
  // Common spine joining the two independently flexing leaves.
  plate([point(-1,-12,-9), point(1,-12,-9), point(1,12,-9), point(-1,12,-9)],
    "#848d95", face);
}
