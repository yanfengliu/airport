// Fit a traveller to the moving case. Work in the coordinates of the
// locker until both palm targets are known, then solve in the actor rig.
import { Matrix4, Vector3 } from 'three';
import { type Bay, SHELF } from './cabin-bin.ts';
import { type CabinRig } from './cabin-rig.ts';
import { approachLid, reachLocker } from './bin-arms.ts';
import { bendUnderLid, clearAisle, handTip, plant } from './bin-clearance.ts';
import { binLift, progress } from './bin-lift.ts';
import { pulledGrip } from './luggage.ts';
import type { Model } from './library.ts';

const mix = (a: number, b: number, amount: number) => a + (b - a) * amount;

// The three styles have different shoulders, carry loops and wheel
// heights. Intersect the real mesh at the height of each grip once.
const ends = new WeakMap<Model, Map<number, Vector3>>();
function endOfCase(roller: Model, offset: number): Vector3 {
  let pair = ends.get(roller);
  if (!pair) ends.set(roller, pair = new Map());
  const known = pair.get(offset);
  if (known) return known;
  const { attributes: { position }, index } = roller.geometry;
  const { box } = roller.info;
  const x = box[0] + box[3] / 2 + offset;
  const a = new Vector3(), b = new Vector3(), corner = new Vector3();
  let best = -Infinity;
  for (let i = 0; i < index!.count; i += 3) for (let j = 0; j < 3; j++) {
    a.fromBufferAttribute(position, index!.getX(i + j));
    b.fromBufferAttribute(position, index!.getX(i + (j+1)%3));
    if ((a.x < x) === (b.x < x)) continue;
    a.lerp(b, (x - a.x) / (b.x - a.x));
    if (a.y - a.z > best) {
      best = a.y - a.z;
      corner.copy(a);
    }
  }
  pair.set(offset, corner);
  return corner;
}

