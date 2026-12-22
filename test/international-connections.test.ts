import { expect, it } from 'vitest';
import { readArchive } from '../src/shared/archive.ts';
import { FlightBook, type Visit } from '../src/sim/airside/flights.ts';
import { CONFIG } from '../src/sim/config.ts';
import { classes } from '../src/sim/opening.ts';
import { Rng } from '../src/sim/rng.ts';
import type { Rotation } from '../src/sim/schedule.ts';
import { logisticsBagFloor } from '../src/sim/terminal/baggage-logistics.ts';
import { insidePolygon } from '../src/sim/terminal/fittings.ts';
import { ROLE, STEP } from '../src/sim/terminal/people.ts';
import { FLOOR, type PlaceKind } from '../src/sim/terminal/plan.ts';
import { Terminals } from '../src/sim/terminal/terminals.ts';
import { writeArchive } from '../tools/startup/encode.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { BaggageLogisticsLayer } from '../src/render/dynamic/baggage-logistics-layer.ts';

/** Two international arrivals and connecting flights to Seattle and Los Angeles.
 * The second flight to Los Angeles has no gate until the first closes early. */
function flights() {
  const inbound: Rotation = {
    id: 1, airline: 'UA', type: 'B738', tail: 'N100UA', arrFlight: 'UA 10', depFlight: 'UA 11',
    from: 'MEX', to: 'MEX', arr: 0, dep: 3600, paxIn: 55, paxOut: 0, stand: 'A1', customs: true, internationalOut: true,
  };
  const departure = { ...inbound, from: 'SEA', to: 'LAX', paxIn: 0, paxOut: 96, customs: false, internationalOut: false };
  const book = new FlightBook([
    inbound,
    { ...inbound, id: 2, stand: 'G2', tail: 'N101UA', arrFlight: 'UA 12' },
    { ...departure, id: 3, stand: 'E4', dep: 8100, tail: 'N102UA', depFlight: 'UA 13' },
    { ...departure, id: 4, stand: 'F9', dep: 8400, tail: 'N103UA', depFlight: 'UA 14', from: 'OAK', to: 'SEA' },
    { ...departure, id: 5, stand: '', dep: 9600, tail: 'N104UA', depFlight: 'UA 15', paxOut: 15 },
  ]);
  book.extendTo(0);
  for (const v of book.visits.values()) {
    if (v.sta < 0) book.visits.delete(v.id);
    else { v.state = 'atStand'; v.onBlockAt = 0; }
  }
  const [, , early, seattle, relief] = book.visits.values();
  const t = new Terminals(loadLayoutFromDisk(), book, new Rng(9), 0);
  return { t, book, early, seattle, relief };
}

/** Archive only the live references involved in a transfer. The prepared
 * morning's full round trip is exercised in opening.test.ts. */
function checkOpeningLinks(t: Terminals, book: FlightBook) {
  const records = {
    seats: t['connectionSeats'], visits: book.visits, desks: t.plan.recheck,
    tickets: t['internationalConnections'], lifts: t.plan.recheck.map((desk) => t['transferLift'](desk)),
  };
  const bytes = writeArchive(records, classes, 0);
  const restored = readArchive(Uint8Array.from(bytes).buffer, classes).root as typeof records;
  expect(restored.tickets.size).toBeGreaterThan(0);
  for (const [serial, ticket] of restored.tickets) {
    const original = records.tickets.get(serial)!;
    expect(ticket.onward).toBe(restored.visits.get(original.onward.id));
    expect(restored.seats.get(ticket.onward)).toBe(records.seats.get(original.onward));
    expect(restored.desks).toContain(ticket.desk);
    expect(restored.lifts).toContain(ticket.lift);
  }
}

interface Journey {
  person: number;
  size: number;
  booked: Visit;
  area: string;
  cases: number[];
  queues: PlaceKind[];
  declared: boolean;
  onward?: Visit;
  rechecked: boolean;
}

