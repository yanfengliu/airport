import { openingAsset } from './tools/startup/plugin.ts';
import { configDefaults, defineConfig } from 'vitest/config';

/**
 * The order the tests run in is what the suite's length comes to. The longest thing by far is the
 * people day (429 s alone on 19 December, against 99 s on 1 December, and 570 to 780 s
 * beside the other tests), which judges no time, so it and the roads day start first and the other
 * tests run alongside them: the runner takes the projects of one group in the order of their
 * names, which is what the numbers in the names are for. The suite is as long as the people day
 * and the airside day after it. Left to follow the others the people day began a minute in, and
 * left for a group of its own, as it was until 1 December, the suite took 5.8 minutes where it
 * then took half that.
 *
 * How many test files run at once (`maxWorkers`): a quarter of the processor's threads, 8 of this
 * machine's 32. Vitest's own number, one fewer than the threads, is more than the machine runs at
 * speed: its 32 threads are 8 fast cores of two threads each and 16 slower cores, each worker keeps
 * V8's compiler and collector busy beside it (a run of 33 s alone took 42 s of the processor's
 * time), and the day test's two runs are processes of their own. With 31 workers on 19 December,
 * seven or eight of the long tests ran past their limits on every run, entity-inspector's longest
 * (27 s alone) past its 60; with 16, two did; with 12, none did, the closest 47 s against 60;
 * with 8, none did in three runs, the closest 38 to 40 s against 60. The other tests still end
 * before the people day (by 457 and 537 s, the people day at 570 and 703 s), so the suite takes as
 * long as the people day either way: 596 to 799 s in three runs, against 605 to 743 s in four
 * with 31.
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
  plugins: [openingAsset()],
  // The captures and reports in artifacts/ include HTML. None are app entries.
  optimizeDeps: { entries: ['index.html'] },
  build: {
    target: 'es2023',
    // The tiny loader needs only settings. Let the browser parse graphics,
    // simulation and application code concurrently with the map downloads.
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'settings', priority: 10, test: /src\/sim\/config\.ts$/ },
            { name: 'three', test: /node_modules\/three\// },
            { name: 'simulation', test: /src\/(sim|shared)\// },
          ],
        },
      },
    },
    chunkSizeWarningLimit: 2000,
  },
  server: {
    port: 5183,
    watch: { ignored: ['**/artifacts/**', '**/docs/**', ...(process.env.VITEST ? [] : ['**/test/**'])] },
    warmup: { clientFiles: ['./src/**/*.ts'] },
  },
  preview: {
    port: 4183,
  },
  test: {
    // A quarter of the processor's threads (above).
    maxWorkers: '25%',
    projects: [
      // Vitest treats zero as unordered with one worker. Keep the timed day last on small machines too.
      { test: { ...TESTS, name: '1 days', include: DAYS, sequence: { groupOrder: 1 } } },
      { test: { ...TESTS, name: '2 checks', include: ['test/**/*.test.ts'], exclude: [...configDefaults.exclude, ...AIRSIDE_DAY, ...DAYS], sequence: { groupOrder: 1 } } },
      { test: { ...TESTS, name: '3 airside day', include: AIRSIDE_DAY, sequence: { groupOrder: 2 } } },
    ],
  },
});
