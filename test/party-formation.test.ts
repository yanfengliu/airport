// People move from walking to waiting and back without a jump (owner report, 2026-12-05: "People
// teleport slightly between moving and waiting", and "Two people can walk side by side while
// queuing in line"). The simulation moves a party as one point; the people layer draws its members
// round it, side by side walking, one behind another in a line, a loose knot standing about. Here a
// couple and someone on their own stand about, walk off at a right angle, stand again, then join a
// line, stand in it, step up and stand: drawn twenty frames to a step of the simulation, nobody
// moves further from one frame to the next than walking, falling into place and turning allow, nor
// turns faster than half a turn a second; and stepping up in the line, the couple keep one behind
// the other.

import { expect, it } from 'vitest';
import { InstancedBufferAttribute, InstancedMesh, Matrix4 } from 'three';
import { loadModelsFromDisk } from './helpers/models.ts';
import { Obstacles } from '../src/sim/behaviour/walking/obstacles.ts';
import { ACT, People, ROLE } from '../src/sim/terminal/people.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { CONFIG } from '../src/sim/config.ts';
import { CHILD, CREW, PeopleLayer, TRAVELLERS } from '../src/render/dynamic/people-layer.ts';
import { memberTraits } from '../src/render/dynamic/party-members.ts';

const models = loadModelsFromDisk([...TRAVELLERS.map(([id]) => id), ...CREW, CHILD]);
const FRAMES = 20;

interface DrawnMember {
  x: number;
  y: number;
  face: number;
  frame: number;
  hipPitch: number;
  walkStart: number;
  walkCount: number;
  idleStart: number;
  idleCount: number;
}

/** Every person drawn as a character: position, facing, animation frame, clip ranges, and posture pitch. */
function drawn(layer: PeopleLayer): Map<string, DrawnMember> {
  const out = new Map<string, DrawnMember>();
  const m = new Matrix4();
  layer.group.traverse((o) => {
    if (!(o instanceof InstancedMesh) || !o.name.startsWith('crowd-')) return;
    const look = o.geometry.getAttribute('look') as InstancedBufferAttribute;
    const modelId = o.name.slice('crowd-'.length);
    const poses = models.get(modelId)?.info.poses;
    const [walkStart, walkCount] = poses?.walk ?? [0, 1];
    const [idleStart, idleCount] = poses?.idle ?? [0, 1];
    for (let i = 0; i < o.count; i += 1) {
      o.getMatrixAt(i, m);
      const e = m.elements;
      out.set(`${o.name}#${i}`, {
        x: e[12],
        y: -e[14],
        face: Math.atan2(-e[10], e[8]),
        frame: Math.round(look.getX(i)),
        hipPitch: look.getZ(i),
        walkStart,
        walkCount,
        idleStart,
        idleCount,
      });
    }
  });
  return out;
}

function angleDiff(a: number, b: number): number {
  return Math.atan2(Math.sin(a - b), Math.cos(a - b));
}

function circularCycleDiff(a: number, b: number): number {
  const d = Math.abs((((a - b) % 1) + 1) % 1);
  return Math.min(d, 1 - d);
}

