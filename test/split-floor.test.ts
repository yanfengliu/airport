// A floor at two heights within one outline (src/render/static/split-floor.ts): the International
// Terminal's departures slab is at check-in's height on the hall's landside and at the gates'
// beyond. Every point inside the outline is covered once, at the height of its side of the line
// but within the half-metre squares the line is followed in, and nothing is drawn outside the outline. The step
// between the two is closed: from the lower floor, a level look across the line meets a face that
// looks back, where once it saw the ground through the void under the upper floor.

import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { MeshBuilder, rgb } from '../src/render/builder.ts';
import { buildInteriors } from '../src/render/static/interiors.ts';
import { fillHeights, FLOOR_STEP, joinSteps } from '../src/render/static/split-floor.ts';
import { flatRingDistance, pointInFlatRing } from '../src/shared/geo.ts';
import type { PolygonData } from '../src/shared/layout.ts';
import { FLOOR_EDGE, pavingOf } from '../src/shared/paving.ts';
import { roadWidth } from '../src/shared/road-spec.ts';
import { Sim } from '../src/sim/sim.ts';
import { FLOOR, type TerminalPlan } from '../src/sim/terminal/plan.ts';
import { standInCanvases } from './helpers/canvas.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

interface Tri { x: [number, number, number]; y: [number, number, number]; h: number[] }

/** A mesh's triangles in the map's plane, with their corners' heights. */
function trianglesOf(g: THREE.BufferGeometry): Tri[] {
  const p = g.getAttribute('position');
  const index = g.getIndex()!;
  const out: Tri[] = [];
  for (let i = 0; i < index.count; i += 3) {
    const k = [0, 1, 2].map((j) => index.getX(i + j));
    out.push({ x: k.map((v) => p.getX(v)) as Tri['x'], y: k.map((v) => -p.getZ(v)) as Tri['y'], h: k.map((v) => p.getY(v)) });
  }
  return out;
}

/** The heights of the triangles that cover a point in plan: inside them, or on their edges too if `edges`. */
function heightsAt(tris: readonly Tri[], x: number, y: number, edges = false): number[] {
  const out: number[] = [];
  const least = edges ? -1e-6 : 0;
  for (const t of tris) {
    const d = (t.x[1] - t.x[0]) * (t.y[2] - t.y[0]) - (t.x[2] - t.x[0]) * (t.y[1] - t.y[0]);
    if (Math.abs(d) < 1e-12) continue;
    const a = ((t.x[1] - x) * (t.y[2] - y) - (t.x[2] - x) * (t.y[1] - y)) / d;
    const b = ((t.x[2] - x) * (t.y[0] - y) - (t.x[0] - x) * (t.y[2] - y)) / d;
    if (a > least && b > least && 1 - a - b > least) out.push(t.h[0]);
  }
  return out;
}

/** Whether a triangle lies flat, with some area in plan. */
const flat = (t: Tri): boolean => Math.abs((t.x[1] - t.x[0]) * (t.y[2] - t.y[0]) - (t.x[2] - t.x[0]) * (t.y[1] - t.y[0])) > 1e-9;
/** Whether a triangle stands upright, with no area in plan but some all the same. */
const upright = (t: Tri): boolean => !flat(t) && new Set(t.h).size > 1 && Math.hypot(t.x[1] - t.x[0], t.y[1] - t.y[0], t.x[2] - t.x[0], t.y[2] - t.y[0]) > 1e-9;

/**
 * The first triangle a level ray from (x, y, h) heading (dx, dy) meets: how far along, and
 * whether the face it meets looks back along the ray, so is drawn seen from where it starts.
 */
