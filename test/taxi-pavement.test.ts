import { expect, it } from 'vitest';
import type { Airfield, TaxiEdge } from '../src/shared/layout.ts';
import { taxiCorners, taxiEdge, taxiEdgeMask, taxiFillets, taxiJoins } from '../src/render/taxi-pavement.ts';
import { airfieldMeshes } from '../src/render/static/airfield.ts';
import { pavement } from '../tools/visual/aircraft-pavement.ts';

function field(points: number[][], connections: number[][]): Airfield {
  return {
    nodes: points.map(([x,y]) => ({ x, y })),
    edges: connections.map(([a,b,...via]): TaxiEdge => {
      const pts = [...points[a], ...via, ...points[b]];
      let len = 0;
      for (let i = 2; i < pts.length; i += 2) len += Math.hypot(pts[i] - pts[i-2], pts[i+1] - pts[i-1]);
      return { kind: 'twy', pts, len, a, b };
    }),
    runways: [], aprons: [], stands: [], helipads: [], stopways: [], tower: [0,0],
  };
}

it('closes only the gap between square ends and leaves dead ends and shoulders distinct', () => {
  const f = field([[-80,0],[0,0],[0,90]], [[0,1],[1,2]]);
  let joins = 0;
  taxiJoins(f, (x,y,start,end) => {
    expect([x,y]).toEqual([0,0]);
    expect(end - start).toBeCloseTo(Math.PI / 2, 6);
    joins++;
  });
  expect(joins).toBe(1);
  const at = pavement(f);
  // Renderer Z points south. The south-east sector is the only gap.
  expect(at(6,6)).toBe('pavement');
  expect(at(10,10)).toBe('shoulder');
  expect(at(18,18)).toBe('uncovered');
  expect(at(-81,0)).toBe('uncovered');
  expect(at(0,-91)).toBe('uncovered');
  expect(taxiFillets(f).size).toBe(0);
});

it('tapers only the inside of a curved junction and places the blue edge line on its actual mitres', () => {
  for (const side of [1,-1] as const) {
    const f = field([[0,0],[40,side*40],[-60,0],[0,-side*70],[40,side*100],[100,side*40]], [
      [0,1,15.3,side*3,28.3,side*11.7,37,side*24.7], [2,0], [3,0], [1,4], [1,5],
    ]);
    const e = f.edges[0];
    const all = taxiFillets(f);
    expect(all.size).toBe(1);
    const { lefts, rights } = all.get(e)!;
    const [inside, outside] = side > 0 ? [lefts, rights] : [rights, lefts];
    expect(outside).toEqual([11.5,11.5,11.5,11.5,11.5]);
    expect([inside[0], inside[4]]).toEqual([11.5,11.5]);
    expect(inside[2]).toBeGreaterThan(inside[1]);
    expect(inside[1]).toBeGreaterThan(11.5);
    expect(Math.max(...inside)).toBeLessThanOrEqual(14);
    const edge = taxiEdge(e.pts, inside, side);
    const mesh = airfieldMeshes(f).taxi.build();
    const positions = mesh.getAttribute('position');
    for (let i = 0; i < edge.length; i += 2) {
      let gap = Infinity;
      for (let j = 0; j < positions.count; j++) {
        gap = Math.min(gap, Math.hypot(edge[i] - positions.getX(j), edge[i+1] + positions.getZ(j)));
      }
      expect(gap).toBeLessThan(1e-5);
    }
    mesh.dispose();
    f.edges.pop();
    expect(taxiFillets(f).size).toBe(0);
  }
});

it('rounds the inner pavement between near-perpendicular strips without extending the shoulder', () => {
  const f = field([[-90,0],[0,0],[90,0],[0,-90],[0,90]], [[0,1],[1,2],[3,1],[1,4]]);
  const corners = taxiCorners(f);
  expect(corners).toHaveLength(4);
  const at = pavement(f);
  const inside = taxiEdgeMask(f, taxiFillets(f));
  for (const sx of [-1,1]) for (const sy of [-1,1]) {
    expect(at(sx*12.5, sy*12.5)).toBe('pavement');
    expect(at(sx*14.1, sy*14.1)).toBe('shoulder');
    expect(at(sx*20.1, sy*20.1)).toBe('uncovered');
    expect(inside(sx*11.5, sy*8)).toBe(true);
    expect(inside(sx*11.5, sy*30)).toBe(false);
  }
});
