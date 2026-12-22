// In addition to the complete movements in body-critic, screen the
// wardrobe. A large pack can change where the body fits between seats.
import { pathToFileURL } from 'node:url';
import { Matrix4, Ray, Triangle, Vector3 } from 'three';
import { CHILD, TRAVELLERS } from '../../src/render/dynamic/people-layer.ts';
import { aisleMotion } from '../../src/render/models/aisle-motion.ts';
import { binMotion } from '../../src/render/models/bin-motion.ts';
import { overheads } from '../../src/render/models/cabin-bin.ts';
import { cabinPassenger } from '../../src/render/models/cabin-pose.ts';
import { CabinRig, readBone } from '../../src/render/models/cabin-rig.ts';
import { withClaimMotions } from '../../src/render/models/claim-motion.ts';
import { staffOutfits } from '../../src/render/models/foundry-wardrobe.ts';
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

// Measure the rendered trousers independently of the pattern. The
// jacket and shoes are separate pieces. Both thighs must rise to a
// single waistband with no open edge through the upper leg.
export function trouserFit(model:Model) {
  const rig=new CabinRig(model), { index, attributes:{position,bone} }=model.geometry;
  if (!index) throw Error('No wardrobe index on '+model.info.id);
  const hip=rig.bind[14], size=hip.y-rig.bind[15].y, side=hip.x;
  // The axis and station come from the skeleton. Sample a little below
  // the hip where the fly overlaps the adjoining thigh panels, clear of
  // the belt. An extra cap can project from between both legs here.
  const host=new Map<number,number>();
  const component=(i:number):number=>{
    const p=host.get(i);
    if(p===undefined || p===i) return i;
    const head=component(p);
    host.set(i,head);
    return head;
  };
  const faces:number[][]=[];
  const anchors=[0,14,18].map(()=>new Set<number>());
  const triangle=new Triangle(), ray=new Ray(new Vector3(),new Vector3(0,0,-1)),hit=new Vector3();
  const profile=[-side*.8,0,side*.8].map(x=>({x,z:-Infinity}));
  const y=hip.y-.07*size;
  const cloth=new Set([0,14,15,18,19]);
  for (let k=0;k<index.count;k+=3) {
    const a=index.getX(k);
    if(!cloth.has(bone.getX(a)))continue;
    const b=index.getX(k+1),c=index.getX(k+2),tri=[a,b,c];
    if(!tri.every(i=>cloth.has(bone.getX(i))))continue;
    faces.push(tri);
    const root=component(a);
    for(const i of tri) {
      host.set(component(i),root);
      const anchor=[0,14,18].indexOf(bone.getX(i));
      if(anchor>=0)anchors[anchor].add(i);
    }
    const ay=position.getY(a),by=position.getY(b),cy=position.getY(c);
    if(y<Math.min(ay,by,cy) || y>Math.max(ay,by,cy)) continue;
    triangle.a.fromBufferAttribute(position,a);
    triangle.b.fromBufferAttribute(position,b);
    triangle.c.fromBufferAttribute(position,c);
    for(const pt of profile) {
      ray.origin.set(pt.x,y,.5);
      if(ray.intersectTriangle(triangle.a,triangle.b,triangle.c,false,hit))pt.z=Math.max(pt.z,hit.z);
    }
  }
  const roots=anchors.map(ids=>new Set(Array.from(ids,component)));
  if(roots.some(set=>!set.size)||profile.some(p=>!Number.isFinite(p.z))) throw Error('Missing hip surface on '+model.info.id);
  const seams=[...roots[1]].filter(k=>roots[0].has(k)&&roots[2].has(k));
  // Each interior stitch must be used twice with opposite winding.
  // Leave the waistband and hems open, and ignore jackets sharing a
  // material slot. The test works on the actual connected components.
  const edges=new Map<number,{a:number; b:number; uses:number; winding:number}>();
  for(const f of faces){
    const group=component(f[0]);
    if(!roots[1].has(group)&&!roots[2].has(group)) continue;
    for(let m=0;m<3;m++) {
      const a=f[m],b=f[(m+1)%3], h=(position.getY(a)+position.getY(b))*.5;
      if(h<hip.y-.6*size || h>hip.y+.11*size) continue;
      const key=Math.min(a,b)*position.count+Math.max(a,b);
      const pair=edges.get(key)??{a,b,uses:0,winding:0};
      pair.uses++;
      pair.winding+=a<b?1:-1;
      edges.set(key,pair);
    }
  }
  if(!edges.size)throw Error('Missing thigh edges on '+model.info.id);
  const gaps=[...edges.values()].filter(e=>e.uses!==2||e.winding!==0).length;
  const projection=profile[1].z-(profile[0].z+profile[2].z)*.5;
  return { seams:seams.length, gaps, projection, walk:walkingStretch(model,edges.values()) };
}

