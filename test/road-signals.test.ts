// The same stop line and light the drivers read, on the actual pavement, including the multi-node
// junction at Millbrae Avenue and El Camino Real. No browser or separate signal clock.
import * as THREE from 'three';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { RoadSignals } from '../src/render/dynamic/road-signals.ts';
import { signalSites } from '../src/render/road-signal-sites.ts';
import { CutAway } from '../src/render/static/cut-away.ts';
import { buildRoads } from '../src/render/static/roads.ts';
import { inColumn, pierless, viaductColumns } from '../src/shared/piers.ts';
import { DECK_LIFT, LANE_WIDTH, surfaceHeight } from '../src/shared/road-spec.ts';
import { AMBER, GREEN, RED } from '../src/sim/behaviour/driving/signals.ts';
import { CONFIG } from '../src/sim/config.ts';
import { RoadNet } from '../src/sim/roads/net.ts';
import { RoadTraffic } from '../src/sim/roads/traffic.ts';
import { standInCanvases } from './helpers/canvas.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { lightsAt, roadsOf } from './helpers/small-roads.ts';

const layout = loadLayoutFromDisk();
const { roads } = layout;
const supports = viaductColumns(layout);
const net = new RoadNet(roads);
const layer = new RoadSignals(signalSites(roads, net, supports));
const [bars, steel, lenses] = layer.group.children as THREE.Mesh[];
const colours = lenses.geometry.getAttribute('color') as THREE.BufferAttribute;
const lensesAt = lenses.geometry.getAttribute('position');
const heads = layer.sites.reduce((n, site) => n + (site.mast?.heads.length ?? 0), 0);
const ring = lensesAt.count / (3 * heads);
const millbrae = layer.sites.filter(({ link }) => link.junction === 1542);
let streets: THREE.Group;

beforeAll(() => {
  standInCanvases();
  streets = buildRoads(roads, pierless(layout));
});
afterAll(() => vi.unstubAllGlobals());

it('draws each visible approach at the driver stop line, without exposing the underground tunnel', () => {
  const signalled = net.links.filter((l) => l.signal && !roads.edges[l.edge].tunnel);
  expect(signalled.length).toBeGreaterThan(150);
  expect(layer.sites.map((s) => s.link.id)).toEqual(signalled.map((l) => l.id));
  expect(millbrae).toHaveLength(4);
  expect(layer.group.children).toHaveLength(3);
  expect(layer.sites.every((s) => s.mast)).toBe(true);
  const collisions = layer.sites.filter(({ mast }) => mast && supports.some((q) =>
    q.top > mast.foot.h && inColumn(q, mast.foot.x, mast.foot.y, 0.25)));
  expect(collisions.map((s) => s.link.id)).toEqual([]);
  const p = bars.geometry.getAttribute('position');
  const surfaces = streets.children.filter((m): m is THREE.Mesh => m instanceof THREE.Mesh && !!m.geometry.getAttribute('roadOffset'));
  const ray = new THREE.Raycaster();
  ray.ray.direction.set(0, -1, 0);
  const missed: number[] = [];
  let index = 0;
  for (const { link, line, mast } of layer.sites) {
    const end = line[line.length - 1];
    const mark = { x: 0, y: 0, z: 0 };
    net.linePoint(link, 0, link.len - link.hold, mark);
    // Within 1.5 cm of the simulated line, including the inset at the end of the pavement.
    const x = end.right.x - end.left.x, y = end.right.y - end.left.y;
    const off = Math.abs((mark.x - end.left.x) * y - (mark.y - end.left.y) * x) / Math.hypot(x, y);
    expect(off, link.name).toBeLessThan(0.015);
    for (let k = 0; k < line[0].points.length * line.length; k += 1) {
      ray.ray.origin.set(p.getX(index), p.getY(index) + 0.1, p.getZ(index));
      const hit = ray.intersectObjects(surfaces, false)[0];
      if (!hit || Math.abs(hit.point.y - p.getY(index)) > 0.025) missed.push(link.id);
      index += 1;
    }
    if (mast && !mast.roadside) expect(mast.bottom - mast.foot.h).toBeGreaterThan(5.15);
  }
  expect(index).toBe(p.count);
  expect(missed).toEqual([]);
});

it('keeps pole bases clear of the fitted driving lanes including intersecting roads', () => {
  const feet = layer.sites.map((site) => site.mast!.foot);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), near = new THREE.Vector3(), column = new THREE.Vector3();
  const segment = new THREE.Line3(a, b);
  let least = Infinity;
  for (const link of net.links) for (let lane = 0; lane < link.lanes; lane += 1) {
    net.linePoint(link, net.offset(link, lane), 0, a);
    for (const at of link.cum.slice(1)) {
      net.linePoint(link, net.offset(link, lane), at, b);
      for (const { x, y, h } of feet) {
        if (x < Math.min(a.x, b.x) - 3 || x > Math.max(a.x, b.x) + 3 || y < Math.min(a.y, b.y) - 3 || y > Math.max(a.y, b.y) + 3) continue;
        segment.closestPointToPoint(column.set(x, y, h), true, near);
        if (Math.abs(near.z - h) < 4.25) least = Math.min(least, Math.hypot(x - near.x, y - near.y) - LANE_WIDTH[link.cls] / 2);
      }
      a.copy(b);
    }
  }
  expect(least).toBeGreaterThan(0.183);
});

