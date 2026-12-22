import { BufferGeometry, Matrix4, Quaternion, Vector3 } from 'three';
import source from './claim-motion-v1.json' with { type: 'json' };
import type { Model } from './library.ts';
import { seatPassenger, type PassengerSeat } from './seated-pose.ts';
import { cafeFrames, fitCafeMotion } from './cafe-motion.ts';
import { fitRegisterMotion, registerFrames } from './register-motion.ts';
import { foundryStaff } from './foundry-wardrobe.ts';
import { wearsSatchel } from './satchel-fit.ts';
import { sleeveLining, sleeves } from './sleeves.ts';

/** The shop uniform includes a pitcher welded to its right palm. A cashier
 * needs an empty hand. Keep the same trim on the jacket and leave the
 * original model and its shared vertex buffers intact. */
function workingHands(model: Model): BufferGeometry {
  const source = model.geometry;
  const { id } = model.info;
  if ((id !== foundryStaff.shop && id !== foundryStaff.agent) || !source.index) return source;
  const { bone, slot } = source.attributes;
  const keep: number[] = [];
  const triangles = source.index.array;
  // The gate uniform also holds a rigid tablet through its resting
  // palm. Keep the cuff, removing just the chassis and its marking.
  const prop = (i: number) => bone.getX(i) === 13 && slot.getX(i) >= (id === foundryStaff.agent ? 27 : 13);
  for (let i = 0; i < triangles.length; i += 3) {
    const a = triangles[i], b = triangles[i + 1], c = triangles[i + 2];
    if (!(prop(a) && prop(b) && prop(c))) keep.push(a, b, c);
  }
  const uniform = new BufferGeometry();
  for (const [name, attribute] of Object.entries(source.attributes)) uniform.setAttribute(name, attribute);
  return uniform.setIndex(keep);
}

export function claimRig(model: Model, rigId = model.info.id): readonly number[] | undefined {
  return model.info.claimRest ?? source.rigs[(source.actors as Record<string, number>)[rigId]];
}

const results = { original: new WeakMap<Model, Model>(), adult: new WeakMap<Model, Model>(), child: new WeakMap<Model, Model>() };
/** Append registered CC0 pickup and carrying frames to a private pose atlas.
 * Each character keeps its original bind skeleton, limb lengths and native clips. */
