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
  'business-flyer': [[235, 242, 250, 258, 265, 269, 273, 278, 284, 295, 308, 319, 326], [262, 271, 280, 288, 297, 304, 307, 309, 314, 320, 327, 337, 347], [170, 181, 192, 202, 212, 223, 233, 243, 253, 263, 273, 282, 291], [209, 219, 230, 240, 251, 261, 271, 281, 290, 300, 309, 318, 326]],
  'backpacker-traveller': [[236, 236, 238, 244, 249, 260, 272, 284, 296, 307, 319, 331, 341], [274, 281, 286, 287, 290, 296, 302, 312, 323, 335, 346, 357, 367], [268, 272, 277, 282, 288, 294, 300, 305, 311, 316, 324, 333, 342], [310, 314, 319, 324, 329, 335, 341, 347, 353, 359, 364, 370, 378]],
  'vacation-tourist': [[279, 286, 292, 297, 302, 307, 312, 318, 324, 330, 337, 343, 348], [311, 317, 323, 327, 330, 334, 337, 341, 348, 354, 360, 366, 372], [249, 253, 257, 261, 264, 268, 272, 276, 280, 284, 288, 292, 298], [293, 297, 301, 305, 308, 312, 316, 320, 324, 328, 332, 336, 340]],
  'winter-ski-traveller': [[217, 223, 230, 237, 244, 250, 256, 263, 269, 275, 281, 287, 293], [243, 252, 259, 266, 274, 281, 288, 294, 301, 307, 314, 320, 325], [148, 160, 171, 182, 193, 203, 214, 225, 235, 246, 256, 266, 275], [178, 189, 201, 212, 223, 233, 244, 254, 265, 275, 285, 295, 303]],
  'commuter-student': [[223, 230, 236, 243, 249, 259, 268, 277, 287, 296, 305, 313, 318], [251, 259, 266, 273, 280, 287, 295, 302, 310, 319, 328, 337, 346], [177, 186, 194, 204, 213, 222, 232, 241, 250, 259, 270, 281, 291], [213, 223, 232, 240, 249, 258, 267, 276, 285, 294, 304, 315, 324]],
  'senior-traveller': [[224, 232, 240, 247, 255, 260, 264, 269, 275, 282, 294, 307, 316], [239, 247, 255, 263, 268, 271, 275, 281, 287, 297, 307, 317, 325], [174, 185, 196, 207, 218, 228, 238, 249, 259, 269, 279, 289, 298], [191, 202, 213, 224, 235, 245, 255, 265, 275, 285, 294, 304, 312]],
  'family-parent-traveller': [[245, 252, 259, 266, 272, 279, 285, 291, 297, 303, 309, 316, 323], [227, 235, 242, 249, 256, 263, 270, 276, 283, 289, 295, 301, 307], [189, 200, 212, 222, 233, 244, 254, 265, 275, 286, 296, 305, 313], [159, 170, 181, 192, 203, 213, 224, 234, 244, 254, 263, 273, 281]],
  'luxury-first-class-guest': [[226, 234, 241, 248, 254, 261, 267, 274, 280, 287, 294, 302, 309], [251, 259, 268, 276, 285, 292, 298, 305, 312, 318, 325, 331, 337], [158, 169, 180, 191, 202, 212, 222, 233, 243, 253, 263, 273, 282], [189, 199, 210, 221, 232, 242, 253, 263, 273, 283, 292, 302, 310]],
  'athlete-team-traveller': [[216, 219, 223, 228, 237, 249, 261, 273, 286, 298, 310, 322, 332], [255, 263, 267, 271, 275, 281, 289, 301, 313, 325, 336, 348, 358], [273, 278, 284, 290, 296, 303, 309, 315, 321, 326, 332, 341, 350], [315, 320, 325, 331, 338, 344, 351, 357, 363, 369, 375, 381, 387]],
  'photographer-traveller': [[245, 252, 260, 268, 276, 283, 289, 294, 304, 316, 325, 334, 341], [222, 230, 238, 247, 254, 262, 270, 275, 280, 287, 296, 304, 311], [191, 202, 212, 222, 231, 241, 251, 260, 270, 279, 288, 297, 305], [171, 181, 191, 201, 210, 220, 229, 238, 248, 256, 265, 274, 282]],
  'traveller-92f20c': [[231, 239, 247, 256, 264, 270, 274, 278, 284, 290, 301, 313, 324], [245, 254, 262, 271, 278, 281, 284, 290, 296, 304, 314, 323, 332], [179, 190, 201, 211, 221, 232, 242, 252, 262, 272, 281, 291, 299], [196, 207, 217, 228, 238, 248, 258, 267, 277, 286, 296, 305, 313]],
  'family-traveller-9af47e': [[245, 252, 259, 266, 272, 279, 285, 291, 297, 303, 309, 316, 323], [227, 235, 242, 249, 256, 263, 270, 276, 283, 289, 295, 301, 307], [189, 200, 212, 222, 233, 244, 254, 265, 275, 286, 296, 305, 313], [159, 170, 181, 192, 203, 213, 224, 234, 244, 254, 263, 273, 281]],
  'passenger-ac425a': [[264, 269, 274, 279, 285, 290, 295, 300, 305, 311, 317, 323, 329], [230, 235, 241, 247, 252, 257, 263, 268, 273, 278, 283, 289, 295], [226, 234, 242, 250, 258, 267, 275, 283, 291, 299, 306, 314, 321], [181, 189, 196, 204, 211, 218, 225, 232, 239, 247, 254, 261, 268]],
  'backpacker-f56207': [[219, 221, 225, 230, 239, 251, 263, 275, 287, 299, 311, 323, 334], [258, 265, 270, 273, 278, 283, 291, 303, 315, 327, 338, 350, 360], [272, 277, 283, 290, 296, 302, 308, 314, 320, 325, 331, 340, 349], [314, 319, 325, 330, 337, 343, 350, 356, 362, 368, 374, 380, 386]],
  'cafe-customer-ca7e8e': [[231, 238, 245, 252, 258, 264, 270, 276, 283, 290, 297, 304, 310], [257, 265, 273, 280, 288, 295, 302, 308, 314, 320, 326, 332, 338], [165, 175, 185, 195, 205, 215, 224, 234, 244, 253, 263, 272, 280], [197, 206, 215, 225, 235, 245, 255, 264, 274, 283, 292, 301, 309]],
  'salaryman-commuter-4170c1': [[240, 249, 256, 264, 271, 275, 279, 284, 290, 299, 312, 323, 330], [265, 274, 282, 291, 299, 307, 314, 316, 319, 326, 332, 341, 350], [173, 184, 194, 204, 214, 224, 234, 244, 254, 264, 273, 282, 291], [211, 222, 232, 242, 252, 262, 272, 282, 291, 300, 309, 318, 326]],
  'city-commuter-52a53f': [[255, 261, 266, 272, 277, 283, 288, 295, 302, 306, 310, 315, 319], [282, 288, 293, 299, 304, 309, 314, 319, 325, 332, 339, 346, 352], [206, 212, 218, 224, 229, 235, 241, 247, 252, 258, 264, 270, 275], [247, 253, 259, 265, 270, 276, 282, 287, 293, 298, 304, 309, 314]],
  'commuter-381e7f': [[242, 247, 253, 259, 265, 270, 276, 281, 287, 294, 301, 308, 312], [271, 276, 282, 288, 293, 299, 304, 309, 314, 320, 325, 332, 339], [191, 197, 204, 210, 216, 222, 228, 235, 241, 247, 253, 259, 264], [232, 239, 245, 251, 257, 263, 269, 275, 281, 287, 293, 299, 304]],
  'student-with-backpack-65d2b4': [[221, 228, 233, 238, 245, 257, 267, 276, 286, 295, 304, 310, 315], [249, 256, 264, 271, 279, 287, 294, 302, 310, 318, 327, 337, 343], [175, 184, 193, 203, 213, 222, 232, 241, 251, 260, 271, 282, 292], [212, 221, 230, 239, 249, 258, 267, 277, 286, 295, 304, 315, 325]],
  'student-in-a-hoodie-7c8223': [[214, 221, 228, 235, 242, 249, 255, 262, 268, 274, 280, 286, 292], [241, 249, 257, 264, 272, 279, 286, 293, 300, 306, 313, 319, 325], [146, 158, 169, 180, 191, 202, 213, 223, 234, 245, 255, 265, 275], [176, 187, 199, 210, 221, 232, 243, 253, 264, 274, 284, 294, 303]],
  'visitor-with-badge-1005a3': [[239, 247, 255, 262, 265, 270, 276, 283, 295, 307, 319, 326, 332], [215, 224, 232, 241, 248, 252, 255, 261, 266, 276, 285, 294, 301], [186, 197, 207, 218, 228, 239, 249, 259, 269, 279, 289, 298, 306], [165, 175, 186, 196, 207, 217, 227, 236, 246, 255, 265, 274, 282]],
  'spectator-d086fe': [[270, 283, 293, 301, 310, 318, 326, 334, 342, 350, 358, 366, 373], [293, 304, 317, 326, 336, 345, 354, 362, 371, 379, 388, 396, 403], [256, 267, 278, 289, 297, 305, 313, 320, 332, 345, 358, 370, 379], [295, 307, 318, 326, 339, 352, 362, 371, 379, 387, 396, 409, 418]],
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
