import { expect, it } from 'vitest';
import { exposure, neckSurface, critiquePortraits } from '../tools/visual/portrait-critic.ts';
import { TRAVELLERS } from '../src/render/dynamic/people-layer.ts';
import { withClaimMotions } from '../src/render/models/claim-motion.ts';
import { travellerFace } from '../src/render/models/traveller-face.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

it('measures every open and closing eye, neck and fitted profile across the wardrobe', () => {
  const result = critiquePortraits();
  expect(result.findings.filter(f=>f.severity!=='pass')).toEqual([]);
  expect(result.coverage).toContain('230 eye projections');
  expect(result.coverage).toContain('253 profile pairs');
});

it('finds a lower lid that never moves even when the eye is drawn back on a blink', () => {
  const id=TRAVELLERS[4][0], base=loadModelsFromDisk([id]).get(id)!;
  const source=travellerFace(withClaimMotions(base,'adult'));
  const model={...source,geometry:source.geometry.clone()};
  const before=exposure(model,1);
  const { portrait } = model.geometry.attributes;
  for (let i=0;i<portrait.count;i++) if (portrait.getX(i)>0) portrait.setX(i,0);
  expect(Math.max(...before)).toBeLessThan(2);
  expect(Math.min(...exposure(model,1))).toBeGreaterThan(25);
});

it('detects a stepped neck and a sharp pigment change in the seated pose', () => {
  const id=TRAVELLERS[3][0], base=loadModelsFromDisk([id]).get(id)!;
  const source=travellerFace(withClaimMotions(base,'adult'));
  const model={...source,geometry:source.geometry.clone()};
  const i=model.neck!.first;
  const {position,tint}=model.geometry.attributes;
  position.setZ(i,position.getZ(i)+.009);
  tint.setX(i,tint.getX(i)*.6);
  const {kink,tintEdge}=neckSurface(model);
  expect(kink).toBeGreaterThan(13);
  expect(tintEdge).toBeGreaterThan(.1);
});
