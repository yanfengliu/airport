// Realistic 3D residential houses for San Bruno, Millbrae, South San Francisco and Burlingame.
// Every house stays strictly inside its footprint (plus the standard modest roof overhang) so
// tight Peninsula rowhouses and side yards never clip into neighbouring homes or streets.

import { MeshBuilder, mix, rgb, shade, type RGB } from '../builder.ts';
import type { FrontFace } from './yard-layout.ts';

export interface HouseFrontAnchors {
  /** Offset along the right-handed street-parallel `side` axis for the front entry door, or null if none. */
  doorSide: number | null;
  /** Offset along `side` for the attached garage door centre, or null if no garage door. */
  garageSide: number | null;
  /** Half-width of the garage door opening (metres), or 0 if no garage door. */
  garageHalf: number;
}

export interface HouseBuilders {
  /** Textured residential siding/stucco walls with multi-pane windows (lit at night, casts shadows). */
  houseWalls: MeshBuilder;
  /** Shadow-casting matte architecture: gable ends, chimneys, porch roofs/columns, clerestory caps. */
  trim: MeshBuilder;
  /** Flush matte trim (plinths, fascia, doors, garage doors, vents): receives shadows without shadow-pass cost. */
  detail?: MeshBuilder;
  /** Shingled / tiled pitched roof slopes with horizontal course UVs (casts shadows). */
  roofs: MeshBuilder;
}

export interface HousePalette {
  wall: RGB;
  roof: RGB;
  trim: RGB;
  door: RGB;
  garage: RGB;
  chimney: RGB;
  plinth: RGB;
}

export type HouseStyle = 'hipped' | 'crossGable' | 'dormerGable' | 'craftsman' | 'midCentury' | 'shed';

export type FoundryHouseId =
  | 'peninsula-california-ranch'
  | 'peninsula-craftsman-bungalow'
  | 'peninsula-spanish-mission'
  | 'peninsula-midcentury-eichler'
  | 'peninsula-two-story-bay';

export interface FoundryHouseSpec {
  id: FoundryHouseId;
  /** Model-space X coordinate of the front entry door centre. */
  doorX: number;
  /** Model-space X coordinate of the attached front garage door centre, or null if none. */
  garageX: number | null;
  /** Model-space half-width of the attached garage door opening. */
  garageHalf: number;
  /** Authored bounding-box centre (cx, cz) and full dimensions (sx, sy, sz) in metres. */
  cx: number;
  cz: number;
  sx: number;
  sy: number;
  sz: number;
}

const FOUNDRY_HOUSES: Record<FoundryHouseId, FoundryHouseSpec> = {
  'peninsula-california-ranch': {
    id: 'peninsula-california-ranch',
    doorX: -0.34,
    garageX: 1.08,
    garageHalf: 0.83,
    cx: 0.0,
    cz: 0.095,
    sx: 4.46,
    sy: 2.56,
    sz: 3.25,
  },
  'peninsula-craftsman-bungalow': {
    id: 'peninsula-craftsman-bungalow',
    doorX: -0.45,
    garageX: null,
    garageHalf: 0,
    cx: 0.0,
    cz: 0.19,
    sx: 3.88,
    sy: 2.88,
    sz: 3.919,
  },
  'peninsula-spanish-mission': {
    id: 'peninsula-spanish-mission',
    doorX: -0.42,
    garageX: 1.18,
    garageHalf: 0.72,
    cx: -0.069,
    cz: 0.123,
    sx: 4.103,
    sy: 2.645,
    sz: 3.307,
  },
  'peninsula-midcentury-eichler': {
    id: 'peninsula-midcentury-eichler',
    doorX: -0.44,
    garageX: 1.06,
    garageHalf: 0.82,
    cx: 0.0,
    cz: 0.012,
    sx: 4.56,
    sy: 2.35,
    sz: 3.216,
  },
  'peninsula-two-story-bay': {
    id: 'peninsula-two-story-bay',
    doorX: 0.98,
    garageX: -0.70,
    garageHalf: 0.81,
    cx: -0.07,
    cz: 0.165,
    sx: 3.98,
    sy: 3.518,
    sz: 3.45,
  },
};

export interface FoundryHousePlacement {
  spec: FoundryHouseSpec;
  x: number;
  y: number;
  facing: number;
  sx: number;
  sy: number;
  sz: number;
  tint: number;
}

const FOUNDRY_WALL_TINTS = [
  0xffffff, // authored warm stucco / clapboard
  0xfff8ec, // sunlit California ivory
  0xf5efe6, // soft warm putty
  0xedf2eb, // coastal sage mist
  0xeef3f7, // bay fog cool white
  0xfbf0e2, // warm sand cream
  0xf4ece4, // pale terracotta-ivory
  0xf6f4e4, // buttercream stucco
] as const;

/**
 * Choose which of the 5 Form Foundry California Peninsula house archetypes fits a residential lot,
 * or return null for tiny sheds / extreme-aspect footprints that stay on procedural `buildDetailedHouse`.
 */
export function chooseFoundryHouse(
  hl: number,
  hw: number,
  height: number,
  h: number,
  frontFace?: FrontFace,
): FoundryHouseSpec | null {
  if (hl < 2.6 || hw < 2.2 || height < 4.2) return null;
  const face: FrontFace = frontFace && frontFace !== 'none' ? frontFace : (frac(h * 19.3) < 0.5 ? '+v' : '-v');
  const longFront = face === '+v' || face === '-v';
  const sideHalf = longFront ? hl : hw;
  const frontHalf = longFront ? hw : hl;
  if (sideHalf < 3.0 || frontHalf < 2.5) return null;
  const aspect = Math.max(sideHalf / frontHalf, frontHalf / sideHalf);
  if (aspect > 2.35) return null;

  const r = frac(h * 17.31);
  if (height >= 6.4) {
    if (r < 0.56) return FOUNDRY_HOUSES['peninsula-two-story-bay'];
    if (r < 0.72) return FOUNDRY_HOUSES['peninsula-craftsman-bungalow'];
    if (r < 0.86) return FOUNDRY_HOUSES['peninsula-spanish-mission'];
    return FOUNDRY_HOUSES['peninsula-california-ranch'];
  }
  if (sideHalf < frontHalf * 0.92) {
    if (r < 0.34) return FOUNDRY_HOUSES['peninsula-craftsman-bungalow'];
    if (r < 0.54) return FOUNDRY_HOUSES['peninsula-two-story-bay'];
    if (r < 0.72) return FOUNDRY_HOUSES['peninsula-spanish-mission'];
    if (r < 0.86) return FOUNDRY_HOUSES['peninsula-california-ranch'];
    return FOUNDRY_HOUSES['peninsula-midcentury-eichler'];
  }
  if (r < 0.28) return FOUNDRY_HOUSES['peninsula-california-ranch'];
  if (r < 0.50) return FOUNDRY_HOUSES['peninsula-spanish-mission'];
  if (r < 0.72) return FOUNDRY_HOUSES['peninsula-midcentury-eichler'];
  if (r < 0.88) return FOUNDRY_HOUSES['peninsula-craftsman-bungalow'];
  return FOUNDRY_HOUSES['peninsula-two-story-bay'];
}

