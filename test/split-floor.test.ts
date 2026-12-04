// A floor at two heights within one outline (src/render/static/split-floor.ts): the International
// Terminal's departures slab is at check-in's height on the hall's landside and at the gates'
// beyond. Every point inside the outline is covered once, at the height of its side of the line
// but within the metre the line is followed by, and nothing is drawn outside the outline. The step
// between the two is closed: from the lower floor, a level look across the line meets a face that
// looks back, where once it saw the ground through the void under the upper floor.

import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { MeshBuilder, rgb } from '../src/render/builder.ts';
import { buildInteriors } from '../src/render/static/interiors.ts';
import { fillHeights, fillSplit } from '../src/render/static/split-floor.ts';
import { flatRingDistance, pointInFlatRing } from '../src/shared/geo.ts';
import type { PolygonData } from '../src/shared/layout.ts';
import { FLOOR_EDGE, pavingOf } from '../src/shared/paving.ts';
import { Sim } from '../src/sim/sim.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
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

/** The heights of the triangles that cover a point in plan. */
function heightsAt(tris: readonly Tri[], x: number, y: number): number[] {
  const out: number[] = [];
  for (const t of tris) {
    const d = (t.x[1] - t.x[0]) * (t.y[2] - t.y[0]) - (t.x[2] - t.x[0]) * (t.y[1] - t.y[0]);
    if (Math.abs(d) < 1e-12) continue;
    const a = ((t.x[1] - x) * (t.y[2] - y) - (t.x[2] - x) * (t.y[1] - y)) / d;
    const b = ((t.x[2] - x) * (t.y[0] - y) - (t.x[0] - x) * (t.y[2] - y)) / d;
    if (a > 0 && b > 0 && 1 - a - b > 0) out.push(t.h[0]);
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

describe('a floor at two heights', () => {
  it('covers its outline once, at the height of each side of the line, and nothing beyond it', () => {
    // An L-shaped outline, and a slanting line across it.
    const poly: PolygonData = { outer: [0, 0, 20, 0, 20, 10, 8, 10, 8, 6, 0, 6] };
    const side = (x: number, y: number): number => (x + 0.3 * y - 7.3) / Math.hypot(1, 0.3);
    const b = new MeshBuilder();
    fillSplit(b, poly, (x, y) => side(x, y) < 0, 2, 1, rgb(0x808080), 1);
    const tris = trianglesOf(b.build());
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
      // Within a metre and a half of the line, the step it is followed by, either height.
      if (Math.abs(side(x, y)) > 1.5) expect(at[0], `${x}, ${y}`).toBe(side(x, y) < 0 ? 2 : 1);
    }
    expect(inside).toBeGreaterThan(2000);
    // From the lower floor, a look across the line at mid-height meets the face of the step, within the metre the line is followed by.
    // A point within 0.75 m of the line may be over either floor, as the line is followed a metre at a time.
    const [nx, ny] = [1 / Math.hypot(1, 0.3), 0.3 / Math.hypot(1, 0.3)];
    let looked = 0;
    for (const [x, y] of samples(0, 0, 20, 10, 0.25)) {
      const s = side(x, y);
      const [fx, fy] = [x - nx * s, y - ny * s];
      if (s < 0.75 || s > 2.5 || !pointInFlatRing(x, y, poly.outer) || !pointInFlatRing(fx, fy, poly.outer) || flatRingDistance(fx, fy, poly.outer) < 2) continue;
      const hit = firstHit(tris, x, y, 1.5, -nx, -ny);
      expect(hit.front, `${x}, ${y}`).toBe(true);
      expect(hit.t, `${x}, ${y}`).toBeLessThan(s + 0.75);
      looked += 1;
    }
    expect(looked).toBeGreaterThan(40);
    // And nothing stands up anywhere else: the faces are all on the line, from one height to the other.
    expect(tris.filter(upright).length).toBeGreaterThan(0);
    for (const t of tris.filter(upright)) {
      expect(new Set(t.h)).toEqual(new Set([1, 2]));
      for (let k = 0; k < 3; k += 1) expect(Math.abs(side(t.x[k], t.y[k]))).toBeLessThan(1.5);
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
    const layout = loadLayoutFromDisk();
    const terminals = new Sim(layout, { seed: 7, startTime: 8 * 3600, people: true }).terminals!;
    const plan = terminals.plan;
    standInCanvases();
    let scene: ReturnType<typeof buildInteriors>;
    try {
      scene = buildInteriors(layout, terminals, new Map());
    } finally {
      vi.unstubAllGlobals();
    }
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
      // Over the gates' side for a metre round, as the line between the two is followed a metre at a time.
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
