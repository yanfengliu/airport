// No road runs through a floor people walk on. Where a road passes under a terminal's walking
// floor there is room over its paving for the tallest vehicle and the slab; where it passes over
// one there is headroom under its deck; it is never in between. The roads that cross under the
// International Terminal's hall at the ground ran through the hall's arrivals floor, a storey lower
// than the hall's arrivals level really is (docs/learning/defect-register.md, 2026-12-03); raised,
// the tops of the two ramps that climb under it still came up through it, the airside roads that
// cross the domestic ground floors ran across their floors, and the outer edge of the domestic
// departures roads ran under the edge of their check-in floors.
//
// The paving is taken here as the layout has it, all its width, and the heights are the test's own:
// the plan and the drawing keep to src/shared/paving.ts, and this checks them against what it says.
// A walker stands up to a metre or so off the middle of its cell, so a walkable cell's middle is
// half a cell clear of the paving; and nothing drawn inside, lying flat or standing, floor, wall or
// glass, is where a vehicle on the road or the road's deck would meet it.

import * as THREE from 'three';
import { expect, it, vi } from 'vitest';
import { buildInteriors } from '../src/render/static/interiors.ts';
import { roadWidth } from '../src/shared/road-spec.ts';
import { Sim } from '../src/sim/sim.ts';
import { insidePolygon } from '../src/sim/terminal/fittings.ts';
import { standInCanvases } from './helpers/canvas.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

/** Least height from a road's paving up to a walking floor over it: 4.1 m for a vehicle and 0.4 m of slab. */
const UNDER = 4.5;
/** The tallest vehicle on the roads, and the depth of a road's deck as it is drawn, metres. */
const VEHICLE = 4.1;
const DECK = 1.3;
/** Least height from a walking floor up to a road's paving over it: 2.4 m of headroom under the deck. */
const OVER = 2.4 + DECK;
/** How far a walkable cell's middle is from the paving, at least, metres: half a cell, as a walker stands up to a metre or so off it. */
const WALK = 1.25;

const layout = loadLayoutFromDisk();
const terminals = new Sim(layout, { seed: 7, startTime: 8 * 3600, people: true }).terminals!;
const plan = terminals.plan;
const buildings = layout.terminals.buildings;
const named = (x: number, y: number): string => {
  const inside = buildings.find((b) => insidePolygon(b.poly, x, y));
  return inside ? inside.name || `building ${inside.id}` : 'outside the buildings';
};

/** Every point of every road's paving, about half a metre apart, with its height. */
function* pavingPoints(): Generator<{ x: number; y: number; z: number; road: string }> {
  for (const e of layout.roads.edges) {
    const half = roadWidth(e) / 2;
    const p = e.pts;
    const road = e.name ?? `unnamed ${e.cls} road`;
    for (let i = 0; i + 5 < p.length; i += 3) {
      const [ax, ay, az, bx, by, bz] = [p[i], p[i + 1], p[i + 2], p[i + 3], p[i + 4], p[i + 5]];
      const long = Math.hypot(bx - ax, by - ay);
      if (long < 1e-6) continue;
      const [ux, uy] = [(bx - ax) / long, (by - ay) / long];
      const along = Math.ceil(long / 0.5);
      const across = Math.ceil((2 * half) / 0.5);
      for (let k = 0; k <= along; k += 1) {
        const t = k / along;
        for (let j = 0; j <= across; j += 1) {
          const side = -half + (2 * half * j) / across;
          yield { x: ax + (bx - ax) * t - uy * side, y: ay + (by - ay) * t + ux * side, z: az + (bz - az) * t, road };
        }
      }
    }
  }
}

