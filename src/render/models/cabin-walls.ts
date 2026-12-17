// Removable side lining. The window surrounds are open right through the
// replacement skin, so an aisle view sees the actual wing, apron and weather.
import { Vector3 } from 'three';
import type { Cabin, CabinDeck } from '../../shared/cabin.ts';
import { ENTRY_HALF } from '../../shared/jet-bridge.ts';
import { rgb } from '../builder.ts';
import type { Crossing } from './cabin-crossing.ts';
import { CabinParts } from './cabin-seats.ts';
import { CEILING } from './cabin-bin.ts';
import { exitPanel } from './cabin-service.ts';
import { placard } from './cabin-signs.ts';

const PORCELAIN = 0xe4e8e6, LINER = 0xcdd4d6, EDGE = 0x7d8e9b, TRIM = 0xa8b6bf;
type Corner = [number, number, number];

function panel(b: CabinParts, corners: Corner[], hex: number): void {
  const [a, c, d] = corners.map(p => new Vector3(...p));
  const n = c.sub(a).cross(d.sub(a)).normalize(), colour = rgb(hex);
  const indices = corners.map(([x, y, h]) => b.vertex(x, y, h, n.x, n.y, n.z, colour));
  b.quad(indices[0], indices[1], indices[2], indices[3]);
}

function porthole(b: CabinParts, x: number, pitch: number, wall: number, outer: number, side: number, wide: boolean, door = false): void {
  const w = door ? 0.090 : wide ? 0.155 : 0.124, h = door ? 0.116 : wide ? 0.245 : 0.186;
  const half = door ? 0.28 : 0.68, centre = door ? 1.38 : 0.98;
  // A splined shoulder around the aperture, recessed trim, black gasket,
  // outer rim and the opposite face of the wall. All rings have the same
  // vertices at the corners of the panel to avoid slivers between windows.
  const rings: [number, number, number, number][] = [
    [pitch / 2, half, wall, door ? PORCELAIN : LINER],
    [w + 0.074, h + 0.09, wall, PORCELAIN],
    [w + 0.056, h + 0.073, wall - 0.011, 0xf6f7f4],
    [w + 0.034, h + 0.047, wall + 0.011, TRIM],
    [w + 0.014, h + 0.020, outer - 0.027, EDGE],
    [w, h, outer - 0.020, 0x1f323e],
    [w, h, outer, 0x526476],
    [w + 0.018, h + 0.02, outer, PORCELAIN],
    [pitch / 2, half, outer, PORCELAIN],
  ];
  const n = 24;
  let last: Corner[] | undefined;
  for (let i = 0; i <= n; i++) {
    const a = (i % n) * 2 * Math.PI / n, u = Math.cos(a), v = Math.sin(a);
    const square = 1 / Math.max(Math.abs(u), Math.abs(v));
    const slice = rings.map(([dx, dh, y], k): Corner => {
      const r = k === 0 || k === rings.length - 1 ? square : 1 / Math.pow(Math.abs(u) ** 2.6 + Math.abs(v) ** 2.6, 1 / 2.6);
      return [x + r * dx * u, side * y, centre + r * dh * v];
    });
    if (last) for (let k = 1; k < rings.length; k++) {
      panel(b, [last[k - 1], last[k], slice[k], slice[k - 1]], rings[k - 1][3]);
    }
    last = slice;
  }
}

/** Closed intermediate door. Dimensions include the surrounding trim.
 * The observation pane is a hole through both skins like each cabin window. */
