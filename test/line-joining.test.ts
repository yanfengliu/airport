// Joining a line from outside its ropes (src/sim/terminal/queue.ts, ServiceQueue.approach). On 30
// November someone joining went straight from the entrance to their place, so joining a short
// line crossed every empty lane's ropes on the way to the head (749 rope crossings by people
// joining in ten minutes of the airport, seed 8 from 07:00, tools/studies/lines.ts). Now they walk
// round the outside of the ropes to the way in and follow the lanes from there: the way in is the
// entrance, or for a place in the first lane its back, left open as a real line's belt is
// unhooked to shorten it. Held here on lines of every width and turn, from all round them.

import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/sim/config.ts';
import { Rng } from '../src/sim/rng.ts';
import { NavGrid } from '../src/sim/behaviour/walking/grid.ts';
import { Obstacles } from '../src/sim/behaviour/walking/obstacles.ts';
import { ACT, People, ROLE, STEP } from '../src/sim/terminal/people.ts';
import { WALL_THROUGH } from '../src/sim/terminal/plan.ts';
import { LANE_WIDTH, ServiceQueue, type LineSpot } from '../src/sim/terminal/queue.ts';

/** Walk someone at (x, y) to the place `to` metres along the line, a step of up to `step` metres at a time, as People does: round the ropes and in, round the turns, then straight there. Given who they are, a place past the line's file is their own in the crowd round its end. */
function walk(queue: ServiceQueue, x: number, y: number, to: number, step = 0.6, person = -1): { path: number[]; there: boolean } {
  const way: LineSpot = { x: 0, y: 0, dx: 0, dy: 0 };
  const spot: LineSpot = { x: 0, y: 0, dx: 0, dy: 0 };
  queue.spotAt(to, spot, person);
  const path = [x, y];
  for (let i = 0; i < 400; i += 1) {
    const [gx, gy] = queue.approach(x, y, to, spot.x, spot.y, way) || queue.waypoint(x, y, to, way) ? [way.x, way.y] : [spot.x, spot.y];
    const d = Math.hypot(gx - x, gy - y);
    if (d < 1e-6 && gx === spot.x && gy === spot.y) return { path, there: true };
    const k = Math.min(1, step / (d || 1));
    [x, y] = [x + (gx - x) * k, y + (gy - y) * k];
    path.push(x, y);
    if (Math.hypot(spot.x - x, spot.y - y) < 1e-6) return { path, there: true };
  }
  return { path, there: false };
}

