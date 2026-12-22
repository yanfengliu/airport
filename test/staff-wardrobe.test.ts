import { expect, it } from 'vitest';
import { staffOutfits, uniformFor } from '../src/render/models/foundry-wardrobe.ts';
import { TRAVELLERS, CHILD } from '../src/render/dynamic/people-layer.ts';
import { withClaimMotions } from '../src/render/models/claim-motion.ts';
import { CabinRig } from '../src/render/models/cabin-rig.ts';
import { travellerFace } from '../src/render/models/traveller-face.ts';
import { wardrobe } from '../src/render/models/traveller-wardrobe.ts';
import { outfitTable } from '../src/render/models/library.ts';
import { construction, outfits } from '../tools/visual/studio/diagnostics.ts';
import { inspectStaff, staffViews, type Employee } from '../tools/visual/studio/uniforms.ts';
import { part, type Patch } from '../tools/visual/studio/pixels.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const ids=Object.keys(staffOutfits);
const bodies=loadModelsFromDisk(ids);
it('retains staff poses and uniforms, with a fitted face for every body in the terminal', () => {
  expect(bodies.size).toBe(15);
  const shapes=new Set<number>();
  for (const [id,model] of bodies) {
    const original=withClaimMotions(model);
    const rig=new CabinRig(original);
    const cut=wardrobe(original,rig.bind,rig.palms);
    const fitted=travellerFace(original);
    const palette=outfitTable(original,true,53);
    expect(outfits(original,palette,0).paletteRows,id).toBe(1);
    expect(cut.uniform,id).toBeDefined();
    for (const key of ['skin','top','coat','pants','feet'] as const) {
      expect(cut[key],id+' '+key).toBeGreaterThanOrEqual(0);
      expect(cut[key],id+' '+key).toBeLessThan(original.info.parts!.length);
    }
    expect(fitted.poses,id).toBe(original.poses);
    expect(fitted.geometry,id).not.toBe(original.geometry);
    expect(fitted.carry?.count,id).toBe(0);
    const hands=new CabinRig(fitted);
    for (const [k,b] of [9,13].entries()) {
      const gap=hands.palms[k].distanceTo(hands.bind[b]);
      expect(gap,id).toBeGreaterThan(.045);
      expect(gap,id).toBeLessThan(.102);
    }
    const { bad,shape,fibres }=construction(fitted.geometry,fitted);
    expect(bad,id).toBe(0);
    expect(fibres,id).toBeGreaterThan(0);
    expect(shapes.has(shape),id).toBe(false);
    shapes.add(shape);
    // Include fixed-dye surfaces, accessories and hats. Keep them
    // attached to the body and inside the standing headroom.
    fitted.geometry.computeBoundingBox();
    const bounds=fitted.geometry.boundingBox!;
    expect(bounds.min.y,id).toBeCloseTo(0,2);
    expect(bounds.max.y,id).toBeGreaterThan(rig.bind[5].y+.17);
    expect(bounds.max.y,id).toBeLessThan(rig.bind[5].y+.30);
    expect(fitted.geometry.attributes.tint.array.every(Number.isFinite),id).toBe(true);
  }
  for (const id of [CHILD,...TRAVELLERS.map(t=>t[0])]) expect(uniformFor(id),id).toBeUndefined();
});

it('flags missing views, a hidden eye, two identical faces and street clothes on duty', () => {
  const testSheet=():Employee[]=>ids.map((id,i)=>{
    const area={count:14000,clipped:.001} as Patch;
    return { id,crown:22,palms:[.076,.075],shape:1+i,badVertices:0,fibres:500,triangles:9000,paletteRows:1,relit:.75,
      views:Object.fromEntries(staffViews.map(mode=>[mode,{[part.face]:area,[part.clothes]:area,[part.eyes]:area}])) };
  });
  expect(inspectStaff(testSheet()).summary.fail).toBe(0);
  const partial=testSheet();
  delete partial[1].views.post;
  partial[2].views.uniforms[part.eyes]={count:0} as Patch;
  partial[3].shape=partial[0].shape;
  partial[4].paletteRows=5;
  partial[5].palms[1]=.275;
  partial[6].crown=0;
  expect(inspectStaff(partial).summary.fail).toBe(6);
  expect(inspectStaff(partial.slice(7)).summary.fail).toBe(1);
});
