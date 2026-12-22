// In addition to the complete movements in body-critic, screen the
// wardrobe. A large pack can change where the body fits between seats.
import { pathToFileURL } from 'node:url';
import { Matrix4, Vector3 } from 'three';
import { TRAVELLERS } from '../../src/render/dynamic/people-layer.ts';
import { aisleMotion } from '../../src/render/models/aisle-motion.ts';
import { binMotion } from '../../src/render/models/bin-motion.ts';
import { overheads } from '../../src/render/models/cabin-bin.ts';
import { cabinPassenger } from '../../src/render/models/cabin-pose.ts';
import { CabinRig, readBone } from '../../src/render/models/cabin-rig.ts';
import { withClaimMotions } from '../../src/render/models/claim-motion.ts';
import type { Model } from '../../src/render/models/library.ts';
import { personalStyle, travelModel } from '../../src/render/models/luggage.ts';
import { travellerFace } from '../../src/render/models/traveller-face.ts';
import { cabinOf } from '../../src/shared/cabin.ts';
import { CONFIG } from '../../src/sim/config.ts';
import { AIRCRAFT } from '../../src/sim/fleet.ts';
import { loadModelsFromDisk } from '../../test/helpers/models.ts';
import { bodyContact } from './body-contact.ts';

export function checkStowage(actor: Model, seated: Model) {
  const carry=actor.carry;
  if (!carry) throw Error('No clothing inventory for '+actor.info.id);
  const poses = [actor,seated].map(m=>new Set(m.geometry.index!.array));
  const { position,bone,normal }=actor.geometry.attributes;
  let errors=0, extent=0, loose=0;
  const p=new Vector3();
  for (const i of poses[0]) {
    const packed=i>=carry.first && i<carry.first+carry.count;
    if (poses[1].has(i)===packed) errors++;
    if (!packed) continue;
    const x=position.getX(i), z=position.getZ(i);
    extent=Math.max(extent,Math.abs(x),Math.abs(z));
    const length=p.fromBufferAttribute(normal,i).length();
    if (bone.getX(i)>3 || !Number.isFinite(x+z+position.getY(i)) || !(length>.99 && length<1.01)) loose++;
  }
  for (let i=carry.first;i<carry.first+carry.count;i++) if (!poses[0].has(i)) loose++;
  for (const i of poses[1]) if (!poses[0].has(i)) errors++;
  return { errors,extent,loose };
}

export function segmentMeasurements(rig: CabinRig, bone: (i:number)=>Matrix4) {
  const point=(i:number,b=i)=>rig.bind[i].clone().applyMatrix4(bone(b));
  const length=(a:number,b:number)=>point(a).distanceTo(point(b))-rig.bind[a].distanceTo(rig.bind[b]);
  const stretch=Math.max(0,...[7,8,11,12,14,15,18,19].map(a=>length(a,a+1)));
  const hips=Math.max(...[14,18].map(a=>point(a).distanceTo(point(a,0))));
  const shoulders=Math.max(...[7,11].map(a=>point(a).distanceTo(point(a,3))));
  const spine=Math.max(0,length(0,3));
  return { stretch, hips, shoulders, spine };
}

