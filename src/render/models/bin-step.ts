import { Matrix4, Quaternion, Vector3 } from 'three';
import type { CabinRig } from './cabin-rig.ts';
import type { Bay } from './cabin-bin.ts';
import { progress } from './bin-lift.ts';
import { TREAD } from './crew-step.ts';
import { plant } from './bin-clearance.ts';

// Load a foot only after its toe has reached the recess. Before
// lifting the case, step down to collect it, then climb a second time.
export function climb(t:number, workDoor = true) {
  const up = (a:number,b:number,c:number,d:number) => progress(t,a,b) - progress(t,c,d);
  const latch = workDoor ? up : () => 0;
  return {
    workDoor,
    slide:latch(.016,.071,.253,.296)+up(.375,.475,.937,.981),
    stance:up(.002,.049,.948,.994),
    shoe:latch(.029,.057,.267,.326)+up(.386,.456,.948,.992),
    inSlot:latch(.056,.074,.249,.267)+up(.446,.479,.932,.948),
    weight:latch(.074,.155,.192,.249)+up(.491,.618,.858,.932),
  };
}

// Ease a straightening knee through the last few centimetres of travel.
// A hard reach limit brings either the heel or the hips to an abrupt stop.
function tuck(offset:Vector3, limit:number, span:number) {
  const r = offset.length() - limit;
  if (r > -span) offset.setLength(r >= span ? limit : limit - (span-r)**2 / (4*span));
  return offset;
}