export function withClaimMotions(model: Model, seat?: PassengerSeat): Model {
  const result = results[seat ?? 'original'];
  const cached = result.get(model);
  if (cached) return cached;
  const rest = claimRig(model), existing = model.poses;
  if (!rest || !existing || model.info.bones !== source.joints.length) return model;
  const bones = source.joints.length, stride = bones*12;
  const restWorld: Vector3[] = [];
  for (let b=0; b<bones; b++) {
    const v = new Vector3().fromArray(rest,b*3), p=source.parents[b];
    restWorld.push(p<0 ? v : v.add(restWorld[p]));
  }
  const count = (source.clips.pickup.hips.length + source.clips.carry.hips.length)/3;
  const walk = model.info.poses!.walk, held = 2*walk[1]+2, lifts = 5*10;
  const run = model.info.poses!.run, running = run && run[1] > 1 ? run[1] : 0, idle = model.info.poses!.idle, own = 2*walk[1]+running+2*idle[1];
  const sip = seat && model.info.poses?.sit ? cafeFrames(seat) : 0;
  const till = registerFrames(model, seat);
  const atlas = new Float32Array(existing.length + (count+source.clips.pickup.hips.length/3+held+lifts+own+ACT_STILL+2*walk[1]+sip+till)*stride);
  atlas.set(existing);
  const poses = { ...model.info.poses }, rot = new Quaternion(), offset = new Vector3(), unit = new Vector3(1,1,1);
  const world = source.joints.map(() => new Matrix4()), inverse = restWorld.map(v => new Matrix4().makeTranslation(-v.x,-v.y,-v.z));
  const bone = new Matrix4(), position = model.geometry.getAttribute('position'), joints = model.geometry.getAttribute('bone');
  /** Set the pose row at `dst` down, or up, until the lowest point of the feet is on the floor. */
  const plant = (dst: number) => {
    let min = Infinity;
    for (let v=0; v<position.count; v++) {
      const b=joints.getX(v);
      if (![16,17,20,21].includes(b)) continue;
      const k=dst+b*12+4;
      min=Math.min(min,atlas[k]*position.getX(v)+atlas[k+1]*position.getY(v)+atlas[k+2]*position.getZ(v)+atlas[k+3]);
    }
    if (Number.isFinite(min)) for (let b=0; b<bones; b++) atlas[dst+b*12+7]-=min;
  };
  let start = existing.length / stride;
  for (const [name,clip] of Object.entries(source.clips)) {
    const frames = clip.hips.length / 3;
    poses[name] = [start,frames];
    for (let f=0; f<frames; f++) {
      const dst = (start+f)*stride;
      for (let b=0; b<bones; b++) {
        const rotations = (clip.bones as Record<string,number[]>)[source.joints[b]];
        if (rotations) rot.fromArray(rotations,f*4).normalize();
        else rot.identity();
        offset.fromArray(rest,b*3);
        if (b===0) offset.addScaledVector(new Vector3().fromArray(clip.hips,3*f),rest[1]/0.95);
        world[b].compose(offset,rot,unit);
        if (source.parents[b]>=0) world[b].premultiply(world[source.parents[b]]);
        const m = bone.multiplyMatrices(world[b],inverse[b]).elements;
        for (let row=0; row<3; row++) for (let col=0; col<4; col++) atlas[dst+b*12+4*row+col]=m[4*col+row];
      }
      // Keep the supporting foot planted on the public floor when shapes and
      // proportions differ from the reference skeleton used for retargeting.
      plant(dst);
    }
    start+=frames;
  }
  const [pick, n] = poses.pickup;
  poses.pickupRight=[start,n];
  for (let f=0; f<n; f++) for(let b=0;b<bones;b++) {
    const name=source.joints[b], mirror=source.joints.indexOf(name.replace(/Left|Right/g, v=>v==='Left'?'Right':'Left'));
    for(let row=0;row<3;row++) for(let col=0;col<4;col++) {
      const flip=(row===0?-1:1)*(col===0?-1:1);
      atlas[(start+f)*stride+b*12+4*row+col]=flip*atlas[(pick+f)*stride+Math.max(0,mirror)*12+4*row+col];
    }
  }
  start+=n;
  // Pulling a golf or ski bag on its wheels in the left hand, and carrying a case at the side in the
  // right or not: the character's own walk and stand, with the arm or arms that hold held still.
  // Standing, they stand with their feet under their hips, not the stand's wide stance, which would
  // put a foot where a case at their side hangs.
  const holding = (from: number, frames: number, arms: readonly (readonly [0|1, HeldArm])[], together = false): [number, number] => {
    const at = start;
    atlas.copyWithin(start*stride, from*stride, (from+frames)*stride);
    for (let f=0; f<frames; f++) {
      if (together) { for (const side of [0, 1] as const) standLeg(atlas, (start+f)*stride, side, rest, restWorld); plant((start+f)*stride); }
      for (const [side, arm] of arms) holdArm(atlas, (start+f)*stride, side, arm, rest, restWorld);
    }
    start += frames;
    return [at, frames];
  };
  const stand=(poses.stand ?? poses.idle)[0];
  poses.pull=holding(walk[0],walk[1],[[0,PULLING]]);
  poses.pullCarry=holding(walk[0],walk[1],[[0,PULLING],[1,CARRYING]]);
  poses.pullStand=holding(stand,1,[[0,PULLING]],true);
  poses.pullCarryStand=holding(stand,1,[[0,PULLING],[1,CARRYING]],true);
  // From taking hold of a case to carrying it by its handle in front; or to standing with a golf or
  // ski bag in the left hand to pull, and a case in the right if there is one.
  for (const [name, frames, end] of [['lift',pick,poses.carry[0]],['liftRight',poses.pickupRight[0],poses.carry[0]],
    ['liftPull',pick,poses.pullStand[0]],['liftPullCarry',pick,poses.pullCarryStand[0]],['liftRightPullCarry',poses.pickupRight[0],poses.pullCarryStand[0]]] as const) {
    poses[name]=[start,10];
    const from=(frames+Math.round((n-1)*0.64))*stride, to=end*stride;
    for(let f=0;f<10;f++) for(let j=0;j<stride;j++) atlas[(start+f)*stride+j]=atlas[from+j]+(atlas[to+j]-atlas[from+j])*f/9;
    start+=10;
  }
  // A traveller's own bag in the right hand (`travelClip`): one on wheels pulled as they walk, run or
  // stand about, the arm held as for a golf bag; one without carried at the side by its handle as they
  // walk, or stand with their feet under their hips.
  poses.pullRight=holding(walk[0],walk[1],[[1,PULLING]]);
  if (running) poses.pullRightRun=holding(run![0],running,[[1,PULLING_RUN]]);
  poses.pullRightIdle=holding(idle[0],idle[1],[[1,PULLING]]);
  poses.carryRight=holding(walk[0],walk[1],[[1,CARRYING_OWN]]);
  poses.carryRightIdle=holding(idle[0],idle[1],[[1,CARRYING_OWN]],true);
  // What is done with the hands at a security lane (the people's `DOING`): standing with the feet
  // under the hips, an arm or both held as each says, some moving over a few frames; and walking
  // with the hands behind the back, or with one out to whoever is led.
  const acting = (from: number, frames: number, still: boolean, arms: (f: number) => readonly ArmAim[]): [number, number] => {
    // Fold the hands a little farther behind a worn satchel.
    if (arms === HELD_ARMS && wearsSatchel(model.info)) arms = () => BOTH([0.21, -0.58, -0.64], [-0.70, -0.65, -0.78]);
    const at = start;
    for (let f=0; f<frames; f++) {
      const dst = (start+f)*stride, src = (still ? from : from+f)*stride;
      atlas.copyWithin(dst, src, src+stride);
      if (still) { for (const side of [0, 1] as const) standLeg(atlas, dst, side, rest, restWorld); plant(dst); }
      for (const [side, upper, fore] of arms(f)) aimArm(atlas, dst, side, upper, fore, rest, restWorld);
    }
    start += frames;
    return [at, frames];
  };
  for (const [name, frames, arms] of ACTS) poses[name]=acting(stand, frames, true, arms);
  poses.actHeldWalk=acting(walk[0], walk[1], false, HELD_ARMS);
  poses.actEscortWalk=acting(walk[0], walk[1], false, ESCORT_ARMS);
  // The original seated row is also a source for the baggage hold worker's reach.
  if (seat && poses.sit) seatPassenger(model, atlas, poses.sit[0] * stride, restWorld, seat);
  const geometry = sleeves(model, restWorld, workingHands(model));
  const lining = seat === 'adult' ? sleeveLining(model, restWorld, geometry) : undefined;
  const derived = { ...model, geometry, lining, poses: atlas, info: { ...model.info, poses } };
  if (seat && sip) {
    poses.sip = [start, sip];
    fitCafeMotion(derived, restWorld, seat);
  }
  if (till) fitRegisterMotion(derived, restWorld, start + sip);
  result.set(model,derived);
  return derived;
}

