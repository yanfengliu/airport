// The claim halls' baggage service offices (work unit 8, M1). Each claim hall with belts of its own,
// but the odd-size claim, has an office against a wall: its counter with its agent behind it, a
// short line in front, and a pen along the wall where the bags it holds stand, all inside the hall
// and on its walking floor, clear of the room its belts' waiting passengers take and of its doors;
// the runner's way into the pen goes through no wall, rope or furniture. A bag whose owner did not
// fly with it goes round its belt with nobody coming for it until it has gone round for the time
// the sweep allows; then the office sends a runner for it, who lifts it off as an owner would,
// carries it into the pen, and goes back in by the office's door. Those whose bags never came report
// it at the counter, one at a time, for as long as a report takes, with the counter worked.
// Bound: the sweep's rules on a made-up scene are test/behaviour-baggage.test.ts's; the runner's
// lift, drawn, is test/claim-pickup-render.test.ts's; the office's staff coming and going by its
// door, and its agent's walk to the counter, are test/people.test.ts's with every other post's.

import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/sim/config.ts';
import { Sim } from '../src/sim/sim.ts';
import { BaggageClaim } from '../src/sim/terminal/baggage-claim.ts';
import { insidePolygon, type Fitting } from '../src/sim/terminal/fittings.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { terminal3ClaimHall } from '../src/shared/terminal3-claim.ts';
import { claimPickupSpot } from '../src/shared/claim-belt.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { once } from './helpers/once.ts';

const layout = loadLayoutFromDisk();
const { after } = CONFIG.baggageService.sweep;
const [reportLeast, reportMost] = CONFIG.baggageService.report;

/** Whether a point is within `margin` of a piece of furniture's footprint. */
function nearItem(f: Fitting, x: number, y: number, margin: number): boolean {
  const [c, s] = [Math.cos(f.heading), Math.sin(f.heading)];
  return Math.abs((x - f.x) * c + (y - f.y) * s) < f.length / 2 + margin && Math.abs(-(x - f.x) * s + (y - f.y) * c) < f.width / 2 + margin;
}

