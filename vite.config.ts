import { configDefaults, defineConfig } from 'vitest/config';

/**
 * The order the tests run in is what the suite's length comes to. The longest thing by far is the
 * people day (some two and a half minutes alone, twice that beside the other tests on this
 * machine's slower cores), which judges no time, so it and the roads day start first and the
 * other tests run alongside them: the runner takes the projects of one group in the order of their
 * names, which is what the numbers in the names are for. Left to follow the others it began a
 * minute in, and left for a group of its own, as it was until 1 December, the suite took 5.8
 * minutes where it now takes half that.
 *
 * The airside day judges how fast the simulation runs a day as well as how it runs (under 60
 * seconds of the processor's time), so it runs alone, after everything else: with the machine
 * full, this machine's slower cores take it, and in among the other tests it took 62 s of the
 * processor's time against 20 to 27 s alone.
 */
const AIRSIDE_DAY = ['test/soak.test.ts'];
const DAYS = ['test/day.test.ts'];
const TESTS = { environment: 'node', testTimeout: 180_000, hookTimeout: 180_000 } as const;

export default defineConfig({
  base: './',
  build: {
    target: 'es2023',
    chunkSizeWarningLimit: 2000,
  },
  server: {
    port: 5183,
  },
  preview: {
    port: 4183,
  },
  test: {
    projects: [
      { test: { ...TESTS, name: '1 days', include: DAYS, sequence: { groupOrder: 0 } } },
      { test: { ...TESTS, name: '2 checks', include: ['test/**/*.test.ts'], exclude: [...configDefaults.exclude, ...AIRSIDE_DAY, ...DAYS], sequence: { groupOrder: 0 } } },
      { test: { ...TESTS, name: '3 airside day', include: AIRSIDE_DAY, sequence: { groupOrder: 1 } } },
    ],
  },
});
