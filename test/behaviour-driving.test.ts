// The rules of driving in the library of behaviour (src/sim/behaviour/driving/), each on a made-up
// scene of its own with made-up numbers, nothing of the airport: following whoever is ahead, the
// room a change of lane wants, dropping back, taking turns where lanes run together, and lights
// that go by who is waiting. What the airport's roads make of them is held by the tests of the
// roads (test/stop-lines.test.ts, test/lane-choice.test.ts, test/merging.test.ts and others).
// Bound: one driver, or two, a step at a time; a junction's lights with made-up callers.

import { describe, expect, it } from 'vitest';
import { type Following, fallInSpeed, fallsInBehind, follow, freeRun, stopWithin, stoppingDistance } from '../src/sim/behaviour/driving/following.ts';
import { type DropBack, type LaneRoom, type Merging, arriveIn, easeBehind, gapAhead, gapBehind, outFromBehind, turnAfter } from '../src/sim/behaviour/driving/lanes.ts';
import { AMBER, GREEN, RED, type SignalTiming, amberFor, comingToLine, crosses, lightsFor, shareTurns, showing, stepLights, stopsForLight } from '../src/sim/behaviour/driving/signals.ts';

const DRIVER: Following = { minGap: 2, headway: 1.5, accel: 1.5, brake: 2, hardest: 8, reaction: 0.6, slowest: 1, coolness: 0.99 };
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
  it('keeps exactly the same free-road term on engines with different power functions', () => {
    // A last-bit difference here produces different traffic in the first hour.
    for (const v of [10, 12, 14.25, 17, 20.5, 22.75, 24]) {
      const r = v / 30;
      const square = r * r;
      expect(follow(DRIVER, v, 30, Infinity, 0)).toBe(DRIVER.accel * (1 - square * square));
    }
  });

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

  it('makes for its slowest when it wants less, and brakes as hard as it can on touching', () => {
    // The model divides by the speed wanted: wanting less than its slowest, or nothing, a driver makes for its slowest.
    for (const desired of [0, DRIVER.slowest / 2]) {
      expect(follow(DRIVER, DRIVER.slowest, desired, Infinity, 0)).toBe(0);
      expect(follow(DRIVER, DRIVER.slowest / 2, desired, Infinity, 0)).toBeGreaterThan(0);
    }
    const slow = { ...DRIVER, slowest: 0.3 };
    expect(follow(slow, 0.3, 0, Infinity, 0)).toBe(0);
    expect(follow(slow, 0.6, 0.3, Infinity, 0)).toBeLessThan(0);
    // A gap of a tenth of a metre or less is touching, at a stand too, with or without a leader's acceleration.
    expect(follow(DRIVER, 0, 10, 0.05, 0)).toBe(-DRIVER.hardest);
    expect(follow(DRIVER, 0, 10, 0, 0)).toBe(-DRIVER.hardest);
    expect(follow(DRIVER, 0, 10, 0.09, 0, DRIVER.accel)).toBe(-DRIVER.hardest);
    expect(follow(DRIVER, 0, 10, 0, 0, 0)).toBe(-DRIVER.hardest);
  });

  it('drops back calmly behind a close cut-in when the leader is steady, brakes hard when the leader brakes or stops, and never exceeds free-road acceleration', () => {
    // Behind a steady leader 13 m ahead closing at 2.6 m/s from 24.45 m/s: plain IDM slams on at
    // -hardest, while with the leader's acceleration known the ACC heuristic eases off near brake.
    expect(follow(DRIVER, 24.45, 29, 13, 21.85)).toBe(-DRIVER.hardest);
    const calm = follow(DRIVER, 24.45, 29, 13, 21.85, 0);
    expect(calm).toBeGreaterThan(-3);
    expect(calm).toBeLessThan(-DRIVER.brake);
    // Coolness 0 matches plain IDM exactly; infinite gap returns free-road acceleration without NaN.
    expect(follow({ ...DRIVER, coolness: 0 }, 24.45, 29, 13, 21.85, 0)).toBe(follow(DRIVER, 24.45, 29, 13, 21.85));
    expect(follow(DRIVER, 20, 29, Infinity, 20, 0)).toBe(follow(DRIVER, 20, 29, Infinity, 0));

    // When the leader is braking: both CAH branches (leader stops before speed-match vs still
    // moving) match the analytical formula, and a standing leader with negative or zero accel gives no NaN.
    const brakingStop = follow(DRIVER, 10, 20, 5, 10, -4);
    expect(brakingStop).toBeCloseTo(0.01 * (1.5 * (1 - 0.5 ** 4 - (17 / 5) ** 2)) + 0.99 * (-400 / 140 + 2 * Math.tanh((-15.93375 + 400 / 140) / 2)), 2);
    expect(brakingStop).toBeGreaterThan(-5.1);
    const brakingMove = follow(DRIVER, 24.45, 29, 13, 21.85, -0.5);
    expect(brakingMove).toBeLessThan(calm - 0.45);
    expect(follow(DRIVER, 24.45, 29, 13, 21.85, -4)).toBeLessThan(-5.5);
    expect(follow(DRIVER, 20, 29, 25, 0, 0)).toBe(-DRIVER.hardest);
    expect(follow(DRIVER, 20, 29, 25, 0, -4)).toBe(-DRIVER.hardest);
    expect(follow(DRIVER, 0, 20, 2, 0, 0)).toBeCloseTo(follow(DRIVER, 0, 20, 2, 0), 9);

    // An accelerating leader (including above accel, which is capped at accel) never produces NaN
    // at v_l^2 = 2 s a_l and never lets the follower exceed its empty-road acceleration, whether at
    // or above its desired speed.
    expect(follow(DRIVER, 0, 20, 12.5, 5, 1)).toBeCloseTo(follow(DRIVER, 0, 20, 12.5, 5), 1);
    expect(Number.isFinite(follow(DRIVER, 0, 20, 12.5, 5, 1))).toBe(true);
    expect(follow(DRIVER, 15, 15, 100, 15, 5)).toBeLessThanOrEqual(follow(DRIVER, 15, 15, Infinity, 0));
    expect(follow(DRIVER, 30, 15, 200, 30, 1.5)).toBeCloseTo(-DRIVER.brake, 9);
    expect(follow(DRIVER, 10, 20, 15, 15, 10)).toBe(follow(DRIVER, 10, 20, 15, 15, DRIVER.accel));

    // Over a stepped cut-in behind a steady leader, it keeps clear without hard braking.
    let [gap, v, least, hardest] = [13, 24.45, 13, 0];
    for (let t = 0; t < 20; t += DT) {
      const a = follow(DRIVER, v, 29, gap, 21.85, 0);
      hardest = Math.min(hardest, a);
      const was = v;
      v = Math.max(0, v + a * DT);
      gap += (21.85 - (was + v) / 2) * DT;
      least = Math.min(least, gap);
    }
    expect(least).toBeGreaterThan(10);
    expect(hardest).toBeGreaterThan(-3);
  });

  it('reckons how long a free run takes, speeding up at its most until it does the speed it wants: sooner than following does', () => {
    const out = { t: 0, v: 0 };
    freeRun(DRIVER, 12, 0, 20, out);
    expect(out.t).toBeCloseTo(4, 9);
    expect(out.v).toBeCloseTo(6, 9);
    freeRun(DRIVER, 100, 20, 20, out);
    expect(out.t).toBeCloseTo(5, 9);
    // Past where it reaches the speed it wants it goes on at that speed.
    freeRun(DRIVER, 200, 10, 20, out);
    expect(out.t).toBeCloseTo(10 / 1.5 + (200 - 100) / 20, 9);
    // Following eases off as it nears the speed it wants, so it takes longer over the same run.
    for (const d of [100, 200]) {
      let [v, s, t] = [0, 0, 0];
      while (s < d) {
        const was = v;
        v += follow(DRIVER, v, 20, Infinity, 0) * 0.01;
        s += ((was + v) / 2) * 0.01;
        t += 0.01;
      }
      freeRun(DRIVER, d, 0, 20, out);
      expect(t).toBeGreaterThan(out.t);
    }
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

  it('knows whether it can fall in behind one that comes in ahead of it braking no harder than it likes to, and does so all the way', () => {
    // At 10 m/s wanting 12, behind one standing: from 33.8 m it brakes at 2 m/s² at the most, and
    // never harder as it closes; from 30 m it would brake harder. Behind one doing 3 m/s, from 27.4 m.
    // Holding back for one, as a driver letting another in does, 0.4 m/s² easier, from 31.5 m.
    expect(fallsInBehind(DRIVER, 10, 12, 33, 0)).toBe(false);
    expect(fallsInBehind(DRIVER, 10, 12, 34, 0)).toBe(true);
    expect(fallsInBehind(DRIVER, 10, 12, 27, 3)).toBe(false);
    expect(fallsInBehind(DRIVER, 10, 12, 28, 3)).toBe(true);
    expect(fallsInBehind(DRIVER, 10, 12, 32, 0, 0.4)).toBe(true);
    expect(fallsInBehind(DRIVER, 10, 12, 31, 0, 0.4)).toBe(false);
    // With no gap at all, not even from a stand.
    expect(fallsInBehind(DRIVER, 0, 12, 0, 0)).toBe(false);
    for (const [gap, leadV] of [[34, 0], [28, 3]]) {
      const run = file(60, { gap, v: 10 }, () => leadV, 12);
      expect(run.hardest).toBeGreaterThanOrEqual(-DRIVER.brake);
      expect(run.least).toBeGreaterThan(DRIVER.minGap * 0.9);
    }
  });

  it('knows the fastest it can come in at behind one ahead and still fall in behind them braking no harder than it likes to', () => {
    // Wanting 12 m/s, behind one standing 34 m on, 10.04 m/s (from 33.8 m it can at 10, above); behind
    // one doing 3 m/s 28 m on, 10.1. To a hundredth: a hundredth faster, it would brake harder.
    for (const [gap, leadV, fastest] of [[34, 0, 10.04], [28, 3, 10.1]] as const) {
      const v = fallInSpeed(DRIVER, 12, gap, leadV, 20);
      expect(v).toBeCloseTo(fastest, 1);
      expect(fallsInBehind(DRIVER, v, 12, gap, leadV)).toBe(true);
      expect(fallsInBehind(DRIVER, v + 0.01, 12, gap, leadV)).toBe(false);
    }
    // No faster than it is going; and less than nothing where it cannot even from a stand.
    expect(fallInSpeed(DRIVER, 12, 1000, 0, 11)).toBe(11);
    expect(fallInSpeed(DRIVER, 12, 1, 0, 11)).toBeLessThan(0);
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

  it('moving out from behind one in the lane it leaves, does not run into it before it is out of its way, keeping room to react, and slows no more than that takes', () => {
    /** A driver moving out from `gap` metres short of touching one doing `leadV`, clear of it `steps` steps on, stepped as the traffic is: the least room it had to spare at the end of a step until then over what it would close in its reaction time, the hardest it braked, and the most its speeding up or braking changed from one step to the next. */
    const out = (gap: number, v: number, leadV: number, steps: number): { spare: number; hardest: number; changed: number } => {
      let [spare, hardest, changed, last] = [Infinity, Infinity, 0, NaN];
      for (let left = steps; left > 0; left -= 1) {
        const a = Math.min(DRIVER.accel, outFromBehind(DRIVER, v, gap, leadV, left, DT));
        hardest = Math.min(hardest, a);
        if (!Number.isNaN(last)) changed = Math.max(changed, Math.abs(a - last));
        last = a;
        v = Math.max(0, v + a * DT);
        gap -= (v - leadV) * DT;
        spare = Math.min(spare, gap - Math.max(0, v - leadV) * DRIVER.reaction);
      }
      return { spare, hardest, changed };
    };
    for (const [gap, v, leadV, steps] of [[12, 25, 20, 3], [1.7, 0, 0, 3], [5.5, 4, 0, 3], [3, 6, 0, 5], [8, 9, 0, 5], [12, 12, 0, 5], [8.8, 5.6, 1.4, 3]]) {
      expect(out(gap, v, leadV, steps).spare, `${gap} m at ${v} m/s behind ${leadV} m/s`).toBeGreaterThanOrEqual(-1e-9);
    }
    // At speed from 12 m behind one 5 m/s slower, clear of it in three steps: it need not slow.
    expect(out(12, 25, 20, 3).hardest).toBeGreaterThan(0);
    // From a stand close behind one standing, it creeps out; and the plan it makes, it keeps to.
    expect(out(1.7, 0, 0, 3).hardest).toBeGreaterThan(0);
    for (const [gap, v, leadV, steps] of [[12, 25, 20, 3], [1.7, 0, 0, 3], [5.5, 4, 0, 3]]) expect(out(gap, v, leadV, steps).changed, `${gap} m at ${v} m/s`).toBeLessThan(1e-9);
    // Up to it before it is out of its way at its speed, it slows, gently where there is the room: 4 m/s 5.5 m short of one standing.
    expect(out(5.5, 4, 0, 3).hardest).toBeLessThan(0);
    expect(out(5.5, 4, 0, 3).hardest).toBeGreaterThan(-DRIVER.brake);
    // Too near to keep short of it, it brakes as hard as it can; already where it means to stop, it goes no further.
    expect(outFromBehind(DRIVER, 10, 1, 0, 3, DT)).toBe(-DRIVER.hardest);
    expect(outFromBehind(DRIVER, 0, 0, 0, 3, DT)).toBe(0);
    expect(outFromBehind(DRIVER, 0, -0.1, 0, 3, DT)).toBeLessThan(0);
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
  it('goes after whoever goes first by the headway, their length and a gap, and the time slowing to them loses', () => {
    expect(turnAfter(DRIVER, MERGE, 10, 10, 4, 10)).toBeCloseTo(10 + 1.2 + 0.6, 9);
    // Slowing from 16 to 10 at 3 m/s² takes 2 s over 26 m, which at 16 m/s would take 1.625 s: 0.375 s lost.
    expect(turnAfter(DRIVER, MERGE, 10, 10, 4, 16)).toBeCloseTo(10 + 1.2 + 0.6 + 0.375, 9);
    // A standing one takes its length and a gap at the driver's slowest.
    expect(turnAfter(DRIVER, MERGE, 10, 0, 4, 0)).toBeCloseTo(10 + 1.2 + 6, 9);
    expect(turnAfter({ ...DRIVER, slowest: 0.5 }, MERGE, 10, 0, 4, 0)).toBeCloseTo(10 + 1.2 + 12, 9);
    expect(turnAfter({ ...DRIVER, slowest: 0.5 }, MERGE, 10, 0, 4, 0.5)).toBeCloseTo(10 + 1.2 + 12 + 0.25 / 3 / 2 / 0.5, 9);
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

const TIMING: SignalTiming = { clear: 1, least: 6, most: 30, idle: 4 };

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

  it('at an amber goes on only from too near the line to stop as it likes to, and holds to that until a while past the amber', () => {
    const rule = { late: 2, over: 1 };
    const none = (): { amberLine: number; amberAt: number; amberGo: boolean } => ({ amberLine: -1, amberAt: 0, amberGo: false });
    // At 10 m/s this driver stops in 31 m; at 8 m/s in 20.8 m. Lines 7, 8 and 9 have ambers of 4 s.
    const near = none();
    expect(stopsForLight(DRIVER, rule, near, 7, GREEN, 4, 5, 10, 0)).toBe(false);
    expect(stopsForLight(DRIVER, rule, near, 7, AMBER, 4, 20, 10, 0)).toBe(false);
    expect(near).toEqual({ amberLine: 7, amberAt: 0, amberGo: true });
    // The red comes before it is over the line, slowing for its turn: it holds to going on until 2 s past the amber.
    expect(stopsForLight(DRIVER, rule, near, 7, RED, 4, 3, 2, 6)).toBe(false);
    expect(stopsForLight(DRIVER, rule, near, 7, RED, 4, 3, 2, 6.5)).toBe(true);
    // More than a metre over the line it is in the junction, and goes on out whatever the light.
    expect(stopsForLight(DRIVER, rule, near, 7, RED, 4, -1.5, 2, 7)).toBe(false);
    // Far enough off to stop: it stops, and does not think again on coming nearer; at the next light it chooses afresh.
    const far = none();
    expect(stopsForLight(DRIVER, rule, far, 7, AMBER, 4, 40, 10, 0)).toBe(true);
    expect(stopsForLight(DRIVER, rule, far, 7, AMBER, 4, 10, 8, 1)).toBe(true);
    expect(stopsForLight(DRIVER, rule, far, 8, AMBER, 4, 10, 8, 2)).toBe(false);
    // At a red with nothing chosen, it stops.
    expect(stopsForLight(DRIVER, rule, none(), 9, RED, 4, 50, 10, 0)).toBe(true);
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
      stepLights(timing, j, t, (line) => here.includes(line));
      shows.push(`${showing(j, 0)}${showing(j, 1)}`);
    }
    return { j, shows, green: shows.indexOf(`${RED}${GREEN}`) * DT, amber: shows.indexOf(`${RED}${AMBER}`) * DT };
  }

  it('needs a turn at least, and an amber for each', () => {
    expect(() => lightsFor([], [])).toThrow();
    expect(() => lightsFor([[1], [2]], [4])).toThrow();
  });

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

  it('counts the most from when someone last began to wait elsewhere, not from someone who has gone', () => {
    // Someone always coming to the first turn; someone at the second's line from 10 s to 20 s, and again from 30 s.
    const { shows } = run(100, (t) => ((t >= 10 && t < 20) || t >= 30 ? [1, 2] : [1]));
    expect(shows.findIndex((s) => s === `${AMBER}${RED}`) * DT).toBe(30 + TIMING.most);
  });

  it('holds a green no longer than the most on a clock that reads less than nothing too', () => {
    const j = lightsFor([[1], [2]], [4, 5]);
    let amber = NaN;
    // Someone always coming to the first turn, and someone always waiting at the second.
    for (let t = -100; t <= 60 && Number.isNaN(amber); t += DT) {
      stepLights(TIMING, j, t, () => true);
      if (j.shows === AMBER) amber = t;
    }
    expect(amber).toBe(-100 + TIMING.most);
  });

  it('passes the green round the turns, over those nobody wants', () => {
    const j = lightsFor([[1], [2], [3]], [3, 3, 3]);
    const order: number[] = [];
    // Someone always waiting at the first and third turns' lines; nobody ever at the second's.
    for (let t = 0; t <= 200; t += DT) {
      stepLights(TIMING, j, t, (line) => line !== 2);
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
    // Someone waiting at the first turn's line half a second into the second's green does not cut it short.
    const young = run(40, (t) => (t >= 10 && t < 12 ? [2] : t >= 15.5 ? [1] : []));
    expect(young.green).toBe(15);
    expect(young.amber).toBe(15 + TIMING.least);
  });
});
