import { Matrix4, Quaternion, Vector3 } from 'three';
import { CABIN_STAIRS } from '../../shared/cabin.ts';
import type { CabinRoute } from '../../sim/terminal/cabin-route.ts';
import { CEILING, LIGHT_DEPTH } from './cabin-bin.ts';
import { type CabinRig, ease } from './cabin-rig.ts';
import { pulledGrip } from './luggage.ts';
import type { Model } from './library.ts';

// The sill liner starts at 1.980 m, the low stair lamp at 1.983 m.
// Leave 8 mm at the entrance and a more comfortable 24 mm in the aisle.
const SILL_LIMIT = 1.972, AISLE_LIMIT = CEILING - LIGHT_DEPTH - 0.024;
export function aisleHeadroom(route: CabinRoute, distance: number): number {
  const straight = route.legs.at(-1)!;
  const clear = distance - straight.start;
  let entrance = clear / 1.1;
  if (route.seat.deck) {
    // Facing forward to disembark, the brim reaches the low landing
    // light before the wearer's feet. Allow for the tilted hat too.
    const lampEnd = route.legs[4].x - CABIN_STAIRS.vestibule;
    const x = straight.x - clear;
    entrance = (lampEnd - x - 0.31) / 0.94;
  }
  const room = ease(Math.min(entrance, (route.length - distance) / 1.1));
  return SILL_LIMIT + (AISLE_LIMIT - SILL_LIMIT) * room;
}

const straight = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI);
const fits = new WeakMap<Model, { crown: number; hat: number[]; width: number[]; depth: number[]; hem: number }>();
// The bulky winter hood, wide coat hems and backpacks are attached to
// different bones. Measure each mesh once instead of assigning by name.
function fittings(model: Model) {
  const known = fits.get(model);
  if (known) return known;
  const { bone, position } = model.geometry.attributes;
  const width = [0, 0, 0, 0], depth = [0, 0, 0, 0];
  let crown = 0, hem = Infinity;
  const hat: number[] = [];
  for (let i = 0; i < position.count; i++) {
    const b = bone.getX(i), z = Math.abs(position.getZ(i));
    if (b < 4) {
      width[b] = Math.max(width[b], Math.abs(position.getX(i)));
      depth[b] = Math.max(depth[b], z);
    }
    if (b >= 14 && b <= 19 && (z > 0.22 || Math.abs(position.getX(i)) > 0.226)) hem = Math.min(hem, position.getY(i));
    const y = position.getY(i);
    crown = Math.max(crown, y);
    if (y > 1.67 && (b === 5 || b >= 22)) hat.push(y, position.getZ(i));
  }
  const fit = { crown, hat, width, depth, hem };
  fits.set(model, fit);
  return fit;
}

const floorPoint = new Vector3();
const phase01 = (f: number) => f - Math.floor(f);

/** A short, continuous pace suits a narrow aisle. Phase is the number of
 * strides, not seconds, so the supporting foot stays put if the file waits. */
export function aisleStride(size: number): number {
  return 0.634 * size;
}

/** Upright on the casters, centre about 7 cm right of the spine. Pull the bar
 * in enough to meet the palm, including on the way up from the bridge tilt. */
