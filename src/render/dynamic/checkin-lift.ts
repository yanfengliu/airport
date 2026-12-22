import { Euler, Matrix4, Quaternion, Ray, Vector3 } from 'three';
import { sinceSetDown, type CheckinLoad } from '../../sim/terminal/checkin-load.ts';
import { CabinRig, ease, readBone, writeBone } from '../models/cabin-rig.ts';
import { checkedGeometry, onBelt, pulledGrip, travelModel, checkedStyle } from '../models/luggage.ts';
import { placement, type Model, type Models } from '../models/library.ts';
import { CHECKIN_DESK, CheckinBelt } from './checkin-case.ts';
import { CASE_SCALE } from './claim-case.ts';
import { distinctCorners } from './support-surface.ts';
import { placeTravelBag } from './travel-bag.ts';
import type { MemberPose } from './party-members.ts';

const wrap = (q:number) => Math.atan2(Math.sin(q),Math.cos(q));

/** The first two people in each party are adults. Children can wheel
 * the case as far as the waiting adult. That adult turns, takes the
 * handle and stays at the scale until the last handoff. */
export function loadingIndex(load:CheckinLoad,member:number,time:number):number {
  if(!member)return load.paired && sinceSetDown(load,1,time)>=-4.36 ? 1 : 0;
  const next=member+Number(load.paired);
  if(member===1) {
    for(let i=load.ids.length-1;i>next;i--) {
      if(sinceSetDown(load,i,time)>=-3.94)return i;
    }
  }
  return next;
}
const handover = -2.88;
export function heldDuringLoad(load:CheckinLoad,member:number,index:number,time:number):boolean {
  if(index>=load.ids.length)return false;
  const t=sinceSetDown(load,index,time);
  const receives=member===0 ? index===1 : index>=2+Number(load.paired);
  return member>=2 ? t<handover : (!receives || t>=handover) && t<0;
}

function travel(local:number, start:number, stop:number, from:number, to:number) {
  return from+(to-from)*ease((local-start)/(stop-start));
}

/** Exit by the inside of the bay and approach along its outside.
 * Return to the person's real place in the queue. This offset depends
 * on the service clock, so seeking into a lift also works. */
export function approachScale(load:CheckinLoad, member:number, time:number, pose:MemberPose) {
  const slot=member ? member+Number(load.paired) : member;
  if(slot>=load.ids.length)return;
  const child=member>=2;
  const t=sinceSetDown(load,slot,time);
  // A second adult stays at the belt to help children with their bags.
  const leaving=member===1 ? sinceSetDown(load,load.ids.length-1,time) : child ? t-handover : load.paired ? sinceSetDown(load,1,time) : t;
  if(t<=-6.16 || leaving>=3.16)return;
  const c=Math.cos(load.heading), s=Math.sin(load.heading);
  const dx=pose.x-load.x, dy=pose.y-load.y;
  const x=dx*s-dy*c, z=dx*c+dy*s;
  const deep=Math.max(0,Math.min(1,-z/2.55));
  const sideStart=child?-6.13:-4.63-1.43*deep;
  const aheadStart=sideStart+.64*deep;
  // Round the bend behind the preceding customer. The last few
  // centimetres are a small adjusting step into a lifting stance.
  const point=(delta:number) => {
    const u=t+delta,v=leaving+delta;
    const side=child?1.19:1.128, stop=child?-.783:-.059;
    let right = v<0 ? travel(u,sideStart,child?-4.51:-3.13-1.31*deep,x,side)
      : travel(v,.65,1.95+.76*deep,side,x);
    if(load.paired && !member)right-=.63*ease((v+5.57)/1.10)*(1-ease((v+2.93)/.94));
    let forward = v<0 ? travel(u,aheadStart,child?-3.30:-3.05,z,stop)
      : travel(v,.61,1.75+1.4*deep,stop,z);
    if(member>2 && v>=0)forward-=.34*ease((v-.65)/1.14)*(1-ease((v-1.86)/.85));
    return [right,forward] as const;
  };
  const [right,forward]=point(0), [nextRight,nextForward]=point(.005), [prevRight,prevForward]=point(-.005);
  const speed=Math.hypot(nextRight-prevRight,nextForward-prevForward)*100;
  const turn=ease((t-sideStart)/.46)*(1-ease((t+3.4+deep)/.55));
  const turnBack=ease((leaving-.47)/1.04)*(1-ease((leaving-1.50-.34*deep)/.98));
  const toward=ease((t-sideStart)/.64)*(1-ease((leaving-1.6-.66*deep)/.87));
  let face=load.heading - turn*(child?.43:.19) + turnBack*(.86+.78*deep);
  if(member===1) {
    for(let i=2+Number(load.paired);i<load.ids.length;i++) {
      const at=sinceSetDown(load,i,time);
      face-=.48*ease((at+4.26)/1.03)*(1-ease((at+3.01)/1.02));
    }
  }
  if(!member && load.paired)face-=.49*ease((leaving+4.38)/1.02)*(1-ease((leaving+3.01)/1.02));
  pose.x=load.x+s*right+c*forward;
  pose.y=load.y-c*right+s*forward;
  pose.face+=wrap(face-pose.face)*toward;
  pose.speed=speed;
  pose.walking=speed>.08;
  pose.walked+=Math.hypot(right-x,forward-z);
}

