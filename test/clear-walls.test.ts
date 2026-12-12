// What stands on a floor (src/render/static/clear-walls.ts), on made-up floors and roads: a wall
// across the line between two heights of a floor stands on each at its own height, broken where
// the line is, to a centimetre; none of it stands where a road runs through the floor; and under a
// road's deck it is no taller than the room under the deck. The rooms' walls, the map's walls and
// the buildings' glass were each drawn at one height, their middle's, across the International
// Terminal's two departures heights, and a room's wall at its full height under a deck.

import { describe, expect, it } from 'vitest';
import { byHeight, standing } from '../src/render/static/clear-walls.ts';
import { DECK_THICKNESS, EDGE_GLASS, pavingOf } from '../src/shared/paving.ts';
import { roadWidth } from '../src/shared/road-spec.ts';
import type { RoadEdge } from '../src/shared/layout.ts';

const road = (...pts: number[]): Pick<RoadEdge, 'pts' | 'cls' | 'lanes' | 'back'> => ({ pts, cls: 'service', lanes: 2, back: 0 });

describe('a wall standing on a floor', () => {
  it('stands on each height of the floor it crosses, broken where the floor under it changes height, to a centimetre', () => {
    // A floor at 12.2 m north of a curve and 7.2 m south of it, as the hall's check-in and a
    // boarding area's gates on either side of the hall's edge. Broken where it crossed from one
    // half-metre square to another until 6 December, a wall stood up to a third of a metre over the
    // void beside a step or into the floor above it.
    const heightAt = (x: number, y: number): number => (y > 10 + 0.05 * x * x ? 12.2 : 7.2);
    for (const wall of [[-8, 0, 8, 30], [-8, 11.3, 8, 11.3], [1.3, -2, 1.3, 40]] as [number, number, number, number][]) {
      const pieces = byHeight(wall, heightAt);
      expect(pieces.length).toBeGreaterThan(1);
      // End to end, the wall whole.
      expect(pieces[0].wall.slice(0, 2)).toEqual(wall.slice(0, 2));
      expect(pieces[pieces.length - 1].wall.slice(2)).toEqual(wall.slice(2));
      for (let k = 1; k < pieces.length; k += 1) {
        expect(pieces[k].wall.slice(0, 2)).toEqual(pieces[k - 1].wall.slice(2));
        expect(pieces[k].h).not.toBe(pieces[k - 1].h);
      }
      // Every point of each piece more than a centimetre from its ends is over the floor at its height.
      for (const { wall: [x0, y0, x1, y1], h } of pieces) {
        const length = Math.hypot(x1 - x0, y1 - y0);
        for (let d = 0.01; d < length - 0.01; d += 0.0101) {
          const [x, y] = [x0 + ((x1 - x0) * d) / length, y0 + ((y1 - y0) * d) / length];
          expect(heightAt(x, y), `${x}, ${y}`).toBe(h);
        }
      }
    }
    // At one height all along, one piece.
    expect(byHeight([0, 0, 3.3, 1.7], () => 7.2)).toEqual([{ wall: [0, 0, 3.3, 1.7], h: 7.2 }]);
  });

  it('stops at a gallery edge and resumes only where there is floor again', () => {
    const paving = pavingOf([]);
    const pieces = standing([0, 0, 15, 0], x => x < 3.47 || x > 10.28 ? 7.2 : NaN, 3, paving);
    expect(pieces.map(p => p.h)).toEqual([7.2, 7.2]);
    expect(Math.abs(pieces[0].wall[2] - 3.47)).toBeLessThan(0.01);
    expect(Math.abs(pieces[1].wall[0] - 10.28)).toBeLessThan(0.01);
    expect(standing([0, 0, 15, 0], () => NaN, 3, paving)).toEqual([]);
  });

  it('stands only where the floor is, and under a road’s deck no taller than the room under it', () => {
    // A floor at 7.2 m; a road 5 m up across it at x = 20, too near it, and one on a deck whose
    // line is 11 m up across it at x = 50, far enough over it, its deck's underside 9.7 m up.
    const paving = pavingOf([road(20, -50, 5, 20, 50, 5), road(50, -50, 11, 50, 50, 11)]);
    const half = roadWidth(road()) / 2;
    const pieces = standing([0, 0, 80, 0], () => 7.2, 3, paving);
    expect(pieces.length).toBe(2);
    const [west, east] = pieces;
    // Stopped at the glass along the road through the floor, either side of it.
    expect(west.wall[2]).toBeGreaterThan(20 - half - EDGE_GLASS * 1.02);
    expect(west.wall[2]).toBeLessThan(20 - half - EDGE_GLASS + 1e-9);
    expect(east.wall[0]).toBeGreaterThan(20 + half + EDGE_GLASS - 1e-9);
    expect(east.wall[0]).toBeLessThan(20 + half + EDGE_GLASS * 1.02);
    expect(east.wall[2]).toBe(80);
    // West of it there is no deck over it: as tall as asked. East of it a deck crosses over it.
    expect(west.tall).toBe(3);
    expect(east.tall).toBeCloseTo(11 - DECK_THICKNESS - 7.2, 9);
    for (const p of pieces) expect(p.h).toBe(7.2);
  });
});