function upright(rig: CabinRig, scale: number, bag: Model, matrix: Matrix4, amount: number, across: number, beside: number) {
  const { box, grip } = bag.info;
  const open = pulledGrip(bag, new Vector3());
  const hand = new Vector3(-0.075 + box[0] + box[3]/2 - open.x,
    Math.min(0.962, 0.933 * scale * rig.bind[11].y / 1.343 + (rig.bind[11].y < 1.25 ? 0.039 : 0)), -0.302 * (1 - beside) + box[2] - open.z);
  // On the bridge a swinging foot can reach 30 cm off centre.
  // Leave another 18 cm for half the width of the case.
  hand.x = -0.50 + (hand.x + 0.50) * across;
  const to = open.clone().applyMatrix4(matrix).lerp(hand, amount);
  const q = new Quaternion().setFromRotationMatrix(matrix).slerp(straight, amount);
  matrix.makeRotationFromQuaternion(q);
  const m = matrix.elements;
  let floor = box[1];
  if (amount < 1) {
    // During the half-turn either wheel can be lower. The final upright
    // case has a known contact plane and needs no vertex pass.
    floor = Infinity;
    const xyz = bag.geometry.attributes.position;
    for (let i = 0; i < xyz.count; i++) {
      floorPoint.fromBufferAttribute(xyz, i);
      floor = Math.min(floor, m[1]*floorPoint.x + m[5]*floorPoint.y + m[9]*floorPoint.z);
    }
  }
  const moved = open.applyQuaternion(q);
  const slide = new Vector3(0, pulledGrip(bag, floorPoint).y - grip![1], 0).applyQuaternion(q);
  const retract = Math.max(0, Math.min(1, (moved.y - floor - to.y) / slide.y));
  matrix.setPosition(to.sub(moved.addScaledVector(slide, -retract)));
  return { hand: hand.divideScalar(scale), retract };
}

interface AisleFit {
  /** The three stages of moving a roller in from the bridge. */
  across?: number;
  tilt?: number;
  beside?: number;
  headroom?: number;
  /** Stop or resume from the same stance in a queue. Gather the feet only at the row. */
  stride?: number;
  remaining?: number;
}

/** The ordinary travel matrix is in actor-local metres, facing +Z. Use the
 * same short pace behind a roller even if this passenger has no bag. */
