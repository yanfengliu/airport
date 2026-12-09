import { Matrix4, Quaternion, Vector3, Color } from 'three';
import { caseLie, claimBeltIn, claimBeltLength, claimBeltPoint, claimPickupSpot, handleAhead, type CaseLie } from '../../shared/claim-belt.ts';
import type { Carousel } from '../../sim/terminal/fittings.ts';
import { placement, type Model } from '../models/library.ts';
import { claimPalm } from '../models/claim-motion.ts';

import type { PassengerCase } from '../../sim/terminal/baggage-claim.ts';
import type { Inspection } from './customs-case.ts';
/** A party's cases taken off the belts, and, where customs has them out of its hands, how it is looking at them. */
export interface ClaimProvider {
  passengerCases(person: number, now: number): readonly PassengerCase[];
  inspectionOf?(person: number): Inspection | null;
  /** Whether a party's own bags are out of their hands now, on a security lane's belt: not drawn with them. */
  thingsOnBelt?(person: number, now: number): boolean;
}
export const FEED_SECONDS = 2.6;
export const CASE_GRIP = new Vector3(0,0.915,-0.098);
/**
 * The box round a checked case as it is held (its handle at `CASE_GRIP`), in its own space: x
 * across it, y from its wheels up to its handle, z from its back to its front; the scale it is
 * drawn at, `CASE_SCALE` unless said; and for one pulled along on its wheels rather than carried,
 * an odd-size item, how high its grip is above the floor at each whole degree it is tilted back,
 * from upright, and points on its underside (x y z in turn) to rest it on a belt's plates by.
 */
export interface CaseBody { left: number; right: number; bottom: number; top: number; back: number; front: number; scale?: number; drag?: readonly number[]; under?: readonly number[] }
/** The spinner drawn when a checked case's own model is missing. */
export const SPINNER_BODY: CaseBody = { left: -0.279, right: 0.279, bottom: 0, top: 0.92, back: -0.158, front: 0.158 };
/** The scale checked cases are drawn at on the belt and in the hand; odd-size items are drawn at their own size. */
export const CASE_SCALE = 0.8;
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
/** How high above the floor a belt's plates are where its cases run, rising `SLOPE` inwards from there. */
const PLATES = 0.695;
/** How far out from where its cases run the side of one lying along the belt rests against the lip: 0.14 m in from the rim. */
const LIP_OUT = PATH_IN - 0.14;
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
  const progress=smooth(age/FEED_SECONDS), feed=(1-progress)*1.6, S=body.scale ?? CASE_SCALE, length=claimBeltLength(c);
  const adjusted=progress<1 ? phase-(1-progress)*Math.max(age,0)*0.5/length : phase;
  if (lie && body.under) return oddBeltMatrix(out,c,adjusted,progress,feed,body,lie);
  const [x,y,heading]=claimBeltPoint(c,adjusted);
  const ux=Math.cos(heading), uy=Math.sin(heading), nx=-uy, ny=ux;
  // The low wheel end is inboard, the accessible telescoping handle faces the aisle.
  const inset=0.10+feed;
  const h=c.level+PLATES-body.back*S/Math.cos(SLOPE)+0.10*Math.tan(SLOPE)+feed*0.10;
  // On the plates, along the belt (u) and in across it (n), from where it would lie square.
  let du=0, dn=0, turn=0;
  if (lie) {
    turn=lie.turn*progress;
    const xc=S*(body.left+body.right)/2, yc=S*(body.bottom+body.top)/2;
    const half=S*(body.top-body.bottom)/2, side=S*(body.right-body.left)/2;
    const cos=Math.cos(turn), sin=Math.sin(turn);
    // How far out its lowest corner reaches past its middle, turned so, and so how far it slides down.
    const reach=half*Math.abs(cos)+(side+LIP)*Math.abs(sin);
    const down=(half-reach-lie.caught)*progress;
    du=-xc*(1-cos)-yc*sin+lie.ahead*progress;
    dn=-yc*(1-cos)+xc*sin-down;
  }
  placement(out,0,0,0,heading+Math.PI/2+turn,S,S,S,-Math.PI/2);
  const across=inset+dn*Math.cos(SLOPE);
  return out.premultiply(bank.makeRotationAxis(axis.set(ux,0,-uy),SLOPE))
    .setPosition(x+ux*du+nx*across,h+dn*Math.sin(SLOPE),-(y+uy*du+ny*across));
}

