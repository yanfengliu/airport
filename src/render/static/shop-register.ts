import { Vector3 } from 'three';
import type { Layout } from '../../shared/layout.ts';
import { insidePolygon, type Fitting } from '../../sim/terminal/fittings.ts';
import { FLOOR } from '../../sim/terminal/plan.ts';
import type { ShopCounter } from '../../sim/terminal/shop-counter.ts';
import type { Terminals } from '../../sim/terminal/terminals.ts';
import { rgb, type MeshBuilder, type RGB } from '../builder.ts';

/** Keep each display in its own room. The nearest module to the door can be both
 * the selected pastry case and the only counter with a usable staff entrance. */
export function reserveShopRegisters(t: Terminals, merchandise: Map<Fitting, string>, layout: Layout): Map<Fitting, string> {
  const occupied = new Set<Fitting>();
  for (const p of t.plan.places) {
    const f = t.counterAt(p)?.register;
    if (f) occupied.add(f);
  }
  for (const p of t.plan.places) {
    const f = t.counterAt(p)?.register;
    if (!f || p.room < 0) continue;
    const stock = merchandise.get(f);
    if (!stock) continue;
    const room = layout.terminals.areas[p.room].poly;
    const other = t.fittings.items.find(g => g.kind === f.kind && g.floor === f.floor && g.length === f.length &&
      g.width === f.width && g.height === f.height && !occupied.has(g) && !merchandise.has(g) && insidePolygon(room, g.x, g.y));
    if (other) {
      merchandise.delete(f);
      merchandise.set(other, stock);
    }
  }
  return merchandise;
}

interface Surfaces { keys: Vector3; reader: Vector3 }

/** In the fitted counter's metres, +X along its heading, +Y up, +Z towards the
 * customer. Use the actual post, including the tills worked off-centre. */
export function registerSurfaces(site: ShopCounter): Surfaces | null {
  const f = site.register;
  if (!f || (f.kind !== 'counter' && f.kind !== 'till')) return null;
  const offset = (site.clerk[0] - f.x) * Math.cos(f.heading) + (site.clerk[1] - f.y) * Math.sin(f.heading);
  const cafe = f.kind === 'counter';
  // The café worktop is recessed between the two raised ends. Keep the full
  // keyboard on one plane. The shop till has a bottle at centre and a jar at +X.
  const shift = offset - 0.26;
  const raised = cafe && Math.abs(shift) > 0.52;
  const x = raised ? Math.sign(shift) * 0.81 : Math.max(-0.84, Math.min(cafe ? 0.52 : 0.36, shift));
  const keys = new Vector3(x, cafe ? (raised ? 1.15 : 1.12) : 1.18, 0.095 - f.width / 2);
  // The cups on the café model start at X = 0.467 on the public edge.
  const reader = new Vector3(Math.min(cafe ? 0.4 : 0.86, offset - 0.08), cafe ? 1.18 : 1.21, f.width / 2 - 0.09);
  return { keys, reader };
}

const CASE = rgb(0x252e37), EDGE = rgb(0x43515d), GLASS = rgb(0x153743), GUTTER = rgb(0x0f171e);
const KEY = rgb(0xa6b4be), WHITE = rgb(0xe5f5f0), CYAN = rgb(0x57c6d4), GREEN = rgb(0x4dc789);
const ACTIONS = [rgb(0xd95746), rgb(0xe6b847), GREEN];

/** All the small faces go into the existing level mesh. The keyboard, monitor
 * and payment terminal use the same solid panel at three different inclinations. */
