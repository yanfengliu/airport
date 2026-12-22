import { expect, it } from 'vitest';
import { cabinPassenger } from '../src/render/models/cabin-pose.ts';
import { withClaimMotions } from '../src/render/models/claim-motion.ts';
import { travellerFace } from '../src/render/models/traveller-face.ts';
import { kneeStretch, trouserFit } from '../tools/visual/wardrobe-critic.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const name='senior-traveller';
const actor=travellerFace(withClaimMotions(loadModelsFromDisk([name]).get(name)!,'adult'));
const copy=()=>({...actor,geometry:actor.geometry.clone()});

it('detects a separate lobe hanging in front of both trouser legs',()=>{
  const accent=copy(), p=accent.geometry.attributes.position;
  const fitted=trouserFit(actor);
  expect(fitted.seams).toBe(1);
  expect(fitted.gaps).toBe(0);
  expect(fitted.projection).toBeLessThan(0);
  for(let i=0;i<p.count;i++) {
    if(Math.abs(p.getX(i))<.04 && p.getY(i)>.85 && p.getY(i)<.925 && p.getZ(i)>.03)
      p.setZ(i,p.getZ(i)+.044);
  }
  const protruding=trouserFit(accent);
  expect(protruding.projection-fitted.projection).toBeCloseTo(.044,5);
  expect(protruding.projection).toBeGreaterThan(.006);
  expect(protruding.gaps).toBe(0);
  accent.geometry.dispose();
});

it('rejects triangles that touch in the bind pose but share no vertices',()=>{
  const geometry=actor.geometry.toNonIndexed();
  geometry.setIndex(Array.from({length:geometry.attributes.position.count},(_,i)=>i));
  const split=trouserFit({...actor,geometry});
  expect(split.projection).toBeCloseTo(trouserFit(actor).projection,6);
  expect(split.seams).toBe(0);
  expect(split.gaps).toBeGreaterThan(0);
  geometry.dispose();
});

it('catches rigid panels at full stride and over both seated knees',()=>{
  const stiff=copy(), {bone,portrait}=stiff.geometry.attributes;
  for(let i=0;i<bone.count;i++)if([0,14,15,18,19].includes(bone.getX(i)))portrait.setW(i,0);
  const a=trouserFit(actor),b=trouserFit(stiff);
  expect(a.projection).toBe(b.projection);
  expect(a.walk.count).toBe(actor.info.poses!.walk[1]);
  expect(a.walk.longest).toBeLessThan(.05);
  expect(b.walk.longest).toBeGreaterThan(.08);
  const seated=cabinPassenger(actor,false),bent=cabinPassenger(stiff,false);
  expect(kneeStretch(actor,seated)).toBeLessThan(.025);
  expect(kneeStretch(stiff,bent)).toBeGreaterThan(.09);
  bent.geometry.dispose();
  seated.geometry.dispose();
  stiff.geometry.dispose();
});

it('rejects a folded mesh missing the bend of just one knee',()=>{
  const seated=cabinPassenger(actor,false), {bone}=actor.geometry.attributes;
  const {array}=seated.geometry.index!, keep:number[]=[];
  for(let k=0;k<array.length;k+=3) {
    const face=[array[k],array[k+1],array[k+2]];
    const joints=face.map(i=>bone.getX(i));
    if(!joints.includes(14) || !joints.includes(15)) keep.push(...face);
  }
  seated.geometry.setIndex(keep);
  expect(()=>kneeStretch(actor,seated)).toThrow(/Missing knee/);
  seated.geometry.dispose();
});

it('requires two oppositely wound faces at every interior seam',()=>{
  const altered=copy();
  const {position,bone}=altered.geometry.attributes, faces=[...altered.geometry.index!.array];
  const k=faces.findIndex((_,i)=>i%3===0 && faces.slice(i,i+3).every(v=>
    bone.getX(v)===14 && position.getY(v)>.69 && position.getY(v)<.82));
  expect(k).toBeGreaterThan(0);
  const [a,b,c]=faces.splice(k,3);
  altered.geometry.setIndex(faces);
  expect(trouserFit(altered).gaps).toBe(3);
  altered.geometry.setIndex([...faces,a,c,b]);
  expect(trouserFit(altered).gaps).toBe(3);
  altered.geometry.setIndex([...faces,a,b,c]);
  expect(trouserFit(altered).gaps).toBe(0);
  altered.geometry.dispose();
});

it('rejects a missing lower body even when the jacket survives',()=>{
  const missing=copy(), {bone}=missing.geometry.attributes;
  const faces=[...missing.geometry.index!.array];
  missing.geometry.setIndex(faces.filter((_,i)=>{
    const first=i-i%3;
    return faces.slice(first,first+3).every(v=>bone.getX(v)<14);
  }));
  expect(()=>trouserFit(missing)).toThrow(/Missing hip surface/);
  missing.geometry.dispose();
});
