// Read the same two frame rows and rig IDs as the instanced material.
// Shoes and palms have rigid weights. Neither film grading nor the
// ordinary standing skeleton spans this interval between skins.
import { Matrix4, Vector3 } from 'three';
import { pathToFileURL } from 'node:url';
import { CONFIG } from '../../src/sim/config.ts';
import { CabinActors, fromLocker } from '../../src/render/dynamic/cabin-actors.ts';
import { aisleMotion } from '../../src/render/models/aisle-motion.ts';
import { binMotion } from '../../src/render/models/bin-motion.ts';
import { binPhase } from '../../src/render/models/bin-timing.ts';
import { readBone } from '../../src/render/models/cabin-rig.ts';
import { TREAD, guideDepth, type StepPosition } from '../../src/render/models/crew-step.ts';
import { type BodyTrial, bodyRig, bodyTrials, stressTrial } from './body-samples.ts';
import { results, type Finding } from './critic-result.ts';

const hz=60;
const cfg=CONFIG.turnaround.cabin;
type Spot = { at:number; point:Vector3; distance:number };
export interface ContactFrame {
  phase:number;
  tread?:StepPosition;
  sole:Spot[];
  hands:Vector3[];
  shoes:Vector3[];
}

type FrameVisitor = (phase:number, sample:(vertex:number, out:Vector3) => Vector3) => void;
type Study = ReturnType<typeof bodyRig>;
export function transferFrames(trial: BodyTrial, props:Study = bodyRig(trial), visit?:FrameVisitor) {
  const { size, duration, inbound=false }=trial;
  const { rig, model, fitted, roller, seat, bay, frame, fit }=props;
  const { side }=bay.locker, stop=seat.x+cfg.rowOffset;
  const actors=new CabinActors(model,1,2,fitted);
  const bag=new Matrix4(), root=new Matrix4();
  const lid = inbound ? trial.alreadyOpen ? 'none' : 'raise' : 'both';
  const { position,bone,portrait }=model.geometry.attributes;
  const second=fitted.geometry.attributes;
  const points=[];
  for (const i of new Set(model.geometry.index!.array)) {
    const b=bone.getX(i), group = [9,13,16,20].indexOf(b===17 || b===21 ? b-1 : b);
    if (group<0) continue;
    const w=portrait?.getW(i) ?? 0;
    if (w>0 && w<8388608) continue; // Exclude blended sleeve and trouser seams.
    points.push({ i,group,b, folded:second.bone.getX(i), a:new Vector3().fromBufferAttribute(position,i),
      z:new Vector3().fromBufferAttribute(second.position,i) });
  }
  const samples:ContactFrame[]=[];
  for (let j=0; j<hz*duration; j++) {
    const phase=binPhase(duration-j/hz,duration,lid);
    if (phase < .84) break;
    const start=aisleMotion(rig,frame,size,roller,bag.identity(),1,0,fit);
    const m=binMotion(rig,size,roller,bag,bay,stop,inbound,phase,start.retract,false,lid);
    const dx=-side*m.x, dy=side*m.z, face=side*Math.PI/2+m.yaw;
    actors.begin();
    actors.draw(m.pose,dx,dy,0,face,0,size,fromLocker(rig,seat,bay,stop,inbound,phase,m));
    actors.end();
    actors.mesh.getMatrixAt(0,root);
    // Transform into the shelf frame. +Z is towards the compartment.
    root.premultiply(new Matrix4().makeRotationY(-Math.PI/2-side*Math.PI/2));
    const matrices:Matrix4[]=[];
    const rows=actors.model.poses!, bones=rig.bind.length;
    const blend=-actors.look.getW(0);
    for (let i=0; i<bones*(blend?2:1); i++) matrices.push(readBone(rows,i));
    const centre=[new Vector3(),new Vector3(),new Vector3(),new Vector3()], counts=[0,0,0,0];
    const q=new Vector3();
    visit?.(phase,(i,p)=>{
      p.fromBufferAttribute(position,i).applyMatrix4(matrices[bone.getX(i)]);
      if (blend) p.lerp(q.fromBufferAttribute(second.position,i).applyMatrix4(matrices[bones+second.bone.getX(i)]),blend);
      return p.applyMatrix4(root);
    });
    const sole:Spot[]=[];
    for (const { i,group,b,folded,a,z } of points) {
      const point=a.clone().applyMatrix4(matrices[b]);
      if (blend) point.lerp(q.copy(z).applyMatrix4(matrices[bones+folded]),blend);
      point.applyMatrix4(root);
      centre[group].add(point);
      counts[group]++;
      if (group<2) continue;
      let distance=point.y;
      const tread=m.tread;
      if (tread && Math.abs(point.x-tread.x)<=TREAD.width/2 && point.z>=tread.edge && point.z<=tread.edge+TREAD.depth) {
        const y=point.y-TREAD.rise;
        if(y>-.023) distance=Math.min(distance,y);
      }
      sole.push({ at:i,point,distance });
    }
    if (counts.some(n=>n<3)) throw Error('Missing shoe or palm vertices for '+trial.name);
    centre.forEach((p,i)=>p.divideScalar(counts[i]));
    samples.push({ phase,tread:m.tread,sole,shoes:centre.slice(2),hands:centre.slice(0,2) });
  }
  return samples;
}