describe('joining a line from outside its ropes', () => {
  it('walks round the ropes and in, never through them, from anywhere round any line', () => {
    const failures: string[] = [];
    let walks = 0;
    for (const lanes of [1, 2, 3, 4, 5]) {
      for (const heading of [0, 0.7, Math.PI / 2 + 0.2, Math.PI]) {
        const queue = new ServiceQueue({ x: 50, y: 30, heading, length: 10, width: lanes * LANE_WIDTH }, [{ x: 0, y: 0 }]);
        const ropes = new Obstacles();
        for (const rope of queue.ropes()) for (let i = 2; i < rope.length; i += 2) ropes.add(rope[i - 2], rope[i - 1], rope[i], rope[i + 1]);
        const [ux, uy] = [Math.cos(heading), Math.sin(heading)];
        const [halfL, halfW] = [5, (lanes * LANE_WIDTH) / 2];
        const total = queue.roped;
        // Places: the head, in the first lane, at its back, a little into the next, the middle, the
        // last, and in the file past the ropes, near and further out.
        const places = [0.4, Math.min(3, total * 0.3), queue.firstLane - 0.2, Math.min(total, queue.firstLane + 1.5), total / 2, total - 0.3, total + 2, total + 12];
        // Starts: all round the ropes, from hard by them (where a walk to a line may end: until
        // 8 December anyone within 0.3 m of the ropes was taken for someone between them, and went
        // to their place through the rope) to a few metres out, and just inside them, as where a
        // walk to the entrance ends a step short of it.
        for (const out of [-0.5, 0.05, 0.2, 0.45, 1.2, 3]) {
          for (let t = 0; t < 1; t += 1 / 24) {
            // A point on the rectangle out from the ropes, going round it.
            const perimeter = 4 * (halfL + halfW + 2 * out);
            let s = t * perimeter;
            const [A, B] = [halfL + out, halfW + out];
            let a: number, b: number;
            if (s < 2 * B) [a, b] = [A, -B + s];
            else if ((s -= 2 * B) < 2 * A) [a, b] = [A - s, B];
            else if ((s -= 2 * A) < 2 * B) [a, b] = [-A, B - s];
            else [a, b] = [-A + (s - 2 * B), -B];
            const [x, y] = [50 + ux * a - uy * b, 30 + uy * a + ux * b];
            for (const to of places) {
              walks += 1;
              const { path, there } = walk(queue, x, y, to);
              let through = 0;
              for (let i = 2; i + 1 < path.length; i += 2) if (ropes.crosses(path[i - 2], path[i - 1], path[i], path[i + 1])) through += 1;
              if (through || !there) failures.push(`${lanes} lanes, heading ${heading.toFixed(2)}, from ${a.toFixed(1)},${b.toFixed(1)} to ${to.toFixed(1)} m: ${through} through the ropes, ${there ? 'there' : 'not there'}`);
            }
          }
        }
      }
    }
    expect(walks).toBeGreaterThan(2000);
    expect(failures.slice(0, 8)).toEqual([]);
  });

  it('takes someone whose place is a hair past the end of the ropes to the line\'s last place, not back and forth across the back rope', () => {
    // A place is the sum of the room of everyone ahead, which may come out a hair past the end of
    // the ropes when they are full. On 2 December, ten minutes of the airport (seed 8 from 07:00)
    // put one such place in the crowd behind the ropes for where they stood, and on the line for the
    // way there: the traveller walked back along the line to its turn, and stepped across the back
    // rope and back each tick for 20 s. Within a centimetre past the end, a place is the line's last.
    const failures: string[] = [];
    for (const lanes of [1, 2, 3, 4]) {
      for (const heading of [0, Math.PI / 4]) {
        const queue = new ServiceQueue({ x: 0, y: 0, heading, length: 9, width: lanes * LANE_WIDTH }, [{ x: 0, y: 0 }]);
        const ropes = new Obstacles();
        for (const rope of queue.ropes()) for (let i = 2; i < rope.length; i += 2) ropes.add(rope[i - 2], rope[i - 1], rope[i], rope[i + 1]);
        const person = 7;
        queue.join(person, 0);
        const { x: ex, y: ey } = queue.entrance;
        const [ux, uy] = [Math.cos(heading), Math.sin(heading)];
        // From the entrance, as someone just come in; and from a little way out round the ropes.
        const starts: [number, number][] = [[ex, ey], ...[0, 1, 2, 3].map((k): [number, number] => {
          const [a, b] = [[6, 0], [0, 4], [-6, 0], [0, -4]][k];
          return [ux * a - uy * b, uy * a + ux * b];
        })];
        for (const past of [1e-9, 1e-6, 0.005, 0.01]) {
          const to = queue.roped + past;
          const spot: LineSpot = { x: 0, y: 0, dx: 0, dy: 0 };
          queue.spotAt(to, spot, person);
          if (Math.hypot(spot.x - ex, spot.y - ey) > 1e-6) failures.push(`${lanes} lanes, heading ${heading.toFixed(2)}: ${past} m past the end stands off the entrance`);
          for (const [x, y] of starts) {
            const { path, there } = walk(queue, x, y, to, 0.78, person);
            let through = 0;
            for (let i = 2; i + 1 < path.length; i += 2) if (ropes.crosses(path[i - 2], path[i - 1], path[i], path[i + 1])) through += 1;
            if (through || !there) failures.push(`${lanes} lanes, heading ${heading.toFixed(2)}, from ${x.toFixed(1)},${y.toFixed(1)} to ${past} m past the end: ${through} through the ropes, ${there ? 'there' : 'not there'}`);
          }
        }
        // A little further past, the file's past them.
        expect(queue.pastRopes(queue.roped + 0.011)).toBe(true);
        expect(queue.pastRopes(queue.roped + 0.01)).toBe(false);
      }
    }
    expect(failures.slice(0, 8)).toEqual([]);
  });

  it('gets someone to a place in the file just out of the ropes, within the margin the walk round keeps from them, walking or running, from anywhere round', () => {
    // The file past a line's ropes comes out of its entrance, at a line of one lane out of its back:
    // its first places are within 0.3 m of the ropes, the margin the walk round them keeps, and the
    // way straight to one was never clear. Until 9 December, from each back corner of the walk round
    // the way to it went by the other: at 08:07 on seed 7 a passenger running to gate D11's boarding
    // line, the first place past its ropes theirs, went from one corner behind them to the other and
    // back for 28 s, 0.7 to 1.5 m from it, until called.
    const failures: string[] = [];
    let walks = 0;
    let inMargin = 0;
    for (const lanes of [1, 2, 3, 4, 5]) {
      for (const heading of [0, 0.7, Math.PI / 2 + 0.2, Math.PI]) {
        const queue = new ServiceQueue({ x: 50, y: 30, heading, length: 10, width: lanes * LANE_WIDTH }, [{ x: 0, y: 0 }]);
        const ropes = new Obstacles();
        for (const rope of queue.ropes()) for (let i = 2; i < rope.length; i += 2) ropes.add(rope[i - 2], rope[i - 1], rope[i], rope[i + 1]);
        const [ux, uy] = [Math.cos(heading), Math.sin(heading)];
        const [halfL, halfW] = [5, (lanes * LANE_WIDTH) / 2];
        const local = (x: number, y: number): [number, number] => [(x - 50) * ux + (y - 30) * uy, -(x - 50) * uy + (y - 30) * ux];
        const spot: LineSpot = { x: 0, y: 0, dx: 0, dy: 0 };
        // Every place of the file's first 2 m, a tenth of a metre apart.
        for (let to = queue.roped + 0.05; to < queue.roped + 2; to += 0.1) {
          queue.spotAt(to, spot);
          const [sa, sb] = local(spot.x, spot.y);
          if (Math.abs(sa) < halfL + 0.3 && Math.abs(sb) < halfW + 0.3) inMargin += 1;
          for (const out of [0.45, 1.2, 3]) {
            for (let t = 0; t < 1; t += 1 / 16) {
              const perimeter = 4 * (halfL + halfW + 2 * out);
              let s = t * perimeter;
              const [A, B] = [halfL + out, halfW + out];
              let a: number, b: number;
              if (s < 2 * B) [a, b] = [A, -B + s];
              else if ((s -= 2 * B) < 2 * A) [a, b] = [A - s, B];
              else if ((s -= 2 * A) < 2 * B) [a, b] = [-A, B - s];
              else [a, b] = [-A + (s - 2 * B), -B];
              const [x, y] = [50 + ux * a - uy * b, 30 + uy * a + ux * b];
              // At a walk, and running for a flight, as someone late does: 2 m a step.
              for (const step of [0.6, 2.02]) {
                walks += 1;
                const { path, there } = walk(queue, x, y, to, step);
                let through = 0;
                for (let i = 2; i + 1 < path.length; i += 2) if (ropes.crosses(path[i - 2], path[i - 1], path[i], path[i + 1])) through += 1;
                if (through || !there) failures.push(`${lanes} lanes, heading ${heading.toFixed(2)}, from ${a.toFixed(1)},${b.toFixed(1)} at ${step} m a step to ${(to - queue.roped).toFixed(2)} m past the ropes: ${through} through the ropes, ${there ? 'there' : 'not there'}`);
              }
            }
          }
        }
      }
    }
    expect(walks).toBeGreaterThan(10_000);
    expect(inMargin).toBeGreaterThan(20);
    expect(failures.slice(0, 8)).toEqual([]);
  });

  it('comes round the clear way where something stands across the walk round one side, and gets in, from anywhere round', () => {
    // On 30 November the walk round a line came to count a leg to a corner through something
    // standing by the ropes as 30 m longer, but only the first leg: a step off the corner, the way
    // back to it was clear and cheaper, and a joiner stepped back and forth there all their wait.
    // A bin standing across the walk round one long side of lines of two to four lanes.
    const failures: string[] = [];
    let walks = 0;
    for (const lanes of [2, 3, 4]) {
      for (const side of [1, -1]) {
        for (const at of [-3, 1, 4]) {
          const queue = new ServiceQueue({ x: 0, y: 0, heading: 0, length: 10, width: lanes * LANE_WIDTH }, [{ x: 0, y: 0 }]);
          const halfW = (lanes * LANE_WIDTH) / 2;
          const bin = new Obstacles();
          bin.add(at, side * (halfW + 0.1), at, side * (halfW + 1.4));
          queue.blocked = (x0, y0, x1, y1) => bin.crosses(x0, y0, x1, y1);
          const total = queue.roped;
          for (const to of [0.4, Math.min(3, total * 0.3), queue.firstLane - 0.2, total / 2, total - 0.3]) {
            for (let t = 0; t < 1; t += 1 / 16) {
              const a = t * 2 * Math.PI;
              const [x, y] = [Math.cos(a) * 9, Math.sin(a) * (halfW + 3)];
              walks += 1;
              const { there } = walk(queue, x, y, to);
              if (!there) failures.push(`${lanes} lanes, a bin at ${at} on the ${side > 0 ? 'left' : 'right'}, from ${x.toFixed(1)},${y.toFixed(1)} to ${to.toFixed(1)} m`);
            }
          }
        }
      }
    }
    expect(walks).toBeGreaterThan(1000);
    expect(failures.slice(0, 6)).toEqual([]);
  });

  it('comes into a line with its back to a wall by its entrance, and is called out by its head, never through the wall', () => {
    // On 30 November a check-in line stood with its back to a wall: those joining it short, for its
    // first lane, walked round the ropes to that lane's open back, behind the wall, and in through
    // it, and so did those called from outside the ropes on joining it empty (87 steps through the
    // wall in this hall). The first lane's back is now the way in only where nothing stands between
    // it and the walk round the ropes; someone called from outside goes round to the step beyond
    // the head. A hall 40 m by 30 m, a line of four lanes, a wall 0.4 m behind its back, one desk;
    // people every half minute or so, so the line is often empty when they come.
    const grid = new NavGrid([{ outer: [0, 0, 40, 0, 40, 30, 0, 30] }], 2.5, CONFIG.walking.way);
    const head = 15 - 1.5 * LANE_WIDTH;
    const queue = new ServiceQueue({ x: 20, y: 15, heading: 0, length: 10, width: 4 * LANE_WIDTH }, [{ x: 27, y: head, approachX: 26, approachY: head }]);
    queue.setOpen(1);
    const wall = new Obstacles();
    const all = new Obstacles();
    for (const seg of [[14.6, 7, 14.6, 23], ...queue.ropes().flatMap((r) => Array.from({ length: r.length / 2 - 1 }, (_, i) => r.slice(i * 2, i * 2 + 4))), queue.firstLaneBack()]) {
      grid.addWall(seg[0], seg[1], seg[2], seg[3], WALL_THROUGH);
      all.add(seg[0], seg[1], seg[2], seg[3]);
    }
    wall.add(14.6, 7, 14.6, 23);
    queue.blocked = (x0, y0, x1, y1) => all.crosses(x0, y0, x1, y1);
    const people = new People(64, [grid], () => 0);
    people.obstacles = [all, all];
    let served = 0;
    people.events = { notify: () => {}, called: () => {}, served: () => (served += 1), left: () => {}, serviceTime: () => 25 };
    const q = people.addQueue(queue);
    // To a cell beside a point outside the entrance, and the point, as Terminals.entryWay has it;
    // three metres out, as it is where the floor nearer is taken, so that some are called on
    // joining before they are in.
    const { x: ex, y: ey } = queue.entrance;
    const out = Math.sign(ex - 20) || -1;
    const cell = grid.cellAt(ex + out * 4.25, ey);
    const way = [STEP.walk, people.addField(0, grid.field([cell]), grid.cx[cell], grid.cy[cell]), STEP.point, people.addPoint(ex + out * 3, ey)];
    const away = grid.cellAt(38.75, 28.75);
    const toAway = people.addField(0, grid.field([away]), grid.cx[away], grid.cy[away]);
    const rng = new Rng(5);
    const comers: number[] = [];
    let through = 0;
    let calledOutside = 0;
    const was = new Map<number, [number, number]>();
    for (let now = 0, next = 0; now < 1800; now += CONFIG.dt) {
      if (now >= next && comers.length < 40) {
        let [x, y] = [0, 0];
        do [x, y] = [rng.range(1, 39), rng.range(1, 29)];
        while (Math.abs(x - 20) < 7 && Math.abs(y - 15) < 5);
        const id = people.add(ROLE.passenger, 0, x, y, rng.range(1.1, 1.5), 0, rng.int(200) | (rng.int(200) << 8));
        people.setScript(id, [...way, STEP.queue, q, STEP.walk, toAway, STEP.leave, 0]);
        comers.push(id);
        next = now + rng.range(20, 40);
      }
      const before = new Map(comers.map((id) => [id, people.act[id]]));
      people.step(now, CONFIG.dt, 0, 1);
      people.stepQueues(now);
      for (const id of comers) {
        if (!people.alive[id]) continue;
        const busy = people.act[id] === ACT.queued || people.act[id] === ACT.served;
        if (people.act[id] === ACT.served && before.get(id) !== ACT.served && !queue.inside(people.x[id], people.y[id], -0.3)) calledOutside += 1;
        const at = was.get(id);
        if (at && busy && wall.crosses(at[0], at[1], people.x[id], people.y[id])) through += 1;
        was.set(id, [people.x[id], people.y[id]]);
      }
    }
    expect(served).toBe(40);
    // Some were called on joining, outside the ropes, as the case needs.
    expect(calledOutside).toBeGreaterThan(5);
    expect(through).toBe(0);
  });

  it('goes in a short line by the back of its first lane, and a longer one by its entrance', () => {
    const queue = new ServiceQueue({ x: 0, y: 0, heading: 0, length: 10, width: 4 * LANE_WIDTH }, [{ x: 0, y: 0 }]);
    const way: LineSpot = { x: 0, y: 0, dx: 0, dy: 0 };
    // From behind the line, a little way out: the first step is to just outside the way in.
    const firstStep = (to: number): [number, number] => {
      expect(queue.approach(-9, 0, to, 0, 0, way)).toBe(true);
      return [Math.round(way.x * 100) / 100, Math.round(way.y * 100) / 100];
    };
    const [first, entrance] = [firstStep(2), firstStep(queue.roped - 1)];
    // The first lane runs along the right of the rectangle; four lanes end at the front, so the entrance is there.
    expect(first[0]).toBeCloseTo(-5.6, 6);
    expect(first[1]).toBeCloseTo(-1.5 * LANE_WIDTH, 6);
    expect(entrance).not.toEqual(first);
    // Inside the ropes, or going to the file past them, it is not the way in that says.
    expect(queue.approach(0, 0, 2, 0, 0, way)).toBe(false);
    // To the file past the ropes with nothing in the way, straight there.
    expect(queue.approach(-9, 0, queue.roped + 3, -7, 0, way)).toBe(false);
  });

  it('brings people who come one by one to a short line in by its first lane, through no rope, and serves them all', () => {
    // A hall 40 m by 30 m, a line of four lanes 10 m long in it, one desk at its head. People come
    // from anywhere in the hall about every half minute and take 25 s at the desk, so the line is
    // seldom more than a few people long: each walks on the walking grid to just outside the
    // entrance, as in the airport, joins, and goes to the desk.
    const grid = new NavGrid([{ outer: [0, 0, 40, 0, 40, 30, 0, 30] }], 2.5, CONFIG.walking.way);
    const queue = new ServiceQueue({ x: 20, y: 15, heading: 0, length: 10, width: 4 * LANE_WIDTH }, [{ x: 27, y: 15 - 1.5 * LANE_WIDTH, approachX: 26, approachY: 15 - 1.5 * LANE_WIDTH }]);
    queue.setOpen(1);
    const ropes = new Obstacles();
    for (const rope of queue.ropes()) {
      for (let i = 2; i < rope.length; i += 2) {
        grid.addWall(rope[i - 2], rope[i - 1], rope[i], rope[i + 1], WALL_THROUGH);
        ropes.add(rope[i - 2], rope[i - 1], rope[i], rope[i + 1]);
      }
    }
    const people = new People(64, [grid], () => 0);
    people.obstacles = [ropes, ropes];
    let served = 0;
    people.events = { notify: () => {}, called: () => {}, served: () => (served += 1), left: () => {}, serviceTime: () => 25 };
    const q = people.addQueue(queue);
    // Just outside the entrance, as Terminals.entryWay has it.
    const { x: ex, y: ey } = queue.entrance;
    const out = Math.sign(ex - 20) || -1;
    const door = grid.cellAt(ex + out * 1.5, ey);
    const toLine = people.addField(0, grid.field([door]), grid.cx[door], grid.cy[door]);
    const away = grid.cellAt(1.25, 28.75);
    const toAway = people.addField(0, grid.field([away]), grid.cx[away], grid.cy[away]);
    const rng = new Rng(5);
    const comers: number[] = [];
    let through = 0;
    const was = new Map<number, [number, number]>();
    for (let now = 0, next = 0; now < 1800; now += CONFIG.dt) {
      if (now >= next && comers.length < 40) {
        let [x, y] = [0, 0];
        do [x, y] = [rng.range(1, 39), rng.range(1, 29)];
        while (Math.abs(x - 20) < 7 && Math.abs(y - 15) < 5);
        const id = people.add(ROLE.passenger, 0, x, y, rng.range(1.1, 1.5), 0, rng.int(200) | (rng.int(200) << 8));
        people.setScript(id, [STEP.walk, toLine, STEP.queue, q, STEP.walk, toAway, STEP.leave, 0]);
        comers.push(id);
        next = now + rng.range(20, 40);
      }
      people.step(now, CONFIG.dt, 0, 1);
      people.stepQueues(now);
      for (const id of comers) {
        if (!people.alive[id]) continue;
        const before = was.get(id);
        // Joining and moving up a line keeps between its ropes; nobody in it steps through one.
        if (before && people.act[id] === ACT.queued && ropes.crosses(before[0], before[1], people.x[id], people.y[id])) through += 1;
        was.set(id, [people.x[id], people.y[id]]);
      }
    }
    expect(comers.length).toBe(40);
    expect(served).toBe(40);
    expect(through).toBe(0);
  });

  it('calls someone on their way round the outside of a short line to its desk round the ropes, never across its lanes', () => {
    // As above, but people come every 15 to 35 s and take 25 s at the desk, so most find it busy
    // as they join and are called while still walking round the outside of the ropes to the back
    // of the first lane: some from behind the line or beside its back, with the line between them
    // and the desk. The desk has its own way in, as a security lane does, and until 10 December
    // those called there went for it straight, across the lanes and through the ropes (Checkpoint
    // C, seed 1 from 07:00).
    const grid = new NavGrid([{ outer: [0, 0, 40, 0, 40, 30, 0, 30] }], 2.5, CONFIG.walking.way);
    const desk = { x: 27, y: 15 - 1.5 * LANE_WIDTH, approachX: 26, approachY: 15 - 1.5 * LANE_WIDTH };
    const queue = new ServiceQueue({ x: 20, y: 15, heading: 0, length: 10, width: 4 * LANE_WIDTH }, [desk]);
    queue.setOpen(1);
    const ropes = new Obstacles();
    for (const rope of queue.ropes()) {
      for (let i = 2; i < rope.length; i += 2) {
        grid.addWall(rope[i - 2], rope[i - 1], rope[i], rope[i + 1], WALL_THROUGH);
        ropes.add(rope[i - 2], rope[i - 1], rope[i], rope[i + 1]);
      }
    }
    const people = new People(64, [grid], () => 0);
    people.obstacles = [ropes, ropes];
    let served = 0;
    people.events = { notify: () => {}, called: () => {}, served: () => (served += 1), left: () => {}, serviceTime: () => 25 };
    const q = people.addQueue(queue);
    const { x: ex, y: ey } = queue.entrance;
    const out = Math.sign(ex - 20) || -1;
    const door = grid.cellAt(ex + out * 1.5, ey);
    const toLine = people.addField(0, grid.field([door]), grid.cx[door], grid.cy[door]);
    const away = grid.cellAt(1.25, 28.75);
    const toAway = people.addField(0, grid.field([away]), grid.cx[away], grid.cy[away]);
    const rng = new Rng(5);
    const comers: number[] = [];
    let [through, across] = [0, 0];
    const was = new Map<number, [number, number, number]>();
    for (let now = 0, next = 0; now < 1800; now += CONFIG.dt) {
      if (now >= next && comers.length < 60) {
        let [x, y] = [0, 0];
        do [x, y] = [rng.range(1, 39), rng.range(1, 29)];
        while (Math.abs(x - 20) < 7 && Math.abs(y - 15) < 5);
        const id = people.add(ROLE.passenger, 0, x, y, rng.range(1.1, 1.5), 0, rng.int(200) | (rng.int(200) << 8));
        people.setScript(id, [STEP.walk, toLine, STEP.queue, q, STEP.walk, toAway, STEP.leave, 0]);
        comers.push(id);
        next = now + rng.range(15, 35);
      }
      people.step(now, CONFIG.dt, 0, 1);
      people.stepQueues(now);
      for (const id of comers) {
        if (!people.alive[id]) continue;
        const before = was.get(id);
        const [x, y, act] = [people.x[id], people.y[id], people.act[id]];
        // Called from outside the ropes with the line between them and the desk's way in.
        if (before && before[2] !== ACT.served && act === ACT.served && !queue.between(x, y) && ropes.crosses(x, y, desk.approachX, desk.approachY)) across += 1;
        // In the line or on the way to the desk from it, nobody steps through a rope.
        if (before && (act === ACT.queued || act === ACT.served) && ropes.crosses(before[0], before[1], x, y)) through += 1;
        was.set(id, [x, y, act]);
      }
    }
    expect(served).toBeGreaterThan(50);
    expect(across).toBeGreaterThan(2);
    expect(through).toBe(0);
  });
});

