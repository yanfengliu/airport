// The cuttings as they are drawn (src/render/static/cuttings.ts) and what of the ground is left
// undrawn over them: on a made-up road small enough to work out by hand, then on the map.
//
// The ground is not cut: it is left undrawn where the stencil is marked. So what is held here is
// the marking (first of all, flat on the ground, the crossings taken out again), which things are
// the ground's and which are not, and that what is drawn in the opening is where the road is.
// That the picture comes out so on the graphics card is held in tools/visual/cuttings-seen.mjs.

import * as THREE from 'three';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { RUNWAY_SHOULDER, STAND_PAVEMENT, TAXIWAY_SHOULDER, buildAirfieldGround } from '../src/render/static/airfield.ts';
import { OPENED } from '../src/render/static/common.ts';
import { buildCuttings } from '../src/render/static/cuttings.ts';
import { buildGroundGlow } from '../src/render/static/glow.ts';
import { CutAway } from '../src/render/static/cut-away.ts';
import { buildRoadLamps } from '../src/render/static/road-lamps.ts';
import { curbDecksOf } from '../src/shared/curb-decks.ts';
import { overArrivalsCurbs } from '../src/shared/over-arrivals-curbs.ts';
import { pavingOf } from '../src/shared/paving.ts';
import { buildGround } from '../src/render/static/ground.ts';
import { ParkedCars } from '../src/render/static/parked-cars.ts';
import { buildRail } from '../src/render/static/rail.ts';
import { ELEVATED_FROM, buildRoads } from '../src/render/static/roads.ts';
import { parkingLots } from '../src/shared/parking.ts';
import { CUT_MARGIN, MOUTH_SETBACK, cuttingFloors, cuttings, type Cuttings } from '../src/shared/road-cuttings.ts';
import { insidePolygon } from '../src/sim/terminal/fittings.ts';
import { standInCanvases } from './helpers/canvas.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { roadsOf, type Way } from './helpers/small-roads.ts';

/** Half the paving of the small scenes' roads, and half their cutting. */
const HALF = 3.8;
const SIDE = HALF + CUT_MARGIN;

beforeAll(() => standInCanvases());
afterAll(() => vi.unstubAllGlobals());

it('opens both lanes of a shallow curb to the bend where it meets grade', () => {
  const roads = roadsOf([{ pts: [[0, 0, -0.1], [24, 0, 0], [36, 3, 0]], lanes: 2, back: 0, cls: 'secondary' }], 10);
  roads.edges[0].curb = { floor: 'arrivals', building: 0, from: 0, to: roads.edges[0].len, at: [12, 0] };
  const built = buildCuttings(cuttings(roads, ELEVATED_FROM));
  const openings = named(built, 'cutting-openings');
  const floors = named(built, 'cutting-floors');
  const road = meshesOf(buildRoads(roads)).filter((mesh) => mesh.geometry.hasAttribute('roadOffset'));
  const ray = new THREE.Raycaster();
  ray.ray.direction.set(0, -1, 0);
  for (const x of [14, 20, 22, 23, 24, 26]) for (const y of [-1.7, 1.7]) {
    ray.ray.origin.set(x, 10, -y);
    const hit = ray.intersectObjects(road, false)[0];
    expect(hit, 'paving at ' + x + ', ' + y).toBeDefined();
    const z = hit.point.y;
    if (x <= 23) expect(z).toBeLessThan(0);
    if (x >= 26) expect(z).toBeCloseTo(0, 6);
    const below = z < -1e-6;
    expect(ray.intersectObject(openings, false).length > 0, 'opening at ' + x + ', ' + y).toBe(below);
    if (below) {
      const floor = ray.intersectObject(floors, false)[0].point.y;
      expect(floor).toBeLessThan(z);
      expect(z - floor).toBeLessThan(0.08);
    }
  }
});

