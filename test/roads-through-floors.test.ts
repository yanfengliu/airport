// No road runs through a floor people walk on. Where a road passes under a terminal's walking
// floor there is room over its running surface for the tallest vehicle and the slab; where it
// passes over one there is headroom under its deck; it is never in between. The roads that cross
// under the International Terminal's hall at the ground ran through the hall's arrivals floor, a
// storey lower than the hall's arrivals level really is (docs/learning/defect-register.md,
// 2026-12-03); raised, the tops of the two ramps that climb under it still came up through it, the
// airside roads that cross the domestic ground floors ran across their floors, and the outer edge
// of the domestic departures roads ran under the edge of their check-in floors.
//
// The roads are taken here as they are drawn: every triangle of their running surfaces, as the
// renderer makes them (src/render/static/roads.ts), at the height it lays them, and the heights
// kept are the test's own. So the plan and the drawing, which keep to src/shared/paving.ts, are held
// to what is on the screen and not to the paving's own reckoning of it. A walker stands up to a
// metre or so off the middle of its cell, so a walkable cell's middle is half a cell clear of the
// surface; and nothing drawn inside, lying flat or standing, floor, wall or glass, is where a
// vehicle on the road or the road's deck would meet it.

import * as THREE from 'three';
import { expect, it, vi } from 'vitest';
import { buildInteriors } from '../src/render/static/interiors.ts';
import { buildRoads } from '../src/render/static/roads.ts';
import { buildTerminalShells } from '../src/render/static/terminals.ts';
import { facadeTextures } from '../src/render/textures.ts';
import { mappedBuildings } from '../src/render/world.ts';
import { bridgeLines } from '../src/shared/jet-bridge.ts';
import { pavingOf } from '../src/shared/paving.ts';
import { cuttings } from '../src/shared/road-cuttings.ts';
import { ELEVATED_FROM, pavedSides, roadWidth } from '../src/shared/road-spec.ts';
import { Sim } from '../src/sim/sim.ts';
import { insidePolygon } from '../src/sim/terminal/fittings.ts';
import { standInCanvases } from './helpers/canvas.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

/** Least height from a road's running surface up to a walking floor over it: 4.1 m for a vehicle and 0.4 m of slab. */
const UNDER = 4.5;
/** The tallest vehicle on the roads, metres. */
const VEHICLE = 4.1;
/** How far under a road's running surface the underside of its deck is drawn, at most: 1.3 m under its line, and the surface 0.12 m over it on a deck. */
const DECK = 1.3 + 0.12;
/** Least height from a walking floor up to the underside of a road's deck over it. */
const HEADROOM = 2.4;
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
/**
 * The road nearest a point, its place in the layout's list and its name, to say which it is: of
 * those about `z` metres up there when that is given, as where roads cross over each other the
 * nearest line may be another's.
 */
const roadAt = (x: number, y: number, z?: number): string => {
  let [best, name] = [Infinity, ''];
  layout.roads.edges.forEach((e, k) => {
    for (let i = 0; i + 5 < e.pts.length; i += 3) {
      const [ax, ay, az, bx, by, bz] = [e.pts[i], e.pts[i + 1], e.pts[i + 2], e.pts[i + 3], e.pts[i + 4], e.pts[i + 5]];
      const [dx, dy] = [bx - ax, by - ay];
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      if (z !== undefined && Math.abs(az + (bz - az) * t - z) > 0.5) continue;
      const d = Math.hypot(x - ax - dx * t, y - ay - dy * t);
      if (d < best) [best, name] = [d, `road ${k}, ${e.name ?? `unnamed ${e.cls}`}`];
    }
  });
  return name || (z === undefined ? 'no road' : roadAt(x, y));
};