/**
 * An arm held still while the legs walk or stand: out from the side and back from straight down at
 * the shoulder, and the forearm bent forward at the elbow (rad); out and back from the chest as it
 * leans, or, `level`, from the way it faces alone.
 */
export interface HeldArm { readonly out: number; readonly back: number; readonly bend: number; readonly level?: boolean }
/** Pulling a bag on its wheels: the arm out from the side and back, all but straight, its handle clear of the hip. */
export const PULLING: HeldArm = { out: 25*Math.PI/180, back: 15*Math.PI/180, bend: 8*Math.PI/180 };
/** Carrying a case at the side by its handle: the arm a little out from the side, straight down. */
export const CARRYING: HeldArm = { out: 20*Math.PI/180, back: 0, bend: 4*Math.PI/180 };
/**
 * Pulling a bag on its wheels at a run: the arm back from straight down, not from the chest leaning
 * into the run, which would lift the hand behind them nearly to the shoulder and stand the bag on end.
 */
export const PULLING_RUN: HeldArm = { out: 25*Math.PI/180, back: 25*Math.PI/180, bend: 8*Math.PI/180, level: true };
/**
 * Carrying one's own bag at the side by its handle, drawn full size, not at a claimed case's scale:
 * the arm further out, the bag clear of the leg as it swings and of the stance.
 */
