// The arrivals curbs lie under the departures roadway, and the International Terminal's under its
// upper roadway, which hid everyone walking out to a ride, and the cars waiting for them, from every
// view above it: found on 9 December, once the view followed what it follows onto each level, with
// a traveller followed out of baggage claim to Terminal 1's curb and the view on the top of the deck.
// Now the Arrivals view leaves out what lies over the arrivals curbs, and what stands on that, and
// the other views draw everything as they did (src/shared/over-arrivals-curbs.ts, drawn by
// src/render/static/cut-away.ts); and someone at an arrivals curb, or a car beside one, is on the
// arrivals level, so that jumping to them and following them show them (`floorHintForEntity`).
// Through real clicks, tools/visual/controls.mjs follows a traveller out of baggage claim to the
// curb and on until they are gone, and finds them picked where they are drawn all the way, and seen
// but where the arrivals level's halls stand over them. The Domestic Garage's car park stood over
// some of the curbs too until its copies of the kit's model were laid within its footprint (10
// December), not over the whole box round it (src/shared/kit-buildings.ts).

import * as THREE from 'three';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PeopleLayer } from '../src/render/dynamic/people-layer.ts';
import { VehicleLayer } from '../src/render/dynamic/vehicle-layer.ts';
import { buildBuildings } from '../src/render/static/buildings.ts';
import { buildCurbDeckMeshes } from '../src/render/static/curb-decks.ts';
import { CUT_AWAY, CutAway } from '../src/render/static/cut-away.ts';
import { buildGroundGlow } from '../src/render/static/glow.ts';
import { buildRoadLamps } from '../src/render/static/road-lamps.ts';
import { ELEVATED_FROM, buildRoads } from '../src/render/static/roads.ts';
import { facadeTextures } from '../src/render/textures.ts';
import { buildStaticWorld, type StaticWorld } from '../src/render/world.ts';
import { curbDecksOf } from '../src/shared/curb-decks.ts';
import { alongLine } from '../src/shared/curbs.ts';
import { KIT_BUILDINGS } from '../src/shared/kit-buildings.ts';
import { CUT_ABOVE, overArrivalsCurbs, type OverArrivalsCurbs } from '../src/shared/over-arrivals-curbs.ts';
import { pavingOf } from '../src/shared/paving.ts';
import { cuttings } from '../src/shared/road-cuttings.ts';
import { CONFIG } from '../src/sim/config.ts';
import { floorHintForEntity } from '../src/sim/planned-path.ts';
import { VehiclePoser, type Pose } from '../src/sim/roads/pose.ts';
import { Sim } from '../src/sim/sim.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { standInCanvases } from './helpers/canvas.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const layout = loadLayoutFromDisk();
const decks = curbDecksOf(layout, pavingOf(layout.roads.edges));
const over = overArrivalsCurbs(layout.roads.edges, decks, layout.buildings.buildings);

/** A square `half` metres either way of (x, y), as a ring of x, y pairs. */
const square = (x: number, y: number, half: number): number[] => [x - half, y - half, x + half, y - half, x + half, y + half, x - half, y + half];
/** Whether some of an arrivals curb's ground lies within `half` metres either way of (x, y): over it from any height. */
const nearGround = (x: number, y: number, half: number): boolean => over.over(square(x, y, half), Infinity);

/** The point `s` metres along a polyline of x, y, z points. */
function pointAlong(pts: readonly number[], s: number): [number, number] {
  let run = 0;
  for (let i = 3; i < pts.length; i += 3) {
    const length = Math.hypot(pts[i] - pts[i - 3], pts[i + 1] - pts[i - 2]);
    if (run + length >= s) {
      const t = length ? (s - run) / length : 0;
      return [pts[i - 3] + (pts[i] - pts[i - 3]) * t, pts[i - 2] + (pts[i + 1] - pts[i - 2]) * t];
    }
    run += length;
  }
  return [pts[pts.length - 3], pts[pts.length - 2]];
}

/** The meshes under `group`, in order. */
function meshesOf(group: THREE.Object3D): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  group.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) out.push(o as THREE.Mesh);
  });
  return out;
}

