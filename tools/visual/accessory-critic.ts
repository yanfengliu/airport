// Compare the same article throughout the turn. The row and aisle
// meshes share vertex IDs. A similar silhouette in two end frames
// does not rule out a vanishing bag or a one-frame pose switch.
import { Vector3 } from 'three';
import { CONFIG } from '../../src/sim/config.ts';
import { bodyRig, bodyTrials, type BodyTrial } from './body-samples.ts';
import { transferFrames } from './transfer-critic.ts';
import { results, type Finding } from './critic-result.ts';

const checkList = [
  ['family-parent-traveller','cushion','wallet'],
  ['senior-traveller','cushion'],
  ['photographer-traveller','camera'],
  ['vacation-tourist','camera'],
];

export type ArticleFrame = { phase:number; mean:Vector3; radius:number; missing:number };
type Study = { where:string; series:ArticleFrame[] };

export function articles(trial:BodyTrial, kinds:string[]) {
  const rig = bodyRig(trial), {model,fitted} = rig;
  const visible = [model,fitted].map(m=>new Set(m.geometry.index!.array));
  const items=kinds.map(kind=>{
    const ids=model.carry?.worn?.find(a=>a.kind===kind);
    const missing=visible.map(set=>{
      if (!ids || ids.count<32) return 1;
      let gaps=0;
      for(let i=ids.first;i<ids.first+ids.count;i++) if(!set.has(i)) gaps++;
      return gaps;
    });
    const series:ArticleFrame[]=[];
    return { where: trial.name + ' · ' + kind,series,ids,missing };
  });
  const v=new Vector3();
  transferFrames(trial,rig,(phase,read)=>{
    for (const {ids,missing,series} of items) {
      if(!ids) continue;
      const mean=new Vector3();
      let sum=0;
      for(let i=ids.first;i<ids.first+ids.count;i++){
        read(i,v);
        mean.add(v);
        sum+=v.lengthSq();
      }
      mean.divideScalar(ids.count);
      const variance=Math.max(0,sum/ids.count-mean.lengthSq());
      series.push({phase,mean,radius:Math.sqrt(variance),missing:phase===1 ? missing[1] : missing[0]});
    }
  });
  return items;
}

export function screenWorn(studies:Study[]) {
  const findings:Finding[]=[];
  const missing = studies.find(s=>s.series.length<10 || s.series[0].phase!==1 || s.series.at(-1)!.phase>.92 ||
    s.series.some(f=>!Number.isFinite(f.phase+f.mean.x+f.mean.y+f.mean.z+f.radius+f.missing)));
  const invalid = !studies.length || missing;
  let count=0;
  function bound(check:string, measure:(p:ArticleFrame,a?:ArticleFrame,b?:ArticleFrame)=>number, limit:number,
    unit:string,suggestion:string) {
    let maximum=-Infinity, where='Wardrobe';
    for (const {where:owner,series} of studies) {
      for (const [i,frame] of series.entries()) {
        const raw=measure(frame,series[i-1],series[i-2]);
        if (raw>maximum) {
          maximum=raw;
          where=owner + ' · phase ' + frame.phase.toFixed(3);
        }
      }
    }
    const absent=invalid || !Number.isFinite(maximum);
    findings.push({ check,location:absent ? (missing?.where ?? where) : where,
      value:absent ? 'Missing frames' : +maximum.toFixed(2),
      severity:absent?'unavailable':maximum>limit?'fail':'pass',
      tolerance:'≤'+limit+' '+unit, suggestion });
  }
  let crush=0,location='';
  for(const {where,series} of studies) {
    count+=series.length;
    const reference=Math.max(...series.map(f=>f.radius));
    const drop=reference ? 100*(1-Math.min(...series.map(f=>f.radius))/reference) : 100;
    if (drop>crush || !location) {crush=drop;location=where}
  }
  findings.push({check:'Size through the turn',location:location || 'Wardrobe',value:+crush.toFixed(2),
    tolerance:'At most 25% reduction of RMS radius',severity:invalid?'unavailable':crush>25?'fail':'pass',
    suggestion:'Check whether a fitting was collapsed inside the torso or its two poses disagree.'});
  bound('Visible vertex inventory',f=>f.missing,0,'missing vertices','Check both mesh index buffers for the same garment.');
  bound('Travel in one frame',(p,a)=>a?p.mean.distanceTo(a.mean)*1000:0,55,'mm at 60 Hz','Inspect the change of rig at the aisle edge.');
  bound('Travel relative to the other frames',(p,a,b)=>a && b?a.mean.distanceTo(b.mean.clone().lerp(p.mean,.5))*1000:0,
    12,'mm midpoint offset at 60 Hz','Check wrist, neck and shoulder anchors through the bend.');
  return results(findings,[studies.length+' articles over their complete transfer',count+' frames at 60 Hz'],[
    'Samples worn items from the actual row and aisle poses. Vertex coverage tests inclusion in the draw, not visibility behind people.',
    'The size estimate is the RMS vertex radius about the mean, independent of rotation. No cloth pressure is computed.',
  ]);
}

export function critiqueAccessories() {
  const cfg=CONFIG.turnaround.cabin;
  const studies:Study[]=[];
  for (const [actor,...kinds] of checkList) for(const [j,seat] of ['26A','26F'].entries()) {
    for (const intent of ['first','shared','stow']) {
      const inbound=intent!=='stow';
      studies.push(...articles({ ...bodyTrials[0],actor,seat,size:j ? 1.059 : .94,inbound,alreadyOpen:intent==='shared',
        duration:inbound?cfg.retrieve[0]:cfg.quickStow[0],step:0,offset:0,name:[actor,seat,intent].join(' ') },kinds));
    }
  }
  return screenWorn(studies);
}