export const CARRYING_OWN: HeldArm = { out: 28*Math.PI/180, back: 0, bend: 4*Math.PI/180 };

/** An arm aimed: which (0 the left, 1 the right), and the ways its upper arm and forearm point, each across (out from the body), up and forward of the way the chest is turned. */
type ArmAim = readonly [0|1, readonly [number, number, number], readonly [number, number, number]];
const BOTH = (upper: readonly [number, number, number], fore: readonly [number, number, number]): ArmAim[] => [[0, upper, fore], [1, upper, fore]];
const HELD_ARMS = (): ArmAim[] => BOTH([0.2, -0.8, -0.55], [-0.75, -0.45, -0.45]);
const ESCORT_ARMS = (): ArmAim[] => [[1, [0.15, -0.55, 0.82], [-0.1, -0.05, 1]]];
const swing = (f: number, frames: number): number => Math.sin((2*Math.PI*f)/frames);
/**
 * The poses of a security lane, each standing: a document held out in the left hand; one looked at
 * in both; things put on a belt or taken off it, the hands working in turn; hands over the head in
 * a body scanner; someone waved on with the right hand; arms out from the sides; a hand wand swept
 * up and down someone; a bag gone through with both hands; hands behind the back; and a hand out
 * to whoever is led.
 */
const ACTS: readonly (readonly [string, number, (f: number) => readonly ArmAim[]])[] = [
  ['actShow', 1, () => [[0, [0.1, -0.62, 0.78], [-0.05, 0.3, 0.95]]]],
  ['actCheck', 1, () => BOTH([0.25, -0.9, 0.35], [-0.45, 0.35, 0.82])],
  ['actLoad', 4, (f) => [0, 1].map((side): ArmAim => {
    const s = swing(f + side*2, 4);
    return [side as 0|1, [0.15, -0.55-0.15*s, 0.8], [-0.1, -0.25-0.25*s, 0.95]];
  })],
  ['actScan', 1, () => BOTH([0.8, 0.55, 0.1], [-0.45, 0.88, 0.1])],
  ['actWave', 4, (f) => [[1, [0.25, -0.45, 0.85], [0.1+0.3*swing(f, 4), 0.65, 0.7]]]],
  ['actArms', 1, () => BOTH([1, 0.02, 0], [1, 0, 0.05])],
  ['actWand', 6, (f) => [[1, [0.15, -0.35, 0.92], [-0.1, -0.6+[0, 1/3, 2/3, 1, 2/3, 1/3][f], 0.8]]]],
  ['actSearch', 4, (f) => [0, 1].map((side): ArmAim => [side as 0|1, [0.2, -0.7, 0.68], [-0.3-0.15*swing(f + side*2, 4), -0.45, 0.85]])],
  ['actHeld', 1, HELD_ARMS],
  ['actEscort', 1, ESCORT_ARMS],
  // Tap a few keys with the right hand, left hand resting near the edge.
  ['actRing', 20, (f) => {
    const tap = Math.max(0, Math.sin(2 * Math.PI * f / 20)) * (1 - Math.cos(6 * Math.PI * f / 10));
    return [
      [0, [0.13, -0.76, 0.64], [-0.12, 0.28, 0.96]],
      [1, [0.12, -0.62, 0.78], [-0.25 + 0.12 * swing(f, 20), 0.36 - 0.16 * tap, 0.93]],
    ];
  }],
  // Keep the right hand clear for a traveller's own case. Raise the left
  // forearm first and reach across the counter only after clearing the lip.
  ['actPay', 24, (f) => {
    const reach = Math.min(1, (1 - Math.cos(2 * Math.PI * f / 23)) * 0.7);
    const lift = Math.min(1, reach * 3);
    return [[0, [0.16, -1 + 0.44 * reach, 0.12 + 0.72 * reach], [-0.12, -0.75 + 1.52 * lift - 0.53 * reach, 0.45 + 0.52 * reach]]];
  }],
];
/** How many frames those are in all. */
const ACT_STILL = ACTS.reduce((n, a) => n + a[1], 0);

