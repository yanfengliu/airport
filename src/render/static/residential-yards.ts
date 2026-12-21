// Realistic front and back yards for surrounding Peninsula neighbourhoods (San Bruno, Millbrae,
// South San Francisco and Burlingame): per-lot mowed lawns and California xeriscape, foundation
// garden beds, concrete driveways and walkways connected to each house's real garage and front
// door, redwood privacy fences, raised decks, patios, umbrellas, pools, garden sheds, GPU-instanced
// trees and shrubs in frustum-culled spatial blocks, and parked family cars in driveways.

import { finishBuild, type Built } from '../../shared/build-steps.ts';
import * as THREE from 'three';
import type { SeatSpot, YardActivitySpot } from '../../shared/city-life.ts';
import { PARKED_MODELS, type ParkedCar } from '../../shared/parking.ts';
import { CAR_PAINT, PLAIN_PAINTS, PLAIN_SHARE } from '../../shared/vehicle-paint.ts';
import { MeshBuilder, mix, rgb, shade, type RGB } from '../builder.ts';
import type { Models } from '../models/library.ts';
import {
  CYPRESS_TINT_FACTORS,
  FoundryPropBatcher,
  HOUSE_FOUNDRY_IDS,
  SHRUB_TINT_FACTORS,
  TREE_TINT_FACTORS,
  buildFoundryBlocks,
  drawProps,
  planBlocks,
  treeMaterialFor,
  type FoundryInstance,
} from './foundry-blocks.ts';
import {
  fencePlankTexture,
  lawnTexture,
  patchyLawnTexture,
  wildLawnTexture,
  yardPatchTexture,
  yardPavingTexture,
} from '../textures.ts';
import type { NightGlow } from './buildings.ts';
import { ORDER, decalMaterial, decalMesh, ofTheGround, solidMesh } from './common.ts';
import { houseFrontAnchors } from './house-geometry.ts';
import type { HouseLot, YardPlan } from './yard-layout.ts';
import {
  addAdirondackChair,
  addBasketballHoop,
  addBbqStation,
  addCornhole,
  addDoghouse,
  addFirePit,
  addFirewoodStack,
  addGroundPatch,
  addHammock,
  addKiddiePool,
  addMessyTarpPile,
  addPergola,
  addPicnicTable,
  addPoolExtras,
  addPoolLounger,
  addSandbox,
  addScatteredKidsToys,
  addSoccerGoal,
  addSwingSet,
  addTrampoline,
  addWheelbarrow,
  addWheelieBins,
  addWornPath,
} from './yard-props.ts';

export type { SeatSpot, YardActivitySpot };

export interface DrivewayClearance {
  /** World centre of the paved driveway or front walkway strip. */
  cx: number;
  cy: number;
  /** Outward front unit vector and right-handed side unit vector. */
  fx: number;
  fy: number;
  sx: number;
  sy: number;
  halfFront: number;
  halfSide: number;
}

export interface ResidentialYards {
  group: THREE.Group;
  /** Fine-detail yard prop & shrub groups hidden when the camera is zoomed far out (> 950 m). */
  detailGroups: THREE.Object3D[];
  /** Emissive backyard fire pits, charcoal BBQs & pergola string lights warmed up at dusk/night. */
  glows: NightGlow[];
  /** Family vehicles parked in residential driveways (rendered by ParkedCars with full LOD). */
  drivewayCars: ParkedCar[];
  /** World positions of placed yard trees, so street trees compose cleanly without crowding. */
  treePositions: [number, number][];
  /** World OBBs of placed in-ground swimming pools (water + coping apron) for cross-lot clearance. */
  poolClearances: DrivewayClearance[];
  /** Driveway curb-entry points and half-widths so boulevard trees never block a residential driveway. */
  driveways: DrivewayClearance[];
  /** Exact residential home, deck, grill, pool, fire pit, trampoline, and garden anchors for live residents. */
  activitySpots: YardActivitySpot[];
  stats: {
    yards: number;
    driveways: number;
    fences: number;
    pools: number;
    kiddiePools: number;
    trampolines: number;
    swings: number;
    firePits: number;
    picnicTables: number;
    toys: number;
    decks: number;
    trees: number;
    shrubs: number;
    cars: number;
  };
}

/** Spatial block size (metres) for frustum-culled instanced tree & shrub batches. */
const TREE_BLOCK = 640;
/** Coarser spatial block size for sparse backyard & driveway Form Foundry props. */
const PROP_BLOCK = 800;
/** Tall backyard structures (> 2 m) that cast shadows; low props skip shadow pass for GPU headroom. */
const YARD_SHADOW_PROPS: ReadonlySet<string> = new Set([
  'wooden-swing-set',
  'garden-pergola-archway',
  'garden-potting-shed',
  'cantilever-patio-parasol',
  'picnic-table-umbrella-set',
  'street-basketball-hoop',
]);
/** Family passenger car indices in PARKED_MODELS (excludes commercial delivery vans). */
const FAMILY_CAR_MODELS = [0, 1, 2, 3, 4, 5, 6] as const;

const FRONT_LAWNS: RGB[] = [
  0x6b954d, // lush irrigated Peninsula emerald
  0x608a47, // deep coastal lawn
  0x779e58, // sunlit suburban green
  0x598242, // rich shade grass
  0x7e9b59, // warm California meadow
  0x869e5f, // sun-warmed coastal turf
  0x688e4c, // classic suburban lawn
].map(rgb);

const PATCHY_LAWNS: RGB[] = [
  0x849854, // warm dry-summer olive green
  0x8e9b5a, // drought-stressed Peninsula grass
  0x7d8f4f, // dusty sun-baked lawn
  0x969d60, // golden-straw coastal turf
  0x758c4d, // worn family yard green
].map(rgb);

const WILD_LAWNS: RGB[] = [
  0x5a7f3e, // thick unmowed clover turf
  0x658746, // shaggy backyard meadow
  0x53763b, // deep shaded grass & weeds
  0x6e8c4b, // overgrown wildflower lawn
].map(rgb);

const DRY_DIRT_PATCHES: RGB[] = [0x9c8b68, 0x8f7d5b, 0xa69870, 0x7d6c52].map(rgb);
const LEAF_LITTER_PATCHES: RGB[] = [0x8b6e4a, 0x7c6042, 0x997c54].map(rgb);
const WILDFLOWER_PATCHES: RGB[] = [0x6e914a, 0x7c9952, 0x8a9d56].map(rgb);

const XERISCAPE_GRAVEL: RGB[] = [
  0xb9ad94, // decomposed granite
  0xc2b69e, // warm river pebble
  0xada28b, // tan coastal gravel
].map(rgb);

const MULCH_COLOURS: RGB[] = [0x594635, 0x644f3c, 0x4f3f31].map(rgb);

const CONCRETE_TONES: RGB[] = [
  0xc9c6be, // bright broom concrete
  0xbfbcb3, // weathered suburban drive
  0xd1cdc4, // clean light slab
  0xb7b4aa, // aged concrete
  0xc2b8a8, // warm aggregate drive
].map(rgb);

const PATIO_TONES: RGB[] = [
  0xc6beb0, // warm sandstone concrete
  0xb8a38c, // terracotta paver
  0xc9c4ba, // travertine slab
  0xbab2a4, // flagstone tan
].map(rgb);

const FENCE_WOODS: RGB[] = [
  0x8f6b4e, // fresh California redwood
  0x7e624c, // weathered cedar
  0x9a7759, // warm honey cedar
  0x847465, // coastal driftwood grey-brown
  0x735b49, // dark stained redwood
].map(rgb);

const DECK_WOODS: RGB[] = [0x8b5a3c, 0x7c5037, 0x976646].map(rgb);

export const UMBRELLA_COLOURS: RGB[] = [
  0x2c4f6e, // coastal navy
  0xb5533c, // terracotta
  0x356244, // forest green
  0xe4decb, // sailcloth cream
  0xc99338, // sunlit ochre
  0x7d3642, // wine burgundy
].map(rgb);

export const BROADLEAF_TINTS = [0x3d6c31, 0x4a7a39, 0x558440, 0x37612d, 0x5e8844, 0x678542];
const CYPRESS_TINTS = [0x2d5133, 0x365c3b, 0x28472e, 0x3b633f];
export const ORNAMENTAL_TINTS = [0x4c7e3b, 0x5b8a44, 0x65934b, 0x457338, 0x5d8746, 0x507d3f, 0x5a3b42, 0x769c4d];
const SHRUB_TINTS = [0x2f5b2a, 0x3b6833, 0x46743b, 0x4f7d41, 0x356131, 0x476f3d];
export const TRUNK_BARK: RGB[] = [0x5d4736, 0x685240, 0x524032, 0x6e5b4a].map(rgb);

function frac(v: number): number {
  return v - Math.floor(v);
}

function pick<T>(list: readonly T[], r: number): T {
  return list[Math.min(list.length - 1, Math.floor(frac(r) * list.length))];
}

/** Add a flat upward-facing ground decal quad in the lot's right-handed (side, front) frame. */
function lotQuad(
  b: MeshBuilder,
  lot: HouseLot,
  s0: number,
  s1: number,
  f0: number,
  f1: number,
  color: RGB,
): void {
  if (s1 <= s0 + 0.05 || f1 <= f0 + 0.05) return;
  const x0 = lot.x + lot.sx * s0 + lot.fx * f0;
  const y0 = lot.y + lot.sy * s0 + lot.fy * f0;
  const x1 = lot.x + lot.sx * s1 + lot.fx * f0;
  const y1 = lot.y + lot.sy * s1 + lot.fy * f0;
  const x2 = lot.x + lot.sx * s1 + lot.fx * f1;
  const y2 = lot.y + lot.sy * s1 + lot.fy * f1;
  const x3 = lot.x + lot.sx * s0 + lot.fx * f1;
  const y3 = lot.y + lot.sy * s0 + lot.fy * f1;
  const v0 = b.vertex(x0, y0, 0, 0, 0, 1, color, s0, f0);
  const v1 = b.vertex(x1, y1, 0, 0, 0, 1, color, s1, f0);
  const v2 = b.vertex(x2, y2, 0, 0, 0, 1, color, s1, f1);
  const v3 = b.vertex(x3, y3, 0, 0, 0, 1, color, s0, f1);
  b.quad(v0, v1, v2, v3);
}

/** Add a flat trapezoid ground decal in the lot's (side, front) frame (seamless driveway curb flares). */
function lotTrapezoid(
  b: MeshBuilder,
  lot: HouseLot,
  s0a: number,
  s1a: number,
  f0: number,
  s0b: number,
  s1b: number,
  f1: number,
  color: RGB,
): void {
  if (f1 <= f0 + 0.05 || s1a <= s0a + 0.05 || s1b <= s0b + 0.05) return;
  const x0 = lot.x + lot.sx * s0a + lot.fx * f0;
  const y0 = lot.y + lot.sy * s0a + lot.fy * f0;
  const x1 = lot.x + lot.sx * s1a + lot.fx * f0;
  const y1 = lot.y + lot.sy * s1a + lot.fy * f0;
  const x2 = lot.x + lot.sx * s1b + lot.fx * f1;
  const y2 = lot.y + lot.sy * s1b + lot.fy * f1;
  const x3 = lot.x + lot.sx * s0b + lot.fx * f1;
  const y3 = lot.y + lot.sy * s0b + lot.fy * f1;
  const v0 = b.vertex(x0, y0, 0, 0, 0, 1, color, s0a, f0);
  const v1 = b.vertex(x1, y1, 0, 0, 0, 1, color, s1a, f0);
  const v2 = b.vertex(x2, y2, 0, 0, 0, 1, color, s1b, f1);
  const v3 = b.vertex(x3, y3, 0, 0, 0, 1, color, s0b, f1);
  b.quad(v0, v1, v2, v3);
}

/** Add a solid box in the lot's right-handed (side, front) frame (4 walls + top face, no wasted bottom). */
function lotBox(
  b: MeshBuilder,
  lot: HouseLot,
  s0: number,
  s1: number,
  f0: number,
  f1: number,
  h0: number,
  h1: number,
  sideColor: RGB,
  topColor = sideColor,
): void {
  if (s1 <= s0 + 0.02 || f1 <= f0 + 0.02 || h1 <= h0 + 0.01) return;
  const at = (s: number, f: number): [number, number] => [
    lot.x + lot.sx * s + lot.fx * f,
    lot.y + lot.sy * s + lot.fy * f,
  ];
  const p0 = at(s0, f0);
  const p1 = at(s1, f0);
  const p2 = at(s1, f1);
  const p3 = at(s0, f1);
  const pts = [p0, p1, p2, p3];
  const norms: [number, number][] = [
    [-lot.fx, -lot.fy],
    [lot.sx, lot.sy],
    [lot.fx, lot.fy],
    [-lot.sx, -lot.sy],
  ];
  for (let i = 0; i < 4; i += 1) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[(i + 1) % 4];
    const [nx, ny] = norms[i];
    const a = b.vertex(ax, ay, h0, nx, ny, 0, sideColor);
    const bb = b.vertex(bx, by, h0, nx, ny, 0, sideColor);
    const cc = b.vertex(bx, by, h1, nx, ny, 0, sideColor);
    const d = b.vertex(ax, ay, h1, nx, ny, 0, sideColor);
    b.quad(a, bb, cc, d);
  }
  const t0 = b.vertex(p0[0], p0[1], h1, 0, 0, 1, topColor);
  const t1 = b.vertex(p1[0], p1[1], h1, 0, 0, 1, topColor);
  const t2 = b.vertex(p2[0], p2[1], h1, 0, 0, 1, topColor);
  const t3 = b.vertex(p3[0], p3[1], h1, 0, 0, 1, topColor);
  b.quad(t0, t1, t2, t3);
}

