// A small study of people in the airport's service lines: check-in, security, customs and the
// gates' boarding lines. It runs the airport as the app runs it from a clock time and seed and
// follows everyone at every half-second step, reporting what nobody in a real line does:
//
//   rope     a step through one of a line's ropes, by someone in that line or passing it
//   wall     a step through an indoor wall
//   jump     a step of more than 2 m on one floor: someone moved without walking
//   overlap  two people next to each other in a line standing less than 0.3 m apart
//   stuck    someone in line more than 1 m from their place in it, not moving for 20 s
//   far      a service that ends with the person more than 1 m from the desk serving them
//
// Each kind is counted, and its first cases are kept with who, when and where. The study then
// runs the same minutes again to record those people's paths, draws the lines they were in from
// above (artifacts/studies/lines/*.svg) and writes, for each case, how to open the app at that
// moment (moments.json, for tools/studies/capture.mjs).
//
//   node tools/studies/lines.ts [--seed 8] [--at 07:00] [--minutes 20] [--out artifacts/studies/lines]

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadLayoutFromDisk } from '../../test/helpers/layout.ts';
import { ACT } from '../../src/sim/terminal/people.ts';
import type { ServiceQueue } from '../../src/sim/terminal/queue.ts';
import type { Place } from '../../src/sim/terminal/plan.ts';
import type { Sim } from '../../src/sim/sim.ts';
import { activityName, appSim, clockOf, Drawing, hhmm, parseClock, SegmentIndex, STEP_SECONDS, type AppMoment } from './study.ts';

export type Kind = 'rope' | 'wall' | 'jump' | 'overlap' | 'stuck' | 'far';

export interface Case {
  kind: Kind;
  step: number;
  time: number;
  person: number;
  serial: number;
  x: number;
  y: number;
  floor: number;
  /** The line it happened at, by People's number, or -1. */
  line: number;
  /** What the person was doing, and anything else worth saying. */
  doing: string;
  note: string;
}

export interface LineStudy {
  cases: Case[];
  counts: Record<Kind, number>;
  /** Counts by kind and what the person was doing, e.g. "rope: queued". */
  byDoing: Record<string, number>;
  served: number;
  /** Distance from the desk when each service ended, metres. */
  endDistances: number[];
  joins: number;
  /** Distance from the line's entrance when each person joined, metres. */
  joinDistances: number[];
  steps: number;
}

interface LineInfo {
  q: number;
  queue: ServiceQueue;
  place: Place;
}

export function linesOf(sim: Sim): LineInfo[] {
  const t = sim.terminals!;
  const placeOf = new Map<ServiceQueue, Place>();
  for (const [placeId, queue] of t.queues) placeOf.set(queue, t.plan.places[placeId]);
  const out: LineInfo[] = [];
  for (let q = 0; q < t.queues.size; q += 1) {
    const queue = t.people.queueAt(q);
    out.push({ q, queue, place: placeOf.get(queue)! });
  }
  return out;
}

/** Ropes by floor, tagged with their line; indoor walls by floor (0 arrivals, 1 and 2 the departures level). */
export function plans(sim: Sim, lines: readonly LineInfo[]): { ropes: SegmentIndex<number>[]; walls: SegmentIndex<number>[] } {
  const ropes = [new SegmentIndex<number>(), new SegmentIndex<number>(), new SegmentIndex<number>()];
  for (const { q, queue, place } of lines) for (const pts of queue.ropes()) ropes[place.floor].addPolyline(pts, q);
  const arrivals = new SegmentIndex<number>();
  const departures = new SegmentIndex<number>();
  sim.terminals!.plan.walls.forEach((w, i) => (w.floor === 'arrivals' ? arrivals : departures).addPolyline(w.pts, i));
  return { ropes, walls: [arrivals, departures, departures] };
}

const KINDS: Kind[] = ['rope', 'wall', 'jump', 'overlap', 'stuck', 'far'];

