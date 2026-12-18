// Wide right turns at divided junctions: an outer right turn from a wider short-link feeder onto
// a two-lane one-way exit lands in the rightmost lane (keeping articulated trucks and buses on the
// pavement and clear of adjacent walls), shares aligned through-lane eligibility, and enforces
// reciprocal crossing conflicts across both through lanes without tangling parallel through lanes.

import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/sim/config.ts';
import { RoadNet } from '../src/sim/roads/net.ts';
import { VehiclePoser, type Pose } from '../src/sim/roads/pose.ts';
import { RoadTraffic } from '../src/sim/roads/traffic.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { held, place } from './helpers/road-scenes.ts';

const layout = loadLayoutFromDisk();
const net = new RoadNet(layout.roads);
const poser = new VehiclePoser(net);

function boxClearance(
  ax: number, ay: number, ah: number, al: number, aw: number,
  bx: number, by: number, bh: number, bl: number, bw: number,
): number {
  const axes: [number, number][] = [
    [Math.cos(ah), Math.sin(ah)],
    [-Math.sin(ah), Math.cos(ah)],
    [Math.cos(bh), Math.sin(bh)],
    [-Math.sin(bh), Math.cos(bh)],
  ];
  const dx = bx - ax;
  const dy = by - ay;
  let maxGap = -Infinity;
  for (const [ux, uy] of axes) {
    const center = Math.abs(dx * ux + dy * uy);
    const ra = 0.5 * (al * Math.abs(Math.cos(ah) * ux + Math.sin(ah) * uy) + aw * Math.abs(-Math.sin(ah) * ux + Math.cos(ah) * uy));
    const rb = 0.5 * (bl * Math.abs(Math.cos(bh) * ux + Math.sin(bh) * uy) + bw * Math.abs(-Math.sin(bh) * ux + Math.cos(bh) * uy));
    maxGap = Math.max(maxGap, center - ra - rb);
  }
  return maxGap;
}

describe('wide right turns at divided junctions', () => {
  it('routes divided-junction wide right turns into the outer receiving lane with reciprocal crossing lists', () => {
    const crossed: { from: number; to: number }[] = [];
    for (const link of net.links) {
      for (const c of link.next) {
        if (!c.crossing) continue;
        const out = net.links[c.link];
        expect(out.lanes).toBe(2);
        expect(c.crossing.length).toBe(2);
        const [aId, bId] = out.prev;
        const otherId = aId === link.id ? bId : aId;
        const other = net.links[otherId];
        const otherConn = net.connection(otherId, out.id)!;
        expect(otherConn.crossing).toBeDefined();
        for (let lane = 0; lane < out.lanes; lane += 1) {
          const list = c.crossing[lane];
          for (let k = 0; k < other.lanes; k += 1) {
            expect(list.some((ap) => ap.link === otherId && ap.lane === k && ap.via[0] === out.id)).toBe(true);
          }
          // Parallel own lanes landing in a different lane remain independent.
          for (let k = 0; k < link.lanes; k += 1) {
            const lands = net.landingLane(c, k);
            const present = list.some((ap) => ap.link === link.id && ap.lane === k);
            expect(present).toBe(lands === lane);
          }
        }
        if (c.turn < -0.4) {
          expect(c.base).toBe(out.lanes - 1);
          crossed.push({ from: link.id, to: out.id });
        }
      }
    }
    expect(crossed.length).toBeGreaterThanOrEqual(4);
    for (const [from, to] of [[1833, 1030], [3032, 378], [1758, 2986], [2214, 2071]]) {
      const c = net.connection(from, to)!;
      expect(c.base, `${from}->${to}`).toBe(1);
      expect(c.crossing, `${from}->${to}`).toBeDefined();
    }
  });

  it('keeps an articulated truck or bus turning wide right clear of crossing cars in both through lanes', () => {
    const out = net.links[1030];
    const [aId, bId] = out.prev;
    const rightId = aId === 1833 ? aId : bId;
    const throughId = aId === 1833 ? bId : aId;
    const downId = out.next[0].link;
    const rightLink = net.links[rightId];
    const throughLink = net.links[throughId];
    const dt = CONFIG.dt;
    const poseA = {} as Pose;
    const poseB = {} as Pose;

    let worstClearance = Infinity;
    let pairsChecked = 0;

    for (const kind of ['truck', 'bus'] as const) {
      for (const throughLane of [0, 1]) {
        for (const rightLane of [0, rightLink.lanes - 1]) {
          for (const headway of [-6, -3, 0, 3, 6]) {
            for (const [vTurn, vCar] of [[4, 6], [6, 4]] as const) {
              const traffic = new RoadTraffic(net);
              const on = { net, traffic, roads: layout.roads, link: (k: number) => k, poser };
              const rDist = 15 - Math.max(headway, 0);
              const tDist = 15 + Math.min(headway, 0);
              const heavy = place(on, kind, [rightId, out.id, downId], rightLane, Math.max(0, rightLink.len - rDist), vTurn);
              const car = place(on, 'car', [throughId, out.id, downId], throughLane, Math.max(0, throughLink.len - tDist), vCar);
              traffic['readBends'](heavy);
              traffic['readBends'](car);

              const entered = new Set<number>();
              for (let step = 1; step <= 48; step += 1) {
                traffic.step(dt, step * dt);
                expect(traffic.overlaps()).toBe(0);
                if (heavy.link === out.id) entered.add(heavy.id);
                if (car.link === out.id) entered.add(car.id);
                if ((heavy.gone || heavy.link === downId) || (car.gone || car.link === downId)) {
                  if (entered.size === 2) break;
                  continue;
                }
                expect(held(heavy) || held(car)).toBe(false);
                for (let j = 1; j <= 5; j += 1) {
                  const pa = poser.pose(heavy, j / 5, poseA);
                  const pb = poser.pose(car, j / 5, poseB);
                  const gap = boxClearance(pa.x, pa.y, pa.heading, heavy.length, 2.5, pb.x, pb.y, pb.heading, car.length, 1.8);
                  worstClearance = Math.min(worstClearance, gap);
                }
              }
              expect(entered.size, `${kind} rLane=${rightLane} tLane=${throughLane} h=${headway} v=${vTurn}/${vCar}`).toBe(2);
              pairsChecked += 1;
            }
          }
        }
      }
    }
    expect(pairsChecked).toBe(80);
    expect(worstClearance).toBeGreaterThan(0.5);
  });
});
