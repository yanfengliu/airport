import { createHash } from 'node:crypto';
import * as THREE from 'three';
import { afterEach, expect, it, vi } from 'vitest';
import { finishBuild } from '../src/shared/build-steps.ts';
import { viaductColumns } from '../src/shared/piers.ts';
import { RoadNet } from '../src/sim/roads/net.ts';
import { readLibrary, readScenery } from '../src/render/scenery.ts';
import { signalSites } from '../src/render/road-signal-sites.ts';
import { buildBase, buildStaticWorld, prepareStaticWorld, type StaticWorld } from '../src/render/world.ts';
import { prepareLibrary, prepareScenery } from '../tools/scenery/prepare.ts';
import { standInCanvases } from './helpers/canvas.ts';
import { loadLayoutFromDisk, repoRoot } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

afterEach(() => vi.unstubAllGlobals());

// Compare every populated GPU buffer, including the indices on cutaway twins.
// Never count triangles alone. A rounding change can move a whole row of kerbs.
function geometryHash(geometry: THREE.BufferGeometry) {
  const hash = createHash('sha256');
  for (const [key, attr] of Object.entries({ ...geometry.attributes, index: geometry.index })) {
    if (attr) hash.update(key).update(attr.array.constructor.name).update(new Uint8Array(attr.array.buffer, attr.array.byteOffset, attr.array.byteLength));
  }
  return hash.digest('hex');
}

function describeWorld(world: StaticWorld) {
  const hashes = new Map<THREE.BufferGeometry, string>();
  const meshes: unknown[] = [];
  world.group.traverse(object => {
    if (!(object instanceof THREE.Mesh || object instanceof THREE.Points)) return;
    if (!hashes.has(object.geometry)) hashes.set(object.geometry, geometryHash(object.geometry));
    const instances = object instanceof THREE.InstancedMesh
      ? createHash('sha256').update(object.instanceMatrix.array).update(object.instanceColor?.array ?? '').digest('hex')
      : null;
    meshes.push([object.name, object.visible, object.castShadow, object.receiveShadow, object.renderOrder, hashes.get(object.geometry), instances]);
  });
  return { stats: world.stats, meshes, cutaways: world.cutAway.twins.map(pair => pair.whole.name) };
}

it('packs the same fitted model and pose buffers as the individual files', () => {
  const bytes = prepareLibrary(repoRoot);
  const bank = readLibrary(Uint8Array.from(bytes).buffer);
  const direct = loadModelsFromDisk();
  expect([...bank.keys()]).toEqual([...direct.keys()]);
  for (const [id, model] of direct) {
    const packed = bank.get(id)!;
    expect(geometryHash(packed.geometry), id).toBe(geometryHash(model.geometry));
    expect(packed.slotCounts, id).toEqual(model.slotCounts);
    expect(packed.poses?.length, id).toBe(model.poses?.length);
    if (model.poses) expect(packed.poses!.every((x, i) => Object.is(x, model.poses![i])), id).toBe(true);
  }
});

it('draws the same full airport and Arrivals cutaways from packed scenery and the live layout', () => {
  const layout = loadLayoutFromDisk();
  const models = loadModelsFromDisk();
  const net = new RoadNet(layout.roads);
  const signals = signalSites(layout.roads, net, viaductColumns(layout));
  const bytes = prepareScenery(repoRoot);
  expect(() => readScenery(Uint8Array.from(bytes.subarray(0, 16)).buffer)).toThrow();
  const data = readScenery(Uint8Array.from(bytes).buffer);
  const linked = data.signals.map(site => ({ ...site, link: net.links[site.link] }));
  expect(linked.map(site => site.link.id)).toEqual(signals.map(site => site.link.id));
  standInCanvases();
  const direct = describeWorld(buildStaticWorld(layout, models, signals));
  const restored = finishBuild(prepareStaticWorld(layout, models, linked, buildBase(layout, models), data.streets));
  expect(describeWorld(restored)).toEqual(direct);
  const buildings = new Set(layout.buildings.buildings);
  expect(restored.kit!.placements.every(p => buildings.has(p.building) && restored.kit!.replaced.has(p.building))).toBe(true);
  expect(restored.cutAway.twins.length).toBeGreaterThan(0);
  restored.cutAway.show(true);
  expect(restored.cutAway.twins.every(t => t.cut.visible && !t.whole.visible)).toBe(true);
});