const axisZ=new Vector3(0,0,1);

// The closed case is registered at the top grip, with local Y along
// the long dimension. Positive Z is the broad face exposed on the belt.
function packageShape(models:Models, id:number) {
  const shape=checkedGeometry(models,id)!;
  const model=travelModel(models,checkedStyle(id),id,true)!;
  const bounds=shape.boundingBox!, mid=bounds.getCenter(new Vector3());
  const size=bounds.getSize(new Vector3());
  const grip=new Vector3(...model.info.grip!), extended=pulledGrip(model,new Vector3());
  const registration=onBelt(new Matrix4(),model);
  const base=distinctCorners(model.geometry);
  // Contact on the actual fabric or shell. Miss the wheels and pockets
  // at either end. The palms land on the near half of the upper face.
  const contacts=[1,-1].map(side => {
    const near=side>0;
    const origin=near ? new Vector3(bounds.min.x-.2,mid.y,mid.z-size.z*.29)
      : new Vector3(mid.x-size.x*.318,mid.y,bounds.max.z+.2);
    const ray=new Ray(origin,near ? new Vector3(1,0,0) : new Vector3(0,0,-1));
    const p=shape.getAttribute('position'), indices=shape.getIndex()!;
    const a=new Vector3(), b=new Vector3(), c=new Vector3(), hit=new Vector3();
    let top=-Infinity;
    // A tote can have a rigid frame or a handle extending well
    // beyond its pocket. Search inwards until the palm finds a face.
    for(let j=5; j>=-2 && !Number.isFinite(top); j--) {
      origin.y=mid.y+side*size.y*j*(near?.035:.05);
      for (let i=0; i<indices.count; i+=3) {
        a.fromBufferAttribute(p,indices.getX(i));
        b.fromBufferAttribute(p,indices.getX(i+1));
        c.fromBufferAttribute(p,indices.getX(i+2));
        if (ray.intersectTriangle(a,b,c,false,hit)) top=Math.max(top,near?-hit.x:hit.z);
      }
    }
    if(near)origin.x=Number.isFinite(top) ? -top : bounds.min.x;
    else origin.z=Number.isFinite(top) ? top : bounds.max.z;
    return origin;
  });
  return {shape,model,mid,size,registration,base,grip,extended,contacts};
}

type Parcel = ReturnType<typeof packageShape>;
const packages = new WeakMap<Model,Parcel>();
function about(point:Vector3, pitch:number, yaw:number, roll:number) {
  return new Matrix4().makeRotationFromEuler(new Euler(pitch,yaw,roll,'YXZ'))
    .setPosition(point).multiply(new Matrix4().makeTranslation(-point.x,-point.y,-point.z));
}