/**
 * Compute exact world-space placement, non-clipping footprint scale, and street-facing heading for
 * a Form Foundry Peninsula house on a residential lot `(x, y, hl, hw, rot, height, frontFace)`.
 */
export function foundryHousePlacement(
  x: number,
  y: number,
  hl: number,
  hw: number,
  rot: number,
  height: number,
  h: number,
  frontFace?: FrontFace,
): FoundryHousePlacement | null {
  const spec = chooseFoundryHouse(hl, hw, height, h, frontFace);
  if (!spec) return null;
  const face: FrontFace = frontFace && frontFace !== 'none' ? frontFace : (frac(h * 19.3) < 0.5 ? '+v' : '-v');
  const ux = Math.cos(rot);
  const uy = Math.sin(rot);
  const vx = -uy;
  const vy = ux;
  let fx = vx;
  let fy = vy;
  if (face === '-v') { fx = -vx; fy = -vy; }
  else if (face === '+u') { fx = ux; fy = uy; }
  else if (face === '-u') { fx = -ux; fy = -uy; }

  const longFront = face === '+v' || face === '-v';
  const sideHalf = longFront ? hl : hw;
  const frontHalf = longFront ? hw : hl;
  // Fit the full house bounding box (including porch steps, roof eaves & side chimney) snugly into the footprint.
  const sx = (2 * sideHalf * 1.02) / spec.sx;
  const sz = (2 * frontHalf * 1.02) / spec.sz;
  const targetH =
    spec.id === 'peninsula-two-story-bay'
      ? Math.max(height, 6.2)
      : spec.id === 'peninsula-midcentury-eichler'
        ? Math.min(Math.max(height * 0.86, 4.3), 5.4)
        : Math.min(Math.max(height * 1.02, 4.8), 6.4);
  const sy = targetH / spec.sy;

  // Under library.ts `placement()`, model +X points along (-fy, fx) and model +Z points along (fx, fy).
  // Subtracting the authored bounding-box centre keeps asymmetric chimneys and stoops symmetrically centred.
  const px = x - -fy * (spec.cx * sx) - fx * (spec.cz * sz);
  const py = y - fx * (spec.cx * sx) - fy * (spec.cz * sz);
  const tint = pick(FOUNDRY_WALL_TINTS, frac(h * 29.7));
  return { spec, x: px, y: py, facing: Math.atan2(fy, fx), sx, sy, sz, tint };
}

const HOUSE_WALLS: RGB[] = [
  0xe2d6c3, // warm Peninsula stucco
  0xd2c3ab, // sand beige
  0xeae3d4, // off-white stucco
  0xc9b89e, // warm taupe
  0xd5d8cf, // sage grey-green
  0xc8d2d9, // coastal slate blue
  0xdfcbb3, // soft terracotta cream
  0xe4d9b8, // pale buttercream
  0xcfc8be, // warm putty
  0xd8c9be, // muted rose-sand
].map(rgb);

const HOUSE_ROOFS: RGB[] = [
  0x5a5049, // weathered charcoal-brown shingle
  0x4b4c50, // slate charcoal composition
  0x7a5c4a, // cedar shake brown
  0x9a5b44, // Spanish clay terracotta
  0x63574f, // warm grey-brown shingle
  0x555d66, // cool blue-slate shingle
  0x846854, // toasted almond shingle
].map(rgb);

const TRIM_COLOURS: RGB[] = [0xf2efe8, 0xe8e2d6, 0xf7f5f0, 0xddd7cb].map(rgb);
const DOOR_COLOURS: RGB[] = [0x6e3b2e, 0x2f4858, 0x3f5a47, 0x7c4a2d, 0x4f3b32, 0x7d3232, 0x3b495c].map(rgb);
const CHIMNEY_COLOURS: RGB[] = [0x8b4e3e, 0x9b6652, 0xb8aa9a, 0x7a5748].map(rgb);
const PLINTH_COLOUR = rgb(0x88857e);

const PLINTH_H = 0.36;
const FASCIA_H = 0.16;
const HOUSE_STOREY = 2.85;

function pick<T>(list: readonly T[], h: number): T {
  return list[Math.min(list.length - 1, Math.floor(h * list.length))];
}

function frac(v: number): number {
  return v - Math.floor(v);
}

export function housePalette(h: number): HousePalette {
  const wall = pick(HOUSE_WALLS, h);
  const roof = pick(HOUSE_ROOFS, frac(h * 5.17));
  const trim = pick(TRIM_COLOURS, frac(h * 11.31));
  const door = pick(DOOR_COLOURS, frac(h * 17.73));
  const garage = mix(trim, wall, 0.28);
  const chimney = frac(h * 23.19) < 0.65 ? pick(CHIMNEY_COLOURS, frac(h * 29.41)) : shade(wall, 0.94);
  return { wall, roof, trim, door, garage, chimney, plinth: PLINTH_COLOUR };
}

/** Choose a realistic Peninsula house style from footprint dimensions, height, and repeatable hash. */
export function chooseHouseStyle(hl: number, hw: number, height: number, h: number): HouseStyle {
  if (hl < 2.6 || hw < 2.2 || height < 4.2) return 'shed';
  const r = frac(h * 13.71);
  if (hl >= 5.2 && hw >= 3.8 && r < 0.26) return 'crossGable';
  if (height >= 5.8 && hl >= 4.8 && hw >= 3.2 && r < 0.50) return 'dormerGable';
  if (r < 0.78) return 'hipped';
  if (r < 0.91) return 'craftsman';
  return 'midCentury';
}

interface LocalFrame {
  x: number;
  y: number;
  ux: number;
  uy: number;
  nx: number;
  ny: number;
  at(u: number, v: number): [number, number];
}

function frameOf(x: number, y: number, rot: number): LocalFrame {
  const ux = Math.cos(rot);
  const uy = Math.sin(rot);
  const nx = -uy;
  const ny = ux;
  return {
    x,
    y,
    ux,
    uy,
    nx,
    ny,
    at: (u, v) => [x + ux * u + nx * v, y + uy * u + ny * v],
  };
}

