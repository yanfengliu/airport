// The morning opening used to send all 1,307 passengers on five parked flights back through
// their cabin doors at once. Count people, including everyone in each travel party.
import { expect, it } from 'vitest';
import { describeEntity, type PickSources } from '../src/app/inspect.ts';
import { CONFIG } from '../src/sim/config.ts';
import { Sim } from '../src/sim/sim.ts';
import { ACT, BRIDGE_FLOW, STEP } from '../src/sim/terminal/people.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { APP_RUN } from '../tools/sim/fingerprint.ts';
import { appSim } from '../tools/studies/study.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

const layout = loadLayoutFromDisk();

it('reconstructs inbound cart and belt history for the same people who already cleared passports', () => {
  const sim = new Sim(layout, { seed: 7, startTime: 9 * 3600, people: true });
  const t = sim.terminals!;
  const owners = new Set(Array.from(t['fromAbroad'].values(), p => p.serial));
  const shown = new Set<number>();
  let longestRide = 0;
  for (const [belt] of t.fittings.carousels.entries()) {
    for (const bag of t.carouselCases(belt, sim.time)) {
      expect(owners.has(bag.party)).toBe(true);
      expect(shown.has(bag.id)).toBe(false);
      shown.add(bag.id);
      const flight = t['caseOwners'].get(bag.id)!;
      expect(flight.serial).toBe(bag.party);
      const arrival = sim.airside.book.visits.get(flight.visitId)!;
      const status = t['reclaim'].inspectCase(bag.id, sim.time)!;
      expect(status.onBelt).toBe(true);
      expect(status.ready).toBeGreaterThan(arrival.onBlockAt);
      expect(bag.fedAt).toBeGreaterThanOrEqual(status.ready);
      expect(bag.fedAt).toBeLessThanOrEqual(sim.time);
      expect(t.inspectBag(bag.id)?.ownerSerial).toBe(bag.party);
      longestRide = Math.max(longestRide, sim.time - bag.fedAt);
    }
  }
  expect(shown.size).toBeGreaterThan(10);
  expect(longestRide).toBeGreaterThan(60);
  for (const bag of t.baggageLogistics.bags()) {
    if (shown.has(bag.id)) expect([bag.zone, bag.stage]).toEqual(['hidden', 'claimHandedOff']);
  }
});

it('reconstructs only whole parties with time to have reached claim, keeping them on their own flights', () => {
  const sim = new Sim(layout, { seed: APP_RUN.seed, startTime: APP_RUN.clock - CONFIG.warmUp.seconds, people: true });
  const t = sim.terminals!, p = t.people;
  const recent = [...sim.airside.book.visits.values()].filter(v => v.rotation.customs && v.onBlockAt >= sim.time - CONFIG.groundService.prestartPassengersGoneAfter && v.onBlockAt <= sim.time);
  const placed = new Map<number, number>();
  for (const [id, { area, serial }] of t['fromAbroad']) {
    const hall = t.plan.customs.get(area)!;
    expect(p.serial[id]).toBe(serial);
    expect(p.floor[id]).toBe(FLOOR.arrivals);
    expect(t.queues.get(hall.id)!.servers.some(s => Math.hypot(s.exitX - p.x[id], s.exitY - p.y[id]) < 0.01)).toBe(true);
    placed.set(p.visit[id], (placed.get(p.visit[id]) ?? 0) + p.size[id]);
  }
  expect(recent.some(v => v.deplaned > 0 && v.deplaned < v.rotation.paxIn)).toBe(true);
  expect(placed.size).toBeGreaterThan(1);
  for (const v of recent) {
    expect(placed.get(v.id) ?? 0).toBe(v.deplaned);
    const earliest = v.onBlockAt + CONFIG.turnaround.bridgeOn[0] + v.deplaned * CONFIG.turnaround.deplaning.international;
    if (v.deplaned) expect(earliest).toBeLessThan(sim.time);
  }
  expect(t.stats.arriving.created).toBe(recent.reduce((n, v) => n + v.deplaned, 0));
  expect(t.audit().arrivingHere).toBe(t.stats.arriving.created);
});

