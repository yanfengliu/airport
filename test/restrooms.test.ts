// Restrooms (src/sim/terminal/fittings.ts restroom, src/sim/terminal/terminals.ts, facility.ts):
// stalls in a row against each mapped restroom's back wall, basins along one side, places to wait
// along the other. A departing party through security sometimes goes to the nearest one first:
// into a free stall, or waits by the way in for the next to come free, first come first served;
// then a basin, then on. After so many uses a janitor comes, closes it to anyone new, waits for
// whoever is in a stall to come out, cleans each stall and basin, and opens it again.
//
// Small first: one restroom in the running airport, with people sent to it directly.

import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/sim/config.ts';
import { Sim } from '../src/sim/sim.ts';
import { insidePolygon } from '../src/sim/terminal/fittings.ts';
import { ACT, ROLE, STEP } from '../src/sim/terminal/people.ts';
import type { Facility } from '../src/sim/terminal/facility.ts';
import type { Place } from '../src/sim/terminal/plan.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { once } from './helpers/once.ts';

const layout = loadLayoutFromDisk();
const sim = once(() => new Sim(layout, { seed: 8, startTime: 7 * 3600, people: true }));

interface Restroom {
  place: Place;
  facility: Facility;
  stalls: number[];
  doors: number[];
  sinks: number[];
  waits: number[];
  uses: number;
  janitor: number;
  cleaning: boolean;
  field: number;
  outside: number;
  entry: number;
}

describe('restrooms as laid out', () => {
  it('stands every stall, basin and place to wait inside its restroom, the stalls apart', () => {
    const t = sim().terminals!;
    const fitted = [...t.fittings.restrooms];
    expect(fitted.length).toBeGreaterThan(20);
    const problems: string[] = [];
    for (const [placeId, fit] of fitted) {
      const place = t.plan.places[placeId];
      const room = layout.terminals.areas[place.room].poly;
      for (const [name, pts] of [['stall', fit.stalls], ['door', fit.doors], ['basin', fit.sinks], ['wait', fit.waits]] as const) {
        for (let k = 0; k < pts.length; k += 3) if (!insidePolygon(room, pts[k], pts[k + 1])) problems.push(`${place.name} ${placeId}: ${name} ${k / 3} outside the room`);
      }
      // Stalls a stall's width apart, at least.
      for (let a = 0; a < fit.stalls.length; a += 3) {
        for (let b = a + 3; b < fit.stalls.length; b += 3) {
          if (Math.hypot(fit.stalls[a] - fit.stalls[b], fit.stalls[a + 1] - fit.stalls[b + 1]) < 0.95) problems.push(`${place.name} ${placeId}: stalls ${a / 3} and ${b / 3} overlap`);
        }
      }
    }
    expect(problems.slice(0, 5)).toEqual([]);
  });
});

