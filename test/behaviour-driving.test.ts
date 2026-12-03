// The rules of driving in the library of behaviour (src/sim/behaviour/driving/), each on a made-up
// scene of its own with made-up numbers, nothing of the airport: following whoever is ahead, the
// room a change of lane wants, dropping back, taking turns where lanes run together, and lights
// that go by who is waiting. What the airport's roads make of them is held by the tests of the
// roads (test/stop-lines.test.ts, test/lane-choice.test.ts, test/merging.test.ts and others).
// Bound: one driver, or two, a step at a time; a junction's lights with made-up callers.

import { describe, expect, it } from 'vitest';
import { type Following, follow, freeRun, stopWithin, stoppingDistance } from '../src/sim/behaviour/driving/following.ts';
import { type DropBack, type LaneRoom, type Merging, arriveIn, easeBehind, gapAhead, gapBehind, turnAfter } from '../src/sim/behaviour/driving/lanes.ts';
import { AMBER, GREEN, RED, type SignalTiming, amberFor, comingToLine, crosses, lightsFor, shareTurns, showing, stepLights } from '../src/sim/behaviour/driving/signals.ts';

const DRIVER: Following = { minGap: 2, headway: 1.5, accel: 1.5, brake: 2, hardest: 8, reaction: 0.6 };
const DT = 0.5;
const deg = (d: number): number => (d * Math.PI) / 180;

/** A driver following another that goes as `lead` says, a step at a time: the least gap, the hardest braking, and how it ends. */
function file(seconds: number, start: { gap: number; v: number }, lead: (t: number) => number, desired: number) {
  let [gap, v] = [start.gap, start.v];
  let leadV = lead(0);
  let least = gap;
  let hardest = 0;
  for (let t = 0; t < seconds; t += DT) {
    const a = follow(DRIVER, v, desired, gap, leadV);
    hardest = Math.min(hardest, a);
    const was = v;
    v = Math.max(0, v + a * DT);
    const nextLead = lead(t + DT);
    gap += ((leadV + nextLead) / 2 - (was + v) / 2) * DT;
    leadV = nextLead;
    least = Math.min(least, gap);
  }
  return { gap, v, least, hardest };
}

