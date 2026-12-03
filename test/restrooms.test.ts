// Restrooms (src/sim/terminal/fittings.ts restroom, src/sim/terminal/terminals.ts, src/sim/behaviour/lines/facility.ts):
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
import { insidePolygon, SIZE } from '../src/sim/terminal/fittings.ts';
import { ACT, ROLE, STEP } from '../src/sim/terminal/people.ts';
import type { Facility } from '../src/sim/behaviour/lines/facility.ts';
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
  washing: number[];
  waitingAt: Map<number, number>;
  next: number;
  uses: number;
  janitor: number;
  cleaning: boolean;
  field: number;
  near: number;
  outside: number;
  entry: number;
}

describe('restrooms as laid out', () => {
  it('stands every stall, basin and place to wait inside its restroom, the stalls apart', () => {
    const t = sim().terminals!;
    const fitted = [...t.fittings.restrooms];
    // Those on the gates' floor that can be used: 19 of the map's 64 restroom rooms.
    expect(fitted.length).toBeGreaterThan(15);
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

  it('stands its stalls side by side along the row and its basins side by side along the wall, and fits out only restrooms people use', () => {
    // On 30 November every other stall and basin was missing (121 stalls and 67 basins, where the
    // rows had room for twice as many): each was checked for room after its neighbour was put,
    // and the side they share was taken by then. Now a row holds one at every place between its
    // first and last, but where the room's shape leaves none.
    const t = sim().terminals!;
    // Places from the first to the last of a row, a `pitch` apart; each stands across its heading.
    const places = (pts: readonly number[], pitch: number): number => {
      const [ax, ay] = [-Math.sin(pts[2]), Math.cos(pts[2])];
      const along: number[] = [];
      for (let k = 0; k < pts.length; k += 3) along.push(pts[k] * ax + pts[k + 1] * ay);
      return Math.round((Math.max(...along) - Math.min(...along)) / pitch) + 1;
    };
    let [stalls, stallPlaces, basins, basinPlaces] = [0, 0, 0, 0];
    for (const fit of t.fittings.restrooms.values()) {
      stalls += fit.stalls.length / 3;
      stallPlaces += places(fit.stalls, SIZE.stall[0]);
      basins += fit.sinks.length / 3;
      basinPlaces += places(fit.sinks, SIZE.sink[0]);
    }
    expect(stalls / stallPlaces).toBeGreaterThan(0.95);
    expect(basins / basinPlaces).toBeGreaterThan(0.95);
    // No stall or basin drawn in a restroom nobody is sent to: every one is a restroom's in use.
    const used = t['restrooms'] as Map<number, Restroom>;
    const at = new Set<string>();
    for (const r of used.values()) for (const p of r.stalls) at.add(t.people.pointAt(p).map((v) => v.toFixed(2)).join());
    const drawn = t.fittings.items.filter((f) => f.kind === 'stall');
    expect(drawn.filter((f) => !at.has([f.x, f.y].map((v) => v.toFixed(2)).join())).map((f) => `${f.x.toFixed(1)},${f.y.toFixed(1)}`)).toEqual([]);
    expect(used.size).toBe(t.fittings.restrooms.size);
    // Restrooms are used by departing passengers once through security: none is fitted out anywhere
    // else, where its stalls would stand unused (arrivals' restrooms were, on 30 November).
    expect([...used.values()].filter((r) => r.place.floor !== 2).map((r) => r.place.id)).toEqual([]);
    expect(drawn.length).toBe(stalls);
    expect(t.fittings.items.filter((f) => f.kind === 'sink').length).toBe(basins);
  });

  it('stands each restroom in use on its own floor, its way in and room on the walking grid of the floor its users are on', () => {
    // Some mapped restrooms lie on the landside half of the departures level, which the plan takes
    // for airside; those sent there from the gates were walked through the wall to its way in.
    const t = sim().terminals!;
    const problems: string[] = [];
    for (const r of (t['restrooms'] as Map<number, Restroom>).values()) {
      const grid = t.plan.grids[r.place.floor];
      for (const [name, p] of [['outside', r.outside], ['way in', r.entry]] as const) {
        const [x, y] = t.people.pointAt(p);
        if (grid.cellAt(x, y) < 0) problems.push(`${r.place.id}: its ${name} is off floor ${r.place.floor}'s walking grid`);
      }
      for (const p of [...r.stalls, ...r.sinks, ...r.waits]) {
        const [x, y] = t.people.pointAt(p);
        if (t.plan.grids[r.place.floor === 2 ? 1 : 2].cellAt(x, y) >= 0 && grid.cellAt(x, y) < 0) problems.push(`${r.place.id}: a point inside it is on the other half of its level`);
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
    const way = t['toRestroom'](restroom) as number[];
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

  it('is cleaned once it has been used enough: closed to anyone new, cleaned only with nobody in a stall, every stall and basin, then open again', () => {
    const s = sim();
    const t = s.terminals!;
    const people = t.people;
    const restrooms = t['restrooms'] as Map<number, Restroom>;
    const activity = t['activityPlace'] as Int16Array;
    const restroom = [...restrooms.values()].filter((r) => r.place.floor === 2 && r.janitor < 0 && r.facility.open && !r.facility.users && r.stalls.length >= 3)[1];
    const way = t['toRestroom'](restroom) as number[];
    restroom.uses = CONFIG.restrooms.cleanAfter - 1;
    // As many as it has stalls, together: the first out makes the use that calls a janitor, and the
    // others are still in their stalls when the janitor comes. More come while it is being cleaned.
    const comers: number[] = [];
    for (let k = 0; k < restroom.stalls.length + 4; k += 1) {
      const late = k >= restroom.stalls.length;
      const id = people.add(ROLE.passenger, 2, restroom.place.x + 8 * Math.cos(k), restroom.place.y + 8 * Math.sin(k), 1.2, 0, k * 104729);
      activity[id] = restroom.place.id;
      people.setScript(id, [STEP.wait, late ? 120 + k * 30 : k, ...way, STEP.notify, 12]);
      comers.push(id);
    }
    let janitor = -1;
    let closedSeen = false;
    let cleanedAt = -1;
    const intoStallWhileClosed: string[] = [];
    const cleaningWhileUsed: string[] = [];
    const onSomeonesPlace: string[] = [];
    const cleanedAtPoint = new Set<string>();
    const stallAt = restroom.stalls.map((p) => people.pointAt(p));
    const doorAt = restroom.doors.map((p) => people.pointAt(p));
    const basinAt = restroom.sinks.map((p) => people.pointAt(p));
    const waitAt = restroom.waits.map((p) => people.pointAt(p));
    for (let step = 0; step < 4800; step += 1) {
      s.step();
      if (restroom.janitor >= 0) janitor = restroom.janitor;
      if (restroom.cleaning && restroom.facility.users > 0) cleaningWhileUsed.push(`${restroom.facility.users} in stalls at step ${step}`);
      if (restroom.cleaning && janitor >= 0) {
        const near = ([x, y]: number[]): boolean => Math.hypot(people.x[janitor] - x, people.y[janitor] - y) < 0.05;
        doorAt.forEach((p, k) => near(p) && cleanedAtPoint.add(`door ${k}`));
        basinAt.forEach((p, k) => near(p) && cleanedAtPoint.add(`basin ${k}`));
      }
      // The janitor waits for the stalls to empty where nobody waits for one.
      if (restroom.janitor >= 0 && janitor >= 0) {
        for (const [person, k] of restroom.waitingAt) {
          if (Math.hypot(people.x[janitor] - waitAt[k][0], people.y[janitor] - waitAt[k][1]) < 0.3 && Math.hypot(people.x[person] - waitAt[k][0], people.y[person] - waitAt[k][1]) < 0.3) onSomeonesPlace.push(`on ${person}'s place at step ${step}`);
        }
      }
      if (!restroom.facility.open) {
        closedSeen = true;
        // Nobody but those already in a stall is in one while it is closed.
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
    expect(cleaningWhileUsed.slice(0, 3)).toEqual([]);
    expect(onSomeonesPlace.slice(0, 3)).toEqual([]);
    expect(intoStallWhileClosed).toEqual([]);
    // Every stall cleaned from its door, and every basin.
    expect(cleanedAtPoint.size).toBe(doorAt.length + basinAt.length);
    expect(restroom.uses).toBeLessThan(CONFIG.restrooms.cleanAfter);
    expect(restroom.janitor).toBe(-1);
  });

  it('gives those waiting when it opens again the free stalls, first come first served, and sees them in', () => {
    const s = sim();
    const t = s.terminals!;
    const people = t.people;
    const restrooms = t['restrooms'] as Map<number, Restroom>;
    const activity = t['activityPlace'] as Int16Array;
    const restroom = [...restrooms.values()].filter((r) => r.place.floor === 2 && r.janitor < 0 && r.facility.open && !r.facility.users && !r.facility.line.length && r.stalls.length >= 2 && r.waits.length >= 2)[2];
    // Closed for cleaning, with two waiting by the way in who came before it closed.
    restroom.facility.close();
    const waiting = [0, 1].map((k) => {
      const [x, y] = people.pointAt(restroom.waits[k]);
      const id = people.add(ROLE.passenger, 2, x, y, 1.2, 0, 31 + k);
      activity[id] = restroom.place.id;
      expect(restroom.facility.arrive(id)).toBe(-1);
      restroom.waitingAt.set(id, k);
      people.setScript(id, [STEP.wait, CONFIG.restrooms.patience, STEP.notify, 15]);
      return id;
    });
    t['cleaned'](restroom);
    expect(restroom.facility.open).toBe(true);
    expect(restroom.facility.servers.slice(0, 2)).toEqual(waiting);
    expect(restroom.facility.line).toEqual([]);
    const stallAt = restroom.stalls.map((p) => people.pointAt(p));
    const inside = new Set<number>();
    for (let step = 0; step < 240 && inside.size < 2; step += 1) {
      s.step();
      waiting.forEach((id, k) => Math.hypot(people.x[id] - stallAt[k][0], people.y[id] - stallAt[k][1]) < 0.05 && inside.add(id));
    }
    expect([...inside].sort()).toEqual([...waiting].sort());
  });

  it('sends only a cleaner to clean it, though the list of cleaners has a passenger by a gone cleaner\'s id', () => {
    // The list of cleaners is brought up to date only every few seconds; one who has gone since may
    // have had their id given to a passenger, who must not be sent to clean.
    const t = sim().terminals!;
    const people = t.people;
    const restrooms = t['restrooms'] as Map<number, Restroom>;
    const restroom = [...restrooms.values()].filter((r) => r.place.floor === 2 && r.janitor < 0)[4];
    const passenger = people.add(ROLE.passenger, 2, restroom.place.x, restroom.place.y, 1.2, 0, 77);
    const cleaners = t['cleaners'] as number[];
    cleaners.unshift(passenger);
    t['sendJanitor'](restroom);
    cleaners.splice(cleaners.indexOf(passenger), 1);
    expect(restroom.janitor).not.toBe(passenger);
    expect(restroom.janitor).toBeGreaterThanOrEqual(0);
    expect(people.role[restroom.janitor]).toBe(ROLE.cleaner);
    t['cleaned'](restroom);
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
