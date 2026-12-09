// A line past its ropes, once they are full (Customs G held 1,055 people at 10:02 on seed 8, its
// ropes 311 m of them). Until 6 December it was a crowd in a half circle behind the ropes, which the
// floor round it pressed into files side by side with nothing roping them (the owner: "How did
// they form these lines without guidance ropes?"). Now it is one file, out of the entrance and
// along the walls as a real line goes where nothing ropes it, and only where the floor has no
// more room for that do those further back bunch up round its end. Its places, as People asks for
// them, are held here on made-up floors; on the map's own, test/line-layout.test.ts.

import { describe, expect, it } from 'vitest';
import { Obstacles } from '../src/sim/behaviour/walking/obstacles.ts';
import { LANE_WIDTH, SPACING, ServiceQueue, TAIL_SIDE, type LineSpot } from '../src/sim/terminal/queue.ts';

type Rect = readonly [number, number, number, number];
const on = (rects: readonly Rect[]) => (x: number, y: number): boolean => rects.some(([x0, y0, x1, y1]) => x > x0 && x < x1 && y > y0 && y < y1);
/** A line at the origin facing +x, its servers at x 8, on a floor of rectangles. */
const line = (lanes: number, y: number, floor: ((x: number, y: number) => boolean) | null, people = 400): ServiceQueue => {
  const queue = new ServiceQueue({ x: 0, y, heading: 0, length: 12, width: lanes * LANE_WIDTH }, [{ x: 8, y }], floor);
  for (let p = 0; p < people; p += 1) queue.join(p, 0);
  return queue;
};
const spot: LineSpot = { x: 0, y: 0, dx: 0, dy: 0 };
/** Where each person stands, as People places them: as much line ahead as those before them take. */
const places = (queue: ServiceQueue): [number, number][] =>
  queue.line.map((p, i) => {
    queue.spotAt(i * SPACING, spot, p);
    return [spot.x, spot.y];
  });
/** A hall round the line; a corridor 3 m wide from behind its ropes; a room at the corridor's end, its only way on. */
const deadEnd: readonly Rect[] = [[-8, -10.6, 12, 5.4], [-31, -1.5, -7, 1.5], [-46, -8, -30, 8]];

