// Recreate the F12 crossing using the actors, poses and projected luggage
// actually submitted by the terminal. Exercise other angles and party sizes
// independently of the particular schedule which first showed the failure.
import { pathToFileURL } from 'node:url';
import { DirectionalLight, Matrix4, PerspectiveCamera, Vector3, type InstancedMesh } from 'three';
import { Obstacles } from '../../src/sim/behaviour/walking/obstacles.ts';
import { CONFIG } from '../../src/sim/config.ts';
import { carryOnKey } from '../../src/sim/terminal/inspect.ts';
import { ACT, People, POSE, ROLE } from '../../src/sim/terminal/people.ts';
import type { Fittings } from '../../src/sim/terminal/fittings.ts';
import { FLOOR } from '../../src/sim/terminal/plan.ts';
import { CHILD, PeopleLayer, TRAVELLERS } from '../../src/render/dynamic/people-layer.ts';
import { memberMix } from '../../src/render/dynamic/party-members.ts';
import { WalkingCrowd } from '../../src/render/dynamic/gait-crowd.ts';
import { claimPalm } from '../../src/render/models/claim-motion.ts';
import type { Crowd } from '../../src/render/models/library.ts';
import { CHECKED_STYLES, personalStyle, pulledGrip, travelModel } from '../../src/render/models/luggage.ts';
import { loadModelsFromDisk } from '../../test/helpers/models.ts';
import { results, type Finding } from './critic-result.ts';
import { crosses, Surface } from './walker-surface.ts';

interface Route {
  serial: number;
  size: number;
  bags: number;
  x: number;
  y: number;
  dx: number;
  dy: number;
  look?: number;
  turn?: number[];
  seated?: boolean;
}

// Seed 29, 21:15, F12 departures. Eight walking parties within nine metres of
// the shot. Half-second displacement over each straight leg, rounded
// to micrometres. The third party turns after four simulation ticks.
const f12: Route[] = [
  { serial: 10883, size: 3, bags: 0, x: -1158.30127, y: 131.426971, dx: 0.42395, dy: -0.339172 },
  { serial: 4012, size: 1, bags: 0, x: -1158.789063, y: 132.341171, dx: -0.437988, dy: 0.388626 },
  { serial: 5420, size: 1, bags: 0, x: -1159.194702, y: 132.768311, dx: -0.500977, dy: 0.465286,
    turn: [-1161.124023, 134.559998, -0.611572, 0.305786] },
  { serial: 5448, size: 1, bags: 0, x: -1156.502808, y: 129.93187, dx: 0.550603, dy: -0.412951 },
  { serial: 5989, size: 2, bags: 2, x: -1164.648926, y: 137.385712, dx: -0.555786, dy: 0.262451 },
  { serial: 9806, size: 1, bags: 0, x: -1154.660156, y: 128.786926, dx: -0.425171, dy: 0.398595 },
  { serial: 6750, size: 3, bags: 1, x: -1161.707275, y: 134.005539, dx: -0.457275, dy: 0.255539, look: 205282367 },
  { serial: 10927, size: 3, bags: 0, x: -1158.490845, y: 131.638885, dx: 0.531372, dy: -0.335604 },
  { serial: 9533, size: 3, bags: 0, x: -1156.283203, y: 128.738388, dx: 0, dy: 0, seated: true },
];
const walls = [
  [-1168.388919, 120.821743, -1161.839877, 133.195508],
  [-1169.006031, 135.132824, -1168.725352, 135.663126],
  [-1168.725352, 135.663126, -1164.359204, 133.352207],
  [-1167.239926, 120.213618, -1160.690885, 132.587383],
  [-1164.359204, 133.352207, -1164.639882, 132.821905],
  [-1155.35843, 127.185442, -1159.724609, 129.496304],
  [-1159.443938, 130.026609, -1155.077759, 127.715748],
  [-1155.059072, 127.751074, -1159.42522, 130.061993],
  [-1159.724609, 129.496304, -1159.443938, 130.026609],
  [-1159.42522, 130.061993, -1159.144542, 130.592295],
  [-1159.144542, 130.592295, -1154.778393, 128.281375],
  [-1155.077759, 127.715748, -1155.35843, 127.185442],
  [-1154.778393, 128.281375, -1155.059072, 127.751074],
];