it('runs no road through a walking floor of any terminal, over every floor', () => {
  const through = new Map<string, { cells: Set<number>; low: number; high: number; floorZ: Set<number> }>();
  let looked = 0;
  plan.grids.forEach((grid, floor) => {
    for (const e of layout.roads.edges) {
      // The paving as it is drawn and driven: where the lanes are put (road-fit.ts), all its width.
      const half = roadWidth(e) / 2;
      const p = e.pts;
      for (let i = 0; i + 5 < p.length; i += 3) {
        const [ax, ay, az, bx, by, bz] = [p[i], p[i + 1], p[i + 2], p[i + 3], p[i + 4], p[i + 5]];
        const dx = bx - ax, dy = by - ay, long = dx * dx + dy * dy || 1;
        // Every walkable cell whose middle lies on this stretch of paving, or within half a cell of it.
        const reach = half + WALK;
        const c0 = Math.max(0, Math.floor((Math.min(ax, bx) - reach - grid.x0) / grid.cell));
        const c1 = Math.min(grid.cols - 1, Math.floor((Math.max(ax, bx) + reach - grid.x0) / grid.cell));
        const r0 = Math.max(0, Math.floor((Math.min(ay, by) - reach - grid.y0) / grid.cell));
        const r1 = Math.min(grid.rows - 1, Math.floor((Math.max(ay, by) + reach - grid.y0) / grid.cell));
        for (let r = r0; r <= r1; r += 1) for (let c = c0; c <= c1; c += 1) {
          const id = grid.index[r * grid.cols + c];
          if (id < 0) continue;
          const x = grid.x0 + (c + 0.5) * grid.cell, y = grid.y0 + (r + 0.5) * grid.cell;
          const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / long));
          if (Math.hypot(x - ax - dx * t, y - ay - dy * t) > reach) continue;
          looked += 1;
          const z = az + (bz - az) * t, floorZ = plan.heights[floor][id];
          if (z <= floorZ - UNDER || z >= floorZ + OVER) continue;
          const key = `floor ${floor}, ${named(x, y)}: ${e.name ?? `unnamed ${e.cls} road`}`;
          const seen = through.get(key) ?? { cells: new Set<number>(), low: Infinity, high: -Infinity, floorZ: new Set<number>() };
          seen.cells.add(id);
          seen.low = Math.min(seen.low, z);
          seen.high = Math.max(seen.high, z);
          seen.floorZ.add(floorZ);
          through.set(key, seen);
        }
      }
    }
  });
  const found = [...through].map(([key, s]) => `${key}: ${s.cells.size} cells at ${[...s.floorZ].join(', ')} m, paving at ${s.low.toFixed(1)} to ${s.high.toFixed(1)} m`).sort();
  expect(found).toEqual([]);
  // The roads do pass under and over the floors, clear of them: the check has something to look at.
  expect(looked).toBeGreaterThan(3000);
}, 60_000);

it('stands glass between the floor and every road it stops short of, and walkers keep to their side of it', () => {
  // Whether the lines from a to b and from c to d cross.
  const side = (ax: number, ay: number, bx: number, by: number, x: number, y: number): number => Math.sign((bx - ax) * (y - ay) - (by - ay) * (x - ax));
  const cross = (a: number[], b: number[], c: number[], d: number[]): boolean => side(a[0], a[1], b[0], b[1], c[0], c[1]) * side(a[0], a[1], b[0], b[1], d[0], d[1]) < 0 && side(c[0], c[1], d[0], d[1], a[0], a[1]) * side(c[0], c[1], d[0], d[1], b[0], b[1]) < 0;
  const glass = (['arrivals', 'departures'] as const).map((level) => plan.roadside.filter((w) => w.floor === level).flatMap((w) => w.pts.slice(0, -2).flatMap((_, k) => (k % 2 ? [] : [[w.pts[k], w.pts[k + 1], w.pts[k + 2], w.pts[k + 3]]]))));
  const [noGlass, noObstacle] = [new Set<string>(), new Set<string>()];
  let looked = 0;
  plan.grids.forEach((grid, floor) => {
    const level = floor === 0 ? 0 : 1;
    const obstacles = terminals.people.obstacles![level];
    for (const e of layout.roads.edges) {
      const half = roadWidth(e) / 2;
      const p = e.pts;
      for (let i = 0; i + 5 < p.length; i += 3) {
        const [ax, ay, az, bx, by, bz] = [p[i], p[i + 1], p[i + 2], p[i + 3], p[i + 4], p[i + 5]];
        const dx = bx - ax, dy = by - ay, long = dx * dx + dy * dy || 1;
        // Every walkable cell within two cells of the paving's edge, from its middle to the nearest point of the edge.
        const reach = half + 2 * grid.cell;
        const c0 = Math.max(0, Math.floor((Math.min(ax, bx) - reach - grid.x0) / grid.cell));
        const c1 = Math.min(grid.cols - 1, Math.floor((Math.max(ax, bx) + reach - grid.x0) / grid.cell));
        const r0 = Math.max(0, Math.floor((Math.min(ay, by) - reach - grid.y0) / grid.cell));
        const r1 = Math.min(grid.rows - 1, Math.floor((Math.max(ay, by) + reach - grid.y0) / grid.cell));
        for (let r = r0; r <= r1; r += 1) for (let c = c0; c <= c1; c += 1) {
          const id = grid.index[r * grid.cols + c];
          if (id < 0) continue;
          const [x, y] = [grid.cx[id], grid.cy[id]];
          const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / long));
          const [fx, fy] = [ax + dx * t, ay + dy * t];
          const d = Math.hypot(x - fx, y - fy);
          if (d > reach || d < 1e-6) continue;
          const z = az + (bz - az) * t, floorZ = plan.heights[floor][id];
          if (z <= floorZ - UNDER || z >= floorZ + OVER) continue;
          // The edge of the paving nearest the cell's middle, where it is inside a building: outside, the building's own wall is between.
          const edge = [fx + ((x - fx) / d) * half, fy + ((y - fy) / d) * half];
          if (named(edge[0], edge[1]) === 'outside the buildings') continue;
          looked += 1;
          const key = `floor ${floor}, ${named(x, y)}: ${e.name ?? `unnamed ${e.cls} road`}`;
          if (!glass[level].some(([gx, gy, hx, hy]) => cross([x, y], edge, [gx, gy], [hx, hy]))) noGlass.add(key);
          if (!obstacles.crosses(x, y, edge[0], edge[1])) noObstacle.add(key);
        }
      }
    }
  });
  expect([...noGlass].sort()).toEqual([]);
  expect([...noObstacle].sort()).toEqual([]);
  expect(looked).toBeGreaterThan(500);
}, 60_000);