/** Add a local-space textured rectangular wall box (4 vertical walls with integer-storey vertical UVs). */
function texturedWalls(
  b: MeshBuilder,
  f: LocalFrame,
  u0: number,
  u1: number,
  v0: number,
  v1: number,
  h0: number,
  h1: number,
  color: RGB,
  uOffset: number,
  storeys?: number,
): void {
  if (u1 <= u0 || v1 <= v0 || h1 <= h0) return;
  const corners: [number, number][] = [
    f.at(u0, v0),
    f.at(u1, v0),
    f.at(u1, v1),
    f.at(u0, v1),
  ];
  const normals: [number, number][] = [
    [-f.nx, -f.ny],
    [f.ux, f.uy],
    [f.nx, f.ny],
    [-f.ux, -f.uy],
  ];
  const lens = [u1 - u0, v1 - v0, u1 - u0, v1 - v0];
  let run = uOffset;
  // Map wall height to an exact whole number of residential storeys so no window is ever sliced under an eave.
  const wallH = h1 - h0;
  const nStoreys = storeys ?? (wallH >= 4.8 ? Math.round(wallH / HOUSE_STOREY) : 1);
  const tv0 = 0;
  const tv1 = Math.max(1, nStoreys) * HOUSE_STOREY;
  for (let side = 0; side < 4; side += 1) {
    const [ax, ay] = corners[side];
    const [bx, by] = corners[(side + 1) % 4];
    const [nx, ny] = normals[side];
    const len = lens[side];
    const a = b.vertex(ax, ay, h0, nx, ny, 0, color, run, tv0);
    const bb = b.vertex(bx, by, h0, nx, ny, 0, color, run + len, tv0);
    const cc = b.vertex(bx, by, h1, nx, ny, 0, color, run + len, tv1);
    const d = b.vertex(ax, ay, h1, nx, ny, 0, color, run, tv1);
    b.quad(a, bb, cc, d);
    run += len;
  }
}

/** Add a single outward-facing quad on wall v = vWall facing +v (sign=+1) or -v (sign=-1). Zero wasted back faces! */
function frontQuadV(
  b: MeshBuilder,
  f: LocalFrame,
  u0: number,
  u1: number,
  vWall: number,
  sign: 1 | -1,
  h0: number,
  h1: number,
  color: RGB,
): void {
  if (u1 <= u0 || h1 <= h0) return;
  const [ax, ay] = f.at(u0, vWall);
  const [bx, by] = f.at(u1, vWall);
  const nx = f.nx * sign;
  const ny = f.ny * sign;
  const a = b.vertex(ax, ay, h0, nx, ny, 0, color);
  const bb = b.vertex(bx, by, h0, nx, ny, 0, color);
  const cc = b.vertex(bx, by, h1, nx, ny, 0, color);
  const d = b.vertex(ax, ay, h1, nx, ny, 0, color);
  if (sign > 0) b.quad(bb, a, d, cc);
  else b.quad(a, bb, cc, d);
}

/** Add a single outward-facing quad on wall u = uWall facing +u (sign=+1) or -u (sign=-1). */
function frontQuadU(
  b: MeshBuilder,
  f: LocalFrame,
  uWall: number,
  sign: 1 | -1,
  v0: number,
  v1: number,
  h0: number,
  h1: number,
  color: RGB,
): void {
  if (v1 <= v0 || h1 <= h0) return;
  const [ax, ay] = f.at(uWall, v0);
  const [bx, by] = f.at(uWall, v1);
  const nx = f.ux * sign;
  const ny = f.uy * sign;
  const a = b.vertex(ax, ay, h0, nx, ny, 0, color);
  const bb = b.vertex(bx, by, h0, nx, ny, 0, color);
  const cc = b.vertex(bx, by, h1, nx, ny, 0, color);
  const d = b.vertex(ax, ay, h1, nx, ny, 0, color);
  if (sign > 0) b.quad(a, bb, cc, d);
  else b.quad(bb, a, d, cc);
}

/** Add 4 vertical perimeter walls (no hidden top or bottom face) for plinths and fascia. */
function localSides(
  b: MeshBuilder,
  f: LocalFrame,
  u0: number,
  u1: number,
  v0: number,
  v1: number,
  h0: number,
  h1: number,
  sideColor: RGB,
  includeBottom = false,
): void {
  if (u1 <= u0 || v1 <= v0 || h1 <= h0) return;
  const p0 = f.at(u0, v0);
  const p1 = f.at(u1, v0);
  const p2 = f.at(u1, v1);
  const p3 = f.at(u0, v1);
  const corners = [p0, p1, p2, p3];
  const normals: [number, number][] = [
    [-f.nx, -f.ny],
    [f.ux, f.uy],
    [f.nx, f.ny],
    [-f.ux, -f.uy],
  ];
  for (let s = 0; s < 4; s += 1) {
    const [ax, ay] = corners[s];
    const [bx, by] = corners[(s + 1) % 4];
    const [nx, ny] = normals[s];
    const a = b.vertex(ax, ay, h0, nx, ny, 0, sideColor);
    const bb = b.vertex(bx, by, h0, nx, ny, 0, sideColor);
    const cc = b.vertex(bx, by, h1, nx, ny, 0, sideColor);
    const d = b.vertex(ax, ay, h1, nx, ny, 0, sideColor);
    b.quad(a, bb, cc, d);
  }
  if (includeBottom) {
    const bot = shade(sideColor, 0.72);
    const b0 = b.vertex(p0[0], p0[1], h0, 0, 0, -1, bot);
    const b1 = b.vertex(p1[0], p1[1], h0, 0, 0, -1, bot);
    const b2 = b.vertex(p2[0], p2[1], h0, 0, 0, -1, bot);
    const b3 = b.vertex(p3[0], p3[1], h0, 0, 0, -1, bot);
    b.quad(b3, b2, b1, b0);
  }
}

/** Add a solid matte box in the house's local (u, v, h) frame. */
function localBox(
  b: MeshBuilder,
  f: LocalFrame,
  u0: number,
  u1: number,
  v0: number,
  v1: number,
  h0: number,
  h1: number,
  sideColor: RGB,
  topColor = sideColor,
  includeBottom = false,
): void {
  if (u1 <= u0 || v1 <= v0 || h1 <= h0) return;
  const p0 = f.at(u0, v0);
  const p1 = f.at(u1, v0);
  const p2 = f.at(u1, v1);
  const p3 = f.at(u0, v1);
  const corners = [p0, p1, p2, p3];
  const normals: [number, number][] = [
    [-f.nx, -f.ny],
    [f.ux, f.uy],
    [f.nx, f.ny],
    [-f.ux, -f.uy],
  ];
  for (let s = 0; s < 4; s += 1) {
    const [ax, ay] = corners[s];
    const [bx, by] = corners[(s + 1) % 4];
    const [nx, ny] = normals[s];
    const a = b.vertex(ax, ay, h0, nx, ny, 0, sideColor);
    const bb = b.vertex(bx, by, h0, nx, ny, 0, sideColor);
    const cc = b.vertex(bx, by, h1, nx, ny, 0, sideColor);
    const d = b.vertex(ax, ay, h1, nx, ny, 0, sideColor);
    b.quad(a, bb, cc, d);
  }
  // Top face (+Z).
  const t0 = b.vertex(p0[0], p0[1], h1, 0, 0, 1, topColor);
  const t1 = b.vertex(p1[0], p1[1], h1, 0, 0, 1, topColor);
  const t2 = b.vertex(p2[0], p2[1], h1, 0, 0, 1, topColor);
  const t3 = b.vertex(p3[0], p3[1], h1, 0, 0, 1, topColor);
  b.quad(t0, t1, t2, t3);
  if (includeBottom) {
    const bot = shade(sideColor, 0.72);
    const b0 = b.vertex(p0[0], p0[1], h0, 0, 0, -1, bot);
    const b1 = b.vertex(p1[0], p1[1], h0, 0, 0, -1, bot);
    const b2 = b.vertex(p2[0], p2[1], h0, 0, 0, -1, bot);
    const b3 = b.vertex(p3[0], p3[1], h0, 0, 0, -1, bot);
    b.quad(b3, b2, b1, b0);
  }
}