function firstHit(tris: readonly Tri[], x: number, y: number, h: number, dx: number, dy: number): { t: number; front: boolean } {
  const cross = (a: number[], b: number[]): number[] => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a: number[], b: number[]): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const d = [dx, dy, 0];
  let best = { t: Infinity, front: false };
  for (const tri of tris) {
    const e1 = [tri.x[1] - tri.x[0], tri.y[1] - tri.y[0], tri.h[1] - tri.h[0]];
    const e2 = [tri.x[2] - tri.x[0], tri.y[2] - tri.y[0], tri.h[2] - tri.h[0]];
    const p = cross(d, e2);
    const det = dot(e1, p);
    if (Math.abs(det) < 1e-12) continue;
    const s = [x - tri.x[0], y - tri.y[0], h - tri.h[0]];
    const u = dot(s, p) / det;
    if (u < 0 || u > 1) continue;
    const q = cross(s, e1);
    const v = dot(d, q) / det;
    if (v < 0 || u + v > 1) continue;
    const t = dot(e2, q) / det;
    if (t > 1e-9 && t < best.t) best = { t, front: dot(cross(e1, e2), d) < 0 };
  }
  return best;
}

/** Points over a box, a little off any round number, so none falls on a triangle's edge. */
function samples(x0: number, y0: number, x1: number, y1: number, step: number): [number, number][] {
  const out: [number, number][] = [];
  for (let x = x0 + step * 0.371; x < x1; x += step) for (let y = y0 + step * 0.613; y < y1; y += step) out.push([x, y]);
  return out;
}

/** The airport's terminals as drawn inside, built once for the tests that look at them. */
let built: { layout: ReturnType<typeof loadLayoutFromDisk>; plan: TerminalPlan; scene: ReturnType<typeof buildInteriors> } | null = null;
function drawn(): NonNullable<typeof built> {
  if (built) return built;
  const layout = loadLayoutFromDisk();
  const terminals = new Sim(layout, { seed: 7, startTime: 8 * 3600, people: true }).terminals!;
  standInCanvases();
  try {
    built = { layout, plan: terminals.plan, scene: buildInteriors(layout, terminals, new Map()) };
  } finally {
    vi.unstubAllGlobals();
  }
  return built;
}

/** Triangles filed by the squares of 8 m their boxes cover: those that may be over a point. */
function filed(tris: readonly Tri[]): (x: number, y: number) => Tri[] {
  const map = new Map<string, Tri[]>();
  for (const t of tris) {
    for (let bx = Math.floor(Math.min(...t.x) / 8); bx <= Math.floor(Math.max(...t.x) / 8); bx += 1) {
      for (let by = Math.floor(Math.min(...t.y) / 8); by <= Math.floor(Math.max(...t.y) / 8); by += 1) {
        const list = map.get(`${bx},${by}`);
        if (list) list.push(t);
        else map.set(`${bx},${by}`, [t]);
      }
    }
  }
  return (x, y) => map.get(`${Math.floor(x / 8)},${Math.floor(y / 8)}`) ?? [];
}

/** The triangles of the meshes in a group whose names match. */
function meshTriangles(group: THREE.Object3D, name: RegExp): Tri[] {
  const out: Tri[] = [];
  group.traverse((o) => {
    if (o instanceof THREE.Mesh && !(o instanceof THREE.InstancedMesh) && name.test(o.name)) out.push(...trianglesOf(o.geometry));
  });
  return out;
}

