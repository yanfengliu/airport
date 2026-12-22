import { Box3, BufferGeometry, Euler, Matrix4, Quaternion, Vector3 } from 'three';
import type { Model } from './library.ts';
import { sampleRow, type RowSample } from './cabin-motion.ts';
import { beltAngle, beltRadius, claspParts, type Clasp } from './cabin-belts.ts';
import { ease, orientLimb, readBone, writeBone } from './cabin-rig.ts';
import { RestHand, type Rest } from './cabin-rest.ts';

const c = Math.cos(beltAngle), s = Math.sin(beltAngle);
const aim = new Vector3(0, c, s);

// Work in the baked seated rest frame (X left, Y up, Z forward).
// Cuff faces can straddle the hand joint. Keep the sleeve on the
// forearm while the hand pivots inside it. Only the bone index changes.
function gestureModel(model: Model) {
  const geometry = new BufferGeometry().setIndex(model.geometry.index);
  for (const [id, a] of Object.entries(model.geometry.attributes)) geometry.setAttribute(id, a);
  const { position, bone, slot } = model.geometry.attributes;
  const joints = bone.clone();
  for (const hand of [9, 13]) {
    let far = -1, skin = -1;
    for (let i = 0; i < bone.count; i++) if (bone.getX(i) === hand && position.getZ(i) > far) {
      far = position.getZ(i); skin = slot.getX(i);
    }
    for (let i = 0; i < bone.count; i++) if (bone.getX(i) === hand && slot.getX(i) !== skin) joints.setX(i, hand - 1);
  }
  geometry.setAttribute('bone', joints);
  return { ...model, geometry };
}

// The lower convex outline of a curled palm in the plane of the belt.
// Each outfit has a different wrist location and hand shape.
interface Pad { x: number; y: number; }
function underside(points: Vector3[], roll: Quaternion, narrow: number, finger: Vector3) {
  const outline: Pad[] = [];
  const v = new Vector3();
  for (const p of points) {
    v.subVectors(p, finger).applyQuaternion(roll);
    outline.push({ x: v.x * narrow, y: v.dot(aim) });
  }
  outline.sort((a, b) => a.x - b.x || a.y - b.y);
  const hull: Pad[] = [];
  for (const p of outline) {
    if (hull.at(-1)?.x === p.x) continue;
    while (hull.length > 1) {
      const a = hull.at(-2)!, b = hull.at(-1)!;
      if ((b.y - a.y) * (p.x - b.x) < (p.y - b.y) * (b.x - a.x)) break;
      hull.pop();
    }
    hull.push(p);
  }
  return hull;
}

// Lower the hand until the first contact, allowing 1 mm for rounding.
// The gap between a palm segment and a metal edge is linear, so its
// minimum lies at an end of their common span. Include the raised lip.
function clearance(pad: Pad[], at: number, size: number, clasp: Clasp) {
  const { gap, raised, lever, fit } = clasp;
  const floor = beltRadius + raised;
  let height = floor + 0.0012;
  function edge(x: number, y: number, right: number, high: number) {
    if (right <= x) return;
    for (let i = 1; i < pad.length; i++) {
      const a = pad[i - 1], b = pad[i];
      const start = at + a.x * size, end = at + b.x * size;
      if (start > right) break;
      if (end < x) continue;
      const left = Math.max(start, x), last = Math.min(end, right);
      const slope = (high - y) / (right - x);
      const bottom = (b.y - a.y) / (b.x - a.x) / fit;
      const u = slope > bottom ? last : left;
      height = Math.max(height, y + slope * (u - x) - a.y * size / fit - bottom * (u - start));
    }
  }
  claspParts((x, y, length, _width, thickness, _colour, angle = 0) => {
    if (y <= floor) return;
    const a = Math.cos(angle), b = Math.sin(angle), w = length / 2, d = thickness / 2;
    edge(x - w * a - d * b, y - w * b + d * a, x + w * a - d * b, y + w * b + d * a);
    if (b > 0) edge(x + w * a - d * b, y + w * b + d * a, x + w * a + d * b, y + w * b - d * a);
  }, gap, raised, lever);
  return (height + 0.001) * fit;
}

