// Use the lanes the drivers follow and the bounds the renderer instances. A clear centre line
// alone misses a column through the side of a car or a beam just below a trailer roof.
import * as THREE from 'three';
import { OBB } from 'three/addons/math/OBB.js';
import { expect, it } from 'vitest';
import { MeshBuilder } from '../src/render/builder.ts';
import { TRAILER, VEHICLE_MODELS, VehicleLayer } from '../src/render/dynamic/vehicle-layer.ts';
import { piers } from '../src/render/static/structures.ts';
import { boxFile } from '../src/shared/convex.ts';
import { BENT_BEAM_DEPTH, pierBeam, pierColumns, pierless, pierSpots, RAIL_PIER_SPACING, RAIL_WIDTH, ROAD_PIER_SPACING, roadOnDeck, viaductColumns, type PierColumn } from '../src/shared/piers.ts';
import { onViaduct, visibleRuns } from '../src/shared/rail-runs.ts';
import { LANE_WIDTH, roadWidth, surfaceHeight } from '../src/shared/road-spec.ts';
import { RoadNet } from '../src/sim/roads/net.ts';
import { VehiclePoser } from '../src/sim/roads/pose.ts';
import { RoadTraffic, type VehicleKind } from '../src/sim/roads/traffic.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { drive, enter, roadsOf, scene as roadScene } from './helpers/small-roads.ts';

const layout = loadLayoutFromDisk();
const net = new RoadNet(layout.roads);
const carried = pierless(layout);
const models = loadModelsFromDisk([...Object.values(VEHICLE_MODELS).flatMap((list) => list.map((m) => m.id)), TRAILER.id]);
const posts = new MeshBuilder(), caps = new MeshBuilder();
const materials: { part: PierColumn; base: number; support: number }[] = [];
let support = 0;
function deck(pts: number[], width: number, spacing: number): void {
  piers(posts, pts, width, [1, 1, 1], spacing, carried, undefined, caps);
  for (const spot of pierSpots(pts, width, spacing, carried)) {
    for (const part of pierColumns(spot, width)) materials.push({ part, base: 0, support });
    const beam = pierBeam(spot, width);
    if (beam) materials.push({ part: beam, base: beam.top - BENT_BEAM_DEPTH, support });
    support++;
  }
}
for (const line of layout.rail.lines) {
  for (const { pts } of visibleRuns(line.pts)) if (onViaduct(pts)) deck(pts, RAIL_WIDTH[line.kind], RAIL_PIER_SPACING);
}
for (const edge of layout.roads.edges) if (roadOnDeck(edge)) deck(edge.pts, roadWidth(edge), ROAD_PIER_SPACING);

const placed = materials.map(({ part: p, base }) => new OBB(
  new THREE.Vector3(p.x, (p.top + base) / 2, -p.y),
  new THREE.Vector3(p.halfAlong, (p.top - base) / 2, p.halfAcross),
  new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationY(p.heading)),
));
const bounds = materials.map(({ part: p }) => {
  const r = Math.hypot(p.halfAlong, p.halfAcross);
  return [p.x - r, p.y - r, p.x + r, p.y + r];
});
const near = boxFile(bounds);

it('draws every support where walkers avoid it, with separate beams under neighbouring bridges', () => {
  const columns = viaductColumns(layout);
  expect(columns.length).toBeGreaterThan(1500);
  expect(support).toBeGreaterThan(1470);
  expect(materials.filter((m) => !m.base).map((m) => m.part)).toEqual(columns.map(({ of, ...c }) => c));
  const one = new MeshBuilder();
  piers(one, [0, 0, 9, 30, 0, 9], 4, [1, 1, 1]);
  for (const builder of [posts, caps]) {
    const positions = builder.build().getAttribute('position');
    let i = 0, worst = 0;
    for (const { part, base } of materials) {
      if ((builder === posts) !== (base === 0)) continue;
      const c = Math.cos(part.heading), s = Math.sin(part.heading);
      const vertices = one.vertexCount + (builder === caps ? 4 : 0);
      for (let v = 0; v < vertices; v++, i++) {
        const x = positions.getX(i) - part.x, y = -positions.getZ(i) - part.y, h = positions.getY(i);
        worst = Math.max(worst, Math.abs(Math.abs(x * c + y * s) - part.halfAlong),
          Math.abs(Math.abs(x * s - y * c) - part.halfAcross), Math.min(Math.abs(h - base), Math.abs(h - part.top)));
      }
    }
    expect(i).toBe(positions.count);
    expect(worst).toBeLessThan(0.001);
  }
  const clashes: number[][] = [];
  bounds.forEach((box, i) => {
    for (const j of near(box)) {
      if (j < i && materials[i].support !== materials[j].support && placed[i].intersectsOBB(placed[j])) clashes.push([i, j]);
    }
  });
  expect(clashes).toEqual([]);
});

