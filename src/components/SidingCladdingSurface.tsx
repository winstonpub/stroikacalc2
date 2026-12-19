import { useId } from "react";

type Point = [number, number];

function shade(hex: string, amount: number) {
  const match = /^#([\da-f]{6})$/i.exec(hex);
  if (!match) return hex;
  const value = parseInt(match[1], 16);
  const channel = (shift: number) => {
    const n = (value >> shift) & 255;
    return Math.round(n + (amount > 0 ? 255 - n : n) * amount).toString(16).padStart(2, "0");
  };
  return `#${channel(16)}${channel(8)}${channel(0)}`;
}

/** Exterior double-lap vinyl siding, in metres in the plane of the wall.
 * The caller clips the surface to the wall outline and draws openings over it.
 */
export default function SidingCladdingSurface({ origin, along, up, width, height, pitch, color }: {
  origin: Point;
  along: Point;
  up: Point;
  width: number;
  height: number;
  pitch: number;
  color: string;
}) {
  const id = "siding-grain-" + useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const length = 1.6;
  // A seamless, low-contrast embossed grain, scaled to the physical panel.
  const grain = Array.from({ length: 32 }, (_, i) => {
    const y = pitch * (i + 0.5) / 32;
    const phase = i * 2.39996;
    return Array.from({ length: 33 }, (_, j) => {
      const x = length * j / 32;
      const yy = y + pitch * 0.012 * Math.sin(j * Math.PI / 8 + phase)
        + pitch * 0.005 * Math.sin(j * Math.PI / 4 + phase);
      return `${j ? "L" : "M"}${x.toFixed(4)} ${yy.toFixed(5)}`;
    }).join(" ");
  }).join(" ");
  return (
    <g pointerEvents="none" transform={`matrix(${along[0]} ${along[1]} ${up[0]} ${up[1]} ${origin[0]} ${origin[1]})`}>
      <defs>
        <linearGradient id={id + "-lap"} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={shade(color, -0.26)} />
          <stop offset=".025" stopColor={shade(color, -0.13)} />
          <stop offset=".08" stopColor={shade(color, 0.035)} />
          <stop offset=".43" stopColor={color} />
          <stop offset=".485" stopColor={shade(color, -0.08)} />
          <stop offset=".50" stopColor={shade(color, -0.19)} />
          <stop offset=".535" stopColor={shade(color, 0.055)} />
          <stop offset=".94" stopColor={color} />
          <stop offset="1" stopColor={shade(color, -0.07)} />
        </linearGradient>
        <pattern id={id} width={length} height={pitch} patternUnits="userSpaceOnUse">
          <rect width={length} height={pitch} fill={`url(#${id}-lap)`} />
          <path d={grain} fill="none" stroke={shade(color, -0.35)} strokeWidth={pitch * 0.0025} opacity=".22" />
        </pattern>
      </defs>
      <rect width={width} height={height} fill={`url(#${id})`} />
    </g>
  );
}
