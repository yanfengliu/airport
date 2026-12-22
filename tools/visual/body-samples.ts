// CPU samples in the cabin frame of a traveller facing the shelf. Read
// the float32 transforms passed to the crowd shader, including the step.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { cabinOf } from '../../src/shared/cabin.ts';
import { CONFIG } from '../../src/sim/config.ts';
import { AIRCRAFT } from '../../src/sim/fleet.ts';
import { Rng } from '../../src/sim/rng.ts';
import { seatRoute } from '../../src/sim/terminal/cabin-route.ts';
import { TRAVELLERS } from '../../src/render/dynamic/people-layer.ts';
import { aisleHeadroom, aisleMotion } from '../../src/render/models/aisle-motion.ts';
import { binMotion, settleAtShelf } from '../../src/render/models/bin-motion.ts';
import { BIN_ACTION, binPhase } from '../../src/render/models/bin-timing.ts';
import { overheads } from '../../src/render/models/cabin-bin.ts';
import { rowSample, sampleRow, withCabinMotion } from '../../src/render/models/cabin-motion.ts';
import { cabinPassenger } from '../../src/render/models/cabin-pose.ts';
import { CabinRig, ease, readBone } from '../../src/render/models/cabin-rig.ts';
import { pivotRow } from '../../src/render/models/cabin-turn.ts';
import { withClaimMotions } from '../../src/render/models/claim-motion.ts';
import { personalStyle, travelModel } from '../../src/render/models/luggage.ts';
import { travellerFace } from '../../src/render/models/traveller-face.ts';
import { loadModelsFromDisk } from '../../test/helpers/models.ts';
import { stanceProbe, type Stance } from './body-stance.ts';
import { bodyContact } from './body-contact.ts';

const cabin = cabinOf(AIRCRAFT.A21N), cfg = CONFIG.turnaround.cabin;
// Fixed measurements from the 08:30 seed 7 A12 opening. The replay
// begins nine seconds later. Retain the full reach before that cut.
const lift = { actor: 'passenger-ac425a', size: 0.972, seat: '26F', key: -1321,
  duration: BIN_ACTION, step: 0.9372785315220244 };
export interface BodyTrial {
  name: string;
  actor: string;
  seat: string;
  size: number;
  key: number;
  duration: number;
  step: number;
  offset: number;
  inbound?: boolean;
}
export const bodyTrials: BodyTrial[] = [
  { ...lift, name: 'A12 26F', offset: 23.593431895605 - 10 - 9 - BIN_ACTION },
  { ...lift, name: 'faster lift', duration: cfg.quickStow[1], offset: 0 },
  { ...lift, name: 'short reach', actor: 'spectator-d086fe', size: 0.94, seat: '26A', key: -1, offset: 0 },
];
export const retrievals: BodyTrial[] = [
  { ...bodyTrials[2], name: 'short retrieval', seat: '26E', duration: cfg.retrieve[1], inbound: true, step: 0 },
  { ...bodyTrials[1], name: 'fast retrieval', seat: '26C', duration: cfg.retrieve[0], inbound: true, step: 0 },
];

/** Pair the top of the wardrobe scale range with the shortest stop.
 * Vary the actor, roller and seat without touching the replay fixture. */
export function stressTrial(seed: number): BodyTrial {
  const rng = new Rng(seed);
  return { ...lift, name: 'fastest stop, seed ' + seed, actor: rng.pick(TRAVELLERS)[0], key: -1 - rng.int(4096),
    seat: '26' + rng.pick([...'ABCDEF']), size: 1.059, duration: cfg.quickStow[0], offset: 0 };
}
export interface BodyFrame {
  time: number;
  phase: number;
  stage: string;
  points: Record<string, Vector3>;
  turns: Record<string, Quaternion>;
  gaps: Record<string, number>;
  stance?: Stance;
}

// Remove the squeeze of the fitted sleeve. Three non-orthogonal columns
// do not by themselves define a rotation, especially during a blend.
function rotation(m: Matrix4): Quaternion {
  const x = new Vector3().setFromMatrixColumn(m, 0).normalize();
  const y = new Vector3().setFromMatrixColumn(m, 2).cross(x).normalize();
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, x.clone().cross(y)));
}

function stage(t: number): string {
  if (t < 0.072) return 'reach for door';
  if (t < 0.192) return 'open door';
  if (t < 0.302) return 'take handle';
  if (t < 0.455) return 'lift and regrip';
  if (t < 0.655) return 'raise and tip';
  if (t < 0.792) return 'push into bin';
  if (t < 0.83) return 'release case';
  if (t < 0.94) return 'close door';
  return 'lower arms';
}

