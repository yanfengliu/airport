import * as THREE from 'three';
import { expect, it } from 'vitest';
import { modelFit, OWN_MODEL, airframe } from '../src/shared/airframe.ts';
import { bridgeLines, dockedWalkway, doorFor, frontSillRadius, JET_BRIDGE, sillPlateLength } from '../src/shared/jet-bridge.ts';
import { BridgeLayer } from '../src/render/dynamic/bridge-layer.ts';
import { BRIDGE_PARTS } from '../src/render/static/bridges.ts';
import { AircraftLayer } from '../src/render/dynamic/aircraft-layer.ts';
import { Aircraft } from '../src/sim/airside/aircraft.ts';
import type { Visit } from '../src/sim/airside/flights.ts';
import { AIRCRAFT, AIRLINES } from '../src/sim/fleet.ts';
import { Sim } from '../src/sim/sim.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const layout = loadLayoutFromDisk();

it('ends the floor lip and passenger walk on the first triangle at each actual forward aircraft sill, on both sides', () => {
  const types = Object.values(AIRCRAFT);
  const models = loadModelsFromDisk([...new Set(types.map((t) => modelFit(t)?.id ?? OWN_MODEL[t.id]))]);
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const line = bridgeLines(layout)[0];
  for (const type of types) {
    const fit = modelFit(type) ?? { id: OWN_MODEL[type.id], along: 1, across: 1, up: 1, mid: 0 };
    const mesh = new THREE.Mesh(models.get(fit.id)!.geometry, material);
    mesh.rotation.y = Math.PI / 2;
    mesh.scale.set(fit.across, fit.up, fit.along);
    mesh.position.x = -fit.along * fit.mid;
    mesh.updateMatrixWorld();
    const { x, sill } = airframe(type).doors.front;
    for (const side of [-1, 1]) {
      const stand = { ...line, end: { ...line.end, x0: 0, y0: side * 20 } };
      const aircraft = { x: 0, y: 0, heading: 0, type };
      const walk = dockedWalkway(stand, aircraft);
      const tip = walk.at(-1)!, cab = walk.at(-2)!;
      const hard = doorFor(aircraft, stand.end.x0, stand.end.y0);
      expect(Math.hypot(cab.x - hard.x, cab.y - hard.y)).toBeLessThan(1e-6);
      // Raycast the actual scaled body. No draw-time docking estimate enters this measurement.
      const ray = new THREE.Raycaster(new THREE.Vector3(x, sill, -side * 15), new THREE.Vector3(0, 0, side));
      const hit = ray.intersectObject(mesh)[0];
      expect(hit, type.id + ' side ' + side).toBeDefined();
      expect(new THREE.Vector3(tip.x, tip.height, -tip.y).distanceTo(hit.point)).toBeLessThan(0.002);
      expect(Math.hypot(tip.x - cab.x, tip.y - cab.y)).toBeCloseTo(sillPlateLength(type), 6);
    }
  }
  material.dispose();
});

it('deploys the plate at the last part of docking and retracts it when doors close, for either bridge rendering', () => {
  const sim = new Sim(layout, { seed: 7, startTime: 8 * 3600 });
  const lines = bridgeLines(layout);
  const plane = sim.airside.aircraft.find((a) => a.phase === 'parked' && !a.visit.doorsClosed && lines.some((l) => l.stand === a.visit.stand))!;
  const line = lines.find((l) => l.stand === plane.visit.stand)!;
  const end = { ...line.end, stand: line.stand, height: line.rotundaHeight };
  const walk = dockedWalkway(line, plane), sill = walk.at(-1)!, cab = walk.at(-2)!;
  for (const models of [new Map(), loadModelsFromDisk(Object.values(BRIDGE_PARTS))]) {
    const bridge = new BridgeLayer([end], models);
    const plate = bridge.group.getObjectByName('jet-bridge-sill-plates') as THREE.InstancedMesh;
    const panels = bridge.group.getObjectByName('jet-bridge-sill-shoulders') as THREE.InstancedMesh;
    const matrix = new THREE.Matrix4();
    plane.visit.onBlockAt = 0;
    plane.visit.doorsClosed = false;
    bridge.update([], 0);
    bridge.update([plane], 30);
    expect(plate.count).toBe(0);
    expect(panels.count).toBe(0);
    bridge.update([plane], 38);
    expect(plate.count).toBe(1);
    expect(panels.count).toBe(1);
    plate.getMatrixAt(0, matrix);
    const span = new THREE.Vector3().setFromMatrixScale(matrix).x;
    expect(span).toBeGreaterThan(0);
    expect(span).toBeLessThan(sillPlateLength(plane.type));
    bridge.update([plane], 40);
    plate.getMatrixAt(0, matrix);
    const at = (n: number) => new THREE.Vector3(n, 0, 0).applyMatrix4(matrix);
    expect(at(0).distanceTo(new THREE.Vector3(cab.x, cab.height, -cab.y))).toBeLessThan(0.001);
    expect(at(1).distanceTo(new THREE.Vector3(sill.x, sill.height, -sill.y))).toBeLessThan(0.001);
    plane.visit.doorsClosedAt = 40;
    plane.visit.doorsClosed = true;
    bridge.update([plane], 41);
    expect(plate.count).toBe(0);
    expect(panels.count).toBe(0);
  }
});