/** Add a flat textured shingle roof slope quad (a->b along eave, d->c along ridge) with true slope UVs. */
function roofQuad(
  b: MeshBuilder,
  a: [number, number, number],
  bb: [number, number, number],
  c: [number, number, number],
  d: [number, number, number],
  color: RGB,
): void {
  const e1x = bb[0] - a[0], e1y = bb[1] - a[1], e1z = bb[2] - a[2];
  const e2x = d[0] - a[0], e2y = d[1] - a[1], e2z = d[2] - a[2];
  let nx = e1y * e2z - e1z * e2y;
  let ny = e1z * e2x - e1x * e2z;
  let nz = e1x * e2y - e1y * e2x;
  const nLen = Math.hypot(nx, ny, nz);
  if (nLen < 1e-6) return;
  nx /= nLen;
  ny /= nLen;
  nz /= nLen;
  // Ensure upward-facing normal (+Z).
  const flip = nz < 0;
  if (flip) {
    nx = -nx;
    ny = -ny;
    nz = -nz;
  }
  const eaveLen = Math.hypot(e1x, e1y, e1z);
  const ux = e1x / Math.max(1e-6, eaveLen);
  const uy = e1y / Math.max(1e-6, eaveLen);
  // Project c and d along the eave tangent for clean horizontal shingle rows even on trapezoid hips.
  const uD = (d[0] - a[0]) * ux + (d[1] - a[1]) * uy;
  const uC = (c[0] - a[0]) * ux + (c[1] - a[1]) * uy;
  const slopeRun = Math.hypot(e2x - uD * ux, e2y - uD * uy, e2z);
  const va = b.vertex(a[0], a[1], a[2], nx, ny, nz, color, 0, 0);
  const vb = b.vertex(bb[0], bb[1], bb[2], nx, ny, nz, color, eaveLen, 0);
  const vc = b.vertex(c[0], c[1], c[2], nx, ny, nz, color, uC, slopeRun);
  const vd = b.vertex(d[0], d[1], d[2], nx, ny, nz, color, uD, slopeRun);
  if (!flip) b.quad(va, vb, vc, vd);
  else b.quad(va, vd, vc, vb);
}

/** Add a triangular shingle roof slope (a->b along eave, apex at p) with horizontal shingle UVs. */
function roofTri(
  b: MeshBuilder,
  a: [number, number, number],
  bb: [number, number, number],
  p: [number, number, number],
  color: RGB,
): void {
  const e1x = bb[0] - a[0], e1y = bb[1] - a[1], e1z = bb[2] - a[2];
  const e2x = p[0] - a[0], e2y = p[1] - a[1], e2z = p[2] - a[2];
  let nx = e1y * e2z - e1z * e2y;
  let ny = e1z * e2x - e1x * e2z;
  let nz = e1x * e2y - e1y * e2x;
  const nLen = Math.hypot(nx, ny, nz);
  if (nLen < 1e-6) return;
  nx /= nLen;
  ny /= nLen;
  nz /= nLen;
  const flip = nz < 0;
  if (flip) {
    nx = -nx;
    ny = -ny;
    nz = -nz;
  }
  const eaveLen = Math.hypot(e1x, e1y, e1z);
  const ux = e1x / Math.max(1e-6, eaveLen);
  const uy = e1y / Math.max(1e-6, eaveLen);
  const uP = (p[0] - a[0]) * ux + (p[1] - a[1]) * uy;
  const slopeRun = Math.hypot(e2x - uP * ux, e2y - uP * uy, e2z);
  const va = b.vertex(a[0], a[1], a[2], nx, ny, nz, color, 0, 0);
  const vb = b.vertex(bb[0], bb[1], bb[2], nx, ny, nz, color, eaveLen, 0);
  const vp = b.vertex(p[0], p[1], p[2], nx, ny, nz, color, uP, slopeRun);
  if (!flip) b.tri(va, vb, vp);
  else b.tri(va, vp, vb);
}

/** Add crisp eave fascia band + shadowed soffit underneath a rectangular roof overhang (no buried top face). */
function eaveRim(
  trim: MeshBuilder,
  f: LocalFrame,
  u0: number,
  u1: number,
  v0: number,
  v1: number,
  eave: number,
  trimColor: RGB,
): void {
  localSides(trim, f, u0, u1, v0, v1, eave - FASCIA_H, eave + 0.01, trimColor, true);
}

/** Add a brick or stucco chimney with concrete crown cap on a roof slope (12 tris total). */
function addChimney(
  trim: MeshBuilder,
  f: LocalFrame,
  u: number,
  v: number,
  baseH: number,
  topH: number,
  chimneyColor: RGB,
): void {
  const halfU = 0.34;
  const halfV = 0.28;
  localSides(trim, f, u - halfU, u + halfU, v - halfV, v + halfV, baseH, topH, chimneyColor);
  const cap = rgb(0xc8c4bc);
  localBox(trim, f, u - halfU - 0.05, u + halfU + 0.05, v - halfV - 0.05, v + halfV + 0.05, topH, topH + 0.12, cap, rgb(0x52555a));
}

/** Add a front entry door, frame, stoop, and optional awning on wall v = vWall (18 tris total vs 42). */
function addEntryDoor(
  trim: MeshBuilder,
  f: LocalFrame,
  uCenter: number,
  vWall: number,
  sign: 1 | -1,
  eave: number,
  pal: HousePalette,
  withAwning: boolean,
  maxProj = 0.34,
): void {
  const doorTop = Math.min(eave - 0.25, PLINTH_H + 2.08);
  if (doorTop <= PLINTH_H + 1.4) return;
  // Crisp flush door casing & painted door leaf (2 outward quads = 4 tris, proud by 3 & 5 cm).
  frontQuadV(trim, f, uCenter - 0.62, uCenter + 0.62, vWall + sign * 0.03, sign, PLINTH_H, doorTop + 0.1, pal.trim);
  frontQuadV(trim, f, uCenter - 0.48, uCenter + 0.48, vWall + sign * 0.055, sign, PLINTH_H + 0.02, doorTop, pal.door);
  // Concrete front stoop (stays within overhang envelope).
  const stoop = Math.min(0.26, maxProj);
  const stepA = sign > 0 ? vWall : vWall - stoop;
  const stepB = sign > 0 ? vWall + stoop : vWall;
  localBox(trim, f, uCenter - 0.72, uCenter + 0.72, stepA, stepB, 0, PLINTH_H, shade(pal.plinth, 1.08));
  if (withAwning && eave >= doorTop + 0.35) {
    const aw = Math.min(0.32, maxProj);
    const awA = sign > 0 ? vWall : vWall - aw;
    const awB = sign > 0 ? vWall + aw : vWall;
    localBox(trim, f, uCenter - 0.85, uCenter + 0.85, awA, awB, doorTop + 0.12, doorTop + 0.24, pal.trim, pal.roof, true);
  }
}

