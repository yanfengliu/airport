import { expect, it, vi } from 'vitest';
import { claimSignFaces } from '../src/render/static/arrival-claim.ts';
import { buildFittings, insidePolygon } from '../src/sim/terminal/fittings.ts';
import { buildTerminalPlan, FLOOR, FLOOR_HEIGHT } from '../src/sim/terminal/plan.ts';
import { passengerMaps } from '../src/ui/terminal-map-data.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

it('displays the public number on both faces of each T3 belt at its arrivals directory position', () => {
  const layout = loadLayoutFromDisk(), plan = buildTerminalPlan(layout);
  const fittings = buildFittings(layout, plan, new Map(), () => 0);
  const maps = passengerMaps(layout, plan);
  const numbered = (terminal: number) => maps[terminal - 1].destinations.filter(p => p.group === 'Baggage claim' && /^Baggage Claim \d+$/.test(p.name));
  const directory = numbered(3);
  expect(numbered(2).map(p => p.name)).toEqual([1, 2, 3, 4].map(n => 'Baggage Claim ' + n));
  expect(directory.map(p => p.name)).toEqual([4, 5, 6, 7, 8, 9, 10].map(n => 'Baggage Claim ' + n));
  const belts = fittings.carousels.filter(c => c.publicTerminal === 3).reverse();
  expect(belts).toHaveLength(directory.length);

  const rows = new Map<number, string>();
  const ctx = {fillRect() {}, fillText(text: string, _x: number, y: number) { rows.set(Math.floor(y / 80), text); }};
  vi.stubGlobal('document', {createElement: () => ({getContext: () => ctx})});
  try {
    const faces = claimSignFaces(belts, FLOOR_HEIGHT[FLOOR.arrivals], 3)!;
    expect(faces.name).toBe('interior-down-t3-claim-sign-faces');
    const {position, uv} = faces.geometry.attributes;
    expect(position.count).toBe(8 * belts.length);
    for (const p of directory) {
      expect(p.floor).toBe('arrivals');
      expect(maps[2].arrivals).toContain(p.room);
      expect(insidePolygon(p.room!, p.x, p.y)).toBe(true);
      const belt = belts.find(c => 'Baggage Claim ' + c.publicNumber === p.name)!;
      expect([belt.x, belt.y]).toEqual([p.x, p.y]);
      const labels: string[] = [];
      for (let i = 0; i < position.count; i += 4) {
        const x = (position.getX(i) + position.getX(i + 2)) / 2;
        const y = -(position.getZ(i) + position.getZ(i + 2)) / 2;
        if (Math.hypot(x - p.x, y - p.y) > 0.16) continue;
        const v = (uv.getY(i) + uv.getY(i + 2)) / 2;
        labels.push(rows.get(Math.floor((1 - v) * belts.length))!);
      }
      expect(labels).toEqual(['T3 · ' + p.name, 'T3 · ' + p.name]);
    }
  } finally {
    vi.unstubAllGlobals();
  }
});
