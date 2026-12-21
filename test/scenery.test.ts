import { createHash } from 'node:crypto';
import * as THREE from 'three';
import { afterEach, expect, it, vi } from 'vitest';
import { finishBuild } from '../src/shared/build-steps.ts';
import { curbDecksOf } from '../src/shared/curb-decks.ts';
import { pavingOf } from '../src/shared/paving.ts';
import { PARKED_MODELS } from '../src/shared/parking.ts';
import { viaductColumns } from '../src/shared/piers.ts';
import { RoadNet } from '../src/sim/roads/net.ts';
import { AircraftLayer, prepareFleet } from '../src/render/dynamic/aircraft-layer.ts';
import { JointWalls } from '../src/render/dynamic/joint-walls.ts';
import { RoadSignals } from '../src/render/dynamic/road-signals.ts';
import { RoadContact } from '../src/render/dynamic/road-contact.ts';
import { readLibrary, readScenery } from '../src/render/scenery.ts';
import { signalSites } from '../src/render/road-signal-sites.ts';
import { BRIDGE_PARTS, JET_BRIDGE } from '../src/render/static/bridges.ts';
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
  const { models: bank, fleet } = readLibrary(Uint8Array.from(bytes).buffer);
  const direct = loadModelsFromDisk();
  expect([...bank.keys()]).toEqual([...direct.keys()]);
  for (const [id, model] of direct) {
    const packed = bank.get(id)!;
    expect(geometryHash(packed.geometry), id).toBe(geometryHash(model.geometry));
    expect(packed.geometry.boundingSphere?.equals(model.geometry.boundingSphere!), id).toBe(true);
    expect(packed.slotCounts, id).toEqual(model.slotCounts);
    expect(packed.poses?.length, id).toBe(model.poses?.length);
    if (model.poses) expect(packed.poses!.every((x, i) => Object.is(x, model.poses![i])), id).toBe(true);
  }
  const jets = (layer: AircraftLayer) => layer.group.children.flatMap(o =>
    o instanceof THREE.InstancedMesh ? [[o.name, geometryHash(o.geometry), o.geometry.boundingSphere]] : []);
  expect(jets(new AircraftLayer(bank, [], fleet))).toEqual(jets(new AircraftLayer(direct)));
  // Swing each end of the bridge all the way around, including openings
  // that aren't needed at any of the stands on the default morning.
  for (const fixed of [true, false]) {
    const id = fixed ? BRIDGE_PARTS.rotunda : BRIDGE_PARTS.cab;
    const floor = fixed ? JET_BRIDGE.linkFloor : JET_BRIDGE.cabFloor;
    const centre = fixed ? JET_BRIDGE.rotunda : JET_BRIDGE.drum;
    const panels = (geometry: THREE.BufferGeometry) => {
      const walls = new JointWalls(geometry, floor, centre, new THREE.MeshBasicMaterial(), 1, fixed);
      for (let bin = 0; bin < 32; bin++) walls.add(bin * Math.PI / 16, new THREE.Matrix4());
      expect(walls.group.children).toHaveLength(32);
      return (walls.group.children as THREE.InstancedMesh[]).map(mesh => geometryHash(mesh.geometry));
    };
    expect(panels(bank.get(id)!.geometry)).toEqual(panels(direct.get(id)!.geometry));
  }
  const live = prepareFleet(direct);
  expect([...fleet.keys()]).toEqual([...live.keys()]);
  for (const [type, { lights, contact }] of fleet) {
    const original = live.get(type)!;
    expect(lights.left.equals(original.lights.left)).toBe(true);
    expect(lights.right.equals(original.lights.right)).toBe(true);
    for (const altitude of [0, 0.12, 4, 100]) {
      const pitch = contact.pitch(0.4, altitude);
      expect(pitch).toBe(original.contact.pitch(0.4, altitude));
      expect(contact.lift(pitch)).toBe(original.contact.lift(pitch));
    }
  }
});

