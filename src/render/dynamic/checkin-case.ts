// The right side of the check-in module has a scale, an incline and a transverse rear belt.
// Catalogue cases have different handle offsets as well as different resting faces.
import { BufferGeometry, Matrix4, Quaternion, Vector3 } from 'three';
import type { Terminals } from '../../sim/terminal/terminals.ts';
import { acceptedAge, loadingAge } from '../../sim/terminal/checkin-load.ts';
import { CASE_SCALE } from './claim-case.ts';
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

/** Include cases on a scale while they still belong to their owner.
 * Read both the visible load and the tread phase from this one clock.
 * The simulation has already advanced by up to a tick at release. */
export function casesOnDesks(world:Terminals, time:number,
  show:(id:number, place:number, desk:number, age:number)=>void):void {
  for (const [id,line] of world.queues) {
    if (world.plan.places[id].kind!=='checkin') continue;
    for (const desk of line.servers) {
      if (!desk.arrived || desk.serving<0) continue;
      const load = world.checkinLoad(desk.serving);
      if (!load) continue;
      for (let i=0; i<load.ids.length; i++) {
        const age = loadingAge(load,i,time);
        if (age>=0) show(load.ids[i],load.place,load.server,age);
      }
    }
  }
  for (const item of world.recentCheckinCases()) {
    const age = acceptedAge(item,time);
    if (age>=0) show(item.id,item.place,item.server,age);
  }
}

// Lay each case broadside on the same gauge as baggage claim.
export const BELT_CASE_SCALE = CASE_SCALE;
const pocket = CONFIG.baggageLogistics.deskTagSeconds;
const scale = new Vector3().setScalar(BELT_CASE_SCALE);
export const FEED_SECONDS = duration-pocket;
export function checkinFeed(age: number): number {
  // Three indexed advances. Engage once the previous case has
  // cleared the corner of the transverse conveyor.
  const v = (age - FEED_SECONDS) / pocket + 3;
  const step = Math.min(2,Math.max(0,Math.floor(v)));
  return (step + ease((v-step-.39)/.61)) / 3;
}
export function checkinReturn(age: number): number {
  return ease((age-FEED_SECONDS) / pocket);
}
// The final slat runs down from its ridge to the discharge lip. The
// collector continues on exposed rollers underneath the desk model.
const rear = { toLip:.52, pitch:.2, ridge:.552, lip:.538 };
const rollerOffset = BELT_PART.roller.top - BELT_PART.surface;
const maxTip = .22, maxStretch = Math.hypot(1,maxTip);
const axisY = new Vector3(0, 1, 0), axisX = new Vector3(1, 0, 0);
const origin = new Vector3(), centre = new Vector3(), rotation = new Quaternion(), pitch = new Quaternion();
const local = new Matrix4();
const ease = (v: number) => { const t = Math.max(0, Math.min(1, v)); return t*t*(3-2*t); };
// A 10 ms interval resolves individual rollers while each style stores only 601 heights.
const samples = 600;
interface Profile {mid: Vector3; heights: Float32Array; vertices: readonly Vector3[]; fallback: number}
const point = new Vector3();

function pose(out: Matrix4, time: number, mid: Vector3): Matrix4 {
  const z = 1-1.9*checkinFeed(time);
  const x = .642-1.122*checkinReturn(time);
  const t = Math.max(0,Math.min(1,(.634-z)/1.25));
  const tilt = Math.atan(.220/1.25*6*t*(1-t));
  rotation.setFromAxisAngle(axisY, Math.PI/2).multiply(pitch.setFromAxisAngle(axisX, -Math.PI/2));
  rotation.premultiply(pitch.setFromAxisAngle(axisX,tilt));
  out.compose(origin.set(0,0,0), rotation, scale);
  centre.copy(mid).applyMatrix4(out);
  return out.setPosition(x-centre.x, 0, z-centre.z);
}

/** Adapt these catalogue slats for the lower departure conveyor.
 * The unmodified incline ends 121 mm above the receiving belt.
 * Keep the support legs, enclosure and discharge lip at their heights. */
const decks = new WeakMap<BufferGeometry,BufferGeometry>();
export function fittedDeck(source:BufferGeometry):BufferGeometry {
  const known=decks.get(source);
  if (known) return known;
  const desk=source.clone(), {position:p,slot}=desk.attributes;
  if(!slot)return desk;
  for(let i=0;i<p.count;i++){
    const x=p.getX(i), y=p.getY(i), z=p.getZ(i);
    const left=x>.339 && x<.355, right=x>.930 && x<.940;
    // Only the inner edges move. Each cheek retains an 18 mm wall.
    if(left||right)p.setX(i,x+(left?-.032:.032));
    if(slot.getX(i)<8)continue;
    if(left||right){
      if(z<-.52 && y<.62){p.setY(i,.531);continue;}
      if(y<.3)continue;
      const height=.332+.220*ease((.634-z)/1.25);
      // Keep a 0.6 mm reveal between the raised and recessed faces.
      const high=y>.327+.317*Math.max(0,.45-z);
      p.setY(i,height-(high?0:.0006));
    } else if(x>-.998 && y<.55) p.setY(i,.5514);
  }
  desk.computeBoundingBox();
  decks.set(source,desk);
  return desk;
}

