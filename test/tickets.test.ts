// Buying a BART ticket (src/sim/terminal/fittings.ts ticketMachines, terminals.ts): a row of ticket
// machines in the hall where people come in from the BART station, a place in front of each to use
// it and a place behind to wait. Half of those leaving by BART have no card and buy a ticket on
// the way: at a free machine, or waiting behind the row for the next, first come first served
// (src/sim/behaviour/lines/facility.ts); then on to the station. AirTrain is free, and has none.
//
// Small first: the machines at the one BART station, with people sent to them directly.

import { describe, expect, it } from 'vitest';
import { Sim } from '../src/sim/sim.ts';
import type { Facility } from '../src/sim/behaviour/lines/facility.ts';
import { ACT, ROLE, STEP } from '../src/sim/terminal/people.ts';
import type { Place } from '../src/sim/terminal/plan.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { once } from './helpers/once.ts';

const layout = loadLayoutFromDisk();
const sim = once(() => new Sim(layout, { seed: 8, startTime: 7 * 3600, people: true }));

interface Machines {
  way: Place;
  facility: Facility;
  spots: number[];
  waits: number[];
  field: number;
}

describe('ticket machines', () => {
  it('stand in a row at the way in from BART, on open floor, with room to use them and to wait', () => {
    const t = sim().terminals!;
    const bart = t.plan.ways.filter((w) => w.kind === 'bart');
    expect(bart.length).toBeGreaterThan(0);
    for (const way of bart) {
      const fit = t.fittings.ticketMachines.get(way.id)!;
      expect(fit.spots.length / 3).toBe(6);
      const grid = t.plan.grids[way.floor];
      for (const pts of [fit.spots, fit.waits]) for (let k = 0; k < pts.length; k += 3) expect(grid.cellAt(pts[k], pts[k + 1])).toBeGreaterThanOrEqual(0);
      const machines = t.fittings.items.filter((i) => i.kind === 'ticketmachine');
      expect(machines.filter((m) => Math.hypot(m.x - way.x, m.y - way.y) < 12).length).toBe(6);
    }
    for (const way of t.plan.ways.filter((w) => w.kind === 'airtrain')) expect(t.fittings.ticketMachines.has(way.id)).toBe(false);
  });

  it('serves those who come one at a machine, first come first served, and sends each on to the station', () => {
    const s = sim();
    const t = s.terminals!;
    const people = t.people;
    const machines = [...(t['machines'] as Map<number, Machines>).values()][0];
    const ticketWay = t['ticketWay'] as Int16Array;
    const comers: number[] = [];
    // As many as there are machines and places to wait, coming a few seconds apart from round about.
    for (let k = 0; k < machines.spots.length + machines.waits.length; k += 1) {
      const a = k * 0.9;
      const id = people.add(ROLE.passenger, machines.way.floor, machines.way.x + Math.cos(a) * 14, machines.way.y + Math.sin(a) * 14, 1.2, 0, k * 7919);
      ticketWay[id] = machines.way.id;
      people.setScript(id, [STEP.wait, k * 2, STEP.walk, machines.field, STEP.notify, 19]);
      comers.push(id);
    }
    const spotAt = machines.spots.map((p) => people.pointAt(p));
    const order: number[] = [];
    const served: number[] = [];
    const jumped: string[] = [];
    const waited = new Set<number>();
    const crowding: string[] = [];
    const onToStation = new Set<number>();
    for (let step = 0; step < 2400; step += 1) {
      s.step();
      const sent = (id: number): boolean => comers.includes(id);
      // Within a step, whoever is at a machine came before whoever is still waiting.
      for (const id of machines.facility.servers) if (sent(id) && !order.includes(id)) order.push(id);
      for (const id of machines.facility.line) {
        if (sent(id)) waited.add(id);
        if (sent(id) && !order.includes(id)) order.push(id);
      }
      // First come, first served: nobody is at a machine while someone who came before them still
      // waits. (Two machines that come free in one step go to the first two waiting, either to
      // either: read by the machines' order, as until 8 December, that looked like one passing the other.)
      for (const id of machines.facility.servers) {
        if (!sent(id) || served.includes(id)) continue;
        served.push(id);
        const first = order.slice(0, order.indexOf(id)).filter((other) => machines.facility.line.includes(other));
        if (first.length) jumped.push(`${id} at a machine at step ${step} while ${first.join(', ')}, who came first, still wait`);
      }
      spotAt.forEach(([x, y], k) => {
        const there = comers.filter((id) => people.alive[id] && people.act[id] === ACT.wait && Math.hypot(people.x[id] - x, people.y[id] - y) < 0.3);
        if (there.length > 1) crowding.push(`machine ${k}: ${there.join(', ')} at step ${step}`);
      });
      for (const id of comers) if (ticketWay[id] < 0 && (!people.alive[id] || people.act[id] !== ACT.wait || Math.hypot(people.x[id] - machines.way.x, people.y[id] - machines.way.y) < 4)) onToStation.add(id);
      if (comers.every((id) => onToStation.has(id))) break;
    }
    expect(crowding.slice(0, 3)).toEqual([]);
    expect(served.length).toBe(comers.length);
    expect(jumped).toEqual([]);
    expect([...served].sort()).toEqual([...order].sort());
    // Half of them waited behind the row first, so there was an order to keep.
    expect(waited.size).toBeGreaterThanOrEqual(machines.waits.length - 1);
    expect(onToStation.size).toBe(comers.length);
    expect([...machines.facility.servers, ...machines.facility.line].filter((id) => comers.includes(id))).toEqual([]);
  });

  it('sends on to the station, without a ticket, whoever finds every machine and every place behind them taken', () => {
    // On 30 November the line for the machines had no end: whoever came once all six places to
    // wait were taken was given the last of them, on top of whoever stood there.
    const s = sim();
    const t = s.terminals!;
    const people = t.people;
    const machines = [...(t['machines'] as Map<number, Machines>).values()][0];
    const ticketWay = t['ticketWay'] as Int16Array;
    const room = machines.spots.length + machines.waits.length;
    const comers: number[] = [];
    // Half as many again as there are machines and places to wait, coming a second apart.
    for (let k = 0; k < Math.ceil(room * 1.5); k += 1) {
      const a = k * 0.7;
      const id = people.add(ROLE.passenger, machines.way.floor, machines.way.x + Math.cos(a) * 12, machines.way.y + Math.sin(a) * 12, 1.2, 0, k * 6151);
      ticketWay[id] = machines.way.id;
      people.setScript(id, [STEP.wait, k, STEP.walk, machines.field, STEP.notify, 19]);
      comers.push(id);
    }
    const waitAt = machines.waits.map((p) => people.pointAt(p));
    const stacked: string[] = [];
    const used = new Set<number>();
    let longest = 0;
    for (let step = 0; step < 2400 && comers.some((id) => people.alive[id] && ticketWay[id] >= 0); step += 1) {
      s.step();
      longest = Math.max(longest, machines.facility.line.length);
      for (const id of machines.facility.servers) if (comers.includes(id)) used.add(id);
      waitAt.forEach(([x, y], k) => {
        const there = comers.filter((id) => people.alive[id] && people.act[id] === ACT.wait && Math.hypot(people.x[id] - x, people.y[id] - y) < 0.05);
        if (there.length > 1) stacked.push(`place ${k}: ${there.join(', ')} at step ${step}`);
      });
    }
    expect(stacked.slice(0, 3)).toEqual([]);
    expect(longest).toBeLessThanOrEqual(machines.waits.length);
    // Some bought one; the rest went on without; nobody is left at the machines.
    expect(used.size).toBeGreaterThanOrEqual(room);
    expect(used.size).toBeLessThan(comers.length);
    expect(comers.filter((id) => people.alive[id] && ticketWay[id] >= 0)).toEqual([]);
    expect([...machines.facility.servers, ...machines.facility.line].filter((id) => comers.includes(id))).toEqual([]);
  });
});
