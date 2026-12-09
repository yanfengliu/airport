// Whole-class non-overlap invariant for everything drawn inside SFO's terminals (owner report,
// 2026-12-07: Customs G passport booths and passengers sliced through DFS Duty Free on Departures,
// and concourse fixtures/gate seats/ropes overlapped mapped shops, lounges, restrooms and walls).
//
// Holds across the entire airport:
// 1. Customs A and G live on their true SFO Arrivals / FIS level (FLOOR.arrivals, Level 2),
//    aligned with Primary screening A/G and unobstructed by Level 3 Departures shops.
// 2. No two fittings overlap in plan on the same cutaway view and slab height.
// 3. No concourse/service fitting (desk, booth, xray, scanner, arch, bins, idstand, kiosk, board, podium,
//    reader, ticketmachine, servicedesk, exitdesk) stands inside or crosses any mapped room
//    (shop, café, lounge or restroom) or crosses any indoor wall on the same cutaway view & height.
// 4. No gate seat and no queue rope lies inside any mapped room on the same cutaway view & height.

import { describe, expect, it } from 'vitest';
import { Sim } from '../src/sim/sim.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { insidePolygon, orient, type FittingKind } from '../src/sim/terminal/fittings.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

type Pt = readonly [number, number];

function obbCorners(x: number, y: number, heading: number, halfL: number, halfW: number): [Pt, Pt, Pt, Pt] {
  const c = Math.cos(heading);
  const s = Math.sin(heading);
  return [
    [x + c * halfL - s * halfW, y + s * halfL + c * halfW],
    [x + c * halfL + s * halfW, y + s * halfL - c * halfW],
    [x - c * halfL + s * halfW, y - s * halfL - c * halfW],
    [x - c * halfL - s * halfW, y - s * halfL + c * halfW],
  ];
}

