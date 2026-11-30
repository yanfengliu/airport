// Totals of the everyone study by rule, and the commonest keys: a quick before-and-after.
//
//   node tools/studies/totals.ts [--seed 8] [--at 07:00] [--minutes 10]

import { loadLayoutFromDisk } from '../../test/helpers/layout.ts';
import { studyEveryone } from './everyone.ts';
import { appSim, parseClock, STEP_SECONDS } from './study.ts';

const argv = process.argv.slice(2);
const option = (name: string, fallback: string): string => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : fallback);
const seed = Number(option('seed', '8'));
const clock = parseClock(option('at', '07:00'));
const steps = Math.round((Number(option('minutes', '10')) * 60) / STEP_SECONDS);
const started = performance.now();
const study = studyEveryone(appSim(loadLayoutFromDisk(), seed, clock), steps);
const byRule: Record<string, number> = {};
for (const [k, v] of Object.entries(study.counts)) byRule[k.slice(0, k.indexOf(':'))] = (byRule[k.slice(0, k.indexOf(':'))] ?? 0) + v;
console.log(JSON.stringify({ seed, minutes: (steps * STEP_SECONDS) / 60, seconds: Math.round((performance.now() - started) / 100) / 10, byRule, top: Object.entries(study.counts).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, v]) => `${v} ${k}`) }, null, 1));
