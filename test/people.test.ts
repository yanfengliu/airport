// People in the terminals over a busy morning: nobody goes missing from the books or is put down
// anywhere they did not walk to, security keeps up, bags get where they are going, by the bag
// room's make-ups or straight across, staff are at work, a closed checkpoint's travellers go round,
// a shift hands over in person, the next shift coming to work by the ways into the building and
// others by their staff doors, the trains carry people, and the same seed gives the same morning.
// Bound: one morning, 07:00 to 08:30 on seed 4, serves most of this (it was three mornings and a
// second pair for determinism until 1 December, 6.5 hours of simulation more for the same checks).
// The whole day, on another seed, is `node tools/sim/people.ts --start 04:00 --hours 24` (some two
// minutes), which test/day.test.ts runs: it judges the rates over a day, and this the same rates
// on the morning peak together with what the day does not ask: that there were people, bags and
// connections to judge at all, staff of every kind, and shops selling.

import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/sim/config.ts';
import type { Visit } from '../src/sim/airside/flights.ts';
import { Sim } from '../src/sim/sim.ts';
import { insidePolygon, roomWalls, type Fitting } from '../src/sim/terminal/fittings.ts';
import { ACT, ROLE } from '../src/sim/terminal/people.ts';
import { FLOOR, type Place } from '../src/sim/terminal/plan.ts';
import { percentile } from '../src/sim/behaviour/lines/waits.ts';
import { makeUpOpen } from '../src/sim/behaviour/baggage/sorting.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { once } from './helpers/once.ts';

const layout = loadLayoutFromDisk();

/**
 * Watches everyone in the terminals from one step to the next: anyone on the same floor at both
 * ends of a step who moved further in it than their pace allows (in a line a fifth over their
 * walking speed), give or take the rounding of where they stand, was put down somewhere rather
 * than walking there. Not counted: a change of floor, by stairs, escalators and lifts the model
 * does not have; those bussed from a gate with no customs hall to the nearest, put down at its
 * hall as they come off the jet bridge, the bus not being modelled either (defect register, 5
 * December: still to mend); and those riding a garage's elevator between its deck and the
 * terminal, which the model does not walk them through either: put down out of sight at the door
 * they will step out of as they go in (down), or on the deck as they come out (up), the same
 * traveller all the way (`Terminals.garageRideOf`).
 */
function jumpWatch(t: NonNullable<Sim['terminals']>): { jumps: string[]; look(now: number): void } {
  const p = t.people, n = p.capacity;
  const serial = new Float64Array(n).fill(-1), floor = new Int16Array(n), bridge = new Int8Array(n), lastX = new Float64Array(n), lastY = new Float64Array(n);
  const rode = new Int8Array(n);
  const customs = [...t.plan.customs.values()];
  const jumps: string[] = [];
  return {
    jumps,
    look(now: number): void {
      for (let i = 0; i < p.high; i += 1) {
        if (!p.alive[i]) {
          serial[i] = -1;
          continue;
        }
        const moved = Math.hypot(p.x[i] - lastX[i], p.y[i] - lastY[i]);
        const riding = t.garageRideOf(i) !== null;
        if (serial[i] === p.serial[i] && floor[i] === p.floor[i] && moved > p.speed[i] * 1.2 * CONFIG.dt + 0.01) {
          const bussed = bridge[i] !== 0 && customs.some((c) => p.x[i] === c.x && p.y[i] === c.y);
          const lifted = (riding && p.act[i] === ACT.away) || (rode[i] === 1 && t.garageWalks.isWalking(i));
          if (!bussed && !lifted) jumps.push(`${moved.toFixed(2)} m from (${lastX[i].toFixed(1)}, ${lastY[i].toFixed(1)}) on floor ${p.floor[i]} at ${now} s`);
        }
        [serial[i], floor[i], bridge[i], lastX[i], lastY[i]] = [p.serial[i], p.floor[i], p.bridge[i], p.x[i], p.y[i]];
        rode[i] = riding ? 1 : 0;
      }
    },
  };
}

/**
 * The morning these tests share, with Checkpoint C closed from the start or as it is: an hour and
 * a half from 07:00, and what the books said ten minutes in, watched for anyone put down somewhere.
 */
