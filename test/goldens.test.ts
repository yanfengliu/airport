// The airport as the app opens it, warmed up as the app warms it and followed for five minutes,
// exactly as pinned: every system's fingerprint (tools/sim/fingerprint.ts), the aircraft, the
// roads, the trains and the people, as it opens and at each minute after. With the day-long runs
// of test/day.test.ts, pinned the same way, this holds a change that is to leave what the
// simulation does as it was to exactly that; a change made to change it pins it anew with
// `node tools/sim/goldens.ts --write`. Bound: one start and one seed, the roads, trains and people
// together for twelve minutes, and what the fingerprints read.

import { describe, expect, it } from 'vitest';
import { APP_RUN, appRun, readGoldens } from '../tools/sim/fingerprint.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

describe('the airport as the app opens it', () => {
  it('runs exactly as pinned', () => {
    const golden = readGoldens()[APP_RUN.name];
    expect(Object.keys(golden)).toEqual(['airside', 'roads', 'trains', 'people']);
    expect(appRun(loadLayoutFromDisk()), `${APP_RUN.name} differs from its golden: a change made to change behaviour pins it anew with \`node tools/sim/goldens.ts --write\` and says so`).toEqual(golden);
  });
});
