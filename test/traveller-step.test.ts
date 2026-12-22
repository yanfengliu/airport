import { expect, it } from 'vitest';
import { Matrix4, Vector3 } from 'three';
import { withCabinMotion, rowSample } from '../src/render/models/cabin-motion.ts';
import { CabinRig, readBone } from '../src/render/models/cabin-rig.ts';
import { cabinPassenger } from '../src/render/models/cabin-pose.ts';
import { withClaimMotions } from '../src/render/models/claim-motion.ts';
import { SeatGestures } from '../src/render/models/cabin-clasp.ts';
import { travellerFace } from '../src/render/models/traveller-face.ts';
import { CHILD, TRAVELLERS } from '../src/render/dynamic/people-layer.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const roster=[...TRAVELLERS.map(([id])=>id),CHILD];
const models=loadModelsFromDisk(roster);

it('keeps bag targets on the two original wrist paths after fitting fingers', () => {
  for (const id of roster) {
    const base = models.get(id)!;
    const actor = travellerFace(base);
    const a=new CabinRig(base), b=new CabinRig(actor);
    for (const [side,hand] of b.palms.entries()) {
      expect(hand.distanceTo(a.palms[side]),id).toBeLessThan(.00001);
      const { bone,position }=actor.geometry.attributes;
      const pt=new Vector3();
      let count=0, radius=0;
      for (let i=0;i<position.count;i++) {
        if (bone.getX(i)!==(side===0?9:13)) continue;
        radius=Math.max(radius,pt.fromBufferAttribute(position,i).distanceTo(hand));
        count++;
      }
      expect(count).toBeGreaterThan(1000);
      expect(radius).toBeGreaterThan(.055);
      expect(radius).toBeLessThan(.131);
    }
  }
});

it('plants one sole for a whole weight transfer at fractional distances at 24, 30 and 60 Hz', () => {
  let phases=0, samples=0, worstSlide=0, worstHeight=0, highestStep=0;
  const point=new Vector3(), transform=new Matrix4();
  for (const id of ['passenger-ac425a','family-traveller-9af47e','luxury-first-class-guest', CHILD]) {
    const child=id===CHILD;
    const actor=travellerFace(withClaimMotions(models.get(id)!,child?'child':'adult'));
    const seated=withCabinMotion(cabinPassenger(actor,child));
    const gestures=new SeatGestures(seated);
    const { position,bone }=seated.geometry.attributes;
    const soles=[16,20].map(joint=>{
      // The child's dangling shoes land toe first. Include the toe joint.
      const verts=[...new Set(seated.geometry.index!.array)].filter(i=>bone.getX(i)===joint || bone.getX(i)===joint+1);
      const index=verts.reduce((best,i)=>position.getY(i)<position.getY(best)?i:best);
      return { at:new Vector3().fromBufferAttribute(position,index), joint:bone.getX(index) };
    });
    for (const rate of [24,30,60]) for (const direction of [-1,1]) {
      // Traverse several whole steps in both directions, starting between
      // pose samples and crossing zero. Include the live 26F shuffle speed.
      const speed=direction*(rate===24 ? .52 : .3465893891869);
      const size=child?1:direction<0?.94:1.059;
      let planted=-1,anchor=0;
      for (let i=0;i<rate*3;i++) {
        const across=speed*(i/rate-1.5037);
        const step=rowSample(seated,size,1,across);
        const pose=gestures.sample(step.frame,step.size,undefined,step);
        const feet=soles.map(sole=>{
          readBone(pose,sole.joint,transform);
          point.copy(sole.at).applyMatrix4(transform).multiplyScalar(step.size);
          return { x: point.x+across, h: point.y };
        });
        const support=feet[0].h<feet[1].h ? 0 : 1;
        if (planted!==support) {
          phases++;
          planted=support;
          anchor=feet[support].x;
        }
        worstHeight=Math.max(worstHeight,Math.abs(feet[support].h));
        worstSlide=Math.max(worstSlide,Math.abs(feet[support].x-anchor));
        highestStep=Math.max(highestStep,feet[1-support].h);
        samples++;
      }
    }
  }
  expect(samples).toBe(4*2*3*(24+30+60));
  expect(phases).toBeGreaterThan(190);
  expect(highestStep).toBeGreaterThan(.027);
  expect(worstHeight).toBeLessThan(.00001);
  expect(worstSlide).toBeLessThan(.00001);
});