it('keeps every real curb exposed in both lanes through its final centimetre below grade', () => {
  const layout = loadLayoutFromDisk();
  const built = buildCuttings(cuttings(layout.roads, ELEVATED_FROM));
  const openings = named(built, 'cutting-openings');
  const crossings = named(built, 'cutting-crossings');
  const ray = new THREE.Raycaster();
  ray.ray.direction.set(0, -1, 0);
  const tested = new Set<number>();
  for (const [id, edge] of layout.roads.edges.entries()) {
    if (!edge.curb) continue;
    const p = edge.pts;
    for (let k = 3; k < p.length; k += 3) {
      const [az, bz] = [p[k - 1], p[k + 2]];
      if ((az < -0.01) === (bz < -0.01)) continue;
      const t = (-0.01 - az) / (bz - az);
      const [dx, dy] = [p[k] - p[k - 3], p[k + 1] - p[k - 2]];
      const len = Math.hypot(dx, dy);
      for (const off of [-1.7, 0, 1.7]) {
        const x = p[k - 3] + dx * t + dy * off / len;
        const y = p[k - 2] + dy * t - dx * off / len;
        ray.ray.origin.set(x, 10, -y);
        expect(ray.intersectObject(openings, false).length, 'curb ' + id).toBeGreaterThan(0);
        expect(ray.intersectObject(crossings, false), 'curb ' + id).toHaveLength(0);
      }
      tested.add(id);
    }
  }
  expect(tested.size).toBeGreaterThanOrEqual(4);
});

/** A mesh's corners in map coordinates (x east, y north, h up), triangle by triangle, with the normal stored at each. */
interface Corner {
  x: number;
  y: number;
  h: number;
  nx: number;
  ny: number;
  nh: number;
}
function corners(mesh: THREE.Mesh): Corner[] {
  const [pos, normal, index] = [mesh.geometry.getAttribute('position'), mesh.geometry.getAttribute('normal'), mesh.geometry.getIndex()!];
  const out: Corner[] = [];
  for (let k = 0; k < index.count; k += 1) {
    const i = index.getX(k);
    out.push({ x: pos.getX(i), y: -pos.getZ(i), h: pos.getY(i), nx: normal.getX(i), ny: -normal.getZ(i), nh: normal.getY(i) });
  }
  return out;
}
const named = (group: THREE.Object3D, name: string): THREE.Mesh => group.getObjectByName(name) as THREE.Mesh;
const meshesOf = (group: THREE.Object3D): THREE.Mesh[] => {
  const out: THREE.Mesh[] = [];
  group.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) out.push(o as THREE.Mesh);
  });
  return out;
};
const material = (mesh: THREE.Mesh): THREE.Material => mesh.material as THREE.Material;
/** Whether a mesh is left undrawn where the ground is marked as opened. */
const ofTheGround = (mesh: THREE.Mesh): boolean => material(mesh).stencilWrite && material(mesh).stencilFunc === THREE.NotEqualStencilFunc && material(mesh).stencilRef === OPENED && material(mesh).stencilFuncMask === 0xff && material(mesh).stencilWriteMask === 0;
/** Whether a mesh changes the mark. */
const marks = (mesh: THREE.Mesh): boolean => material(mesh).stencilWrite && material(mesh).stencilWriteMask !== 0;
/** The way a triangle faces, from the order of its corners: the side it is seen from. */
function facing(a: Corner, b: Corner, c: Corner): [number, number, number] {
  const [ux, uy, uh, vx, vy, vh] = [b.x - a.x, b.y - a.y, b.h - a.h, c.x - a.x, c.y - a.y, c.h - a.h];
  const [fx, fy, fh] = [uy * vh - uh * vy, uh * vx - ux * vh, ux * vy - uy * vx];
  const length = Math.hypot(fx, fy, fh) || 1;
  return [fx / length, fy / length, fh / length];
}