function measure(model: Model, hand: number, side: number) {
  const { position, bone } = model.geometry.attributes;
  const child = model.info.poses!.sit[1] === 1;
  // Fit a sloping plane to the front corner of the jacket below the elbow.
  let wall = 0.216;
  for (const i of model.geometry.index!.array) {
    if (bone.getX(i) > 2 || position.getY(i) < 0.68 || position.getY(i) > 0.858) continue;
    wall = Math.max(wall, position.getZ(i) + 0.6 * side * position.getX(i) - 0.32 * (position.getY(i) - 0.743) + 0.009);
  }
  const points: Vector3[] = [], sleeve: Vector3[] = [];
  for (let i = 0; i < bone.count; i++) {
    const joint = bone.getX(i);
    if (joint === hand - 1) sleeve.push(new Vector3().fromBufferAttribute(position, i));
    if (joint === hand) points.push(new Vector3().fromBufferAttribute(position, i));
  }
  const p = new Vector3(), tip = new Vector3();
  let best = Infinity, roll = new Quaternion(), finger = new Vector3(), narrow = 1, width = 0;
  // Try five wrist turns once per outfit. Close the simplified mitten
  // until the gripping hand fits inside a 102 mm projected width at size 1.
  // Scale reference only: FAA HF-STD-001B, measurement 45 (hand breadth).
  for (const bend of [0.46, 0.60, 0.74, 0.88, 0.32]) {
    const turn = new Quaternion().setFromEuler(new Euler(1.33, 0.27 * side, -bend * side, 'YXZ'));
    let min = Infinity, inside = Infinity, outside = -Infinity, back = Infinity;
    for (const v of points) {
      p.copy(v).applyQuaternion(turn);
      const dot = p.dot(aim);
      if (dot < min) { tip.copy(p); min = dot; }
      inside = Math.min(inside, p.x * side);
      outside = Math.max(outside, p.x * side);
      back = Math.min(back, p.z);
    }
    const k = Math.min(1, (child ? 0.086 : 0.102) / (outside - inside));
    const inner = k * (tip.x * side - inside);
    const score = Math.max(0, inner - 0.025) + Math.max(0, tip.z - back - 0.037) + 0.002 * (1 - k);
    if (score >= best) continue;
    best = score;
    finger.copy(tip).applyQuaternion(turn.clone().invert());
    roll.copy(turn);
    narrow = k; width = inner;
  }
  const edge = Math.min(...points.map(p => p.z)) + (child ? 0.017 : 0.024);
  const wrist = new Box3().setFromPoints(points.filter(p => p.z < edge)).getCenter(new Vector3());
  return { rings: [] as Ring[], roll, finger, width, narrow, side, hand, child, wrist, sleeve, wall, pad: underside(points, roll, narrow, finger) };
}
type Arm = ReturnType<typeof measure>;
interface Ring {
  centre: Vector3;
  joint: number;
  amount: number;
}

/** Follow the two rings of vertices connected to each palm. Give them
 * separate shader joints so they can share the twist without pulling
 * the sleeve through the skin. The positions and indices stay shared. */
function wristRings(geometry: BufferGeometry, hand: number, joint: number): Ring[] {
  const { position, bone } = geometry.attributes;
  const indices = geometry.index!.array;
  const rings: Ring[] = [];
  let front = hand;
  for (const amount of [0.69, 0.30]) {
    const next = new Set<number>();
    for (let i = 0; i < indices.length; i++) {
      const a = indices[i], b = indices[i % 3 === 2 ? i - 2 : i + 1];
      if (bone.getX(a) === front && bone.getX(b) === hand - 1) next.add(b);
      if (bone.getX(b) === front && bone.getX(a) === hand - 1) next.add(a);
    }
    if (!next.size) break;
    const bounds = new Box3(), p = new Vector3();
    for (const i of next) {
      bone.setX(i, joint);
      bounds.expandByPoint(p.fromBufferAttribute(position, i));
    }
    rings.push({ joint, amount, centre: bounds.getCenter(p) });
    front = joint++;
  }
  return rings;
}