export function sampleBodyMotion(trial: BodyTrial, hz: 30 | 60, withStance = false): BodyFrame[] {
  const { actor, key, size, duration, inbound = false } = trial;
  const step = inbound ? 0 : trial.step;
  const style = personalStyle(key);
  const models = loadModelsFromDisk([actor, style]);
  const roller = travelModel(models, style, key);
  const seat = cabin.seats.find(s => s.label === trial.seat);
  if (!models.has(actor) || !seat || !roller?.info.grip) throw Error('Missing motion target for ' + trial.name);
  const route = seatRoute(AIRCRAFT.A21N, 1, seat);
  const bay = overheads(cabin, 0).bySeat.get(seat)!;
  const model = travellerFace(withClaimMotions(models.get(actor)!, 'adult'));
  const rig = new CabinRig(model), fitted = withCabinMotion(cabinPassenger(model, false));
  const target = rowSample(fitted, size, 1, seat.aisle - seat.y);
  const row = new Float32Array(2 * rig.result.length);
  const contact = bodyContact(model, roller, bay.locker, seat.x + cfg.rowOffset, inbound);
  const support = withStance ? stanceProbe(model, bay.locker, seat.x + cfg.rowOffset) : undefined;
  const matrix = new Matrix4(), root = new Matrix4(), scale = new Vector3().setScalar(size);
  const frame = model.info.poses!.pullRightIdle[0];
  const fit = { headroom: aisleHeadroom(route, route.length), stride: 0, remaining: 0 };
  const rest = aisleMotion(rig, frame, size, undefined, matrix, 1, 0, fit).pose.slice();
  const [x, y, z, w, h, d] = roller.info.box;
  const centre = new Vector3(x + w/2, y + h/2, z + d/2);
  const frames: BodyFrame[] = [];
  const parts = [['left', 7], ['right', 11]] as const;
  for (let i = 0; i <= Math.ceil((duration + step) * hz) + 1; i++) {
    const time = i / hz, phase = binPhase(inbound ? duration - time : time, duration);
    let pose: Float32Array, open = 0, tread;
    if (inbound || time < duration) {
      const start = aisleMotion(rig, frame, size, roller, matrix.identity(), 1, 0, fit);
      const motion = binMotion(rig, size, roller, matrix, bay, seat.x + cfg.rowOffset,
        inbound, phase, start.retract, !inbound);
      root.makeRotationY(motion.yaw).setPosition(motion.x, 0, motion.z).scale(scale);
      pose = motion.pose;
      open = motion.open;
      tread = motion.tread;
      // Match CabinPassengers' blend to a stopped stance after the latch.
      if (!inbound) settleAtShelf(pose, rest, phase, motion.stepped);
    } else {
      // A shelf departure uses only the standing side of the GPU mix.
      const progress = Math.min(1, (time - duration) / step), stepX = cfg.rowSpacing;
      row.set(rest);
      sampleRow(fitted, target, row, rig.result.length);
      pivotRow(row, 0, fitted, seat, size, target.size, { progress, stepX, rig, fromShelf: true });
      pose = row;
      root.makeRotationY(-bay.locker.side * Math.PI / 2)
        .setPosition(-bay.locker.side * stepX * ease(progress), 0, 0).scale(scale);
    }
    const bone = (b: number) => readBone(pose, b).premultiply(root);
    const gaps = contact(phase, open, matrix, bone(9), bone(13));
    const task = inbound ? retrieval(phase) : time >= duration ? 'step aside' : stage(phase);
    const sample: BodyFrame = { time, phase, stage: task, points: {}, turns: {}, gaps };
    for (const [side, arm] of parts) {
      const hand = bone(arm+2);
      sample.points[side + ' elbow'] = rig.bind[arm+1].clone().applyMatrix4(bone(arm+1));
      sample.points[side + ' wrist'] = rig.bind[arm+2].clone().applyMatrix4(hand);
      sample.points[side + ' palm'] = rig.palms[+(arm === 11)].clone().applyMatrix4(hand);
      sample.points[side + ' knee'] = rig.bind[arm+8].clone().applyMatrix4(bone(arm+8));
      sample.points[side + ' ankle'] = rig.bind[arm+9].clone().applyMatrix4(bone(arm+9));
      sample.turns[side + ' hand'] = rotation(hand);
    }
    sample.points.head = rig.bind[5].clone().applyMatrix4(bone(5));
    sample.points.roller = centre.clone().applyMatrix4(matrix);
    sample.turns.roller = rotation(matrix);
    if (support && time < duration && !(inbound && phase > .94)) {
      const joint = (i: number) => rig.bind[i].clone().applyMatrix4(bone(i));
      sample.stance = support(bone, joint(0), joint(3), tread);
    }
    frames.push(sample);
  }
  return frames;
}

function retrieval(t: number) {
  if (t > .94) return 'leave row';
  if (t > .83) return 'raise door';
  if (t > .792) return 'reach into bin';
  if (t > .655) return 'slide out';
  if (t > .302) return 'tip and lower';
  if (t > .192) return 'extend handle';
  if (t > .072) return 'latch door';
  return 'take roller';
}
