// The day-long road and people benchmarks, as part of the gate: a whole day of road traffic judged
// on the 'Roads flow' criterion (nobody standing ten minutes, the freeways carrying their demand,
// the curbs served) and on how many turns are missed (no more than one for five thousand drivers),
// and a whole day of people judged on theirs (everyone and every bag accounted for, every reclaim
// belt used, bags looked in at customs' secondary, nobody walking stuck or cut off from where they go nor anyone off the height of the floor they stand on, misses, mishandled bags and security waits within their limits). Neither judges time, so
// the two run side by side, and from the start of the suite alongside the other tests
// (vite.config.ts): the people day is the longest thing in it. Each run is also held to its golden (tools/sim/fingerprint.ts):
// the fingerprints of everything it runs, hour by hour, exactly as pinned in test/goldens.json.
// Bound: seed 7, from 04:00; run the tools with other seeds and starts for more.

import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/sim/config.ts';
import { DAY_RUNS, readFingerprints, readGoldens } from '../tools/sim/fingerprint.ts';
import { repoRoot } from './helpers/layout.ts';

/**
 * Run one of the benchmark tools to its end: its exit status and everything it printed. A run is
 * stopped after ten minutes, a guard against one that never ends, as the runs judge no time: the
 * people day takes some three minutes alone, and beside the other tests, on this machine's slower
 * cores, more than seven (it was stopped at seven on 9 December, twice, with every other test
 * passing; on 1 December it took 99 s alone).
 */
const tool = (name: string, args: string[]): Promise<{ status: number | null; output: string }> =>
  new Promise((done) => {
    const child = spawn(process.execPath, [join(repoRoot, 'tools', 'sim', name), ...args], { timeout: 600_000 });
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.on('close', (status) => done({ status, output }));
  });

const goldens = readGoldens();
const [ROADS, PEOPLE] = Object.keys(DAY_RUNS);
const PIN = 'differs from its golden: a change made to change behaviour pins it anew with `node tools/sim/goldens.ts --write` and says so';

describe.concurrent('a day on the roads and a day of people', () => {
  it('passes the roads benchmark on seed 7, exactly as pinned', async () => {
    const run = await tool(DAY_RUNS[ROADS].tool, DAY_RUNS[ROADS].args);
    expect(run.output).toMatch(/^pass:/m);
    expect(run.status).toBe(0);
    expect(readFingerprints(run.output), `${ROADS} ${PIN}`).toEqual(goldens[ROADS]);
  }, 660_000);

  it('passes the people benchmark on seed 7, exactly as pinned', async () => {
    const run = await tool(DAY_RUNS[PEOPLE].tool, DAY_RUNS[PEOPLE].args);
    expect(run.output).toMatch(/^pass:/m);
    expect(run.status).toBe(0);
    expect(readFingerprints(run.output), `${PEOPLE} ${PIN}`).toEqual(goldens[PEOPLE]);
    // This timetable has a quiet overnight period after its final arrivals. A full
    // belt can conserve every case indefinitely while nobody gets to collect it.
    const arrivals = JSON.parse(run.output.match(/; arriving: (\{[^}]+\})/)![1]) as {created:number;left:number};
    const bags = JSON.parse(run.output.match(/^bags: (.+)$/m)![1]) as {arrived:number;collected:number;lost:number;swept:number;offloaded:number;handedBack:number};
    expect(arrivals.left).toBe(arrivals.created);
    // Collected by their owners, never come, or taken off the belts by the baggage service, nobody having come for them.
    expect(bags.collected + bags.lost + bags.swept).toBe(bags.arrived);
    // Some lose track of the time and miss a flight abroad with bags checked: those bags come off,
    // and every one is handed back to its owner at a baggage service office by the day's end.
    expect(bags.offloaded).toBeGreaterThan(0);
    expect(bags.handedBack).toBe(bags.offloaded);
    // Customs at the way out sends a few in a hundred of those with bags off flights from abroad to
    // secondary, and looks in their bags there, at the X-ray and on the benches.
    const customs = JSON.parse(run.output.match(/^customs at the way out: (.+)$/m)![1]) as {cleared:number;referred:number;xrayed:number;opened:number;bags:number};
    expect(customs.referred).toBeGreaterThan(customs.cleared * 0.01);
    expect(customs.referred).toBeLessThan(customs.cleared * CONFIG.customs.refer);
    expect(customs.xrayed).toBeGreaterThan(0);
    expect(customs.opened).toBeGreaterThan(0);
    expect(customs.bags).toBeGreaterThanOrEqual(customs.xrayed + customs.opened);
  }, 660_000);
});
