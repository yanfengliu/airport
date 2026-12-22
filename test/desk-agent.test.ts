import { expect, it } from 'vitest';
import { Sim } from '../src/sim/sim.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

it('turns check-in agents towards their customers at opening and after walking to a new counter', () => {
  const sim = new Sim(loadLayoutFromDisk(), { seed: 7, startTime: 30600, people: true, roads: false });
  const t = sim.terminals!, p = t.people;
  const original = new Set<number>();
  let walked = 0, occupied = 0, transfer = 0;
  for (const later of [false, true]) {
    if (later) sim.run(120);
    for (const { key } of t.postHolders()) {
      const id = t.workerAt(key);
      if (id < 0) continue;
      const post = t.placeOfPost(key)!, place = post.place;
      const desk = t.checkinDesk(id, p.serial[id]);
      if (place.kind !== 'checkin') {
        expect(desk).toBeUndefined();
        continue;
      }
      expect(desk).toBe(t.queues.get(place.id)!.servers[post.server]);
      expect(t.checkinDesk(id, p.serial[id] + 1)).toBeUndefined();
      const dx = desk!.x - p.x[id], dy = desk!.y - p.y[id];
      expect(Math.cos(Math.atan2(dy, dx) - p.facing[id]), key).toBeGreaterThan(.999999);
      expect(Math.hypot(dx, dy), key).toBeCloseTo(2.005, 3);
      if (!later) original.add(p.serial[id]);
      else if (!original.has(p.serial[id])) walked++;
      if (desk!.arrived && desk!.serving >= 0) occupied++;
      if (t.plan.recheck.some(r => r.id === place.id)) transfer++;
    }
  }
  expect(original.size).toBeGreaterThan(30);
  expect(walked).toBeGreaterThan(0);
  expect(occupied).toBeGreaterThan(0);
  expect(transfer).toBeGreaterThan(0);
}, 90000);
