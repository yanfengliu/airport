// Work with the same rigidly skinned vertices the crowd shader consumes.
// On a turn the seat backs constrain the width of a coat, and the top
// corner of a roller constrains the knee. Fit these in the bin frame.
import { Matrix4, Vector3 } from 'three';
import type { Model } from './library.ts';
import type { CabinRig } from './cabin-rig.ts';
import { SHELF } from './cabin-bin.ts';
import { type LidStroke, progress } from './bin-lift.ts';

const upper = [0, 1, 2, 3, 4, 5, 6, 10, 22, 23, 24, 25, 26, 27, 28, 29, 30];
const groups = [
  [14, 15, 18, 19], [16, 17, 20, 21], [7, 8, 9], [11, 12, 13],
];
const measured = new WeakMap<Model, Vector3[][]>();
function points(model: Model): Vector3[][] {
  let byBone = measured.get(model);
  if (!byBone) {
    const { bone, position } = model.geometry.attributes;
    byBone = Array.from({ length: model.info.bones! }, () => []);
    for (const i of new Set(model.geometry.index!.array)) {
      byBone[bone.getX(i)].push(new Vector3().fromBufferAttribute(position, i));
    }
    measured.set(model, byBone);
  }
  return byBone;
}

const p = new Vector3();
export function soleHeight(actor: Model, foot: number, m: Matrix4): number {
  const verts = points(actor), e = m.elements;
  let low = Infinity;
  for (const b of [foot, foot+1]) for (const v of verts[b]) low = Math.min(low, e[1]*v.x + e[5]*v.y + e[9]*v.z);
  return low + e[13];
}

export function plant(rig: CabinRig, foot: number): void {
  const m = rig.pose[foot];
  m.elements[13] -= soleHeight(rig.actor,foot,m);
  rig.pose[foot+1].copy(m);
}

function clearLid(t: number): number {
  return progress(t, 0.047, 0.097) - progress(t, 0.162, 0.20)
    + progress(t, 0.82, 0.853) - progress(t, 0.914, 0.96);
}

// The eyes lead the gesture. Watch the pull, check the floor handle,
// then track the leading end of the case before turning to the lid.
// Positive pitch in the actor frame looks down.
function headTurn(rig: CabinRig, trail: number, t: number, lid: LidStroke) {
  if (!rig.actor.neck || rig.bind[11].y<1.25 || !t || t >= 1) return;
  const door = lid !== 'both' ? 0 : progress(t,.002,.054)-progress(t,.137,.219);
  const grip = progress(t,.156,.247)-progress(t,.31,.439);
  const follow = progress(t,.354,.532)-progress(t,.715,.806);
  const close = progress(t,.72,.83)-progress(t,.903,.981);
  const pitch = -.32*door+.366*grip-.307*follow-.34*close;
  const pan = trail*(.273*grip+.143*follow-.265*door-.215*close);
  const pivot = rig.bind[5];
  return (weight: number) => new Matrix4().makeTranslation(pivot.x,pivot.y,pivot.z)
    .multiply(new Matrix4().makeRotationY(pan*weight))
    .multiply(new Matrix4().makeRotationX(pitch*weight))
    .multiply(new Matrix4().makeTranslation(-pivot.x,-pivot.y,-pivot.z));
}

