// Double-sided baggage information displays on the stationary island. The two posts
// straddle the feed hood. The old wayfinding strip stays above the surveyed belts.
import type { Carousel } from '../../sim/terminal/fittings.ts';
import type { Terminals } from '../../sim/terminal/terminals.ts';
import { box, MeshBuilder, rgb } from '../builder.ts';
import { printedSigns, signFace } from './sign-face.ts';

const WIDTH = 640, HEIGHT = 206, COLUMNS = 4;
const ROWS = 2, PAGE_SECONDS = 6;
const BEZEL = rgb(0x182534), STEEL = rgb(0x6f808b), LIGHT = rgb(0xbac4c8);
const FONT = 'Helvetica, Arial, sans-serif';
type Flights = ReturnType<Terminals['carouselFlights']>;

/** The simulation clock turns the page at a shared belt and stops it when paused. */
export function claimPage(flights: Flights, time: number) {
  const pages = Math.max(1, Math.ceil(flights.length / ROWS));
  const page = (Math.floor(time / PAGE_SECONDS) % pages + pages) % pages;
  return { page, pages, rows: flights.slice(page * ROWS, (page + 1) * ROWS) };
}

function paint(ctx: CanvasRenderingContext2D, x: number, y: number, number: number, info: ReturnType<typeof claimPage>): void {
  const { rows, page, pages } = info;
  const rect = (colour: string, u: number, v: number, w: number, h: number) => {
    ctx.fillStyle = colour;
    ctx.fillRect(x + u, y + v, w, h);
  };
  const text = (value: string, u: number, v: number, size: number, colour: string, width: number) => {
    ctx.fillStyle = colour;
    ctx.font = 'bold ' + size + 'px ' + FONT;
    ctx.fillText(value, x + u, y + v, width);
  };
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  rect('#f7f8f5', 0, 0, 150, HEIGHT);
  rect('#12293e', 150, 0, WIDTH - 150, HEIGHT);
  text('CLAIM', 75, 29, 31, '#19344b', 130);
  text(String(number), 75, 128, 143, '#091e30', 132);
  if (!rows.length) {
    text('Baggage Claim', 395, 82, 48, '#eef5fb', 445);
    text('No active flights', 395, 147, 34, '#bbcedb', 420);
    return;
  }
  ctx.textAlign = 'left';
  if (rows.length > 1) rect('#46617b', 165, 102, 458, 2);
  for (const [i, row] of rows.entries()) {
    const top = rows.length === 1 ? 0 : i * 103;
    const status = row.onBelt ? 'On belt' : 'On the way';
    const accent = row.onBelt ? '#75efbc' : '#ffd161';
    if (rows.length === 1) {
      text(row.flight, 176, 48, 53, '#ffffff', 214);
      text(status, 417, 48, 35, accent, 207);
      text(row.origin, 175, 139, 62, '#ffffff', pages > 1 ? 376 : 444);
    } else {
      text(row.flight, 168, top + 33, 41, '#ffffff', 161);
      text(row.origin, 349, top + 33, 41, '#ffffff', 273);
      text(status, 169, top + 78, 33, accent, 235);
    }
  }
  if (pages > 1) text(`${page + 1}/${pages}`, 566, 176, 28, '#bed0db', 60);
}

function mount(b: MeshBuilder, c: Carousel) {
  const { x, y, level: h, heading: a } = c;
  const top = c.publicNumber === undefined ? 3.14 : 3.53;
  for (const side of [-1, 1]) {
    const px = x + side * 1.32 * Math.cos(a), py = y + side * 1.32 * Math.sin(a);
    box(b, px, py, h + 0.79, h + 0.91, 0.18, 0.18, a, STEEL, LIGHT);
    box(b, px, py, h + 0.91, h + 1.91, 0.067, 0.079, a, STEEL, LIGHT);
  }
  box(b, x, y, h + 1.91, h + top, 1.78, 0.14, a, BEZEL, LIGHT);
  box(b, x, y, h + 1.87, h + 1.91, 1.78, 0.145, a, STEEL, LIGHT);
}

/** All belts share a single texture. Repaint only cells whose visible flight, page or status changed. */
export function claimDisplays(t: Terminals, frames: MeshBuilder) {
  const belts = t.fittings.carousels;
  if (!belts.length) return null;
  const canvas = document.createElement('canvas');
  const lines = Math.ceil(belts.length / COLUMNS);
  canvas.width = WIDTH * COLUMNS;
  canvas.height = HEIGHT * lines;
  const ctx = canvas.getContext('2d')!;
  const b = new MeshBuilder();
  const cells = belts.map((c, i) => {
    const col = i % COLUMNS, row = Math.floor(i / COLUMNS);
    mount(frames, c);
    for (const side of [-1, 1]) {
      signFace(b, c.x, c.y, c.level + 2.52, c.heading + side * Math.PI / 2, 0.15, 1.71, 0.55,
        [col / COLUMNS, (col + 1) / COLUMNS, row / lines, (row + 1) / lines]);
    }
    return { x: col * WIDTH, y: row * HEIGHT, number: t.carouselLabel(i).number, key: '' };
  });
  const mesh = printedSigns(b, canvas, 'interior-down-claim-displays');
  let last = -Infinity;
  // A clock jump replaces the simulation. Compare the belt list so even a jump to
  // the same second refreshes the board without retaining the old passenger world.
  let prior: readonly Carousel[] | undefined;
  function update(world: Terminals, time: number) {
    if (prior === world.fittings.carousels && last === Math.floor(time)) return;
    last = Math.floor(time);
    prior = world.fittings.carousels;
    let changed = false;
    cells.forEach((cell, i) => {
      const info = claimPage(world.carouselFlights(i), time);
      const key = JSON.stringify(info);
      if (key === cell.key) return;
      cell.key = key;
      paint(ctx, cell.x, cell.y, cell.number, info);
      changed = true;
    });
    if (changed) mesh.material.map!.needsUpdate = true;
  }
  update(t, 0);
  return { mesh, update };
}