describe('following', () => {
  it('speeds up to the speed it wants on an empty road, and no faster', () => {
    let v = 0;
    let fastest = 0;
    for (let t = 0; t < 120; t += DT) {
      v += follow(DRIVER, v, 20, Infinity, 0) * DT;
      fastest = Math.max(fastest, v);
    }
    expect(fastest).toBeLessThanOrEqual(20);
    expect(v).toBeGreaterThan(19.5);
  });

  it('comes to rest behind someone standing, its standing gap short of them', () => {
    const run = file(60, { gap: 120, v: 15 }, () => 0, 15);
    expect(run.v).toBeLessThan(0.05);
    expect(run.least).toBeGreaterThan(0);
    expect(run.gap).toBeGreaterThan(DRIVER.minGap - 0.3);
    expect(run.gap).toBeLessThan(DRIVER.minGap + 0.5);
  });

  it('keeps its gap and its time behind someone going steadily, and never brakes harder than the hardest', () => {
    const run = file(300, { gap: 10, v: 12 }, () => 12, 40);
    expect(run.v).toBeCloseTo(12, 1);
    // Where the model's speeding up and holding back balance: the standing gap and the headway at that speed, stretched a little by the speed it would like.
    expect(run.gap).toBeCloseTo((DRIVER.minGap + 12 * DRIVER.headway) / Math.sqrt(1 - (12 / 40) ** 4), 0);
    const cut = file(20, { gap: 3, v: 20 }, () => 0, 20);
    expect(cut.hardest).toBe(-DRIVER.hardest);
  });

  it('brakes for a lower limit no harder than it likes to, and harder for someone in the way', () => {
    expect(follow(DRIVER, 30, 15, Infinity, 0)).toBeCloseTo(-DRIVER.brake, 9);
    expect(follow(DRIVER, 30, 15, 40, 0)).toBeLessThan(-DRIVER.brake);
  });

  it('reckons how long a free run takes, speeding up as it does', () => {
    const out = { t: 0, v: 0 };
    freeRun(DRIVER, 12, 0, 20, out);
    expect(out.t).toBeCloseTo(4, 9);
    expect(out.v).toBeCloseTo(6, 9);
    freeRun(DRIVER, 100, 20, 20, out);
    expect(out.t).toBeCloseTo(5, 9);
    // Past where it reaches the speed it wants it goes on at that speed.
    freeRun(DRIVER, 200, 10, 20, out);
    expect(out.t).toBeCloseTo(10 / 1.5 + (200 - 100) / 20, 9);
  });

  it('knows how far it goes before it stands, and stops within the room it keeps to', () => {
    expect(stoppingDistance(DRIVER, 10)).toBeCloseTo(10 * 0.6 + 100 / 4, 9);
    // From 10 m/s it could stop within 34 m braking at 1.5 m/s²; it goes on at its speed until it must.
    for (const room of [40, 80, 150]) {
      let [v, travelled, atSpeed, slowest] = [10, 0, 0, 0];
      for (let t = 0; t < 120; t += DT) {
        const a = Math.min(follow(DRIVER, v, 10, Infinity, 0), stopWithin(DRIVER, 1.5, v, room - travelled, DT));
        if (v > 5) atSpeed = Math.min(atSpeed, a);
        slowest = Math.min(slowest, a);
        const was = v;
        v = Math.max(0, v + a * DT);
        travelled += ((was + v) / 2) * DT;
      }
      // In steps of half a second it runs on by up to a metre, which the road leaves room for
      // (`CONFIG.driving.moveOver.short`), and it brakes harder at a crawl in the last of it.
      expect(v).toBe(0);
      expect(travelled).toBeGreaterThan(room - 1);
      expect(travelled).toBeLessThanOrEqual(room + 1);
      expect(atSpeed).toBeLessThan(-1.5 * 0.9);
      expect(atSpeed).toBeGreaterThanOrEqual(-1.5 * 1.25);
      expect(slowest).toBeGreaterThanOrEqual(-1.5 * 2);
    }
    // Too near to stop braking so, it brakes as hard as it can.
    expect(stopWithin(DRIVER, 1.5, 14, 5, DT)).toBe(-DRIVER.hardest);
  });
});

const ROOM: LaneRoom = { ahead: 1.5, behind: 2, behindOwn: 0.3, squeeze: 0.5 };

describe('changing lane', () => {
  it('wants room to slow to whoever is ahead without braking harder than it can, less the keener it is', () => {
    expect(gapAhead(DRIVER, ROOM, 0, 0)).toBe(DRIVER.minGap);
    expect(gapAhead(DRIVER, ROOM, 0, 5)).toBeCloseTo(DRIVER.minGap + 5 * ROOM.ahead, 9);
    // One that has to move now wants no more than half its standing gap and the room to slow as hard as it can.
    expect(gapAhead(DRIVER, ROOM, 1, 5)).toBeCloseTo(DRIVER.minGap / 2 + 5 * DRIVER.reaction + 25 / (2 * DRIVER.hardest), 9);
    let last = Infinity;
    for (const keen of [0, 0.25, 0.5, 0.75, 1]) {
      const gap = gapAhead(DRIVER, ROOM, keen, 5);
      expect(gap).toBeLessThan(last);
      expect(gap).toBeGreaterThanOrEqual(5 * DRIVER.reaction + 25 / (2 * DRIVER.hardest));
      last = gap;
    }
  });

  it('leaves room behind for whoever is there, more the faster they come', () => {
    expect(gapBehind(DRIVER, ROOM, 0, 0, 10)).toBeCloseTo(DRIVER.minGap + 10 * ROOM.behindOwn, 9);
    expect(gapBehind(DRIVER, ROOM, 0, 4, 10)).toBeCloseTo(DRIVER.minGap + 4 * ROOM.behind + 10 * ROOM.behindOwn, 9);
    expect(gapBehind(DRIVER, ROOM, 1, 4, 10)).toBeCloseTo(DRIVER.minGap / 2 + 4 * DRIVER.reaction + 16 / (2 * DRIVER.hardest), 9);
  });
});

const BACK: DropBack = { drop: 2, crawl: 0.4, ease: 1.5 };

