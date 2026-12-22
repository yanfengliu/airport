// Procedural textures: pavement, grass, water ripples, road lane markings and painted text.
// Everything is drawn from fixed seeds so two runs produce the same pixels.

import * as THREE from 'three';

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Tileable value noise in [0, 1] on a size×size grid, summed over a few octaves. */
export function tileNoise(size: number, seed: number, octaves = 4, baseCells = 4): Float32Array {
  const out = new Float32Array(size * size);
  const x0Tab = new Int32Array(size);
  const x1Tab = new Int32Array(size);
  const sxTab = new Float64Array(size);
  let amplitude = 1;
  let total = 0;
  for (let o = 0; o < octaves; o += 1) {
    const cells = baseCells << o;
    const random = lcg(seed + o * 7919);
    const lattice = new Float32Array(cells * cells);
    for (let i = 0; i < lattice.length; i += 1) lattice[i] = random();
    for (let x = 0; x < size; x += 1) {
      const fx = (x / size) * cells;
      const x0 = Math.floor(fx);
      const tx = fx - x0;
      x0Tab[x] = x0 % cells;
      x1Tab[x] = (x0 + 1) % cells;
      sxTab[x] = tx * tx * (3 - 2 * tx);
    }
    for (let y = 0; y < size; y += 1) {
      const fy = (y / size) * cells;
      const y0 = Math.floor(fy);
      const ty = fy - y0;
      const sy = ty * ty * (3 - 2 * ty);
      const row0 = (y0 % cells) * cells;
      const row1 = ((y0 + 1) % cells) * cells;
      const outRow = y * size;
      for (let x = 0; x < size; x += 1) {
        const c0 = x0Tab[x];
        const c1 = x1Tab[x];
        const sx = sxTab[x];
        const a = lattice[row0 + c0];
        const b = lattice[row0 + c1];
        const c = lattice[row1 + c0];
        const d = lattice[row1 + c1];
        out[outRow + x] += (a + (b - a) * sx + (c - a + (a - b - c + d) * sx) * sy) * amplitude;
      }
    }
    total += amplitude;
    amplitude *= 0.5;
  }
  for (let i = 0; i < out.length; i += 1) out[i] /= total;
  return out;
}

type Tile = THREE.CanvasTexture<HTMLCanvasElement | OffscreenCanvas> | THREE.DataTexture;

function finish(canvas: HTMLCanvasElement | OffscreenCanvas, repeat = true): Tile {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  texture.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  texture.anisotropy = 8;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  return texture;
}