/** Every wall of the cuttings as drawn stands at the edge of a floor, faces it, and is seen from it. */
function wallsFaceTheirRoads(cut: Cuttings, walls: THREE.Mesh): { count: number; wrong: string[] } {
  const floors = cuttingFloors(cut);
  const c = corners(walls);
  const wrong: string[] = [];
  for (let k = 0; k < c.length; k += 3) {
    const [p, q, r] = [c[k], c[k + 1], c[k + 2]];
    const at = `the wall at (${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.h.toFixed(1)})`;
    // Upright, its stored normal level and the way it is seen from.
    const [fx, fy, fh] = facing(p, q, r);
    if (Math.abs(fh) > 1e-6 || Math.abs(p.nh) > 1e-6) wrong.push(`${at} is not upright`);
    if (fx * p.nx + fy * p.ny < 0.999) wrong.push(`${at} is lit from one side and seen from the other`);
    // A hand in front of its foot there is floor at that height: it is the floor the wall stands on. (No
    // further: where a road first goes below the ground its cutting comes to a point.)
    const [mx, my] = [(p.x + q.x + r.x) / 3, (p.y + q.y + r.y) / 3];
    const foot = Math.min(p.h, q.h, r.h);
    const before = floors(mx + p.nx * 0.1, my + p.ny * 0.1);
    if (!before.some((z) => Math.abs(z - foot) < 0.3)) wrong.push(`${at} faces no floor at its foot (floors ${before.map((z) => z.toFixed(1)).join(', ') || 'none'}, foot ${foot.toFixed(1)})`);
  }
  return { count: c.length / 6, wrong };
}

