#!/usr/bin/env node
// The flight path near the ground, on its own: every landing, go-around and take-off of a few
// hours with nothing else running, measured as a pilot would know them and drawn from the side.
// For when a landing or a climb does not look right: the numbers say which part is off, and the
// drawing shows the path flown against the glide path and the runway's own marks.
//
//   node tools/studies/flights.ts [--seed 3] [--start 16:00] [--hours 3] [--out artifacts/studies/flights]
//
// Prints one line per type for landings and for take-offs, the hardest any path bent and the
// fastest any nose moved, and writes profile.svg into the output folder (ignored by git).

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadLayoutFromDisk, repoRoot } from '../../test/helpers/layout.ts';
import { FLARE_DISTANCE, THRESHOLD_HEIGHT, approachHeight } from '../../src/sim/airside/flight.ts';
import { CONFIG } from '../../src/sim/config.ts';
import type { BodyClass } from '../../src/sim/fleet.ts';
import { Sim } from '../../src/sim/sim.ts';
import { goAroundMeasures, landingMeasures, limitsOf, logFlights, takeoffMeasures, type FlightLeg } from '../sim/flight-log.ts';
import { parseClock } from './study.ts';

const argv = process.argv.slice(2);
const option = (name: string, fallback: string): string => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : fallback);
const seed = Number(option('seed', '3'));
const start = parseClock(option('start', '16:00'));
const hours = Number(option('hours', '3'));
const out = resolve(repoRoot, option('out', 'artifacts/studies/flights'));

const sim = new Sim(loadLayoutFromDisk(), { seed, startTime: start });
const legs = logFlights(sim, hours * 3600);
const of = (kind: FlightLeg['kind']): FlightLeg[] => legs.filter((leg) => leg.kind === kind);
const byType = (list: FlightLeg[]): Map<string, FlightLeg[]> => {
  const map = new Map<string, FlightLeg[]>();
  for (const leg of list) map.set(leg.type.id, [...(map.get(leg.type.id) ?? []), leg]);
  return new Map([...map].sort((a, b) => a[1][0].type.length - b[1][0].type.length));
};
const mean = (values: number[]): number => values.reduce((s, v) => s + v, 0) / values.length;
const f = (value: number, digits = 1): string => value.toFixed(digits);
const DEG = 180 / Math.PI;

console.log(`Flights near the ground, seed ${seed}, ${option('start', '16:00')} for ${hours} h: ${of('landing').length} landings, ${of('takeoff').length} take-offs, ${of('goAround').length} go-arounds`);
console.log(`The approach: ${f((CONFIG.approach.glideSlope * DEG), 1)}° to the aiming point ${CONFIG.approach.aimBeyondThreshold} m beyond the threshold, crossed at ${f(THRESHOLD_HEIGHT)} m; the flare from ${f(approachHeight(FLARE_DISTANCE))} m up, ${f(FLARE_DISTANCE, 0)} m before the wheels touch ${CONFIG.approach.touchdownBeyondThreshold} m beyond the threshold`);

console.log('\nLandings      n  glide sink  most sink  flare from   for    last sink  touch at  nose up  beyond thr.  nose down  braking');
for (const [type, list] of byType(of('landing'))) {
  const m = list.map(landingMeasures);
  const col = (pick: (x: (typeof m)[number]) => number, digits = 1): string => f(mean(m.map(pick)), digits);
  console.log(
    `  ${type.padEnd(6)} ${String(list.length).padStart(5)}  ${col((x) => x.glideSink, 2).padStart(6)} m/s  ${col((x) => x.maxSink, 2).padStart(5)} m/s  ${col((x) => x.flareHeight).padStart(7)} m  ${col((x) => x.flareSeconds).padStart(4)} s  ${col((x) => x.lastSink, 2).padStart(6)} m/s  ${col((x) => x.touchSpeed).padStart(4)} m/s  ${col((x) => x.touchPitch).padStart(5)}°  ${col((x) => x.touchBeyondThreshold, 0).padStart(8)} m  ${col((x) => x.noseDownSeconds).padStart(7)} s  ${col((x) => x.braking, 2).padStart(4)} m/s²`,
  );
}

