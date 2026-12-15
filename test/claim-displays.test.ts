import { afterEach, expect, it, vi } from 'vitest';
import { MeshBuilder } from '../src/render/builder.ts';
import { claimDisplays, claimPage } from '../src/render/static/claim-displays.ts';
import { claimBeltIn, claimBeltPoint } from '../src/shared/claim-belt.ts';
import { Sim } from '../src/sim/sim.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

const t = new Sim(loadLayoutFromDisk(), { seed: 7, startTime: 8 * 3600, people: true }).terminals!;
const belts = t.fittings.carousels;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function scene() {
  const words: { text: string; x: number; y: number }[] = [];
  const ctx = { fillRect() {}, fillText(text: string, x: number, y: number) { words.push({ text, x, y }); } };
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => ctx }) });
  const frames = new MeshBuilder();
  const display = claimDisplays(t, frames)!;
  return { ...display, words, frames: frames.build() };
}

it('supports every two-sided flight screen on the island clear of moving bags and the feed hood', () => {
  vi.spyOn(t, 'carouselFlights').mockImplementation(i => [{ id: i, origin: 'Boise', flight: 'TEST ' + i, onBelt: true }]);
  const { mesh, frames, words } = scene();
  const { uv, position } = mesh.geometry.attributes;
  const { width, height } = mesh.material.map!.image as HTMLCanvasElement;
  expect(belts.length).toBeGreaterThan(20);
  expect(position.count).toBe(8 * belts.length);
  expect(frames.attributes.position.count % belts.length).toBe(0);
  const perBelt = frames.attributes.position.count / belts.length;
  expect(perBelt).toBeGreaterThan(0);
  for (const [i, c] of belts.entries()) {
    const [x, y, a] = claimBeltPoint(c, 0);
    const frame = frames.attributes.position;
    let feet = 0;
    for (let v = i * perBelt; v < (i + 1) * perBelt; v++) {
      const px = frame.getX(v), py = -frame.getZ(v), h = frame.getY(v) - c.level;
      expect(claimBeltIn(c, px, py)).toBeGreaterThan(0.6);
      if (h > 1.68) continue;
      const along = (px - x) * Math.cos(a) + (py - y) * Math.sin(a);
      const across = -(px - x) * Math.sin(a) + (py - y) * Math.cos(a);
      expect(Math.abs(along - 0.10) > 0.685 || Math.abs(across - 1.63) > 0.51).toBe(true);
      if (h < 0.8) feet++;
    }
    expect(feet).toBeGreaterThan(0);
    for (const side of [-1, 1]) {
      const first = 8 * i + (side === 1 ? 4 : 0);
      const px = (position.getX(first) + position.getX(first + 2)) / 2;
      const py = -(position.getZ(first) + position.getZ(first + 2)) / 2;
      expect((py - c.y) * Math.cos(c.heading) - (px - c.x) * Math.sin(c.heading)).toBeCloseTo(side * 0.15, 3);
      const at = words.filter(w => w.x > uv.getX(first) * width && w.x < uv.getX(first + 2) * width
        && w.y < (1 - uv.getY(first)) * height && w.y > (1 - uv.getY(first + 2)) * height);
      expect(at.map(w => w.text)).toEqual(['CLAIM', String(t.carouselLabel(i).number), 'TEST ' + i, 'On belt', 'Boise']);
    }
  }
});

it('pages every shared flight on the simulation clock, updating only changed cells', () => {
  const flights = ['Portland', 'Los Angeles', 'Vancouver', 'Las Vegas', 'Boise'].map((origin, id) => ({
    id, flight: 'UA ' + id, origin, onBelt: id === 0,
  }));
  const rows = vi.spyOn(t, 'carouselFlights').mockImplementation(i => i ? [] : flights);
  const { mesh, words, update } = scene();
  const texture = mesh.material.map!;
  const version = texture.version;
  expect(words.map(w => w.text)).toContain('On the way');
  words.length = 0;
  for (const time of [0, 1, 1, 5.99]) update(t, time);
  expect(texture.version).toBe(version);
  expect(words).toHaveLength(0);
  for (const time of [6, 12, 18]) {
    const next = claimPage(flights, time);
    update(t, time);
    expect(words.filter(w => w.text.startsWith('UA ')).map(w => w.text)).toEqual(next.rows.map(row => row.flight));
    words.length = 0;
  }
  expect([0, 6, 12].flatMap(time => claimPage(flights, time).rows)).toEqual(flights);
  rows.mockReturnValue([]);
  update(t, 19);
  expect(words.map(w => w.text)).toContain('No active flights');
  expect(texture.version).toBe(version + 4);
});