/** Add a panelled residential roll-up garage door with top transom glass on wall v = vWall (6 tris total vs 60!). */
function addGarageDoor(
  trim: MeshBuilder,
  f: LocalFrame,
  uCenter: number,
  halfSpan: number,
  vWall: number,
  sign: 1 | -1,
  eave: number,
  pal: HousePalette,
): void {
  const top = Math.min(eave - 0.3, 2.28);
  if (top < 1.85 || halfSpan < 1.05) return;
  // Frame trim + sectional door face + upper transom window strip (3 outward quads = 6 tris).
  frontQuadV(trim, f, uCenter - halfSpan - 0.12, uCenter + halfSpan + 0.12, vWall + sign * 0.03, sign, 0.02, top + 0.12, pal.trim);
  frontQuadV(trim, f, uCenter - halfSpan, uCenter + halfSpan, vWall + sign * 0.055, sign, 0.04, top, pal.garage);
  frontQuadV(trim, f, uCenter - halfSpan + 0.22, uCenter + halfSpan - 0.22, vWall + sign * 0.075, sign, top - 0.36, top - 0.12, rgb(0x36434f));
}

/** Add a gable end triangle plus a louvered attic vent on wall u = uEnd (5 tris total vs 21). */
function addGableTriangle(
  trim: MeshBuilder,
  f: LocalFrame,
  uEnd: number,
  sign: 1 | -1,
  v0: number,
  v1: number,
  eave: number,
  top: number,
  wall: RGB,
  trimColor: RGB,
): void {
  const vm = (v0 + v1) / 2;
  const [lx, ly] = f.at(uEnd, v1);
  const [rx, ry] = f.at(uEnd, v0);
  const [px, py] = f.at(uEnd, vm);
  const nx = f.ux * sign;
  const ny = f.uy * sign;
  const l = trim.vertex(lx, ly, eave, nx, ny, 0, wall);
  const r = trim.vertex(rx, ry, eave, nx, ny, 0, wall);
  const p = trim.vertex(px, py, top, nx, ny, 0, wall);
  if (sign === 1) trim.tri(r, l, p);
  else trim.tri(l, r, p);
  // Flush louvered attic vent in the gable peak when tall enough (2 quads = 4 tris, drawn on detail).
  const rise = top - eave;
  if (rise >= 1.25) {
    const vH = eave + rise * 0.45;
    frontQuadU(trim, f, uEnd + sign * 0.03, sign, vm - 0.34, vm + 0.34, vH, vH + 0.36, trimColor);
    frontQuadU(trim, f, uEnd + sign * 0.055, sign, vm - 0.26, vm + 0.26, vH + 0.06, vH + 0.3, rgb(0x4a4d52));
  }
}

/** Add a 3D gabled roof dormer emerging cleanly from the +v roof slope with a centred window. */
function addDormer(
  builders: HouseBuilders,
  f: LocalFrame,
  uCenter: number,
  vWall: number,
  vBack: number,
  baseH: number,
  dormerEave: number,
  dormerPeak: number,
  pal: HousePalette,
  bayIndex: number,
): void {
  const hwD = 0.96;
  // Dormer side cheeks (matte wall siding).
  localBox(builders.trim, f, uCenter - hwD, uCenter + hwD, vBack, vWall - 0.02, baseH, dormerEave, pal.wall);
  // Centred glazed front wall on houseWalls so the dormer window is always centred and glows at night.
  const uBayCenter = (bayIndex % 8) * 3.2 + 1.6;
  const pL = f.at(uCenter + hwD, vWall);
  const pR = f.at(uCenter - hwD, vWall);
  const a = builders.houseWalls.vertex(pL[0], pL[1], baseH, f.nx, f.ny, 0, pal.wall, uBayCenter - hwD, 0.88);
  const bb = builders.houseWalls.vertex(pR[0], pR[1], baseH, f.nx, f.ny, 0, pal.wall, uBayCenter + hwD, 0.88);
  const cc = builders.houseWalls.vertex(pR[0], pR[1], dormerEave, f.nx, f.ny, 0, pal.wall, uBayCenter + hwD, 2.38);
  const d = builders.houseWalls.vertex(pL[0], pL[1], dormerEave, f.nx, f.ny, 0, pal.wall, uBayCenter - hwD, 2.38);
  builders.houseWalls.quad(a, bb, cc, d);
  // Dormer front gable triangle.
  const [ax, ay] = f.at(uCenter - hwD, vWall);
  const [bx, by] = f.at(uCenter + hwD, vWall);
  const [px, py] = f.at(uCenter, vWall);
  const va = builders.trim.vertex(ax, ay, dormerEave, f.nx, f.ny, 0, pal.trim);
  const vb = builders.trim.vertex(bx, by, dormerEave, f.nx, f.ny, 0, pal.trim);
  const vp = builders.trim.vertex(px, py, dormerPeak, f.nx, f.ny, 0, pal.trim);
  builders.trim.tri(vb, va, vp);
  // Pitched shingled dormer roof with 0.16 m eaves.
  const over = 0.16;
  const fl = f.at(uCenter - hwD - over, vWall + over);
  const fr = f.at(uCenter + hwD + over, vWall + over);
  const bl = f.at(uCenter - hwD - over, vBack);
  const br = f.at(uCenter + hwD + over, vBack);
  const rf = f.at(uCenter, vWall + over);
  const rb = f.at(uCenter, vBack);
  roofQuad(builders.roofs, [fl[0], fl[1], dormerEave], [bl[0], bl[1], dormerEave], [rb[0], rb[1], dormerPeak], [rf[0], rf[1], dormerPeak], pal.roof);
  roofQuad(builders.roofs, [br[0], br[1], dormerEave], [fr[0], fr[1], dormerEave], [rf[0], rf[1], dormerPeak], [rb[0], rb[1], dormerPeak], pal.roof);
}

