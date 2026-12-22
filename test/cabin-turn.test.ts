import { Matrix4, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { cabinOf } from '../src/shared/cabin.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';
import { CONFIG } from '../src/sim/config.ts';
import { CabinActors } from '../src/render/dynamic/cabin-actors.ts';
import { CHILD } from '../src/render/dynamic/people-layer.ts';
import { travellerFace } from '../src/render/models/traveller-face.ts';
import { cabinPassenger } from '../src/render/models/cabin-pose.ts';
import { withClaimMotions } from '../src/render/models/claim-motion.ts';
import { CabinRig, ease, readBone } from '../src/render/models/cabin-rig.ts';
import { aisleMotion } from '../src/render/models/aisle-motion.ts';
import { withCabinMotion } from '../src/render/models/cabin-motion.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const ids = ['family-traveller-9af47e','luxury-first-class-guest','passenger-ac425a',CHILD];
const models = loadModelsFromDisk(ids);
const { rowOffset, rowSpacing } = CONFIG.turnaround.cabin;
const seats = cabinOf(AIRCRAFT.A21N).seats;

it.each(ids)('keeps a support sole still while %s turns or sidesteps beside the aisle', id => {
  const child = id===CHILD;
  const model = travellerFace(withClaimMotions(models.get(id)!,child ? 'child' : 'adult'));
  const fitted = withCabinMotion(cabinPassenger(model, child));
  const rig = new CabinRig(model);
  const file = new CabinActors(model,7,1,fitted,true);
  const { bone, position } = model.geometry.attributes;
  const row = fitted.geometry.attributes.position;
  const shoes = [16,20].map(joint => {
    const list = Array.from(new Set(fitted.geometry.index!.array))
      .filter(i => bone.getX(i)===joint || bone.getX(i)===joint+1);
    // Sample heel, welt, sides, ball and toe, not just the ankle.
    return list.filter(i => position.getY(i)<.025);
  });
  const from = new Matrix4(), to = new Matrix4(), p = new Vector3(), q = new Vector3();
  let sink=0, slide=0, hover=0, peak=0, speed=0, changes=0;
  for (const sign of [-1,1]) for (const offset of [-2,-1,1]) for (const fromShelf of offset>0 ? [false,true] : [false]) {
    const seat = seats.find(s=>s.label==='26'+(sign<0 ? offset===-1?'E':'D' : offset===-1?'B':'C'))!;
    const size = child ? 1 : sign<0 ? .946 : 1.059;
    const stepX = offset*rowSpacing;
    const base = aisleMotion(rig, model.info.poses!.stand[0], size, undefined, new Matrix4(), 1, 0, { stride:0, remaining:0 }).pose;
    const count = Math.abs(offset)*60;
    let last: Vector3[][] | undefined, planted=-1;
    for (let j=0; j<=count; j++) {
      const progress=j/count, moved=stepX*ease(progress), ahead=rowOffset+moved;
      const amount=fromShelf ? 0 : 1-ease(Math.abs(moved)/rowSpacing);
      file.begin();
      file.draw(base,ahead,0,0,0,0,size,{ seat,ahead,amount,pivot:{ stepX,progress,rig,fromShelf } });
      const poses=file.model.poses!;
      const now=shoes.map((shoe,foot)=>{
        let prev=-1;
        return shoe.map(i=>{
          const b=bone.getX(i);
          if (prev!==b) {
            readBone(poses,b,from);
            readBone(poses,b+model.info.bones!,to);
            prev=b;
          }
          p.fromBufferAttribute(position,i).applyMatrix4(from);
          q.fromBufferAttribute(row,i).applyMatrix4(to);
          p.lerp(q,amount).multiplyScalar(size);
          p.z+=ahead;
          if (!Number.isFinite(p.lengthSq())) throw Error(id+' foot '+foot+' is not finite');
          return p.clone();
        });
      });
      const height=now.map(vertices=>Math.min(...vertices.map(v=>v.y)));
      const low=Math.min(...height);
      sink=Math.min(sink,low);
      hover=Math.max(hover,low);
      peak=Math.max(peak,...height);
      if (last) {
        const delta=now.map((vertices,k)=>Math.max(...vertices.map((v,i)=>last![k][i].distanceTo(v))));
        slide=Math.max(slide,Math.min(...delta));
        speed=Math.max(speed,Math.max(...delta)*60);
        const support=delta[0]<delta[1] ? 0 : 1;
        if (support!==planted && Math.max(...delta)>.0001) {
          planted=support;
          changes++;
        }
      }
      last=now;
    }
  }
  expect(changes).toBeGreaterThanOrEqual(16);
  expect(sink).toBeGreaterThan(-.0001);
  expect(hover).toBeLessThan(.0001);
  expect(slide).toBeLessThan(.0001);
  expect(peak).toBeGreaterThan(.045);
  expect(speed).toBeLessThan(4);
});
