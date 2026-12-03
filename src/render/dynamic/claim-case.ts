import { Matrix4, Quaternion, Vector3, Color } from 'three';
import { caseLie, claimBeltLength, claimBeltPoint, claimPickupSpot, handleAhead, type CaseLie } from '../../shared/claim-belt.ts';
import type { Carousel } from '../../sim/terminal/fittings.ts';
import { FLOOR, FLOOR_HEIGHT } from '../../sim/terminal/plan.ts';
import { placement, type Model } from '../models/library.ts';
import { claimPalm } from '../models/claim-motion.ts';

import type { PassengerCase } from '../../sim/terminal/baggage-claim.ts';
export interface ClaimProvider { passengerCases(person: number, now: number): readonly PassengerCase[] }
export const FEED_SECONDS = 2.6;
export const CASE_GRIP = new Vector3(0,0.915,-0.098);
/**
 * The box round a checked case as it is held (its handle at `CASE_GRIP`), in its own space: x
 * across it, y from its wheels up to its handle, z from its back to its front.
 */
export interface CaseBody { left: number; right: number; bottom: number; top: number; back: number }
/** The spinner drawn when a checked case's own model is missing. */
export const SPINNER_BODY: CaseBody = { left: -0.279, right: 0.279, bottom: 0, top: 0.92, back: -0.158 };
/** The scale checked cases are drawn at on the belt and in the hand. */
const CASE_SCALE = 0.8;
/** The slope of the belt's plates across it, down towards the aisle. */
const SLOPE = 0.30;
/**
 * Metres inside the line the top of a handle reaches, lying square, that the side of a case lying
 * along the belt comes to rest: the lip the plates end at, which a handle may reach over but a
 * case's side may not.
 */
const LIP = 0.06;
/** How far in from a belt's outer rim its cases run (the middle of the plates). */
const PATH_IN = 0.6;
/**
 * How much nearer the belt than where they wait people step to take a case whose handle lies in
 * from the rim: as near as that, up to the edge, their toes against its skirt.
 */
const STEP_IN = 0.15;
const clamp = (n: number) => Math.min(1,Math.max(0,n));
const smooth = (n: number) => { const v=clamp(n); return v*v*(3-2*v); };
const bank = new Matrix4(), axis = new Vector3();
const colours=[0x34435b,0x852d3a,0x486478,0x23544e,0x634e76,0xbc6b37,0x293b40,0x658093];
export const caseColour = (id: number, colour: Color) => colour.setHex(colours[(id>>>0)%colours.length]);

/**
 * Where a case lies on the belt, its slot at `phase`, `age` seconds after the feed put it there.
 * Lying square with its handle to the aisle, its back on the plates and the top of its handle at
 * the lip, it is turned on the plates about its own middle and slid along and down them as it fell
 * (`caseLie`): down until its lowest corner meets the lip, unless it was held higher. Coming off
 * the feed it settles from square into that. This very same transform is submitted on the belt
 * and at first hand contact.
 */
