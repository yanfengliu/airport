// Fit a traveller to the moving case. Work in the coordinates of the
// locker until both palm targets are known, then solve in the actor rig.
import { Matrix4, Vector3 } from 'three';
import { type Bay, SHELF } from './cabin-bin.ts';
import { type CabinRig } from './cabin-rig.ts';
import { reachLocker } from './bin-arms.ts';
import { bendUnderLid, clearAisle, plant } from './bin-clearance.ts';
import { binLift, progress } from './bin-lift.ts';
import { pulledGrip } from './luggage.ts';
import type { Model } from './library.ts';

const mix = (a: number, b: number, amount: number) => a + (b - a) * amount;

export function binMotion(rig: CabinRig, size: number, roller: Model, at: Matrix4, bay: Bay, stop: number,
  inbound: boolean, t: number, slide: number) {
  const { side } = bay.locker;
  const { open, retract, trail, first, lift, tip, push, centre } = binLift(at, roller, bay, stop, inbound, t, slide);
  const { pose, bind } = rig;
  const { box } = roller.info;
  const turnIn = progress(t, 0, 0.075), turnOut = progress(t, 0.905, 0.981);
  const collect = progress(t, 0.17, 0.285);
  const release = progress(t, 0.78, 0.90);
  const reach = progress(t, 0.412, 0.626) - progress(t, 0.78, 0.86);
  const grasp = progress(t, 0.16, 0.24) - progress(t, 0.743, 0.817);
  const load = progress(t, 0.197, 0.285) - progress(t, 0.307, 0.392);
  const yaw = -trail * Math.PI / 2 * (1 - turnIn) + trail * (0.91 * collect + 0.49 * first - 1.48 * lift + 0.08 * release)
    - side * Math.PI / 2 * turnOut;
  // Side-step to keep the head beside the roller until it is resting
  // on the shelf, then return to the row opening.
  const follow = progress(t, 0.277, 0.376);
  const x = (centre.x - trail * (0.441 + 0.111 * first - 0.204 * lift)) * follow * (1 - release);
  const turnLid = progress(t, 0.036, 0.102) - progress(t, 0.17, 0.22)
    + progress(t, 0.817, 0.87) - progress(t, 0.915, 0.965);
  const z = (0.137 * push - 0.038 * reach) * (1 - release) - 0.087 * turnLid;
  const turn = new Matrix4().makeRotationY(-yaw);
  const local = turn.clone().multiply(new Matrix4().makeTranslation(-x, 0, -z));
  const hip = bind[14].y;
  const small = bind[11].y < 1.25;
  const stand = progress(t, 0.041, 0.10) - progress(t, 0.135, 0.22) + reach
    + progress(t, 0.855, 0.89) - progress(t, 0.922, 0.964);
  const toe = (small ? 0.113 : 0.06) * stand;
  const knee = (small ? 0.171 : 0.246) * load + (small ? 0 : 0.077) * turnLid;
  const lean = 0.51 * load;
  const base = new Matrix4().makeTranslation(0, hip + toe - knee - 0.02, -0.074 * load)
    .multiply(new Matrix4().makeRotationX(lean)).multiply(new Matrix4().makeTranslation(0, -hip, 0));
  const start = t < 0.048 ? pose.map(b => b.clone()) : undefined;
  const root = new Matrix4().makeRotationY(yaw).setPosition(x, 0, z).scale(new Vector3(size, size, size));
  bendUnderLid(rig, root, base, centre, box[5] / 2, trail, t);
  for (const [i, thigh] of [14, 18].entries()) {
    const foot = thigh + 2;
    pose[foot].makeRotationX(toe * 4.6).setPosition(0, toe, (i ? -0.034 : 0.028));
    plant(rig, foot);
    rig.reach(thigh, bind[foot], rig.joint(foot), new Vector3(i ? -0.042 : 0.042, 0, 1));
  }
  const shut = new Vector3(...roller.info.grip!);
  const grip = pulledGrip(roller, new Vector3()).lerp(shut, retract).applyMatrix4(at);

  // The top of the crossbar is above the fingers that curl around it.
  grip.y -= 0.012;
  grip.x -= trail * 0.008;
  const angle = open * Math.PI / 2;
  // Work the lower lip beside the head. Reaching for the centre
  // while stepping sideways would sweep the free hand across the face.
  const lip = new Vector3(x - trail * 0.293, SHELF.hinge - 0.354 * Math.cos(angle) - 0.089,
    SHELF.front - 0.354 * Math.sin(angle) - 0.061);
  // The first hand folds down the telescoping handle. Move it around
  // to the near end as the other hand supports the roller from below.
  for (const right of [true, false]) {
    const arm = right ? 11 : 7, sign = right ? -1 : 1;
    const near = sign === trail;
    const rest = new Vector3(sign * 0.216, bind[arm].y * 0.679, 0.197).applyMatrix4(base);
    const change = progress(t, 0.394, 0.459);
    const edge = centre.x - trail * (box[5] / 2 - 0.007);
    const palm = new Vector3(edge, centre.y + mix(0.032, -0.106, progress(t, 0.417, 0.621)),
      Math.min(0.236, centre.z - 0.053 * tip));
    const brace = new Vector3(edge - trail * 0.012 * progress(t, 0.505, 0.548), centre.y - mix(0.124, 0.087, tip),
      Math.min(0.165, centre.z + 0.102));
    const working = near ? grip.clone().lerp(palm, change) : brace;
    if (near) working.x = mix(grip.x, edge, progress(t, 0.381, 0.399));
    const followCase = near ? grasp : progress(t, 0.308, 0.365) - progress(t, 0.534, 0.626);
    // Rest the sleeve on the fitted shoulder. Allow a shrug while
    // transferring the case between the floor grip and the shelf.
    const shoulder = pose[arm].elements, coat = pose[3].elements;
    for (let i = 0; i < 16; i++) shoulder[i] = mix(coat[i], shoulder[i], followCase);
    const door = !near ? progress(t, 0.022, 0.072) - progress(t, 0.18, 0.233)
      + progress(t, 0.79, 0.855) - progress(t, 0.934, 0.977) : 0;
    rest.lerp(lip.clone().applyMatrix4(local).divideScalar(size), door);
    const flip = Math.PI * (progress(t, 0.388, 0.474) - 0.5) - 0.58 * push;
    const point = working.applyMatrix4(local).divideScalar(size);
    reachLocker(rig, right, turn, trail, flip, followCase, rest, point);
  }
  clearAisle(rig, root, centre, box[5] / 2, trail, t, angle);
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
  return { pose: rig.finish(), x, z, yaw, open, retract, row: progress(t, 0.94, 1) };
}
