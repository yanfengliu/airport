// Hands at rest in the fitted cabin mesh. X is left and Z is forward.
// The neutral pose is the one shared with the row and belt animations.
import { Euler, Matrix4, Vector3, type BufferGeometry } from 'three';
import type { CabinSeat } from '../../shared/cabin.ts';
import { CONFIG } from '../../sim/config.ts';
import type { BoardingPassenger } from '../../sim/terminal/cabin-traffic.ts';
import type { CabinWalker } from '../../sim/terminal/cabin-walk.ts';
import { memberMix } from '../dynamic/party-members.ts';
import type { Clasp } from './cabin-belts.ts';
import { ease, writeBone } from './cabin-rig.ts';

export type Hold = 0 | 1 | 2;
export type Rest = readonly [Hold, Hold];
const poses: readonly Rest[] = [[1, 2], [2, 0], [0, 1], [1, 1], [2, 1], [0, 2], [1, 0], [2, 2]];

/** Use the same appearance key on the ground and in flight. Split neighbouring
 * seat letters and rows into disjoint sets, including within a travel party. */
export function restPose(look: number, member: number, seat: Pick<CabinSeat, 'row' | 'label'>): Rest {
  const odd = (seat.row + seat.label.charCodeAt(seat.label.length - 1)) & 1;
  return poses[4 * odd + (memberMix(look, 521 + member) & 3)];
}

const { belt, sit } = CONFIG.turnaround.cabin;

/** Usually atSeat runs forward after sitting and backward before standing.
 * A last-minute request to get out of a neighbour's way has no advance
 * notice. Use the first part of that release, while the metal is stationary,
 * to undo exactly as much of the resting motion as was already visible. */
export function restAmount(p: CabinWalker, time: number, clasp?: Clasp): number {
  if (p.rise !== 0 || !p.belt) return 0;
  const relaxed = (age: number) => ease((age - p.rider.beltWait - belt.motion - 0.15) / 0.92);
  if (p.atSeat !== undefined) return p.belt === 1 ? relaxed(p.atSeat) : 0;
  if (!p.yieldingRow || p.belt <= 0.64) return 0;
  const rider = p.rider as BoardingPassenger;
  const events = rider.yields;
  if (!events) return 0;
  for (let i = 0; i < events.length; i++) {
    const move = events[i];
    if (time < move.start || time >= move.end || move.belt < 1) continue;
    const seated = i ? events[i - 1].end : rider.atRow + rider.bagTime + (rider.yieldDelay ?? 0) + rider.rowTime + sit;
    const held = relaxed(move.start - seated);
    if (!held) return 0;
    // This is the renderer's private reach phase. Keep the actual release
    // clock, webbing, tongue and lever positions unchanged.
    if (clasp) clasp.progress = Math.min(1, 0.64 + 1.8 * (p.belt - 0.64));
    return held * ease((p.belt - 0.84) / 0.16);
  }
  return 0;
}

// Inward with fingers extended, or on the little-finger edge with thumb up.
// Angles in radians. The off-axis turn is mirrored for the other arm.
const positions = [
  { inward: -0.30, roll: 0.68, pitch: -0.24, turn: -0.08, open: 0.90 },
  { inward: -0.09, roll: -0.72, pitch: 0.17, turn: 0.46, open: 0.26 },
];