it('stands nothing where a road runs through the floor: no desk, seat, belt or rope', () => {
  // Every stretch of road, filed by the squares of 8 m its paving covers.
  const BUCKET = 8;
  const roads: { ax: number; ay: number; az: number; bx: number; by: number; bz: number; half: number; road: string }[] = [];
  const byBucket = new Map<string, number[]>();
  for (const e of layout.roads.edges) {
    const half = roadWidth(e) / 2;
    const p = e.pts;
    for (let i = 0; i + 5 < p.length; i += 3) {
      const s = roads.push({ ax: p[i], ay: p[i + 1], az: p[i + 2], bx: p[i + 3], by: p[i + 4], bz: p[i + 5], half, road: e.name ?? `unnamed ${e.cls} road` }) - 1;
      for (let bx = Math.floor((Math.min(p[i], p[i + 3]) - half) / BUCKET); bx <= Math.floor((Math.max(p[i], p[i + 3]) + half) / BUCKET); bx += 1) {
        for (let by = Math.floor((Math.min(p[i + 1], p[i + 4]) - half) / BUCKET); by <= Math.floor((Math.max(p[i + 1], p[i + 4]) + half) / BUCKET); by += 1) {
          const key = `${bx},${by}`;
          const list = byBucket.get(key);
          if (list) list.push(s);
          else byBucket.set(key, [s]);
        }
      }
    }
  }
  /** The road whose paving at (x, y) is too near a floor `h` metres up, if any. */
  const roadThrough = (x: number, y: number, h: number): string | null => {
    for (const s of byBucket.get(`${Math.floor(x / BUCKET)},${Math.floor(y / BUCKET)}`) ?? []) {
      const r = roads[s];
      const [dx, dy] = [r.bx - r.ax, r.by - r.ay];
      const long = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((x - r.ax) * dx + (y - r.ay) * dy) / long));
      if (Math.hypot(x - r.ax - dx * t, y - r.ay - dy * t) > r.half) continue;
      const z = r.az + (r.bz - r.az) * t;
      if (z > h - UNDER && z < h + OVER) return r.road;
    }
    return null;
  };
  const found: string[] = [];
  let looked = 0;
  /** Points over a rectangle on the floor, a quarter of a metre apart. */
  const over = (what: string, floor: number, x: number, y: number, heading: number, length: number, width: number): void => {
    const [ux, uy] = [Math.cos(heading), Math.sin(heading)];
    const h = plan.heightAt(floor, x, y);
    const [n, m] = [Math.max(1, Math.ceil(length / 0.25)), Math.max(1, Math.ceil(width / 0.25))];
    looked += 1;
    for (let i = 0; i <= n; i += 1) {
      for (let j = 0; j <= m; j += 1) {
        const [p, q] = [(i / n - 0.5) * length, (j / m - 0.5) * width];
        const road = roadThrough(x + ux * p - uy * q, y + uy * p + ux * q, h);
        if (road) {
          found.push(`${what} at ${x.toFixed(1)}, ${y.toFixed(1)}, ${named(x, y)}: ${road}`);
          return;
        }
      }
    }
  };
  const { fittings } = terminals;
  for (const f of fittings.items) over(f.kind, f.floor, f.x, f.y, f.heading, f.length, f.width);
  for (const c of fittings.carousels) over('carousel', c.floor, c.x, c.y, c.heading, c.length, c.width);
  for (const g of fittings.groups) {
    for (let k = g.first; k < g.first + g.count; k += 1) over(`${g.kind} seat`, g.floor, fittings.seats[k * 3], fittings.seats[k * 3 + 1], fittings.seats[k * 3 + 2], 0.5, 0.5);
  }
  for (const r of fittings.ropes) {
    for (let i = 0; i + 1 < r.pts.length; i += 2) over('rope post', r.floor, r.pts[i], r.pts[i + 1], 0, 0.3, 0.3);
  }
  for (const p of plan.places) over(`${p.name}`, p.floor, p.x, p.y, 0, 0.5, 0.5);
  expect(found.sort()).toEqual([]);
  expect(looked).toBeGreaterThan(15_000);
});