const chest=new Matrix4(), world=new Matrix4(), shift=new Matrix4(), turn=new Quaternion(), bone=new Quaternion();
const joint=new Vector3(), aim=new Vector3(), along=new Vector3(), unit=new Vector3(), ONE=new Vector3(1,1,1), UP=new Vector3(0,1,0);
/**
 * Hold the arm on `side` (0 the left, 1 the right) of the pose row at `dst` as `arm` says: from
 * where the pose has the shoulder, the upper arm and forearm aimed out and back from the chest as
 * it leans and turns, the hand straight on from the forearm. Rows are bone matrices, each the bone's
 * place times the way back from its rest place, as the clips above are made.
 */
function holdArm(atlas: Float32Array, dst: number, side: 0|1, arm: HeldArm, rest: readonly number[], restWorld: readonly Vector3[]): void {
  const [shoulder, upper, fore, hand] = side ? [10, 11, 12, 13] : [6, 7, 8, 9], outward = side ? -1 : 1;
  const read = (b: number, out: Matrix4) => {
    const k = dst+b*12;
    return out.set(atlas[k],atlas[k+1],atlas[k+2],atlas[k+3],atlas[k+4],atlas[k+5],atlas[k+6],atlas[k+7],atlas[k+8],atlas[k+9],atlas[k+10],atlas[k+11],0,0,0,1)
      .multiply(shift.makeTranslation(restWorld[b].x,restWorld[b].y,restWorld[b].z));
  };
  const write = (b: number) => {
    const m = world.multiply(shift.makeTranslation(-restWorld[b].x,-restWorld[b].y,-restWorld[b].z)).elements, k = dst+b*12;
    for (let row=0; row<3; row++) for (let col=0; col<4; col++) atlas[k+4*row+col]=m[4*col+row];
  };
  // The chest's lean and turn, from the spine above the shoulders, or its turn alone for an arm held
  // level; the arm from the shoulder's end.
  turn.setFromRotationMatrix(read(3, chest));
  if (arm.level) { aim.set(0,0,1).applyQuaternion(turn); turn.setFromAxisAngle(UP, Math.atan2(aim.x, aim.z)); }
  joint.fromArray(rest, upper*3).applyMatrix4(read(shoulder, chest));
  for (const [b, child, back] of [[upper, fore, arm.back], [fore, hand, arm.back-arm.bend]]) {
    aim.set(outward*Math.sin(arm.out), -Math.cos(arm.out)*Math.cos(back), -Math.cos(arm.out)*Math.sin(back)).applyQuaternion(turn);
    along.fromArray(rest, child*3);
    bone.setFromUnitVectors(unit.copy(along).normalize(), aim);
    world.compose(joint, bone, ONE); write(b);
    joint.add(along.applyQuaternion(bone));
  }
  world.compose(joint, bone, ONE); write(hand);
}

/**
 * Aim the arm on `side` of the pose row at `dst`: its upper arm and its forearm each the way given,
 * across (out from the body), up and forward of the way the chest is turned, whatever its lean;
 * the hand straight on from the forearm. As `holdArm`, for arms held other than down.
 */
function aimArm(atlas: Float32Array, dst: number, side: 0|1, upperAim: readonly number[], foreAim: readonly number[], rest: readonly number[], restWorld: readonly Vector3[]): void {
  const [shoulder, upper, fore, hand] = side ? [10, 11, 12, 13] : [6, 7, 8, 9], outward = side ? -1 : 1;
  const read = (b: number, out: Matrix4) => {
    const k = dst+b*12;
    return out.set(atlas[k],atlas[k+1],atlas[k+2],atlas[k+3],atlas[k+4],atlas[k+5],atlas[k+6],atlas[k+7],atlas[k+8],atlas[k+9],atlas[k+10],atlas[k+11],0,0,0,1)
      .multiply(shift.makeTranslation(restWorld[b].x,restWorld[b].y,restWorld[b].z));
  };
  const write = (b: number) => {
    const m = world.multiply(shift.makeTranslation(-restWorld[b].x,-restWorld[b].y,-restWorld[b].z)).elements, k = dst+b*12;
    for (let row=0; row<3; row++) for (let col=0; col<4; col++) atlas[k+4*row+col]=m[4*col+row];
  };
  turn.setFromRotationMatrix(read(3, chest));
  aim.set(0,0,1).applyQuaternion(turn);
  turn.setFromAxisAngle(UP, Math.atan2(aim.x, aim.z));
  joint.fromArray(rest, upper*3).applyMatrix4(read(shoulder, chest));
  for (const [b, child, v] of [[upper, fore, upperAim], [fore, hand, foreAim]] as const) {
    aim.set(outward*v[0], v[1], v[2]).normalize().applyQuaternion(turn);
    along.fromArray(rest, child*3);
    bone.setFromUnitVectors(unit.copy(along).normalize(), aim);
    world.compose(joint, bone, ONE); write(b);
    joint.add(along.applyQuaternion(bone));
  }
  world.compose(joint, bone, ONE); write(hand);
}