console.log('\nTake-offs     n  roll            rotate    lift-off         climb      at        gradient  most nose up');
for (const [type, list] of byType(of('takeoff'))) {
  const m = list.map(takeoffMeasures);
  const col = (pick: (x: (typeof m)[number]) => number, digits = 1): string => f(mean(m.map(pick)), digits);
  console.log(
    `  ${type.padEnd(6)} ${String(list.length).padStart(5)}  ${col((x) => x.rollSeconds).padStart(4)} s ${col((x) => x.rollMetres, 0).padStart(5)} m  ${col((x) => x.rotateSpeed).padStart(4)} m/s  ${col((x) => x.liftOffSpeed).padStart(4)} m/s ${col((x) => x.liftOffPitch).padStart(4)}°  ${col((x) => x.climbRate).padStart(4)} m/s  ${col((x) => x.climbSpeed).padStart(4)} m/s  ${f(mean(m.map((x) => x.gradient)) * 100).padStart(5)} %  ${col((x) => x.maxPitch).padStart(6)}°`,
  );
}

for (const leg of of('goAround')) {
  const m = goAroundMeasures(leg);
  console.log(`\nGo-around ${leg.flight} (${leg.type.id}, ${leg.runwayEnd}): called at ${f(m.calledAt)} m, lowest ${f(m.lowest)} m, climbing after ${f(m.secondsToClimb)} s`);
}

const worst = { verticalAccel: 0, pitchRate: 0, accel: 0 };
for (const leg of legs) {
  const limits = limitsOf(leg);
  worst.verticalAccel = Math.max(worst.verticalAccel, limits.verticalAccel);
  worst.pitchRate = Math.max(worst.pitchRate, limits.pitchRate);
  worst.accel = Math.max(worst.accel, limits.accel);
}
console.log(`\nHardest any path bent: ${f(worst.verticalAccel / 9.81, 2)} g; fastest any nose moved: ${f(worst.pitchRate * DEG)}°/s; hardest speeding up or slowing: ${f(worst.accel, 2)} m/s²`);

// ---- the drawing -----------------------------------------------------------------------------

const COLOURS: Record<BodyClass, string> = { regional: '#2a9d8f', narrow: '#1d6fb8', wide: '#c7522a', super: '#7b2cbf' };
const W = 1500;
const PANEL = 300;
const LEFT = 80;
const RIGHT = 30;
const parts: string[] = [];

/** One panel `row` rows down: axes, grid and a title, with what maps values onto it. */
function panel(row: number, title: string, x0: number, x1: number, xStep: number, xUnit: string, y0: number, y1: number, yStep: number, yUnit: string): { x: (v: number) => number; y: (v: number) => number } {
  const top = 78 + row * (PANEL + 70);
  const x = (v: number): number => LEFT + ((v - x0) / (x1 - x0)) * (W - LEFT - RIGHT);
  const y = (v: number): number => top + PANEL - ((v - y0) / (y1 - y0)) * PANEL;
  parts.push(`<text x="${LEFT}" y="${top - 14}" font-size="17" font-weight="600">${title}</text>`);
  for (let v = Math.ceil(x0 / xStep) * xStep; v <= x1 + 1e-9; v += xStep) {
    parts.push(`<line x1="${x(v)}" y1="${top}" x2="${x(v)}" y2="${top + PANEL}" stroke="#e3e3e3"/><text x="${x(v)}" y="${top + PANEL + 18}" font-size="12" text-anchor="middle" fill="#555">${Math.round(v)}${v === x0 ? ` ${xUnit}` : ''}</text>`);
  }
  for (let v = Math.ceil(y0 / yStep) * yStep; v <= y1 + 1e-9; v += yStep) {
    parts.push(`<line x1="${LEFT}" y1="${y(v)}" x2="${W - RIGHT}" y2="${y(v)}" stroke="#e3e3e3"/><text x="${LEFT - 8}" y="${y(v) + 4}" font-size="12" text-anchor="end" fill="#555">${Math.round(v * 10) / 10}</text>`);
  }
  parts.push(`<text x="${LEFT - 62}" y="${top + 12}" font-size="12" fill="#555">${yUnit}</text>`);
  parts.push(`<rect x="${LEFT}" y="${top}" width="${W - LEFT - RIGHT}" height="${PANEL}" fill="none" stroke="#999"/>`);
  return { x, y };
}
const line = (points: [number, number][], colour: string, width = 2, dash = ''): string => `<polyline points="${points.map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`).join(' ')}" fill="none" stroke="${colour}" stroke-width="${width}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
const first = (kind: FlightLeg['kind'], body: BodyClass): FlightLeg | undefined => of(kind).find((leg) => leg.type.body === body);
const bodies: BodyClass[] = ['regional', 'narrow', 'wide', 'super'];