// Rebuild with node test/helpers/rest-fit.ts. Milliradians at every 10th
// seat size and the last size. Each pair is the left and right arm.
const contact: Record<string, number[][]> = {
  'business-flyer': [[234, 242, 250, 258, 265, 269, 273, 278, 284, 295, 306, 312, 318], [258, 267, 275, 284, 292, 299, 306, 309, 314, 320, 327, 337, 344], [166, 176, 186, 197, 207, 218, 228, 237, 247, 256, 264, 273, 281], [205, 216, 226, 236, 247, 257, 266, 276, 285, 293, 301, 310, 317]],
  'backpacker-traveller': [[236, 236, 238, 244, 249, 260, 272, 284, 296, 307, 319, 331, 341], [274, 281, 286, 287, 290, 296, 302, 312, 323, 335, 346, 357, 367], [259, 262, 266, 271, 277, 284, 291, 299, 306, 313, 320, 327, 333], [301, 305, 309, 313, 318, 323, 331, 338, 346, 353, 361, 368, 374]],
  'vacation-tourist': [[279, 286, 292, 297, 302, 307, 312, 318, 326, 335, 344, 349, 354], [311, 317, 323, 329, 335, 340, 345, 349, 353, 360, 368, 374, 379], [256, 260, 264, 268, 273, 277, 281, 286, 292, 297, 303, 308, 312], [297, 302, 307, 311, 316, 320, 324, 329, 334, 339, 345, 350, 355]],
  'winter-ski-traveller': [[214, 222, 230, 237, 243, 248, 253, 258, 262, 267, 272, 277, 281], [240, 248, 257, 264, 271, 278, 285, 292, 298, 304, 309, 314, 319], [145, 156, 167, 178, 188, 199, 210, 220, 230, 240, 250, 259, 265], [176, 187, 198, 209, 220, 230, 241, 251, 261, 271, 281, 290, 299]],
  'commuter-student': [[219, 224, 230, 236, 242, 248, 254, 260, 266, 272, 279, 287, 295], [249, 256, 262, 267, 273, 280, 286, 292, 298, 304, 310, 317, 324], [172, 180, 188, 196, 205, 213, 222, 230, 238, 246, 254, 262, 269], [209, 217, 226, 234, 242, 250, 258, 266, 274, 282, 290, 297, 304]],
  'senior-traveller': [[221, 230, 238, 246, 253, 260, 264, 269, 275, 282, 294, 300, 306], [235, 244, 252, 261, 268, 271, 275, 281, 287, 297, 307, 315, 320], [168, 179, 190, 200, 211, 221, 232, 242, 252, 261, 269, 278, 286], [186, 197, 207, 218, 228, 238, 247, 256, 265, 273, 281, 289, 297]],
  'family-parent-traveller': [[246, 253, 259, 265, 270, 275, 280, 285, 290, 295, 299, 304, 309], [225, 233, 240, 247, 254, 260, 267, 273, 280, 285, 290, 295, 299], [186, 197, 208, 218, 229, 240, 250, 261, 271, 279, 286, 294, 301], [156, 167, 178, 189, 200, 210, 220, 230, 240, 250, 259, 269, 277]],
  'luxury-first-class-guest': [[219, 226, 232, 239, 246, 252, 259, 264, 269, 273, 278, 283, 287], [246, 254, 262, 269, 276, 283, 290, 296, 303, 309, 315, 321, 326], [152, 163, 174, 184, 194, 205, 215, 226, 235, 244, 253, 262, 270], [184, 193, 204, 215, 225, 236, 246, 256, 265, 274, 282, 291, 298]],
  'athlete-team-traveller': [[216, 219, 223, 228, 237, 249, 261, 273, 286, 298, 310, 322, 332], [255, 263, 267, 271, 275, 281, 289, 301, 313, 325, 336, 348, 358], [260, 264, 270, 275, 281, 288, 296, 303, 311, 318, 325, 333, 339], [304, 308, 312, 317, 322, 328, 336, 344, 351, 359, 367, 374, 381]],
  'photographer-traveller': [[242, 250, 256, 263, 270, 276, 282, 289, 295, 301, 308, 314, 319], [219, 227, 235, 242, 250, 256, 263, 269, 275, 282, 288, 294, 299], [187, 197, 206, 217, 226, 236, 245, 254, 262, 271, 279, 287, 295], [167, 176, 186, 196, 205, 215, 223, 231, 239, 247, 255, 263, 269]],
  'traveller-92f20c': [[227, 236, 244, 251, 258, 265, 272, 278, 284, 290, 298, 304, 310], [240, 249, 257, 265, 273, 280, 284, 290, 296, 304, 312, 318, 324], [174, 185, 195, 205, 215, 226, 236, 246, 255, 264, 273, 281, 289], [191, 202, 212, 222, 232, 242, 251, 260, 268, 276, 284, 292, 300]],
  'family-traveller-9af47e': [[246, 253, 259, 265, 270, 275, 280, 285, 290, 295, 299, 304, 309], [225, 233, 240, 247, 254, 260, 267, 273, 280, 285, 290, 295, 299], [186, 197, 208, 218, 229, 240, 250, 261, 271, 279, 286, 294, 301], [156, 167, 178, 189, 200, 210, 220, 230, 240, 250, 259, 269, 277]],
  'passenger-ac425a': [[271, 276, 282, 287, 292, 297, 301, 306, 310, 314, 319, 323, 327], [235, 241, 247, 252, 258, 263, 268, 273, 277, 282, 286, 291, 295], [227, 235, 243, 251, 259, 268, 276, 284, 292, 300, 308, 316, 323], [182, 190, 197, 205, 212, 219, 226, 233, 241, 249, 256, 263, 269]],
  'backpacker-f56207': [[219, 221, 225, 230, 239, 251, 263, 275, 287, 299, 311, 323, 334], [258, 265, 270, 273, 278, 283, 291, 303, 315, 327, 338, 350, 360], [260, 264, 269, 275, 280, 288, 296, 303, 310, 318, 325, 332, 339], [304, 308, 312, 316, 322, 328, 335, 343, 351, 359, 366, 374, 380]],
  'cafe-customer-ca7e8e': [[226, 232, 239, 245, 252, 258, 264, 270, 274, 279, 283, 287, 292], [254, 261, 268, 275, 281, 288, 294, 300, 306, 312, 318, 324, 330], [161, 170, 180, 190, 199, 209, 219, 229, 238, 247, 255, 264, 271], [193, 202, 210, 220, 230, 240, 250, 259, 268, 277, 285, 293, 300]],
  'salaryman-commuter-4170c1': [[237, 246, 254, 261, 268, 274, 279, 284, 290, 299, 308, 314, 320], [262, 270, 278, 286, 294, 302, 308, 315, 319, 326, 332, 340, 345], [169, 179, 189, 199, 210, 220, 229, 239, 249, 257, 266, 274, 282], [208, 219, 229, 239, 249, 259, 268, 278, 287, 295, 303, 311, 318]],
  'city-commuter-52a53f': [[266, 271, 276, 282, 287, 292, 297, 302, 307, 312, 317, 322, 327], [290, 296, 302, 307, 313, 318, 323, 328, 333, 338, 342, 347, 351], [213, 219, 226, 232, 238, 244, 249, 256, 261, 267, 273, 279, 284], [252, 259, 265, 271, 278, 284, 290, 296, 302, 307, 313, 319, 324]],
  'commuter-381e7f': [[251, 257, 263, 269, 274, 279, 284, 290, 295, 300, 305, 310, 314], [276, 282, 289, 295, 301, 306, 311, 317, 322, 327, 332, 336, 341], [197, 204, 210, 216, 223, 229, 236, 242, 249, 255, 261, 267, 272], [236, 243, 250, 256, 263, 269, 276, 282, 289, 295, 301, 307, 312]],
  'student-with-backpack-65d2b4': [[216, 222, 227, 234, 240, 246, 252, 258, 264, 271, 278, 286, 293], [246, 253, 259, 265, 271, 278, 284, 291, 297, 303, 309, 316, 323], [169, 177, 186, 195, 204, 212, 221, 229, 237, 246, 254, 262, 269], [206, 215, 223, 232, 241, 249, 257, 265, 273, 281, 289, 297, 303]],
  'student-in-a-hoodie-7c8223': [[212, 220, 228, 235, 241, 246, 251, 256, 261, 266, 271, 275, 280], [238, 246, 255, 262, 269, 276, 283, 290, 296, 303, 308, 313, 318], [143, 154, 165, 176, 186, 197, 208, 219, 229, 239, 249, 258, 264], [173, 185, 196, 207, 218, 229, 239, 249, 260, 270, 279, 289, 298]],
  'visitor-with-badge-1005a3': [[235, 243, 250, 257, 264, 270, 276, 283, 290, 297, 303, 310, 315], [210, 219, 227, 236, 244, 250, 255, 261, 266, 276, 283, 290, 295], [180, 190, 201, 212, 222, 232, 242, 250, 259, 268, 276, 285, 293], [159, 169, 180, 190, 200, 210, 218, 227, 235, 243, 251, 259, 266]],
  'spectator-d086fe': [[270, 283, 293, 302, 310, 318, 327, 335, 342, 350, 358, 366, 373], [293, 304, 317, 326, 335, 344, 353, 361, 370, 378, 386, 394, 402], [256, 267, 278, 289, 297, 305, 313, 320, 332, 345, 358, 369, 378], [295, 307, 318, 326, 339, 352, 362, 371, 379, 387, 396, 409, 417]],
  'neighborhood-child-8cc5ac': [[289], [333], [306], [374]],
};

