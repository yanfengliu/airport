// Folded seats and interphones at intermediate exits. EP 3 640 136 B1
// §0011 shows a 20 by 11.5 inch stowed seat. In the thin version the
// pan stacks below the backrest (EP 3 868 664 B1 §§0030–0034).
import { rgb } from '../builder.ts';
import { CEILING } from './cabin-bin.ts';
import type { CabinParts } from './cabin-seats.ts';
import { placard } from './cabin-signs.ts';

const SHELL = 0x536578, DARK = 0x1b2b3b, ALLOY = 0xadbcc6;
const WEB = 0x202632, UPHOLSTERY = 0x40637c, TRIM = 0xdadfdb;
const mount = 0.04, offset = 0.019;

/** Both sides use the same backing. Return the length of unglazed lining. */
export function attendantStation(b: CabinParts, edge: number, wall: number, facing: number, space: number): number {
  const depth = space >= 0.39 ? 0.2921 : 0.10;
  if (space < depth + offset + mount + 0.03) return 0;
  const base = edge - facing * (depth + offset);
  for (const side of [-1, 1]) {
    const y = side * (wall - 0.425);
    const part = (u: number, v: number, h: number, d: number, w: number, z: number, c: number, r = 0) =>
      b.block(base + facing * u, y + side * v, h, d, w, z, c, r);
    const front = (u: number, v: number, h: number) => placard(b, base + facing * u, y + side * v, h, facing, 0);
    part(-mount / 2, -0.057, CEILING / 2, mount, 0.964, CEILING, TRIM, 0.012);
    part(-mount / 2, -0.057, 0.068, mount + 0.004, 0.964, 0.136, SHELL, 0.002);
    part(0.006, 0, 1.785, 0.016, 0.244, 0.08, DARK, 0.008);
    front(0.015, 0, 1.785).words('CREW', 0, 0.038, rgb(0xf5f2e8));
    const thin = depth === 0.1;
    // Head pad, lumbar cushion and the upturned pan with its hard underside.
    part(0.019, 0, 1.012, 0.041, 0.508, 1.239, SHELL, 0.019);
    part(0.046, 0, 1.013, 0.022, 0.461, 1.196, DARK, 0.01);
    const face = thin ? 0.078 : 0.118;
    const pad = (h: number, w: number, z: number, u: number, c: number) =>
      part((u + 0.048)/2, 0, h, u - 0.048, w, z, c, 0.029);
    pad(1.495, 0.425, 0.207, face + 0.016, UPHOLSTERY);
    pad(1.142, 0.433, 0.467, face, UPHOLSTERY);
    const pan = thin ? 0.093 : 0.218;
    pad(0.665, 0.423, 0.437, pan - 0.017, UPHOLSTERY);
    part(pan - 0.011, 0, 0.663, 0.025, 0.446, 0.43, ALLOY, 0.012);
    part(pan, 0, 0.665, 0.009, 0.376, 0.37, SHELL, 0.004);
    part(pan + 0.001, 0, 0.807, 0.012, 0.126, 0.028, DARK, 0.005);
    if (!thin) {
      // Underseat stowage and flush pull, behind the hinged pan.
      part((depth - 0.012) / 2, 0, 0.228, depth - 0.012, 0.508, 0.409, SHELL, 0.021);
      part(depth - 0.011, 0, 0.23, 0.010, 0.453, 0.327, ALLOY, 0.003);
      part(depth - 0.005, 0, 0.327, 0.005, 0.124, 0.059, DARK);
      part(depth - 0.002, 0, 0.336, 0.004, 0.098, 0.019, TRIM);
    }
    const strap = front(face + 0.002, 0, 0);
    for (const k of [-1, 1]) {
      part(pan * 0.50, k * 0.235, 0.461, pan, 0.037, 0.092, SHELL, 0.012);
      part(pan - 0.003, k * 0.235, 0.461, 0.014, 0.021, 0.053, ALLOY);
      part(face - 0.006, k * 0.149, 1.35, 0.023, 0.078, 0.037, DARK, 0.009);
      strap.line(k * 0.149, 1.34, k * 0.021, 0.975, 0.044, rgb(WEB));
      // The line primitive extends the stroke by half the webbing width.
      // Capture the end under a guide, inboard of the rounded seat edge.
      strap.line(k * 0.166, 0.952, k * 0.021, 0.975, 0.044, rgb(WEB));
      part(face + 0.003, k * 0.181, 0.951, 0.016, 0.034, 0.067, DARK, 0.006);
    }
    part(face + 0.006, 0, 0.978, 0.012, 0.094, 0.079, ALLOY, 0.006);
    part(face + 0.015, 0, 0.978, 0.008, 0.051, 0.051, 0xc04430, 0.004);
    // Call panel, handset on its cradle and a short loop of cord.
    part(0.013, -0.385, 1.374, 0.032, 0.185, 0.482, SHELL, 0.012);
    part(0.03, -0.385, 1.566, 0.009, 0.143, 0.056, DARK);
    part(0.036, -0.385, 1.566, 0.005, 0.117, 0.026, 0x8ad2c7);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) {
      part(0.03, -0.334 + (i - 1) * 0.024, 1.47 - 0.029*j, 0.012, 0.019, 0.018, ALLOY);
    }
    part(0.064, -0.423, 1.329, 0.026, 0.044, 0.25, DARK, 0.012);
    for (const k of [-1, 1]) part(0.053, -0.423, 1.329 + k * 0.106, 0.057, 0.071, 0.061, DARK, 0.02);
    part(0.039, -0.341, 1.206, 0.027, 0.033, 0.041, DARK, 0.006);
    const cord = front(0.049, -0.383, 1.119);
    const f = (t: number) => 0.085 - 0.182 * Math.sin(t * Math.PI);
    for (let i = 0; i < 12; i++) {
      const t = i / 12, v = (i+1) / 12;
      cord.line((t-0.5) * 0.084, f(t), (v-0.5) * 0.084, f(v), 0.008, rgb(WEB));
    }
  }
  return depth + offset + mount + 0.009;
}