export function binMotion(rig: CabinRig, size: number, roller: Model, at: Matrix4, bay: Bay, stop: number,
  inbound: boolean, t: number, slide: number, waitAtShelf = false) {
  const { side } = bay.locker;
  const { open, retract, trail, first, lift, tip, push, centre } = binLift(at, roller, bay, stop, inbound, t, slide);
  const { pose, bind } = rig;
  const { box } = roller.info;
  const small = bind[11].y < 1.25;
  const start = t < 0.048 ? pose.map(b => b.clone()) : undefined;
  const turnIn = progress(t, 0, 0.072), turnOut = waitAtShelf ? 0 : progress(t, 0.94, 0.994);
  const arriving = turnIn > 0 && turnIn < 1 ? pose[trail > 0 ? 13 : 9].clone() : undefined;
  const operate = progress(t, 0.014, 0.072) - progress(t, 0.192, 0.236)
    + progress(t, 0.756, 0.83) - progress(t, 0.94, 0.99);
  const raised = progress(open, 0.36, 0.95);
  const collect = progress(t, 0.17, 0.285);
  const release = progress(t, 0.787, 0.83);
  const reach = progress(t, 0.412, 0.626) - progress(t, 0.78, 0.86);
  const grasp = progress(t, 0.153, 0.22) - progress(t, 0.792, 0.846);
  const end = progress(t, 0.676, 0.728);
  const turnWrist = progress(t, 0.73, 0.77);
  const load = progress(t, 0.197, 0.285) - progress(t, 0.307, 0.392);
  // Face the weight as the far hand takes the lower corner. A short
  // traveller can step under the case as it clears their head.
  const support = progress(t, 0.51, 0.613) - progress(t, 0.694, 0.766);
  const step = small ? 0.161 * (progress(t, 0.568, 0.628) - progress(t, 0.798, 0.826)) : 0;
  const yaw = -trail * Math.PI / 2 * (1 - turnIn) + trail * (0.91 * (collect - lift) + 0.49 * (first - lift)
    + 0.08 * (release - lift) + (small ? 1.34 : 0.78) * support) - side * Math.PI / 2 * turnOut;
  // Side-step to keep the head beside the roller until it is resting
  // on the shelf, then return to the row opening.
  const follow = progress(t, 0.277, 0.376);
  const x = (centre.x - trail * (0.441 + 0.111 * first - 0.204 * lift - step)) * follow * (1 - progress(t, 0.792, 0.83));
  const turnLid = progress(t, 0.036, 0.102) - progress(t, 0.17, 0.22)
    + progress(t, 0.817, 0.87) - progress(t, 0.915, 0.965);
  const z = ((0.137 + 0.046 * turnWrist) * push - 0.038 * reach) * (1 - release)
    + (small ? 0.128 * (1 - raised) * operate : -0.087 * turnLid);
  const turn = new Matrix4().makeRotationY(-yaw);
  const local = turn.clone().multiply(new Matrix4().makeTranslation(-x, 0, -z));
  const hip = bind[14].y;
  const stand = progress(t, 0.041, 0.10) - progress(t, 0.135, 0.22) + reach
    + progress(t, 0.855, 0.89) - progress(t, 0.922, 0.964);
  const stretch = small ? 1 : progress(1 - size, 0, 0.06);
  const rise = mix(0.072 * stretch, 0.116 + 0.018 * stretch, raised);
  let toe = mix((small ? 0.113 : 0.06) * stand, small ? 0.134 : rise, operate);
  const pitch = Math.min(0.944, toe * 8.4);
  for (const [i, foot] of [16, 20].entries()) {
    const stagger = (i ? -0.034 : 0.028) * (1 - pitch);
    pose[foot].makeRotationX(pitch).setPosition(0, 0, stagger - bind[foot].y * Math.sin(pitch));
    plant(rig, foot);
    toe = Math.min(toe, rig.joint(foot).y - bind[foot].y - 0.003);
  }
  const knee = (small ? 0.213 : 0.278) * load + 0.077 * turnLid * (1 - raised) * (1 - stretch);
  const lean = 0.51 * load;
  const base = new Matrix4().makeTranslation(0, hip + toe - knee - 0.02 * (1 - operate) * (1 - reach), -0.074 * load)
    .multiply(new Matrix4().makeRotationX(lean)).multiply(new Matrix4().makeTranslation(0, -hip, 0));
  const root = new Matrix4().makeRotationY(yaw).setPosition(x, 0, z).scale(new Vector3(size, size, size));
  const carry = small ? progress(t, 0.50, 0.606) - progress(t, 0.791, 0.818) : 0;
  // Keep both shoulders high until the near hand takes the load.
  // Rolling early lowers the supporting elbow below the case.
  const roll = trail * ((0.125 + 0.51 * progress(t, 0.691, 0.747)) * carry
    - 0.54 * stretch * operate * (1 - carry) * (small ? 1 : raised));
  bendUnderLid(rig, root, base, centre, box[5] / 2, trail, t, open, roll);
  for (const [i, thigh] of [14, 18].entries()) {
    const foot = thigh + 2;
    rig.reach(thigh, bind[foot], rig.joint(foot), new Vector3(i ? -0.042 : 0.042, 0, 1));
  }
  const shut = new Vector3(...roller.info.grip!);
  const grip = pulledGrip(roller, new Vector3()).lerp(shut, retract).applyMatrix4(at);

  // The top of the crossbar is above the fingers that curl around it.
  grip.y -= 0.012;
  grip.x -= trail * 0.008;
  const angle = open * Math.PI / 2;
  // The first hand folds down the telescoping handle. Move it around
  // to the near end as the other hand supports the roller from below.
  for (const right of [true, false]) {
    const arm = right ? 11 : 7, sign = right ? -1 : 1;
    const near = sign === trail;
    const ready = near ? 0 : progress(t, 0.68, 0.75) - progress(t, 0.831, 0.9);
    const rest = new Vector3(sign * (0.216 - 0.074 * ready), bind[arm].y * 0.679, 0.197 - 0.04 * ready).applyMatrix4(base);
    rest.y += 0.48 * ready;
    const change = progress(t, 0.394, 0.459);
    const cup = progress(t, 0.55, 0.627) - (near ? progress(t, 0.692, 0.73) : 0);
    const shoulderEdge = endOfCase(roller, trail * 0.108);
    const skin = Math.min(0.0115, shoulderEdge.z - box[2] - 0.001);
    const edge = centre.x - trail * (box[5] / 2 - mix(0.005, skin, cup));
    const palm = new Vector3(edge, centre.y + mix(0.032, -0.106, progress(t, 0.417, 0.621)),
      Math.min(0.236, centre.z - 0.053 * tip));
    if (near && end) {
      palm.lerp(shoulderEdge.clone().applyMatrix4(at), end);
      // Guide the hard corner over the rail, then push the handle
      // instead of driving the wrist and cuff through the shelf.
      palm.lerp(endOfCase(roller, trail * 0.048).clone().applyMatrix4(at), progress(t, 0.737, 0.765));
    }
    // With a short reach, brace closer to the body and tuck the pads
    // underneath the bottom corner as the case tips onto its edge.
    const brace = new Vector3(edge + trail * 0.0015 * cup, centre.y - mix(0.124, box[3] / 2 - (small ? 0.006 : 0.024), tip),
      Math.min(0.202, centre.z + (small ? 0.065 + 0.05 * tip : 0.115) + 0.025 * cup));
    const working = near ? grip.clone().lerp(palm, change) : brace;
    if (near) working.x = mix(grip.x, palm.x, progress(t, 0.381, 0.399));
    const followCase = near ? grasp : progress(t, 0.308, 0.365) - progress(t, 0.711, 0.754);
    // Once the spring holds the door open, let the hand descend while
    // the passenger bends their knees to collect the case.
    const door = near ? 0 : operate + progress(t, 0.192, 0.236) - progress(t, 0.192, 0.292);
    // Rest the sleeve on the fitted shoulder. Allow a shrug while
    // transferring the case between the floor grip and the shelf.
    const shoulder = pose[arm].elements, coat = pose[3].elements;
    const shrug = followCase * (1 - carry) * (1 - progress(t, 0.526, 0.65));
    for (let i = 0; i < 16; i++) shoulder[i] = mix(coat[i], shoulder[i], shrug);
    const flip = Math.PI * (progress(t, 0.388, 0.474) - 0.5) - 0.58 * push;
    if (door) {
      // As the shoulders tilt, reach straight up beside the head.
      // Allow for the offset between the palm and the leading digit.
      const axis = -side * (bay.locker.x - stop), span = bay.locker.length / 2 - 0.02;
      const head = rig.joint(5).applyMatrix4(root).x;
      const tipZ = handTip(rig, arm, new Matrix4(), sign).z;
      const upright = head + sign * (0.22 + size * (rig.palms[Number(right)].z - tipZ));
      const aim = mix(x + sign * (0.295 - 0.049 * stretch), upright, Math.min(1, Math.abs(roll) / 0.54));
      const edgeX = axis + Math.max(-span, Math.min(span, aim - axis));
      // Contact rolls from the front to the underside as the wrist
      // turns up. Follow the rounded section of the actual door.
      const a = progress(angle, 0.1, 0.15), b = progress(angle, 0.28, 0.34);
      const c = progress(angle, 0.49, 0.56), d = progress(angle, 1.13, 1.22);
      const h = -0.353 - 0.006*a - 0.007*b - 0.004*c + 0.004*d;
      const depth = -0.0045 + 0.0015*a + 0.005*b + 0.007*c + 0.004*d;
      working.set(edgeX, h, depth).applyAxisAngle(new Vector3(1, 0, 0), angle);
      working.y += SHELF.hinge - 0.0007 * Math.sin(angle);
      working.z += SHELF.front - 0.0007 * Math.cos(angle);
    }
    const point = working.applyMatrix4(local).divideScalar(size);
    reachLocker(rig, right, turn, trail, flip, followCase + door, rest, point, door ? angle : undefined, near ? turnWrist : 0, cup);
  }
  clearAisle(rig, root, centre, box[5] / 2, trail, t, angle, operate, end * grasp, box[3], box[4], tip);
  if (start) {
    // Interpolate in the aisle, not in the turning passenger's frame.
    // Otherwise the outgoing stride can sweep sideways through a chair.
    const from = new Matrix4().makeRotationY(-trail * Math.PI / 2 - yaw);
    const weight = progress(t, 0, 0.048);
    for (const [i, bone] of pose.entries()) {
      const e = bone.elements, prev = start[i].premultiply(from).elements;
      for (let j = 0; j < 16; j++) e[j] = mix(prev[j], e[j], weight);
    }
  }
  if (arriving) approachLid(rig, trail, turn, arriving, turnIn);
  return { pose: rig.finish(), x, z, yaw, open, retract, row: waitAtShelf ? 0 : progress(t, 0.94, 1) };
}
