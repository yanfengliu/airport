// Check the actual actor pose rows and instance transforms across a
// family handover. Use the same service clock, include sub-tick lifts,
// and stop crediting the owner as soon as the desk takes the case.
import { Triangle, DirectionalLight, Matrix4, PerspectiveCamera, Vector3, type InstancedMesh } from 'three';
import { CONFIG } from '../../src/sim/config.ts';
import { acceptedAge, loadAt, loadingAge, sinceSetDown } from '../../src/sim/terminal/checkin-load.ts';
import { People, ROLE, ACT } from '../../src/sim/terminal/people.ts';
import { FLOOR } from '../../src/sim/terminal/plan.ts';
import { ServiceQueue } from '../../src/sim/terminal/queue.ts';
import { CHECKIN_DESK, CheckinBelt } from '../../src/render/dynamic/checkin-case.ts';
import { WalkingCrowd } from '../../src/render/dynamic/gait-crowd.ts';
import { PeopleLayer, CHILD, TRAVELLERS } from '../../src/render/dynamic/people-layer.ts';
import { readBone } from '../../src/render/models/cabin-rig.ts';
import { claimPalm } from '../../src/render/models/claim-motion.ts';
import { checkedGeometry, checkedStyle, CHECKED_STYLES, travelModel, pulledGrip } from '../../src/render/models/luggage.ts';
import type { Models } from '../../src/render/models/library.ts';
import { loadModelsFromDisk } from '../../test/helpers/models.ts';
import { Surface,crosses } from './walker-surface.ts';
import { results, type Finding } from './critic-result.ts';

// Shortest distance from a palm centre to the triangles submitted by
// the telescoping-handle shader. The moving grip is part of the mesh.
function nearest(mesh:InstancedMesh,closed:number,hand:Vector3) {
  const {index,attributes:{position,handleSlide}}=mesh.geometry;
  const tri=new Triangle(), v=new Vector3(), close=new Vector3();
  const vertex=(i:number,p:Vector3)=>p.fromBufferAttribute(position,i)
    .addScaledVector(v.fromBufferAttribute(handleSlide,i),closed);
  let d=Infinity;
  for(let i=0;i<index!.count;i+=3) {
    vertex(index!.getX(i),tri.a);
    vertex(index!.getX(i+1),tri.b);
    vertex(index!.getX(i+2),tri.c);
    d=Math.min(d,tri.closestPointToPoint(hand,close).distanceToSquared(hand));
  }
  return Math.sqrt(d);
}

const family = [3083,3084,3085];