export class CheckinBelt {
  private readonly surface: SupportSurface | undefined;
  private readonly rests = new WeakMap<BufferGeometry, Profile>();

  constructor(desk?: BufferGeometry) { if(desk) this.surface=new SupportSurface(fittedDeck(desk)); }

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
    let x = x0 + (bag.x-x0)*t, y = y0 + (bag.y-y0)*t;
    let h = h0 + (bag.h-h0)*t;
    const yaw0 = first ? along : bag.pheading, slope0 = first ? 0 : bag.ppitch;
    const turn = bag.heading - yaw0;
    let yaw = yaw0 + Math.atan2(Math.sin(turn), Math.cos(turn))*t;
    let slope = slope0 + (bag.pitch-slope0)*t;

    if (bag.stage === 'dropChute' && slope0 === 0) {
      // A tick can straddle the first bend into the chute. Interpolating
      // the chord would pull a case off its last straight rollers.
      const corner = row.collector.pts[row.collector.pts.length-1];
      const before = Math.hypot(corner.x-x0,corner.y-y0,corner.h-h0);
      const after = Math.hypot(bag.x-corner.x,bag.y-corner.y,bag.h-corner.h);
      if (before > 1e-6 && after > 1e-6) {
        const d = (before+after)*t;
        if (d < before) {
          const f = d/before;
          x = x0+(corner.x-x0)*f;
          y = y0+(corner.y-y0)*f;
          h = corner.h;
          yaw = along;
          slope = 0;
        } else {
          const f = (d-before)/after;
          x = corner.x+(bag.x-corner.x)*f;
          y = corner.y+(bag.y-corner.y)*f;
          h = corner.h+(bag.h-corner.h)*f;
          yaw = yaw0+Math.atan2(Math.sin(turn),Math.cos(turn))*f;
          slope = bag.pitch*f;
        }
      }
    }

    const profile = this.profile(shape), back = shape.boundingBox!.min.z;
    // Only the start of a decline can share a tick with a flat collector.
    // After the first bend the chute may turn back across the desk row.
    if (bag.stage === 'checkinCollector' || (bag.stage === 'dropChute' && slope0 === 0)) {
      const last = row.serverExits[row.serverExits.length-1];
      const past = (x-last.x)*Math.cos(along) + (y-last.y)*Math.sin(along) - rear.toLip;
      const tail = (profile.mid.y-shape.boundingBox!.min.y)*scale.y;
      const nominal = exit.h-row.floorH;
      if (past <= -rear.pitch/2) {
        const travel = Math.hypot(x-exit.x, y-exit.y);
        h += rear.ridge-nominal;
        if (travel < rear.pitch) {
          const rest = this.support(profile,samples) + back*scale.z;
          h += (rest-rear.ridge)*(1-ease(travel/rear.pitch));
        }
      } else if (past < tail+.16) {
        // Pivot over the lip. The forward wheels or shell limit how far
        // the nose can dip before it reaches the lower roller surface.
        const roller = nominal+rollerOffset;
        let tip = maxTip;
        for (const p of profile.vertices) {
          const over = past+(p.y-profile.mid.y)*scale.y;
          const left = rear.lip-roller+(p.z-back)*scale.z*maxStretch;
          if (over*tip > left) tip = left/over;
        }
        tip *= ease(past/rear.pitch+.5)*(1-ease((past-tail)/.16));
        let support = -Infinity;
        for (const p of profile.vertices) {
          support = Math.max(support,(p.y-profile.mid.y)*scale.y*tip-(p.z-back)*scale.z);
        }
        let height = roller+support/Math.hypot(1,tip);
        if (past <= tail) {
          // The bottom plane must also clear both ends of the final slat.
          height = Math.max(height,rear.lip-past*tip,rear.ridge-(past+rear.pitch)*tip);
        }
        slope -= Math.atan(tip);
        h += height-nominal;
      } else h += rollerOffset;
    } else h += rollerOffset;
    placement(out, x, y, h, yaw-Math.PI, scale.x, scale.y, scale.z, slope-Math.PI/2);
    out.multiply(local.makeTranslation(-profile.mid.x, -profile.mid.y, -back));
    pick.copy(profile.mid).applyMatrix4(out);
  }
}