it('closes the underside of the beams visible from the road below', () => {
  const mesh = new THREE.Mesh(caps.build(), new THREE.MeshBasicMaterial());
  const ray = new THREE.Raycaster();
  ray.ray.direction.set(0, 1, 0);
  for (const { part, base } of materials) if (base > 0) {
    ray.ray.origin.set(part.x, base - 0.5, -part.y);
    const hit = ray.intersectObject(mesh, false)[0];
    expect(hit?.distance).toBeCloseTo(0.5, 3);
    expect(hit.face?.normal.y).toBeLessThan(-0.999);
  }
});

it('clears the full width of every fitted lane, from the tyres through a trailer roof', () => {
  // In the column's frame, sweep its lower face down by the vehicle height. A lane triangle
  // touching that box anywhere along its grade would put a vehicle through the support.
  const hits: number[][] = [];
  const tri = new THREE.Triangle(), box = new THREE.Box3();
  let sections = 0;
  for (const link of net.links) for (let lane = 0; lane < link.lanes; lane++) {
    const corner = (at: number, side: number): THREE.Vector3 => {
      const p = new THREE.Vector3();
      net.linePoint(link, net.offset(link, lane) + side * LANE_WIDTH[link.cls] / 2, at, p);
      return p.setZ(surfaceHeight(p.z));
    };
    let a = corner(0, -1), b = corner(0, 1);
    for (const at of link.cum.slice(1)) {
      const c = corner(at, -1), d = corner(at, 1);
      box.setFromPoints([a, b, c, d]);
      for (const i of near([box.min.x, box.min.y, box.max.x, box.max.y])) {
        const { part: p, base } = materials[i];
        const local = (v: THREE.Vector3) => v.clone().sub(new THREE.Vector3(p.x, p.y, 0)).applyAxisAngle(new THREE.Vector3(0, 0, 1), -p.heading);
        box.min.set(-p.halfAlong, -p.halfAcross, base - 4.11);
        box.max.set(p.halfAlong, p.halfAcross, p.top);
        if (box.intersectsTriangle(tri.set(local(a), local(b), local(c))) || box.intersectsTriangle(tri.set(local(b), local(c), local(d)))) {
          hits.push([i, link.id, lane]);
        }
      }
      a = c;
      b = d;
      sections++;
    }
  }
  expect(sections).toBeGreaterThan(22000);
  expect(hits).toEqual([]);
});

/** Measure the largest extents from the vehicle centre, including the far models and trailer. */
function fleetBounds(): THREE.Vector3 {
  const layer = new VehicleLayer(models);
  const largest = new THREE.Vector3(), matrix = new THREE.Matrix4(), p = new THREE.Vector3();
  for (const kind of Object.keys(VEHICLE_MODELS) as VehicleKind[]) {
    const scene = roadScene([{ pts: [[0, 0], [50, 0]] }], 10);
    const v = enter(scene, kind, [0]);
    for (const id of VEHICLE_MODELS[kind].keys()) for (const distance of [100, 2500]) {
      v.id = id;
      layer.update([v], (_, __, out) => Object.assign(out, { x: 0, y: 0, z: 0, heading: 0 }), 1, distance);
      for (const mesh of layer.group.children) {
        if (!(mesh instanceof THREE.InstancedMesh) || !mesh.count) continue;
        mesh.getMatrixAt(0, matrix);
        const pos = mesh.geometry.getAttribute('position');
        for (let i = 0; i < pos.count; i++) {
          p.fromBufferAttribute(pos, i).applyMatrix4(matrix);
          largest.set(Math.max(largest.x, Math.abs(p.x)), Math.max(largest.y, Math.abs(p.z)), Math.max(largest.z, p.y));
        }
      }
    }
  }
  return largest;
}

/** Sweep an upright vehicle continuously over a tangent, including its overhang at each end.
 * Overlap has to happen at the same time on both pairs of box axes and vertically. */
function swept(a: THREE.Vector3, b: THREE.Vector3, size: THREE.Vector3, p: PierColumn, base: number): boolean {
  const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
  const u = dx / length, v = dy / length, c = Math.cos(p.heading), s = Math.sin(p.heading);
  let lo = 0, hi = 1;
  const meet = (at: number, change: number, radius: number) => {
    if (Math.abs(change) < 1e-9) return Math.abs(at) < radius;
    const first = (-radius - at) / change, last = (radius - at) / change;
    lo = Math.max(lo, Math.min(first, last));
    hi = Math.min(hi, Math.max(first, last));
    return hi > lo;
  };
  if (!meet(a.z + (size.z - base - p.top) / 2, b.z - a.z, (size.z + p.top - base) / 2)) return false;
  for (const [x, y] of [[u, v], [-v, u], [c, s], [-s, c]]) {
    const body = size.x * Math.abs(x * u + y * v) + size.y * Math.abs(x * v - y * u);
    const support = p.halfAlong * Math.abs(x * c + y * s) + p.halfAcross * Math.abs(x * s - y * c);
    if (!meet(x * (a.x - p.x) + y * (a.y - p.y), dx * x + dy * y, body + support)) return false;
  }
  return true;
}