it('puts a head in front of each driver while approaching and when stopped in every lane', () => {
  const eye = new THREE.Vector3(), forward = new THREE.Vector3(), face = new THREE.Vector3();
  let first = 0;
  for (const { link, mast } of layer.sites) {
    if (!mast) continue;
    for (let lane = 0; lane < link.lanes; lane += 1) for (const back of [2, 8]) {
      const at = link.len - link.hold - back, offset = net.offset(link, lane);
      net.linePoint(link, offset, at, eye);
      net.linePoint(link, offset, at + 0.4, forward);
      forward.sub(eye).setZ(0).normalize();
      eye.z = surfaceHeight(eye.z) + 1.45;
      const seen = mast.heads.some((_, i) => {
        // Red is highest. The other lenses have the same bearing and lower elevation.
        face.fromBufferAttribute(lensesAt, first + (i * 3 + RED) * ring);
        face.set(face.x, -face.z, face.y).sub(eye).normalize();
        return face.dot(forward) > Math.cos(Math.PI / 3);
      });
      expect(seen, `link ${link.id} lane ${lane} at ${back} m`).toBe(true);
    }
    first += 3 * mast.heads.length * ring;
  }
});

it('shows each colour at driver height at Millbrae, past bridge piers and on restricted approaches', () => {
  const ray = new THREE.Raycaster(), target = new THREE.Vector3();
  const structures = streets.getObjectByName('road-structures')!;
  const checked: number[] = [];
  let first = 0;
  for (const site of layer.sites) {
    const { link, mast } = site;
    if (!mast) continue;
    // A pair of columns hid both signal heads from North Access Road's left lane.
    if (millbrae.includes(site) || mast.roadside || link.id === 2619) {
      const eye = { x: 0, y: 0, z: 0 };
      net.linePoint(link, net.offset(link, 0), link.len - link.hold - 2, eye);
      ray.ray.origin.set(eye.x, surfaceHeight(eye.z) + 1.45, -eye.y);
      for (const lamp of [RED, AMBER, GREEN]) {
        const seen = mast.heads.some((_, i) => {
          target.fromBufferAttribute(lensesAt, first + (i * 3 + lamp) * ring);
          ray.ray.direction.subVectors(target, ray.ray.origin).normalize();
          const distance = ray.ray.origin.distanceTo(target);
          ray.far = distance + 0.01;
          if (!ray.intersectObject(lenses, false).some((h) => Math.abs(h.distance - distance) < 0.005)) return false;
          ray.far = distance - 0.005;
          return !ray.intersectObjects([steel, structures], false).length;
        });
        expect(seen, `link ${link.id} lamp ${lamp}`).toBe(true);
      }
      checked.push(link.id);
    }
    first += 3 * mast.heads.length * ring;
  }
  expect(checked.length).toBeGreaterThan(millbrae.length);
  expect(checked).toContain(2619);
});

it('follows green, amber, all red and a conflicting green, including a fresh run and a zoom away', () => {
  const { signals } = new RoadTraffic(net);
  const [first, second] = [0, 1].map((turn) => millbrae.find((s) => s.link.turn === turn)!.link);
  function check(a: number, b: number): void {
    layer.update(signals, 180);
    expect(signals.light(first)).toBe(a);
    expect(signals.light(second)).toBe(b);
    let index = 0;
    for (const { link, mast } of layer.sites) {
      if (!mast) continue;
      for (const _ of mast.heads) {
        const lit: number[] = [];
        for (const lamp of [GREEN, AMBER, RED]) {
          if (Math.max(colours.getX(index), colours.getY(index)) > 0.5) lit.push(lamp);
          index += ring;
        }
        expect(lit).toEqual([signals.light(link)]);
      }
    }
    expect(index).toBe(colours.count);
  }
  check(GREEN, RED);
  const version = colours.version;
  check(GREEN, RED);
  expect(colours.version).toBe(version);
  const wanted = (id: number) => id === second.id;
  signals.step(10, wanted);
  check(AMBER, RED);
  const end = 10 + signals.amber(first) + 0.01;
  signals.step(end, wanted);
  check(RED, RED);
  signals.step(end + CONFIG.driving.signal.clear + 0.01, wanted);
  check(RED, GREEN);
  const reset = new RoadTraffic(net).signals;
  layer.update(reset, 8000);
  expect(layer.group.visible).toBe(false);
  const old = colours.version;
  layer.update(reset, 150);
  expect(layer.group.visible).toBe(true);
  expect(colours.version).toBeGreaterThan(old);
});

it('leaves the marked deck out with its bars and live lights when switching levels', () => {
  const graph = roadsOf([
    { pts: [[-80, 0, 6], [0, 0, 6]], back: 0 },
    { pts: [[0, 0, 6], [80, 0, 6]], back: 0 },
    { pts: [[0, -80, 6], [0, 0, 6]], back: 0 },
    { pts: [[0, 0, 6], [0, 80, 6]], back: 0 },
  ], 12);
  lightsAt(graph, [[0, 0]]);
  const roads = new RoadNet(graph);
  const cut = new CutAway({
    ground: [], segments: new Map([[0, Uint8Array.of(1)], [1, Uint8Array.of(1)]]),
    strips: new Map(), crosswalks: new Set(), buildings: new Set(), over: () => false, standsOn: () => false,
  });
  const signals = new RoadSignals(signalSites(graph, roads), cut);
  const traffic = new RoadTraffic(roads);
  expect(signals.sites).toHaveLength(2);
  expect(signals.sites[0].mast!.foot.h).toBeCloseTo(6 + DECK_LIFT, 6);
  expect(cut.twins).toHaveLength(3);
  for (const shown of [true, false]) {
    cut.show(shown);
    signals.update(traffic.signals, 100);
    for (const { whole, cut: part } of cut.twins) {
      expect(part.visible).toBe(shown);
      expect(whole.visible).toBe(!shown);
      expect(part.geometry.index!.count).toBe(whole.geometry.index!.count / 2);
      expect(part.geometry.getAttribute('color')).toBe(whole.geometry.getAttribute('color'));
    }
  }
});