/** Run `steps` steps of `sim`, watching every line and everyone near one. Keeps the first `keep` cases of each kind. */
export function studyLines(sim: Sim, steps: number, keep = 40, onStep?: (step: number) => void): LineStudy {
  const t = sim.terminals!;
  const people = t.people;
  const lines = linesOf(sim);
  const { ropes, walls } = plans(sim, lines);
  const cap = people.capacity;
  const px = new Float32Array(cap);
  const py = new Float32Array(cap);
  const pf = new Int8Array(cap).fill(-1);
  const pSerial = new Float64Array(cap);
  const stuckFor = new Float32Array(cap);
  const stuckTold = new Uint8Array(cap);
  const settled = new Uint8Array(cap);
  const inLine = new Int32Array(cap).fill(-1);
  const serving = lines.map((l) => l.queue.servers.map(() => ({ person: -1, near: 0, total: 0, last: Infinity })));
  const study: LineStudy = { cases: [], counts: Object.fromEntries(KINDS.map((k) => [k, 0])) as Record<Kind, number>, byDoing: {}, served: 0, endDistances: [], joins: 0, joinDistances: [], steps };
  const told = new Set<string>();
  const report = (c: Omit<Case, 'time' | 'serial'> & { once?: string }): void => {
    if (c.once) {
      if (told.has(c.once)) return;
      told.add(c.once);
    }
    study.counts[c.kind] += 1;
    const key = `${c.kind}: ${c.doing}`;
    study.byDoing[key] = (study.byDoing[key] ?? 0) + 1;
    if (study.cases.filter((k) => k.kind === c.kind).length < keep) study.cases.push({ kind: c.kind, step: c.step, time: sim.time, person: c.person, serial: people.serial[c.person], x: c.x, y: c.y, floor: c.floor, line: c.line, doing: c.doing, note: c.note });
  };
  const lineNow = new Int32Array(cap);
  for (let step = 0; step < steps; step += 1) {
    sim.step();
    onStep?.(step);
    // Who is in which line now, waiting or being served.
    lineNow.fill(-1, 0, people.high);
    for (const { q, queue } of lines) {
      for (const p of queue.line) lineNow[p] = q;
      for (const s of queue.servers) if (s.serving >= 0) lineNow[s.serving] = q;
    }
    for (let p = 0; p < people.high; p += 1) {
      const alive = people.alive[p] === 1;
      const same = alive && pf[p] === people.floor[p] && pSerial[p] === people.serial[p];
      if (same && people.act[p] !== ACT.bridge && !people.bridge[p]) {
        const x = people.x[p];
        const y = people.y[p];
        const d = Math.hypot(x - px[p], y - py[p]);
        // Someone in line who has not yet once stood at their place is still joining it.
        const doing = lineNow[p] >= 0 ? `${activityName(people.act[p])}${people.act[p] === ACT.queued ? (settled[p] ? ', moving up' : ', joining') : ''}` : `${activityName(people.act[p])}, not in a line`;
        if (d > 2) report({ kind: 'jump', step, person: p, x, y, floor: people.floor[p], line: lineNow[p], doing, note: `${d.toFixed(1)} m in one step`, once: `jump ${p} ${people.serial[p]}` });
        else if (d > 0.001) {
          const rope = ropes[people.floor[p]].crossing(px[p], py[p], x, y);
          if (rope) report({ kind: 'rope', step, person: p, x, y, floor: people.floor[p], line: rope.tag, doing: rope.tag === lineNow[p] || rope.tag === inLine[p] ? doing : `${activityName(people.act[p])}, passing another line`, note: `through a rope of line ${rope.tag}` });
          const wall = walls[people.floor[p]].crossing(px[p], py[p], x, y);
          if (wall) report({ kind: 'wall', step, person: p, x, y, floor: people.floor[p], line: lineNow[p], doing, note: `through indoor wall ${wall.tag}` });
        }
      }
      if (alive) {
        px[p] = people.x[p];
        py[p] = people.y[p];
        pf[p] = people.floor[p];
        pSerial[p] = people.serial[p];
      } else pf[p] = -1;
    }
    for (const { q, queue } of lines) {
      const line = queue.line;
      for (let i = 0; i < line.length; i += 1) {
        const p = line[i];
        if (inLine[p] !== q) {
          study.joins += 1;
          study.joinDistances.push(Math.hypot(people.x[p] - queue.entrance.x, people.y[p] - queue.entrance.y));
          stuckFor[p] = 0;
          stuckTold[p] = 0;
          settled[p] = 0;
        }
        // Still short of their place in line and not moving.
        const off = Math.hypot(people.tx[p] - people.x[p], people.ty[p] - people.y[p]);
        if (off < 0.5) settled[p] = 1;
        const moved = Math.hypot(people.x[p] - people.px[p], people.y[p] - people.py[p]);
        stuckFor[p] = off > 1 && moved < 0.02 ? stuckFor[p] + STEP_SECONDS : 0;
        if (stuckFor[p] >= 20 && !stuckTold[p]) {
          stuckTold[p] = 1;
          report({ kind: 'stuck', step, person: p, x: people.x[p], y: people.y[p], floor: people.floor[p], line: q, doing: 'queued', note: `${off.toFixed(1)} m from their place, place ${i + 1} of ${line.length}` });
        }
        if (i > 0) {
          const a = line[i - 1];
          const gap = Math.hypot(people.x[p] - people.x[a], people.y[p] - people.y[a]);
          if (gap < 0.3) report({ kind: 'overlap', step, person: p, x: people.x[p], y: people.y[p], floor: people.floor[p], line: q, doing: 'queued', note: `${gap.toFixed(2)} m from the person ahead (serial ${people.serial[a]})`, once: `overlap ${q} ${people.serial[a]} ${people.serial[p]}` });
        }
      }
      queue.servers.forEach((s, i) => {
        const was = serving[q][i];
        if (was.person >= 0 && was.person !== s.serving) {
          study.served += 1;
          study.endDistances.push(was.last);
          if (was.last > 1) report({ kind: 'far', step, person: was.person, x: px[was.person], y: py[was.person], floor: pf[was.person] < 0 ? 0 : pf[was.person], line: q, doing: 'served', note: `${was.last.toFixed(1)} m from desk ${i + 1} when served; at the desk for ${Math.round((100 * was.near) / Math.max(1, was.total))}% of the service` });
          was.person = -1;
        }
        if (s.serving >= 0) {
          if (was.person !== s.serving) Object.assign(was, { person: s.serving, near: 0, total: 0 });
          const d = Math.hypot(people.x[s.serving] - s.x, people.y[s.serving] - s.y);
          was.last = d;
          was.total += 1;
          if (d <= 1) was.near += 1;
        }
      });
    }
    for (let p = 0; p < people.high; p += 1) inLine[p] = lineNow[p];
  }
  return study;
}

