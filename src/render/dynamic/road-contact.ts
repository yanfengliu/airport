// The simulation gives the centre of a vehicle at the height of the road's line. On a ramp the
// surface can be higher by a fraction of the deck lift, interpolated between the road's vertices.
import { closestOnSegment, type Vec2 } from '../../shared/geo.ts';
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
  private readonly seams: [Vec2, Vec2][] = [];
  /** Whether the last surface query returned a shared junction triangle. */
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
    for (const junction of junctions) for (const a of junction.arms) {
      const [u, v] = a.sections[a.sections[0][0] === a.left ? a.sections.length - 1 : 0];
      this.seams.push([[u.x, u.y], [v.x, v.y]]);
    }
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
    this.onJunction = junction;
    return height;
  }

  /** The chord between the axle groups blends the pitch continuously over changes of grade. */
  fit(x: number, y: number, z: number, c: number, s: number, half: number, tread?: readonly number[]): void {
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
    const frontJoined = this.onJunction;
    let back = this.surface(cell, bx, by, z, tolerance);
    const backJoined = this.onJunction;
    // A long vehicle can straddle a ramp whose last strip ends under the chassis.
    // Walk inward in eighths of the wheelbase. Use the first two supported points
    // to continue that grade out to the missing axle within the same deck tolerance.
    if (tread && Number.isFinite(front) !== Number.isFinite(back)) {
      const direction = Number.isFinite(back) ? 1 : -1;
      let previous = NaN;
      for (let k = 1; k < 8; k += 1) {
        const along = direction * half * (1 - k / 4);
        const h = this.surface(cell, x + c * along, y + s * along, z, tolerance);
        if (Number.isFinite(previous + h)) {
          const extension = previous + (k - 1) * (previous - h);
          if (Math.abs(extension - z) <= tolerance) {
            if (direction > 0) front = extension;
            else back = extension;
          }
          break;
        }
        previous = h;
      }
    }
    let blend = 0, crossfall = 0;
    if (frontJoined || backJoined) {
      blend = 1;
      if (frontJoined !== backJoined) {
        // Ease into the junction over one metre of travel by the first axle.
        const axle: Vec2 = frontJoined ? [fx, fy] : [bx, by];
        for (const [a, b] of this.seams) blend = Math.min(blend, closestOnSegment(axle, a, b).distance);
      }
      // A wheel either side of each axle, a metre from the centre. Fit one rigid plane even
      // when the front axle is still on the approach and the rear on the intersection.
      let fl = this.surface(cell, fx - s, fy + c, z, tolerance), fr = this.surface(cell, fx + s, fy - c, z, tolerance);
      let bl = this.surface(cell, bx - s, by + c, z, tolerance), br = this.surface(cell, bx + s, by - c, z, tolerance);
      // A tyre can pass over a narrow seam. Use the other half axle's slope
      // across that gap instead of dropping the bank of the entire vehicle.
      if (!Number.isFinite(fl)) fl = 2 * front - fr;
      if (!Number.isFinite(fr)) fr = 2 * front - fl;
      if (!Number.isFinite(bl)) bl = 2 * back - br;
      if (!Number.isFinite(br)) br = 2 * back - bl;
      if (!Number.isFinite(fl + fr)) fl = fr = front;
      if (!Number.isFinite(bl + br)) bl = br = back;
      if (Number.isFinite(fl + fr + bl + br)) {
        front = blend === 1 ? (fl + fr) / 2 : front + blend * ((fl + fr) / 2 - front);
        back = blend === 1 ? (bl + br) / 2 : back + blend * ((bl + br) / 2 - back);
        crossfall = blend * (fl - fr + bl - br) / 4;
      }
    }
    if (Number.isFinite(front) && Number.isFinite(back)) {
      this.height = (front + back) / 2;
      this.pitch = Math.atan((front - back) / (2 * half));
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
    if (tread && blend) {
      // A tractor and trailer can straddle the crest. Centre the rigid body between
      // the extreme heights required by its actual tyre patches.
      // Follow the same rigid pose at both detail levels, even on a twisted roadway.
      const sr = Math.sin(this.roll), cr = Math.cos(this.roll);
      let low = Infinity, high = -Infinity;
      for (let i = 0; i < tread.length; i += 2) {
        const along = tread[i], across = tread[i + 1];
        const ahead = this.cos * along - this.sin * sr * across;
        const left = cr * across;
        const h = this.surface(cell, x + c * ahead - s * left, y + s * ahead + c * left, z, tolerance);
        if (!Number.isFinite(h)) continue;
        const support = h - this.sin * along - this.cos * sr * across;
        low = Math.min(low, support);
        high = Math.max(high, support);
      }
      if (low <= high) this.height += blend * ((low + high) / 2 - this.height);
    }
  }
}
