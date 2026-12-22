// The right side of the check-in module has a scale, an incline and a transverse rear belt.
// Catalogue cases have different handle offsets as well as different resting faces.
import { BufferGeometry, Matrix4, Quaternion, Vector3 } from 'three';
import { CONFIG } from '../../sim/config.ts';
import type { TrackedLogisticsBag } from '../../sim/terminal/baggage-logistics.ts';
import { BELT_PART } from '../static/roller-belt.ts';
import { DESK_FROM_PASSENGER } from '../../sim/terminal/fittings.ts';
import { distinctCorners, SupportSurface } from './support-surface.ts';
import { placement } from '../models/library.ts';

export const CHECKIN_DESK = 'check-in-desk-run-b96c12';
const duration = CONFIG.baggageLogistics.deskBeltSeconds;

/** Both submitters use the display clock. The collector owns the exact exit instant. */
export function onDesk(at: number, time: number): boolean {
  return time >= at && time < at + duration;
}

const scale = new Vector3(.75, .75, .75);
const axisY = new Vector3(0, 1, 0), axisX = new Vector3(1, 0, 0);
const origin = new Vector3(), centre = new Vector3(), rotation = new Quaternion(), pitch = new Quaternion();
const local = new Matrix4();
const ease = (v: number) => { const t = Math.max(0, Math.min(1, v)); return t*t*(3-2*t); };
// A 10 ms interval resolves individual rollers while each style stores only 601 heights.
const samples = 600;
interface Profile {mid: Vector3; heights: Float32Array; vertices: readonly Vector3[]; fallback: number}
const point = new Vector3();

function pose(out: Matrix4, time: number, mid: Vector3): Matrix4 {
  const transfer = ease((time-3.35)/1.15);
  const z = .85-1.75*Math.min(time/4.35, 1);
  const x = .61-1.09*ease((time-4.1)/1.9);
  const tilt = Math.atan(.33)*ease((.64-z)/.36)*(1-ease((-.43-z)/.4));
  rotation.setFromAxisAngle(axisY, Math.PI/2*transfer).multiply(pitch.setFromAxisAngle(axisX, -Math.PI/2+tilt));
  out.compose(origin.set(0,0,0), rotation, scale);
  centre.copy(mid).applyMatrix4(out);
  return out.setPosition(x-centre.x, 0, z-centre.z);
}

export class CheckinBelt {
  private readonly surface: SupportSurface | undefined;
  private readonly rests = new WeakMap<BufferGeometry, Profile>();

  constructor(desk?: BufferGeometry) { this.surface = desk && new SupportSurface(desk); }

  private profile(shape: BufferGeometry): Profile {
    let profile = this.rests.get(shape);
    if (!profile) {
      if (!shape.boundingBox) shape.computeBoundingBox();
      profile = {mid:shape.boundingBox!.getCenter(new Vector3()), vertices:distinctCorners(shape),
        fallback:.55-shape.boundingBox!.min.z*scale.z, heights:new Float32Array(samples+1).fill(NaN)};
      this.rests.set(shape,profile);
    }
    return profile;
  }

  /** Compute just the neighboring belt positions a rendered receipt currently needs, then reuse them. */
  private support(profile:Profile, sample:number):number {
    let rest = profile.heights[sample];
    if (!Number.isNaN(rest)) return rest;
    rest = -Infinity;
    if (this.surface) {
      pose(local,duration*sample/samples,profile.mid);
      for (const vertex of profile.vertices) {
        point.copy(vertex).applyMatrix4(local);
        rest = Math.max(rest,this.surface.at(point.x,point.z)-point.y);
      }
    }
    profile.heights[sample] = Number.isFinite(rest) ? rest : profile.fallback;
    return profile.heights[sample];
  }

  caseMatrix(out: Matrix4, shape: BufferGeometry, age: number, sx: number, sy: number, h: number, heading: number): Matrix4 {
    const profile = this.profile(shape);
    const t = Math.max(0, Math.min(duration, age)), u = t*samples/duration, a = Math.floor(u), b = Math.min(a+1, samples);
    const start = this.support(profile,a), end = this.support(profile,b);
    pose(local,t,profile.mid).elements[13] = start+(end-start)*(u-a);
    const x = sx+Math.cos(heading)*DESK_FROM_PASSENGER+Math.sin(heading)*.5;
    const y = sy+Math.sin(heading)*DESK_FROM_PASSENGER-Math.cos(heading)*.5;
    return placement(out, x, y, h, heading+Math.PI).multiply(local);
  }

  /** Keep the same face down and the same end leading as the case clears
   * the last slat. A receipt belongs to the centre, not the handle. */
  collectorMatrix(out: Matrix4, shape: BufferGeometry, bag: TrackedLogisticsBag, time: number, alpha: number, pick: Vector3): void {
    const row = bag.checkinConvRef!;
    const exit = row.serverExits[bag.checkinServer];
    const elapsed = time - bag.sortStartAt;
    const first = elapsed <= alpha * CONFIG.dt + 1e-8;
    const along = row.heading + Math.PI / 2;

    // Party members can release bags between ticks. Start interpolation
    // at the real desk exit, over only the remaining part of that tick.
    const span = elapsed + (1-alpha) * CONFIG.dt;
    const u = span > 1e-8 ? elapsed / span : 0;
    const t = first ? u*u*(2-u) : alpha;
    const x0 = first ? exit.x : bag.px, y0 = first ? exit.y : bag.py, h0 = first ? exit.h : bag.ph;
    const x = x0 + (bag.x-x0)*t, y = y0 + (bag.y-y0)*t;
    let h = h0 + (bag.h-h0)*t;
    const yaw0 = first ? along : bag.pheading, slope0 = first ? 0 : bag.ppitch;
    const turn = bag.heading - yaw0;
    const yaw = yaw0 + Math.atan2(Math.sin(turn), Math.cos(turn))*t;
    const slope = slope0 + (bag.pitch-slope0)*t;

    const profile = this.profile(shape), back = shape.boundingBox!.min.z;
    // The rear slats sit over the rollers. Keep the loaded height until
    // the case passes the outer edge of the final 2 m desk module.
    let rollers = 1;
    if (bag.stage === 'checkinCollector' || first) {
      const last = row.serverExits[row.serverExits.length-1];
      const past = (x-last.x)*Math.cos(along) + (y-last.y)*Math.sin(along);
      rollers = ease((past-.52)/.26);
      const travel = Math.hypot(x-exit.x, y-exit.y);
      if (travel < .2) {
        const rest = this.support(profile,samples) + back*scale.z;
        h += (rest - (exit.h-row.floorH)) * (1-ease(travel/.2));
      }
    }
    h += (BELT_PART.roller.top-BELT_PART.surface)*rollers;
    placement(out, x, y, h, yaw-Math.PI, scale.x, scale.y, scale.z, slope-Math.PI/2);
    out.multiply(local.makeTranslation(-profile.mid.x, -profile.mid.y, -back));
    pick.copy(profile.mid).applyMatrix4(out);
  }
}
