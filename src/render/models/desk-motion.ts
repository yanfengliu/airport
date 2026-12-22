// Geometry and motion share the operator's axes, +Z to the customer and
// +X to the operator's left. Distances in metres, time on the service clock.
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import type { Server } from '../../sim/terminal/queue.ts';
import { CabinRig, ease, readBone } from './cabin-rig.ts';
import type { Model } from './library.ts';

export const keyboard = {
  x: -.555, z: .104, top: .977, dx: .019, dz: .021, columns: 16, rows: 6,
  mouse: -.325, travel: .0022,
  operatorX: -.5, operatorZ: -.3,
} as const;

export type DeskVisit = Pick<Server, 'serving' | 'arrived' | 'arrivedAt' | 'until'>;
const left = [[12,2], [11,3], [13,2], [11,1], [11,2], [12,3], [11,2], [12,2]];
const right = [[3,2], [4,3], [2,2], [3,1], [1,2], [3,3], [4,1], [3,2]];
const K = keyboard;
export const keyId = (column: number, row: number) => 1 + row*K.columns + column;
export const keyX = (column: number) => K.x + (column - (K.columns-1)/2)*K.dx;
export const keyZ = (row: number) => K.z + (row - (K.rows-1)/2)*K.dz;

// One short run of alternating strokes, a pause to read the display,
// a second phrase, then time to look up. Hands travel between strikes.
// Both the physical keycaps and the operator sample these same strokes.
export function deskWork(server: DeskVisit, time: number) {
  const { serving, arrivedAt, until } = server;
  const age = serving >= 0 && server.arrived ? time - arrivedAt : -1;
  const remaining = until - time;
  const active = ease((age-.44)/.78)*ease((remaining-.34)/.64);
  const cadence = .388 + .017 * ((Math.max(0,serving)*7) % 5);
  const phase = Math.max(0, age-1.5) / cadence;
  const cycle = phase % 10;
  const entering = age >= 1.5;
  const glance = active * (ease((cycle-6.8)*1.3)-ease((cycle-8.45)*1.1));
  const ready = active * (1 - .58*glance);
  function hand(keys: number[][], mouse: boolean) {
    const tick = Math.max(0, cycle - (mouse ? .47 : 0));
    const engaged = entering && (!mouse || cycle >= .47);
    const i = Math.min(7, Math.floor(tick));
    const j = Math.min(7,i+1);
    const u = tick - i;
    const tween = ease((u-.36)/.54);
    const [column,row] = keys[i], [next,across] = keys[j];
    const toKey = (a: number, b: number) => a + (b-a)*tween;
    const arc = Math.sin(Math.PI*tween);
    // Admit a whole keystroke or skip it. An unlock on the last service
    // tick must not pull a wrist out of a half-pressed key.
    const room = remaining + u*cadence;
    const strike = i < 7 && i !== 4 && engaged && room > 1.17;
    const land = strike ? ease(u/.11)*(1-ease((u-.254)/.106)) : 0;
    // First touch the raised cap. It then travels with the finger in
    // both directions and reaches its stop before the hand lifts away.
    const contact = strike ? ease((u-.11)/.052)*(1-ease((u-.202)/.052)) : 0;
    const lift = .012*(1-land) + .008*arc + .013*glance;
    const targetX = keyX(toKey(column,next));
    const homeX = mouse ? K.mouse : keyX(3);
    const targetZ = keyZ(toKey(row,across));
    // The left hand changes tools above the tray, clearing the mouse.
    const crossing = 4*active*(1-active);
    const y = K.top + (mouse ? .011 : .002)*(1-active) + lift*active
      + (mouse ? .037 : .012)*crossing - K.travel*contact;
    return {
      key: keyId(column,row), travel: contact*K.travel,
      x: homeX + (targetX-homeX)*active,
      y, z: K.z + (targetZ-K.z)*active,
    };
  }
  return { left:hand(left,true), right:hand(right,false), active, glance, ready };
}

type Stroke = ReturnType<typeof deskWork>['left'];