describe('dropping back', () => {
  it('eases to a little slower than whoever is beside, gently, and no slower than a crawl', () => {
    let [v, slowest] = [20, 20];
    for (let t = 0; t < 30; t += DT) {
      const a = Math.min(DRIVER.accel, easeBehind(BACK, v, 15, 20));
      expect(a).toBeGreaterThanOrEqual(-BACK.ease);
      v += a * DT;
      slowest = Math.min(slowest, v);
    }
    // To 2 m/s slower than them, and no slower: from there it is free to go as it would.
    expect(slowest).toBeCloseTo(13, 9);
    // Beside someone slow, no slower than 0.4 of the road's limit of 20.
    expect(easeBehind(BACK, 9, 5, 20)).toBeCloseTo(-1, 9);
    expect(easeBehind(BACK, 8, 5, 20)).toBe(Infinity);
  });
});

const MERGE: Merging = { headway: 1.2, brake: 3 };

describe('taking turns where lanes run together', () => {
  it('goes after whoever goes first by the headway, their length and a gap, and the time to slow to them', () => {
    expect(turnAfter(DRIVER, MERGE, 10, 10, 4, 10)).toBeCloseTo(10 + 1.2 + 0.6, 9);
    expect(turnAfter(DRIVER, MERGE, 10, 10, 4, 16)).toBeCloseTo(10 + 1.2 + 0.6 + 36 / (2 * 3 * 16), 9);
    // A standing one takes its length and a gap at a crawl.
    expect(turnAfter(DRIVER, MERGE, 10, 0, 4, 0)).toBeCloseTo(10 + 1.2 + 6, 9);
  });

  it('is there when it means to be by changing speed steadily, or else stops there, braking no harder than it may', () => {
    /** Where a driver doing `v` that keeps to `a` is after `t` seconds, or where it stands. */
    const reach = (a: number, t: number, v: number): number => (v + a * t >= 0 ? v * t + (a * t * t) / 2 : (v * v) / (2 * -a));
    for (const [d, t, v] of [[100, 10, 8], [100, 8, 15], [60, 10, 12]]) expect(reach(arriveIn(MERGE, d, t, v), t, v)).toBeCloseTo(d, 9);
    // Steadily it would have to turn back: it stops there instead.
    expect(arriveIn(MERGE, 40, 10, 12)).toBeCloseTo(-144 / 80, 9);
    expect(reach(arriveIn(MERGE, 40, 10, 12), 10, 12)).toBeCloseTo(40, 9);
    // Too near to stop there braking so: no harder than it may.
    expect(arriveIn(MERGE, 10, 10, 15)).toBe(-MERGE.brake);
  });
});

const TIMING: SignalTiming = { amber: 3, clear: 1, least: 6, most: 30, idle: 4 };

