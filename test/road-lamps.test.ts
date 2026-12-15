import * as THREE from 'three';
import { expect, it } from 'vitest';
import { MeshBuilder } from '../src/render/builder.ts';
import { Lights } from '../src/render/lights.ts';
import { roadJunctions } from '../src/render/road-junctions.ts';
import { signalSites } from '../src/render/road-signal-sites.ts';
import { CutAway } from '../src/render/static/cut-away.ts';
import { buildRoadLamps } from '../src/render/static/road-lamps.ts';
import { deck } from '../src/render/static/structures.ts';
import { boxFile } from '../src/shared/convex.ts';
import { curbDecksOf } from '../src/shared/curb-decks.ts';
import { overArrivalsCurbs } from '../src/shared/over-arrivals-curbs.ts';
import { pavingOf, pavingPieces } from '../src/shared/paving.ts';
import { pierLanes } from '../src/shared/pier-lanes.ts';
import { inColumn, viaductColumns } from '../src/shared/piers.ts';
import { ELEVATED_FROM, roadWidth } from '../src/shared/road-spec.ts';
import { RoadNet } from '../src/sim/roads/net.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

const layout = loadLayoutFromDisk();
const { roads } = layout;
const paving = pavingOf(roads.edges);
const curbs = curbDecksOf(layout, paving);
const cutAway = new CutAway(overArrivalsCurbs(roads.edges, curbs, layout.buildings.buildings));
const lamps = buildRoadLamps(layout, cutAway, paving);
const { mesh, sites } = lamps;
const position = mesh.geometry.attributes.position;
const stride = position.count / sites.length;

// Independently locate a point on the two triangles of a fitted strip, including sloping mitres.
// End caps protect the simulation at junctions but are not the surface that carries a post.
function supported(triangles: number[][], x: number, y: number, h: number, tolerance: number): boolean {
  return triangles.some(([ax, ay, ah, , bx, by, bh, , cx, cy, ch]) => {
    const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    const a = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / det;
    const b = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / det;
    return Math.min(a, b, 1 - a - b) >= -1e-6 && Math.abs(a * ah + b * bh + (1 - a - b) * ch - h) <= tolerance;
  });
}

it('plants the full base on the correct shoulder and aims the head back over its own road', () => {
  expect(sites.length).toBeGreaterThan(1800);
  expect(sites.filter((s) => s.foot.h > ELEVATED_FROM).length).toBeGreaterThan(450);
  expect(sites.filter((s) => s.foot.h < -0.02).length).toBeGreaterThan(30);
  const unsupported: number[] = [];
  const misplaced: number[] = [];
  for (const [i, { foot, edge, x, y, h }] of sites.entries()) {
    const road = roads.edges[edge];
    const panels = pavingPieces([road]).filter((p) => p.length === 12);
    if (!supported(panels, foot.x, foot.y, foot.h, 0.001)) unsupported.push(edge);
    let contact = 0;
    for (let k = i * stride; k < (i + 1) * stride; k++) {
      const z = position.getY(k);
      if (z > foot.h) continue;
      if (supported(panels, position.getX(k), -position.getZ(k), z, 0.045)) contact++;
      else unsupported.push(edge);
    }
    if (contact < 4) unsupported.push(edge);
    if (road.tunnel || Math.abs(h - foot.h - 9) > 1e-5 || Math.abs(Math.hypot(x - foot.x, y - foot.y) - 2.44) > 1e-5 ||
        !supported(panels, x, y, foot.h, 0.25) || paving.underside(x, y, foot.h + 0.6, 0.5) < h + 0.5) misplaced.push(edge);
  }
  expect(unsupported).toEqual([]);
  expect(misplaced).toEqual([]);
});

it('leaves vehicle lanes, viaduct columns, signal masts and curb crossings clear', () => {
  const traffic = pierLanes(roads, true);
  const columns = viaductColumns(layout);
  const signals = signalSites(roads, new RoadNet(roads), columns);
  expect(signals.filter((s) => s.mast).length).toBeGreaterThan(150);
  const blocked = sites.filter(({ foot: f, edge, segment, h }) => {
    const p = roads.edges[edge].pts, k = segment * 3;
    const heading = Math.atan2(p[k + 4] - p[k + 1], p[k + 3] - p[k]);
    if (traffic({ ...f, heading, halfAlong: 0.095, halfAcross: 0.095, top: h }, f.h)) return true;
    if (columns.some((c) => c.top > f.h && inColumn(c, f.x, f.y, 0.25))) return true;
    if (signals.some(({ mast: m }) => m && Math.abs(f.h - m.foot.h) < 9 && Math.hypot(f.x - m.foot.x, f.y - m.foot.y) < 1)) return true;
    return curbs.crosswalks.some((cw) => {
      const u = Math.cos(cw.heading), v = Math.sin(cw.heading), dx = f.x - cw.x, dy = f.y - cw.y;
      return Math.abs(f.h - cw.z) < 0.5 && Math.abs(dx * u + dy * v) < cw.width / 2 + 0.2 && Math.abs(dx * v - dy * u) < cw.span / 2 + 0.2;
    });
  });
  expect(blocked.map((s) => s.edge)).toEqual([]);
});