it('opens with people coming off their aircraft, walking to each passport hall and being served, without a delayed surge', () => {
  const sim = appSim(layout, APP_RUN.seed, APP_RUN.clock);
  const t = sim.terminals!, p = t.people;
  const halls = [...t.plan.customs.values()];
  expect(halls.map(h => h.area).sort()).toEqual(['A', 'G']);
  const queues = halls.map(h => t.queues.get(h.id)!);
  const waiting = (line: number[]) => line.reduce((n, id) => n + p.size[id], 0);
  const unloading = [...sim.airside.book.visits.values()].filter(v => v.rotation.customs && v.deplaned > 0 && v.deplaned < v.rotation.paxIn);
  expect(unloading.reduce((n, v) => n + v.rotation.paxIn - v.deplaned, 0)).toBeGreaterThan(300);
  // A remote aircraft and its terminal doorway have different identifiers. A traveller
  // selected at the apparent dead end of G used to say only “Gate R80”.
  const remote = [...t['fromAbroad']].find(([id, { serial }]) =>
    p.serial[id] === serial && p.floor[id] === FLOOR.airside && sim.airside.book.visits.get(p.visit[id])?.stand === 'R80');
  expect(remote).toBeDefined();
  const [id, { serial }] = remote!;
  const gate = t.plan.holdroom.get('G8')!;
  const door = t.galleryDoors.get(gate.id)!;
  const start = p.plannedPath(id).find(point => point.floor === FLOOR.arrivals)!;
  expect(Math.hypot(start.x - door.approach.x, start.y - door.approach.y)).toBeLessThan(0.01);
  const card = describeEntity(sim, { kind: 'person', serial }, true, {} as PickSources, () => {})!;
  expect(JSON.stringify(card.rows.find(([key]) => key === 'Flight'))).toContain('Stand R80 → Gate G8');
  const crossing = new Set<number>();
  for (const [i, q] of queues.entries()) {
    const hall = halls[i];
    let walking = 0, withBags = 0;
    for (const [id, { area, serial }] of t['fromAbroad']) {
      if (area !== hall.area || serial !== p.serial[id]) continue;
      const script = p.restOf(id);
      if (!script.some((op, k) => k % 2 === 0 && op === STEP.queue && p.queueAt(script[k + 1]) === q)) continue;
      if (p.bridge[id] === BRIDGE_FLOW.arriving) {
        crossing.add(serial);
        expect(t.inspectPerson(serial)!.now).toContain('Deplaning');
      }
      if (p.act[id] === ACT.walk && Math.hypot(p.x[id] - hall.x, p.y[id] - hall.y) > 60) {
        walking += p.size[id];
        const info = t.inspectPerson(serial)!;
        if (info.bags.length) withBags += p.size[id];
        expect(info.now).toBe(`Walking to passport control in Hall ${area}`);
        expect(info.headingTo).toBe(`Passport control ${area}`);
      }
    }
    expect(walking, hall.area).toBeGreaterThan(25);
    expect(withBags, hall.area).toBeGreaterThan(0);
    expect(q.servers.some(s => s.serving >= 0)).toBe(true);
    expect(waiting(q.line)).toBeGreaterThan(0);
    expect(waiting(q.line)).toBeLessThan(q.capacity / 2);
  }
  expect(crossing.size).toBeGreaterThan(5);
  // Follow the same parties into the lines and check the next wave, not just the opening frame.
  const entered = new Set<number>();
  for (let minute = 1; minute <= 20; minute++) {
    sim.run(60);
    for (const [i, q] of queues.entries()) {
      expect(waiting(q.line)).toBeLessThan(q.capacity * 0.75);
      for (const id of q.line) {
        const serial = p.serial[id];
        if (!crossing.has(serial) || entered.has(serial)) continue;
        entered.add(serial);
        expect(t.inspectPerson(serial)!.now).toBe(`Queuing for passport control in Hall ${halls[i].area}`);
      }
    }
  }
  expect(entered.size).toBeGreaterThan(5);
  for (const v of unloading) expect(v.deplaned).toBe(v.rotation.paxIn);
  const { arriving, bags } = t.stats;
  expect(arriving.left + t.audit().arrivingHere).toBe(arriving.created);
  expect(bags.collected + bags.lost + bags.swept + t.arrivingBagsInside()).toBe(bags.arrived);
});
