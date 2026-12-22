// Rear fittings in the reclined backrest frame. Depth increases towards the
// following passenger. The outermost part, the tray catch, stays within 132 mm.
import { rgb, shade, type RGB } from '../builder.ts';
import type { CabinSeat } from '../../shared/cabin.ts';
import type { CabinParts } from './cabin-seats.ts';
import { placard } from './cabin-signs.ts';
import { backAt, finish, form, outline, type Sample } from './seat-upholstery.ts';

const ivory = rgb(0xd3d5d1), edge = rgb(0x969fa5), dark = rgb(0x293541);
const alloy = rgb(0xb9c4cb), rubber = rgb(0x30373c);

/** Short axle or push-button with end caps, along the row. */
function pivot(b: CabinParts, x: number, y: number, h: number, length: number, r: number, tint: RGB): void {
  const count = r > 0.019 ? 10 : 8;
  form(b, finish.hardware, [-1, 1].map(side => Array.from({ length: count }, (_, i): Sample => {
    const a = 2 * Math.PI * i / count;
    return [x + r * Math.sin(a), y + side * length / 2, h + r * Math.cos(a), tint];
  })));
}

function arm(b: CabinParts, y: number): void {
  // A paddle atop a cast rail, rounded at the nose. The rear flange carries
  // the axle and an eccentric retaining cap just outside the hinge.
  b.block(-0.073, y, 0.474, 0.056, 0.032, 0.258, 0x77858f, 0, 0.096);
  const lengths = [-0.12, -0.112, -0.078, 0.131, 0.242, 0.28, 0.287];
  const sections = lengths.map((x, i) => {
    const narrow = i === 0 || i === 6;
    const rise = 0.013 * Math.sin(Math.max(0, x + 0.065) * 8.7);
    const h = 0.62 + rise;
    const w = narrow ? 0.015 : 0.022;
    return [
      [x, y + w, h, edge], [x, y + w, h + 0.015, rubber],
      [x, y + w * 0.81, h + (narrow ? 0.016 : 0.023), rubber],
      [x, y - w * 0.81, h + (narrow ? 0.016 : 0.023), rubber],
      [x, y - w, h + 0.015, rubber], [x, y - w, h, edge],
      [x, y - w * 0.88, h - (narrow ? 0.014 : 0.029), ivory],
      [x, y + w * 0.88, h - (narrow ? 0.014 : 0.029), ivory],
    ] as Sample[];
  });
  form(b, finish.shell, sections);
  pivot(b, -0.08, y, 0.596, 0.046, 0.028, edge);
  pivot(b, -0.08, y, 0.596, 0.048, 0.014, alloy);
  pivot(b, 0.235, y, 0.614, 0.046, 0.008, dark);
}

function pocket(b: CabinParts, w: number): void {
  // The stretched bag opens around the literature, with a folded fabric rim
  // and the elastic net below. The safety card is physically inside the lip.
  const card = (d: number, y: number, h: number, width: number, height: number, colour: number) =>
    b.block(backAt(h) - d, y, h, 0.002, width, height, colour, 0, 0.1);
  card(0.079, -0.009, 0.597, 0.208, 0.162, 0x377089);
  card(0.082, 0.033, 0.602, 0.178, 0.168, 0xf1ede4);
  card(0.084, 0.033, 0.676, 0.171, 0.008, 0xcb5744);
  placard(b, backAt(0.65) - 0.086, 0.032, 0.65, -1, 0).words('SAFETY', 0, 0.013, dark, 0.003);
  const cloth = rgb(0x635c58);
  const rows: Sample[][] = [];
  for (const [h, depth, spread, strength] of [
    [0.433, 0.077, 0.81, 0.43], [0.462, 0.105, 0.925, 0.65],
    [0.566, 0.121, 1, 0.84], [0.619, 0.124, 1, 1], [0.625, 0.116, 1, 0.65],
  ]) {
    rows.push([1, 0.94, 0.77, 0.57, 0, -0.57, -0.77, -0.94, -1].map((u): Sample => {
      const y = u * w * spread * 0.428, z = h + 0.011 * u * u;
      const x = backAt(z) - 0.065 - (depth - 0.065) * (1 - u ** 8);
      return [x, y, z, shade(cloth, strength), y, z];
    }));
  }
  form(b, finish.pocket, rows, false);
}