it('draws nothing inside, lying flat or standing, where a vehicle on a road or the road’s deck would meet it', () => {
  standInCanvases();
  let scene: ReturnType<typeof buildInteriors>;
  try {
    scene = buildInteriors(layout, terminals, new Map());
  } finally {
    vi.unstubAllGlobals();
  }
  // What is drawn of the floors and what stands on them: the slabs, the mapped rooms' floors over
  // them, the walls and the back-of-house rooms drawn with them, and the glass.
  const meshes: THREE.Mesh[] = [];
  for (const group of [scene.departures, scene.arrivals]) {
    group.traverse((o) => {
      if (o instanceof THREE.Mesh && !(o instanceof THREE.InstancedMesh) && /^interior-(up|down)-(floor|rooms-|walls|glass)/.test(o.name)) meshes.push(o);
    });
  }
  expect(meshes.map((m) => m.name)).toEqual(expect.arrayContaining(['interior-up-floor', 'interior-down-floor', 'interior-up-walls', 'interior-down-walls', 'interior-up-glass', 'interior-down-glass']));
  // Each triangle lying flat, filed by the squares of 8 m it covers; and each standing, by where it stands.
  const BUCKET = 8;
  const flat: { mesh: string; x: number[]; y: number[]; h: number }[] = [];
  const buckets = new Map<string, number[]>();
  const upright: { mesh: string; ax: number; ay: number; bx: number; by: number; lo: number; hi: number }[] = [];
  for (const mesh of meshes) {
    const p = mesh.geometry.getAttribute('position');
    const index = mesh.geometry.getIndex()!;
    for (let i = 0; i < index.count; i += 3) {
      const k = [0, 1, 2].map((j) => index.getX(i + j));
      const [x, y, h] = [k.map((v) => p.getX(v)), k.map((v) => -p.getZ(v)), k.map((v) => p.getY(v))];
      const area = Math.abs((x[1] - x[0]) * (y[2] - y[0]) - (x[2] - x[0]) * (y[1] - y[0]));
      if (area < 1e-9) {
        // Standing: the line it stands along, from the two corners furthest apart in plan.
        const pairs = [[0, 1], [1, 2], [0, 2]].map(([a, b]) => ({ a, b, d: Math.hypot(x[b] - x[a], y[b] - y[a]) })).sort((p, q) => q.d - p.d);
        const { a, b, d } = pairs[0];
        if (d > 1e-6 && Math.max(...h) - Math.min(...h) > 1e-6) upright.push({ mesh: mesh.name, ax: x[a], ay: y[a], bx: x[b], by: y[b], lo: Math.min(...h), hi: Math.max(...h) });
        continue;
      }
      if (Math.max(...h) - Math.min(...h) > 1e-6) continue;
      const t = flat.push({ mesh: mesh.name, x, y, h: h[0] }) - 1;
      for (let bx = Math.floor(Math.min(...x) / BUCKET); bx <= Math.floor(Math.max(...x) / BUCKET); bx += 1) {
        for (let by = Math.floor(Math.min(...y) / BUCKET); by <= Math.floor(Math.max(...y) / BUCKET); by += 1) {
          const key = `${bx},${by}`;
          const list = buckets.get(key);
          if (list) list.push(t);
          else buckets.set(key, [t]);
        }
      }
    }
  }
  expect(flat.length).toBeGreaterThan(10_000);
  expect(upright.length).toBeGreaterThan(10_000);
  const met = new Map<string, number>();
  const meet = (key: string): void => {
    met.set(key, (met.get(key) ?? 0) + 1);
  };
  // Lying flat: over every point of the paving.
  let under = 0;
  for (const { x, y, z, road } of pavingPoints()) {
    for (const t of buckets.get(`${Math.floor(x / BUCKET)},${Math.floor(y / BUCKET)}`) ?? []) {
      const tri = flat[t];
      const d = (tri.x[1] - tri.x[0]) * (tri.y[2] - tri.y[0]) - (tri.x[2] - tri.x[0]) * (tri.y[1] - tri.y[0]);
      const a = ((tri.x[1] - x) * (tri.y[2] - y) - (tri.x[2] - x) * (tri.y[1] - y)) / d;
      const b = ((tri.x[2] - x) * (tri.y[0] - y) - (tri.x[0] - x) * (tri.y[2] - y)) / d;
      if (a < 0 || b < 0 || 1 - a - b < 0) continue;
      under += 1;
      if (tri.h <= z - DECK || tri.h >= z + VEHICLE) continue;
      meet(`${tri.mesh} at ${tri.h.toFixed(2)} m, ${named(x, y)}: ${road} at ${z.toFixed(1)} m`);
    }
  }
  // Standing: every quarter metre along where it stands, over any stretch of paving.
  const roads: { ax: number; ay: number; az: number; bx: number; by: number; bz: number; half: number; road: string }[] = [];
  const byBucket = new Map<string, number[]>();
  for (const e of layout.roads.edges) {
    const half = roadWidth(e) / 2;
    const p = e.pts;
    for (let i = 0; i + 5 < p.length; i += 3) {
      const s = roads.push({ ax: p[i], ay: p[i + 1], az: p[i + 2], bx: p[i + 3], by: p[i + 4], bz: p[i + 5], half, road: e.name ?? `unnamed ${e.cls} road` }) - 1;
      for (let bx = Math.floor((Math.min(p[i], p[i + 3]) - half) / BUCKET); bx <= Math.floor((Math.max(p[i], p[i + 3]) + half) / BUCKET); bx += 1) {
        for (let by = Math.floor((Math.min(p[i + 1], p[i + 4]) - half) / BUCKET); by <= Math.floor((Math.max(p[i + 1], p[i + 4]) + half) / BUCKET); by += 1) {
          const key = `${bx},${by}`;
          const list = byBucket.get(key);
          if (list) list.push(s);
          else byBucket.set(key, [s]);
        }
      }
    }
  }
  let over = 0;
  for (const u of upright) {
    const n = Math.max(1, Math.ceil(Math.hypot(u.bx - u.ax, u.by - u.ay) / 0.25));
    for (let k = 0; k <= n; k += 1) {
      const [x, y] = [u.ax + ((u.bx - u.ax) * k) / n, u.ay + ((u.by - u.ay) * k) / n];
      for (const s of byBucket.get(`${Math.floor(x / BUCKET)},${Math.floor(y / BUCKET)}`) ?? []) {
        const r = roads[s];
        const [dx, dy] = [r.bx - r.ax, r.by - r.ay];
        const long = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((x - r.ax) * dx + (y - r.ay) * dy) / long));
        if (Math.hypot(x - r.ax - dx * t, y - r.ay - dy * t) >= r.half) continue;
        over += 1;
        const z = r.az + (r.bz - r.az) * t;
        if (u.hi <= z - DECK || u.lo >= z + VEHICLE) continue;
        meet(`${u.mesh} from ${u.lo.toFixed(2)} to ${u.hi.toFixed(2)} m, ${named(x, y)}: ${r.road} at ${z.toFixed(1)} m`);
      }
    }
  }
  expect([...met].map(([key, n]) => `${key}, ${n} points`).sort()).toEqual([]);
  // Floors and walls are drawn over and under the roads, clear of them, so the check has something to look at.
  expect(under).toBeGreaterThan(10_000);
  expect(over).toBeGreaterThan(1000);
}, 180_000);
