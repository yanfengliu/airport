// Real road links and addressed curbs; a controlled flight can be held off its stand or moved
// from one terminal to another without changing freeway demand.
import { expect, it } from 'vitest';
import { FlightBook } from '../src/sim/airside/flights.ts';
import { showUp } from '../src/sim/behaviour/arrivals/show-up.ts';
import { CONFIG } from '../src/sim/config.ts';
import { AIRLINE_BY_CODE } from '../src/sim/fleet.ts';
import { Rng } from '../src/sim/rng.ts';
import { PURPOSE, type CurbLink } from '../src/sim/roads/airport.ts';
import { carParks } from '../src/sim/roads/car-parks.ts';
import { FlightCurbDemand } from '../src/sim/roads/flight-curbs.ts';
import { RoadSim } from '../src/sim/roads/roads.ts';
import type { Rotation } from '../src/sim/schedule.ts';
import { Sim } from '../src/sim/sim.ts';
import { arrivalStart, type PassengerHalls } from '../src/sim/terminal/passenger-halls.ts';
import { buildTerminalPlan, type Place, type PlaceKind } from '../src/sim/terminal/plan.ts';
import { scene } from './helpers/small-roads.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

const layout = loadLayoutFromDisk();
const plan = buildTerminalPlan(layout);
const hour = 3600;
const base: Rotation = {
  id: 0, airline: 'UA', type: 'B738', tail: 'N100UA', arrFlight: 'UA 10', depFlight: 'UA 11',
  from: 'SEA', to: 'LAX', arr: 23 * hour, dep: 26 * hour, paxIn: 100, paxOut: 150,
  stand: 'B2', customs: false, internationalOut: false,
};

/** A book of one flight, at stand B2. */
function flight() {
  const book = new FlightBook([base]);
  book.extendTo(0);
  const visit = [...book.visits.values()].find((v) => v.sta === base.arr)!;
  book.visits.clear();
  book.visits.set(visit.id, visit);
  return { book, visit };
}

function scenario() {
  const { book, visit } = flight();
  const road = new RoadSim(layout.roads, layout.land.bounds, carParks(layout), new Rng(42));
  const demand = new FlightCurbDemand(book, layout.airfield.stands, road.net, road.airport.curbLinks('departures'), road.airport.curbLinks('arrivals'), plan);
  return { book, visit, road, demand };
}

it('preserves each flight’s represented local demand across midnight, with pickups following actual parking', () => {
  const { visit, demand } = scenario();
  visit.onBlockAt = visit.sta + hour;
  let pickUps = 0;
  let dropOffs = 0;
  let peakPickup = 0;
  let peakTime = 0;
  for (let t = visit.std - 5 * hour; t < visit.std; t += 60) {
    demand.update(t);
    const rates = demand.perHour;
    if (t < visit.onBlockAt) expect(rates.pickUp).toBe(0);
    if (rates.pickUp > peakPickup) {
      peakPickup = rates.pickUp;
      peakTime = t;
    }
    dropOffs += rates.dropOff / 60;
    pickUps += rates.pickUp / 60;
  }
  const represented = CONFIG.curbTraffic.tripsPerPassenger * (1 - AIRLINE_BY_CODE.UA.connecting);
  expect(dropOffs).toBeCloseTo(visit.rotation.paxOut * represented, 9);
  expect(pickUps).toBeCloseTo(visit.rotation.paxIn * represented, 9);
  expect(Math.abs((peakTime - visit.onBlockAt) / 60 - CONFIG.curbTraffic.domesticArrival[1])).toBeLessThanOrEqual(1);
});

