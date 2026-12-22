// The static world: everything that does not move, built once from the layout.

import * as THREE from 'three';
import { finishBuild, type Built } from '../shared/build-steps.ts';
import { bridgeLines, JET_BRIDGE } from '../shared/jet-bridge.ts';
import type { CityVenue, YardActivitySpot } from '../shared/city-life.ts';
import { curbDecksOf, type CurbDecks } from '../shared/curb-decks.ts';
import { buildCurbDoors } from '../shared/curb-doors.ts';
import { courtyard3 } from '../shared/courtyard3.ts';
import type { Building, Layout, TerminalBuilding } from '../shared/layout.ts';
import { pavingOf } from '../shared/paving.ts';
import { overArrivalsCurbs, type CurbMarks } from '../shared/over-arrivals-curbs.ts';
import type { ParkedCar } from '../shared/parking.ts';
import { pierless } from '../shared/piers.ts';
import { cuttings } from '../shared/road-cuttings.ts';
import { insidePolygon } from '../sim/terminal/fittings.ts';
import type { Wind } from '../sim/weather.ts';
import { Lights } from './lights.ts';
import type { Models } from './models/library.ts';
import { airfieldFurniture, airfieldLamps, buildAirfieldProps } from './static/airfield-props.ts';
import { airfieldMeshes, buildAirfieldGround } from './static/airfield.ts';
import { BRIDGE_PARTS, buildBridges, type BridgeEnd } from './static/bridges.ts';
import { galleryMesh } from './static/fixed-gallery.ts';
import { buildingMeshes, drawBuildings, type NightGlow } from './static/buildings.ts';
import { drawCityVenues, venueMeshes } from './static/city-venues.ts';
import { deckMeshes, drawDecks } from './static/curb-decks.ts';
import { CUT_AWAY, CutAway } from './static/cut-away.ts';
import { cuttingMeshes, drawCuttings } from './static/cuttings.ts';
import { drawGroundGlow, glowMeshes } from './static/glow.ts';
import { buildKitBuildings, kitBuildings } from './static/kit-buildings.ts';
import { buildGround, groundMeshes } from './static/ground.ts';
import { buildTower } from './static/landmarks.ts';
import { drawRail, railMeshes } from './static/rail.ts';
import { drawYards, yardMeshes } from './static/residential-yards.ts';
import { drawRoadLamps, lampMeshes } from './static/road-lamps.ts';
import { drawStreetTrees, streetTreeMeshes } from './static/street-trees.ts';
import type { SignalSite } from './road-signal-sites.ts';
import { ELEVATED_FROM, drawRoads, roadMeshes } from './static/roads.ts';
import { INTERNATIONAL_MAIN_HALL, drawTerminals, terminalMeshes } from './static/terminals.ts';
import { prepareYardPlan } from './static/yard-layout.ts';
import { facadeTextures } from './textures.ts';
import { propDetail } from './static/prop-detail.ts';

/** Running lights come on through dusk before the sky is fully dark. */
export function lampLevel(day: number): number {
  return Math.min(1, Math.max(0, (0.8 - day) / 0.5));
}