it('leaves room for the nose and tail through the end of every lane section', () => {
  const size = fleetBounds();
  expect(size.x).toBeGreaterThan(6.7);
  expect(size.y).toBeGreaterThan(1.3);
  expect(size.z).toBeGreaterThan(4.1);
  const r = Math.hypot(size.x, size.y), hits: number[][] = [];
  for (const link of net.links) for (let lane = 0; lane < link.lanes; lane++) {
    const a = new THREE.Vector3(), b = new THREE.Vector3();
    for (const at of link.cum) {
      net.linePoint(link, net.offset(link, lane), at, b);
      b.z = surfaceHeight(b.z);
      if (at > 0) {
        const box = [Math.min(a.x, b.x) - r, Math.min(a.y, b.y) - r, Math.max(a.x, b.x) + r, Math.max(a.y, b.y) + r];
        for (const i of near(box)) if (swept(a, b, size, materials[i].part, materials[i].base)) hits.push([link.id, lane, i]);
      }
      a.copy(b);
    }
  }
  expect(hits).toEqual([]);
});

it('passes the fleet under both North Access Road viaducts in both lanes', () => {
  // Three connected streets and both crossing ramps from the actual layout. Originally the
  // supports of edges 522 and 734 stood 1.63 m and 0.17 m from the first lane's centre.
  const edges = [1872, 441, 1714, 522, 734];
  const roads = { nodes: layout.roads.nodes, edges: edges.map((i) => layout.roads.edges[i]) };
  const on = new RoadNet(roads);
  const link = (id: number) => on.links.find((l) => edges[l.edge] === net.links[id].edge && l.from === net.links[id].from)!.id;
  const layer = new VehicleLayer(models, roads);
  for (const bridge of roads.edges.slice(3)) {
    const supports = pierSpots(bridge.pts, roadWidth(bridge), ROAD_PIER_SPACING, carried);
    expect(supports.some((s) => s.legs && Math.hypot(s.x + 2282, s.y - 2174) < 10)).toBe(true);
  }
  const piers = near([-2288, 2167, -2274, 2183]).map((i) => placed[i]);
  expect(piers.length).toBeGreaterThanOrEqual(6);
  const matrix = new THREE.Matrix4();
  for (const lane of [0, 1]) for (const kind of Object.keys(VEHICLE_MODELS) as VehicleKind[]) {
    const scene = { roads, net: on, poser: new VehiclePoser(on), traffic: new RoadTraffic(on), link };
    const v = enter(scene, kind, [2619, 848, 2404], lane);
    const { samples } = drive(scene, v, { poses: 10, seconds: 30 });
    let count = 0;
    for (const p of samples) {
      if (Math.hypot(p.x + 2282, p.y - 2174) > 11) continue;
      layer.update([v], (_, __, out) => Object.assign(out, p), 1, 40, null, p.x, p.y);
      for (const mesh of layer.group.children) {
        if (!(mesh instanceof THREE.InstancedMesh) || !mesh.count) continue;
        mesh.getMatrixAt(0, matrix);
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        const local = mesh.geometry.boundingBox!;
        const body = new OBB().fromBox3(local).applyMatrix4(matrix);
        local.getCenter(body.center).applyMatrix4(matrix);
        expect(piers.some((column) => body.intersectsOBB(column)), `${kind} in lane ${lane} at ${p.time}`).toBe(false);
        count++;
      }
    }
    expect(count).toBeGreaterThan(20);
  }
});

it('moves to the free segment and takes its cutaway mark, keeping the next span in place', () => {
  const roads = roadsOf([
    { pts: [[0, 0, 8], [13, 0, 8], [52, 0, 8]], back: 0 },
    { pts: [[14, -35], [14, 35]], back: 0 },
  ], 10);
  const carries = pierless({ roads, terminals: { buildings: [], areas: [], pois: [] } });
  const e = roads.edges[0];
  const moved = pierSpots(e.pts, roadWidth(e), ROAD_PIER_SPACING, carries);
  expect(moved.map((p) => p.segment)).toEqual([0, 1]);
  expect(moved[1].x).toBe(42);
  const b = new MeshBuilder();
  piers(b, e.pts, roadWidth(e), [1, 1, 1], ROAD_PIER_SPACING, carries, [1, 0]);
  expect(b.unmarkedIndex()!.length).toBe(b.triangleCount * 3 / 2);
});