it('matches local arrival times by bag and market, and sends the same wave to the curbs across midnight', () => {
  for (const international of [false, true]) {
    const { visit, demand } = scenario();
    visit.rotation = { ...base, internationalOut: international };
    const p = international ? CONFIG.travellers.showUp.international : CONFIG.travellers.showUp.domestic;
    const rng = new Rng(7).fork(international ? 'international' : 'domestic');
    const parties = Array.from({ length: 50_000 }, () => showUp(p, rng)).sort((a, b) => a.lead - b.lead);
    // SFO 2018, valid bag answers among passengers starting here. The
    // quartiles and 90th percentile include the parties who cut it fine.
    const checked = parties.filter((r) => r.errand);
    expect(Math.abs(checked.length / parties.length - (international ? 0.804 : 0.473))).toBeLessThan(0.01);
    expect(checked[0].lead).toBeGreaterThanOrEqual((international ? 90 : 50) * 60);
    expect(checked.some((r) => r.late)).toBe(false);
    expect(parties.some((r) => r.late)).toBe(true);
    for (const group of [checked, parties.filter((r) => !r.errand)]) {
      const target = international ? (group === checked ? [140, 175, 210, 250] : [125, 155, 190, 235])
        : (group === checked ? [101, 125, 155, 185] : [86, 110, 145, 180]);
      for (const [i, fraction] of [0.25, 0.5, 0.75, 0.9].entries()) {
        expect(Math.abs(group[Math.floor(fraction * group.length)].lead / 60 - target[i])).toBeLessThan(5);
      }
    }
    const cars = base.paxOut * (1 - AIRLINE_BY_CODE.UA.connecting) * CONFIG.curbTraffic.tripsPerPassenger;
    let cumulative = 0, index = 0, error = 0;
    for (let minute = 1; minute <= 300; minute++) {
      demand.update(visit.std - minute * 60);
      expect(demand.perHour.dropOff).toBeGreaterThanOrEqual(0);
      cumulative += demand.perHour.dropOff / (cars * 60);
      while (index < parties.length && parties[index].lead <= minute * 60) index++;
      error = Math.max(error, Math.abs(cumulative - index / parties.length));
    }
    expect(index).toBe(parties.length);
    expect(cumulative).toBeCloseTo(1, 10);
    expect(error).toBeLessThan(0.012);
  }
});

it('brings international departures earlier and gives arriving parties longer to clear customs', () => {
  const { visit, demand } = scenario();
  visit.rotation = { ...base, internationalOut: true, customs: true };
  visit.onBlockAt = visit.std - 4 * hour;
  demand.update(visit.std - 3.5 * hour);
  expect(demand.perHour.dropOff).toBeGreaterThan(0);
  demand.update(visit.onBlockAt + 65 * 60);
  expect(demand.perHour.pickUp).toBeGreaterThan(0);
  visit.rotation = base;
  demand.update(visit.std - 3.5 * hour + 60);
  expect(demand.perHour.dropOff).toBe(0);
  demand.update(visit.onBlockAt + 66 * 60);
  expect(demand.perHour.pickUp).toBe(0);
});

it('dispatches vehicles to the claim hall of the changed stand and completes their lower-level stops', () => {
  const { book, visit, road } = scenario();
  visit.stand = 'F5';
  visit.onBlockAt = 8 * hour;
  visit.std = 18 * hour;
  visit.rotation = { ...base, paxIn: 350 };
  road.through.scale = 0;
  road.airport.connectFlights(book, layout.airfield.stands, plan);
  const called = new Set<number>();
  for (let t = visit.onBlockAt; t <= visit.onBlockAt + hour; t += CONFIG.dt) {
    road.step(CONFIG.dt, t, t);
    for (const v of road.traffic.vehicles) {
      if (v.purpose === PURPOSE.pickUp && v.stopLink >= 0) called.add(v.stopLink);
    }
  }
  expect(road.airport.stats.pickUps).toBeGreaterThan(10);
  expect(road.airport.stats.dropOffs).toBe(0);
  const right = plan.claim.get('F')!.domestic;
  const old = plan.claim.get('B')!.domestic;
  expect(called.size).toBeGreaterThan(0);
  for (const id of called) {
    const l = road.net.links[id];
    expect(l.name).toBe('Arrivals');
    const p = road.net.point(l, l.len / 2, 0, { x: 0, y: 0, z: 0, heading: 0 });
    expect(Math.hypot(p.x - right.x, p.y - right.y)).toBeLessThan(Math.hypot(p.x - old.x, p.y - old.y));
  }
});