/** For each mesh drawn under `group`, how many of its triangles lie over an arrivals curb's ground more than `CUT_ABOVE` over it, and the lowest of them. */
function drawnOver(group: THREE.Object3D, curbs: OverArrivalsCurbs): Map<string, { triangles: number; lowest: number }> {
  group.updateMatrixWorld(true);
  const found = new Map<string, { triangles: number; lowest: number }>();
  const p = new THREE.Vector3();
  const place = new THREE.Matrix4();
  const ring = [0, 0, 0, 0, 0, 0];
  group.traverseVisible((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const instanced = (mesh as THREE.InstancedMesh).isInstancedMesh ? (mesh as THREE.InstancedMesh) : null;
    const position = mesh.geometry.getAttribute('position');
    const index = mesh.geometry.index;
    const count = index ? index.count : position.count;
    for (let copy = 0; copy < (instanced ? instanced.count : 1); copy += 1) {
      if (instanced) instanced.getMatrixAt(copy, place).premultiply(mesh.matrixWorld);
      else place.copy(mesh.matrixWorld);
      for (let i = 0; i < count; i += 3) {
        let low = Infinity;
        for (let k = 0; k < 3; k += 1) {
          p.fromBufferAttribute(position, index ? index.getX(i + k) : i + k).applyMatrix4(place);
          [ring[k * 2], ring[k * 2 + 1]] = [p.x, -p.z];
          low = Math.min(low, p.y);
        }
        if (!curbs.over(ring, low)) continue;
        const was = found.get(mesh.name) ?? { triangles: 0, lowest: Infinity };
        found.set(mesh.name, { triangles: was.triangles + 1, lowest: Math.min(was.lowest, low) });
      }
    }
  });
  return found;
}

describe('what lies over the arrivals curbs', () => {
  it('has the ground of every arrivals curb on the map, along the whole of each', () => {
    const curbs = layout.roads.edges.filter((e) => e.curb?.floor === 'arrivals');
    const terminals = new Set(curbs.map((e) => layout.terminals.buildings[e.curb!.building].name));
    // Terminals 1, 2 and 3 and the International Terminal.
    expect(terminals.size, [...terminals].join(', ')).toBe(4);
    for (const e of curbs) {
      const line = (e.mapped ?? e).pts;
      for (let s = e.curb!.from; s <= e.curb!.to; s += 5) {
        const [x, y] = pointAlong(line, s);
        expect(nearGround(x, y, 1), `road ${e.name} ${s.toFixed(0)} m along`).toBe(true);
      }
    }
  });

  it('is the roadway over the curbs, the walks along it and the skybridges, and nothing on the ground', () => {
    // The departures roadways over the domestic terminals' curbs, and the International Terminal's upper roadway over its own.
    expect(over.segments.size).toBeGreaterThanOrEqual(10);
    expect(over.strips.size).toBeGreaterThanOrEqual(4);
    expect(over.crosswalks.size).toBeGreaterThanOrEqual(4);
    expect([...over.buildings].every((b) => (b.minHeight ?? 0) > ELEVATED_FROM)).toBe(true);
    for (const [index, marks] of over.segments) {
      const e = layout.roads.edges[index];
      for (let k = 0; k < marks.length; k += 1) if (marks[k]) expect(Math.max(e.pts[k * 3 + 2], e.pts[k * 3 + 5]), `road ${e.name}`).toBeGreaterThan(ELEVATED_FROM);
    }
    for (const strip of over.strips.keys()) expect(strip.elevated).toBe(true);
  });
});

