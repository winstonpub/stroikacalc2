import type { FacadeOpening } from "./siding";

/** Vertical parts of an H-profile, in metres, after removing openings. */
export function sidingProfileSpans(
  x:number, height:number, openings:FacadeOpening[], halfWidth=0,
):[number,number][] {
  const cuts=openings
    .filter(o=>x+halfWidth>=o.x && x-halfWidth<=o.x+o.width)
    .map(o=>[Math.max(0,o.y),Math.min(height,o.y+o.height)] as [number,number])
    .filter(([a,b])=>b>a)
    .sort((a,b)=>a[0]-b[0]);
  const spans:[number,number][]=[];
  let cursor=0;
  for(const [a,b] of cuts) {
    if(a>cursor)spans.push([cursor,a]);
    cursor=Math.max(cursor,b);
  }
  if(cursor<height)spans.push([cursor,height]);
  return spans;
}
