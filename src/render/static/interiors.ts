// Inside the terminals, for the cut-away view: each level's floor, tiled in the halls and
// carpeted where people sit at the gates; the glass the buildings are walled with; the walls and
// glass fronts of the shops, cafés, lounges and toilets; and everything the simulation lays out
// inside (see src/sim/terminal/fittings.ts), drawn with the low-poly models of the library:
// check-in desks, kiosks, security lanes, passport booths, gate desks and seats, carousels,
// shelves, counters, tables, plants and stanchions. Bags ride the carousels and the check-in
// belts, and trays the x-ray belts. One group per level, built the first time the view shows it;
// the view shows one at a time.

import * as THREE from 'three';
import { CHECKIN_DESK, CheckinBelt, casesOnDesks } from '../dynamic/checkin-case.ts';
import { beltCaseMatrix } from '../dynamic/claim-case.ts';
import { caseLie } from '../../shared/claim-belt.ts';
import { claimFeed } from './claim-feed.ts';
import { claimDisplays } from './claim-displays.ts';
import { boardingReaders } from './boarding-reader.ts';
import { fixtureShade, gateArmchairs } from './fixture-shade.ts';
import { CafeCups, cafeTable } from './cafe-table.ts';
import { CONFIG } from '../../sim/config.ts';
import { claimBeltArc, mappedClaimBelt, claimSignFaces } from './arrival-claim.ts';
import { CURB_DOOR_HEIGHT, splitCurbWalls } from '../../shared/curb-doors.ts';
import { bridgeLines } from '../../shared/jet-bridge.ts';
import { splitGateWalls, GATE_DOOR_HEIGHT } from '../../shared/gate-openings.ts';
import { courtyard3 } from '../../shared/courtyard3.ts';
import type { AreaKind, Layout, PolygonData } from '../../shared/layout.ts';
import { CAROUSEL_STRAIGHT, CAROUSEL_WIDTH, EDGE, isOpenFloor, roomOpenings, roomWalls, SIZE, TOILET, type Carousel, type Fitting, type FittingKind } from '../../sim/terminal/fittings.ts';
import type { BaggageService } from '../../sim/terminal/baggage-office.ts';
import { FLOOR } from '../../sim/terminal/plan.ts';
import type { Terminals } from '../../sim/terminal/terminals.ts';
import { MeshBuilder, box, fillPolygon, rgb, shade, type RGB } from '../builder.ts';
import { checkedBody, checkedGeometry, LuggageBatches } from '../models/luggage.ts';
import { lightTerminal } from '../terminal-light.ts';
import { flatMaterial, placement, propInstances, type Model, type Models } from '../models/library.ts';
import { ORDER, solidMesh } from './common.ts';
import { arrivalsFootprint, fillWithin } from './arrivals-floor.ts';
import { boxOf, fillClear, fillOver, FLOOR_STEP, joinSteps } from './split-floor.ts';
import { roomUnder, standing, type Standing } from './clear-walls.ts';
import { boxesOverlap } from '../../shared/convex.ts';
import { FLOOR_EDGE } from '../../shared/paving.ts';
import { reachesArrivals } from '../../shared/storeys.ts';
import type { FloorRect } from '../../sim/terminal/arrival-cells.ts';
import { terminalGlazing, type Wall } from './gallery-walls.ts';
import { GATE_SIGN_MODEL, gateSignFaces, gateSigns } from './gate-signs.ts';
import { baggageServiceFaces, baggageServicePanels } from './baggage-service.ts';
import { galleryEntrances } from './gallery-entrances.ts';
import { customsSigns } from './customs-signs.ts';
import { connectionSigns } from './connection-signs.ts';
import { checkinCounters, deskWall } from './checkin-desk.ts';
import { checkinQueues } from './checkin-queue.ts';
import { merchandiseGlass, merchandisePlacement, shopMerchandise } from './shop-merchandise.ts';
import { reserveShopRegisters, shopRegisters } from './shop-register.ts';
import { HEADER_HEIGHT, shopSections, type ShopFront } from './shop-section.ts';
import { buildingFinishes, FINISH_HEIGHT, finishFor, panelledWall } from './terminal-finishes.ts';
import { buildBaggageHalls, buildCheckinCollectors, buildClaimFeeders } from './baggage-halls.ts';

/** Floors of the rooms, by what they are for: tile, carpet or wood, in the colours they come in. */
const ROOM_FLOOR: Partial<Record<AreaKind, { colour: RGB; carpet?: boolean }>> = {
  checkin: { colour: rgb(0xe6e1d6) },
  security: { colour: rgb(0xcdcfd0) },
  claim: { colour: rgb(0xd9d4ca) },
  customs: { colour: rgb(0xd2d5da) },
  gate: { colour: rgb(0x56657a), carpet: true },
  food: { colour: rgb(0xcdbb9d) },
  shop: { colour: rgb(0xd9c6a3) },
  lounge: { colour: rgb(0x5e5168), carpet: true },
  toilets: { colour: rgb(0xe3e7ea) },
};
/** Rooms of these kinds are on the arrivals level; everything else is upstairs. */
const WALL: Partial<Record<AreaKind, RGB>> = {
  shop: rgb(0xe9e5dd),
  food: rgb(0xe4d8c6),
  toilets: rgb(0xf1f1ee),
  lounge: rgb(0x8c7f94),
};
const CUT: RGB = rgb(0x3b3f45);
/**
 * A restroom's walls, inside and out: tile to a dado's height in a blue-grey, a pale band over
 * it, and white above. Its doorway is as tall as `DOORWAY_HEAD`, with the wall over it and a sign
 * on that: a dark plate with two white figures.
 */
const WALL_TILE: RGB = rgb(0x86a9b6);
const TILE_BAND: RGB = rgb(0xdfe7ea);
const DADO = 1.25;
const DOORWAY_HEAD = 2.3;
const SIGN_PLATE: RGB = rgb(0x1d3557);
const SIGN_FIGURE: RGB = rgb(0xf7f9fb);
/** A stall's partitions and door, the steel they hang on, a mirror and its frame, and a hand dryer. */
const PARTITION: RGB = rgb(0xdad5ca);
const STALL_DOOR: RGB = rgb(0x5f7f93);
/** How far a stall's door stands open, radians from shut across its front, swung in. */
const STALL_DOOR_OPEN = (85 * Math.PI) / 180;
const STEEL: RGB = rgb(0xaab1b8);
const MIRROR: RGB = rgb(0xc9e2ec);
const MIRROR_FRAME: RGB = rgb(0x6d767d);
const DRYER: RGB = rgb(0xf3f5f6);
/** The walls the map draws inside, those round rooms closed to travellers, and those rooms' floors. */
const INNER_WALL: RGB = rgb(0xd9d6cf);
const BACK_WALL: RGB = rgb(0xc4c0b8);
const BACK_OF_HOUSE: RGB = rgb(0x9c9a94);
/** Half a door's width where a closed room's door opens in its wall, metres. */
const DOOR_HALF = 0.6;

/** How near a point comes to the segment at `k` in a list of x0, y0, x1, y1 segments. */
function nearSegment(x: number, y: number, segments: readonly number[], k: number): number {
  const [ax, ay, dx, dy] = [segments[k], segments[k + 1], segments[k + 2] - segments[k], segments[k + 3] - segments[k + 1]];
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - ax - dx * t, y - ay - dy * t);
}

/** A wall from (x0, y0) to (x1, y1) in pieces, with a gap a door wide at each door on it. */
function withDoors(x0: number, y0: number, x1: number, y1: number, doors: readonly number[]): [number, number, number, number][] {
  const length = Math.hypot(x1 - x0, y1 - y0);
  if (length < 0.01) return [];
  const [ux, uy] = [(x1 - x0) / length, (y1 - y0) / length];
  const gaps: [number, number][] = [];
  for (let k = 0; k < doors.length; k += 2) {
    const along = (doors[k] - x0) * ux + (doors[k + 1] - y0) * uy;
    const off = Math.abs(-(doors[k] - x0) * uy + (doors[k + 1] - y0) * ux);
    if (off < 0.3 && along > -DOOR_HALF && along < length + DOOR_HALF) gaps.push([along - DOOR_HALF, along + DOOR_HALF]);
  }
  gaps.sort((a, b) => a[0] - b[0]);
  const pieces: [number, number, number, number][] = [];
  let from = 0;
  for (const [a, b] of gaps) {
    if (a > from) pieces.push([x0 + ux * from, y0 + uy * from, x0 + ux * a, y0 + uy * a]);
    from = Math.max(from, b);
  }
  if (from < length) pieces.push([x0 + ux * from, y0 + uy * from, x1, y1]);
  return pieces;
}
const MULLION: RGB = rgb(0x5d646c);
/** Fascia colours over the shop fronts. */
const FASCIA = [0x3a4d6b, 0xb94c34, 0x497aa2, 0x658049, 0x836047, 0x282f3f, 0xae6051, 0x3e6495].map(rgb);
/** The airlines' colours on the walls behind check-in, in the order of BRANDS. */
const BRAND = [0x1b3c78, 0x8d96a0, 0x1f4f9c, 0x304cb2, 0x0a3a5a, 0x9b1631].map(rgb);
const NO_BRAND: RGB = rgb(0x6f7780);
/** Height of the glass round the buildings, and of the walls of rooms inside, metres. */
const GLASS_HEIGHT = 4.2;
const ROOM_WALL = 3.0;

