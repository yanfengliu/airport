// Track the whole family through each real reader, including those across a room
// from the gate. A clear leader's centreline alone misses elbows and trailing children.
import { Mesh, Vector3, type Object3D } from 'three';
import { expect, it, vi } from 'vitest';
import { memberOnTurn, turningParty } from '../src/render/dynamic/bridge-formation.ts';
import { buildInteriors } from '../src/render/static/interiors.ts';
import { bridgeLines } from '../src/shared/jet-bridge.ts';
import { Aircraft } from '../src/sim/airside/aircraft.ts';
import { Obstacles } from '../src/sim/behaviour/walking/obstacles.ts';
import { Sim } from '../src/sim/sim.ts';
import { withinAny } from '../src/sim/terminal/fittings.ts';
import { ACT } from '../src/sim/terminal/people.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { ROUND_OUT, TURN_IN, wayFromServer, wayToServer } from '../src/sim/terminal/queue.ts';
import { standInCanvases } from './helpers/canvas.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

// Intersect the actual triangles with a horizontal plane. This allows sweeping a
// whole disc down each leg, including the endpoints where a ray can miss the jamb.
function section(scene: Object3D, height: number): Obstacles {
  const edges = new Obstacles();
  for (const part of ['walls', 'glass', 'own']) {
    const mesh = scene.getObjectByName('interior-up-' + part) as Mesh;
    const { index, attributes: { position } } = mesh.geometry;
    const v = [new Vector3(), new Vector3(), new Vector3()];
    const old = edges.version;
    for (let i = 0; i < (index?.count ?? position.count); i += 3) {
      for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(position, index ? index.getX(i + k) : i + k).applyMatrix4(mesh.matrixWorld);
      let first = true, ax = 0, ay = 0;
      for (let k = 0; k < 3; k++) {
        const a = v[k], b = v[(k + 1) % 3];
        if ((a.y < height) === (b.y < height)) continue;
        const f = (height - a.y) / (b.y - a.y);
        const x = a.x + f * (b.x - a.x), y = -a.z - f * (b.z - a.z);
        if (first) { ax = x; ay = y; first = false; }
        else edges.add(ax, ay, x, y);
      }
    }
    expect(edges.version, part + ' at ' + height).toBeGreaterThan(old);
  }
  return edges;
}