export function observeService(models:Models, ids:number[], hz:number, close:boolean) {
  const load=loadAt(0,0,0,0,0,ids,-6.5,22.7685+Math.max(0,ids.length-3)*6.5,4);
  const q=new ServiceQueue({x:-6,y:0,length:8,width:5,heading:0},[]);
  const line=new People(8,[],()=>0), layer=new PeopleLayer(16,models);
  const id=line.add(ROLE.passenger,FLOOR.arrivals,0,0,1.28,0,0,4,2905);
  line.act[id]=ACT.served;
  line.queue[id]=line.addQueue(q);
  line.arrivalLook[id]=204832773;
  line.departureCases.set(id,ids);
  line.facing[id]=0;
  line.luggage[id]=ids.length;
  layer.counters={counterParty:()=>undefined,checkinLoad:()=>load};
  const stage={camera:new PerspectiveCamera(),sun:new DirectionalLight()};
  const belt=new CheckinBelt(models.get(CHECKIN_DESK)!.geometry);
  const previous=new Map<string,Vector3>();
  const matrix=new Matrix4();
  const actors:Surface[]=[], cases=new Map<number,Surface>(), moved:Surface[]=[];
  const boxHits=new Map<string,{at:number,last:number,count:number}>();
  function fault(name:string,time:number) {
    const r=boxHits.get(name)??{at:time,last:time,count:0};
    r.last=time; r.count++;
    boxHits.set(name,r);
  }
  const hands=Array.from({length:8},()=>new Vector3());
  const tag=CONFIG.baggageLogistics.deskTagSeconds;
  const registered=ids.map((key,i)=>({id:key,place:0,server:0,index:i,count:ids.length,at:load.release+i*tag}));
  let missing=0, duplicates=0, exchanges=0, placed=0, styleErrors=0, frames=0;
  let centreSpeed=0, wristSpeed=0, stepSpeed=0, gap=0, grip=0;
  let instant='', fastest='';
  const speed=(which:string, point:Vector3) => {
    const last=previous.get(which);
    if(!last){ previous.set(which,point.clone());return 0; }
    const delta=last.distanceTo(point);
    last.copy(point);
    return delta*hz;
  };
  const centre=new Vector3(), palm=new Vector3(), bar=new Vector3(), inverse=new Matrix4();
  const bases=ids.map(key=>travelModel(models,checkedStyle(key),key,true)!);
  const roots=Array.from({length:4},()=>new Vector3());
  let apart=Infinity, supported=0, contact='',handoverGap=0, separation=Infinity, recognition=1;
  const look=new Vector3(), toward=new Vector3(), visor=new Matrix4();
  const firstContact=new Set<number>(),collapsed=new Set<number>();
  let sampled=0;
  for(let frame=0; frame<=Math.floor(hz*(load.release+5.8)); frame++) {
    const time=frame/hz;
    const test=frame%Math.ceil(hz/6)===0;
    moved.length=0;
    const serving=time<load.release-CONFIG.dt;
    if (serving) {
      if(test)sampled++;
      // In the second run, cross the ordinary detail boundary
      // several times, including while the hands exchange the load.
      const distance=close ? 4 : 28+22*Math.sin(time*1.08);
      stage.camera.position.set(0,2,distance);
      layer.update(line,1,distance,0,0,time,undefined,undefined,undefined,stage);
      const rows=new Map<WalkingCrowd,number>();
      for (let actor=0;actor<4;actor++) {
        const detail=layer['crowdOf'](line,id,actor,false,true);
        const crowd=detail?.mesh.count ? detail : layer['crowdOf'](line,id,actor,false,false);
        if(!(crowd instanceof WalkingCrowd) || !crowd.liveRows)throw Error('No live walker at '+time);
        const row=rows.get(crowd)??0;
        if(crowd.mesh.count<=row)throw Error('Missing actor '+actor+' at '+time);
        rows.set(crowd,row+1);
        crowd.mesh.getMatrixAt(row,matrix);
        roots[actor].setFromMatrixPosition(matrix);
        if(actor===1) {
          const m=crowd.liveRows;
          readBone(m.poses!,row*m.info.bones!+5,visor);
          look.set(0,0,1).transformDirection(visor).transformDirection(matrix);
        }
        if(test) {
          const live=crowd.liveRows;
          const body=actors[actor]??=new Surface(live.geometry);
          body.pose(live,row,matrix,crowd.look.getZ(row),crowd.look.getW(row));
          for(let other=0;other<actor;other++)if(crosses(body,actors[other]))fault('walk '+actor+'/'+other,time);
        }
        stepSpeed=Math.max(stepSpeed,speed('body'+actor,roots[actor]));
        for(let other=0;other<actor;other++) apart=Math.min(apart,roots[actor].distanceTo(roots[other]));
        for(const side of [0,1]) {
          const k=2*actor+side;
          claimPalm(crowd.liveRows,row,side,hands[k]).applyMatrix4(matrix);
          const high=speed('palm'+k,hands[k]);
          if(high>wristSpeed){wristSpeed=high;instant=actor+'/'+side+' at '+time.toFixed(3)+' s';}
        }
      }
    }
    for(const [i,key] of ids.entries()) {
      let count=0;
      const base=bases[i], shape=checkedGeometry(models,key)!;
      const elapsed=sinceSetDown(load,i,time);
      if(serving)for(const mesh of layer['bags'].group.children as InstancedMesh[]){
        for(let j=0;j<mesh.count;j++){
          if(mesh.userData.caseIds[j]!==key)continue;
          count++;
          if(mesh.userData.modelId!==checkedStyle(key))styleErrors++;
          mesh.getMatrixAt(j,matrix);
          const folded=mesh.geometry.attributes.retract.getX(j);
          if(elapsed>-1 && base.info.pull && folded===1)collapsed.add(key);
          if(test) {
            let shape=cases.get(key);
            if(!shape)cases.set(key,shape=new Surface(mesh.geometry));
            shape.place(matrix,folded);
            for(const [other,person] of actors.entries()) if(crosses(person,shape,'palms'))fault('body '+other+'/'+i,time);
            for(const other of moved)if(crosses(shape,other))fault('two bags '+i,time);
            moved.push(shape);
          }
          const child=i>=2+Number(load.paired);
          const parked=load.paired && i===1;
          const owner=i===0 || parked ? 0 : 1;
          if(elapsed>(child?-2.32:parked?-2.8:-3.4) && elapsed<=-1.51) {
            bar.copy(pulledGrip(base,palm)).lerp(centre.fromArray(base.info.grip!),folded).applyMatrix4(matrix);
            grip=Math.max(grip,bar.distanceTo(hands[2*owner+1]));
          }
          // Find the frame(s) of shared weight independently in the
          // two hands. One steadies the bar while the other takes it.
          if(child && Math.abs(elapsed+2.88)<.035) {
            const giver=i-Number(load.paired), giverPalm=hands[giver*2+1], receiverPalm=hands[3];
            inverse.copy(matrix).invert();
            for(const at of [giverPalm,receiverPalm]) {
              handoverGap=Math.max(handoverGap,nearest(mesh,folded,palm.copy(at).applyMatrix4(inverse)));
            }
            separation=Math.min(separation,giverPalm.distanceTo(receiverPalm));
            toward.subVectors(roots[giver],roots[1]).normalize();
            recognition=Math.min(recognition,look.clone().setY(0).normalize().dot(toward));
            exchanges++;
          }
          if (elapsed>=-1.89 && elapsed<0) {
            const member=owner;
            inverse.copy(matrix).invert();
            const dist=(s:number)=>nearest(mesh,folded,palm.copy(hands[member*2+s]).applyMatrix4(inverse));
            const r=dist(1), d=r<.032?r:Math.min(r,dist(0));
            if(d>gap){gap=d;contact=key+' at '+time.toFixed(3)+' s';}
            supported++;
          }
          base.geometry.boundingBox!.getCenter(centre).applyMatrix4(matrix);
        }
      }
      const age=serving?loadingAge(load,i,time):acceptedAge(registered[i],time);
      if(age>=0) {
        count++;
        belt.caseMatrix(matrix,shape,age,0,0,line.h[id],0);
        shape.boundingBox!.getCenter(centre).applyMatrix4(matrix);
        if(!firstContact.has(key)){
          firstContact.add(key);
          if(elapsed>=0 && elapsed<1/hz+1e-8)placed++;
        }
      }
      if(!count)missing++;
      if(count>1) duplicates++;
      if(count) {
        const v=speed('case'+key,centre);
        if(v>centreSpeed){centreSpeed=v;fastest=key+' at '+time.toFixed(3)+' s';}
      }
    }
    frames++;
  }
  return {missing,duplicates,exchanges,placed,styleErrors,frames,centreSpeed,fastest,wristSpeed,instant,stepSpeed,
    gap,contact,grip,handoverGap,separation,recognition,apart,supported,sampled,boxHits,
    openHandles:bases.filter((model,i)=>model.info.pull && !collapsed.has(ids[i])).length};
}