const SEAT_ROW = 'gate-seating-row-cc0ff3';
/** The model each kind of fitting is drawn with; null for those drawn here from boxes. */
export const MODEL_OF: Record<FittingKind, string | null> = {
  atm: 'atm-terminal-3b84f5',
  bottlefiller: 'water-fountain-bottle-filler-919fbb',
  desk: CHECKIN_DESK,
  backwall: null,
  kiosk: 'self-check-in-kiosk-3fe1c1',
  board: 'departures-board-7b85c8',
  xray: 'x-ray-baggage-conveyor-b3d1cc',
  scanner: 'security-body-scanner-ef6fcd',
  arch: 'walk-through-security-arch-5c2a43',
  bins: null,
  booth: 'passport-control-booth-7724c6',
  podium: 'gate-boarding-desk-8e0555',
  reader: null,
  shelf: 'back-bar-shelf-unit-11ab89',
  gondola: 'toy-shelf-3b4390',
  till: 'bar-counter-run-ab3b08',
  newsstand: 'newsstand-6dfd65',
  counter: 'cafe-counter-d8b226',
  kitchen: 'back-bar-shelf-unit-11ab89',
  table: 'cafe-table-set-1868d1',
  lowtable: 'lounge-drum-table-13d029',
  plant: 'floor-houseplant-8fad17',
  bin: 'street-bin-770173',
  trolleys: 'passenger-luggage-trolley-2e11d7',
  stall: null,
  sink: 'vanity-basin-unit-3becd9',
  screen: null,
  dryer: null,
  ticketmachine: 'self-check-in-kiosk-3fe1c1',
  servicedesk: 'gate-boarding-desk-8e0555',
  exitdesk: 'gate-boarding-desk-8e0555',
  bench: null,
  waitingSeats: SEAT_ROW,
  packingTable: 'packing-bench-302f02',
  workstation: 'computer-bench-run-lit-87d9cf',
  idstand: null,
};
/** The toilet at the back of each stall. */
export const TOILET_MODEL = 'toilet-2edbd9';
const TUB_CHAIR = 'velvet-tub-chair-b0b5f8';
const CAROUSEL = 'baggage-reclaim-carousel-7ceef0';
export const STANCHIONS = 'queue-barrier-stanchion-run-1836c8';
/** Further than this, metres of camera distance, the furniture is too small to see and is not drawn. */
const DETAIL_DISTANCE = 900;
/** Size of the tiles the furniture is drawn in, metres. */
const TILE = 400;
/** Initial instance capacity for a carousel and the check-in belts. */
const BAGS_ON_CAROUSEL = 48;
/** The scale checked cases are drawn at, on the belts and in the hand, and so standing in a baggage service office's pen. */
const PEN_CASE_SCALE = 0.8;
const BAGS_AT_CHECKIN = 600;

/** The levels the inside view shows, one at a time: the two people walk on, and the baggage halls under them. */
export type InsideLevel = 'departures' | 'arrivals' | 'baggage';
export const INSIDE_LEVELS: readonly InsideLevel[] = ['departures', 'arrivals', 'baggage'];

export interface Interiors {
  /** Each level's group, hidden until it is shown, and empty until the level is built. */
  departures: THREE.Group;
  arrivals: THREE.Group;
  baggage: THREE.Group;
  /** Build a level, if it is not built yet, without showing it. */
  build(level: InsideLevel): void;
  /** Whether a level is built. */
  built(level: InsideLevel): boolean;
  /** Height of the public arrivals floor where drawn, leaving apron and road openings clear. */
  arrivalsFloorAt(x: number, y: number): number | null;
  /** Show one level, building it first if it is not built yet, and hide the others; 'off' hides them all. */
  show(level: InsideLevel | 'off'): void;
  readonly cafeCups: CafeCups | undefined;
  /** Move the bags and trays; `time` is the simulation's clock, seconds; furniture shows when the camera is near enough. */
  update(terminals: Terminals, time: number, cameraDistance?: number, eye?: THREE.Vector3, focus?: THREE.Vector3): void;
  /** Drawn claim-belt, baggage-office-pen and check-in-belt bags on the last frame. */
  drawnBags(): { count: number; id: Float64Array; pos: Float32Array };
  /** Last drawn world position of bag `id` inside the terminals, or null. */
  positionOfBag(id: number): { x: number; y: number; h: number } | null;
  /** Reset drawn-bag pick cache when interiors are hidden. */
  clearDrawnBags(): void;
}

/** A tileable grey texture centred on white: tiles with grout, or carpet's fleck. */
function floorTexture(carpet: boolean): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const image = ctx.createImageData(size, size);
  let seed = carpet ? 91 : 37;
  const random = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < size * size; i += 1) {
    const v = carpet ? 0.9 + (random() - 0.5) * 0.16 : 0.96 + (random() - 0.5) * 0.05;
    const byte = Math.round(Math.max(0, Math.min(1, v)) * 255);
    image.data[i * 4] = byte;
    image.data[i * 4 + 1] = byte;
    image.data[i * 4 + 2] = byte;
    image.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  if (!carpet) {
    // Small mineral chips in the terrazzo matrix, divided by narrow strips between pours.
    const chips = ['#c1b9aa', '#c8c9c9', '#ece9e3', '#a3a4a4'];
    for (let k = 0; k < 2400; k += 1) {
      const x = random() * size;
      const y = random() * size;
      const radius = 0.3 + random() * 1.3;
      ctx.fillStyle = chips[k % chips.length];
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + radius, y + 0.4 * radius);
      ctx.lineTo(x + 0.3 * radius, y + radius);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(70,76,80,.25)';
    ctx.fillRect(0, 0, 1, size);
    ctx.fillRect(0, 0, size, 1);
  } else {
    // Carpet tiles laid in alternating quarter-turns.
    ctx.fillStyle = 'rgba(58,67,77,.11)';
    for (let row = 0; row < 8; row += 1) for (let col = 0; col < 8; col += 1) {
      for (let k = 0; k < 32; k += 4) {
        if ((row + col) % 2) ctx.fillRect(col * 32 + k, row * 32, 1, 32);
        else ctx.fillRect(col * 32, row * 32 + k, 32, 1);
      }
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}

/** A wall along an edge: a box from h0 to h1, `thick` metres, from (x0, y0) to (x1, y1). */
function wallAlong(b: MeshBuilder, x0: number, y0: number, x1: number, y1: number, h0: number, h1: number, thick: number, side: RGB, top: RGB): void {
  const len = Math.hypot(x1 - x0, y1 - y0);
  if (len < 0.05) return;
  box(b, (x0 + x1) / 2, (y0 + y1) / 2, h0, h1, len / 2, thick / 2, Math.atan2(y1 - y0, x1 - x0), side, top);
}

/** A restroom's wall along an edge, from `h0` up to `h1`: tile to the dado, a band, and white above with the cut on top. */
function tiledWall(b: MeshBuilder, x0: number, y0: number, x1: number, y1: number, h0: number, h1: number, base = h0): void {
  const dado = base + DADO;
  if (h0 < dado) wallAlong(b, x0, y0, x1, y1, h0, Math.min(h1, dado), 0.18, WALL_TILE, shade(WALL_TILE, 0.85));
  if (h1 > dado && h0 < dado + 0.07) wallAlong(b, x0, y0, x1, y1, Math.max(h0, dado), Math.min(h1, dado + 0.07), 0.2, TILE_BAND, TILE_BAND);
  if (h1 > dado + 0.07) wallAlong(b, x0, y0, x1, y1, Math.max(h0, dado + 0.07), h1, 0.16, WALL.toilets!, CUT);
}

/** The sign over a restroom's doorway, read from either side: a dark plate across the wall over it, a figure to each side of a line. */
function restroomSign(b: MeshBuilder, x0: number, y0: number, x1: number, y1: number, h: number): void {
  const [mx, my] = [(x0 + x1) / 2, (y0 + y1) / 2];
  const heading = Math.atan2(y1 - y0, x1 - x0);
  const [ux, uy] = [Math.cos(heading), Math.sin(heading)];
  const wide = Math.min(0.72, Math.hypot(x1 - x0, y1 - y0) / 2 - 0.1);
  if (wide < 0.4) return;
  box(b, mx, my, h + 0.1, h + 0.6, wide, 0.115, heading, SIGN_PLATE, SIGN_PLATE);
  const figure = (along: number, skirt: boolean): void => {
    const [x, y] = [mx + ux * along, my + uy * along];
    box(b, x, y, h + 0.45, h + 0.53, 0.04, 0.13, heading, SIGN_FIGURE, SIGN_FIGURE);
    box(b, x, y, h + 0.3, h + 0.43, 0.06, 0.13, heading, SIGN_FIGURE, SIGN_FIGURE);
    box(b, x, y, h + 0.17, h + 0.3, skirt ? 0.1 : 0.05, 0.13, heading, SIGN_FIGURE, SIGN_FIGURE);
  };
  figure(-wide / 2, false);
  figure(wide / 2, true);
  box(b, mx, my, h + 0.17, h + 0.53, 0.008, 0.13, heading, SIGN_FIGURE, SIGN_FIGURE);
}

/** A pane of glass along an edge, both faces. */
function pane(b: MeshBuilder, x0: number, y0: number, x1: number, y1: number, h0: number, h1: number, c: RGB): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy) || 1;
  const nx = dy / len;
  const ny = -dx / len;
  for (const s of [1, -1]) {
    const a = b.vertex(x0, y0, h0, nx * s, ny * s, 0, c);
    const v = b.vertex(x1, y1, h0, nx * s, ny * s, 0, c);
    const w = b.vertex(x1, y1, h1, nx * s, ny * s, 0, c);
    const z = b.vertex(x0, y0, h1, nx * s, ny * s, 0, c);
    if (s > 0) b.quad(a, v, w, z);
    else b.quad(v, a, z, w);
  }
}