interface Arm {
  hand: number;
  side: number;
  child: boolean;
  wrist: Vector3;
  rings: { joint: number; amount: number; centre: Vector3 }[];
}

const base = new Matrix4(), wrist = new Matrix4(), hinge = new Matrix4(), bend = new Matrix4();
const turn = new Euler(0, 0, 0, 'YXZ');
const target = new Vector3(), guide = new Vector3(), scale = new Vector3();

/** Two knuckle folds on the private gesture rig. Each fold adds displacement
 * proportional to distance beyond its own plane, zero on the join. This
 * opens the four fingers progressively without splitting a seam or moving
 * the base of the thumb. Both new joints follow the hand during all other
 * clips, where the bound vertex positions must be reproduced exactly. */
export class RestHand {
  private readonly arm: Arm;
  private readonly joint: number;
  private readonly proximal: Matrix4;
  private readonly distal: Matrix4;
  private readonly elbow: Vector3;
  private readonly fit?: number[][];

  constructor(geometry: BufferGeometry, id: string, arm: Arm, joint: number) {
    this.arm = arm;
    this.joint = joint;
    this.fit = contact[id];
    const { hand, child, side } = arm;
    this.elbow = new Vector3(side * (child ? 0.130 : 0.164), child ? 0.684 : 0.73, child ? 0.123 : 0.18);
    const { position, bone } = geometry.attributes;
    const n = new Vector3(-side * 0.49, -0.80, 0.34), p = new Vector3();
    let end = -Infinity, start = Infinity;
    for (let i = 0; i < bone.count; i++) if (bone.getX(i) === hand) {
      const d = p.fromBufferAttribute(position, i).dot(n);
      start = Math.min(start, d);
      end = Math.max(end, d);
    }
    const a = end - 0.42 * (end - start), b = end - 0.205 * (end - start);
    for (let i = 0; i < bone.count; i++) if (bone.getX(i) === hand) {
      const d = p.fromBufferAttribute(position, i).dot(n);
      if (d > a) bone.setX(i, d > b ? joint + 1 : joint);
    }
    function fold(x: number, y: number, z: number, at: number) {
      return new Matrix4().set(x*n.x, x*n.y, x*n.z, -x*at,
        y*n.x, y*n.y, y*n.z, -y*at, z*n.x, z*n.y, z*n.z, -z*at, 0, 0, 0, 0);
    }
    this.proximal = fold(0.045 * side, 0.070, 0.27, a);
    this.distal = fold(0.090 * side, 0.210, 0.86, b);
    for (let i = 0; i < 16; i++) this.distal.elements[i] += this.proximal.elements[i];
  }

