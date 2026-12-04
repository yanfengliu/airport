// The airport layout the simulation and the renderer share. Every file under public/data/ is one
// of these sections, generated from OpenStreetMap by tools/osm/build-layout.ts.
// Coordinates are local metres (x east, y north of the origin in geo.ts), rounded to 0.1 m.

/** A polyline or ring as x0, y0, x1, y1, ... */
export type Flat = number[];

export interface PolygonData {
  outer: Flat;
  holes?: Flat[];
}

// ---------------------------------------------------------------------------------------------
// Airfield

export interface RunwayEnd {
  /** The designator used when starting from this end, e.g. "28R". */
  name: string;
  /** The end of the pavement on the centreline. */
  x: number;
  y: number;
  /** How far the landing threshold sits in from the pavement end. */
  displaced: number;
}

export interface Runway {
  id: string;
  width: number;
  /** Pavement length between the two ends. */
  length: number;
  ends: [RunwayEnd, RunwayEnd];
}

export interface TaxiNode {
  x: number;
  y: number;
  /** A painted holding position: aircraft stop here until cleared onto the runway ahead. */
  hold?: 1;
  /** Runways whose centreline passes through this node. */
  rwy?: string[];
}

export type TaxiEdgeKind = 'rwy' | 'twy' | 'stand';

export interface TaxiEdge {
  a: number;
  b: number;
  pts: Flat;
  len: number;
  kind: TaxiEdgeKind;
  /** Taxiway letter, e.g. "A" or "M1". */
  ref?: string;
  /** Runway id for kind "rwy". */
  rwy?: string;
}

export interface Stand {
  /** Gate number such as "A1", or a generated id such as "R12" for a remote stand. */
  id: string;
  /** Boarding area letter for a terminal gate; otherwise the apron group. */
  area: string;
  /** True for a gate with a jet bridge and a terminal door. */
  contact: boolean;
  /** Where the nose wheel stops. */
  x: number;
  y: number;
  /** Direction the parked aircraft faces, radians from east, counter-clockwise. */
  heading: number;
  /** Graph node at the nose stop point. */
  node: number;
  /** Largest wingspan that fits with every neighbouring stand occupied, metres. */
  span: number;
  /** Stands painted for the same ground: none of them can be occupied while this one is. */
  alt?: string[];
  /** Terminal door for passengers: x, y. */
  door?: [number, number];
  /** Jet bridge centreline from the terminal towards the aircraft. */
  bridge?: Flat;
}

export interface Apron {
  name?: string;
  poly: PolygonData;
}

export interface Airfield {
  runways: Runway[];
  nodes: TaxiNode[];
  edges: TaxiEdge[];
  stands: Stand[];
  aprons: Apron[];
  /** Blast pads beyond the runway ends, as centrelines; they are as wide as the runway. */
  stopways: Flat[];
  helipads: [number, number][];
  tower: [number, number];
}

// ---------------------------------------------------------------------------------------------
// Terminals

export interface TerminalBuilding {
  id: string;
  name: string;
  poly: PolygonData;
  height: number;
  minHeight: number;
}

/** What a mapped indoor space is used for. */
export type AreaKind =
  | 'security'
  | 'checkin'
  | 'gate'
  | 'claim'
  | 'customs'
  | 'shop'
  | 'food'
  | 'lounge'
  | 'toilets'
  | 'corridor'
  | 'hall'
  | 'room';

export interface IndoorArea {
  kind: AreaKind;
  name?: string;
  /** Building level as mapped: 0 is the arrivals floor of the domestic terminals. */
  level: number;
  poly: PolygonData;
}

export type PoiKind = 'door' | 'shop' | 'food' | 'toilets' | 'info' | 'atm' | 'lift' | 'stairs' | 'art' | 'seat' | 'water';

export interface Poi {
  kind: PoiKind;
  name?: string;
  x: number;
  y: number;
  level: number;
  /** For lifts and stairs: the other level they reach. */
  to?: number;
}

/** Which of its building's floors something mapped inside stands on: departures (with the airside beyond security) or arrivals. */
export type IndoorFloor = 'departures' | 'arrivals';

/** An indoor wall as mapped: a polyline of x, y pairs, split where a door opens in it. */
export interface IndoorWall {
  floor: IndoorFloor;
  pts: number[];
}

/** A room travellers do not go into, as mapped: an office, a storeroom, a room of the airport's own; and where its doors are. */
export interface ClosedRoom {
  floor: IndoorFloor;
  poly: PolygonData;
  /** Doors in its walls: x, y pairs. */
  doors: number[];
}

export interface Terminals {
  buildings: TerminalBuilding[];
  areas: IndoorArea[];
  pois: Poi[];
  /** The indoor walls on the departures and arrivals floors, and the rooms closed to travellers there. */
  walls?: IndoorWall[];
  closed?: ClosedRoom[];
}

// ---------------------------------------------------------------------------------------------
// Roads

export type RoadClass =
  | 'motorway'
  | 'motorway_link'
  | 'trunk'
  | 'primary'
  | 'secondary'
  | 'tertiary'
  | 'local'
  | 'service'
  | 'airside';

export interface RoadNode {
  x: number;
  y: number;
  /** Height above ground, metres. */
  z: number;
  /** Traffic signal at this junction. */
  signal?: 1;
}

