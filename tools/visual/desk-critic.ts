// Measure the operator against the key faces in the production geometry.
// The body can be tall or short. The desk cannot move to accommodate it.
import { Box3, Matrix4, Vector3, type BufferGeometry } from 'three';
import { GroundMotion, GroundTracks } from '../../src/render/dynamic/gait-motion.ts';
import { CabinRig, readBone } from '../../src/render/models/cabin-rig.ts';
import { withClaimMotions } from '../../src/render/models/claim-motion.ts';
import { DeskMotion, deskWork, type DeskVisit } from '../../src/render/models/desk-motion.ts';
import type { Model } from '../../src/render/models/library.ts';
import { travellerFace } from '../../src/render/models/traveller-face.ts';
import { checkinGeometry } from '../../src/render/static/checkin-desk.ts';
import { loadModelsFromDisk } from '../../test/helpers/models.ts';
import { results, type Finding } from './critic-result.ts';

const operators = ['gate-check-in-agent','check-in-agent-229fce'];
const workstation = 'check-in-desk-run-b96c12';
const service = { serving:132, arrived:true, arrivedAt:.5, until:13.5 };
const mm = (m: number) => Math.round(m*1e5)/100;

function keys(mesh: BufferGeometry) {
  const { position,uv } = mesh.attributes;
  const buttons: Box3[] = [];
  const p = new Vector3();
  for (let i=0; i<uv.count; i++) {
    const index = uv.getY(i);
    if (index>0) (buttons[index] ??= new Box3()).expandByPoint(p.fromBufferAttribute(position,i));
  }
  return buttons;
}

export function sampleDesk(model: Model, mesh: BufferGeometry, size: number, visit: DeskVisit = service, hz = 60) {
  const caps = keys(mesh), data = model.geometry, { position,bone } = data.attributes;
  const motion = new DeskMotion(model), rig = new CabinRig(model);
  const tracks = new GroundTracks(), ground = new GroundMotion(model,tracks);
  const links = rig.bind.map(()=>new Matrix4()), previous = [new Vector3(), new Vector3()];
  const a = new Vector3(), b = new Vector3(), u = new Vector3();
  const visible = [...new Set(data.index!.array)].filter(i => [7,8,9,11,12,13].includes(bone.getX(i)));
  let kneeMin=Infinity, kneeMax=0;
  let stretch=0, step=0, worst=0, buried=0, clearance=Infinity, errors=0, count=0;
  const pressed = [0,0], seen = new Set<number>();
  const vertex = (i:number,out:Vector3) => out.copy(rig.bind[i]).applyMatrix4(links[i]);
  for (let k=0; k<=14*hz; k++) {
    const time=k/hz;
    tracks.begin();
    const idle = ground.sample({ key:1193, time, size, x:0, y:0, face:0, clip:'idle', phase:.42+time/4.73,
      speed:0, stride:1, walking:false, running:false });
    const row = motion.fit(idle,size,time,visit);
    tracks.end();
    links.forEach((m,i)=>readBone(row,i,m));
    for (const root of [14,18]) {
      // A clerk can soften the knees while reaching. Holding a low
      // squat across a transaction reads as walking in place.
      vertex(root,a).sub(vertex(root+1,b));
      const flex = 180/Math.PI * a.angleTo(b.sub(vertex(root+2,u)));
      kneeMin = Math.min(kneeMin,flex);
      kneeMax = Math.max(kneeMax,flex);
    }
    const work=deskWork(visit,time), strokes = [work.left,work.right];
    const closest = [Infinity,Infinity];
    let left = Infinity, right = -Infinity;
    for (const j of [0,1]) {
      const wrist=9+4*j;
      for (let i=wrist-2; i<wrist; i++) {
        const length = vertex(i,a).distanceTo(vertex(i+1,b));
        stretch=Math.max(stretch,Math.abs(length-rig.bind[i].distanceTo(rig.bind[i+1]))*size);
      }
      vertex(wrist,u).multiplyScalar(size);
      if (k) step=Math.max(step,u.distanceTo(previous[j]));
      previous[j].copy(u);
    }
    for (const i of visible) {
      const joint=bone.getX(i);
      u.fromBufferAttribute(position,i).applyMatrix4(links[joint]).multiplyScalar(size);
      // Operator position is independently surveyed by the counter critic.
      const x=u.x-.5, y=u.y, z=u.z-.3;
      if (joint===9) left=Math.min(left,x);
      if (joint===13) right=Math.max(right,x);
      if (z<.015 || z>.205 || x<-.80 || x>-.24) continue;
      const shelf = Math.max(Math.abs(x+.523)-.255,Math.abs(z-.113)-.0795,.933-y,y-.951);
      const housing = Math.max(Math.abs(x+.555)-.1605,Math.abs(z-.104)-.0685,.951-y,y-.969);
      const mouse = Math.max(Math.abs(x+.325)-.029,Math.abs(z-.104)-.0465,.951-y,y-.988);
      buried=Math.max(buried,-shelf,-housing,-mouse);
      const col=Math.floor((x+.555)/.019+8), line=Math.floor((z-.104)/.021+3);
      const n=line*16+col+1, cap=caps[n];
      if (!cap || x<cap.min.x || x>cap.max.x || z<cap.min.z || z>cap.max.z) continue;
      const stroke=strokes[0].key===n ? 0 : strokes[1].key===n ? 1 : -1;
      const drop=stroke<0?0:strokes[stroke].travel;
      const height=y-(cap.max.y-drop);
      buried=Math.max(buried,Math.min(-height,y-cap.min.y+drop));
      if (stroke>=0 && joint===9+4*stroke) closest[stroke]=Math.min(closest[stroke],Math.abs(height));
    }
    clearance=Math.min(clearance,left-right);
    strokes.forEach(({ key,travel },j)=>{
      if (travel<=.001) return;
      pressed[j]++; seen.add(key);
      if (!Number.isFinite(closest[j])) errors++;
      else worst=Math.max(worst,closest[j]);
    });
    count++;
  }
  return { count, kneeMin, kneeMax, caps:caps.filter(Boolean).length, pressed, keys:seen.size, errors, worst, buried, clearance, stretch, step };
}