/**
 * The curbs of the map over `minutes`, from where `sim` is, looked at a minute apart as the curb
 * benchmark looks at them: for each curb the most vehicles waiting to pull up on its road, and the
 * most bound for it standing on the four roads before it on their way (the next road on, and the
 * three after); and the most standing on any one road, so that a queue moved off the curbs counts
 * too. With them, over every step, the longest anyone stood (`TrafficStats.longestStuck`, from
 * now: a stand between two looks would slip through them); the stops made and given up, and the
 * turns missed; and the errands that waited for room on the road where they would start, the
 * longest any waited and the most waiting at one place, those given up, and those that had no way
 * to go.
 */
function curbsOver(sim: Sim, minutes: number) {
  const { traffic, airport } = sim.roads!;
  const curbs = new Set([...airport.departuresCurbs, ...airport.arrivalsCurbs].map((l) => l.id));
  const [stats, served] = [{ ...traffic.stats }, { ...airport.stats }];
  traffic.stats.longestStuck = 0;
  airport.stats.longestWait = 0;
  airport.stats.mostWaiting = 0;
  const most = { waiting: 0, before: 0, standing: 0, waitingAt: '', beforeAt: '', standingAt: '' };
  for (let minute = 0; minute < minutes; minute += 1) {
    sim.run(60);
    const waiting = new Map<number, number>();
    const before = new Map<number, number>();
    const standing = new Map<number, number>();
    for (const v of traffic.vehicles) {
      if (v.gone || v.stoppedUntil >= 0 || v.v >= 0.4) continue;
      standing.set(v.link, (standing.get(v.link) ?? 0) + 1);
      if (!curbs.has(v.stopLink)) continue;
      const ahead = v.route.indexOf(v.stopLink, v.routeAt) - v.routeAt;
      if (v.link === v.stopLink) waiting.set(v.stopLink, (waiting.get(v.stopLink) ?? 0) + 1);
      else if (ahead >= 0 && ahead <= 3) before.set(v.stopLink, (before.get(v.stopLink) ?? 0) + 1);
    }
    for (const [link, n] of waiting) if (n > most.waiting) [most.waiting, most.waitingAt] = [n, `link ${link}, minute ${minute}`];
    for (const [link, n] of before) if (n > most.before) [most.before, most.beforeAt] = [n, `link ${link}, minute ${minute}`];
    for (const [link, n] of standing) if (n > most.standing) [most.standing, most.standingAt] = [n, `link ${link}, minute ${minute}`];
  }
  return {
    ...most,
    stood: traffic.stats.longestStuck,
    givenUp: traffic.stats.stopsMissed - stats.stopsMissed,
    missedTurns: traffic.stats.missedTurns - stats.missedTurns,
    pickUps: airport.stats.pickUps - served.pickUps,
    dropOffs: airport.stats.dropOffs - served.dropOffs,
    waited: airport.stats.waited - served.waited,
    longestWait: airport.stats.longestWait,
    mostWaiting: airport.stats.mostWaiting,
    turnedAway: airport.stats.turnedAway - served.turnedAway,
    noWay: airport.stats.noWay - served.noWay,
  };
}

/**
 * Errands whose start had no room waited there a moment, as a driver joins a moment after one
 * that has just come on: none for long, never more than a few at one place, and none given up.
 * Until they waited, they were turned away, as many as 25 and 34 on these runs, how many going by
 * how the random draws fell (review 3).
 */
function expectShortWaits(seen: { waited: number; longestWait: number; mostWaiting: number; turnedAway: number }): void {
  expect(seen.waited).toBeGreaterThan(0);
  expect(seen.longestWait).toBeLessThan(10);
  expect(seen.mostWaiting).toBeLessThanOrEqual(5);
  expect(seen.turnedAway).toBe(0);
}

