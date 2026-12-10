// What the rules need of geometry: the turn between two headings, and the length of a vector. The
// airport's own geometry (src/shared/geo.ts) takes them from here.

/**
 * `Math.hypot(a, b)`, to the last bit, in less than half its time (7.5 ns against 16 to 18 on this
 * machine): a day of people asks for eighty million of them in the hour from 10:00 alone
 * (9 December). V8 sums the squares of its arguments over the largest of them, which makes that
 * one's square exactly 1 and leaves one division and one square root; its own loop over any number
 * of arguments is the rest of its time. test/hypot.test.ts holds the two the same, which another V8
 * may need to be shown again.
 */
export function hypot(a: number, b: number): number {
  const x = Math.abs(a);
  const y = Math.abs(b);
  const most = x > y ? x : y;
  // Not finite, either of them, or both nothing: Math.hypot's own answers, its infinity before its NaN.
  if (!(most > 0 && most < Infinity)) {
    if (x === Infinity || y === Infinity) return Infinity;
    if (x !== x || y !== y) return NaN;
    return 0;
  }
  const r = (x > y ? y : x) / most;
  return Math.sqrt(1 + r * r) * most;
}

/** The turn from heading `b` to heading `a`, radians: more than -π and no more than π. */
export function angleDiff(a: number, b: number): number {
  let d = (a - b) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d <= -Math.PI) d += 2 * Math.PI;
  return d;
}