// Keep the face, jaw and collar on one frame. Lower the hips before
// solving the legs and arms so the feet can plant and palms can aim.
export function bendUnderLid(rig: CabinRig, root: Matrix4, base: Matrix4, centre: Vector3, half: number,
  trail: number, t: number, open: number, roll: number, lid: LidStroke): void {
  const byBone = points(rig.actor), body = root.clone().multiply(base);
  const brace = rig.bind[11].y<1.25 ? rig.actor.neck ? progress(t,.51,.615) - progress(t,.794,.838) : 0 :
    progress(t,.62,.723) - progress(t,.763,.823);
  if (brace>0) {
    // Rock back at the hips as the suitcase passes eye level. Both
    // shoulders follow the spine. Leave space to bring the far arm
    // forward of the cheek before reaching over the crown for the lid.
    const y = rig.bind[14].clone().applyMatrix4(body).y, z=root.elements[14];
    const rock = new Matrix4().makeRotationX((rig.bind[11].y<1.25 ? -.246 : -.245) * brace);
    rock.setPosition(0,y,z).multiply(new Matrix4().makeTranslation(0,-y,-z));
    body.premultiply(rock);
  }
  const chest = rig.bind[3].y;
  const tilt = roll ? new Matrix4().makeTranslation(0, chest, 0).multiply(new Matrix4().makeRotationZ(roll))
    .multiply(new Matrix4().makeTranslation(0, -chest, 0)) : undefined;
  const lean = tilt ? body.clone().multiply(tilt) : body;
  const look = headTurn(rig,trail,t,lid);
  const turned = look?.(1);
  const head = turned ? lean.clone().multiply(turned) : lean;
  let high = -Infinity, min = Infinity, max = -Infinity, ahead = -Infinity;
  for (const b of upper) for (const v of byBone[b] ?? []) {
    p.copy(v).applyMatrix4(b < 3 ? body : b===5 ? head : lean);
    high = Math.max(high, p.y);
    min = Math.min(min, p.z);
    max = Math.max(max, p.z);
    ahead = Math.max(ahead, p.x * trail - (rig.bind[11].y<1.25 && rig.actor.neck ? .4*progress(centre.y-p.y,.19,.32) : 0));
  }
  const room = 0.263, depth = Math.min(1, 2 * room / (max - min));
  const shift = Math.max(-room - min * depth, Math.min(room - max * depth, 0));
  const limit = centre.x * trail - half - 0.009;
  const shed = rig.bind[11].y<1.25 && rig.actor.neck ? progress(t,.690,.760) : progress(t,.733,.82);
  const move = Math.max(0, ahead - limit) * (1 - shed) * (1 - progress(centre.y - high, 0.18, 0.24));
  const e = body.elements;
  for (const i of [2, 6, 10, 14]) e[i] *= depth;
  e[14] += shift;
  e[12] -= trail * move;
  // In a cross section the lowest supporting diagonal of the swinging
  // panel is tangent to its arc at 45 degrees. Include the latch and trim.
  let drop = Math.max(0, high - (SHELF.hinge - 0.036));
  const dodge = clearLid(t);
  if (dodge) {
    if (tilt) lean.copy(body).multiply(tilt);
    if (turned) head.copy(lean).multiply(turned);
    let edge = -Infinity;
    for (const b of upper) for (const v of byBone[b] ?? []) {
      p.copy(v).applyMatrix4(b < 3 ? body : b===5 ? head : lean);
      edge = Math.max(edge, p.y + p.z);
    }
    const clear = SHELF.front + SHELF.hinge - 0.381 * Math.SQRT2 - 0.018;
    // A nearly horizontal lid clears the crown on its inside face.
    // Standing straight here gives the operator room to reach the lip.
    const angle = open * Math.PI / 2;
    const behind = angle ? high - SHELF.hinge + ((SHELF.front - min) * Math.cos(angle) + 0.019) / Math.sin(angle) : Infinity;
    const anticipate = t>.5 ? .082*progress(high,1.781,1.882) : 0;
    const cross = edge - clear, gap = cross - behind - anticipate;
    // Round both changes of constraint. Keep a conservative clearance
    // as the crown passes under the hinge, then settle into the duck.
    const span = .116;
    const arc = gap <= 0 ? cross : gap >= span ? behind+anticipate : cross - gap*gap/span*(2-gap/span);
    const advance = arc*dodge - drop;
    const pad = .029 * dodge;
    if (advance > -pad) drop += advance >= pad ? advance : (advance+pad)**2 / (4*pad);
  }
  // Distances above are in metres. The leg and arm solves run in rig space.
  e[13] -= drop;
  base.elements[13] -= drop / root.elements[5];
  body.premultiply(root.clone().invert());
  if (tilt) lean.copy(body).multiply(tilt);
  for (const b of upper) rig.pose[b]?.copy(b < 3 ? body : lean);
  if (turned && look) {
    rig.pose[5].multiply(turned);
    // The intermediate skin rings distribute the look along the neck.
    for (let b=22; b<=30; b++) rig.pose[b]?.multiply(look((31-b)/10));
  }
  for (const b of [7, 11, 14, 18]) rig.pose[b].copy(base);
}