export function beltCaseMatrix(out: Matrix4, c: Carousel, phase: number, age = Infinity, body: CaseBody = SPINNER_BODY, lie?: CaseLie): Matrix4 {
  const progress=smooth(age/FEED_SECONDS), feed=(1-progress)*1.6;
  const adjusted=progress<1 ? phase-(1-progress)*Math.max(age,0)*0.5/claimBeltLength(c) : phase;
  const [x,y,heading]=claimBeltPoint(c,adjusted), ux=Math.cos(heading), uy=Math.sin(heading), nx=-uy, ny=ux;
  // The low wheel end is inboard, the accessible telescoping handle faces the aisle.
  const inset=0.10+feed;
  const h=FLOOR_HEIGHT[FLOOR.arrivals]+0.695-body.back*CASE_SCALE/Math.cos(SLOPE)+0.10*Math.tan(SLOPE)+feed*0.10;
  // On the plates, along the belt (u) and in across it (n), from where it would lie square.
  let du=0, dn=0, turn=0;
  if (lie) {
    turn=lie.turn*progress;
    const xc=CASE_SCALE*(body.left+body.right)/2, yc=CASE_SCALE*(body.bottom+body.top)/2;
    const half=CASE_SCALE*(body.top-body.bottom)/2, side=CASE_SCALE*(body.right-body.left)/2;
    const cos=Math.cos(turn), sin=Math.sin(turn);
    // How far out its lowest corner reaches past its middle, turned so, and so how far it slides down.
    const reach=half*Math.abs(cos)+(side+LIP)*Math.abs(sin);
    const down=(half-reach-lie.caught)*progress;
    du=-xc*(1-cos)-yc*sin+lie.ahead*progress;
    dn=-yc*(1-cos)+xc*sin-down;
  }
  placement(out,0,0,0,heading+Math.PI/2+turn,CASE_SCALE,CASE_SCALE,CASE_SCALE,-Math.PI/2);
  const across=inset+dn*Math.cos(SLOPE);
  return out.premultiply(bank.makeRotationAxis(axis.set(ux,0,-uy),SLOPE))
    .setPosition(x+ux*du+nx*across,h+dn*Math.sin(SLOPE),-(y+uy*du+ny*across));
}

/** Where on the belt the slot of a case is when its handle comes to an owner standing at `phase`. */
export function slotAtHandle(c: Carousel, phase: number, id: number): number {
  return phase-handleAhead(caseLie(id))/claimBeltLength(c);
}

const wrist=new Vector3(), palm=new Vector3(), held=new Vector3(), reach=new Vector3(), delta=new Vector3();
const character=new Matrix4(), contactCase=new Matrix4(), targetCase=new Matrix4(), startQ=new Quaternion(), endQ=new Quaternion();
const startP=new Vector3(), endP=new Vector3(), scale=new Vector3();
export interface ClaimActor { x:number; y:number; h:number; face:number; frame:number; hand:number; progress:number; pitch:number; hip:number; ankle:number }
export function claimActor(model:Model, item:PassengerCase, c:Carousel, time:number, bodyX:number, bodyY:number,
  h:number, face:number, tall:number, walked:number, hand=0, body:CaseBody=SPINNER_BODY): ClaimActor {
  const poses=model.info.poses!, pickup=hand?poses.pickupRight:poses.pickup, carry=poses.carry, lift=hand?poses.liftRight:poses.lift;
  const grabFrame=pickup[0]+Math.round((pickup[1]-1)*0.32), scale=tall, hip=model.info.box[4]*0.55;
  // Step up to the belt to take the case: in to the edge as far as its handle lies in from the rim,
  // so as not to lean out for it, and along to where the reaching hand comes opposite the handle.
  claimPalm(model,grabFrame,hand,palm);
  reach.copy(CASE_GRIP).applyMatrix4(contactMatrix(contactCase,c,item,body));
  const [px,py,heading]=claimBeltPoint(c,item.contactPhase);
  const deep=((reach.x-px)*-Math.sin(heading)+(-reach.z-py)*Math.cos(heading))+PATH_IN;
  let [x,y,facing]=claimPickupSpot(c,item.contactPhase,Math.min(STEP_IN,Math.max(0,deep)));
  // A grounded two-link lean: first bend at the hip, then lean from the ankle, solved in the
  // sagittal plane. What it leaves between palm and handle (the handle to one side of the reaching
  // hand, by as much as the case lies off the middle of its slot, or beyond its reach) goes into
  // where the feet are set down, so they stay there from the step until the case is lifted; the
  // rim is far enough ahead that it never takes them through it.
  let pitch=0, ankle=0;
  for (let k=0;;k++) {
    const at=placement(character,x,y,h,facing,scale,scale,scale);
    const desiredY=(reach.y-h)/scale;
    const desiredZ=((reach.x-x)*Math.cos(facing)+(-reach.z-y)*Math.sin(facing))/scale;
    wrist.copy(palm);
    const length=Math.hypot(wrist.y-hip,wrist.z), cosine=(desiredY**2+desiredZ**2-hip**2-length**2)/(2*hip*length);
    pitch=Math.acos(Math.max(-1,Math.min(1,cosine)))-Math.atan2(wrist.z,wrist.y-hip);
    bendAtHip(wrist,pitch,hip);
    ankle=Math.atan2(desiredZ,desiredY)-Math.atan2(wrist.z,wrist.y);
    bendAtHip(wrist,ankle,0).applyMatrix4(at);
    delta.subVectors(reach,wrist);
    if (k===3) break;
    x+=delta.x; y-=delta.z;
  }
  const reachFraction=smooth((time-item.reachAt)/(item.contactAt-item.reachAt));
  const progress=smooth((time-item.contactAt)/(item.liftedAt-item.contactAt));
  const frame=time>=item.liftedAt ? carry[0]+Math.floor((walked/(model.info.stride??1.4)%1+1)%1*carry[1])
    : time<item.contactAt ? Math.round(pickup[0]+(grabFrame-pickup[0])*reachFraction)
    : progress<0.55 ? Math.round(grabFrame+(Math.round((pickup[1]-1)*0.64)+pickup[0]-grabFrame)*progress/0.55)
    : lift[0]+Math.round((lift[1]-1)*(progress-0.55)/0.45);
  if (time>=item.liftedAt) {
    const release=smooth((time-item.liftedAt)/0.8);
    return {x:x+(bodyX-x)*release,y:y+(bodyY-y)*release,h,face:facing+Math.atan2(Math.sin(face-facing),Math.cos(face-facing))*release,frame,hand,progress:1,pitch:0,hip,ankle:0};
  }
  // At contact the drawn palm and the moving case's handle coincide; the last few millimetres the
  // lean cannot take up are taken by the body.
  const lean = reachFraction*(1-progress);
  const easeIn = smooth((time-item.reachAt)/0.32);
  return {x:bodyX+(x-bodyX)*easeIn+delta.x*lean,y:bodyY+(y-bodyY)*easeIn-delta.z*lean,
    h,face:facing,frame,hand,progress,pitch:pitch*lean,hip,ankle:ankle*lean};
}