it('draws the same full airport and Arrivals cutaways from packed scenery and the live layout', () => {
  const layout = loadLayoutFromDisk();
  const { models, base } = readLibrary(Uint8Array.from(prepareLibrary(repoRoot)).buffer);
  const net = new RoadNet(layout.roads);
  const signals = signalSites(layout.roads, net, viaductColumns(layout));
  const bytes = prepareScenery(repoRoot);
  expect(() => readScenery(Uint8Array.from(bytes.subarray(0, 16)).buffer)).toThrow();
  const data = readScenery(Uint8Array.from(bytes).buffer);
  const live = new RoadContact(layout.roads);
  let slopes = 0;
  for (const { pts } of layout.roads.edges) {
    for (let i = 3; i < pts.length; i += 3) {
      const [x, y, z] = pts.slice(i - 3, i);
      if (z === pts[i + 2]) continue;
      const angle = Math.atan2(pts[i + 1] - y, pts[i] - x);
      for (const contact of [live, data.contact]) {
        contact.fit((x + pts[i]) / 2, (y + pts[i + 1]) / 2, (z + pts[i + 2]) / 2, Math.cos(angle), Math.sin(angle), 1.65);
      }
      expect([data.contact.height, data.contact.pitch, data.contact.roll]).toEqual([live.height, live.pitch, live.roll]);
      slopes++;
    }
  }
  expect(slopes).toBeGreaterThan(0);
  const linked = data.signals.map(site => ({ ...site, link: net.links[site.link] }));
  expect(linked.map(site => site.link.id)).toEqual(signals.map(site => site.link.id));
  standInCanvases();
  const all = data.parking.blocks.flatMap(b => b.list);
  expect(all.length).toBe(data.cars.length);
  expect(new Set(all).size).toBe(data.cars.length);
  const m = new THREE.Matrix4();
  const colour = new THREE.Color();
  for (const { list, matrices, colors, center, radius } of data.parking.blocks) {
    const sphere = new THREE.Sphere(new THREE.Vector3().fromArray(center), radius);
    // Check every car against the independent live plan, not just a count.
    expect(list.every((i, j) => {
      const car = data.cars[i];
      const size = PARKED_MODELS[car.model];
      m.fromArray(matrices, j * 16);
      const pos = new THREE.Vector3().setFromMatrixPosition(m);
      const scale = new THREE.Vector3().setFromMatrixScale(m);
      return sphere.containsPoint(pos) && pos.distanceTo(new THREE.Vector3(car.x, car.h + 0.03, -car.y)) < 0.001 &&
        scale.distanceTo(new THREE.Vector3(size.length, size.height, size.width)) < 0.001 &&
        colour.fromArray(colors, j * 3).getHex() === car.colour;
    })).toBe(true);
  }
  const liveWorld = buildStaticWorld(layout, models, signals);
  const direct = describeWorld(liveWorld);
  const restored = finishBuild(prepareStaticWorld(layout, models, linked, buildBase(layout, models, base), data.streets));
  expect(describeWorld(restored)).toEqual(direct);
  const hardware = (s: RoadSignals) => s.group.children.map(o => geometryHash((o as THREE.Mesh).geometry));
  expect(hardware(new RoadSignals(linked, restored.cutAway, data.hardware))).toEqual(hardware(new RoadSignals(signals, liveWorld.cutAway)));
  const buildings = new Set(layout.buildings.buildings);
  expect(restored.kit!.placements.every(p => buildings.has(p.building) && restored.kit!.replaced.has(p.building))).toBe(true);
  const decks = curbDecksOf(layout, pavingOf(layout.roads.edges));
  const over = restored.cutAway.over;
  const walks = new Set([...decks.sidewalks, ...decks.islands]);
  expect([...over.strips.keys()].every(key => walks.has(key))).toBe(true);
  expect([...over.crosswalks].every(key => decks.crosswalks.includes(key))).toBe(true);
  expect([...over.buildings].every(key => buildings.has(key))).toBe(true);
  expect(restored.cutAway.twins.length).toBeGreaterThan(0);
  restored.cutAway.show(true);
  expect(restored.cutAway.twins.every(t => t.cut.visible && !t.whole.visible)).toBe(true);
});