it('draws people falling into place and turning as they go between walking and waiting, in a line one behind another', () => {
  const people = new People(8, [], () => 0), layer = new PeopleLayer(16, models);
  const couple = people.add(ROLE.passenger, FLOOR.landside, 10, 10, 1.4, 0, 0, 2);
  const single = people.add(ROLE.passenger, FLOOR.landside, 14, 10, 1.4, 0, 0, 1);
  const party = [couple, single];
  // Each step: what each party does, and how far it moves (metres east, north).
  type Step = { act: number; move: [number, number]; facing: number };
  const stand = (facing: number): Step => ({ act: ACT.idle, move: [0, 0], facing });
  const steps: Step[] = [
    ...Array(4).fill(stand(0)),
    ...Array(6).fill({ act: ACT.walk, move: [0, 0.7], facing: 0 }),
    ...Array(4).fill(stand(Math.PI)),
    ...Array(4).fill({ act: ACT.queued, move: [0, 0], facing: 0 }),
    ...Array(4).fill({ act: ACT.queued, move: [0.4, 0], facing: 0 }),
    ...Array(4).fill({ act: ACT.queued, move: [0, 0], facing: 0 }),
  ];
  let before: ReturnType<typeof drawn> | null = null;
  let furthest = 0, fastest = 0, steppingUp = 0;
  steps.forEach((step, k) => {
    for (const id of party) {
      people.px[id] = people.x[id];
      people.py[id] = people.y[id];
      people.x[id] += step.move[0];
      people.y[id] += step.move[1];
      people.act[id] = step.act;
      people.facing[id] = step.facing;
    }
    for (let f = 0; f < FRAMES; f += 1) {
      const alpha = f / FRAMES;
      layer.update(people, alpha, 50, 12, 12, (k + alpha) * CONFIG.dt);
      const now = drawn(layer);
      expect(now.size).toBe(3);
      if (before) {
        for (const [key, at] of now) {
          const was = before.get(key)!;
          furthest = Math.max(furthest, Math.hypot(at.x - was.x, at.y - was.y));
          fastest = Math.max(fastest, Math.abs(Math.atan2(Math.sin(at.face - was.face), Math.cos(at.face - was.face))));
        }
      }
      before = now;
      // Stepping up in the line, a second and more after joining it: the couple one behind the other.
      if (step.act === ACT.queued && step.move[0] > 0) {
        const pair = [...now].filter(([, at]) => Math.abs(at.x - people.x[single]) > 2).map(([, at]) => at);
        expect(pair).toHaveLength(2);
        const [a, b] = pair, along = Math.abs(a.x - b.x), across = Math.abs(a.y - b.y);
        expect(along, 'one behind the other along the line').toBeGreaterThan(0.45);
        expect(across, 'not side by side').toBeLessThan(0.3);
        steppingUp += 1;
      }
    }
  });
  expect(steppingUp).toBe(4 * FRAMES);
  // A frame is a fortieth of a second of the simulation: 1.4 m/s walking, falling into place over a
  // second, and turning at half a turn a second round a member up to 0.7 m from the party's point.
  expect(furthest).toBeLessThan(0.15);
  expect(fastest).toBeLessThan(0.1);
});