const morningRun = (close: boolean) => {
  const sim = new Sim(layout, { seed: 4, startTime: 7 * 3600, people: true });
  const t = sim.terminals!;
  if (close) expect(t.setCheckpointClosed(t.plan.checkpoint.get('C')!.id, true)).toBeNull();
  const watch = jumpWatch(t);
  // The most gate agents at work at once, looked at each minute.
  let gateAgents = 0;
  const run = (seconds: number): void => {
    for (let k = 0; k < Math.round(seconds / CONFIG.dt); k += 1) {
      sim.step();
      watch.look(sim.time);
      if (k % Math.round(60 / CONFIG.dt) !== 0) continue;
      let n = 0;
      for (let id = 0; id < t.people.high; id += 1) if (t.people.alive[id] && t.people.role[id] === ROLE.gate) n += 1;
      gateAgents = Math.max(gateAgents, n);
    }
  };
  run(10 * 60);
  const early = { placed: t.stats.departing.placed, created: t.stats.departing.created };
  run(80 * 60);
  return { sim, t, s: t.stats, here: t.audit(), early, jumps: watch.jumps, gateAgents };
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

  it('moves nobody further in a step than they walk, but from floor to floor', () => {
    // Owner report, 5 December: "People teleport slightly between moving and waiting". Measured on
    // this morning before the mend, 70 times in its first half hour: an arriving party with nothing
    // to collect came down to the claim halls and, leaving by a train or the garage, straight back
    // up in the same step, at Terminal 3 4.4 m on from where it went down.
    const { jumps } = morning();
    expect(jumps.length, jumps.slice(0, 5).join('; ')).toBe(0);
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
    // Every checked bag has exactly one outcome, and every arriving one is collected, lost, taken off its belt by the baggage service, or still inside.
    expect(bags.pendingOutbound + bags.loaded + bags.leftBehind + bags.misrouted + bags.returned + bags.offloaded).toBe(bags.checked + bags.transferAccepted);
    expect(bags.collected + bags.lost + bags.swept + t.arrivingBagsInside()).toBe(bags.arrived);
    // Sent on a later flight, having missed its own, a bag reaches its owner late: mishandled too.
    expect(bags.leftBehind + bags.misrouted + bags.lost + bags.sentOn).toBeLessThan(0.01 * (bags.checked + bags.transferAccepted + bags.arrived));
  });

  it('loads no bag but from its own flight\'s make-up, out by its close, or straight across from another aircraft; and bags change planes both ways', () => {
    const { sim, t, s } = morning();
    const ramp = t['ramp'];
    let inHolds = 0;
    for (const v of sim.airside.book.visits.values()) {
      const { closes } = makeUpOpen(v.etd, CONFIG.sorting);
      const cartLeft = new Map<number, number[]>();
      for (const id of t.bagsInHold(v.id)) {
        const route = ramp.routeOf(v.id, id);
        expect(route, `bag ${id} in the hold of ${v.rotation.depFlight}`).toBeDefined();
        expect(route!.at).toBeGreaterThan(route!.left);
        if (route!.via === 'cart') {
          const bag = t.baggageLogistics.bag(id);
          // Every carted bag reached make-up before close; the cart waits only for its last physical handler lift.
          if (bag) expect(bag.sortReadyAt).toBeLessThan(closes);
          const staged = t.baggageLogistics.stagedAt(id);
          if (staged !== undefined) expect(route!.left).toBeGreaterThanOrEqual(staged);
          let batch = cartLeft.get(route!.left);
          if (!batch) cartLeft.set(route!.left, (batch = []));
          batch.push(id);
        }
        inHolds += 1;
      }
      for (const [left, ids] of cartLeft) {
        const limit = Math.max(closes, ...ids.map((id) => t.baggageLogistics.stagedAt(id) ?? -Infinity));
        expect(left).toBeLessThanOrEqual(limit);
      }
    }
    expect(inHolds).toBeGreaterThan(500);
    const bags = s.bags;
    expect(bags.carts).toBeGreaterThan(100);
    expect(bags.carted).toBeLessThanOrEqual(bags.carts * CONFIG.sorting.cart);
    expect(bags.stored).toBeGreaterThan(0);
    expect(bags.tailToTail).toBeGreaterThan(0);
    expect(bags.sortedTransfers).toBeGreaterThan(bags.tailToTail);
  });

  it('makes up each flight under the nearest of its airline\'s check-in halls to its stand, a tug taking its carts there by road, and bags changing planes there or straight across from the inbound aircraft', () => {
    const { sim, t } = morning();
    const site = t['ramp']['site'], { tug, road, hitch } = CONFIG.sorting;
    const stands = new Map(layout.airfield.stands.map((s) => [s.id, s])), every = [...t.plan.checkin.values()].flat();
    const apart = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(b.x - a.x, b.y - a.y);
    const run = (a: { x: number; y: number }, b: { x: number; y: number }) => hitch + apart(a, b) * road / tug;
    const roomOf = (v: Visit) => {
      const own = t.plan.checkin.get(v.rotation.airline), stand = stands.get(v.stand)!;
      return (own?.length ? own : every).reduce((best, hall) => apart(hall, stand) < apart(best, stand) ? hall : best);
    };
    const visits = [...sim.airside.book.visits.values()];
    for (const [k, v] of visits.entries()) {
      const from = visits[(k * 7 + 3) % visits.length];
      expect(site.drive(v)).toBeCloseTo(run(roomOf(v), stands.get(v.stand)!), 6);
      expect(site.drive(v)).toBeLessThan(15 * 60);
      expect(site.drive(v, from)).toBeCloseTo(run(roomOf(v), stands.get(from.stand)!), 6);
      expect(site.across(from, v)).toBeCloseTo(run(stands.get(from.stand)!, stands.get(v.stand)!), 6);
    }
  });

  it('has staff of each kind at work, and shops taking money', () => {
    const { t, s, gateAgents } = morning();
    const roles = new Map<number, number>();
    for (let id = 0; id < t.people.high; id += 1) if (t.people.alive[id]) roles.set(t.people.role[id], (roles.get(t.people.role[id]) ?? 0) + 1);
    for (const role of [ROLE.security, ROLE.agent, ROLE.shop, ROLE.cleaner, ROLE.officer]) expect(roles.get(role) ?? 0).toBeGreaterThan(0);
    // Gate agents are posted to a gate only while someone is in its boarding line (`boardingAt`), so
    // how many are at work rises and falls with the boarding: up to 24 at once this morning. At its
    // last moment, 08:30, whether any are depends on whether a boarding line then has anyone in it:
    // until 10 December Gate D3's did, and its two agents were at work; with TripTel's shop on a curb
    // no longer walled, none did. So at work at some minute of the morning.
    expect(gateAgents).toBeGreaterThan(0);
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

/** Every place with staff posts: the counters, desks, booths, gates and shops, and the claim halls with a baggage service office, whose agent's post is its counter. */
function postedPlaces(t: NonNullable<Sim['terminals']>): Place[] {
  return [...t.plan.places.filter((pl) => ['checkin', 'checkpoint', 'customs', 'holdroom', 'shop', 'food'].includes(pl.kind)), ...t.fittings.baggageServices.map((s) => t.plan.places[s.place])];
}

/** The walls drawn inside and the outlines of the rooms closed to travellers, as plain segments, on the arrivals level (0) and the departures level (1). */
function wallSegments(t: NonNullable<Sim['terminals']>): number[][] {
  const walls: number[][] = [[], []];
  for (const w of t.plan.walls) for (let i = 2; i < w.pts.length; i += 2) walls[w.floor === 'arrivals' ? 0 : 1].push(w.pts[i - 2], w.pts[i - 1], w.pts[i], w.pts[i + 1]);
  for (const room of t.plan.closed) {
    const r = room.poly.outer;
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) walls[room.floor === 'arrivals' ? 0 : 1].push(r[j], r[j + 1], r[i], r[i + 1]);
  }
  return walls;
}

/** Whether the step from (ax, ay) to (bx, by) crosses any of the segments. */
function crossesWall(walls: number[], ax: number, ay: number, bx: number, by: number): boolean {
  const turn = (px: number, py: number, qx: number, qy: number, rx: number, ry: number): number => Math.sign((qx - px) * (ry - py) - (qy - py) * (rx - px));
  for (let k = 0; k < walls.length; k += 4) {
    const [wx, wy, vx, vy] = [walls[k], walls[k + 1], walls[k + 2], walls[k + 3]];
    if (turn(ax, ay, bx, by, wx, wy) * turn(ax, ay, bx, by, vx, vy) < 0 && turn(wx, wy, vx, vy, ax, ay) * turn(wx, wy, vx, vy, bx, by) < 0) return true;
  }
  return false;
}

/** The four sides of a piece of furniture, as plain segments. */
function sidesOf(f: Fitting): number[] {
  const [c, sn, a, b] = [Math.cos(f.heading), Math.sin(f.heading), f.length / 2, f.width / 2];
  const corners = [[a, b], [a, -b], [-a, -b], [-a, b]].map(([u, v]) => [f.x + c * u - sn * v, f.y + sn * u + c * v]);
  return corners.flatMap(([x, y], i) => [x, y, ...corners[(i + 1) % 4]]);
}

/**
 * What of a piece of furniture a member of staff's way does not cross: its four sides, but of a
 * body scanner or an arch only the two along the way through it, which is across its length. A
 * security lane's officers walk through theirs by its middle to the stand where documents are
 * looked at, as passengers do the other way.
 */
function solidSidesOf(f: Fitting): number[] {
  const sides = sidesOf(f);
  return f.kind === 'scanner' || f.kind === 'arch' ? [...sides.slice(0, 4), ...sides.slice(8, 12)] : sides;
}

/** Whether a point is under a piece of furniture. */
function under(f: Fitting, x: number, y: number): boolean {
  const [c, s] = [Math.cos(f.heading), Math.sin(f.heading)];
  return Math.abs((x - f.x) * c + (y - f.y) * s) < f.length / 2 && Math.abs(-(x - f.x) * s + (y - f.y) * c) < f.width / 2;
}

/** What else walkers do not walk through on a level (0 arrivals, 1 departures), as plain segments: the ropes of the lines, the sides of every piece of furniture (unless `furniture` is false), and the walls of rooms but for their doors and open sides. */
function obstacleSegments(t: NonNullable<Sim['terminals']>, level = 1, furniture = true): number[] {
  const segs: number[] = [];
  const onLevel = (floor: number): boolean => (floor === FLOOR.arrivals ? 0 : 1) === level;
  for (const rope of t.fittings.ropes) if (onLevel(rope.floor)) for (let i = 2; i + 1 < rope.pts.length; i += 2) segs.push(rope.pts[i - 2], rope.pts[i - 1], rope.pts[i], rope.pts[i + 1]);
  for (const f of furniture ? t.fittings.items : []) if (onLevel(f.floor)) segs.push(...sidesOf(f));
  for (const r of t.fittings.rooms) {
    if (!onLevel(r.floor)) continue;
    // What stands of it: every edge but its way in and those left open, and the wall to either side of a doorway.
    for (const wall of roomWalls(r, layout.terminals.areas[r.room].poly.outer)) segs.push(...wall.pts);
  }
  return segs;
}

/** Where staff step onto airside beside each checkpoint: whether there is such a step, whether it crosses a wall or anything else walkers do not walk through, and how far it is from the checkpoint's own staff door. */
function staffCrossings(t: NonNullable<Sim['terminals']>): { name: string; found: boolean; across: boolean; fromDoor: number }[] {
  const [walls, obstacles] = [wallSegments(t)[1], obstacleSegments(t)];
  return t.plan.places.filter((pl) => pl.kind === 'checkpoint').map((c) => {
    const crossing = t.staffCrossing(c);
    const door = t.staffWayOf(c).ways[0][0];
    if (!crossing) return { name: c.name, found: false, across: false, fromDoor: Infinity };
    const [[ax, ay], [bx, by]] = [crossing.from, crossing.to];
    return { name: c.name, found: true, across: crossesWall(walls, ax, ay, bx, by) || crossesWall(obstacles, ax, ay, bx, by), fromDoor: Math.hypot(ax - door[0], ay - door[1]) };
  });
}

/**
 * The steps off the walking grid to the staff doors that stand off it, from the cell their staff are
 * walked to: how many, and those across a wall or anything else walkers do not walk through on
 * their level. Once two shops' doors were reached through a till and through a shop's glass.
 */
function doorSteps(t: NonNullable<Sim['terminals']>): { steps: number; across: string[] } {
  const walls = wallSegments(t);
  const obstacles = [obstacleSegments(t, 0), obstacleSegments(t, 1)];
  const out = { steps: 0, across: [] as string[] };
  for (const place of postedPlaces(t)) {
    t.staffWayOf(place).ways.forEach((_, i) => {
      const step = t.staffDoorStep(place, i);
      if (!step) return;
      out.steps += 1;
      const level = step.floor === FLOOR.arrivals ? 0 : 1;
      const [[ax, ay], [bx, by]] = [step.from, step.to];
      if (crossesWall(walls[level], ax, ay, bx, by) || crossesWall(obstacles[level], ax, ay, bx, by)) out.across.push(`${place.name}, post ${i}: (${ax.toFixed(1)}, ${ay.toFixed(1)}) to (${bx.toFixed(1)}, ${by.toFixed(1)})`);
    });
  }
  return out;
}

/**
 * The staff doors and walks of every place with posts, against the plan, each check its own: no leg
 * of a walk across a wall or into a room closed to travellers; nor across a line's rope, a room's
 * wall or a piece of furniture, but for what the place's own staff stand in and walk through along
 * a row, a desk's place behind its counter or a booth, the last leg to a little short of the post,
 * which may stand against one; no door in a piece of furniture or outside the buildings; no gate
 * agent within 0.7 m of another of the gate's lanes, half a passenger and half an agent and a little
 * between.
 */
/** Metres from a point to the nearest of some segments. */
function fromWalls(walls: number[], x: number, y: number): number {
  let nearest = Infinity;
  for (let k = 0; k < walls.length; k += 4) {
    const [wx, wy, dx, dy] = [walls[k], walls[k + 1], walls[k + 2] - walls[k], walls[k + 3] - walls[k + 1]];
    const along = Math.max(0, Math.min(1, ((x - wx) * dx + (y - wy) * dy) / (dx * dx + dy * dy || 1)));
    nearest = Math.min(nearest, Math.hypot(x - wx - dx * along, y - wy - dy * along));
  }
  return nearest;
}

function staffWays(t: NonNullable<Sim['terminals']>): { places: number; legs: number; makeshift: string[]; crossing: string[]; through: string[]; inLane: string[]; inFurniture: string[]; outside: string[]; onWall: string[] } {
  const walls = wallSegments(t);
  const lines = [obstacleSegments(t, 0, false), obstacleSegments(t, 1, false)];
  const posted = postedPlaces(t);
  const out = { places: posted.length, legs: 0, makeshift: [] as string[], crossing: [] as string[], through: [] as string[], inLane: [] as string[], inFurniture: [] as string[], outside: [] as string[], onWall: [] as string[] };
  for (const place of posted) {
    const way = t.staffWayOf(place);
    if (way.makeshift) out.makeshift.push(place.name);
    const level = place.floor === FLOOR.arrivals ? 0 : 1;
    const posts = way.ways.map((walk) => walk[walk.length - 1]);
    const items = t.fittings.items.filter((f) => (f.floor === FLOOR.arrivals) === (place.floor === FLOOR.arrivals) && Math.hypot(f.x - place.x, f.y - place.y) < 90);
    const round = items.filter((f) => !posts.some(([x, y]) => under(f, x, y))).flatMap(solidSidesOf);
    way.ways.forEach((walk, i) => {
      for (let k = 1; k < walk.length; k += 1) {
        out.legs += 1;
        const [[ax, ay], [bx, by]] = [walk[k - 1], walk[k]];
        const leg = `${place.name}, post ${i}: (${ax.toFixed(1)}, ${ay.toFixed(1)}) to (${bx.toFixed(1)}, ${by.toFixed(1)})`;
        if (crossesWall(walls[level], ax, ay, bx, by)) out.crossing.push(leg);
        const reach = k === walk.length - 1 ? Math.max(0, 1 - 0.4 / (Math.hypot(bx - ax, by - ay) || 1)) : 1;
        const [ex, ey] = [ax + (bx - ax) * reach, ay + (by - ay) * reach];
        if (crossesWall(lines[level], ax, ay, ex, ey) || crossesWall(round, ax, ay, ex, ey)) out.through.push(leg);
      }
      const [x, y] = walk[0];
      for (const item of t.fittings.items) {
        if ((item.floor === FLOOR.arrivals) !== (place.floor === FLOOR.arrivals)) continue;
        const [c, s] = [Math.cos(item.heading), Math.sin(item.heading)];
        if (Math.abs((x - item.x) * c + (y - item.y) * s) < item.length / 2 + 0.25 && Math.abs(-(x - item.x) * s + (y - item.y) * c) < item.width / 2 + 0.25) out.inFurniture.push(`${place.name}, post ${i}: door in a ${item.kind}`);
      }
      if (!layout.terminals.buildings.some((building) => insidePolygon(building.poly, x, y))) out.outside.push(`${place.name}, post ${i}: door at (${x.toFixed(1)}, ${y.toFixed(1)})`);
      // A door, and a gate agent's spot, chosen on the floor, keep half a body's width off the walls.
      for (const [what, [px, py]] of [['door', walk[0]], ...(place.kind === 'holdroom' ? [['spot', walk[walk.length - 1]]] : [])] as [string, number[]][]) {
        const off = fromWalls(walls[level], px, py);
        if (off < 0.25 - 1e-6) out.onWall.push(`${place.name}, post ${i}: ${what} ${off.toFixed(2)} m from a wall`);
      }
    });
    if (place.kind === 'holdroom') {
      const lanes = t.queues.get(place.id)?.servers ?? [];
      const [ux, uy] = [Math.cos(place.heading), Math.sin(place.heading)];
      posts.forEach(([x, y], i) => {
        lanes.forEach((o, j) => {
          const across = Math.abs(-(x - o.x) * uy + (y - o.y) * ux);
          if (j !== i && across < 0.7) out.inLane.push(`${place.name}, post ${i}: ${across.toFixed(2)} m from lane ${j}`);
        });
      });
    }
  }
  return out;
}

describe('staff through a change of shift', () => {
  // The 14:00 handover, every post and every member of staff looked at each tick from 13:10 to
  // 14:05, while counters also open and close as their lines want: the next shift come to work by
  // the ways into the building, setting off from 13:15 at the earliest, and walk in by their posts'
  // staff doors, those for posts airside crossing beside a checkpoint, to be at their posts on their
  // places' floors; those they relieve go home by the ways they came by, which they were known to
  // have come by from when they were first seen; others are brought from, and go back behind, their
  // posts' doors. People are told apart by their serial numbers: an index in the store may be
  // someone new's by the next look.
  const SHIFT = 14 * 3600;
  const handover = once(() => {
    const sim = new Sim(layout, { seed: 4, startTime: 13 * 3600, people: true });
    const t = sim.terminals!;
    const p = t.people;
    const staff = new Set<number>([ROLE.security, ROLE.agent, ROLE.officer, ROLE.gate, ROLE.shop]);
    // A post's place and its server there, as the terminal has them: -1 for a shop's counter and a baggage service office's, whose staff have one way.
    const placeOf = (key: string): Place => t.placeOfPost(key)!.place;
    const doorOf = (key: string): [number, number] => t.staffWayOf(placeOf(key)).ways[Math.max(0, t.placeOfPost(key)!.server)][0];
    const look = () => new Map(t.postHolders().map((h) => [h.key, { holder: p.serial[h.holder], id: h.holder, relief: h.relief >= 0 ? p.serial[h.relief] : -1, atPost: h.atPost }]));
    const serverOf = (key: string) => (t.placeOfPost(key)!.server < 0 ? undefined : t.queues.get(placeOf(key).id)?.servers[t.placeOfPost(key)!.server]);
    const checkpoints = t.plan.places.filter((pl) => pl.kind === 'checkpoint');
    const fromCheckpoint = (x: number, y: number): number => Math.min(...checkpoints.map((c) => Math.hypot(x - c.x, y - c.y)));
    sim.run(10 * 60);
    let last = look();
    const first = last;
    const seen = { handovers: 0, toOneAway: 0, leftByHolder: 0, outForHeld: 0, afterShift: 0, firstHandover: Infinity, lastHandover: -Infinity, created: 0, fromWays: 0, runners: 0, earliest: Infinity, removed: 0, toWays: 0, crossed: 0, calls: 0, unattendedCalls: 0, opened: 0, closed: 0, closedServing: 0, atPosts: 0, walksIn: 0, walksHome: 0 };
    // Where each member of staff holding no post was when they last moved 2 m, and when; those who have stood within 2 m of it for five minutes.
    const still = new Map<number, { x: number; y: number; t: number }>();
    const lingering = new Set<number>();
    // The walks to work, from a way into the building to the post, and home, from the post to the
    // way: how far walked so far, and from where. Those much further than the way as the crow flies.
    const walking = new Map<number, { walked: number; from: [number, number] }>();
    const roundabout: string[] = [];
    const walked = (serial: number, x: number, y: number, what: string): void => {
      const walk = walking.get(serial)!;
      walking.delete(serial);
      const straight = Math.hypot(x - walk.from[0], y - walk.from[1]);
      if (walk.walked > 3 * straight + 150) roundabout.push(`#${serial} walked ${walk.walked.toFixed(0)} m ${what}, ${straight.toFixed(0)} m as the crow flies`);
    };
    // The kinds of way the next shift came in by, and how many by each.
    const cameByKind = new Map<string, number>();
    // Where and on which floor each member of staff was last seen, the post they last held or were coming to, and the way they came to work by.
    const where = new Map<number, { x: number; y: number; floor: number; key: string | undefined; came: Place | null }>();
    const fromIts = (way: Place | null, x: number, y: number): number => (way ? Math.hypot(x - way.x, y - way.y) : Infinity);
    // Holders whose posts have passed to their reliefs.
    const relieved = new Set<number>();
    const walkingOff = new Set<number>();
    const away: string[] = [];
    const keyOf = (now: ReturnType<typeof look>): Map<number, string> => new Map([...now].flatMap(([key, h]) => (h.relief >= 0 ? [[h.holder, key], [h.relief, key]] : [[h.holder, key]])));
    // Those already walking out when the watch begins are not known by their post: any staff door will do for them.
    const posted = postedPlaces(t);
    const doors = posted.flatMap((pl) => t.staffWayOf(pl).ways.map((way) => way[0]));
    const fromDoor = (x: number, y: number, key: string | undefined): number => (key ? Math.hypot(x - doorOf(key)[0], y - doorOf(key)[1]) : Math.min(...doors.map(([dx, dy]) => Math.hypot(x - dx, y - dy))));
    for (const [serial, key] of keyOf(last)) where.set(serial, { x: NaN, y: NaN, floor: -1, key, came: null });
    for (let id = 0; id < p.high; id += 1) if (p.alive[id] && staff.has(p.role[id])) where.set(p.serial[id], { x: p.x[id], y: p.y[id], floor: p.floor[id], key: where.get(p.serial[id])?.key, came: t.cameBy(id) });
    const serving = new Map<string, number>();
    for (const [placeId, q] of t.queues) q.servers.forEach((s, i) => serving.set(`${placeId}:${i}`, s.serving));
    for (let tick = 0; tick < 55 * 60 * 2; tick += 1) {
      sim.run(0.5);
      const now = look();
      for (const [key, h] of now) {
        const before = last.get(key);
        // At a post, on its place's floor: a holder who came in over another floor's grid stepped back onto it.
        if (h.atPost) {
          seen.atPosts += 1;
          if (p.floor[h.id] !== placeOf(key).floor) away.push(`#${h.holder} at ${key} on floor ${p.floor[h.id]}`);
        }
        if (h.atPost && walking.has(h.holder)) {
          seen.walksIn += 1;
          walked(h.holder, p.x[h.id], p.y[h.id], 'to work');
        }
        if (!before) seen.opened += 1;
        else if (before.holder !== h.holder) {
          seen.handovers += 1;
          seen.firstHandover = Math.min(seen.firstHandover, sim.time);
          seen.lastHandover = Math.max(seen.lastHandover, sim.time);
          relieved.add(before.holder);
          const from = where.get(before.holder);
          if (from?.came) walking.set(before.holder, { walked: 0, from: [from.x, from.y] });
          if (sim.time > SHIFT) seen.afterShift += 1;
          if (!h.atPost) seen.toOneAway += 1;
        } else if (before.atPost && !h.atPost) {
          // Away from a post still theirs: only a checkpoint's police, gone to someone held at a lane (test/checkpoint-officers.test.ts).
          if (key.endsWith(':police') && t.withHeld(h.id)) seen.outForHeld += 1;
          else seen.leftByHolder += 1;
        }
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
      // The baggage service offices' runners, out for the bags left on the belts: an office's staff, at no post.
      const runners = new Set<number>();
      t.fittings.baggageServices.forEach((_, i) => {
        const runner = t.baggageServiceState(i)!.runner;
        if (runner >= 0) runners.add(p.serial[runner]);
      });
      const alive = new Set<number>();
      for (let id = 0; id < p.high; id += 1) {
        if (!p.alive[id] || !staff.has(p.role[id])) continue;
        const serial = p.serial[id];
        alive.add(serial);
        const was = where.get(serial);
        const key = posts.get(serial) ?? was?.key;
        if (tick % 60 === 0 && relieved.has(serial) && was?.came && !t.withHeld(id)) {
          const view = t.inspectPerson(serial);
          if (!view?.shift?.includes('off shift') || !view.post || view.headingTo !== `${was.came.name || was.came.kind} (exit)`) {
            away.push(`#${serial} lost the walk out of ${key} in the inspector`);
          }
          walkingOff.add(serial);
        }
        const [x, y, floor] = [p.x[id], p.y[id], p.floor[id]];
        // Nobody holding no post stands about: they walk out by a door, or home by a way. Behind a
        // door is not about: a checkpoint's officer let go from the post while behind its door with
        // someone held stays with them there, as long as one at the post would, before going home
        // (test/checkpoint-officers.test.ts, 'sees someone held through though the officer with
        // them is let go from the post meanwhile').
        const stood = still.get(serial);
        if (posts.has(serial) || p.act[id] === ACT.away) still.delete(serial);
        else if (!stood || Math.hypot(x - stood.x, y - stood.y) > 2) still.set(serial, { x, y, t: sim.time });
        else if (sim.time - stood.t > 5 * 60) lingering.add(serial);
        if (was && walking.has(serial)) walking.get(serial)!.walked += Math.hypot(x - was.x, y - was.y);
        if (!was) {
          // New since the last look, half a second's walk at most from a way into the building as a
          // post's relief, or from the door of the post they come to.
          seen.created += 1;
          const came = t.cameBy(id);
          if (key !== undefined && now.get(key)!.relief === serial && fromIts(came, x, y) < 0.7) {
            seen.fromWays += 1;
            seen.earliest = Math.min(seen.earliest, sim.time);
            cameByKind.set(came!.kind, (cameByKind.get(came!.kind) ?? 0) + 1);
            walking.set(serial, { walked: 0, from: [x, y] });
          } else if (!(key || runners.has(serial)) || !(fromDoor(x, y, key) < 0.7)) away.push(`#${serial} created for ${key} at ${x.toFixed(1)}, ${y.toFixed(1)}`);
          else if (!key) seen.runners += 1;
        } else if (was.floor >= 0 && floor !== was.floor && floor !== FLOOR.arrivals && was.floor !== FLOOR.arrivals) {
          // A step between landside and airside: beside a checkpoint.
          seen.crossed += 1;
          if (!(fromCheckpoint(x, y) < 80)) away.push(`#${serial} crossed for ${key} at ${x.toFixed(1)}, ${y.toFixed(1)}`);
        }
        // The way they came by is theirs from when they are first seen.
        where.set(serial, { x, y, floor, key, came: was ? was.came : t.cameBy(id) });
      }
      for (const [serial, was] of where) {
        if (alive.has(serial)) continue;
        // Gone since the last look: relieved, at the way into the building they came by; otherwise,
        // and relieved from a post with no way in, standing in the door of the post they last held.
        seen.removed += 1;
        if (relieved.has(serial) && was.came) {
          if (fromIts(was.came, was.x, was.y) < 4) seen.toWays += 1;
          else away.push(`#${serial}, relieved, removed after ${was.key} at ${was.x.toFixed(1)}, ${was.y.toFixed(1)}`);
          if (walking.has(serial)) {
            seen.walksHome += 1;
            walked(serial, was.x, was.y, 'home');
          }
        } else if (!(fromDoor(was.x, was.y, was.key) < 0.05)) away.push(`#${serial} removed after ${was.key} at ${was.x.toFixed(1)}, ${was.y.toFixed(1)}`);
        where.delete(serial);
      }
      last = now;
    }
    const kept = [...first].filter(([key]) => last.has(key));
    return { seen, away, walkingOff, lingering: lingering.size, roundabout, cameByKind, crossings: staffCrossings(t), doorSteps: doorSteps(t), kept: kept.length, rehanded: kept.filter(([key, h]) => last.get(key)!.holder !== h.holder).length, ...staffWays(t) };
  });
  // The app's seed: the doors stand clear of the furniture, which is each seed's own fit-out of the
  // shops, so its crossings and doors are its own.
  const seven = once(() => new Sim(layout, { seed: 7, startTime: 13 * 3600, people: true }).terminals!);

  it('finds every place with posts a staff door on its floor, with a walk to each post through no wall, rope, room or furniture but what its staff stand in', () => {
    // Once gate agents walked through the boarding pass readers, the podiums and the lines' ropes,
    // and baristas and shop assistants through counters, tables and gondolas.
    expect(handover().places).toBeGreaterThan(250);
    expect(handover().legs).toBeGreaterThan(1000);
    // The shift's seed, and the app's, whose shops are fitted out apart.
    for (const { makeshift, crossing, through, inFurniture, outside, onWall } of [handover(), staffWays(seven())]) {
      expect(makeshift).toEqual([]);
      expect(crossing).toEqual([]);
      expect(through).toEqual([]);
      expect(inFurniture).toEqual([]);
      expect(outside).toEqual([]);
      expect(onWall).toEqual([]);
    }
  });

  it('stands no gate agent in another of the gate\'s boarding lanes', () => {
    // Once the agent of the lane by the glass stood on the other side, 0.05 m from the next lane's
    // line, at 29 gates.
    for (const inLane of [handover().inLane, staffWays(seven()).inLane]) expect(inLane).toEqual([]);
  });

  it('hands every post over in person, before the shift begins: the relief is at it before the holder leaves', () => {
    const { seen, kept, rehanded } = handover();
    expect(seen.handovers).toBeGreaterThan(200);
    expect(seen.toOneAway).toBe(0);
    expect(seen.leftByHolder).toBe(0);
    // But for the police, now and then, gone to someone held at a lane and back.
    expect(seen.outForHeld).toBeLessThan(12);
    expect(seen.afterShift).toBe(0);
    // Each relief sets off to be at the post a few minutes before the shift: none much sooner.
    expect(seen.firstHandover).toBeGreaterThan(SHIFT - 20 * 60);
    // Every post held before the change and still wanted after it is in other hands by 14:05.
    expect(kept).toBeGreaterThan(200);
    expect(rehanded).toBe(kept);
  });

  it('brings the next shift in by the ways into the building, and those they relieve home the way they came, crossing to airside beside a checkpoint', () => {
    const { seen, away } = handover();
    expect(seen.fromWays).toBeGreaterThan(200);
    // Nobody sets off sooner than the longest commute before the shift.
    expect(seen.earliest).toBeGreaterThanOrEqual(SHIFT - CONFIG.staff.longest);
    expect(seen.toWays).toBeGreaterThan(150);
    expect(handover().walkingOff.size).toBeGreaterThan(150);
    expect(seen.crossed).toBeGreaterThan(100);
    expect(away).toEqual([]);
  });

  it('brings staff in by each kind of way about as often as the weights they come by ask', () => {
    // A way of the kind drawn may not be walkable to a post, and another is taken: the shares are near the weights, not at them.
    const { seen, cameByKind } = handover();
    const comeBy = CONFIG.staff.comeBy as [string, number][];
    const total = comeBy.reduce((sum, [, weight]) => sum + weight, 0);
    for (const [kind, weight] of comeBy) expect(Math.abs((cameByKind.get(kind) ?? 0) / seen.fromWays - weight / total), kind).toBeLessThan(0.08);
  });

  it('has staff step onto airside beside every checkpoint, through no wall, rope, furniture or room, near its own staff door', () => {
    // On the app's seed, 7, a crossing once ran across a line's rope.
    for (const crossings of [handover().crossings, staffCrossings(seven())]) {
      expect(crossings.length).toBe(7);
      for (const c of crossings) {
        expect(c.found, c.name).toBe(true);
        expect(c.across, c.name).toBe(false);
        expect(c.fromDoor, c.name).toBeLessThan(40);
      }
    }
  });

  it('reaches every staff door standing off the walking grid by a step through no wall, rope, furniture or room', () => {
    // Until 4 December 26 of these steps were Customs G's officers' to one door, which stood where
    // only check-in's floor, 5 m over their own, was walked: what stood on either floor of the
    // departures level was taken to stand on both (review 0 of work unit 9, F11). Its door is now on
    // the gates' floor, in a cell, with no step.
    for (const { steps, across } of [handover().doorSteps, doorSteps(seven())]) {
      expect(steps).toBeGreaterThan(5);
      expect(across).toEqual([]);
    }
  });

  it('brings everyone else in at the staff door of their post, or of the office that sends them for a bag, and takes them out there, never at the post', () => {
    const { seen, away } = handover();
    expect(seen.created - seen.fromWays).toBeGreaterThan(200);
    // An office's runners too, out of its door and back in by it.
    expect(seen.runners).toBeGreaterThan(0);
    expect(seen.removed - seen.toWays).toBeGreaterThan(200);
    expect(away).toEqual([]);
  });

  it('brings each to work, and takes them home, by a way a short walk from the post, not one near as the crow flies but a long way round', () => {
    // Three times as far as the crow flies, and 150 m for the way round a row of desks or out of a
    // hall: a station by a terminal whose halls do not join it on that level is no way in to it.
    const { seen, roundabout } = handover();
    expect(seen.walksIn).toBeGreaterThan(200);
    expect(seen.walksHome).toBeGreaterThan(150);
    expect(roundabout).toEqual([]);
  });

  it('leaves nobody standing about who holds no post: those let go walk out by a door, or home by a way', () => {
    const { lingering } = handover();
    expect(lingering).toBe(0);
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