export interface FrameView {
  wind: Wind;
  eye: THREE.Vector3;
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

export function bakeBase(layout: Layout, models: Models) {
  const lines = bridgeLines(layout);
  const link = models.get(BRIDGE_PARTS.link);
  const gallery = link && galleryMesh(lines, layout.terminals.buildings, link.geometry, JET_BRIDGE.linkFloor);
  return { lines, gallery, ground: groundMeshes(layout.land), pavement: airfieldMeshes(layout.airfield) };
}

/** These parts are used both at map scale and in the detailed scene. */
export function buildBase(layout: Layout, models: Models, saved?: ReturnType<typeof bakeBase>) {
  const ground = buildGround(layout.land, saved?.ground);
  const lines = saved?.lines ?? bridgeLines(layout);
  const bridges = buildBridges(layout, models, lines, saved?.gallery);
  const group = new THREE.Group();
  group.add(ground.group, buildAirfieldGround(layout.airfield, saved?.pavement), bridges.group);
  return { group, ground, lines, bridges };
}

/** Keep references to the current layout for buildings, cutaways and walking surfaces. */
function sitesOf(layout: Layout, decks?: CurbDecks, marks?: CurbMarks) {
  const paving = pavingOf(layout.roads.edges);
  const curbDecks = decks ?? curbDecksOf(layout, paving);
  const over = overArrivalsCurbs(layout.roads.edges, curbDecks, layout.buildings.buildings, marks);
  return { paving, curbDecks, cutAway: new CutAway(over), marks: over.marks };
}

function mappedSites(layout: Layout, models: Models) {
  const kit = models.size ? kitBuildings(layout, new Map([...models].map(([id, m]) => [id, m.info.box]))) : null;
  const drawn = mappedBuildings(layout, kit?.replaced);
  return { kit, drawn };
}

/** Only these calculations depend entirely on the map and model library. */
function* streetScene(layout: Layout, models: Models, signals: readonly SignalSite[], sites: ReturnType<typeof sitesOf>, lines: ReturnType<typeof bridgeLines>) {
  const { paving, curbDecks, cutAway } = sites;
  const { kit, drawn } = mappedSites(layout, models);
  const cut = cuttings(layout.roads, ELEVATED_FROM);
  // Where a road or a railway passes through a terminal, the building carries it.
  const noPier = pierless(layout, cut);
  const rail = railMeshes(layout.rail, noPier);
  const roads = yield* roadMeshes(layout.roads, noPier, cut.ends, curbDecks.suppressParapet, cutAway);
  yield;
  const furniture = models.size ? airfieldFurniture(layout) : null;
  yield;
  const houses = { ...layout.buildings, buildings: drawn.own };
  const yards = yield* prepareYardPlan({ ...layout, buildings: houses });
  yield;
  const { layout: yardLayout, ...residential } = yield* yardMeshes(yards, models);
  yield;
  const venues = venueMeshes(layout, drawn.own, yards);
  yield;
  const buildings = buildingMeshes(houses, undefined, true, cutAway, yards, models);
  yield;
  const lamps = lampMeshes(layout, cutAway, paving, signals);
  yield;
  // The placement checks and lot measurements have done their job once
  // the trees are planted. Keep only the instance buffers for drawing.
  const { positions: _positions, ...trees } = streetTreeMeshes(layout, yards, yardLayout.treePositions, yardLayout.driveways, lamps.sites, signals, models);
  const indices = new Map(layout.buildings.buildings.map((b, i) => [b, i]));
  const placements = (kit?.placements ?? []).map(p => ({ ...p, building: indices.get(p.building)! }));
  const hallIdx = layout.terminals.buildings.findIndex((b) => b.name === INTERNATIONAL_MAIN_HALL);
  const shellParts = hallIdx >= 0 && drawn.mainHallParts.length ? new Map([[hallIdx, drawn.mainHallParts]]) : new Map();
  const curbDoors = buildCurbDoors(layout, curbDecks, shellParts, paving);
  const terminals = terminalMeshes(layout.terminals, drawn.mainHallParts, lines, paving, curbDoors);
  const roofs = buildingMeshes({ buildings: drawn.aboveRoofs, boxes: [] }, () => false, false);
  return { marks: sites.marks, cut: cuttingMeshes(cut), decks: deckMeshes(curbDecks, cutAway), rail, roads, furniture, residential, venues, buildings, lamps, trees, terminals, roofs, placements };
}

export type StreetScene = Built<ReturnType<typeof streetScene>> & { glow: ReturnType<typeof glowMeshes> };

/** The kit and garage must refer to the actual buildings in the running layout. */
export function restoreKit(layout: Layout, plans: Pick<StreetScene, 'placements'>, enabled = true) {
  if (!enabled) return null;
  const placements = plans.placements.map(p => ({ ...p, building: layout.buildings.buildings[p.building] }));
  return { placements, replaced: new Set(placements.map(p => p.building)) };
}

/** The same surfaces as the renderer, without making any canvas textures in Node. */
export function bakeStreets(layout: Layout, models: Models, signals: readonly SignalSite[]): StreetScene {
  const sites = sitesOf(layout);
  const scene = finishBuild(streetScene(layout, models, signals, sites, bridgeLines(layout)));
  const streets = drawRoads(scene.roads, sites.cutAway, false);
  const glow = glowMeshes(layout.airfield, streets, scene.lamps.sites, sites.cutAway);
  return { ...scene, glow };
}

/** Stop between independent parts so that the map can run and accept input. */
export function* prepareStaticWorld(layout: Layout, models: Models, signals: readonly SignalSite[], base: ReturnType<typeof buildBase>, saved?: StreetScene, decks?: CurbDecks): Generator<void, StaticWorld> {
  const group = new THREE.Group();
  group.name = 'static-world';
  const facades = facadeTextures();
  const glows: NightGlow[] = [];
  const { ground, lines, bridges } = base;
  const sites = sitesOf(layout, decks, saved?.marks);
  const { cutAway } = sites;
  const plans = saved ?? (yield* streetScene(layout, models, signals, sites, lines));
  const kit = restoreKit(layout, plans, models.size > 0);
  group.add(drawCuttings(plans.cut));
  yield;
  const streets = drawRoads(plans.roads, cutAway);
  group.add(streets);
  group.add(drawDecks(plans.decks, cutAway));
  yield;
  group.add(drawRail(plans.rail));
  yield;
  // The airfield's furniture, drawn with the models: the gates' floodlights are on its masts.
  const { furniture } = plans;
  const props = furniture && buildAirfieldProps(furniture, models);
  if (props) {
    group.add(props.group);
    glows.push({ material: props.flood, strength: 1 });
  }

  yield;
  const [towerX, towerY] = layout.airfield.tower;
  // The kit's buildings where the map has one of their kind of near their shape, in place of it.
  if (kit) group.add(buildKitBuildings(kit.placements, models));
  yield;
  const residentialYards = drawYards(plans.residential, models);
  group.add(residentialYards.group);
  glows.push(...residentialYards.glows);
  yield;
  const cityVenues = drawCityVenues(plans.venues);
  group.add(cityVenues.group);
  glows.push(...cityVenues.glows);
  yield;
  const buildings = drawBuildings(plans.buildings, facades, cutAway, models);
  group.add(buildings.group);
  glows.push(...buildings.glows);

  yield;
  const terminals = drawTerminals(plans.terminals, facades);
  // The parts of the terminals above their roofs only: the houses are in the buildings above already.
  const roofParts = drawBuildings(plans.roofs, facades);
  terminals.shell.add(roofParts.group);
  // The docking displays hang from the gate facade. They leave the view with the fixed links.
  group.add(terminals.shell);
  glows.push(...terminals.glows, ...roofParts.glows);

  const tower = buildTower(towerX, towerY, models);
  group.add(tower.group);
  glows.push({ material: tower.glass, strength: 0.5 });

  yield;
  const lamps = drawRoadLamps(plans.lamps, cutAway);
  group.add(lamps.mesh);
  yield;
  const streetTrees = drawStreetTrees(plans.trees, models);
  group.add(streetTrees);
  yield;
  const lights = new Lights(layout.airfield, layout.roads, layout.land, undefined, furniture ? airfieldLamps(furniture) : null, lamps);
  group.add(lights.group);
  yield;
  const glow = drawGroundGlow(saved?.glow ?? glowMeshes(layout.airfield, streets, lamps.sites, cutAway), cutAway);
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
  const selectProps = propDetail(group);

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
      selectProps(view.eye, view.height, view.fov);
      props?.updateWind?.(view.wind);
      const night = Math.pow(1 - day, 1.5);
      const lit = lampLevel(day);
      ground.animate(seconds, view.wind, lit * view.lamp);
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
