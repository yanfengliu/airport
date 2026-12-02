// The crowd past a line's ropes, where a long line waits once the ropes are full (Customs G held
// 1,055 people at 10:02 on seed 8, its ropes 311 m of them). Its places were a spiral filled in
// order, the next place often across the crowd, so each time the line moved up everyone in the
// crowd walked across it to their new place: 75 m a minute each, through a shop's glass and
// gondolas beside it. Now each person keeps their own way out from the crowd's middle and only
// comes nearer as the line moves, so the crowd drifts forward and its people stand still between
// steps up. Bound: ServiceQueue's places, as People asks for them; where people stand on the
// floor of a real hall, tools/studies/shops.ts and test/interiors.test.ts.

import { describe, expect, it } from 'vitest';
import { SPACING, ServiceQueue, type LineSpot } from '../src/sim/terminal/queue.ts';

describe('the crowd past a line\'s ropes', () => {
  it('drifts forward as the line moves up, nobody in it crossing it to a new place', () => {
    const queue = new ServiceQueue({ x: 0, y: 0, heading: 0, length: 12, width: 6 }, [{ x: 8, y: 0 }]);
    for (let p = 0; p < 400; p += 1) queue.join(p, 0);
    const spot: LineSpot = { x: 0, y: 0, dx: 0, dy: 0 };
    // Where each person stands, as People places them: as much line ahead as those before them take.
    const where = (): Map<number, [number, number, boolean]> =>
      new Map(queue.line.map((p, i) => {
        queue.spotAt(i * SPACING, spot, p);
        return [p, [spot.x, spot.y, i * SPACING > queue.roped]];
      }));
    let before = where();
    let crowd = 0;
    let longest = 0;
    for (let t = 0; t < 100; t += 1) {
      // The head is served and gone: everyone moves up a place.
      queue.leave(queue.line[0]);
      const after = where();
      for (const [p, [x, y, inCrowd]] of after) {
        const [bx, by, wasInCrowd] = before.get(p)!;
        if (!inCrowd || !wasInCrowd) continue;
        crowd += 1;
        longest = Math.max(longest, Math.hypot(x - bx, y - by));
      }
      before = after;
    }
    expect(crowd).toBeGreaterThan(20_000);
    // A step up the crowd is a step at most (half a metre at its front, centimetres further out),
    // where the spiral filled in order sent people 33 m across it.
    expect(longest).toBeLessThan(1);
  });

  it('asks the floor about a place again only once the line ahead has moved, however often the place is asked for', () => {
    // Everyone's place is asked for at every step of the airport. On 1 December that asked the
    // floor about every place every time, and for someone with none of their own ways out on the
    // floor about all 55 of those: half of what a day asked of the floor, and a sixth of its run.
    // A floor that ends a few metres behind the ropes, so that some have a way out on it, some a
    // bent one and some none; it counts what it is asked.
    let asked = 0;
    const floor = (x: number, y: number): boolean => {
      asked += 1;
      return x > -14 && Math.abs(y) < 5;
    };
    const queue = new ServiceQueue({ x: 0, y: 0, heading: 0, length: 12, width: 6 }, [{ x: 8, y: 0 }], floor);
    for (let p = 0; p < 400; p += 1) queue.join(p, 0);
    const spot: LineSpot = { x: 0, y: 0, dx: 0, dy: 0 };
    const places = (): [number, number][] =>
      queue.line.map((p, i) => {
        queue.spotAt(i * SPACING, spot, p);
        return [spot.x, spot.y];
      });
    const first = places();
    const inCrowd = queue.line.filter((_, i) => i * SPACING > queue.roped).length;
    const once = asked;
    expect(inCrowd).toBeGreaterThan(200);
    // Some needed more than one asking: their own way out is off this floor.
    expect(once).toBeGreaterThan(inCrowd * 2);
    for (let again = 0; again < 20; again += 1) expect(places()).toEqual(first);
    expect(asked).toBe(once);
    // The head is served and gone: everyone has less line ahead, and each place in the crowd is
    // asked about anew, once.
    queue.leave(queue.line[0]);
    const moved = places();
    const more = asked - once;
    expect(more).toBeGreaterThanOrEqual(inCrowd - 1);
    // And they have come nearer: the places kept were not kept past the move.
    const nearer = moved.filter(([x, y], i) => (i + 1) * SPACING > queue.roped && (x !== first[i + 1][0] || y !== first[i + 1][1])).length;
    expect(nearer).toBeGreaterThan(inCrowd / 2);
    for (let again = 0; again < 20; again += 1) expect(places()).toEqual(moved);
    expect(asked - once).toBe(more);
  });

  it('gives a line asked at every step the places of one never asked before, where the floor is open', () => {
    // On an open floor a place in the crowd follows from the line ahead alone, so what is kept
    // from one asking to the next must change nothing.
    const line = (): ServiceQueue => {
      const queue = new ServiceQueue({ x: 0, y: 0, heading: 0, length: 12, width: 6 }, [{ x: 8, y: 0 }], () => true);
      for (let p = 0; p < 400; p += 1) queue.join(p, 0);
      return queue;
    };
    const spot: LineSpot = { x: 0, y: 0, dx: 0, dy: 0 };
    const places = (queue: ServiceQueue): [number, number][] =>
      queue.line.map((p, i) => {
        queue.spotAt(i * SPACING, spot, p);
        return [spot.x, spot.y];
      });
    const [often, fresh] = [line(), line()];
    for (let t = 0; t < 30; t += 1) {
      places(often);
      places(often);
      often.leave(often.line[0]);
      fresh.leave(fresh.line[0]);
    }
    const inCrowd = often.line.filter((_, i) => i * SPACING > often.roped).length;
    expect(inCrowd).toBeGreaterThan(200);
    expect(places(often)).toEqual(places(fresh));
  });
});
