import type { Terminals } from '../../sim/terminal/terminals.ts';
import { box, MeshBuilder, rgb } from '../builder.ts';
import { printedSigns, signFace } from './sign-face.ts';

const navy = rgb(0x162b40), rim = rgb(0x485865), steel = rgb(0x8797a2);

/** Attach the wayfinding boards to the actual desk backwalls, which can
 * be offset from the mapped centre to clear the road underneath. */
export function connectionSigns(terminal: Terminals, frame: MeshBuilder) {
  const panels = new MeshBuilder();
  const { plan, fittings } = terminal;
  for (const desk of plan.recheck) {
    const wall = fittings.items.find(item => item.kind === 'backwall' && item.floor === desk.floor &&
      Math.hypot(item.x - desk.x, item.y - desk.y) < 6);
    if (!wall) continue;
    const { x, y, heading } = wall;
    const base = plan.heightAt(wall.floor, x, y) + wall.height;
    const half = Math.min(2.46, wall.length / 2);
    for (const d of [-half * 0.66, half * 0.66]) {
      box(frame, x + d * Math.cos(heading), y + d * Math.sin(heading),
        base, base + 0.57, 0.035, 0.035, heading, steel, steel);
    }
    box(frame, x, y, base + 0.57, base + 1.53, half, 0.072, heading, navy, rim);
    for (const turn of [-1, 1]) signFace(panels, x, y, base + 1.05, heading + turn * Math.PI / 2,
      0.079, half - 0.035, 0.445, [0, 1, 0, 1]);
  }
  if (!panels.vertexCount) return null;
  const canvas = document.createElement('canvas');
  canvas.width = 1152;
  canvas.height = 212;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#112942';
  ctx.fillRect(0, 0, 1152, 212);
  ctx.fillStyle = '#ffc649';
  ctx.fillRect(0, 0, 212, 212);
  ctx.fillStyle = '#112942';
  ctx.fillRect(36, 73, 140, 93);
  ctx.fillRect(76, 42, 60, 11);
  ctx.fillRect(76, 53, 11, 23);
  ctx.fillRect(125, 53, 11, 23);
  ctx.fillStyle = '#ffc649';
  for (const x of [56, 146]) ctx.fillRect(x, 73, 10, 93);
  ctx.font = 'bold 89px Helvetica, Arial, sans-serif';
  ctx.fillStyle = '#ffffff';
  ctx.fillText('Connecting Flights', 256, 97, 852);
  ctx.font = '61px Helvetica, Arial, sans-serif';
  ctx.fillStyle = '#d1e7f5';
  ctx.fillText('Baggage Re-check', 260, 177);
  return printedSigns(panels, canvas, 'interior-connecting-flights');
}