it('keeps the curbs clear at the midday peak of customs G, with the app opened at 11:30 on seed 3: drivers pull in at the spaces along each curb', () => {
  // At the peak the flights clearing customs G send about 400 cars an hour to the curbs near it,
  // the International Terminal's pick-up curb and Terminal 3's. While every driver for a curb kept
  // to its kerb lane, waiting behind whoever stood there, the kerb lane was a queue as well as
  // where vehicles stood (seed 7 from 11:30: 3 at the hall's curb on average, where its 115 m has
  // room for 15, and 21 standing behind them). From the app's own start at 11:30 on seed 3, with
  // the roads alone, up to 27 stood waiting to pull up on the hall's pick-up road, up to 34 bound
  // for Terminal 3's curb stood on the four roads before it, behind those pulled up at Terminal 1's
  // and 2's, 56 stood on Arrivals road 1192, one vehicle stood 225 s, and 22 stops were given up.
  // Drivers now come along a curb in the lane beside the kerb lane and pull in at a space near
  // their place, and those going on go round anyone pulled up (docs/design/road-lanes.md, The
  // kerb): 1, 4, 13 (at a signal on East Millbrae Avenue), 96.5 s, none given up and no turn missed,
  // with 1,158 pick-ups and 1,211 drop-offs where 1,120 and 1,215 were. The 96.5 s stood behind one
  // pulled up at the very end of Arrivals road 1191. Then 197 errands were turned away, 180 of them
  // for a car park, as one in four of the road ends taken for car parks could not be reached or led
  // nowhere; with the car parks the map draws (docs/design/car-parks.md) 21 are, all for want of room
  // where they would start, and none has no way to go, with 1,148 pick-ups and 1,212 drop-offs. The
  // longest stand was then 135 s, there again, and it is not how real drivers do: 11 bound for Terminal
  // 3 stood in the kerb lane behind a shuttle loading 156 s at the road's end, the lane beside them
  // empty, though both lanes lead on to road 1192. Their way needs the kerb lane further on, and a
  // driver goes round one pulled up only where it can come back in before the road's end
  // (`spacePast`). The owner set this run's bound at 150 s for it on 2026-12-04, as a limit to be
  // mended. A real curb keeps its end clear where its kerb lane is the way on, and its start past
  // the junction (`curbStretch`): nobody now pulls up within 21.9 m of the end of 1191, room for the
  // longest vehicle to get by the last one pulled up and back in; and those bound for Terminal 3
  // come along 1191 in the lane beside, out of the way of those loading, and move over on 1192
  // (`lanesFor`). Then 1, 1, 13 (at the signal where a freeway ramp meets East Millbrae Avenue),
  // 54 s there too, none given up and no turn missed, with 1,157 pick-ups and 1,211 drop-offs and
  // 19 errands turned away; the bound is back at 120 s. With review 3's mends (a space past those
  // standing made for only where a driver can stop for it braking as it likes to, and the rest):
  // 1, 1, 14, 46 s there too, none given up and no turn missed, with 1,151 pick-ups and 1,209
  // drop-offs and 25 errands turned away. With an errand whose start has no room waiting there for
  // it (`comeOn`): 1, 1, 14, 49 s, none given up and no turn missed, with 1,159 pick-ups and 1,219
  // drop-offs; 23 waited, none for more than 1 s, and none was turned away.
  const { seconds, roads } = CONFIG.warmUp;
  const sim = new Sim(layout, { seed: 3, startTime: 11.5 * hour - seconds, roads: true });
  sim.warmUp(seconds, roads);
  const seen = curbsOver(sim, 100);
  expect(seen.waiting, seen.waitingAt).toBeLessThanOrEqual(5);
  expect(seen.before, seen.beforeAt).toBeLessThanOrEqual(5);
  expect(seen.standing, seen.standingAt).toBeLessThanOrEqual(20);
  expect(seen.stood).toBeLessThan(120);
  expect(seen.givenUp).toBeLessThanOrEqual(5);
  expect(seen.missedTurns).toBeLessThanOrEqual(5);
  // Served as before: at least 97% of the pick-ups and drop-offs. Every errand comes on: one whose
  // start has no room waits there a moment, and none waits long (`AirportTraffic.comeOn`).
  expect(seen.pickUps).toBeGreaterThanOrEqual(1087);
  expect(seen.dropOffs).toBeGreaterThanOrEqual(1179);
  expectShortWaits(seen);
  expect(seen.noWay).toBe(0);
});

