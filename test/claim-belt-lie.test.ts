// Cases on a reclaim belt lie as they fell off the feed: turned every way, slid down to the lip or
// held a little higher, unevenly spaced; and still each rests on the drawn plates, inside the belt,
// clear of its neighbours and of the feed, and its owner's hand comes to its handle.
import * as THREE from 'three';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { CASE_AHEAD, caseLie, claimBeltLength, claimBeltPoint, claimPickupSpot } from '../src/shared/claim-belt.ts';
import { beltCaseMatrix, bendAtHip, CASE_GRIP, claimActor, slotAtHandle } from '../src/render/dynamic/claim-case.ts';
import { claimPalm, withClaimMotions } from '../src/render/models/claim-motion.ts';
import { CHECKED_STYLES, checkedBody, checkedGeometry, checkedStyle } from '../src/render/models/luggage.ts';
import { placement } from '../src/render/models/library.ts';
import { MeshBuilder } from '../src/render/builder.ts';
import { claimFeed } from '../src/render/static/claim-feed.ts';
import { buildInteriors } from '../src/render/static/interiors.ts';
import { BaggageClaim } from '../src/sim/terminal/baggage-claim.ts';
import type { Carousel } from '../src/sim/terminal/fittings.ts';
import { FLOOR, FLOOR_HEIGHT } from '../src/sim/terminal/plan.ts';
import { Sim } from '../src/sim/sim.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { undersideGap } from './helpers/surface-gap.ts';

const MODULE = 'baggage-reclaim-carousel-7ceef0';
const models = loadModelsFromDisk([...CHECKED_STYLES, MODULE, 'spinner-suitcase-1a55f1', 'traveller-92f20c']);
const airport = new Sim(loadLayoutFromDisk(), { seed: 7, startTime: 8 * 3600, people: true }).terminals!;
const carousels = airport.fittings.carousels;
/** One belt of each kind: one drawn from the catalogue's module along a surveyed outline, one laid out with round ends. */
const belts = [carousels.findIndex(c => c.track), carousels.findIndex(c => !c.track)];
const degrees = (radians: number) => radians * 180 / Math.PI;
let scene: ReturnType<typeof buildInteriors>;
beforeAll(() => {
  const context = { createImageData: (w: number, h: number) => ({ data: new Uint8Array(w * h * 4) }), putImageData() {}, fillRect() {}, fillText() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {} };
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) });
  try { scene = buildInteriors(airport.map, airport, models); } finally { vi.unstubAllGlobals(); }
  scene.arrivals.updateMatrixWorld(true);
});

/** Everything drawn on the arrivals level within `r` of a belt, copies of models included, as one mesh: what a case there could rest on or run into. */
function drawnNear(c: Carousel, r: number): THREE.Mesh {
  const corners: number[] = [];
  const v = new THREE.Vector3(), world = new THREE.Matrix4(), copy = new THREE.Matrix4();
  scene.arrivals.traverse(object => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh || /claim-bags|sign/.test(mesh.name)) return;
    const position = mesh.geometry.getAttribute('position'), index = mesh.geometry.getIndex();
    const add = (m: THREE.Matrix4) => {
      const count = index ? index.count : position.count;
      for (let i = 0; i < count; i += 3) {
        const at = [0, 1, 2].map(k => v.fromBufferAttribute(position, index ? index.getX(i + k) : i + k).applyMatrix4(m).toArray());
        if (at.every(p => Math.hypot(p[0] - c.x, -p[2] - c.y) > r)) continue;
        for (const p of at) corners.push(...p);
      }
    };
    const instanced = mesh as THREE.InstancedMesh;
    if (!instanced.isInstancedMesh) return add(mesh.matrixWorld);
    for (let i = 0; i < instanced.count; i++) {
      world.multiplyMatrices(mesh.matrixWorld, instanced.getMatrixAt(i, copy));
      // A copy of a model is not within reach of a belt unless its own place is.
      if (Math.hypot(world.elements[12] - c.x, -world.elements[14] - c.y) < r + 10) add(world);
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(corners, 3));
  geometry.setIndex([...Array(corners.length / 3).keys()]);
  return new THREE.Mesh(geometry);
}