export function aisleMotion(rig: CabinRig, frame: number, size: number, bag: Model | undefined,
  matrix: Matrix4, amount: number, phase?: number, fitAt: AisleFit = {}): { pose: Float32Array; retract: number } {
  const { across = 1, tilt = amount, beside = 0, headroom = SILL_LIMIT } = fitAt;
  rig.sample(frame);
  if (amount <= 0) return { pose: rig.finish(), retract: 0 };
  const { pose: bones, bind } = rig;
  const [first, count] = rig.actor.info.poses![bag ? 'pullRight' : 'walk'];
  const moving = fitAt.stride !== undefined || (frame >= first && frame < first + count);
  const cycle = moving ? phase01(phase ?? ((frame - first) / count)) : 0;
  const child = bind[14].y < 0.65;
  const step = aisleStride(size) / (2 * size) * (child ? 0.76 : 1);
  const spread = moving ? ease((fitAt.remaining ?? Infinity) / (step * size * 1.35)) : 0;
  const effort = (fitAt.stride ?? 1) * spread;
  const swing = effort * Math.cos(2 * Math.PI * cycle);
  const fit = fittings(rig.actor);
  const heading = (bag ? -0.126 : 0) + 0.042 * swing;
  // A stance lasts half a stride. Move the shoe back at the same speed
  // as the root advances, then lift it on the return. Centre the adult
  // step between the roller behind and the next one ahead (30 mm each).
  const at = phase01(2 * cycle), left = cycle < 0.5;
  const offset = child ? 0.018 : 0.0115;
  const planted = spread * (step * (0.5 - at) - offset) + (1 - spread) * (left ? 0.027 : -0.044);
  const returning = spread * (step * (ease(at) - 0.5) - offset) + (1 - spread) * (left ? -0.044 : 0.027);
  const rise = effort * (child ? 0.054 : 0.074) * Math.sin(Math.PI * at) ** 2;
  let height = bind[14].y - 0.022 - 0.029 * swing * swing;
  // Bend at the neck before lowering the hips under the door frame.
  // A brim can become the highest point as the wearer looks down.
  let pitch = 0, crown = fit.crown;
  const pivot = bind[4].y, limit = headroom / size;
  if (!child && crown * size > SILL_LIMIT && headroom < AISLE_LIMIT) {
    const open = (headroom - SILL_LIMIT) / (AISLE_LIMIT - SILL_LIMIT);
    const tuck = 0.52 * (1 - Math.exp(-(crown * size - SILL_LIMIT) / 0.015));
    // Straighten the legs first. Keep the chin down until the brim clears.
    pitch = tuck * (1 - open ** 2);
    const c = Math.cos(pitch), s = Math.sin(pitch);
    crown = 0;
    for (let j = 0; j < fit.hat.length; j += 2) {
      crown = Math.max(crown, pivot + c * (fit.hat[j] - pivot) - s * fit.hat[j + 1]);
    }
  }
  if (!child) {
    // Reznick et al., level walk at 0.8 m/s (doi:10.6084/m9.figshare.14558184).
    // About 5 degrees at contact, 12 on loading, then straighten over the foot.
    // Fit hip height to both leg lengths, including the turn to pull a bag.
    const load = at < 0.24 ? ease(at / 0.24) : 1 - ease((at - 0.24) / 0.54);
    const bend = 0.081 + effort * 0.132 * load;
    const thigh = bind[14].distanceTo(bind[15]), shin = bind[15].distanceTo(bind[16]);
    const span2 = thigh * thigh + shin * shin + 2 * thigh * shin * Math.cos(bend);
    const turn = (left ? 1 : -1) * Math.sin(heading) * bind[14].x;
    height = Math.min(
      bind[16].y + Math.sqrt(span2 - (planted + offset + turn) ** 2),
      bind[16].y + rise + Math.sqrt(span2 - (returning + offset - turn) ** 2),
      bind[14].y + limit - crown,
    );
  }
  const torso = new Matrix4().makeRotationY(heading).setPosition(0, height, child ? 0 : -offset)
    .multiply(new Matrix4().makeTranslation(0, -bind[14].y, 0));
  for (let b = 0; b < bones.length; b++) bones[b].copy(torso);
  if (pitch) {
    const nod = torso.clone().multiply(new Matrix4().makeTranslation(0, pivot, 0))
      .multiply(new Matrix4().makeRotationX(pitch)).multiply(new Matrix4().makeTranslation(0, -pivot, 0));
    for (let b = 4; b < bones.length; b++) if (b <= 5 || b >= 22) bones[b].copy(nod);
  }
  for (const thigh of [14, 18]) {
    const ankle = thigh + 2, stance = (thigh === 14) === left;
    const lift = stance ? 0 : rise;
    const z = stance ? planted : returning;
    bones[ankle].makeTranslation(0, lift, z);
    bones[ankle + 1].copy(bones[ankle]);
    rig.reach(thigh, bind[ankle], rig.joint(ankle), new Vector3(thigh === 18 ? -0.018 : 0.018, 0, 1));
    if (fit.hem < Infinity) {
      // The waistband follows the hips, but the hem swings with the thigh.
      // Keep short jackets round enough to cover the waistband. Long coats
      // still need the deeper tuck to clear the roller at the knees.
      const jacket = fit.hem > (bind[thigh].y + bind[thigh + 1].y) / 2;
      // The lowered hand passes the flared edge rather than the waist.
      bones[thigh].scale(new Vector3(child ? 0.84 : 0.76, 1, jacket ? 0.84 : 0.56));
      bones[thigh + 1].scale(new Vector3(0.84, 1, 0.56));
    }
  }
  // Ease soft clothing inwards around the bins and tuck both elbows in.
  for (let b = 0; b < 4; b++) {
    const w = fit.width[b], d = fit.depth[b];
    bones[b].scale(new Vector3(Math.min(1, (0.214 / size - d * 0.144) / w), 1,
      Math.min(1, (0.275 / size - w * 0.143) / d)));
  }
  const reach = bag && tilt ? upright(rig, size, bag, matrix, tilt, across, beside) : undefined;
  if (child && !bag) {
    // A child's short forearm folds into the flared shirt when reaching
    // forward. Let the hand swing beside the waist with the elbow out.
    for (const shoulder of [7, 11]) {
      const side = shoulder === 7 ? 1 : -1;
      const hand = new Vector3(side * 0.195, 0.59, 0.08 - side * 0.035 * swing);
      rig.palm(side < 0, hand, new Vector3(side * 0.4, -0.16, -1));
      // The resting arm lies along local X. Narrow the sleeve and hand
      // around that line without shortening either bone or moving a joint.
      const width = 0.60;
      for (let b = shoulder; b <= shoulder + 2; b++) {
        const e = bones[b].elements, { y, z } = bind[b];
        e[12] += (1 - width) * (e[4] * y + e[8] * z);
        e[4] *= width;
        e[8] *= width;
      }
    }
  } else {
    const shoulder = bind[11].y;
    const span = child ? 0.58 : shoulder < 1.25 ? 0.85 : 1;
    for (const side of [-1, 1]) {
      const pulling = side < 0 && bag;
      // Tuck the sleeves around the shoulder line. A free hand needs
      // its own space beside the coat in the narrowest aisle.
      // On a fitted garment let the cap of the free sleeve overlap
      // the shoulder. Tuck at the elbow instead of flattening the cap.
      const cloth = !!rig.actor.neck;
      const width = Math.min(1, (pulling || child ? .663 : cloth ? .62 : .42) / size);
      const outward = child ? .018 : (pulling ? .035 : cloth ? .052 : .094) / size;
      let hand: Vector3, bend: Vector3;
      if (pulling) {
        hand = reach?.hand ?? new Vector3(-0.141, shoulder * 0.714, (0.226 + 0.030 * swing) * span);
        bend = new Vector3(-0.15, 0, -1);
      } else if (child) {
        hand = new Vector3(0.145, shoulder * 0.714, (0.226 - 0.030 * swing) * span);
        bend = new Vector3(0.08, -0.4, -1);
      } else {
        // Pendulum opposite the foot on this side. Derive the radius
        // from both bones and a soft elbow instead of fixing palm height.
        const joint = side > 0 ? 7 : 11;
        const base = rig.joint(joint);
        const upper = bind[joint].distanceTo(bind[joint + 1]);
        const lower = bind[joint + 1].distanceTo(rig.palms[Number(side < 0)]);
        const lead = -side * swing;
        const angle = 0.415 + 0.145 * lead;
        const flex = 0.82 + 0.025 * lead;
        const length2 = upper * upper + lower * lower + 2 * upper * lower * Math.cos(flex);
        const x = side * (0.208 - 0.007 * lead) / size;
        const dx = (x - side * outward) / width - base.x;
        const radius = Math.sqrt(Math.max(0, length2 - dx * dx));
        hand = new Vector3(x, base.y - radius * Math.cos(angle), radius * Math.sin(angle) - offset);
        bend = new Vector3(side * 0.21, 0, -1);
      }
      hand.x = (hand.x - side * outward) / width;
      rig.palm(side < 0, hand, bend);
      const first = side > 0 ? 6 : 10;
      for (let b = first; b < first + 4; b++) {
        const e = bones[b].elements;
        for (const i of [0, 4, 8, 12]) e[i] *= width;
        e[12] += side * outward;
      }
    }
  }
  const pose = rig.finish();
  if (amount < 1 || (bag && tilt < 1)) {
    const clip = rig.actor.poses!, offset = frame * pose.length;
    // Tuck the coat before moving the case in. Its gripping hand must
    // travel at exactly the same rate as the handle.
    const early = 1 - (1 - amount) ** 2;
    for (let i = 0; i < pose.length; i++) {
      const w = bag && i >= 10 * 12 && i < 14 * 12 ? tilt : early;
      pose[i] = w * pose[i] + (1 - w) * clip[offset + i];
    }
  }
  return { pose, retract: reach?.retract ?? 0 };
}
