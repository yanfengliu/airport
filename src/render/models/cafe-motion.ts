import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { CHAIR_OUT } from '../../sim/terminal/fittings.ts';
import type { Model } from './library.ts';
import type { PassengerSeat } from './seated-pose.ts';

// Only store the outward motion. Play it in reverse to replace the mug in exactly
// the same spot and return the hand to the original seated posture.
const REACH = 12, GRIP = 1, LIFT = 11, FRAMES = REACH + GRIP + LIFT, FPS = 15;
export const CAFE_SIP_SECONDS = 4;
const HEIGHTS = [0.955, 0.985, 1.015, 1.045];
const CHILD_HEIGHT = [1];

export function cafeFrames(seat: PassengerSeat): number {
  return FRAMES * (seat === 'child' ? 1 : HEIGHTS.length);
}

// In the sitter's axes, +Z is ahead and -X is their right. The shell of the
// left mug from cafeTable is centred at (-.26, .7915, .10) in the table mesh.
const REST = new Vector3(-0.10, 0.7915, CHAIR_OUT - 0.26);
const CENTRE = new Matrix4().makeTranslation(0.26, -REST.y, REST.x);
// Roll the thumb towards the handle. Keep the wrist in line with the
// forearm as the cup tilts, instead of pointing the fingers past the rim.
const HAND = new Quaternion().setFromEuler(new Euler(-0.15, Math.PI / 2, 0))
  .multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.30));
// A shorter forearm reaches the handle by rotating the palm farther in.
const CHILD_HAND = new Quaternion().setFromEuler(new Euler(0.90, Math.PI / 2, 0, 'YXZ'));
const mouths = new WeakMap<Model, Vector3>();
const smooth = (t: number) => t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
const frames = Array.from({ length: FRAMES }, (_, i) => {
  const reach = smooth((i + 1) / REACH), progress = (i + 1 - REACH - GRIP) / LIFT;
  const lift = smooth(progress), tilt = 0.45 * smooth((progress - 0.58) / 0.42);
  // Turn the handle with the wrist as the hand rises. The mug is hexagonal so a
  // sixth-turn brings another corner of its rim right to the lower lip.
  const yaw = Math.PI / 3 * lift;
  const turn = new Quaternion().setFromEuler(new Euler(-tilt, yaw, 0));
  const table = new Matrix4().makeRotationFromEuler(new Euler(0, yaw, tilt, 'ZYX')).multiply(CENTRE);
  const rim = new Vector3(0, 0.0435, -0.045).applyAxisAngle(new Vector3(1, 0, 0), -tilt);
  // The lower lip surface sits just in front of the two mouth joints.
  const offset = new Vector3(0, -0.004, 0.006).sub(rim);
  return { reach, lift, turn, table, offset };
});

function mug(out: Vector3, mouth: Vector3, height: number, i: number): Vector3 {
  const { offset, lift } = frames[i];
  return out.copy(mouth).multiplyScalar(height).add(offset).lerp(REST, 1 - lift);
}

/** Choose a complete sip within a seated interval. Time and optional bounds are
 * absolute simulation seconds. A party's members drink at different times. */
export function cafeMotion(model: Model, time: number, serial: number, member: number, bodyScale = 1,
  since = -Infinity, until = Infinity): number {
  const poses = model.info.poses, sit = poses?.sit?.[0] ?? 0;
  if (!poses?.sip) return sit;
  const key = (Math.imul(serial, 2654435761) ^ Math.imul(member + 1, 2246822519)) >>> 0;
  const period = 16 + key % 13, shifted = time + (key >>> 8) % (period * FPS) / FPS;
  const elapsed = shifted - period * Math.floor(shifted / period), start = time - elapsed;
  if (elapsed >= CAFE_SIP_SECONDS || start < since + 0.5 || start + CAFE_SIP_SECONDS > until - 0.5) return sit;
  const n = Math.floor(Math.min(elapsed, CAFE_SIP_SECONDS - elapsed) * FPS);
  if (!n) return sit;
  const band = poses.sip[1] === FRAMES ? 0 : Math.max(0, Math.min(HEIGHTS.length - 1, Math.floor((bodyScale - 0.94) / 0.03)));
  return poses.sip[0] + band * FRAMES + Math.min(n, FRAMES) - 1;
}

const origin = new Vector3(), translation = new Matrix4();
/** Apply a sip frame to a CafeCups table-centred placement. Only the lip target
 * follows body height. The solid mug keeps its dimensions and rests on the table. */
export function placeCafeCup(out: Matrix4, at: Matrix4, model: Model, frame: number, bodyScale = 1): Matrix4 {
  out.copy(at);
  const sip = model.info.poses?.sip, mouth = mouths.get(model);
  if (!sip || !mouth || frame < sip[0] || frame >= sip[0] + sip[1]) return out;
  const i = (frame - sip[0]) % FRAMES;
  if (!frames[i].lift) return out;
  const p = mug(origin, mouth, bodyScale, i);
  return out.multiply(translation.makeTranslation(p.z - CHAIR_OUT, p.y, -p.x)).multiply(frames[i].table);
}

/** Seat the inside of the thumb at the handle, leaving room under the fingers
 * and cuff for the table. The installed hands and coat sleeves differ in size. */
