// Rectangles on the ground, for tests of things that stand side by side: a stall's or a car's
// corners, and which of many overlap.

export type Corners = [number, number][];

/** The corners of a rectangle `length` by `across` with its middle at a place, its length along a heading. */
export function rectangleAt(at: { x: number; y: number; heading: number }, length: number, across: number): Corners {
  const [c, s] = [Math.cos(at.heading), Math.sin(at.heading)];
  return [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([f, r]) => [at.x + (f * length * c) / 2 - (r * across * s) / 2, at.y + (f * length * s) / 2 + (r * across * c) / 2]);
}

/** Whether two rectangles overlap by more than `slack` metres: no axis of either separates them. */
export function overlap(a: Corners, b: Corners, slack: number): boolean {
  for (const shape of [a, b]) {
    for (let i = 0; i < 4; i += 1) {
      const [x0, y0] = shape[i];
      const [x1, y1] = shape[(i + 1) % 4];
      const length = Math.hypot(x1 - x0, y1 - y0);
      const [nx, ny] = [(y1 - y0) / length, -(x1 - x0) / length];
      const span = (pts: Corners): [number, number] => {
        const d = pts.map(([x, y]) => x * nx + y * ny);
        return [Math.min(...d), Math.max(...d)];
      };
      const [a0, a1] = span(a);
      const [b0, b1] = span(b);
      if (a1 - slack <= b0 || b1 - slack <= a0) return false;
    }
  }
  return true;
}

/** Pairs of rectangles (none over 8 m long) that overlap, found through a grid so a whole airport's can be checked. */
export function overlapping(shapes: Corners[], slack: number): number {
  const cells = new Map<string, number[]>();
  let found = 0;
  shapes.forEach((shape, index) => {
    const cx = (shape[0][0] + shape[2][0]) / 2;
    const cy = (shape[0][1] + shape[2][1]) / 2;
    const [i, j] = [Math.floor(cx / 8), Math.floor(cy / 8)];
    for (let di = -1; di <= 1; di += 1) {
      for (let dj = -1; dj <= 1; dj += 1) {
        for (const other of cells.get(`${i + di},${j + dj}`) ?? []) if (overlap(shape, shapes[other], slack)) found += 1;
      }
    }
    const key = `${i},${j}`;
    cells.set(key, [...(cells.get(key) ?? []), index]);
  });
  return found;
}
