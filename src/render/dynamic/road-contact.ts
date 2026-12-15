// The simulation gives the centre of a vehicle at the height of the road's line. On a ramp the
// surface can be higher by a fraction of the deck lift, interpolated between the road's vertices.
import type { Roads } from '../../shared/layout.ts';
import { pavingPieces } from '../../shared/paving.ts';
import { surfaceHeight } from '../../shared/road-spec.ts';
import { VEHICLE_LENGTH } from '../../sim/roads/traffic.ts';
import { roadJunctions } from '../road-junctions.ts';

const CELL = 16;
const REACH = Math.max(...Object.values(VEHICLE_LENGTH)) / 2;
const key = (bx: number, by: number): number => bx * 65536 + by;

/** Look up the running surface under the axles, including where roads cross on different levels. */
export class RoadContact {
  private readonly cells = new Map<number, number[][]>();
  private readonly joined = new Set<number[]>();
  private onJunction = false;
  private readonly mapped: boolean;
  /** Height and pitch of the last vehicle, reused across the fleet. */
  height = 0;
  pitch = 0;
  roll = 0;
  cos = 1;
  sin = 0;

  constructor(roads?: Roads) {
    this.mapped = !!roads;
    if (!roads) return;
    // Index only places where a wheel can be on a slope. Include level roads adjoining or
    // crossing those slopes. The end polygons are for clearance checks, not drawn surfaces.
    const junctions = roadJunctions(roads);
    const replaced = new Set(junctions.flatMap((j) => [...j.edges]));
    const pieces = pavingPieces(roads.edges.filter((e) => e.cls !== 'airside' && !replaced.has(e)));
    for (const j of junctions) for (const p of j.triangles) {
      pieces.push(p);
      this.joined.add(p);
    }
    for (const slope of [true, false]) for (const p of pieces) {
      if (p.length !== 12 || slope !== (p[3] !== p[7] || p[3] !== p[11] || this.joined.has(p))) continue;
      const x0 = Math.floor((Math.min(p[0], p[4], p[8]) - REACH) / CELL);
      const x1 = Math.floor((Math.max(p[0], p[4], p[8]) + REACH) / CELL);
      const y0 = Math.floor((Math.min(p[1], p[5], p[9]) - REACH) / CELL);
      const y1 = Math.floor((Math.max(p[1], p[5], p[9]) + REACH) / CELL);
      for (let bx = x0; bx <= x1; bx += 1) {
        for (let by = y0; by <= y1; by += 1) {
          const k = key(bx, by);
          const cell = this.cells.get(k);
          if (cell) cell.push(p);
          else if (slope) this.cells.set(k, [p]);
        }
      }
    }
  }

  private surface(cell: number[][], x: number, y: number, z: number, tolerance: number): number {
    // The axle can be uphill or downhill of the centre, but never on another storey.
    let nearest = Infinity;
    let junction = false;
    let height = NaN;
    for (const p of cell) {
      const dx = x - p[0], dy = y - p[1];
      const ux = p[4] - p[0], uy = p[5] - p[1], vx = p[8] - p[0], vy = p[9] - p[1];
      const det = ux * vy - uy * vx;
      const a = (dx * vy - dy * vx) / det;
      const b = (dy * ux - dx * uy) / det;
      if (a < -1e-8 || b < -1e-8 || a + b > 1 + 1e-8) continue;
      // Rank by the unlifted line, then interpolate the height the renderer actually draws.
      const off = Math.abs(p[3] + a * (p[7] - p[3]) + b * (p[11] - p[3]) - z);
      if (off >= nearest) continue;
      // The lifted intersection spans several lanes of crossfall away from the mapped line.
      const joined = this.joined.has(p);
      if (off >= (joined ? Math.max(tolerance, 1.2) : tolerance)) continue;
      junction = joined;
      nearest = off;
      height = p[2] + a * (p[6] - p[2]) + b * (p[10] - p[2]);
      if (off === 0) break;
    }
    if (junction) this.onJunction = true;
    return height;
  }

  /** The chord between the axle groups blends the pitch continuously over changes of grade. */
  fit(x: number, y: number, z: number, c: number, s: number, half: number, truck = false): void {
    this.onJunction = false;
    this.roll = 0;
    const cell = this.cells.get(key(Math.floor(x / CELL), Math.floor(y / CELL)));
    if (!cell) {
      this.height = this.mapped ? surfaceHeight(z) : z;
      this.pitch = this.sin = 0;
      this.cos = 1;
      return;
    }
    // Allow the steepest mapped approach (22.4%), with a little room for bends. A fixed cutoff
    // would let a short car pitch onto a different road at a junction with mismatched heights.
    const tolerance = 0.25 * half;
    const fx = x + half * c, fy = y + half * s, bx = x - half * c, by = y - half * s;
    let front = this.surface(cell, fx, fy, z, tolerance);
    let back = this.surface(cell, bx, by, z, tolerance);
    let crossfall = 0;
    if (this.onJunction) {
      // A wheel either side of each axle, a metre from the centre. Fit one rigid plane even
      // when the front axle is still on the approach and the rear on the intersection.
      const fl = this.surface(cell, fx - s, fy + c, z, tolerance), fr = this.surface(cell, fx + s, fy - c, z, tolerance);
      const bl = this.surface(cell, bx - s, by + c, z, tolerance), br = this.surface(cell, bx + s, by - c, z, tolerance);
      if (Number.isFinite(fl + fr + bl + br)) {
        front = (fl + fr) / 2;
        back = (bl + br) / 2;
        crossfall = (fl - fr + bl - br) / 4;
      }
    }
    if (Number.isFinite(front) && Number.isFinite(back)) {
      this.height = (front + back) / 2;
      this.pitch = Math.atan((front - back) / (2 * half));
      // The tractor's rear wheels and the front of the trailer also bear on the road near
      // the middle. Share any difference over a crest between those and the outer wheels.
      if (truck && this.onJunction) {
        const middle = this.surface(cell, x, y, z, tolerance);
        if (Number.isFinite(middle)) this.height = (middle + this.height) / 2;
      }
    } else {
      // A turn may run past the end of a painted strip. Keep the centre on its own road.
      const middle = this.surface(cell, x, y, z, tolerance);
      this.height = Number.isFinite(middle) ? middle : surfaceHeight(z);
      this.pitch = 0;
      if (Number.isFinite(middle)) {
        if (Number.isFinite(front)) this.pitch = Math.atan((front - middle) / half);
        else if (Number.isFinite(back)) this.pitch = Math.atan((middle - back) / half);
      }
    }
    this.cos = Math.cos(this.pitch);
    this.sin = Math.sin(this.pitch);
    if (crossfall) this.roll = Math.atan(crossfall * this.cos);
  }
}