/** The roads' running surfaces as they are drawn: each triangle as x, y and height at its three corners, nine numbers to a triangle. */
const surfaces: number[] = [];
{
  standInCanvases();
  let roads: THREE.Group;
  try {
    roads = buildRoads(layout.roads, () => false, cuttings(layout.roads, ELEVATED_FROM).ends);
  } finally {
    vi.unstubAllGlobals();
  }
  roads.traverse((o) => {
    // Not the casings beside the roads, nor the decks' sides and piers: the surfaces the vehicles drive on.
    if (!(o instanceof THREE.Mesh) || !o.name.startsWith('road-') || o.name === 'road-casing' || o.name === 'road-structures') return;
    expect(o.position.lengthSq(), o.name).toBe(0);
    const p = o.geometry.getAttribute('position');
    const index = o.geometry.getIndex()!;
    for (let i = 0; i < index.count; i += 1) surfaces.push(p.getX(index.getX(i)), -p.getZ(index.getX(i)), p.getY(index.getX(i)));
  });
}
const count = surfaces.length / 9;
/** Each triangle, filed by the squares of 8 m its box covers, `FILED` metres round. */
const BUCKET = 8;
const FILED = 6;
const filed = new Map<string, number[]>();
const boxes: number[] = [];
for (let t = 0; t < count; t += 1) {
  const s = surfaces.slice(t * 9, t * 9 + 9);
  const [x0, x1] = [Math.min(s[0], s[3], s[6]), Math.max(s[0], s[3], s[6])];
  const [y0, y1] = [Math.min(s[1], s[4], s[7]), Math.max(s[1], s[4], s[7])];
  boxes.push(x0, y0, x1, y1);
  for (let bx = Math.floor((x0 - FILED) / BUCKET); bx <= Math.floor((x1 + FILED) / BUCKET); bx += 1) {
    for (let by = Math.floor((y0 - FILED) / BUCKET); by <= Math.floor((y1 + FILED) / BUCKET); by += 1) {
      const key = `${bx},${by}`;
      const list = filed.get(key);
      if (list) list.push(t);
      else filed.set(key, [t]);
    }
  }
}
/** The triangles whose box, `reach` metres round (no more than `FILED`), holds a point. */
const surfacesNear = (x: number, y: number, reach: number): number[] =>
  (filed.get(`${Math.floor(x / BUCKET)},${Math.floor(y / BUCKET)}`) ?? []).filter((t) => x >= boxes[t * 4] - reach && x <= boxes[t * 4 + 2] + reach && y >= boxes[t * 4 + 1] - reach && y <= boxes[t * 4 + 3] + reach);

/** The part of a polygon (x, y, height by threes) where `f` of a corner is more than nothing, `f` even across it. */
function clip(poly: number[], f: (k: number) => number): number[] {
  const out: number[] = [];
  const n = poly.length / 3;
  for (let i = 0; i < n; i += 1) {
    const j = (i + 1) % n;
    const [fi, fj] = [f(i * 3), f(j * 3)];
    if (fi > 0) out.push(poly[i * 3], poly[i * 3 + 1], poly[i * 3 + 2]);
    if (fi > 0 !== fj > 0) {
      const t = fi / (fi - fj);
      for (let c = 0; c < 3; c += 1) out.push(poly[i * 3 + c] + (poly[j * 3 + c] - poly[i * 3 + c]) * t);
    }
  }
  return out;
}
/** The part of a triangle of road surface too near a floor `h` metres up: under it by less than room for a vehicle and the slab, or over it by less than headroom under its deck. */
function tooNear(t: number, h: number): number[] {
  const tri = surfaces.slice(t * 9, t * 9 + 9);
  const low = clip(tri, (k) => tri[k + 2] - (h - UNDER));
  return clip(low, (k) => h + HEADROOM + DECK - low[k + 2]);
}
/** The point of a convex polygon (x, y, height by threes) nearest (x, y), and how far it is: the point itself inside it. */
function nearest(poly: number[], x: number, y: number): [number, number, number] {
  const n = poly.length / 3;
  let [sign, best, bx, by] = [0, Infinity, x, y];
  let inside = true;
  for (let i = 0; i < n; i += 1) {
    const j = (i + 1) % n;
    const [ax, ay, cx, cy] = [poly[i * 3], poly[i * 3 + 1], poly[j * 3], poly[j * 3 + 1]];
    const [dx, dy] = [cx - ax, cy - ay];
    const turn = Math.sign(dx * (y - ay) - dy * (x - ax));
    if (turn !== 0) {
      if (sign === 0) sign = turn;
      else if (turn !== sign) inside = false;
    }
    const long = dx * dx + dy * dy;
    const t = long > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / long)) : 0;
    const d = Math.hypot(x - ax - dx * t, y - ay - dy * t);
    if (d < best) [best, bx, by] = [d, ax + dx * t, ay + dy * t];
  }
  return inside && n >= 3 ? [x, y, 0] : [bx, by, best];
}
/**
 * The height of a triangle of road surface at (x, y), if the point is on it, its edges and all, or
 * off it by no more than `slack` of it: what is drawn is kept to a few tenths of a millimetre.
 */