function position(r: Route, tick: number) {
  if (r.turn && tick >= 4) return [r.turn[0] + (tick - 4) * r.turn[2], r.turn[1] + (tick - 4) * r.turn[3]];
  return [r.x + tick * r.dx, r.y + tick * r.dy];
}

function meet(seed: number, streams: number[][]): Route[] {
  return streams.map(([size, degrees, speed, bags = 0], i) => {
    const serial = 1 + memberMix(seed, i) % 20000;
    const angle = degrees * Math.PI / 180;
    const vx = Math.cos(angle) * speed, vy = Math.sin(angle) * speed;
    return { serial, size, bags, x: -4 * vx, y: -4 * vy, dx: CONFIG.dt * vx, dy: CONFIG.dt * vy };
  });
}

export const crossings = [
  { name: 'F12 · seed 29', route: f12, detailed: true, seconds: 6 },
  { name: 'Two couples with rollers · seed 7', route: meet(7, [[2, 0, 1.24, 1], [2, 180, 1.18, 1]]), detailed: true, seconds: 9 },
  { name: 'Family and crossing pair · seed 13', route: meet(13, [[3, 0, 1.24], [2, 120, 1.18]]), detailed: false, seconds: 9 },
  { name: 'Two children and a passing roller · seed 31', route: meet(31, [[4, -20, 1.18], [1, 65, 1.31, 1]]), detailed: false, seconds: 9 },
  { name: 'Overtaking · seed 23', route: meet(23, [[1, 0, 1.28], [1, 0, 1.68]]), detailed: true, seconds: 10 },
  { name: 'Camera approach and four-way crossing · seed 91',
    route: meet(91, [[1, 0, 1.23], [1, 180, 1.27], [1, 90, 1.2], [1, -90, 1.24]]), detailed: false, seconds: 10, enter: true },
];

interface Root {
  tag: string;
  x: number;
  y: number;
  heading: number;
  child: boolean;
  group: number;
  vx: number;
  vy: number;
}

const rate = 30;
const mm = (m: number) => Math.round(m * 1e6) / 1000;