describe('the Arrivals view', () => {
  let world: StaticWorld;
  beforeAll(() => {
    standInCanvases();
    // With the models, as the app draws it: the kit's buildings among them.
    world = buildStaticWorld(layout, loadModelsFromDisk());
  });
  afterAll(() => vi.unstubAllGlobals());

  it(`draws nothing over an arrivals curb more than ${CUT_ABOVE} m over it but the AirTrain, where every other view draws the roadway`, () => {
    // As the view with the roofs lifted draws the static world: the terminals' shells left out.
    world.terminalShell.visible = false;
    world.cutAway.show(true);
    // The AirTrain's guideway crosses over some of the curbs of Terminals 1, 2 and 3, and runs along
    // the outer road of Terminal 3's, 18.7 m up and more: a camera lower than that, as one that
    // follows someone there is, sees everyone under it, and the Arrivals view draws it whole, with
    // the trains on it. The Domestic Garage's car park, laid in copies of the kit's model over the
    // whole box round its footprint, stood over the islands and outer roads of those curbs until its
    // copies were laid over the footprint itself (10 December): it is among what is drawn here.
    const left = drawnOver(world.group, over);
    expect(meshesOf(world.group).some((mesh) => mesh.name === `kit-${KIT_BUILDINGS.garage.id}`)).toBe(true);
    expect([...left.keys()].filter((name) => !name.startsWith('rail-'))).toEqual([]);
    for (const [name, { lowest }] of left) expect(lowest, name).toBeGreaterThan(18);
    world.cutAway.show(false);
    const before = drawnOver(world.group, over);
    for (const name of ['road-structures', 'curb-sidewalks', 'curb-structures', 'curb-crosswalks-raised', 'building-walls', 'ground-glow']) expect(before.get(name)?.triangles ?? 0, name).toBeGreaterThan(0);
    expect([...before.values()].reduce((sum, { triangles }) => sum + triangles, 0)).toBeGreaterThan(3000);
    world.terminalShell.visible = true;
  });

  it('draws the rest of each mesh as the other views do, and leaves out nothing far from an arrivals curb', () => {
    expect(world.cutAway.twins.length).toBeGreaterThanOrEqual(8);
    let left = 0;
    let farthest = 0;
    const p = new THREE.Vector3();
    for (const { whole, cut } of world.cutAway.twins) {
      // The same vertices, and of the mesh's triangles all but some, in the order the mesh draws them.
      for (const name of Object.keys(whole.geometry.attributes)) expect(cut.geometry.getAttribute(name), `${whole.name} ${name}`).toBe(whole.geometry.getAttribute(name));
      expect([cut.material, cut.renderOrder, cut.castShadow, cut.receiveShadow, cut.name]).toEqual([whole.material, whole.renderOrder, whole.castShadow, whole.receiveShadow, whole.name + CUT_AWAY]);
      const all = whole.geometry.index!.array;
      const kept = cut.geometry.index!.array;
      const position = whole.geometry.getAttribute('position');
      let j = 0;
      for (let i = 0; i < all.length; i += 3) {
        if (j < kept.length && kept[j] === all[i] && kept[j + 1] === all[i + 1] && kept[j + 2] === all[i + 2]) {
          j += 3;
          continue;
        }
        left += 1;
        // How far from an arrivals curb's ground the middle of what is left out is.
        let [x, y] = [0, 0];
        for (let k = 0; k < 3; k += 1) {
          p.fromBufferAttribute(position, all[i + k]);
          [x, y] = [x + p.x / 3, y - p.z / 3];
        }
        let reach = 0;
        while (!nearGround(x, y, reach) && reach < 200) reach += 5;
        farthest = Math.max(farthest, reach);
      }
      expect(j, whole.name).toBe(kept.length);
    }
    expect(left).toBeGreaterThan(1000);
    // A stretch of deck goes whole, so some of it reaches beyond the curb, but not far.
    expect(farthest).toBeLessThanOrEqual(60);
  });

  it('builds in every other view just what it built before', () => {
    const cut = cuttings(layout.roads, ELEVATED_FROM);
    const facades = facadeTextures();
    const build = (cutAway?: CutAway): THREE.Group => {
      const group = new THREE.Group();
      const streets = buildRoads(layout.roads, () => false, cut.ends, decks.suppressParapet, cutAway);
      const lamps = buildRoadLamps(layout, cutAway ?? new CutAway(over), pavingOf(layout.roads.edges));
      group.add(
        streets,
        lamps.mesh,
        buildCurbDeckMeshes(decks, cutAway),
        buildBuildings(layout.buildings, facades, undefined, true, cutAway).group,
        buildGroundGlow(layout.airfield, streets, lamps.sites, cutAway).mesh,
      );
      return group;
    };
    // The lamp survey always knows about the curbs, so even its standalone
    // build includes an invisible second index. Compare the complete mesh.
    const plain = meshesOf(build()).filter(mesh => mesh.name !== 'road-lamps' + CUT_AWAY);
    const cutAway = new CutAway(over);
    const marked = meshesOf(build(cutAway)).filter((mesh) => !mesh.name.endsWith(CUT_AWAY) && !cutAway.extras.includes(mesh));
    expect(cutAway.twins.length).toBeGreaterThanOrEqual(8);
    expect(marked.map((mesh) => mesh.name)).toEqual(plain.map((mesh) => mesh.name));
    marked.forEach((mesh, n) => {
      const was = plain[n].geometry;
      const is = mesh.geometry;
      expect(Object.keys(is.attributes).sort(), mesh.name).toEqual(Object.keys(was.attributes).sort());
      for (const [name, array] of [...Object.keys(was.attributes).map((key) => [key, was.getAttribute(key).array] as const), ['index', was.index!.array] as const]) {
        const now = name === 'index' ? is.index!.array : is.getAttribute(name).array;
        let differ = now.length === array.length ? 0 : -1;
        for (let i = 0; differ >= 0 && i < array.length; i += 1) if (!Object.is(now[i], array[i])) differ += 1;
        expect(differ, `${mesh.name} ${name}`).toBe(0);
      }
      expect(mesh.visible, mesh.name).toBe(true);
    });
  });
});

