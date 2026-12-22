// Close a runway with aircraft already committed, approaching, crossing, taxiing or on a tug.
// Check the real mapped paths and ground claims, as well as the assignments in the flight book.
import { describe, expect, it } from 'vitest';
import { darkRunways } from '../src/render/runway-status.ts';
import { TaxiNet } from '../src/sim/airfield/net.ts';
import { buildPath, fuselageAt, newFuselage } from '../src/sim/airfield/path.ts';
import { Traffic, newMover } from '../src/sim/airfield/traffic.ts';
import { runwayStretches, type Aircraft } from '../src/sim/airside/aircraft.ts';
import { SOUTHEAST_PLAN, Tower, WEST_PLAN, shortestRunway } from '../src/sim/airside/tower.ts';
import { CONFIG } from '../src/sim/config.ts';
import { Sim } from '../src/sim/sim.ts';
import { headOnInAir, runwayConflicts, stripsOf } from '../tools/sim/conflicts.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

const layout = loadLayoutFromDisk();
const strips = stripsOf(layout);
const bodies = ['regional', 'narrow', 'wide', 'super'] as const;

function morning(minutes: number, seconds: number): Sim {
  const sim = new Sim(layout, { seed: 7, startTime: 8 * 3600 });
  sim.run(minutes * 60 + seconds);
  return sim;
}

const outbound = (a: Aircraft) => a.phase === 'pushback' || a.phase === 'starting' || a.phase === 'taxiOut';
const pose = (a: Aircraft) => [a.x, a.y, a.heading, a.speed, a.mover.s, a.mover.v];

/** Check for conflicting movements throughout the change, not only at the end. */
function watch(sim: Sim, seconds: number): void {
  const { aircraft, tower, traffic } = sim.airside;
  const conflicts = new Set<string>();
  const first: string[] = [];
  const until = sim.time + seconds;
  const cleared = [...tower.runways.values()].map((r) => r.cleared);
  const rolling = aircraft.filter((a) => a.phase === 'takeoff').map((a) => a.id);
  while (sim.time < until) {
    sim.step();
    runwayConflicts(strips, aircraft, conflicts, (a, b) => a.id + ' and ' + b.id, first);
    headOnInAir(aircraft, conflicts);
    for (const a of aircraft) {
      if (a.phase !== 'takeoff' || !tower.closed.has(tower.runwayOf(a.runwayEnd).id)) continue;
      if (!cleared.includes(a.id) && !rolling.includes(a.id)) throw Error('New takeoff from closed ' + a.runwayEnd);
    }
    if (sim.steps % 4 === 0 && traffic.orderBroken()) throw Error('Broken claim order at ' + sim.time);
  }
  expect([...conflicts], first.join(', ')).toEqual([]);
  expect(traffic.outOfOrder).toBe(0);
}