const point=new Vector3(), length3=new Vector3(), raise: number[]=[], ahead: number[]=[];
/** The most an odd-size item lying on a belt tips along its length to rest on the plates either side of its middle (rad). */
const MAX_PITCH=0.2;
/** The corners of a case's outline, as which of its sides (left or right, bottom or top) meet there. */
const CORNERS=[[0,0],[1,0],[1,1],[0,1]] as const;
/**
 * An odd-size item on the belt, too long to lie but along it: along the chord of the lip between two
 * points of it as far apart as the item is long, straight along a straight run and in from the lip
 * at its middle round a bend, turned off that by as much as it fell turned; slid down the plates
 * till its outermost corner meets the lip; and resting on them where they come highest under it, as
 * a stiff thing does, rather than on where its middle is: on its middle round a bend, where the
 * plates fall away under its ends, on the ridge where two sides of a surveyed belt's plates meet,
 * and on its wheels or skids where they stand proud of the rest of its underside.
 */
function oddBeltMatrix(out: Matrix4, c: Carousel, adjusted: number, progress: number, feed: number, body: CaseBody, lie: CaseLie): Matrix4 {
  const S=body.scale ?? CASE_SCALE, length=claimBeltLength(c), chord=(body.top-body.bottom)*S/2;
  const at=adjusted+lie.ahead*progress/length;
  const lip=(along:number):[number,number]=>{
    const [px,py,ph]=claimBeltPoint(c,at+along/length);
    return [px+Math.sin(ph)*LIP_OUT,py-Math.cos(ph)*LIP_OUT];
  };
  // Its two ends on the lip, as far apart as it is long: found from as far either way along the
  // run, corrected a few times for how much further apart the lip is round a bend.
  let along=chord, [[ex,ey],[sx,sy]]=[lip(along),lip(-along)];
  for (let k=0;k<3;k++) {
    along*=chord/(Math.hypot(ex-sx,ey-sy)/2);
    [[ex,ey],[sx,sy]]=[lip(along),lip(-along)];
  }
  const heading=Math.atan2(ey-sy,ex-sx), ux=Math.cos(heading), uy=Math.sin(heading), nx=-uy, ny=ux;
  placement(out,0,0,0,heading+Math.PI/2+lie.turn*progress,S,S,S,-Math.PI/2);
  out.premultiply(bank.makeRotationAxis(axis.set(ux,0,-uy),SLOPE));
  // The middle of its outline on the middle of the chord, to start with; then slid out, square to
  // the chord, by how far its outermost corner is in from the lip, until it is there.
  point.set((body.left+body.right)/2,(body.bottom+body.top)/2,body.back).applyMatrix4(out);
  let x=(ex+sx)/2-point.x, y=(ey+sy)/2+point.z;
  for (let k=0;k<4;k++) {
    let least=Infinity;
    for (const [right,top] of CORNERS) {
      point.set(right ? body.right : body.left,top ? body.top : body.bottom,body.back).applyMatrix4(out);
      least=Math.min(least,claimBeltIn(c,x+point.x,y-point.z)+LIP_OUT);
    }
    x-=nx*least; y-=ny*least;
  }
  // Tipped along its length as far as brings its middle lowest with no point of its underside below
  // the plates: so resting on them either side of its middle, not on one end with the other in the
  // air. How high each point would have to be raised to clear them, and how far along it is from
  // the middle; tipping by `pitch` lowers a point that far ahead by `along * pitch`.
  const under=body.under!, rising=Math.tan(SLOPE), plates=c.level+PLATES;
  point.set((body.left+body.right)/2,(body.bottom+body.top)/2,body.back).applyMatrix4(out);
  const mx=point.x, mz=point.z;
  length3.set(0,1,0).transformDirection(out);
  const lx=length3.x/Math.hypot(length3.x,length3.z), lz=length3.z/Math.hypot(length3.x,length3.z);
  if (raise.length<under.length/3) { raise.length=under.length/3; ahead.length=under.length/3; }
  for (let i=0,k=0;i<under.length;i+=3,k++) {
    point.set(under[i],under[i+1],under[i+2]).applyMatrix4(out);
    raise[k]=plates+claimBeltIn(c,x+point.x,y-point.z)*rising-point.y;
    ahead[k]=(point.x-mx)*lx+(point.z-mz)*lz;
  }
  // The middle is as high as the most any point needs raising, tipped so; lowest where the points
  // needing it most are either side of the middle: found by halving the span of tips it could be.
  let low=-MAX_PITCH, high=MAX_PITCH;
  for (let step=0;step<24;step++) {
    const pitch=(low+high)/2;
    let most=-Infinity, along=0;
    for (let k=0;k<under.length/3;k++) {
      const need=raise[k]+ahead[k]*pitch;
      if (need>most) { most=need; along=ahead[k]; }
    }
    if (along>0) high=pitch; else low=pitch;
  }
  out.premultiply(bank.makeRotationAxis(axis.set(lz,0,-lx),(low+high)/2));
  // And as high as the highest of the plates under any point of its underside, tipped so.
  let h=-Infinity;
  for (let i=0;i<under.length;i+=3) {
    point.set(under[i],under[i+1],under[i+2]).applyMatrix4(out);
    h=Math.max(h,plates+claimBeltIn(c,x+point.x,y-point.z)*rising-point.y);
  }
  return out.setPosition(x+nx*feed,h+feed*0.10,-(y+ny*feed));
}

