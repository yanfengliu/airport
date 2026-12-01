// Buying a BART ticket (src/sim/terminal/fittings.ts ticketMachines, terminals.ts): a row of ticket
// machines in the hall where people come in from the BART station, a place in front of each to use
// it and a place behind to wait. Half of those leaving by BART have no card and buy a ticket on
// the way: at a free machine, or waiting behind the row for the next, first come first served
// (src/sim/terminal/facility.ts); then on to the station. AirTrain is free, and has none.
//
// Small first: the machines at the one BART station, with people sent to them directly.

import { describe, expect, it } from 'vitest';
import { Sim } from '../src/sim/sim.ts';
import type { Facility } from '../src/sim/terminal/facility.ts';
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
    const crowding: string[] = [];
    const onToStation = new Set<number>();
    for (let step = 0; step < 2400; step += 1) {
      s.step();
      const sent = (id: number): boolean => comers.includes(id);
      // Within a step, whoever is at a machine came before whoever is still waiting.
      for (const id of machines.facility.servers) if (sent(id) && !order.includes(id)) order.push(id);
      for (const id of machines.facility.line) if (sent(id) && !order.includes(id)) order.push(id);
      for (const id of machines.facility.servers) if (sent(id) && !served.includes(id)) served.push(id);
      spotAt.forEach(([x, y], k) => {
        const there = comers.filter((id) => people.alive[id] && people.act[id] === ACT.wait && Math.hypot(people.x[id] - x, people.y[id] - y) < 0.3);
        if (there.length > 1) crowding.push(`machine ${k}: ${there.join(', ')} at step ${step}`);
      });
      for (const id of comers) if (ticketWay[id] < 0 && (!people.alive[id] || people.act[id] !== ACT.wait || Math.hypot(people.x[id] - machines.way.x, people.y[id] - machines.way.y) < 4)) onToStation.add(id);
      if (comers.every((id) => onToStation.has(id))) break;
    }
    expect(crowding.slice(0, 3)).toEqual([]);
    expect(served.length).toBe(comers.length);
    expect(served.join(' ')).toBe(order.join(' '));
    expect(onToStation.size).toBe(comers.length);
    expect([...machines.facility.servers, ...machines.facility.line].filter((id) => comers.includes(id))).toEqual([]);
  });
});
