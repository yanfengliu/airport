// The static world: everything that does not move, built once from the layout.

import * as THREE from 'three';
import { finishBuild } from '../shared/build-steps.ts';
import { bridgeLines } from '../shared/jet-bridge.ts';
import type { CityVenue, YardActivitySpot } from '../shared/city-life.ts';
import { curbDecksOf } from '../shared/curb-decks.ts';
import { buildCurbDoors } from '../shared/curb-doors.ts';
import { courtyard3 } from '../shared/courtyard3.ts';
import type { Building, Layout, TerminalBuilding } from '../shared/layout.ts';
import { pavingOf } from '../shared/paving.ts';
import { overArrivalsCurbs } from '../shared/over-arrivals-curbs.ts';
import type { ParkedCar } from '../shared/parking.ts';
import { pierless } from '../shared/piers.ts';
import { cuttings } from '../shared/road-cuttings.ts';
import { insidePolygon } from '../sim/terminal/fittings.ts';
import type { Wind } from '../sim/weather.ts';
import { Lights } from './lights.ts';
import type { Models } from './models/library.ts';
import { airfieldFurniture, airfieldLamps, buildAirfieldProps } from './static/airfield-props.ts';
import { buildAirfieldGround } from './static/airfield.ts';
import { buildBridges, type BridgeEnd } from './static/bridges.ts';
import { buildBuildings, type NightGlow } from './static/buildings.ts';
import { buildCityVenues } from './static/city-venues.ts';
import { buildCurbDeckMeshes } from './static/curb-decks.ts';
import { CUT_AWAY, CutAway } from './static/cut-away.ts';
import { buildCuttings } from './static/cuttings.ts';
import { buildGroundGlow } from './static/glow.ts';
import { buildKitBuildings, kitBuildings } from './static/kit-buildings.ts';
import { buildGround } from './static/ground.ts';
import { buildTower } from './static/landmarks.ts';
import { buildRail } from './static/rail.ts';
import { prepareYards } from './static/residential-yards.ts';
import { buildRoadLamps } from './static/road-lamps.ts';
import { buildStreetTrees } from './static/street-trees.ts';
import type { SignalSite } from './road-signal-sites.ts';
import { ELEVATED_FROM, prepareRoads } from './static/roads.ts';
import { INTERNATIONAL_MAIN_HALL, buildTerminalShells } from './static/terminals.ts';
import { prepareYardPlan } from './static/yard-layout.ts';
import { facadeTextures } from './textures.ts';

/** Running lights come on through dusk before the sky is fully dark. */
export function lampLevel(day: number): number {
  return Math.min(1, Math.max(0, (0.8 - day) / 0.5));
}

export interface FrameView {
  wind: Wind;
  /** Height of the drawing area in pixels, vertical field of view in degrees, fog density. */
  height: number;
  fov: number;
  fog: number;
  /** Brightness of lamps and lit windows against the current exposure. */
  lamp: number;
}

export interface StaticWorld {
  group: THREE.Group;
  /** Exact pavement and deck faces for the moving light footprints. */
  streets: THREE.Group;
  /** Terminal walls and roofs, hidden in cut-away view. */
  terminalShell: THREE.Group;
  /** Fixed links and rotundas, including their original instance transforms in cutaway. */
  fixedBridges: THREE.Group;
  /** The ends of the jet bridges that reach out to the aircraft, drawn as they move. */
  bridgeEnds: BridgeEnd[];
  /** Kit buildings placed in this static world, reused for roof parking decks. */
  kit: ReturnType<typeof kitBuildings> | null;
  /** Family vehicles parked in residential driveways (rendered alongside car parks via ParkedCars). */
  drivewayCars: ParkedCar[];
  /** Residential yard living/BBQ/patio/pool/garden anchors for the 24-hour city daily-life engine. */
  yardActivitySpots: YardActivitySpot[];
  /** Fine-detail yard prop & shrub groups toggled off when zoomed far out (> 950 m) for fast overview FPS. */
  yardDetailGroups: THREE.Object3D[];
  /** Outdoor commercial cafes, storefronts, office/hotel plazas, and cargo/hangar workplace venues. */
  cityVenues: CityVenue[];
  /** Fixed lights, and the moving ones other layers add each frame between `begin` and `end`. */
  lights: Lights;
  /** What the Arrivals view leaves out, as it lies over the arrivals curbs, and leaving it out. */
  cutAway: CutAway;
  /**
   * Advance animated parts: `seconds` is the simulation's time as drawn, so that they stand still
   * while it is paused; `day` runs from 0 (night) to 1.
   */
  update(seconds: number, day: number, view: FrameView): void;
  stats: { meshes: number; triangles: number };
}

/**
 * Which mapped buildings are drawn, but for those `replaced` by the kit's: those that stand on their own, and the parts of a terminal
 * mapped as buildings of their own, from the terminal's roof up. Those parts come off with its roof
 * in the cut-away view; below the roof they are inside its walls, where their own walls would lie
 * on the glass and flicker against it. The tower's mapped shaft and cab, which stand on a terminal's
 * roof, are neither: the tower is our model of it (src/render/static/landmarks.ts).
 */