it('keeps one party and its bags through customs, re-check, renewed security and onward boarding even when a flight closes', () => {
  const { t, book, early, seattle, relief } = flights();
  const p = t.people, tickets = t['internationalConnections'];
  const journeys = new Map<number, Journey>();
  const rechecked = new Set<number>();
  const visible = new Set<number>();
  const layer = new BaggageLogisticsLayer(loadModelsFromDisk());
  const missed = new Set<number>();
  expect(t.plan.recheck.map(d => d.area).sort()).toEqual(['A', 'G']);
  for (const desk of t.plan.recheck) {
    expect(desk.floor).toBe(FLOOR.arrivals);
    expect([...t.plan.checkin.values()].flat()).not.toContain(desk);
    expect(t.baggageLogistics.network.checkinByPlace.get(desk.id)?.hallId).toBe('INTL_' + desk.area);
  }
  for (let now = 0; now <= relief.std; now += CONFIG.dt) {
    if (now === 300) {
      checkOpeningLinks(t, book);
      // Doors close while those with tickets are still clearing customs.
      // Release only the seats left after local reservations on the next flight.
      early.etd = now + 120;
      early.boardingOpen = true;
      relief.stand = 'E2';
    }
    if (now === 6700) seattle.boardingOpen = true;
    if (now === 7900) relief.boardingOpen = true;
    t.step(now, CONFIG.dt);
    for (const id of rechecked) {
      if (visible.has(id)) continue;
      const current = t.baggageLogistics.bag(id);
      if (current?.stage !== 'checkinCollector') continue;
      // A case back on the lower collector is clear of its former claim
      // hood. Its ID must still be pickable here and only on this floor.
      layer.setInside('arrivals');
      layer.update(t.baggageLogistics, 1, 11, now);
      const point = layer.positionOfBag(id);
      expect(point?.x).toBeCloseTo(current.x, 3);
      expect(point?.y).toBeCloseTo(current.y, 3);
      layer.setInside('departures');
      layer.update(t.baggageLogistics, 1, 11, now);
      expect(layer.positionOfBag(id)).toBeNull();
      visible.add(id);
    }
    for (const [serial, ticket] of tickets) {
      let trip = journeys.get(serial);
      if (!trip) {
        const person = t.personBySerial(serial);
        expect(p.visit[person]).toBe(ticket.arrivalId);
        const cases = t['reclaim'].partyCases(serial, now).filter(c => !c.lost).map(c => c.id);
        for (const id of cases) expect(t.inspectBag(id)).toMatchObject({ ownerSerial: serial, visitId: ticket.arrivalId });
        trip = { person, size: p.size[person], booked: ticket.onward, area: ticket.desk.area, cases, queues: [], declared: false, rechecked: false };
        journeys.set(serial, trip);
      }
      const i = trip.person, line = t['placeOfQueue'](p.queue[i]);
      if (line && line.kind !== trip.queues.at(-1)) trip.queues.push(line.kind);
      if (!trip.declared && t['clearing'].has(i)) {
        expect(p.visit[i]).toBe(ticket.arrivalId);
        expect(t.passengerCases(i, now).map(c => c.id)).toEqual(trip.cases);
        trip.declared = true;
      }
      if (!trip.onward && p.visit[i] === ticket.onward.id) {
        expect(trip.declared).toBe(true);
        expect(t['clearing'].has(i)).toBe(false);
        expect(p.serial[i]).toBe(serial);
        expect(p.floor[i]).toBe(FLOOR.arrivals);
        expect(p.departureCases.get(i) ?? []).toEqual(trip.cases);
        trip.onward = ticket.onward;
      }
      if (!trip.rechecked && t.checkedBags(i).length) {
        expect(t.checkedBags(i)).toEqual(trip.cases);
        expect(p.departureCases.has(i)).toBe(false);
        for (const id of trip.cases) {
          expect(rechecked.has(id)).toBe(false);
          rechecked.add(id);
          expect(t.inspectBag(id)).toMatchObject({ ownerSerial: serial, visitId: ticket.onward.id });
          expect(t['ramp'].inspectCase(id, now)).toMatchObject({ input: 'desk', fromVisitId: ticket.arrivalId, visitId: ticket.onward.id });
          const bag = t.baggageLogistics.bag(id)!;
          expect(bag.checkinPlace).toBe(ticket.desk.id);
          expect(logisticsBagFloor(bag)).toBe('arrivals');
        }
        trip.rechecked = true;
      }
    }
    for (const [serial, trip] of journeys) {
      if (trip.onward || tickets.has(serial) || missed.has(serial)) continue;
      // No seats left. The party finishes formalities and keeps its cases.
      expect(trip.declared).toBe(true);
      expect(p.serial[trip.person]).toBe(serial);
      expect(p.departureCases.get(trip.person) ?? []).toEqual(trip.cases);
      expect(trip.queues).toEqual(['customs']);
      expect(trip.booked).toBe(early);
      missed.add(serial);
    }
  }
  const all = [...journeys.values()], boarded = all.filter(j => j.onward);
  expect(visible).toEqual(rechecked);
  const people = (trips: Journey[]) => trips.reduce((n, j) => n + j.size, 0);
  expect(new Set(boarded.filter(j => j.rechecked).map(j => j.area))).toEqual(new Set(['A', 'G']));
  expect(boarded.some(j => !j.cases.length)).toBe(true);
  expect(missed.size).toBeGreaterThan(0);
  expect(boarded.some(j => j.onward === relief)).toBe(true);
  for (const trip of boarded) {
    expect(trip.onward).toBe(trip.booked === early ? relief : seattle);
    expect(trip.queues).toEqual(['customs', ...(trip.cases.length ? ['checkin'] : []), 'checkpoint', 'holdroom']);
    for (const id of trip.cases) expect(t['ramp'].inHold(trip.onward!.id)).toContain(id);
  }
  expect(tickets.size).toBe(0);
  expect(relief.boarded).toBeLessThanOrEqual(relief.rotation.paxOut);
  const { internationalConnections, arriving, departing, bags } = t.stats;
  expect(internationalConnections).toEqual({
    booked: people(all), cleared: people(all), rechecked: rechecked.size, screened: people(boarded),
    boarded: people(boarded), rebooked: people(boarded.filter(j => j.onward === relief)),
    missed: people(all.filter(j => !j.onward)), cancelled: 0,
  });
  expect(t.audit()).toMatchObject({ arrivingHere: 0, departingHere: 0, departingRiding: 0 });
  expect(arriving.left).toBe(arriving.created);
  expect(departing.boarded + departing.missed + departing.cancelled).toBe(departing.created);
  expect(bags.arrived).toBe(bags.collected + bags.lost + bags.swept);
  expect(bags.transferAccepted).toBe(rechecked.size);
  expect(bags.checked + bags.transferAccepted).toBe(bags.pendingOutbound + bags.loaded + bags.leftBehind + bags.misrouted + bags.returned + bags.offloaded);
});

