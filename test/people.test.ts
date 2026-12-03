// People in the terminals over a busy morning: nobody goes missing from the books, security keeps
// up, bags get where they are going, staff are at work, a closed checkpoint's travellers go round,
// a shift hands over in person, staff coming and going by their staff doors, the trains carry
// people, and the same seed gives the same morning.
// Bound: one morning, 07:00 to 08:30 on seed 4, serves most of this (it was three mornings and a
// second pair for determinism until 1 December, 6.5 hours of simulation more for the same checks).
// The whole day, on another seed, is `node tools/sim/people.ts --start 04:00 --hours 24` (some two
// minutes), which test/day.test.ts runs: it judges the rates over a day, and this the same rates
// on the morning peak together with what the day does not ask: that there were people, bags and
// connections to judge at all, staff of every kind, and shops selling.

import { describe, expect, it } from 'vitest';
import { Sim } from '../src/sim/sim.ts';
import { insidePolygon } from '../src/sim/terminal/fittings.ts';
import { ROLE } from '../src/sim/terminal/people.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { percentile } from '../src/sim/behaviour/lines/waits.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { once } from './helpers/once.ts';

const layout = loadLayoutFromDisk();

/**
 * The morning these tests share, with Checkpoint C closed from the start or as it is: an hour and
 * a half from 07:00, and what the books said ten minutes in.
 */
const morningRun = (close: boolean) => {
  const sim = new Sim(layout, { seed: 4, startTime: 7 * 3600, people: true });
  const t = sim.terminals!;
  if (close) expect(t.setCheckpointClosed(t.plan.checkpoint.get('C')!.id, true)).toBeNull();
  sim.run(10 * 60);
  const early = { placed: t.stats.departing.placed, created: t.stats.departing.created };
  sim.run(80 * 60);
  return { sim, t, s: t.stats, here: t.audit(), early };
};
const morning = once(() => morningRun(false));
const closedMorning = once(() => morningRun(true));

describe('people in the terminals, over a morning', () => {
  it('accounts for everyone it creates', () => {
    const { s, here } = morning();
    expect(s.departing.created).toBeGreaterThan(5000);
    expect(s.arriving.created).toBeGreaterThan(1000);
    expect(s.departing.created - s.departing.boarded - s.departing.missed - s.departing.cancelled - here.departingHere - here.departingRiding).toBe(0);
    expect(s.arriving.created - s.arriving.left - here.arrivingHere).toBe(0);
  });

  it('boards almost everyone whose flight leaves', () => {
    const { s } = morning();
    expect(s.departing.boarded).toBeGreaterThan(3000);
    expect(s.departing.missed).toBeLessThan(0.02 * (s.departing.boarded + s.departing.missed));
  });

  it('places nobody part-way along after the start', () => {
    // At the start some are placed where they would be by now; after that, everyone comes in by a
    // door and goes through check-in and security, however close to departure they come.
    const { s, early } = morning();
    expect(early.placed).toBeGreaterThan(0);
    expect(s.departing.created - early.created).toBeGreaterThan(1000);
    expect(s.departing.placed).toBe(early.placed);
  });

  it('has passengers change planes airside, and almost all of them make their connection', () => {
    const { s } = morning();
    expect(s.connecting.created).toBeGreaterThan(50);
    expect(s.connecting.boarded).toBeGreaterThan(0);
    expect(s.connecting.boarded + s.connecting.missed).toBeLessThanOrEqual(s.connecting.created);
    expect(s.connecting.missed).toBeLessThan(0.02 * Math.max(50, s.connecting.boarded + s.connecting.missed));
  });

  it('keeps the wait at security under half an hour for 95 in 100', () => {
    const { t, s } = morning();
    expect(s.security.served).toBeGreaterThan(3000);
    // Those still in line when the morning ends count too, as if served now.
    expect(percentile(t.waitsWithLines('checkpoint'), 0.95)).toBeLessThan(30 * 60);
  });

  it('accounts for every bag, and mishandles fewer than one in a hundred', () => {
    const { t, s } = morning();
    const bags = s.bags;
    expect(bags.checked).toBeGreaterThan(2000);
    expect(bags.arrived).toBeGreaterThan(500);
    // Every checked bag has exactly one outcome, and every arriving one is collected, lost or still inside.
    expect(bags.pendingOutbound + bags.loaded + bags.leftBehind + bags.misrouted + bags.returned).toBe(bags.checked + bags.transferAccepted);
    expect(bags.collected + bags.lost + t.arrivingBagsInside()).toBe(bags.arrived);
    expect(bags.leftBehind + bags.misrouted + bags.lost).toBeLessThan(0.01 * (bags.checked + bags.transferAccepted + bags.arrived));
  });

  it('has staff of each kind at work, and shops taking money', () => {
    const { t, s } = morning();
    const roles = new Map<number, number>();
    for (let id = 0; id < t.people.high; id += 1) if (t.people.alive[id]) roles.set(t.people.role[id], (roles.get(t.people.role[id]) ?? 0) + 1);
    for (const role of [ROLE.security, ROLE.agent, ROLE.gate, ROLE.shop, ROLE.cleaner, ROLE.officer]) expect(roles.get(role) ?? 0).toBeGreaterThan(0);
    const takings = Object.values(s.takings).reduce((a, b) => a + b, 0);
    const concessions = t.concessionSummary();
    expect(takings).toBeGreaterThan(1000);
    expect(concessions.revenue).toBeCloseTo(takings, 2);
    expect(concessions.open).toBe(t.onPosts().filter((id) => t.people.role[id] === ROLE.shop).length);
    expect(concessions.unitsSold).toBeGreaterThan(100);
    expect(concessions.unitsDelivered).toBeGreaterThan(0);
  });
});