function heightIn(t: number, x: number, y: number, slack = 1e-6): number | null {
  const s = surfaces;
  const [ax, ay, ah, bx, by, bh, cx, cy, ch] = [s[t * 9], s[t * 9 + 1], s[t * 9 + 2], s[t * 9 + 3], s[t * 9 + 4], s[t * 9 + 5], s[t * 9 + 6], s[t * 9 + 7], s[t * 9 + 8]];
  const d = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
  if (Math.abs(d) < 1e-12) return null;
  const a = ((bx - x) * (cy - y) - (cx - x) * (by - y)) / d;
  const b = ((cx - x) * (ay - y) - (ax - x) * (cy - y)) / d;
  const c = 1 - a - b;
  if (a < -slack || b < -slack || c < -slack) return null;
  return a * ah + b * bh + c * ch;
}
/** Whether a height of road surface is too near a floor `h` metres up. */
const near = (z: number, h: number): boolean => z > h - UNDER && z - DECK < h + HEADROOM;

it('draws the roads as the layout has them: a surface along every one but those in a tunnel under the ground', () => {
  expect(count).toBeGreaterThan(20_000);
  // The middle of every stretch of every road's paved strip is on some triangle of surface: of its
  // line, or where the road tapers towards a road it carries on as, of what is left of the strip
  // beside it (pavedSides). The airside passages the map has as tunnels are on the ground, through
  // a terminal's ground floor.
  const missed: string[] = [];
  let looked = 0;
  for (const e of layout.roads.edges) {
    if (e.tunnel && e.pts.some((v, k) => k % 3 === 2 && v < 0)) continue;
    const half = roadWidth(e) / 2;
    const sides = pavedSides(e) ?? { lefts: e.pts.filter((_, k) => k % 3 === 0).map(() => half), rights: e.pts.filter((_, k) => k % 3 === 0).map(() => half) };
    for (let i = 0; i + 5 < e.pts.length; i += 3) {
      const [left, right] = [(sides.lefts[i / 3] + sides.lefts[i / 3 + 1]) / 2, (sides.rights[i / 3] + sides.rights[i / 3 + 1]) / 2];
      // Tapered to less than a metre, there is too little of it to find a point on.
      if (left + right < 1) continue;
      const [dx, dy] = [e.pts[i + 3] - e.pts[i], e.pts[i + 4] - e.pts[i + 1]];
      const long = Math.hypot(dx, dy) || 1;
      // To the right of the line by half the difference between how far the strip reaches to its right and to its left.
      const off = (right - left) / 2;
      const [x, y, z] = [(e.pts[i] + e.pts[i + 3]) / 2 + (dy / long) * off, (e.pts[i + 1] + e.pts[i + 4]) / 2 - (dx / long) * off, (e.pts[i + 2] + e.pts[i + 5]) / 2];
      looked += 1;
      // At the road's height, or laid a little higher on its deck, but for a few centimetres
      // where the triangles it is drawn as are mitred round a bend.
      if (!surfacesNear(x, y, 0).some((t) => {
        const h = heightIn(t, x, y, 1e-3);
        return h !== null && h > z - 0.05 && h < z + 0.12 + 0.05;
      })) missed.push(`${e.name ?? `unnamed ${e.cls} road`} at ${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(2)} m`);
    }
  }
  expect(looked).toBeGreaterThan(5000);
  expect(missed).toEqual([]);
}, 60_000);

it('runs no road through a walking floor of any terminal, over every floor', () => {
  const through = new Map<string, { cells: Set<number>; low: number; high: number; floorZ: Set<number> }>();
  let looked = 0;
  plan.grids.forEach((grid, floor) => {
    for (let id = 0; id < grid.count; id += 1) {
      const [x, y, floorZ] = [grid.cx[id], grid.cy[id], plan.heights[floor][id]];
      let seen = false;
      for (const t of surfacesNear(x, y, WALK)) {
        seen = true;
        const part = tooNear(t, floorZ);
        if (part.length < 3) continue;
        const [px, py, d] = nearest(part, x, y);
        if (d > WALK) continue;
        const key = `floor ${floor}, ${named(x, y)}: ${roadAt(px, py, heightIn(t, px, py, 1e-3) ?? undefined)}`;
        const s = through.get(key) ?? { cells: new Set<number>(), low: Infinity, high: -Infinity, floorZ: new Set<number>() };
        s.cells.add(id);
        for (let k = 2; k < part.length; k += 3) [s.low, s.high] = [Math.min(s.low, part[k]), Math.max(s.high, part[k])];
        s.floorZ.add(floorZ);
        through.set(key, s);
      }
      if (seen) looked += 1;
    }
  });
  const found = [...through].map(([key, s]) => `${key}: ${s.cells.size} cells at ${[...s.floorZ].join(', ')} m, the road's surface at ${s.low.toFixed(2)} to ${s.high.toFixed(2)} m`).sort();
  expect(found).toEqual([]);
  // The roads do pass under and over the floors, clear of them: the check has something to look at.
  expect(looked).toBeGreaterThan(3000);
}, 120_000);