export function clearAisle(rig: CabinRig, root: Matrix4, centre: Vector3, half: number,
  trail: number, t: number, angle: number, operate: number, push: number, width: number, length: number, tip: number, planted = false): void {
  const byBone = points(rig.actor), inverse = root.clone().invert();
  const dodge = clearLid(t);
  const s = Math.sin(tip * Math.PI / 2), c = Math.cos(tip * Math.PI / 2);
  const height = (c * length + s * width) / 2;
  const front = centre.z - (s * length + c * width) / 2;
  for (const [g, bones] of groups.entries()) {
    if (g < 2 && planted) continue;
    let sleeve = -Infinity, low = Infinity, high = -Infinity, min = Infinity, max = -Infinity, ahead = -Infinity;
    for (const b of bones) {
      const m = rig.pose[b];
      if (!m) continue;
      m.premultiply(root);
      for (const v of byBone[b]) {
        p.copy(v).applyMatrix4(m);
        low = Math.min(low, p.y);
        high = Math.max(high, p.y);
        min = Math.min(min, p.z);
        max = Math.max(max, p.z);
        ahead = Math.max(ahead, p.x * trail);
        if (g >= 2 && b !== bones[2] && Math.abs(p.y - centre.y) < height + .045 && p.z > front - .045) {
          // Do not release the entire cuff on the frame the last
          // vertex passes the corner. Relax through the clear band.
          const margin = Math.max(Math.abs(p.y-centre.y)-height,front-p.z);
          sleeve = Math.max(sleeve, p.x*trail - .5*progress(margin,.006,.045));
        }
      }
    }
    if (!Number.isFinite(low)) continue;
    // Ease out of the seat-back envelope over a cuff's height. A hard
    // height switch used to move a whole arm 51 mm with the last vertex.
    const room = 0.263 + 0.051 * progress(low, 1.32, 1.42);
    // Apply a single fit around the hand. Independent clamps can
    // separate the elbow from the sleeve or the palm from the case.
    const hand = g >= 2 ? p.copy(rig.palms[g-2]).applyMatrix4(rig.pose[bones[2]]).z : 0;
    const pivot = Math.max(-room + 0.034, Math.min(room - 0.034, hand));
    const depth = g < 2 ? Math.min(1, 2*room / (max - min)) :
      Math.min(1, (room - pivot) / Math.max(0.001, max - hand), (room + pivot) / Math.max(0.001, hand - min));
    const shift = g >= 2 ? pivot - hand * depth :
      Math.max(-room - min*depth, Math.min(room - max*depth, 0));
    const limit = centre.x * trail - half - 0.009;
    const move = g < 2 ? Math.max(0, ahead - limit) * (1 - progress(t, 0.733, 0.82)) : 0;
    const wrist = g >= 2 ? p.copy(rig.bind[bones[2]]).applyMatrix4(rig.pose[bones[2]]).x : 0;
    const span = sleeve - wrist * trail;
    // Take in the loose sleeve around the wrist without changing
    // finger contact or pulling the forearm off the elbow.
    const free = progress(wrist*trail-limit,-.023,.016);
    let press = span>0 && t>.16 && t<.83
      ? 1 - (1-Math.max(.22, Math.min(1, (limit-wrist*trail)/span))) * progress(span,0,.028) * (1-free) : 1;
    if (rig.bind[11].y < 1.25 && rig.actor.neck) press = Math.max(press, .82);
    const ceiling = SHELF.hinge - 0.043;
    // At either end of the lift keep the cuff below and in front
    // of the rotating door. Its leading corner sweeps furthest at 45°.
    const sweep = 0.381 * (Math.cos(angle) + Math.sin(angle)) + 0.018;
    const lid = SHELF.front + SHELF.hinge - sweep;
    // Measure the cuff after fitting the arm in the aisle.
    let over = 0;
    if (dodge && g >= 2) for (const b of bones) for (const v of byBone[b]) {
      p.copy(v).applyMatrix4(rig.pose[b]);
      over = Math.max(over, p.y + p.z * depth + shift - lid);
    }
    const duck = Math.min(0, ceiling - high, -over * dodge);
    const operating = g === (trail > 0 ? 3 : 2);
    let fit = g < 2 ? 1 : 1 - (operating ? operate : push);
    if (fit < 1) for (const b of bones) for (const v of byBone[b]) {
      p.copy(v).applyMatrix4(rig.pose[b]);
      const bound = 0.265 + 0.056 * progress(p.y, 1.32, 1.42);
      if (Math.abs(p.z) > bound && p.y < SHELF.floor + 0.054) {
        const delta = p.z * (1 - depth) - shift;
        // The operating fingers must be able to touch the trim directly.
        const clear = operating ? Number(p.y >= SHELF.floor + 0.004)
          : progress(p.y, SHELF.floor + 0.004, SHELF.floor + 0.054);
        if (clear < 1) fit = Math.max(fit, (1 - clear) * Math.min(1, (p.z - Math.sign(p.z) * bound) / delta));
      }
    }
    for (const b of bones) {
      const m = rig.pose[b];
      if (!m) continue;
      const e = m.elements;
      if (press < 1 && b !== bones[2]) {
        for (const i of [0, 4, 8, 12]) e[i] *= press;
        e[12] += wrist * (1 - press);
      }
      e[12] -= trail * move;
      e[13] += duck * fit;
      for (const i of [2, 6, 10, 14]) e[i] *= 1 + (depth - 1) * fit;
      e[14] += shift * fit;
      m.premultiply(inverse);
    }
  }
}

