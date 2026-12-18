import { describe, expect, it } from 'vitest';
import { CHILD, PeopleLayer, TRAVELLERS } from '../src/render/dynamic/people-layer.ts';
import { CHECKED_STYLES } from '../src/render/models/luggage.ts';
import { Obstacles } from '../src/sim/behaviour/walking/obstacles.ts';
import { CONFIG } from '../src/sim/config.ts';
import { SEAT_DEPTH, SEAT_PITCH, SEAT_WAY_IN, type Fittings } from '../src/sim/terminal/fittings.ts';
import { carryOnKey } from '../src/sim/terminal/inspect.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { People, ROLE, STEP } from '../src/sim/terminal/people.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const models = loadModelsFromDisk([...TRAVELLERS.map(([id]) => id), CHILD, ...CHECKED_STYLES]);

interface RunOpts {
  size?: number;
  speed?: number;
  side?: number;
  target?: number;
  distant?: boolean;
  override?: number;
}

interface PhaseStats {
  maxPerson: number;
  maxBag: number;
  maxVertical: number;
  minSep: number;
}

function runSequence(opts: RunOpts = {}): { sit: PhaseStats; rise: PhaseStats; pauseDelta: number } {
  const { size = 4, speed = 1.33, side = 1, target = 0, distant = false, override = 0 } = opts;
  const serial = 160;
  const layer = new PeopleLayer(16, models);
  const people = new People(8, [], () => 0);
  const floor = FLOOR.airside;
  const seats = new Float32Array([0, 1, 2, 3].flatMap((i) => [(i - 1.5) * SEAT_PITCH, 0, -Math.PI / 2]));
  const entries = new Float32Array([0, 1, 2, 3].flatMap((i) => [seats[3 * i], -SEAT_WAY_IN.gate]));
  layer.fittings = {
    seats,
    entries,
    carousels: [],
    groups: [{ kind: 'gate', first: 0, count: 4, floor, place: 0 }],
    customsExits: [],
  } as unknown as Fittings;
  people.setSeats(seats, entries);

  const obstacle = new Obstacles();
  const bx = 2 * SEAT_PITCH;
  const by = SEAT_DEPTH / 2;
  obstacle.add(-bx, -by, bx, -by);
  obstacle.add(-bx, by, bx, by);
  obstacle.add(-bx, -by, -bx, by);
  obstacle.add(bx, -by, bx, by);
  people.obstacles = [obstacle, obstacle, obstacle];

  const [fx, fy] = side === 0 ? [seats[0], -4] : [4 * side, -0.88];
  const id = people.add(ROLE.passenger, floor, fx, fy, speed, 0, 0x6464, size, serial);
  people.cabinLuggage[id] = Math.min(2, size);
  const goal = people.addPoint(target ? target * 7 : seats[0], -6);
  people.setScript(id, [STEP.sit, 0, STEP.wait, 5, STEP.point, goal]);

  const dt = CONFIG.dt;
  const substeps = 30; // 60 fps when CONFIG.dt = 0.5 s
  let onset = -1;
  let release = -1;
  let cut = 0;
  let prev: { person: [number, number, number][]; bag: [number, number, number][] } | null = null;
  let pauseDelta = 0;
  const steps: PhaseStats[] = [];

  for (let k = 0; k < 42; k += 1) {
    if (override && people.pose[id] && ++cut === override) {
      people.setScript(id, [STEP.point, goal]);
    }
    const now = (k + 1) * dt;
    people.step(now, dt, 0, 1);
    if (people.pose[id]) {
      if (onset < 0) onset = k;
    } else if (onset >= 0 && release < 0) {
      release = k;
    }

    let maxPerson = 0;
    let maxBag = 0;
    let maxVertical = 0;
    let minSep = 4;

    for (let j = 0; j < substeps; j += 1) {
      const alpha = j / substeps;
      const t = (k + alpha) * dt;
      layer.update(people, alpha, distant ? 650 : 12, people.x[id], people.y[id], t);
      const sample = () => {
        const person: [number, number, number][] = [];
        const bag: [number, number, number][] = [];
        for (let m = 0; m < size; m += 1) {
          const p = layer.positionOfPerson(serial, m, 1);
          expect(p, `missing member ${m} at step ${k}.${j}`).toBeTruthy();
          person.push([p!.x, p!.y, p!.h]);
          if (m < Math.min(size, 2)) {
            const b = layer.positionOfBag(carryOnKey(serial, m));
            expect(b, `missing carry-on ${m} at step ${k}.${j}`).toBeTruthy();
            bag.push([b!.x, b!.y, b!.h]);
          }
        }
        return { person, bag };
      };
      const cur = sample();
      // Mid-sit and mid-rise pause invariance check.
      if ((k === onset || k === release) && j === 10) {
        layer.update(people, alpha, distant ? 650 : 12, people.x[id], people.y[id], t);
        const again = sample();
        for (let m = 0; m < cur.person.length; m += 1) {
          pauseDelta = Math.max(pauseDelta, Math.hypot(cur.person[m][0] - again.person[m][0], cur.person[m][1] - again.person[m][1], cur.person[m][2] - again.person[m][2]));
        }
        for (let m = 0; m < cur.bag.length; m += 1) {
          pauseDelta = Math.max(pauseDelta, Math.hypot(cur.bag[m][0] - again.bag[m][0], cur.bag[m][1] - again.bag[m][1], cur.bag[m][2] - again.bag[m][2]));
        }
      }
      if (prev) {
        for (let m = 0; m < cur.person.length; m += 1) {
          const a = prev.person[m];
          const b = cur.person[m];
          maxPerson = Math.max(maxPerson, Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]));
          maxVertical = Math.max(maxVertical, Math.abs(b[2] - a[2]));
          for (let i = 0; i < m; i += 1) {
            minSep = Math.min(minSep, Math.hypot(b[0] - cur.person[i][0], b[1] - cur.person[i][1]));
          }
        }
        for (let m = 0; m < cur.bag.length; m += 1) {
          const a = prev.bag[m];
          const b = cur.bag[m];
          maxBag = Math.max(maxBag, Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]));
        }
      }
      prev = cur;
    }
    steps.push({ maxPerson, maxBag, maxVertical, minSep });
  }

  expect(onset).toBeGreaterThan(0);
  expect(release).toBeGreaterThan(onset);
  const aggregate = (slice: PhaseStats[]): PhaseStats => ({
    maxPerson: Math.max(...slice.map((s) => s.maxPerson)),
    maxBag: Math.max(...slice.map((s) => s.maxBag)),
    maxVertical: Math.max(...slice.map((s) => s.maxVertical)),
    minSep: Math.min(...slice.map((s) => s.minSep)),
  });
  return {
    sit: aggregate(steps.slice(Math.max(0, onset - 2), Math.min(release, onset + 6))),
    rise: aggregate(steps.slice(release, release + 7)),
    pauseDelta,
  };
}