function segCross(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const cross = (p: Pt, q: Pt, r: Pt): number => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

function obbOverlap(
  a: { x: number; y: number; heading: number; length: number; width: number },
  b: { x: number; y: number; heading: number; length: number; width: number },
  eps = 0.05,
): boolean {
  const ca = obbCorners(a.x, a.y, a.heading, Math.max(0.01, a.length / 2 - eps), Math.max(0.01, a.width / 2 - eps));
  const cb = obbCorners(b.x, b.y, b.heading, Math.max(0.01, b.length / 2 - eps), Math.max(0.01, b.width / 2 - eps));
  for (const poly of [ca, cb]) {
    for (let i = 0; i < 4; i += 1) {
      const p = poly[i];
      const q = poly[(i + 1) % 4];
      const nx = -(q[1] - p[1]);
      const ny = q[0] - p[0];
      let aMin = Infinity, aMax = -Infinity, bMin = Infinity, bMax = -Infinity;
      for (let k = 0; k < 4; k += 1) {
        const va = ca[k][0] * nx + ca[k][1] * ny;
        const vb = cb[k][0] * nx + cb[k][1] * ny;
        if (va < aMin) aMin = va;
        if (va > aMax) aMax = va;
        if (vb < bMin) bMin = vb;
        if (vb > bMax) bMax = vb;
      }
      if (aMax <= bMin || bMax <= aMin) return false;
    }
  }
  return true;
}

const layout = loadLayoutFromDisk();
const sim = new Sim(layout, { seed: 7, startTime: 8 * 3600, people: true });
const terminals = sim.terminals!;
const plan = terminals.plan;
const fittings = terminals.fittings;

const cutaway = (floor: number): 'arrivals' | 'departures' => (floor === FLOOR.arrivals ? 'arrivals' : 'departures');

const CONCOURSE_KINDS = new Set<FittingKind>([
  'desk', 'booth', 'xray', 'scanner', 'arch', 'bins', 'idstand', 'kiosk', 'board', 'podium', 'reader', 'ticketmachine', 'servicedesk', 'exitdesk',
]);

describe('terminal models never overlap each other, rooms or walls', () => {
  it('places Customs A and G on SFO Arrivals (Level 2 FIS), aligned with their Primary screening rooms and clear of Departures shops', () => {
    expect(plan.customs.size).toBe(2);
    for (const letter of ['A', 'G']) {
      const place = plan.customs.get(letter)!;
      expect(place.floor, `Customs ${letter} floor`).toBe(FLOOR.arrivals);
      const room = layout.terminals.areas[place.room];
      expect(plan.mappedFloors.rooms[place.room], `Customs ${letter} mapped floor`).toBe('arrivals');
      const frame = orient(room.poly);
      const longAxis = Math.atan2(frame.uy, frame.ux);
      // Booth row runs along the Primary screening hall's long axis (heading is perpendicular to it).
      const perp = Math.abs(Math.cos(place.heading - longAxis));
      expect(perp, `Customs ${letter} heading perpendicular to Primary screening room`).toBeLessThan(0.05);
      const q = terminals.queues.get(place.id)!;
      expect(q.shape.width, `Customs ${letter} full unobstructed rope width`).toBeGreaterThanOrEqual(40);
      expect(q.roped, `Customs ${letter} roped queue length`).toBeGreaterThan(750);
    }
    // DFS Duty Free is on Departures (Level 3), directly above Primary queueing G, with zero booths on its cutaway.
    const dfsIndex = layout.terminals.areas.findIndex((a) => a.name === 'DFS Duty Free');
    expect(dfsIndex).toBeGreaterThanOrEqual(0);
    expect(plan.mappedFloors.rooms[dfsIndex]).toBe('departures');
    const dfsPoly = layout.terminals.areas[dfsIndex].poly;
    const boothsInDfs = fittings.items.filter(
      (f) => f.kind === 'booth' && cutaway(f.floor) === 'departures' && insidePolygon(dfsPoly, f.x, f.y),
    );
    expect(boothsInDfs).toEqual([]);
  });

  it('has zero fitting-vs-fitting overlaps on the same cutaway floor and height', () => {
    const items = fittings.items;
    expect(items.length).toBeGreaterThan(1000);
    const hits: string[] = [];
    for (let i = 0; i < items.length; i += 1) {
      const a = items[i];
      const ca = cutaway(a.floor);
      const ha = plan.heightAt(a.floor, a.x, a.y);
      for (let j = i + 1; j < items.length; j += 1) {
        const b = items[j];
        if (cutaway(b.floor) !== ca) continue;
        if ((a.x - b.x) ** 2 + (a.y - b.y) ** 2 > 100) continue;
        if (Math.abs(ha - plan.heightAt(b.floor, b.x, b.y)) > 0.5) continue;
        if (obbOverlap(a, b, 0.05)) {
          hits.push(`${a.kind}@(${a.x.toFixed(1)},${a.y.toFixed(1)},f${a.floor}) vs ${b.kind}@(${b.x.toFixed(1)},${b.y.toFixed(1)},f${b.floor})`);
        }
      }
    }
    expect(hits).toEqual([]);
  });

  it('places no concourse or service fitting inside or across any mapped shop, café, lounge or restroom', () => {
    const hits: string[] = [];
    for (const item of fittings.items) {
      if (!CONCOURSE_KINDS.has(item.kind)) continue;
      const ic = cutaway(item.floor);
      const ih = plan.heightAt(item.floor, item.x, item.y);
      const corners = obbCorners(item.x, item.y, item.heading, item.length / 2, item.width / 2);
      const pts: Pt[] = [[item.x, item.y], ...corners];
      for (const r of fittings.rooms) {
        if (cutaway(r.floor) !== ic) continue;
        const area = layout.terminals.areas[r.room];
        const rh = plan.heightAt(r.floor, area.poly.outer[0], area.poly.outer[1]);
        if (Math.abs(ih - rh) > 0.5) continue;
        let hit = pts.some(([px, py]) => insidePolygon(area.poly, px, py));
        if (!hit) {
          const ring = area.poly.outer;
          for (let e = 0, prev = ring.length - 2; e < ring.length && !hit; prev = e, e += 2) {
            const ra: Pt = [ring[prev], ring[prev + 1]];
            const rb: Pt = [ring[e], ring[e + 1]];
            for (let k = 0; k < 4; k += 1) {
              if (segCross(corners[k], corners[(k + 1) % 4], ra, rb)) {
                hit = true;
                break;
              }
            }
          }
        }
        if (hit) hits.push(`${item.kind}@(${item.x.toFixed(1)},${item.y.toFixed(1)},f${item.floor}) in ${area.kind} #${r.room} ${area.name ?? ''}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it('places no concourse or service fitting across any indoor wall', () => {
    const hits: string[] = [];
    for (const item of fittings.items) {
      if (!CONCOURSE_KINDS.has(item.kind)) continue;
      const ic = cutaway(item.floor);
      const ih = plan.heightAt(item.floor, item.x, item.y);
      const corners = obbCorners(item.x, item.y, item.heading, item.length / 2 - 0.05, item.width / 2 - 0.05);
      for (let wi = 0; wi < plan.walls.length; wi += 1) {
        const w = plan.walls[wi];
        if (w.floor !== ic) continue;
        let hit = false;
        for (let k = 2; k < w.pts.length && !hit; k += 2) {
          const a: Pt = [w.pts[k - 2], w.pts[k - 1]];
          const b: Pt = [w.pts[k], w.pts[k + 1]];
          if (Math.abs(ih - plan.levelHeightAt(w.floor, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2)) > 0.5) continue;
          for (let c = 0; c < 4; c += 1) {
            if (segCross(corners[c], corners[(c + 1) % 4], a, b)) {
              hit = true;
              break;
            }
          }
        }
        if (hit) hits.push(`${item.kind}@(${item.x.toFixed(1)},${item.y.toFixed(1)},f${item.floor}) crosses wall #${wi}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it('places no gate seats and no queue ropes inside any mapped shop, café, lounge or restroom', () => {
    const seatHits: string[] = [];
    let checkedSeats = 0;
    for (const g of fittings.groups) {
      if (g.kind !== 'gate') continue;
      const gc = cutaway(g.floor);
      for (let k = 0; k < g.count; k += 1) {
        checkedSeats += 1;
        const sx = fittings.seats[(g.first + k) * 3];
        const sy = fittings.seats[(g.first + k) * 3 + 1];
        const sh = plan.heightAt(g.floor, sx, sy);
        for (const r of fittings.rooms) {
          if (cutaway(r.floor) !== gc) continue;
          const area = layout.terminals.areas[r.room];
          const rh = plan.heightAt(r.floor, area.poly.outer[0], area.poly.outer[1]);
          if (Math.abs(sh - rh) > 0.5) continue;
          if (insidePolygon(area.poly, sx, sy)) seatHits.push(`seat@(${sx.toFixed(1)},${sy.toFixed(1)}) in ${area.kind} #${r.room} ${area.name ?? ''}`);
        }
      }
    }
    expect(checkedSeats).toBeGreaterThan(2000);
    expect(seatHits).toEqual([]);

    const ropeHits: string[] = [];
    expect(fittings.ropes.length).toBeGreaterThan(200);
    for (const rope of fittings.ropes) {
      const rc = cutaway(rope.floor);
      for (const r of fittings.rooms) {
        if (cutaway(r.floor) !== rc) continue;
        const area = layout.terminals.areas[r.room];
        const rh = plan.heightAt(r.floor, area.poly.outer[0], area.poly.outer[1]);
        for (let k = 0; k < rope.pts.length; k += 2) {
          const rx = rope.pts[k];
          const ry = rope.pts[k + 1];
          if (Math.abs(plan.heightAt(rope.floor, rx, ry) - rh) > 0.5) continue;
          if (insidePolygon(area.poly, rx, ry)) {
            ropeHits.push(`rope(f${rope.floor})@(${rx.toFixed(1)},${ry.toFixed(1)}) in ${area.kind} #${r.room} ${area.name ?? ''}`);
            break;
          }
        }
      }
    }
    expect(ropeHits).toEqual([]);
  });
});