it('keeps every curb on the map clear from 10:00 to 13:00 on seed 7, serving as many as before', () => {
  // The same over a longer stretch of the day on another seed, with the roads alone from 10:00.
  // With every driver for a curb in its kerb lane behind whoever stood there, up to 19 stood
  // waiting on a curb's road at once (with each driver making for a curb with room left, as now;
  // 35 when the curbs were picked by their lengths alone), 26 bound for one on the four roads
  // before it, 31 on Arrivals road 1192, one vehicle 155 s, and 11 stops were given up. Now 1, 6, 19
  // (at a signal), 106 s, none given up and 1 turn missed, with 1,775 pick-ups and 1,795 drop-offs
  // where 1,754 and 1,784 were. The 106 s stood behind one pulled up at the very end of Terminal 3's
  // Arrivals road 2839, whose kerb lane is the only way on, a limit the design records; looked at a
  // minute apart, as this test first was, a stand of 136.5 s there on the code before the second
  // review's mends went unseen. Then 351 errands were turned away, 325 for want of a way to a car
  // park or out of one; with the car parks the map draws 30 are, none for want of a way: 1, 3, 15,
  // 112 s, none given up and no turn missed, with 1,772 pick-ups and 1,792 drop-offs. The turn
  // missed was a driver for a car park on Airport Access Road, two lanes or more from its turn into
  // the Terminal 2 Turnaround 72 m on, a way drivers for a car park no longer plan (`drivable`). With
  // the curbs' ends kept clear (`curbStretch`), nobody pulls up at the very end of 2839 or 1191, and
  // with drivers going on kept out of the curbs' kerb lanes (`lanesFor`): 1, 0, 16, 49 s (at the
  // signal where a freeway ramp meets East Millbrae Avenue), none given up and no turn missed, with
  // 1,772 pick-ups and 1,793 drop-offs and 34 errands turned away. Before a driver out in the lane
  // beside stopped making for a space it had passed (`spaceLevel`), 100.5 s on Arrivals road 1192.
  // With review 3's mends: 1, 1, 14, 47 s there too, none given up and no turn missed, with 1,772
  // pick-ups and 1,784 drop-offs and 34 errands turned away. With an errand whose start has no room
  // waiting there for it (`comeOn`): 1, 1, 14, 51 s, none given up and no turn missed, with 1,787
  // pick-ups and 1,797 drop-offs; 35 waited, none for more than 1.5 s, at most 2 at one place.
  const sim = new Sim(layout, { seed: 7, startTime: 10 * hour, roads: true });
  const seen = curbsOver(sim, 180);
  expect(seen.waiting, seen.waitingAt).toBeLessThanOrEqual(5);
  expect(seen.before, seen.beforeAt).toBeLessThanOrEqual(10);
  expect(seen.standing, seen.standingAt).toBeLessThanOrEqual(20);
  expect(seen.stood).toBeLessThan(120);
  expect(seen.givenUp).toBeLessThanOrEqual(5);
  expect(seen.missedTurns).toBeLessThanOrEqual(5);
  expect(seen.pickUps).toBeGreaterThanOrEqual(1702);
  expect(seen.dropOffs).toBeGreaterThanOrEqual(1731);
  expectShortWaits(seen);
  expect(seen.noWay).toBe(0);
});