export class CaseLift {
  private readonly models:Models;
  private readonly belt:CheckinBelt;
  private readonly rigs=new WeakMap<Model,CabinRig>();
  readonly centre=new Vector3();
  readonly matrix=new Matrix4();
  readonly left=new Vector3();
  readonly right=new Vector3();
  readonly handle=new Vector3();
  readonly end=new Matrix4();
  readonly at=new Matrix4();
  readonly body=new Matrix4();
  readonly origin=new Vector3();
  readonly floorPoint=new Vector3();
  readonly up=new Quaternion();
  readonly q=new Quaternion();
  readonly factor=new Vector3();
  closed=0;

  constructor(models:Models) {
    this.models=models;
    this.belt=new CheckinBelt(models.get(CHECKIN_DESK)?.geometry);
  }


  /** Before stepping sideways, bring the load alongside the leg.
   * A long trailing carry would sweep through the next customer. The
   * arm follows the bar as the roller rocks up onto all four wheels. */
  private alongside(item:Parcel,load:CheckinLoad,h:number,ordinary:Matrix4,t:number,
    rig:CabinRig,row:Float32Array,world:Matrix4,side:number) {
    const weight=ease(t/.97);
    const {model,extended}=item;
    if(!weight) {
      this.closed=0;
      this.matrix.copy(ordinary);
      model.geometry.boundingBox!.getCenter(this.centre).applyMatrix4(ordinary);
      return;
    }
    const child=rig.bind[7].y<1.08;
    const target=this.receive(item,load,h,new Matrix4());
    const q=new Quaternion(), k=new Vector3();
    ordinary.decompose(this.origin,q,k);
    target.decompose(this.floorPoint,this.up,k);
    q.slerp(this.up,weight);
    const x=world.elements[12],z=world.elements[14],offset=side ? child?.402:.407 : -.427;
    const c=Math.cos(load.heading),s=Math.sin(load.heading),ahead=side ? child?.164:-.071 : -.136;
    const goal=new Vector3(x+s*offset+c*ahead,this.right.y,z+c*offset-s*ahead);
    const palm=extended.clone().applyMatrix4(ordinary).lerp(goal,weight);
    this.matrix.compose(palm.sub(this.origin.copy(extended).applyQuaternion(q)),q,k);
    if(model.info.pull)this.keepRolling(item,h);
    const guide=extended.clone().applyMatrix4(this.matrix).applyMatrix4(world.clone().invert());
    const b=side ? 11 : 7;
    for(let i=b;i<=b+2;i++)readBone(row,i,rig.pose[i]);
    const bend=rig.joint(b+1).sub(rig.joint(b)).normalize().lerp(child ? new Vector3(-.65,.22,-.58) : new Vector3(side?-.64:.64,-.45,-.9),weight);
    rig.palm(!!side,guide,bend);
    for(let i=b;i<=b+2;i++)writeBone(row,i,rig.pose[i]);
    ordinary.copy(this.matrix);
    model.geometry.boundingBox!.getCenter(this.centre).applyMatrix4(this.matrix);
  }

  waiting(load:CheckinLoad,time:number):boolean {
    return sinceSetDown(load,1,time)<handover;
  }