/** How deep the cut line along the top of a building's glass is, metres. */
const CUT_DEPTH = 0.28;

/**
 * Glass along each piece of an outside wall, mullions every `bay` metres, a base and a cut line on
 * top: each on the floor under it, as tall as it may stand there (`Standing`, the cut line in it).
 * An edge with floor on both sides is where two of the map's building parts meet inside a hall: no
 * wall stands there.
 */
function glassWalls(glass: MeshBuilder, frame: MeshBuilder, pieces: readonly Standing[], bay: number, fronts: ShopFront[]): void {
  for (const { wall, h, tall } of pieces) {
    const [x0, y0, x1, y1] = wall;
    const height = tall - CUT_DEPTH;
    const len = Math.hypot(x1 - x0, y1 - y0);
    const bays = Math.max(1, Math.round(len / bay));
    const angle=Math.atan2(y1-y0,x1-x0);
    const post=(x:number,y:number) => box(frame,x,y,h,h+height,.05,.07,angle,MULLION,MULLION);
    // Cut only the foreground bays which would mask the point of
    // interest. Keep the glazing on either side and behind.
    for (let k=0;k<bays;k++) {
      const ax=x0+(x1-x0)*k/bays, ay=y0+(y1-y0)*k/bays;
      const bx=x0+(x1-x0)*(k+1)/bays, by=y0+(y1-y0)*(k+1)/bays;
      const start=frame.vertexCount, paneStart=glass.vertexCount;
      pane(glass,ax,ay,bx,by,h+.25,h+height,rgb(0xffffff));
      wallAlong(frame,ax,ay,bx,by,h-.05,h+.25,.22,MULLION,MULLION);
      wallAlong(frame,ax,ay,bx,by,h+height,h+tall,.3,CUT,CUT);
      post(ax,ay);
      if(k===bays-1)post(bx,by);
      fronts.push({wall:[ax,ay,bx,by],h,tall,exterior:true,
        frame:[start,frame.vertexCount],glass:[paneStart,glass.vertexCount]});
    }
  }
}

type Placed = { x: number; y: number; h: number; facing: number; sx?: number; sy?: number; sz?: number; tilt?: number; desk?: Fitting };

/** The box round a ring: west, south, east and north. */
function boxOfRing(ring: readonly number[]): [number, number, number, number] {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < ring.length; i += 2) [x0, y0, x1, y1] = [Math.min(x0, ring[i]), Math.min(y0, ring[i + 1]), Math.max(x1, ring[i]), Math.max(y1, ring[i + 1])];
  return [x0, y0, x1, y1];
}

/** The middle of a polygon's outer ring, as the mean of its corners: where to ask which floor it is on. */
function middle(poly: PolygonData): [number, number] {
  let x = 0;
  let y = 0;
  const n = poly.outer.length / 2;
  for (let i = 0; i < poly.outer.length; i += 2) {
    x += poly.outer[i];
    y += poly.outer[i + 1];
  }
  return [x / n, y / n];
}

/**
 * The inside of the terminals, a group for each level. The levels in `now` are built at once and
 * the rest when they are first shown or built: the app builds none at once, so that the first look
 * inside waits for the level it shows and no other (the owner, 9 December: the first click into
 * departures held the page still for five or six seconds, most of them spent on the baggage halls
 * it did not show).
 */