/** Where a case lies on the belt as its owner's hand meets its handle: its slot then is just short of the owner, or past them, by where its handle lies. */
function contactMatrix(out:Matrix4, c:Carousel, item:PassengerCase, body:CaseBody):Matrix4 {
  return beltCaseMatrix(out,c,slotAtHandle(c,item.contactPhase,item.id),Infinity,body,caseLie(item.id));
}

/** The same local-space hip hinge that Crowd applies to the upper body, leaving both feet planted. */
export function bendAtHip(v:Vector3,pitch:number,hip:number):Vector3 {
  const y=v.y-hip, z=v.z, c=Math.cos(pitch), s=Math.sin(pitch);
  v.y=hip+c*y-s*z; v.z=s*y+c*z;
  return v;
}

export function handCaseMatrix(out:Matrix4, model:Model, actor:ClaimActor, item:PassengerCase, c:Carousel,
  tall:number, time:number, hand:number, body:CaseBody=SPINNER_BODY): Matrix4 {
  const at=placement(character,actor.x,actor.y,actor.h,actor.face,tall,tall,tall);
  bendAtHip(bendAtHip(claimPalm(model,actor.frame,hand,wrist),actor.pitch,actor.hip),actor.ankle,0).applyMatrix4(at);
  contactMatrix(contactCase,c,item,body);
  contactCase.decompose(startP,startQ,scale);
  placement(targetCase,0,0,0,actor.face,CASE_SCALE,CASE_SCALE,CASE_SCALE,0);
  targetCase.decompose(endP,endQ,scale);
  // Rotate about the registered handle during the lift. The body of the
  // suitcase swings underneath, while its handle stays in the carrying palm.
  const t=smooth((time-item.contactAt)/(item.liftedAt-item.contactAt));
  startQ.slerp(endQ,t);
  held.copy(CASE_GRIP).multiply(scale).applyQuaternion(startQ);
  return out.compose(endP.subVectors(wrist,held),startQ,scale);
}