it('supports soles and trailing cases across both jambs without a coplanar lip or panels through the hull', () => {
  const ends = [-1, 1].map(side => ({ stand: String(side), x0: 0, y0: 12 * side, x1: 12, y1: 12 * side, height: 4 }));
  const bridge = new BridgeLayer(ends);
  const moving = bridge.group.children.filter((m): m is THREE.InstancedMesh => m instanceof THREE.InstancedMesh && m.name.startsWith('jet-bridge-sill-'));
  const ray = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, -1, 0), 0, 0.15);
  for (const type of Object.values(AIRCRAFT)) for (const side of [-1, 1]) {
    const plane = new Aircraft(1, { stand: String(side), onBlockAt: 0, doorsClosed: false, doorsClosedAt: -Infinity } as Visit, type, AIRLINES[0]);
    plane.phase = 'parked';
    bridge.update([plane], 40);
    for (const m of moving) m.computeBoundingSphere();
    const face = doorFor(plane, 0, side * 12);
    const { x, sill } = airframe(type).doors.front;
    const height = (offset: number, reach: number) => {
      ray.ray.origin.set(x + offset, sill + 0.1, -face.y + side * reach);
      return ray.intersectObjects(moving, false)[0]?.point.y;
    };
    // The opening runs 530 mm each way. A case pulled round the corner can
    // track 660 mm from the centre, but only while still outside the skin.
    for (const offset of [-1.4, -0.66, -0.531, -0.529, -0.45, 0, 0.45, 0.529, 0.531, 0.66, 1.4]) {
      const panel = Math.abs(offset) > 0.53;
      const depth = panel ? 0.4 : sillPlateLength(type);
      for (const reach of [0.001, depth / 2, depth - 0.001]) {
        const y = height(offset, reach) ?? -Infinity;
        expect(y, type.id + ' deck ' + offset + ' at ' + reach).toBeGreaterThan(sill + 0.0005);
        expect(y).toBeLessThan(sill + 0.0064);
      }
      if (panel) expect(height(offset, 0.41)).toBeUndefined();
    }
  }
});

it('derives the moving drum position from event times on its first frame, after a seek, and on early reversal', () => {
  const end = { stand: 'X', x0: 0, y0: 12, x1: 18, y1: 12, height: 4.1 };
  const plane = new Aircraft(1, { stand: 'X', onBlockAt: 100, doorsClosedAt: -Infinity, doorsClosed: false } as Visit, AIRCRAFT.A320, AIRLINES[0]);
  plane.phase = 'parked';
  for (const models of [new Map(), loadModelsFromDisk(Object.values(BRIDGE_PARTS))]) {
    const mk = () => new BridgeLayer([end], models);
    const read = (layer: BridgeLayer, now: number): THREE.Vector3 => {
      layer.update([plane], now);
      const cab = layer.group.getObjectByName(models.size ? 'jet-bridge-cabs' : 'jet-bridge-fallback-cabs') as THREE.InstancedMesh;
      const m = new THREE.Matrix4();
      cab.getMatrixAt(0, m);
      return new THREE.Vector3(models.size ? JET_BRIDGE.drum : -(JET_BRIDGE.door - JET_BRIDGE.drum) / 2, 0, 0).applyMatrix4(m).setY(0);
    };
    plane.visit.doorsClosed = false;
    const rest = read(mk(), 100), reached = read(mk(), 140);
    const position = (fraction: number) => rest.clone().lerp(reached, fraction);
    expect(rest.distanceTo(reached)).toBeGreaterThan(1);
    const jumping = mk();
    expect(read(jumping, 105).distanceTo(position(0.125))).toBeLessThan(0.001);
    plane.visit.doorsClosed = true;
    plane.visit.doorsClosedAt = 1000;
    expect(read(jumping, 1005).distanceTo(position(0.875))).toBeLessThan(0.001);
    expect(read(mk(), 1005).distanceTo(position(0.875))).toBeLessThan(0.001);
    expect(read(jumping, 1060).distanceTo(rest)).toBeLessThan(0.001);
    plane.visit.doorsClosedAt = 119;
    expect(read(jumping, 121).distanceTo(position(17 / 40))).toBeLessThan(0.001);
  }
});