it('stands glass between the floor and every road it stops short of, and walkers keep to their side of it', () => {
  // Whether the lines from a to b and from c to d cross.
  const side = (ax: number, ay: number, bx: number, by: number, x: number, y: number): number => Math.sign((bx - ax) * (y - ay) - (by - ay) * (x - ax));
  const cross = (a: number[], b: number[], c: number[], d: number[]): boolean => side(a[0], a[1], b[0], b[1], c[0], c[1]) * side(a[0], a[1], b[0], b[1], d[0], d[1]) < 0 && side(c[0], c[1], d[0], d[1], a[0], a[1]) * side(c[0], c[1], d[0], d[1], b[0], b[1]) < 0;
  // The glass of a level made for a floor at a height: what stands between that floor and a road.
  const glassMade = new Map<string, number[][]>();
  const glassFor = (level: 'arrivals' | 'departures', h: number): number[][] => {
    const key = `${level} ${h}`;
    if (!glassMade.has(key)) glassMade.set(key, plan.roadside.filter((w) => w.floor === level && Math.abs(w.h - h) < 0.01).flatMap((w) => w.pts.slice(0, -2).flatMap((_, k) => (k % 2 ? [] : [[w.pts[k], w.pts[k + 1], w.pts[k + 2], w.pts[k + 3]]]))));
    return glassMade.get(key)!;
  };
  const [noGlass, noObstacle] = [new Set<string>(), new Set<string>()];
  let looked = 0;
  plan.grids.forEach((grid, floor) => {
    const level = floor === 0 ? 'arrivals' : 'departures';
    const obstacles = terminals.people.obstacles![floor];
    // Every walkable cell within two cells of the surface of a road too near its floor, from its middle to the nearest point of it.
    const reach = 2 * grid.cell;
    for (let id = 0; id < grid.count; id += 1) {
      const [x, y, floorZ] = [grid.cx[id], grid.cy[id], plan.heights[floor][id]];
      for (const t of surfacesNear(x, y, reach)) {
        const part = tooNear(t, floorZ);
        if (part.length < 3) continue;
        const [px, py, d] = nearest(part, x, y);
        if (d > reach || d < 1e-6) continue;
        // Inside a building: outside it, the building's own wall is between.
        if (named(px, py) === 'outside the buildings') continue;
        looked += 1;
        const key = `floor ${floor}, ${named(x, y)}: ${roadAt(px, py, heightIn(t, px, py, 1e-3) ?? undefined)}`;
        if (!glassFor(level, floorZ).some(([gx, gy, hx, hy]) => cross([x, y], [px, py], [gx, gy], [hx, hy]))) noGlass.add(key);
        if (!obstacles.crosses(x, y, px, py)) noObstacle.add(key);
      }
    }
  });
  expect([...noGlass].sort()).toEqual([]);
  expect([...noObstacle].sort()).toEqual([]);
  expect(looked).toBeGreaterThan(500);
}, 120_000);

