// A centreline-only test missed a wedge of open air on one side of the
// entrance and a bridge wall in the queue on the other side at B21.
import { DoubleSide, Group, Mesh, Raycaster, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { bridgeCutaway } from '../src/render/bridge-cutaway.ts';
import { BRIDGE_PARTS, buildBridges } from '../src/render/static/bridges.ts';
import { gateOpenings, GATE_DOOR_HALF } from '../src/shared/gate-openings.ts';
import { bridgeLines } from '../src/shared/jet-bridge.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const layout = loadLayoutFromDisk();
const lines = bridgeLines(layout);

it('keeps the return wall closed when the doorway ends at an outside corner', () => {
  const door = lines.find(line => line.stand === 'F22')!.threshold;
  const wall = layout.terminals.buildings.find(b => b.id === door.building)!.poly.outer;
  const i = door.edge;
  expect(gateOpenings([wall[i - 2], wall[i - 1], wall[i], wall[i + 1]], [door])).toEqual([]);
  expect(gateOpenings([wall[i], wall[i + 1], wall[i + 2], wall[i + 3]], [door])).toHaveLength(1);
});

it.each(['dataset', 'fallback'])('joins the %s deck across each full opening without bringing its sidewalls inside', source => {
  const models = source === 'dataset' ? loadModelsFromDisk(Object.values(BRIDGE_PARTS)) : new Map();
  const ray = new Raycaster(new Vector3(), new Vector3(0, -1, 0), 0, 0.72);
  const faults = new Set<string>();
  for (const line of lines) {
    const { threshold: door } = line;
    const ring = layout.terminals.buildings.find(b => b.id === door.building)!.poly.outer;
    const group = buildBridges(layout, models, [line]).group;
    const link = group.getObjectByName('jet-bridge-links') as Mesh;
    const cut = bridgeCutaway(group, new Group());
    const u = Math.cos(line.fixed[0].heading), v = Math.sin(line.fixed[0].heading);
    const { material } = link;
    if (Array.isArray(material)) throw Error('unexpected link material');
    material.side = DoubleSide;
    for (const inside of [true, false]) {
      cut(inside);
      let width = 0;
      for (let i = 0; i < ring.length; i += 2) {
        const j = (i + 2) % ring.length;
        const dx = ring[j] - ring[i], dy = ring[j + 1] - ring[i + 1];
        for (const [low, high] of gateOpenings([ring[i], ring[i + 1], ring[j], ring[j + 1]], [door])) {
          width += (high - low) * Math.hypot(dx, dy);
          for (let k = 0; k <= 40; k++) {
            const f = low + (high - low) * k / 40;
            const x = ring[i] + dx * f, y = ring[i + 1] + dy * f;
            // Leave the outer 3.4 cm to the jamb trim.
            if (Math.hypot(x - door.x, y - door.y) > GATE_DOOR_HALF - 0.034) continue;
            for (const offset of [-0.02, 0.012, 0.04]) {
              ray.ray.origin.set(x + offset * u, door.height + 0.25, -y - offset * v);
              const hit = ray.intersectObject(link, false)[0];
              const face = line.stand + (inside ? ' open' : ' roofed');
              if (offset < 0) {
                if (hit) faults.add(face + ' extends into the hall');
              } else if (!hit || Math.abs(hit.point.y - door.height) > 0.02) {
                faults.add(face + ' lacks floor at the sill');
              }
            }
          }
        }
      }
      expect(width, line.stand).toBeGreaterThan(2.15);
    }
    group.traverse(part => { if (part instanceof Mesh) part.geometry.dispose(); });
  }
  expect(lines.length).toBeGreaterThan(100);
  expect([...faults]).toEqual([]);
});