it.each(['dataset', 'fallback'])('opens only the docked forward doorway and connects its cabin floor on both sides with %s aircraft', (source) => {
  const models = source === 'dataset' ? loadModelsFromDisk(['narrow-body-airliner-619183','widebody-airliner-ae0a5a','double-deck-airliner']) : new Map();
  const ends = [-1,1].map(side => ({ stand: String(side), x0: 0, y0: 12 * side, x1: 12, y1: 12 * side, height: 4 }));
  const layer = new AircraftLayer(models, ends);
  const ray = new THREE.Raycaster();
  for (const type of Object.values(AIRCRAFT)) {
    const { x, sill } = airframe(type).doors.front;
    for (const side of [-1,1]) {
      const plane = new Aircraft(1, { stand: String(side), onBlockAt: 80, doorsClosedAt: -Infinity, doorsClosed: false } as Visit, type, AIRLINES[0]);
      plane.phase = 'parked';
      const other = new Aircraft(2, { ...plane.visit, stand: 'remote' }, type, AIRLINES[0]);
      other.phase = side === 1 ? 'parked' : 'taxiIn';
      other.py = other.y = 100;
      const render = (now: number) => {
        layer.update([plane, other], 1, null, now);
        return layer.group.children.filter((o): o is THREE.InstancedMesh => o instanceof THREE.InstancedMesh && !!o.count);
      };
      let drawn = render(119.9);
      const hit = (at: THREE.Vector3, direction: THREE.Vector3) => {
        ray.set(at, direction);
        ray.far = 4;
        for (const mesh of drawn) mesh.computeBoundingSphere();
        return ray.intersectObjects(drawn, false)[0];
      };
      const radius = frontSillRadius(type);
      const inward = new THREE.Vector3(0, 0, side);
      const at = (offset: number, height: number) => new THREE.Vector3(x + offset, sill + height, -side * (radius + 0.65));
      const closed = hit(at(0, 0), inward);
      expect(closed, type.id + ' closed sill').toBeDefined();
      expect(Math.abs(closed.point.z + side * radius), type.id + ' sill reach').toBeLessThan(0.002);
      const sealed = hit(at(0, 1), inward);
      expect(sealed.distance).toBeLessThan(1);
      drawn = render(120);
      for (const dx of [-0.40, 0, 0.40]) for (const h of [0.11, 0.96, 1.82]) {
        const first = hit(at(dx, h), inward);
        expect(first?.distance ?? Infinity, type.id + ' body clearance').toBeGreaterThan(1.23);
      }
      for (const along of [-1, 1]) {
        const angled = new THREE.Vector3(along, 0, side).normalize();
        const jamb = hit(at(-along * 0.65, 1.12), angled);
        expect(jamb?.point.x, type.id + ' curved doorway reveal').toBeCloseTo(x + along * 0.53, 3);
      }
      const floor = hit(new THREE.Vector3(x, sill + 0.15, -side * (radius - 0.2)), new THREE.Vector3(0,-1,0));
      expect(floor?.point.y, type.id + ' level cabin floor').toBeCloseTo(sill, 4);
      const opposite = at(0, 1); opposite.z *= -1;
      expect(hit(opposite, inward.clone().negate()).distance).toBeLessThan(1);
      const taxi = at(0, 1); taxi.z -= 100;
      expect(hit(taxi, inward).distance).toBeCloseTo(sealed.distance, 4);
      expect(layer.pick(ray)?.id).toBe(other.id);
      // Halo of the opening and both sides of any airborne aircraft are still the original skin.
      expect(hit(at(0.72, 1), inward).distance).toBeLessThan(1);
      expect(layer.pick(ray)?.id).toBe(plane.id);
      plane.visit.doorsClosed = true;
      plane.visit.doorsClosedAt = 150;
      drawn = render(150);
      expect(hit(at(0, 1), inward).distance).toBeCloseTo(sealed.distance, 4);
      plane.visit.doorsClosed = false;
      plane.phase = 'climb';
      drawn = render(300);
      expect(hit(at(0, 1), inward).distance).toBeCloseTo(sealed.distance, 4);
    }
  }
});
