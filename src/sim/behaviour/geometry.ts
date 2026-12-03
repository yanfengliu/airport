// What the rules need of geometry: the turn between two headings. The airport's own geometry
// (src/shared/geo.ts) takes it from here.

/** The turn from heading `b` to heading `a`, radians: more than -π and no more than π. */
export function angleDiff(a: number, b: number): number {
  let d = (a - b) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d <= -Math.PI) d += 2 * Math.PI;
  return d;
}