describe('a floor at two heights', () => {
  it('covers its outline once, at the height of each side of the line, and nothing beyond it', () => {
    // An L-shaped outline, and a slanting line across it.
    const poly: PolygonData = { outer: [0, 0, 20, 0, 20, 10, 8, 10, 8, 6, 0, 6] };
    const side = (x: number, y: number): number => (x + 0.3 * y - 7.3) / Math.hypot(1, 0.3);
    const b = new MeshBuilder();
    fillHeights(b, poly, (x, y) => (side(x, y) < 0 ? 2 : 1), 0, rgb(0x808080), 1);
    const tris = trianglesOf(b.build());
    // The line is followed in squares of half a metre, each at the height of its middle's side: a
    // point further from the line than half a square's diagonal is at its own side's height, and
    // each step's face is no further from it.
    const near = FLOOR_STEP * Math.SQRT1_2 + 1e-9;
    expect(new Set(tris.flatMap((t) => t.h))).toEqual(new Set([1, 2]));
    for (const t of tris.filter(flat)) expect(new Set(t.h).size).toBe(1);
    let inside = 0;
    for (const [x, y] of samples(-2, -2, 22, 12, 0.25)) {
      const at = heightsAt(tris, x, y);
      if (!pointInFlatRing(x, y, poly.outer)) {
        expect(at, `${x}, ${y}`).toEqual([]);
        continue;
      }
      inside += 1;
      expect(at.length, `${x}, ${y}`).toBe(1);
      if (Math.abs(side(x, y)) > near) expect(at[0], `${x}, ${y}`).toBe(side(x, y) < 0 ? 2 : 1);
    }
    expect(inside).toBeGreaterThan(2000);
    // From the lower floor, a look across the line at mid-height meets the face of the step, looking back.
    const [nx, ny] = [1 / Math.hypot(1, 0.3), 0.3 / Math.hypot(1, 0.3)];
    let looked = 0;
    for (const [x, y] of samples(0, 0, 20, 10, 0.25)) {
      const s = side(x, y);
      const [fx, fy] = [x - nx * s, y - ny * s];
      if (s < near || s > 2.5 || !pointInFlatRing(x, y, poly.outer) || !pointInFlatRing(fx, fy, poly.outer) || flatRingDistance(fx, fy, poly.outer) < 2) continue;
      const hit = firstHit(tris, x, y, 1.5, -nx, -ny);
      expect(hit.front, `${x}, ${y}`).toBe(true);
      expect(hit.t, `${x}, ${y}`).toBeLessThan(s + near);
      looked += 1;
    }
    expect(looked).toBeGreaterThan(40);
    // And nothing stands up anywhere else: the faces are all on the line, from one height to the other.
    expect(tris.filter(upright).length).toBeGreaterThan(0);
    for (const t of tris.filter(upright)) {
      expect(new Set(t.h)).toEqual(new Set([1, 2]));
      for (let k = 0; k < 3; k += 1) expect(Math.abs(side(t.x[k], t.y[k]))).toBeLessThan(near);
    }
  });

  it('closes each step exactly as far as the outline, slanting or not, and no further', () => {
    // A floor whose south edge slants, at 2 m west of x = 1, and east of it at 1 m south of y = 1.5
    // and 3 m north of it: three steps, two along x = 1 and one along y = 1.5, none on a round number
    // of the outline. Each step's face was once drawn a square at a time, as far as the squares
    // whose middles were inside, so it stopped short of the outline or ran past it.
    const poly: PolygonData = { outer: [0.13, 0.2, 3.37, 0.9, 3.37, 2.2, 0.13, 2.2] };
    const south = (x: number): number => 0.2 + (0.7 * (x - 0.13)) / 3.24;
    const b = new MeshBuilder();
    fillHeights(b, poly, (x, y) => (x < 1 ? 2 : y > 1.5 ? 3 : 1), 0, rgb(0x808080), 1);
    const faces = trianglesOf(b.build()).filter(upright);
    const along = (on: (t: Tri) => boolean, k: 0 | 1): [number, number] => {
      const ts = faces.filter(on).flatMap((t) => (k === 0 ? t.x : t.y));
      return [Math.min(...ts), Math.max(...ts)];
    };
    const onX = (t: Tri): boolean => t.x.every((x) => Math.abs(x - 1) < 1e-5);
    const onY = (t: Tri): boolean => t.y.every((y) => Math.abs(y - 1.5) < 1e-5);
    expect(faces.every((t) => onX(t) || onY(t))).toBe(true);
    // Along x = 1, from the slanting edge to the north one; along y = 1.5, from x = 1 to the east edge.
    const [y0, y1] = along(onX, 1);
    expect(y0).toBeCloseTo(south(1), 5);
    expect(y1).toBeCloseTo(2.2, 5);
    const [x0, x1] = along(onY, 0);
    expect(x0).toBeCloseTo(1, 5);
    expect(x1).toBeCloseTo(3.37, 5);
    // Unbroken between: a level look across each line meets a face all along it.
    for (let y = y0 + 0.01; y < y1; y += 0.0373) {
      const h = y < 1.5 ? 1.5 : 2.5;
      const dx = y < 1.5 ? -1 : 1;
      expect(firstHit(faces, 1 - dx * 0.5, y, h, dx, 0).front, `${y}`).toBe(true);
    }
    for (let x = x0 + 0.01; x < x1; x += 0.0373) expect(firstHit(faces, x, 1, 2, 0, 1).front, `${x}`).toBe(true);
  });

  it('is none where it is given no height, with no step to it', () => {
    const poly: PolygonData = { outer: [0.13, 0.2, 10.37, 0.2, 10.37, 9.8, 0.13, 9.8] };
    const heightAt = (x: number): number => (x < 4 ? 3 : x < 6 ? NaN : 1);
    const b = new MeshBuilder();
    fillHeights(b, poly, heightAt, 0, rgb(0x808080), 1);
    const tris = trianglesOf(b.build());
    expect(tris.filter(upright)).toEqual([]);
    for (const [x, y] of samples(0.13, 0.2, 10.37, 9.8, 0.25)) {
      const h = heightAt(x);
      expect(heightsAt(tris, x, y), `${x}, ${y}`).toEqual(Number.isNaN(h) ? [] : [h]);
    }
  });

  it('is cut where a road runs through it, at the height too near the road, and whole elsewhere', () => {
    // A floor 40 m by 20 m, at 1 m west of the middle and 6 m east of it; a road at the ground
    // crosses it at x = 10, under the lower part, and one at 6 m at x = 30, through the upper.
    const poly: PolygonData = { outer: [0, 0, 40, 0, 40, 20, 0, 20] };
    const road = (...pts: number[]) => ({ pts, cls: 'service' as const, lanes: 2, back: 0 });
    const paving = pavingOf([road(10, -10, 0, 10, 30, 0), road(30, -10, 6, 30, 30, 6)]);
    const heightAt = (x: number): number => (x < 20 ? 1 : 6);
    const b = new MeshBuilder();
    fillHeights(b, poly, heightAt, 0, rgb(0x808080), 1, paving);
    const tris = trianglesOf(b.build());
    const cut = [0, 0];
    for (const [x, y] of samples(0, 0, 40, 20, 0.25)) {
      const [h, at] = [heightAt(x), heightsAt(tris, x, y)];
      if (!paving.clear(x, y, h, FLOOR_EDGE)) {
        expect(at, `${x}, ${y}`).toEqual([]);
        cut[h === 1 ? 0 : 1] += 1;
      } else if (paving.clear(x, y, h, FLOOR_EDGE + 0.05) && Math.abs(x - 20) > 1.5) expect(at, `${x}, ${y}`).toEqual([h]);
    }
    // Each road cuts the part it runs too near, across the floor.
    expect(cut[0]).toBeGreaterThan(400);
    expect(cut[1]).toBeGreaterThan(400);
  });

  it('is the International Terminal’s departures slab: at check-in’s height on the hall’s landside, at the gates’ beyond', () => {
    const { layout, plan, scene } = drawn();
    const floor = scene.departures.getObjectByName('interior-up-floor') as THREE.Mesh;
    const tris = trianglesOf(floor.geometry);
    const i = layout.terminals.buildings.findIndex((b) => b.name === 'International Terminal Main Hall');
    const hall = layout.terminals.buildings[i];
    const [, checkIn, gates] = plan.storeys[i];
    expect([checkIn, gates]).toEqual([12.2, 7.2]);
    const o = hall.poly.outer;
    const xs = o.filter((_, k) => k % 2 === 0), ys = o.filter((_, k) => k % 2 === 1);
    const counted = { high: 0, low: 0 };
    for (const [x, y] of samples(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), 3)) {
      if (!pointInFlatRing(x, y, o)) continue;
      // Clear of the line between the two by more than the step it is followed by.
      const near = [0, 1, 2, 3, 4, 5, 6, 7].some((k) => plan.landside(x + 1.5 * Math.cos((k * Math.PI) / 4), y + 1.5 * Math.sin((k * Math.PI) / 4)) !== plan.landside(x, y));
      if (near) continue;
      const top = Math.max(...heightsAt(tris, x, y));
      const landside = plan.landside(x, y);
      expect(top, `${x.toFixed(1)}, ${y.toFixed(1)}`).toBeCloseTo((landside ? checkIn : gates) - 0.05, 4);
      // And the walking floor there is at the slab's height.
      if (landside) expect(plan.levelHeightAt('departures', x, y)).toBe(checkIn);
      counted[landside ? 'high' : 'low'] += 1;
    }
    // The step between them is closed, seen from the gates' side: a level look towards check-in from within the hall meets its face.
    let looked = 0;
    for (const [x, y] of samples(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), 3)) {
      // Over the gates' side for a metre round, further than the half-metre squares the line between the two is followed in reach.
      if (!pointInFlatRing(x, y, o) || [0, 1, 2, 3, 4, 5, 6, 7, 8].some((k) => plan.landside(x + (k < 8 ? Math.cos((k * Math.PI) / 4) : 0), y + (k < 8 ? Math.sin((k * Math.PI) / 4) : 0)))) continue;
      for (let k = 0; k < 8; k += 1) {
        const [dx, dy] = [Math.cos((k * Math.PI) / 4), Math.sin((k * Math.PI) / 4)];
        if (!plan.landside(x + 3 * dx, y + 3 * dy) || ![1, 2, 3, 4].every((m) => pointInFlatRing(x + m * dx, y + m * dy, o))) continue;
        const hit = firstHit(tris, x, y, (checkIn + gates) / 2, dx, dy);
        expect(hit.front, `${x.toFixed(1)}, ${y.toFixed(1)} heading ${k * 45}°`).toBe(true);
        expect(hit.t).toBeLessThan(4);
        looked += 1;
      }
    }
    expect(looked).toBeGreaterThan(10);
    expect(counted.high).toBeGreaterThan(500);
    // The gates' side of the hall is its far end, where the passages run on to the boarding areas.
    expect(counted.low).toBeGreaterThan(20);
    expect(plan.heightAt(FLOOR.airside, hall.poly.outer[0], hall.poly.outer[1])).toBe(gates);
  }, 60_000);
});

