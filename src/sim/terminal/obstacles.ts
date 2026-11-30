// What a walker in the terminals does not walk through on the way from one cell of the walking
// grid to the next: the indoor walls, the walls and glass of shops and restrooms but for their
// doors, the sides of the furniture, and the lines' ropes. The grid makes stepping across one
// costly; this lets a walker keep its line between cells clear of them too.

/** Segments in buckets of a few metres, on one level, to find quickly whether a short step crosses one. */
export class Obstacles {
  private readonly buckets = new Map<number, number[]>();
  private readonly segs: number[] = [];
  private readonly size = 4;

  private key(i: number, j: number): number {
    return (i + 32768) * 65536 + (j + 32768);
  }

  add(x1: number, y1: number, x2: number, y2: number): void {
    const at = this.segs.length / 4;
    this.segs.push(x1, y1, x2, y2);
    for (let i = Math.floor(Math.min(x1, x2) / this.size); i <= Math.floor(Math.max(x1, x2) / this.size); i += 1) {
      for (let j = Math.floor(Math.min(y1, y2) / this.size); j <= Math.floor(Math.max(y1, y2) / this.size); j += 1) {
        const k = this.key(i, j);
        const list = this.buckets.get(k);
        if (list) list.push(at);
        else this.buckets.set(k, [at]);
      }
    }
  }

  /**
   * Whether the way straight from a to b crosses one. Ending on one, or starting from it, is not
   * crossing it; going through one's end is, as where two meet at a corner the way goes through both.
   */
  crosses(ax: number, ay: number, bx: number, by: number): boolean {
    const o = (px: number, py: number, qx: number, qy: number, rx: number, ry: number): number => (qx - px) * (ry - py) - (qy - py) * (rx - px);
    for (let i = Math.floor(Math.min(ax, bx) / this.size); i <= Math.floor(Math.max(ax, bx) / this.size); i += 1) {
      for (let j = Math.floor(Math.min(ay, by) / this.size); j <= Math.floor(Math.max(ay, by) / this.size); j += 1) {
        for (const s of this.buckets.get(this.key(i, j)) ?? []) {
          const [cx, cy, dx, dy] = [this.segs[s * 4], this.segs[s * 4 + 1], this.segs[s * 4 + 2], this.segs[s * 4 + 3]];
          const d1 = o(cx, cy, dx, dy, ax, ay);
          const d2 = o(cx, cy, dx, dy, bx, by);
          const d3 = o(ax, ay, bx, by, cx, cy);
          const d4 = o(ax, ay, bx, by, dx, dy);
          if (((d1 > 1e-9 && d2 < -1e-9) || (d1 < -1e-9 && d2 > 1e-9)) && !((d3 > 1e-9 && d4 > 1e-9) || (d3 < -1e-9 && d4 < -1e-9))) return true;
        }
      }
    }
    return false;
  }
}