it('gives two people walking together async walking animations, distinct gait cadence and posture, and non-rigid companion spacing', () => {
  // Verify across 20 distinct couples (owner report, 2026-12-08: two people walking together
  // must not act as a single unit; they must have async walking animations and slightly different gait).
  for (let serial = 1; serial <= 20; serial += 1) {
    const t0 = memberTraits(serial, 0, 2);
    const t1 = memberTraits(serial, 1, 2);
    expect(Math.abs(t0.gaitStride - t1.gaitStride), `couple ${serial} distinct stride cadence`).toBeGreaterThanOrEqual(0.11);
    expect(circularCycleDiff(t0.phaseOffset, t1.phaseOffset), `couple ${serial} initial phase separation`).toBeGreaterThanOrEqual(0.25);
    expect(Math.abs(t0.turnRate - t1.turnRate), `couple ${serial} distinct turning speeds`).toBeGreaterThanOrEqual(0.65);
    expect(Math.abs(t0.turnRadius - t1.turnRadius), `couple ${serial} distinct turning radii`).toBeGreaterThanOrEqual(0.20);

    const people = new People(4, [], () => 0);
    const layer = new PeopleLayer(8, models);
    const id = people.add(ROLE.passenger, FLOOR.landside, 20, 20, 1.4, 0, 0, 2);
    people.serial[id] = serial;
    people.act[id] = ACT.walk;
    people.facing[id] = 0;

    // Walk straight east for 12 simulation steps (6 seconds) at 20 Hz rendering
    const phaseSeries: [number, number][] = [];
    const staggerSeries: number[] = [];
    let minSep = Infinity;
    let maxSep = 0;
    let distinctPitchSeen = false;

    for (let step = 0; step < 12; step += 1) {
      people.px[id] = people.x[id];
      people.py[id] = people.y[id];
      people.x[id] += 0.7; // 1.4 m/s over 0.5 s
      for (let f = 0; f < 10; f += 1) {
        const alpha = f / 10;
        const now = (step + alpha) * CONFIG.dt;
        layer.update(people, alpha, 40, people.x[id], people.y[id], now);
        const snap = [...drawn(layer).values()];
        expect(snap).toHaveLength(2);
        // Track consistently by y-side (member 0 on right/south y < center, member 1 on left/north y > center)
        snap.sort((a, b) => a.y - b.y);
        const [a, b] = snap;
        const sep = Math.hypot(b.x - a.x, b.y - a.y);
        minSep = Math.min(minSep, sep);
        maxSep = Math.max(maxSep, sep);
        staggerSeries.push(b.x - a.x);
        if (Math.abs(a.hipPitch - b.hipPitch) > 0.005) distinctPitchSeen = true;

        const pa = (a.frame - a.walkStart) / Math.max(1, a.walkCount);
        const pb = (b.frame - b.walkStart) / Math.max(1, b.walkCount);
        phaseSeries.push([pa, pb]);
      }
    }

    // 1. Initial walk animations start out of phase (not synchronized).
    expect(circularCycleDiff(phaseSeries[0][0], phaseSeries[0][1]), `couple ${serial} starts async`).toBeGreaterThanOrEqual(0.14);

    // 2. Relative animation phase actively drifts over time (different gait cadence, NOT a constant phase offset!).
    const relPhases = phaseSeries.map(([pa, pb]) => (((pb - pa) % 1) + 1) % 1);
    let unwrappedDrift = 0;
    for (let i = 1; i < relPhases.length; i += 1) {
      let d = relPhases[i] - relPhases[i - 1];
      if (d > 0.5) d -= 1;
      if (d < -0.5) d += 1;
      unwrappedDrift += d;
    }
    expect(Math.abs(unwrappedDrift), `couple ${serial} walk cycles drift out of lockstep`).toBeGreaterThan(0.28);

    // 3. Companions do not stay locked in a rigid side-by-side bar: slight organic stagger varies while staying clear.
    const staggerSpan = Math.max(...staggerSeries) - Math.min(...staggerSeries);
    expect(staggerSpan, `couple ${serial} non-rigid organic stagger`).toBeGreaterThan(0.06);
    expect(minSep, `couple ${serial} no shoulder overlap`).toBeGreaterThan(0.48);
    expect(maxSep, `couple ${serial} stay together`).toBeLessThan(1.35);
    expect(distinctPitchSeen, `couple ${serial} distinct gait posture/bounce`).toBe(true);

    // 4. Standing still together: idle animations advance asynchronously at distinct periods too.
    people.px[id] = people.x[id];
    people.py[id] = people.y[id];
    people.act[id] = ACT.idle;
    const idlePhases: [number, number][] = [];
    for (let k = 0; k < 55; k += 1) {
      const now = 6.5 + k * 0.1;
      layer.update(people, 1, 40, people.x[id], people.y[id], now);
      const snap = [...drawn(layer).values()].sort((a, b) => a.y - b.y);
      if (snap.length === 2 && snap[0].frame >= snap[0].idleStart && snap[1].frame >= snap[1].idleStart) {
        const ia = (snap[0].frame - snap[0].idleStart) / Math.max(1, snap[0].idleCount);
        const ib = (snap[1].frame - snap[1].idleStart) / Math.max(1, snap[1].idleCount);
        idlePhases.push([ia, ib]);
      }
    }
    expect(idlePhases.length, `couple ${serial} settles into idle`).toBeGreaterThan(15);
    const relIdle = idlePhases.map(([a, b]) => (((b - a) % 1) + 1) % 1);
    let idleDrift = 0;
    for (let i = 1; i < relIdle.length; i += 1) {
      let d = relIdle[i] - relIdle[i - 1];
      if (d > 0.5) d -= 1;
      if (d < -0.5) d += 1;
      idleDrift += d;
    }
    expect(Math.abs(idleDrift), `couple ${serial} idle breathing runs at distinct tempos`).toBeGreaterThan(0.18);
  }
});