describe('two buildings’ floors meeting at different heights', () => {
  it('are joined by a face along the higher’s edge, from the lower up, facing the lower, but where a road runs between the two heights', () => {
    // A hall 30 m by 40 m, its outline counter-clockwise; east of it, past a sliver of 0.4 m such as
    // the map leaves, a terminal, its outline clockwise, with a floor as far north as y = 30 and none
    // beyond. One floor is 12.2 m up and the other 7.2 m, each way round. A road 10 m up crosses
    // both at y = 20.
    const hall: PolygonData = { outer: [0, 0, 30, 0, 30, 40, 0, 40] };
    const terminal: PolygonData = { outer: [30.4, 5, 30.4, 35, 60, 35, 60, 5] };
    const road = { pts: [-10, 20, 10, 70, 20, 10], cls: 'service' as const, lanes: 2, back: 0 };
    const half = roadWidth(road) / 2;
    const colours = [rgb(0xc0a080), rgb(0x8090a0)];
    for (const higher of [0, 1]) {
      const b = new MeshBuilder();
      const floorAt = (i: number, y: number): number => (i === 1 && y > 30 ? NaN : i === higher ? 12.2 : 7.2);
      joinSteps(b, [hall, terminal], (i, _x, y) => floorAt(i, y), -0.05, (i) => colours[i], pavingOf([road]));
      const g = b.build();
      const faces = trianglesOf(g);
      expect(faces.length).toBeGreaterThan(0);
      // All on the higher's edge facing the other, from the lower floor up to the higher, as far as
      // both have a floor there; past the lower's corner, as far as its outline is within a metre.
      const edge = higher === 0 ? 30 : 30.4;
      for (const t of faces) {
        for (let k = 0; k < 3; k += 1) {
          expect(t.x[k]).toBeCloseTo(edge, 5);
          expect(t.y[k]).toBeGreaterThan((higher === 0 ? 4 : 5) - 1e-5);
          expect(t.y[k]).toBeLessThan(30 + 1e-5);
          expect([7.15, 12.15].some((h) => Math.abs(t.h[k] - h) < 1e-5), `${t.h[k]}`).toBe(true);
        }
      }
      // In the higher's colour.
      const colour = g.getAttribute('color');
      for (let k = 0; k < colour.count; k += 1) expect([colour.getX(k), colour.getY(k), colour.getZ(k)].map((c) => +c.toFixed(4))).toEqual(colours[higher].map((c) => +c.toFixed(4)));
      // From the lower floor, a level look across the gap meets the face, looking back, all along
      // it but where the road crosses, where it meets nothing.
      const [from, dx] = higher === 0 ? [31.2, -1] : [29.2, 1];
      let [met, open] = [0, 0];
      for (let y = 5.013; y < 30; y += 0.0517) {
        const hit = firstHit(faces, from, y, 9.7, dx, 0);
        const off = Math.abs(y - 20) - half;
        if (off > FLOOR_EDGE * 1.03) {
          expect(hit.front, `${higher}: ${y}`).toBe(true);
          expect(hit.t, `${higher}: ${y}`).toBeCloseTo(1.2, 5);
          met += 1;
        } else if (off < FLOOR_EDGE) {
          expect(hit.t, `${higher}: ${y}`).toBe(Infinity);
          open += 1;
        }
      }
      expect(met).toBeGreaterThan(300);
      expect(open).toBeGreaterThan(50);
    }
  });

  it('are joined too where a corner of the lower meets the higher’s edge at a slant', () => {
    // A wedge of floor 0.6 m up whose point touches the edge of one 7.2 m up, as Terminal 1's does
    // Boarding Area A's: from the wedge near its point, a look across the gap beside it towards the
    // higher meets the face, where once the face stopped at the narrow end of the wedge.
    const higher: PolygonData = { outer: [0, 0, 10, 0, 10, 10, 0, 10] };
    const wedge: PolygonData = { outer: [10, 5, 20, 2, 20, 8] };
    const b = new MeshBuilder();
    joinSteps(b, [higher, wedge], (i) => (i === 0 ? 7.2 : 0.6), -0.05, () => rgb(0x808080), pavingOf([]));
    const faces = trianglesOf(b.build());
    let looked = 0;
    for (let x = 10.5; x < 13; x += 0.25) {
      // Within the wedge, beside its edge, looking west across the gap between it and the higher.
      const y = 5 + ((x - 10) * 3) / 10 - 0.05;
      const hit = firstHit(faces, x, y, 3.85, -1, 0);
      if (y - 5 > 0.8) continue;
      expect(hit.front, `${x}, ${y}`).toBe(true);
      expect(hit.t, `${x}, ${y}`).toBeCloseTo(x - 10, 5);
      looked += 1;
    }
    expect(looked).toBeGreaterThan(5);
  });
});