/** Where on the belt the slot of a case is when its handle comes to an owner standing at `phase`. */
export function slotAtHandle(c: Carousel, phase: number, id: number): number {
  return phase-handleAhead(caseLie(id))/claimBeltLength(c);
}

const wrist=new Vector3(), palm=new Vector3(), held=new Vector3(), reach=new Vector3(), delta=new Vector3();
const character=new Matrix4(), contactCase=new Matrix4(), targetCase=new Matrix4(), startQ=new Quaternion(), endQ=new Quaternion();
const startP=new Vector3(), endP=new Vector3(), scale=new Vector3();
/**
 * Someone taking a case off a belt, as drawn: where they stand, the pose they are in, the hand they
 * take it with, how far through lifting it they are (`progress`), and how far into pulling a golf or
 * ski bag on its wheels (`pull`, 0 to 1) rather than carrying what they hold in front of them.
 */
export interface ClaimActor { x:number; y:number; h:number; face:number; frame:number; hand:number; progress:number; pull:number; pitch:number; hip:number; ankle:number }
/**
 * Someone taking `item` off belt `c` with `hand`, their party's place at `bodyX`, `bodyY`. Once it is
 * off they carry it in front of them by its handle; or, `pulling` a golf or ski bag on its wheels in
 * their left hand (this one or one they took before: 1; and a case in their right, this one or one
 * they took before: 2), they walk and stand with the arm that pulls held out and back, and the one
 * that carries held out at their side.
 */
export function claimActor(model:Model, item:PassengerCase, c:Carousel, time:number, bodyX:number, bodyY:number,
  h:number, face:number, tall:number, walked:number, hand=0, body:CaseBody=SPINNER_BODY, walking=true, pulling=0): ClaimActor {
  const poses=model.info.poses!, pickup=hand?poses.pickupRight:poses.pickup, carry=poses.carry;
  const lift=pulling===2 ? (hand?poses.liftRightPullCarry:poses.liftPullCarry) : pulling ? poses.liftPull : hand?poses.liftRight:poses.lift;
  const moving=pulling===2 ? poses.pullCarry : poses.pull, still=pulling===2 ? poses.pullCarryStand : poses.pullStand;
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
  // Pulling, the walk is their own, timed as anyone's walking is.
  const frame=time>=item.liftedAt ? (pulling
    ? walking ? moving[0]+Math.floor(((walked/((model.info.stride??1.4)*scale)+item.member*0.37)%1+1)%1*moving[1])%moving[1] : still[0]
    : carry[0]+Math.floor((walked/(model.info.stride??1.4)%1+1)%1*carry[1]))
    : time<item.contactAt ? Math.round(pickup[0]+(grabFrame-pickup[0])*reachFraction)
    : progress<0.55 ? Math.round(grabFrame+(Math.round((pickup[1]-1)*0.64)+pickup[0]-grabFrame)*progress/0.55)
    : lift[0]+Math.round((lift[1]-1)*(progress-0.55)/0.45);
  if (time>=item.liftedAt) {
    const release=smooth((time-item.liftedAt)/0.8);
    return {x:x+(bodyX-x)*release,y:y+(bodyY-y)*release,h,face:facing+Math.atan2(Math.sin(face-facing),Math.cos(face-facing))*release,frame,hand,progress:1,pull:pulling?1:0,pitch:0,hip,ankle:0};
  }
  // At contact the drawn palm and the moving case's handle coincide; the last few millimetres the
  // lean cannot take up are taken by the body.
  const lean = reachFraction*(1-progress);
  const easeIn = smooth((time-item.reachAt)/0.32);
  return {x:bodyX+(x-bodyX)*easeIn+delta.x*lean,y:bodyY+(y-bodyY)*easeIn-delta.z*lean,
    h,face:facing,frame,hand,progress,pull:pulling?progress:0,pitch:pitch*lean,hip,ankle:ankle*lean};
}

