import type { Terminals } from '../../sim/terminal/terminals.ts';
import { MeshBuilder } from '../builder.ts';
import { deskScreen, printedSigns } from './sign-face.ts';

const STATES = ['open', 'serving', 'closed'] as const;
const COLOUR = { open: '#64f2bb', serving: '#ffce65', closed: '#ff988b' };

/** One column per desk, one row per state. A change of officer or party moves only that
 * screen's texture coordinates. No canvas painting or texture uploads during play. */
export function customsSigns(t: Terminals) {
  const desks = t.customsDesks();
  if (!desks.length) return null;
  const width = 256, height = 88;
  const canvas = document.createElement('canvas');
  canvas.width = width * desks.length;
  canvas.height = height * STATES.length;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#102a46';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const b = new MeshBuilder();
  const rows = desks.map(({ at: [x, y, facing], floor, label, area, desk }, i) => {
    const left = i * width;
    STATES.forEach((state, row) => {
      const top = row * height;
      ctx.fillStyle = '#67829a';
      ctx.fillRect(left + 87, top + 12, 2, 64);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 54px Helvetica, Arial, sans-serif';
      ctx.fillText(label, left + 44, top + 47, 79);
      ctx.font = 'bold 30px Helvetica, Arial, sans-serif';
      ctx.fillText('CUSTOMS', left + 172, top + 27);
      ctx.fillStyle = COLOUR[state];
      ctx.font = 'bold 26px Helvetica, Arial, sans-serif';
      ctx.fillText(state.toUpperCase(), left + 172, top + 65);
    });
    const row = STATES.indexOf(t.customsDeskStatus(area, desk));
    deskScreen(b, x, y, t.plan.heightAt(floor, x, y), facing, [i / desks.length, (i + 1) / desks.length, row / STATES.length, (row + 1) / STATES.length]);
    return row;
  });
  const mesh = printedSigns(b, canvas, 'interior-customs-signs');
  const uv = mesh.geometry.getAttribute('uv');
  return {
    mesh,
    update(world: Terminals): void {
      for (let i = 0; i < desks.length; i += 1) {
        const { area, desk } = desks[i];
        const row = STATES.indexOf(world.customsDeskStatus(area, desk));
        if (row === rows[i]) continue;
        rows[i] = row;
        const top = 1 - row / STATES.length, bottom = 1 - (row + 1) / STATES.length;
        const v = i * 4;
        uv.setY(v, bottom).setY(v + 1, bottom).setY(v + 2, top).setY(v + 3, top);
        uv.needsUpdate = true;
      }
    },
  };
}
