import { Matrix4 } from 'three';
import { describe, expect, it } from 'vitest';
import { entityWorldPosition, type PickSources } from '../src/app/inspect.ts';
import { AircraftLayer } from '../src/render/dynamic/aircraft-layer.ts';
import type { Sim } from '../src/sim/sim.ts';
import { aircraftMotion, wheelAngle } from '../src/render/dynamic/aircraft-motion.ts';
import { gears, mainAxle } from '../src/shared/aircraft-gear.ts';
import { angleDiff } from '../src/shared/geo.ts';
import { TaxiNet } from '../src/sim/airfield/net.ts';
import { buildPath, fuselageAt, newFuselage, speedFor } from '../src/sim/airfield/path.ts';
import { TILE } from '../src/sim/airfield/tiles.ts';
import { pushPlansFor } from '../src/sim/airside/aircraft.ts';
import { Airside } from '../src/sim/airside/airside.ts';
import { usableStands } from '../src/sim/airside/stands.ts';
import { SOUTHEAST_PLAN, WEST_PLAN } from '../src/sim/airside/tower.ts';
import { CONFIG } from '../src/sim/config.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';
import { Rng } from '../src/sim/rng.ts';
import { buildSchedule } from '../src/sim/schedule.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

const field = loadLayoutFromDisk().airfield;
const net = new TaxiNet(field);
const dt = CONFIG.dt;
const front = CONFIG.taxi.bodyMargin / 3;

describe.each(Object.values(AIRCRAFT))('$id taxi geometry', (type) => {
  const length = type.length, axle = mainAxle(type);
  const build = (reversing: boolean) => buildPath(net, [
    { pts: reversing ? [32, 160, 0, 0, -200, 0] : [-200, 0, 0, 0, 32, 160], speed: reversing ? 2 : 15 },
  ], { length, front, reversing, axle }, length + 2 * front);

  it('keeps an axle tangent to a tight corner in both directions and includes the moving body in the reservation', () => {
    const out = build(false), back = build(true);
    const a = newFuselage(), b = newFuselage(), mid = newFuselage();
    let drift = 0, position = 0, heading = 0, rate = 0, acceleration = 0;
    let uncovered = 0;
    for (let s = 185; s < 285; s += .5) {
      fuselageAt(out, s, mid);
      fuselageAt(back, out.total + length + 2 * front - s, b);
      position = Math.max(position, Math.hypot(b.x - mid.x, b.y - mid.y));
      heading = Math.max(heading, Math.abs(angleDiff(b.heading, mid.heading)));
      const h = .01;
      fuselageAt(out, s - h, a);
      fuselageAt(out, s + h, b);
      const u = Math.cos(mid.heading), v = Math.sin(mid.heading);
      const dx = b.x - a.x + axle * (Math.cos(b.heading) - Math.cos(a.heading));
      const dy = b.y - a.y + axle * (Math.sin(b.heading) - Math.sin(a.heading));
      drift = Math.max(drift, Math.abs(u * dy - v * dx) / (2 * h));
      const speed = speedFor(out, s, out.total, CONFIG.taxi.decel);
      const yaw = Math.abs(angleDiff(b.heading, a.heading)) * speed / (2 * h);
      rate = Math.max(rate, yaw);
      acceleration = Math.max(acceleration, Math.hypot(dx, dy) * speed * yaw / (2 * h));
      // Sample the actual centreline, not just the sweep's sample stations.
      for (let x = -length/2; x <= length/2; x += 2) {
        const px = mid.x + x*u, py = mid.y + x*v;
        const grid = net.grid;
        const cell = Math.floor((py-grid.y0)/TILE) * grid.cols + Math.floor((px-grid.x0)/TILE);
        const i = out.index.get(cell);
        if (i === undefined || out.from[i] > s || out.to[i] < s) uncovered++;
      }
    }
    expect(drift).toBeLessThan(.00001);
    expect(position).toBeLessThan(.00001);
    expect(heading).toBeLessThan(.00001);
    expect(rate).toBeGreaterThan(.12);
    expect(rate).toBeLessThan(.23);
    expect(acceleration).toBeLessThan(1.5);
    expect(uncovered).toBe(0);
  });
});