describe('gate seat sit-down and stand-up transitions', () => {
  it('smoothly approaches, sits, parks carry-ons, rises, and rejoins without snapping or crowding', () => {
    for (const opts of [
      {},
      { size: 1 },
      { size: 2 },
      { side: -1 },
      { side: 0 },
      { speed: 0.98 },
      { speed: 1.15 },
      { speed: 1.2 },
      { target: -1 },
      { target: 1 },
    ]) {
      const { sit, rise, pauseDelta } = runSequence(opts);
      expect(pauseDelta, JSON.stringify(opts)).toBe(0);
      expect(sit.maxPerson, JSON.stringify(opts)).toBeLessThan(0.06);
      expect(sit.maxBag, JSON.stringify(opts)).toBeLessThan(0.055);
      expect(sit.maxVertical, JSON.stringify(opts)).toBeLessThan(0.025);
      expect(rise.maxPerson, JSON.stringify(opts)).toBeLessThan(0.05);
      expect(rise.maxBag, JSON.stringify(opts)).toBeLessThan(0.22);
      expect(rise.maxVertical, JSON.stringify(opts)).toBeLessThan(0.025);
      if ((opts.size ?? 4) > 1) {
        expect(sit.minSep, JSON.stringify(opts)).toBeGreaterThan(0.38);
        expect(rise.minSep, JSON.stringify(opts)).toBeGreaterThan(0.5);
      }
    }
  });

  it('handles mid-sit script aborts and distant LOD without teleporting people or bags', () => {
    for (const override of [1, 2, 3]) {
      const { rise, pauseDelta } = runSequence({ override });
      expect(pauseDelta).toBe(0);
      expect(rise.maxPerson, `override=${override}`).toBeLessThan(0.09);
      expect(rise.maxVertical, `override=${override}`).toBeLessThan(0.025);
      expect(rise.minSep, `override=${override}`).toBeGreaterThan(0.38);
    }
    const distant = runSequence({ distant: true });
    expect(distant.pauseDelta).toBe(0);
    expect(distant.sit.maxPerson).toBeLessThan(0.05);
    expect(distant.sit.maxBag).toBeLessThan(0.055);
    expect(distant.rise.maxPerson).toBeLessThan(0.05);
    expect(distant.rise.maxBag).toBeLessThan(0.07);
    expect(distant.rise.minSep).toBeGreaterThan(0.5);
  });
});