/** Whether the segments (a, b) and (c, d) cross. */
function crosses(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean {
  const turn = (px: number, py: number, qx: number, qy: number, rx: number, ry: number): number => Math.sign((qx - px) * (ry - py) - (qy - py) * (rx - px));
  return turn(ax, ay, bx, by, cx, cy) * turn(ax, ay, bx, by, dx, dy) < 0 && turn(cx, cy, dx, dy, ax, ay) * turn(cx, cy, dx, dy, bx, by) < 0;
}

/** A list of numbers in twos or threes as points. */
const pointsOf = (list: readonly number[], stride: number): [number, number][] => Array.from({ length: list.length / stride }, (_, i) => [list[i * stride], list[i * stride + 1]]);

describe('the claim halls\' baggage service offices', () => {
  const t = once(() => new Sim(layout, { seed: 7, startTime: 9 * 3600, people: true }).terminals!);

  it('gives each claim hall with belts of its own an office, but the odd-size claim', () => {
    const { plan, fittings } = t();
    const halls = plan.places.filter((p) => p.kind === 'claim' && (fittings.carouselsOf.get(p.id) ?? []).some((i) => fittings.carousels[i].place === p.id));
    expect(halls.length).toBeGreaterThanOrEqual(8);
    for (const hall of halls) expect(fittings.baggageServices.filter((s) => s.place === hall.id).length, hall.name).toBe(/odd size|oversize/i.test(hall.name) ? 0 : 1);
  });

  it('stands each office inside its hall, on its walking floor, clear of the belts\' waiting room, the doors and the other furniture', () => {
    const { plan, fittings } = t();
    const grid = plan.grids[FLOOR.arrivals];
    // The doorways cut in the walls on the arrivals level.
    const doorways = pointsOf(plan.doorways, 3).filter((_, i) => plan.doorways[i * 3 + 2] === FLOOR.arrivals);
    for (const s of fittings.baggageServices) {
      const hall = plan.places[s.place];
      const room = hall.name === 'Terminal 3 Baggage Claim' ? terminal3ClaimHall : layout.terminals.areas[hall.room].poly;
      // Where people stand and walk in it, and where its bags stand.
      const stand: [string, [number, number][]][] = [
        ['agent', [[s.agent[0], s.agent[1]]]],
        ['customer', [[s.customer[0], s.customer[1]]]],
        ['waits', pointsOf(s.waits, 3)],
        ['door', [s.door]],
        ['way in', pointsOf(s.into, 2)],
        ['aisle', pointsOf(s.drops, 3)],
      ];
      const pen = pointsOf(s.pen, 3);
      for (const [what, points] of [...stand, ['pen', pen], ['rope', pointsOf(s.rope, 2)], ['counter', [[s.counter[0], s.counter[1]]]]] as [string, [number, number][]][]) {
        for (const [x, y] of points) {
          expect(insidePolygon(room, x, y), `${hall.name}: ${what} at (${x.toFixed(1)}, ${y.toFixed(1)}) outside the hall`).toBe(true);
          expect(doorways.every(([dx, dy]) => Math.hypot(x - dx, y - dy) > 1.5), `${hall.name}: ${what} by a doorway`).toBe(true);
        }
      }
      for (const [what, points] of stand) for (const [x, y] of points) expect(grid.cellAt(x, y), `${hall.name}: ${what} off the walking floor`).toBeGreaterThanOrEqual(0);
      // Its counter is the service desk at its place; nothing else stands in it or by where its people stand.
      const counter = fittings.items.filter((f) => f.floor === FLOOR.arrivals && Math.hypot(f.x - s.counter[0], f.y - s.counter[1]) < 0.01);
      expect(counter.map((f) => f.kind)).toEqual(['servicedesk']);
      const others = fittings.items.filter((f) => f.floor === FLOOR.arrivals && f !== counter[0]);
      for (const [what, points] of [...stand, ['pen', pen]] as [string, [number, number][]][]) {
        for (const [x, y] of points) expect(others.filter((f) => nearItem(f, x, y, 0.3)).map((f) => f.kind), `${hall.name}: ${what} by furniture`).toEqual([]);
      }
      // Nobody waiting for a bag stands in it: no belt's waiting spot within a metre of where its people and bags stand.
      const waiting = (fittings.carouselsOf.get(hall.id) ?? []).flatMap((i) => pointsOf(fittings.claimSpots[i] ?? [], 3));
      expect(waiting.length).toBeGreaterThan(20);
      const standing = [...stand.filter(([what]) => what !== 'way in').flatMap(([, points]) => points), ...pen];
      expect(waiting.filter(([x, y]) => standing.some(([px, py]) => Math.hypot(x - px, y - py) < 1)).length, hall.name).toBe(0);
      // The runner's way, from in front of the counter by the door into the aisle and to each pair's place in it, through no wall, rope or furniture.
      const into = pointsOf(s.into, 2);
      const legs: [number, number, number, number][] = into.slice(1).map(([x, y], i) => [into[i][0], into[i][1], x, y]);
      for (const [x, y] of pointsOf(s.drops, 3)) legs.push([into[3][0], into[3][1], x, y]);
      const walls = plan.walls.filter((w) => w.floor === 'arrivals').flatMap((w) => pointsOf(w.pts, 2).slice(1).map(([x, y], i) => [w.pts[i * 2], w.pts[i * 2 + 1], x, y]));
      const ropes = fittings.ropes.filter((r) => r.floor === FLOOR.arrivals).flatMap((r) => pointsOf(r.pts, 2).slice(1).map(([x, y], i) => [r.pts[i * 2], r.pts[i * 2 + 1], x, y]));
      const sides = fittings.items.filter((f) => f.floor === FLOOR.arrivals && Math.hypot(f.x - s.x, f.y - s.y) < 30).flatMap((f) => {
        const [c, sn, a, b] = [Math.cos(f.heading), Math.sin(f.heading), f.length / 2, f.width / 2];
        const corners = [[a, b], [a, -b], [-a, -b], [-a, b]].map(([u, v]) => [f.x + c * u - sn * v, f.y + sn * u + c * v]);
        return corners.map(([x, y], i) => [x, y, ...corners[(i + 1) % 4]]);
      });
      for (const [ax, ay, bx, by] of legs) {
        for (const [what, segments] of [['wall', walls], ['rope', ropes], ['furniture', sides]] as [string, number[][]][]) {
          expect(segments.some(([cx, cy, dx, dy]) => crosses(ax, ay, bx, by, cx, cy, dx, dy)), `${hall.name}: the runner's way through a ${what}`).toBe(false);
        }
      }
    }
  });
});

describe('a bag nobody is coming for, in the ledger', () => {
  // One belt of Baggage Claim D; the made-up bag 7001 goes round with nobody coming for it, and is
  // handed over to the made-up runner 55, who takes it off as an owner would.
  const fittings = once(() => new Sim(layout, { seed: 7, startTime: 9 * 3600, people: true }).terminals!.fittings);

  it('goes round with nobody coming for it until handed over to someone sent for it, and is counted swept, not collected, when they take it off', () => {
    const f = fittings();
    const index = f.carouselsOf.get([...new Set(f.carousels.map((c) => c.place))][0])![0];
    const counts = { arrived: 0, delivered: 0, collected: 0, lost: 0, swept: 0 };
    const ledger = new BaggageClaim(f.carousels, counts);
    ledger.registerUnowned(7001, index, 10);
    expect(counts.arrived).toBe(1);
    // Not on the belt yet: nothing to send for, and nothing to hand over.
    expect(ledger.unowned(index, 5)).toEqual([]);
    expect(() => ledger.handOver(index, [7001], 55)).toThrow();
    const atEdge = () => true;
    // Fed onto the belt when an empty slot next passes its feed, once ready.
    ledger.advance(9, atEdge);
    expect(ledger.unowned(index, 9)).toEqual([]);
    ledger.advance(30, atEdge);
    const [left] = ledger.unowned(index, 30);
    expect(left.id).toBe(7001);
    expect(left.fedAt).toBeGreaterThanOrEqual(10);
    expect(left.fedAt).toBeLessThanOrEqual(30);
    // Going round with nobody coming for it: the ledger takes it for nobody's.
    expect(ledger.cases(index, 31).map((c) => [c.id, c.party])).toEqual([[7001, -1]]);
    expect(() => ledger.handOver(index, [7002], 55)).toThrow();
    ledger.handOver(index, [7001], 55);
    expect(ledger.unowned(index, 32)).toEqual([]);
    expect(ledger.cases(index, 32).map((c) => [c.id, c.party])).toEqual([[7001, 55]]);
    // Handed over once only, and never to someone with bags of their own.
    expect(() => ledger.handOver(index, [7001], 56)).toThrow();
    // Taken off as an owner takes theirs, where its handle comes by.
    const phase = 0.3;
    const first = ledger.pickup(55, index, phase, 40);
    expect(first.done).toBe(false);
    ledger.advance(40 + first.wait + 0.01, atEdge);
    const done = ledger.pickup(55, index, phase, 40 + first.wait + 2);
    expect(done.done).toBe(true);
    expect(counts).toEqual({ arrived: 1, delivered: 1, collected: 0, lost: 0, swept: 1 });
    expect(ledger.inside).toBe(0);
    expect(() => ledger.registerUnowned(7003, f.carousels.length, 0)).toThrow();
    // The made-up pickup spot exists on the belt.
    expect(claimPickupSpot(f.carousels[index], phase).every(Number.isFinite)).toBe(true);
  });
});

describe('an office whose agent is gone', () => {
  it('shuts its counter while nobody works it, and opens it again once someone is brought to it', () => {
    // Its agent taken away without going off duty: the counter takes nobody until the next is at it.
    const sim = new Sim(layout, { seed: 7, startTime: 9 * 3600, people: true });
    const t = sim.terminals!;
    sim.run(30);
    const post = () => t.postHolders().find((h) => h.key === 'bso:0')!;
    expect(post().worked).toBe(true);
    expect(t.baggageServiceState(0)!.open).toBe(true);
    t.people.remove(post().holder);
    sim.run(CONFIG.dt * 10);
    expect(post()?.worked ?? false).toBe(false);
    expect(t.baggageServiceState(0)!.open).toBe(false);
    let back = -1;
    for (let s = 0; s < 600 && back < 0; s += 1) {
      sim.run(1);
      const state = t.baggageServiceState(0)!;
      // Open only with someone working it.
      expect(state.open && !post()?.worked).toBe(false);
      if (state.open) back = sim.time;
    }
    expect(back).toBeGreaterThan(0);
  });
});

describe('the offices over a morning', () => {
  // 09:00 to 12:00 on seed 7, looked at every five seconds.
  const morning = once(() => {
    const sim = new Sim(layout, { seed: 7, startTime: 9 * 3600, people: true });
    const t = sim.terminals!;
    const p = t.people;
    const services = t.fittings.baggageServices;
    // The bags going round with nobody coming for them, by id: their belt and when they came onto it; those taken off, how long after.
    const left = new Map<number, { belt: number; fedAt: number; party: number }>();
    const taken: number[] = [];
    const faults: string[] = [];
    // Each office's runner as last seen, by serial, and what they were sent for; whoever its counter serves, and since when.
    const runners = services.map(() => ({ serial: -1, carrying: 0, heldBefore: 0 }));
    const serving = services.map(() => ({ person: -1, since: 0, collecting: false }));
    const reports: number[] = [];
    // The bags each office holds that its runners took off belts: not those taken off flights for their owners.
    const held = () => services.map((_, i) => t.baggageServiceState(i)!).map((st) => st.held.filter((id) => id >= 0).length + st.behind - st.forOwners);
    // Looked at whenever no runner is out, as one walking back holds what they took off a belt until it is in the pen.
    const balance: string[] = [];
    let sent = 0, quiet = 0, goingRound = 0;
    for (let tick = 0; tick < (3 * 3600) / 5; tick += 1) {
      sim.run(5);
      const now = sim.time;
      for (let belt = 0; belt < t.fittings.carousels.length; belt += 1) {
        const on = new Map(t.carouselCases(belt, now).map((c) => [c.id, c]));
        for (const c of on.values()) if (c.party < 0 && !left.has(c.id)) left.set(c.id, { belt, fedAt: c.fedAt, party: -1 });
        for (const [id, bag] of left) {
          if (bag.belt !== belt) continue;
          const c = on.get(id);
          if (c) {
            // Sent for: handed over to the runner of the office of the belt's hall.
            if (c.party >= 0 && bag.party < 0) {
              bag.party = c.party;
              const office = services.findIndex((s) => s.place === t.fittings.carousels[belt].place);
              const runner = office >= 0 ? t.baggageServiceState(office)!.runner : -1;
              if (runner < 0 || p.serial[runner] !== c.party) faults.push(`bag ${id} handed to ${c.party}, not its hall's runner`);
              if (now - bag.fedAt < after) faults.push(`bag ${id} sent for after ${(now - bag.fedAt).toFixed(0)} s on the belt`);
            }
            // Sent for and still going round: the belt's, in what anyone who clicks it is told and
            // in where it is found, not the runner's, who is still on the way to it (until 8
            // December the runner's from the moment they set out: "being carried", at the runner).
            if (c.party >= 0) {
              goingRound += 1;
              const told = t.inspectBag(id, now);
              if (!told || !/^(Circling|Being lifted off) /.test(told.now) || !told.now.includes('Carousel')) faults.push(`bag ${id} going round belt ${belt}, told of as "${told?.now}"`);
              const carousel = t.fittings.carousels[belt];
              const found = t.bagWorldHint(id, now);
              if (!found || found.x !== carousel.x || found.y !== carousel.y) faults.push(`bag ${id} going round belt ${belt}, found at ${found?.x.toFixed(1)}, ${found?.y.toFixed(1)}`);
            }
            continue;
          }
          taken.push(now - bag.fedAt);
          if (bag.party < 0) faults.push(`bag ${id} off the belt with nobody sent for it`);
          left.delete(id);
        }
      }
      const heldNow = held();
      services.forEach((_, i) => {
        const st = t.baggageServiceState(i)!;
        const r = runners[i];
        const serial = st.runner >= 0 ? p.serial[st.runner] : -1;
        if (serial !== r.serial) {
          // A runner back in: the pen holds what they were sent for, more than before they went out.
          if (r.serial >= 0 && heldNow[i] !== r.heldBefore + r.carrying) faults.push(`office ${i}: runner #${r.serial} back with ${heldNow[i] - r.heldBefore} of ${r.carrying}`);
          if (serial >= 0) sent += 1;
          Object.assign(r, { serial, carrying: st.carrying.length, heldBefore: heldNow[i] });
        }
        // Its counter: one at a time, the post worked while anyone is served, each as long as a report takes.
        const at = serving[i];
        if (st.serving !== at.person) {
          if (at.person >= 0 && !at.collecting) reports.push(now - at.since);
          Object.assign(at, { person: st.serving, since: now, collecting: st.collectors.includes(st.serving) });
        }
        if (st.serving >= 0 && !t.postHolders().some((h) => h.key === `bso:${i}` && h.worked)) faults.push(`office ${i}: serving with nobody at the counter`);
        // The pen's spots each hold a different bag.
        const ids = st.held.filter((id) => id >= 0);
        if (new Set(ids).size !== ids.length) faults.push(`office ${i}: a bag in two spots`);
      });
      if (services.every((_, i) => t.baggageServiceState(i)!.runner < 0)) {
        quiet += 1;
        const b = t.stats.bags, swept = heldNow.reduce((a, c) => a + c, 0);
        if (swept !== b.swept || t.bagsHeldAtServices() !== b.swept + t.offloadedBagsHeld()) balance.push(`at ${now}: ${swept} held of ${b.swept} swept, ${t.bagsHeldAtServices()} in all of ${b.swept + t.offloadedBagsHeld()}`);
      }
    }
    return { t, taken, faults, sent, quiet, goingRound, balance, reports, stillLeft: [...left.values()].map((b) => sim.time - b.fedAt) };
  });

  it('takes each bag nobody comes for off its belt once it has gone round for the time the sweep allows, and soon after', () => {
    const { taken, faults, stillLeft, goingRound } = morning();
    expect(faults).toEqual([]);
    expect(taken.length).toBeGreaterThan(5);
    // Each was looked at while it still went round with a runner on the way to it.
    expect(goingRound).toBeGreaterThan(5);
    // Gone round for the time allowed, and taken off within a quarter of an hour more: the runner's walk, and the runs before.
    expect(Math.min(...taken)).toBeGreaterThanOrEqual(after);
    expect(Math.max(...taken)).toBeLessThanOrEqual(after + 900);
    expect(stillLeft.filter((s) => s > after + 900)).toEqual([]);
  });

  it('holds at each office every bag its runners took off, whenever no runner is out, and sends one runner at a time', () => {
    const { t, sent, quiet, balance } = morning();
    const b = t.stats.bags;
    expect(sent).toBeGreaterThan(5);
    // Not only at the morning's end, when a runner may be on the way back with a bag (it was, from 3 December).
    expect(quiet).toBeGreaterThan(1000);
    expect(balance).toEqual([]);
    // Every arriving bag is collected, lost, held, or still inside.
    expect(b.collected + b.lost + b.swept + t.arrivingBagsInside()).toBe(b.arrived);
  });

  it('hears out at the counter those whose bags never came, one at a time, for as long as a report takes', () => {
    const { t, reports } = morning();
    const b = t.stats.bags;
    expect(b.reported).toBeGreaterThan(5);
    expect(b.reported).toBeLessThanOrEqual(b.lost);
    expect(reports.length).toBeGreaterThan(5);
    // From being called to done: the step to the counter and the report, looked at every five seconds.
    for (const seconds of reports) {
      expect(seconds).toBeGreaterThanOrEqual(reportLeast - 5);
      expect(seconds).toBeLessThanOrEqual(reportMost + 30);
    }
  });
});
