// Boarding-pass readers. The glass and display use the IER 602 dimensions
// (80 x 60 mm, 3.5 inch 320 x 240). The stand and housing are our own.
import type { Server } from '../../sim/terminal/queue.ts';
import type { Terminals } from '../../sim/terminal/terminals.ts';
import { MeshBuilder, box, rgb } from '../builder.ts';
import { printedSigns } from './sign-face.ts';
import { CONFIG } from '../../sim/config.ts';

const CASE = rgb(0x495669), EDGE = rgb(0x202930), STEEL = rgb(0xabbac5), RIM = rgb(0xd9e1e7);
const DARK = rgb(0x111a25), GLASS = rgb(0x5fadc4), WHITE = rgb(0xffffff);
const signals = ['standby', 'ready', 'reading', 'accepted'] as const;
const COLOURS = ['#253848', '#23b6ed', '#ffb423', '#00ed93'];

/** Only a completed hand-off into the bridge earns a green indication. A
 * service may finish after cutoff, and a counter call precedes the walk up. */
export function readerSignal(s: Server, time: number) {
  const elapsed = time - (s.reader?.acceptedAt ?? -Infinity);
  if (elapsed < 0 && elapsed >= -CONFIG.dt) return 'reading';
  if (elapsed >= 0 && elapsed < 1.1 && (s.serving < 0 || !s.arrived)) return 'accepted';
  if (s.serving < 0) return 'standby';
  return s.arrived && time >= s.arrivedAt ? 'reading' : 'ready';
}

/** Turn each head towards the passenger in its own lane, even on offset approaches. */
export function readerGlass(s: Server) {
  const f = s.reader!.fixture;
  const heading = Math.atan2(s.y - f.y, s.x - f.x);
  return { x: f.x + 0.038 * Math.cos(heading), y: f.y + 0.038 * Math.sin(heading), height: f.height - 0.094, heading };
}

// One icon for each state, with a strip of solid colour along the bottom for the pilot lights.
function icons() {
  const canvas = document.createElement('canvas');
  canvas.width = 320 * signals.length;
  canvas.height = 288;
  const ctx = canvas.getContext('2d')!;
  for (const [i, label] of signals.entries()) {
    const x = i * 320;
    ctx.fillStyle = COLOURS[i];
    ctx.fillRect(x, 0, 320, 288);
    ctx.fillStyle = label === 'accepted' ? '#00543a' : '#122137';
    ctx.fillRect(x, 0, 320, 248);
    ctx.lineWidth = 17;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = COLOURS[i];
    ctx.beginPath();
    if (label === 'accepted') {
      ctx.moveTo(x + 89, 81); ctx.lineTo(x + 142, 129); ctx.lineTo(x + 233, 37);
    } else if (label === 'reading') {
      ctx.arc(x + 160, 85, 54, 0.22, 5.84);
      ctx.moveTo(x + 160, 51); ctx.lineTo(x + 160, 85); ctx.lineTo(x + 180, 99);
    } else {
      ctx.rect(x + 80, 36, 160, 98);
      for (const u of [106, 128, 157, 188, 209]) {
        ctx.moveTo(x + u, 68); ctx.lineTo(x + u, 102);
      }
    }
    ctx.stroke();
    ctx.font = 'bold 51px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = i ? '#ffffff' : '#6d879d';
    ctx.fillText(['Standby', 'Scan pass', 'Reading', 'Proceed'][i], x + 160, 211, 290);
  }
  return canvas;
}