it('keeps posts out of actual concrete parapets, including the edges of neighbouring ramps', () => {
  const builder = new MeshBuilder();
  const joined = new Set(roadJunctions(roads).flatMap((j) => [...j.edges]));
  for (const [i, e] of roads.edges.entries()) {
    if (joined.has(e) || e.tunnel || !e.pts.some((v, j) => j % 3 === 2 && v > 0.05)) continue;
    const raised = e.pts.some((v, j) => j % 3 === 2 && v > ELEVATED_FROM);
    deck(builder, e.pts, roadWidth(e), [1, 1, 1], raised ? 1.05 : 0, curbs.suppressParapet.get(i));
  }
  const concrete = builder.build();
  const p = concrete.attributes.position, index = concrete.index!;
  const vertex = (i: number) => new THREE.Vector3().fromBufferAttribute(p, index.getX(i));
  const triangles: THREE.Triangle[] = [];
  const bounds: number[][] = [];
  for (let i = 0; i < index.count; i += 3) {
    const t = new THREE.Triangle(vertex(i), vertex(i + 1), vertex(i + 2));
    triangles.push(t);
    const { min, max } = new THREE.Box3().setFromPoints([t.a, t.b, t.c]);
    bounds.push([min.x, min.z, max.x, max.z]);
  }
  expect(triangles.length).toBeGreaterThan(10_000);
  const nearby = boxFile(bounds);
  const conflicts = sites.filter(({ foot: { x, y, h } }) => {
    const a = new THREE.Vector3(x - 0.095, h + 0.01, -y - 0.095);
    const b = new THREE.Vector3(x + 0.095, h + 8.15, -y + 0.095);
    const pole = new THREE.Box3(a, b);
    return nearby([a.x, a.z, b.x, b.z]).some((k) => pole.intersectsTriangle(triangles[k]));
  });
  expect(conflicts.map((s) => s.edge)).toEqual([]);
});

it('puts a solid shade above each lens in a single static draw', () => {
  expect(mesh.geometry.groups).toHaveLength(0);
  expect(mesh.geometry.index!.count / 3).toBeLessThanOrEqual(120 * sites.length);
  expect(stride).toBeLessThanOrEqual(72);
  expect(mesh.castShadow).toBe(false);
  const vector = new THREE.Vector3();
  const ray = new THREE.Raycaster(vector, new THREE.Vector3(), 0, 0.6);
  for (const s of [sites[0], sites.find((s) => s.cut)!, sites.find((s) => s.foot.h < 0)!]) {
    ray.ray.origin.set(s.x, s.h - 0.1, -s.y);
    ray.ray.direction.set(0, 1, 0);
    expect(ray.intersectObject(mesh, false)[0].point.y - s.h).toBeCloseTo(0.018, 3);
    ray.ray.origin.y = s.h + 0.5;
    ray.ray.direction.set(0, -1, 0);
    expect(ray.intersectObject(mesh, false)[0].point.y - s.h).toBeCloseTo(0.23, 3);
  }
});

it('hides the corresponding glows with their steel in Arrivals and turns off the glows by day', () => {
  const lights = new Lights(layout.airfield, roads, layout.land, 1, null, lamps);
  const fixed = lights.group.getObjectByName('fixed-lights') as THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  const { position: p, flash, size } = fixed.geometry.attributes;
  const kept = sites.filter((s) => !s.cut), hidden = sites.filter((s) => s.cut);
  const start = p.count - sites.length;
  expect(hidden.length).toBeGreaterThan(30);
  expect(fixed.material.depthTest).toBe(true);
  const wrong = [...kept, ...hidden].filter((s, i) => {
    const k = start + i;
    return flash.getX(k) >= 0 || size.getX(k) > 2 || Math.hypot(p.getX(k) - s.x, -p.getZ(k) - s.y, p.getY(k) - s.h) > 0.001;
  });
  expect(wrong).toEqual([]);
  const twin = cutAway.twins.find((pair) => pair.whole === mesh)!.cut;
  const frame = (night: number) => lights.end(0, night, 1080, 60, 0.00004);
  cutAway.show(true);
  frame(1);
  expect([mesh.visible, twin.visible, lights.group.visible]).toEqual([false, true, true]);
  expect(twin.geometry.index!.count).toBe(mesh.geometry.index!.count / sites.length * kept.length);
  expect(fixed.geometry.drawRange.count).toBe(start + kept.length);
  cutAway.show(false);
  frame(1);
  expect(fixed.geometry.drawRange.count).toBe(p.count);
  frame(0);
  expect([mesh.visible, twin.visible, lights.group.visible]).toEqual([true, false, false]);
});