// The step is in the cabin frame. Solve in that frame, then put the
// result back into the same private actor pose as the rest of the lift.
export function stepUp(rig: CabinRig, root: Matrix4, bay: Bay, stop: number, pitch: number,
  phase: ReturnType<typeof climb>, trail: number, t: number, base: Matrix4 | undefined, start?: Matrix4[]) {
  const { shoe, inSlot, weight, slide, stance } = phase;
  if (!t || t>=1) return;
  const { bind,pose } = rig;
  const { side,seats,aisle } = bay.locker;
  const size=root.elements[5], inverse=root.clone().invert();
  const seat=seats.reduce((a,b)=>Math.abs(a.y-aisle)<Math.abs(b.y-aisle)?a:b);
  const edge = Math.abs(seat.y-aisle)-seat.width/2;
  // A compact tread on a two-stage slide. Each deployment is fixed
  // for the whole weight transfer. Only change station while stowed.
  const second = t>.35, slot = -side*(bay.x-stop);
  const centre = -slot*trail + .135;
  const u = centre>.035 ? Math.max(.155,Math.min(.434,centre)) : Math.max(-.117,Math.min(-.065,centre));
  const x = second ? -trail*u : -trail*.073, depth = second ? 0 : .015;
  const home = side*(stop-seat.x-TREAD.x);
  const step = slide ? { home, back:edge, x:home+(x-home)*progress(slide,0,.39), edge:edge+(depth-.035-edge)*slide } : undefined;
  const lead=second&&u<.135?trail:-trail;
  const thigh = lead>0 ? 14 : 18, foot=thigh+2;
  const other = thigh===14 ? 18 : 14;
  const world = (i:number) => root.clone().multiply(pose[i]);
  const place = (i:number) => bind[i].clone().applyMatrix4(world(i));
  floorMarks(rig,root,trail,slot,t,phase.workDoor,start);
  const contact = place(foot);
  pitch = pitch + ((second?.94:.89) - pitch)*shoe;
  const toe = .161 * Math.cos(pitch) + .018*Math.sin(pitch);
  const height = TREAD.rise + .022*(1-inSlot);
  const d=depth+.03-.08*(1-inSlot);
  const q = new Quaternion().setFromRotationMatrix(new Matrix4().extractRotation(world(foot)));
  const facing = new Quaternion().setFromAxisAngle(new Vector3(1,0,0),pitch);
  const target = new Matrix4().makeRotationFromQuaternion(facing);
  pose[foot].copy(target);
  plant(rig,foot);
  target.copy(pose[foot]).scale(new Vector3().setScalar(size));
  target.setPosition(x-size*bind[foot].x, height+size*pose[foot].elements[13],d-size*toe);
  const end = bind[foot].clone().applyMatrix4(target);
  target.makeRotationFromQuaternion(q.slerp(facing,shoe)).scale(new Vector3().setScalar(size));
  const ankle=contact.lerp(end,shoe);
  target.setPosition(ankle.clone().sub(bind[foot].clone().applyMatrix4(target)));
  pose[foot].multiplyMatrices(inverse,target);
  pose[foot+1].copy(pose[foot]);
  // Transfer the pelvis toward the planted ankle until the knee can
  // bend without stretching. Let the movement die away at the ribs.
  const radius=size*(bind[thigh].distanceTo(bind[thigh+1])+bind[thigh+1].distanceTo(bind[foot]));
  if (base && shoe) {
    // Preserve the distance between the ribs and hips. A rigid turn
    // about the lower spine brings the hip across the supporting toe.
    const load = progress(weight, 0,.66);
    const hips = place(0), ribs = place(3);
    const spine = ribs.clone().sub(hips);
    const destination = hips.clone();
    const push = progress(t,.694,.765)-progress(t,.844,.89);
    const flex = second ? .77-.438*push : .23;
    destination.x += (x-hips.x)*load*flex;
    destination.z += (depth-hips.z)*load*.50;
    const direction = ribs.clone().sub(destination);
    const maxOffset = .155;
    const r=Math.hypot(direction.x,direction.z);
    if(r>maxOffset){direction.x*=maxOffset/r;direction.z*=maxOffset/r;}
    direction.y = Math.sqrt(Math.max(.001,spine.lengthSq()-direction.x**2-direction.z**2));
    destination.copy(ribs).sub(direction);
    const pivot= new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromUnitVectors(spine.normalize(),direction.normalize()))
      .setPosition(destination).multiply(new Matrix4().makeTranslation(-hips.x,-hips.y,-hips.z));
    const hip = bind[thigh].clone().applyMatrix4(world(0)).applyMatrix4(pivot);
    const offset=hip.clone().sub(ankle);
    // Lower the whole upper body if that turn would extend the shin.
    const ceiling=Math.sqrt(Math.max(.001,(radius*.996)**2-offset.x**2-offset.z**2));
    const down=offset.y-ceiling;
    const amount=down<-.009?0: down>.009?down:(down+.009)**2/.036;
    const shift = new Matrix4().makeTranslation(0,-amount/size,0);
    pivot.premultiply(inverse).multiply(root);
    for(const b of [0,1,2])pose[b].premultiply(pivot);
    for(const b of [0,1,2,3,4,5,6,7,10,11,22,23,24,25,26,27,28,29,30])if(pose[b])pose[b].premultiply(shift);
    base.premultiply(shift);
  }
  if (base && !second && !phase.workDoor) {
    // At the end of the turn the far ankle sits forward of its hip.
    // Flex both knees before the free foot leaves the floor. Raising
    // the planted ankle instead would unweight both feet together.
    let down = 0;
    for (const leg of [14,18]) {
      const offset = bind[leg].clone().applyMatrix4(world(0)).sub(place(leg+2));
      const limit = Math.sqrt(Math.max(.001, (.996*radius)**2-offset.x**2-offset.z**2));
      down = Math.max(down, offset.y-limit);
    }
    down *= (progress(t,.014,.062) - progress(t,.29,.343))/size;
    for (let b=0; b<pose.length; b++) if (b<14 || b>=22) pose[b].elements[13] -= down;
    base.elements[13] -= down;
  }
  // The trailing toe bears weight while the leading knee bends.
  // Once the body rises let the free boot hang back in the aisle.
  for (const i of [thigh,other]) {
    const leg=i+2;
    const joint=bind[i].clone().applyMatrix4(world(0));
    const delta=joint.clone().sub(place(i));
    pose[i].premultiply(inverse.clone().multiply(new Matrix4().makeTranslation(delta.x,delta.y,delta.z)).multiply(root));
    if (i===other) {
      const a=place(leg), offset=a.clone().sub(joint);
      if (second) {
        // The trailing toe needs extra lateral room until it has
        // passed the far side of the step on the way up.
        const clearance = lead*(x-a.x);
        const cut = progress(t,.424,.497) - progress(t,.913,.959);
        const safety = .157 + .094*(progress(t,.537,.592)-progress(t,.692,.838));
        offset.x -= lead*Math.max(safety-clearance,0)*cut;
      }
      offset.z -= weight*.078;
      const hang=tuck(offset,radius*(1-.019*weight),Math.min(.056,.19*weight)).add(joint).sub(a);
      const offsetPose=inverse.clone().multiply(new Matrix4().makeTranslation(hang.x,hang.y,hang.z)).multiply(root);
      for (const j of [leg,leg+1]) pose[j].premultiply(offsetPose);
    }
    const forward = new Vector3(i===14?.042:-.042,0,1);
    const across = i===thigh ? new Vector3(lead*.72,0,.58) : new Vector3(-lead*.73,0,.69);
    forward.lerp(across.transformDirection(inverse),stance);
    rig.reach(i,bind[leg],rig.joint(leg),forward);
  }
  return step;
}
// The shoes meet the floor in three places: the incoming stride,
// a staggered stance at the bag, and the turn back from the shelf.
// Work in the locker frame so the torso can pivot independently.
function floorMarks(rig: CabinRig, root: Matrix4, trail: number, slot: number, t: number, workDoor: boolean, start?: Matrix4[]) {
  const { pose,bind }=rig;
  const inverse=root.clone().invert(), size=root.elements[5], scale=new Vector3().setScalar(size);
  for (const j of [16,20]) {
    const sign = j===16?1:-1;
    const near = sign===trail;
    const roll = (workDoor ? progress(t,.014,.055) - progress(t,.183,.216) : 0)
      + progress(t,.355,.52) - progress(t,.943,.976);
    // Without the separate reach for the latch, take two alternating
    // steps directly into the lifting stance. Keep the loaded foot still.
    const turn = workDoor ? (near ? progress(t,.002,.029) : progress(t,.032,.064))
      : (near ? progress(t,.002,.075) : progress(t,.076,.164));
    const approach = workDoor ? progress(t,.153,.207) : 1;
    const returnToRow = progress(t,.74,.894);
    const swing = near ? progress(t,.326,.384) : 0;
    const reach = near ? Math.min(.143,Math.max(.011,.39*(-slot*trail+.045))) : .143;
    const centre = near ? -.096 * (1-swing)+reach*swing : .159;
    const footX = .089*sign + (-trail*centre-.089*sign)*(approach-returnToRow);
    const lifted = near ? .084 - .116*(approach-returnToRow) : .108;
    const home = (.158+(sign===1 ? .027 : -.044))*size;
    const footZ = lifted + (home-lifted)*progress(t,.851,.912);
    const yaw = trail*(near ? .67*(approach-swing)+.263*(swing-returnToRow) : .263*(approach-returnToRow));
    const tilt = .944*roll;
    const m = new Matrix4().makeRotationY(yaw).multiply(new Matrix4().makeRotationX(tilt));
    const toe = new Vector3(bind[j].x,.003,.158).applyMatrix4(m).multiplyScalar(size);
    m.setPosition(footX-toe.x,0,footZ-toe.z).scale(scale);
    const relax = progress(t,.968,.995);
    const fade = turn - relax;
    if (fade<1 && start) {
      const from = new Matrix4().makeRotationY(turn<1 ? -trail*Math.PI/2 : 0).scale(scale).multiply(start[j]);
      const rotated = (a:Matrix4) => new Quaternion().setFromRotationMatrix(new Matrix4().extractRotation(a)).normalize();
      const ankle = bind[j].clone().applyMatrix4(from).lerp(bind[j].clone().applyMatrix4(m),fade);
      m.makeRotationFromQuaternion(rotated(from).slerp(rotated(m),fade)).scale(scale);
      m.setPosition(ankle.sub(bind[j].clone().applyMatrix4(m)));
    }
    pose[j].multiplyMatrices(inverse,m);
    plant(rig,j);
    pose[j].elements[13] += (.136*turn*(1-turn) + .198*swing*(1-swing))/size;
    pose[j+1].copy(pose[j]);
  }
}