/** Support point of the posed hand in the direction of the roller. */
export function handTip(rig: CabinRig, arm: number, mat: Matrix4, trail: number, pad = 0): Vector3 {
  const e = mat.elements, out = new Vector3();
  let high = -Infinity, n = 0;
  for (const v of points(rig.actor)[arm+2]) {
    const k = trail * (e[0] * v.x + e[4] * v.y + e[8] * v.z);
    if (k > high + 1e-6) {
      out.copy(v);
      n = 1;
      high = k;
    } else if (Math.abs(k - high) < 1e-6) {
      out.add(v);
      n++;
    }
  }
  if (!pad) return out.divideScalar(n);
  // A rolling grip transfers pressure between fingers. Keep the
  // foremost depth exact, but move the anchor along the surface
  // continuously as the neighbouring finger pads come into contact.
  const normal = new Vector3(e[0], e[4], e[8]).multiplyScalar(trail);
  out.setScalar(0);
  n = 0;
  for (const v of points(rig.actor)[arm+2]) {
    const weight = progress(v.dot(normal), high - pad, high);
    if (!weight) continue;
    out.addScaledVector(v, weight);
    n += weight;
  }
  out.divideScalar(n);
  return out.addScaledVector(normal, high - out.dot(normal));
}

/** The wear strip projects a little beyond the skin of a shut door.
 * Catch the front of the roll high enough to clear it with every digit. */
export function lipContact(rig: CabinRig, arm: number, sign: number, angle: number, curl: number): Vector3 {
  const pitch = new Matrix4().makeRotationZ(sign * curl);
  const tip = handTip(rig, arm, pitch, sign);
  if (angle < 0.06) {
    tip.applyMatrix4(pitch);
    let low = tip.y;
    for (const v of points(rig.actor)[arm+2]) {
      p.copy(v).applyMatrix4(pitch);
      if (sign * (tip.x - p.x) < 0.014) low = Math.min(low, p.y);
    }
    tip.y -= Math.max(0, tip.y - low - 0.009) * (1 - progress(angle, 0, 0.06));
    tip.applyMatrix4(pitch.transpose());
  }
  return tip;
}
