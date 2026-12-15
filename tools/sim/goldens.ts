#!/usr/bin/env node
// Check the goldens (tools/sim/fingerprint.ts) against what the code does now, or pin what it does.
//
//   node tools/sim/goldens.ts [--write]
//
// Runs the suite's two day-long runs side by side, and the airport as the app opens it, and says of
// each system whether it runs as pinned and, if not, the first mark at which it differs: an hour of
// the day for the day-long runs, a minute for the app's. With --write it pins what it found, in
// test/goldens.json: for a change made to change behaviour, which its commit then says.

import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { layoutFrom } from '../../src/shared/layout-from.ts';
import { APP_RUN, DAY_RUNS, GOLDENS, type Golden, appRun, passingDay, readGoldens, root } from './fingerprint.ts';

const write = process.argv.includes('--write');
const started = performance.now();
const layout = layoutFrom((name) => JSON.parse(readFileSync(join(root, 'public', 'data', `${name}.json`), 'utf8')));

/** Run one of the day-long tools to its end and read its fingerprints. */
const day = (tool: string, args: string[]): Promise<Golden> =>
  new Promise((done, fail) => {
    const child = spawn(process.execPath, [join(root, 'tools', 'sim', tool), ...args]);
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.on('error', fail);
    child.on('close', (status) => {
      const lines = output.trim().split(/\r?\n/);
      try {
        const found = passingDay(tool, status, output);
        if (!found) {
          const tail = lines.slice(-16).map(line => line.slice(0, 600)).join('\n');
          return fail(new Error(`${tool} did not complete a passing day (exit ${status}):\n${tail}`));
        }
        for (const line of lines) if (/^(ran |balance:|bags:|departing:|concessions:|pass:)/.test(line)) console.log(`${tool}: ${line}`);
        done(found);
      } catch (error) {
        fail(error);
      }
    });
  });

// The days run in their own processes while this one runs the app's minutes.
const days = Object.entries(DAY_RUNS).map(async ([name, run]) => [name, await day(run.tool, run.args)] as const);
const app = appRun(layout);
// Let both tools finish even on failure. Otherwise a failing road day can
// leave a long-running people simulation behind.
const results = await Promise.allSettled(days);
const found: Record<string, Golden> = {};
for (const result of results) {
  if (result.status === 'rejected') throw result.reason;
  const [name, golden] = result.value;
  found[name] = golden;
}
found[APP_RUN.name] = app;

let pinned: Record<string, Golden> = {};
try {
  pinned = readGoldens();
} catch {
  console.log(`no goldens yet in ${GOLDENS}`);
}
let same = true;
for (const name of new Set([...Object.keys(pinned), ...Object.keys(found)])) {
  for (const system of new Set([...Object.keys(pinned[name] ?? {}), ...Object.keys(found[name] ?? {})])) {
    const was = pinned[name]?.[system] ?? [];
    const now = found[name]?.[system] ?? [];
    const first = Array.from({ length: Math.max(was.length, now.length) }, (_, k) => k).find((k) => was[k] !== now[k]);
    if (first === undefined) console.log(`as pinned  ${name}: ${system}`);
    else {
      same = false;
      console.log(`DIFFERS    ${name}: ${system}, from mark ${first} of ${now.length} (pinned ${was.length})`);
    }
  }
}

if (write) {
  const lines = Object.entries(found).map(([name, golden]) => `  ${JSON.stringify(name)}: {\n${Object.entries(golden).map(([system, marks]) => `    ${JSON.stringify(system)}: ${JSON.stringify(marks)}`).join(',\n')}\n  }`);
  writeFileSync(GOLDENS, `{\n${lines.join(',\n')}\n}\n`);
  console.log(`pinned in ${GOLDENS}`);
}
console.log(`${same ? 'all as pinned' : 'not as pinned'}; in ${((performance.now() - started) / 1000).toFixed(0)} s`);
process.exit(same || write ? 0 : 1);