// 1: the last of the approach from the side, heights true against distance along the runway.
{
  const beyond = CONFIG.approach.touchdownBeyondThreshold;
  const p = panel(0, 'The last of the approach: wheel height against distance from the landing threshold, a dot each half second', -500, 800, 100, 'm', 0, 45, 5, 'm');
  const aim = CONFIG.approach.aimBeyondThreshold;
  parts.push(line([[p.x(-500), p.y((aim + 500) * Math.tan(CONFIG.approach.glideSlope))], [p.x(aim), p.y(0)]], '#999', 1, '6 4'));
  parts.push(`<line x1="${p.x(0)}" y1="${p.y(0)}" x2="${p.x(0)}" y2="${p.y(45)}" stroke="#444"/><text x="${p.x(0) + 5}" y="${p.y(42)}" font-size="12">threshold</text>`);
  parts.push(`<rect x="${p.x(306)}" y="${p.y(0) - 5}" width="${p.x(351) - p.x(306)}" height="5" fill="#444"/><text x="${p.x(328)}" y="${p.y(0) - 9}" font-size="12" text-anchor="middle">aiming point</text>`);
  for (const body of bodies) {
    const leg = first('landing', body);
    if (!leg) continue;
    const rows = leg.rows.filter((r) => r.phase === 'approach' || r.phase === 'landing');
    const at = (r: (typeof rows)[number]): number => (r.phase === 'approach' ? beyond - r.distance : r.along - leg.displaced);
    const points = rows.filter((r) => at(r) >= -500 && at(r) <= 800).map((r): [number, number] => [p.x(at(r)), p.y(r.alt)]);
    parts.push(line(points, COLOURS[body]));
    parts.push(points.map(([px, py]) => `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="2.6" fill="${COLOURS[body]}"/>`).join(''));
  }
}

// 2: sink rate and attitude through the touchdown.
{
  const p = panel(1, 'Through the touchdown: sink rate (solid, m/s) and nose-up attitude (dashed, degrees) against seconds from the wheels touching', -12, 8, 2, 's', 0, 7, 1, '');
  parts.push(`<line x1="${p.x(0)}" y1="${p.y(0)}" x2="${p.x(0)}" y2="${p.y(7)}" stroke="#444"/><text x="${p.x(0) + 5}" y="${p.y(6.6)}" font-size="12">wheels touch</text>`);
  for (const body of bodies) {
    const leg = first('landing', body);
    if (!leg) continue;
    const rows = leg.rows;
    const td = rows.findIndex((r) => r.phase === 'landing');
    const within = rows.map((r, i) => ({ r, i, t: r.t - rows[td].t })).filter((e) => e.i > 0 && e.t >= -12 && e.t <= 8);
    parts.push(line(within.map((e): [number, number] => [p.x(e.t - CONFIG.dt / 2), p.y(Math.max(0, (rows[e.i - 1].alt - e.r.alt) / CONFIG.dt))]), COLOURS[body]));
    parts.push(line(within.map((e): [number, number] => [p.x(e.t), p.y(e.r.pitch * DEG)]), COLOURS[body], 2, '7 4'));
  }
}

// 3: the take-off and climb from the side.
{
  const p = panel(2, 'Take-off and climb: wheel height against distance from where the roll began, a dot each two seconds', 0, 6000, 500, 'm', 0, 450, 50, 'm');
  for (const body of bodies) {
    const leg = first('takeoff', body);
    if (!leg) continue;
    const rows = leg.rows;
    const points = rows.map((r): [number, number] => [p.x(r.along - rows[0].along), p.y(r.alt)]).filter(([px]) => px <= W - RIGHT);
    parts.push(line(points, COLOURS[body]));
    parts.push(points.filter((_, i) => i % 4 === 0).map(([px, py]) => `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="2.6" fill="${COLOURS[body]}"/>`).join(''));
  }
}

const legend = bodies
  .map((body, i) => {
    const leg = first('landing', body) ?? first('takeoff', body);
    return `<rect x="${LEFT + i * 250}" y="14" width="22" height="5" fill="${COLOURS[body]}"/><text x="${LEFT + i * 250 + 30}" y="21" font-size="13">${body}${leg ? ` (${leg.type.name})` : ''}</text>`;
  })
  .join('');
const H = 78 + 3 * (PANEL + 70);
mkdirSync(out, { recursive: true });
const file = join(out, 'profile.svg');
writeFileSync(file, `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Helvetica, Arial, sans-serif"><rect width="${W}" height="${H}" fill="#fff"/>${legend}${parts.join('')}</svg>\n`);
console.log(`\n${file}`);
