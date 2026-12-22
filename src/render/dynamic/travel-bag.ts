import {Matrix4, Vector3} from 'three';
import {claimPalm} from '../models/claim-motion.ts';
import {luggageModel, pulledGrip, travelModel, walkingGeometry} from '../models/luggage.ts';
import {placement, type Models, type Model} from '../models/library.ts';
import type {QueueTow} from './queue-formation.ts';

const palm=new Vector3(), grip=new Vector3(), wristPlacement=new Matrix4();
interface Pitches { heights:number[]; axle:number[]; center:number[]; span:number[] }
const pitches=new WeakMap<Model,Pitches>();

/** The grip height above the wheels at each degree of tilt, using the actual mesh. */
function gripHeights(model:Model):Pitches {
  const known=pitches.get(model);
  if(known)return known;
  const xyz=walkingGeometry(model).getAttribute('position');
  const g=pulledGrip(model,new Vector3());
  const heights:number[]=[],axle:number[]=[],center:number[]=[],span:number[]=[];
  for(let degree=0;degree<=85;degree++){
    const angle=-degree*Math.PI/180, c=Math.cos(angle),s=Math.sin(angle);
    let floor=Infinity,left=Infinity,right=-Infinity;
    const duffel=model.info.pull?.axis==='x';
    for(let i=0;i<xyz.count;i++){
      const y=duffel?xyz.getX(i):xyz.getY(i),z=xyz.getZ(i);
      const h=c*y-s*z;
      if(h>floor+1e-6)continue;
      const x=duffel?-xyz.getY(i):xyz.getX(i);
      if(h<floor-1e-6)left=right=x;
      else {left=Math.min(left,x);right=Math.max(right,x);}
      if(h<floor){floor=h;axle[degree]=s*y+c*z;}
    }
    // Fit the two contact points, including cases whose side handle
    // puts the centre of the bounding box off the axle.
    center[degree]=(left+right)*.5;
    span[degree]=1.76*Math.max(.06,right-left);
    heights.push(c*(duffel?g.x:g.y)-s*g.z-floor);
  }
  const result={heights,axle,center,span};
  pitches.set(model,result);
  return result;
}

/** How far out to the side of the hand, from straight behind, a bag of one's own pulled on its wheels trails: further than a golf bag, a case being wider (rad). */
const TRAIL_OUT=16*Math.PI/180;

/**
 * The clip someone is drawn in with a bag of their own of `style` in their right hand: one on wheels
 * pulled as they walk, stand about, or run when late, though nobody runs with a `checked` bag; one
 * without carried at the side by its handle, walking or standing; none for a bag with no handle,
 * stood beside them.
 */
export function travelClip(models:Models|null,style:string,checked:boolean,walking:boolean,running:boolean):string|undefined {
  const model=luggageModel(models,style);
  if(!model?.info.grip)return undefined;
  if(!model.info.pull)return walking?'carryRight':'carryRightIdle';
  return !walking?'pullRightIdle':running && !checked?'pullRightRun':'pullRight';
}

/**
 * A bag of one's own: beside them on the floor while they sit; otherwise in their right hand by its
 * handle, drawn in `travelClip`, pulled behind on its wheels, trailing a little out to the side and
 * tilted back until they are on the floor, or, with none, carried at the side, turned to hang along it.
 */
export function placeTravelBag(out:Matrix4,models:Models|null,style:string,actor:Model,frame:number,tall:number,
  x:number,y:number,h:number,face:number,bx:number,by:number,floor:number,walking:boolean,seated:boolean,key=0,tow?:QueueTow,sidestep=0,terminal=false,left=false):Matrix4 {
  const model=travelModel(models,style,key,terminal);
  if(!model?.info.grip)return placement(out,bx,by,floor,face,.85,.85,.85,walking?.5:0);
  if(seated)return placement(out,bx,by,floor-model.info.box[1],face);
  claimPalm(actor,frame,left?0:1,palm).applyMatrix4(placement(wristPlacement,x,y,h,face,tall,tall,tall));
  pulledGrip(model,grip);
  const pull=model.info.pull;
  let tilt=0;
  if(pull){
    const {heights}=gripHeights(model),wanted=palm.y-floor;
    // Choose the first attainable wheel contact. The duffel can roll at a shallow
    // angle to the ground for a child; lifting the hand target breaks its grip.
    let closest=0;
    for(let d=1;d<heights.length;d++){
      if(Math.abs(heights[d]-wanted)<Math.abs(heights[closest]-wanted))closest=d;
      if(heights[d]<=wanted && heights[d-1]>wanted){
        const t=(heights[d-1]-wanted)/(heights[d-1]-heights[d]);
        closest=d-1+t;
        break;
      }
    }
    tilt=-closest*Math.PI/180;
  }
  // Pull a wide trunk closer to parallel with the belt. Allow the case
  // to follow the hand around an inside bend without sweeping the post.
  const narrow=style==='checked-trunk-suitcase' ? .7 : .5;
  // Give the trailing shin room as the traveller moves sideways in a crowd.
  const angle=tow ? TRAIL_OUT*(1-narrow*tow.weight)+Math.min(0,tow.bend)*.22*tow.weight : TRAIL_OUT+.18*sidestep;
  const sign=left?-1:1;
  placement(out,0,0,0,pull?face+Math.PI+sign*angle:face-sign*Math.PI/2,1,1,1,tilt);
  if(style==='wheeled-travel-duffel')out.multiply(wristPlacement.makeRotationZ(Math.PI/2));
  grip.applyMatrix4(out);
  return out.setPosition(palm.x-grip.x,palm.y-grip.y,palm.z-grip.z);
}

/** Centre a small ground patch between the two wheels. Project the
 * lowest vertex used for the handle fit along the bag's own heading. */
export function rollerPatch(out:Matrix4,model:Model,bag:Matrix4,floor:number):Matrix4 {
  const e=bag.elements,sideways=model.info.pull!.axis==='x';
  const fit=gripHeights(model);
  const pitch=Math.max(0,Math.min(85,Math.asin(Math.min(1,e[9]))*180/Math.PI));
  const from=Math.floor(pitch),to=Math.min(85,from+1);
  const sample=(a:number[])=>a[from]+(a[to]-a[from])*(pitch-from);
  const z=sample(fit.axle),x=sample(fit.center),span=sample(fit.span);
  const dx=sideways?-e[4]:e[0],dz=sideways?-e[6]:e[2];
  return out.set(span*dx,0,-dz,e[12]+x*dx-z*dz,
    0,1,0,floor,
    span*dz,0,dx,e[14]+x*dz+z*dx,
    0,0,0,1);
}