  /** A family with an extra case has two in the lead adult's hands.
   * Leave the second on the floor, beside the bay and behind the
   * lifting stance, while the first is weighed. */
  spare(id:number,load:CheckinLoad|undefined,time:number,h:number,actor:Model,frame:number,
    x:number,y:number,face:number,tall:number,walking:boolean):boolean {
    if(!actor.poses || (load && !this.waiting(load,time)))return false;
    const item=this.parcel(id);
    if(!item)return false;
    const {model,extended}=item;
    const t=load ? sinceSetDown(load,0,time) : -Infinity;
    const rig=this.rig(actor);
    const row=actor.poses.subarray(frame*rig.result.length,(frame+1)*rig.result.length);
    const world=placement(new Matrix4(),x,y,h,face,tall,tall,tall);
    const inverse=world.clone().invert();
    const offset=model.info.pull ? -.19 : .025;
    const arm=(aim:Vector3,release=0)=>{
      for (let k=7;k<=9;k++)readBone(row,k,rig.pose[k]);
      const source=rig.palms[0].clone().applyMatrix4(rig.pose[9]);
      rig.palm(false,aim.lerp(source,release),new Vector3(.63,-.33,-.98));
      for (let k=7;k<=9;k++)writeBone(row,k,rig.pose[k]);
    };
    const mid=model.geometry.boundingBox!.getCenter(new Vector3());
    if (!load || t< -3.06) {
      arm(new Vector3(.39,rig.bind[7].y-.544,offset));
      placeTravelBag(this.matrix,this.models,checkedStyle(id),actor,frame,tall,x,y,h,face,x,y,h,
        walking,false,id,undefined,0,true,true);
      if(load)this.alongside(item,load,h,this.matrix,time-load.arrived,rig,row,world,0);
      if(load && t> -4.19) {
        const parked=this.receive(item,load,h,new Matrix4(),true);
        const w=ease((t+4.19)/1.13);
        this.matrix.decompose(this.origin,this.q,this.factor);
        parked.decompose(this.floorPoint,this.up,this.factor);
        this.q.slerp(this.up,w);
        const hand=extended.clone().applyMatrix4(this.matrix).lerp(this.right,w);
        this.matrix.compose(this.origin.copy(hand).sub(extended.clone().applyQuaternion(this.q)),this.q,this.factor);
        if (model.info.pull)this.keepRolling(item,h);
        arm(extended.clone().applyMatrix4(this.matrix).applyMatrix4(inverse));
      }
    } else {
      this.receive(item,load,h,this.matrix,true);
      if(t< -2.45)arm(this.right.clone().applyMatrix4(inverse),ease((t+3.06)/.61));
    }
    this.centre.copy(mid).applyMatrix4(this.matrix);
    return true;
  }

  private parcel(id:number) {
    const roller=travelModel(this.models,checkedStyle(id),id,true);
    if(!roller?.info.grip)return;
    let item=packages.get(roller);
    if(!item){item=packageShape(this.models,id);packages.set(roller,item);}
    return item;
  }

  private rig(actor:Model) {
    let rig=this.rigs.get(actor);
    if(!rig){rig=new CabinRig(actor);this.rigs.set(actor,rig);}
    return rig;
  }

  /** The child and adult meet at this exact handle. Establish the
   * orientation using the same registration as the bag on the scale. */
  private receive(item:Parcel, load:CheckinLoad, h:number, to:Matrix4, spare=false) {
    const {model,shape,extended,registration}=item;
    this.belt.caseMatrix(this.end,shape,0,load.x,load.y,h,load.heading);
    const axis=new Vector3(Math.cos(load.heading),0,-Math.sin(load.heading));
    to.makeRotationAxis(axis,Math.PI/2).multiply(this.end).multiply(registration).setPosition(0,0,0);
    const handle = new Vector3(-1.458,model.info.pull ? extended.getComponent(model.info.pull.axis==='x'?0:1)
      -model.info.box[model.info.pull.axis==='x'?0:1] : .898,-.423);
    if(spare) {
      handle.x+=.63;
      handle.z-=.102;
      if(!model.info.pull)handle.y=(shape.boundingBox!.max.y-shape.boundingBox!.min.y)*CASE_SCALE;
    }
    const m=placement(this.body,load.x,load.y,h,load.heading);
    handle.applyMatrix4(m);
    to.setPosition(handle.sub(this.origin.copy(extended).applyMatrix4(to)));
    if(spare) {
      let low=Infinity;
      for(const p of item.base)low=Math.min(low,this.floorPoint.copy(p).applyMatrix4(to).y);
      to.elements[13]+=h-low;
    }
    this.right.copy(extended).applyMatrix4(to);
    this.closed=0;
    return to;
  }

  private carryToAdult(item:Parcel,load:CheckinLoad,h:number,ordinary:Matrix4,t:number) {
    const pass = ease((t+4.16)/1.19);
    const {matrix,centre,origin,q}=this;
    const box=item.model.geometry.boundingBox!;
    const anchor=box.getCenter(new Vector3());
    this.receive(item,load,h,matrix);
    matrix.decompose(origin,this.up,this.factor);
    ordinary.decompose(this.floorPoint,q,this.factor);
    q.slerp(this.up,pass);
    centre.copy(anchor).applyMatrix4(ordinary).lerp(anchor.clone().applyMatrix4(matrix),pass);
    const lateral=.032*Math.sin(Math.PI*pass);
    centre.x+=lateral*Math.sin(load.heading);
    centre.z+=lateral*Math.cos(load.heading);
    matrix.compose(origin.copy(centre).sub(anchor.applyQuaternion(q)),q,this.factor);
    if(item.model.info.pull) this.keepRolling(item,h);
    this.right.copy(item.extended).applyMatrix4(matrix);
  }