/** Add one textured 3D fence panel run from (x0, y0) to (x1, y1), thickness 0.10 m, height `h` (6 tris). */
function addFenceSegment(
  b: MeshBuilder,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  h: number,
  color: RGB,
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  if (len < 0.35) return;
  const tx = dx / len;
  const ty = dy / len;
  const nx = -ty;
  const ny = tx;
  const halfT = 0.05;
  const ax = x0 + nx * halfT;
  const ay = y0 + ny * halfT;
  const bx = x1 + nx * halfT;
  const by = y1 + ny * halfT;
  const cx = x1 - nx * halfT;
  const cy = y1 - ny * halfT;
  const ex = x0 - nx * halfT;
  const ey = y0 - ny * halfT;
  const sideTone = color;
  const capTone = shade(color, 1.08);
  // +n face (outward normal +n).
  const f0 = b.vertex(bx, by, 0, nx, ny, 0, sideTone, 0, 0);
  const f1 = b.vertex(ax, ay, 0, nx, ny, 0, sideTone, len, 0);
  const f2 = b.vertex(ax, ay, h, nx, ny, 0, sideTone, len, h);
  const f3 = b.vertex(bx, by, h, nx, ny, 0, sideTone, 0, h);
  b.quad(f0, f1, f2, f3);
  // -n face (outward normal -n).
  const r0 = b.vertex(ex, ey, 0, -nx, -ny, 0, sideTone, 0, 0);
  const r1 = b.vertex(cx, cy, 0, -nx, -ny, 0, sideTone, len, 0);
  const r2 = b.vertex(cx, cy, h, -nx, -ny, 0, sideTone, len, h);
  const r3 = b.vertex(ex, ey, h, -nx, -ny, 0, sideTone, 0, h);
  b.quad(r0, r1, r2, r3);
  // Top cap rail (+Z).
  const t0 = b.vertex(ex, ey, h, 0, 0, 1, capTone, 0, 0);
  const t1 = b.vertex(cx, cy, h, 0, 0, 1, capTone, len, 0);
  const t2 = b.vertex(bx, by, h, 0, 0, 1, capTone, len, 0.1);
  const t3 = b.vertex(ax, ay, h, 0, 0, 1, capTone, 0, 0.1);
  b.quad(t0, t1, t2, t3);
  // Crisp corner wood posts protruding slightly above the top rail (end posts only to stay ultra-lean).
  const postR = 0.068;
  const postH = h + 0.08;
  const postCol = shade(color, 0.86);
  for (const [px, py] of [[x0, y0], [x1, y1]] as const) {
    const p0 = [px - tx * postR - nx * postR, py - ty * postR - ny * postR];
    const p1 = [px + tx * postR - nx * postR, py + ty * postR - ny * postR];
    const p2 = [px + tx * postR + nx * postR, py + ty * postR + ny * postR];
    const p3 = [px - tx * postR + nx * postR, py - ty * postR + ny * postR];
    const pts = [p0, p1, p2, p3];
    const nms: [number, number][] = [[-nx, -ny], [tx, ty], [nx, ny], [-tx, -ty]];
    for (let s = 0; s < 4; s += 1) {
      const a = pts[s];
      const bb = pts[(s + 1) % 4];
      const v0 = b.vertex(a[0], a[1], 0, nms[s][0], nms[s][1], 0, postCol, 0, 0);
      const v1 = b.vertex(bb[0], bb[1], 0, nms[s][0], nms[s][1], 0, postCol, 0.14, 0);
      const v2 = b.vertex(bb[0], bb[1], postH, nms[s][0], nms[s][1], 0, postCol, 0.14, postH);
      const v3 = b.vertex(a[0], a[1], postH, nms[s][0], nms[s][1], 0, postCol, 0, postH);
      b.quad(v0, v1, v2, v3);
    }
    const tp0 = b.vertex(p0[0], p0[1], postH, 0, 0, 1, capTone, 0, 0);
    const tp1 = b.vertex(p1[0], p1[1], postH, 0, 0, 1, capTone, 0.14, 0);
    const tp2 = b.vertex(p2[0], p2[1], postH, 0, 0, 1, capTone, 0.14, 0.14);
    const tp3 = b.vertex(p3[0], p3[1], postH, 0, 0, 1, capTone, 0, 0.14);
    b.quad(tp0, tp1, tp2, tp3);
  }
}

/** Add a slim 5-sided tapered wooden tree trunk at world (x, y) (10 tris, zero bottom/top waste). */
export function addTrunk(b: MeshBuilder, x: number, y: number, rBot: number, rTop: number, height: number, color: RGB): void {
  const sides = 5;
  for (let i = 0; i < sides; i += 1) {
    const a0 = (i / sides) * Math.PI * 2;
    const a1 = ((i + 1) / sides) * Math.PI * 2;
    const am = (a0 + a1) * 0.5;
    const nx = Math.cos(am);
    const ny = Math.sin(am);
    const p0 = b.vertex(x + Math.cos(a0) * rBot, y + Math.sin(a0) * rBot, 0, nx, ny, 0, shade(color, 0.85));
    const p1 = b.vertex(x + Math.cos(a1) * rBot, y + Math.sin(a1) * rBot, 0, nx, ny, 0, shade(color, 0.85));
    const p2 = b.vertex(x + Math.cos(a1) * rTop, y + Math.sin(a1) * rTop, height, nx, ny, 0, color);
    const p3 = b.vertex(x + Math.cos(a0) * rTop, y + Math.sin(a0) * rTop, height, nx, ny, 0, color);
    b.quad(p0, p1, p2, p3);
  }
}

/** Add a crisp patio / sidewalk-cafe chair at (x, y) on floor `baseH`, facing `facing` radians. */
export function addPatioChair(
  b: MeshBuilder,
  x: number,
  y: number,
  baseH: number,
  facing: number,
  frameCol: RGB = rgb(0x4b4844),
  seatCol: RGB = rgb(0x8c684a),
): void {
  const fx = Math.cos(facing);
  const fy = Math.sin(facing);
  const sx = -fy;
  const sy = fx;
  const addQuadBox = (f0: number, f1: number, s0: number, s1: number, h0: number, h1: number, col: RGB): void => {
    const p0: [number, number] = [x + fx * f0 + sx * s0, y + fy * f0 + sy * s0];
    const p1: [number, number] = [x + fx * f1 + sx * s0, y + fy * f1 + sy * s0];
    const p2: [number, number] = [x + fx * f1 + sx * s1, y + fy * f1 + sy * s1];
    const p3: [number, number] = [x + fx * f0 + sx * s1, y + fy * f0 + sy * s1];
    const pts = [p0, p1, p2, p3];
    const nms: [number, number][] = [[-sx, -sy], [fx, fy], [sx, sy], [-fx, -fy]];
    for (let i = 0; i < 4; i += 1) {
      const a = pts[i];
      const bb = pts[(i + 1) % 4];
      const v0 = b.vertex(a[0], a[1], h0, nms[i][0], nms[i][1], 0, shade(col, 0.9));
      const v1 = b.vertex(bb[0], bb[1], h0, nms[i][0], nms[i][1], 0, shade(col, 0.9));
      const v2 = b.vertex(bb[0], bb[1], h1, nms[i][0], nms[i][1], 0, col);
      const v3 = b.vertex(a[0], a[1], h1, nms[i][0], nms[i][1], 0, col);
      b.quad(v0, v1, v2, v3);
    }
    const t0 = b.vertex(p0[0], p0[1], h1, 0, 0, 1, col);
    const t1 = b.vertex(p1[0], p1[1], h1, 0, 0, 1, col);
    const t2 = b.vertex(p2[0], p2[1], h1, 0, 0, 1, col);
    const t3 = b.vertex(p3[0], p3[1], h1, 0, 0, 1, col);
    b.quad(t0, t1, t2, t3);
  };
  // Compact base + seat slab (0..0.44 m) and backrest (-0.23..-0.15 m, 0.44..0.84 m).
  addQuadBox(-0.2, 0.2, -0.2, 0.2, baseH, baseH + 0.43, frameCol);
  addQuadBox(-0.22, 0.22, -0.22, 0.22, baseH + 0.41, baseH + 0.46, seatCol);
  addQuadBox(-0.24, -0.17, -0.22, 0.22, baseH + 0.46, baseH + 0.85, seatCol);
}

/** Add a backyard patio table + crisp 6-sided pitched market umbrella (~16 tris). */
export function addPatioUmbrella(b: MeshBuilder, x: number, y: number, baseH: number, canopyColor: RGB): void {
  // Round tabletop at baseH + 0.74 (hexagonal slab).
  const tableH = baseH + 0.74;
  const tableR = 0.56;
  const tableCol = rgb(0xdad6cd);
  const poleCol = rgb(0x4a4d52);
  // Slim central pole (3-sided prism, 6 tris).
  const poleR = 0.04;
  for (let i = 0; i < 3; i += 1) {
    const a0 = (i / 3) * Math.PI * 2;
    const a1 = ((i + 1) / 3) * Math.PI * 2;
    const am = (a0 + a1) * 0.5;
    const v0 = b.vertex(x + Math.cos(a0) * poleR, y + Math.sin(a0) * poleR, baseH, Math.cos(am), Math.sin(am), 0, poleCol);
    const v1 = b.vertex(x + Math.cos(a1) * poleR, y + Math.sin(a1) * poleR, baseH, Math.cos(am), Math.sin(am), 0, poleCol);
    const v2 = b.vertex(x + Math.cos(a1) * poleR, y + Math.sin(a1) * poleR, baseH + 2.15, Math.cos(am), Math.sin(am), 0, poleCol);
    const v3 = b.vertex(x + Math.cos(a0) * poleR, y + Math.sin(a0) * poleR, baseH + 2.15, Math.cos(am), Math.sin(am), 0, poleCol);
    b.quad(v0, v1, v2, v3);
  }
  const tc = b.vertex(x, y, tableH, 0, 0, 1, tableCol);
  const sides = 6;
  for (let i = 0; i < sides; i += 1) {
    const a0 = (i / sides) * Math.PI * 2;
    const a1 = ((i + 1) / sides) * Math.PI * 2;
    const p0 = b.vertex(x + Math.cos(a0) * tableR, y + Math.sin(a0) * tableR, tableH, 0, 0, 1, tableCol);
    const p1 = b.vertex(x + Math.cos(a1) * tableR, y + Math.sin(a1) * tableR, tableH, 0, 0, 1, tableCol);
    b.tri(tc, p0, p1);
  }
  // Pitched hexagonal market umbrella canopy (top + shaded underside = 12 tris).
  const rimH = baseH + 1.98;
  const peakH = baseH + 2.38;
  const r = 1.28;
  for (let i = 0; i < sides; i += 1) {
    const a0 = (i / sides) * Math.PI * 2;
    const a1 = ((i + 1) / sides) * Math.PI * 2;
    const am = (a0 + a1) * 0.5;
    const x0 = x + Math.cos(a0) * r;
    const y0 = y + Math.sin(a0) * r;
    const x1 = x + Math.cos(a1) * r;
    const y1 = y + Math.sin(a1) * r;
    const nLen = Math.hypot(0.32, 0.95);
    const nx = (Math.cos(am) * 0.32) / nLen;
    const ny = (Math.sin(am) * 0.32) / nLen;
    const nz = 0.95 / nLen;
    const col = i % 2 === 0 ? canopyColor : shade(canopyColor, 0.92);
    const v0 = b.vertex(x0, y0, rimH, nx, ny, nz, col);
    const v1 = b.vertex(x1, y1, rimH, nx, ny, nz, col);
    const vp = b.vertex(x, y, peakH, nx, ny, nz, shade(col, 1.06));
    b.tri(v0, v1, vp);
    // Shaded underside so low angles see the canopy too.
    const u0 = b.vertex(x1, y1, rimH, 0, 0, -1, shade(col, 0.65));
    const u1 = b.vertex(x0, y0, rimH, 0, 0, -1, shade(col, 0.65));
    const up = b.vertex(x, y, peakH - 0.04, 0, 0, -1, shade(col, 0.55));
    b.tri(u0, u1, up);
  }
}

/**
 * Add a smooth-normal organic foliage cluster (displaced UV ellipsoid with baked sunlit crown AO).
 * Using smooth normals + multi-cluster silhouettes gives natural leafy canopies without sharp crystal facets.
 */
function addOrganicCluster(
  b: MeshBuilder,
  cx: number,
  cy: number,
  cz: number,
  rx: number,
  ry: number,
  rz: number,
  segU: number,
  segV: number,
  seed: number,
  lobeTone = 1,
): void {
  const ringIdx: number[][] = [];
  for (let v = 0; v <= segV; v += 1) {
    const phi = -Math.PI * 0.5 + (v / segV) * Math.PI;
    const cp = Math.cos(phi);
    const sp = Math.sin(phi);
    const row: number[] = [];
    for (let u = 0; u < segU; u += 1) {
      const th = (u / segU) * Math.PI * 2;
      const nx = cp * Math.cos(th);
      const ny = cp * Math.sin(th);
      const nz = sp;
      // Gentle multi-harmonic organic leaf bumpiness (zero crease at poles).
      const bump =
        1 +
        0.1 * Math.sin(th * 3 + seed) * cp +
        0.07 * Math.cos(th * 2 - phi * 2 + seed * 1.7) * cp;
      const px = cx + nx * rx * bump;
      const py = cy + ny * ry * bump;
      const pz = Math.max(0.02, cz + nz * rz * bump);
      // Baked canopy ambient occlusion: bright sunlit crown top, rich shaded foliage underside.
      const ao = (0.58 + 0.46 * ((nz + 1) * 0.5) + 0.08 * Math.max(0, nx * 0.45 + ny * 0.45)) * lobeTone;
      const col: RGB = [Math.min(1.14, ao), Math.min(1.14, ao), Math.min(1.1, ao * 0.95)];
      row.push(b.vertex(px, py, pz, nx, ny, nz, col));
    }
    ringIdx.push(row);
  }
  for (let v = 0; v < segV; v += 1) {
    for (let u = 0; u < segU; u += 1) {
      const un = (u + 1) % segU;
      const a = ringIdx[v][u];
      const bb = ringIdx[v][un];
      const c = ringIdx[v + 1][un];
      const d = ringIdx[v + 1][u];
      if (v === 0) b.tri(a, c, d);
      else if (v === segV - 1) b.tri(a, bb, c);
      else b.quad(a, bb, c, d);
    }
  }
}

