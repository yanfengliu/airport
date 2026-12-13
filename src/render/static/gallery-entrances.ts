import type * as THREE from 'three';
import { CONFIG } from '../../sim/config.ts';
import { FLOOR } from '../../sim/terminal/plan.ts';
import type { Terminals } from '../../sim/terminal/terminals.ts';
import { MeshBuilder, box, rgb, wallPolygon, type RGB } from '../builder.ts';
import { solidMesh } from './common.ts';
import { roadPortals } from './terminals.ts';
import { printedSigns, signFace } from './sign-face.ts';

const NAVY = rgb(0x193651), METAL = rgb(0x95a6af), PANEL = rgb(0xe0e6e6);
const MAT = rgb(0x496070), GOLD = rgb(0xffc74d), WHITE = rgb(0xffffff);

/** A short section of the adjoining gate walk remains in the cutaway. The traveller
 * changes views under its canopy and comes out through the open, labelled threshold. */
export function galleryEntrances(t: Terminals, material: THREE.Material): THREE.Mesh[] {
  const doors = [...new Set(t.galleryDoors.values())];
  if (!doors.length) return [];
  const frame = new MeshBuilder(), signs = new MeshBuilder();
  const canvas = document.createElement('canvas');
  const width = 448, height = 96;
  canvas.width = width;
  canvas.height = height * doors.length;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#102b46';
  ctx.fillRect(0, 0, width, canvas.height);
  ctx.textBaseline = 'middle';
  const { halfWidth: w, outside, cover } = CONFIG.walking.gallery;
  const depth = outside + cover;
  doors.forEach(({ x, y, heading, gates, inside }, i) => {
    const h = t.plan.heightAt(FLOOR.arrivals, inside.x, inside.y);
    const nx = Math.cos(heading), ny = Math.sin(heading);
    const part = (a: number, b: number, side: number, half: number, low: number, high: number, colour: RGB, top = colour) => {
      const along = (a + b) / 2;
      box(frame, x + nx * along - ny * side, y + ny * along + nx * side, h + low, h + high, (b - a) / 2, half, heading, colour, top);
    };
    // Carry the raised gallery's base around its approaches too, leaving service roads open.
    const cornerAt = (along: number, side: number) => [x + nx * along - ny * side, y + ny * along + nx * side];
    const outer = [...cornerAt(-depth, -w), ...cornerAt(0.12, -w), ...cornerAt(0.12, w), ...cornerAt(-depth, w)];
    wallPolygon(frame, { outer }, 0, h - 0.33, rgb(0x747e85), 0, edge => roadPortals(t.plan.paving, edge));
    part(-depth, 0.12, 0, w, -0.33, 0, METAL, PANEL);
    part(-depth, 1.1, 0, w - 0.23, 0, 0.018, MAT);
    for (const side of [-1, 1]) {
      part(-depth, 0, side * (w - 0.09), 0.09, 0, 3, PANEL, NAVY);
      part(-depth, 0, side * (w - 0.19), 0.02, 0, 0.19, METAL);
      part(-0.17, 0.16, side * (w - 0.1), 0.13, 0, 2.38, NAVY);
      part(0.16, 0.18, side * (w - 0.1), 0.033, 0.23, 2.37, WHITE);
      part(-depth, 1.1, side * (w - 0.35), 0.03, 0.018, 0.024, GOLD);
    }
    part(-0.18, 0.18, 0, w + 0.04, 2.36, 3.12, NAVY);
    part(-0.18, 0.19, 0, w + 0.04, 2.31, 2.36, GOLD);
    part(-depth, -outside + 1, 0, w, 2.86, 3.04, METAL, NAVY);

    // The same print reads from the hall and from the overhead camera.
    const mid = (i + 0.5) * height;
    ctx.fillStyle = '#ffcd52';
    ctx.font = 'bold 42px Helvetica, Arial, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('FROM', gates.length === 1 ? 76 : 18, mid + 2);
    ctx.fillStyle = '#ffffff';
    ctx.font = gates.length === 1 ? 'bold 72px Helvetica, Arial, sans-serif' : 'bold 55px Helvetica, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(gates.join(' / '), 294, mid + 3, 270);
    const top = i / doors.length, bottom = (i + 1) / doors.length;
    signFace(signs, x, y, h + 2.74, heading, 0.19, w - 0.08, 0.36, [0, 1, top, bottom]);
    const corner = (side: number, front: number) => {
      const along = (-depth - outside + 1) / 2 + front * 0.64;
      return signs.vertex(x + nx * along - ny * side, y + ny * along + nx * side,
        h + 3.05, 0, 0, 1, WHITE, side < 0 ? 0 : 1, 1 - (front > 0 ? bottom : top));
    };
    signs.quad(corner(-w, 1), corner(w, 1), corner(w, -1), corner(-w, -1));
  });
  return [solidMesh(frame, material, 'interior-gallery-entrances', false), printedSigns(signs, canvas, 'gallery-gate-signs')];
}
