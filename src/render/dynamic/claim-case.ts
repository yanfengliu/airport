import { Matrix4, Quaternion, Vector3, Color } from 'three';
import { claimBeltLength, claimBeltPoint, claimPickupSpot } from '../../shared/claim-belt.ts';
import type { Carousel } from '../../sim/terminal/fittings.ts';
import { FLOOR, FLOOR_HEIGHT } from '../../sim/terminal/plan.ts';
import { placement, type Model } from '../models/library.ts';
import { claimPalm } from '../models/claim-motion.ts';

import type { PassengerCase } from '../../sim/terminal/baggage-claim.ts';
export interface ClaimProvider { passengerCases(person: number, now: number): readonly PassengerCase[] }
export const FEED_SECONDS = 2.6;
export const CASE_GRIP = new Vector3(0,0.915,-0.098);
const clamp = (n: number) => Math.min(1,Math.max(0,n));
const smooth = (n: number) => { const v=clamp(n); return v*v*(3-2*v); };
const bank = new Matrix4(), axis = new Vector3();
const colours=[0x34435b,0x852d3a,0x486478,0x23544e,0x634e76,0xbc6b37,0x293b40,0x658093];
export const caseColour = (id: number, colour: Color) => colour.setHex(colours[(id>>>0)%colours.length]);

/** This very same transform is submitted on the belt and at first hand contact. */
export function beltCaseMatrix(out: Matrix4, c: Carousel, phase: number, age = Infinity, back = -0.158): Matrix4 {
  const progress=smooth(age/FEED_SECONDS), feed=(1-progress)*1.6;
  const adjusted=progress<1 ? phase-(1-progress)*Math.max(age,0)*0.5/claimBeltLength(c) : phase;
  const [x,y,heading]=claimBeltPoint(c,adjusted), nx=-Math.sin(heading), ny=Math.cos(heading);
  // The low wheel end is inboard, the accessible telescoping handle faces the aisle.
  const slope=0.30, inset=0.10+feed;
  const h=FLOOR_HEIGHT[FLOOR.arrivals]+0.695-back*0.8/Math.cos(slope)+0.10*Math.tan(slope)+feed*0.10;
  placement(out,0,0,0,heading+Math.PI/2,0.8,0.8,0.8,-Math.PI/2);
  return out.premultiply(bank.makeRotationAxis(axis.set(Math.cos(heading),0,-Math.sin(heading)),slope)).setPosition(x+nx*inset,h,-y-ny*inset);
}

