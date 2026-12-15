import { Box3, type BufferAttribute, Matrix4, Vector3 } from 'three';
import { OBB } from 'three/addons/math/OBB.js';
import { expect, it, vi } from 'vitest';
import { MeshBuilder } from '../src/render/builder.ts';
import { presentPass } from '../src/render/dynamic/mobile-pass.ts';
import { TRAVELLERS } from '../src/render/dynamic/people-layer.ts';
import { withClaimMotions } from '../src/render/models/claim-motion.ts';
import { placement } from '../src/render/models/library.ts';
import { PASS, passFrame, placeHeld } from '../src/render/models/register-motion.ts';
import { boardingReaders, readerGlass, readerSignal } from '../src/render/static/boarding-reader.ts';
import { Sim } from '../src/sim/sim.ts';
import { wayToServer } from '../src/sim/terminal/queue.ts';
import { standInCanvases } from './helpers/canvas.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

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
    const buffer = uv as BufferAttribute;
    const old = buffer.version;
    readers.update(t, 5);
    expect(buffer.version).toBe(old);
    s.serving = -1;
    s.reader!.acceptedAt = 7;
    expect(readerSignal(s, 6.9)).not.toBe('accepted');
    readers.update(t, 7);
    expect(uv.getX(0)).toBeGreaterThan(0.75);
    expect(readerSignal(s, 7.6)).toBe('accepted');
    readers.update(t, 8.2);
    expect(uv.getX(0)).toBeLessThan(0.25);
    // The handset follows a common curve in the actor's frame. Sweep a
    // slightly oversize case through every lane, including all the turns.
    const id = TRAVELLERS[0][0];
    const actor = withClaimMotions(loadModelsFromDisk([id]).get(id)!, 'adult');
    const hand = new Matrix4(), body = new Matrix4(), glass = new Matrix4();
    const mobile = new OBB(), size = new Vector3(PASS.width / 2, PASS.depth / 2 + 0.0008, PASS.length / 2);
    const head = new Box3(new Vector3(-0.09, -0.112, -0.073), new Vector3(0.09, 0, 0.15));
    const display = new Box3(new Vector3(-0.075, 0, 0.056), new Vector3(0.075, 0.094, 0.143));
    const centre = new Vector3();
    let hits = 0, align = 0, gap = Infinity, height = 0, scans = 0;
    for (const q of t.queues.values()) for (const lane of q.servers) {
      if (!lane.reader) continue;
      const g = readerGlass(lane);
      placement(glass, g.x, g.y, g.height, g.heading + Math.PI).invert();
      const [a, b, x, y] = wayToServer(q, lane).at(-1)!;
      const approach = Math.atan2(y - b, x - a);
      const scan = { lane, arrivedAt: 100, until: 108 };
      let shown = false;
      for (let i = 0; i < 800; i++) {
        const pose = presentPass(scan, 4, 100 + i / 100, approach)!;
        if (pose.phase < 0) continue;
        if (!shown && pose.phase === 1) scans++;
        shown = pose.phase === 1;
        if (i > 100) continue;
        placement(body, pose.x, pose.y, 0, pose.face).premultiply(glass);
        for (const scale of [0.94, 0.95, 0.975, 1, 1.025, 1.059]) {
          const f = passFrame(actor, scale, pose.phase);
          if (!placeHeld(hand, actor, f, scale)) throw new Error('missing mobile pass');
          hand.premultiply(body);
          mobile.center.set(0, 0, 0);
          mobile.halfSize.copy(size);
          mobile.rotation.identity();
          mobile.applyMatrix4(hand);
          if (mobile.intersectsBox3(head) || mobile.intersectsBox3(display)) hits++;
          if (!shown) continue;
          centre.set(0, -size.y, PASS.code).applyMatrix4(hand);
          align = Math.max(align, Math.hypot(centre.x, centre.z));
          gap = Math.min(gap, centre.y);
          height = Math.max(height, centre.y);
        }
      }
    }
    expect(scans).toBe(lanes.length * 4);
    expect(hits).toBe(0);
    expect(gap).toBeGreaterThan(0.001);
    expect(height).toBeLessThan(0.015);
    expect(align).toBeLessThan(0.003);
  } finally {
    vi.unstubAllGlobals();
  }
});
