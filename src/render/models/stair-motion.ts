import { Box3, Matrix4, Quaternion, Vector3 } from 'three';
import { CABIN_STAIRS as stair } from '../../shared/cabin.ts';
import { CabinRig, ease } from './cabin-rig.ts';
import { railTop } from './cabin-stairs.ts';
import { pulledGrip } from './luggage.ts';
import type { Model } from './library.ts';

const depth = stair.run / stair.steps, rise = stair.rise / stair.steps;
const level = (n: number) => Math.min(stair.steps, Math.max(0, n)) * rise;
const length = Math.hypot(depth, rise);
const fingers = new Matrix4().makeRotationY(-0.66).multiply(new Matrix4().makeRotationZ(-0.48));

/** Step coordinates extend a short way onto the flat at both ends. */
export function onStair(distanceFromFoot: number): number | undefined {
  const t = distanceFromFoot / length;
  const step = t < 0 ? distanceFromFoot / depth : t > stair.steps ? stair.steps + (t - stair.steps) * length / depth : t;
  return carryWeight(step) > 0 ? step : undefined;
}

/** Ease between fixed stair contacts and free walking on the landings. */
function stairWeight(t: number): number {
  return ease((Math.min(t, stair.steps - t) + 1.9) / 1.35);
}

/** Keep the roller in hand through the turn. A passenger is already
 * off the first tread while a trailing wheel is still over the steps. */
export function carryWeight(t: number): number {
  return ease((Math.min(t, stair.steps - t) + 5.8) / 2.2);
}

/** Roll on the landing, then carry upright by the retracted grip, narrow
 * edge to the handrail. Work in the actor's frame, in metres. The same
 * interpolation drives the hand bones and the telescoping handle. */
export function stairCarry(matrix: Matrix4, bag: Model, t: number, scale: number, retracted = 0): Vector3 {
  const w = carryWeight(t), { box, grip } = bag.info;
  const open = pulledGrip(bag, new Vector3()), closed = new Vector3(...grip!);
  // Add a little lift during the quarter turn so the outer wheel clears
  // the carpet while the handle is still extended.
  const target = new Vector3(-0.349 + box[2] + 0.5 * box[5] - closed.z,
    Math.max(0.81, 0.87 * scale) + 0.015 * Math.cos(t * Math.PI * 2) + 0.052 * (1 - w), 0.017);
  const turn = new Quaternion().setFromRotationMatrix(matrix);
  turn.slerp(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), -Math.PI / 2), w);
  // The upper aisle has the roller upright, its handle already shortened.
  open.lerp(closed, retracted);
  const hand = open.clone().applyMatrix4(matrix).lerp(target, w);
  const offset = open.lerp(closed, w).applyQuaternion(turn);
  matrix.makeRotationFromQuaternion(turn).setPosition(hand.sub(offset));
  return target.divideScalar(scale);
}

export class StairActor extends CabinRig {
  readonly shoes = [new Box3(), new Box3()];
  private readonly contact = new Vector3(0, Infinity, 0);
  private hem = 0;

  constructor(model: Model) {
    super(model);
    const { position, bone } = model.geometry.attributes;
    const point = new Vector3();
    for (let i = 0; i < bone.count; i++) {
      const b = bone.getX(i);
      if (b === 9) {
        // Find the underside of this hand in the rail's frame, once per outfit.
        point.fromBufferAttribute(position, i).applyMatrix4(fingers);
        if (point.y < this.contact.y) this.contact.copy(point);
      }
      if (b === 15 || b === 19) this.hem = Math.max(this.hem, position.getZ(i));
      if (b === 16 || b === 17 || b === 20 || b === 21) this.shoes[b < 18 ? 0 : 1].expandByPoint(point.fromBufferAttribute(position, i));
    }
  }