/** Build a realistic pitched roof (hipped, gable, or jerkinhead) over [u0..u1] x [v0..v1] with overhang `over`. */
function addPitchedRoof(
  builders: HouseBuilders,
  f: LocalFrame,
  u0: number,
  u1: number,
  v0: number,
  v1: number,
  eave: number,
  rise: number,
  over: number,
  kind: 'hipped' | 'gable' | 'jerkinhead',
  pal: HousePalette,
): void {
  const top = eave + rise;
  const L0 = u0 - over;
  const L1 = u1 + over;
  const W0 = v0 - over;
  const W1 = v1 + over;
  const vm = (v0 + v1) / 2;
  const halfU = (u1 - u0) / 2;
  const halfV = (v1 - v0) / 2;

  // Fascia trim + shadowed soffit under the eaves (non-shadowing detail buffer when provided).
  eaveRim(builders.detail ?? builders.trim, f, L0, L1, W0, W1, eave, pal.trim);

  if (kind === 'hipped') {
    const inset = Math.min(halfU, halfV * 0.85);
    const ru0 = (u0 + u1) / 2 - Math.max(0, halfU - inset);
    const ru1 = (u0 + u1) / 2 + Math.max(0, halfU - inset);
    const a0 = f.at(L0, W0);
    const a1 = f.at(L1, W0);
    const a2 = f.at(L1, W1);
    const a3 = f.at(L0, W1);
    const r0 = f.at(ru0, vm);
    const r1 = f.at(ru1, vm);
    if (ru1 - ru0 > 0.15) {
      roofQuad(builders.roofs, [a0[0], a0[1], eave], [a1[0], a1[1], eave], [r1[0], r1[1], top], [r0[0], r0[1], top], pal.roof);
      roofQuad(builders.roofs, [a2[0], a2[1], eave], [a3[0], a3[1], eave], [r0[0], r0[1], top], [r1[0], r1[1], top], pal.roof);
    } else {
      roofTri(builders.roofs, [a0[0], a0[1], eave], [a1[0], a1[1], eave], [r0[0], r0[1], top], pal.roof);
      roofTri(builders.roofs, [a2[0], a2[1], eave], [a3[0], a3[1], eave], [r0[0], r0[1], top], pal.roof);
    }
    roofTri(builders.roofs, [a1[0], a1[1], eave], [a2[0], a2[1], eave], [r1[0], r1[1], top], pal.roof);
    roofTri(builders.roofs, [a3[0], a3[1], eave], [a0[0], a0[1], eave], [r0[0], r0[1], top], pal.roof);
    return;
  }

  if (kind === 'jerkinhead' && halfU > 2.2) {
    // Watertight clipped-gable Craftsman roof: two main slopes taper cleanly to the clipped hip bevels.
    const tClip = 0.62;
    const clipLen = Math.min(1.15, halfU * 0.22);
    const clipH = eave + rise * tClip;
    const ru0 = u0 + clipLen;
    const ru1 = u1 - clipLen;
    const halfWOver = (W1 - W0) / 2;
    const clipHalfV = halfWOver * (1 - tClip);
    const a0 = f.at(L0, W0);
    const a1 = f.at(L1, W0);
    const a2 = f.at(L1, W1);
    const a3 = f.at(L0, W1);
    const r0 = f.at(ru0, vm);
    const r1 = f.at(ru1, vm);
    // Exact hip-to-gable junction points on the two main slope planes (zero floating ears!).
    const c0a = f.at(L0, vm - clipHalfV);
    const c0b = f.at(L0, vm + clipHalfV);
    const c1a = f.at(L1, vm - clipHalfV);
    const c1b = f.at(L1, vm + clipHalfV);
    // Lower side slope strips (full length L0..L1 up to clipH) + upper trapezoid slopes (c0..c1 up to ridge r0..r1).
    roofQuad(builders.roofs, [a0[0], a0[1], eave], [a1[0], a1[1], eave], [c1a[0], c1a[1], clipH], [c0a[0], c0a[1], clipH], pal.roof);
    roofQuad(builders.roofs, [c0a[0], c0a[1], clipH], [c1a[0], c1a[1], clipH], [r1[0], r1[1], top], [r0[0], r0[1], top], pal.roof);
    roofQuad(builders.roofs, [a2[0], a2[1], eave], [a3[0], a3[1], eave], [c0b[0], c0b[1], clipH], [c1b[0], c1b[1], clipH], pal.roof);
    roofQuad(builders.roofs, [c1b[0], c1b[1], clipH], [c0b[0], c0b[1], clipH], [r0[0], r0[1], top], [r1[0], r1[1], top], pal.roof);
    // Clipped hip end triangles meeting the exact upper edges!
    roofTri(builders.roofs, [c1a[0], c1a[1], clipH], [c1b[0], c1b[1], clipH], [r1[0], r1[1], top], pal.roof);
    roofTri(builders.roofs, [c0b[0], c0b[1], clipH], [c0a[0], c0a[1], clipH], [r0[0], r0[1], top], pal.roof);
    // Trapezoidal clipped gable walls on both ends.
    const wallClipHalfV = halfV * (1 - tClip);
    for (const [uEnd, sign] of [[u1, 1], [u0, -1]] as const) {
      const p0 = f.at(uEnd, v0);
      const p1 = f.at(uEnd, v1);
      const p2 = f.at(uEnd, vm + wallClipHalfV);
      const p3 = f.at(uEnd, vm - wallClipHalfV);
      const nx = f.ux * sign, ny = f.uy * sign;
      const va = builders.trim.vertex(p0[0], p0[1], eave, nx, ny, 0, pal.wall);
      const vb = builders.trim.vertex(p1[0], p1[1], eave, nx, ny, 0, pal.wall);
      const vc = builders.trim.vertex(p2[0], p2[1], clipH, nx, ny, 0, pal.wall);
      const vd = builders.trim.vertex(p3[0], p3[1], clipH, nx, ny, 0, pal.wall);
      if (sign === 1) builders.trim.quad(va, vb, vc, vd);
      else builders.trim.quad(vb, va, vd, vc);
    }
    return;
  }

  // Classic gable roof with two slopes + gable triangles.
  const a0 = f.at(L0, W0);
  const a1 = f.at(L1, W0);
  const a2 = f.at(L1, W1);
  const a3 = f.at(L0, W1);
  const r0 = f.at(L0, vm);
  const r1 = f.at(L1, vm);
  roofQuad(builders.roofs, [a0[0], a0[1], eave], [a1[0], a1[1], eave], [r1[0], r1[1], top], [r0[0], r0[1], top], pal.roof);
  roofQuad(builders.roofs, [a2[0], a2[1], eave], [a3[0], a3[1], eave], [r0[0], r0[1], top], [r1[0], r1[1], top], pal.roof);
  addGableTriangle(builders.trim, f, u1, 1, v0, v1, eave, top, pal.wall, pal.trim);
  addGableTriangle(builders.trim, f, u0, -1, v0, v1, eave, top, pal.wall, pal.trim);
}

/**
 * Exact entry-door and attached-garage anchor offsets along the street-parallel `side` axis
 * (right-handed: side x front = +1), shared by `buildDetailedHouse` and `buildResidentialYards`
 * so driveways and front walkways connect seamlessly to each house's actual doors.
 */