  private keepRolling(item:Parcel, h:number) {
    let min=Infinity;
    for(const p of item.base) min=Math.min(min,this.floorPoint.copy(p).applyMatrix4(this.matrix).y);
    this.matrix.elements[13]+=h-min;
    this.centre.y+=h-min;
  }

  /** The duffel's two rods are mounted in the end panel. Its bar
   * runs across the short dimension. The smaller hand steadies a
   * rod while the adult takes the grip above it. */
  private shareHandle(item:Parcel,load:CheckinLoad,child:boolean,weight:number) {
    const endPanel=item.model.info.pull?.axis==='x';
    const along=endPanel ? (child?-.014:.006)
      : item.model.info.id==='hard-equipment-case' ? (child?-.009:.087)
      : (child?-.051:.05);
    const across=endPanel ? (child?-.042:.025) : 0;
    const c=Math.cos(load.heading),s=Math.sin(load.heading);
    this.right.x+=(along*c+across*s)*weight;
    this.right.z+=(across*c-along*s)*weight;
    if(endPanel&&child)this.right.y-=.080*weight;
  }

  private passPose(rig:CabinRig,row:Float32Array,t:number,world:Matrix4,child:boolean,parked:boolean) {
    const {pose}=rig;
    for(let i=0;i<pose.length;i++) readBone(row,i,pose[i]);
    const target=this.right.clone().applyMatrix4(world.clone().invert());
    // Meet at opposite ends of the bar. Giving both palms the
    // centre of a narrow handle superimposes the two hands.
    const enter=child?ease((t+4.16)/.74):ease((t+3.87)/.89);
    const release=child ? ease((t-handover)/.59) : 0;
    const weight=enter*(1-release)*(child ? 1 : 1-ease((t-handover)/.89));
    const lower=parked ? ease((.82-target.y)/.48)*weight : 0;
    const waist=about(rig.joint(0),(child?.128:.108)*weight+.27*lower,(child?-.08:-.81)*weight-.24*lower,-.09*weight);
    const look=about(rig.joint(5),(child?.105:.46)*weight+.13*lower,(child?-.28:-.98)*weight,0);
    for(let i=1;i<pose.length;i++) {
      if (i>=14&&i<22)continue;
      if (i===5||i>=22)pose[i].premultiply(look);
      pose[i].premultiply(waist);
    }
    if(lower>0) {
      // Begin the crouch before taking the weight of a short valise.
      // Transfer the reach to the hips with the soles still planted.
      const step=new Vector3(-.036,-.252,-.031).multiplyScalar(lower);
      const shoulder=rig.joint(11).add(step);
      const toward=target.clone().sub(shoulder), d=toward.length();
      const {bind}=rig;
      const length=bind[11].distanceTo(bind[12])+bind[12].distanceTo(rig.palms[1])-.004;
      if(d>length)step.addScaledVector(toward,weight*(d-length)/d);
      const drop=new Matrix4().makeTranslation(step.x,step.y,step.z);
      for(let i=0;i<pose.length;i++) if(i<14||i>=22)pose[i].premultiply(drop);
      for(const b of [14,18]) {
        const foot=rig.joint(b+2);
        pose[b].premultiply(drop);
        rig.reach(b,bind[b+2],foot,new Vector3(b===14?.13:.056,0,1));
      }
    }
    const rest=rig.palms[1].clone().applyMatrix4(pose[13]);
    // The carrier stays on the grip until it reaches the other hand.
    const hand=target.lerp(rest,child?release:1-weight);
    const elbow=rig.joint(12).sub(rig.joint(11)).normalize();
    rig.palm(true,hand,elbow.lerp(child?new Vector3(-.75,.36,-.52):new Vector3(-.85,-.4,.25),weight));
    const fade=ease((t+(child?4.16:3.87))/.15)*(child ? 1-ease((t-handover-.47)/.12) : 1);
    const next=rig.finish();
    for (let k=0;k<row.length;k++)row[k]+=(next[k]-row[k])*fade;
  }