/** The same rig can have a low or high detail hand. In each, use the
 * lowest point of the turned glove or fingertips, never the sleeve. */
function restHand(rig: CabinRig, joint: 9 | 13, side: number) {
  const close = rig.actor.geometry.hasAttribute('portrait');
  // The bind palms are asymmetric. Align the leading digit rather
  // than mirroring the wrist and depressing a neighbouring cap too.
  const positionHand = close
    ? joint === 9 ? new Euler(.23,-1.24,.62,'XZY') : new Euler(.30,1.78,.70,'XZY')
    : joint === 9 ? new Euler(.47,-1.69,.35,'XZY') : new Euler(.23,1.66,-.38,'XZY');
  const turn = new Matrix4().makeRotationFromEuler(positionHand);
  const { position,bone,slot } = rig.actor.geometry.attributes;
  const tip = new Vector3(0,Infinity,0), p = new Vector3();
  for (let i=0; i<bone.count; i++) {
    if (bone.getX(i)!==joint || (slot.getX(i)!==0 && rig.actor.info.parts?.[slot.getX(i)]!=='hands')) continue;
    p.fromBufferAttribute(position,i).sub(rig.bind[joint]).applyMatrix4(turn);
    if (p.y<tip.y) tip.copy(p);
  }
  if (!Number.isFinite(tip.y)) throw Error('Desk operator has no contact surface');
  return { joint, side, turn, tip };
}

function about(p: Vector3, pitch: number, yaw: number) {
  return new Matrix4().makeRotationFromEuler(new Euler(pitch,yaw,0,'YXZ'))
    .setPosition(p).multiply(new Matrix4().makeTranslation(-p.x,-p.y,-p.z));
}

/** Start with the planted idle pose, including weight shifts, and reach
 * with each arm independently. No time accumulator or shared atlas edits. */
export class DeskMotion {
  private readonly rig: CabinRig;
  private readonly hands: ReturnType<typeof restHand>[];

  constructor(actor: Model) {
    this.rig = new CabinRig(actor);
    this.hands = [restHand(this.rig,9,1),restHand(this.rig,13,-1)];
  }

  fit(row: Float32Array, size: number, time: number, server: DeskVisit, amount = 1) {
    const rig = this.rig, { pose, bind } = rig;
    for (let i=0; i<pose.length; i++) readBone(row,i,pose[i]);
    const { left, right, active, glance, ready } = deskWork(server,time);
    // Follow the transaction from the customer to the screen and keys.
    // Some of the turn belongs to the shoulders. The head leads it.
    const shoulder = about(rig.joint(0),amount*(.113 + .105*ready), -amount*.044*active);
    const gaze = about(rig.joint(5),amount*(.095+.264*ready-.078*glance), amount*(-.11*ready+.08*glance));
    for (let i=1; i<pose.length; i++) {
      if (i>=14 && i<22) continue;
      if (i===5 || i>=22) pose[i].premultiply(gaze);
      pose[i].premultiply(shoulder);
    }
    const aim = (hand: typeof this.hands[number], stroke: Stroke) => {
      const { joint, side, turn, tip } = hand;
      const wrist = new Vector3(stroke.x - K.operatorX,stroke.y,stroke.z - K.operatorZ)
        .divideScalar(size).sub(tip);
      let rotation = turn;
      if (amount<1) {
        // Raise above the near edge of the shelf before reaching forward.
        wrist.lerp(rig.joint(joint),1-amount);
        wrist.y += .16*Math.sin(Math.PI*amount);
        const q = new Quaternion().setFromRotationMatrix(pose[joint]);
        rotation = new Matrix4().makeRotationFromQuaternion(q.slerp(new Quaternion().setFromRotationMatrix(turn),amount));
      }
      rig.reach(joint-2, bind[joint], wrist, new Vector3(side*.31,-.29,-.21));
      const origin = bind[joint];
      pose[joint].copy(rotation).setPosition(wrist)
        .multiply(new Matrix4().makeTranslation(-origin.x,-origin.y,-origin.z));
    };
    aim(this.hands[0],left);
    aim(this.hands[1],right);
    return rig.finish();
  }
}