export function recordCrossing(scene: typeof crossings[number], hz = rate, measureSkins = true) {
  const { route, detailed, seconds } = scene, gate = route === f12;
  const models = loadModelsFromDisk([...TRAVELLERS.map(t => t[0]), CHILD, ...CHECKED_STYLES]);
  const layer = new PeopleLayer(64, models), floor = FLOOR.airside;
  const x = gate ? -1159.42334 : 0, y = gate ? 133.92061 : 0;
  const t0 = gate ? 76500 - CONFIG.dt : 36000;
  const level = new Obstacles();
  if (gate) for (const w of walls) level.add(w[0], w[1], w[2], w[3]);
  const ground = gate ? 7.2 : 0;
  const p = new People(64, [], () => ground);
  p.obstacles = [];
  p.obstacles[floor] = level;
  let count = 0, bags = 0;
  for (const r of route) {
    const speed = Math.hypot(r.dx, r.dy) / CONFIG.dt;
    const id = p.add(ROLE.passenger, floor, r.x, r.y, speed, 0, 0, r.size, r.serial);
    p.ph[id] = p.h[id] = ground;
    p.act[id] = ACT.walk;
    if (r.seated) {
      const seats = new Float32Array([r.x, r.y, 1.084009, -1155.737427, 128.449539, 1.084009, -1155.19165, 128.160675, 1.084009]);
      layer.fittings = { seats, groups: [{ kind: 'gate', first: 0, count: 3 }] } as Fittings;
      p.seat[id] = 0;
      p.pose[id] = POSE.sitting;
      p.act[id] = ACT.wait;
      p.facing[id] = 7.367195;
    }
    p.cabinLuggage[id] = r.bags;
    p.arrivalLook[id] = r.look ?? -1;
    count += r.size;
    bags += r.bags;
  }
  const stage = detailed ? { camera: new PerspectiveCamera(), sun: new DirectionalLight() } : undefined;
  stage?.camera.position.set(x, ground + 2, 3 - y);
  const hand = new Vector3(), hook = new Vector3(), matrix = new Matrix4();
  const skins = new Map<string, Surface>(), contacts: string[] = [], track: Root[][] = [];
  const velocityChanges: number[] = [];
  let spacing = Infinity, adult = Infinity, peak = 0, turn = 0, spread = 0, release = 0;
  let pick = 0, grip = 0, wheel = 0, paused = 0, wallHits = 0, samples = 0;
  for (let n = 0; n <= seconds * hz; n++) {
    const t = n / hz, k = Math.floor(t / CONFIG.dt), alpha = t / CONFIG.dt - k;
    const distance = scene.enter ? Math.max(5, 68 - 21 * t) : 5.3;
    for (const [i, r] of route.entries()) {
      [p.px[i], p.py[i]] = position(r, k);
      [p.x[i], p.y[i]] = position(r, k + 1);
      if (!r.seated) p.facing[i] = Math.atan2(r.dy, r.dx);
    }
    const draw = () => layer.update(p, alpha, distance, x, y, t0 + t, undefined, undefined, undefined, stage);
    draw();
    if (layer.drawnPeople().count !== count || layer.drawnBags().count !== bags) throw Error('Missing traveller or bag at ' + t);
    const frame: Root[] = [], rows = new Map<Crowd, number>();
    const actors: { tag: string; skin: Surface; owner?: string }[] = [];
    const sample = measureSkins && n % Math.max(1, Math.round(hz / 10)) === 0;
    if (sample) samples++;
    for (const [id, r] of route.entries()) for (let m = 0; m < r.size; m++) {
      const tag = r.serial + '.' + m;
      const crowd = layer['crowdOf'](p, id, m, !!r.seated, detailed);
      if (!crowd || (!r.seated && !(crowd instanceof WalkingCrowd))) throw Error('Missing rig ' + tag);
      const row = rows.get(crowd) ?? 0;
      if (row >= crowd.mesh.count) throw Error('Missing instance ' + tag + ' at ' + t);
      rows.set(crowd, row + 1);
      const live = crowd instanceof WalkingCrowd ? crowd.liveRows : undefined;
      const model = live ?? crowd.model;
      const pose = live ? row : crowd.look.getX(row);
      if (!!model.geometry.attributes.portrait !== detailed) throw Error('Unexpected skin for ' + tag);
      crowd.mesh.getMatrixAt(row, matrix);
      const e = matrix.elements, mx = e[12], my = -e[14], point = layer.positionOfPerson(r.serial, m);
      if (!point) throw Error('Missing pick ' + tag);
      pick = Math.max(pick, Math.hypot(mx - point.x, my - point.y, e[13] - point.h));
      const root = { tag, x: mx, y: my, heading: Math.atan2(-e[10], e[8]), group: id, child: m >= 2, vx: 0, vy: 0 };
      const prev = track.at(-1)?.[frame.length];
      if (prev) {
        root.vx = (mx - prev.x) * hz;
        root.vy = (my - prev.y) * hz;
        peak = Math.max(peak, Math.hypot(root.vx, root.vy));
        const rotation = root.heading - prev.heading;
        turn = Math.max(turn, Math.abs(Math.atan2(Math.sin(rotation), Math.cos(rotation))) * hz);
        if (n > 1) velocityChanges.push(Math.hypot(root.vx - prev.vx, root.vy - prev.vy));
      }
      const ax = p.px[id] + (p.x[id] - p.px[id]) * alpha;
      const ay = p.py[id] + (p.y[id] - p.py[id]) * alpha;
      if (level.crosses(ax, ay, mx, my)) wallHits++;
      if (t === seconds && r.size === 1) release = Math.max(release, Math.hypot(mx - ax, my - ay));
      for (const other of frame) {
        const d = Math.hypot(mx - other.x, my - other.y);
        spacing = Math.min(spacing, d);
        if (!root.child && !other.child) adult = Math.min(adult, d);
        if (other.group === id) spread = Math.max(spread, d);
      }
      frame.push(root);
      if (sample) {
        const skin = skins.get(tag) ?? new Surface(model.geometry);
        skins.set(tag, skin);
        skin.pose(model, pose, matrix, crowd.look.getZ(row), crowd.look.getW(row));
        actors.push({ tag, skin });
      }
      if (m >= r.bags) continue;
      const key = carryOnKey(r.serial, m);
      const mesh = layer['bags'].group.children.find(b => b.userData.caseIds.includes(key)) as InstancedMesh;
      const bag = layer.positionOfBag(key);
      if (!bag || !mesh) throw Error('Missing case ' + key);
      claimPalm(model, pose, 1, hand).applyMatrix4(matrix);
      mesh.getMatrixAt(mesh.userData.caseIds.indexOf(key), matrix);
      const luggage = travelModel(models, personalStyle(key), key)!;
      pick = Math.max(pick, Math.hypot(e[12] - bag.x, -e[14] - bag.y, e[13] + .3 - bag.h));
      grip = Math.max(grip, pulledGrip(luggage, hook).applyMatrix4(matrix).distanceTo(hand));
      if (sample) {
        const name = tag + ' bag', skin = skins.get(name) ?? new Surface(mesh.geometry);
        skins.set(name, skin);
        skin.place(matrix);
        actors.push({ tag: name, skin, owner: tag });
        wheel = Math.max(wheel, Math.abs(skin.bounds.min.y - ground));
      }
    }
    for (let i = 0; i < actors.length; i++) for (let j = 0; j < i; j++) {
      const a = actors[j], b = actors[i];
      if (crosses(a.skin, b.skin, b.owner === a.tag)) contacts.push(a.tag + ' / ' + b.tag + ' at ' + t.toFixed(3));
    }
    if (n === 0 || t === 3) {
      draw();
      for (const root of frame) {
        const [serial, m] = root.tag.split('.').map(Number);
        const again = layer.positionOfPerson(serial, m)!;
        paused = Math.max(paused, Math.hypot(root.x - again.x, root.y - again.y));
      }
    }
    track.push(frame);
  }
  velocityChanges.sort((a, b) => a - b);
  const p99 = velocityChanges[Math.floor(velocityChanges.length * .99)];
  return { count, bags, track, contacts, peak, turn, p99, spacing, adult, spread, release, paused, pick, grip, wheel, wallHits, samples };
}

