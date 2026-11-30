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
});
