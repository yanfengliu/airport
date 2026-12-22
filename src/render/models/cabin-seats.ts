// Local fittings for the aircraft cutaway. Dimensions are full sizes in the same
// x (nose), y (left), height (up) coordinates as the seat map. Build a prototype
// once per seat style and instance it for the rows.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { CabinDeck, CabinSeat } from '../../shared/cabin.ts';
import { MeshBuilder, rgb, shade } from '../builder.ts';
import { seatCover, upholstery } from './seat-upholstery.ts';
import { economyFittings } from './seat-fittings.ts';

const hard = new THREE.BoxGeometry();
const soft = new RoundedBoxGeometry(1, 1, 1, 1, 0.08);

/** Preserve the bevel radius when changing the proportions of the same part. */
export class CabinParts extends MeshBuilder {
  block(x: number, y: number, h: number, length: number, width: number, height: number,
    hex: number, radius = 0, lean = 0): void {
    const template = radius ? soft : hard;
    const { position: p, normal: n } = template.attributes;
    const r = Math.min(radius, length / 2, width / 2, height / 2);
    const c = Math.cos(lean), s = Math.sin(lean), colour = rgb(hex);
    const first = this.vertexCount;
    for (let i = 0; i < p.count; i++) {
      const nx = n.getX(i), ny = -n.getZ(i), nh = n.getY(i);
      const dx = Math.sign(p.getX(i)) * (length / 2 - r) + nx * r;
      const dy = -Math.sign(p.getZ(i)) * (width / 2 - r) + ny * r;
      const dh = Math.sign(p.getY(i)) * (height / 2 - r) + nh * r;
      this.vertex(x + c * dx - s * dh, y + dy, h + c * dh + s * dx,
        c * nx - s * nh, ny, c * nh + s * nx, shade(colour, 0.89 + 0.22 * dh / height));
    }
    const indices = template.index;
    for (let i = 0; i < (indices?.count ?? p.count); i += 3) {
      if (indices) this.tri(first + indices.getX(i), first + indices.getX(i + 1), first + indices.getX(i + 2));
      else this.tri(first + i, first + i + 1, first + i + 2);
    }
  }
}

const SHELL = 0x253343, ALLOY = 0x9aa6b1;
const WALNUT = 0x5c3e2a, WALNUT_TOP = 0x6f4c34, CHAMPAGNE = 0xcfb27c, IVORY = 0xe9e2d4;
const SLATE_OUT = 0x2b3a4b, PEARL_IN = 0xd6dde2, BRONZE = 0xc2a26b, SCREEN_BG = 0x101e2b, SCREEN_GLOW = 0x274a6b;