/** The places of the people in `cases`, every step from 30 s before their case to 30 s after. */
export function tracesOf(sim: Sim, steps: number, cases: readonly Case[], moments: readonly Case[]): { tracks: Map<Case, number[]>; checksums: Map<Case, number> } {
  const people = sim.terminals!.people;
  const tracks = new Map<Case, number[]>(cases.map((c) => [c, []]));
  const checksums = new Map<Case, number>();
  const window = 30 / STEP_SECONDS;
  for (let step = 0; step < steps; step += 1) {
    sim.step();
    for (const c of cases) {
      if (step < c.step - window || step > c.step + window) continue;
      if (!people.alive[c.person] || people.serial[c.person] !== c.serial) continue;
      tracks.get(c)!.push(people.x[c.person], people.y[c.person]);
    }
    for (const c of moments) if (c.step === step) checksums.set(c, sim.checksum());
  }
  return { tracks, checksums };
}

const COLOUR: Record<Kind, string> = { rope: '#d1495b', wall: '#7b2cbf', jump: '#ff7b00', overlap: '#00798c', stuck: '#edae49', far: '#30638e' };

/** A line from above: its ropes, desks and their approaches and exits, the walls and furniture near it, and the paths of the people in `cases`. */
export function drawLine(sim: Sim, info: LineInfo, cases: readonly Case[], tracks: Map<Case, number[]>, title: string): string {
  const { queue, place } = info;
  const t = sim.terminals!;
  const pts: number[] = [];
  for (const r of queue.ropes()) pts.push(...r);
  for (const s of queue.servers) pts.push(s.x, s.y);
  for (const c of cases) pts.push(...(tracks.get(c) ?? []), c.x, c.y);
  const xs = pts.filter((_, i) => i % 2 === 0);
  const ys = pts.filter((_, i) => i % 2 === 1);
  const pad = 4;
  let x0 = Math.min(...xs) - pad;
  let x1 = Math.max(...xs) + pad;
  let y0 = Math.min(...ys) - pad;
  let y1 = Math.max(...ys) + pad;
  const size = Math.min(70, Math.max(x1 - x0, y1 - y0));
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  [x0, x1, y0, y1] = [cx - size / 2, cx + size / 2, cy - size / 2, cy + size / 2];
  const draw = new Drawing(x0, y0, x1, y1, 1000);
  const level = place.floor === 0 ? 'arrivals' : 'departures';
  for (const w of t.plan.walls) if (w.floor === level) draw.line(w.pts, 'stroke:#444;stroke-width:4');
  for (const f of t.fittings.items) {
    if ((f.floor === 0) !== (place.floor === 0) || f.x < x0 - 10 || f.x > x1 + 10 || f.y < y0 - 10 || f.y > y1 + 10) continue;
    draw.box(f.x, f.y, Math.cos(f.heading), Math.sin(f.heading), f.length / 2, f.width / 2, 'fill:#cfc8bd;stroke:#a99f90');
  }
  for (const r of queue.ropes()) draw.line(r, 'stroke:#8a8a8a;stroke-width:2;stroke-dasharray:6 3');
  draw.dot(queue.entrance.x, queue.entrance.y, 7, 'fill:#3a7d44');
  draw.text(queue.entrance.x + 0.6, queue.entrance.y + 0.6, 'entrance', 'font:12px sans-serif;fill:#3a7d44');
  queue.servers.forEach((s, i) => {
    draw.dot(s.x, s.y, 6, `fill:${s.open ? '#222' : '#bbb'}`);
    draw.text(s.x + 0.4, s.y + 0.4, `${i + 1}`, 'font:11px sans-serif;fill:#222');
    if (!Number.isNaN(s.approachX)) draw.line([s.approachX, s.approachY, s.x, s.y], 'stroke:#999;stroke-width:1');
    if (!Number.isNaN(s.exitX)) draw.line([s.x, s.y, s.exitX, s.exitY], 'stroke:#999;stroke-width:1;stroke-dasharray:2 2');
  });
  for (const c of cases) {
    const track = tracks.get(c) ?? [];
    draw.line(track, `stroke:${COLOUR[c.kind]};stroke-width:2.5;stroke-opacity:0.85`);
    if (track.length >= 2) draw.dot(track[0], track[1], 4, `fill:${COLOUR[c.kind]}`);
    draw.cross(c.x, c.y, 7, COLOUR[c.kind]);
    draw.text(c.x + 0.8, c.y - 0.8, `${c.kind} · serial ${c.serial} · ${clockOf(c.time)}`, `font:12px sans-serif;fill:${COLOUR[c.kind]}`);
  }
  draw.caption([title, `${place.kind} ${place.name}: grey dashes are ropes, black dots open desks (grey closed), green the entrance`, 'coloured lines: each reported person\'s path from 30 s before to 30 s after; X marks the moment']);
  return draw.svg();
}