function tray(b: CabinParts, w: number): void {
  const moulding = (h: number, width: number, height: number, r: number, layers: [number, number, RGB][], notch = 0) => {
    form(b, finish.shell, layers.map(([depth, inset, tint]) => {
      const curve = outline(width - 2 * inset, height - 2 * inset, r - inset, width < 0.1 ? 1 : 2);
      if (h > 1.12) {
        const top = height / 2 - inset;
        curve.splice(3, 0, [0.064, top], [0, top], [-0.064, top]);
        // Keep the square lower corners snug against the table edges.
        curve.splice(9, 6, ...outline(width - 2 * inset, height - 2 * inset, 0.013 - inset, 1).slice(4));
      }
      // A shallow finger scoop in the upper edge, swept with the same bevel as the face.
      if (notch) {
        const top = height / 2 - inset;
        curve.splice(3, 0, [0.053, top], [0.038, top - 0.006], [0.019, top - notch], [-0.019, top - notch],
          [-0.038, top - 0.006], [-0.053, top]);
      }
      return curve.map(([y, dh]): Sample => {
        const arch = h > 1.12 ? 0.024 * (y / 0.18) ** 2 * Math.max(0, dh / 0.16) : 0;
        const z = h + dh - arch;
        return [backAt(z) - depth, y, z, tint];
      });
    }));
  };
  const detail = (d: number, y: number, h: number, length: number, width: number, height: number, colour: number) =>
    b.block(backAt(h) - d, y, h, length, width, height, colour, 0, 0.10);

  // Light injection-moulded upper shroud. A deep arched handhold above the
  // folded device holder replaces the generic entertainment screen.
  moulding(1.124, w * 0.881, 0.328, 0.055, [[0.091, 0.008, ivory], [0.083, 0, ivory], [0.061, 0, edge]]);
  const recess: Sample[][] = [];
  for (const [d, width, height, colour] of [[0.089, 0.351, 0.131, ivory], [0.102, 0.344, 0.127, ivory], [0.103, 0.323, 0.112, edge],
    [0.096, 0.309, 0.1, rgb(0x655f5b)]] as const) {
    const ring = outline(width, height, 0.043, 3).reverse();
    ring.splice(12, 0, [-0.059, height / 2 + 0.004], [0, height / 2 + 0.005], [0.059, height / 2 + 0.004]);
    recess.push(ring.map(([y, dh]): Sample => {
      const z = 1.201 + dh - Math.max(0, dh + 0.04) * y * y * 9.5;
      return [backAt(z) - d, y, z, colour];
    }));
  }
  form(b, finish.shell, recess);
  detail(0.099, 0, 1.161, 0.007, 0.255, 0.007, 0x51504f);
  detail(0.099, 0, 1.228, 0.006, 0.054, 0.006, 0x303233);
  // USB socket and blue insert in a brushed surround beside the folded support.
  detail(0.094, -0.136, 1.091, 0.009, 0.036, 0.048, 0x858d90);
  detail(0.099, -0.136, 1.092, 0.004, 0.018, 0.011, 0x132532);
  detail(0.101, -0.136, 1.095, 0.003, 0.013, 0.003, 0x39a3c7);
  moulding(1.091, w * 0.49, 0.083, 0.012, [[0.101, 0.004, ivory], [0.097, 0, edge], [0.089, 0, dark]]);
  detail(0.104, 0, 1.126, 0.008, 0.071, 0.008, 0x899699);

  // The latch pivots across the shadow gap between shroud and stowed table.
  detail(0.077, 0, 0.946, 0.02, w * 0.83, 0.067, 0x57616b);
  moulding(0.827, w * 0.89, 0.26, 0.019, [[0.114, 0.008, ivory], [0.109, 0, ivory], [0.067, 0, edge]], 0.021);
  moulding(0.991, 0.093, 0.049, 0.018, [[0.119, 0.005, ivory], [0.113, 0, ivory], [0.091, 0, edge]]);
  moulding(0.958, 0.019, 0.061, 0.008, [[0.132, 0.004, alloy], [0.129, 0, edge], [0.115, 0, dark]]);
  for (const sign of [1, -1]) pivot(b, backAt(0.697) - 0.103, sign * w * 0.398, 0.697, 0.056, 0.013, alloy);
  detail(0.115, 0, 0.735, 0.003, 0.241, 0.026, 0xe3e3dc);
  placard(b, backAt(0.735) - 0.119, 0, 0.735, -1, 0).words('FASTEN BELT', 0, 0.011, dark, 0.002);
}

export function economyFittings(b: CabinParts, seat: CabinSeat, bay: number, cushion: number): void {
  tray(b, cushion);
  pocket(b, cushion);
  for (const side of [-1, 1]) {
    const end = side === 1 ? seat.left : seat.right;
    if (!end && side === -1 && seat.width === bay) continue;
    const inset = end || seat.width > bay ? 0.026 : 0;
    arm(b, side * (bay / 2 - inset));
  }
}
