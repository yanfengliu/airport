import { Matrix4, Quaternion, Vector3 } from 'three';
import type { CabinRig } from './cabin-rig.ts';
import { plant } from './bin-clearance.ts';
import { progress } from './bin-lift.ts';

const mix = (a: number, b: number, n: number) => a + (b - a) * n;

// Work in the aisle frame. The centre of the step is different for
// each slot, even among the travellers sharing one compartment.
export function binFeet(rig: CabinRig, root: Matrix4, t: number, trail: number,
  slot: number, pitch: number, entry: Matrix4[] | undefined, base?: Matrix4) {
  if (!t || t >= 1) return;
  const { bind, pose } = rig;
  const inverse = root.clone().invert();
  const size = root.elements[5], scale = new Vector3().setScalar(size);
  const station = slot - trail*.348;
  const large = Math.abs(station);
  const contact: Vector3[] = [], swing: number[] = [];
  const hip = rig.joint(0).applyMatrix4(root);
  const both = [14,18];
  for (const leg of both) {
    const foot = leg+2, sign = leg === 14 ? 1 : -1;
    const near = sign === trail;
    // Set one foot, load it, bring the other across. Face a little
    // towards the roller, rolling up on the ball to raise the heel.
    const turn = near ? progress(t,.004,.064) : progress(t,.065,.135);
    const plant1 = near ? 0 : progress(t,.185,.303);
    const set = near ? progress(t,.308,.489) : progress(t,.491,.58);
    const return1 = near ? 0 : progress(t,.708,.793);
    const shift = near ? progress(t,.795,.842) : progress(t,.843,.912);
    // The transfer to a row has its own step. Only a passenger
    // waiting at the shelf needs to settle back into this stance.
    const settle = !entry ? 0 : near ? progress(t,.917,.955) : progress(t,.956,.994);
    const load = set-shift;
    const travel = (s: number) => 4*s*(1-s);
    const lift = (travel(turn)*.033 + travel(set)*(.029+.039*large) + travel(plant1)*.029 + travel(return1)*.032
      + travel(shift)*(.031+.047*large) + travel(settle)*.051);
    const x = sign*.102*size + (near ? station*load :
      station*load+(-.61*station+trail*.052)*(return1-shift) - trail*.09*(plant1-set));
    const z = near ? .023-.069*load : -.060+.129*load-.017*(return1-shift)+.112*(plant1-set);
    const aim = sign*.073 + trail*.206*load;
    const stretch = progress(t,.70,.765) - progress(t,.807,.856);
    const roll = Math.max(pitch, .405*load + .486 * stretch);
    const m = new Matrix4().makeRotationY(aim).multiply(new Matrix4().makeRotationX(roll));
    const toe = new Vector3(bind[foot].x,.004,.156).applyMatrix4(m).multiplyScalar(size);
    m.setPosition(x-toe.x,0,z-toe.z).scale(scale);
    // Splice to the real incoming heel and the pose that starts the
    // next step. Rotate about the ankle instead of blending columns.
    if (turn < 1 || settle) {
      const from = turn<1
        ? new Matrix4().makeRotationY(-trail*Math.PI/2).scale(scale).multiply(entry![foot])
        : new Matrix4().makeScale(size,size,size).multiply(entry![foot]);
      const weight = turn<1 ? turn : 1-settle;
      const ankle = bind[foot].clone().applyMatrix4(from).lerp(bind[foot].clone().applyMatrix4(m),weight);
      const rotation = (a: Matrix4) => new Quaternion().setFromRotationMatrix(new Matrix4().extractRotation(a)).normalize();
      m.makeRotationFromQuaternion(rotation(from).slerp(rotation(m),weight)).scale(scale);
      m.setPosition(ankle.sub(bind[foot].clone().applyMatrix4(m)));
    }
    pose[foot].multiplyMatrices(inverse,m);
    plant(rig,foot);
    pose[foot].elements[13] += lift/size;
    pose[foot+1].copy(pose[foot]);

    const point = new Vector3(bind[foot].x,.004,.052+.107*progress(roll,0,.29));
    point.applyMatrix4(pose[foot]).applyMatrix4(root);
    swing.push(travel(turn)+travel(set)+travel(plant1)+travel(return1)+travel(shift)+travel(settle));
    contact.push(point.sub(hip));
  }
  // With one shoe off the carpet the pelvis moves over the planted
  // foot. Move the hips together so neither trouser leg detaches.
  const sum = contact[0].multiplyScalar(swing[1]).addScaledVector(contact[1],swing[0]);
  sum.y = 0;
  const phase = progress(t,.002,.063)-progress(t,.928,.998);
  const shift = sum.multiplyScalar(.64).clampLength(0,.108).multiplyScalar(phase);
  // A shift has to be a turn about the base of the chest. Shearing
  // the column instead left a longer spine at the top of the reach.
  const ribs = rig.joint(3).applyMatrix4(root);
  const spine = ribs.clone().sub(hip);
  const direction = spine.clone().sub(shift);
  direction.y = Math.sqrt(Math.max(.001,spine.lengthSq()-direction.x**2-direction.z**2));
  const pivot = new Matrix4().makeRotationFromQuaternion(
    new Quaternion().setFromUnitVectors(spine.normalize(), direction.normalize()));
  pivot.setPosition(ribs).multiply(new Matrix4().makeTranslation(-ribs.x,-ribs.y,-ribs.z));
  pivot.premultiply(inverse).multiply(root);
  for (let b=0; b<3; b++) pose[b].premultiply(pivot);
  // Both feet set a ceiling on the height of the hips. Keep a little
  // bend at the knee as the foot changes from a heel to toe contact.
  let lower = 0;
  for (const leg of both) {
    const foot = leg+2;
    const socket = bind[leg].clone().applyMatrix4(pose[0]).applyMatrix4(root);
    const ankle = rig.joint(foot).applyMatrix4(root);
    const length = .995*size*(bind[leg].distanceTo(bind[leg+1])+bind[leg+1].distanceTo(bind[foot]));
    const r = socket.sub(ankle);
    const excess = r.y-Math.sqrt(Math.max(.01,length*length-r.x*r.x-r.z*r.z));
    const margin = .025, d=excess-lower;
    if (d > -margin) lower += d>=margin ? d : (d+margin)**2/(4*margin);
  }
  const down = lower*phase/size;
  for (let b=0; b<pose.length; b++) {
    if (b<14 || b>=22) pose[b].elements[13] -= down;
  }
  if (base) base.elements[13] -= down;
  for (const leg of both) {
    const foot = leg+2;
    const rest = pose[leg].clone(), shin = pose[leg+1].clone();
    pose[leg].copy(pose[0]);
    const crouch = progress(t,.184,.251) - progress(t,.339,.401);
    const press = progress(t,.654,.742)-progress(t,.846,.906);
    const pole = new Vector3((leg===14 ? 1 : -1)*(.102+.9*press) + trail*.52*crouch,0,1);
    rig.reach(leg,bind[foot],rig.joint(foot),pole);
    const entering = progress(t,0,.043) - progress(t,.948,1);
    for (const [j,from] of [[leg,rest],[leg+1,shin]] as const) if (entering < 1) {
      const e = pose[j].elements;
      for (let k=0; k<16; k++) e[k] = mix(from.elements[k], e[k], entering);
    }
  }
}
