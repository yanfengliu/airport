// Whole-class test for the universal entity inspector and default-hidden Operations panel:
// every live passenger, staff member, checked/arriving/transfer/carry-on bag and flight returns
// simulation-grounded details (where it is going, who it belongs to, what it is doing), and
// owner <-> bag cross-references reconcile across the airport.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { describeAircraft } from '../src/app/inspect.ts';
import { ROLE } from '../src/sim/terminal/people.ts';
import { Sim } from '../src/sim/sim.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

const layout = loadLayoutFromDisk();

describe('entity inspector grounding and default-hidden operations panel', () => {
  it('hides the Operations panel by default unless explicitly requested via ?ops=1', () => {
    const main = readFileSync('src/app/main.ts', 'utf8');
    expect(main).toMatch(/ops:\s*params\.get\('ops'\)\s*===\s*'1'/);
  });

  it('grounds every live passenger, staff member, bag and flight in real simulation state', () => {
    const sim = new Sim(layout, { seed: 8, startTime: 8 * 3600, roads: true, people: true });
    sim.warmUp(2400, 600);
    const t = sim.terminals!;
    const p = t.people;
    let passengers = 0, atSecurity = 0, atBoarding = 0, waitingForRetag = 0;
    // A gate can have an empty line or late-cutoff bag can retag before the final snapshot.
    // Check readers and missed-cutoff aircraft baggage summaries each minute across the window.
    for (let s = 0; s < 720; s++) {
      if (s % 120 === 0) {
        for (const [place, queue] of t.queues) {
          const gate = t.plan.places[place];
          if (gate.kind !== 'holdroom') continue;
          for (const id of [...queue.line, ...queue.servers.map(server => server.serving)]) {
            if (id < 0) continue;
            const doing = t.inspectPerson(p.serial[id], sim.time)!.now;
            expect(doing).toMatch(/^(Scanning boarding pass|Queuing to board) at Gate /);
            expect(doing.endsWith('at ' + gate.name)).toBe(true);
            atBoarding++;
          }
        }
        for (const a of sim.airside.aircraft) {
          if (a.phase === 'gone') continue;
          const summary = t.flightBaggageSummary(a.visit.id, sim.time);
          if (summary.late) {
            const label = describeAircraft(sim, a, false).rows.find(([key]) => key === 'Baggage')![1];
            expect(label).toContain(summary.total + ' outbound');
            expect(label).toContain(summary.late + ' missed cutoff');
            waitingForRetag += summary.late;
          }
        }
      }
      sim.step();
    }
    let departingWithFlight = 0;
    let arrivingWithFlight = 0;
    let staffChecked = 0;
    const staffRolesSeen = new Set<number>();
    const checkedBagsSeen = new Set<number>();
    const claimBagsSeen = new Set<number>();
    const carryOnChecked = { count: 0 };

    for (let id = 0; id < p.high; id += 1) {
      if (!p.alive[id]) continue;
      const serial = p.serial[id];
      const info = t.inspectPerson(serial, sim.time);
      expect(info, `alive person slot ${id} serial ${serial} must inspect`).not.toBeNull();
      expect(info!.serial).toBe(serial);
      expect(info!.now.length).toBeGreaterThan(4);
      expect(info!.headingTo.length).toBeGreaterThan(2);
      expect(info!.location.length).toBeGreaterThan(2);
      for (const text of [info!.now, info!.headingTo, info!.post, info!.location]) {
        if (text) expect(text).not.toMatch(/\b(checkpoint|gate|customs)\s+\1\b/i);
      }

      if (p.role[id] === ROLE.passenger) {
        passengers += 1;
        if (/X-ray belt at Security Checkpoint/.test(info!.now)) atSecurity++;

        if (info!.visitId !== null) {
          expect(info!.flightSummary, `passenger #${serial} with visit must report flight`).toBeTruthy();
          expect(info!.routeSummary, `passenger #${serial} with visit must report route`).toBeTruthy();
          if (info!.roleLabel.startsWith('Arriving')) arrivingWithFlight += 1;
          else departingWithFlight += 1;
        }
        // Every bag listed on a passenger must inspect back to that exact owner.
        for (const link of info!.bags) {
          checkedBagsSeen.add(link.id);
          const bag = t.inspectBag(link.id, sim.time);
          expect(bag, `bag #${link.id} listed on party #${serial} must inspect`).not.toBeNull();
          expect(bag!.ownerSerial).toBe(serial);
          expect(bag!.now.length).toBeGreaterThan(4);
          expect(bag!.headingTo.length).toBeGreaterThan(2);
        }
        // Carry-on negative keys must also resolve cleanly back to their owning passenger.
        if (p.cabinLuggage[id] > 0 && carryOnChecked.count < 25) {
          const key = -(serial * 8 + 1);
          const carry = t.inspectBag(key, sim.time);
          expect(carry, `carry-on key ${key} for party #${serial} must inspect`).not.toBeNull();
          expect(carry!.kind).toBe('carry-on');
          expect(carry!.ownerSerial).toBe(serial);
          expect(carry!.headingTo).toBe(info!.headingTo);
          carryOnChecked.count += 1;
        }
      } else {
        staffChecked += 1;
        staffRolesSeen.add(p.role[id]);
        expect(info!.category).toBe('staff');
        expect(info!.roleLabel.length).toBeGreaterThan(3);
        if (p.role[id] === ROLE.cleaner) {
          expect(info!.shift, `cleaner #${serial} must show shift schedule`).toBeTruthy();
        }
      }
    }

    // Every bag currently circling any Baggage Claim carousel must inspect cleanly with grounded flight & carousel.
    for (let c = 0; c < t.fittings.carousels.length; c += 1) {
      for (const item of t.carouselCases(c, sim.time)) {
        claimBagsSeen.add(item.id);
        const bag = t.inspectBag(item.id, sim.time);
        expect(bag, `claim carousel ${c} bag #${item.id} must inspect`).not.toBeNull();
        expect(bag!.now).toContain('Carousel');
        expect(bag!.headingTo.length).toBeGreaterThan(3);
        expect(bag!.flightSummary, `claim bag #${item.id} must name its flight`).toBeTruthy();
      }
    }

    // Every recent check-in belt drop must inspect cleanly with owner, flight and destination.
    let checkinDropsChecked = 0;
    for (const drop of t.recentCheckinCases()) {
      const bag = t.inspectBag(drop.id, sim.time);
      expect(bag, `check-in drop bag #${drop.id} must inspect`).not.toBeNull();
      expect(bag!.flightSummary, `check-in bag #${drop.id} must name its flight`).toBeTruthy();
      expect(bag!.headingTo.length).toBeGreaterThan(3);
      checkinDropsChecked += 1;
    }

    // Every parked aircraft's baggage summary reconciles with acceptedBagsFor and bagsInHold.
    let flightsWithBags = 0;
    for (const a of sim.airside.aircraft) {
      if (a.phase === 'gone') continue;
      const summary = t.flightBaggageSummary(a.visit.id, sim.time);
      expect(summary.total).toBe(t.acceptedBagsFor(a.visit.id));
      expect(summary.loaded).toBe(t.bagsInHold(a.visit.id).length);
      if (summary.late) {
        const label = describeAircraft(sim, a, false).rows.find(([key]) => key === 'Baggage')![1];
        expect(label).toContain(summary.total + ' outbound');
        expect(label).toContain(summary.late + ' missed cutoff');
        waitingForRetag += summary.late;
      }
      if (summary.total > 0 || summary.claimOnBelt > 0 || summary.unloading > 0) flightsWithBags += 1;
    }

    expect(passengers).toBeGreaterThan(200);
    expect(atSecurity).toBeGreaterThan(0);
    expect(atBoarding).toBeGreaterThan(0);
    expect(departingWithFlight).toBeGreaterThan(50);
    expect(arrivingWithFlight).toBeGreaterThan(20);
    expect(staffChecked).toBeGreaterThan(100);
    expect(staffRolesSeen.size).toBeGreaterThanOrEqual(5);
    expect(staffRolesSeen.has(ROLE.cleaner)).toBe(true);
    expect(checkedBagsSeen.size).toBeGreaterThan(50);
    expect(claimBagsSeen.size).toBeGreaterThan(5);
    expect(checkinDropsChecked).toBeGreaterThan(5);
    expect(carryOnChecked.count).toBeGreaterThan(5);
    expect(flightsWithBags).toBeGreaterThan(5);
    expect(waitingForRetag).toBeGreaterThan(0);
  }, 60_000);
});