/**
 * How far a case carried at a person's side by its handle, `side` 1 their left and -1 their right,
 * is turned from facing the way they face (rad): whichever quarter turn leaves least of it toward them
 * from the handle; that much alike, within a few centimetres, whichever leaves least of it behind the
 * hand, where the hip is.
 */
function carriedTurn(body: CaseBody, side: number): number {
  const turns=carriedTurns.get(body);
  if (turns) return turns[side>0 ? 0 : 1];
  const found=[1,-1].map(s => {
    let best=0, inward=Infinity, behind=Infinity;
    for (let k=0;k<4;k++) {
      // Turned a quarter turn k times, the case's front (+z) points that far round to the left of
      // ahead, and its +x a quarter turn further round.
      const a=k*Math.PI/2, c=Math.cos(a), n=Math.sin(a);
      const most=(m:number, lo:number, hi:number) => m>0 ? m*hi : m*lo;
      // How far it comes from the handle toward them, and back from it behind the hand.
      const toward=most(-s*c,body.left,body.right)+most(-s*n,body.back-CASE_GRIP.z,body.front-CASE_GRIP.z);
      const back=most(n,body.left,body.right)+most(-c,body.back-CASE_GRIP.z,body.front-CASE_GRIP.z);
      if (toward<inward-ALIKE || (toward<inward+ALIKE && back<behind)) { best=a; inward=toward; behind=back; }
    }
    return best;
  });
  carriedTurns.set(body,found);
  return found[side>0 ? 0 : 1];
}
const carriedTurns=new WeakMap<CaseBody,number[]>();
/** How near, in metres, two ways of carrying a case leave as much of it toward the person to be as good as each other. */
const ALIKE=0.03;

/** How far out to the side of the hand pulling it, from straight behind, a golf or ski bag trails (rad). */
const PULL_OUT=10*Math.PI/180;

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

/**
 * How far back from upright, in radians, a case pulled on its wheels is tilted to have its grip
 * `height` above the floor (`CaseBody.drag`); upright, lifted clear of it, where it stands lower.
 */
export function dragTilt(heights: readonly number[], height: number): number {
  if (height >= heights[0]) return 0;
  for (let d = 1; d < heights.length; d++) {
    if (heights[d] <= height) return (d - 1 + (heights[d-1] - height) / (heights[d-1] - heights[d])) * Math.PI / 180;
  }
  return (heights.length - 1) * Math.PI / 180;
}

export function handCaseMatrix(out:Matrix4, model:Model, actor:ClaimActor, item:PassengerCase, c:Carousel,
  tall:number, time:number, hand:number, body:CaseBody=SPINNER_BODY): Matrix4 {
  const at=placement(character,actor.x,actor.y,actor.h,actor.face,tall,tall,tall);
  bendAtHip(bendAtHip(claimPalm(model,actor.frame,hand,wrist),actor.pitch,actor.hip),actor.ankle,0).applyMatrix4(at);
  contactMatrix(contactCase,c,item,body);
  contactCase.decompose(startP,startQ,scale);
  // Carried by its handle; an odd-size item pulled along behind on its wheels, tilted back until
  // they are on the floor with its handle in the hand, trailing a little out to the side of that
  // hand, clear of the leg. Carried beside one pulled, a case is turned to hang along that side.
  const S=body.scale ?? CASE_SCALE, side=hand ? -1 : 1;
  if (body.drag) placement(targetCase,0,0,0,actor.face+Math.PI-side*PULL_OUT,S,S,S,-dragTilt(body.drag,wrist.y-actor.h));
  else placement(targetCase,0,0,0,actor.face+carriedTurn(body,side)*actor.pull,S,S,S,0);
  targetCase.decompose(endP,endQ,scale);
  // Rotate about the registered handle during the lift. The body of the
  // suitcase swings underneath, while its handle stays in the carrying palm.
  const t=smooth((time-item.contactAt)/(item.liftedAt-item.contactAt));
  startQ.slerp(endQ,t);
  held.copy(CASE_GRIP).multiply(scale).applyQuaternion(startQ);
  return out.compose(endP.subVectors(wrist,held),startQ,scale);
}