  /** Start from the actual roller in the last stride. Keep it on
   * its wheels while the handle comes in, lift, turn it on its back,
   * then take its weight off both hands once it meets the scale. */
  private move(item:Parcel, load:CheckinLoad, t:number, h:number, pulled:Matrix4) {
    const {model,shape,registration,mid,size,grip,extended,contacts}=item;
    const {matrix,at,centre,origin,q}=this;
    const step=ease((t+2.88)/.89);
    const lift=ease((t+1.89)/.73);
    const swing=ease((t+1.19)/.62);
    const across=ease((t+1.34)/.72);
    const slide=ease((t+.93)/.86);
    const lower=ease((t+.63)/.63);
    this.closed=ease((t+2.22)/.42);
    this.belt.caseMatrix(this.end,shape,0,load.x,load.y,h,load.heading);
    const landing=mid.clone().applyMatrix4(this.end);
    const unit = placement(this.body,load.x,load.y,h,load.heading);
    const high=model.info.pull?.axis==='x'?.744:.778;
    const height= model.info.pull ? size.y*CASE_SCALE/2 : high-.175;
    // Pass the waiting shin before the lower corner swings over the
    // scale. The hand on the grab strap supports the initial lift.
    centre.set(-1.582+.440*across, travel(lift,0,1,height,high), .277+.263*ease((t+1.54)/.69))
      .applyMatrix4(unit);
    centre.x+=(landing.x-centre.x)*slide;
    centre.z+=(landing.z-centre.z)*slide;
    centre.y+=(landing.y-centre.y)*lower;
    const upright=this.up.setFromAxisAngle(axisZ,(1-swing)*Math.PI/2);
    const roll=new Matrix4().makeRotationFromQuaternion(upright);
    at.copy(unit).multiply(roll).multiply(unit.clone().invert()).multiply(this.end);
    origin.copy(mid).applyMatrix4(at);
    at.elements[12]+=centre.x-origin.x;
    at.elements[13]+=centre.y-origin.y;
    at.elements[14]+=centre.z-origin.z;
    if (t>=0) at.copy(this.end);
    matrix.multiplyMatrices(at,registration);
    if (step<1) {
      matrix.decompose(origin,this.up,this.factor);
      pulled.decompose(this.floorPoint,q,this.factor);
      q.slerp(this.up,step);
      const local=mid.clone().applyMatrix4(registration.clone().invert());
      const from=local.clone().applyMatrix4(pulled);
      centre.lerp(from,1-step);
      if(!model.info.pull && from.y<h+.32) {
        const room=.285*Math.sin(Math.PI*step);
        centre.x+=room*Math.sin(load.heading);
        centre.z+=room*Math.cos(load.heading);
      }
      origin.copy(centre).sub(local.applyQuaternion(q));
      matrix.compose(origin,q,this.factor);
      if(model.info.pull)this.keepRolling(item,h);
    }
    this.handle.copy(extended).lerp(grip,this.closed).applyMatrix4(matrix);
    this.right.copy(this.handle);
    if(model.info.pull?.axis==='x')this.right.y+=.016*ease((t+1.79)/.26);
    // Long duffels turn about an off-centre end grip. Let go
    // sooner so the cuff stays above the high webbing strap.
    const duffel=model.info.pull?.axis==='x';
    const brace=duffel ? ease((t+1.49)/.94) : ease((t+1.26)/.71);
    // Round the end, letting the left hand take the weight as the right
    // palm rounds the leading corner and settles on the upper surface.
    const right=contacts[1].clone();
    right.z+=.037/CASE_SCALE;
    right.applyMatrix4(at);
    const corner = contacts[1].clone();
    corner.y=shape.boundingBox!.max.y+.035;
    corner.z=shape.boundingBox!.max.z+.035;
    corner.applyMatrix4(at);
    this.right.lerp(corner,Math.min(1,brace/.35)).lerp(right,Math.max(0,(brace-.35)/.65));
    this.left.copy(contacts[0]);
    this.left.x-=.027/CASE_SCALE;
    this.left.applyMatrix4(at);
  }