/** Build the 4 smooth organic multi-cluster botanical foliage prototypes once. */
export function buildFoliagePrototypes(): {
  broadleaf: THREE.BufferGeometry;
  cypress: THREE.BufferGeometry;
  ornamental: THREE.BufferGeometry;
  shrub: THREE.BufferGeometry;
} {
  // 1. Broadleaf California live oak / sycamore (4 overlapping organic canopy boughs, smooth normals).
  const bl = new MeshBuilder();
  addOrganicCluster(bl, 0, 0, 4.3, 2.2, 2.1, 1.65, 7, 4, 1.3, 1.02);
  addOrganicCluster(bl, 1.25, 0.55, 3.65, 1.55, 1.45, 1.25, 6, 3, 4.1, 0.94);
  addOrganicCluster(bl, -1.1, -0.5, 3.85, 1.6, 1.5, 1.3, 6, 3, 7.2, 0.96);
  addOrganicCluster(bl, -0.2, 1.15, 3.55, 1.35, 1.35, 1.15, 6, 3, 9.8, 0.91);

  // 2. Mediterranean / Italian cypress (sculpted slender layered flame spire).
  const cy = new MeshBuilder();
  addOrganicCluster(cy, 0, 0, 2.4, 0.88, 0.88, 1.75, 7, 4, 2.4, 0.94);
  addOrganicCluster(cy, 0.04, -0.04, 4.2, 0.68, 0.68, 1.65, 7, 4, 5.7, 1.0);
  addOrganicCluster(cy, -0.03, 0.03, 5.65, 0.42, 0.42, 1.1, 6, 3, 8.3, 1.05);

  // 3. Street & front-lawn ornamental tree (3 airy rounded clusters).
  const or = new MeshBuilder();
  addOrganicCluster(or, 0, 0, 3.35, 1.58, 1.52, 1.28, 7, 4, 3.1, 1.02);
  addOrganicCluster(or, 0.78, -0.35, 2.95, 1.12, 1.08, 0.95, 6, 3, 6.4, 0.95);
  addOrganicCluster(or, -0.68, 0.42, 3.05, 1.08, 1.05, 0.92, 6, 3, 10.2, 0.97);

  // 4. Ground-hugging multi-mound foundation shrub cluster (hugs the mulch bed cleanly).
  const sh = new MeshBuilder();
  addOrganicCluster(sh, 0, 0, 0.28, 0.68, 0.62, 0.46, 6, 3, 2.2, 1.0);
  addOrganicCluster(sh, 0.42, 0.16, 0.22, 0.48, 0.45, 0.36, 5, 3, 5.9, 0.92);
  addOrganicCluster(sh, -0.38, -0.14, 0.2, 0.44, 0.42, 0.34, 5, 3, 8.7, 0.96);

  return {
    broadleaf: bl.build(),
    cypress: cy.build(),
    ornamental: or.build(),
    shrub: sh.build(),
  };
}

export interface FoliageInstance {
  x: number;
  y: number;
  yaw: number;
  sXZ: number;
  sY: number;
  tint: number;
}