export function buildInteriors(layout: Layout, terminals: Terminals, models: Models, now: readonly InsideLevel[] = INSIDE_LEVELS): Interiors {
  const fittings = terminals.fittings;
  const plan = terminals.plan;
  const finishAt = buildingFinishes(layout.terminals.buildings);
  const level = (floor: number): 'up' | 'down' => (floor === FLOOR.arrivals ? 'down' : 'up');
  // Everything stands on the floor where it is, as high as the plan has that floor there.
  const INDOOR = { up: 'departures', down: 'arrivals' } as const;
  const levelAt = (lv: 'up' | 'down', x: number, y: number): number => plan.levelHeightAt(INDOOR[lv], x, y);
  // Each building's floor as its slab is drawn: one height all over it on each level, check-in's
  // over the International Terminal's hall and the gates' over its boarding areas (split-floor.ts).
  const slabOf = (lv: 'up' | 'down', i: number): number => (lv === 'down' ? plan.storeys[i][FLOOR.arrivals] : plan.departuresHeights[i]);
  // Whether a building's departures slab is check-in's over the gates' floor, as the International Terminal's hall's is.
  const overGates = (i: number): boolean => plan.departuresHeights[i] !== plan.storeys[i][FLOOR.airside];
  const buildingBoxes = layout.terminals.buildings.map((b) => boxOf(b.poly));
  /**
   * A floor laid over a polygon on the slab of the building it is in; on the departures level, on
   * the slab of each building it lies across, cut at their edges, where those are at different
   * heights, as a checkpoint between the hall's check-in and a boarding area's gates is.
   */
  const lay = (b: MeshBuilder, poly: PolygonData, lv: 'up' | 'down', lift: number, colour: RGB, uv: number): void => {
    const i = plan.buildingAt(...middle(poly));
    const box = boxOf(poly);
    const across = lv === 'up' ? buildingBoxes.flatMap((other, j) => (boxesOverlap(box, other) ? [j] : [])) : [];
    if (across.some((j) => slabOf(lv, j) !== slabOf(lv, i))) for (const j of across) fillOver(b, poly, layout.terminals.buildings[j].poly, slabOf(lv, j), lift, colour, uv, plan.paving);
    else fillClear(b, poly, plan.paving, slabOf(lv, i), lift, colour, uv);
  };
  const serviceLevel = (s: BaggageService): number => plan.heightAt(s.floor, s.x, s.y);
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  const tiles = new THREE.MeshLambertMaterial({ vertexColors: true, map: floorTexture(false) });
  const carpetMap = floorTexture(true);
  const overlay = (map: THREE.Texture): THREE.MeshLambertMaterial =>
    new THREE.MeshLambertMaterial({ vertexColors: true, map, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  const tileOverlay = overlay(tiles.map!);
  const carpetOverlay = overlay(carpetMap);
  const glassMaterial = new THREE.MeshLambertMaterial({ color: 0xbcd6e4, transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide });
  const flat = flatMaterial();
  const model = (id: string): Model | null => models.get(id) ?? null;

  const groups = { up: new THREE.Group(), down: new THREE.Group(), baggage: new THREE.Group() };
  groups.up.name = 'interior-departures';
  groups.down.name = 'interior-arrivals';
  groups.baggage.name = 'interior-baggage';
  for (const group of Object.values(groups)) group.visible = false;
  /** What is drawn only when the camera is near: the fittings, and the faces of the signs. */
  const detail: THREE.Object3D[] = [];
  let declarations: ReturnType<typeof customsSigns> = null;
  const counters: Partial<Record<'up' | 'down', ReturnType<typeof checkinCounters>>> = {};
  let displays: ReturnType<typeof claimDisplays> = null;
  let readers: ReturnType<typeof boardingReaders> = null;
  let cups: CafeCups | undefined;

  // What both levels people walk on are drawn from, worked out when the first of them is built.
  let shared: { lower: ReturnType<typeof arrivalsFootprint>; gallery: ReturnType<typeof courtyard3>; merchandise: ReturnType<typeof shopMerchandise> } | null = null;
  const common = (): NonNullable<typeof shared> =>
    (shared ??= {
      lower: arrivalsFootprint(layout.terminals, terminals.plan),
      gallery: courtyard3(layout.terminals),
      merchandise: reserveShopRegisters(terminals, shopMerchandise(layout, terminals.plan.places, fittings.items), layout),
    });

  // ---- floors -----------------------------------------------------------------------------
  const UV = 1 / 4.8;
  const floorsOf = (lv: 'up' | 'down'): void => {
    const { lower, gallery } = common();
    const floor = new MeshBuilder();
    if (lv === 'down') {
      lower.fill(floor, FINISH_HEIGHT.slab, UV);
      groups.down.add(lower.apron());
    }
    // Each building's at its own height all over it, and none where a road runs through it.
    else layout.terminals.buildings.forEach((b, i) => fillClear(floor, b.poly, plan.paving, slabOf('up', i), FINISH_HEIGHT.slab, finishFor(b.name).slab, UV));
    if (lv === 'up') {
      // Under check-in, the gates' floor where it passes beneath, as the way after security from
      // Boarding Area G to Terminal 3 does along the hall's arm: the part of each of its walkable
      // cells over which the slab is check-in's.
      const tread = new Map<number, FloorRect[]>();
      const g = plan.grids[FLOOR.airside];
      const half = g.cell / 2;
      for (let c = 0; c < g.count; c += 1) {
        const [x, y] = [g.cx[c], g.cy[c]];
        const i = plan.buildingAt(x, y);
        if (!overGates(i) || ![[0, 0], [-1, -1], [1, -1], [1, 1], [-1, 1]].some(([u, v]) => plan.landside(x + u * half, y + v * half))) continue;
        for (let sx = Math.floor((x - half) / FLOOR_STEP); sx * FLOOR_STEP < x + half; sx += 1) {
          for (let sy = Math.floor((y - half) / FLOOR_STEP); sy * FLOOR_STEP < y + half; sy += 1) {
            if (!plan.landside((sx + 0.5) * FLOOR_STEP, (sy + 0.5) * FLOOR_STEP)) continue;
            const rect: FloorRect = [Math.max(x - half, sx * FLOOR_STEP), Math.max(y - half, sy * FLOOR_STEP), Math.min(x + half, (sx + 1) * FLOOR_STEP), Math.min(y + half, (sy + 1) * FLOOR_STEP)];
            if (rect[2] - rect[0] < 1e-9 || rect[3] - rect[1] < 1e-9) continue;
            const list = tread.get(i);
            if (list) list.push(rect);
            else tread.set(i, [rect]);
          }
        }
      }
      for (const [i, rects] of tread) {
        const b = layout.terminals.buildings[i];
        const gates = plan.storeys[i][FLOOR.airside];
        fillWithin(floor, b.poly, rects, gates + FINISH_HEIGHT.slab, finishFor(b.name).slab, UV, plan.paving.cuts(...boxOfRing(b.poly.outer), gates, gates, FLOOR_EDGE));
      }
    }
    // Where two buildings' floors meet at different heights, as the International Terminal's hall
    // meets its boarding areas and Terminal 3, the step between them closed along the higher's edge.
    joinSteps(floor, layout.terminals.buildings.map((b) => b.poly), (i) => (lv === 'down' && !reachesArrivals(layout.terminals.buildings[i], plan.storeys[i]) ? NaN : slabOf(lv, i)), FINISH_HEIGHT.slab, (i) => (lv === 'down' ? shade(finishFor(layout.terminals.buildings[i].name).slab, 0.9) : finishFor(layout.terminals.buildings[i].name).slab), plan.paving);
    // One continuous gallery floor, slightly above the adjoining slabs where their footprints overlap.
    if (lv === 'up' && gallery) fillClear(floor, gallery, plan.paving, levelAt('up', ...middle(gallery)), FINISH_HEIGHT.overlap, finishFor('Terminal 2').slab, UV);
    const mesh = solidMesh(floor, tiles, `interior-${lv}-floor`, false);
    // Drawn after the paint on the ground: the paint is pulled towards the camera so the layers on
    // the ground do not fight, and from far off that is enough to cover a floor half a metre up.
    mesh.renderOrder = ORDER.paintText + 1;
    groups[lv].add(mesh);
    // The rooms, mapped on several levels of the building and all shown on this one floor: one
    // mesh per mapped level and kind of floor, drawn over the floor in order of level, so that
    // where two overlap in plan the upper one shows, every frame, instead of the two flickering.
    const byLevel = new Map<string, { builder: MeshBuilder; rank: number; carpet: boolean }>();
    for (const [i, a] of layout.terminals.areas.entries()) {
      const look = ROOM_FLOOR[a.kind];
      const floorName = lower.roomFloors[i];
      if (!look || floorName !== (lv === 'down' ? 'arrivals' : 'departures')) continue;
      const key = `${a.level ?? 0}:${look.carpet ? 1 : 0}`;
      let entry = byLevel.get(key);
      if (!entry) byLevel.set(key, (entry = { builder: new MeshBuilder(), rank: a.level ?? 0, carpet: Boolean(look.carpet) }));
      const finish = finishAt(a.poly.outer[0], a.poly.outer[1]);
      const colour = a.kind === 'gate' ? finish.carpet : a.kind === 'checkin' || a.kind === 'claim' ? finish.slab : look.colour;
      const room = a.kind === 'customs' && fittings.customsExits.find((e) => e.room === i);
      lay(entry.builder, room ? { outer: room.outline } : a.poly, lv, FINISH_HEIGHT.room, colour, UV);
    }
    const ranks = [...new Set([...byLevel.values()].map((e) => e.rank))].sort((p, q) => p - q);
    for (const [key, e] of byLevel) {
      const m = new THREE.Mesh(e.builder.build(), e.carpet ? carpetOverlay : tileOverlay);
      m.name = `interior-${lv}-rooms-${key}`;
      m.renderOrder = ORDER.paintText + 2 + ranks.indexOf(e.rank);
      m.matrixAutoUpdate = false;
      groups[lv].add(m);
    }
  };
  // Carpet under seating at the gates and in the waiting bays at customs.
  const seatingCarpet = (lv: 'up' | 'down'): void => {
    const rug = new MeshBuilder();
    const seats = fittings.seats;
    for (const row of fittings.groups) {
      if (row.kind !== 'gate' || level(row.floor) !== lv) continue;
      const a = row.first;
      const z = row.first + row.count - 1;
      const [x0, y0, x1, y1] = [seats[a * 3], seats[a * 3 + 1], seats[z * 3], seats[z * 3 + 1]];
      const facing = seats[a * 3 + 2];
      const h = plan.heightAt(row.floor, x0, y0);
      const cx = (x0 + x1) / 2 + Math.cos(facing) * 0.2;
      const cy = (y0 + y1) / 2 + Math.sin(facing) * 0.2;
      const along = Math.atan2(y1 - y0, x1 - x0);
      const half = Math.hypot(x1 - x0, y1 - y0) / 2 + 1.2;
      const ux = Math.cos(along), uy = Math.sin(along);
      const outer = [[-half, -1], [half, -1], [half, 1], [-half, 1]].flatMap(([u, v]) => [cx + ux * u - uy * v, cy + uy * u + ux * v]);
      fillPolygon(rug, { outer }, h + FINISH_HEIGHT.rug, finishAt(cx, cy).carpet, UV);
    }
    for (const f of fittings.items) {
      if (f.kind !== 'waitingSeats' || level(f.floor) !== lv) continue;
      const [c, s] = [Math.cos(f.heading), Math.sin(f.heading)];
      const half = f.length / 2 + 0.5;
      const outer = [[-half, -2], [half, -2], [half, 1], [-half, 1]].flatMap(([u, v]) => [f.x + c * u - s * v, f.y + s * u + c * v]);
      fillPolygon(rug, { outer }, plan.heightAt(f.floor, f.x, f.y) + FINISH_HEIGHT.rug, finishAt(f.x, f.y).carpet, UV);
    }
    const m = new THREE.Mesh(rug.build(), carpetOverlay);
    m.name = lv === 'up' ? 'interior-gate-carpet' : 'interior-customs-carpet';
    m.renderOrder = ORDER.paintText + 12;
    m.matrixAutoUpdate = false;
    groups[lv].add(m);
  };

  // ---- walls ------------------------------------------------------------------------------
  const sections: Partial<Record<'up' | 'down', ReturnType<typeof shopSections>>> = {};
  const wallsOf = (lv: 'up' | 'down'): void => {
    const { lower, gallery } = common();
    const glass = new MeshBuilder();
    const fronts: ShopFront[] = [];
    const frame = new MeshBuilder();
    // What stands on the floor stands on the slab of the building it is in, as high as the slab is
    // under each piece of it, only where the floor is, clear of the roads, and no taller than the
    // room under a road's deck (clear-walls.ts).
    const stand = (w: Wall, tall: number, building?: number, partition = false): Standing[] => {
      if (lv === 'up') return standing(w, (x, y) => levelAt('up', x, y), tall, plan.paving);
      const i = building ?? plan.buildingAt((w[0] + w[2]) / 2, (w[1] + w[3]) / 2);
      const h = slabOf(lv, i);
      if (!partition && !lower.wings.includes(i)) return standing(w, () => h, tall, plan.paving);
      // A mapped wall may run past the edge of an arrivals hall into the gate area.
      // Keep the stretches with floor on either side, allowing for survey rounding.
      const scale = 0.15 / Math.hypot(w[2] - w[0], w[3] - w[1]);
      const dx = (w[3] - w[1]) * scale, dy = (w[0] - w[2]) * scale;
      return standing(w, (x, y) => lower.contains(x, y) || lower.contains(x + dx, y + dy) || lower.contains(x - dx, y - dy) ? h : NaN, tall, plan.paving);
    };
    const floorName = lv === 'up' ? 'departures' : 'arrivals';
    const grids = lv === 'up' ? [terminals.plan.grids[FLOOR.landside], terminals.plan.grids[FLOOR.airside]] : [terminals.plan.grids[FLOOR.arrivals]];
    const floorAt = (x: number, y: number): boolean => grids.some((g) => g.cellAt(x, y) >= 0);
    // The buildings' glass; and along the floor's edge where a road runs through it, on the floor it was made for.
    const exterior = lv === 'down' ? [] : terminalGlazing(layout.terminals.buildings.map((b) => b.poly), gallery, floorAt);
    const gateDoors = lv === 'up' ? bridgeLines(layout).map((line) => line.threshold) : [];
    const { panels: afterGates, headers: gateHeaders } = splitGateWalls(exterior, gateDoors);
    const { panels, headers: curbHeaders } = lv === 'down' ? terminals.curbWalks.arrivalFront
      : splitCurbWalls(afterGates, plan.curbDoors.filter((d) => d.floor === floorName));
    glassWalls(glass, frame, panels.flatMap((w) => stand(w, GLASS_HEIGHT + CUT_DEPTH)), 3.0,fronts);
    glassWalls(glass, frame, plan.roadside.filter((w) => w.floor === floorName).map((w): Standing => {
      const wall: Wall = [w.pts[0], w.pts[1], w.pts[2], w.pts[3]];
      return { wall, h: w.h, tall: roomUnder(wall, w.h, GLASS_HEIGHT + CUT_DEPTH, plan.paving) };
    }), 3.0,fronts);
    const drawHeaders = (list: readonly Wall[], doorHeight: number): void => {
      for (const { wall: [ax, ay, bx, by], h, tall } of list.flatMap((w) => stand(w, GLASS_HEIGHT + CUT_DEPTH))) {
        const height = tall - CUT_DEPTH;
        if (doorHeight < height) pane(glass, ax, ay, bx, by, h + doorHeight, h + height, rgb(0xffffff));
        wallAlong(frame, ax, ay, bx, by, h + doorHeight, h + doorHeight + 0.14, 0.18, MULLION, MULLION);
        wallAlong(frame, ax, ay, bx, by, h + height, h + height + CUT_DEPTH, 0.3, CUT, CUT);
      }
    };
    // glassWalls already frames both ends of every pane. Framing every header as well
    // put a post in the opening wherever a doorway straddled a corner of the facade.
    drawHeaders(gateHeaders, GATE_DOOR_HEIGHT);
    drawHeaders(curbHeaders, CURB_DOOR_HEIGHT);
    // Not a room left as open floor: there is nothing of it to draw, and the walls the map draws along it stand as the map's.
    const rooms = fittings.rooms.filter(room => !isOpenFloor(room) && (room.kind === 'toilets'
      ? lower.roomFloors[room.room] === (lv === 'down' ? 'arrivals' : 'departures')
      : level(room.floor) === lv));
    for (const room of rooms) {
      const area = layout.terminals.areas[room.room];
      const building = plan.buildingAt(...middle(area.poly));
      const r = area.poly.outer;
      const wall = WALL[room.kind] ?? WALL.shop!;
      const finish = finishAt(r[0], r[1]);
      const concession = room.kind === 'shop' || room.kind === 'food';
      const fascia = FASCIA[(room.room * 5) % FASCIA.length];
      const toilets = room.kind === 'toilets';
      // What stands of it (`roomWalls`): none of a room's wall stands where its floor is not, and each piece of it on the floor under it.
      for (const piece of roomWalls(room, r)) {
        for (const { wall: [x0, y0, x1, y1], h, tall } of stand(piece.pts, ROOM_WALL, building)) {
          if (piece.kind === EDGE.solid) {
            const start = frame.vertexCount;
            if (toilets) tiledWall(frame, x0, y0, x1, y1, h, h + tall);
            else if (concession && finish.panel === 'limestone') panelledWall(frame, x0, y0, x1, y1, h, h + tall, 0.16, finish, CUT);
            else wallAlong(frame, x0, y0, x1, y1, h, h + tall, 0.16, wall, CUT);
            if (concession) fronts.push({ wall: [x0, y0, x1, y1], h, tall, frame: [start, frame.vertexCount] });
            continue;
          }
          // A shop front: a fascia band over glass.
          const start = frame.vertexCount, paneStart = glass.vertexCount, head = h + tall - HEADER_HEIGHT;
          if (concession && finish.panel === 'timber') panelledWall(frame, x0, y0, x1, y1, head, h + tall, 0.2, finish, CUT);
          else wallAlong(frame, x0, y0, x1, y1, head, h + tall, 0.2, fascia, CUT);
          pane(glass, x0, y0, x1, y1, h + 0.05, head, rgb(0xffffff));
          const len = Math.hypot(x1 - x0, y1 - y0);
          const bays = Math.max(1, Math.round(len / 1.6));
          for (let k = 0; k <= bays; k += 1) box(frame, x0 + ((x1 - x0) * k) / bays, y0 + ((y1 - y0) * k) / bays, h, head, 0.04, 0.05, Math.atan2(y1 - y0, x1 - x0), MULLION, MULLION);
          if (concession) fronts.push({ wall: [x0, y0, x1, y1], h, tall, frame: [start, frame.vertexCount], glass: [paneStart, glass.vertexCount] });
        }
      }
      // Over each way in, and each side left open: the band of the front; over a restroom's doorway, the wall above it and its sign.
      for (const opening of roomOpenings(room, r)) {
        for (const { wall: [x0, y0, x1, y1], h, tall } of stand(opening.pts, ROOM_WALL, building)) {
          const start = frame.vertexCount;
          if (toilets && room.doorway && opening.kind === EDGE.door) {
            if (tall <= DOORWAY_HEAD) continue;
            tiledWall(frame, x0, y0, x1, y1, h + DOORWAY_HEAD, h + tall, h);
            restroomSign(frame, x0, y0, x1, y1, h + DOORWAY_HEAD);
          } else if (concession && finish.panel === 'timber') panelledWall(frame, x0, y0, x1, y1, h + tall - HEADER_HEIGHT, h + tall, 0.2, finish, CUT);
          else wallAlong(frame, x0, y0, x1, y1, h + tall - HEADER_HEIGHT, h + tall, 0.2, toilets ? wall : fascia, CUT);
          if (concession && frame.vertexCount > start) fronts.push({ wall: [x0, y0, x1, y1], h, tall, frame: [start, frame.vertexCount], headerOnly: true });
        }
      }
    }
    // The walls the map draws inside, and the rooms closed to travellers: a plain floor in each and
    // walls round it, open where its doors are. Where a wall runs along a shop's own, or along
    // another of the map's, it is drawn once.
    const drawn: number[] = [];
    const shopVertices = new Map<string, number[]>();
    for (const room of rooms) {
      const r = layout.terminals.areas[room.room].poly.outer;
      for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
        drawn.push(r[j], r[j + 1], r[i], r[i + 1]);
        if (room.kind === 'food' || room.kind === 'shop') {
          const key = r[i] + ',' + r[i + 1];
          const ids = shopVertices.get(key) ?? [];
          ids.push(room.room);
          shopVertices.set(key, ids);
        }
      }
    }
    const alongDrawn = (x0: number, y0: number, x1: number, y1: number): boolean => {
      for (let k = 0; k < drawn.length; k += 4) if (nearSegment(x0, y0, drawn, k) < 0.35 && nearSegment(x1, y1, drawn, k) < 0.35) return true;
      return false;
    };
    const wall = (x0: number, y0: number, x1: number, y1: number, colour: RGB, building?: number): void => {
      if (Math.hypot(x1 - x0, y1 - y0) < 0.2 || alongDrawn(x0, y0, x1, y1)) return;
      const partition = building === undefined || lower.raised.includes(building);
      // At a recessed shop front the map can join the same two corners
      // with a straight partition. Keep it with the bays it backs when
      // the camera cuts through them. Leave separate building walls intact.
      const ends = shopVertices.get(x1 + ',' + y1);
      const backsShop = building === undefined && ends && shopVertices.get(x0 + ',' + y0)?.some(id => ends.includes(id));
      for (const part of stand([x0, y0, x1, y1], ROOM_WALL, building, partition)) {
        const start = frame.vertexCount;
        wallAlong(frame, ...part.wall, part.h, part.h + part.tall, 0.16, colour, CUT);
        if (backsShop) fronts.push({ ...part, frame: [start, frame.vertexCount] });
      }
      drawn.push(x0, y0, x1, y1);
    };
    for (const w of terminals.plan.walls) {
      if (w.floor !== floorName) continue;
      for (let i = 2; i < w.pts.length; i += 2) wall(w.pts[i - 2], w.pts[i - 1], w.pts[i], w.pts[i + 1], INNER_WALL);
    }
    for (const room of terminals.plan.closed) {
      if (room.floor !== floorName) continue;
      const building = plan.buildingAt(...middle(room.poly));
      if (lv === 'down' && lower.raised.includes(building)) {
        fillOver(frame, room.poly, layout.terminals.buildings[building].poly, slabOf(lv, building), FINISH_HEIGHT.room, BACK_OF_HOUSE, 0, plan.paving);
      } else if (lv === 'up' || !lower.wings.includes(building)) lay(frame, room.poly, lv, FINISH_HEIGHT.room, BACK_OF_HOUSE, 0);
      const r = room.poly.outer;
      for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
        for (const [x0, y0, x1, y1] of withDoors(r[j], r[j + 1], r[i], r[i + 1], room.doors)) wall(x0, y0, x1, y1, BACK_WALL, building);
      }
    }
    const frameMesh = solidMesh(frame, material, `interior-${lv}-walls`, false);
    groups[lv].add(frameMesh);
    const glassMesh = new THREE.Mesh(glass.build(), glassMaterial);
    sections[lv] = shopSections(frameMesh.geometry, glassMesh.geometry, fronts);
    glassMesh.name = `interior-${lv}-glass`;
    glassMesh.renderOrder = 50;
    glassMesh.matrixAutoUpdate = false;
    groups[lv].add(glassMesh);
  };

  // ---- fittings, by model -----------------------------------------------------------------
  /** What the simulation lays out on one level: the library's models where it has them, made here where not. */
  const fittingsOf = (lv: 'up' | 'down'): void => {
    const placed = new Map<string, Placed[]>();
    const desk = model(MODEL_OF.desk!);
    const checkin = desk ? checkinCounters(terminals, lv === 'down', desk.geometry) : null;
    if (checkin) {
      counters[lv] = checkin;
      groups[lv].add(checkin.mesh);
      detail.push(checkin.mesh);
    }
    const at = (id: string, p: Placed): void => {
      const list = placed.get(id) ?? [];
      list.push(p);
      placed.set(id, list);
    };
    const own = new MeshBuilder();
    const { merchandise } = common();
    const fitting = (f: Fitting): void => {
      const h = plan.heightAt(f.floor, f.x, f.y);
      const facing = f.heading - Math.PI / 2;
      const display = merchandise.get(f);
      const stocked = display ? model(display) : null;
      if (stocked) {
        at(stocked.info.id, merchandisePlacement(f, stocked.info, h));
        return;
      }
      const id = MODEL_OF[f.kind];
      const m = id ? model(id) : null;
      if (f.kind === 'gondola' && m) {
        // Two shelf units back to back.
        for (const s of [1, -1]) {
          const off = (SIZE.gondola[1] / 4) * s;
          at(m.info.id, { x: f.x + Math.cos(facing) * off, y: f.y + Math.sin(facing) * off, h, facing: s > 0 ? facing : facing + Math.PI });
        }
        return;
      }
      if (f.kind === 'trolleys' && m) {
        // A row of trolleys nested one into the next.
        for (let k = 0; k < 5; k += 1) {
          const off = (k - 2) * 0.5;
          at(m.info.id, { x: f.x + Math.cos(facing) * off, y: f.y + Math.sin(facing) * off, h, facing });
        }
        return;
      }
      const b = own;
      if (f.kind === 'sink') {
        // A mirror on the wall behind the basin, in its frame: proud of the wall's face, which is half the wall's thickness in from the room's outline.
        const [fx, fy] = [Math.cos(facing), Math.sin(facing)];
        const back = f.width / 2 - 0.075;
        box(b, f.x - fx * back, f.y - fy * back, h + 1.38, h + 2.04, f.length / 2 - 0.06, 0.012, f.heading, MIRROR_FRAME, MIRROR_FRAME);
        box(b, f.x - fx * (back - 0.012), f.y - fy * (back - 0.012), h + 1.41, h + 2.01, f.length / 2 - 0.09, 0.008, f.heading, MIRROR, MIRROR);
      }
      if (m) {
        const [sx, sy, sz] = m.info.size;
        const placement: Placed = { x: f.x, y: f.y, h, facing, sx: f.length / sx, sy: f.height / sy, sz: f.width / sz };
        if (f.kind === 'desk') placement.desk = f;
        at(m.info.id, placement);
        return;
      }
      if (f.kind === 'backwall') {
        deskWall(b, f, h, lv === 'down' ? rgb(0x203747) : f.tint >= 0 ? BRAND[f.tint] : NO_BRAND);
      } else if (f.kind === 'bins') {
        // A stack of grey trays.
        box(b, f.x, f.y, h, h + f.height, f.length / 2, f.width / 2, f.heading, rgb(0x8f959c), rgb(0x6f757c));
      } else if (f.kind === 'stall') {
        // Partitions either side on short legs, a pilaster at each front corner under a head rail,
        // the door hung on one and open into the stall along its partition, and the toilet at the back.
        const [ux, uy] = [Math.cos(f.heading), Math.sin(f.heading)];
        const [fx, fy] = [uy, -ux];
        const [low, high] = [h + 0.15, h + f.height - 0.08];
        const front = f.width / 2 - 0.02;
        for (const side of [-1, 1]) {
          const off = side * (f.length / 2 - 0.02);
          box(b, f.x + ux * off, f.y + uy * off, low, high, 0.02, f.width / 2, f.heading, PARTITION, shade(PARTITION, 0.85));
          const pilaster = side * (f.length / 2 - 0.09);
          box(b, f.x + ux * pilaster + fx * front, f.y + uy * pilaster + fy * front, h, high, 0.09, 0.02, f.heading, PARTITION, shade(PARTITION, 0.85));
        }
        box(b, f.x + fx * front, f.y + fy * front, high, high + 0.05, f.length / 2, 0.03, f.heading, STEEL, STEEL);
        // The door stands open, swung in from its hinge on the left pilaster to just short of square: clear of whoever walks in down the middle.
        const hinge = -(f.length / 2 - 0.18);
        // Into the stall is a quarter turn anticlockwise from the way its length runs.
        const swing = f.heading + STALL_DOOR_OPEN;
        const [hx, hy] = [f.x + ux * hinge + fx * front, f.y + uy * hinge + fy * front];
        box(b, hx + Math.cos(swing) * 0.31, hy + Math.sin(swing) * 0.31, low, high - 0.1, 0.31, 0.015, swing, STALL_DOOR, shade(STALL_DOOR, 0.8));
        if (model(TOILET_MODEL)) {
          const back = f.width / 2 - TOILET.off - TOILET.depth / 2;
          at(TOILET_MODEL, { x: f.x - fx * back, y: f.y - fy * back, h, facing });
        }
      } else if (f.kind === 'screen') {
        tiledWall(b, f.x - Math.cos(f.heading) * (f.length / 2), f.y - Math.sin(f.heading) * (f.length / 2), f.x + Math.cos(f.heading) * (f.length / 2), f.y + Math.sin(f.heading) * (f.length / 2), h, h + f.height);
      } else if (f.kind === 'dryer') {
        // On the wall at hand height, its spout under it.
        box(b, f.x, f.y, h + 1.0, h + 1.0 + f.height, f.length / 2, f.width / 2, f.heading, DRYER, shade(DRYER, 0.85));
        box(b, f.x, f.y, h + 0.95, h + 1.0, 0.06, f.width / 2 - 0.04, f.heading, MIRROR_FRAME, MIRROR_FRAME);
      } else if (f.kind === 'idstand') {
        // A slim pedestal on a foot, a dark top, and a document reader's screen standing on it, turned to the officer behind.
        const [fx, fy] = [Math.cos(facing), Math.sin(facing)];
        box(b, f.x, f.y, h, h + 0.03, 0.2, 0.17, f.heading, rgb(0x4a5058), rgb(0x343a41));
        box(b, f.x, f.y, h + 0.03, h + f.height - 0.1, 0.07, 0.07, f.heading, rgb(0x59606a), rgb(0x3f454d));
        box(b, f.x, f.y, h + f.height - 0.1, h + f.height - 0.05, f.length / 2, f.width / 2, f.heading, rgb(0x2f3439), rgb(0x23272c));
        box(b, f.x - fx * 0.1, f.y - fy * 0.1, h + f.height - 0.05, h + f.height + 0.2, 0.15, 0.02, f.heading, rgb(0x1a2a3a), rgb(0x15181c));
        box(b, f.x + fx * 0.08, f.y + fy * 0.08, h + f.height - 0.05, h + f.height - 0.03, 0.1, 0.07, f.heading, rgb(0x3f7fbf), rgb(0x2a567f));
      } else if (f.kind === 'bench') {
        // A steel table: its top, a shelf low down, and a leg at each corner.
        const [ux, uy] = [Math.cos(f.heading), Math.sin(f.heading)];
        const [fx, fy] = [uy, -ux];
        box(b, f.x, f.y, h + f.height - 0.04, h + f.height, f.length / 2, f.width / 2, f.heading, rgb(0xc7ccd1), rgb(0x9aa1a8));
        box(b, f.x, f.y, h + 0.18, h + 0.21, f.length / 2 - 0.05, f.width / 2 - 0.05, f.heading, rgb(0xb3b9bf), rgb(0x8c939a));
        for (const [s, t] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
          const [a, c] = [s * (f.length / 2 - 0.05), t * (f.width / 2 - 0.05)];
          box(b, f.x + ux * a + fx * c, f.y + uy * a + fy * c, h, h + f.height - 0.04, 0.02, 0.02, f.heading, rgb(0xa7aeb5), rgb(0x8c939a));
        }
      }
    };
    for (const f of fittings.items) if (level(f.floor) === lv) fitting(f);
    shopRegisters(own, terminals, lv, merchandise, kind => !!model(MODEL_OF[kind]!));

    const signLocations = lv === 'up' && model(GATE_SIGN_MODEL) ? gateSigns(terminals) : [];
    for (const sign of signLocations) at(GATE_SIGN_MODEL, sign);

    // Seats at the gates: rows of two four-seat modules; armchairs in the lounges.
    const seats = fittings.seats;
    for (const g of fittings.groups) {
      if (level(g.floor) !== lv) continue;
      const h = plan.heightAt(g.floor, seats[g.first * 3], seats[g.first * 3 + 1]);
      if (g.kind === 'gate') {
        // T1 B and T2 D mix individual lounge chairs with beam seating. Keep every simulated
        // seat centre, its pitch and the back-to-back clearance of the original bank.
        if (gateArmchairs(terminals, g) && model(TUB_CHAIR)) {
          for (let k = 0; k < g.count; k += 1) {
            const s = (g.first + k) * 3;
            at(TUB_CHAIR, { x: seats[s], y: seats[s + 1], h, facing: seats[s + 2], sx: 0.78, sz: 0.8 });
          }
          continue;
        }
        for (let k = 0; k + 3 < g.count; k += 4) {
          const a = g.first + k;
          const z = a + 3;
          at(SEAT_ROW, { x: (seats[a * 3] + seats[z * 3]) / 2, y: (seats[a * 3 + 1] + seats[z * 3 + 1]) / 2, h, facing: seats[a * 3 + 2] });
        }
      } else if (g.kind === 'lounge') {
        for (let k = 0; k < g.count; k += 1) {
          const s = g.first + k;
          at(TUB_CHAIR, { x: seats[s * 3], y: seats[s * 3 + 1], h, facing: seats[s * 3 + 2] });
        }
      }
    }

    // Carousels: four modules of belt along each side, facing out, and an island and half circles of belt made here to match.
    const carouselModel = model(CAROUSEL);
    const plate = carouselModel ? extreme(carouselModel, 1) : rgb(0xb9bcc0);
    const base = carouselModel ? extreme(carouselModel, -1) : rgb(0x3a3f45);
    const mappedBelts = new MeshBuilder(), feeds = new MeshBuilder();
    const claimSigns: Record<2 | 3, Carousel[]> = { 2: [], 3: [] };
    for (const c of fittings.carousels) {
      if (level(c.floor) !== lv) continue;
      const h = c.level;
      const inlet = claimFeed(feeds, c, h);
      at(CAROUSEL, inlet);
      if (c.track || c.publicNumber !== undefined) {
        claimSigns[c.publicTerminal ?? 2].push(c);
      }
      if (c.track) {
        mappedClaimBelt(mappedBelts, c.track, h, carouselModel);
        continue;
      }
      const ux = Math.cos(c.heading);
      const uy = Math.sin(c.heading);
      const off = CAROUSEL_WIDTH / 2 - 0.6;
      for (let k = 0; k < 4; k += 1) {
        const along = -CAROUSEL_STRAIGHT / 2 + 2 + k * 4;
        for (const side of [1, -1]) {
          at(CAROUSEL, { x: c.x + ux * along - uy * off * side, y: c.y + uy * along + ux * off * side, h, facing: c.heading + (side > 0 ? Math.PI / 2 : -Math.PI / 2) });
        }
      }
      carouselEnds(own, c, h, plate, base, carouselModel);
    }

    // The baggage service offices' panels and doors.
    if (lv === 'down') baggageServicePanels(own, fittings.baggageServices, serviceLevel);

    // The check-in lines have individual junction posts. Keep the
    // catalogue runs for the other queues on this level.
    const stanchion = model(STANCHIONS);
    if (stanchion) {
      const fitted = checkinQueues(terminals, lv === 'down', stanchion.geometry);
      if (fitted) {
        groups[lv].add(fitted.mesh);
        detail.push(fitted.mesh);
      }
      const length = stanchion.info.size[0];
      for (const rope of fittings.ropes) {
        if (level(rope.floor) !== lv || fitted?.served.has(rope)) continue;
        const h = plan.heightAt(rope.floor, rope.pts[0], rope.pts[1]);
        for (let i = 2; i < rope.pts.length; i += 2) {
          const [x0, y0, x1, y1] = [rope.pts[i - 2], rope.pts[i - 1], rope.pts[i], rope.pts[i + 1]];
          const len = Math.hypot(x1 - x0, y1 - y0);
          if (len < 0.5) continue;
          const n = Math.max(1, Math.round(len / length));
          const heading = Math.atan2(y1 - y0, x1 - x0);
          for (let k = 0; k < n; k += 1) {
            const t = (k + 0.5) / n;
            at(STANCHIONS, { x: x0 + (x1 - x0) * t, y: y0 + (y1 - y0) * t, h, facing: heading - Math.PI / 2, sx: len / n / length });
          }
        }
      }
    }

    if (lv === 'down') {
      displays = claimDisplays(terminals, own);
      if (displays) { groups.down.add(displays.mesh); detail.push(displays.mesh); }
      const signs = connectionSigns(terminals, own);
      if (signs) { groups.down.add(signs); detail.push(signs); }
    } else {
      readers = boardingReaders(terminals, own);
      if (readers) { groups.up.add(readers.mesh); detail.push(readers.mesh); }
    }
    if (feeds.vertexCount) groups[lv].add(solidMesh(feeds, flat, `interior-${lv}-claim-feed-hoods`, false));
    if (mappedBelts.vertexCount) groups[lv].add(solidMesh(mappedBelts, flat, `interior-${lv}-mapped-claim-belts`, false));
    for (const terminal of [2, 3] as const) {
      const faces = claimSignFaces(claimSigns[terminal], terminal);
      if (faces) { groups[lv].add(faces); detail.push(faces); }
    }
    const officeFaces = lv === 'down' ? baggageServiceFaces(fittings.baggageServices, serviceLevel) : null;
    if (officeFaces) { groups[lv].add(officeFaces); detail.push(officeFaces); }
    if (lv === 'down' && model(MODEL_OF.exitdesk!)) {
      declarations = customsSigns(terminals);
      if (declarations) { groups[lv].add(declarations.mesh); detail.push(declarations.mesh); }
    }
    const faces = gateSignFaces(signLocations);
    if (faces) {
      groups[lv].add(faces);
      detail.push(faces);
    }
    for (const [id, list] of placed) {
      const m = model(id);
      if (!m || !list.length) continue;
      // In tiles, so that what is out of view is not drawn: each tile's copies are one mesh, culled whole.
      const tiles = new Map<string, Placed[]>();
      for (const p of list) {
        const key = `${Math.floor(p.x / TILE)},${Math.floor(p.y / TILE)}`;
        const tile = tiles.get(key) ?? [];
        tile.push(p);
        tiles.set(key, tile);
      }
      const surfaces = merchandiseGlass(m, flat);
      const table = id === MODEL_OF.table ? cafeTable(m) : null;
      if (table && lv === 'up') {
        cups = new CafeCups(fittings, table.cup, flat, plan.heightAt);
        groups.up.add(cups.mesh);
        detail.push(cups.mesh);
      }
      for (const [key, tile] of tiles) {
        const mesh = propInstances(m, flat, tile, `interior-${lv}-${id}-${key}`);
        if (id === MODEL_OF.desk) checkin?.fit(mesh, tile.map(p => p.desk!));
        if (table) mesh.geometry = table.furniture;
        if (surfaces) {
          mesh.geometry = surfaces.geometry;
          mesh.material = surfaces.materials;
        }
        // A reclaim belt is a 21 m landmark even in a terminal-wide view. Its straight
        // sections stay with its permanently visible endcaps; the tile still culls offscreen.
        if (lv !== 'down' || id !== CAROUSEL) detail.push(mesh);
        groups[lv].add(mesh);
      }
    }
    groups[lv].add(solidMesh(own, flat, `interior-${lv}-own`, false));
  };

  // ---- what moves: bags and trays ---------------------------------------------------------
  const claimBags = new LuggageBatches(models, 'interior-claim-bags', BAGS_ON_CAROUSEL * Math.max(1, fittings.carousels.length));
  const deskBags = {
    up: new LuggageBatches(models, 'interior-checkin-bags', BAGS_AT_CHECKIN),
    down: new LuggageBatches(models, 'interior-recheck-bags', BAGS_AT_CHECKIN),
  };
  const checkinBelt = new CheckinBelt(models.get(MODEL_OF.desk!)?.geometry);
  const trayBuilder = new MeshBuilder();
  box(trayBuilder, 0, 0, 0, 0.1, 0.3, 0.22, 0, rgb(0x8f959c), rgb(0x9fa5ab));
  box(trayBuilder, 0.05, 0, 0.1, 0.3, 0.17, 0.12, 0, rgb(0x2b2f36), rgb(0x3b4049));
  const lanePlaces = [...terminals.queues.keys()].filter((id) => terminals.plan.places[id].kind === 'checkpoint');
  const trayCount = lanePlaces.reduce((n, id) => n + terminals.queues.get(id)!.servers.length * 6, 0);
  const riding: number[] = [];
  const trays = new THREE.InstancedMesh(trayBuilder.build(), flat, Math.max(1, trayCount));
  trays.name = 'interior-trays';
  trays.count = 0;
  trays.frustumCulled = false;
  trays.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const matrix = new THREE.Matrix4();
  let pickBagCap = 2048;
  let pickBagCount = 0;
  let pickBagId = new Float64Array(pickBagCap);
  let pickBagPos = new Float32Array(pickBagCap * 3);
  const deskCentre = new THREE.Vector3();
  const recordBag = (id: number, m: THREE.Matrix4, centre?: THREE.Vector3): void => {
    const i = pickBagCount;
    if (i >= pickBagCap) {
      const next = pickBagCap * 2;
      const ni = new Float64Array(next);
      ni.set(pickBagId);
      const np = new Float32Array(next * 3);
      np.set(pickBagPos);
      pickBagId = ni;
      pickBagPos = np;
      pickBagCap = next;
    }
    const e = m.elements;
    pickBagId[i] = id;
    const o = i * 3;
    pickBagPos[o] = centre ? centre.x : e[12];
    pickBagPos[o + 1] = centre ? -centre.z : -e[14];
    pickBagPos[o + 2] = centre ? centre.y : e[13] + 0.18;
    pickBagCount = i + 1;
  };

  // ---- each level, when it is first wanted -----------------------------------------------
  const network = terminals.baggageLogistics.network;
  /** A level people walk on, with what moves on it and the belts of the baggage system they see there. */
  const buildLevel = (lv: 'up' | 'down'): void => {
    floorsOf(lv);
    seatingCarpet(lv);
    wallsOf(lv);
    fittingsOf(lv);
    const shade = fixtureShade(terminals, lv);
    if (shade) {
      groups[lv].add(shade);
      detail.push(shade);
    }
    const checkins = network.checkins.filter(c => level(plan.places[c.placeId].floor) === lv);
    groups[lv].add(deskBags[lv].group, buildCheckinCollectors({ checkins }, models, lv === 'up' ? 'departures' : 'arrivals'));
    if (lv === 'up') groups.up.add(trays);
    else groups.down.add(claimBags.group, buildClaimFeeders(network, models), ...galleryEntrances(terminals, material));
    lightTerminal(groups[lv]);
  };
  const ready = new Set<InsideLevel>();
  const build = (which: InsideLevel): void => {
    if (ready.has(which)) return;
    ready.add(which);
    if (which === 'baggage') groups.baggage.add(buildBaggageHalls(network, models, layout));
    else buildLevel(which === 'departures' ? 'up' : 'down');
  };
  for (const which of now) build(which);

  return {
    departures: groups.up,
    arrivals: groups.down,
    baggage: groups.baggage,
    build,
    built: (which) => ready.has(which),
    get cafeCups() { return groups.up.visible ? cups : undefined; },
    arrivalsFloorAt: (x, y) => common().lower.contains(x, y) ? levelAt('down', x, y) : null,
    show(which): void {
      if (which !== 'off') build(which);
      groups.up.visible = which === 'departures';
      groups.down.visible = which === 'arrivals';
      groups.baggage.visible = which === 'baggage';
      if (!groups.up.visible) sections.up?.();
      if (!groups.down.visible) sections.down?.();
    },
    drawnBags(): { count: number; id: Float64Array; pos: Float32Array } {
      return { count: pickBagCount, id: pickBagId, pos: pickBagPos };
    },
    positionOfBag(id: number): { x: number; y: number; h: number } | null {
      for (let i = 0; i < pickBagCount; i += 1) {
        if (pickBagId[i] === id) {
          const o = i * 3;
          return { x: pickBagPos[o], y: pickBagPos[o + 1], h: pickBagPos[o + 2] };
        }
      }
      return null;
    },
    clearDrawnBags(): void {
      pickBagCount = 0;
    },
    update(world: Terminals, time: number, cameraDistance = 0, eye?: THREE.Vector3, focus?: THREE.Vector3): void {
      pickBagCount = 0;
      if (groups.up.visible) sections.up?.(eye, focus);
      if (groups.down.visible) sections.down?.(eye, focus);
      const near = cameraDistance <= DETAIL_DISTANCE;
      for (const mesh of detail) mesh.visible = near;
      if (near && groups.up.visible) counters.up?.update(world, time);
      if (near && groups.down.visible) counters.down?.update(world, time);
      if (near && groups.up.visible) readers?.update(world, time);
      if (near && groups.down.visible) {
        declarations?.update(world);
        displays?.update(world, time);
      }
      // Only a level that is built and shown has bags to move: one shown by hand before it is built has none.
      if (ready.has('arrivals') && groups.down.visible && claimBags.available) {
        claimBags.begin();
        world.fittings.carousels.forEach((belt, index) => {
          for (const item of world.carouselCases(index, time)) {
            const m = beltCaseMatrix(matrix, belt, item.phase, time - item.fedAt, checkedBody(models, item.id), caseLie(item.id));
            claimBags.add(item.id, m);
            recordBag(item.id, m);
          }
        });
        // The bags the baggage service offices hold, standing on their wheels in the pens.
        world.fittings.baggageServices.forEach((service, index) => {
          world.baggageServiceBags(index).forEach((id, spot) => {
            if (id < 0) return;
            const body = checkedBody(models, id);
            const [x, y, facing] = service.pen.slice(spot * 3, spot * 3 + 3);
            const m = placement(matrix, x, y, serviceLevel(service) - body.bottom * PEN_CASE_SCALE, facing, PEN_CASE_SCALE, PEN_CASE_SCALE, PEN_CASE_SCALE);
            claimBags.add(id, m);
            recordBag(id, m);
          });
        });
        claimBags.end();
      }
      const floor = groups.up.visible ? 'up' : 'down';
      const checkinBags = deskBags[floor];
      if (groups[floor].visible && checkinBags.available) {
        checkinBags.begin();
        casesOnDesks(world,time,(id,placeId,slot,age) => {
          const place = world.plan.places[placeId];
          if (level(place.floor) !== floor) return;
          const server = world.queues.get(placeId)?.servers[slot];
          if (!server) return;
          const shape = checkedGeometry(models,id);
          if (!shape) return;
          const h = world.plan.heightAt(place.floor,server.x,server.y);
          const m = checkinBelt.caseMatrix(matrix,shape,age,server.x,server.y,h,place.heading);
          checkinBags.add(id,m);
          recordBag(id,m,shape.boundingBox!.getCenter(deskCentre).applyMatrix4(m));
        });
        checkinBags.end();
      }
      if (!ready.has('departures') || !groups.up.visible) return;
      if (near) cups?.update(world.people, Math.floor(time / CONFIG.dt));
      // The trays on each lane's belt: what those going through it have put on it, from when they
      // come to the belt until they take their things off its far end (`Terminals.beltTrays`).
      world.beltTrays(time, riding);
      let t = 0;
      for (let k = 0; k + 3 < riding.length && t < trays.instanceMatrix.count; k += 4) {
        const belt = world.plan.heightAt(riding[k + 2], riding[k], riding[k + 1]) + 0.8;
        trays.setMatrixAt(t, placement(matrix, riding[k], riding[k + 1], belt, riding[k + 3] - Math.PI / 2));
        t += 1;
      }
      trays.count = t;
      trays.instanceMatrix.needsUpdate = true;
    },
  };
}