describe('leaving a server once served', () => {
  it('steps aside in front of a passport booth and walks on past its side, never through it', () => {
    // On 3 December those stamped at passport control walked straight on from the window to the
    // far side of the booth, through its front corner. Where a server's way out begins with a step
    // aside, People takes it first (the ways out themselves are the layout's, held by
    // test/line-layout.test.ts). A hall 40 m by 30 m, a line of three lanes, entered at its back,
    // two windows 1.8 m apart at its head with a booth between them, 2.43 m deep and 2.74 m across,
    // its middle 1.615 m ahead; each window's way out a step of 0.92 m aside, to 0.45 m clear of the
    // booth's side, and 3.33 m on. People come one by one from all round, and go on past the booth
    // once served.
    const grid = new NavGrid([{ outer: [0, 0, 40, 0, 40, 30, 0, 30] }], 2.5, CONFIG.walking.way);
    const [bx, by, halfDeep, halfWide] = [27 + 1.615, 15, 2.43 / 2, 2.74 / 2];
    const windows = [-1, 1].map((side) => ({ x: 27, y: 15 + side * 0.9, exitViaX: 27, exitViaY: 15 + side * 1.82, exitX: 27 + 3.33, exitY: 15 + side * 1.82 }));
    const queue = new ServiceQueue({ x: 20, y: 15, heading: 0, length: 10, width: 3 * LANE_WIDTH }, windows);
    queue.setOpen(2);
    const booth = new Obstacles();
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [bx + a * halfDeep, by + b * halfWide]);
    for (let k = 0; k < 4; k += 1) {
      const [[x0, y0], [x1, y1]] = [corners[k], corners[(k + 1) % 4]];
      grid.addWall(x0, y0, x1, y1, WALL_THROUGH);
      booth.add(x0, y0, x1, y1);
    }
    const people = new People(32, [grid], () => 0);
    people.obstacles = [booth, booth];
    queue.blocked = (x0, y0, x1, y1) => booth.crosses(x0, y0, x1, y1);
    let served = 0;
    people.events = { notify: () => {}, called: () => {}, served: () => (served += 1), left: () => {}, serviceTime: () => 5 };
    const q = people.addQueue(queue);
    // To a cell beside a point outside the entrance, and the point (Terminals.entryWay).
    const { x: ex, y: ey } = queue.entrance;
    const out = Math.sign(ex - 20) || -1;
    expect(out).toBe(-1);
    const cell = grid.cellAt(ex + out * 4.25, ey);
    const way = [STEP.walk, people.addField(0, grid.field([cell]), grid.cx[cell], grid.cy[cell]), STEP.point, people.addPoint(ex + out * 3, ey)];
    const away = grid.cellAt(38.75, 15);
    const toAway = people.addField(0, grid.field([away]), grid.cx[away], grid.cy[away]);
    const rng = new Rng(9);
    // Each comer by the number they came in as: who leaves frees their slot for whoever comes next.
    const comers = new Map<number, number>();
    let came = 0;
    const besideWindow = new Set<number>();
    let through = 0;
    const was = new Map<number, [number, number]>();
    for (let now = 0, next = 0; now < 900; now += CONFIG.dt) {
      if (now >= next && came < 16) {
        let [x, y] = [0, 0];
        do [x, y] = [rng.range(1, 39), rng.range(1, 29)];
        while (Math.abs(x - 20) < 7 && Math.abs(y - 15) < 5 || Math.abs(x - bx) < 3 && Math.abs(y - by) < 3);
        const id = people.add(ROLE.passenger, 0, x, y, rng.range(1.1, 1.5), 0, rng.int(200) | (rng.int(200) << 8));
        people.setScript(id, [...way, STEP.queue, q, STEP.walk, toAway, STEP.leave, 0]);
        comers.set(id, came);
        came += 1;
        was.delete(id);
        next = now + rng.range(15, 30);
      }
      people.step(now, CONFIG.dt, 0, 1);
      people.stepQueues(now);
      for (const [id, comer] of comers) {
        if (!people.alive[id]) continue;
        const at = was.get(id);
        if (at && booth.crosses(at[0], at[1], people.x[id], people.y[id])) through += 1;
        if (people.act[id] === ACT.exit && windows.some((w) => Math.hypot(people.x[id] - w.exitViaX, people.y[id] - w.exitViaY) < 0.05)) besideWindow.add(comer);
        was.set(id, [people.x[id], people.y[id]]);
      }
    }
    expect(served).toBe(16);
    expect(besideWindow.size).toBe(16);
    expect(through).toBe(0);
  });
});