it('uses the flight book on the normal simulation path while freeway traffic keeps its own demand', () => {
  const sim = new Sim(layout, { seed: 5, startTime: 8 * hour, roads: true });
  sim.step();
  expect(sim.roads!.airport.curbDemandPerHour.dropOff).toBeGreaterThan(0);
  for (const visit of sim.airside.book.visits.values()) visit.rotation = { ...visit.rotation, paxIn: 0, paxOut: 0 };
  sim.run(61);
  expect(sim.roads!.airport.curbDemandPerHour).toEqual({ dropOff: 0, pickUp: 0 });
  expect(sim.roads!.through.roads.get('US 101')!.admitted).toBeGreaterThan(0);
});

/**
 * The share of a flight's pick-ups each of three made-up curbs gets, its passengers claiming their
 * bags at `claim` and coming out by the nearest of `ways`. Terminal 0's curb is the first 300 m of
 * a road of 1 km along y = 0; terminal 1's are the whole of a road of 150 m along y = 200 and the far
 * 90 m of a road of 800 m along y = 240, whose own middle is at (150, 240) and the 90 m's at (505, 240).
 * The curbs are 324, 174 and 114 m long, a vehicle's length past where vehicles pull up at each end;
 * `bound` says how many vehicles are on their way to each road's curb or standing there.
 */
function pickUpShares(claim: [number, number], ways: [number, number][], buildingAt: (x: number, y: number) => number, bound: (road: number) => number = () => 0): number[] {
  const { book, visit } = flight();
  visit.onBlockAt = visit.sta;
  const on = scene([
    { pts: [[0, 0], [1000, 0]], lanes: 2, back: 0 },
    { pts: [[75, 200], [225, 200]], lanes: 2, back: 0 },
    { pts: [[-250, 240], [550, 240]], lanes: 2, back: 0 },
  ], 13);
  const curb = (way: number, building: number, from: number, to: number): CurbLink => ({ link: on.net.links[on.link(way)], building, from, to, lo: from - 14, hi: to + 10 });
  const at = (kind: PlaceKind, [x, y]: [number, number]): Place => ({ id: 0, kind, name: kind, floor: 0, x, y, cell: 0, area: 'X', size: 0, room: -1, heading: 0 });
  const halls: PassengerHalls = {
    holdroom: new Map([[visit.stand, at('holdroom', claim)]]),
    claim: new Map([['X', { domestic: at('claim', claim), international: at('claim', claim) }]]),
    customs: new Map(),
    checkpoint: new Map([['X', at('checkpoint', claim)]]),
    ways: ways.map((w) => at('pickup', w)),
    buildingAt,
  };
  const stands = layout.airfield.stands.filter((s) => s.id === visit.stand);
  const demand = new FlightCurbDemand(book, stands, on.net, [], [curb(0, 0, 0, 300), curb(1, 1, 0, 150), curb(2, 1, 710, 800)], halls);
  demand.update(visit.onBlockAt + 20 * 60);
  expect(demand.perHour.pickUp).toBeGreaterThan(0);
  const rng = new Rng(3);
  const count = [0, 0, 0];
  for (let i = 0; i < 4000; i += 1) count[demand.pick('pickUp', rng, (link) => bound(link.edge)).edge] += 1;
  return count.map((n) => n / 4000);
}

it('sends each driver to the curbs near the hall in proportion to the room left at each, counting the vehicles on their way to it, and by length alone where every one is full', () => {
  // The hall of the first case below: terminal 0's curb of 324 m and terminal 1's first of 174 m,
  // a vehicle taking 7 m of one. With the first full the cars go to the second, and the other way
  // round; with the first half full, as much room is left at each.
  const near = (bound: (road: number) => number): number[] => pickUpShares([150, 100], [[150, 10], [150, 195]], (_x, y) => (y < 100 ? 0 : 1), bound);
  expect(CONFIG.curbTraffic.vehicleSpace).toBe(7);
  expect(near((road) => (road === 0 ? 47 : 0))).toEqual([0, 1, 0]);
  expect(near((road) => (road === 1 ? 25 : 0))).toEqual([1, 0, 0]);
  const half = near((road) => (road === 0 ? 23 : 0));
  expect(half[0]).toBeCloseTo(0.5, 1);
  expect(half[1]).toBeCloseTo(0.5, 1);
  const full = near((road) => (road === 0 ? 47 : road === 1 ? 25 : 0));
  expect(full[0]).toBeCloseTo(300 / 450, 1);
  expect(full[1]).toBeCloseTo(150 / 450, 1);
  expect(full[2]).toBe(0);
});

