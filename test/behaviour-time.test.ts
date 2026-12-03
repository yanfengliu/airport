// The rules of the time of day and of arrivals in the library of behaviour
// (src/sim/behaviour/time/, src/sim/behaviour/arrivals/), on made-up clocks, profiles and waves,
// nothing of the airport: the seconds and the hour of the day; a value given hour by hour;
// arrivals falling due at a rate; the share of a wave come by a time; and how early a party comes
// for a departure. What the airport makes of them over a day is held by its own tests and the
// goldens (test/goldens.test.ts).
// Bound: the rules' arithmetic and the order of their draws.

import { describe, expect, it } from 'vitest';
import { dueIn, waveShare } from '../src/sim/behaviour/arrivals/rates.ts';
import { showUp, type ShowUp } from '../src/sim/behaviour/arrivals/show-up.ts';
import { DAY, hourIndex, hourOfDay, profileAt, secondsOfDay } from '../src/sim/behaviour/time/day.ts';
import { Rng } from '../src/sim/rng.ts';

describe('the time of day', () => {
  it('reckons the seconds since midnight, a time before the clock\'s first midnight wrapping to the day before', () => {
    expect(DAY).toBe(86400);
    expect([0, 3600, 86399, 86400, 90000, 2 * DAY + 45, -3600, -1].map(secondsOfDay)).toEqual([0, 3600, 86399, 0, 3600, 45, 82800, 86399]);
  });

  it('reckons the hour of the day with its fraction, and the whole hour a time falls in', () => {
    expect([0, 5400, DAY + 16200, 3 * DAY - 900].map(hourOfDay)).toEqual([0, 1.5, 4.5, 23.75]);
    // A time before the clock's first midnight is an hour of the day before.
    expect([-3600, -5400, -72000, -DAY].map(hourOfDay)).toEqual([23, 22.5, 4, 0]);
    expect([0, 3599, 3600, 86399, DAY + 7200, -1, -3601, -DAY].map(hourIndex)).toEqual([0, 0, 1, 23, 2, 23, 22, 0]);
  });

  it('reads a value given hour by hour in a straight line between the hours either side, round midnight', () => {
    const hourly = Array.from({ length: 24 }, (_, h) => h * 10);
    expect([0, 3, 3.25, 22.5, 23.5].map((h) => profileAt(hourly, h))).toEqual([0, 30, 32.5, 225, 115]);
    // An hour outside the day is taken round the clock.
    expect([-0.5, 24.25, -20.5].map((h) => profileAt(hourly, h))).toEqual([115, 2.5, 35]);
  });
});

describe('arrivals', () => {
  it('lets arrivals fall due at a rate an hour, a fraction at a time', () => {
    expect([dueIn(360, 10), dueIn(225, 1), dueIn(0, 30), dueIn(1800, 0.5)]).toEqual([1, 0.0625, 0, 0.25]);
    // Owed until whole: at 225 an hour, a step of a second at a time, the first after 16 steps.
    let owed = 0;
    let steps = 0;
    while (owed < 1) {
      owed += dueIn(225, 1);
      steps += 1;
    }
    expect(steps).toBe(16);
  });

  it('brings a wave in as a triangle: none by the first, the rise by the peak, all by the last', () => {
    const wave = [0, 60, 180] as const;
    expect([-5, -0.5, 0, 30, 60, 120, 180, 200].map((t) => waveShare(t, wave))).toEqual([0, 0, 0, 900 / 10800, 3600 / 10800, 1 - 3600 / 21600, 1, 1]);
    // By the peak, its share of the whole time: a third, a minute at a time adding up to all.
    let all = 0;
    for (let t = -10; t < 200; t += 1) all += waveShare(t + 1, wave) - waveShare(t, wave);
    expect(all).toBeCloseTo(1, 12);
    // Most come in the minutes about the peak.
    const minute = (t: number): number => waveShare(t + 1, wave) - waveShare(t, wave);
    expect(minute(59)).toBeGreaterThan(minute(20));
    expect(minute(59)).toBeGreaterThan(minute(150));
  });
});

describe('how early a party comes for a departure', () => {
  const p: ShowUp = { errand: 0.5, lead: [6000, 1200, 3000, 9000], lateShare: 0.25, late: [1800, 3600] };

  it('draws an errand or none, then for none late or not, then the lead, and nothing more', () => {
    const [rng, twin] = [new Rng(3), new Rng(3)];
    let errands = 0;
    let late = 0;
    for (let i = 0; i < 4000; i += 1) {
      const party = showUp(p, rng);
      const errand = twin.chance(0.5);
      const fine = !errand && twin.chance(0.25);
      const lead = fine ? twin.range(1800, 3600) : twin.bounded(6000, 1200, 3000, 9000);
      expect(party).toEqual({ errand, late: fine, lead });
      if (errand) errands += 1;
      if (fine) late += 1;
    }
    expect(rng.next()).toBe(twin.next());
    expect(Math.abs(errands / 4000 - 0.5)).toBeLessThan(0.03);
    expect(Math.abs(late / (4000 - errands) - 0.25)).toBeLessThan(0.03);
  });

  it('keeps the lead between its bounds, cuts it fine only with no errand, and then at a lead drawn evenly between its two', () => {
    const rng = new Rng(9);
    for (let i = 0; i < 2000; i += 1) {
      const party = showUp({ ...p, lead: [6000, 1e5, 3000, 9000] }, rng);
      if (party.late) expect(!party.errand && party.lead >= 1800 && party.lead <= 3600).toBe(true);
      else expect(party.lead >= 3000 && party.lead <= 9000).toBe(true);
    }
    expect(Array.from({ length: 200 }, () => showUp({ ...p, errand: 1, lateShare: 1 }, rng).late).some(Boolean)).toBe(false);
    const fine = Array.from({ length: 200 }, () => showUp({ ...p, errand: 0, lateShare: 1, late: [1200, 2400] }, rng));
    expect(fine.every((f) => f.late && !f.errand && f.lead >= 1200 && f.lead <= 2400)).toBe(true);
    // Drawn evenly between: about as many each side of the middle.
    expect(Math.abs(fine.filter((f) => f.lead < 1800).length - 100)).toBeLessThan(30);
  });
});