  close(row: Float32Array): void {
    const i = 12 * this.arm.hand;
    row.copyWithin(12 * this.joint, i, i + 12);
    row.copyWithin(12 * (this.joint + 1), i, i + 12);
  }

  place(row: Float32Array, frame: number, hold: Hold, amount: number): boolean {
    if (!hold || !amount || !this.fit) return false;
    const points = this.fit[2 * (hold - 1) + Number(this.arm.side < 0)];
    const k = Math.floor(frame / 10);
    const t = (frame - 10 * k) / (k === points.length - 2 ? 9 : 10);
    const pitch = (points[k] + t * ((points[k + 1] ?? points[k]) - points[k])) / 1000;
    this.move(row, hold, amount, pitch);
    return true;
  }

  /** Rotate a rigid forearm about the fitted elbow. During a change of
   * hold, lift the hand in an arc before lowering it onto its new support. */
  move(row: Float32Array, hold: Hold, amount: number, pitch: number): void {
    const { hand, side, wrist: pivot, rings } = this.arm;
    const pose = positions[hold - 1], at = 12 * hand;
    const current = Math.atan2(row[at + 9], row[at + 5]);
    const angle = current + amount * (pitch - current) - 0.44 * amount * (1 - amount);
    const { x, y, z } = this.elbow;
    base.makeRotationY(pose.inward * side * amount).multiply(hinge.makeRotationX(angle))
      .setPosition(x, y + row[7], z).multiply(hinge.makeTranslation(-x, -y, -z));
    writeBone(row, hand - 1, base);
    // The seated sleeve is gathered over the wrist. As the forearm
    // rotates, slide the hand out over the knee and unfold the cuff.
    target.set(pivot.x - 0.006 * side, pivot.y - 0.006, pivot.z + (this.arm.child ? 0.023 : 0.031));
    const pivotHand = (joint: number, centre: Vector3, w: number, taper: number) => {
      turn.set(w * pose.pitch, w * side * pose.turn, w * side * pose.roll, 'YXZ');
      hinge.makeTranslation(-centre.x, -centre.y, -centre.z);
      wrist.makeRotationFromEuler(turn).scale(scale.setScalar(1 - taper * amount))
        .setPosition(guide).multiply(hinge).premultiply(base);
      writeBone(row, joint, wrist);
    };
    // Keep the two wrist sections in sequence from inside the cuff to
    // the base of the hand. A single rotation can fold them back over it.
    for (const ring of rings) {
      guide.lerpVectors(rings[rings.length - 1].centre, target, ring === rings[0] ? 0.48 : 0);
      guide.x -= side * (this.arm.child ? 0.003 : 0.006);
      guide.lerpVectors(ring.centre, guide, amount);
      pivotHand(ring.joint, ring.centre, amount * ring.amount, 0.13);
    }
    guide.lerpVectors(pivot, target, amount);
    pivotHand(hand, pivot, amount, 0);
    const extend = (joint: number, delta: Matrix4) => {
      bend.identity();
      for (let i = 0; i < 15; i++) bend.elements[i] += amount * pose.open * delta.elements[i];
      writeBone(row, joint, bend.premultiply(wrist));
    };
    extend(this.joint, this.proximal);
    extend(this.joint + 1, this.distal);
  }
}