describe('a line past its ropes', () => {
  it('stands in one file out of the entrance and along the walls, never beside itself, ahead of its ropes or off the floor', () => {
    // Lines of an even number of lanes, joined at the front beside the head, and of an odd number,
    // joined at the back; in a hall with a corridor 5.5 m wide out of its back corner, which a file
    // kept only 3 m off itself went up and came back down beside itself.
    const hall: readonly Rect[] = [[-20, -8, 12, 8], [-20, -8, -14.5, 40]];
    for (const lanes of [4, 5]) {
      const queue = line(lanes, 0, on(hall));
      const file: [number, number][] = [];
      // From a step out of the entrance, where it leaves the ropes.
      for (let d = queue.roped + LANE_WIDTH / 2 + 0.05; d < queue.roped + queue.tailRoom; d += SPACING / 2) {
        queue.spotAt(d, spot);
        file.push([spot.x, spot.y]);
      }
      // Back through the hall and up the corridor.
      expect(queue.tailRoom, `${lanes} lanes`).toBeGreaterThan(50);
      expect(file.some(([, y]) => y > 30), `${lanes} lanes`).toBe(true);
      for (const [i, [x, y]] of file.entries()) {
        expect(on(hall)(x, y) && on(hall)(x, y + TAIL_SIDE) && on(hall)(x, y - TAIL_SIDE), `${lanes} lanes, ${x.toFixed(1)},${y.toFixed(1)}`).toBe(true);
        expect(queue.inside(x, y), `${lanes} lanes, ${x.toFixed(1)},${y.toFixed(1)}`).toBe(false);
        expect(x, `${lanes} lanes`).toBeLessThan(6 + 0.6 + 1e-9);
        if (i) expect(Math.hypot(x - file[i - 1][0], y - file[i - 1][1])).toBeLessThan(SPACING / 2 + 1e-9);
        // One file: nobody with more than 10 m of line between them stands within 4.5 m, a second
        // file beside it as a line with no ropes between does not stand.
        for (let j = 0; j + 20 / SPACING < i; j += 1) expect(Math.hypot(x - file[j][0], y - file[j][1]), `${lanes} lanes, ${x.toFixed(1)},${y.toFixed(1)}`).toBeGreaterThan(4.5);
      }
    }
  });

  it('keeps along the walls of an open hall, not winding round it', () => {
    // A hall 60 m square with the line in its middle: straight back from the entrance to the far
    // wall, then along the walls; on 6 December, held only off itself, it wound inwards in turns
    // 3 m apart, files side by side with nothing roping them.
    const hall: readonly Rect[] = [[-40, -30, 20, 30]];
    const queue = line(5, 0, on(hall));
    const nearWall = (x: number, y: number): number => Math.min(x + 40, 20 - x, y + 30, 30 - y);
    let first = true;
    for (let d = queue.roped + 2; d < queue.roped + queue.tailRoom; d += SPACING) {
      queue.spotAt(d, spot);
      // Out on its first stretch until it comes to the wall behind.
      if (first && nearWall(spot.x, spot.y) > 2) continue;
      first = false;
      expect(nearWall(spot.x, spot.y), `${spot.x.toFixed(1)},${spot.y.toFixed(1)}`).toBeLessThan(TAIL_SIDE + 1.2 + 0.5);
    }
    expect(first).toBe(false);
    expect(queue.tailRoom).toBeGreaterThan(60);
  });

  it('bunches up round the file\'s end where the floor has no more room, drifting forward as the line moves up', () => {
    // Out of the hall by a corridor into a room with no way on: the file runs back along the
    // corridor and round the room's walls, and the rest bunch up in the room. Each of them keeps
    // their own way out from the file's end and only comes nearer as the line moves, so the crowd
    // drifts forward and its people stand still between steps up: on 1 December, filled in order,
    // they walked 75 m a minute each across it, through a shop's glass and gondolas beside it.
    const queue = line(5, -2.6, on(deadEnd), 250);
    const inCrowd = (i: number): boolean => i * SPACING > queue.roped + queue.tailRoom + 0.01;
    let before = places(queue);
    expect(queue.line.filter((_, i) => inCrowd(i)).length).toBeGreaterThan(80);
    // On the floor, in the room or the corridor to it, not back in the hall, and off the file.
    const file: [number, number][] = [];
    for (let d = queue.roped; d <= queue.roped + queue.tailRoom; d += 0.1) {
      queue.spotAt(d, spot);
      file.push([spot.x, spot.y]);
    }
    for (const [i, [x, y]] of before.entries()) {
      if (!inCrowd(i)) continue;
      expect(on(deadEnd)(x, y) && x < -8, `${x.toFixed(1)},${y.toFixed(1)}`).toBe(true);
      expect(Math.min(...file.map(([fx, fy]) => Math.hypot(fx - x, fy - y))), `${x.toFixed(1)},${y.toFixed(1)}`).toBeGreaterThan(0.6 - 0.06);
    }
    let moves = 0;
    let longest = 0;
    let walked = 0;
    for (let t = 0; t < 100; t += 1) {
      // The head is served and gone: everyone moves up a place.
      const ids = [...queue.line];
      queue.leave(queue.line[0]);
      const after = places(queue);
      // In the crowd before and after: the one at its front steps out of it, to the file's end.
      for (let i = 1; i < ids.length; i += 1) {
        if (!inCrowd(i) || !inCrowd(i - 1)) continue;
        moves += 1;
        const step = Math.hypot(after[i - 1][0] - before[i][0], after[i - 1][1] - before[i][1]);
        longest = Math.max(longest, step);
        walked += step;
      }
      before = after;
    }
    expect(moves).toBeGreaterThan(5_000);
    // A step up is some centimetres on the whole, and a few metres at the most, where the corridor
    // squeezes those beside the file; filled in order, people crossed the crowd at each.
    expect(walked / moves).toBeLessThan(0.25);
    expect(longest).toBeLessThan(3.5);
  });

  it('bunches up on the file\'s own side of a wall, never on floor that is across one from its end', () => {
    // The same hall and corridor, but the corridor's sides are thin walls with floor beyond them,
    // as a concourse has a room either side of a passage: the file runs up the passage to its
    // end, and the rest bunch up there. Until 8 December a place in the crowd had only to be on
    // the floor: where Checkpoint A's file ends between two walls, the crowd past it stood in the
    // hall beyond one of them, and each went on to the file through the wall when it was theirs.
    const floor: readonly Rect[] = [[-8, -10.6, 12, 5.4], [-31, -9, -7, 9]];
    const walls = new Obstacles();
    for (const [x0, y0, x1, y1] of [[-31, 1.5, -7.9, 1.5], [-31, -1.5, -7.9, -1.5], [-31, -1.5, -31, 1.5]]) walls.add(x0, y0, x1, y1);
    const queue = new ServiceQueue({ x: 0, y: -2.6, heading: 0, length: 12, width: 5 * LANE_WIDTH }, [{ x: 8, y: -2.6 }], on(floor));
    queue.blocked = (x0, y0, x1, y1) => walls.crosses(x0, y0, x1, y1);
    for (let p = 0; p < 250; p += 1) queue.join(p, 0);
    const inCrowd = (i: number): boolean => i * SPACING > queue.roped + queue.tailRoom + 0.01;
    const stood = places(queue);
    queue.spotAt(queue.roped + queue.tailRoom, spot);
    const [ex, ey] = [spot.x, spot.y];
    // The file went up the passage, and there is a crowd past its end.
    expect(ex).toBeLessThan(-20);
    expect(Math.abs(ey)).toBeLessThan(1.5);
    let crowd = 0;
    let beyond = 0;
    for (const [i, [x, y]] of stood.entries()) {
      if (!inCrowd(i)) continue;
      crowd += 1;
      expect(on(floor)(x, y), `${x.toFixed(1)},${y.toFixed(1)}`).toBe(true);
      if (walls.crosses(ex, ey, x, y)) beyond += 1;
    }
    expect(crowd).toBeGreaterThan(60);
    expect(beyond).toBe(0);
  });

  it('asks the floor about a place again only once the line ahead has moved, however often the place is asked for', () => {
    // Everyone's place is asked for at every step of the airport. On 1 December that asked the
    // floor about every place in the crowd every time, and for someone with none of their own ways
    // out on the floor about all 55 of those: half of what a day asked of the floor, and a sixth
    // of its run. The file is traced once.
    let asked = 0;
    const queue = line(5, -2.6, (x, y) => {
      asked += 1;
      return on(deadEnd)(x, y);
    });
    const first = places(queue);
    const once = asked;
    for (let again = 0; again < 20; again += 1) expect(places(queue)).toEqual(first);
    expect(asked).toBe(once);
    // The head is served and gone: everyone has less line ahead, and each place in the crowd is
    // asked about anew; the file's are not.
    queue.leave(queue.line[0]);
    const moved = places(queue);
    const more = asked - once;
    expect(more).toBeGreaterThan(0);
    for (let again = 0; again < 20; again += 1) expect(places(queue)).toEqual(moved);
    expect(asked - once).toBe(more);
  });
});