function seatGeometry(seat: CabinSeat): THREE.BufferGeometry {
  const b = new CabinParts();
  const { width, pitch, cabinClass, suite, economyPlus } = seat;
  const isFirst = cabinClass === 'first';
  const isBiz = cabinClass === 'business';
  const isPrem = cabinClass === 'premium';
  const isFirstSuite = isFirst && suite;
  const isBizPod = isBiz && suite;
  const isDomFirst = isFirst && !suite;

  // Keep the seated passenger hip/cushion/backrest anchor identical across all classes so
  // every seated pose and lap belt fits with zero clipping, while giving each class its own
  // unmistakable silhouette, upholstery, armrests, privacy enclosure, ottoman and IFE screen.
  const bay = Math.min(width, isFirstSuite ? 0.74 : isBizPod ? 0.68 : isDomFirst ? 0.62 : isPrem ? 0.58 : 0.56);
  const cushion = bay - 0.058;

  // Floor rails, braced cross beam and under-seat frame.
  b.block(0.05, 0, 0.307, 0.105, width - 0.02, 0.069, isFirstSuite ? WALNUT : 0x4a535b);
  for (const side of [-1, 1]) {
    const y = side * (bay / 2 - 0.083);
    b.block(0.06, y, 0.015, 0.345, 0.038, 0.03, 0x56616b);
    b.block(0.057, y, 0.16, 0.071, 0.037, 0.29, isFirst ? CHAMPAGNE : ALLOY, 0, 0.25);
  }
  if (cabinClass === 'economy') {
    upholstery(b, cushion, economyPlus);
    economyFittings(b, seat, bay, cushion);
    return b.build();
  }
  const cloth = isFirstSuite ? 0x7d4c32 : isDomFirst ? 0x5d2e38 : isBiz ? 0x1e3550 : 0x1e5c6b;
  const piping = isFirstSuite ? 0xdcc29a : isDomFirst ? 0xd4b47c : isBiz ? BRONZE : 0x67b1b8;
  const headBase = isFirstSuite ? 0x653b25 : isDomFirst ? 0x452028 : isBiz ? 0x16283e : 0x164452;
  const antimacassar = isFirst ? 0xf3ece0 : isBiz ? 0xe3e7ea : 0xdfeaeb;
  const shellHex = isFirstSuite ? WALNUT : isDomFirst ? 0x3b2c2a : isBiz ? SLATE_OUT : SHELL;
  b.block(0.069, 0, 0.355, 0.439, cushion + 0.009, 0.059, shellHex, 0.019);
  b.block(0.075, 0, 0.408, 0.46, cushion, 0.084, cloth, 0.036);

  // Plush bolster front lip & quilted stitching accents on First, Business and Premium Economy.
  if (isFirst || isBiz || isPrem) {
    b.block(0.302, 0, 0.398, 0.038, cushion * 0.96, 0.076, cloth, 0.028);
  }
  if (isPrem || isDomFirst) {
    // Folded padded calf / leg rest tucked below the front seat edge (clear of walking corridor).
    b.block(0.285, 0, 0.235, 0.044, cushion * 0.88, 0.215, cloth, 0.016, -0.22);
    b.block(0.262, 0, 0.235, 0.018, cushion * 0.86, 0.20, ALLOY, 0.006, -0.22);
  }

  // Back shell, centre pad, lumbar panel, seam piping and wraparound headrest.
  const back = (offset: number, y: number, h: number, d: number, w: number, height: number, hex: number, r = 0) =>
    b.block(-0.115 - 0.10 * (h - 0.45) + offset, y, h, d, w, height, hex, r, 0.10);
  back(-0.064, 0, 0.858, 0.064, cushion + 0.014, 0.924, shellHex, 0.031);
  back(-0.027, 0, 0.82, 0.072, cushion, 0.805, cloth, 0.035);
  back(0.010, 0, 0.757, 0.024, cushion * 0.76, 0.593, cloth, 0.012);
  if (isFirst || isBiz) {
    // Horizontal leather quilting ribs across the backrest for First and Business Class.
    for (let k = 0; k < 4; k++) {
      back(0.020, 0, 0.58 + k * 0.125, 0.014, cushion * 0.72, 0.014, piping);
    }
  }
  for (const side of [-1, 1]) {
    back(0.01, side * cushion * 0.389, 0.765, 0.016, 0.010, 0.592, piping);
    // Keep headrest wing projection uniform across classes so wide hat brims clear every row.
    back(0.028, side * cushion * 0.444, 1.164, 0.126, cushion * 0.128, 0.235, cloth, 0.026);
  }
  back(0.006, 0, 1.173, 0.11, cushion * 0.84, 0.242, headBase, 0.037);
  back(0.006, 0, 1.245, 0.124, cushion * 0.65, 0.128, antimacassar, 0.014);
  back(0.070, 0, 1.201, 0.004, cushion * 0.62, 0.020, piping);

  // Seatback fittings facing the row behind (non-suite seats only: suites have enclosed privacy shells).
  if (!suite) {
    if (isDomFirst || isPrem) {
      // Larger recessed seatback IFE screen + metallic frame for Domestic First and Premium Economy.
      back(-0.098, 0, 1.015, 0.018, cushion * 0.74, 0.215, SCREEN_BG, 0.010);
      back(-0.109, 0, 1.015, 0.007, cushion * 0.67, 0.180, SCREEN_GLOW, 0.004);
      back(-0.095, 0, 0.74, 0.018, cushion * 0.84, 0.23, isDomFirst ? WALNUT : 0x263848, 0.008);
      back(-0.106, 0, 0.56, 0.032, cushion * 0.82, 0.18, isDomFirst ? 0x452028 : 0x182636, 0.014);
    } else {
      // A non-suite business seat still carries the original entertainment display.
      back(-0.095, 0, 1.06, 0.014, cushion * 0.58, 0.15, SCREEN_BG, 0.007);
      back(-0.103, 0, 1.06, 0.005, cushion * 0.51, 0.12, SCREEN_GLOW, 0.003);
      back(-0.095, 0, 0.835, 0.017, cushion * 0.87, 0.255, 0x101e2b, 0.008);
      back(-0.106, 0, 0.830, 0.016, cushion * 0.807, 0.232, 0xa2b2bd, 0.008);
      back(-0.123, 0, 0.955, 0.024, 0.056, 0.034, 0xe3e7e7, 0.008);
      back(-0.100, 0.038, 0.613, 0.012, 0.186, 0.165, 0xe6dfcb);
      back(-0.108, 0.038, 0.673, 0.008, 0.183, 0.023, 0xd76c47);
      back(-0.106, 0, 0.554, 0.036, cushion * 0.84, 0.196, 0x182636, 0.015);
      back(-0.122, 0, 0.644, 0.012, cushion * 0.85, 0.018, 0x3a4a59);
    }
  }

  // Armrests: fixed solid cocktail-top arms on Domestic First & Premium Economy; plush arms on suites;
  // keep outer arms strictly inside seat width.
  for (const side of [-1, 1]) {
    const end = side === 1 ? seat.left : seat.right;
    if (!end && side === -1 && width === bay) continue;
    const inset = end || width > bay ? (isDomFirst || isPrem ? 0.030 : 0.026) : 0;
    const y = side * (bay / 2 - inset);
    if (isDomFirst || isPrem) {
      b.block(0.05, y, 0.34, 0.44, 0.050, 0.54, isDomFirst ? WALNUT : 0x3d4f5e, 0.014);
      b.block(0.072, y, 0.625, 0.43, 0.056, 0.048, isDomFirst ? WALNUT_TOP : 0xc6d0d6, 0.016);
      b.block(0.075, y, 0.654, 0.38, 0.046, 0.024, cloth, 0.012);
    } else {
      b.block(-0.071, y, 0.482, 0.064, 0.038, 0.274, isFirst ? CHAMPAGNE : ALLOY, 0.01, 0.08);
      b.block(0.081, y, 0.603, 0.405, 0.043, 0.055, isFirst ? WALNUT_TOP : 0x84929e, 0.017);
      b.block(0.077, y, 0.638, 0.417, 0.048, 0.043, isFirstSuite ? cloth : isBiz ? SLATE_OUT : SHELL, 0.018);
    }
  }

  // Side consoles / cocktail tables in the extra width beyond the seat bay (First, Business, wide Premium).
  if (width > bay + 0.055) {
    for (const side of [-1, 1]) {
      const y = side * (bay + width) / 4;
      const w = (width - bay) / 2;
      const bodyCol = isFirstSuite ? WALNUT : isDomFirst ? 0x4b3529 : isBiz ? SLATE_OUT : 0x5c6e7f;
      const topCol = isFirstSuite ? WALNUT_TOP : isDomFirst ? CHAMPAGNE : isBiz ? 0xd9d4c7 : 0xc2b598;
      b.block(0.075, y, 0.295, 0.52, w - 0.006, 0.59, bodyCol, 0.018);
      b.block(0.075, y, 0.605, 0.53, w - 0.004, 0.040, topCol, 0.012);
      if (isFirstSuite || isBizPod) {
        // Metallic rim strip + recessed stowage cubby accent on suite/pod credenza.
        b.block(0.075, y, 0.630, 0.48, w - 0.022, 0.010, isFirstSuite ? CHAMPAGNE : BRONZE, 0.004);
      }
    }
  }

  // Widebody First Class Private Suite enclosure: high walnut/ivory privacy walls, open doorway
  // clear of the passenger's row-entry path (x in [-0.10, +0.56]), footrest ottoman, bedside
  // reading sconce and dedicated 24" widescreen IFE monitor.
  if (isFirstSuite) {
    const outerHalf = width / 2 - 0.018;
    const aisleSide = Math.sign(seat.aisle - seat.y) || 1;
    const closedSide = -aisleSide;
    // Full-width high rear suite bulkhead (warm ivory inner wall, dark walnut outer, gold top rail).
    b.block(-0.34, 0, 0.65, 0.072, width - 0.032, 1.30, WALNUT, 0.028);
    b.block(-0.296, 0, 0.65, 0.018, width - 0.068, 1.24, IVORY, 0.010);
    b.block(-0.34, 0, 1.315, 0.082, width - 0.030, 0.030, CHAMPAGNE, 0.010);
    // Full-length privacy wall along the window/inner-suite divider side.
    b.block(0.30, closedSide * (outerHalf - 0.028), 0.65, 1.32, 0.056, 1.30, WALNUT, 0.024);
    b.block(0.30, closedSide * (outerHalf - 0.058), 0.65, 1.26, 0.016, 1.22, IVORY, 0.008);
    b.block(0.30, closedSide * (outerHalf - 0.028), 1.315, 1.33, 0.064, 0.030, CHAMPAGNE, 0.010);
    // Warm-amber bedside sconce lamp mounted on the privacy wall beside the headrest.
    b.block(-0.08, closedSide * (outerHalf - 0.082), 1.02, 0.055, 0.034, 0.16, CHAMPAGNE, 0.010);
    b.block(-0.08, closedSide * (outerHalf - 0.098), 1.02, 0.038, 0.018, 0.12, 0xffe4ab, 0.006);
    // Sculpted aisle-side suite wings with an open doorway at x in [-0.10, +0.58] (zero passenger clipping!).
    b.block(-0.24, aisleSide * (outerHalf - 0.028), 0.65, 0.24, 0.056, 1.30, WALNUT, 0.022);
    b.block(-0.24, aisleSide * (outerHalf - 0.028), 1.315, 0.25, 0.064, 0.030, CHAMPAGNE, 0.010);
    b.block(0.77, aisleSide * (outerHalf - 0.028), 0.65, 0.38, 0.056, 1.30, WALNUT, 0.022);
    b.block(0.77, aisleSide * (outerHalf - 0.028), 1.315, 0.39, 0.064, 0.030, CHAMPAGNE, 0.010);
    // Dedicated padded footrest ottoman & walnut plinth directly opposite the armchair.
    b.block(0.78, 0, 0.18, 0.34, cushion * 0.90, 0.34, WALNUT, 0.018);
    b.block(0.78, 0, 0.39, 0.36, cushion * 0.92, 0.088, cloth, 0.032);
    // Forward suite console wall + large 24" widescreen IFE monitor facing the passenger.
    b.block(0.95, 0, 0.65, 0.060, width - 0.044, 1.30, WALNUT, 0.024);
    b.block(0.95, 0, 1.315, 0.070, width - 0.040, 0.030, CHAMPAGNE, 0.010);
    b.block(0.905, 0, 0.94, 0.026, 0.58, 0.34, SCREEN_BG, 0.012);
    b.block(0.890, 0, 0.94, 0.008, 0.54, 0.30, SCREEN_GLOW, 0.004);
  } else if (isBizPod) {
    // Business Class Lie-Flat Pod: curved slate/pearl privacy shell, bronze top rail,
    // forward footwell ottoman and 18" personal IFE monitor.
    const outerHalf = width / 2 - 0.018;
    const aisleSide = Math.sign(seat.aisle - seat.y) || 1;
    const closedSide = -aisleSide;
    const compact = pitch < 1.6; // transcon B752 2-2 flat-bed pod vs widebody 1-2-1 pod
    const podFore = compact ? 0.64 : 0.82;
    // Curved rear privacy shell.
    b.block(-0.34, 0, 0.58, 0.076, width - 0.034, 1.15, SLATE_OUT, 0.032);
    b.block(-0.296, 0, 0.58, 0.016, width - 0.070, 1.09, PEARL_IN, 0.010);
    b.block(-0.34, 0, 1.168, 0.084, width - 0.032, 0.026, BRONZE, 0.009);
    // Non-aisle privacy wing & rear aisle head-shield (entry zone stays open!).
    if (!compact || seat.left || seat.right) {
      const sideLen = podFore + 0.34;
      b.block((podFore - 0.34) / 2, closedSide * (outerHalf - 0.024), 0.57, sideLen, 0.048, 1.13, SLATE_OUT, 0.022);
      b.block((podFore - 0.34) / 2, closedSide * (outerHalf - 0.024), 1.148, sideLen + 0.01, 0.056, 0.024, BRONZE, 0.008);
    }
    b.block(-0.23, aisleSide * (outerHalf - 0.024), 0.57, 0.22, 0.048, 1.13, SLATE_OUT, 0.020);
    b.block(-0.23, aisleSide * (outerHalf - 0.024), 1.148, 0.23, 0.056, 0.024, BRONZE, 0.008);
    // Forward footwell ottoman & personal 18" IFE monitor.
    b.block(podFore - 0.14, 0, 0.17, 0.28, cushion * 0.84, 0.32, SLATE_OUT, 0.016);
    b.block(podFore - 0.14, 0, 0.365, 0.30, cushion * 0.86, 0.074, cloth, 0.028);
    b.block(podFore, 0, 0.62, 0.050, width - 0.048, 1.12, SLATE_OUT, 0.022);
    b.block(podFore, 0, 1.19, 0.058, width - 0.044, 0.022, BRONZE, 0.008);
    b.block(podFore - 0.036, 0, 0.90, 0.024, Math.min(0.47, width - 0.12), 0.28, SCREEN_BG, 0.011);
    b.block(podFore - 0.049, 0, 0.90, 0.008, Math.min(0.43, width - 0.16), 0.24, SCREEN_GLOW, 0.004);
  }
  return b.build();
}

export function cabinSeats(deck: Pick<CabinDeck, 'seats'>, material: THREE.Material): THREE.InstancedMesh[] {
  const groups = new Map<string, CabinSeat[]>();
  for (const s of deck.seats) {
    const aisleSide = Math.sign(s.aisle - s.y) || 1;
    const key = [s.width, s.pitch, s.left, s.right, s.cabinClass, s.suite, s.economyPlus, s.suite ? aisleSide : 0].join('/');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(s);
  }
  return [...groups.values()].map(seats => {
    const finish = seats[0].cabinClass === 'economy' ? seatCover(material) : material;
    const mesh = new THREE.InstancedMesh(seatGeometry(seats[0]), finish, seats.length);
    mesh.name = 'cabin-seats-' + seats[0].cabinClass + '-' + seats[0].label;
    const matrix = new THREE.Matrix4();
    seats.forEach((seat, i) => mesh.setMatrixAt(i, matrix.makeTranslation(seat.x, 0, -seat.y)));
    mesh.receiveShadow = mesh.castShadow = true;
    return mesh;
  });
}