it('spreads a flight’s cars over the curbs near the hall its passengers come and go from, whichever terminal’s, by the middle of where vehicles pull up along each and in proportion to how long that is', () => {
  // The passengers claim their bags at (150, 100), 100 m from the middle of terminal 0's curb and
  // of terminal 1's first, and 382 m from that of its second, whose road's middle is 140 m off.
  // They come out into terminal 0 by its door at (150, 10), 90 m off, near its curb; terminal 1's
  // door is 95 m off. So both curbs near the hall, by their lengths, and not only the one near the
  // door: the hall's cars are not all sent to one terminal's curb.
  const shares = pickUpShares([150, 100], [[150, 10], [150, 195]], (_x, y) => (y < 100 ? 0 : 1));
  expect(shares[0]).toBeCloseTo(300 / 450, 1);
  expect(shares[1]).toBeCloseTo(150 / 450, 1);
  expect(shares[2]).toBe(0);
});

it('sends some of a flight’s cars to the nearest curb of the terminal its passengers come out into, however far it is from their hall', () => {
  // A boarding area's claim hall at (150, 330), whose passengers come out into terminal 0 by its
  // door 10 m off: terminal 0's curb is 330 m from the hall, 200 m further than terminal 1's first.
  const shares = pickUpShares([150, 330], [[150, 320]], (_x, y) => (y > 325 ? 2 : 0));
  expect(shares[0]).toBeCloseTo(300 / 450, 1);
  expect(shares[1]).toBeCloseTo(150 / 450, 1);
  expect(shares[2]).toBe(0);
});

it('collects the full customs arrival at the curbs near the claim hall its passengers come out of, the curb of the terminal they come out into among them, while departures keep their local share', () => {
  const { visit, demand } = scenario();
  visit.stand = 'F5';
  visit.rotation = { ...base, from: 'MEX', customs: true };
  visit.onBlockAt = visit.sta;
  const holdroom = plan.holdroom.get('F5')!;
  expect(arrivalStart(plan, holdroom, true).area).toBe('G');
  const { buildings } = layout.terminals;
  const picks = new Map<string, number>();
  const rng = new Rng(42);
  let pickups = 0, dropoffs = 0;
  for (let t = visit.std - 5 * hour; t <= visit.std; t += 60) {
    demand.update(t);
    if (demand.perHour.pickUp > 0) {
      for (let i = 0; i < 20; i += 1) {
        const { name } = buildings[layout.roads.edges[demand.pick('pickUp', rng).edge].curb!.building];
        picks.set(name, (picks.get(name) ?? 0) + 1);
      }
    }
    pickups += demand.perHour.pickUp / 60;
    dropoffs += demand.perHour.dropOff / 60;
  }
  expect(pickups).toBeCloseTo(100 * CONFIG.curbTraffic.tripsPerPassenger, 9);
  expect(dropoffs).toBeCloseTo(150 * CONFIG.curbTraffic.tripsPerPassenger * (1 - AIRLINE_BY_CODE.UA.connecting), 9);
  // Its passengers come out of customs G into the International Terminal's hall, whose pick-up
  // curb, on the lower road along its west front, is as near their claim hall as any at the middle
  // of where vehicles pull up along it, 154 m, though the middle of its road is 247 m; Terminal 3's
  // two curbs at 153 and 184 m take the rest, by how long each is. By the roads' middles, and with
  // no thought of the terminal they come out into, none went to the hall's curb.
  const all = [...picks.values()].reduce((sum, n) => sum + n, 0);
  expect(new Set(picks.keys())).toEqual(new Set(['International Terminal Main Hall', 'Terminal 3']));
  expect(picks.get('International Terminal Main Hall')! / all).toBeGreaterThan(0.2);
});