it('gives two people walking together distinct turning speeds, distinct turning radii, forward-only cornering, and zero mid-turn pause drift', () => {
  const dt = CONFIG.dt / FRAMES;
  let maxRadiusDiffOverall = 0;
  let couplesWithDistinctTurnSpeed = 0;
  let couplesWithDistinctRadius = 0;

  for (let serial = 1; serial <= 20; serial += 1) {
    const people = new People(4, [], () => 0);
    const layer = new PeopleLayer(8, models);
    const id = people.add(ROLE.passenger, FLOOR.landside, 20, 20, 1.4, 0, 0, 2);
    people.serial[id] = serial;
    people.act[id] = ACT.walk;
    people.facing[id] = 0;

    // 4 steps straight east, 6 steps north (90° left turn), 6 steps east (90° right turn)
    const legs: [number, number, number][] = [
      ...Array(4).fill([0.7, 0, 0] as [number, number, number]),
      ...Array(6).fill([0, 0.7, Math.PI / 2] as [number, number, number]),
      ...Array(6).fill([0.7, 0, 0] as [number, number, number]),
    ];

    // Identify the two members cleanly by tracking nearest previous position frame-to-frame.
    let prevPos: [DrawnMember, DrawnMember] | null = null;
    const traj: [DrawnMember[], DrawnMember[]] = [[], []];
    let minForwardDot = Infinity;
    let pauseChecked = false;

    for (let step = 0; step < legs.length; step += 1) {
      const [mdx, mdy, face] = legs[step];
      people.px[id] = people.x[id];
      people.py[id] = people.y[id];
      people.x[id] += mdx;
      people.y[id] += mdy;
      people.facing[id] = face;

      for (let f = 0; f < FRAMES; f += 1) {
        const alpha = f / FRAMES;
        const now = (step + alpha) * CONFIG.dt;
        layer.update(people, alpha, 40, people.x[id], people.y[id], now);

        // Verify strict mid-turn pause invariance (zero drift over 60 repeated frames during the 90° corner!)
        if (!pauseChecked && step === 4 && f === 10) {
          pauseChecked = true;
          const snapA = [...drawn(layer).entries()];
          for (let r = 0; r < 60; r += 1) {
            layer.update(people, alpha, 40, people.x[id], people.y[id], now);
          }
          expect([...drawn(layer).entries()], `couple ${serial} mid-turn pause invariance`).toEqual(snapA);
        }

        const raw = [...drawn(layer).values()];
        expect(raw).toHaveLength(2);
        let pair: [DrawnMember, DrawnMember];
        if (!prevPos) {
          raw.sort((a, b) => a.y - b.y);
          pair = [raw[0], raw[1]];
        } else {
          const sameOrder = Math.hypot(raw[0].x - prevPos[0].x, raw[0].y - prevPos[0].y) + Math.hypot(raw[1].x - prevPos[1].x, raw[1].y - prevPos[1].y);
          const swapOrder = Math.hypot(raw[0].x - prevPos[1].x, raw[0].y - prevPos[1].y) + Math.hypot(raw[1].x - prevPos[0].x, raw[1].y - prevPos[0].y);
          pair = sameOrder <= swapOrder ? [raw[0], raw[1]] : [raw[1], raw[0]];
          for (let m = 0; m < 2; m += 1) {
            const vx = pair[m].x - prevPos[m].x;
            const vy = pair[m].y - prevPos[m].y;
            const d = Math.hypot(vx, vy);
            if (d > 0.005) {
              const dot = (vx * Math.cos(pair[m].face) + vy * Math.sin(pair[m].face)) / d;
              minForwardDot = Math.min(minForwardDot, dot);
            }
          }
        }
        prevPos = pair;
        traj[0].push(pair[0]);
        traj[1].push(pair[1]);
      }
    }

    // Never slide backwards around an inside corner (the old rigid-bar placement slid backwards!).
    expect(minForwardDot, `couple ${serial} moves forward through corners`).toBeGreaterThan(-0.05);

    // Analyse Turn 1 (frames 80..140, 90° left) and Turn 2 (frames 200..260, 90° right)
    const measureTurn = (startIdx: number, endIdx: number) => {
      let maxHeadingDiff = 0;
      const peakOmega = [0, 0];
      const arcLen = [0, 0];
      const totalTurn = [0, 0];
      for (let i = startIdx + 1; i < endIdx; i += 1) {
        maxHeadingDiff = Math.max(maxHeadingDiff, Math.abs(angleDiff(traj[0][i].face, traj[1][i].face)));
        for (let m = 0; m < 2; m += 1) {
          const prev = traj[m][i - 1];
          const cur = traj[m][i];
          const dTheta = Math.abs(angleDiff(cur.face, prev.face));
          const omega = dTheta / dt;
          if (omega > peakOmega[m]) peakOmega[m] = omega;
          if (omega > 0.25) {
            arcLen[m] += Math.hypot(cur.x - prev.x, cur.y - prev.y);
            totalTurn[m] += dTheta;
          }
        }
      }
      const radius0 = totalTurn[0] > 0.2 ? arcLen[0] / totalTurn[0] : 0;
      const radius1 = totalTurn[1] > 0.2 ? arcLen[1] / totalTurn[1] : 0;
      return {
        maxHeadingDiff,
        omegaDiff: Math.abs(peakOmega[0] - peakOmega[1]),
        radiusDiff: Math.abs(radius0 - radius1),
        radius0,
        radius1,
      };
    };

    const leftTurn = measureTurn(4 * FRAMES, 7 * FRAMES);
    const rightTurn = measureTurn(10 * FRAMES, 13 * FRAMES);
    expect(Math.max(leftTurn.maxHeadingDiff, rightTurn.maxHeadingDiff), `couple ${serial} headings diverge during turns`).toBeGreaterThan(0.14);
    if (Math.max(leftTurn.omegaDiff, rightTurn.omegaDiff) >= 0.45) couplesWithDistinctTurnSpeed += 1;
    const bestRadDiff = Math.max(leftTurn.radiusDiff, rightTurn.radiusDiff);
    maxRadiusDiffOverall = Math.max(maxRadiusDiffOverall, bestRadDiff);
    if (bestRadDiff >= 0.22) couplesWithDistinctRadius += 1;
    // On BOTH turns combined, turning radii must differ cleanly.
    expect(bestRadDiff, `couple ${serial} distinct turning radii (L: ${leftTurn.radius0.toFixed(2)} vs ${leftTurn.radius1.toFixed(2)}, R: ${rightTurn.radius0.toFixed(2)} vs ${rightTurn.radius1.toFixed(2)})`).toBeGreaterThan(0.18);
  }

  expect(couplesWithDistinctTurnSpeed, 'every couple has clearly distinct turning speeds').toBe(20);
  expect(couplesWithDistinctRadius, 'almost every couple has >= 0.22 m turning radius difference').toBeGreaterThanOrEqual(18);
  expect(maxRadiusDiffOverall).toBeGreaterThan(0.35);
});