describe('changing a departure runway', () => {
  it('keeps the wheels and braking distance on their path during pushback, engine start and taxi', () => {
    const sim = morning(16, 15);
    const { aircraft, net, tower, traffic } = sim.airside;
    const group = aircraft.filter((a) => outbound(a) && a.runwayEnd === '01L');
    expect(new Set(group.map((a) => a.phase))).toEqual(new Set(['pushback', 'starting', 'taxiOut']));
    const before = group.map((a) => ({ pose: pose(a), path: a.mover.next ?? a.mover.path!, push: a.mover.next && a.mover.path }));
    sim.setRunwayClosed(tower.runwayOf('01L').id, true);
    expect(traffic.orderBroken()).toBe(false);
    group.forEach((a, i) => {
      expect([a.runwayEnd, a.visit.departureRunway]).toEqual(['01R', '01R']);
      expect(pose(a)).toEqual(before[i].pose);
      if (before[i].push) expect(a.mover.path).toBe(before[i].push);
      const path = a.mover.next ?? a.mover.path!;
      const through = path.origin + (a.mover.next ? 0 : a.speed ** 2 / (2 * CONFIG.taxi.decel));
      for (const s of [path.origin, through]) {
        expect(fuselageAt(path, s, newFuselage())).toEqual(fuselageAt(before[i].path, s, newFuselage()));
      }
      const last = runwayStretches(net, path, path.origin).at(-1)!;
      expect([last.runway, last.leave]).toEqual([tower.runwayOf('01R').id, Infinity]);
    });
    watch(sim, 25 * 60);
    expect(group.every((a) => Number.isFinite(a.visit.airborneAt))).toBe(true);
    expect(tower.stats.takeoffs).toBeGreaterThan(10);
  });

  it('keeps one line-up clearance, changes the next hold to a crossing and finishes crossings already in progress', () => {
    const sim = morning(23, 15);
    const { aircraft, tower, traffic } = sim.airside;
    const old = tower.runwayOf('01R');
    const cleared = aircraft.find((a) => a.id === old.cleared)!;
    expect(cleared.phase).toBe('lineUp');
    const group = aircraft.filter((a) => outbound(a) && a.runwayEnd === '01R');
    const waiting = group.find((a) => old.asking.has(a.id))!;
    const crossing = group.find((a) => [...tower.runways.values()].some((r) => r.occupants.get(a.id)?.kind === 'crossing'))!;
    expect(waiting.speed).toBe(0);
    expect(crossing.speed).toBeGreaterThan(0);
    const held = traffic.under(crossing.mover);
    sim.setRunwayClosed(old.id, true);
    expect(old.cleared).toBe(cleared.id);
    expect(old.asking.has(waiting.id)).toBe(false);
    expect(waiting.runwayEnd).toBe('01L');
    expect(crossing.runwayEnd).toBe('01R');
    expect(traffic.under(crossing.mover)).toEqual(held);
    expect(traffic.orderBroken()).toBe(false);
    watch(sim, 30);
    expect(group.every((a) => a.visit.departureRunway === '01L')).toBe(true);
    watch(sim, 20 * 60);
    expect(cleared.visit.departureRunway).toBe('01R');
    expect(Number.isFinite(cleared.visit.airborneAt)).toBe(true);
    expect(group.every((a) => Number.isFinite(a.visit.airborneAt))).toBe(true);
    expect(old.cleared).toBeNull();
  });

  it('honours the clearance of an aircraft still turning onto the runway', () => {
    const sim = morning(22, 30);
    const { aircraft, tower } = sim.airside;
    const runway = tower.runwayOf('01R');
    const turning = aircraft.find((a) => a.id === runway.cleared)!;
    expect(turning.phase).toBe('taxiOut');
    expect(turning.speed).toBeGreaterThan(0);
    const path = turning.mover.path;
    sim.setRunwayClosed(runway.id, true);
    expect(turning.mover.path).toBe(path);
    const off = new Set<string>();
    expect(darkRunways(sim.airside,off).has(runway.id)).toBe(false);
    expect(runway.cleared).toBe(turning.id);
    expect(tower.mayTakeOff(turning.id, '01R', sim.time, turning.type.wake, 30, [])).toBe(false);
    watch(sim, 150);
    expect(turning.visit.departureRunway).toBe('01R');
    expect(Number.isFinite(turning.visit.airborneAt)).toBe(true);
    expect(runway.cleared).toBeNull();
    expect(darkRunways(sim.airside,off).has(runway.id)).toBe(true);
    sim.setRunwayClosed(runway.id,false);
    expect(darkRunways(sim.airside,off).size).toBe(0);
  });

  it('keeps guidance on until a landing below decision height clears the strip', () => {
    const sim = morning(0,0);
    const { aircraft, tower } = sim.airside;
    const fixed = () => aircraft.find(p=>p.phase==='approach' && p.wayFixed);
    for (let i=0;i<1200 && !fixed();i++) sim.step();
    const plane = fixed()!;
    const id = tower.runwayOf(plane.runwayEnd).id;
    sim.setRunwayClosed(id,true);
    const dark = new Set<string>();
    expect(darkRunways(sim.airside,dark).has(id)).toBe(false);
    for (let i=0;i<120 && plane.phase==='approach';i++) sim.step();
    expect(plane.phase).toBe('landing');
    expect(darkRunways(sim.airside,dark).has(id)).toBe(false);
    sim.run(180);
    expect(darkRunways(sim.airside,dark).has(id)).toBe(true);
  });

  it('holds departures at their gates and on the taxiways with all strips closed, then uses a reopened alternative', () => {
    const sim = morning(16, 15);
    const { aircraft, tower, traffic } = sim.airside;
    const departing = aircraft.filter(outbound);
    const inbound = aircraft.filter((a) => a.phase === 'approach' && !a.wayFixed);
    expect(inbound.length).toBeGreaterThan(0);
    const at = sim.time;
    for (const end of ['28L', '28R', '01L', '01R']) sim.setRunwayClosed(tower.runwayOf(end).id, true);
    expect(tower.arrivalEnds).toEqual([]);
    for (const body of bodies) expect(tower.departureEndsFor(body)).toEqual([]);
    watch(sim, 210);
    expect(aircraft.filter((a) => a.visit.offBlockAt > at)).toEqual([]);
    expect(departing.some((a) => a.holdKind.includes('closed'))).toBe(true);
    expect(departing.every((a) => a.speed === 0 && a.runwayEnd === '01R')).toBe(true);
    expect(inbound.some((a) => a.visit.goArounds > 0)).toBe(true);
    expect(inbound.every((a) => !Number.isFinite(a.visit.landedAt))).toBe(true);
    sim.setRunwayClosed(tower.runwayOf('01L').id, false);
    expect(traffic.orderBroken()).toBe(false);
    expect(departing.every((a) => a.runwayEnd === '01L')).toBe(true);
    watch(sim, 25 * 60);
    expect(departing.every((a) => Number.isFinite(a.visit.airborneAt))).toBe(true);
    expect(aircraft.some((a) => a.visit.offBlockAt > at && a.runwayEnd === '01L')).toBe(true);
  });

  it('holds short where the last taxiway at 28L has no forward exit, then resumes the same route', () => {
    const sim = new Sim(layout, { seed: 7, startTime: 13 * 3600 });
    sim.run(45 * 60);
    const { aircraft, tower, net } = sim.airside;
    const a = aircraft.find((a) => a.phase === 'taxiOut' && a.runwayEnd === '28L')!;
    const path = a.mover.path!;
    const runway = tower.runwayOf('28L');
    const other = net.lineUpNodes('28R');
    const last = path.arcs[path.arcStart.findLastIndex((s) => s <= a.mover.s)];
    expect(net.route([last], (node) => other.some((n) => n.node === node))).toBeNull();
    sim.setRunwayClosed(runway.id, true);
    watch(sim, 90);
    expect(a.holdKind).toContain('closed');
    expect(a.speed).toBe(0);
    expect(a.plannedPath(net)).toHaveLength(1);
    expect(a.mover.s).toBeLessThan(runwayStretches(net, path, path.origin).at(-1)!.enter);
    expect(runway.cleared).toBeNull();
    sim.setRunwayClosed(runway.id, false);
    expect(a.mover.path).toBe(path);
    expect(a.plannedPath(net).length).toBeGreaterThan(1);
    watch(sim, 600);
    expect(Number.isFinite(a.visit.airborneAt)).toBe(true);
    expect(a.visit.departureRunway).toBe('28L');
  });
});

