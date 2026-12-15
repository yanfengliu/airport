import { Vector3 } from 'three';
import { expect, it, vi } from 'vitest';
import { MeshBuilder } from '../src/render/builder.ts';
import { boardingReaders, readerGlass, readerSignal } from '../src/render/static/boarding-reader.ts';
import { Sim } from '../src/sim/sim.ts';
import { standInCanvases } from './helpers/canvas.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

it('aims a real 3.5 inch panel and a reachable 80 by 60 mm window at each lane and only changes that lane', () => {
  const layout = loadLayoutFromDisk(), t = new Sim(layout, { seed: 7, startTime: 0, people: true }).terminals!;
  const lanes = [...t.queues.values()].flatMap(q => q.servers.filter(s => s.reader));
  const frames = new MeshBuilder();
  standInCanvases();
  try {
    const readers = boardingReaders(t, frames)!;
    const { position, normal, uv } = readers.mesh.geometry.attributes;
    const vector = (i: number) => new Vector3().fromBufferAttribute(position, i);
    const pedestals = new Set(t.fittings.items.filter(f => f.kind === 'reader'));
    expect(pedestals.size).toBeGreaterThan(200);
    expect(lanes).toHaveLength(pedestals.size);
    const stands = frames.build().getAttribute('position');
    let cursor = 0;
    for (const [i, lane] of lanes.entries()) {
      const f = lane.reader!.fixture;
      expect(pedestals.delete(f)).toBe(true);
      const j = i * position.count / lanes.length;
      const lcd = vector(j);
      expect(lcd.distanceTo(vector(j + 2)) / 0.0254).toBeCloseTo(3.5, 2);
      const n = new Vector3().fromBufferAttribute(normal, j);
      const { x, y, height } = readerGlass(lane);
      const phi = Math.atan2(lane.y - y, lane.x - x);
      expect(n.x * Math.cos(phi) - n.z * Math.sin(phi)).toBeCloseTo(0.8, 5);
      const floor = t.plan.heightAt(f.floor, f.x, f.y);
      let glass = 0;
      const until = cursor + stands.count / lanes.length;
      for (; cursor < until; cursor++) {
        if (Math.abs(stands.getY(cursor) - floor - height) > 0.0001) continue;
        const dx = stands.getX(cursor) - x, dy = -stands.getZ(cursor) - y;
        const depth = Math.abs(dx * Math.cos(phi) + dy * Math.sin(phi));
        const side = Math.abs(dx * Math.sin(phi) - dy * Math.cos(phi));
        if (Math.abs(depth - 0.03) < 0.0001 && Math.abs(side - 0.04) < 0.0001) glass++;
      }
      expect(glass).toBeGreaterThanOrEqual(4);
    }
    expect(pedestals.size).toBe(0);
    const s = lanes[0];
    s.arrivedAt = 5;
    s.serving = 1;
    s.arrived = true;
    expect(readerSignal(s, 4.9)).toBe('ready');
    expect(readerSignal(s, 5)).toBe('reading');
    readers.update(t, 5);
    expect(uv.getX(0)).toBeGreaterThan(0.5);
    expect(uv.getX(uv.count - 1)).toBeLessThan(0.25);
    const version = readers.mesh.geometry.attributes.uv;
    const old = 'version' in version ? version.version : -1;
    readers.update(t, 5);
    expect('version' in version && version.version).toBe(old);
    s.serving = -1;
    s.reader!.acceptedAt = 7;
    expect(readerSignal(s, 6.9)).not.toBe('accepted');
    readers.update(t, 7);
    expect(uv.getX(0)).toBeGreaterThan(0.75);
    expect(readerSignal(s, 7.6)).toBe('accepted');
    readers.update(t, 8.2);
    expect(uv.getX(0)).toBeLessThan(0.25);
  } finally {
    vi.unstubAllGlobals();
  }
});
