import { expect, it } from 'vitest';
import { cabinMarker, followedCabin } from '../src/app/cabins.ts';
import { describeEntity, entityLevel, entityWorldPosition, sameEntity, shortEntityLabel, type PickSources, type SelectedEntity } from '../src/app/inspect.ts';
import { CONFIG } from '../src/sim/config.ts';
import { Sim } from '../src/sim/sim.ts';
import type { BoardingPassenger, Occupant } from '../src/sim/terminal/cabin-traffic.ts';
import { carryOnKey } from '../src/sim/terminal/inspect.ts';
import { BRIDGE_FLOW } from '../src/sim/terminal/people.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

/** A closed bin and an off-screen passenger both have no drawn position.
 * The inspector and Follow must still have a subject. Exercise the links
 * themselves so a pick that merely returns a key cannot pass. */
function inspectOnBoard(sim: Sim, riders: Occupant[], arriving: boolean) {
  const t = sim.terminals!, { serial, bags, size } = riders[0].party;
  const hidden = { positionOfBag: () => null, positionOfPerson: () => null };
  const sources = { people: hidden, gse: hidden, baggageLogistics: hidden } as unknown as PickSources;
  const person = { kind: 'person' as const, serial };
  const links = (subject: SelectedEntity) => {
    const info = describeEntity(sim, subject, true, sources, q => targets.push(q))!;
    expect(info.kind).toBe(subject.kind);
    expect(info.canFollow).not.toBe(false);
    expect(entityLevel(sim, subject)).not.toBeNull();
    expect(entityWorldPosition(sim, subject, sources)?.h).toBeGreaterThan(1);
    return info.rows.flatMap(([, value]) => typeof value === 'string' ? [] : value.links);
  };
  const targets: SelectedEntity[] = [];
  expect(t.personBySerial(serial)).toBe(-1);
  const seats = riders.map(r => r.route.seat.label);
  const info = t.inspectPerson(serial)!;
  const room = followedCabin(sim, person)!;
  expect(room.plane.visit.id).toBe(info.visitId);
  expect(followedCabin(sim, { kind: 'bag', id: 1 }, room)).toBeUndefined();
  const body = { x: info.x, y: info.y, h: info.h + 1 };
  expect(cabinMarker(sim, room, person, hidden)).toBeUndefined();
  expect(cabinMarker(sim, room, person, { ...hidden, positionOfPerson: () => body })).toMatchObject({ ...body, seat: seats[0] });
  expect(info.seats).toEqual(seats);
  expect(info.roleLabel.startsWith('Arriving')).toBe(arriving);
  expect(info.partySize).toBe(size);
  const card = links(person);
  const companions = card.filter(q => q.title?.startsWith('Inspect passenger in'));
  expect(companions).toHaveLength(size - 1);
  for (const [i, link] of companions.entries()) {
    const member = i + 1;
    link.onClick();
    const next = targets.pop()!;
    expect(next).toEqual({ ...person, member });
    expect(sameEntity(person, next)).toBe(false);
    expect(shortEntityLabel(sim, next)).toBe('Seat ' + seats[member]);
    const where = entityWorldPosition(sim, next, sources)!;
    expect(where).not.toEqual(entityWorldPosition(sim, person, sources));
    const layer = { ...hidden, positionOfPerson: (_: number, m?: number) => m === member ? where : null };
    expect(cabinMarker(sim, room, next, layer)).toMatchObject({ ...where, seat: seats[member] });
    links(next).find(q => q.title === 'Inspect passenger in ' + seats[0])!.onClick();
    expect(targets.pop()).toEqual(person);
  }
  const cases = card.filter(q => q.title === 'Inspect carry-on');
  expect(cases).toHaveLength(bags);
  for (const [i, link] of cases.entries()) {
    const bag = { kind: 'bag' as const, id: carryOnKey(serial, i) };
    expect(link.label).toContain(seats[i]);
    link.onClick();
    expect(targets.pop()).toEqual(bag);
    const b = t.inspectBag(bag.id)!;
    expect(followedCabin(sim, bag, room)?.plane).toBe(room.plane);
    const mark = cabinMarker(sim, room, bag, hidden)!;
    expect(mark.seat).toBe(seats[i]);
    expect(mark.h).toBe(b.h);
    const centre = { ...body, h: body.h + 0.21 };
    expect(cabinMarker(sim, room, bag, { ...hidden, positionOfBag: () => centre })).toMatchObject(centre);
    expect(b.tagLabel).toContain(seats[i]);
    expect(b.ownerSerial).toBe(serial);
    expect(b.flightSummary).toBe(info.flightSummary);
    if (info.now === 'Seated') {
      expect(b.now).toContain('Stowed');
      expect(mark.label).toBe('Overhead bin');
      expect(b.h!).toBeGreaterThan(info.h + 1);
    }
    links(bag).find(q => q.title === 'Inspect owner')!.onClick();
    expect(targets.pop()).toEqual(i ? { ...person, member: i } : person);
  }
  expect(t.inspectBag(carryOnKey(serial, bags))).toBeNull();
}

