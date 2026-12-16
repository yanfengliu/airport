// Local fittings for the aircraft cutaway. Dimensions are full sizes in the same
// x (nose), y (left), height (up) coordinates as the seat map. Build a prototype
// once per seat style and instance it for the rows.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { CabinDeck, CabinSeat } from '../../shared/cabin.ts';
import { MeshBuilder, rgb, shade } from '../builder.ts';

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

const SHELL = 0x253343, CLOTH = 0x325272, SEAM = 0x54789a, ALLOY = 0x9aa6b1;

function seatGeometry(seat: CabinSeat): THREE.BufferGeometry {
  const b = new CabinParts();
  const { width, pitch } = seat;
  const suite = pitch > 1.2, premium = width > 0.59;
  const bay = Math.min(width, suite ? 0.70 : 0.60);
  const cushion = bay - 0.059;
  const cloth = suite ? 0x4a516b : premium ? 0x285d6b : CLOTH;
  const piping = suite ? 0xb79e80 : premium ? 0x519397 : SEAM;
  // Two rails on the floor carry a braced cross beam and the seat pan.
  b.block(0.05, 0, 0.307, 0.105, width, 0.069, 0x4a535b);
  for (const side of [-1, 1]) {
    const y = side * (bay / 2 - 0.083);
    b.block(0.06, y, 0.015, 0.345, 0.038, 0.03, 0x56616b);
    b.block(0.057, y, 0.16, 0.071, 0.037, 0.29, ALLOY, 0, 0.25);
  }
  b.block(0.069, 0, 0.355, 0.439, cushion + 0.009, 0.059, SHELL, 0.019);
  b.block(0.075, 0, 0.408, 0.46, cushion, 0.084, cloth, 0.036);
  // Back shell, centre pad, lumbar panel, seam piping and wraparound headrest.
  const back = (offset: number, y: number, h: number, d: number, w: number, height: number, hex: number, r = 0) =>
    b.block(-0.115 - 0.10 * (h - 0.45) + offset, y, h, d, w, height, hex, r, 0.10);
  back(-0.064, 0, 0.858, 0.064, cushion + 0.014, 0.924, SHELL, 0.031);
  back(-0.027, 0, 0.82, 0.072, cushion, 0.805, cloth, 0.035);
  back(0.010, 0, 0.757, 0.024, cushion * 0.76, 0.593, cloth, 0.012);
  for (const side of [-1, 1]) {
    back(0.01, side * cushion * 0.389, 0.765, 0.016, 0.009, 0.592, piping);
    back(0.028, side * cushion * 0.444, 1.164, 0.126, cushion * 0.122, 0.227, cloth, 0.025);
  }
  back(0.006, 0, 1.173, 0.11, cushion * 0.84, 0.242, premium ? 0x20384b : 0x243e59, 0.037);
  back(0.006, 0, 1.245, 0.124, cushion * 0.65, 0.128, 0xc4d7e0, 0.014);
  back(0.070, 0, 1.201, 0.004, cushion * 0.62, 0.017, piping);
  // Recessed tray table, latch and a folded information card in its stretch pocket.
  back(-0.095, 0, 0.856, 0.017, cushion * 0.87, 0.271, 0x101e2b, 0.008);
  back(-0.106, 0, 0.85, 0.016, cushion * 0.807, 0.246, 0xa2b2bd, 0.008);
  back(-0.123, 0, 0.98, 0.024, 0.056, 0.034, 0xe3e7e7, 0.008);
  back(-0.100, 0.038, 0.613, 0.012, 0.186, 0.165, 0xe6dfcb);
  back(-0.108, 0.038, 0.673, 0.008, 0.183, 0.023, 0xd76c47);
  back(-0.106, 0, 0.554, 0.036, cushion * 0.84, 0.196, 0x182636, 0.015);
  back(-0.122, 0, 0.644, 0.012, cushion * 0.85, 0.018, 0x3a4a59);
  // One shared arm in the middle of a bank. Keep aisle arms inside the bay.
  for (const side of [-1, 1]) {
    const end = side === 1 ? seat.left : seat.right;
    if (!end && side === -1 && width === bay) continue;
    const y = side * (bay / 2 - (end || width > bay ? 0.026 : 0));
    b.block(-0.071, y, 0.482, 0.064, 0.038, 0.274, ALLOY, 0.01, 0.08);
    b.block(0.081, y, 0.603, 0.405, 0.043, 0.055, 0x84929e, 0.017);
    b.block(0.077, y, 0.638, 0.417, 0.048, 0.043, SHELL, 0.018);
  }
  if (width > bay + 0.055) {
    for (const side of [-1, 1]) {
      const y = side * (bay + width) / 4, w = (width - bay) / 2;
      b.block(0.075, y, 0.29, 0.52, w - 0.005, 0.58, 0x687687, 0.018);
      b.block(0.075, y, 0.596, 0.526, w - 0.004, 0.038, 0xc2b598, 0.01);
    }
  }
  if (suite) {
    b.block(-0.34, 0, 0.551, 0.094, width - 0.034, 1.102, 0x718496, 0.035);
    b.block(-0.398, 0, 0.905, 0.035, 0.475, 0.28, 0x101e2b, 0.013);
    b.block(-0.418, 0, 0.905, 0.009, 0.446, 0.246, 0x2d506f);
  }
  return b.build();
}

export function cabinSeats(deck: CabinDeck, material: THREE.Material): THREE.InstancedMesh[] {
  const groups = new Map<string, CabinSeat[]>();
  for (const s of deck.seats) {
    const key = [s.width, s.pitch, s.left, s.right].join('/');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(s);
  }
  return [...groups.values()].map(seats => {
    const mesh = new THREE.InstancedMesh(seatGeometry(seats[0]), material, seats.length);
    mesh.name = 'cabin-seats-' + seats[0].label;
    const matrix = new THREE.Matrix4();
    seats.forEach((seat, i) => mesh.setMatrixAt(i, matrix.makeTranslation(seat.x, 0, -seat.y)));
    mesh.receiveShadow = mesh.castShadow = true;
    return mesh;
  });
}