export function houseFrontAnchors(
  hl: number,
  hw: number,
  height: number,
  h: number,
  frontFace: FrontFace,
  useFoundry = false,
): HouseFrontAnchors {
  if (frontFace === 'none') {
    return { doorSide: null, garageSide: null, garageHalf: 0 };
  }
  const longFront = frontFace === '+v' || frontFace === '-v';
  const sideHalf = longFront ? hl : hw;

  if (useFoundry) {
    const spec = chooseFoundryHouse(hl, hw, height, h, frontFace);
    if (spec) {
      // Model +X points along -side, so authored X maps to -(x - cx) * scaleX along the lot's side axis.
      const sx = (2 * sideHalf * 1.02) / spec.sx;
      const doorSide = Math.max(-sideHalf + 0.6, Math.min(sideHalf - 0.6, -(spec.doorX - spec.cx) * sx));
      const garageSide =
        spec.garageX !== null
          ? Math.max(-sideHalf + 1.1, Math.min(sideHalf - 1.1, -(spec.garageX - spec.cx) * sx))
          : null;
      const garageHalf = spec.garageX !== null ? Math.min(2.25, spec.garageHalf * sx) : 0;
      return { doorSide, garageSide, garageHalf };
    }
  }

  const style = chooseHouseStyle(hl, hw, height, h);
  if (style === 'shed') {
    return { doorSide: null, garageSide: null, garageHalf: 0 };
  }

  if (style === 'crossGable' && longFront) {
    const wingSplit = hl * 0.14;
    const wingHalf = (hl - wingSplit) / 2;
    return {
      doorSide: (-hl + wingSplit) / 2,
      garageSide: (wingSplit + hl) / 2,
      garageHalf: Math.min(2.15, wingHalf * 0.72),
    };
  }

  if (sideHalf < 3.0) {
    return { doorSide: 0, garageSide: null, garageHalf: 0 };
  }
  const garageSign = frac(h * 27.3) < 0.5 ? 1 : -1;
  const garageHalf = Math.min(2.1, Math.max(1.18, sideHalf * 0.34));
  const garageSide = garageSign * (sideHalf - garageHalf - Math.min(0.65, sideHalf * 0.12));
  const doorSide = -garageSign * Math.min(sideHalf - 0.95, Math.max(1.05, sideHalf * 0.38));
  return { doorSide, garageSide, garageHalf };
}

/** Local frame whose +v axis points outward through `frontFace` and +u axis matches `side`. */
function doorFrameOf(x: number, y: number, rot: number, frontFace: FrontFace): LocalFrame {
  if (frontFace === '-v') return frameOf(x, y, rot + Math.PI);
  if (frontFace === '+u') return frameOf(x, y, rot - Math.PI / 2);
  if (frontFace === '-u') return frameOf(x, y, rot + Math.PI / 2);
  return frameOf(x, y, rot);
}

/**
 * Build one detailed 3D residential house strictly inside its (hl, hw) footprint + modest roof eave.
 * Expects `hl >= hw` (ridge along local u-axis). `frontFace` aligns entry & garage doors to the street.
 */
