import * as THREE from 'three';
import { expect, it } from 'vitest';
import { MeshBuilder } from '../src/render/builder.ts';
import { Lights } from '../src/render/lights.ts';
import { roadJunctions } from '../src/render/road-junctions.ts';
import { mastTop, signalSites } from '../src/render/road-signal-sites.ts';
import { CutAway } from '../src/render/static/cut-away.ts';
import { buildRoadLamps } from '../src/render/static/road-lamps.ts';
import { roadPools } from '../src/render/static/road-pools.ts';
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
const signals = signalSites(roads, new RoadNet(roads), viaductColumns(layout));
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

it('seats the longer arms on the existing overhead signal steel and lights Millbrae from several corners', () => {
  const shared = buildRoadLamps(layout, new CutAway(cutAway.over), paving, signals);
  expect(shared.sites.slice(0, sites.length)).toEqual(sites);
  const extensions = shared.sites.slice(sites.length);
  expect(extensions.length).toBeGreaterThan(70);
  const added = shared.mesh.geometry.index!.count - mesh.geometry.index!.count;
  expect(added / 3).toBeLessThanOrEqual(100 * extensions.length);
  const p = shared.mesh.geometry.attributes.position;
  const perArm = (p.count - position.count) / extensions.length;
  const junctions = new Set<number>();
  const traffic = pierLanes(roads, true);
  const patch = roadJunctions(roads).find((p) => signals.some((s) => s.link.junction === 1542 && s.mast && p.edges.has(roads.edges[s.mast.edge])))!;
  const [cx, cy] = patch.triangles[0];
  let millbrae = 0;
  for (const [i, s] of extensions.entries()) {
    const signal = signals.find((q) => q.mast?.foot === s.foot)!;
    const mast = signal.mast!;
    expect(mast.roadside).toBe(false);
    expect(s.mastTop).toBe(mastTop(mast));
    const f = s.foot;
    const u = (s.x - f.x) / 3.66, v = (s.y - f.y) / 3.66;
    expect(Math.hypot(u, v)).toBeCloseTo(1, 5);
    const arm = { x: f.x + 2 * u, y: f.y + 2 * v, heading: Math.atan2(v, u), halfAlong: 2.2, halfAcross: 0.28, top: s.h + 0.25 };
    expect(traffic(arm, mastTop(mast) - 0.08)).toBe(false);
    expect(paving.underside(s.x, s.y, f.h + 0.8, 0.5)).toBeGreaterThan(s.h + 0.5);
    // Only the short, narrower riser sits inside the signal tip. No extra post to the ground.
    const start = position.count + i * perArm;
    let low = Infinity;
    for (let k = start; k < start + perArm; k++) low = Math.min(low, p.getY(k));
    expect(low).toBeCloseTo(mastTop(mast) - 0.08, 4);
    expect(Math.hypot(p.getX(start) - f.x, -p.getZ(start) - f.y)).toBeLessThan(0.08);
    junctions.add(signal.link.junction);
    if (signal.link.junction === 1542) {
      // Centre of the shared pavement. These heads should aim into the junction.
      expect(Math.hypot(s.x - cx, s.y - cy)).toBeLessThan(Math.hypot(f.x - cx, f.y - cy));
      millbrae++;
    }
  }
  // A nearby post on a different level must not leave the crossing under it in darkness.
  const crossings = new Set(signals.filter((s) => s.mast && !s.mast.roadside).map((s) => s.link.junction));
  expect(crossings.size).toBeGreaterThan(40);
  expect(junctions).toEqual(crossings);
  expect(millbrae).toBeGreaterThanOrEqual(3);

  // Exercise the junction surface with only its own signal lights. The
  // centre and every triangle centroid must be inside a pool's visible disc.
  const asphalt = new MeshBuilder(), light = new MeshBuilder();
  const triangles = patch.triangles.slice(0, patch.plain);
  expect(triangles.length).toBeGreaterThan(80);
  for (const t of triangles) {
    const v = (i: number) => asphalt.vertex(t[i], t[i + 1], t[i + 2], 0, 0, 1, [1, 1, 1]);
    asphalt.tri(v(0), v(4), v(8));
  }
  const surface = new THREE.Mesh(asphalt.build());
  surface.name = 'road-raised-junctions';
  roadPools(light, new THREE.Group().add(surface), extensions.filter(s =>
    signals.some(q => q.link.junction === 1542 && q.mast?.foot === s.foot)));
  const pool = new THREE.Mesh(light.build());
  const ray = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, -1, 0));
  const inside = (x: number, y: number, h: number) => {
    ray.ray.origin.set(x, 20, -y);
    return ray.intersectObject(pool, false).some(({ uv, point }) =>
      uv && Math.hypot(uv.x - 0.5, uv.y - 0.5) < 0.5 && Math.abs(point.y - h - 0.004) < 0.001);
  };
  expect(inside(cx, cy, triangles[0][2])).toBe(true);
  expect(triangles.filter(t => !inside((t[0] + t[4] + t[8]) / 3,
    (t[1] + t[5] + t[9]) / 3, (t[2] + t[6] + t[10]) / 3))).toEqual([]);
});