it('carries real parties, their identities and cases through both directions at a working stand', () => {
  const start = 8 * 3600;
  const sim = new Sim(loadLayoutFromDisk(), { seed: 7, startTime: start, people: true });
  const t = sim.terminals!, p = t.people;
  const visit = sim.airside.aircraft.find(a => a.visit.stand === 'C11')!.visit;
  const approaching = new Map(t.flightSeats(visit, false).map(p => [p.seat.index, p]));
  const inbound = new Set<number>(), outbound = new Set<number>();
  const tickets = new Map<number, { group: number; seats: string[] }>();
  let matched = 0;
  let offParty = 0, onParty = 0, stowed = false;
  let checking: BoardingPassenger | undefined, lifted = false;
  let off = 0, on = 0, cases = 0, hold = false, turning = false;
  while (!visit.doorsClosed && sim.time < start + 3000) {
    sim.step();
    const arrival = t.inboundCabins.get(visit);
    const departure = t.outboundCabins.get(visit);
    if (departure && !tickets.size) {
      for (let id = 0; id < p.alive.length; id++) {
        if (!p.alive[id] || p.visit[id] !== visit.id) continue;
        const serial = p.serial[id], card = t.inspectPerson(serial);
        if (!card?.seats || !card.boardingGroup) continue;
        expect(card.seats).toHaveLength(p.size[id]);
        tickets.set(serial, { group: card.boardingGroup, seats: card.seats });
      }
      const issued = [...tickets.values()].flatMap(p => p.seats);
      expect(new Set(issued).size).toBe(issued.length);
    }
    if (departure && !lifted) {
      const action = CONFIG.turnaround.cabin.binAction;
      checking ??= departure.passengers.find(r => !r.member && r.party.person < 0 &&
        r.bagTime > action + 1 && sim.time >= r.atRow && sim.time < r.atRow + 0.5);
      if (checking) {
        const { atRow, bagTime, party, route } = checking;
        const preparing = sim.time < atRow + bagTime - action;
        expect(t.inspectPerson(party.serial)!.now).toBe(preparing ? 'Checking the row' : 'Stowing a carry-on');
        expect(t.inspectBag(carryOnKey(party.serial, 0))!.now)
          .toBe(preparing ? 'Beside owner at row ' + route.seat.row : 'Being stowed');
        lifted = !preparing;
      }
    }
    if (arrival && !offParty) {
      const party = arrival.parties.slice(arrival.at).findLast(q => q.bags > 0 && q.size > 1);
      if (party) {
        inspectOnBoard(sim, party.travellers, true);
        offParty = party.serial;
      }
    }
    if (departure && !onParty) {
      const party = departure.passengers.find(q => q.party.bags && q.party.person === -1)?.party;
      if (party) {
        inspectOnBoard(sim, departure.passengers.filter(q => q.party === party), false);
        onParty = party.serial;
      }
    }
    if (departure && onParty && !stowed) {
      const group = departure.passengers.filter(q => q.party.serial === onParty);
      if (group.every(q => sim.time > q.atRow + q.bagTime + q.rowTime + 3)) {
        inspectOnBoard(sim, group, false);
        expect(t.inspectPerson(onParty)!.now).toBe('Seated');
        stowed = true;
      }
    }
    for (const id of p['crossings'].keys()) {
      if (t.bridges.flightOf(id) !== visit) continue;
      const serial = p.serial[id], size = p.size[id];
      if (p.bridge[id] === BRIDGE_FLOW.arriving) {
        if (inbound.has(serial)) continue;
        const source = arrival!.parties.find(q => q.serial === serial)!;
        expect(source.person).toBe(id);
        expect(p.wardrobe(id)).toBe(source.look);
        for (const rider of source.travellers) {
          const seat = approaching.get(rider.route.seat.index)!;
          expect([seat.look, seat.member]).toEqual([source.look, rider.member]);
        }
        expect(source.bags).toBe(p.cabinLuggage[id]);
        expect(source.travellers).toHaveLength(size);
        if (serial === offParty) {
          expect(t.inspectPerson(serial)!.personId).toBe(id);
          expect(t.inspectBag(carryOnKey(serial, 0))!.ownerSerial).toBe(serial);
        }
        off += size;
        inbound.add(serial);
      } else {
        if (outbound.has(serial)) continue;
        const group = departure!.passengers.filter(q => q.party.serial === serial);
        expect(group).toHaveLength(size);
        const ticket = tickets.get(serial);
        if (ticket) {
          expect(group.map(p => p.route.seat.label)).toEqual(ticket.seats);
          expect(group.every(p => p.boardingGroup === ticket.group)).toBe(true);
          matched += size;
        }
        expect(group[0].party.person).toBe(id);
        expect(group[0].party.look).toBe(p.wardrobe(id));
        expect(group.filter(q => q.bagTime > 0)).toHaveLength(p.cabinLuggage[id]);
        cases += p.cabinLuggage[id];
        on += size;
        outbound.add(serial);
      }
    }
    if (departure && departure.room < 0) hold = true;
    if (departure && departure.settled < visit.boarded) {
      expect(visit.doorsClosed).toBe(false);
      turning = true;
    }
  }
  expect(off).toBeGreaterThan(100);
  expect(off).toBe(visit.rotation.paxIn);
  expect(on).toBeGreaterThan(100);
  expect(matched).toBeGreaterThan(on / 2);
  expect(on).toBe(visit.boarded);
  // Most of these parties were created at their gate before the first tick.
  expect(cases).toBeGreaterThan(10);
  expect(cases).toBeLessThan(on);
  expect(hold && turning).toBe(true);
  expect(lifted).toBe(true);
  expect(visit.doorsClosed).toBe(true);
  expect(inbound.has(offParty) && outbound.has(onParty) && stowed).toBe(true);
  expect(t.inspectPerson(onParty)).toBeNull();
  expect(t.inspectBag(carryOnKey(onParty, 0))).toBeNull();
  expect(t.bagWorldHint(carryOnKey(onParty, 0), sim.time)).toBeNull();
  const seats = t.outboundCabins.get(visit)!;
  expect(seats.settled).toBe(on);
  const entrants = seats.passengers.map(p => p.boardingGroup);
  expect(entrants[0]).toBe(1);
  expect(new Set(entrants).size).toBe(CONFIG.turnaround.boardingGroups);
  const first = entrants.slice(0, 15), last = entrants.slice(-15);
  expect(Math.max(...first)).toBeLessThan(Math.max(...last));
  expect(first.reduce((a, b) => a + b)).toBeLessThan(last.reduce((a, b) => a + b));
  expect(new Set(seats.passengers.map(q => q.route.seat.index)).size).toBe(on);
  expect(seats.passengers.every(q => q.party.person === -1 && outbound.has(q.party.serial))).toBe(true);
  expect(t.bridges.occupied(visit)).toBe(false);
}, 60000);
