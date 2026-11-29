import { Matrix4, Quaternion, Vector3 } from 'three';
import source from './claim-motion-v1.json' with { type: 'json' };
import type { Model } from './library.ts';

export function claimRig(model: Model, rigId = model.info.id): readonly number[] | undefined {
  return model.info.claimRest ?? source.rigs[(source.actors as Record<string, number>)[rigId]];
}

const result = new WeakMap<Model, Model>();
/** Append registered CC0 pickup and carrying frames to a private pose atlas.
 * Each character keeps its original bind skeleton, limb lengths and native clips. */
export function withClaimMotions(model: Model): Model {
  const cached = result.get(model);
  if (cached) return cached;
  const rest = claimRig(model), existing = model.poses;
  if (!rest || !existing || model.info.bones !== source.joints.length) return model;
  const bones = source.joints.length, stride = bones*12;
  const restWorld: Vector3[] = [];
  for (let b=0; b<bones; b++) {
    const v = new Vector3().fromArray(rest,b*3), p=source.parents[b];
    restWorld.push(p<0 ? v : v.add(restWorld[p]));
  }
  const count = (source.clips.pickup.hips.length + source.clips.carry.hips.length)/3;
  const atlas = new Float32Array(existing.length + (count+source.clips.pickup.hips.length/3+20)*stride);
  atlas.set(existing);
  const poses = { ...model.info.poses }, rot = new Quaternion(), offset = new Vector3(), unit = new Vector3(1,1,1);
  const world = source.joints.map(() => new Matrix4()), inverse = restWorld.map(v => new Matrix4().makeTranslation(-v.x,-v.y,-v.z));
  const bone = new Matrix4(), position = model.geometry.getAttribute('position'), joints = model.geometry.getAttribute('bone');
  let start = existing.length / stride;
  for (const [name,clip] of Object.entries(source.clips)) {
    const frames = clip.hips.length / 3;
    poses[name] = [start,frames];
    for (let f=0; f<frames; f++) {
      const dst = (start+f)*stride;
      for (let b=0; b<bones; b++) {
        const rotations = (clip.bones as Record<string,number[]>)[source.joints[b]];
        if (rotations) rot.fromArray(rotations,f*4).normalize();
        else rot.identity();
        offset.fromArray(rest,b*3);
        if (b===0) offset.addScaledVector(new Vector3().fromArray(clip.hips,3*f),rest[1]/0.95);
        world[b].compose(offset,rot,unit);
        if (source.parents[b]>=0) world[b].premultiply(world[source.parents[b]]);
        const m = bone.multiplyMatrices(world[b],inverse[b]).elements;
        for (let row=0; row<3; row++) for (let col=0; col<4; col++) atlas[dst+b*12+4*row+col]=m[4*col+row];
      }
      // Keep the supporting foot planted on the public floor when shapes and
      // proportions differ from the reference skeleton used for retargeting.
      let min = Infinity;
      for (let v=0; v<position.count; v++) {
        const b=joints.getX(v);
        if (![16,17,20,21].includes(b)) continue;
        const k=dst+b*12+4;
        min=Math.min(min,atlas[k]*position.getX(v)+atlas[k+1]*position.getY(v)+atlas[k+2]*position.getZ(v)+atlas[k+3]);
      }
      if (Number.isFinite(min)) for (let b=0; b<bones; b++) atlas[dst+b*12+7]-=min;
    }
    start+=frames;
  }
  const [pick, n] = poses.pickup;
  poses.pickupRight=[start,n];
  for (let f=0; f<n; f++) for(let b=0;b<bones;b++) {
    const name=source.joints[b], mirror=source.joints.indexOf(name.replace(/Left|Right/g, v=>v==='Left'?'Right':'Left'));
    for(let row=0;row<3;row++) for(let col=0;col<4;col++) {
      const flip=(row===0?-1:1)*(col===0?-1:1);
      atlas[(start+f)*stride+b*12+4*row+col]=flip*atlas[(pick+f)*stride+Math.max(0,mirror)*12+4*row+col];
    }
  }
  start+=n;
  for (const [name, frames] of [['lift',pick],['liftRight',poses.pickupRight[0]]] as const) {
    poses[name]=[start,10];
    const from=(frames+Math.round((n-1)*0.64))*stride, to=poses.carry[0]*stride;
    for(let f=0;f<10;f++) for(let j=0;j<stride;j++) atlas[(start+f)*stride+j]=atlas[from+j]+(atlas[to+j]-atlas[from+j])*f/9;
    start+=10;
  }
  const derived = { ...model, poses: atlas, info: { ...model.info, poses } };
  result.set(model,derived);
  return derived;
}

/** Centre of the palm on the pose row submitted to Crowd's vertex shader. */
const palms = new WeakMap<Model,Vector3[]>();
export function claimPalm(model: Model, frame: number, hand: number, out: Vector3): Vector3 {
  let centres=palms.get(model);
  if (!centres) {
    const p=model.geometry.getAttribute('position'), j=model.geometry.getAttribute('bone');
    centres=[9,13].map(b => {
      const mid=new Vector3(), v=new Vector3();
      let n=0;
      for(let i=0;i<p.count;i++) if(j.getX(i)===b){mid.add(v.fromBufferAttribute(p,i));n++;}
      return mid.multiplyScalar(1/(n||1));
    });
    palms.set(model,centres);
  }
  const {x,y,z}=centres[hand], r=model.poses!, k=(frame*model.info.bones!+(hand?13:9))*12;
  return out.set(r[k]*x+r[k+1]*y+r[k+2]*z+r[k+3],r[k+4]*x+r[k+5]*y+r[k+6]*z+r[k+7],r[k+8]*x+r[k+9]*y+r[k+10]*z+r[k+11]);
}
