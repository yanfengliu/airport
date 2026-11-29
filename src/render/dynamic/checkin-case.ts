// The right side of the check-in module has a scale, an incline and a transverse rear belt.
// Catalogue cases have different handle offsets as well as different resting faces.
import { BufferGeometry, Matrix4, Quaternion, Vector3 } from 'three';
import { DESK_FROM_PASSENGER } from '../../sim/terminal/fittings.ts';
import { distinctCorners, SupportSurface } from './support-surface.ts';
import { placement } from '../models/library.ts';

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
      pose(local,6*sample/samples,profile.mid);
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
    const t = Math.max(0, Math.min(6, age)), u = t*samples/6, a = Math.floor(u), b = Math.min(a+1, samples);
    const start = this.support(profile,a), end = this.support(profile,b);
    pose(local,t,profile.mid).elements[13] = start+(end-start)*(u-a);
    const x = sx+Math.cos(heading)*DESK_FROM_PASSENGER+Math.sin(heading)*.5;
    const y = sy+Math.sin(heading)*DESK_FROM_PASSENGER-Math.cos(heading)*.5;
    return placement(out, x, y, h, heading+Math.PI).multiply(local);
  }
}