describe('what is at an arrivals curb', () => {
  // Five minutes of an afternoon: travellers walking out to the arrivals curbs and the cars waiting
  // for them, travellers walking in from the departures curbs and the garages' decks, and the
  // traffic over the curbs on the roadways. Started as the app starts the airport.
  const sim = new Sim(layout, { seed: 7, startTime: 14 * 3600, roads: true, people: true });
  sim.warmUp(CONFIG.warmUp.seconds, CONFIG.warmUp.roads);
  const t = sim.terminals!;
  const p = t.people;
  const roads = sim.roads!;
  const poser = new VehiclePoser(roads.net);
  const pose: Pose = { x: 0, y: 0, z: 0, heading: 0 };
  const counts = { atCurb: 0, onGround: 0, inTerminal: 0, elsewhere: 0, peopleLeftOut: 0, carsAtCurb: 0, carsOffCurb: 0, carsLeftOut: 0 };
  const wrong: string[] = [];
  const terminals = layout.terminals.buildings.map((b) => b.poly.outer);
  const inside = (ring: readonly number[], x: number, y: number): boolean => {
    let within = false;
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
      if (ring[i + 1] > y !== ring[j + 1] > y && x < ((ring[j] - ring[i]) * (y - ring[i + 1])) / (ring[j + 1] - ring[i + 1]) + ring[i]) within = !within;
    }
    return within;
  };
  // What the people's and the vehicles' layers draw, every ten seconds, as the Arrivals view has
  // them and without what it leaves out, as every other view has them: those walking a curb's walks
  // and not on the arrivals level, and the cars, on what the Arrivals view leaves out are drawn in
  // every other view and not in it, and everyone and everything else is drawn in both.
  standInCanvases();
  const peopleLayer = new PeopleLayer(60_000);
  const vehicleLayer = new VehicleLayer();
  const drawing = { looks: 0, peopleLeftOut: 0, carsLeftOut: 0 };
  const drawingWrong: string[] = [];
  const idOf = new Map<number, number>();
  const drawnPeople = (cutAway: boolean): Set<number> => {
    peopleLayer.floors = [true, false, false];
    peopleLayer.showCurb = true;
    peopleLayer.curbHidden = cutAway ? over.standsOn : null;
    peopleLayer.update(p, 1, 500);
    const serials: Float64Array = peopleLayer['pickPersonSerial'];
    return new Set(serials.subarray(0, peopleLayer['pickPersonCount']));
  };
  const drawnCars = (cutAway: boolean): number => {
    vehicleLayer.hidden = cutAway ? over.standsOn : null;
    vehicleLayer.update(roads.traffic.vehicles, (v, share, out) => poser.pose(v, share, out), 1, 500);
    let count = 0;
    for (const mesh of (vehicleLayer['meshes'] as Map<string, THREE.InstancedMesh>).values()) count += mesh.count;
    return count;
  };
  const look = (step: number): void => {
    drawing.looks += 1;
    const [cut, whole] = [drawnPeople(true), drawnPeople(false)];
    idOf.clear();
    for (let i = 0; i < p.high; i += 1) if (p.alive[i]) idOf.set(p.serial[i], i);
    for (const serial of cut) if (!whole.has(serial)) drawingWrong.push(`person ${serial} drawn only in the Arrivals view at step ${step}`);
    for (const serial of whole) {
      const i = idOf.get(serial)!;
      const leftOut = p.curb[i] !== 0 && p.floor[i] !== FLOOR.arrivals && over.standsOn(p.x[i], p.y[i], p.h[i]);
      if (leftOut) drawing.peopleLeftOut += 1;
      if (leftOut === cut.has(serial)) drawingWrong.push(`person ${serial}${leftOut ? ', left out,' : ''} ${leftOut ? '' : 'not '}drawn in the Arrivals view at step ${step}`);
    }
    let leftOut = 0;
    for (const v of roads.traffic.vehicles) {
      poser.pose(v, 1, pose);
      if (over.standsOn(pose.x, pose.y, pose.z)) leftOut += 1;
    }
    drawing.carsLeftOut += leftOut;
    const [carsCut, carsWhole] = [drawnCars(true), drawnCars(false)];
    if (carsWhole !== roads.traffic.vehicles.length || carsCut !== carsWhole - leftOut) {
      drawingWrong.push(`${carsCut} vehicles drawn in the Arrivals view and ${carsWhole} without what it leaves out, of ${roads.traffic.vehicles.length}, ${leftOut} on what it leaves out, at step ${step}`);
    }
  };
  for (let step = 0; step < 600; step += 1) {
    sim.step();
    if (step % 10 === 9) look(step);
    for (let i = 0; i < p.high; i += 1) {
      if (!p.alive[i] || p.curb[i] === 0) continue;
      const level = floorHintForEntity(sim, { kind: 'person', serial: p.serial[i] });
      const leftOut = over.standsOn(p.x[i], p.y[i], p.h[i]);
      if (leftOut) counts.peopleLeftOut += 1;
      if (leftOut && level === 'arrivals') wrong.push(`person ${p.serial[i]} left out on the arrivals level at step ${step}`);
      if (p.floor[i] !== FLOOR.arrivals) continue;
      counts.atCurb += 1;
      if (level !== 'arrivals' || leftOut) wrong.push(`person ${p.serial[i]} at an arrivals curb on ${level}${leftOut ? ', left out' : ''} at step ${step}`);
      if (nearGround(p.x[i], p.y[i], 0.5)) counts.onGround += 1;
      else if (terminals.some((ring) => inside(ring, p.x[i], p.y[i]))) counts.inTerminal += 1;
      else counts.elsewhere += 1;
    }
    for (const v of roads.traffic.vehicles) {
      if (v.gone) continue;
      poser.pose(v, 1, pose);
      const level = floorHintForEntity(sim, { kind: 'vehicle', id: v.id });
      const leftOut = over.standsOn(pose.x, pose.y, pose.z);
      // Where its middle is along the road, on the line the map draws, against where the curb is
      // along that line: well within it, beside the curb; well clear of it, on the road before or
      // after the curb, or on another road altogether.
      const edge = layout.roads.edges[roads.net.links[v.link].edge];
      const curb = edge.curb?.floor === 'arrivals' ? edge.curb : null;
      const along = curb ? alongLine((edge.mapped ?? edge).pts, pose.x, pose.y) : 0;
      const atCurb = curb !== null && along >= curb.from + 3 && along <= curb.to - 3;
      const offCurb = curb !== null && (along < curb.from - 15 || along > curb.to + 15);
      if (atCurb) counts.carsAtCurb += 1;
      if (offCurb) counts.carsOffCurb += 1;
      if (leftOut) counts.carsLeftOut += 1;
      const should = atCurb ? 'arrivals' : curb === null || offCurb ? 'off' : level;
      if (level !== should || (leftOut && level === 'arrivals')) wrong.push(`vehicle ${v.id} on road ${roads.net.links[v.link].edge}${curb ? ` ${along.toFixed(0)} m along, its curb from ${curb.from.toFixed(0)} to ${curb.to.toFixed(0)}` : ''} on ${level}${leftOut ? ', left out' : ''} at step ${step}`);
    }
  }

  it('has travellers and cars at the arrivals curbs, and people and cars over them', () => {
    expect(counts.atCurb).toBeGreaterThan(3000);
    expect(counts.carsAtCurb).toBeGreaterThan(3000);
    // And on an arrivals curb's road before or after its curb, not under the roadway over it.
    expect(counts.carsOffCurb, JSON.stringify(counts)).toBeGreaterThan(100);
    expect(counts.peopleLeftOut).toBeGreaterThan(100);
    expect(counts.carsLeftOut).toBeGreaterThan(1000);
  });

  it('puts everyone and everything at an arrivals curb on the arrivals level, whose view leaves out none of them', () => {
    expect(wrong.slice(0, 10)).toEqual([]);
  });

  vi.unstubAllGlobals();

  it('draws in the Arrivals view none of those walking a curb, nor the cars, on what it leaves out, and everyone and everything else', () => {
    expect(drawingWrong.slice(0, 10)).toEqual([]);
    expect(drawing.looks).toBe(60);
    expect(drawing.peopleLeftOut, JSON.stringify(drawing)).toBeGreaterThan(300);
    expect(drawing.carsLeftOut, JSON.stringify(drawing)).toBeGreaterThan(500);
  });

  it('has those at an arrivals curb on its ground or in the doorway of its terminal', () => {
    expect(counts.elsewhere, JSON.stringify(counts)).toBe(0);
    expect(counts.onGround).toBeGreaterThan(counts.atCurb / 2);
  });
});