export function judgeDesk(location:string, sample:ReturnType<typeof sampleDesk>) {
  const { caps, pressed, keys, errors, worst, buried, clearance, stretch, step }=sample;
  const findings: Finding[]=[];
  function grade(check:string, value:number[], pass:boolean, tolerance:string, suggestion:string) {
    findings.push({ check,location,value,severity:pass?'pass':'fail',tolerance,suggestion });
  }
  grade('Finger to moving key', [caps,...pressed,keys,errors,mm(worst)],
    caps===96 && pressed.every(n=>n>30) && keys>=6 && !errors && worst<.0005,
    '96 caps, >30 samples per hand and ≥6 keys. No missed contacts, peak gap below 0.5 mm.',
    'Fit the actual fingertip contact patch and time it against the service interval.');
  grade('Tray and hand clearance (mm)',[mm(buried),mm(clearance)],buried<.0005 && clearance>.01,
    'Peak penetration below 0.5 mm, hands separated by at least 10 mm.',
    'Check the lowered key and nearby raised caps, forearm and sleeve.');
  grade('Reach and motion (mm)',[mm(stretch),mm(step)],stretch<.0005 && step<.012,
    'Bone length error below 0.5 mm and wrist travel below 12 mm per 60 Hz frame.',
    'Verify the height, arm bend and release of the final stroke.');
  grade('Standing knee bend (degrees)',[sample.kneeMin,sample.kneeMax].map(a=>Number(a.toFixed(2))),
    sample.kneeMin>3 && sample.kneeMax<20,
    'Between 3 and 20 degrees in this planted idle pose.',
    'Check the hip height against the reach of the supporting leg before changing limb lengths.');
  return findings;
}

export function critiqueDeskWork() {
  const models=loadModelsFromDisk([workstation,...operators]);
  const mesh=checkinGeometry(models.get(workstation)!.geometry,false);
  const findings:Finding[]=[];
  let frames=0;
  for (const id of operators) {
    const base=withClaimMotions(models.get(id)!);
    for (const actor of [base,travellerFace(base)]) for (const scale of [.94,1,1.06]) {
      const sample=sampleDesk(actor,mesh,scale);
      frames+=sample.count;
      findings.push(...judgeDesk(id+' · '+(actor===base?'regular':'close')+' · '+scale,sample));
    }
  }
  return results(findings,[frames.toLocaleString('en-US')+' poses · 60 Hz · two uniforms · two meshes · three heights'],[
    'Controlled 13-second service with a half second of rest at each end. CPU skin positions against physical key bounds and the outer shelf, housing and mouse.',
    'Does not test handover between shifts, speech or contacts between sampled frames.',
  ]);
}