  /** Transform the moving person's own skeleton. The legs solve back
   * to their original shoe matrices as the pelvis lowers. */
  private pose(rig:CabinRig, row:Float32Array, t:number, world:Matrix4, duffel:boolean) {
    const {pose,bind}=rig;
    for (let i=0;i<pose.length;i++) readBone(row,i,pose[i]);
    const arm=world.clone().invert();
    const right=this.right.clone().applyMatrix4(arm), left=this.left.clone().applyMatrix4(arm);
    const shift=ease((t+2.88)/.89);
    const release=ease((t-.04)/.46);
    const join=duffel ? ease((t+1.97)/.59) : ease((t+1.92)/.66);
    const folded=ease((t+2.21)/.46);
    const support=folded*(1-ease((t+1.88)/.72));
    const pushing=ease((t+.95)/.82);
    const reach=(shift-.65*release)*(1-ease((t-.42)/.34));
    const low=ease((t+.78)/.76)*(1-ease((t-.17)/.58));
    const child=bind[7].y<1.08;
    const crouch=child ? .086*support+.067*low : .224*support+.272*low;
    const pitch=(child?.082:.159)*reach + (child?.17:.34)*support+(child?.41:.57)*low;
    const twist=(ease((t+3.02)/.62)*(1-ease((t+1.67)/.59)));
    const hip=rig.joint(14).lerp(rig.joint(18),.5);
    const rotate=about(hip,pitch,-.42*twist,-.111*twist);
    const look=about(rig.joint(5),.22*reach+.055*support,-.30*twist,0);
    const hips=new Vector3(-.032*twist,-crouch,.045*low-.026*support);
    const weight = [join*(1-release),1-release];
    const goals = [left,right];
    // The knuckles clear the ridges before withdrawing. The target of
    // each palm remains fixed to a grip or surface throughout contact.
    for (const target of goals) {
      target.y+=.094*ease(release);
      target.z-=.10*release;
    }
    // Share the last centimetres between the hips and spine. Arm reach
    // is determined by this person's bind lengths, including the child.
    for (let pass=0;pass<4;pass++) {
      for (const [side,b] of [7,11].entries()) {
        const max=bind[b].distanceTo(bind[b+1])+bind[b+1].distanceTo(rig.palms[side])-.004;
        const at=rig.joint(b).applyMatrix4(rotate).add(hips);
        const delta=goals[side].clone().sub(at), d=delta.length();
        if (d<=max) continue;
        hips.addScaledVector(delta,weight[side]*(d-max)/d);
      }
      hips.y=Math.min(0,hips.y);
    }
    const lower=new Matrix4().makeTranslation(hips.x,hips.y,hips.z);
    for (let i=0;i<pose.length;i++) {
      if(i>=14 && i<22) continue;
      if (i===5 || i>=22) pose[i].premultiply(look);
      pose[i].premultiply(rotate).premultiply(lower);
    }
    for (const b of [14,18]) {
      const foot=rig.joint(b+2);
      pose[b].premultiply(lower);
      rig.reach(b,bind[b+2],foot,new Vector3(b===14?.08:-.08,0,1));
    }
    for (const [side,b] of [7,11].entries()) {
      const w=weight[side];
      if (w<=0) continue;
      const near=rig.palms[side].clone().applyMatrix4(pose[b+2]);
      const hand=goals[side].clone().lerp(near,1-w);
      const hoist=side===1 ? ease((t+1.97)/.58)*(1-ease((t+1.29)/.62)):0;
      const bend=new Vector3((side===1?-1:1)*(.52-.24*pushing)-.21*hoist,-.38+1.26*hoist+.16*pushing,-.82);
      const elbow=rig.joint(b+1);
      // Ease the elbow out of the old gait before taking the load.
      const guide=elbow.sub(rig.joint(b)).normalize().lerp(bend,ease(w*shift*1.6));
      rig.palm(side===1,hand,guide);
    }
    const fade=ease((t+2.88)/.17)*(1-ease((t-.51)/.25));
    const result=rig.finish();
    for (let k=0;k<row.length;k++) row[k]+=(result[k]-row[k])*fade;
  }