describe('a start after boarding has begun', () => {
  it('has the travellers of flights already boarding on board, not left to miss them', () => {
    // At 06:00 a first wave of flights leaves within minutes, their boarding begun before the start.
    const sim = new Sim(layout, { seed: 3, startTime: 6 * 3600, people: true });
    sim.run(1800);
    const s = sim.terminals!.stats.departing;
    expect(s.boarded).toBeGreaterThan(1000);
    expect(s.missed).toBeLessThan(0.02 * (s.boarded + s.missed));
  });
});

describe('a closed checkpoint', () => {
  // The same morning twice, with Checkpoint C open and with it closed from the start.
  const both = once(() => ({ open: morning().sim, closed: closedMorning().sim }));
  const queue = (sim: Sim, area: string) => sim.terminals!.queues.get(sim.terminals!.plan.checkpoint.get(area)!.id)!;

  it('empties its line and shuts its lanes', () => {
    const { open, closed } = both();
    expect(queue(closed, 'C').line.length).toBe(0);
    expect(queue(closed, 'C').openServers).toBe(0);
    expect(queue(closed, 'C').totalServed).toBeLessThan(queue(open, 'C').totalServed / 2);
  });

  it('sends its travellers through the next checkpoint, and loses nobody', () => {
    const { open, closed } = both();
    expect(queue(closed, 'D').totalServed).toBeGreaterThan(queue(open, 'D').totalServed);
    const s = closed.terminals!.stats.departing;
    const here = closed.terminals!.audit();
    expect(s.created - s.boarded - s.missed - s.cancelled - here.departingHere - here.departingRiding).toBe(0);
  });

  it('is refused when it would leave a concourse with no way through security', () => {
    const t = both().closed.terminals!;
    // C is already closed. With the D–E gallery, all the other areas can still reach D.
    for (const area of ['E', 'F', 'G', 'A', 'B']) expect(t.setCheckpointClosed(t.plan.checkpoint.get(area)!.id, true)).toBeNull();
    expect(t.setCheckpointClosed(t.plan.checkpoint.get('D')!.id, true)).toMatch(/No other way/);
  });
});

/**
 * The staff doors and walks of every place with posts, against the plan, each check its own: the
 * walls drawn inside and the outlines of the rooms closed to travellers, as plain segments, crossed
 * by no leg of a walk; no door in a piece of furniture or outside the buildings.
 */