// Actual tread slab, the inner runners and the outer sliding guides.
// Use signed distance to the nearest face of each unrounded part.
// A boot below an extended tread is not inside its steel surface.
export function stepDepth(p:Vector3, step:StepPosition) {
  const x=Math.abs(p.x-step.x), z=p.z-step.edge, y=TREAD.rise-p.y;
  const w=Math.abs(x-TREAD.runner), edge=p.z-guideDepth(step);
  const slab=Math.min(TREAD.width/2-x,TREAD.depth-z,z,y,.023-y);
  const runner=Math.min(.007-w,.008+TREAD.rail-z,z-.008,y-.0205,.0315-y);
  const guide=Math.min(.011-w,.038-edge,edge+.174,y-.024,.042-y);
  return Math.max(0,slab,runner,guide);
}

interface Peak { value:number; location:string }
interface TransferStudy { trial:BodyTrial; frames:ContactFrame[] }

export function critiqueTransfers(studies: Iterable<TransferStudy>) {
  const findings:Finding[]=[];
  const slide:Peak[]=[], above:Peak[]=[], inside:Peak[]=[], speed:Peak[]=[], smooth:Peak[]=[];
  let count=0, turns=0, bad='';
  for (const { trial,frames } of studies) {
    turns++;
    const where=trial.name+' · '+trial.seat;
    if (frames.length<5 || frames[0].phase!==1 || frames.at(-1)!.phase>.92) { bad ||= where; continue; }
    for (const [i,f] of frames.entries()) {
      const prev=frames[i-1], earlier=frames[i-2];
      const stamp=(trial.inbound ? i/hz : trial.duration-i/hz).toFixed(3);
      const location=where+' · '+stamp+' s';
      count++;
      if (!f.sole.length || ![...f.shoes,...f.hands].every(p=>Number.isFinite(p.x+p.y+p.z)) ||
        f.shoes.length!==2 || f.hands.length!==2 || !Number.isFinite(f.phase) || prev && (f.phase>=prev.phase || f.sole.length!==prev.sole.length)) {
        bad ||= location;
        continue;
      }
      let support=Infinity, depth=0;
      for (const [j,v] of f.sole.entries()) {
        const { x,y,z }=v.point;
        if (!Number.isFinite(x+y+z+v.distance)) bad ||= location;
        support=Math.min(support,Math.abs(v.distance));
        depth=Math.max(depth,-y,f.tread ? stepDepth(v.point,f.tread) : 0);
        const p=prev?.sole[j];
        if (!p) continue;
        if (p.at!==v.at) { bad ||= location; continue; }
        if (Math.max(Math.abs(v.distance),Math.abs(p.distance))<=.001) {
          slide.push({ value:1000*Math.hypot(v.point.x-p.point.x,v.point.z-p.point.z), location });
        }
      }
      above.push({ value:support*1000,location });
      inside.push({ value:depth*1000,location });
      if (!prev || f.shoes.length!==prev.shoes.length || f.hands.length!==prev.hands.length ||
        earlier && (earlier.shoes.length!==prev.shoes.length || earlier.hands.length!==prev.hands.length)) continue;
      for (const key of ['shoes','hands'] as const) for (const [j,p] of f[key].entries()) {
        const at=prev[key][j], site=location+' · '+key;
        speed.push({ value:hz*p.distanceTo(at),location:site });
        if (earlier) {
          const mid=earlier[key][j].clone().lerp(p,.5);
          smooth.push({ value:1000*mid.distanceTo(at),location:site });
        }
      }
    }
  }
  function measure(check:string, samples:Peak[], warning:number, maximum:number, tolerance:string, suggestion:string) {
    if (bad || !samples.length || samples.some(p=>!Number.isFinite(p.value))) {
      findings.push({check,location:bad || 'Cabin',severity:'unavailable',value:'Missing or inconsistent transfer',tolerance,suggestion});
      return;
    }
    const peak=samples.reduce((p,q)=>p.value>q.value?p:q);
    const severity=peak.value>maximum?'fail':peak.value>warning?'warn':'pass';
    findings.push({check,location:peak.location,severity,value:Math.round(peak.value*100)/100,tolerance,suggestion});
  }
  measure('Planted shoe movement',slide,3,5,'At most 5 mm per frame while a vertex stays within 1 mm of its support',
    'Compare the planted ankle in both poses throughout the turn.');
  measure('Sole contact',above,1,2,'One shoe within 2 mm of the floor or tread','Check the duration of single and double support.');
  measure('Floor and step penetration',inside,1,2,'No sole more than 2 mm inside','Look at the foot as the tread extends and retracts.');
  measure('Hand and shoe speed',speed,4.5,6,'Review peak centroid speeds above 4.5 m/s','Check turn duration and ankle steering.');
  measure('Hand and shoe smoothness',smooth,12,20,'Review midpoint errors above 12 mm at 60 Hz','Check discontinuities in the rig and its blend.');
  return results(findings,[turns+' row transfers',count+' samples at 60 Hz'],[
    'Through the last 16% of the lift path or the corresponding start of retrieval. Times follow each traveller in seconds.',
    'Reconstructs rigid positions from the float32 instance and pose arrays. Excludes weighted garment seams.',
    'Movement budgets are editorial. Sole checks use the carpet, tread, runners and guides at 60 Hz. No shoe force is estimated.',
  ]);
}

export function transferTrials() {
  const trials:BodyTrial[]=[];
  for (const example of [bodyTrials[0],bodyTrials[2],stressTrial(7),stressTrial(86271)]) {
    for (const seat of ['26A','26C','26D','26F']) {
      const item={ ...example,seat,step:0,offset:0 };
      const piece=(label:string)=>example.actor+' · '+label;
      trials.push({ ...item,name:piece('first bag'),duration:cfg.retrieve[0],inbound:true },
        { ...item,name:piece('next bag'),duration:cfg.retrieve[0],inbound:true,alreadyOpen:true },
        { ...item,name:piece('stow'),duration:cfg.quickStow[0],inbound:false });
    }
  }
  return trials;
}

export function critiqueRowTurns(trials=transferTrials()) {
  // Allow all sampled vertices of a trial to be collected before the next one.
  function* read() {
    for (const trial of trials) yield { trial,frames:transferFrames(trial) };
  }
  return critiqueTransfers(read());
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const result=critiqueRowTurns();
  console.log(JSON.stringify(result,null,2));
  if (result.summary.fail || result.summary.unavailable) process.exitCode=1;
}