function twist(row: Float32Array, rings: Ring[], arm: Matrix4, palm: Matrix4): void {
  const a = new Quaternion(), b = new Quaternion();
  const u = new Vector3(), v = new Vector3(), start = new Vector3(), end = new Vector3();
  arm.decompose(start, a, u);
  palm.decompose(end, b, v);
  const q = new Quaternion(), size = new Vector3(), ring = new Matrix4();
  for (const { centre, amount, joint } of rings) {
    // Interpolate the centre in position, but rotate the cross-section.
    // A straight matrix blend pinches the forearm on tight turns.
    start.copy(centre).applyMatrix4(arm).lerp(end.copy(centre).applyMatrix4(palm), amount);
    ring.compose(start, q.slerpQuaternions(a, b, amount), size.lerpVectors(u, v, amount));
    ring.multiply(new Matrix4().makeTranslation(-centre.x, -centre.y, -centre.z));
    writeBone(row, joint, ring);
  }
}

/** One scratch pose per outfit. CabinActors copies it before the next rider. */
export class SeatGestures {
  readonly model: Model;
  private readonly source: Model;
  private readonly arms: Arm[];
  readonly rest: RestHand[] = [];
  private readonly row: Float32Array;

  constructor(source: Model) {
    this.source = source;
    const fitted = gestureModel(source);
    // Measure the whole sleeve first, then split off its moving skin.
    this.arms = [measure(fitted, 9, 1), measure(fitted, 13, -1)];
    let bones = source.info.bones!;
    for (const arm of this.arms) {
      arm.rings = wristRings(fitted.geometry, arm.hand, bones);
      bones += arm.rings.length;
    }
    if (fitted.geometry.hasAttribute('portrait')) for (const arm of this.arms) {
      this.rest.push(new RestHand(fitted.geometry, source.info.id, arm, bones));
      bones += 2;
    }
    this.row = new Float32Array(12 * bones);
    this.model = { ...fitted, poses: this.row, info: { ...source.info, bones } };
  }

  sample(frame: number, size: number, clasp?: Clasp, sample?: RowSample, rest?: Rest, amount = 1): Float32Array {
    const stride = 12 * this.source.info.bones!;
    if (sample) sampleRow(this.source,sample,this.row);
    else this.row.set(this.source.poses!.subarray(frame * stride, (frame + 1) * stride));
    if (clasp) fasten(this.arms, this.row, size, clasp);
    for (let i = 0; i < this.arms.length; i++) {
      const { hand, rings } = this.arms[i];
      const fingers = this.rest[i];
      if (!clasp && rest && fingers?.place(this.row, frame, rest[i], amount)) continue;
      fingers?.close(this.row);
      if (clasp) twist(this.row, rings, readBone(this.row, hand - 1), readBone(this.row, hand));
      else {
        const wrist = this.row.subarray(12 * (hand - 1), 12 * hand);
        for (const { joint } of rings) this.row.set(wrist, 12 * joint);
      }
    }
    return this.row;
  }
}

// Orient the seated limb between its two new joint positions. Stretch
// only along the bone, then gather the fabric at the tucked elbow.
function link(pose: Float32Array, b: number, a: Vector3, v: Vector3, start: Vector3, end: Vector3) {
  const base = readBone(pose, b);
  const pivot = a.clone().applyMatrix4(base);
  const bone = v.clone().applyMatrix4(base).sub(pivot), toward = end.clone().sub(start);
  return orientLimb(new Matrix4(), pivot, start, bone, toward).multiply(base);
}

function foldSleeve(m: Matrix4, wrist: Vector3, armFit: Arm, size: number, rim: number, weight: number) {
  const e = m.elements;
  const { side, sleeve: points, wall } = armFit;
  // Keep the cuff on the wrist as the elbow draws back, clear of the
  // rising band, the jacket and the next seat. Ease in from the lap.
  let arm = 1, down = 1, deep = 1;
  const p = new Vector3();
  const limit = 0.231 / size;
  const floor = Math.min(rim / size, wrist.y - 0.026);
  for (const point of points) {
    p.copy(point).applyMatrix4(m);
    if (side * p.x > limit) arm = Math.min(arm, (limit - side * wrist.x) / (side * (p.x - wrist.x)));
    if (p.y < floor && p.y < wrist.y) down = Math.min(down, (wrist.y - floor) / (wrist.y - p.y));
  }
  down = 1 + (down - 1) * ease(weight / 0.50);
  for (const i of [0, 4, 8]) { e[i] *= arm; e[i + 1] *= down; }
  e[12] = wrist.x + (e[12] - wrist.x) * arm; e[13] = wrist.y + (e[13] - wrist.y) * down;
  for (const point of points) {
    p.copy(point).applyMatrix4(m);
    const min = Math.min(0.196, wall + 0.32 * (p.y - 0.45 / size - 0.293) - 0.6 * side * p.x);
    if (p.z < min && p.z < wrist.z) deep = Math.min(deep, (wrist.z - min) / (wrist.z - p.z));
  }
  deep = 1 + (Math.max(0.29, deep) - 1) * ease(weight / 0.28);
  for (const i of [2, 6, 10]) e[i] *= deep;
  e[14] = wrist.z + (e[14] - wrist.z) * deep;
}