function staffWays(t: NonNullable<Sim['terminals']>): { places: number; legs: number; makeshift: string[]; crossing: string[]; inFurniture: string[]; outside: string[] } {
  const walls: number[][] = [[], []];
  for (const w of t.plan.walls) for (let i = 2; i < w.pts.length; i += 2) walls[w.floor === 'arrivals' ? 0 : 1].push(w.pts[i - 2], w.pts[i - 1], w.pts[i], w.pts[i + 1]);
  for (const room of t.plan.closed) {
    const r = room.poly.outer;
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) walls[room.floor === 'arrivals' ? 0 : 1].push(r[j], r[j + 1], r[i], r[i + 1]);
  }
  const turn = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number => Math.sign((bx - ax) * (cy - ay) - (by - ay) * (cx - ax));
  const crosses = (ax: number, ay: number, bx: number, by: number, w: number[], k: number): boolean =>
    turn(ax, ay, bx, by, w[k], w[k + 1]) * turn(ax, ay, bx, by, w[k + 2], w[k + 3]) < 0 && turn(w[k], w[k + 1], w[k + 2], w[k + 3], ax, ay) * turn(w[k], w[k + 1], w[k + 2], w[k + 3], bx, by) < 0;
  const posted = t.plan.places.filter((pl) => ['checkin', 'checkpoint', 'customs', 'holdroom', 'shop', 'food'].includes(pl.kind));
  const out = { places: posted.length, legs: 0, makeshift: [] as string[], crossing: [] as string[], inFurniture: [] as string[], outside: [] as string[] };
  for (const place of posted) {
    const way = t.staffWayOf(place);
    if (way.makeshift) out.makeshift.push(place.name);
    const level = place.floor === FLOOR.arrivals ? 0 : 1;
    way.ways.forEach((walk, i) => {
      for (let k = 1; k < walk.length; k += 1) {
        out.legs += 1;
        const [[ax, ay], [bx, by]] = [walk[k - 1], walk[k]];
        for (let w = 0; w < walls[level].length; w += 4) if (crosses(ax, ay, bx, by, walls[level], w)) out.crossing.push(`${place.name}, post ${i}: (${ax.toFixed(1)}, ${ay.toFixed(1)}) to (${bx.toFixed(1)}, ${by.toFixed(1)})`);
      }
      const [x, y] = walk[0];
      for (const item of t.fittings.items) {
        if ((item.floor === FLOOR.arrivals) !== (place.floor === FLOOR.arrivals)) continue;
        const [c, s] = [Math.cos(item.heading), Math.sin(item.heading)];
        if (Math.abs((x - item.x) * c + (y - item.y) * s) < item.length / 2 + 0.25 && Math.abs(-(x - item.x) * s + (y - item.y) * c) < item.width / 2 + 0.25) out.inFurniture.push(`${place.name}, post ${i}: door in a ${item.kind}`);
      }
      if (!layout.terminals.buildings.some((building) => insidePolygon(building.poly, x, y))) out.outside.push(`${place.name}, post ${i}: door at (${x.toFixed(1)}, ${y.toFixed(1)})`);
    });
  }
  return out;
}