export function crossingDrift(reference: Root[][], other: Root[][]) {
  const ratio = (other.length - 1) / (reference.length - 1);
  if (!Number.isInteger(ratio) || ratio < 1) throw Error('Crossing recordings have inconsistent length');
  let worst = 0;
  for (const [k, frame] of reference.entries()) for (const [i, a] of frame.entries()) {
    const b = other[k * ratio][i];
    if (a.tag !== b.tag) throw Error('Crossing subjects changed at frame ' + k);
    worst = Math.max(worst, Math.hypot(a.x - b.x, a.y - b.y));
  }
  return worst;
}

export function judgeCrossing(scene: typeof crossings[number], run: ReturnType<typeof recordCrossing>): Finding[] {
  const findings: Finding[] = [];
  const add = (check: string, value: Finding['value'], ok: boolean, tolerance: string, suggestion: string) =>
    findings.push({ check, location: scene.name, value, severity: ok ? 'pass' : 'fail', tolerance, suggestion });
  const { count, bags, track, samples, peak, turn, p99, spacing, adult, spread, release, paused, pick, grip, wheel, wallHits, contacts } = run;
  add('Visible travellers and cases', [count, bags, track.length, samples, mm(pick)],
    count === scene.route.reduce((n, r) => n + r.size, 0) && bags === scene.route.reduce((n, r) => n + r.bags, 0)
      && track.length === 1 + rate * scene.seconds && samples === 1 + 10 * scene.seconds && pick < .001,
    'Every actor and case on every frame · picks within 1 mm · skin samples at 10 Hz',
    'Compare instance rows with the person and luggage selection caches.');
  add('Body and case intersections', contacts.length ? contacts.slice(0, 3).join(' · ') : 0, !contacts.length,
    'No triangle intersections outside the grip of the case owner',
    'Inspect both submitted poses at the first reported contact, including the backs and sleeves.');
  add('Clearance and cohesion', [mm(spacing), mm(adult), mm(spread), wallHits],
    spacing >= .48 && adult >= .61 && spread < 2.4 && !wallHits,
    'Minimum spacing 480 mm · adults 610 mm · party span under 2.4 m · no walls between a traveller and their party',
    'Follow the children as their parents make room and check the nearest furniture.');
  add('Walking speed, turn, change of velocity and pause', [+peak.toFixed(3), +turn.toFixed(3), mm(p99), mm(paused)],
    peak > 1 && peak < 2.5 && turn < 5 && p99 < .22 && !paused,
    'Peak 1–2.5 m/s · turn under 5 rad/s · 99th percentile change under 220 mm/s per frame · still on pause',
    'Inspect the approach, release and wall turns for a sudden change in speed.');
  if (scene.route !== f12 && scene.route.some(r => r.size === 1)) add('Release after the crossing (mm)', mm(release),
    release < .06, 'Singles back within 60 mm of their route after the other travellers pass',
    'Release offsets smoothly once the aisle is clear.');
  if (bags) add('Roller contact', [mm(grip), mm(wheel)], grip < .002 && wheel < .002,
    'At most 2 mm from hand to handle and wheel to floor',
    'Use the corrected walker transform for both hand and case.');
  return findings;
}