describe('lights that go by who is waiting', () => {
  it('has roads that cross take turns, and the two ways along a road share one', () => {
    expect(crosses(deg(0), deg(90), deg(30))).toBe(true);
    expect(crosses(deg(0), deg(180), deg(30))).toBe(false);
    expect(crosses(deg(0), deg(25), deg(30))).toBe(false);
    expect(crosses(deg(0), deg(155), deg(30))).toBe(false);
    expect(crosses(deg(350), deg(40), deg(30))).toBe(true);
    // A crossroads, the widest road first; a tee; a road crossed by two at a slant.
    expect(shareTurns([0, 180, 90, 270].map(deg), deg(30))).toEqual([[0, 1], [2, 3]]);
    expect(shareTurns([0, 180, 270].map(deg), deg(30))).toEqual([[0, 1], [2]]);
    expect(shareTurns([0, 180, 60, 120].map(deg), deg(30))).toEqual([[0, 1], [2], [3]]);
    // Into a turn only if it crosses none of it: here it does not cross the first, but the second.
    expect(shareTurns([0, 25, 335].map(deg), deg(30))).toEqual([[0, 1], [2]]);
  });

  it('counts as coming to a line whoever is near it, or near it at their speed', () => {
    const near = { zone: 20, gap: 2.5 };
    expect(comingToLine(near, 20, 0)).toBe(true);
    expect(comingToLine(near, 21, 0)).toBe(false);
    expect(comingToLine(near, 45, 10)).toBe(true);
    expect(comingToLine(near, 46, 10)).toBe(false);
  });

  it('gives an amber long enough to reach the line from where a driver can no longer stop', () => {
    expect(amberFor(DRIVER, 3, 8, DT)).toBe(3);
    // On a slow road a driver could reach the line from where it cannot stop sooner than that: the amber is still the least.
    expect(amberFor(DRIVER, 3, 4, DT)).toBe(3);
    expect(amberFor(DRIVER, 3, 20, DT)).toBe(Math.ceil((0.6 + 20 / 4) / DT) * DT);
    for (const speed of [8, 12, 16, 20, 30]) {
      // From the stopping distance at that speed to the line, at that speed.
      expect(amberFor(DRIVER, 3, speed, DT) * speed).toBeGreaterThanOrEqual(stoppingDistance(DRIVER, speed) - 1e-9);
    }
  });

  /**
   * A junction of two turns, line 1 in the first and line 2 in the second, their ambers 4 s and
   * 5 s, run with who is at each line or coming to it, second by second: what each turn's lights
   * show at every step, and from when the second turn's green and its amber first show.
   */
  function run(seconds: number, waiting: (t: number) => number[], timing = TIMING) {
    const j = lightsFor([[1], [2]], [4, 5]);
    const shows: string[] = [];
    for (let t = 0; t <= seconds; t += DT) {
      const here = waiting(t);
      stepLights(j, t, (line) => here.includes(line), timing);
      shows.push(`${showing(j, 0)}${showing(j, 1)}`);
    }
    return { j, shows, green: shows.indexOf(`${RED}${GREEN}`) * DT, amber: shows.indexOf(`${RED}${AMBER}`) * DT };
  }

  it('rests at green for the first turn with nobody about', () => {
    const { shows } = run(60, () => []);
    expect(new Set(shows)).toEqual(new Set([`${GREEN}${RED}`]));
  });

  it('changes for someone at another line at once when the green is old, through amber and a red for all', () => {
    const { shows } = run(20, (t) => (t >= 10 ? [2] : []));
    const at = (t: number): string => shows[Math.round(t / DT)];
    expect(at(9.5)).toBe(`${GREEN}${RED}`);
    expect(at(10)).toBe(`${AMBER}${RED}`);
    // The first turn's own amber, 4 s, and then a second of red for all.
    expect(at(13.5)).toBe(`${AMBER}${RED}`);
    expect(at(14)).toBe(`${RED}${RED}`);
    expect(at(14.5)).toBe(`${RED}${RED}`);
    expect(at(15)).toBe(`${RED}${GREEN}`);
  });

  it('holds a green for those still coming to it, but no longer than the most', () => {
    // Someone always coming to the first turn, and someone waiting at the second from 10 s.
    const { shows } = run(80, (t) => (t >= 10 ? [1, 2] : [1]));
    const amberAt = shows.findIndex((s) => s === `${AMBER}${RED}`) * DT;
    expect(amberAt).toBe(10 + TIMING.most);
  });

  it('passes the green round the turns, over those nobody wants', () => {
    const j = lightsFor([[1], [2], [3]], [3, 3, 3]);
    const order: number[] = [];
    // Someone always waiting at the first and third turns' lines; nobody ever at the second's.
    for (let t = 0; t <= 200; t += DT) {
      stepLights(j, t, (line) => line !== 2, TIMING);
      if (j.shows === GREEN && order.at(-1) !== j.at) order.push(j.at);
    }
    expect(order.slice(0, 5)).toEqual([0, 2, 0, 2, 0]);
  });

  it('holds no green shorter than the least, and goes back to the first turn once nobody has come for a while', () => {
    // The second turn's green comes at 15 s for someone who has gone by then, and nobody else comes anywhere.
    const brief = (t: number): number[] => (t >= 10 && t < 12 ? [2] : []);
    const least = run(40, brief);
    expect(least.green).toBe(15);
    expect(least.amber).toBe(15 + TIMING.least);
    expect(least.shows.at(-1)).toBe(`${GREEN}${RED}`);
    const idle = run(40, brief, { ...TIMING, idle: 10 });
    expect(idle.amber).toBe(15 + 10);
    // Someone coming to it until 40 s keeps it until a while after.
    const kept = run(60, (t) => (t >= 10 && t < 40 ? [2] : []));
    expect(kept.amber).toBe(39.5 + TIMING.idle);
  });
});
