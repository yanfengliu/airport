import { expect, it } from 'vitest';
import { cabinOf } from '../src/shared/cabin.ts';
import { overheads } from '../src/shared/cabin-overheads.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';
import { CONFIG } from '../src/sim/config.ts';
import type { Visit } from '../src/sim/airside/flights.ts';
import { Rng } from '../src/sim/rng.ts';
import { LandingCabin } from '../src/sim/terminal/cabin-traffic.ts';
import { arrivingLids, cutawayWork } from '../src/render/models/cabin-retrieval.ts';
import { critiqueRetrieval, doorChecks, handTimes } from '../tools/visual/retrieval-critic.ts';

it('holds the right compartment using the stopped bridge clock and forgets later openings after a seek', () => {
  const type = AIRCRAFT.A21N;
  const visit = { id: 53, rotation: { type: type.id, paxIn: type.seats }, deplaned: 0 } as Visit;
  const door = { due: 80, seconds: 3 };
  let serial = 0;
  const arrival = new LandingCabin(visit, 1, door, new Rng(701), () => 1, () => ++serial);
  const plan = overheads(cabinOf(type), 0);
  const riders = arrival.parties.flatMap(p => p.travellers);
  const cfg = CONFIG.turnaround.cabin;
  for (const r of riders) r.bagTime = 0;
  const [one, two, across] = ['26D','26E','26C'].map(label => riders.find(r => r.route.seat.label === label)!);
  expect(plan.bySeat.get(one.route.seat)!.locker).toBe(plan.bySeat.get(two.route.seat)!.locker);
  // Earlier on the manifest need not mean earlier at the shelf.
  for (const [i, r] of [two,one,across].entries()) {
    r.bagTime = 5;
    r.freeAt = (78 + 12*i) + r.route.length/cfg.aisleSpeed;
  }
  const sample = (time: number) => {
    const held: string[] = [];
    const work = arrivingLids(arrival, plan.bySeat, time, seat => held.push(seat.label));
    expect(work(two)).toBe('raise');
    expect(work(one)).toBe('none');
    expect(work(across)).toBe('raise');
    return held.sort();
  };
  expect(sample(74)).toEqual([]);
  expect(sample(78)).toEqual(['26E']);
  expect(sample(500)).toEqual(['26E']);
  expect(sample(74)).toEqual([]);
  // The bridge stalled for twenty seconds. The same delay follows
  // the other people who have not reached the sill yet.
  const delayed = arrival.due + 20;
  arrival.release(door,delayed);
  while (arrival.due <= 124) arrival.release(door,arrival.due);
  expect(sample(111)).toEqual(['26E']);
  expect(sample(123)).toEqual(['26C','26E']);
  expect(sample(111)).toEqual(['26E']);
  expect(cutawayWork(0, 'raise')).toBe(0);
  expect(cutawayWork(.5, 'raise')).toBe(1);
  expect(cutawayWork(1, 'none')).toBe(0);
});

it('keeps the shared compartment and the next case in view while the first traveller leaves', () => {
  const type = AIRCRAFT.B77W;
  const visit = { rotation: { type: type.id, paxIn: type.seats }, deplaned: 0 } as Visit;
  let serial = 0;
  const cabin = new LandingCabin(visit, 1, { due: 100, seconds: 3 }, new Rng(7), () => 1, () => ++serial);
  const bays = overheads(cabinOf(type), 0).bySeat;
  const all = cabin.parties.flatMap(p => p.travellers);
  for (const r of all) r.bagTime = 0;
  const [first, next] = ['9G','9H'].map(label => all.find(p => p.route.seat.label === label)!);
  for (const [i,r] of [first,next].entries()) {
    r.bagTime = 5;
    r.freeAt = 60 + i*7 + r.route.length / CONFIG.turnaround.cabin.aisleSpeed;
  }
  for (const [clock, expected] of [[61,true],[69,false],[63,false],[62,true],[60,true]] as const) {
    const raised: string[] = [];
    const pose = arrivingLids(cabin,bays,clock-CONFIG.dt,(seat,visible) => {
      if (visible) raised.push(seat.label);
    });
    expect(raised).toEqual(expected ? ['9G'] : []);
    expect(pose.cutaway(first,0)).toBe(1);
    expect(pose.cutaway(next,1)).toBe(1);
    expect(pose.cutaway(next,0)).toBe(0);
  }
});

it('detects a door shutting, opening on its own, or obstructing the moving roller', () => {
  const open = [0, .1, .6, 1, 1];
  expect(doorChecks(open, true, 3)).toEqual([]);
  expect(doorChecks([1, 1, 1, 1, 1], false, 3)).toEqual([]);
  expect(doorChecks([...open, 0], true, 3)).toContain('closes');
  expect(doorChecks(open, false, 3)).toContain('repeat');
  expect(doorChecks(open, true, 2)).toContain('blocked');
  expect(doorChecks([], true, 2)).toContain('samples');
  expect(doorChecks([0,NaN,1], true, 2)).toContain('samples');
});

it('times the upward reach to hands near the waist, excluding the final turn into the aisle', () => {
  const hand = [1.02,1.04,1.21,1.65,1.8,1.79,1.21,1.02,.79,.87,.97,1.3];
  const data = hand.map((height, i) => ({ time:i/10, high:height, waist:1, lifted:i>=4 && i<=8 }));
  expect(handTimes(data)).toEqual({ start:.1, end:.7 });
  expect(handTimes(data.slice(3,6))).toBeUndefined();
  expect(handTimes(data.map(d=>({...d,lifted:false})))).toBeUndefined();
});

it('opens shared bins once over a real cabin and checks all types and decks', () => {
  const result = critiqueRetrieval(2);
  expect(result.findings.filter(f => f.severity === 'fail' || f.severity === 'unavailable')).toEqual([]);
  expect(result.findings.find(f => f.check === 'Shared use after the first lift')?.value).toBeGreaterThan(20);
  expect(result.coverage.join(' ')).toContain('22 full flights');
});