function main(): void {
  const argv = process.argv.slice(2);
  const option = (name: string, fallback: string): string => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : fallback);
  const seed = Number(option('seed', '8'));
  const clock = parseClock(option('at', '07:00'));
  const steps = Math.round((Number(option('minutes', '20')) * 60) / STEP_SECONDS);
  const out = resolve(option('out', 'artifacts/studies/lines'));
  mkdirSync(out, { recursive: true });
  const layout = loadLayoutFromDisk();
  const started = performance.now();
  const study = studyLines(appSim(layout, seed, clock), steps);
  const seconds = (performance.now() - started) / 1000;
  const sim = appSim(layout, seed, clock);
  const lines = linesOf(sim);
  // A moment to open in the app for the first case of each kind.
  const firsts = KINDS.map((k) => study.cases.find((c) => c.kind === k)).filter((c): c is Case => Boolean(c));
  const { tracks, checksums } = tracesOf(sim, Math.max(...study.cases.map((c) => c.step), 0) + 61, study.cases, firsts);
  const moments: AppMoment[] = firsts.map((c) => ({
    name: `${c.kind}-serial-${c.serial}`,
    clock: hhmm(clock),
    seed,
    steps: c.step + 1,
    inside: c.floor === 0 ? 'arrivals' : 'departures',
    view: { x: c.x, y: c.y, h: sim.terminals!.plan.heightAt(c.floor, c.x, c.y), distance: 24, bearing: 0, tilt: 22 },
    checksum: checksums.get(c)!,
    person: c.person,
    serial: c.serial,
    caption: `${c.kind}: serial ${c.serial}, ${c.doing}, ${c.note}${c.line >= 0 ? ` (${lines[c.line].place.name})` : ''} at ${clockOf(c.time)}, seed ${seed}`,
  }));
  writeFileSync(join(out, 'moments.json'), `${JSON.stringify(moments, null, 1)}\n`);
  // Draw the lines with the most cases, each with up to eight of its cases.
  const byLine = new Map<number, Case[]>();
  for (const c of study.cases) if (c.line >= 0) byLine.set(c.line, [...(byLine.get(c.line) ?? []), c]);
  const drawn = [...byLine.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 6);
  for (const [q, cases] of drawn) {
    const info = lines[q];
    const name = `line-${q}-${info.place.kind}-${info.place.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    writeFileSync(join(out, `${name}.svg`), drawLine(sim, info, cases.slice(0, 8), tracks, `${info.place.name} (line ${q}), seed ${seed} from ${hhmm(clock)}`));
  }
  const summary = {
    seed,
    from: hhmm(clock),
    minutes: (steps * STEP_SECONDS) / 60,
    seconds: Number(seconds.toFixed(1)),
    counts: study.counts,
    byDoing: study.byDoing,
    served: study.served,
    servedOverOneMetre: study.endDistances.filter((d) => d > 1).length,
    joins: study.joins,
    joinedOverTenMetresFromEntrance: study.joinDistances.filter((d) => d > 10).length,
    cases: study.cases.map((c) => ({ ...c, time: clockOf(c.time), line: c.line >= 0 ? `${c.line} ${lines[c.line].place.kind} ${lines[c.line].place.name}` : '' })),
  };
  writeFileSync(join(out, 'summary.json'), `${JSON.stringify(summary, null, 1)}\n`);
  console.log(JSON.stringify({ ...summary, cases: undefined, drawn: drawn.map(([q, c]) => `${q} ${lines[q].place.name}: ${c.length}`) }, null, 1));
}

if (import.meta.url === `file://${process.argv[1]}`) main();