const wrist=new Vector3(), held=new Vector3(), reach=new Vector3(), delta=new Vector3();
const character=new Matrix4(), contactCase=new Matrix4(), targetCase=new Matrix4(), startQ=new Quaternion(), endQ=new Quaternion();
const startP=new Vector3(), endP=new Vector3(), scale=new Vector3();
export interface ClaimActor { x:number; y:number; h:number; face:number; frame:number; hand:number; progress:number; pitch:number; hip:number; ankle:number }
export function claimActor(model:Model, item:PassengerCase, c:Carousel, time:number, bodyX:number, bodyY:number,
  h:number, face:number, tall:number, walked:number, hand=0, back=-0.158): ClaimActor {
  const poses=model.info.poses!, pickup=hand?poses.pickupRight:poses.pickup, carry=poses.carry, lift=hand?poses.liftRight:poses.lift;
  const [x,y,facing]=claimPickupSpot(c,item.contactPhase), scale=tall;
  const grabFrame=pickup[0]+Math.round((pickup[1]-1)*0.32);
  const reachFraction=smooth((time-item.reachAt)/(item.contactAt-item.reachAt));
  const progress=smooth((time-item.contactAt)/(item.liftedAt-item.contactAt));
  const carrying=time>=item.liftedAt;
  const hip=model.info.box[4]*0.55;
  const frame=carrying ? carry[0]+Math.floor((walked/(model.info.stride??1.4)%1+1)%1*carry[1])
    : time<item.contactAt ? Math.round(pickup[0]+(grabFrame-pickup[0])*reachFraction)
    : progress<0.55 ? Math.round(grabFrame+(Math.round((pickup[1]-1)*0.64)+pickup[0]-grabFrame)*progress/0.55)
    : lift[0]+Math.round((lift[1]-1)*(progress-0.55)/0.45);
  if (carrying) {
    const release=smooth((time-item.liftedAt)/0.8);
    return {x:x+(bodyX-x)*release,y:y+(bodyY-y)*release,h,face:facing+Math.atan2(Math.sin(face-facing),Math.cos(face-facing))*release,frame,hand,progress:1,pitch:0,hip,ankle:0};
  }
  // Plant close to the rim and adjust the last lean for each character's arm
  // length. At contact the drawn palm and the moving suitcase's handle coincide.
  const at = placement(character,x,y,h,facing,scale,scale,scale);
  claimPalm(model,grabFrame,hand,wrist);
  reach.copy(CASE_GRIP).applyMatrix4(beltCaseMatrix(contactCase,c,item.contactPhase,Infinity,back));
  // A grounded two-link lean: first bend at the hip, then lean from the ankle.
  // Solve in the sagittal plane; neither hand reach nor stature can move the feet through the rim.
  const desiredY=(reach.y-h)/scale;
  const desiredZ=((reach.x-x)*Math.cos(facing)+(-reach.z-y)*Math.sin(facing))/scale;
  const length=Math.hypot(wrist.y-hip,wrist.z), cosine=(desiredY**2+desiredZ**2-hip**2-length**2)/(2*hip*length);
  const pitch=Math.acos(Math.max(-1,Math.min(1,cosine)))-Math.atan2(wrist.z,wrist.y-hip);
  bendAtHip(wrist,pitch,hip);
  const ankle=Math.atan2(desiredZ,desiredY)-Math.atan2(wrist.z,wrist.y);
  bendAtHip(wrist,ankle,0).applyMatrix4(at);
  delta.subVectors(reach,wrist);
  const lean = reachFraction*(1-progress);
  const easeIn = smooth((time-item.reachAt)/0.32);
  return {x:bodyX+(x-bodyX)*easeIn+delta.x*lean,y:bodyY+(y-bodyY)*easeIn-delta.z*lean,
    h,face:facing,frame,hand,progress,pitch:pitch*lean,hip,ankle:ankle*lean};
}

/** The same local-space hip hinge that Crowd applies to the upper body, leaving both feet planted. */
export function bendAtHip(v:Vector3,pitch:number,hip:number):Vector3 {
  const y=v.y-hip, z=v.z, c=Math.cos(pitch), s=Math.sin(pitch);
  v.y=hip+c*y-s*z; v.z=s*y+c*z;
  return v;
}

export function handCaseMatrix(out:Matrix4, model:Model, actor:ClaimActor, item:PassengerCase, c:Carousel,
  tall:number, time:number, hand:number, back=-0.158): Matrix4 {
  const at=placement(character,actor.x,actor.y,actor.h,actor.face,tall,tall,tall);
  bendAtHip(bendAtHip(claimPalm(model,actor.frame,hand,wrist),actor.pitch,actor.hip),actor.ankle,0).applyMatrix4(at);
  beltCaseMatrix(contactCase,c,item.contactPhase,Infinity,back);
  contactCase.decompose(startP,startQ,scale);
  placement(targetCase,0,0,0,actor.face,0.8,0.8,0.8,0);
  targetCase.decompose(endP,endQ,scale);
  // Rotate about the registered handle during the lift. The body of the
  // suitcase swings underneath, while its handle stays in the carrying palm.
  const t=smooth((time-item.contactAt)/(item.liftedAt-item.contactAt));
  startQ.slerp(endQ,t);
  held.copy(CASE_GRIP).multiply(scale).applyQuaternion(startQ);
  return out.compose(endP.subVectors(wrist,held),startQ,scale);
}