it('keeps all reader approaches and family turns inside the terminal and clear of the fitted doorways', () => {
  const layout = loadLayoutFromDisk(), sim = new Sim(layout, { seed: 7, startTime: 0, people: true });
  const t = sim.terminals!, p = t.people, seed = sim.airside.aircraft[0];
  const lines = bridgeLines(layout);
  const floor = lines[0].threshold.height;
  standInCanvases();
  let hall: Object3D;
  try {
    hall = buildInteriors(layout, t, new Map()).departures;
    hall.updateMatrixWorld(true);
  } finally {
    vi.unstubAllGlobals();
  }
  const shoulder = section(hall, floor + 1.12), leg = section(hall, floor + 0.35);
  const readers = t.fittings.items.filter(f => f.kind === 'reader');
  const base = new Obstacles();
  const inside = withinAny(layout.terminals.buildings.map(b => b.poly));
  for (const f of readers) {
    const ux = Math.cos(f.heading), uy = Math.sin(f.heading);
    const at = (u: number, v: number) => [f.x + ux * u - uy * v, f.y + uy * u + ux * v] as const;
    const a = f.length / 2, b = f.width / 2;
    for (const sign of [-1, 1]) {
      for (const side of [-1, 1]) expect(inside(...at(sign * (a + 0.02), side * (b + 0.02)))).toBe(true);
      base.add(...at(-a, b * sign), ...at(a, b * sign));
      base.add(...at(a * sign, -b), ...at(a * sign, b));
    }
  }
  const faults = new Set<string>();
  let lanes = 0, next = -1;
  for (const { stand, threshold } of lines) {
    expect(threshold.height).toBe(floor);
    const gate = t.plan.holdroom.get(stand)!, queue = t.queues.get(gate.id)!;
    // The first stretch behind the ropes is fixed. Before the line can bend
    // around an obstacle people clipped partitions at A10, F5 and F6.
    const outside = { x: 0, y: 0, dx: 0, dy: 0 };
    queue.spotAt(queue.roped + TURN_IN + ROUND_OUT, outside);
    const { x, y } = queue.entrance;
    expect(Math.hypot(outside.x - x, outside.y - y), stand).toBeCloseTo(TURN_IN + ROUND_OUT, 4);
    if (leg.within(x, y, outside.x, outside.y, 0.12) || shoulder.within(x, y, outside.x, outside.y, 0.26)) faults.add(stand + ' at queue entrance');
    const agents = t.staffWayOf(gate);
    expect(agents.makeshift, stand).toBe(false);
    if (stand === 'A11') {
      const path = agents.ways[1];
      expect(path.length).toBeGreaterThan(1);
      for (let i = 1; i < path.length; i++) {
        expect(p.obstacles![FLOOR.airside].within(...path[i - 1], ...path[i], 0.3)).toBe(false);
      }
    }
    const parking = layout.airfield.stands.find(s => s.id === stand)!;
    const visit = { ...seed.visit, stand, id: next--, aircraft: next--, onBlockAt: 0, doorsClosed: false, outboundCancelled: false, boardingOpen: true, etd: 50000 };
    const plane = new Aircraft(visit.aircraft, visit, seed.type, seed.airline);
    plane.phase = 'parked';
    plane.x = parking.x; plane.y = parking.y; plane.heading = parking.heading;
    sim.airside['byId'].set(plane.id, plane);
    sim.airside.book.visits.set(visit.id, visit);
    const passage = t.bridges.passage(visit, 300)!;
    expect(passage.boarding[0]).toMatchObject({ x: threshold.x, y: threshold.y });
    for (const [lane, s] of queue.servers.entries()) {
      const name = stand + '.' + lane;
      const check = (x: number, y: number, u: number, v: number) => {
        if (base.within(x, y, u, v, 0.12)) faults.add(name + ' by reader');
        if (leg.within(x, y, u, v, 0.12)) faults.add(name + ' at knee');
        if (shoulder.within(x, y, u, v, 0.26)) faults.add(name + ' at shoulder');
      };
      for (const path of [...wayToServer(queue, s), ...wayFromServer(s)]) check(...path);
      t['now'] = 300 + 200 * lanes++;
      for (const server of queue.servers) [server.open, server.attended] = [server === s, true];
      const id = t['addParty'](1, FLOOR.airside, s.x, s.y, 4, visit);
      t['atGate'](id, visit);
      let min = Infinity, speed = 0, frames = 0, held = 0, leaving = 0;
      let prev: ReturnType<typeof memberOnTurn>[] | undefined;
      for (let k = 0; k < 400; k++) {
        t['now'] += 0.5;
        p.step(t['now'], 0.5, id, p.capacity);
        p.stepQueues(t['now']);
        if (p.boardingScan(id)) held++;
        if (p.act[id] === ACT.exit) leaving++;
        // Include every interpolation frame of the change from scanning to
        // walking out. A gap here let a whole family swap formation twice.
        if (!p.readerWalk(id) && !held) continue;
        if (p.bridge[id] && Math.hypot(p.x[id] - threshold.x, p.y[id] - threshold.y) > 4.1) break;
        if (!p.bridge[id] && (!frames || p.act[id] === ACT.exit && leaving === 1)) {
          const path = t.plannedPath(id);
          expect(path.some(v => Math.hypot(v.x - threshold.x, v.y - threshold.y) < 0.02), name).toBe(true);
          expect(path.at(-1)!.floor, name).toBe(-1);
        }
        for (let j = 0; j < 10; j++) {
          const a = j / 10, x = p.px[id] + a * (p.x[id] - p.px[id]), y = p.py[id] + a * (p.y[id] - p.py[id]);
          const turn = turningParty(p, id, x, y, a);
          if (!turn) throw new Error(name + ' broke file during action ' + p.act[id]);
          const feet = Array.from({ length: 4 }, (_, m) => memberOnTurn(turn, m, 4));
          for (const [m, pt] of feet.entries()) {
            for (let n = 0; n < m; n++) min = Math.min(min, Math.hypot(pt.x - feet[n].x, pt.y - feet[n].y, pt.feet - feet[n].feet));
            if (!prev) continue;
            const before = prev[m];
            speed = Math.max(speed, 20 * Math.hypot(pt.x - before.x, pt.y - before.y));
            if (!p.bridge[id]) check(before.x, before.y, pt.x, pt.y);
          }
          prev = feet;
          frames++;
        }
      }
      expect(Boolean(p.bridge[id]), name).toBe(true);
      expect(held, name).toBeGreaterThan(1);
      expect(leaving, name).toBeGreaterThan(0);
      expect(frames, name).toBeGreaterThan(30);
      expect(min, name).toBeGreaterThan(0.45);
      expect(speed, name).toBeLessThan(2);
      t.bridges.finish(id);
      p.remove(id);
    }
  }
  expect(lanes).toBeGreaterThan(200);
  expect(readers).toHaveLength(lanes);
  expect([...faults]).toEqual([]);
});