it('keeps every member of a party out of what stands beside its way: in file down a narrow way, round a counter\'s corner, standing by a wall', () => {
  // The simulation walks a party as one point, a body's half width and more clear of walls, ropes,
  // furniture and seats; its members are drawn round that point, and until 8 December wherever
  // their places round it fell: 0.3 m to either side walking and up to 0.7 m off standing, in the
  // seats and counters the point passed (owner report, 2026-12-08: "People are still walking
  // through chairs as if physics doesn't exist"). Here parties of two and of four walk east down a
  // way 0.6 m wide between two walls, on along one wall, north round the corner of a counter, and
  // stand by it: drawn twenty frames to a step, nobody is ever across a wall or a counter's side
  // from their party's point, nor nearer one than half a body or than the point itself is.
  for (const size of [2, 4]) {
    const level = new Obstacles();
    // Two walls 0.3 m to either side of the way east, the left one running on to short of the
    // turn; then a counter on the right of the way north, its side 0.3 m from it.
    level.add(8, 10.3, 19.4, 10.3);
    level.add(8, 9.7, 14, 9.7);
    for (const [ax, ay, bx, by] of [[20.3, 10.3, 20.3, 16], [20.3, 16, 23, 16], [23, 16, 23, 10.3], [23, 10.3, 20.3, 10.3]]) level.add(ax, ay, bx, by);
    const people = new People(8, [], () => 0), layer = new PeopleLayer(16, models);
    people.obstacles = [level, level, level];
    const party = people.add(ROLE.passenger, FLOOR.landside, 9, 10, 1.4, 0, 0, size);
    type Step = { act: number; move: [number, number]; facing: number };
    const steps: Step[] = [
      ...Array(4).fill({ act: ACT.idle, move: [0, 0], facing: 0 }),
      // East between the walls and along the one, to where the way turns: 11 m at 0.5 m a step.
      ...Array(22).fill({ act: ACT.walk, move: [0.5, 0], facing: 0 }),
      // North past the counter's corner and along its side.
      ...Array(8).fill({ act: ACT.walk, move: [0, 0.5], facing: Math.PI / 2 }),
      // Standing by the counter, facing along it and then facing it.
      ...Array(6).fill({ act: ACT.idle, move: [0, 0], facing: Math.PI / 2 }),
      ...Array(6).fill({ act: ACT.idle, move: [0, 0], facing: 0 }),
    ];
    let [frames, closest, apartInFile] = [0, Infinity, Infinity];
    const faults: string[] = [];
    steps.forEach((step, k) => {
      people.px[party] = people.x[party];
      people.py[party] = people.y[party];
      people.x[party] += step.move[0];
      people.y[party] += step.move[1];
      people.act[party] = step.act;
      people.facing[party] = step.facing;
      for (let f = 0; f < FRAMES; f += 1) {
        const alpha = f / FRAMES;
        layer.update(people, alpha, 50, 12, 12, (k + alpha) * CONFIG.dt);
        const now = [...drawn(layer).values()];
        expect(now).toHaveLength(size);
        const [x, y] = [people.px[party] + (people.x[party] - people.px[party]) * alpha, people.py[party] + (people.y[party] - people.py[party]) * alpha];
        const need = Math.min(0.2, level.clearance(x, y, 0.2));
        frames += 1;
        for (const at of now) {
          const clear = level.clearance(at.x, at.y, 1);
          closest = Math.min(closest, clear);
          if (level.crosses(x, y, at.x, at.y)) faults.push(`step ${k}, frame ${f}: a member at ${at.x.toFixed(2)}, ${at.y.toFixed(2)} across something from the party's point at ${x.toFixed(2)}, ${y.toFixed(2)}`);
          else if (clear < need - 0.01) faults.push(`step ${k}, frame ${f}: a member at ${at.x.toFixed(2)}, ${at.y.toFixed(2)}, ${clear.toFixed(2)} m from something, the party's point ${need.toFixed(2)} m`);
        }
        // Well down the narrow way, a pair goes one behind the other, not one inside the other.
        if (size === 2 && k >= 10 && k < 14) apartInFile = Math.min(apartInFile, Math.hypot(now[0].x - now[1].x, now[0].y - now[1].y));
      }
    });
    expect(faults.slice(0, 5), `a party of ${size}`).toEqual([]);
    expect(frames).toBe(steps.length * FRAMES);
    // They did pass close by: the test is of members kept clear, not of a way with nothing near it.
    expect(closest).toBeLessThan(0.31);
    if (size === 2) expect(apartInFile).toBeGreaterThan(0.4);
  }
});