function makeCanvas(width: number, height: number): [HTMLCanvasElement | OffscreenCanvas, CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D] {
  if (typeof document === 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    return [canvas, canvas.getContext('2d')!];
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return [canvas, canvas.getContext('2d')!];
}

/**
 * A grey-scale detail texture centred on white, meant to multiply a vertex colour: fine grain
 * plus broad blotches, with optional slab joints. `contrast` is the total light-to-dark swing.
 */
export function detailTexture(seed: number, contrast: number, joints = 0, size = 512): Tile {
  const [canvas, ctx] = makeCanvas(size, size);
  const broad = tileNoise(size, seed, 4, 3);
  const fine = tileNoise(size, seed + 101, 3, 48);
  const image = ctx.createImageData(size, size);
  for (let i = 0; i < size * size; i += 1) {
    const v = 1 - contrast * (0.65 * (broad[i] - 0.5) + 0.75 * (fine[i] - 0.5)) - contrast * 0.35;
    const byte = Math.max(0, Math.min(255, Math.round(v * 255)));
    image.data[i * 4] = byte;
    image.data[i * 4 + 1] = byte;
    image.data[i * 4 + 2] = byte;
    image.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  if (joints > 0) {
    ctx.strokeStyle = 'rgba(0,0,0,0.22)';
    ctx.lineWidth = 1;
    const step = size / joints;
    for (let k = 0; k < joints; k += 1) {
      ctx.beginPath();
      ctx.moveTo(k * step + 0.5, 0);
      ctx.lineTo(k * step + 0.5, size);
      ctx.moveTo(0, k * step + 0.5);
      ctx.lineTo(size, k * step + 0.5);
      ctx.stroke();
    }
  }
  return finish(canvas);
}

/** A normal map of small waves, tileable, for the bay. */
export function waterPixels(size = 256) {
  const height = tileNoise(size, 4242, 4, 6);
  const data = new Uint8Array(size * size * 4);
  const strength = 2.2;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const l = height[y * size + ((x - 1 + size) % size)];
      const r = height[y * size + ((x + 1) % size)];
      const u = height[((y - 1 + size) % size) * size + x];
      const d = height[((y + 1) % size) * size + x];
      let nx = (l - r) * strength * 8;
      let ny = (u - d) * strength * 8;
      const nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len;
      ny /= len;
      const i = (y * size + x) * 4;
      data[i] = Math.round((nx * 0.5 + 0.5) * 255);
      data[i + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[i + 2] = Math.round((nz / len) * 0.5 * 255 + 127.5);
      // Retain the smooth height field for multi-scale land cover and water colour.
      data[i + 3] = Math.round(height[y * size + x] * 255);
    }
  }
  return { data, size };
}

export function waterNormals(size = 256, data = waterPixels(size).data): THREE.DataTexture {
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

export interface LaneSpec {
  /** Lanes in the direction of travel of the ribbon. */
  forward: number;
  /** Lanes the other way; 0 for a one-way road. */
  back: number;
  laneWidth: number;
  shoulder: number;
  /**
   * What is on the left side in place of the yellow line of a left edge, and on the right in place
   * of the white one, where another road going the same way is there (`RoadEdge.joined`): a solid
   * white line between the two, a dotted one where the other runs together with this one, or no
   * line where the line is the other road's to draw.
   */
  left?: 'lane' | 'dotted' | 'none';
  right?: 'dotted' | 'none';
}

export const laneRibbonWidth = (s: LaneSpec): number => (s.forward + s.back) * s.laneWidth + 2 * s.shoulder;

/** How long a stretch of road the lane texture is, metres, and how many dots of a dotted line are in it. */
export const LANE_PERIOD = 12;
const DOTS = 3;

const laneGrainCache = new Map<number, Uint8ClampedArray>();
const laneTiles = new Map<string, Tile>();

/** Two decks with the same paint can share every mip level. */
export function laneTileKey(s: LaneSpec): string {
  return 'lane:' + [s.forward, s.back, s.laneWidth, s.shoulder, s.left, s.right].join('|');
}

/**
 * Road surface with its paint, one 12 m period long: solid edge lines, dashed lane lines, and a
 * double yellow line between directions. u runs left to right across the road, so with a ribbon
 * built in the direction of travel the opposing lanes are on the left.
 */
export function laneTexture(spec: LaneSpec, junction = false): Tile {
  // A junction repeats across its full width. Never modify a shared lane's wrap mode.
  const cached = !junction && laneTiles.get(laneTileKey(spec));
  if (cached) return cached;
  const metres = laneRibbonWidth(spec);
  const pxPerMetre = Math.min(20, 512 / metres);
  const width = Math.max(32, Math.round(metres * pxPerMetre));
  const height = 256;
  const [canvas, ctx] = makeCanvas(width, height);
  const seed = 77 + spec.forward * 13 + spec.back * 5;
  let grain = laneGrainCache.get(seed);
  if (!grain) {
    const noise = tileNoise(64, seed, 3, 16);
    grain = new Uint8ClampedArray(noise.length * 4);
    for (let i = 0; i < noise.length; i++) {
      const v = 90 + Math.round((noise[i] - 0.5) * 22);
      grain[i * 4] = v;
      grain[i * 4 + 1] = v + 1;
      grain[i * 4 + 2] = v + 4;
      grain[i * 4 + 3] = 255;
    }
    laneGrainCache.set(seed, grain);
  }
  const image = ctx.createImageData(width, height);
  for (let y = 0; y < 64; y++) {
    const at = y * width * 4;
    image.data.set(grain.subarray(y * 256, y * 256 + Math.min(width, 64) * 4), at);
    for (let x = 64; x < width; x *= 2) image.data.copyWithin(at + x * 4, at, at + Math.min(width - x, x) * 4);
  }
  for (let y = 64; y < height; y *= 2) image.data.copyWithin(y * width * 4, 0, y * width * 4);
  ctx.putImageData(image, 0, 0);
  const line = Math.max(1.5, 0.18 * pxPerMetre);
  const xAt = (metresFromLeft: number): number => metresFromLeft * pxPerMetre;
  const solid = (m: number, colour: string): void => {
    ctx.fillStyle = colour;
    ctx.fillRect(xAt(m) - line / 2, 0, line, height);
  };
  const dashed = (m: number): void => {
    ctx.fillStyle = 'rgba(232,232,226,0.95)';
    ctx.fillRect(xAt(m) - line / 2, 0, line, height * 0.25);
  };
  // A metre of line in every four: the line a lane is left across, or joined across.
  const dotted = (m: number): void => {
    ctx.fillStyle = 'rgba(232,232,226,0.95)';
    for (let k = 0; k < DOTS; k += 1) ctx.fillRect(xAt(m) - line / 2, (height * k) / DOTS, line, height / LANE_PERIOD);
  };
  const white = 'rgba(232,232,226,0.95)';
  const yellow = 'rgba(226,186,60,0.95)';
  if (spec.left === 'dotted') dotted(spec.shoulder);
  else if (spec.left !== 'none') solid(spec.shoulder, spec.back > 0 || spec.left === 'lane' ? white : yellow);
  if (spec.right === 'dotted') dotted(metres - spec.shoulder);
  else if (spec.right !== 'none') solid(metres - spec.shoulder, white);
  for (let k = 1; k < spec.back; k += 1) dashed(spec.shoulder + k * spec.laneWidth);
  if (spec.back > 0) {
    const centre = spec.shoulder + spec.back * spec.laneWidth;
    solid(centre - 0.16, yellow);
    solid(centre + 0.16, yellow);
  }
  for (let k = 1; k < spec.forward; k += 1) dashed(spec.shoulder + (spec.back + k) * spec.laneWidth);
  const texture = finish(canvas);
  if (!junction) texture.wrapS = THREE.ClampToEdgeWrapping;
  return texture;
}

/** White or coloured text on a transparent ground, for paint on pavement and for labels. */
export function textTexture(text: string, options: { colour?: string; background?: string; font?: string; padding?: number; height?: number } = {}): { texture: Tile; aspect: number } {
  const height = options.height ?? 128;
  const padding = options.padding ?? 0.12;
  const font = options.font ?? '700 100px "Helvetica Neue", Helvetica, Arial, sans-serif';
  const [probe, pctx] = makeCanvas(8, 8);
  pctx.font = font;
  const measured = pctx.measureText(text).width * (height / 128);
  void probe;
  const width = Math.max(height, Math.ceil(measured + height * padding * 2));
  const [canvas, ctx] = makeCanvas(width, height);
  if (options.background) {
    ctx.fillStyle = options.background;
    const r = height * 0.18;
    ctx.beginPath();
    ctx.roundRect(1, 1, width - 2, height - 2, r);
    ctx.fill();
  }
  ctx.font = font.replace('100px', `${Math.round(height * 0.72)}px`);
  ctx.fillStyle = options.colour ?? '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, width / 2, height / 2 + height * 0.04);
  const texture = finish(canvas, false);
  return { texture, aspect: width / height };
}

export interface FacadeTextures {
  /** Wall with a grid of windows; multiplies the building's own colour. u and v are in metres. */
  windows: Tile;
  /** The same grid with some windows lit, for the emissive channel at night. */
  windowsLit: Tile;
  /** Parking decks: a slab and a dark opening per level. */
  decks: Tile;
  decksLit: Tile;
  /** Terminal curtain wall: glass panels between mullions. */
  glass: Tile;
  glassLit: Tile;
  /** Residential siding/stucco with framed multi-pane windows; multiplies wall vertex colour. */
  houseWalls?: Tile;
  houseWallsLit?: Tile;
  /** Low-rise commercial/retail architectural bays with pilasters and transom windows. */
  commercial?: Tile;
  commercialLit?: Tile;
  /** Corrugated metal / tilt-up warehouse panels with upper clerestory glazing. */
  industrial?: Tile;
  industrialLit?: Tile;
  /** Staggered residential roof shingles / tiles; multiplies roof vertex colour. */
  shingles?: Tile;
  /** Built-up gravel / TPO commercial roof membrane with panel seams. */
  flatRoof?: Tile;
}

const WINDOW_BAY = 3.5;
const FLOOR = 3.4;
const HOUSE_BAY = 3.2;
const HOUSE_FLOOR = 2.85;
const COMMERCIAL_BAY = 3.6;

/** Set a texture so one tile covers `metresU` by `metresV` when u and v are given in metres. */
function metres(texture: Tile, metresU: number, metresV: number): Tile {
  texture.repeat.set(1 / metresU, 1 / metresV);
  return texture;
}

export function facadeTextures(): FacadeTextures {
  if (tiles.windows) return tiles as FacadeTextures;
  const random = lcg(9001);

  // Windows: 4 bays by 4 floors per tile (hotels & multi-storey offices) with mullions & spandrel bands.
  const [wc, wctx] = makeCanvas(512, 512);
  wctx.fillStyle = '#ffffff';
  wctx.fillRect(0, 0, 512, 512);
  for (let floor = 0; floor < 4; floor += 1) {
    const fy = floor * 128;
    // Subtle spandrel relief & cornice shadow band at each floor slab.
    wctx.fillStyle = 'rgba(0,0,0,0.06)';
    wctx.fillRect(0, fy, 512, 18);
    wctx.fillStyle = 'rgba(0,0,0,0.12)';
    wctx.fillRect(0, fy + 18, 512, 2);
    for (let bay = 0; bay < 4; bay += 1) {
      const bx = bay * 128;
      // Pilaster seam between bays.
      wctx.fillStyle = 'rgba(0,0,0,0.05)';
      wctx.fillRect(bx, fy, 3, 128);
      // Window recess frame.
      wctx.fillStyle = '#505860';
      wctx.fillRect(bx + 16, fy + 26, 96, 68);
      // Tinted architectural glass with subtle upper-pane sky reflection.
      const gR = 52 + Math.floor(random() * 20);
      const gG = 68 + Math.floor(random() * 20);
      const gB = 88 + Math.floor(random() * 24);
      wctx.fillStyle = `rgb(${gR},${gG},${gB})`;
      wctx.fillRect(bx + 20, fy + 30, 88, 60);
      wctx.fillStyle = `rgb(${Math.min(255, gR + 18)},${Math.min(255, gG + 20)},${Math.min(255, gB + 22)})`;
      wctx.fillRect(bx + 20, fy + 30, 88, 26);
      // Aluminum mullions (vertical center + transom bar).
      wctx.fillStyle = '#cfd5db';
      wctx.fillRect(bx + 62, fy + 30, 4, 60);
      wctx.fillRect(bx + 20, fy + 56, 88, 3);
      // Lower sill line.
      wctx.fillStyle = 'rgba(0,0,0,0.16)';
      wctx.fillRect(bx + 15, fy + 94, 98, 4);
    }
  }
  const windows = metres(finish(wc), WINDOW_BAY * 4, FLOOR * 4);

  // Lit windows: 8 bays by 8 floors, so the pattern of lights does not visibly repeat.
  const [lc, lctx] = makeCanvas(512, 512);
  lctx.fillStyle = '#000000';
  lctx.fillRect(0, 0, 512, 512);
  for (let floor = 0; floor < 8; floor += 1) {
    for (let bay = 0; bay < 8; bay += 1) {
      if (random() > 0.44) continue;
      const warm = random();
      const level = 0.45 + random() * 0.55;
      const bx = bay * 64 + 10;
      const fy = floor * 64 + 15;
      lctx.fillStyle = `rgb(${Math.round(255 * level)},${Math.round((192 + 45 * warm) * level)},${Math.round((122 + 108 * warm) * level)})`;
      lctx.fillRect(bx, fy, 44, 30);
      // Preserve dark mullions across lit window panes.
      lctx.fillStyle = '#000000';
      lctx.fillRect(bx + 21, fy, 2, 30);
      lctx.fillRect(bx, fy + 13, 44, 2);
    }
  }
  const windowsLit = metres(finish(lc), WINDOW_BAY * 8, FLOOR * 8);

  // Residential house walls: 4 bays x 4 storeys of subtle siding/stucco + framed multi-pane windows.
  // Canvas y=0 is top of tile (v=1), y=512 is bottom (v=0). Each storey spans 128 px = 2.85 m.
  const [hwc, hwctx] = makeCanvas(512, 512);
  hwctx.fillStyle = '#ffffff';
  hwctx.fillRect(0, 0, 512, 512);
  // Delicate horizontal clapboard/stucco texture courses (every 8 px ≈ 18 cm).
  for (let y = 0; y < 512; y += 8) {
    hwctx.fillStyle = 'rgba(0,0,0,0.045)';
    hwctx.fillRect(0, y + 6, 512, 2);
    hwctx.fillStyle = 'rgba(255,255,255,0.04)';
    hwctx.fillRect(0, y, 512, 1);
  }
  // Subtle stucco grain noise.
  const wallGrain = tileNoise(512, 7013, 3, 24);
  const hwImg = hwctx.getImageData(0, 0, 512, 512);
  for (let i = 0; i < 512 * 512; i += 1) {
    const f = 0.96 + (wallGrain[i] - 0.5) * 0.08;
    hwImg.data[i * 4] = Math.max(0, Math.min(255, Math.round(hwImg.data[i * 4] * f)));
    hwImg.data[i * 4 + 1] = Math.max(0, Math.min(255, Math.round(hwImg.data[i * 4 + 1] * f)));
    hwImg.data[i * 4 + 2] = Math.max(0, Math.min(255, Math.round(hwImg.data[i * 4 + 2] * f)));
  }
  hwctx.putImageData(hwImg, 0, 0);
  // Pre-decide window layout per bay so day and night share exact window rectangles (8x8 repeats 4x4 geometry).
  const houseLayout: { x: number; y: number; w: number; h: number; shutters: boolean }[][] = [];
  for (let floor = 0; floor < 4; floor += 1) {
    const row: { x: number; y: number; w: number; h: number; shutters: boolean }[] = [];
    const fy = floor * 128;
    // Faint storey belt-line at top of each storey.
    hwctx.fillStyle = 'rgba(0,0,0,0.07)';
    hwctx.fillRect(0, fy, 512, 3);
    for (let bay = 0; bay < 4; bay += 1) {
      const bx = bay * 128;
      // Vary between standard double-hung, paired picture window, and smaller side window.
      const style = (bay + floor * 3) % 4;
      const w = style === 1 ? 68 : style === 3 ? 40 : 52;
      const h = style === 3 ? 46 : 62;
      const wx = bx + Math.round((128 - w) / 2);
      const wy = fy + 24; // sits cleanly from ~0.95 m to ~2.32 m within a 2.85 m storey
      const shutters = style !== 3 && (bay + floor) % 2 === 0;
      row.push({ x: wx, y: wy, w, h, shutters });
      // Optional decorative side shutters.
      if (shutters) {
        hwctx.fillStyle = '#5c6166';
        hwctx.fillRect(wx - 13, wy - 2, 11, h + 4);
        hwctx.fillRect(wx + w + 2, wy - 2, 11, h + 4);
        hwctx.fillStyle = 'rgba(0,0,0,0.18)';
        for (let sy = wy + 4; sy < wy + h; sy += 6) {
          hwctx.fillRect(wx - 12, sy, 9, 2);
          hwctx.fillRect(wx + w + 3, sy, 9, 2);
        }
      }
      // Crisp white exterior window casing & projecting sill shadow.
      hwctx.fillStyle = '#f4f2ec';
      hwctx.fillRect(wx - 4, wy - 4, w + 8, h + 8);
      hwctx.fillStyle = 'rgba(0,0,0,0.22)';
      hwctx.fillRect(wx - 5, wy + h + 4, w + 10, 4);
      // Glass pane (darker cool slate-blue with soft reflection).
      const tint = Math.floor(random() * 14);
      hwctx.fillStyle = `rgb(${38 + tint},${48 + tint},${62 + tint})`;
      hwctx.fillRect(wx, wy, w, h);
      hwctx.fillStyle = `rgb(${56 + tint},${68 + tint},${84 + tint})`;
      hwctx.fillRect(wx, wy, w, Math.round(h * 0.45));
      // Interior curtain hints at edges.
      hwctx.fillStyle = 'rgba(220,214,200,0.22)';
      hwctx.fillRect(wx + 2, wy + 2, 7, h - 4);
      hwctx.fillRect(wx + w - 9, wy + 2, 7, h - 4);
      // White residential muntin sash bars.
      hwctx.fillStyle = '#eeece6';
      hwctx.fillRect(wx, wy + Math.round(h * 0.48), w, 3);
      if (w >= 60) {
        hwctx.fillRect(wx + Math.round(w / 3), wy, 3, h);
        hwctx.fillRect(wx + Math.round((w * 2) / 3), wy, 3, h);
      } else {
        hwctx.fillRect(wx + Math.round(w / 2) - 1, wy, 3, h);
      }
    }
    houseLayout.push(row);
  }
  const houseWalls = metres(finish(hwc), HOUSE_BAY * 4, HOUSE_FLOOR * 4);

  // Warm lit residential windows at night (8x8 bays so neighboring houses show varied lit rooms).
  const [hwlc, hwlctx] = makeCanvas(512, 512);
  hwlctx.fillStyle = '#000000';
  hwlctx.fillRect(0, 0, 512, 512);
  for (let floor = 0; floor < 8; floor += 1) {
    for (let bay = 0; bay < 8; bay += 1) {
      if (random() > 0.48) continue;
      const spec = houseLayout[floor % 4][bay % 4];
      const wx = Math.round((bay * 128 + (spec.x - (bay % 4) * 128)) / 2);
      const wy = Math.round((floor * 128 + (spec.y - (floor % 4) * 128)) / 2);
      const w = Math.round(spec.w / 2);
      const h = Math.round(spec.h / 2);
      const warm = random();
      const level = 0.55 + random() * 0.45;
      hwlctx.fillStyle = `rgb(${Math.round(255 * level)},${Math.round((178 + 46 * warm) * level)},${Math.round((92 + 78 * warm) * level)})`;
      hwlctx.fillRect(wx, wy, w, h);
      // Dark sash cross bars over the warm glow.
      hwlctx.fillStyle = '#000000';
      hwlctx.fillRect(wx, wy + Math.round(h * 0.48), w, 2);
      if (spec.w >= 60) {
        hwlctx.fillRect(wx + Math.round(w / 3), wy, 2, h);
        hwlctx.fillRect(wx + Math.round((w * 2) / 3), wy, 2, h);
      } else {
        hwlctx.fillRect(wx + Math.round(w / 2), wy, 2, h);
      }
    }
  }
  const houseWallsLit = metres(finish(hwlc), HOUSE_BAY * 8, HOUSE_FLOOR * 8);

  // Commercial / retail low-rise bays: precast concrete pilasters, ribbon windows, transoms & floor bands.
  const [cc, cctx] = makeCanvas(512, 512);
  cctx.fillStyle = '#ffffff';
  cctx.fillRect(0, 0, 512, 512);
  for (let floor = 0; floor < 4; floor += 1) {
    const fy = floor * 128;
    // Horizontal precast cornice & shadow reveal.
    cctx.fillStyle = 'rgba(0,0,0,0.08)';
    cctx.fillRect(0, fy, 512, 16);
    cctx.fillStyle = 'rgba(0,0,0,0.16)';
    cctx.fillRect(0, fy + 16, 512, 3);
    for (let bay = 0; bay < 4; bay += 1) {
      const bx = bay * 128;
      // Vertical architectural pilaster relief.
      cctx.fillStyle = 'rgba(0,0,0,0.08)';
      cctx.fillRect(bx, fy, 10, 128);
      cctx.fillStyle = 'rgba(255,255,255,0.12)';
      cctx.fillRect(bx + 10, fy, 4, 128);
      // Tall commercial glazing (ground-like tall panes on lower floor row 3, ribbon panes above).
      const tall = floor === 3;
      const wy = fy + (tall ? 24 : 28);
      const wh = tall ? 86 : 62;
      cctx.fillStyle = '#434c54';
      cctx.fillRect(bx + 16, wy - 3, 100, wh + 6);
      const t = Math.floor(random() * 16);
      cctx.fillStyle = `rgb(${48 + t},${66 + t},${82 + t})`;
      cctx.fillRect(bx + 19, wy, 94, wh);
      cctx.fillStyle = `rgb(${66 + t},${88 + t},${106 + t})`;
      cctx.fillRect(bx + 19, wy, 94, Math.round(wh * 0.42));
      // Aluminum mullions & transom.
      cctx.fillStyle = '#d4d9de';
      cctx.fillRect(bx + 50, wy, 3, wh);
      cctx.fillRect(bx + 82, wy, 3, wh);
      cctx.fillRect(bx + 19, wy + 18, 94, 3);
    }
  }
  const commercial = metres(finish(cc), COMMERCIAL_BAY * 4, FLOOR * 4);

  const [clc, clctx] = makeCanvas(512, 512);
  clctx.fillStyle = '#000000';
  clctx.fillRect(0, 0, 512, 512);
  for (let floor = 0; floor < 8; floor += 1) {
    for (let bay = 0; bay < 8; bay += 1) {
      const tall = floor % 4 === 3;
      if (random() > (tall ? 0.58 : 0.36)) continue;
      const bx = bay * 64 + 10;
      const wy = floor * 64 + (tall ? 12 : 14);
      const wh = tall ? 43 : 31;
      const warm = random();
      const level = 0.5 + random() * 0.5;
      clctx.fillStyle = `rgb(${Math.round(255 * level)},${Math.round((204 + 38 * warm) * level)},${Math.round((138 + 90 * warm) * level)})`;
      clctx.fillRect(bx, wy, 46, wh);
      clctx.fillStyle = '#000000';
      clctx.fillRect(bx + 15, wy, 2, wh);
      clctx.fillRect(bx + 31, wy, 2, wh);
      clctx.fillRect(bx, wy + 9, 46, 2);
    }
  }
  const commercialLit = metres(finish(clc), COMMERCIAL_BAY * 8, FLOOR * 8);

  // Industrial / cargo / hangar corrugated steel & tilt-up concrete with high clerestory windows.
  const [ic, ictx] = makeCanvas(512, 512);
  ictx.fillStyle = '#ffffff';
  ictx.fillRect(0, 0, 512, 512);
  // Crisp vertical corrugated metal ribs (8 px pitch ≈ 19 cm).
  for (let x = 0; x < 512; x += 8) {
    ictx.fillStyle = 'rgba(0,0,0,0.08)';
    ictx.fillRect(x, 0, 3, 512);
    ictx.fillStyle = 'rgba(255,255,255,0.06)';
    ictx.fillRect(x + 3, 0, 2, 512);
  }
  // Horizontal girt / panel joint seams.
  for (let y = 0; y < 512; y += 128) {
    ictx.fillStyle = 'rgba(0,0,0,0.16)';
    ictx.fillRect(0, y, 512, 3);
  }
  // High clerestory window ribbon near top of the 6 m tile (y=28..76).
  for (let bay = 0; bay < 4; bay += 1) {
    const bx = bay * 128 + 14;
    ictx.fillStyle = '#485058';
    ictx.fillRect(bx - 2, 26, 104, 48);
    ictx.fillStyle = '#4a6070';
    ictx.fillRect(bx, 28, 100, 44);
    ictx.fillStyle = '#bcc4cc';
    for (let m = 25; m < 100; m += 25) ictx.fillRect(bx + m, 28, 2, 44);
  }
  const industrial = metres(finish(ic), 12, 6);

  const [ilc, ilctx] = makeCanvas(512, 512);
  ilctx.fillStyle = '#000000';
  ilctx.fillRect(0, 0, 512, 512);
  for (let bay = 0; bay < 4; bay += 1) {
    if (random() > 0.65) continue;
    const bx = bay * 128 + 14;
    const level = 0.55 + random() * 0.35;
    ilctx.fillStyle = `rgb(${Math.round(248 * level)},${Math.round(226 * level)},${Math.round(178 * level)})`;
    ilctx.fillRect(bx, 28, 100, 44);
    ilctx.fillStyle = '#000000';
    for (let m = 25; m < 100; m += 25) ilctx.fillRect(bx + m, 28, 2, 44);
  }
  const industrialLit = metres(finish(ilc), 12, 6);

  // Staggered residential composition shingles / clay tiles (multiplies vertex colour).
  const [sc, sctx] = makeCanvas(256, 256);
  sctx.fillStyle = '#e8e8e8';
  sctx.fillRect(0, 0, 256, 256);
  const courses = 16;
  const courseH = 256 / courses;
  const tabW = 32;
  for (let row = 0; row < courses; row += 1) {
    const y = row * courseH;
    const shift = (row % 2) * (tabW / 2);
    for (let col = -1; col <= 256 / tabW; col += 1) {
      const x = col * tabW + shift;
      const tone = 212 + Math.floor(random() * 42);
      sctx.fillStyle = `rgb(${tone},${tone},${tone})`;
      sctx.fillRect(x, y, tabW - 1, courseH - 2);
      // Tab cutout line.
      sctx.fillStyle = 'rgba(0,0,0,0.22)';
      sctx.fillRect(x + tabW - 1, y + 3, 1, courseH - 3);
    }
    // Overlapping shingle butt shadow.
    sctx.fillStyle = 'rgba(0,0,0,0.28)';
    sctx.fillRect(0, y + courseH - 2, 256, 2);
  }
  const shingles = metres(finish(sc), 4, 4);

  // Built-up gravel / TPO flat commercial roof texture with membrane seams.
  const [frc, frctx] = makeCanvas(256, 256);
  const roofNoise = tileNoise(256, 5521, 4, 8);
  const frImg = frctx.createImageData(256, 256);
  for (let i = 0; i < 256 * 256; i += 1) {
    const byte = Math.max(0, Math.min(255, Math.round((0.88 + (roofNoise[i] - 0.5) * 0.24) * 255)));
    frImg.data[i * 4] = byte;
    frImg.data[i * 4 + 1] = byte;
    frImg.data[i * 4 + 2] = byte;
    frImg.data[i * 4 + 3] = 255;
  }
  frctx.putImageData(frImg, 0, 0);
  frctx.fillStyle = 'rgba(0,0,0,0.12)';
  for (let y = 0; y < 256; y += 32) frctx.fillRect(0, y, 256, 1);
  frctx.fillStyle = 'rgba(0,0,0,0.07)';
  for (let x = 0; x < 256; x += 64) frctx.fillRect(x, 0, 1, 256);
  const flatRoof = metres(finish(frc), 12, 12);

  // Parking decks: one level per tile height.
  const [dc, dctx] = makeCanvas(64, 64);
  dctx.fillStyle = '#ffffff';
  dctx.fillRect(0, 0, 64, 64);
  dctx.fillStyle = '#3a3d42';
  dctx.fillRect(0, 22, 64, 30);
  dctx.fillStyle = '#d8d8d8';
  for (let k = 0; k < 4; k += 1) dctx.fillRect(k * 16, 22, 2, 30);
  const decks = metres(finish(dc), 9, 3.3);
  const [dlc, dlctx] = makeCanvas(64, 64);
  dlctx.fillStyle = '#000000';
  dlctx.fillRect(0, 0, 64, 64);
  dlctx.fillStyle = 'rgb(150,150,128)';
  dlctx.fillRect(0, 22, 64, 30);
  const decksLit = metres(finish(dlc), 9, 3.3);

  // Curtain wall: tall panes between mullions, a spandrel band at each floor.
  const [gc, gctx] = makeCanvas(256, 256);
  gctx.fillStyle = '#7fa3b8';
  gctx.fillRect(0, 0, 256, 256);
  for (let pane = 0; pane < 8; pane += 1) {
    const tint = 0.82 + random() * 0.22;
    gctx.fillStyle = `rgb(${Math.round(98 * tint)},${Math.round(140 * tint)},${Math.round(166 * tint)})`;
    gctx.fillRect(pane * 32 + 1.5, 0, 29, 256);
  }
  gctx.fillStyle = '#dfe5e8';
  for (let pane = 0; pane <= 8; pane += 1) gctx.fillRect(pane * 32 - 1.5, 0, 3, 256);
  gctx.fillRect(0, 0, 256, 20);
  const glass = metres(finish(gc), 12, 4.5);
  const [glc, glctx] = makeCanvas(256, 256);
  glctx.fillStyle = '#000000';
  glctx.fillRect(0, 0, 256, 256);
  for (let pane = 0; pane < 8; pane += 1) {
    const level = 0.55 + random() * 0.45;
    glctx.fillStyle = `rgb(${Math.round(255 * level)},${Math.round(226 * level)},${Math.round(176 * level)})`;
    glctx.fillRect(pane * 32 + 1.5, 20, 29, 236);
  }
  const glassLit = metres(finish(glc), 12, 4.5);

  return {
    windows,
    windowsLit,
    decks,
    decksLit,
    glass,
    glassLit,
    houseWalls,
    houseWallsLit,
    commercial,
    commercialLit,
    industrial,
    industrialLit,
    shingles,
    flatRoof,
  };
}

const tiles: Partial<FacadeTextures> & Partial<Record<'grain' | 'slabs' | 'lawn' | 'patchyLawn' | 'wildLawn' | 'yardPatch' | 'yardPaving' | 'fencePlanks' | 'sidewalk' | 'localStreet', Tile>> = {};

export function grainTexture(): Tile {
  return tiles.grain ??= detailTexture(11, 0.2);
}

export function slabTexture(): Tile {
  return tiles.slabs ??= detailTexture(23, 0.14, 4);
}

export function surfaceTiles() {
  return {
    ...facadeTextures(), grain: grainTexture(), slabs: slabTexture(),
    lawn: lawnTexture(), patchyLawn: patchyLawnTexture(), wildLawn: wildLawnTexture(),
    yardPatch: yardPatchTexture(), yardPaving: yardPavingTexture(), fencePlanks: fencePlankTexture(),
    sidewalk: sidewalkTexture(), localStreet: localStreetTexture(),
  };
}

export interface PaintedTile {
  image: { width: number; height: number; data: Uint8Array | Uint8ClampedArray };
  u: number;
  v: number;
  wrapS: THREE.Wrapping;
  wrapT: THREE.Wrapping;
}

/** Upload the worker's RGBA bytes directly. Match the orientation, UV scaling,
 * colour space and mip filtering the canvas path uses. */
export function useTiles(batch: Record<string, PaintedTile>, renderer: Pick<THREE.WebGLRenderer, 'initTexture'>): void {
  for (const [name, { image, u, v, wrapS, wrapT }] of Object.entries(batch)) {
    const { data, width, height } = image;
    const tile = new THREE.DataTexture(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), width, height);
    tile.colorSpace = THREE.SRGBColorSpace;
    tile.flipY = true;
    tile.anisotropy = 8;
    tile.minFilter = THREE.LinearMipmapLinearFilter;
    tile.magFilter = THREE.LinearFilter;
    tile.generateMipmaps = true;
    tile.repeat.set(u, v);
    tile.wrapS = wrapS;
    tile.wrapT = wrapT;
    tile.needsUpdate = true;
    renderer.initTexture(tile);
    if (name.startsWith('lane:')) laneTiles.set(name, tile);
    else tiles[name as keyof typeof tiles] = tile;
  }
}

/** Crisp mowed suburban turf texture (tiles every 6 m, multiplies per-lot lawn vertex colour). */
export function lawnTexture(): Tile {
  if (tiles.lawn) return tiles.lawn;
  const n = 256;
  const [c, ctx] = makeCanvas(n, n);
  const coarse = tileNoise(n, 7103, 3, 6);
  const fine = tileNoise(n, 7309, 3, 28);
  const img = ctx.createImageData(n, n);
  for (let y = 0; y < n; y += 1) {
    // Soft 1.5 m alternating lawnmower bands along local yard width.
    const band = Math.sin((y / n) * Math.PI * 4) * 0.045;
    for (let x = 0; x < n; x += 1) {
      const idx = y * n + x;
      const g = 0.91 + band + (coarse[idx] - 0.5) * 0.14 + (fine[idx] - 0.5) * 0.16;
      const r = Math.max(0, Math.min(255, Math.round(g * 248)));
      const gr = Math.max(0, Math.min(255, Math.round(g * 255)));
      const b = Math.max(0, Math.min(255, Math.round(g * 242)));
      img.data[idx * 4] = r;
      img.data[idx * 4 + 1] = gr;
      img.data[idx * 4 + 2] = b;
      img.data[idx * 4 + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  tiles.lawn = metres(finish(c), 6, 6);
  return tiles.lawn;
}

/** Sun-baked, drought-stressed California lawn with organic dry straw patches and worn thatch (tiles 8 m). */
export function patchyLawnTexture(): Tile {
  if (tiles.patchyLawn) return tiles.patchyLawn;
  const n = 256;
  const [c, ctx] = makeCanvas(n, n);
  const blotch = tileNoise(n, 7517, 3, 4);
  const clumps = tileNoise(n, 7603, 3, 12);
  const blade = tileNoise(n, 7727, 2, 30);
  const img = ctx.createImageData(n, n);
  for (let i = 0; i < n * n; i += 1) {
    // Organic summer-dryness mask: > 0.56 turns warm golden-straw, > 0.74 exposes dusty thatch/dirt.
    const dryRaw = blotch[i] * 0.68 + clumps[i] * 0.32;
    const dry = Math.max(0, Math.min(1, (dryRaw - 0.48) / 0.34));
    const bare = Math.max(0, Math.min(1, (dryRaw - 0.72) / 0.2));
    const grain = (blade[i] - 0.5) * 0.22 + (clumps[i] - 0.5) * 0.14;
    // Multiply-friendly bright palette: healthy grass near white-green, dry patches warm yellow-tan, bare earth warm brown.
    let r = 0.88 + grain + dry * 0.22 - bare * 0.16;
    let g = 0.94 + grain - dry * 0.04 - bare * 0.26;
    let b = 0.84 + grain - dry * 0.16 - bare * 0.22;
    img.data[i * 4] = Math.max(0, Math.min(255, Math.round(r * 255)));
    img.data[i * 4 + 1] = Math.max(0, Math.min(255, Math.round(g * 255)));
    img.data[i * 4 + 2] = Math.max(0, Math.min(255, Math.round(b * 255)));
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  tiles.patchyLawn = metres(finish(c), 8, 8);
  return tiles.patchyLawn;
}

/** Shaggy overgrown backyard grass with coarse tufts, damp shade blotches, and scattered clover/dandelions (tiles 7.5 m). */
export function wildLawnTexture(): Tile {
  if (tiles.wildLawn) return tiles.wildLawn;
  const n = 256;
  const [c, ctx] = makeCanvas(n, n);
  const shadeField = tileNoise(n, 7817, 3, 5);
  const tuft = tileNoise(n, 7901, 3, 18);
  const fine = tileNoise(n, 7993, 2, 32);
  const img = ctx.createImageData(n, n);
  for (let i = 0; i < n * n; i += 1) {
    const shadeAmt = (shadeField[i] - 0.5) * 0.28;
    const rough = (tuft[i] - 0.5) * 0.24 + (fine[i] - 0.5) * 0.22;
    const base = 0.87 + shadeAmt + rough;
    const r = Math.max(0, Math.min(255, Math.round(base * 238)));
    const g = Math.max(0, Math.min(255, Math.round(base * 255)));
    const b = Math.max(0, Math.min(255, Math.round(base * 224)));
    img.data[i * 4] = r;
    img.data[i * 4 + 1] = g;
    img.data[i * 4 + 2] = b;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  // Subtle unmowed white clover clusters & golden dandelion dots scattered naturally.
  const rand = lcg(8011);
  for (let i = 0; i < 95; i += 1) {
    const fx = rand() * n;
    const fy = rand() * n;
    const yellow = rand() < 0.42;
    ctx.fillStyle = yellow ? 'rgba(255,235,120,0.72)' : 'rgba(248,248,236,0.62)';
    const rad = yellow ? 1.4 + rand() * 1.1 : 1.1 + rand() * 1.2;
    ctx.beginPath();
    ctx.arc(fx, fy, rad, 0, Math.PI * 2);
    ctx.fill();
  }
  tiles.wildLawn = metres(finish(c), 7.5, 7.5);
  return tiles.wildLawn;
}

/** Soft organic radial alpha-feathered patch texture for dry lawn wear, leaf litter, and dirt scuffs. */
export function yardPatchTexture(): Tile {
  if (tiles.yardPatch) return tiles.yardPatch;
  const n = 128;
  const [c, ctx] = makeCanvas(n, n);
  const grain = tileNoise(n, 8219, 3, 10);
  const fine = tileNoise(n, 8291, 2, 24);
  const img = ctx.createImageData(n, n);
  for (let y = 0; y < n; y += 1) {
    const dy = (y + 0.5) / n - 0.5;
    for (let x = 0; x < n; x += 1) {
      const dx = (x + 0.5) / n - 0.5;
      const idx = y * n + x;
      const r = Math.hypot(dx, dy) * 2;
      const edgeNoise = (grain[idx] - 0.5) * 0.34;
      const falloff = Math.max(0, Math.min(1, 1 - (r + edgeNoise - 0.25) / 0.72));
      const smooth = falloff * falloff * (3 - 2 * falloff);
      const shadeVal = 0.88 + (fine[idx] - 0.5) * 0.24 + (grain[idx] - 0.5) * 0.14;
      const v = Math.max(0, Math.min(255, Math.round(shadeVal * 255)));
      img.data[idx * 4] = v;
      img.data[idx * 4 + 1] = v;
      img.data[idx * 4 + 2] = Math.max(0, v - 6);
      img.data[idx * 4 + 3] = Math.round(smooth * 218);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = finish(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tiles.yardPatch = tex;
  return tiles.yardPatch;
}

/** Light broom-finished residential concrete with subtle expansion joints (tiles every 3.6 m). */
export function yardPavingTexture(): Tile {
  if (tiles.yardPaving) return tiles.yardPaving;
  const n = 256;
  const [c, ctx] = makeCanvas(n, n);
  const grain = tileNoise(n, 8111, 3, 24);
  const img = ctx.createImageData(n, n);
  for (let i = 0; i < n * n; i += 1) {
    const v = Math.max(0, Math.min(255, Math.round((0.92 + (grain[i] - 0.5) * 0.14) * 255)));
    img.data[i * 4] = v;
    img.data[i * 4 + 1] = v;
    img.data[i * 4 + 2] = Math.max(0, v - 3);
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  // Subtle concrete control joints every 1.8 m (128 px).
  ctx.fillStyle = 'rgba(40,42,46,0.18)';
  ctx.fillRect(0, 0, n, 2);
  ctx.fillRect(0, 128, n, 2);
  ctx.fillRect(0, 0, 2, n);
  ctx.fillRect(128, 0, 2, n);
  tiles.yardPaving = metres(finish(c), 3.6, 3.6);
  return tiles.yardPaving;
}

/** Vertical redwood/cedar privacy-fence planks with board seams and top rail (tiles 2.4 m x 1.8 m). */
export function fencePlankTexture(): Tile {
  if (tiles.fencePlanks) return tiles.fencePlanks;
  const n = 128;
  const [c, ctx] = makeCanvas(n, n);
  const random = lcg(9203);
  const boards = 16;
  const bw = n / boards;
  for (let i = 0; i < boards; i += 1) {
    const tone = 210 + Math.floor(random() * 44);
    ctx.fillStyle = `rgb(${tone},${Math.round(tone * 0.97)},${Math.round(tone * 0.93)})`;
    ctx.fillRect(i * bw, 0, bw - 1, n);
    // Vertical plank seam.
    ctx.fillStyle = 'rgba(28,20,14,0.34)';
    ctx.fillRect(i * bw + bw - 1, 0, 1, n);
  }
  // Subtle top cap shadow & mid backing rail shadow.
  ctx.fillStyle = 'rgba(24,18,12,0.24)';
  ctx.fillRect(0, 0, n, 5);
  ctx.fillStyle = 'rgba(24,18,12,0.12)';
  ctx.fillRect(0, 56, n, 4);
  ctx.fillRect(0, n - 12, n, 12);
  tiles.fencePlanks = metres(finish(c), 2.4, 1.8);
  return tiles.fencePlanks;
}

/** Poured concrete sidewalk slabs with 1.5 m expansion joints (ribbon UV: u across width, v = run / 3 m). */
export function sidewalkTexture(): Tile {
  if (tiles.sidewalk) return tiles.sidewalk;
  const n = 256;
  const [c, ctx] = makeCanvas(n, n);
  const grain = tileNoise(n, 9407, 3, 24);
  const img = ctx.createImageData(n, n);
  for (let i = 0; i < n * n; i += 1) {
    const v = Math.max(0, Math.min(255, Math.round((0.94 + (grain[i] - 0.5) * 0.14) * 255)));
    img.data[i * 4] = v;
    img.data[i * 4 + 1] = v;
    img.data[i * 4 + 2] = Math.max(0, v - 3);
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  // Crisp expansion-joint grooves every 1.5 m (2 slabs per 3 m tile) with subtle sunlit bevel.
  for (const y of [0, 128]) {
    ctx.fillStyle = 'rgba(35,38,42,0.26)';
    ctx.fillRect(0, y, n, 2);
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.fillRect(0, y + 2, n, 1);
  }
  // Subtle outer back-of-sidewalk edge shadow against lawns.
  ctx.fillStyle = 'rgba(35,38,42,0.16)';
  ctx.fillRect(0, 0, 3, n);
  ctx.fillRect(n - 3, 0, 3, n);
  const tex = finish(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tiles.sidewalk = tex;
  return tiles.sidewalk;
}

/** Weathered residential street asphalt with wheel-track patina and concrete curb-and-gutter edges. */
export function localStreetTexture(): Tile {
  if (tiles.localStreet) return tiles.localStreet;
  const n = 256;
  const [c, ctx] = makeCanvas(n, n);
  const grain = tileNoise(n, 9511, 3, 24);
  const img = ctx.createImageData(n, n);
  for (let y = 0; y < n; y += 1) {
    for (let x = 0; x < n; x += 1) {
      const idx = y * n + x;
      const u = x / n;
      // Subtle twin wheel-track wear darkening in each travel lane.
      const wearL = Math.exp(-(((u - 0.30) / 0.11) ** 2)) * 0.06;
      const wearR = Math.exp(-(((u - 0.70) / 0.11) ** 2)) * 0.06;
      const g = 0.96 - wearL - wearR + (grain[idx] - 0.5) * 0.15;
      img.data[idx * 4] = Math.max(0, Math.min(255, Math.round(92 * g)));
      img.data[idx * 4 + 1] = Math.max(0, Math.min(255, Math.round(95 * g)));
      img.data[idx * 4 + 2] = Math.max(0, Math.min(255, Math.round(100 * g)));
      img.data[idx * 4 + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  // Concrete curb top lip, curb drop shadow, and gutter pan along both sides of the carriageway.
  const drawCurb = (left: boolean): void => {
    const lipX = left ? 0 : n - 3;
    const shadeX = left ? 3 : n - 6;
    const gutX = left ? 6 : n - 13;
    ctx.fillStyle = '#cfccc3';
    ctx.fillRect(lipX, 0, 3, n);
    ctx.fillStyle = '#4e5156';
    ctx.fillRect(shadeX, 0, 3, n);
    ctx.fillStyle = '#a8a69e';
    ctx.fillRect(gutX, 0, 7, n);
    // Faint gutter joint lines every 2.5 m (64 px on 10 m repeat).
    ctx.fillStyle = 'rgba(40,42,46,0.22)';
    for (let y = 0; y < n; y += 64) ctx.fillRect(gutX, y, 7, 2);
  };
  drawCurb(true);
  drawCurb(false);
  const tex = finish(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tiles.localStreet = tex;
  return tiles.localStreet;
}