/** How far out from straight down a leg stood on is, from the hip (rad). */
const LEG_OUT = 3*Math.PI/180;
/**
 * Stand on the leg on `side` (0 the left, 1 the right) of the pose row at `dst` with it straight
 * under the hip: thigh and shin aimed straight down, a little out, the foot flat and forward as at
 * rest. Where the feet then are is for the caller to set on the floor.
 */
function standLeg(atlas: Float32Array, dst: number, side: 0|1, rest: readonly number[], restWorld: readonly Vector3[]): void {
  const [thigh, shin, foot, toe] = side ? [18, 19, 20, 21] : [14, 15, 16, 17], outward = side ? -1 : 1;
  const k0 = dst;
  chest.set(atlas[k0],atlas[k0+1],atlas[k0+2],atlas[k0+3],atlas[k0+4],atlas[k0+5],atlas[k0+6],atlas[k0+7],atlas[k0+8],atlas[k0+9],atlas[k0+10],atlas[k0+11],0,0,0,1)
    .multiply(shift.makeTranslation(restWorld[0].x,restWorld[0].y,restWorld[0].z));
  joint.fromArray(rest, thigh*3).applyMatrix4(chest);
  const write = (b: number) => {
    const m = world.multiply(shift.makeTranslation(-restWorld[b].x,-restWorld[b].y,-restWorld[b].z)).elements, k = dst+b*12;
    for (let row=0; row<3; row++) for (let col=0; col<4; col++) atlas[k+4*row+col]=m[4*col+row];
  };
  for (const [b, child, out] of [[thigh, shin, LEG_OUT], [shin, foot, 0]]) {
    aim.set(outward*Math.sin(out), -Math.cos(out), 0);
    along.fromArray(rest, child*3);
    bone.setFromUnitVectors(unit.copy(along).normalize(), aim);
    world.compose(joint, bone, ONE); write(b);
    joint.add(along.applyQuaternion(bone));
  }
  bone.identity();
  world.compose(joint, bone, ONE); write(foot);
  joint.add(along.fromArray(rest, toe*3));
  world.compose(joint, bone, ONE); write(toe);
}

/** Centre of the palm on the pose row submitted to Crowd's vertex shader. */
const palms = new WeakMap<Model,Vector3[]>();
export function claimPalm(model: Model, frame: number, hand: number, out: Vector3): Vector3 {
  let centres=palms.get(model);
  if (!centres) {
    const p=model.geometry.getAttribute('position'), j=model.geometry.getAttribute('bone');
    centres=[9,13].map(b => {
      const mid=new Vector3(), v=new Vector3();
      let n=0;
      for(let i=0;i<p.count;i++) if(j.getX(i)===b){mid.add(v.fromBufferAttribute(p,i));n++;}
      return mid.multiplyScalar(1/(n||1));
    });
    palms.set(model,centres);
  }
  const {x,y,z}=centres[hand], r=model.poses!, k=(frame*model.info.bones!+(hand?13:9))*12;
  return out.set(r[k]*x+r[k+1]*y+r[k+2]*z+r[k+3],r[k+4]*x+r[k+5]*y+r[k+6]*z+r[k+7],r[k+8]*x+r[k+9]*y+r[k+10]*z+r[k+11]);
}