function pedestal(frame: MeshBuilder, lights: MeshBuilder, lane: Server, floor: number) {
  const f = lane.reader!.fixture, g = readerGlass(lane);
  const dx = Math.cos(g.heading), dy = Math.sin(g.heading);
  const top = floor + g.height;
  const head = (depth: number, from: number, to: number, width: number, length: number, side = CASE, cap = RIM) =>
    box(frame, f.x + dx * depth, f.y + dy * depth, top + from, top + to, width / 2, length / 2, g.heading + Math.PI / 2, side, cap);

  box(frame, f.x, f.y, floor - 0.004, floor + 0.024, 0.12, 0.12, f.heading, EDGE, STEEL);
  box(frame, f.x, f.y, floor + 0.024, top - 0.06, 0.055, 0.064, f.heading, STEEL, CASE);
  box(frame, f.x, f.y, floor + 0.024, floor + 0.103, 0.065, 0.073, f.heading, CASE, EDGE);
  head(0, -0.11, -0.072, 0.147, 0.171, EDGE, CASE);
  head(0, -0.072, -0.024, 0.178, 0.217);
  head(0, -0.024, -0.005, 0.18, 0.219, STEEL, EDGE);
  head(0, -0.005, -0.003, 0.172, 0.21, EDGE, DARK);
  head(0.038, -0.003, -0.001, 0.091, 0.071, EDGE, STEEL);
  head(0.038, -0.001, 0, 0.08, 0.06, GLASS, GLASS);

  // Wedge behind the glass. The front is inclined towards the passenger.
  const c = 0.8, s = 0.6;
  const at = (u: number, v: number, z: number) => [f.x + v * dx - u * dy, f.y + v * dy + u * dx, top + z] as const;
  const end = (u: number) => at(u, -0.018, -0.003);
  const peak = (u: number) => at(u, -0.09, 0.093);
  const rear = (u: number) => at(u, -0.105, 0.093);
  const base = (u: number) => at(u, -0.105, -0.003);
  const strip = (low: typeof end, high: typeof end, nx: number, ny: number, nz: number, colour: typeof WHITE) => {
    const v = (p: ReturnType<typeof at>) => frame.vertex(...p, nx, ny, nz, colour);
    frame.quad(v(low(-0.075)), v(low(0.075)), v(high(0.075)), v(high(-0.075)));
  };
  strip(end, peak, c * dx, c * dy, s, EDGE);
  strip(peak, rear, 0, 0, 1, STEEL);
  strip(rear, base, -dx, -dy, 0, CASE);
  for (const sign of [-1, 1]) {
    const v = (p: typeof end) => frame.vertex(...p(sign * 0.075), -dy * sign, dx * sign, 0, CASE);
    if (sign > 0) frame.quad(v(end), v(base), v(rear), v(peak));
    else frame.quad(v(end), v(peak), v(rear), v(base));
  }

  // Panel UVs occupy the first column for now. The live display moves right by
  // whole columns. All these faces share a single emissive material.
  const screen = (u: number, v: number) => lights.vertex(...at(0.03556 * u, -0.053 - s * 0.02667 * v, 0.046 + c * 0.02667 * v),
    c * dx, c * dy, s, WHITE, (0.5 + u * 0.49) / signals.length, 1 - (120 - v * 118) / 288);
  lights.quad(screen(-1, -1), screen(1, -1), screen(1, 1), screen(-1, 1));
  const led = (u: number, v: number, z: number) => lights.vertex(...at(u, v, z), 0, 0, 1, WHITE, 0.5 / signals.length, 0.06);
  // Wrap the status light around the lip, visible to the agent while a pass covers the glass.
  lights.quad(led(-0.064, 0.093, -0.002), led(0.064, 0.093, -0.002), led(0.064, 0.083, -0.002), led(-0.064, 0.083, -0.002));
  lights.quad(led(-0.064, 0.11, -0.021), led(0.064, 0.11, -0.021), led(0.064, 0.11, -0.009), led(-0.064, 0.11, -0.009));
  lights.quad(led(0.064, -0.106, 0.062), led(-0.064, -0.106, 0.062), led(-0.064, -0.106, 0.077), led(0.064, -0.106, 0.077));
}

export function boardingReaders(t: Terminals, frame: MeshBuilder) {
  const b = new MeshBuilder();
  const lanes: { gate: number; i: number; begin: number; end: number; column: number }[] = [];
  for (const [gate, queue] of t.queues) for (const [i, lane] of queue.servers.entries()) {
    if (!lane.reader) continue;
    const f = lane.reader.fixture, begin = b.vertexCount;
    pedestal(frame, b, lane, t.plan.heightAt(f.floor, f.x, f.y));
    lanes.push({ gate, i, begin, end: b.vertexCount, column: 0 });
  }
  if (!lanes.length) return null;
  const mesh = printedSigns(b, icons(), 'interior-up-boarding-readers');
  const uv = mesh.geometry.getAttribute('uv');
  function update(world: Terminals, time: number) {
    let changed = false;
    for (const lane of lanes) {
      const s = world.queues.get(lane.gate)!.servers[lane.i];
      const column = signals.indexOf(readerSignal(s, time));
      if (column === lane.column) continue;
      const delta = (column - lane.column) / signals.length;
      for (let j = lane.begin; j < lane.end; j++) uv.setX(j, uv.getX(j) + delta);
      lane.column = column;
      changed = true;
    }
    if (changed) uv.needsUpdate = true;
  }
  update(t, 0);
  return { mesh, update };
}
