import { Matrix4 } from 'three';
import { expect, it } from 'vitest';
import { CabinRig } from '../src/render/models/cabin-rig.ts';
import { cabinPassenger } from '../src/render/models/cabin-pose.ts';
import { withClaimMotions } from '../src/render/models/claim-motion.ts';
import { travellerFace } from '../src/render/models/traveller-face.ts';
import { checkStowage, critiqueWardrobe, segmentMeasurements } from '../tools/visual/wardrobe-critic.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const id='family-traveller-9af47e';
const actor=travellerFace(withClaimMotions(loadModelsFromDisk([id]).get(id)!,'adult'));

it('distinguishes a bent spine from a stretched spine and measures displaced sockets independently',()=>{
  const rig=new CabinRig(actor), read=(i:number)=>rig.pose[i];
  const check=()=>segmentMeasurements(rig,read);
  expect(check()).toEqual({stretch:0,hips:0,shoulders:0,spine:0});
  const yaw=new Matrix4().makeRotationY(.86);
  for (const m of rig.pose) m.copy(yaw);
  expect(check().stretch).toBeLessThan(1e-7);
  rig.pose[3].elements[13]+=.064;
  expect(check().spine).toBeCloseTo(.064,5);
  rig.pose[14].elements[14]+=.126;
  expect(check().hips).toBeCloseTo(.126,5);
  rig.pose[11].elements[13]-=.086;
  expect(check().shoulders).toBeCloseTo(.15,5);
  rig.pose[9].multiply(new Matrix4().makeTranslation(.13,0,0));
  expect(check().stretch).toBeCloseTo(.13,5);
});

it('counts each misplaced article vertex and flags a pack that projects beyond the aisle',()=>{
  const seated=cabinPassenger(actor,false), { first,count }=actor.carry!;
  expect(count).toBeGreaterThan(160);
  expect(checkStowage(actor,seated).errors).toBe(0);
  expect(checkStowage(actor,actor).errors).toBe(count);
  const geometry=actor.geometry.clone();
  geometry.attributes.position.setZ(first,-.437);
  expect(checkStowage({...actor,geometry},seated).extent).toBeCloseTo(.437,5);
  geometry.dispose();
});

it('screens each adult in both directions at both limits of the stature range',()=>{
  const result=critiqueWardrobe();
  expect(result.findings.filter(f=>f.severity!=='pass')).toEqual([]);
  expect(result.findings.map(f=>f.check)).toContain('Closing fingertips');
  expect(result.findings.map(f=>f.check)).toContain('Opening fingertips');
  expect(result.coverage[2]).toMatch(/^1056 poses/);
});