export function critiqueWardrobe() {
  const actors=TRAVELLERS.map(([id])=>id);
  const cases=[-1,-1321,-2];
  const styles=new Set(cases.map(key=>personalStyle(key)));
  if (styles.size!==cases.length) throw Error('Expected three different roller styles');
  const owners=loadModelsFromDisk([...actors,...styles]);
  const cabin=cabinOf(AIRCRAFT.A320), bays=overheads(cabin,0).bySeat;
  const matrix=new Matrix4(), at=new Matrix4(), root=new Matrix4();
  const metrics={
    errors:[0,'Incorrect vertices after stowing','Remove just the carried items while retaining clothes, straps on clothing and badges.'],
    loose:[0,'Invalid equipment vertices','Check surface normals, anchors and the index used to draw each article.'],
    extent:[280,'Largest article offset','Check projections beyond the centre of the aisle before fitting the shoulders.'],
    open:[12,'Opening fingertips','Check the shoulder under pressure, particularly with a loaded backpack.'],
    close:[12,'Closing fingertips','Return the working shoulder above the loaded foot before taking the lip.'],
    spine:[1,'Spine extension','Rotate the hips about the ribs and lower the body before solving the reach.'],
    stretch:[1,'Limb extension','Check ankle height and wrist reach before applying the two-link solve.'],
    hips:[1,'Hip socket separation','Keep both thigh pivots on the moving pelvis.'],
    shoulders:[110,'Shoulder travel','Check the arm root against the rib cage as well as the adjacent sleeve.'],
  } as const;
  const sample=new Map<keyof typeof metrics,{location:string;value:number}>();
  function observe(key:keyof typeof metrics,value:number,location:string) {
    if (!Number.isFinite(value)) throw Error('Invalid '+key+' on '+location);
    if (value>(sample.get(key)?.value ?? -Infinity)) sample.set(key,{ location,value });
  }
  const phases=[.072,.099,.12,.144,.17,.192,.83,.866,.88,.899,.92,.94];
  let count=0, carried=0;
  for (const [i,id] of actors.entries()) {
    const model=travellerFace(withClaimMotions(owners.get(id)!,'adult')), rig=new CabinRig(model);
    const pieces=checkStowage(model,cabinPassenger(model,false));
    observe('extent',1000*pieces.extent,id);
    observe('errors',pieces.errors,id);
    observe('loose',pieces.loose,id);
    if (model.carry?.count) carried++;
    for (const size of [.94,1.059]) for (const inbound of [false,true]) {
      const key=cases[(i+Number(inbound))%cases.length];
      const roller=travelModel(owners,personalStyle(key),key)!;
      const seat=cabin.seats[size<1 ? 24 : 27];
      const bay=bays.get(seat)!;
      const stop=seat.x+CONFIG.turnaround.cabin.rowOffset;
      const contact=bodyContact(model,roller,bay.locker,stop,inbound);
      for (const t of phases) {
        const start=aisleMotion(rig,model.info.poses!.pullRightIdle[0],size,roller,at.identity(),1);
        const motion=binMotion(rig,size,roller,at,bay,stop,inbound,t,start.retract);
        const where=[id,seat.label,inbound?'retrieve':'stow','scale '+size,'phase '+t].join(' · ');
        const bone=(b:number)=>readBone(motion.pose,b);
        const { stretch,hips,shoulders,spine }=segmentMeasurements(rig,bone);
        observe('stretch',1000*stretch,where);
        observe('hips',1000*hips,where);
        observe('shoulders',1000*shoulders,where);
        observe('spine',1000*spine,where);
        root.makeRotationY(motion.yaw).setPosition(motion.x,0,motion.z).scale(new Vector3().setScalar(size));
        matrix.copy(root).multiply(bone(9));
        const gap=contact(t,motion.open,at,matrix,root.multiply(bone(13))).door;
        observe((t<.5)!==inbound?'open':'close',1000*gap,where);
        count++;
      }
    }
  }
  const findings=[...sample].map(([key,{value,location}])=>{
    const [limit,check,fix]=metrics[key], ok=value<=limit;
    return {check,location,value:+value.toFixed(3),tolerance:limit?'≤'+limit+' mm':'No invalid vertices',
      severity:ok?'pass':'fail',suggestion:ok?'':fix};
  });
  const fail=findings.filter(f=>f.severity==='fail').length;
  return { summary:{pass:findings.length-fail,warn:0,fail,unavailable:0},findings,
    coverage:[actors.length+' adult outfits',carried+' outfits with stowed equipment',count+' poses across both directions and stature limits',
      'Cases in rotation · '+[...styles].join(', ')],
    limits:['Selected A320 door poses. Only checks the nearest surface to each hand. See the motion tests for the rest of the lift.',
      'Distances between joints are in unscaled rig space. Fingertip distances are measured in the cabin. Article offsets use the upright bind pose.'] };
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  const result=critiqueWardrobe();
  console.log(JSON.stringify(result,null,2));
  if (result.summary.fail) process.exitCode=1;
}