export function critiqueCrossings() {
  const findings: Finding[] = [], coverage: string[] = [];
  for (const scene of crossings) {
    try {
      const run = recordCrossing(scene);
      findings.push(...judgeCrossing(scene, run));
      if (scene.enter || scene.route === f12) {
        const rates = [30, 60, 120];
        const readings = [run, ...rates.slice(1).map(hz => recordCrossing(scene, hz, false))];
        const drift = readings.slice(1).map(r => crossingDrift(run.track, r.track));
        const limit = scene.enter ? .04 : .12;
        findings.push({ check: 'Same-time displacement at 60 and 120 Hz (mm)', location: scene.name, value: drift.map(mm),
          severity: Math.max(...drift) < limit ? 'pass' : 'fail', tolerance: 'Within ' + mm(limit) + ' mm of the 30 Hz path',
          suggestion: 'Check that the turn and return use elapsed simulation time at every display rate.' });
        findings.push({ check: 'Largest frame step at 30, 60 and 120 Hz (mm)', location: scene.name,
          value: readings.map((r, i) => mm(r.peak / rates[i])),
          severity: readings.every(r => r.peak < 2.5 && r.adult > .61 && r.spacing > .48 && !r.wallHits) ? 'pass' : 'fail',
          tolerance: 'Peak below 2.5 m/s with the same spacing and wall checks at all three rates',
          suggestion: 'Inspect the last child as their family rounds the end of a bench.' });
      }
      coverage.push(scene.name + ' · ' + run.count + ' travellers · ' + run.track.length + ' frames');
    } catch (error) {
      findings.push({ check: 'Crossing replay', location: scene.name, value: String(error), severity: 'unavailable',
        tolerance: 'All poses available', suggestion: 'Check the actor and case named in the replay error.' });
    }
  }
  return results(findings, coverage, [
    'F12 uses measured trajectories and nearby barriers from seed 29. Other crossings use scripted paths with seeded wardrobe and stride variation.',
    'Tracks at 30 Hz, also 60 and 120 Hz for F12 and the camera approach. Level-floor triangles at 10 Hz, including leaning torsos and two-joint coat seams. The hand may touch its own handle.',
    'These samples cannot exclude contacts between frames, in other crowds or on different routes.',
  ]);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const report = critiqueCrossings();
  console.log(JSON.stringify(report, null, 2));
  if (report.summary.fail || report.summary.unavailable) process.exitCode = 1;
}