describe('staff through a change of shift', () => {
  // The 14:00 handover, every post and every member of staff at one looked at each tick from 13:55
  // to 14:03, while counters also open and close as their lines want. People are told apart by
  // their serial numbers: an index in the store may be someone new's by the next look.
  const handover = once(() => {
    const sim = new Sim(layout, { seed: 4, startTime: 13 * 3600 + 40 * 60, people: true });
    const t = sim.terminals!;
    const p = t.people;
    const staff = new Set<number>([ROLE.security, ROLE.agent, ROLE.officer, ROLE.gate, ROLE.shop]);
    const doorOf = (key: string): [number, number] => {
      const [placeId, server] = key.startsWith('shop:') ? [Number(key.slice(5)), 0] : key.split(':').map(Number);
      return t.staffWayOf(t.plan.places[placeId]).ways[server][0];
    };
    const look = () => new Map(t.postHolders().map((h) => [h.key, { holder: p.serial[h.holder], relief: h.relief >= 0 ? p.serial[h.relief] : -1, atPost: h.atPost }]));
    const serverOf = (key: string) => (key.startsWith('shop:') ? undefined : t.queues.get(Number(key.split(':')[0]))?.servers[Number(key.split(':')[1])]);
    sim.run(15 * 60);
    let last = look();
    const first = last;
    const seen = { handovers: 0, toOneAway: 0, leftByHolder: 0, created: 0, removed: 0, calls: 0, unattendedCalls: 0, opened: 0, closed: 0, closedServing: 0 };
    // Where each member of staff was last seen, and the post they last held or were coming to.
    const where = new Map<number, { x: number; y: number; key: string | undefined }>();
    const away: string[] = [];
    const keyOf = (now: ReturnType<typeof look>): Map<number, string> => new Map([...now].flatMap(([key, h]) => (h.relief >= 0 ? [[h.holder, key], [h.relief, key]] : [[h.holder, key]])));
    // Those already walking out when the watch begins are not known by their post: any staff door will do for them.
    const posted = t.plan.places.filter((pl) => ['checkin', 'checkpoint', 'customs', 'holdroom', 'shop', 'food'].includes(pl.kind));
    const doors = posted.flatMap((pl) => t.staffWayOf(pl).ways.map((way) => way[0]));
    const fromDoor = (x: number, y: number, key: string | undefined): number => (key ? Math.hypot(x - doorOf(key)[0], y - doorOf(key)[1]) : Math.min(...doors.map(([dx, dy]) => Math.hypot(x - dx, y - dy))));
    for (const [serial, key] of keyOf(last)) where.set(serial, { x: NaN, y: NaN, key });
    for (let id = 0; id < p.high; id += 1) if (p.alive[id] && staff.has(p.role[id])) where.set(p.serial[id], { x: p.x[id], y: p.y[id], key: where.get(p.serial[id])?.key });
    const serving = new Map<string, number>();
    for (const [placeId, q] of t.queues) q.servers.forEach((s, i) => serving.set(`${placeId}:${i}`, s.serving));
    for (let tick = 0; tick < 8 * 60 * 2; tick += 1) {
      sim.run(0.5);
      const now = look();
      for (const [key, h] of now) {
        const before = last.get(key);
        if (!before) seen.opened += 1;
        else if (before.holder !== h.holder) {
          seen.handovers += 1;
          if (!h.atPost) seen.toOneAway += 1;
        } else if (before.atPost && !h.atPost) seen.leftByHolder += 1;
      }
      for (const key of last.keys()) {
        if (now.has(key)) continue;
        seen.closed += 1;
        if ((serverOf(key)?.serving ?? -1) >= 0) seen.closedServing += 1;
      }
      for (const [placeId, q] of t.queues) {
        q.servers.forEach((s, i) => {
          const key = `${placeId}:${i}`;
          if (s.serving >= 0 && s.serving !== serving.get(key)) {
            seen.calls += 1;
            if (!now.get(key)?.atPost) seen.unattendedCalls += 1;
          }
          serving.set(key, s.serving);
        });
      }
      const posts = keyOf(now);
      const alive = new Set<number>();
      for (let id = 0; id < p.high; id += 1) {
        if (!p.alive[id] || !staff.has(p.role[id])) continue;
        const serial = p.serial[id];
        alive.add(serial);
        const was = where.get(serial);
        const key = posts.get(serial) ?? was?.key;
        if (!was) {
          // New since the last look, half a second's walk at most from the door of the post they come to.
          seen.created += 1;
          if (!key || !(fromDoor(p.x[id], p.y[id], key) < 0.7)) away.push(`#${serial} created for ${key} at ${p.x[id].toFixed(1)}, ${p.y[id].toFixed(1)}`);
        }
        where.set(serial, { x: p.x[id], y: p.y[id], key });
      }
      for (const [serial, was] of where) {
        if (alive.has(serial)) continue;
        // Gone since the last look: they were standing in the door of the post they last held.
        seen.removed += 1;
        if (!(fromDoor(was.x, was.y, was.key) < 0.05)) away.push(`#${serial} removed after ${was.key} at ${was.x.toFixed(1)}, ${was.y.toFixed(1)}`);
        where.delete(serial);
      }
      last = now;
    }
    const kept = [...first].filter(([key]) => last.has(key));
    return { seen, away, kept: kept.length, rehanded: kept.filter(([key, h]) => last.get(key)!.holder !== h.holder).length, ...staffWays(t) };
  });

  it('finds every place with posts a staff door on its floor, with a walk to each post through no wall', () => {
    const { places, legs, makeshift, crossing, inFurniture, outside } = handover();
    expect(places).toBeGreaterThan(250);
    expect(legs).toBeGreaterThan(1000);
    expect(makeshift).toEqual([]);
    expect(crossing).toEqual([]);
    expect(inFurniture).toEqual([]);
    expect(outside).toEqual([]);
  });

  it('hands every post over in person: the relief is at it before the holder leaves', () => {
    const { seen, kept, rehanded } = handover();
    expect(seen.handovers).toBeGreaterThan(200);
    expect(seen.toOneAway).toBe(0);
    expect(seen.leftByHolder).toBe(0);
    // Every post held before the change and still wanted after it is in other hands by 14:03.
    expect(kept).toBeGreaterThan(200);
    expect(rehanded).toBe(kept);
  });

  it('brings every member of staff in at the staff door of their post and takes them out there, never at the post', () => {
    const { seen, away } = handover();
    expect(seen.created).toBeGreaterThan(200);
    expect(seen.removed).toBeGreaterThan(200);
    expect(away).toEqual([]);
  });

  it('calls nobody to a counter with nobody at it, and leaves a closed counter only once its last customer is done', () => {
    const { seen } = handover();
    expect(seen.calls).toBeGreaterThan(500);
    expect(seen.unattendedCalls).toBe(0);
    expect(seen.opened).toBeGreaterThan(10);
    expect(seen.closed).toBeGreaterThan(10);
    expect(seen.closedServing).toBe(0);
  });
});

