// The day-long road and people benchmarks, as part of the gate: a whole day of road traffic judged
// on the 'Roads flow' criterion (nobody standing ten minutes, the freeways carrying their demand,
// the curbs served) and on how many turns are missed (no more than one for five thousand drivers),
// and a whole day of people judged on theirs (everyone and every bag accounted for, every reclaim
// belt used, bags looked in at customs' secondary, nobody walking stuck or cut off from where they go nor anyone off the height of the floor they stand on, misses, mishandled bags and security waits within their limits). Neither judges time, so
// the two run side by side, and from the start of the suite alongside the other tests
// (vite.config.ts): the people day is the longest thing in it. Each run is also held to its golden (tools/sim/fingerprint.ts):
// the fingerprints of everything it runs, hour by hour, exactly as pinned in test/goldens.json.
// Bound: seed 7, from 04:00; run the tools with other seeds and starts for more.

import { execFileSync, spawn } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/sim/config.ts';
import { DAY_RUNS, readFingerprints, readGoldens } from '../tools/sim/fingerprint.ts';
import { repoRoot } from './helpers/layout.ts';

/** The processor's time a process has had, seconds, as `ps` gives it (`[dd-][hh:]mm:ss`); NaN once it has gone. */
function processorSeconds(pid: number): number {
  try {
    const text = execFileSync('ps', ['-o', 'time=', '-p', String(pid)], { encoding: 'utf8' }).trim();
    const [days, time] = text.includes('-') ? text.split('-') : ['0', text];
    return Number(days) * 86_400 + time.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
  } catch {
    return NaN;
  }
}

/**
 * How much of the processor's time a run may take before it is stopped, seconds: a guard against
 * one that never ends, as the runs judge no time. The people day takes some two and a half minutes
 * of it alone on this machine's faster cores (9 December, three before that day's speed-up), and
 * more than twice that on its slower ones. Not the clock's time, which other sessions on the
 * machine stretch past any guard: a run was stopped at seven minutes of the clock on 9 December,
 * twice, and at ten the same day, with another session's tests on the machine, every other test
 * passing, and the people day taking 451 s side by side with the last commit's 451 s (on
 * 1 December it took 99 s alone).
 */
const RUN_MOST_PROCESSOR = 900;

/** Run one of the benchmark tools to its end, or to `RUN_MOST_PROCESSOR`: its exit status and everything it printed. */
const tool = (name: string, args: string[]): Promise<{ status: number | null; output: string }> =>
  new Promise((done) => {
    const child = spawn(process.execPath, [join(repoRoot, 'tools', 'sim', name), ...args]);
    let output = '';
    const guard = setInterval(() => {
      if (child.pid === undefined || !(processorSeconds(child.pid) > RUN_MOST_PROCESSOR)) return;
      output += `stopped after ${RUN_MOST_PROCESSOR} s of the processor's time\n`;
      child.kill();
    }, 5_000);
    child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.on('close', (status) => {
      clearInterval(guard);
      done({ status, output });
    });
  });

/** The clock's guard on a test, past any that the processor's leaves a run: a machine full of other work gives a run its time at a third of the clock's. */
const CLOCK_MOST = 3 * RUN_MOST_PROCESSOR * 1000;

const goldens = readGoldens();
const [ROADS, PEOPLE] = Object.keys(DAY_RUNS);
const PIN = 'differs from its golden: a change made to change behaviour pins it anew with `node tools/sim/goldens.ts --write` and says so';

describe.concurrent('a day on the roads and a day of people', () => {
  it('passes the roads benchmark on seed 7, exactly as pinned', async () => {
    const run = await tool(DAY_RUNS[ROADS].tool, DAY_RUNS[ROADS].args);
    expect(run.output).toMatch(/^pass:/m);
    expect(run.status).toBe(0);
    expect(readFingerprints(run.output), `${ROADS} ${PIN}`).toEqual(goldens[ROADS]);
  }, CLOCK_MOST);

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
  }, CLOCK_MOST);
});