it('brakes to the stop on the half-second clock without doubling the last deceleration', () => {
  const path = buildPath(net, [{ pts: [-220, 0, 150, 0], speed: 15 }], { length: 40, front, reversing: false }, 50);
  const brake = CONFIG.taxi.decel;
  let s = path.total - 63, speed = speedFor(path, s, path.total, brake);
  for (let i = 0; i < 60 && speed > 0; ++i) {
    s = Math.min(path.total, s + speed * dt);
    const next = speedFor(path, s, path.total, brake);
    expect(speed - next).toBeLessThanOrEqual(brake * dt + 1e-8);
    speed = next;
  }
  expect(s).toBe(path.total);
  expect(speed).toBe(0);
});

it('rolls on the simulation clock across an arrival, tow, path reversal and departure, independently of draw order', () => {
  const usable = usableStands(net, [...WEST_PLAN.arrivals, ...SOUTHEAST_PLAN.arrivals],
    [...WEST_PLAN.departures, ...WEST_PLAN.longDepartures, ...SOUTHEAST_PLAN.departures]);
  const stands = field.stands.filter(s => usable.span.has(s.id)).map(s => ({ ...s, span: usable.span.get(s.id)! }));
  const rng = new Rng(3);
  const schedule = buildSchedule(rng.fork('schedule'), stands,
    { visits: CONFIG.visitsPerDay, conflicts: usable.conflicts, parkingSpan: usable.parkingSpan });
  const visit = schedule.filter(r => r.type === 'BCS3' && r.arr > 12 * 3600)
    .sort((a,b) => (a.dep-a.arr) - (b.dep-b.arr))[0];
  const layer = new AircraftLayer();
  const display = new Matrix4();
  const replay = () => {
    let checked = 0;
    const scene = new Airside(net, usable, [visit], new Rng(3).fork('airside'), visit.arr - 600);
    const phases = new Set<string>();
    const history: number[] = [];
    let seam = 0, backwards = 0, forward = 0, differential = 0, steer = 0;
    let previous: ReturnType<typeof aircraftMotion> | undefined;
    for (let k = 0; k < 5 * 3600 / dt && !scene.totals.departed; ++k) {
      scene.step(dt);
      const a = scene.aircraft[0];
      if (!a) continue;
      const g = gears[a.type.id], nose = a.type.length / 2 - g.nose;
      const sample = (alpha: number) => aircraftMotion(a, alpha, scene.now - (1 - alpha)*dt, nose);
      const first = sample(0), last = sample(1);
      if (previous) seam = Math.max(seam, Math.abs(previous.travel - first.travel),
        Math.abs(previous.noseTravel - first.noseTravel), Math.abs(previous.steer - first.steer));
      previous = last;
      if (!phases.has(a.phase)) history.push(last.travel, last.noseTravel, last.steer);
      phases.add(a.phase);
      if (a.phase !== 'taxiIn' && a.phase !== 'taxiOut' && a.phase !== 'pushback') continue;
      const d = last.travel - first.travel;
      if (a.phase === 'pushback') backwards += d;
      else forward += d;
      steer = Math.max(steer, Math.abs(last.steer));
      const spin = (z: number) => wheelAngle(last, .5, false, 0, z) - wheelAngle(first, .5, false, 0, z);
      differential = Math.max(differential, Math.abs(spin(g.track / 2) - spin(-g.track / 2)));
      if (k % 41 === 0) {
        const early = sample(.17);
        sample(.66);
        sample(.93);
        expect(sample(.17)).toEqual(early);
        if (Math.abs(angleDiff(a.heading, a.pheading)) < .002 || !a.mover.path) continue;
        const p = fuselageAt(a.mover.path, a.mover.s - .83 * dt * a.mover.v, newFuselage());
        const m = layer.pose(a, .17, display).elements;
        const target = entityWorldPosition({ airside: scene } as Sim, { kind: 'aircraft', id: a.id }, { share: .17 } as PickSources)!;
        expect(Math.hypot(m[12] - p.x, m[14] + p.y)).toBeLessThan(.00001);
        expect(Math.hypot(target.x - p.x, target.y - p.y)).toBeLessThan(.00001);
        const turn = angleDiff(p.heading, a.pheading);
        // Recover fractional roll independently from the axle positions.
        // Exact arc/chord ratio, projected along the mean rolling direction.
        const axle = mainAxle(a.type), mid = a.pheading + turn / 2;
        const dx = p.x - a.px + axle * (Math.cos(p.heading) - Math.cos(a.pheading));
        const dy = p.y - a.py + axle * (Math.sin(p.heading) - Math.sin(a.pheading));
        const roll = (dx * Math.cos(mid) + dy * Math.sin(mid)) * (turn ? turn / (2 * Math.sin(turn / 2)) : 1);
        expect(early.travel).toBeCloseTo(first.travel + roll, 8);
        expect(early.noseTravel).toBeCloseTo(first.noseTravel + Math.sign(roll) * Math.hypot(roll, (nose - axle) * turn), 8);
        expect(early.steer).toBeCloseTo(Math.atan((nose - axle) * p.turn / p.travel), 8);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(5);
    expect(seam).toBeLessThan(.00001);
    for (const phase of ['taxiIn', 'parked', 'pushback', 'starting', 'taxiOut', 'lineUp', 'takeoff', 'climb']) expect(phases.has(phase), phase).toBe(true);
    expect(backwards).toBeLessThan(-25);
    expect(forward).toBeGreaterThan(300);
    expect(steer).toBeGreaterThan(.45);
    expect(differential).toBeGreaterThan(.1);
    return history;
  };
  expect(replay()).toEqual(replay());
});

it('offers a steering-feasible tow at every usable type and stand, including E6 on an A380', () => {
  const usable = usableStands(net, [...WEST_PLAN.arrivals, ...SOUTHEAST_PLAN.arrivals],
    [...WEST_PLAN.departures, ...WEST_PLAN.longDepartures, ...SOUTHEAST_PLAN.departures]);
  const at = newFuselage();
  const exits = [...new Set([...WEST_PLAN.departures, ...WEST_PLAN.longDepartures, ...SOUTHEAST_PLAN.departures])].map(end => {
    const goals: number[] = [];
    for (const { node } of net.lineUpNodes(end)) for (const arc of net.arcsFrom(node)) {
      if (net.arcBlock(arc).kind === 'twy') goals.push(arc ^ 1);
    }
    const reaching = net.reaching(goals);
    for (const arc of goals) reaching[arc] = 0;
    return { end, reaching };
  });
  const failures: string[] = [];
  let tested = 0;
  for (const [stand, span] of usable.span) {
    for (const type of Object.values(AIRCRAFT)) {
      if (type.span > span + .5) continue;
      const base = type.length / 2 - gears[type.id].nose - mainAxle(type);
      const tow = type.id === 'B752' ? 65 : type.body === 'wide' || type.body === 'super' ? 60 : 75;
      const maximum = Math.tan(tow * Math.PI / 180);
      const plans = pushPlansFor(net, net.standNode.get(stand)!, type);
      for (const { end, reaching } of exits) if (!plans.some(plan => reaching[plan.push.forward])) {
        failures.push(type.id + ' cannot leave ' + stand + ' for ' + end);
      }
      for (const { path, pushEnd } of plans) {
        for (let s = path.origin; ; s = Math.min(s + 1, pushEnd)) {
          fuselageAt(path, s, at);
          if (!(Math.abs(base * at.turn / at.travel) <= maximum)) {
            failures.push(type.id + ' requires excessive tow angle at ' + stand);
            break;
          }
          if (s >= pushEnd) break;
        }
      }
      tested++;
    }
  }
  expect(tested).toBeGreaterThan(1100);
  expect(failures).toEqual([]);
});
