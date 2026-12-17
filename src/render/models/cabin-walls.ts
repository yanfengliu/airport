// Removable side lining. The window surrounds are open right through the
// replacement skin, so an aisle view sees the actual wing, apron and weather.
import { Vector3 } from 'three';
import type { Cabin, CabinDeck } from '../../shared/cabin.ts';
import { rgb } from '../builder.ts';
import { CabinParts } from './cabin-seats.ts';

const PORCELAIN = 0xe4e8e6, LINER = 0xcdd4d6, EDGE = 0x7d8e9b, TRIM = 0xa8b6bf;
type Corner = [number, number, number];

function panel(b: CabinParts, corners: Corner[], hex: number): void {
  const [a, c, d] = corners.map(p => new Vector3(...p));
  const n = c.sub(a).cross(d.sub(a)).normalize(), colour = rgb(hex);
  const indices = corners.map(([x, y, h]) => b.vertex(x, y, h, n.x, n.y, n.z, colour));
  b.quad(indices[0], indices[1], indices[2], indices[3]);
}

function porthole(b: CabinParts, x: number, pitch: number, wall: number, outer: number, side: number, wide: boolean): void {
  const w = wide ? 0.155 : 0.124, h = wide ? 0.245 : 0.186;
  // A splined shoulder around the aperture, recessed trim, black gasket,
  // outer rim and the opposite face of the wall. All rings have the same
  // vertices at the corners of the panel to avoid slivers between windows.
  const rings: [number, number, number, number][] = [
    [pitch / 2, 0.68, wall, LINER],
    [w + 0.074, h + 0.09, wall, PORCELAIN],
    [w + 0.056, h + 0.073, wall - 0.011, 0xf6f7f4],
    [w + 0.034, h + 0.047, wall + 0.011, TRIM],
    [w + 0.014, h + 0.020, outer - 0.027, EDGE],
    [w, h, outer - 0.020, 0x1f323e],
    [w, h, outer, 0x526476],
    [w + 0.018, h + 0.02, outer, PORCELAIN],
    [pitch / 2, 0.68, outer, PORCELAIN],
  ];
  const n = 24;
  let last: Corner[] | undefined;
  for (let i = 0; i <= n; i++) {
    const a = (i % n) * 2 * Math.PI / n, u = Math.cos(a), v = Math.sin(a);
    const square = 1 / Math.max(Math.abs(u), Math.abs(v));
    const slice = rings.map(([dx, dh, y], k): Corner => {
      const r = k === 0 || k === rings.length - 1 ? square : 1 / Math.pow(Math.abs(u) ** 2.6 + Math.abs(v) ** 2.6, 1 / 2.6);
      return [x + r * dx * u, side * y, 0.98 + r * dh * v];
    });
    if (last) for (let k = 1; k < rings.length; k++) {
      panel(b, [last[k - 1], last[k], slice[k], slice[k - 1]], rings[k - 1][3]);
    }
    last = slice;
  }
}

export function cabinWall(cabin: Cabin, deck: CabinDeck, side: number, outer: number, entry: boolean) {
  const rim = new CabinParts(), panel = new CabinParts();
  const { door, aft, fore } = cabin, { wall, aisles } = deck;
  const y = side * (wall + outer) / 2, width = outer - wall;
  const wide = aisles.length === 2;
  const span = (first: number, last: number) => {
    const x = (first + last) / 2, length = last - first;
    rim.block(x, y, 0.15, length, width, 0.30, TRIM);
    rim.block(x, side * (wall - 0.007), 0.072, length, 0.015, 0.144, 0x435568);
    rim.block(x, y, 0.299, length, width + 0.01, 0.012, 0x768a99);
  };
  const blank = (first: number, last: number) => {
    if (last > first) panel.block((first + last) / 2, y, 0.98, last - first, width, 1.36, LINER);
  };
  const start = aft + 0.75, end = door - 0.69;
  if (entry) {
    span(aft, door - 0.53);
    span(door + 0.53, fore);
    blank(end, door - 0.53);
    blank(door + 0.53, fore);
  } else {
    span(aft, fore);
    blank(end, fore);
    // Door opposite the bridge. Mark the inner panel and the recessed pull.
    panel.block(door, side * (wall - 0.016), 0.99, 0.936, 0.034, 1.965, EDGE, 0.016);
    panel.block(door, side * (wall - 0.037), 0.99, 0.901, 0.026, 1.916, PORCELAIN, 0.012);
    panel.block(door, side * (wall - 0.055), 1.392, 0.243, 0.019, 0.313, EDGE, 0.009);
    panel.block(door, side * (wall - 0.067), 1.392, 0.191, 0.014, 0.265, 0x658ea6, 0.007);
    panel.block(door, side * (wall - 0.067), 0.87, 0.381, 0.036, 0.127, TRIM, 0.018);
    panel.block(door, side * (wall - 0.108), 0.883, 0.329, 0.049, 0.053, 0xa74335, 0.018);
  }
  blank(aft, start);
  const n = Math.round((end - start) / (wide ? 0.635 : 0.542));
  const pitch = (end - start) / n;
  for (let i = 0; i < n; i++) {
    const x = start + (i + 0.5) * pitch;
    porthole(panel, x, pitch, wall, outer, side, wide);
    panel.block(x - pitch / 2, side * (wall - 0.001), 0.98, 0.004, 0.003, 1.36, TRIM);
  }
  const upper = (a: number, b: number) => panel.block((a + b) / 2, y, 1.825, b - a, width, 0.33, LINER);
  if (entry) {
    upper(aft, door - 0.53);
    upper(door + 0.53, fore);
    panel.block(door, y, 1.985, 1.06, width, 0.01, LINER);
  } else upper(aft, fore);
  panel.block((fore + aft) / 2, y, 2.003, fore - aft, width + 0.014, 0.026, EDGE);
  return { rim, panel };
}

/** The luggage shelf has a rolled lip above the seat, then the individual
 * doors. A clear band over the windows carries the indirect light strip. */
export function cabinBins(cabin: Cabin, deck: CabinDeck, side: number): CabinParts {
  const b = new CabinParts();
  const start = Math.max(cabin.aft + 0.22, deck.seats.at(-1)!.x - 0.72);
  const end = Math.min(cabin.door - 0.66, deck.seats[0].x + 0.95);
  const x = (start + end) / 2, l = end - start;
  const inside = Math.max(...deck.aisles.map(a => a * side)) + 0.36;
  const width = deck.wall - inside;
  const y = side * (inside + width / 2);
  const n = Math.max(1, Math.round(l / 1.45));
  // The highest hat in the crouched shuffle clears the 1.68 m shelf by 31 mm.
  b.block(x, side * (deck.wall - 0.08), 1.693, l, 0.16, 0.026, 0xfff9df);
  b.block(x, y, 1.855, l, width, 0.29, TRIM, 0.022);
  b.block(x, y, 1.6925, l, width - 0.015, 0.025, LINER, 0.012);
  b.block(x, side * (inside + 0.004), 1.697, l, 0.081, 0.034, 0x617a8d, 0.014);
  for (let i = 0; i < n; i++) {
    const cx = start + (i + 0.5) * l / n;
    b.block(cx, side * (inside + 0.01), 1.858, l / n - 0.012, 0.16, 0.284, PORCELAIN, 0.037);
    b.block(cx, side * (inside - 0.074), 1.784, 0.21, 0.024, 0.068, EDGE, 0.012);
    b.block(cx, side * (inside - 0.089), 1.800, 0.17, 0.024, 0.033, LINER, 0.01);
  }
  return b;
}
