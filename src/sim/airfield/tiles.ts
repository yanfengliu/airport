// The ground cut into small square tiles. A fuselage holds every tile near it, so two aircraft
// that hold no tile in common are apart whatever lines they are on: lines that cross without a
// junction, lines that run close side by side, a tail swinging wide of its line in a turn.

/** Side of a tile, metres. */
export const TILE = 5;
/** Half the width of the strip of ground a fuselage holds, metres. */
export const KEEP = 3.25;
/**
 * A tile belongs to a fuselage when its centre is within this of the fuselage's centreline. Two
 * centrelines closer than twice KEEP always share a tile; two farther apart than twice this never do.
 */
const REACH = KEEP + TILE * Math.SQRT1_2;

export class TileGrid {
  readonly x0: number;
  readonly y0: number;
  readonly cols: number;
  readonly rows: number;
  readonly count: number;

  constructor(minX: number, minY: number, maxX: number, maxY: number) {
    const pad = 150;
    this.x0 = Math.floor((minX - pad) / TILE) * TILE;
    this.y0 = Math.floor((minY - pad) / TILE) * TILE;
    this.cols = Math.ceil((maxX + pad - this.x0) / TILE);
    this.rows = Math.ceil((maxY + pad - this.y0) / TILE);
    this.count = this.cols * this.rows;
  }

  /** The centre of a tile. */
  centre(tile: number): { x: number; y: number } {
    return { x: this.x0 + ((tile % this.cols) + 0.5) * TILE, y: this.y0 + (Math.floor(tile / this.cols) + 0.5) * TILE };
  }

  /** Add to `out` every tile a fuselage lying from a to b holds. Points off the grid hold nothing. */
  cover(ax: number, ay: number, bx: number, by: number, out: number[]): void {
    const x0 = this.x0;
    const y0 = this.y0;
    const cols = this.cols;
    const minX = ax < bx ? ax : bx;
    const maxX = ax < bx ? bx : ax;
    const minY = ay < by ? ay : by;
    const maxY = ay < by ? by : ay;
    let c0 = Math.floor((minX - REACH - x0) / TILE);
    if (c0 < 0) c0 = 0;
    let c1 = Math.floor((maxX + REACH - x0) / TILE);
    if (c1 >= cols) c1 = cols - 1;
    let r0 = Math.floor((minY - REACH - y0) / TILE);
    if (r0 < 0) r0 = 0;
    let r1 = Math.floor((maxY + REACH - y0) / TILE);
    if (r1 >= this.rows) r1 = this.rows - 1;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const reach2 = REACH * REACH;
    if (len2 === 0) {
      for (let r = r0; r <= r1; r += 1) {
        const ey = y0 + (r + 0.5) * TILE - ay;
        const ey2 = ey * ey;
        const rowBase = r * cols;
        for (let c = c0; c <= c1; c += 1) {
          const ex = x0 + (c + 0.5) * TILE - ax;
          if (ex * ex + ey2 <= reach2) out.push(rowBase + c);
        }
      }
      return;
    }
    const ady = dy < 0 ? -dy : dy;
    const adx = dx < 0 ? -dx : dx;
    const bandX = ady > 1e-6 ? (REACH * Math.sqrt(len2)) / ady : Infinity;
    for (let r = r0; r <= r1; r += 1) {
      const py = y0 + (r + 0.5) * TILE;
      let rc0 = c0;
      let rc1 = c1;
      if (ady > 1e-6 && adx > 1e-6) {
        const xLine = ax + ((py - ay) * dx) / dy;
        const b0 = Math.floor((xLine - bandX - x0) / TILE) - 1;
        const b1 = Math.floor((xLine + bandX - x0) / TILE) + 1;
        if (b0 > rc0) rc0 = b0;
        if (b1 < rc1) rc1 = b1;
        if (rc0 > rc1) continue;
      }
      const pyAy = py - ay;
      const dotY = pyAy * dy;
      const rowBase = r * cols;
      for (let c = rc0; c <= rc1; c += 1) {
        const px = x0 + (c + 0.5) * TILE;
        const dot = (px - ax) * dx + dotY;
        let ex: number;
        let ey: number;
        if (dot <= 0) {
          ex = px - ax;
          ey = pyAy;
        } else if (dot >= len2) {
          ex = px - (ax + dx);
          ey = py - (ay + dy);
        } else {
          const t = dot / len2;
          ex = px - (ax + dx * t);
          ey = py - (ay + dy * t);
        }
        if (ex * ex + ey * ey <= reach2) out.push(rowBase + c);
      }
    }
  }
}