describe('a road in a cutting, into a tunnel and out, with a street over the ramp', () => {
  // Down to 6.5 m below the ground in 120 m, 100 m of tunnel, and up again; a street on the ground crosses the way down.
  const ways: Way[] = [
    { pts: [[0, 0, 0], [120, 0, -6.5]] },
    { pts: [[120, 0, -6.5], [220, 0, -6.5]], tunnel: true },
    { pts: [[220, 0, -6.5], [340, 0, 0]] },
    { pts: [[60, -50, 0], [60, 50, 0]] },
  ];
  const roads = roadsOf(ways, 12);
  const cut = cuttings(roads, ELEVATED_FROM);
  const built = buildCuttings(cut);
  const floors = cuttingFloors(cut);

  it('marks the ground as opened before anything is drawn, whatever stands in front, and marks nothing else', () => {
    const openings = named(built, 'cutting-openings');
    const m = material(openings);
    expect([m.stencilWrite, m.stencilFunc, m.stencilRef, m.stencilZPass, m.stencilWriteMask]).toEqual([true, THREE.AlwaysStencilFunc, OPENED, THREE.ReplaceStencilOp, 0xff]);
    // Into the stencil alone, and not held back by what is nearer: the land is not there yet to be behind.
    expect([m.colorWrite, m.depthWrite, m.depthTest, m.side]).toEqual([false, false, false, THREE.DoubleSide]);
    expect(OPENED).not.toBe(0);
    // It is the floors, flat on the ground.
    const c = corners(openings);
    expect(c.length).toBe(cut.floor.length / 3);
    c.forEach((p, k) => {
      expect(p.h).toBe(0);
      expect(p.x).toBeCloseTo(cut.floor[k * 3], 4);
      expect(p.y).toBeCloseTo(cut.floor[k * 3 + 1], 4);
    });
    // Before everything else of the cuttings, and before whatever has no order of its own.
    for (const other of meshesOf(built)) if (other !== openings) expect(other.renderOrder, other.name).toBeGreaterThan(openings.renderOrder);
    expect(openings.renderOrder).toBeLessThan(-100);
    expect(meshesOf(built).filter(marks).map((mesh) => mesh.name)).toEqual(['cutting-openings', 'cutting-crossings']);
  });

  it('takes the street that crosses over out of the mark again: the ground stays under it', () => {
    const crossings = named(built, 'cutting-crossings');
    const m = material(crossings);
    expect([m.stencilWrite, m.stencilFunc, m.stencilRef, m.stencilZPass, m.stencilWriteMask]).toEqual([true, THREE.AlwaysStencilFunc, 0, THREE.ReplaceStencilOp, 0xff]);
    expect([m.colorWrite, m.depthWrite, m.depthTest]).toEqual([false, false, false]);
    // After the openings, and before anything that is seen.
    expect(crossings.renderOrder).toBeGreaterThan(named(built, 'cutting-openings').renderOrder);
    expect(crossings.renderOrder).toBeLessThan(-100);
    const c = corners(crossings);
    expect(c.length).toBe(cut.over.length / 2);
    expect(c.length).toBeGreaterThan(0);
    c.forEach((p, k) => {
      expect(p.h).toBe(0);
      expect(p.x).toBeCloseTo(cut.over[k * 2], 4);
      expect(p.y).toBeCloseTo(cut.over[k * 2 + 1], 4);
      // The street's paving, where the ramp is under it.
      expect(Math.abs(p.x - 60)).toBeLessThan(HALF + 1e-6);
    });
  });

  it('lays the floor a little under the road, where the road is', () => {
    const c = corners(named(built, 'cutting-floors'));
    expect(c.length).toBe(cut.floor.length / 3);
    const under = cut.floor[2] - c[0].h;
    expect(under).toBeGreaterThan(0.01);
    expect(under).toBeLessThan(0.1);
    c.forEach((p, k) => {
      expect(p.x).toBeCloseTo(cut.floor[k * 3], 4);
      expect(p.y).toBeCloseTo(cut.floor[k * 3 + 1], 4);
      expect(cut.floor[k * 3 + 2] - p.h).toBeCloseTo(under, 5);
      expect(p.h).toBeLessThan(0);
      expect(p.nh).toBe(1);
    });
    // Seen from above.
    for (let k = 0; k < c.length; k += 3) expect(facing(c[k], c[k + 1], c[k + 2])[2]).toBeGreaterThan(0.99);
    // It casts no shadow on the road that is painted on it, and takes the walls' shadows.
    expect([named(built, 'cutting-floors').castShadow, named(built, 'cutting-floors').receiveShadow]).toEqual([false, true]);
  });

  it('stands a wall up each side from the floor to the ground, facing the road and seen from it', () => {
    const walls = named(built, 'cutting-walls');
    const { count, wrong } = wallsFaceTheirRoads(cut, walls);
    expect(wrong).toEqual([]);
    expect(count).toBe(cut.walls.length / 7);
    const c = corners(walls);
    const under = cut.floor[2] - corners(named(built, 'cutting-floors'))[0].h;
    // The north wall faces south and the south wall north; their tops are at the ground and their feet on the floor.
    let [north, south] = [0, 0];
    for (const p of c) {
      if (Math.abs(p.y - SIDE) < 1e-4 && Math.abs(p.ny + 1) < 1e-6) north += 1;
      if (Math.abs(p.y + SIDE) < 1e-4 && Math.abs(p.ny - 1) < 1e-6) south += 1;
      expect(p.h).toBeLessThanOrEqual(1e-6);
      if (p.h < -1e-6 && Math.abs(Math.abs(p.y) - SIDE) < 1e-4) expect(floors(p.x, Math.sign(p.y) * (SIDE - 0.01)).some((z) => Math.abs(z - under - p.h) < 1e-4), `the foot at (${p.x}, ${p.y}, ${p.h})`).toBe(true);
    }
    expect(north).toBeGreaterThan(100);
    expect(south).toBe(north);
    // A wall is lit and casts its shadow on the road.
    expect(walls.castShadow).toBe(true);
    expect(material(walls).side).toBe(THREE.FrontSide);
  });

  it('draws each tunnel’s mouth dark, just in front of the wall across it, from the road to under a lintel', () => {
    const mouths = named(built, 'tunnel-mouths');
    const c = corners(mouths);
    expect(c.length).toBe(12);
    for (const [quad, x, into] of [[c.slice(0, 6), 120 + MOUTH_SETBACK, 1], [c.slice(6), 220 - MOUTH_SETBACK, -1]] as const) {
      for (const p of quad) {
        // In front of the wall, on the open side, by less than a hand.
        expect((x - p.x) * into).toBeGreaterThan(0.005);
        expect((x - p.x) * into).toBeLessThan(0.06);
        expect([p.nx, p.ny, p.nh]).toEqual([-into, -0, 0].map((v) => v + 0));
      }
      // Seen from the open side.
      expect(facing(quad[0], quad[1], quad[2])[0]).toBeCloseTo(-into, 6);
      // As wide as the tunnel's road, from just under it up to 5 m: there is 6.5 m of wall, and the lintel is the rest.
      expect(Math.min(...quad.map((p) => p.y))).toBeCloseTo(-HALF, 4);
      expect(Math.max(...quad.map((p) => p.y))).toBeCloseTo(HALF, 4);
      expect(Math.min(...quad.map((p) => p.h))).toBeLessThan(-6.5);
      expect(Math.min(...quad.map((p) => p.h))).toBeGreaterThan(-6.6);
      expect(Math.max(...quad.map((p) => p.h))).toBeCloseTo(-1.5, 6);
    }
    // Unlit: the dark of a tunnel is dark at noon.
    expect((mouths.material as THREE.MeshBasicMaterial).isMeshBasicMaterial).toBe(true);
    const colour = mouths.geometry.getAttribute('color');
    for (let i = 0; i < colour.count; i += 1) expect(Math.max(colour.getX(i), colour.getY(i), colour.getZ(i))).toBeLessThan(0.02);
  });

  it('gives a low wall a mouth only as high as leaves it a lintel, and none where a tunnel is too shallow for one', () => {
    const at = (depth: number): Corner[] => {
      const shallow = cuttings(roadsOf([{ pts: [[0, 0, 0], [120, 0, -depth]] }, { pts: [[120, 0, -depth], [220, 0, -depth]], tunnel: true }], 12), ELEVATED_FROM);
      expect(shallow.mouths.length).toBe(7);
      return corners(named(buildCuttings(shallow), 'tunnel-mouths'));
    };
    // Four metres down: 3.3 m of mouth under 0.7 m of wall.
    expect(Math.max(...at(4).map((p) => p.h))).toBeCloseTo(-0.7, 6);
    // A metre and a half down there is no room for a mouth a vehicle could go in at.
    expect(at(1.5)).toEqual([]);
  });

  it('has the dark far under it all, wider than the cuttings: what shows through a gap between two floors', () => {
    const pit = corners(named(built, 'cutting-pit'));
    const lowest = Math.min(...cut.floor.filter((_, k) => k % 3 === 2));
    for (const p of pit) expect(p.h).toBeLessThan(lowest - 5);
    expect(Math.min(...pit.map((p) => p.x))).toBeLessThan(0);
    expect(Math.max(...pit.map((p) => p.x))).toBeGreaterThan(340);
    expect(Math.min(...pit.map((p) => p.y))).toBeLessThan(-SIDE);
    expect(Math.max(...pit.map((p) => p.y))).toBeGreaterThan(SIDE);
    expect(facing(pit[0], pit[1], pit[2])[2]).toBeGreaterThan(0.99);
  });

  it('lays the tunnel’s road in the open as far as its mouths, and none of it between them', () => {
    const xs = (group: THREE.Group, name: RegExp): number[] => meshesOf(group).filter((mesh) => name.test(mesh.name)).flatMap((mesh) => corners(mesh).filter((p) => Math.abs(p.y) < 20 && p.h < -6).map((p) => Math.round(p.x * 1000) / 1000));
    // The paving and its casing.
    for (const name of [/^road-\d/, /^road-casing$/]) {
      const withEnds = xs(buildRoads(roads, () => false, cut.ends), name);
      expect(Math.max(...withEnds.filter((x) => x < 170)), String(name)).toBe(120 + MOUTH_SETBACK);
      expect(Math.min(...withEnds.filter((x) => x > 170)), String(name)).toBe(220 - MOUTH_SETBACK);
      // Without them the road stops at the tunnel's ends, short of the mouths.
      const without = xs(buildRoads(roads), name);
      expect(Math.max(...without.filter((x) => x < 170)), String(name)).toBe(120);
      expect(Math.min(...without.filter((x) => x > 170)), String(name)).toBe(220);
    }
    // Under the ground between the mouths nothing is laid: one long piece would have its corners at the ends only.
    const laid = (group: THREE.Group, x: number): boolean => {
      for (const mesh of meshesOf(group)) {
        if (!/^road-/.test(mesh.name)) continue;
        const c = corners(mesh);
        for (let k = 0; k < c.length; k += 3) {
          if (Math.min(c[k].h, c[k + 1].h, c[k + 2].h) > -6) continue;
          const side = (p: Corner, q: Corner): number => (q.x - p.x) * (0 - p.y) - (q.y - p.y) * (x - p.x);
          const [u, v, w] = [side(c[k], c[k + 1]), side(c[k + 1], c[k + 2]), side(c[k + 2], c[k])];
          if ((u >= 0 && v >= 0 && w >= 0) || (u <= 0 && v <= 0 && w <= 0)) return true;
        }
      }
      return false;
    };
    const withEnds = buildRoads(roads, () => false, cut.ends);
    expect([121.5, 124, 170, 216, 218.5].map((x) => laid(withEnds, x))).toEqual([true, false, false, false, true]);
    expect([119, 121.5, 170, 218.5, 221].map((x) => laid(buildRoads(roads), x))).toEqual([true, false, false, false, true]);
  });

  it('is nothing at all where no road is below the ground', () => {
    const flat = buildCuttings(cuttings(roadsOf([{ pts: [[0, 0, 0], [100, 0, 0]] }, { pts: [[100, 0, 0], [200, 0, 6]], bridge: true }], 12), ELEVATED_FROM));
    expect(flat.children).toEqual([]);
  });
});