// Strain across the sewn panels in every frame of the shipped walk.
// Transform only the endpoints of edges in the upper leg. Read the
// packed weights directly so a detached or rigid seam cannot pass
// merely by looking correct in the bind pose.
function walkingStretch(model:Model, edges:Iterable<{a:number;b:number}>) {
  const {position,bone,portrait}=model.geometry.attributes;
  const points=new Map<number,{bind:Vector3; now:Vector3; primary:number; other:number; weight:number}>();
  function vertex(i:number) {
    if(!points.has(i)){
      const code=portrait.getW(i);
      points.set(i,{bind:new Vector3().fromBufferAttribute(position,i),now:new Vector3(),
        primary:bone.getX(i),other:code>>8,weight:code>0 && code<8388608 ? (code&255)/255 : 0});
    }
    return points.get(i)!;
  }
  const spans=Array.from(edges,({a,b})=>{
    const u=vertex(a),v=vertex(b);
    return {a:u.now,b:v.now,rest:u.bind.distanceTo(v.bind)};
  });
  const [start,count]=model.info.poses!.walk, n=model.info.bones!;
  const pose=Array.from({length:n},()=>new Matrix4()), q=new Vector3();
  let longest=0,frame=0;
  if(!count)throw Error('Missing walk on '+model.info.id);
  for(let f=0;f<count;f++) {
    const row=model.poses!.subarray((f+start)*12*n);
    for(let i=0;i<n;i++)readBone(row,i,pose[i]);
    for(const {bind,now,primary,other,weight} of points.values()){
      now.copy(bind).applyMatrix4(pose[primary]);
      if(weight) now.lerp(q.copy(bind).applyMatrix4(pose[other]),weight);
    }
    for(const {a,b,rest} of spans) {
      const stretch=a.distanceTo(b)-rest;
      if(!Number.isFinite(stretch)) throw Error('Invalid cloth edge on '+model.info.id);
      if(stretch>longest){longest=stretch;frame=f;}
    }
  }
  return { longest,frame,count };
}