type Sample=ReturnType<typeof observeService>;

export function assessService(sample:Sample,ids:number[],label:string) {
  const findings:Finding[]=[];
  const measure=(check:string,value:string|number,pass:boolean,tolerance:string,suggestion:string,at='')=>{
    findings.push({check,value,severity:pass?'pass':'fail',location:[label,at].filter(Boolean).join(' · '),tolerance,suggestion});
  };
  const s=sample;
  const mm=(x:number)=>Math.round(1000*x);
  const contact=[...s.boxHits.entries()];
  measure('Receipt ownership',s.missing+' missing, '+s.duplicates+' duplicates, '+s.styleErrors+' substitutions',
    !s.missing&&!s.duplicates&&!s.styleErrors&&s.frames>0,'Every case appears once per frame in its own style',
    'Compare the hand, scale and tag submissions immediately before and after transfer.');
  measure('Weighed cases',s.placed+' of '+ids.length,s.placed===ids.length&&s.openHandles===0,
    'Each receipt touches down once with the handle retracted','Check the counter clock and the moving rails in the luggage shader.');
  measure('Family spacing',mm(s.apart),s.apart>=.46,'At least 460 mm between body origins',
    'Check for someone returning to the line through a companion.');
  measure('Cases and bodies',contact.map(([part,v])=>part+' at '+v.at.toFixed(2)+' s').join(', ')||'Clear',
    contact.length===0&&s.sampled>0,'No triangle crossings between people, between carried cases, or between cases and bodies outside the hands',
    'Inspect the whole approach, including trailing cases and the previous traveller stepping away.');
  measure('Handover',mm(s.handoverGap)+' mm to metal, '+mm(s.separation)+' mm between palms',
    s.exchanges>0 && s.handoverGap<=.025 && s.separation>=.07 && s.separation<.15,
    'Both hands within 25 mm of the handle, palm centres 70–150 mm apart',
    'Find the actual bar and the rods on this bag and check each side of the shared grip.');
  measure('Look towards the child',Math.round(Math.acos(Math.min(1,s.recognition))*180/Math.PI),
    s.exchanges>0&&s.recognition>=Math.cos(Math.PI/4),'Turn the head to within 45° of the giver',
    'Turn the shoulders and head before taking the handle.');
  measure('Grip travel',mm(s.grip),s.grip<=.023,'Right palm follows the retracting bar to within 23 mm',
    'Inspect the closed grip in the fitted geometry and compare it with the actual hand bone.');
  measure('Weight in the hands',mm(s.gap),s.supported>0 && s.gap<=.038,
    'At least one palm centre within 38 mm of a moving surface throughout the lift',
    'Bring in the supporting hand before releasing the carrying strap.',s.contact);
  measure('Case motion',s.centreSpeed.toFixed(2)+' m/s',s.centreSpeed<3.1,'Case centre below 3.1 m/s',
    'Check the interpolation from handle to scale, including the frame on which draw ownership changes.',s.fastest);
  measure('Arm motion',s.wristSpeed.toFixed(2)+' m/s',s.wristSpeed<4.2,'Both palm speeds below 4.2 m/s',
    'Compare the last frame of the walk with the first live arm solution.',s.instant);
  measure('Footwork',s.stepSpeed.toFixed(2)+' m/s',s.stepSpeed<1.75,'Body below 1.75 m/s inside the bay',
    'Lengthen the lateral approach and clear the returning path.');
  return findings;
}

export function critiqueInduction() {
  const models=loadModelsFromDisk([...TRAVELLERS.map(t=>t[0]),CHILD,CHECKIN_DESK,...CHECKED_STYLES]);
  const findings:Finding[]=[];
  let frames=0,sampled=0,supported=0;
  const runs:[number[],number,boolean][]=[
    [family,30,true],[family,60,false],[[6,1,3],30,true],[[16,17,6],30,true],
    [[1980,1981,1982,1983,1984],30,true],[[2,3,16,17,1],30,true],
  ];
  for(const [ids,hz,close] of runs) {
    const sample=observeService(models,ids,hz,close);
    findings.push(...assessService(sample,ids,(close?'Close':'Zoom')+' · '+hz+' Hz · '+ids.join(', ')));
    frames+=sample.frames;
    sampled+=sample.sampled;
    supported+=sample.supported;
  }
  return results(findings,[frames+' counter frames, '+sampled+' triangle checks, '+supported+' samples in the air',
    'Six production cases, child transfers and two five-case parties, including a case without wheels'],
    ['Single counter reconstruction of the G recheck service with substituted cases. Bodies and bags are checked at 6 Hz.',
     'Contact is measured from palm centres to real mesh triangles. Speed limits are review thresholds, not injury limits.']);
}