  /** Exactly one tread per step. The planted shoe stays on its tread until
   * the other foot has reached the next one. Lift before advancing the toe.
   * Reversing the path gives a heel-first clearance when coming down. */
  step(frame: number, scale: number, t: number, dir: number, hand?: Vector3, base?: Float32Array): Float32Array {
    this.sample(frame);
    const k = Math.round(t), f = t - k + 0.5, floor = level(t);
    const feet: Vector3[] = [];
    const hip = this.joint(14).add(this.joint(18)).multiplyScalar(0.5);
    // Children have much shorter shins. Move their weight over the low
    // foot on the way down so the trailing knee clears the stair edge.
    const forward = dir < 0 && this.bind[14].y < 0.65 ? 0.10 : 0;
    let height = this.bind[14].y - 0.063 - 0.031 * Math.sin(Math.PI * t) ** 2;
    for (const [i, thigh] of [14, 18].entries()) {
      const ankle = thigh + 2, shoe = this.shoes[i], offset = this.bind[ankle];
      const moving = Math.abs(k % 2) !== i;
      const at = moving ? k - 1 + 2 * ease((f - 0.18) / 0.64) : k;
      const h = moving ? level(k - 1) + (level(k) - level(k - 1)) * ease(f / 0.18)
        + (level(k + 1) - level(k)) * ease((f - 0.18) / 0.32) + 0.046 * Math.sin(f * Math.PI) ** 2 : level(k);
      const fit = Math.min(1, (depth - 0.008) / (scale * (shoe.max.z - shoe.min.z)));
      // When descending, leave a little toe overhang on the low side.
      // Otherwise the back of a loose trouser cuff can enter the riser.
      const z = (dir * (at - t) * depth + (dir < 0 ? 0.032 : 0)) / scale - fit * (shoe.max.z + shoe.min.z) / 2;
      const y = (h - floor + 0.001) / scale - shoe.min.y;
      const foot = this.pose[ankle].makeScale(1, 1, fit).setPosition(0, y, z);
      this.pose[ankle + 1].copy(foot);
      const target = offset.clone().applyMatrix4(foot);
      feet.push(target);
      const reach = this.bind[thigh].distanceTo(this.bind[thigh+1]) + this.bind[thigh+1].distanceTo(offset);
      height = Math.min(height, target.y + Math.sqrt(Math.max(0, reach * reach - (target.z - forward) ** 2)) - 0.008);
    }
    const adjust = new Matrix4().makeTranslation(-hip.x, height - hip.y, forward - hip.z);
    for (let b = 0; b < this.pose.length; b++) if (b < 14 || b >= 22) this.pose[b].premultiply(adjust);
    for (const [i, thigh] of [14, 18].entries()) {
      this.pose[thigh].copy(this.pose[0]);
      this.reach(thigh, this.bind[thigh + 2], feet[i], new Vector3(i ? -0.03 : 0.03, 0, 1));
      // Fold the long hem of a skirt toward the shin as the knee lifts.
      if (dir > 0 && this.hem > 0.22) this.pose[thigh + 1].scale(new Vector3(1, 1, 0.84));
    }
    if (hand) this.palm(true, hand, new Vector3(-0.27, -0.15, -1));
    if (this.bind[14].y > 0.65) {
      // Slide the hand on the crown, fingers pointing ahead. Follow the
      // slope past the top so the hand lifts clear as the walk blends in.
      const ahead = 0.14, h = Math.max(0, t + dir * ahead / depth) * rise;
      const touch = new Vector3(stair.half, railTop + h - floor + 0.0002, ahead).divideScalar(scale);
      const palm = this.pose[9].makeRotationX(-dir * Math.atan2(rise, depth));
      touch.sub(this.contact.clone().applyMatrix4(palm));
      palm.multiply(fingers).setPosition(touch);
      this.reach(7, this.bind[9], this.joint(9), new Vector3(0, 0.15, -1));
    }
    const result = this.finish(), amount = stairWeight(t);
    if (amount < 1) {
      const src = base ?? this.actor.poses!, start = base ? 0 : result.length * frame;
      const carry = hand ? carryWeight(t) : amount;
      for (let i = 0; i < result.length; i++) {
        const w = i >= 11 * 12 && i < 14 * 12 ? carry : amount;
        result[i] = w * result[i] + (1 - w) * src[start + i];
      }
    }
    return result;
  }
}