export function buildDetailedHouse(
  builders: HouseBuilders,
  x: number,
  y: number,
  hl: number,
  hw: number,
  rot: number,
  height: number,
  h: number,
  frontFace?: FrontFace,
): HouseStyle {
  const face: FrontFace = frontFace ?? (frac(h * 19.3) < 0.5 ? '+v' : '-v');
  const longFront = face === '+v' || face === '-v';
  const f = frameOf(x, y, rot);
  const df = doorFrameOf(x, y, rot, face);
  const frontWallDist = longFront ? hw : hl;
  const pal = housePalette(h);
  const style = chooseHouseStyle(hl, hw, height, h);
  const anchors = houseFrontAnchors(hl, hw, height, h, face);
  const uOffset = Math.floor(frac(h * 31.7) * 8) * 3.2;
  const over = Math.min(0.34, Math.min(hl, hw) * 0.14);
  const det = builders.detail ?? builders.trim;

  if (style === 'shed') {
    const rise = Math.min(1.4, hw * 0.55);
    const eave = Math.max(2.0, height - rise);
    localSides(det, f, -hl, hl, -hw, hw, 0, 0.22, pal.plinth);
    texturedWalls(builders.houseWalls, f, -hl, hl, -hw, hw, 0.22, eave, pal.wall, uOffset, 1);
    addPitchedRoof(builders, f, -hl, hl, -hw, hw, eave, rise, over, frac(h * 7.1) < 0.5 ? 'gable' : 'hipped', pal);
    return style;
  }

  if (style === 'midCentury') {
    // Bay Area Mid-Century Modern / Spanish stucco flat-roof home with stepped clerestory monitor.
    const mainH = Math.max(3.2, height - 0.75);
    localSides(det, f, -hl, hl, -hw, hw, 0, PLINTH_H, pal.plinth);
    texturedWalls(builders.houseWalls, f, -hl, hl, -hw, hw, PLINTH_H, mainH, pal.wall, uOffset);
    // Cantilevered fascia slab + parapet coping.
    eaveRim(det, f, -hl - over, hl + over, -hw - over, hw + over, mainH, pal.trim);
    localBox(builders.trim, f, -hl, hl, -hw, hw, mainH, mainH + 0.32, shade(pal.wall, 0.92), shade(pal.roof, 1.1));
    // Raised central clerestory pop-up volume with glowing windows at night.
    const clU = hl * 0.52;
    const clV = hw * 0.52;
    const clTop = mainH + 1.05;
    texturedWalls(builders.houseWalls, f, -clU, clU, -clV, clV, mainH + 0.2, clTop, shade(pal.wall, 0.96), uOffset + 3.2, 1);
    localBox(builders.trim, f, -clU - 0.22, clU + 0.22, -clV - 0.22, clV + 0.22, clTop - FASCIA_H, clTop + 0.02, pal.trim, shade(pal.trim, 0.9), true);
    if (anchors.doorSide !== null) addEntryDoor(det, df, anchors.doorSide, frontWallDist, 1, mainH, pal, true, over);
    if (anchors.garageSide !== null) addGarageDoor(det, df, anchors.garageSide, anchors.garageHalf, frontWallDist, 1, mainH, pal);
    return style;
  }

  if (style === 'crossGable' && longFront) {
    // Real L-wing cross-gable Peninsula ranch strictly inside [-hl..hl] x [-hw..hw].
    // Built in `df` (+v always points to the street, +u is `side`), so the forward wing & porch match `anchors`.
    const setback = Math.min(0.75, hw * 0.2);
    const wingSplit = hl * 0.14; // forward gable occupies [wingSplit..hl], main recessed wing covers [-hl..hl]
    const rise = Math.min(2.3, hw * 0.65);
    const eave = Math.max(2.9, height - rise);
    const mainV0 = -hw;
    const mainV1 = hw - setback;

    // Concrete foundation plinth for main wing + forward garage/living wing.
    localSides(det, df, -hl, hl, mainV0, mainV1, 0, PLINTH_H, pal.plinth);
    localSides(det, df, wingSplit, hl, -hw, hw, 0, PLINTH_H, pal.plinth);
    // Recessed covered front porch slab inside the footprint!
    localBox(det, df, -hl + 0.2, wingSplit, mainV1, hw, 0, PLINTH_H, shade(pal.plinth, 1.08));

    // Textured residential walls for both intersecting volumes.
    texturedWalls(builders.houseWalls, df, -hl, hl, mainV0, mainV1, PLINTH_H, eave, pal.wall, uOffset);
    texturedWalls(builders.houseWalls, df, wingSplit, hl, -hw, hw, PLINTH_H, eave, pal.wall, uOffset + 6.4);

    // Main pitched gable roof spanning full [-hl..hl].
    addPitchedRoof(builders, df, -hl, hl, mainV0, mainV1, eave, rise, over, 'gable', pal);

    // Perpendicular cross-gable roof over the forward wing [wingSplit..hl] x [mainVm..hw].
    const wingU0 = wingSplit;
    const wingU1 = hl;
    const wingUm = (wingU0 + wingU1) / 2;
    const wingHalf = (wingU1 - wingU0) / 2;
    const wingRise = Math.min(rise * 0.92, wingHalf * 0.72);
    const wingTop = eave + wingRise;
    const wU0 = wingU0 - over * 0.5;
    const wU1 = wingU1 + over;
    const wVFront = hw + over;
    const wVBack = (mainV0 + mainV1) / 2;
    eaveRim(det, df, wU0, wU1, mainV1, wVFront, eave, pal.trim);
    const fl = df.at(wU0, wVFront);
    const fr = df.at(wU1, wVFront);
    const bl = df.at(wU0, wVBack);
    const br = df.at(wU1, wVBack);
    const rf = df.at(wingUm, wVFront);
    const rb = df.at(wingUm, wVBack);
    roofQuad(builders.roofs, [fl[0], fl[1], eave], [bl[0], bl[1], eave], [rb[0], rb[1], wingTop], [rf[0], rf[1], wingTop], pal.roof);
    roofQuad(builders.roofs, [br[0], br[1], eave], [fr[0], fr[1], eave], [rf[0], rf[1], wingTop], [rb[0], rb[1], wingTop], pal.roof);
    // Cross-gable front triangle.
    const gl = df.at(wingU0, hw);
    const gr = df.at(wingU1, hw);
    const gp = df.at(wingUm, hw);
    const vgl = builders.trim.vertex(gl[0], gl[1], eave, df.nx, df.ny, 0, pal.wall);
    const vgr = builders.trim.vertex(gr[0], gr[1], eave, df.nx, df.ny, 0, pal.wall);
    const vgp = builders.trim.vertex(gp[0], gp[1], wingTop, df.nx, df.ny, 0, pal.wall);
    builders.trim.tri(vgr, vgl, vgp);

    // Porch roof slab + two slender white porch columns inside the setback nook.
    const porchCoverH = Math.min(eave, 2.75);
    localBox(det, df, -hl, wingSplit, mainV1, hw, porchCoverH - 0.14, porchCoverH, pal.trim, pal.roof, true);
    const colV = hw - 0.14;
    for (const colU of [-hl + 0.24, wingSplit - 0.24]) {
      localSides(det, df, colU - 0.08, colU + 0.08, colV - 0.08, colV + 0.08, PLINTH_H, porchCoverH - 0.14, pal.trim);
    }

    // Front entry door inside covered porch + garage door on forward gable wing.
    if (anchors.doorSide !== null) addEntryDoor(det, df, anchors.doorSide, mainV1, 1, porchCoverH, pal, false, over);
    if (anchors.garageSide !== null) addGarageDoor(det, df, anchors.garageSide, anchors.garageHalf, hw, 1, eave, pal);
    if (frac(h * 41.3) < 0.72) {
      addChimney(builders.trim, df, -hl * 0.45, -hw * 0.35, eave, eave + rise + 0.75, pal.chimney);
    }
    return style;
  }

  // Hipped, Craftsman (jerkinhead), Dormer-Gable, or front-gable Peninsula home (short side facing street).
  const rise = Math.min(2.45, hw * (style === 'dormerGable' || style === 'crossGable' ? 0.72 : 0.62));
  const eave = Math.max(2.95, height - rise);

  // Foundation plinth + textured residential walls.
  localSides(det, f, -hl, hl, -hw, hw, 0, PLINTH_H, pal.plinth);
  texturedWalls(builders.houseWalls, f, -hl, hl, -hw, hw, PLINTH_H, eave, pal.wall, uOffset);

  const roofKind = style === 'hipped' ? 'hipped' : style === 'craftsman' ? 'jerkinhead' : 'gable';
  addPitchedRoof(builders, f, -hl, hl, -hw, hw, eave, rise, over, roofKind, pal);

  // Add 1 or 2 real 3D gabled roof dormers on dormerGable homes (on the street slope when long-front, or sunny side slope).
  if (style === 'dormerGable' && rise >= 1.55) {
    const count = hl >= 7.2 ? 2 : 1;
    const dormerSign: 1 | -1 = face === '-v' ? -1 : face === '+v' ? 1 : frac(h * 19.3) < 0.5 ? 1 : -1;
    const dBase = eave + rise * 0.1;
    const dEave = eave + rise * 0.78;
    const dPeak = eave + rise * 1.02;
    const uList = count === 2 ? [-hl * 0.38, hl * 0.38] : [0];
    const baseBay = Math.floor(frac(h * 31.7) * 8);
    for (let k = 0; k < uList.length; k += 1) {
      const du = uList[k];
      if (dormerSign > 0) {
        addDormer(builders, f, du, hw * 0.62, 0, dBase, dEave, dPeak, pal, baseBay + k);
      } else {
        const flipped = frameOf(x, y, rot + Math.PI);
        addDormer(builders, flipped, -du, hw * 0.62, 0, dBase, dEave, dPeak, pal, baseBay + k);
      }
    }
  }

  // Front entry door + awning and attached garage door right on the street-facing wall!
  if (anchors.doorSide !== null) addEntryDoor(det, df, anchors.doorSide, frontWallDist, 1, eave, pal, true, over);
  if (anchors.garageSide !== null) addGarageDoor(det, df, anchors.garageSide, anchors.garageHalf, frontWallDist, 1, eave, pal);

  // Brick/stucco chimney on ~70% of homes, kept toward the rear slope away from street front.
  if (frac(h * 37.9) < 0.7) {
    const cu = longFront ? (frac(h * 43.1) - 0.5) * hl * 0.8 : (face === '+u' ? -1 : 1) * hl * 0.36;
    const cv = longFront ? (face === '+v' ? -1 : 1) * hw * 0.36 : (frac(h * 43.1) - 0.5) * hw * 0.5;
    addChimney(builders.trim, f, cu, cv, eave, eave + rise + 0.72, pal.chimney);
  }

  return style;
}