function grip(model: Model, wrist: Vector3, height: number, child: boolean): Vector3 {
  const { position, bone } = model.geometry.attributes, v = new Vector3();
  const hand: Vector3[] = [];
  let lowest = 0;
  for (let i = 0; i < position.count; i++) if (bone.getX(i) === 13) {
    v.fromBufferAttribute(position, i).sub(wrist).applyQuaternion(child ? CHILD_HAND : HAND).multiplyScalar(height);
    hand.push(v.clone());
    lowest = Math.min(lowest, v.y);
  }
  // Contact has to be inside the 48 mm high handle. A fixed offset can
  // send the nearest point above it, particularly on a thick sleeve.
  const up = Math.max(0.024, -0.019 - lowest);
  const back = child ? 0.07 : 0.096;
  let cost = Infinity;
  const contact = new Vector3();
  for (const p of hand) {
    if (p.y + up > 0.025) continue;
    // Prefer the middle of the handle so a traveller a little taller than
    // the band's nominal height still makes contact at the table.
    const score = Math.abs(p.z - back) - p.x + 1.5 * Math.max(0, p.y + up - 0.013);
    if (score < cost) { contact.copy(p); cost = score; }
  }
  return new Vector3(-0.052 - contact.x, up, -contact.z);
}

/** Bake once per passenger model, after fitting the seated legs. Only the right
 * arm, head and face change. The shoulder and the entire seated base stay put. */
export function fitCafeMotion(model: Model, rest: readonly Vector3[], seat: PassengerSeat): void {
  const atlas = model.poses!, poses = model.info.poses!, stride = rest.length * 12;
  const src = poses.sit[0] * stride;
  const read = (b: number) => {
    const k = src + b * 12;
    return new Matrix4().set(atlas[k], atlas[k+1], atlas[k+2], atlas[k+3],
      atlas[k+4], atlas[k+5], atlas[k+6], atlas[k+7], atlas[k+8], atlas[k+9], atlas[k+10], atlas[k+11], 0, 0, 0, 1);
  };
  const seated = rest.map((p, b) => p.clone().applyMatrix4(read(b)));
  const mouth = seated[29].clone().lerp(seated[30], 0.5);
  mouths.set(model, mouth);
  const child = seat === 'child', arc = child ? new Vector3(-0.032, 0.060, 0) : new Vector3(-0.065, 0.115, -0.02);
  const head = seated[5], shoulder = seated[11];
  const upper = rest[11].distanceTo(rest[12]), lower = rest[12].distanceTo(rest[13]);
  const elbowOut = child ? new Vector3(-0.28, -0.12, -0.24) : new Vector3(-0.26, -0.25, -0.25);
  const hand = new Quaternion().setFromRotationMatrix(read(13));
  const face = [5, ...rest.slice(22).map((_, i) => i + 22)].map(b => [b, read(b)] as const);
  let dst = poses.sip[0] * stride;
  const write = (b: number, matrix: Matrix4) => {
    for (let i = 0; i < 12; i++) atlas[dst + b * 12 + i] = matrix.elements[(i % 4) * 4 + Math.floor(i / 4)];
  };
  const aim = (b: number, from: Vector3, to: Vector3) => {
    const q = new Quaternion().setFromUnitVectors(seated[b+1].clone().sub(seated[b]).normalize(), to.clone().sub(from).normalize());
    const p = seated[b];
    write(b, new Matrix4().makeRotationFromQuaternion(q).setPosition(from)
      .multiply(new Matrix4().makeTranslation(-p.x, -p.y, -p.z)).multiply(read(b)));
  };
  for (const height of child ? CHILD_HEIGHT : HEIGHTS) {
    const handle = grip(model, rest[13], height, child);
    for (const [i, { reach, lift, turn }] of frames.entries()) {
      atlas.copyWithin(dst, src, src + stride);
      // Look down at the handle during the reach and up again as the cup rises.
      const nod = new Matrix4().makeRotationX(0.17 * (reach - lift)).setPosition(head)
        .multiply(new Matrix4().makeTranslation(-head.x, -head.y, -head.z));
      for (const [b, original] of face) write(b, new Matrix4().multiplyMatrices(nod, original));
      const wrist = mug(new Vector3(), mouth, height, i).add(handle.clone().applyQuaternion(turn)).divideScalar(height)
        .lerp(seated[13], 1 - reach).addScaledVector(arc, Math.sin(Math.PI * reach));
      // Intersect the upper and lower arm spheres. The elbow follows its seated
      // bend, easing outward as the wrist clears the table edge.
      const axis = wrist.clone().sub(shoulder), d = axis.length();
      axis.normalize();
      const along = (upper * upper - lower * lower + d * d) / (2 * d);
      const across = Math.sqrt(Math.max(0, upper * upper - along * along));
      const bend = seated[12].clone().sub(shoulder).lerp(elbowOut, reach);
      bend.addScaledVector(axis, -bend.dot(axis)).normalize();
      const elbow = shoulder.clone().addScaledVector(axis, along).addScaledVector(bend, across);
      aim(11, shoulder, elbow);
      aim(12, elbow, wrist);
      const q = hand.clone().slerp(turn.clone().multiply(child ? CHILD_HAND : HAND), reach);
      const r = rest[13];
      write(13, new Matrix4().makeRotationFromQuaternion(q).setPosition(wrist)
        .multiply(new Matrix4().makeTranslation(-r.x, -r.y, -r.z)));
      dst += stride;
    }
  }
}