// The seated mesh is already bent to fit the seat. Compare each
// front edge crossing the joint with its length in the standing mesh.
export function kneeStretch(model:Model, seated:Model) {
  const {position,bone}=model.geometry.attributes;
  const {index,attributes:{position:folded}}=seated.geometry;
  if(!index) throw Error('Missing seated index on '+model.info.id);
  const a=new Vector3(), b=new Vector3();
  const seen=new Set<number>();
  let stretch=0;
  for(let i=0;i<index.count;i+=3) {
    const joint=bone.getX(index.getX(i));
    if(joint!==14 && joint!==15 && joint!==18 && joint!==19) continue;
    for(let j=0;j<3;j++) {
      const p=index.getX(i+j),q=index.getX(i+(j+1)%3);
      const thigh=bone.getX(p);
      if((thigh!==14 && thigh!==18) || bone.getX(q)!==thigh+1)continue;
      if(position.getZ(p)<0 || position.getZ(q)<0)continue;
      const rest=a.fromBufferAttribute(position,p).distanceTo(b.fromBufferAttribute(position,q));
      const bent=a.fromBufferAttribute(folded,p).distanceTo(b.fromBufferAttribute(folded,q));
      seen.add(thigh);
      stretch=Math.max(stretch,bent-rest);
    }
  }
  if(seen.size!==2) throw Error('Missing knee on '+model.info.id);
  return stretch;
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
  const crew=Object.keys(staffOutfits);
  const owners=loadModelsFromDisk([...actors,CHILD,...styles,...crew]);
  const cabin=cabinOf(AIRCRAFT.A320), bays=overheads(cabin,0).bySeat;
  const matrix=new Matrix4(), at=new Matrix4(), root=new Matrix4();
  const metrics={
    openSeam:[0,'Disconnected seams in trousers','Join both thigh panels to the waistband and close both sides of each interior edge.'],
    // Allow up to two 3 mm folds at the centre of a covered fly.
    bulge:[6,'Centre front projection','Recess the fly slightly between the two thigh fronts and remove overlapping hip shells.'],
    // A moving fold should not draw out a single edge by more
    // than a full course at the hip or half a course on the knee.
    stride:[50,'Hip seam stretch while walking','Ease the pull of the swinging leg into the rear seam and split long panels at the top of the thigh.'],
    knee:[25,'Knee stretch while seated','Share the bend over several rows of the thigh and shin.'],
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
  let frames=0;
  const measureTrousers=(model:Model)=>{
    const fit=trouserFit(model);
    observe('openSeam',Math.abs(fit.seams-1)+fit.gaps,model.info.id);
    observe('bulge',1000*fit.projection,model.info.id);
    observe('stride',1000*fit.walk.longest,model.info.id+' · frame '+fit.walk.frame);
    frames+=fit.walk.count;
  };
  const measureFit=(model:Model,child=false)=>{
    measureTrousers(model);
    const seated=cabinPassenger(model,child);
    observe('knee',1000*kneeStretch(model,seated),model.info.id);
    return seated;
  };
  for(const id of crew)measureTrousers(travellerFace(withClaimMotions(owners.get(id)!)));
  measureFit(travellerFace(withClaimMotions(owners.get(CHILD)!,'child')),true);
  const phases=[.072,.099,.12,.144,.17,.192,.83,.866,.88,.899,.92,.94];
  let count=0, carried=0;
  for (const [i,id] of actors.entries()) {
    const model=travellerFace(withClaimMotions(owners.get(id)!,'adult')), rig=new CabinRig(model);
    const pieces=checkStowage(model,measureFit(model));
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
    const tolerance=limit?'≤'+limit+' mm':key==='openSeam'?'One connected waist and no open seams':'No invalid vertices';
    return {check,location,value:+value.toFixed(3),tolerance,
      severity:ok?'pass':'fail',suggestion:ok?'':fix};
  });
  const fail=findings.filter(f=>f.severity==='fail').length;
  return { summary:{pass:findings.length-fail,warn:0,fail,unavailable:0},findings,
    coverage:[actors.length+' adult outfits',carried+' outfits with stowed equipment',count+' poses across both directions and stature limits',
      frames+' walking frames across the passengers and '+crew.length+' staff uniforms',
      (actors.length+1)+' seated passenger fits including a child','Cases in rotation · '+[...styles].join(', ')],
    limits:['Centre projection is relative to the fronts of both thighs in the standing bind pose. Seam edges are checked from the upper thigh to just below the waistband.',
      'Panel extension is measured from the original edge length on the walking hips and the front of each bent knee. It does not test every fold for self-intersections.',
      'Selected A320 door poses. Only checks the nearest surface to each hand. See the motion tests for the rest of the lift.',
      'Distances between joints are in unscaled rig space. Fingertip distances are measured in the cabin. Article offsets use the upright bind pose.'] };
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  const result=critiqueWardrobe();
  console.log(JSON.stringify(result,null,2));
  if (result.summary.fail) process.exitCode=1;
}