export interface RoadEdge {
  a: number;
  b: number;
  /** x, y, z triples. */
  pts: number[];
  len: number;
  cls: RoadClass;
  /** Lanes in the a→b direction. */
  lanes: number;
  /** Lanes in the b→a direction; 0 for a one-way road. */
  back: number;
  /** Speed limit, m/s. */
  speed: number;
  name?: string;
  /** Carried on a structure above ground. */
  bridge?: 1;
  tunnel?: 1;
  /**
   * Not in the data: worked out when the layout is made (road-fit.ts). How far, metres, the left
   * and the right edge of the paved strip are drawn in at the edge's start and at its end, as
   * [start left, start right, end left, end right]: the road is wider there than the road it
   * carries on from or carries on as, and tapers to it over `JOIN_REACH`.
   */
  taper?: [number, number, number, number];
  /**
   * Not in the data either: what lies along the road's left side and along its right at each of
   * its points, where another road going the same way is there (road-fit.ts). 0 is nothing: the
   * side has the road's own edge line. Where the road is the greater of the two: 1 with the other
   * lying against it, so that the line between them is a solid white one and not an edge line,
   * and 2 with the other running together with it into the lanes they share at a node, or out of
   * them, so that the line is a dotted one and the road's own paving goes no further than it.
   * 3 where the road is the lesser of the two, either way: the line between them is the other
   * road's to draw, and the other road's paving lies over this one's.
   */
  joined?: { left?: number[]; right?: number[] };
  /**
   * Not in the data either: the line the map draws for it and its length, where its lanes have
   * been put somewhere else (road-fit.ts). What stands beside a road, a terminal's hall or its
   * kerb, is placed from the line the map draws, so that it does not move when the lanes do.
   */
  mapped?: { pts: number[]; len: number };
  /** Not in the data either: the terminal floor whose curb the road is, where it is one (curbs.ts). */
  curb?: Curb;
}

/** A road as a terminal's curb: the floor it serves, and where along it. */
export interface Curb {
  /** The floor people are set down for, `departures`, or picked up from, `arrivals`. */
  floor: IndoorFloor;
  /** The terminal building whose floor that is, by its place in the map's list of buildings. */
  building: number;
  /** From how far along the road to how far, metres, along the line the map draws: all of a road named for its curb. */
  from: number;
  to: number;
  /** Where the people it serves come and go: the middle of a named road's points, or of its stretch beside the building. */
  at: readonly [number, number];
}

export interface Roads {
  nodes: RoadNode[];
  edges: RoadEdge[];
}

// ---------------------------------------------------------------------------------------------
// Rail

export interface RailLine {
  kind: 'airtrain' | 'bart' | 'caltrain';
  /** x, y, z triples. */
  pts: number[];
  name?: string;
}

export interface RailStation {
  kind: 'airtrain' | 'bart' | 'caltrain';
  name: string;
  x: number;
  y: number;
  z: number;
  /** Where trains stop on each track, x and y. */
  stops: [number, number][];
}

export interface Rail {
  lines: RailLine[];
  stations: RailStation[];
}

// ---------------------------------------------------------------------------------------------
// Buildings and land

export type BuildingKind = 'generic' | 'hangar' | 'garage' | 'cargo' | 'hotel' | 'tower' | 'house' | 'industrial' | 'office' | 'roof' | 'tank';

export interface Building {
  kind: BuildingKind;
  name?: string;
  poly: PolygonData;
  height: number;
  minHeight?: number;
}

export interface Buildings {
  buildings: Building[];
  /** Small buildings as oriented boxes, six numbers each: x, y, half-length, half-width, heading in radians, height. */
  boxes: number[];
}

export type SurfaceKind = 'airfield' | 'grass' | 'park' | 'wood' | 'wetland' | 'scrub' | 'water' | 'parking' | 'residential' | 'commercial' | 'industrial' | 'rock';

export interface Surface {
  kind: SurfaceKind;
  name?: string;
  poly: PolygonData;
}

export interface Waterway {
  width: number;
  pts: Flat;
}

export interface Land {
  /** The mapped area: west, south, east, north. */
  bounds: [number, number, number, number];
  /** Dry land, including the fill the runways sit on. Everything else is the bay. */
  land: PolygonData[];
  /** Ground cover, largest first, so smaller patches draw over the areas that contain them. */
  surfaces: Surface[];
  /** The aerodrome boundary. */
  airport: PolygonData[];
  waterways: Waterway[];
  /** Approach-light piers running out into the bay. */
  piers: Flat[];
}

export interface Provenance {
  source: string;
  license: string;
  attribution: string;
  osmBase: string;
  bbox: [number, number, number, number];
  origin: { lat: number; lon: number };
  themes: Record<string, { query: string; elements: number; bytes: number; sha256: string; fetchedAt: string; endpoint: string }>;
  generatedBy: string;
}

export interface Layout {
  airfield: Airfield;
  terminals: Terminals;
  roads: Roads;
  rail: Rail;
  buildings: Buildings;
  land: Land;
}

export const LAYOUT_FILES = ['airfield', 'terminals', 'roads', 'rail', 'buildings', 'land'] as const;
export type LayoutSection = (typeof LAYOUT_FILES)[number];
