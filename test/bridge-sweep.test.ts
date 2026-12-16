import * as THREE from 'three';
import { expect, it } from 'vitest';
import { BridgeLayer } from '../src/render/dynamic/bridge-layer.ts';
import { BRIDGE_PARTS, buildBridges } from '../src/render/static/bridges.ts';
import { hull } from '../src/shared/airframe.ts';
import { outline, polygonGap } from '../src/shared/footprint.ts';
import { bridgeLines, BRIDGE_SHORTEST, BRIDGE_TRAVEL_SECONDS, JET_BRIDGE } from '../src/shared/jet-bridge.ts';
import { fuselageAt, newFuselage } from '../src/sim/airfield/path.ts';
import { standPath, type Aircraft } from '../src/sim/airside/aircraft.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';
import { Sim } from '../src/sim/sim.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

it('holds the cab clear of noses and fixed links through each extension without folding the drum onto the pivot', () => {
  const layout = loadLayoutFromDisk(), sim = new Sim(layout, { seed: 7, startTime: 4 * 3600 });
  const models = loadModelsFromDisk(Object.values(BRIDGE_PARTS));
  const vertices = models.get(BRIDGE_PARTS.cab)!.geometry.getAttribute('position');
  // The rigid cab alone. The separate floor plate is supposed to touch the door.
  const local = hull(Array.from({ length: vertices.count }, (_, i): [number, number] => [vertices.getX(i), vertices.getZ(i)]));
  const matrix = new THREE.Matrix4(), p = new THREE.Vector3();
  const links = bridgeLines(layout).flatMap(line => line.fixed);
  const faults = new Set<string>();
  // Even an alternate or remote stand can use its own line while the adjacent bridge
  // is stowed. In particular the nose at R72 must clear C9's parked cab.
  const parked = [...sim.usableStands].flatMap(([id, span]) => Object.values(AIRCRAFT).flatMap(type => {
    if (type.span > span + 0.5) return [];
    const path = standPath(sim.airside.net, id, type.length)!;
    const pose = fuselageAt(path, path.total, newFuselage());
    // In plan only the fuselage is a reliable obstruction. The stowed cab can be above
    // the E175's wing at F17 or F21 with over half a metre of vertical clearance.
    return [{ id, type, pose, body: outline(type, pose.x, pose.y, pose.heading)[0] }];
  }));
  let pairs = 0;
  for (const end of buildBridges(layout, models).ends) {
    const span = sim.usableStands.get(end.stand);
    if (span === undefined) continue;
    const moving = new BridgeLayer([end], models);
    const mesh = moving.group.getObjectByName('jet-bridge-cabs') as THREE.InstancedMesh;
    const near = links.filter(l => Math.hypot(l.x0 - end.x0, l.y0 - end.y0) < l.length + 100);
    let checkedStow = false;
    for (const type of Object.values(AIRCRAFT)) {
      if (type.span > span + 0.5) continue;
      const path = standPath(sim.airside.net, end.stand, type.length)!;
      const pose = fuselageAt(path, path.total, newFuselage());
      const aircraft = { ...pose, type, phase: 'parked', visit: { stand: end.stand, doorsClosed: false, onBlockAt: 0 } } as unknown as Aircraft;
      const [body] = outline(type, pose.x, pose.y, pose.heading);
      const label = end.stand + ' ' + type.id;
      pairs++;
      for (let t = 0; t <= BRIDGE_TRAVEL_SECONDS; t++) {
        moving.update([aircraft], t);
        mesh.getMatrixAt(0, matrix);
        p.set(JET_BRIDGE.drum, 0, 0).applyMatrix4(matrix);
        if (Math.hypot(p.x - end.x0, -p.z - end.y0) < BRIDGE_SHORTEST - 0.001) faults.add(label + ' folds into the joint');
        const cab: number[] = [];
        for (let i = 0; i < local.length; i += 2) {
          p.set(local[i], 0, local[i + 1]).applyMatrix4(matrix);
          cab.push(p.x, -p.z);
        }
        if (!checkedStow && t === 0) {
          for (const other of parked) {
            if (Math.hypot(other.pose.x - p.x, other.pose.y + p.z) > 65) continue;
            if (polygonGap(other.body, cab) === 0) faults.add(end.stand + ' stows across ' + other.id + ' ' + other.type.id);
          }
          checkedStow = true;
        }
        if (polygonGap(body, cab) <= 0) faults.add(label + ' touches the nose');
        for (const l of near) {
          if (polygonGap(cab, [l.x0, l.y0, l.x1, l.y1]) <= JET_BRIDGE.linkHalf) faults.add(label + ' sweeps a gallery');
        }
      }
    }
  }
  expect(pairs).toBeGreaterThan(600);
  expect([...faults]).toEqual([]);
});