it('keeps the way to every recheck counter and lift outside the inspection rooms, including narrow ramp clearances', () => {
  const { t } = flights(), p = t.people;
  const rooms = t.fittings.customsExits.map(exit => t['layout'].terminals.areas[exit.room].poly);
  expect(rooms).toHaveLength(2);
  let walked = 0;
  function check(start: readonly number[], steps: number[]) {
    // Vary the pedestrian's ordinary offset from each cell centre.
    for (let seed = 0; seed < 40; seed++) {
      const id = p.add(ROLE.passenger, FLOOR.arrivals, start[0], start[1], 1.24, 0, seed * 1677);
      p.setScript(id, steps);
      const route = p.plannedPath(id);
      expect(route.length).toBeGreaterThan(1);
      p.remove(id);
      for (let i = 1; i < route.length; i++) {
        const a = route[i - 1], b = route[i];
        const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / .15);
        for (let j = 0; j <= steps; j++) {
          const u = j / (steps || 1);
          const x = a.x + (b.x - a.x) * u, y = a.y + (b.y - a.y) * u;
          if (rooms.some(room => insidePolygon(room, x, y))) throw Error(`Public route through inspection at ${x}, ${y}`);
        }
      }
      walked++;
    }
  }
  for (const desk of t.plan.recheck) {
    const hall = t['customsOf'].get(desk.area)!;
    const lift = t['transferLift'](desk)!;
    const entry = t['entryWay'](desk), leaving = [STEP.walk, lift.outField, STEP.point, lift.back];
    check(p.pointAt(hall.beyond), entry);
    check(p.pointAt(hall.doorOut), entry);
    check(p.pointAt(hall.beyond), leaving);
    for (const s of t.queues.get(desk.id)!.servers) check([s.x, s.y], leaving);
  }
  expect(walked).toBe(40 * (3 + CONFIG.travellers.recheck.servers) * 2);
});
