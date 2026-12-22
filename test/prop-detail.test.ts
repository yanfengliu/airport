import { BufferAttribute, BufferGeometry, Group, InstancedMesh, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { flatMaterial } from '../src/render/models/library.ts';
import { buildFoundryBlocks, planBlocks } from '../src/render/static/foundry-blocks.ts';
import { preparePropDetail, propDetail } from '../src/render/static/prop-detail.ts';
import { critiquePropDetail, examinePropMesh } from '../tools/visual/prop-detail-critic.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

it('preserves a nearby planting bed while reducing a remote one and restores on a camera cut', async () => {
  await preparePropDetail();
  const id = 'california-garden-shrub', model = loadModelsFromDisk([id]).get(id)!;
  const bush = (x: number, sx = 1) => ({ x, y: 0, facing: .2, tint: 0x557755, sx });
  const group = buildFoundryBlocks('plants', model, flatMaterial(),
    planBlocks([bush(4000),bush(0),bush(1),bush(285,2.5),bush(-285)],250));
  const meshes = group.children as InstancedMesh[];
  const byX = (x: number) => meshes.find(m => Math.abs(m.boundingSphere!.center.x - x) < 1)!;
  const near = byX(0), far = byX(4000);
  const matrices = near.instanceMatrix, tints = near.instanceColor;
  const select = propDetail(new Group().add(group));
  select(new Vector3(),1440,42);
  expect(near.geometry).toBe(model.geometry);
  expect(near.count).toBe(2);
  expect(far.geometry.index!.count).toBeLessThan(model.geometry.index!.count * .2);
  expect(far.geometry.getAttribute('position')).toBe(model.geometry.getAttribute('position'));
  expect(byX(285).geometry.index!.count).toBeGreaterThan(byX(-285).geometry.index!.count);
  const medium = byX(-285).geometry;
  select(new Vector3(),4320,42);
  expect(byX(-285).geometry.index!.count).toBeGreaterThan(medium.index!.count);
  select(new Vector3(),1440,16);
  expect(byX(-285).geometry.index!.count).toBeGreaterThan(medium.index!.count);
  select(new Vector3(4000, 1, 0),1440,42);
  expect(far.geometry).toBe(model.geometry);
  expect(near.geometry).not.toBe(model.geometry);
  expect(near.instanceColor).toBe(tints);
  expect(near.instanceMatrix).toBe(matrices);
  select(new Vector3(),1440,42);
  expect(byX(-285).geometry).toBe(medium);
  expect(near.geometry).toBe(model.geometry);
});

it('rejects a collapsed face and a face that straddles two paint slots', () => {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array([0,0,0, 1,0,0, 0,1,0, 1,1,0]),3));
  g.setAttribute('slot', new BufferAttribute(new Uint8Array([1,1,1,2]),1));
  g.setIndex([0,1,2, 1,1,2, 1,3,2]);
  expect(examinePropMesh(g)).toBe(2);
});

it('limits changes of projected outline on every fitted street model', async () => {
  const result = await critiquePropDetail();
  expect(result.findings.filter(f => f.severity !== 'pass')).toEqual([]);
  expect(result.summary.pass).toBeGreaterThan(30);
});
