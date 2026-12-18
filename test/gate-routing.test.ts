import { expect, it } from 'vitest';
import { CONFIG } from '../src/sim/config.ts';
import { Sim } from '../src/sim/sim.ts';
import { POSE, STEP } from '../src/sim/terminal/people.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

it('takes a gate change through the openings at E, around the A piers and clear of the rope at G4', () => {
  const start = 6.5 * 3600, floor = FLOOR.airside;
  const sim = new Sim(loadLayoutFromDisk(), { seed: 7, startTime: start, people: true, visitsPerDay: 4 });
  const t = sim.terminals!, p = t.people, walls = p.obstacles![floor];
  const v = [...sim.airside.book.visits.values()].find(x => !x.boardingOpen && !x.doorsClosed && !x.outboundCancelled && !t['partiesOf'].has(x.id))!;
  v.etd = v.std = start + 10800;
  t['partiesOf'].set(v.id, new Set());
  // Replay the two directions past Sankaku, two straight approaches to a
  // reader and seat approaches. Keep the G4 crossing at its recorded Float32
  // position and pace. Its segment just cleared the tip, the step did not.
  type Walk = [to: string, x: number, y: number, entry?: [number, number], seed?: number, speed?: number];
  const walks: Walk[] = [
    ['B26', -1006.25, -41.25], ['F22', -971.25, -43.75], ['E3', -1006.25, -41.25],
    ['E2', -971.25, -43.75, [-1007.52, -45.212]],
    ['A11', -1311.25, -803.75], ['A1', -1218.75, -553.75],
    ['A11', -1316.25, -821.25, [-1327.999, -810.857]],
    ['B26', -1411.6280517578125, -161.7989959716797, undefined, 10058, 1.1725916862487793],
  ];
  // A11 shares rows with neighbours across the rope line. The final
  // connection to the entry point can be blocked even in the goal cell.
  const entries: [number, number][] = [[-1320.567, -817.961], [-1319.132, -815.227], [-1322.848, -825.63]];
  for (const [x, y] of [
    [-1316.25, -821.25], [-1318.75, -821.25], [-1318.75, -823.75], [-1308.75, -823.75],
    [-1307.6, -805.51], [-1319.344, -821.277], [-1316.502, -820.724], [-1319.731, -823.606],
  ]) for (const entry of entries) walks.push(['A11', x, y, entry]);
  for (const [stand, x, y, entry, seed = 25700, speed = 1.25] of walks) {
    t['now'] = start;
    v.stand = stand;
    const gate = t['holdroomOf'](v)!, field = t['gateField'](gate);
    const id = t['addParty'](1, floor, x, y, 1, v, { speed, colour: 1, seed });
    if (entry) {
      const points = p['entries'];
      let seat = -1;
      for (let i = 0; i < points.length; i += 2) {
        if (Math.hypot(points[i] - entry[0], points[i + 1] - entry[1]) < 0.02) seat = i / 2;
      }
      expect(seat).toBeGreaterThanOrEqual(0);
      p.seat[id] = seat;
      t['seatHolder'][seat] = id;
      p.setScript(id, [STEP.sit, seat, STEP.until, t['signalOf'](v), STEP.walk, field, STEP.queue, t['queueAt'](gate), STEP.notify, 2]);
    } else t['walkToGate'](id, v, gate);
    let arrived = false, distance = 0;
    const before = p.forced, cuts: number[][] = [];
    for (let elapsed = 0; elapsed < 2600 && !arrived; elapsed += CONFIG.dt) {
      const aim = p['aim'][id];
      t['now'] += CONFIG.dt;
      p.step(t['now'], CONFIG.dt, id, p.capacity);
      const ax = p.px[id], ay = p.py[id], bx = p.x[id], by = p.y[id];
      const step = Math.hypot(bx - ax, by - ay);
      distance += step;
      // A sitter's last movement crosses their own seat front.
      if (step && aim !== -2 && p['aim'][id] !== -2 && walls.crosses(ax, ay, bx, by)) cuts.push([ax, ay, bx, by]);
      arrived = entry ? p.pose[id] === POSE.sitting : p['pc'][id] > 0;
    }
    const route = x + ',' + y + ' to ' + stand + (entry ? ' seat at ' + entry : '');
    expect(arrived, route).toBe(true);
    const [gx, gy] = entry ?? [p['fieldGoal'][field * 2], p['fieldGoal'][field * 2 + 1]];
    expect(Math.hypot(p.x[id] - gx, p.y[id] - gy), route).toBeLessThan(entry ? 0.8 : 16);
    expect(cuts, route).toEqual([]);
    expect(p.forced, route).toBe(before);
    // 50.5–54.3 m around the long partition depending on the walker's lane-side draw.
    // Rejoining at the original blocked step instead of beyond it gave an avoidable 9 m return (> 58 m).
    if (stand === 'A11' && !entry) expect(distance).toBeLessThan(55);
    if (entry && entries.includes(entry) && Math.hypot(x - entry[0], y - entry[1]) < CONFIG.walking.lineNear) {
      // The full loop around the rope heads and into a chair is 28–37 m.
      expect(distance, route).toBeLessThan(37.5);
    }
    p.remove(id);
    t['partiesOf'].get(v.id)!.delete(id);
    t['gatePlans'].delete(v);
  }
});