it('stands nothing where a road runs through the floor: no desk, seat, belt or rope', () => {
  /** The road whose surface at (x, y) is too near a floor `h` metres up, if any. */
  const roadThrough = (x: number, y: number, h: number): string | null => {
    for (const t of surfacesNear(x, y, 0)) {
      const z = heightIn(t, x, y);
      if (z !== null && near(z, h)) return roadAt(x, y, z);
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

/**
 * Where what some meshes draw, lying flat or standing, is where a vehicle on a road or the road's
 * deck would meet it, with how many points of it do; and how many points of the roads' surfaces
 * were looked at under what lies flat and along what stands.
 */
function meetings(meshes: readonly THREE.Mesh[]): { met: string[]; under: number; over: number } {
  // Each triangle lying flat, filed by the squares of 8 m it covers; and each standing, by where it stands.
  const flat: { mesh: string; x: number[]; y: number[]; h: number }[] = [];
  const buckets = new Map<string, number[]>();
  const upright: { mesh: string; ax: number; ay: number; bx: number; by: number; lo: number; hi: number }[] = [];
  for (const mesh of meshes) {
    expect(mesh.position.lengthSq(), mesh.name).toBe(0);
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
  const met = new Map<string, number>();
  const meet = (key: string): void => {
    met.set(key, (met.get(key) ?? 0) + 1);
  };
  // Lying flat: over every point of the roads' surfaces half a metre apart, where anything is drawn.
  let under = 0;
  for (let r = 0; r < count; r += 1) {
    const [x0, y0, x1, y1] = [boxes[r * 4], boxes[r * 4 + 1], boxes[r * 4 + 2], boxes[r * 4 + 3]];
    for (let x = Math.ceil(x0 / 0.5) * 0.5; x <= x1; x += 0.5) {
      for (let y = Math.ceil(y0 / 0.5) * 0.5; y <= y1; y += 0.5) {
        const there = buckets.get(`${Math.floor(x / BUCKET)},${Math.floor(y / BUCKET)}`);
        if (!there) continue;
        const z = heightIn(r, x, y);
        if (z === null) continue;
        for (const t of there) {
          const tri = flat[t];
          const d = (tri.x[1] - tri.x[0]) * (tri.y[2] - tri.y[0]) - (tri.x[2] - tri.x[0]) * (tri.y[1] - tri.y[0]);
          const a = ((tri.x[1] - x) * (tri.y[2] - y) - (tri.x[2] - x) * (tri.y[1] - y)) / d;
          const b = ((tri.x[2] - x) * (tri.y[0] - y) - (tri.x[0] - x) * (tri.y[2] - y)) / d;
          if (a < 0 || b < 0 || 1 - a - b < 0) continue;
          under += 1;
          if (tri.h <= z - DECK || tri.h >= z + VEHICLE) continue;
          meet(`${tri.mesh} at ${tri.h.toFixed(2)} m, ${named(x, y)}: ${roadAt(x, y, z)} at ${z.toFixed(2)} m`);
        }
      }
    }
  }
  // Standing: every quarter metre along where it stands, over any road's surface.
  let over = 0;
  for (const u of upright) {
    const n = Math.max(1, Math.ceil(Math.hypot(u.bx - u.ax, u.by - u.ay) / 0.25));
    for (let k = 0; k <= n; k += 1) {
      const [x, y] = [u.ax + ((u.bx - u.ax) * k) / n, u.ay + ((u.by - u.ay) * k) / n];
      for (const r of surfacesNear(x, y, 0)) {
        const z = heightIn(r, x, y);
        if (z === null) continue;
        over += 1;
        if (u.hi <= z - DECK || u.lo >= z + VEHICLE) continue;
        meet(`${u.mesh} from ${u.lo.toFixed(2)} to ${u.hi.toFixed(2)} m, ${named(x, y)}: ${roadAt(x, y, z)} at ${z.toFixed(2)} m`);
      }
    }
  }
  return { met: [...met].map(([key, n]) => `${key}, ${n} points`).sort(), under, over };
}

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
  const { met, under, over } = meetings(meshes);
  expect(met).toEqual([]);
  // Floors and walls are drawn over and under the roads, clear of them, so the check has something to look at.
  expect(under).toBeGreaterThan(10_000);
  expect(over).toBeGreaterThan(1000);
}, 300_000);

it('opens the terminals’ walls where a road runs through them, from under its deck to over the tallest vehicle on it', () => {
  // The buildings as seen from outside, roofs on: their glass, the trim over it and their roofs.
  // Under the International Terminal's hall the roads run through the walls of the podium's parts,
  // the airside roads through the ground floors' walls of Terminals 1, 2 and 3 and Boarding Areas
  // A, C and G, and the departures roads of Terminals 1 and 3 and Boarding Area C under the edge of
  // their buildings.
  standInCanvases();
  let shells: ReturnType<typeof buildTerminalShells>;
  try {
    shells = buildTerminalShells(layout.terminals, facadeTextures(), mappedBuildings(layout).mainHallParts, bridgeLines(layout), pavingOf(layout.roads.edges));
  } finally {
    vi.unstubAllGlobals();
  }
  const meshes = ['terminal-glass', 'terminal-trim', 'terminal-roofs'].map((name) => shells.shell.getObjectByName(name) as THREE.Mesh);
  const { met, under, over } = meetings(meshes);
  expect(met).toEqual([]);
  // The roads do pass under and through them, clear of them.
  expect(under).toBeGreaterThan(1000);
  expect(over).toBeGreaterThan(100);
}, 300_000);
