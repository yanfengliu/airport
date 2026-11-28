import * as THREE from 'three';
import { expect, it } from 'vitest';
import { BridgeLayer } from '../src/render/dynamic/bridge-layer.ts';
import { buildBridges } from '../src/render/static/bridges.ts';
import { bridgeLines, dockedWalkway } from '../src/shared/jet-bridge.ts';
import { Aircraft, standPath } from '../src/sim/airside/aircraft.ts';
import { fuselageAt, newFuselage } from '../src/sim/airfield/path.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';
import { Sim } from '../src/sim/sim.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

it('carries the full walking width across both fallback swivel landings', () => {
  const layout = loadLayoutFromDisk(), sim = new Sim(layout, { seed: 7, startTime: 28800 });
  const down = new THREE.Vector3(0, -1, 0);
  const faults: string[] = [];
  for (const line of bridgeLines(layout).filter(l => ['D3', 'E3', 'B20'].includes(l.stand))) {
    const fixed = buildBridges(layout, new Map(), [line]);
    const moving = new BridgeLayer(fixed.ends);
    const type = AIRCRAFT.A320;
    const path = standPath(sim.airside.net, line.stand, type.length)!;
    const reference = sim.airside.aircraft[0];
    const airplane = new Aircraft(0, { ...reference.visit, stand: line.stand, doorsClosed: false, onBlockAt: 0 }, type, reference.airline);
    Object.assign(airplane, fuselageAt(path, path.total, newFuselage()), { phase: 'parked' });
    moving.update([airplane], 300);
    const surfaces: THREE.Mesh[] = [];
    for (const group of [fixed.group, moving.group]) group.traverseVisible(object => {
      if (object instanceof THREE.InstancedMesh) object.computeBoundingSphere();
      if (object instanceof THREE.Mesh) surfaces.push(object);
    });
    const [back, front] = dockedWalkway(line, airplane).slice(-5);
    const heading = Math.atan2(front.y - back.y, front.x - back.x);
    const dx = Math.cos(heading), dy = Math.sin(heading);
    for (const joint of [back, front]) {
      for (const side of [-1.29, -0.8, -0.31, 0, 0.31, 0.8, 1.29]) {
        for (let cm = -65; cm <= 65; cm++) {
          const along = cm / 100;
          const origin = new THREE.Vector3(joint.x + dx * along - dy * side, joint.height + 0.16, -(joint.y + dy * along + dx * side));
          if (!new THREE.Raycaster(origin, down, 0, 0.26).intersectObjects(surfaces, false).length) {
            faults.push(`${line.stand} ${joint === back ? 'rotunda' : 'cab'} ${side} m across, ${cm} cm along`);
            break;
          }
        }
      }
    }
  }
  expect(faults).toEqual([]);
});