/** Only the live actor owns this pose row. Movement reverses for arrival,
 * with the right hand also following the end of the hinged lever. */
function fasten(arms: Arm[], pose: Float32Array, size: number, clasp: Clasp) {
  const { gap, lever, progress: phase } = clasp;
  for (const arm of arms) {
    const { hand, side, child, roll, finger, width, narrow, wrist, pad } = arm;
    const t = ease((phase - (side === 1 ? 0.035 : 0)) / 0.25) * ease((1 - phase - (side === 1 ? 0 : 0.05)) / 0.24);
    if (!t) continue;
    const rest = readBone(pose, hand);
    const r = new Quaternion().setFromRotationMatrix(rest).slerp(roll, t);
    const grip = finger.clone().applyMatrix4(rest);
    // The two hands start a fraction apart. Follow the lever on release.
    const pick = side > 0 ? 0.041 : 0.033 - (Math.cos(lever) * 0.05 - Math.sin(lever) * 0.0025) * ease(lever / 0.25);
    const x = Math.max(0.004 + width * size, gap + pick);
    const top = clearance(pad, side * x, size, clasp);
    const target = new Vector3(side * x, 0.45 + c * top - s * 0.018, s * top + c * 0.018).divideScalar(size);
    const arc = 4 * t * (1 - t);
    grip.lerp(target, t);
    grip.y += 0.066 * arc;
    grip.z += 0.016 * arc;
    const palm = new Matrix4().makeScale(1 + (narrow - 1) * t, 1, 1)
      .multiply(new Matrix4().makeRotationFromQuaternion(r)).setPosition(grip)
      .multiply(new Matrix4().makeTranslation(-finger.x, -finger.y, -finger.z));
    writeBone(pose, hand, palm);
    const rim = 0.45 + (beltRadius + 0.002 + clasp.raised) * c * clasp.fit + 0.026 * s;
    const elbow = new Vector3(side * (child ? 0.130 : 0.164), child ? 0.684 : 0.73, child ? 0.123 : 0.18);
    const upper = readBone(pose, hand - 2);
    const shoulder = new Vector3(side * (child ? 0.130 : 0.162), child ? 0.874 : 0.974, 0.060);
    const cuff = wrist.clone().applyMatrix4(palm);
    const start = elbow.clone().applyMatrix4(rest);
    const hinge = start.clone();
    if (!child) {
      const axis = cuff.clone().sub(start);
      const length = wrist.distanceTo(elbow);
      const back = Math.sqrt(Math.max(0.075 ** 2, length ** 2 - axis.x ** 2 - axis.y ** 2));
      hinge.z -= Math.min(t * 0.069, Math.max(0, back - axis.z));
      hinge.x += side * t * 0.020;
      hinge.y += t * 0.004;
    }
    const forearm = link(pose, hand - 1, elbow, wrist, hinge, cuff);
    foldSleeve(forearm, cuff, arm, size, rim, t);
    writeBone(pose, hand - 1, forearm);
    hinge.copy(elbow).applyMatrix4(forearm);
    const sleeve = link(pose, hand - 2, elbow, shoulder, hinge, shoulder.clone().applyMatrix4(upper));
    const e = sleeve.elements;
    for (const j of [0, 4, 8]) e[j] *= 1 - 0.18 * t;
    e[12] = hinge.x - (e[0] * elbow.x + e[4] * elbow.y + e[8] * elbow.z);
    writeBone(pose, hand - 2, sleeve);
  }
}