export function mappedBuildings(layout: Layout, replaced: ReadonlySet<Building> = new Set()): { own: Building[]; aboveRoofs: Building[]; mainHallParts: Building[] } {
  const [towerX, towerY] = layout.airfield.tower;
  const mappedTower = (b: Building): boolean => b.height > 40 && Math.hypot(b.poly.outer[0] - towerX, b.poly.outer[1] - towerY) < 40;
  const termBoxes = layout.terminals.buildings.map((t) => {
    const ring = t.poly.outer;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < ring.length; i += 2) {
      const x = ring[i], y = ring[i + 1];
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    return { t, x0: x0 - 1, y0: y0 - 1, x1: x1 + 1, y1: y1 + 1 };
  });
  const terminalOf = (outer: number[]): TerminalBuilding | null => {
    let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
    for (let i = 0; i < outer.length; i += 2) {
      const x = outer[i], y = outer[i + 1];
      if (x < bx0) bx0 = x;
      if (x > bx1) bx1 = x;
      if (y < by0) by0 = y;
      if (y > by1) by1 = y;
    }
    for (const tb of termBoxes) {
      if (bx1 < tb.x0 || bx0 > tb.x1 || by1 < tb.y0 || by0 > tb.y1) continue;
      const ring = tb.t.poly.outer;
      let within = 0;
      for (let i = 0; i < outer.length; i += 2) if (insideOrOn(ring, outer[i], outer[i + 1], 1)) within += 1;
      if (within >= 0.8 * (outer.length / 2)) return tb.t;
    }
    return null;
  };
  const gallery = courtyard3(layout.terminals);
  const own: Building[] = [];
  const aboveRoofs: Building[] = [];
  const mainHallParts: Building[] = [];
  for (const b of layout.buildings.buildings) {
    if (mappedTower(b) || replaced.has(b)) continue;
    const terminal = terminalOf(b.poly.outer);
    // Courtyard 3's office stands over the passenger gallery. It comes away with the
    // terminal roofs so a cut-away shows the walk between the two concourses.
    if (!terminal && b.kind === 'office' && gallery?.outer.some((x, i, ring) => i % 2 === 0 && insidePolygon(b.poly, x, ring[i + 1]))) aboveRoofs.push(b);
    else if (!terminal) own.push(b);
    else if (terminal.name === INTERNATIONAL_MAIN_HALL) mainHallParts.push(b);
    else if (b.height > terminal.height + 0.3) aboveRoofs.push({ ...b, minHeight: Math.max(b.minHeight ?? 0, terminal.height) });
  }
  return { own, aboveRoofs, mainHallParts };
}

/** `models`: the library's models, for what is drawn with them; without them it is drawn plainly. */
export function buildStaticWorld(layout: Layout, models: Models = new Map(), signals: readonly SignalSite[] = []): StaticWorld {
  return finishBuild(prepareStaticWorld(layout, models, signals, buildBase(layout, models)));
}

/** These parts are used both at map scale and in the detailed scene. */
export function buildBase(layout: Layout, models: Models) {
  const ground = buildGround(layout.land);
  const lines = bridgeLines(layout);
  const bridges = buildBridges(layout, models, lines);
  const group = new THREE.Group();
  group.add(ground.group, buildAirfieldGround(layout.airfield), bridges.group);
  return { group, ground, lines, bridges };
}