describe('the terminals’ floors as drawn, at the heights they are walked at', () => {
  const name = (layout: ReturnType<typeof loadLayoutFromDisk>, x: number, y: number): string => layout.terminals.buildings.find((b) => pointInFlatRing(x, y, b.poly.outer))?.name ?? 'outside the buildings';

  it('lays a floor under every walkable cell, at its height, in the view it is walked in', () => {
    // The gates' floor where it passes under check-in in the hall was walked with no floor under
    // it in the departures view, where the slab over it is check-in's.
    const { layout, plan, scene } = drawn();
    const views = { up: filed(meshTriangles(scene.departures, /^interior-up-floor$/).filter(flat)), down: filed(meshTriangles(scene.arrivals, /^interior-down-floor$/).filter(flat)) };
    const missing = new Map<string, number>();
    let looked = 0;
    plan.grids.forEach((g, floor) => {
      const near = floor === FLOOR.arrivals ? views.down : views.up;
      for (let c = 0; c < g.count; c += 1) {
        const [x, y, h] = [g.cx[c], g.cy[c], plan.heights[floor][c]];
        looked += 1;
        // The slab is drawn 5 cm under the floor's height, the gallery between Terminal 2's
        // concourses 2.5 cm. A cell's middle is the middle of a square the slab is drawn in, on the
        // line its two triangles meet along: on either is under it.
        if (heightsAt(near(x, y), x, y, true).some((z) => z > h - 0.06 && z <= h)) continue;
        const key = `floor ${floor} at ${h} m in ${name(layout, x, y)}`;
        missing.set(key, (missing.get(key) ?? 0) + 1);
      }
    });
    expect([...missing].map(([key, n]) => `${key}: ${n} cells`)).toEqual([]);
    expect(looked).toBeGreaterThan(20_000);
  }, 120_000);

  it('lays each room’s floor on the slab under it, on either side of the hall’s step', () => {
    // A room across the line between the hall's check-in and gates took one height, its middle's:
    // Boarding Area G's travel agency all at check-in's height, Checkpoint A all at the gates'.
    const { layout, scene } = drawn();
    const off = new Map<string, number>();
    let looked = 0;
    for (const [lv, group] of [['up', scene.departures], ['down', scene.arrivals]] as const) {
      const slab = filed(meshTriangles(group, new RegExp(`^interior-${lv}-floor$`)).filter(flat));
      for (const t of meshTriangles(group, new RegExp(`^interior-${lv}-rooms-`)).filter(flat)) {
        const [x, y] = [(t.x[0] + t.x[1] + t.x[2]) / 3, (t.y[0] + t.y[1] + t.y[2]) / 3];
        const under = heightsAt(slab(x, y), x, y);
        if (!under.length) continue;
        looked += 1;
        // A few centimetres over it: the slab is drawn 5 cm under the floor's height, the arrivals
        // floor's mapped halls half a centimetre higher, and the rooms 2 cm over it.
        if (t.h[0] - Math.max(...under) > 0.06 - 1e-3 && t.h[0] - Math.max(...under) < 0.07 + 1e-3) continue;
        const key = `${lv}: a room's floor at ${t.h[0].toFixed(2)} m over a slab at ${Math.max(...under).toFixed(2)} m in ${name(layout, x, y)}`;
        off.set(key, (off.get(key) ?? 0) + 1);
      }
    }
    expect([...off].map(([key, n]) => `${key}: ${n} triangles`)).toEqual([]);
    expect(looked).toBeGreaterThan(2500);
    // The two rooms the line runs through are looked at on both sides of it.
    const rooms = filed(meshTriangles(scene.departures, /^interior-up-rooms-/).filter(flat));
    for (const room of ['Airport Travel Agency', 'Checkpoint A']) {
      const area = layout.terminals.areas.find((a) => a.name === room)!;
      const o = area.poly.outer;
      const xs = o.filter((_, k) => k % 2 === 0), ys = o.filter((_, k) => k % 2 === 1);
      const heights = new Set<number>();
      for (const [x, y] of samples(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), 0.5)) {
        if (pointInFlatRing(x, y, o)) for (const h of heightsAt(rooms(x, y), x, y)) heights.add(+h.toFixed(2));
      }
      expect([...heights].sort(), room).toEqual([12.22, 7.22]);
    }
  }, 120_000);

  it('draws the hall’s baggage re-check rooms on its arrivals floor', () => {
    // Where those coming from abroad check their bags on, before they take them through customs:
    // on the map's arrivals level, they were drawn on check-in's floor a storey up.
    const { layout, scene } = drawn();
    const rooms = filed(meshTriangles(scene.arrivals, /^interior-down-rooms-/).filter(flat));
    const slab = filed(meshTriangles(scene.arrivals, /^interior-down-floor$/).filter(flat));
    const recheck = layout.terminals.areas.filter((a) => a.name === 'Baggage re-check');
    expect(recheck.length).toBe(2);
    for (const area of recheck) {
      const o = area.poly.outer;
      const xs = o.filter((_, k) => k % 2 === 0), ys = o.filter((_, k) => k % 2 === 1);
      let looked = 0;
      for (const [x, y] of samples(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), 0.5)) {
        // Over the arrivals floor's slab, at the hall's arrivals height: not where a road runs through it.
        if (!pointInFlatRing(x, y, o) || !heightsAt(slab(x, y), x, y).some((h) => Math.abs(h - 7.15) < 1e-3)) continue;
        expect(heightsAt(rooms(x, y), x, y).map((h) => +h.toFixed(2)), `${x.toFixed(1)}, ${y.toFixed(1)}`).toContain(7.22);
        looked += 1;
      }
      expect(looked).toBeGreaterThan(100);
    }
  }, 120_000);

  it('stands the glass along a floor’s cut at the height of the floor it was made for', () => {
    // It was drawn at the height of the walkable cell nearest it, which near where two buildings
    // meet may be the other's.
    const { plan, scene } = drawn();
    const panes = { up: meshTriangles(scene.departures, /^interior-up-glass$/).filter(upright), down: meshTriangles(scene.arrivals, /^interior-down-glass$/).filter(upright) };
    const lookup = { up: filed(panes.up), down: filed(panes.down) };
    const wrong: string[] = [];
    let looked = 0;
    for (const w of plan.roadside) {
      const lv = w.floor === 'arrivals' ? 'down' : 'up';
      for (let k = 0; k + 3 < w.pts.length; k += 2) {
        const [ax, ay, bx, by] = [w.pts[k], w.pts[k + 1], w.pts[k + 2], w.pts[k + 3]];
        const len = Math.hypot(bx - ax, by - ay);
        if (len < 0.5) continue;
        const [mx, my] = [(ax + bx) / 2, (ay + by) / 2];
        // The panes standing along it, over its middle.
        const along = lookup[lv](mx, my).filter((t) => [0, 1, 2].every((i) => Math.abs((bx - ax) * (t.y[i] - ay) - (by - ay) * (t.x[i] - ax)) / len < 1e-3)
          && Math.min(...t.x.map((x, i) => (x - ax) * (bx - ax) + (t.y[i] - ay) * (by - ay))) <= (len * len) / 2 + 1e-6
          && Math.max(...t.x.map((x, i) => (x - ax) * (bx - ax) + (t.y[i] - ay) * (by - ay))) >= (len * len) / 2 - 1e-6);
        looked += 1;
        const bottom = Math.min(...along.flatMap((t) => t.h));
        if (!along.length || Math.abs(bottom - (w.h + 0.25)) > 1e-3) wrong.push(`${w.floor} at ${mx.toFixed(1)}, ${my.toFixed(1)}: made at ${w.h} m, its pane's foot at ${bottom.toFixed(2)} m`);
      }
    }
    expect(wrong).toEqual([]);
    expect(looked).toBeGreaterThan(100);
  }, 120_000);

  it('closes the step where two buildings’ floors meet at different heights, seen from the lower', () => {
    // Where the International Terminal's hall meets Terminal 3, and Boarding Area A meets Terminal
    // 1, on the arrivals and check-in floors: from the lower, the ground showed through the void
    // under the higher.
    const { layout, plan, scene } = drawn();
    const faces = { up: meshTriangles(scene.departures, /^interior-up-floor$/).filter(upright), down: meshTriangles(scene.arrivals, /^interior-down-floor$/).filter(upright) };
    const open = new Map<string, number>();
    let looked = 0;
    plan.grids.forEach((g, floor) => {
      if (floor === FLOOR.airside) return;
      const near = floor === FLOOR.arrivals ? faces.down : faces.up;
      for (let c = 0; c < g.count; c += 1) {
        for (let k = 0; k < 8; k += 1) {
          const n = g.neighbours[c * 8 + k];
          if (n < 0 || plan.heights[floor][n] <= plan.heights[floor][c]) continue;
          // From the lower cell's middle towards the higher's, at the height between the two.
          const [x, y, tx, ty] = [g.cx[c], g.cy[c], g.cx[n], g.cy[n]];
          const d = Math.hypot(tx - x, ty - y);
          const hit = firstHit(near, x, y, (plan.heights[floor][c] + plan.heights[floor][n]) / 2 - 0.05, (tx - x) / d, (ty - y) / d);
          looked += 1;
          // As far as the higher building's edge, which a cell's middle in the sliver between two may be short of.
          if (hit.front && hit.t < d + 1.25) continue;
          const key = `floor ${floor}: from ${name(layout, x, y)} at ${plan.heights[floor][c]} m to ${name(layout, tx, ty)} at ${plan.heights[floor][n]} m`;
          open.set(key, (open.get(key) ?? 0) + 1);
        }
      }
    });
    expect([...open].map(([key, n]) => `${key}: ${n} looks`)).toEqual([]);
    expect(looked).toBeGreaterThan(25);
  }, 120_000);
});