/** Pack foliage instances into frustum-culled 320 m x 320 m InstancedMesh spatial blocks. */
export function buildInstancedBlocks(
  name: string,
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  instances: readonly FoliageInstance[],
  castShadow: boolean,
): THREE.Group {
  const group = new THREE.Group();
  group.name = name;
  const byBlock = new Map<string, FoliageInstance[]>();
  for (const inst of instances) {
    const key = `${Math.floor(inst.x / TREE_BLOCK)},${Math.floor(inst.y / TREE_BLOCK)}`;
    let list = byBlock.get(key);
    if (!list) {
      list = [];
      byBlock.set(key, list);
    }
    list.push(inst);
  }
  const mat4 = new THREE.Matrix4();
  const color = new THREE.Color();
  for (const [key, list] of byBlock) {
    const mesh = new THREE.InstancedMesh(geometry, material, list.length);
    mesh.name = `${name}-${key}`;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    for (let i = 0; i < list.length; i += 1) {
      const it = list[i];
      const c = Math.cos(it.yaw) * it.sXZ;
      const s = Math.sin(it.yaw) * it.sXZ;
      mesh.setMatrixAt(i, mat4.set(c, 0, s, it.x, 0, it.sY, 0, 0, -s, 0, c, -it.y, 0, 0, 0, 1));
      mesh.setColorAt(i, color.setHex(it.tint));
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  return group;
}

/** Fast spatial spacing tracker so trees across adjacent lots never jam together. */
export class SpacingGrid {
  private readonly cell: number;
  private readonly cells = new Map<number, number[]>();

  constructor(cell: number) {
    this.cell = cell;
  }

  canPlace(x: number, y: number, minDist: number): boolean {
    const cx = Math.floor(x / this.cell);
    const cy = Math.floor(y / this.cell);
    const r2 = minDist * minDist;
    for (let gx = cx - 1; gx <= cx + 1; gx += 1) {
      const base = (gx + 32768) * 65536;
      for (let gy = cy - 1; gy <= cy + 1; gy += 1) {
        const list = this.cells.get(base + (gy + 32768));
        if (!list) continue;
        for (let i = 0; i < list.length; i += 2) {
          const dx = list[i] - x;
          const dy = list[i + 1] - y;
          if (dx * dx + dy * dy < r2) return false;
        }
      }
    }
    return true;
  }

  add(x: number, y: number): void {
    const k = (Math.floor(x / this.cell) + 32768) * 65536 + (Math.floor(y / this.cell) + 32768);
    let list = this.cells.get(k);
    if (!list) {
      list = [];
      this.cells.set(k, list);
    }
    list.push(x, y);
  }
}

/** Deduplicate shared property-line fences so neighbouring yards share one clean fence instead of a double-fence alley. */
class FenceDeduper {
  private readonly cell = 12;
  private readonly cells = new Map<number, number[]>();

  /** Return true if a nearly parallel fence already exists within `tol` metres of this segment's span. */
  hasParallelNear(x0: number, y0: number, x1: number, y1: number, tol = 1.1): boolean {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    if (len < 0.3) return true;
    const tx = dx / len;
    const ty = dy / len;
    const mx = (x0 + x1) * 0.5;
    const my = (y0 + y1) * 0.5;
    const cx = Math.floor(mx / this.cell);
    const cy = Math.floor(my / this.cell);
    const tol2 = tol * tol;
    for (let gx = cx - 1; gx <= cx + 1; gx += 1) {
      const base = (gx + 32768) * 65536;
      for (let gy = cy - 1; gy <= cy + 1; gy += 1) {
        const list = this.cells.get(base + (gy + 32768));
        if (!list) continue;
        for (let i = 0; i < list.length; i += 6) {
          if (Math.abs(tx * list[i + 4] + ty * list[i + 5]) < 0.88) continue;
          const sx0 = list[i];
          const sy0 = list[i + 1];
          const sdx = list[i + 2] - sx0;
          const sdy = list[i + 3] - sy0;
          const l2 = sdx * sdx + sdy * sdy || 1;
          const dot = (mx - sx0) * sdx + (my - sy0) * sdy;
          const t = dot <= 0 ? 0 : dot >= l2 ? 1 : dot / l2;
          const ex = mx - (sx0 + sdx * t);
          const ey = my - (sy0 + sdy * t);
          if (ex * ex + ey * ey < tol2) return true;
        }
      }
    }
    return false;
  }

  add(x0: number, y0: number, x1: number, y1: number): void {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    if (len < 0.3) return;
    const mx = (x0 + x1) * 0.5;
    const my = (y0 + y1) * 0.5;
    const k = (Math.floor(mx / this.cell) + 32768) * 65536 + (Math.floor(my / this.cell) + 32768);
    let list = this.cells.get(k);
    if (!list) {
      list = [];
      this.cells.set(k, list);
    }
    list.push(x0, y0, x1, y1, dx / len, dy / len);
  }
}

/**
 * Build all residential yards, lawns, driveways, walkways, privacy fences, patios, decks, pools,
 * garden sheds, hedges, trees, shrubs, and residential driveway parked cars from `plan`.
 * When `models` includes Form Foundry yard props & trees, renders GPU-instanced Form Foundry meshes.
 */
export function buildResidentialYards(plan: YardPlan, models?: Models): ResidentialYards {
  return finishBuild(prepareYards(plan, models));
}

export function* prepareYards(plan: YardPlan, models?: Models): Generator<void, ResidentialYards> {
  return drawYards(yield* yardMeshes(plan, models), models);
}

export function* yardMeshes(plan: YardPlan, models?: Models) {
  const lawns = new MeshBuilder(32768);
  const patchyLawns = new MeshBuilder(16384);
  const wildLawns = new MeshBuilder(8192);
  const groundDetails = new MeshBuilder(32768);
  const paving = new MeshBuilder(65536);
  const pools = new MeshBuilder(8192);
  const fences = new MeshBuilder(131072);
  const details = new MeshBuilder(16384);
  const yardGlow = new MeshBuilder(4096);
  const trunks = new MeshBuilder(4096);

  const foundry = new FoundryPropBatcher(models);
  const useFoundryHouses = Boolean(models && HOUSE_FOUNDRY_IDS.every((id) => models.has(id)));
  const useFoundryTrees = Boolean(
    models?.has('california-coast-live-oak') &&
      models?.has('peninsula-broadleaf-tree') &&
      models?.has('italian-cypress-tree') &&
      models?.has('ornamental-flowering-tree') &&
      models?.has('california-garden-shrub'),
  );
  const oakTrees: FoundryInstance[] = [];
  const sycamoreTrees: FoundryInstance[] = [];
  const cypressFoundry: FoundryInstance[] = [];
  const ornamentalFoundry: FoundryInstance[] = [];
  const shrubFoundry: FoundryInstance[] = [];

  const broadleaf: FoliageInstance[] = [];
  const cypress: FoliageInstance[] = [];
  const ornamental: FoliageInstance[] = [];
  const shrubs: FoliageInstance[] = [];
  const drivewayCars: ParkedCar[] = [];
  const treePositions: [number, number][] = [];
  const poolClearances: DrivewayClearance[] = [];
  const driveways: DrivewayClearance[] = [];
  const activitySpots: YardActivitySpot[] = [];

  const treeGrid = new SpacingGrid(8);
  const shrubGrid = new SpacingGrid(3);
  const fenceDeduper = new FenceDeduper();

  // Global spatial lookup for all placed swimming pools so no neighbouring lot's tree, shrub,
  // fence, prop, or dirt patch can ever encroach onto another lot's pool or coping deck.
  const POOL_CELL = 24;
  const poolCells = new Map<string, DrivewayClearance[]>();
  const registerPoolClearance = (d: DrivewayClearance): void => {
    poolClearances.push(d);
    const rad = Math.hypot(d.halfFront, d.halfSide) + 2.0;
    const c0x = Math.floor((d.cx - rad) / POOL_CELL);
    const c1x = Math.floor((d.cx + rad) / POOL_CELL);
    const c0y = Math.floor((d.cy - rad) / POOL_CELL);
    const c1y = Math.floor((d.cy + rad) / POOL_CELL);
    for (let gx = c0x; gx <= c1x; gx += 1) {
      for (let gy = c0y; gy <= c1y; gy += 1) {
        const k = `${gx},${gy}`;
        let list = poolCells.get(k);
        if (!list) {
          list = [];
          poolCells.set(k, list);
        }
        list.push(d);
      }
    }
  };
  const hitsAnyPool = (px: number, py: number, pad: number): boolean => {
    const gx0 = Math.floor((px - pad) / POOL_CELL);
    const gx1 = Math.floor((px + pad) / POOL_CELL);
    const gy0 = Math.floor((py - pad) / POOL_CELL);
    const gy1 = Math.floor((py + pad) / POOL_CELL);
    for (let gx = gx0; gx <= gx1; gx += 1) {
      for (let gy = gy0; gy <= gy1; gy += 1) {
        const list = poolCells.get(`${gx},${gy}`);
        if (!list) continue;
        for (const d of list) {
          const dx = px - d.cx;
          const dy = py - d.cy;
          if (
            Math.abs(dx * d.fx + dy * d.fy) <= d.halfFront + pad &&
            Math.abs(dx * d.sx + dy * d.sy) <= d.halfSide + pad
          ) {
            return true;
          }
        }
      }
    }
    return false;
  };

  const stats = {
    yards: 0,
    driveways: 0,
    fences: 0,
    pools: 0,
    kiddiePools: 0,
    trampolines: 0,
    swings: 0,
    firePits: 0,
    picnicTables: 0,
    toys: 0,
    decks: 0,
    trees: 0,
    shrubs: 0,
    cars: 0,
  };

  let batch = 0;
  for (const lot of plan.lots) {
    if (++batch % 500 === 0) yield;
    if (lot.frontFace === 'none') continue;
    if (lot.frontReach < 0.3 && lot.backReach < 0.3 && lot.leftReach < 0.3 && lot.rightReach < 0.3) continue;
    stats.yards += 1;

    const h = lot.hash;
    const anchors = houseFrontAnchors(lot.hl, lot.hw, lot.height, h, lot.frontFace, useFoundryHouses);
    const at = (s: number, f: number): [number, number] => [
      lot.x + lot.sx * s + lot.fx * f,
      lot.y + lot.sy * s + lot.fy * f,
    ];

    const sMin = -(lot.sideHalf + lot.leftReach);
    const sMax = lot.sideHalf + lot.rightReach;
    const fBack = -(lot.frontHalf + lot.backReach);
    const spot: YardActivitySpot = {
      lotId: lot.id,
      x: lot.x,
      y: lot.y,
      streetName: lot.streetName,
      patioSeats: [],
      poolSpots: [],
      firePitSeats: [],
      picnicSeats: [],
      lawnChairs: [],
      playSpots: [],
      gameSpots: [],
    };
    const placedFeatures: { s: number; f: number; r: number }[] = [];
    const lotFrontAng = Math.atan2(lot.fy, lot.fx);
    const lotBackAng = Math.atan2(-lot.fy, -lot.fx);
    const lotSideAng = Math.atan2(lot.sy, lot.sx);
    if (anchors.doorSide !== null) {
      const [dx, dy] = at(anchors.doorSide, lot.frontHalf + 0.42);
      spot.door = { x: dx, y: dy, fx: lot.fx, fy: lot.fy };
    }
    // Tuck street-facing front lawn cleanly under the sidewalk edge (ORDER.roadCasing draws over it)
    // only when frontReach actually reached the street (never overshoot a front obstacle).
    const reachedStreet = lot.hasStreet && lot.frontReach >= lot.streetGap - 0.9;
    const fFrontLawn = reachedStreet
      ? lot.frontHalf + lot.streetGap + 0.45
      : lot.frontHalf + lot.frontReach;

    // ---- 1. Varied per-lot lawns: tidy mowed (~36%), sun-baked patchy (~38%), or shaggy wild (~26%) ----
    const isXeriscape = lot.hasStreet && frac(h * 11.7) < 0.14;
    const frontStyle = frac(h * 14.3);
    const backStyle = frac(h * 16.7);
    const frontLawnMesh = isXeriscape || frontStyle < 0.36 ? lawns : frontStyle < 0.74 ? patchyLawns : wildLawns;
    const backLawnMesh = backStyle < 0.32 ? lawns : backStyle < 0.72 ? patchyLawns : wildLawns;
    const frontLawnColor = isXeriscape
      ? pick(XERISCAPE_GRAVEL, h * 31.3)
      : frontStyle < 0.36
        ? pick(FRONT_LAWNS, h * 19.7)
        : frontStyle < 0.74
          ? pick(PATCHY_LAWNS, h * 21.3)
          : pick(WILD_LAWNS, h * 22.9);
    const backLawnColor =
      backStyle < 0.32
        ? pick(FRONT_LAWNS, h * 23.1)
        : backStyle < 0.72
          ? pick(PATCHY_LAWNS, h * 24.7)
          : pick(WILD_LAWNS, h * 26.3);
    const mulch = pick(MULCH_COLOURS, h * 13.3);

    // Front + side yard turf and back yard turf.
    if (fFrontLawn > 0.05) lotQuad(frontLawnMesh, lot, sMin, sMax, 0, fFrontLawn, frontLawnColor);
    if (fBack < -0.05) lotQuad(backLawnMesh, lot, sMin, sMax, fBack, 0, backLawnColor);

    // Foundation mulch bed hugging front wall (left/right segments avoiding garage & front door).
    const bedDepth = Math.min(0.85, lot.frontReach * 0.35);
    if (bedDepth >= 0.35) {
      lotQuad(lawns, lot, -lot.sideHalf, lot.sideHalf, lot.frontHalf, lot.frontHalf + bedDepth, mulch);
    }

    // ---- 2. Concrete driveways, front walkways & parked driveway cars -----------------------
    const concrete = pick(CONCRETE_TONES, h * 29.3);
    let driveS0 = 0;
    let driveS1 = 0;
    let hasDriveway = false;

    if (lot.hasStreet && lot.frontReach >= 1.9) {
      const fCurb = reachedStreet ? lot.frontHalf + lot.streetGap + 0.45 : lot.frontHalf + lot.frontReach;
      if (anchors.garageSide !== null) {
        const halfW = Math.min(anchors.garageHalf + 0.32, 2.55);
        driveS0 = Math.max(sMin + 0.12, anchors.garageSide - halfW);
        driveS1 = Math.min(sMax - 0.12, anchors.garageSide + halfW);
        if (driveS1 - driveS0 >= 2.15) {
          hasDriveway = true;
          stats.driveways += 1;
          const fStart = lot.frontHalf - 0.05;
          const [cx, cy] = at((driveS0 + driveS1) * 0.5, (fStart + fCurb) * 0.5);
          driveways.push({
            cx,
            cy,
            fx: lot.fx,
            fy: lot.fy,
            sx: lot.sx,
            sy: lot.sy,
            halfFront: (fCurb - fStart) * 0.5 + 0.8,
            halfSide: (driveS1 - driveS0) * 0.5 + 0.55,
          });
          const flare0 = Math.max(sMin, driveS0 - 0.32);
          const flare1 = Math.min(sMax, driveS1 + 0.32);
          if (fCurb - lot.frontHalf > 2.2) {
            // Non-overlapping shaft + seamless trapezoidal apron flare meeting the sidewalk.
            lotQuad(paving, lot, driveS0, driveS1, lot.frontHalf - 0.05, fCurb - 0.9, concrete);
            lotTrapezoid(paving, lot, driveS0, driveS1, fCurb - 0.9, flare0, flare1, fCurb, concrete);
          } else {
            lotQuad(paving, lot, driveS0, driveS1, lot.frontHalf - 0.05, fCurb, concrete);
          }
        }
      } else if (lot.leftReach >= 2.75 || lot.rightReach >= 2.75) {
        // Side-yard concrete driveway for garage-less bungalow lots with room beside the house.
        if (frac(h * 53.7) < 0.55) {
          const onRight = lot.rightReach >= lot.leftReach;
          driveS0 = onRight ? lot.sideHalf + 0.2 : -lot.sideHalf - 2.65;
          driveS1 = onRight ? lot.sideHalf + 2.65 : -lot.sideHalf - 0.2;
          hasDriveway = true;
          stats.driveways += 1;
          const fStart = -lot.frontHalf * 0.2;
          const [cx, cy] = at((driveS0 + driveS1) * 0.5, (fStart + fCurb) * 0.5);
          driveways.push({
            cx,
            cy,
            fx: lot.fx,
            fy: lot.fy,
            sx: lot.sx,
            sy: lot.sy,
            halfFront: (fCurb - fStart) * 0.5 + 0.8,
            halfSide: (driveS1 - driveS0) * 0.5 + 0.55,
          });
          lotQuad(paving, lot, driveS0, driveS1, fStart, fCurb, concrete);
        }
      }

      // Front entry walkway from the exact front stoop straight to the sidewalk (or L-joined to driveway).
      if (anchors.doorSide !== null) {
        const walkW = 0.58;
        const wS0 = Math.max(sMin + 0.2, anchors.doorSide - walkW);
        const wS1 = Math.min(sMax - 0.2, anchors.doorSide + walkW);
        const walkTone = mix(concrete, rgb(0xd4cfc5), 0.25);
        const connectDriveway = hasDriveway && lot.frontReach < 7.2 && frac(h * 37.1) < 0.45;
        if (connectDriveway) {
          const turnF = lot.frontHalf + Math.min(lot.frontReach - 0.9, 1.9);
          lotQuad(paving, lot, wS0, wS1, lot.frontHalf + 0.05, turnF + 0.55, walkTone);
          const link0 = Math.min(wS0, driveS0);
          const link1 = Math.max(wS1, driveS1);
          lotQuad(paving, lot, link0, link1, turnF - 0.5, turnF + 0.55, walkTone);
        } else {
          lotQuad(paving, lot, wS0, wS1, lot.frontHalf + 0.05, fCurb, walkTone);
          const [wx, wy] = at(anchors.doorSide, fCurb + 0.35);
          spot.walkwayEnd = { x: wx, y: wy };
          const fStart = lot.frontHalf + 0.05;
          const [wcx, wcy] = at((wS0 + wS1) * 0.5, (fStart + fCurb) * 0.5);
          driveways.push({
            cx: wcx,
            cy: wcy,
            fx: lot.fx,
            fy: lot.fy,
            sx: lot.sx,
            sy: lot.sy,
            halfFront: (fCurb - fStart) * 0.5 + 0.6,
            halfSide: (wS1 - wS0) * 0.5 + 0.45,
          });
        }
      }

      // Park a real family vehicle on ~46% of unobstructed driveways with safe depth (>= 5.6 m).
      if (hasDriveway && lot.frontReach >= 5.6 && driveS1 - driveS0 >= 2.3 && frac(h * 61.9) < 0.46) {
        const model = FAMILY_CAR_MODELS[Math.floor(frac(h * 73.3) * FAMILY_CAR_MODELS.length)];
        const spec = PARKED_MODELS[model];
        const carLen = spec.length;
        const carHalfW = spec.width / 2;
        if (lot.frontReach >= carLen + 1.15 && driveS1 - driveS0 >= spec.width + 0.28) {
          const carS = (driveS0 + driveS1) * 0.5 + (frac(h * 83.7) - 0.5) * Math.min(0.28, (driveS1 - driveS0 - spec.width) * 0.35);
          const carF = lot.frontHalf + 0.72 + carLen * 0.5 + frac(h * 89.1) * Math.min(1.6, lot.frontReach - carLen - 1.25);
          const [cx, cy] = at(carS, carF);
          // Verify all 4 car corners clear roads, sidewalks, and every building.
          const noseIn = frac(h * 97.3) > 0.18;
          const heading = Math.atan2(noseIn ? -lot.fy : lot.fy, noseIn ? -lot.fx : lot.fx) + (frac(h * 101.3) - 0.5) * 0.04;
          const c0 = at(carS - carHalfW, carF - carLen * 0.5);
          const c1 = at(carS + carHalfW, carF - carLen * 0.5);
          const c2 = at(carS + carHalfW, carF + carLen * 0.5);
          const c3 = at(carS - carHalfW, carF + carLen * 0.5);
          if (
            plan.pointClear(cx, cy, 0.6, -1) &&
            plan.pointClear(c0[0], c0[1], 0.22, -1) &&
            plan.pointClear(c1[0], c1[1], 0.22, -1) &&
            plan.pointClear(c2[0], c2[1], 0.22, -1) &&
            plan.pointClear(c3[0], c3[1], 0.22, -1)
          ) {
            const plain = frac(h * 107.1) < PLAIN_SHARE;
            const colour = CAR_PAINT[Math.floor(frac(h * 113.7) * (plain ? PLAIN_PAINTS : CAR_PAINT.length))];
            drivewayCars.push({
              lot: -1,
              stall: lot.id,
              x: cx,
              y: cy,
              h: 0,
              heading,
              model,
              colour,
            });
            spot.drivewayCar = { x: cx, y: cy };
            stats.cars += 1;
          }
        }
      }
    }

    // ---- 3. Backyard privacy fences & front-yard low hedges/borders -------------------------
    const fenceCol = pick(FENCE_WOODS, h * 37.7);
    const tryFence = (sA: number, fA: number, sB: number, fB: number, height: number, col: RGB, dedupe = true): boolean => {
      const [x0, y0] = at(sA, fA);
      const [x1, y1] = at(sB, fB);
      const len = Math.hypot(x1 - x0, y1 - y0);
      if (len < 0.7) return false;
      if (dedupe && fenceDeduper.hasParallelNear(x0, y0, x1, y1, 0.95)) return false;
      const samples = Math.max(2, Math.ceil(len / 2.2));
      for (let k = 0; k <= samples; k += 1) {
        const t = k / samples;
        const px = x0 + (x1 - x0) * t;
        const py = y0 + (y1 - y0) * t;
        if (!plan.clearOfRoads(px, py, 0.24) || !plan.clearOfBuildings(px, py, 0.14, lot.id) || hitsAnyPool(px, py, 0.15)) return false;
      }
      addFenceSegment(fences, x0, y0, x1, y1, height, col);
      if (dedupe) fenceDeduper.add(x0, y0, x1, y1);
      return true;
    };

    if (lot.backReach >= 2.2) {
      const inset = 0.04;
      const fRear = fBack + inset;
      const sL = sMin + inset;
      const sR = sMax - inset;
      const fSideStart = -lot.frontHalf * 0.12;
      const fenceH = 1.72;
      let anyFence = false;
      // Rear property-line privacy fence (shared cleanly with back-to-back neighbour).
      if (tryFence(sL, fRear, sR, fRear, fenceH, fenceCol)) anyFence = true;
      // Left & right backyard side privacy fences + side-yard gate returns to house walls.
      if (tryFence(sL, fSideStart, sL, fRear, fenceH, fenceCol)) anyFence = true;
      if (tryFence(sR, fSideStart, sR, fRear, fenceH, fenceCol)) anyFence = true;
      if (lot.leftReach >= 0.7) tryFence(sL, fSideStart, -lot.sideHalf - 0.06, fSideStart, fenceH, fenceCol, false);
      if (lot.rightReach >= 0.7) tryFence(lot.sideHalf + 0.06, fSideStart, sR, fSideStart, fenceH, fenceCol, false);
      if (anyFence) stats.fences += 1;
    }

    // Front yard low border: trimmed boxwood hedge (~34%) or crisp low white sidewalk picket fence (~14%, only along the sidewalk front).
    if (lot.hasStreet && lot.frontReach >= 3.2) {
      const frontBorderStyle = frac(h * 47.3);
      const fEdge = lot.frontHalf + lot.frontReach - 0.42;
      const lawnSpan = hasDriveway
        ? ((driveS0 + driveS1) * 0.5 > 0
            ? [sMin + 0.3, Math.min(driveS0 - 0.45, (anchors.doorSide ?? 0) - 0.85)] as const
            : [Math.max(driveS1 + 0.45, (anchors.doorSide ?? 0) + 0.85), sMax - 0.3] as const)
        : [sMin + 0.35, -0.95] as const;
      if (frontBorderStyle < 0.34 && lawnSpan[1] - lawnSpan[0] > 1.8) {
        const hedgeCol = frac(h * 59.1) < 0.5 ? rgb(0x335e2c) : rgb(0x3f6b35);
        const [mx, my] = at((lawnSpan[0] + lawnSpan[1]) * 0.5, fEdge - 0.25);
        if (plan.pointClear(mx, my, 0.32, lot.id)) {
          lotBox(details, lot, lawnSpan[0], lawnSpan[1], fEdge - 0.52, fEdge, 0, 0.74, shade(hedgeCol, 0.86), hedgeCol);
        }
      } else if (frontBorderStyle < 0.48 && lawnSpan[1] - lawnSpan[0] > 2.2) {
        // Low white front picket fence along the sidewalk front edge (never floating alone in empty space).
        tryFence(lawnSpan[0], fEdge, lawnSpan[1], fEdge, 0.82, rgb(0xe9e5dc), false);
      }
    }

    // ---- 4. Backyard living details: decks, patios, umbrellas, pools, planters, sheds -------
    let patioS0 = 0;
    let patioS1 = 0;
    let patioF0 = 0;
    let hasPatioOrDeck = false;
    let hasPool = false;
    let poolS0 = 0;
    let poolS1 = 0;
    let poolF0 = 0;
    let poolF1 = 0;

    if (lot.backReach >= 2.8) {
      const patioHalfW = Math.min(lot.sideHalf * 0.72, 2.85);
      const patioDepth = Math.min(lot.backReach - 1.0, 2.4 + frac(h * 67.3) * 1.2);
      patioS0 = -patioHalfW;
      patioS1 = patioHalfW;
      patioF0 = -lot.frontHalf - patioDepth;
      const [pmx, pmy] = at(0, -lot.frontHalf - patioDepth * 0.5);

      if (patioDepth >= 1.7 && patioHalfW >= 1.3 && plan.pointClear(pmx, pmy, 0.5, lot.id)) {
        hasPatioOrDeck = true;
        const deckKind = frac(h * 71.1);
        let surfaceH = 0;
        if (deckKind < 0.46) {
          // Raised redwood/cedar wood back deck + low garden step + optional pergola with dusk string lights!
          const deckCol = pick(DECK_WOODS, h * 79.3);
          surfaceH = 0.26;
          lotBox(details, lot, patioS0, patioS1, patioF0, -lot.frontHalf, 0, surfaceH, shade(deckCol, 0.82), deckCol);
          lotBox(details, lot, -0.85, 0.85, patioF0 - 0.36, patioF0, 0, 0.13, shade(deckCol, 0.88), deckCol);
          stats.decks += 1;
          if (patioHalfW >= 2.0 && patioDepth >= 2.2 && frac(h * 81.7) < 0.28) {
            if (foundry.has('garden-pergola-archway')) {
              foundry.add('garden-pergola-archway', {
                x: pmx,
                y: pmy,
                h: surfaceH,
                facing: lotFrontAng,
                sx: Math.min(1.45, Math.max(0.82, (patioHalfW * 1.88) / 3.04)),
                sy: 0.94,
                sz: Math.min(1.25, Math.max(0.75, (patioDepth * 0.92) / 2.44)),
              });
              // Warm dusk string-light bulbs strung under the pergola rafters.
              const bulbCol = rgb(0xffe19c);
              for (const k of [-0.6, 0, 0.6]) {
                const [bx, by] = at(k * patioHalfW * 0.72, -lot.frontHalf - patioDepth * 0.5);
                lotBox(yardGlow, lot, k * patioHalfW * 0.72 - 0.05, k * patioHalfW * 0.72 + 0.05, -lot.frontHalf - patioDepth * 0.5 - 0.05, -lot.frontHalf - patioDepth * 0.5 + 0.05, surfaceH + 2.22, surfaceH + 2.34, bulbCol, bulbCol);
                void bx;
                void by;
              }
            } else {
              addPergola(details, yardGlow, pmx, pmy, surfaceH, lotFrontAng, patioDepth * 0.5, patioHalfW);
            }
          }
        } else if (deckKind < 0.88) {
          // Brushed stone / travertine concrete patio.
          lotQuad(paving, lot, patioS0, patioS1, patioF0, -lot.frontHalf + 0.04, pick(PATIO_TONES, h * 83.1));
        } else {
          hasPatioOrDeck = false;
        }

        // Patio table, chairs & colourful market umbrella on ~48% of patios & decks.
        if (hasPatioOrDeck && patioDepth >= 2.1 && frac(h * 91.7) < 0.48) {
          const uS = (frac(h * 97.1) - 0.5) * (patioHalfW * 0.55);
          const uF = -lot.frontHalf - patioDepth * 0.52;
          const [ux, uy] = at(uS, uF);
          if (plan.pointClear(ux, uy, 1.2, lot.id)) {
            const useBistro = frac(h * 99.7) < 0.42 && foundry.has('wrought-iron-bistro-table');
            if (useBistro) {
              foundry.add('wrought-iron-bistro-table', { x: ux, y: uy, h: surfaceH, facing: lotBackAng, sx: 0.94, sy: 0.94, sz: 0.94 });
              for (const offA of [0, Math.PI]) {
                const ang = lotSideAng + offA;
                const cx = ux + Math.cos(ang) * 0.62;
                const cy = uy + Math.sin(ang) * 0.62;
                if (plan.pointClear(cx, cy, 0.35, lot.id)) {
                  spot.patioSeats.push({ x: cx, y: cy, h: surfaceH, facing: ang + Math.PI });
                }
              }
            } else if (foundry.has('cantilever-patio-parasol')) {
              foundry.add('cantilever-patio-parasol', {
                x: ux,
                y: uy,
                h: surfaceH,
                facing: lotBackAng + (frac(h * 101.3) - 0.5) * 0.6,
                sx: 0.84,
                sy: 0.88,
                sz: 0.84,
              });
              const baseAng = lotSideAng;
              const chairCount = patioHalfW >= 2.15 && patioDepth >= 2.45 ? 3 : 2;
              const angles = chairCount === 3 ? [0, Math.PI, -Math.PI * 0.5] : [0, Math.PI];
              for (const offA of angles) {
                const ang = baseAng + offA;
                const cx = ux + Math.cos(ang) * 0.86;
                const cy = uy + Math.sin(ang) * 0.86;
                if (plan.pointClear(cx, cy, 0.35, lot.id)) {
                  const face = ang + Math.PI;
                  if (!foundry.add('folding-teak-bistro-chair', { x: cx, y: cy, h: surfaceH, facing: face, sx: 1.0, sy: 1.0, sz: 1.0 })) {
                    addPatioChair(details, cx, cy, surfaceH, face);
                  }
                  spot.patioSeats.push({ x: cx, y: cy, h: surfaceH, facing: face });
                }
              }
            } else {
              addPatioUmbrella(details, ux, uy, surfaceH, pick(UMBRELLA_COLOURS, h * 103.3));
              const baseAng = lotSideAng;
              const chairCount = patioHalfW >= 2.15 && patioDepth >= 2.45 ? 3 : 2;
              const angles = chairCount === 3 ? [0, Math.PI, -Math.PI * 0.5] : [0, Math.PI];
              for (const offA of angles) {
                const ang = baseAng + offA;
                const cx = ux + Math.cos(ang) * 0.86;
                const cy = uy + Math.sin(ang) * 0.86;
                if (plan.pointClear(cx, cy, 0.35, lot.id)) {
                  const face = ang + Math.PI;
                  addPatioChair(details, cx, cy, surfaceH, face);
                  spot.patioSeats.push({ x: cx, y: cy, h: surfaceH, facing: face });
                }
              }
            }
          }
        }
        // Upgraded stainless gas BBQ grill & ice cooler on ~46% of patios & decks!
        if (hasPatioOrDeck && patioHalfW >= 1.85 && frac(h * 105.9) < 0.46) {
          const gSide = frac(h * 106.3) < 0.5 ? -1 : 1;
          const gS = gSide * Math.max(0.25, patioHalfW - (foundry.has('backyard-bbq-grill-station') ? 0.96 : 0.55));
          const gF = -lot.frontHalf - 0.54;
          const [bgx, bgy] = at(gS, gF);
          if (plan.pointClear(bgx, bgy, 0.45, lot.id)) {
            if (foundry.add('backyard-bbq-grill-station', { x: bgx, y: bgy, h: surfaceH, facing: lotBackAng, sx: 0.74, sy: 0.78, sz: 0.74 })) {
              lotBox(yardGlow, lot, gS - 0.16, gS + 0.16, gF - 0.08, gF + 0.08, surfaceH + 0.72, surfaceH + 0.78, rgb(0xff6b22), rgb(0xff9c38));
            } else {
              addBbqStation(details, yardGlow, bgx, bgy, surfaceH, lotBackAng, h * 106.9);
            }
            const [gx, gy] = at(gS, gF - 0.84);
            if (plan.pointClear(gx, gy, 0.35, lot.id)) {
              spot.grill = { x: gx, y: gy, h: surfaceH, facing: lotFrontAng };
            }
          }
        }
        // Decorative terracotta tiered planter at a patio corner on ~30% of decks & patios.
        if (hasPatioOrDeck && patioHalfW >= 1.9 && frac(h * 107.3) < 0.30 && foundry.has('terracotta-tiered-planter')) {
          const pSide = frac(h * 106.3) < 0.5 ? 1 : -1;
          const [plx, ply] = at(pSide * (patioHalfW - 0.42), patioF0 + 0.42);
          if (plan.pointClear(plx, ply, 0.42, lot.id)) {
            foundry.add('terracotta-tiered-planter', { x: plx, y: ply, h: surfaceH, facing: frac(h * 107.9) * Math.PI * 2, sx: 0.66, sy: 0.66, sz: 0.66 });
          }
        }
        // Subtle garden stepping-stone path extending into the backyard lawn on ~32% of patios.
        if (hasPatioOrDeck && lot.backReach >= 5.2 && frac(h * 108.1) < 0.32) {
          const stepTone = pick(PATIO_TONES, h * 108.9);
          for (let step = 0; step < 3; step += 1) {
            const sf = patioF0 - 0.55 - step * 0.92;
            if (sf < fBack + 0.8) break;
            lotQuad(paving, lot, -0.32, 0.32, sf - 0.24, sf + 0.24, stepTone);
          }
        }
      }

      // California backyard swimming pool (~14% of spacious open backyards) with raised travertine coping,
      // float ring & beach ball, stainless pool ladder, and rolling teak sun loungers!
      const backWidth = sMax - sMin;
      if (lot.backReach >= 6.2 && backWidth >= 7.2 && frac(h * 109.7) < 0.14) {
        const pHalfW = Math.min(2.65, (backWidth - 2.6) * 0.5);
        const pDepth = Math.min(3.5, lot.backReach - 3.3);
        const pCenterF = -lot.frontHalf - Math.max(3.4, patioDepth + 1.55) - pDepth * 0.4;
        poolS0 = -pHalfW;
        poolS1 = pHalfW;
        poolF0 = Math.max(fBack + 1.15, pCenterF - pDepth * 0.5);
        poolF1 = Math.min(-lot.frontHalf - 2.2, poolF0 + pDepth);
        if (poolF1 - poolF0 >= 2.2 && poolS1 - poolS0 >= 3.2) {
          const [cx, cy] = at(0, (poolF0 + poolF1) * 0.5);
          const poolRad = Math.hypot(pHalfW, pDepth * 0.5) + 0.6;
          if (
            plan.pointClear(cx, cy, poolRad, lot.id) &&
            !hitsAnyPool(cx, cy, poolRad) &&
            treeGrid.canPlace(cx, cy, poolRad + 1.2) &&
            shrubGrid.canPlace(cx, cy, poolRad + 0.4)
          ) {
            hasPool = true;
            stats.pools += 1;
            const deckFront = Math.min(-lot.frontHalf - 0.15, poolF1 + 1.85);
            const [pcx, pcy] = at(0, (poolF0 - 0.62 + deckFront) * 0.5);
            registerPoolClearance({
              cx: pcx,
              cy: pcy,
              fx: lot.fx,
              fy: lot.fy,
              sx: lot.sx,
              sy: lot.sy,
              halfFront: (deckFront - (poolF0 - 0.62)) * 0.5,
              halfSide: pHalfW + 0.62,
            });
            lotQuad(paving, lot, poolS0 - 0.62, poolS1 + 0.62, poolF0 - 0.62, deckFront, rgb(0xe0ddd4));
            // Crisp raised 6 cm travertine coping lip framing the turquoise water basin.
            const copeCol = rgb(0xeae6dc);
            const copeSide = shade(copeCol, 0.86);
            const cw = 0.26;
            lotBox(details, lot, poolS0 - cw, poolS1 + cw, poolF0 - cw, poolF0, 0, 0.06, copeSide, copeCol);
            lotBox(details, lot, poolS0 - cw, poolS1 + cw, poolF1, poolF1 + cw, 0, 0.06, copeSide, copeCol);
            lotBox(details, lot, poolS0 - cw, poolS0, poolF0, poolF1, 0, 0.06, copeSide, copeCol);
            lotBox(details, lot, poolS1, poolS1 + cw, poolF0, poolF1, 0, 0.06, copeSide, copeCol);
            lotQuad(pools, lot, poolS0, poolS1, poolF0, poolF1, rgb(0x36b5cf));
            lotQuad(pools, lot, poolS0 + 0.36, poolS1 - 0.36, poolF0 + 0.36, poolF1 - 0.36, rgb(0x1f92b0));
            if (foundry.has('pool-float-ring-set')) {
              const floatOffS = (frac(h * 111.7) - 0.5) * Math.max(0.4, (pHalfW - 0.95) * 1.4);
              const floatOffF = (frac(h * 111.9) - 0.5) * Math.max(0.25, ((poolF1 - poolF0) * 0.5 - 0.85) * 1.1);
              const [fx, fy] = at(floatOffS, (poolF0 + poolF1) * 0.5 + floatOffF);
              foundry.add('pool-float-ring-set', {
                x: fx,
                y: fy,
                h: 0.01,
                facing: frac(h * 112.1) * Math.PI * 2,
                sx: 0.88,
                sy: 0.88,
                sz: 0.88,
              });
              // Crisp stainless-steel poolside entry ladder anchored to the right coping lip.
              const chrome = rgb(0xd4dce2);
              const lSide = pHalfW - 0.04;
              const lF = (poolF0 + poolF1) * 0.5 + (poolF1 - poolF0) * 0.25;
              lotBox(details, lot, lSide, lSide + 0.08, lF - 0.22, lF - 0.16, 0.06, 0.58, chrome, chrome);
              lotBox(details, lot, lSide, lSide + 0.08, lF + 0.16, lF + 0.22, 0.06, 0.58, chrome, chrome);
              lotBox(details, lot, lSide - 0.18, lSide + 0.08, lF - 0.22, lF - 0.16, 0.54, 0.60, chrome, chrome);
              lotBox(details, lot, lSide - 0.18, lSide + 0.08, lF + 0.16, lF + 0.22, 0.54, 0.60, chrome, chrome);
            } else {
              addPoolExtras(details, cx, cy, lotFrontAng, pHalfW, (poolF1 - poolF0) * 0.5, h * 111.7);
            }
            const loungeF = foundry.has('teak-poolside-chaise-lounger') ? Math.min(deckFront - 0.72, poolF1 + 1.08) : poolF1 + 0.72;
            for (let li = 0; li < 2; li += 1) {
              const ls = li === 0 ? -0.98 : 0.98;
              const [lx, ly] = at(ls, loungeF);
              if (plan.pointClear(lx, ly, 0.5, lot.id)) {
                if (!foundry.add('teak-poolside-chaise-lounger', { x: lx, y: ly, h: 0, facing: lotBackAng, sx: 0.94, sy: 0.94, sz: 0.94 })) {
                  addPoolLounger(details, lx, ly, 0, lotBackAng, h * (112.3 + li * 7.1));
                }
                spot.poolSpots.push({ x: lx, y: ly, h: 0, facing: lotBackAng });
              }
            }
          }
        }
      }

      // ---- 4b. Creative Backyard Props: Trampolines, Swings, Fire Pits, Picnic Tables, Kiddie Pools, Toys & Clutter ----
      const canPlaceBack = (s: number, f: number, r: number): boolean => {
        if (s - r < sMin + 0.5 || s + r > sMax - 0.5) return false;
        if (f - r < fBack + 0.5 || f + r > -lot.frontHalf - 0.5) return false;
        if (hasPatioOrDeck && f + r > patioF0 - 0.25 && s + r > patioS0 - 0.25 && s - r < patioS1 + 0.25) return false;
        if (hasPool && f + r > poolF0 - 0.85 && f - r < poolF1 + 0.85 && s + r > poolS0 - 0.85 && s - r < poolS1 + 0.85) return false;
        for (const pf of placedFeatures) {
          if (Math.hypot(s - pf.s, f - pf.f) < r + pf.r + 0.35) return false;
        }
        const [wx, wy] = at(s, f);
        if (hitsAnyPool(wx, wy, r + 0.35)) return false;
        return plan.pointClear(wx, wy, Math.min(r, 1.35), lot.id);
      };

      const tryBackSpot = (
        r: number,
        salt: number,
        candidates: readonly [number, number][],
      ): { s: number; f: number; x: number; y: number } | null => {
        for (const [cs, cf] of candidates) {
          const js = cs + (frac(h * salt) - 0.5) * 0.45;
          const jf = cf + (frac(h * (salt + 3.7)) - 0.5) * 0.35;
          if (canPlaceBack(js, jf, r)) {
            placedFeatures.push({ s: js, f: jf, r });
            const [x, y] = at(js, jf);
            return { s: js, f: jf, x, y };
          }
        }
        return null;
      };

      const sideSign = frac(h * 131.9) < 0.5 ? -1 : 1;
      const midBackF = hasPatioOrDeck ? (fBack + patioF0) * 0.5 : fBack + lot.backReach * 0.52;
      const rearF = fBack + Math.min(2.1, lot.backReach * 0.34);
      const wideHalf = (sMax - sMin) * 0.28;

      // 1) Primary backyard anchor feature (for non-pool yards): Trampoline, Swing Set, Fire Pit Circle, Picnic Table, or Kiddie Pool!
      if (!hasPool && lot.backReach >= 3.8) {
        const anchorRoll = frac(h * 119.3);
        const primaryCands: [number, number][] = [
          [sideSign * wideHalf, midBackF],
          [-sideSign * wideHalf, midBackF],
          [0, midBackF],
          [sideSign * wideHalf, rearF],
        ];
        if (anchorRoll < 0.25) {
          // Backyard trampoline + bare grass circle underneath + kid bouncing on mat!
          const p = tryBackSpot(1.85, 121.1, primaryCands);
          if (p) {
            if (!foundry.add('backyard-trampoline', { x: p.x, y: p.y, h: 0, facing: frac(h * 121.7) * Math.PI * 2, sx: 1.14, sy: 1.14, sz: 1.14 })) {
              addTrampoline(details, p.x, p.y, h * 121.7);
            }
            addGroundPatch(groundDetails, p.x, p.y, 1.85, 1.85, 0, pick(DRY_DIRT_PATCHES, h * 122.3), h * 122.9);
            if (hasPatioOrDeck) {
              const [px0, py0] = at(0, patioF0 - 0.2);
              addWornPath(groundDetails, px0, py0, p.x, p.y, 0.42, pick(DRY_DIRT_PATCHES, h * 123.1));
            }
            spot.playSpots.push({ x: p.x, y: p.y, h: 0.81, facing: lotFrontAng + (frac(h * 123.7) - 0.5), kind: 'trampoline' });
            stats.trampolines += 1;
          }
        } else if (anchorRoll < 0.44) {
          // Wooden A-frame swing set with play fort & slide + worn dirt scuff under swings!
          const p = tryBackSpot(1.95, 124.1, primaryCands);
          if (p) {
            const swAng = lotFrontAng + (frac(h * 124.7) - 0.5) * 0.35;
            if (!foundry.add('wooden-swing-set', { x: p.x, y: p.y, h: 0, facing: swAng, sx: 0.98, sy: 0.98, sz: 0.98 })) {
              addSwingSet(details, p.x, p.y, swAng, h * 125.3);
            }
            addGroundPatch(groundDetails, p.x, p.y, 1.35, 0.75, swAng, pick(DRY_DIRT_PATCHES, h * 125.9), h * 126.1);
            const [kx, ky] = at(p.s, p.f + 1.15);
            if (plan.pointClear(kx, ky, 0.35, lot.id)) {
              spot.playSpots.push({ x: kx, y: ky, h: 0, facing: lotBackAng, kind: 'swings' });
            }
            stats.swings += 1;
          }
        } else if (anchorRoll < 0.68) {
          // Stone fire pit circle with warm dusk embers + 3-4 cedar Adirondack chairs around it!
          const p = tryBackSpot(1.85, 127.3, primaryCands);
          if (p) {
            addGroundPatch(groundDetails, p.x, p.y, 1.75, 1.75, 0, pick(DRY_DIRT_PATCHES, h * 127.9), h * 128.3);
            if (foundry.add('stone-garden-fire-pit', { x: p.x, y: p.y, h: 0, facing: frac(h * 128.1) * Math.PI * 2, sx: 0.96, sy: 0.96, sz: 0.96 })) {
              lotBox(yardGlow, lot, p.s - 0.24, p.s + 0.24, p.f - 0.24, p.f + 0.24, 0.44, 0.52, rgb(0xff6a1f), rgb(0xffa43b));
            } else {
              addFirePit(details, yardGlow, p.x, p.y);
            }
            const chairN = frac(h * 128.9) < 0.55 ? 4 : 3;
            const baseA = frac(h * 129.7) * Math.PI * 2;
            for (let c = 0; c < chairN; c += 1) {
              const ang = baseA + (c / chairN) * Math.PI * 2 + (frac(h * (130.1 + c * 4.3)) - 0.5) * 0.25;
              const dist = 1.36 + (frac(h * (131.3 + c * 5.1)) - 0.5) * 0.14;
              const cx = p.x + Math.cos(ang) * dist;
              const cy = p.y + Math.sin(ang) * dist;
              if (plan.pointClear(cx, cy, 0.4, lot.id)) {
                const face = ang + Math.PI;
                if (!foundry.add('cedar-adirondack-chair', { x: cx, y: cy, h: 0, facing: face, sx: 0.95, sy: 0.95, sz: 0.95 })) {
                  addAdirondackChair(details, cx, cy, 0, face, h * (132.7 + c * 9.3));
                }
                spot.firePitSeats.push({ x: cx, y: cy, h: 0, facing: face });
              }
            }
            stats.firePits += 1;
          }
        } else if (anchorRoll < 0.86) {
          // Classic California cedar picnic table with attached benches & sun umbrella!
          const p = tryBackSpot(1.45, 133.1, primaryCands);
          if (p) {
            const pAng = lotFrontAng + (frac(h * 133.9) - 0.5) * 0.3;
            if (foundry.add('picnic-table-umbrella-set', { x: p.x, y: p.y, h: 0, facing: pAng, sx: 1.0, sy: 1.0, sz: 1.0 })) {
              const fpx = Math.cos(pAng);
              const fpy = Math.sin(pAng);
              const spx = -fpy;
              const spy = fpx;
              for (const sz of [-1, 1]) {
                for (const dx of [-0.44, 0.44]) {
                  const sxp = p.x + fpx * (sz * 0.62) + spx * dx;
                  const syp = p.y + fpy * (sz * 0.62) + spy * dx;
                  if (plan.pointClear(sxp, syp, 0.35, lot.id)) {
                    spot.picnicSeats.push({ x: sxp, y: syp, h: 0, facing: sz > 0 ? pAng + Math.PI : pAng });
                  }
                }
              }
            } else {
              const seats = addPicnicTable(details, p.x, p.y, 0, pAng);
              for (const st of seats) {
                if (plan.pointClear(st.x, st.y, 0.35, lot.id)) spot.picnicSeats.push(st);
              }
            }
            stats.picnicTables += 1;
          }
        } else {
          // Inflatable bright blue/white 3-ring kiddie splash pool with duck & beach ball!
          const p = tryBackSpot(1.25, 134.7, primaryCands);
          if (p) {
            if (!foundry.add('inflatable-kiddie-pool', { x: p.x, y: p.y, h: 0, facing: frac(h * 135.3) * Math.PI * 2, sx: 0.98, sy: 0.98, sz: 0.98 })) {
              addKiddiePool(details, p.x, p.y, h * 135.3);
            }
            const [kx, ky] = at(p.s, p.f + 1.28);
            if (plan.pointClear(kx, ky, 0.35, lot.id)) {
              spot.playSpots.push({ x: kx, y: ky, h: 0, facing: lotBackAng, kind: 'kiddiePool' });
            }
            stats.kiddiePools += 1;
          }
        }
      }

      // 2) Secondary fun backyard props, kids' toys, yard games, chairs & lived-in stuff!
      const secCands: [number, number][] = [
        [-sideSign * wideHalf, midBackF],
        [sideSign * wideHalf, rearF],
        [-sideSign * wideHalf, rearF],
        [0, rearF],
        [sideSign * Math.min(lot.sideHalf * 0.65, wideHalf), midBackF],
      ];

      // Kids' sandbox, soccer goal, kiddie pool (second feature!), or cornhole boards
      const playRoll = frac(h * 136.3);
      if (lot.backReach >= 3.8 && playRoll < 0.22) {
        const p = tryBackSpot(1.18, 136.9, secCands);
        if (p) {
          const sAng = lotFrontAng + (frac(h * 137.1) - 0.5) * 0.3;
          if (!foundry.add('kids-wooden-sandbox', { x: p.x, y: p.y, h: 0, facing: sAng, sx: 0.94, sy: 0.94, sz: 0.94 })) {
            addSandbox(details, p.x, p.y, sAng);
          }
          spot.playSpots.push({ x: p.x, y: p.y + 0.15, h: 0.26, facing: lotFrontAng, kind: 'sandbox' });
          stats.toys += 1;
        }
      } else if (lot.backReach >= 4.2 && playRoll < 0.4) {
        const p = tryBackSpot(1.25, 138.1, secCands);
        if (p) {
          const gAng = lotFrontAng + (frac(h * 138.7) - 0.5) * 0.4;
          if (!foundry.add('backyard-soccer-goal', { x: p.x, y: p.y, h: 0, facing: gAng, sx: 0.88, sy: 0.88, sz: 0.88 })) {
            addSoccerGoal(details, p.x, p.y, gAng, h * 139.3);
          }
          const [kx, ky] = at(p.s, p.f + 1.45);
          if (plan.pointClear(kx, ky, 0.35, lot.id)) {
            spot.playSpots.push({ x: kx, y: ky, h: 0, facing: lotBackAng, kind: 'soccer' });
          }
          stats.toys += 1;
        }
      } else if (!hasPool && lot.backReach >= 4.2 && playRoll < 0.54) {
        const p = tryBackSpot(1.2, 139.9, secCands);
        if (p) {
          if (!foundry.add('inflatable-kiddie-pool', { x: p.x, y: p.y, h: 0, facing: frac(h * 140.3) * Math.PI * 2, sx: 0.98, sy: 0.98, sz: 0.98 })) {
            addKiddiePool(details, p.x, p.y, h * 140.3);
          }
          const [kx, ky] = at(p.s, p.f + 1.25);
          if (plan.pointClear(kx, ky, 0.35, lot.id)) {
            spot.playSpots.push({ x: kx, y: ky, h: 0, facing: lotBackAng, kind: 'kiddiePool' });
          }
          stats.kiddiePools += 1;
        }
      } else if (lot.backReach >= 5.6 && sMax - sMin >= 7.5 && playRoll < 0.66) {
        const p = tryBackSpot(2.2, 141.1, [[0, midBackF], [sideSign * wideHalf * 0.5, midBackF]]);
        if (p) {
          const cSpots = addCornhole(details, p.x, p.y, lotSideAng);
          for (const cs of cSpots) {
            if (plan.pointClear(cs.x, cs.y, 0.35, lot.id)) spot.gameSpots.push(cs);
          }
          stats.toys += 1;
        }
      }

      // Casual lawn chairs or teak garden bench right on the grass (~38% of backyards!)
      if (lot.backReach >= 3.4 && frac(h * 142.3) < 0.38) {
        const p = tryBackSpot(0.95, 142.9, secCands);
        if (p) {
          if (frac(h * 143.1) < 0.24 && foundry.add('slatted-teak-garden-bench', { x: p.x, y: p.y, h: 0, facing: lotFrontAng, sx: 0.92, sy: 0.92, sz: 0.92 })) {
            spot.lawnChairs.push({ x: p.x, y: p.y, h: 0, facing: lotFrontAng });
          } else {
            const chCount = frac(h * 143.3) < 0.62 ? 2 : 1;
            for (let ci = 0; ci < chCount; ci += 1) {
              const cOff = chCount === 2 ? (ci === 0 ? -0.62 : 0.62) : 0;
              const [cx, cy] = at(p.s + cOff, p.f);
              if (plan.pointClear(cx, cy, 0.38, lot.id)) {
                const face = lotFrontAng + (ci === 0 ? 0.32 : -0.32) + (frac(h * (144.1 + ci * 5.1)) - 0.5) * 0.4;
                if (!foundry.add('cedar-adirondack-chair', { x: cx, y: cy, h: 0, facing: face, sx: 0.95, sy: 0.95, sz: 0.95 })) {
                  addAdirondackChair(details, cx, cy, 0, face, h * (144.7 + ci * 11.3));
                }
                spot.lawnChairs.push({ x: cx, y: cy, h: 0, facing: face });
              }
            }
          }
        }
      }

      // Scattered kids' ride-on coupe toy car left out on the backyard grass (~42%)
      if (lot.backReach >= 3.2 && frac(h * 145.3) < 0.42) {
        const p = tryBackSpot(0.75, 145.9, secCands);
        if (p) {
          if (!foundry.add('kids-ride-on-toy-car', { x: p.x, y: p.y, h: 0, facing: frac(h * 146.3) * Math.PI * 2, sx: 0.78, sy: 0.78, sz: 0.78 })) {
            addScatteredKidsToys(details, p.x, p.y, h * 146.3);
          }
          stats.toys += 1;
        }
      }

      // Backyard hammock (~16%), doghouse (~18%), garden wheelbarrow / push mower (~22%), firewood (~18%), or tarp pile (~16%)
      const livingRoll = frac(h * 147.1);
      if (lot.backReach >= 4.2 && livingRoll < 0.16) {
        const p = tryBackSpot(1.35, 147.7, secCands);
        if (p) {
          const hAng = lotFrontAng + (frac(h * 148.1) - 0.5) * 0.5;
          if (!foundry.add('curved-arc-hammock-stand', { x: p.x, y: p.y, h: 0, facing: hAng, sx: 0.90, sy: 0.90, sz: 0.90 })) {
            addHammock(details, p.x, p.y, hAng, h * 148.3);
          }
        }
      } else if (lot.backReach >= 3.4 && livingRoll < 0.34) {
        const p = tryBackSpot(0.85, 148.9, secCands);
        if (p) {
          const dAng = lotFrontAng + (frac(h * 149.1) - 0.5) * 0.6;
          if (!foundry.add('backyard-doghouse', { x: p.x, y: p.y, h: 0, facing: dAng, sx: 0.82, sy: 0.82, sz: 0.82 })) {
            addDoghouse(details, p.x, p.y, dAng);
          }
        }
      } else if (lot.backReach >= 3.6 && livingRoll < 0.56) {
        const p = tryBackSpot(0.85, 149.9, secCands);
        if (p) {
          const wAng = frac(h * 150.3) * Math.PI * 2;
          const toolId = frac(h * 150.7) < 0.58 ? 'vintage-garden-wheelbarrow' : 'push-reel-lawn-mower';
          if (!foundry.add(toolId, { x: p.x, y: p.y, h: 0, facing: wAng, sx: 0.94, sy: 0.94, sz: 0.94 })) {
            addWheelbarrow(details, p.x, p.y, wAng, h * 150.7);
          }
          if (!spot.garden && plan.pointClear(p.x, p.y + 0.7, 0.35, lot.id)) {
            spot.garden = { x: p.x, y: p.y + 0.7, h: 0, facing: lotBackAng };
          }
        }
      } else if (lot.backReach >= 3.8 && livingRoll < 0.74) {
        const p = tryBackSpot(0.95, 151.1, [[sMin + 1.0, rearF], [sMax - 1.0, rearF]]);
        if (p) addFirewoodStack(details, p.x, p.y, lotSideAng);
      } else if (backStyle >= 0.32 && lot.backReach >= 4.0 && livingRoll < 0.9) {
        // Untidy project backyard: blue/olive tarp over stacked supplies & loose lumber!
        const p = tryBackSpot(1.05, 152.3, [[sMin + 1.3, rearF], [sMax - 1.3, rearF]]);
        if (p) addMessyTarpPile(details, p.x, p.y, lotFrontAng + (frac(h * 152.9) - 0.5) * 0.4, h * 153.1);
      }

      // Backyard cedar raised vegetable bed (~24%) or corner potting shed (~14%).
      if (!hasPool && lot.backReach >= 4.4) {
        const extra = frac(h * 127.1);
        if (extra < 0.24) {
          const bS = sideSign * Math.min(lot.sideHalf * 0.72, (sideSign > 0 ? sMax : -sMin) - 1.55);
          const bF = fBack + 1.65;
          if (canPlaceBack(bS, bF, 0.95)) {
            placedFeatures.push({ s: bS, f: bF, r: 0.95 });
            const [bx, by] = at(bS, bF);
            if (!foundry.add('cedar-raised-garden-bed', { x: bx, y: by, h: 0, facing: lotFrontAng, sx: 1.06, sy: 1.0, sz: 1.06 })) {
              lotBox(details, lot, bS - 1.0, bS + 1.0, bF - 0.48, bF + 0.48, 0, 0.42, rgb(0x8a6042), rgb(0x4c3a2b));
              lotBox(details, lot, bS - 0.86, bS + 0.86, bF - 0.32, bF + 0.32, 0.42, 0.56, rgb(0x4c7c3b), rgb(0x5a8d45));
            }
            const [gx, gy] = at(bS, bF + 0.86);
            if (plan.pointClear(gx, gy, 0.35, lot.id)) {
              spot.garden = { x: gx, y: gy, h: 0, facing: lotBackAng };
            }
          }
        } else if (extra < 0.38 && lot.backReach >= 5.2) {
          const shS = sideSign > 0 ? sMax - 1.75 : sMin + 1.75;
          const shF = fBack + 1.75;
          if (canPlaceBack(shS, shF, 1.15)) {
            placedFeatures.push({ s: shS, f: shF, r: 1.15 });
            const [shx, shy] = at(shS, shF);
            if (!foundry.add('garden-potting-shed', { x: shx, y: shy, h: 0, facing: lotFrontAng, sx: 0.88, sy: 0.88, sz: 0.88 })) {
              const wallCol = pick([rgb(0xd8d1c2), rgb(0xc4b8a4), rgb(0xb8c2ba)], h * 137.3);
              const roofCol = rgb(0x5b524c);
              lotBox(details, lot, shS - 1.05, shS + 1.05, shF - 0.82, shF + 0.82, 0, 1.95, wallCol, roofCol);
              lotBox(details, lot, shS - 1.15, shS + 1.15, shF - 0.9, shF + 0.9, 1.95, 2.22, roofCol, shade(roofCol, 1.08));
            }
          }
        }
      }
    }

    // ---- 4c. Front-Yard Character: Recology Bins, Basketball Hoops, Front Lawn Chairs & Scattered Toys ----
    if (lot.hasStreet && lot.frontReach >= 2.6) {
      const driveMid = (driveS0 + driveS1) * 0.5;
      const preferOuterLeft =
        anchors.doorSide !== null
          ? (anchors.doorSide > driveMid ? driveS0 - sMin >= 0.85 : sMax - driveS1 < 0.85)
          : driveS0 - sMin >= sMax - driveS1;
      // Iconic Peninsula Recology three-bin recycling bank tucked cleanly beside garage or side wall!
      if (hasDriveway && frac(h * 154.1) < 0.44) {
        const binOnLeft = preferOuterLeft;
        const binS = binOnLeft ? Math.max(sMin + 0.48, driveS0 - 0.45) : Math.min(sMax - 0.48, driveS1 + 0.45);
        const binF = lot.frontHalf + 0.95;
        const [bx, by] = at(binS, binF);
        if (plan.pointClear(bx, by, 0.5, lot.id) && (anchors.doorSide === null || Math.abs(binS - anchors.doorSide) > 1.45)) {
          const binAng = binOnLeft ? lotSideAng : lotSideAng + Math.PI;
          if (!foundry.add('three-bin-recycling-bank', { x: bx, y: by, h: 0, facing: binAng, sx: 0.65, sy: 0.68, sz: 0.68 })) {
            addWheelieBins(details, bx, by, binAng);
          }
          placedFeatures.push({ s: binS, f: binF, r: 0.75 });
        }
      }
      // Regulation driveway street basketball hoop beside unobstructed driveways (~16%)!
      if (hasDriveway && lot.frontReach >= 5.2 && frac(h * 155.3) < 0.16) {
        const hoopOnLeft = preferOuterLeft;
        const hoopOffset = foundry.has('street-basketball-hoop') ? 0.74 : 0.55;
        const hoopS = hoopOnLeft ? driveS0 - hoopOffset : driveS1 + hoopOffset;
        const hoopF = lot.frontHalf + Math.min(lot.frontReach - 1.6, 3.6);
        const [hx, hy] = at(hoopS, hoopF);
        if (
          hoopS > sMin + 0.48 &&
          hoopS < sMax - 0.48 &&
          plan.pointClear(hx, hy, 0.65, lot.id) &&
          (anchors.doorSide === null || Math.abs(hoopS - anchors.doorSide) > 1.55)
        ) {
          const hoopFace = hoopOnLeft ? lotSideAng : lotSideAng + Math.PI;
          if (!foundry.add('street-basketball-hoop', { x: hx, y: hy, h: 0, facing: hoopFace, sx: 0.94, sy: 0.94, sz: 0.94 })) {
            addBasketballHoop(details, hx, hy, hoopFace);
          }
          placedFeatures.push({ s: hoopS, f: hoopF, r: 0.75 });
          // Shoot hoops from the driveway if no parked car blocks it
          if (!spot.drivewayCar) {
            const [px, py] = at((driveS0 + driveS1) * 0.5, hoopF);
            if (plan.pointClear(px, py, 0.4, lot.id)) {
              spot.playSpots.push({ x: px, y: py, h: 0, facing: hoopOnLeft ? lotSideAng + Math.PI : lotSideAng, kind: 'hoop' });
            }
          }
        }
      }
      // Casual front-lawn Adirondack chair (~18%) or kids' ride-on toy car left on the front grass (~16%)!
      const openFrontS = hasDriveway
        ? ((driveS0 + driveS1) * 0.5 > 0 ? (sMin + driveS0) * 0.5 : (driveS1 + sMax) * 0.5)
        : -lot.sideHalf * 0.45;
      const openFrontF = lot.frontHalf + Math.min(lot.frontReach * 0.52, 2.6);
      if (
        openFrontS > sMin + 0.9 &&
        openFrontS < sMax - 0.9 &&
        (!hasDriveway || openFrontS < driveS0 - 0.7 || openFrontS > driveS1 + 0.7) &&
        (anchors.doorSide === null || Math.abs(openFrontS - anchors.doorSide) > 1.15)
      ) {
        const [fx, fy] = at(openFrontS, openFrontF);
        if (plan.pointClear(fx, fy, 0.65, lot.id)) {
          const frontRoll = frac(h * 156.7);
          if (frontRoll < 0.18) {
            const chFace = lotFrontAng + (frac(h * 157.3) - 0.5) * 0.6;
            if (!foundry.add('cedar-adirondack-chair', { x: fx, y: fy, h: 0, facing: chFace, sx: 0.95, sy: 0.95, sz: 0.95 })) {
              addAdirondackChair(details, fx, fy, 0, chFace, h * 157.9);
            }
            spot.lawnChairs.push({ x: fx, y: fy, h: 0, facing: lotFrontAng });
            placedFeatures.push({ s: openFrontS, f: openFrontF, r: 0.75 });
          } else if (frontRoll < 0.34) {
            if (!foundry.add('kids-ride-on-toy-car', { x: fx, y: fy, h: 0, facing: frac(h * 158.3) * Math.PI * 2, sx: 0.78, sy: 0.78, sz: 0.78 })) {
              addScatteredKidsToys(details, fx, fy, h * 158.3);
            }
            placedFeatures.push({ s: openFrontS, f: openFrontF, r: 0.75 });
            stats.toys += 1;
          }
        }
      }
    }

    // ---- 5. Front-yard street/ornamental trees, backyard shade trees, and shrubs ------------
    const clearOfLotFeatures = (s: number, f: number, pad: number): boolean => {
      if (hasDriveway && f > lot.frontHalf - 0.3 && s > driveS0 - pad && s < driveS1 + pad) return false;
      if (anchors.doorSide !== null && f > lot.frontHalf - 0.3 && Math.abs(s - anchors.doorSide) < 0.75 + pad) return false;
      if (hasPatioOrDeck && f < -lot.frontHalf + 0.2 && f > patioF0 - pad && s > patioS0 - pad && s < patioS1 + pad) return false;
      if (hasPool && f < poolF1 + pad + 0.7 && f > poolF0 - pad - 0.7 && s > poolS0 - pad - 0.7 && s < poolS1 + pad + 0.7) return false;
      for (const pf of placedFeatures) {
        if (Math.hypot(s - pf.s, f - pf.f) < pf.r + pad) return false;
      }
      return true;
    };

    // Place untidy organic lawn wear/clover patches strictly clear of pools, patios, driveways & walkways
    // (because transparent ground patches render after opaque decals and must never bleed over water or concrete).
    if (!isXeriscape && frontStyle >= 0.36 && lot.frontReach >= 2.8) {
      const ps = (frac(h * 27.1) - 0.5) * lot.sideHalf * 1.1;
      const pf = lot.frontHalf + lot.frontReach * (0.4 + frac(h * 28.3) * 0.32);
      const rx = 0.85 + frac(h * 29.7) * 0.65;
      const ry = 0.65 + frac(h * 30.1) * 0.5;
      const pad = Math.max(rx, ry) + 0.35;
      const [px, py] = at(ps, pf);
      if (clearOfLotFeatures(ps, pf, pad) && !hitsAnyPool(px, py, pad) && plan.pointClear(px, py, pad, lot.id)) {
        addGroundPatch(
          groundDetails,
          px,
          py,
          rx,
          ry,
          frac(h * 31.1) * Math.PI,
          frontStyle < 0.74 ? pick(DRY_DIRT_PATCHES, h * 32.3) : pick(WILDFLOWER_PATCHES, h * 32.3),
          h * 33.7,
        );
      }
    }
    if (backStyle >= 0.32 && lot.backReach >= 3.2 && !hasPool) {
      const patchCount = backStyle >= 0.72 ? 2 : 1 + (frac(h * 34.1) < 0.55 ? 1 : 0);
      for (let p = 0; p < patchCount; p += 1) {
        const ps = (frac(h * (35.3 + p * 11.7)) - 0.5) * (sMax - sMin - 2.2);
        const pf = fBack + 1.0 + frac(h * (36.9 + p * 13.3)) * Math.max(0.8, lot.backReach - 2.4);
        const rx = 0.85 + frac(h * (37.7 + p * 5.3)) * 0.75;
        const ry = 0.65 + frac(h * (38.9 + p * 7.1)) * 0.55;
        const pad = Math.max(rx, ry) + 0.35;
        const [px, py] = at(ps, pf);
        if (clearOfLotFeatures(ps, pf, pad) && !hitsAnyPool(px, py, pad) && plan.pointClear(px, py, pad, lot.id)) {
          addGroundPatch(
            groundDetails,
            px,
            py,
            rx,
            ry,
            frac(h * (39.3 + p * 9.1)) * Math.PI,
            backStyle < 0.72 ? pick(DRY_DIRT_PATCHES, h * (40.1 + p * 3.1)) : pick(WILDFLOWER_PATCHES, h * (40.1 + p * 3.1)),
            h * (41.3 + p * 6.7),
          );
        }
      }
    }

    const placeTree = (
      kind: 'broadleaf' | 'cypress' | 'ornamental',
      s: number,
      f: number,
      salt: number,
      minTreeSpacing: number,
    ): boolean => {
      const featurePad = kind === 'cypress' ? 0.65 : kind === 'ornamental' ? 0.85 : 1.05;
      const bldgClear = kind === 'cypress' ? 0.85 : kind === 'ornamental' ? 1.05 : 1.35;
      const roadClear = kind === 'cypress' ? 0.55 : 0.75;
      if (!clearOfLotFeatures(s, f, featurePad)) return false;
      const [tx, ty] = at(s, f);
      if (hitsAnyPool(tx, ty, kind === 'cypress' ? 0.9 : 1.45)) return false;
      if (!treeGrid.canPlace(tx, ty, minTreeSpacing)) return false;
      if (!plan.clearOfBuildings(tx, ty, bldgClear, -1) || !plan.clearOfRoads(tx, ty, roadClear) || plan.inExclusion(tx, ty)) {
        return false;
      }
      treeGrid.add(tx, ty);
      treePositions.push([tx, ty]);
      const yaw = frac(h * salt) * Math.PI * 2;
      const scale = kind === 'broadleaf'
        ? 0.74 + frac(h * (salt + 3.1)) * 0.54
        : kind === 'cypress'
          ? 0.78 + frac(h * (salt + 5.3)) * 0.52
          : 0.68 + frac(h * (salt + 7.7)) * 0.44;
      const sY = scale * (0.9 + frac(h * (salt + 11.1)) * 0.24);
      const bark = pick(TRUNK_BARK, h * (salt + 13.7));
      if (useFoundryTrees) {
        if (kind === 'broadleaf') {
          const isOak = frac(h * (salt + 15.1)) < 0.58;
          const sXZ = (isOak ? 1.38 : 1.28) + frac(h * (salt + 3.1)) * 0.58;
          const sY = sXZ * (0.94 + frac(h * (salt + 11.1)) * 0.18);
          const inst: FoundryInstance = { x: tx, y: ty, h: 0, facing: yaw, sx: sXZ, sy: sY, sz: sXZ, tint: pick(TREE_TINT_FACTORS, h * (salt + 17.3)) };
          if (isOak) oakTrees.push(inst);
          else sycamoreTrees.push(inst);
          if (f < 0 && !hasPool && backStyle >= 0.32 && frac(h * (salt + 29.1)) < 0.65 && clearOfLotFeatures(s, f, 1.35 * scale)) {
            addGroundPatch(groundDetails, tx, ty, 1.05 * scale, 0.95 * scale, yaw, pick(LEAF_LITTER_PATCHES, h * (salt + 31.7)), h * salt);
          }
        } else if (kind === 'cypress') {
          const sXZ = 1.25 + frac(h * (salt + 5.3)) * 0.55;
          const sY = 1.38 + frac(h * (salt + 11.1)) * 0.68;
          cypressFoundry.push({ x: tx, y: ty, h: 0, facing: yaw, sx: sXZ, sy: sY, sz: sXZ, tint: pick(CYPRESS_TINT_FACTORS, h * (salt + 19.1)) });
        } else {
          const sXZ = 1.15 + frac(h * (salt + 7.7)) * 0.48;
          const sY = sXZ * (0.94 + frac(h * (salt + 11.1)) * 0.18);
          ornamentalFoundry.push({ x: tx, y: ty, h: 0, facing: yaw, sx: sXZ, sy: sY, sz: sXZ, tint: pick(TREE_TINT_FACTORS, h * (salt + 23.9)) });
        }
      } else if (kind === 'broadleaf') {
        addTrunk(trunks, tx, ty, 0.22 * scale, 0.14 * scale, 2.8 * sY, bark);
        broadleaf.push({ x: tx, y: ty, yaw, sXZ: scale, sY, tint: pick(BROADLEAF_TINTS, h * (salt + 17.3)) });
        // Natural fallen dry leaf / shaded mulch ring around big backyard shade trees on untidy lawns (clear of pools & patios!).
        if (f < 0 && !hasPool && backStyle >= 0.32 && frac(h * (salt + 29.1)) < 0.65 && clearOfLotFeatures(s, f, 1.35 * scale)) {
          addGroundPatch(groundDetails, tx, ty, 1.05 * scale, 0.95 * scale, yaw, pick(LEAF_LITTER_PATCHES, h * (salt + 31.7)), h * salt);
        }
      } else if (kind === 'cypress') {
        addTrunk(trunks, tx, ty, 0.14 * scale, 0.09 * scale, 1.2 * sY, bark);
        cypress.push({ x: tx, y: ty, yaw, sXZ: scale, sY, tint: pick(CYPRESS_TINTS, h * (salt + 19.1)) });
      } else {
        addTrunk(trunks, tx, ty, 0.15 * scale, 0.1 * scale, 2.2 * sY, bark);
        ornamental.push({ x: tx, y: ty, yaw, sXZ: scale, sY, tint: pick(ORNAMENTAL_TINTS, h * (salt + 23.9)) });
      }
      stats.trees += 1;
      return true;
    };

    const placeShrub = (s: number, f: number, salt: number): boolean => {
      if (!clearOfLotFeatures(s, f, 0.35)) return false;
      const [sx, sy] = at(s, f);
      if (hitsAnyPool(sx, sy, 0.55)) return false;
      if (!shrubGrid.canPlace(sx, sy, 0.85)) return false;
      if (!plan.clearOfBuildings(sx, sy, 0.32, -1) || !plan.clearOfRoads(sx, sy, 0.35) || plan.inExclusion(sx, sy)) {
        return false;
      }
      shrubGrid.add(sx, sy);
      const sXZ = 0.65 + frac(h * salt) * 0.52;
      const sY = 0.55 + frac(h * (salt + 4.3)) * 0.48;
      if (useFoundryTrees) {
        shrubFoundry.push({
          x: sx,
          y: sy,
          h: 0,
          facing: frac(h * (salt + 9.1)) * Math.PI * 2,
          sx: 0.54 + frac(h * salt) * 0.34,
          sy: 0.56 + frac(h * (salt + 4.3)) * 0.36,
          sz: 0.54 + frac(h * salt) * 0.34,
          tint: pick(SHRUB_TINT_FACTORS, h * (salt + 13.3)),
        });
      } else {
        shrubs.push({
          x: sx,
          y: sy,
          yaw: frac(h * (salt + 9.1)) * Math.PI * 2,
          sXZ,
          sY,
          tint: pick(SHRUB_TINTS, h * (salt + 13.3)),
        });
      }
      stats.shrubs += 1;
      return true;
    };

    // Street-verge / front-lawn trees lining residential streets (try primary lawn spot then alternate corner).
    if (lot.hasStreet && lot.frontReach >= 2.8 && frac(h * 149.3) < 0.84) {
      const openLeft = hasDriveway && (driveS0 + driveS1) * 0.5 >= 0;
      const primarySide = hasDriveway
        ? (openLeft ? (sMin + driveS0) * 0.5 : (driveS1 + sMax) * 0.5)
        : (frac(h * 151.7) < 0.5 ? -lot.sideHalf * 0.55 : lot.sideHalf * 0.55);
      const altSide = hasDriveway
        ? (openLeft ? sMin + 1.15 : sMax - 1.15)
        : -primarySide;
      const treeF = lot.frontHalf + lot.frontReach - Math.min(1.85, lot.frontReach * 0.3);
      const kind = frac(h * 157.1) < 0.62 ? 'ornamental' : 'broadleaf';
      if (!placeTree(kind, primarySide, treeF, 163.3, 5.2)) {
        placeTree('ornamental', altSide, lot.frontHalf + lot.frontReach * 0.55, 167.9, 4.8);
      }
    }

    // Lush front foundation shrubs nestled along the front mulch bed under windows & beside entry steps.
    if (lot.frontReach >= 1.3) {
      const fShrub = lot.frontHalf + 0.52;
      const step = Math.max(1.25, (lot.sideHalf * 2) / 5);
      for (let s = -lot.sideHalf + 0.55, k = 0; s <= lot.sideHalf - 0.55; s += step, k += 1) {
        if (frac(h * (173.1 + k * 19.3)) < 0.78) {
          placeShrub(s, fShrub, 181.7 + k * 23.1);
        }
      }
    }

    // Backyard shade trees & corner cypress accents (1-2 per medium/large backyard!).
    if (lot.backReach >= 3.0) {
      const c1Side = frac(h * 191.3) < 0.5 ? sMin + 1.45 : sMax - 1.45;
      const c1F = fBack + Math.min(2.1, lot.backReach * 0.42);
      const k1 = frac(h * 197.7) < 0.68 ? 'broadleaf' : frac(h * 199.3) < 0.55 ? 'cypress' : 'ornamental';
      if (!placeTree(k1, c1Side, c1F, 211.1, 4.4)) {
        placeTree('ornamental', -c1Side, c1F, 214.7, 4.2);
      }

      if (lot.backReach >= 4.4 && sMax - sMin >= 6.4 && frac(h * 223.7) < 0.68) {
        const c2Side = c1Side > 0 ? sMin + 1.45 : sMax - 1.45;
        const c2F = fBack + Math.min(2.6, lot.backReach * 0.46);
        const k2 = frac(h * 227.3) < 0.45 ? 'cypress' : frac(h * 228.1) < 0.5 ? 'broadleaf' : 'ornamental';
        placeTree(k2, c2Side, c2F, 229.9, 4.2);
      }

      // Backyard border shrubs tucked beside fence corners & rear foundation.
      placeShrub(sMin + 0.7, fBack + 0.7, 239.3);
      placeShrub(sMax - 0.7, fBack + 0.7, 241.7);
      if (frac(h * 251.1) < 0.65) placeShrub(-lot.sideHalf + 0.65, -lot.frontHalf - 0.55, 257.9);
      if (frac(h * 263.3) < 0.65) placeShrub(lot.sideHalf - 0.65, -lot.frontHalf - 0.55, 269.1);
    }

    if (lot.backReach >= 3.2 && !hasPool) {
      const [lx, ly] = at((frac(h * 277.3) - 0.5) * lot.sideHalf * 0.8, fBack + lot.backReach * 0.48);
      if (plan.pointClear(lx, ly, 0.6, lot.id)) {
        spot.lawn = { x: lx, y: ly, facing: Math.atan2(lot.fy, lot.fx) + (frac(h * 281.9) - 0.5) * 1.4 };
      }
    }
    if (
      spot.patioSeats.length ||
      spot.grill ||
      spot.poolSpots.length ||
      spot.firePitSeats.length ||
      spot.picnicSeats.length ||
      spot.lawnChairs.length ||
      spot.playSpots.length ||
      spot.gameSpots.length ||
      spot.garden ||
      (spot.door && spot.walkwayEnd)
    ) {
      activitySpots.push(spot);
    }
  }

  return {
    lawns, patchyLawns, wildLawns, groundDetails, paving, pools, fences, details, yardGlow, trunks,
    props: foundry.blocks(PROP_BLOCK), useFoundryTrees,
    oakTrees: planBlocks(oakTrees, TREE_BLOCK), sycamoreTrees: planBlocks(sycamoreTrees, TREE_BLOCK),
    cypressFoundry: planBlocks(cypressFoundry, TREE_BLOCK), ornamentalFoundry: planBlocks(ornamentalFoundry, TREE_BLOCK),
    shrubFoundry: planBlocks(shrubFoundry, TREE_BLOCK),
    broadleaf, cypress, ornamental, shrubs, drivewayCars, treePositions, poolClearances, driveways, activitySpots, stats,
  };
}

/** Textures, materials and model instances are shared by baked and live construction. */
export function drawYards(data: Built<ReturnType<typeof yardMeshes>>, models?: Models): ResidentialYards {
  const {
    lawns, patchyLawns, wildLawns, groundDetails, paving, pools, fences, details, yardGlow, trunks,
    props, useFoundryTrees, oakTrees, sycamoreTrees, cypressFoundry, ornamentalFoundry, shrubFoundry,
    broadleaf, cypress, ornamental, shrubs, drivewayCars, treePositions, poolClearances, driveways, activitySpots, stats,
  } = data;
  const group = new THREE.Group();
  group.name = 'residential-yards';
  const glows: NightGlow[] = [];
  if (lawns.vertexCount) {
    group.add(decalMesh(lawns, ORDER.surface + 0.4, ofTheGround(decalMaterial({ map: lawnTexture() })), 'yard-lawns'));
  }
  if (patchyLawns.vertexCount) {
    group.add(decalMesh(patchyLawns, ORDER.surface + 0.42, ofTheGround(decalMaterial({ map: patchyLawnTexture() })), 'yard-lawns-patchy'));
  }
  if (wildLawns.vertexCount) {
    group.add(decalMesh(wildLawns, ORDER.surface + 0.44, ofTheGround(decalMaterial({ map: wildLawnTexture() })), 'yard-lawns-wild'));
  }
  if (groundDetails.vertexCount) {
    group.add(
      decalMesh(
        groundDetails,
        ORDER.surface + 0.55,
        ofTheGround(decalMaterial({ map: yardPatchTexture(), transparent: true })),
        'yard-ground-details',
      ),
    );
  }
  if (paving.vertexCount) {
    group.add(decalMesh(paving, ORDER.surface + 0.7, ofTheGround(decalMaterial({ map: yardPavingTexture() })), 'yard-paving'));
  }
  if (pools.vertexCount) {
    group.add(decalMesh(pools, ORDER.surface + 0.85, ofTheGround(decalMaterial()), 'yard-pools'));
  }
  if (fences.vertexCount) {
    const fenceMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: fencePlankTexture(),
      roughness: 0.92,
      metalness: 0,
    });
    group.add(solidMesh(fences, fenceMat, 'yard-fences', false));
  }
  if (details.vertexCount) {
    const detailMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.86,
      metalness: 0.02,
    });
    group.add(solidMesh(details, detailMat, 'yard-details', false));
  }
  if (yardGlow.vertexCount) {
    const glowMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      emissive: 0xffaa44,
      emissiveIntensity: 0,
      roughness: 0.55,
      metalness: 0,
    });
    group.add(solidMesh(yardGlow, glowMat, 'yard-glow', false));
    glows.push({ material: glowMat, strength: 2.2 });
  }
  const detailGroups: THREE.Object3D[] = [];
  const propGroup = drawProps(models, props, YARD_SHADOW_PROPS);
  if (propGroup.children.length) {
    group.add(propGroup);
    detailGroups.push(propGroup);
  }

  if (useFoundryTrees && models) {
    const broadGroup = new THREE.Group();
    broadGroup.name = 'yard-trees-broadleaf';
    if (oakTrees.length) {
      const oakModel = models.get('california-coast-live-oak')!;
      broadGroup.add(buildFoundryBlocks('yard-trees-oak', oakModel, treeMaterialFor(oakModel), oakTrees));
    }
    if (sycamoreTrees.length) {
      const sycModel = models.get('peninsula-broadleaf-tree')!;
      broadGroup.add(buildFoundryBlocks('yard-trees-sycamore', sycModel, treeMaterialFor(sycModel), sycamoreTrees));
    }
    if (broadGroup.children.length) group.add(broadGroup);

    if (cypressFoundry.length) {
      const cypModel = models.get('italian-cypress-tree')!;
      group.add(buildFoundryBlocks('yard-trees-cypress', cypModel, treeMaterialFor(cypModel), cypressFoundry));
    }
    if (ornamentalFoundry.length) {
      const ornModel = models.get('ornamental-flowering-tree')!;
      group.add(buildFoundryBlocks('yard-trees-ornamental', ornModel, treeMaterialFor(ornModel), ornamentalFoundry));
    }
    if (shrubFoundry.length) {
      const shModel = models.get('california-garden-shrub')!;
      const shGroup = buildFoundryBlocks('yard-shrubs', shModel, treeMaterialFor(shModel), shrubFoundry, false);
      group.add(shGroup);
      detailGroups.push(shGroup);
    }
  } else {
    if (trunks.vertexCount) {
      const trunkMat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.94,
        metalness: 0,
      });
      group.add(solidMesh(trunks, trunkMat, 'yard-tree-trunks', false));
    }

    const protos = buildFoliagePrototypes();
    const foliageMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.88,
      metalness: 0,
      flatShading: false,
    });
    if (broadleaf.length) group.add(buildInstancedBlocks('yard-trees-broadleaf', protos.broadleaf, foliageMat, broadleaf, true));
    if (cypress.length) group.add(buildInstancedBlocks('yard-trees-cypress', protos.cypress, foliageMat, cypress, true));
    if (ornamental.length) group.add(buildInstancedBlocks('yard-trees-ornamental', protos.ornamental, foliageMat, ornamental, true));
    if (shrubs.length) {
      const shGroup = buildInstancedBlocks('yard-shrubs', protos.shrub, foliageMat, shrubs, false);
      group.add(shGroup);
      detailGroups.push(shGroup);
    }
  }

  return { group, detailGroups, glows, drivewayCars, treePositions, poolClearances, driveways, activitySpots, stats };
}