describe('the map as it is drawn', () => {
  const layout = loadLayoutFromDisk();
  const cut = cuttings(layout.roads, ELEVATED_FROM);
  /** Everything that lies on the ground or is drawn in it, each under its own group. */
  const world = (): THREE.Group => {
    const group = new THREE.Group();
    const paving = pavingOf(layout.roads.edges);
    const over = overArrivalsCurbs(layout.roads.edges, curbDecksOf(layout, paving), layout.buildings.buildings);
    const lights = buildRoadLamps(layout, new CutAway(over), paving);
    const streets = buildRoads(layout.roads, () => false, cut.ends);
    group.add(buildGround(layout.land).group, buildAirfieldGround(layout.airfield), buildCuttings(cut), streets, buildRail(layout.rail), lights.mesh, buildGroundGlow(layout.airfield, streets, lights.sites).mesh, new ParkedCars(parkingLots(layout), []).group);
    return group;
  };
  /** The group a mesh was built in. */
  const maker = (mesh: THREE.Mesh): string => mesh.parent?.name ?? '';
  const flat = (mesh: THREE.Mesh): boolean => {
    const pos = mesh.geometry.getAttribute('position');
    if (!pos?.count) return false;
    for (let i = 0; i < pos.count; i += 1) if (Math.abs(pos.getY(i)) > 1e-6) return false;
    return true;
  };

  it('leaves the ground undrawn over a cutting: the land, the bay under it, and all that is painted on them', () => {
    const tested = meshesOf(world()).filter(ofTheGround);
    const names = [...new Set(tested.map((mesh) => `${maker(mesh)}/${mesh.name || 'text'}`))].sort();
    expect(names).toEqual(['airfield/airfield-paint', 'airfield/aprons', 'airfield/runway-shoulders', 'airfield/runways', 'airfield/taxiway-shoulders', 'airfield/taxiways', 'airfield/text', 'ground/bay', 'ground/ground-cover', 'ground/land', 'parked-cars/parking-lines']);
    // Every one of them lies in the ground itself, where the mark is exact; the bay is under it.
    for (const mesh of tested) if (mesh.name !== 'bay') expect(flat(mesh), mesh.name).toBe(true);
  });

  it('has nothing else flat on the ground but the roads, which are drawn in a cutting and over one alike', () => {
    // Whatever is made to lie on the ground is the ground's or a road's: a new thing painted there is to be one or the other.
    const lying = meshesOf(world()).filter((mesh) => flat(mesh) && !ofTheGround(mesh) && !marks(mesh));
    expect([...new Set(lying.map(maker))].sort()).toEqual(['roads']);
    // And nothing of the roads, the railways or the glow of their lamps is the ground's.
    for (const mesh of meshesOf(world())) if (['roads', 'rail', 'cuttings', ''].includes(maker(mesh))) expect(ofTheGround(mesh), mesh.name).toBe(false);
    // The shore's wall and its rocks stand in front of a cutting like anything else: only the land's flat top is opened.
    expect(ofTheGround(named(world(), 'shore'))).toBe(false);
  });

  it('marks only the cuttings, and those before anything is drawn', () => {
    const all = meshesOf(world());
    expect(all.filter(marks).map((mesh) => mesh.name)).toEqual(['cutting-openings', 'cutting-crossings']);
    const openings = all.find((mesh) => mesh.name === 'cutting-openings')!;
    const crossings = all.find((mesh) => mesh.name === 'cutting-crossings')!;
    for (const mesh of all) {
      if (mesh !== openings) expect(mesh.renderOrder, mesh.name).toBeGreaterThan(openings.renderOrder);
      if (mesh !== openings && mesh !== crossings) expect(mesh.renderOrder, mesh.name).toBeGreaterThan(crossings.renderOrder);
    }
    // Neither is see-through: they are drawn with the solid things, in their order, ahead of them all.
    expect([material(openings).transparent, material(crossings).transparent]).toEqual([false, false]);
  });

  it('opens the ground under nothing that aircraft roll on, and in no apron', () => {
    // No aircraft is to roll over a hole. None of the map's cuttings is on the airfield: its service roads are on the apron (apron-roads.test.ts).
    const floors = cuttingFloors(cut);
    const under: string[] = [];
    let places = 0;
    const across = (pts: readonly number[], half: number, what: string): void => {
      for (let i = 2; i < pts.length; i += 2) {
        const [ax, ay, bx, by] = [pts[i - 2], pts[i - 1], pts[i], pts[i + 1]];
        const length = Math.hypot(bx - ax, by - ay) || 1;
        for (let s = 0; s <= length; s += 2) {
          for (let o = -half; o <= half; o += 2) {
            const [x, y] = [ax + ((bx - ax) * s - (by - ay) * o) / length, ay + ((by - ay) * s + (bx - ax) * o) / length];
            places += 1;
            if (floors(x, y).length && under.length < 10) under.push(`${what} at (${x.toFixed(0)}, ${y.toFixed(0)})`);
          }
        }
      }
    };
    for (const e of layout.airfield.edges) {
      if (e.kind === 'twy') across(e.pts, TAXIWAY_SHOULDER / 2, 'a taxiway');
      else if (e.kind === 'stand') across(e.pts, STAND_PAVEMENT / 2, 'a stand');
    }
    for (const r of layout.airfield.runways) across([r.ends[0].x, r.ends[0].y, r.ends[1].x, r.ends[1].y], r.width / 2 + RUNWAY_SHOULDER, 'a runway');
    expect(places).toBeGreaterThan(200000);
    expect(under).toEqual([]);
    for (let i = 0; i < cut.floor.length; i += 9) {
      const [x, y] = [(cut.floor[i] + cut.floor[i + 3] + cut.floor[i + 6]) / 3, (cut.floor[i + 1] + cut.floor[i + 4] + cut.floor[i + 7]) / 3];
      for (const apron of layout.airfield.aprons) if (insidePolygon(apron.poly, x, y)) under.push(`an apron at (${x.toFixed(0)}, ${y.toFixed(0)})`);
    }
    expect(under.slice(0, 10)).toEqual([]);
  });

  it('stands every wall facing the road it is beside, and seen from it', () => {
    const { count, wrong } = wallsFaceTheirRoads(cut, named(buildCuttings(cut), 'cutting-walls'));
    expect(count).toBeGreaterThan(10000);
    expect(wrong).toEqual([]);
  });

  it('draws a mouth at every tunnel’s end that is deep enough for one, facing out of the tunnel', () => {
    const c = corners(named(buildCuttings(cut), 'tunnel-mouths'));
    expect(c.length).toBe((cut.mouths.length / 7) * 6);
    for (let k = 0; k < cut.mouths.length / 7; k += 1) {
      const [x, y, z, dx, dy, half] = cut.mouths.slice(k * 7, k * 7 + 7);
      const quad = c.slice(k * 6, k * 6 + 6);
      for (const p of quad) {
        const [ox, oy] = [p.x - x, p.y - y];
        // In the plane of the wall, a little in front of it; within the road's width; above the road.
        expect(-(ox * dx + oy * dy)).toBeGreaterThan(0.005);
        expect(-(ox * dx + oy * dy)).toBeLessThan(0.06);
        expect(Math.abs(ox * -dy + oy * dx)).toBeLessThan(half + 1e-4);
        expect(p.h).toBeGreaterThan(z - 0.1);
        expect(p.h).toBeLessThan(-0.6);
        expect(p.nx * dx + p.ny * dy).toBeCloseTo(-1, 4);
      }
      const [fx, fy] = facing(quad[0], quad[1], quad[2]);
      expect(fx * dx + fy * dy).toBeCloseTo(-1, 4);
    }
  });
});