  /** Short steps back into line should not carry the wide arm swing
   * of a long walking stride. Turn the whole limb about the shoulder,
   * retaining the wrist twist and the elbow bend of the sampled clip. */
  gather(actor:Model,frame:number,load:CheckinLoad,index:number,member:number,time:number) {
    if(!actor.poses || index>=load.ids.length) return;
    const t=sinceSetDown(load,index,time);
    const inbound=t<0;
    // Between two lifts the second adult waits at the scale.
    if(member===1 && (inbound ? index!==1+Number(load.paired) : index<load.ids.length-1))return;
    if(member===0 && load.paired && !index && t<=.4)return;
    const movingAcross=member===0 && load.paired && !index;
    const elapsed=t-(member>=2?handover:0);
    const spareApproach=load.paired && !member && index===1 && inbound;
    const weight=spareApproach ? .86*ease((t+4.36)/.48)*(1-ease((t+2.58)/.72)) :
      movingAcross ? .78*ease((t-.4)/.48)*(1-ease((t-1.71)/.43)) :
      inbound && elapsed<0 ?
      .76*ease((t+6.32)/.52)*(1-ease((t+(member>=2?4.7:2.86))/.58)) :
      .76*ease((elapsed-.24)/.43)*(1-ease((elapsed-2.46)/.7));
    if(weight<=0)return;
    const rig=this.rig(actor);
    const row=actor.poses.subarray(frame*rig.result.length,(frame+1)*rig.result.length);
    for(const b of inbound && elapsed<0 ? [7] : [7,11]) {
      for (let j=b;j<=b+2;j++)readBone(row,j,rig.pose[j]);
      const start=rig.joint(b);
      const dir=rig.joint(b+2).sub(start);
      const turn=about(start,Math.atan2(dir.z,-dir.y)*weight,0,0);
      for(let j=b;j<=b+2;j++)writeBone(row,j,rig.pose[j].premultiply(turn));
    }
  }

  /** The same live pose row drives the hand and the roller. On the last
   * fraction of a tick the belt takes over the mesh but the arms still
   * need to follow through. Never modify a shared source animation. */
  fit(load:CheckinLoad,index:number,time:number,h:number,ordinary:Matrix4,
    actor?:Model,frame=0,x=0,y=0,face=0,size=1,member=index):boolean {
    const t=sinceSetDown(load,index,time), id=load.ids[index];
    const carrying=member>=2;
    const spare=member===0 && index===1;
    const receiving=spare || (index>=2+Number(load.paired) && member===1);
    if (id===undefined) return false;
    if (carrying ? t>=handover+.59 : t> .76 || (receiving && t< -3.87)) return false;
    const item=this.parcel(id);
    if(!item)return false;
    const pose=actor?.poses ? this.rig(actor) : undefined;
    const row=pose&&actor?.poses?.subarray(frame*pose.result.length,(frame+1)*pose.result.length);
    const world=placement(new Matrix4(),x,y,h,face,size,size,size);
    if(!receiving && t<handover+(carrying?0:.89) && pose && row) {
      this.alongside(item,load,h,ordinary,time-load.arrived,pose,row,world,1);
      if(t<(carrying?-4.16:handover))return true;
    }
    if(carrying || (receiving && t<handover)) {
      if (carrying && t<handover) this.carryToAdult(item,load,h,ordinary,t);
      else this.receive(item,load,h,this.matrix,spare);
      if(!spare)this.shareHandle(item,load,carrying,carrying ? ease((t+3.91)/.72) : 1);
      if(pose&&row)this.passPose(pose,row,t,world,carrying,spare);
      return true;
    }
    const taking = receiving && t<handover+.89;
    const initial=taking?this.receive(item,load,h,new Matrix4(),spare):ordinary;
    this.move(item,load,t,h,initial);
    if(pose&&row) {
      if(taking) {
        if(!spare)this.shareHandle(item,load,false,1-ease((t-handover)/.51));
        // Blend the turn back towards the scale, preserving the hand
        // target while the stance changes.
        this.passPose(pose,row,t,world,false,spare);
      }
      this.pose(pose,row,t,world,item.model.info.pull?.axis==='x');
    }
    return true;
  }
}