describe('a restroom in use', () => {
  it('gives each stall to one at a time, first come first served, and sees everyone wash and go', () => {
    const s = sim();
    const t = s.terminals!;
    const people = t.people;
    const restrooms = t['restrooms'] as Map<number, Restroom>;
    const activity = t['activityPlace'] as Int16Array;
    // An airside restroom with a few stalls.
    const restroom = [...restrooms.values()].find((r) => r.place.floor === 2 && r.stalls.length >= 3 && r.stalls.length <= 5)!;
    expect(restroom).toBeDefined();
    const way = [STEP.walk, restroom.field, STEP.point, restroom.outside, STEP.point, restroom.entry];
    // As many as it has stalls and places to wait, coming a few seconds apart from round about.
    const comers: number[] = [];
    for (let k = 0; k < restroom.stalls.length + restroom.waits.length; k += 1) {
      const a = (k * 2.4) % (2 * Math.PI);
      const id = people.add(ROLE.passenger, 2, restroom.place.x + Math.cos(a) * 12, restroom.place.y + Math.sin(a) * 12, 1.2, 0, k * 7919);
      activity[id] = restroom.place.id;
      people.setScript(id, [STEP.wait, k * 3, ...way, STEP.notify, 12]);
      comers.push(id);
    }
    const order: number[] = [];
    const entered: number[] = [];
    const washed = new Set<number>();
    const crowding: string[] = [];
    const stallAt = restroom.stalls.map((p) => people.pointAt(p));
    const sinkAt = restroom.sinks.map((p) => people.pointAt(p));
    const waitAt = restroom.waits.map((p) => people.pointAt(p));
    const stacked: string[] = [];
    for (let step = 0; step < 3600 && comers.some((id) => people.alive[id] && people.serial[id]); step += 1) {
      s.step();
      // Others in the airport use it too; these are the ones sent.
      const sent = (id: number): boolean => comers.includes(id);
      // Within a step, whoever is in a stall came before whoever is still waiting.
      for (const id of restroom.facility.servers) if (sent(id) && !order.includes(id)) order.push(id);
      for (const id of restroom.facility.line) if (sent(id) && !order.includes(id)) order.push(id);
      for (const id of restroom.facility.servers) if (sent(id) && !entered.includes(id)) entered.push(id);
      // Nobody else inside a stall someone is in.
      stallAt.forEach(([x, y], k) => {
        const inside = comers.filter((id) => people.alive[id] && Math.hypot(people.x[id] - x, people.y[id] - y) < 0.45);
        if (inside.length > 1) crowding.push(`stall ${k}: ${inside.join(', ')} at step ${step}`);
      });
      for (const id of comers) if (people.alive[id] && sinkAt.some(([x, y]) => Math.hypot(people.x[id] - x, people.y[id] - y) < 0.05)) washed.add(id);
      // Nobody waits on someone else's place.
      waitAt.forEach(([x, y], k) => {
        const there = comers.filter((id) => people.alive[id] && people.act[id] === ACT.wait && Math.hypot(people.x[id] - x, people.y[id] - y) < 0.05);
        if (there.length > 1) stacked.push(`place ${k}: ${there.join(', ')} at step ${step}`);
      });
      if (comers.every((id) => !people.alive[id] || activity[id] !== restroom.place.id)) break;
    }
    expect(crowding.slice(0, 3)).toEqual([]);
    expect(stacked.slice(0, 3)).toEqual([]);
    expect(entered.length).toBe(comers.length);
    // Stalls in the order they came: those who waited got them in their order in line.
    expect(entered).toEqual(order);
    expect(washed.size).toBe(comers.length);
    expect([...restroom.facility.servers, ...restroom.facility.line].filter((id) => comers.includes(id))).toEqual([]);
  });

  it('is cleaned once it has been used enough: closed to anyone new, cleaned when empty, open again', () => {
    const s = sim();
    const t = s.terminals!;
    const people = t.people;
    const restrooms = t['restrooms'] as Map<number, Restroom>;
    const activity = t['activityPlace'] as Int16Array;
    const restroom = [...restrooms.values()].filter((r) => r.place.floor === 2 && r.janitor < 0 && r.stalls.length >= 3)[1];
    const way = [STEP.walk, restroom.field, STEP.point, restroom.outside, STEP.point, restroom.entry];
    restroom.uses = CONFIG.restrooms.cleanAfter - 1;
    // One more use calls a janitor; more people come while it is being cleaned.
    const comers: number[] = [];
    for (let k = 0; k < 6; k += 1) {
      const id = people.add(ROLE.passenger, 2, restroom.place.x + 8 * Math.cos(k), restroom.place.y + 8 * Math.sin(k), 1.2, 0, k * 104729);
      activity[id] = restroom.place.id;
      people.setScript(id, [STEP.wait, k === 0 ? 0 : 60 + k * 20, ...way, STEP.notify, 12]);
      comers.push(id);
    }
    let janitor = -1;
    let closedSeen = false;
    let cleanedAt = -1;
    const intoStallWhileClosed: string[] = [];
    const stallAt = restroom.stalls.map((p) => people.pointAt(p));
    for (let step = 0; step < 4800; step += 1) {
      s.step();
      if (restroom.janitor >= 0) janitor = restroom.janitor;
      if (!restroom.facility.open) {
        closedSeen = true;
        // Nobody but the janitor goes into a stall while it is closed.
        for (const id of comers) {
          if (!people.alive[id]) continue;
          stallAt.forEach(([x, y], k) => {
            if (Math.hypot(people.x[id] - x, people.y[id] - y) < 0.05 && restroom.facility.servers[k] !== id) intoStallWhileClosed.push(`${id} in stall ${k} at step ${step}`);
          });
        }
      }
      if (closedSeen && restroom.facility.open && cleanedAt < 0) cleanedAt = step;
      if (cleanedAt >= 0 && comers.every((id) => !people.alive[id] || activity[id] !== restroom.place.id)) break;
    }
    expect(janitor).toBeGreaterThanOrEqual(0);
    expect(people.role[janitor]).toBe(ROLE.cleaner);
    expect(closedSeen).toBe(true);
    expect(cleanedAt).toBeGreaterThan(0);
    expect(intoStallWhileClosed).toEqual([]);
    expect(restroom.uses).toBeLessThan(CONFIG.restrooms.cleanAfter);
    expect(restroom.janitor).toBe(-1);
    // Those who came while it was closed were served once it opened.
    expect(comers.filter((id) => people.alive[id] && activity[id] === restroom.place.id && people.act[id] === ACT.wait)).toEqual([]);
  });

  it('sends someone who finds it full on to the next restroom, once', () => {
    const s = sim();
    const t = s.terminals!;
    const people = t.people;
    const restrooms = t['restrooms'] as Map<number, Restroom>;
    const activity = t['activityPlace'] as Int16Array;
    const restroom = [...restrooms.values()].filter((r) => r.place.floor === 2 && r.janitor < 0 && r.facility.open)[3];
    // Every stall taken and every place to wait taken, by people who stay put.
    const holders: number[] = [];
    for (let k = 0; k < restroom.stalls.length + restroom.waits.length; k += 1) {
      const id = people.add(ROLE.passenger, 2, restroom.place.x, restroom.place.y, 1.2, 0, k);
      activity[id] = restroom.place.id;
      restroom.facility.arrive(id);
      people.setScript(id, [STEP.wait, 3000]);
      holders.push(id);
    }
    expect(restroom.facility.line.length).toBeGreaterThanOrEqual(restroom.waits.length);
    const id = people.add(ROLE.passenger, 2, restroom.place.x, restroom.place.y, 1.2, 0, 99);
    activity[id] = restroom.place.id;
    t['atRestroom'](id);
    expect(activity[id]).not.toBe(restroom.place.id);
    expect(activity[id]).toBeGreaterThanOrEqual(0);
    expect(restroom.facility.line).not.toContain(id);
    // Found full again where it was sent, it goes on its way rather than round the restrooms.
    const other = restrooms.get(activity[id])!;
    other.facility.close();
    t['atRestroom'](id);
    other.facility.reopen();
    expect(activity[id]).toBe(-1);
    for (const h of holders) restroom.facility.forget(h);
  });
});