it('never falls back to a closed strip or one that is too short under either plan', () => {
  const tower = new Tower(new TaxiNet(layout.airfield), () => null);
  for (const plan of [WEST_PLAN, SOUTHEAST_PLAN]) {
    tower.setPlan(plan, 0, 0);
    const strips = layout.airfield.runways;
    for (let mask = 0; mask < 1 << strips.length; mask += 1) {
      tower.closed.clear();
      strips.forEach((r, i) => {
        if (mask & (1 << i)) tower.closed.add(r.id);
      });
      for (const body of bodies) {
        const eligible = [...plan.departures, ...plan.longDepartures].filter((end) =>
          strips.some((r) => r.ends.some((e) => e.name === end) && !tower.closed.has(r.id) && r.length >= shortestRunway(body)));
        const ends = tower.departureEndsFor(body);
        expect(ends.length > 0).toBe(eligible.length > 0);
        expect(ends.every((end) => eligible.includes(end))).toBe(true);
      }
    }
  }
  expect(tower.mayLineUp(1, '01L', 0, 20, 30)).toBe(false);
  expect(tower.mayTakeOff(1, '01L', 30, 'M', 30, [])).toBe(false);
  expect(tower.mayLand(2, '28L')).toBe(false);
});

it('moves a holder ahead on a new route, but refuses the whole change if that would create a wait cycle', () => {
  const net = new TaxiNet(layout.airfield);
  const path = (pts: number[]) => buildPath(net, [{ pts, speed: 10 }], { length: 22, front: 2, reversing: false }, 30);
  for (const cycle of [false, true]) {
    const traffic = new Traffic(net);
    const a = newMover(1);
    const b = newMover(2);
    const old = path([-30, 0, 0, 0, 80, 0]);
    const replacement = path([-30, 0, 0, 0, 0, 150]);
    const other = path(cycle ? [0, 130, 0, 100, 0, -80] : [-30, 100, 0, 100, 80, 100]);
    expect(traffic.begin(a, old, null, false, 0)).toBe(true);
    expect(traffic.begin(b, other, null, false, 0)).toBe(true);
    const before = traffic.under(a);
    expect(traffic.redirect(a, replacement, replacement.origin)).toBe(!cycle);
    expect([a.rank, b.rank]).toEqual(cycle ? [0, 1] : [1, 0]);
    expect(a.path).toBe(cycle ? old : replacement);
    if (cycle) expect(traffic.under(a)).toEqual(before);
    else expect(traffic.limit(a, replacement.total, 0)).toBeLessThan(replacement.total);
    expect(traffic.orderBroken()).toBe(false);
    expect(traffic.outOfOrder).toBe(0);
  }
});