/** The lightest (sign 1) or darkest (sign -1) colour a model is painted in. */
function extreme(m: Model, sign: number): RGB {
  const p = m.info.palette;
  let best = 0;
  for (let s = 1; s < p.length / 3; s += 1) if (sign * (p[s * 3] + p[s * 3 + 1] + p[s * 3 + 2]) > sign * (p[best * 3] + p[best * 3 + 1] + p[best * 3 + 2])) best = s;
  return [p[best * 3], p[best * 3 + 1], p[best * 3 + 2]];
}

/** The island between a carousel's two runs and the half circles of belt at its ends. */
function carouselEnds(b: MeshBuilder, c: Carousel, h: number, plate: RGB, base: RGB, module: Model | null): void {
  const ux = Math.cos(c.heading);
  const uy = Math.sin(c.heading);
  const outer = CAROUSEL_WIDTH / 2;
  const inner = outer - 1.2;
  const island = rgb(0x9aa0a6);
  const islandTop = rgb(0xc9ccd0);
  box(b, c.x, c.y, h, h + 0.8, CAROUSEL_STRAIGHT / 2, inner, c.heading, island, islandTop);
  const steps = 10;
  for (const end of [1, -1]) {
    const cx = c.x + (ux * (end * CAROUSEL_STRAIGHT)) / 2;
    const cy = c.y + (uy * (end * CAROUSEL_STRAIGHT)) / 2;
    // The belt round the end, its plates sloping as on the straight runs, which the cases lie on.
    const from = c.heading + (end > 0 ? 0 : Math.PI) - Math.PI / 2;
    if (module) claimBeltArc(b, cx, cy, from, from + Math.PI, outer, inner, h, module);
    for (let i = 0; i < steps; i += 1) {
      // Round the end: from one side, through the way it points, to the other.
      const am = c.heading + (end > 0 ? 0 : Math.PI) - Math.PI / 2 + (Math.PI * (i + 0.5)) / steps;
      const half = Math.PI / steps / 2;
      // The belt's skirt and plates round the end, and the island inside them.
      if (!module) box(b, cx + (Math.cos(am) * (outer + inner)) / 2, cy + (Math.sin(am) * (outer + inner)) / 2, h, h + 0.48, 0.6, outer * Math.sin(half) + 0.05, am, base, plate);
      box(b, cx + (Math.cos(am) * inner) / 2, cy + (Math.sin(am) * inner) / 2, h, h + 0.8, inner / 2, inner * Math.sin(half) + 0.05, am, island, islandTop);
    }
  }
}