/** The corners of the underside of a case as drawn, in plan. */
function footprint(id: number, matrix: THREE.Matrix4): [number, number][] {
  const b = checkedBody(models, id), v = new THREE.Vector3();
  return [[b.left, b.bottom], [b.right, b.bottom], [b.right, b.top], [b.left, b.top]].map(([x, y]) => {
    v.set(x, y, b.back).applyMatrix4(matrix);
    return [v.x, -v.z] as [number, number];
  });
}

/** How far in from the outer rim of a belt a point in plan is, beside the belt's run at `phase`. */
function inFromRim(c: Carousel, phase: number, [x, y]: [number, number]): number {
  const [px, py, heading] = claimBeltPoint(c, phase);
  return 0.6 + (x - px) * -Math.sin(heading) + (y - py) * Math.cos(heading);
}

/** Two convex outlines in plan overlap, or come within `gap` of each other. */
function near(a: [number, number][], b: [number, number][], gap: number): boolean {
  for (const shape of [a, b]) for (let i = 0; i < shape.length; i++) {
    const [x0, y0] = shape[i], [x1, y1] = shape[(i + 1) % shape.length];
    const length = Math.hypot(x1 - x0, y1 - y0), nx = (y1 - y0) / length, ny = (x0 - x1) / length;
    const span = (s: [number, number][]) => s.map(([x, y]) => x * nx + y * ny);
    if (Math.min(...span(a)) > Math.max(...span(b)) + gap || Math.min(...span(b)) > Math.max(...span(a)) + gap) return false;
  }
  return true;
}

/** Every slot of a belt filled from the feed and gone round once, as the simulation has them. */
function fullBelt(index: number): { id: number; phase: number }[] {
  const ledger = new BaggageClaim(carousels, { arrived: 0, delivered: 0, collected: 0, lost: 0 });
  const slots = Math.floor(claimBeltLength(carousels[index]) / 1.25);
  for (let k = 0; k < slots; k++) ledger.register(5000 + k * 13, 9000 + k, 1, index, 0, false);
  const loop = claimBeltLength(carousels[index]) / 0.5;
  ledger.advance(loop * 1.5, () => false);
  const on = ledger.cases(index, loop * 1.5);
  expect(on).toHaveLength(slots);
  return on.map(c => ({ id: c.id, phase: c.phase }));
}