function register(b: MeshBuilder, f: Fitting, floor: number, { keys, reader }: Surfaces) {
  const c = Math.cos(f.heading), s = Math.sin(f.heading);
  function panel(x: number, y: number, z: number, width: number, length: number, thickness: number,
    pitch = 0, colour = CASE, slotted = false) {
    const a = Math.sin(pitch), d = Math.cos(pitch), w = width / 2, l = length / 2;
    // u across the panel, v along it, n normal to its visible face.
    function vertex(u: number, v: number, n: number, nx: number, ny: number, nz: number, paint: RGB) {
      const h = y + v * a + n * d, depth = z + v * d - n * a;
      return b.vertex(f.x + c * (x + u) + s * depth, f.y + s * (x + u) - c * depth,
        floor + h, c * nx + s * nz, s * nx - c * nz, ny, paint);
    }
    function face(u: number, v: number, width: number, length: number, paint: RGB, n = 0.002) {
      const p = (i: number, j: number) => vertex(u + i * width / 2, v + j * length / 2, n, 0, d, -a, paint);
      b.quad(p(-1, -1), p(-1, 1), p(1, 1), p(1, -1));
    }
    face(0, 0, width, length, colour, 0);
    const under = (u: number, v: number) => vertex(u, v, -thickness, 0, -d, a, CASE);
    // The horizontal pieces sit flush on a solid support.
    if (pitch) b.quad(under(-w, -l), under(w, -l), under(w, l), under(-w, l));
    for (const side of [-1, 1]) {
      const end = (v: number, n: number) => vertex(side * w, side * v, n, side, 0, 0, CASE);
      b.quad(end(l, 0), end(l, -thickness), end(-l, -thickness), end(-l, 0));
      const edge = (u: number, n: number) => vertex(side * u, side * l, n, 0, side * a, side * d, EDGE);
      const strip = (x0: number, x1: number, top: number, bottom: number) =>
        b.quad(edge(x0, top), edge(x0, bottom), edge(x1, bottom), edge(x1, top));
      if (side < 0 || !slotted) {
        strip(-w, w, 0, -thickness);
        continue;
      }
      // A 54 mm card slides into the public end of the reader, parallel to
      // its key face. The back of the opening lies beyond the inserted tip.
      const half = 0.029, top = -0.009, bottom = -0.013;
      strip(-w, -half, 0, -thickness);
      strip(half, w, 0, -thickness);
      strip(-half, half, 0, top);
      strip(-half, half, bottom, -thickness);
      const rim = [[-half, top], [-half, bottom], [half, bottom], [half, top]];
      const back = rim.map(([u, n]) => vertex(u, l - 0.018, n, 0, a, d, GUTTER));
      b.quad(back[0], back[1], back[2], back[3]);
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4;
        const nx = [1, 0, -1, 0][i], ny = [0, 1, 0, -1][i];
        const wall = (k: number, into: number) => vertex(rim[k][0], l - into, rim[k][1], nx, ny * d, -ny * a, GUTTER);
        b.quad(wall(i, 0), wall(j, 0), wall(j, 0.018), wall(i, 0.018));
      }
    }
    return face;
  }

  // The café prep shelf is 89 cm high. A cash drawer brings its keyboard
  // above the shelf. On either raised worktop only a thin plate is needed.
  const { x, y, z } = keys;
  const shelf = f.kind === 'counter' && Math.abs(x) < 0.66;
  const deck = f.kind === 'counter' ? 1.12 : 1.15;
  const base = y - 0.022;
  panel(x, base, z + 0.084, 0.266, 0.30, base - (shelf ? 0.89 : deck));
  if (shelf) {
    const drawer = panel(x, 0.995, z - 0.070, 0.235, 0.135, 0.006, Math.PI / 2, EDGE);
    drawer(0, 0.022, 0.09, 0.017, GUTTER);
    drawer(0, 0.029, 0.09, 0.005, KEY, 0.003);
  }
  const board = panel(x, y - 0.002, z, 0.254, 0.125, 0.020, 0, GUTTER);
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 9; col++) {
      const colour = col === 8 ? ACTIONS[row] : col < 3 || row === 2 ? KEY : EDGE;
      board((col - 4) * 0.026, (row - 1) * 0.035, 0.022, 0.029, colour);
    }
  }

  // A compact 10-inch display facing the clerk, on a short rear post.
  panel(x, 1.255, z + 0.19, 0.063, 0.032, 1.255 - base, 0, EDGE);
  const screen = panel(x, 1.292, z + 0.162, 0.255, 0.178, 0.029, 1.32);
  screen(0, 0, 0.228, 0.142, GLASS);
  screen(0, 0.057, 0.226, 0.021, CYAN, 0.004);
  for (let i = 0; i < 3; i++) {
    screen(-0.055, 0.029 - i * 0.022, 0.089 - i * 0.014, 0.008, WHITE, 0.004);
    screen(0.077, 0.029 - i * 0.022, 0.037, 0.008, KEY, 0.004);
  }
  screen(0.059, -0.046, 0.084, 0.025, GREEN, 0.004);

  // The public pad tips towards its user, 3 cm rise per 10 cm back from the
  // edge. Its front row carries the cancel, correct and confirm keys.
  panel(reader.x, deck + 0.045, reader.z, 0.077, 0.065, 0.045);
  const pad = panel(reader.x, reader.y - 0.002, reader.z, 0.104, 0.144, 0.023, -Math.atan(0.30), CASE, true);
  pad(0, -0.035, 0.078, 0.046, GLASS);
  pad(0, -0.032, 0.048, 0.009, CYAN, 0.004);
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 3; col++) {
      pad((col - 1) * 0.026, row * 0.018, 0.020, 0.013, row === 3 ? ACTIONS[col] : KEY);
    }
  }
}

/** Add one checkout only at the module which has a cashier. Kiosks served in
 * an aisle and tall retail displays have no supporting worktop. */
export function shopRegisters(b: MeshBuilder, t: Terminals, lv: 'up' | 'down', merchandise: ReadonlyMap<Fitting, string>,
  available?: (kind: 'counter' | 'till') => boolean): void {
  for (const place of t.plan.places) {
    const site = t.counterAt(place), f = site?.register;
    if (!site || !f || (f.floor === FLOOR.arrivals) !== (lv === 'down') || merchandise.has(f)) continue;
    if (available && (f.kind === 'counter' || f.kind === 'till') && !available(f.kind)) continue;
    const surfaces = registerSurfaces(site);
    if (surfaces) register(b, f, t.plan.heightAt(f.floor, f.x, f.y), surfaces);
  }
}