function intermediateDoor(b: CabinParts, x: number, span: number, wall: number, outer: number, side: number): void {
  const block = (u: number, h: number, inset: number, w: number, z: number, d: number, colour: number, r = 0) =>
    b.block(x + u, side * (wall - inset - d/2), h, w, d, z, colour, r);
  b.block(x, side * (wall + outer) / 2, 0.70, span, outer - wall, 0.80, LINER);
  porthole(b, x, span, wall - 0.014, outer, side, true, true);
  const gasket = 0x475665, red = 0xb43123;
  for (const dir of [-1,1]) {
    block(dir * (span/2 - 0.016), 1.00, 0.001, 0.029, 1.956, 0.020, gasket, 0.009);
    block(dir * (span/2 - 0.044), 1.00, 0.001, 0.028, 1.950, 0.027, PORCELAIN, 0.010);
    b.block(x + dir * (span/2 - 0.006), side * (outer + 0.002), 0.992, 0.012, 0.006, 1.95, EDGE);
    b.block(x, side * (outer + 0.002), 0.992 + dir * 0.974, span, 0.006, 0.012, EDGE);
  }
  block(0, 1.963, 0, span - 0.038, 0.030, 0.022, gasket, 0.007);
  block(0, 1.80, -0.005, span - 0.11, 0.292, 0.020, PORCELAIN, 0.009);
  block(0, 1.813, 0.015, 0.258, 0.103, 0.026, gasket, 0.011);
  exitPanel(b, x, side * (wall - 0.042), 1.813, 0, -side, 0);
  // Lower slide pack, flexible edges, two securing catches and the sill.
  block(0, 0.574, -0.004, span - 0.11, 1.063, 0.021, PORCELAIN, 0.010);
  block(0, 0.398, 0.014, span - 0.175, 0.651, 0.133, TRIM, 0.06);
  block(0, 0.402, 0.093, span - 0.193, 0.612, 0.104, 0xdce2e3, 0.05);
  block(0, 0.204, 0.195, 0.201, 0.066, 0.006, gasket);
  block(0, 0.204, 0.199, 0.174, 0.038, 0.005, 0xf1f0e7);
  for (const dir of [-1, 1]) {
    block(0.383 * dir, 0.670, 0.154, 0.073, 0.096, 0.044, EDGE, 0.014);
    block(0.383 * dir, 0.677, 0.198, 0.049, 0.059, 0.012, 0xeaece4);
    block(dir * 0.435, 1.297, 0.013, 0.086, 0.413, 0.037, TRIM, 0.017);
    for (const up of [-1,1]) block(dir * 0.435, 1.297 + up * 0.144, 0.045, 0.053, 0.057, 0.073, gasket, 0.021);
    block(dir * 0.435, 1.297, 0.095, 0.043, 0.327, 0.038, 0xdde4e0, 0.019);
  }
  block(0, 0.0035, -0.016, span - 0.044, 0.007, 0.228, EDGE);
  // The pivot and handle sit in a recess below the window.
  block(0, 0.912, 0.017, 0.494, 0.172, 0.014, gasket, 0.007);
  block(0.166, 0.899, 0.031, 0.103, 0.134, 0.087, TRIM, 0.032);
  block(0.009, 0.921, 0.094, 0.382, 0.050, 0.043, red, 0.021);
  block(-0.165, 0.93, 0.096, 0.081, 0.062, 0.043, red, 0.014);
  block(-0.36, 0.917, 0.018, 0.076, 0.114, 0.021, EDGE);
  block(-0.36, 0.917, 0.039, 0.040, 0.065, 0.009, 0xf2dc84);
  const arrow = placard(b, x - 0.220, side * (wall - 0.021), 1.042, 0, -side);
  const ink = rgb(red);
  arrow.line(0, -0.020, 0, 0.068, 0.014, ink);
  for (const dir of [-1, 1]) arrow.line(0, 0.068, dir * 0.030, 0.038, 0.014, ink);
}

export function cabinWall(cabin: Cabin, deck: CabinDeck, side: number, outer: number, entry: boolean,
  crossings: readonly Crossing[]) {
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
    span(aft, door - ENTRY_HALF);
    span(door + ENTRY_HALF, fore);
    blank(end, door - ENTRY_HALF);
    blank(door + ENTRY_HALF, fore);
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
  // Lay each window run between its doors. No glazed panel behind an exit.
  const windows = (a: number, b: number) => {
    const n = Math.round((b - a) / (wide ? 0.635 : 0.542)), pitch = (b - a) / n;
    for (let i = 0; i < n; i++) {
      const x = a + (i + 0.5) * pitch;
      porthole(panel, x, pitch, wall, outer, side, wide);
      panel.block(x - pitch / 2, side * (wall - 0.001), 0.98, 0.004, 0.003, 1.36, TRIM);
    }
  };
  let from = end;
  for (const exit of crossings) {
    windows(exit.fore, from);
    blank(exit.x + exit.width / 2, exit.fore);
    intermediateDoor(panel, exit.x, exit.width, wall, outer, side);
    blank(exit.aft, exit.x - exit.width / 2);
    from = exit.aft;
  }
  windows(start, from);
  const upper = (a: number, b: number) => panel.block((a + b) / 2, y, 1.825, b - a, width, 0.33, LINER);
  if (entry) {
    upper(aft, door - ENTRY_HALF);
    upper(door + ENTRY_HALF, fore);
    panel.block(door, y, 1.985, 2 * ENTRY_HALF, width, 0.01, LINER);
  } else upper(aft, fore);
  panel.block((fore + aft) / 2, y, (CEILING + 1.99) / 2, fore - aft, width + 0.014, CEILING - 1.99, EDGE);
  return { rim, panel };
}
