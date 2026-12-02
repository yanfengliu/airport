// The whole simulation: flights move in a short run, and the same seed gives the same airport.
// Bound: two hours of flights on one seed, and sameness after six hours of airside and one of
// everything but people. The day-long airside benchmark, `tools/sim/soak.ts`, judges how well a
// whole day goes on another seed (test/soak.test.ts runs it, in some twenty seconds), and how many
// of the gates the airport can use, which no run changes; people's sameness is in test/people.test.ts.

import { describe, expect, it } from 'vitest';
import { Sim } from '../src/sim/sim.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { once } from './helpers/once.ts';

const layout = loadLayoutFromDisk();

describe('airside, briefly', () => {
  const briefly = once(() => {
    const sim = new Sim(layout, { seed: 3, startTime: 6 * 3600 });
    sim.run(2 * 3600);
    return sim;
  });

  it('lands and launches aircraft', () => {
    const sim = briefly();
    expect(sim.airside.tower.stats.landings).toBeGreaterThanOrEqual(10);
    expect(sim.airside.tower.stats.takeoffs).toBeGreaterThanOrEqual(10);
  });

  it('never hands a piece of taxiway back out of turn', () => {
    const sim = briefly();
    expect(sim.airside.traffic.outOfOrder).toBe(0);
  });
});

describe('determinism', () => {
  it('gives the same airside after six hours for the same seed', () => {
    const run = (): number => {
      const sim = new Sim(layout, { seed: 21, startTime: 5 * 3600 });
      sim.run(6 * 3600);
      return sim.checksum();
    };
    expect(run()).toBe(run());
  });

  it('gives the same airport, roads and trains included, after an hour, and counts the trains in it', () => {
    const run = (): Sim => {
      const sim = new Sim(layout, { seed: 5, startTime: 7 * 3600, roads: true });
      sim.run(3600);
      return sim;
    };
    const [one, other] = [run(), run()];
    const same = one.checksum();
    expect(other.checksum()).toBe(same);
    // The trains are in the checksum: moving one changes it.
    other.transit!.trains[0].s += 5;
    expect(other.checksum()).not.toBe(same);
  });
});