/** Stop between independent parts so that the map can run and accept input. */
export function* prepareStaticWorld(layout: Layout, models: Models, signals: readonly SignalSite[], base: ReturnType<typeof buildBase>): Generator<void, StaticWorld> {
  const group = new THREE.Group();
  group.name = 'static-world';
  const facades = facadeTextures();
  const glows: NightGlow[] = [];

  const { ground, lines, bridges } = base;
  // The roads below the ground that are not in a tunnel: the ground is opened over them.
  yield;
  const cut = cuttings(layout.roads, ELEVATED_FROM);
  group.add(buildCuttings(cut));
  // Where a road or a railway passes through a terminal, the building carries it: no piers in the
  // halls. And none in a cutting, on the road below (src/shared/piers.ts).
  const noPier = pierless(layout, cut);
  const paving = pavingOf(layout.roads.edges);
  const curbDecks = curbDecksOf(layout, paving);
  const cutAway = new CutAway(overArrivalsCurbs(layout.roads.edges, curbDecks, layout.buildings.buildings));
  yield;
  const streets = yield* prepareRoads(layout.roads, noPier, cut.ends, curbDecks.suppressParapet, cutAway);
  group.add(streets);
  group.add(buildCurbDeckMeshes(curbDecks, cutAway));
  yield;
  group.add(buildRail(layout.rail, noPier));
  yield;
  // The airfield's furniture, drawn with the models: the gates' floodlights are on its masts.
  const furniture = models.size ? airfieldFurniture(layout) : null;
  const props = furniture && buildAirfieldProps(furniture, models);
  if (props) {
    group.add(props.group);
    glows.push({ material: props.flood, strength: 1 });
  }

  yield;
  const [towerX, towerY] = layout.airfield.tower;
  // The kit's buildings where the map has one of their kind of near their shape, in place of it.
  const kit = models.size ? kitBuildings(layout, new Map([...models].map(([id, m]) => [id, m.info.box]))) : null;
  if (kit) group.add(buildKitBuildings(kit.placements, models));
  const drawn = mappedBuildings(layout, kit?.replaced);
  yield;
  const yardPlan = yield* prepareYardPlan({ ...layout, buildings: { ...layout.buildings, buildings: drawn.own } });
  yield;
  const residentialYards = yield* prepareYards(yardPlan, models);
  group.add(residentialYards.group);
  glows.push(...residentialYards.glows);
  yield;
  const cityVenues = buildCityVenues(layout, drawn.own, yardPlan);
  group.add(cityVenues.group);
  glows.push(...cityVenues.glows);
  yield;
  const buildings = buildBuildings({ ...layout.buildings, buildings: drawn.own }, facades, undefined, true, cutAway, yardPlan, models);
  group.add(buildings.group);
  glows.push(...buildings.glows);

  yield;
  const hallIdx = layout.terminals.buildings.findIndex((b) => b.name === INTERNATIONAL_MAIN_HALL);
  const shellParts = hallIdx >= 0 && drawn.mainHallParts.length ? new Map([[hallIdx, drawn.mainHallParts]]) : new Map();
  const curbDoors = buildCurbDoors(layout, curbDecks, shellParts, paving);
  const terminals = buildTerminalShells(layout.terminals, facades, drawn.mainHallParts, lines, paving, curbDoors);
  // The parts of the terminals above their roofs only: the houses are in the buildings above already.
  const roofParts = buildBuildings({ buildings: drawn.aboveRoofs, boxes: [] }, facades, () => false, false);
  terminals.shell.add(roofParts.group);
  // The docking displays hang from the gate facade. They leave the view with the fixed links.
  group.add(terminals.shell);
  glows.push(...terminals.glows, ...roofParts.glows);

  const tower = buildTower(towerX, towerY, models);
  group.add(tower.group);
  glows.push({ material: tower.glass, strength: 0.5 });

  yield;
  const lamps = buildRoadLamps(layout, cutAway, paving, signals);
  group.add(lamps.mesh);
  yield;
  const streetTrees = buildStreetTrees(layout, yardPlan, residentialYards.treePositions, residentialYards.driveways, lamps.sites, signals, models);
  group.add(streetTrees.group);
  yield;
  const lights = new Lights(layout.airfield, layout.roads, layout.land, undefined, furniture ? airfieldLamps(furniture) : null, lamps);
  group.add(lights.group);
  yield;
  const glow = buildGroundGlow(layout.airfield, streets, lamps.sites, cutAway);
  group.add(glow.mesh);

  if (props?.displays) bridges.group.add(props.displays);
  group.add(base.group);
  let meshes = 0;
  let triangles = 0;
  group.traverse((object) => {
    const mesh = object as THREE.Mesh;
    // What one view draws: a mesh or its twin without what is over the arrivals curbs, not both.
    if (!mesh.isMesh || mesh.name.endsWith(CUT_AWAY)) return;
    meshes += 1;
    const geometry = mesh.geometry;
    triangles += (geometry.index ? geometry.index.count : geometry.attributes.position.count) / 3;
  });
  group.updateMatrixWorld(true);

  return {
    group,
    streets,
    terminalShell: terminals.shell,
    fixedBridges: bridges.group,
    bridgeEnds: bridges.ends,
    kit,
    drivewayCars: residentialYards.drivewayCars,
    yardActivitySpots: residentialYards.activitySpots,
    yardDetailGroups: residentialYards.detailGroups,
    cityVenues: cityVenues.venues,
    lights,
    cutAway,
    update(seconds: number, day: number, view: FrameView): void {
      ground.animate(seconds);
      props?.updateWind?.(view.wind);
      const night = Math.pow(1 - day, 1.5);
      const lit = lampLevel(day);
      for (const g of glows) g.material.emissiveIntensity = g.strength * Math.max(night, lit * 0.8) * view.lamp;
      lights.end(seconds, lit * view.lamp, view.height, view.fov, view.fog, terminals.shell.visible);
      glow.set(lit * lit * view.lamp);
    },
    stats: { meshes, triangles: Math.round(triangles) },
  };
}

/** Whether (x, y) is inside a flat ring of x, y pairs, or within `tolerance` metres of its edge. */
function insideOrOn(ring: readonly number[], x: number, y: number, tolerance: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const [ax, ay, bx, by] = [ring[j], ring[j + 1], ring[i], ring[i + 1]];
    if (by > y !== ay > y && x < ((ax - bx) * (y - by)) / (ay - by) + bx) inside = !inside;
    const dx = bx - ax;
    const dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    if (Math.hypot(ax + dx * t - x, ay + dy * t - y) <= tolerance) return true;
  }
  return inside;
}