describe('a post held by its holder, not by a number', () => {
  it('has those on duty at the start at their posts, and takes nobody given a holder\'s number for the holder', () => {
    // Review 0 of work unit 6, F23: a post was held by its holder's number in the store, which goes
    // to whoever comes next once its holder is gone. Here a shop's holder is gone without going off
    // duty, and the next to come in, a traveller, is given their number.
    const sim = new Sim(layout, { seed: 4, startTime: 10 * 3600, people: true });
    const t = sim.terminals!;
    // At the start, those on duty are at their posts already.
    expect(t.postHolders().length).toBeGreaterThan(100);
    expect(t.postHolders().filter((h) => !h.atPost)).toEqual([]);
    sim.run(10);
    const post = t.postHolders().find((h) => h.key.startsWith('shop:') && h.atPost)!;
    t.people.remove(post.holder);
    const traveller = t.people.add(ROLE.passenger, FLOOR.landside, 0, 0, 1.3, 0, 0);
    expect(traveller).toBe(post.holder);
    sim.run(10);
    const now = t.postHolders().find((h) => h.key === post.key)!;
    expect(now.holder).not.toBe(traveller);
    expect(t.people.role[now.holder]).toBe(ROLE.shop);
  });
});

describe('people and the trains', () => {
  // With the roads on, AirTrain and BART run, and those who come and go by them ride them.
  const morning = once(() => {
    const sim = new Sim(layout, { seed: 5, startTime: 7 * 3600, roads: true, people: true });
    const loads = { airtrain: 0, bart: 0 };
    let riding = 0;
    for (let k = 0; k < 40; k += 1) {
      sim.run(60);
      for (const train of sim.transit!.trains) {
        const kind = sim.transit!.routes[train.route].kind;
        if (kind === 'airtrain' || kind === 'bart') loads[kind] = Math.max(loads[kind], train.load);
      }
      riding = Math.max(riding, sim.terminals!.audit().departingRiding);
    }
    return { t: sim.terminals!, loads, riding };
  });

  it('brings travellers in off the trains and takes others away on them', () => {
    const { t, loads, riding } = morning();
    expect(t.stats.byTrain.off).toBeGreaterThan(100);
    expect(t.stats.byTrain.on).toBeGreaterThan(50);
    expect(loads.airtrain).toBeGreaterThan(0);
    expect(loads.bart).toBeGreaterThan(0);
    // Between trains, some are still on their way.
    expect(riding).toBeGreaterThan(0);
  });

  it('still accounts for everyone, those on the trains included', () => {
    const { t } = morning();
    const s = t.stats;
    const here = t.audit();
    expect(s.departing.created - s.departing.boarded - s.departing.missed - s.departing.cancelled - here.departingHere - here.departingRiding).toBe(0);
    expect(s.arriving.created - s.arriving.left - here.arrivingHere).toBe(0);
  });
});

describe('determinism with people', () => {
  it('gives the same terminals after the same morning for the same seed', () => {
    expect(morningRun(false).sim.checksum()).toBe(morning().sim.checksum());
  });
});
