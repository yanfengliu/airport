import {Matrix4, Vector3} from 'three';
import {claimPalm} from '../models/claim-motion.ts';
import {luggageModel, walkingGeometry} from '../models/luggage.ts';
import {placement, type Models, type Model} from '../models/library.ts';

const palm=new Vector3(), grip=new Vector3(), wristPlacement=new Matrix4();
const pitches=new WeakMap<Model, number[]>();

/** The grip height above the wheels at each degree of tilt, using the actual mesh. */
function gripHeights(model:Model):number[] {
  let heights=pitches.get(model);
  if(heights)return heights;
  const xyz=walkingGeometry(model).getAttribute('position');
  const g=new Vector3(...model.info.grip!);
  if(model.info.pull)g[model.info.pull.axis]+=model.info.pull.travel;
  heights=[];
  for(let degree=0;degree<=85;degree++){
    const angle=-degree*Math.PI/180, c=Math.cos(angle),s=Math.sin(angle);
    let floor=Infinity;
    const duffel=model.info.pull?.axis==='x';
    for(let i=0;i<xyz.count;i++)floor=Math.min(floor,c*(duffel?xyz.getX(i):xyz.getY(i))-s*xyz.getZ(i));
    heights.push(c*(duffel?g.x:g.y)-s*g.z-floor);
  }
  pitches.set(model,heights);
  return heights;
}

/** Posted cases rest on the floor. In motion their grip follows the actual posed hand. */
export function placeTravelBag(out:Matrix4,models:Models|null,style:string,actor:Model,frame:number,tall:number,
  x:number,y:number,h:number,face:number,bx:number,by:number,floor:number,walking:boolean,seated:boolean):Matrix4 {
  const model=luggageModel(models,style);
  if(!model?.info.grip)return placement(out,bx,by,floor,face,.85,.85,.85,walking?.5:0);
  if(!walking || seated)return placement(out,bx,by,floor-model.info.box[1],face);
  claimPalm(actor,frame,1,palm).applyMatrix4(placement(wristPlacement,x,y,h,face,tall,tall,tall));
  grip.fromArray(model.info.grip);
  const pull=model.info.pull;
  let tilt=0;
  if(pull){
    grip[pull.axis]+=pull.travel;
    const heights=gripHeights(model),wanted=palm.y-floor;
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
  placement(out,0,0,0,face+Math.PI,1,1,1,tilt);
  if(style==='wheeled-travel-duffel')out.multiply(wristPlacement.makeRotationZ(Math.PI/2));
  grip.applyMatrix4(out);
  return out.setPosition(palm.x-grip.x,palm.y-grip.y,palm.z-grip.z);
}