describe('cases on a reclaim belt', () => {
  it('lie as they fell, turned every way and unevenly spaced, the same each time', () => {
    const lies = Array.from({ length: 2000 }, (_, id) => caseLie(id));
    const share = (test: (l: ReturnType<typeof caseLie>) => boolean) => lies.filter(test).length / lies.length;
    expect(share(l => Math.abs(degrees(l.turn)) < 25)).toBeGreaterThan(0.2);
    expect(share(l => Math.abs(degrees(l.turn)) < 25)).toBeLessThan(0.4);
    expect(share(l => Math.abs(degrees(l.turn)) > 70)).toBeGreaterThan(0.2);
    expect(share(l => l.turn > 0)).toBeGreaterThan(0.45);
    expect(share(l => l.turn < 0)).toBeGreaterThan(0.45);
    expect(Math.max(...lies.map(l => Math.abs(degrees(l.turn))))).toBeLessThanOrEqual(100);
    expect(Math.max(...lies.map(l => Math.abs(l.ahead)))).toBeLessThanOrEqual(CASE_AHEAD);
    const mean = lies.reduce((s, l) => s + l.ahead, 0) / lies.length;
    expect(Math.sqrt(lies.reduce((s, l) => s + (l.ahead - mean) ** 2, 0) / lies.length)).toBeGreaterThan(0.08);
    expect(share(l => l.caught > 0)).toBeGreaterThan(0.15);
    expect(share(l => l.caught > 0)).toBeLessThan(0.35);
    expect(caseLie(1234)).toEqual(caseLie(1234));
    // On a full belt no two neighbours lie alike, nor at one spacing.
    for (const index of belts) {
      const c = carousels[index], on = fullBelt(index).sort((a, b) => a.phase - b.phase);
      const middles = on.map(({ id, phase }) => {
        const outline = footprint(id, beltCaseMatrix(new THREE.Matrix4(), c, phase, Infinity, checkedBody(models, id), caseLie(id)));
        return [outline.reduce((s, p) => s + p[0], 0) / 4, outline.reduce((s, p) => s + p[1], 0) / 4];
      });
      const spacing = middles.map((m, i) => Math.hypot(m[0] - middles[(i + 1) % middles.length][0], m[1] - middles[(i + 1) % middles.length][1]));
      const average = spacing.reduce((s, d) => s + d, 0) / spacing.length;
      expect(Math.sqrt(spacing.reduce((s, d) => s + (d - average) ** 2, 0) / spacing.length), `spacing at belt ${index}`).toBeGreaterThan(0.1);
      const turns = on.map(({ id }) => degrees(caseLie(id).turn));
      expect(new Set(turns.map(t => Math.round(t / 10))).size, `turns at belt ${index}`).toBeGreaterThan(10);
    }
  });

  it.each(belts)('rest on the drawn plates all round belt %i, its bends and its feed included', index => {
    const c = carousels[index], ground = drawnNear(c, 30);
    const styles = new Set<string>();
    for (let k = 0; k < 90; k++) {
      const id = 7000 + k * 31, phase = (k * 0.6180339887) % 1;
      styles.add(checkedStyle(id));
      const matrix = beltCaseMatrix(new THREE.Matrix4(), c, phase, Infinity, checkedBody(models, id), caseLie(id));
      const gap = undersideGap(checkedGeometry(models, id)!, matrix, ground);
      const lie = caseLie(id);
      expect(gap, `${checkedStyle(id)} at ${phase.toFixed(3)} turned ${degrees(lie.turn).toFixed(0)}°, held ${lie.caught.toFixed(2)} m`).toBeGreaterThan(-0.012);
      expect(gap, `${checkedStyle(id)} at ${phase.toFixed(3)} turned ${degrees(lie.turn).toFixed(0)}°, held ${lie.caught.toFixed(2)} m`).toBeLessThan(0.012);
    }
    expect(styles).toEqual(new Set(CHECKED_STYLES));
  }, 60_000);

  it.each(belts)('stay on the plates of belt %i, against its lip unless held, clear of the feed and of each other', index => {
    const c = carousels[index], on = fullBelt(index).sort((a, b) => a.phase - b.phase);
    // The inlet the feed puts cases on the belt from: no case riding round reaches in as far as its end.
    const inlet = claimFeed(new MeshBuilder(), c, FLOOR_HEIGHT[FLOOR.arrivals]);
    const [left, bottom, back, width, height, depth] = models.get(MODULE)!.info.box;
    const toInlet = placement(new THREE.Matrix4(), inlet.x, inlet.y, inlet.h, inlet.facing, inlet.sx, inlet.sy, inlet.sz);
    const inletEnd = Math.min(...[left, left + width].flatMap(x => [back, back + depth].map(z =>
      inFromRim(c, 0, (([px, , pz]) => [px, -pz] as [number, number])(new THREE.Vector3(x, bottom + height, z).applyMatrix4(toInlet).toArray())))));
    expect(inletEnd).toBeGreaterThan(0.9);
    const outlines = on.map(({ id, phase }) => footprint(id, beltCaseMatrix(new THREE.Matrix4(), c, phase, Infinity, checkedBody(models, id), caseLie(id))));
    on.forEach(({ id, phase }, i) => {
      const lie = caseLie(id), depths = outlines[i].map(p => inFromRim(c, phase + lie.ahead / claimBeltLength(c), p));
      const what = `${checkedStyle(id)} at ${phase.toFixed(3)} turned ${degrees(lie.turn).toFixed(0)}°, held ${lie.caught.toFixed(2)} m`;
      // Its underside not over the rim, and down at the lip where the plates begin, 0.14 m in, unless it was held further up.
      expect(Math.min(...depths), what).toBeGreaterThan(-0.03);
      expect(Math.min(...depths), what).toBeLessThan(0.14 + lie.caught + 0.01);
      // A handle may reach out over the lip, but a case's side may not: one lying along the belt rests further in than the end of one lying square.
      const square = footprint(id, beltCaseMatrix(new THREE.Matrix4(), c, phase, Infinity, checkedBody(models, id), { ...lie, turn: 0, caught: 0 }));
      if (Math.abs(degrees(lie.turn)) > 60) expect(Math.min(...depths) - Math.min(...square.map(p => inFromRim(c, phase + lie.ahead / claimBeltLength(c), p))), what).toBeGreaterThan(0.04);
      expect(Math.max(...depths), what).toBeLessThan(Math.min(inletEnd, 1.06) - 0.03);
      const next = (i + 1) % on.length;
      expect(near(outlines[i], outlines[next], 0.02), `${what} and the next`).toBe(false);
    });
  });

  it.each(belts)('bring each handle to its owner at belt %i: the hand on it after a short step, leaning no further than a person can', index => {
    const c = carousels[index], length = claimBeltLength(c), model = withClaimMotions(models.get('traveller-92f20c')!);
    const level = FLOOR_HEIGHT[FLOOR.arrivals], path = Array.from({ length: 2000 }, (_, k) => claimBeltPoint(c, k / 2000));
    // Owners wait where the simulation stands them, beside a straight run of the belt.
    const stances = airport['claimStances'][index];
    expect(stances.length).toBeGreaterThan(10);
    for (let k = 0; k < 60; k++) {
      const id = 11000 + k * 17, owner = stances[(k * 7) % stances.length].phase;
      // The simulation's own timing: the slot its case is in when the owner's hand comes to it.
      const ledger = new BaggageClaim(carousels, { arrived: 0, delivered: 0, collected: 0, lost: 0 });
      ledger.register(id, 1, 1, index, 0, false);
      ledger.advance(0, () => false);
      const contact = ledger.pickup(1, index, owner, 1).wait + 1;
      const slot = ledger.cases(index, contact - 1e-6)[0].phase;
      expect(Math.abs(((slot - slotAtHandle(c, owner, id)) % 1 + 1.5) % 1 - 0.5) * length).toBeLessThan(0.002);
      const grip = CASE_GRIP.clone().applyMatrix4(beltCaseMatrix(new THREE.Matrix4(), c, slot, Infinity, checkedBody(models, id), caseLie(id)));
      const [sx, sy, facing] = claimPickupSpot(c, owner);
      const what = `${checkedStyle(id)} turned ${degrees(caseLie(id).turn).toFixed(0)}° for an owner at ${owner.toFixed(3)}`;
      // Its handle comes by within a short step of the owner, along the belt, and within reach across it.
      const along = (grip.x - sx) * Math.sin(facing) - (-grip.z - sy) * Math.cos(facing);
      const across = (grip.x - sx) * Math.cos(facing) + (-grip.z - sy) * Math.sin(facing);
      expect(Math.abs(along), what).toBeLessThan(0.15);
      expect(across, what).toBeGreaterThan(0.4);
      expect(across, what).toBeLessThan(0.95);
      // The owner as drawn when the hand meets it: the palm on the handle, standing outside the rim, near the spot waited at, bent as a person bends.
      const item = { id, member: 0, carousel: index, contactPhase: owner, reachAt: contact - 0.55, contactAt: contact, liftedAt: contact + 0.7 };
      const actor = claimActor(model, item, c, contact, sx, sy, level, facing, 1, 0, k % 2, checkedBody(models, id));
      const palm = claimPalm(model, actor.frame, actor.hand, new THREE.Vector3());
      bendAtHip(bendAtHip(palm, actor.pitch, actor.hip), actor.ankle, 0).applyMatrix4(placement(new THREE.Matrix4(), actor.x, actor.y, actor.h, actor.face, 1, 1, 1));
      expect(palm.distanceTo(grip), what).toBeLessThan(0.002);
      expect(Math.min(...path.map(([x, y]) => Math.hypot(actor.x - x, actor.y - y))), what).toBeGreaterThan(0.9);
      // No more than a step: how far the handle lies along from them, the reaching hand's own reach to the side, and in to the edge.
      expect(Math.hypot(actor.x - sx, actor.y - sy), what).toBeLessThan(0.3);
      expect(degrees(actor.pitch), what).toBeLessThan(75);
      expect(degrees(Math.abs(actor.ankle)), what).toBeLessThan(20);
      // The step is taken before the lean: the feet stay where they are set down until the case is lifted.
      const at = (time: number) => claimActor(model, item, c, time, sx, sy, level, facing, 1, 0, k % 2, checkedBody(models, id));
      for (const time of [item.reachAt + 0.35, item.liftedAt - 0.01]) {
        const then = at(time);
        expect(Math.hypot(actor.x - then.x, actor.y - then.y), what).toBeLessThan(0.01);
      }
      // And it is a step, not a lunge: up to the belt and back no faster than a person walks.
      let fastest = 0;
      for (let time = item.reachAt; time < item.liftedAt + 0.8; time += 0.02) {
        const from = at(time), to = at(time + 0.02);
        fastest = Math.max(fastest, Math.hypot(to.x - from.x, to.y - from.y) / 0.02);
      }
      expect(fastest, what).toBeLessThan(1.2);
    }
  });
});
