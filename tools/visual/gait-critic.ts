// Exercise the real terminal renderer on a flat concourse. Read back the
// skin texture selected by the material and the submitted instance matrices.
// Checking authored keyframes alone misses display-rate and case-placement errors.
// Reference for stance and double support:
// https://now.aapmr.org/biomechanics-normal-gait/
import { pathToFileURL } from 'node:url';
import { DirectionalLight, Matrix4, PerspectiveCamera, Vector3, type DataTexture, type InstancedMesh, type Material } from 'three';
import { CONFIG } from '../../src/sim/config.ts';
import { carryOnKey } from '../../src/sim/terminal/inspect.ts';
import { ACT, People, ROLE } from '../../src/sim/terminal/people.ts';
import { FLOOR } from '../../src/sim/terminal/plan.ts';
import { CHILD, PeopleLayer, TRAVELLERS } from '../../src/render/dynamic/people-layer.ts';
import { CabinRig, readBone } from '../../src/render/models/cabin-rig.ts';
import type { Crowd, Model, Models } from '../../src/render/models/library.ts';
import { CHECKED_STYLES, personalStyle, pulledGrip, travelModel } from '../../src/render/models/luggage.ts';
import { loadModelsFromDisk } from '../../test/helpers/models.ts';
import { results, type Finding } from './critic-result.ts';

export interface GaitTrial {
  name: string;
  serial: number;
  speed: number;
  members: number;
  rollers: number;
  mode: 'walk' | 'run' | 'turn' | 'stop' | 'accelerate';
  duration: number;
}

export const trials: GaitTrial[] = [
  { name: 'Departure with roller', serial: 10014, speed: 1.36, members: 1, rollers: 1, mode: 'walk', duration: 4 },
  { name: 'Two companions', serial: 1805, speed: 1.25, members: 2, rollers: 2, mode: 'walk', duration: 4 },
  { name: 'Family with child', serial: 4339, speed: 1.24, members: 3, rollers: 1, mode: 'walk', duration: 4 },
  { name: 'Running to the gate', serial: 107, speed: 2.7, members: 1, rollers: 1, mode: 'run', duration: 4 },
  { name: 'Turn through 90°', serial: 513, speed: 1.36, members: 1, rollers: 1, mode: 'turn', duration: 5 },
  { name: 'Wait and restart', serial: 702, speed: 1.32, members: 1, rollers: 1, mode: 'stop', duration: 5.5 },
  { name: 'Break into a run', serial: 10014, speed: 1.3, members: 1, rollers: 1, mode: 'accelerate', duration: 4 },
];

const joints = ['right palm', 'left palm', 'left knee', 'left ankle', 'left toe',
  'right knee', 'right ankle', 'right toe', 'pelvis', 'neck'];
const rates = [30, 60, 120];
type FootPair = [Float32Array, Float32Array];

interface Frame {
  shoes: FootPair;
  points: Vector3[];
  gap: number;
  live: boolean;
  child: boolean;
  bag?: { grip: number; wheel: number; degrees: number };
}

function probe(crowd: Crowd) {
  const { model, mesh } = crowd;
  const rig = new CabinRig(model), { position, bone } = model.geometry.attributes;
  const soles: { p: Vector3; b: number }[][] = [[], []];
  for (let i = 0; i < position.count; i++) {
    const b = bone.getX(i);
    if ([16, 17, 20, 21].includes(b)) soles[Number(b >= 20)].push({ b, p: new Vector3().fromBufferAttribute(position, i) });
  }
  const shader = { uniforms: {} as Record<string, { value: unknown }>,
    vertexShader: '#include <common>\n#include <begin_vertex>', fragmentShader: '' };
  (mesh.material as Material).onBeforeCompile(shader as never, {} as never);
  const world = new Matrix4(), scratch = new Vector3();
  return (instance: number): Frame => {
    const atlas = (shader.uniforms.uPoses.value as DataTexture).image.data as Float32Array;
    const live = Boolean(shader.uniforms.uGait?.value) && shader.vertexShader.includes('gl_InstanceID');
    const row = live ? instance : crowd.look.getX(instance);
    mesh.getMatrixAt(instance, world);
    for (const b of [0, 5, 9, 13, 15, 16, 17, 19, 20, 21]) {
      readBone(atlas, row * model.info.bones! + b, rig.pose[b]);
    }
    const shoes = soles.map(vertices => {
      const values = new Float32Array(3 * vertices.length);
      for (let i = 0; i < vertices.length; i++) {
        const { p, b } = vertices[i];
        scratch.copy(p).applyMatrix4(rig.pose[b]).applyMatrix4(world).toArray(values, 3 * i);
      }
      return values;
    }) as FootPair;
    const palm = (side: number, b: number) => {
      const point = rig.palms[side].clone().applyMatrix4(rig.pose[b]);
      const lean = crowd.look.getZ(instance), hip = crowd.look.getW(instance);
      if (lean) {
        const { y, z } = point, c = Math.cos(lean), s = Math.sin(lean);
        point.y = hip + c * (y - hip) - s * z;
        point.z = s * (y - hip) + c * z;
      }
      return point.applyMatrix4(world);
    };
    const ankle = (b: number) => rig.bind[b].clone().applyMatrix4(rig.pose[b - 1]).applyMatrix4(world)
      .distanceTo(rig.joint(b).applyMatrix4(world));
    const points = [palm(1, 13), palm(0, 9), ...[15, 16, 17, 19, 20, 21, 0, 5].map(b => rig.joint(b).applyMatrix4(world))];
    return { shoes, points, live, child: model.info.id === CHILD, gap: Math.max(ankle(16), ankle(20)) };
  };
}

function bagSample(model: Model, mesh: InstancedMesh, instance: number, frame: Frame) {
  const m = new Matrix4(), v = new Vector3();
  mesh.getMatrixAt(instance, m);
  const grip = pulledGrip(model, v).applyMatrix4(m).distanceTo(frame.points[0]);
  const xyz = mesh.geometry.attributes.position;
  let wheel = Infinity;
  for (let j = 0; j < xyz.count; j++) wheel = Math.min(wheel, v.fromBufferAttribute(xyz, j).applyMatrix4(m).y);
  const up = m.elements[model.info.pull?.axis === 'x' ? 1 : 5];
  const degrees = Math.acos(Math.max(-1, Math.min(1, up))) * 180 / Math.PI;
  return { grip, wheel, degrees };
}

let fixtures: Models;
export function recordWalk(trial: GaitTrial, hz: number, close = false) {
  const models = fixtures ??= loadModelsFromDisk([...TRAVELLERS.map(t => t[0]), CHILD, ...CHECKED_STYLES]);
  const layer = new PeopleLayer(16, models), p = new People(4, [], () => 0);
  const stage = close ? { camera: new PerspectiveCamera(48, 16/9, .05, 5000), sun: new DirectionalLight() } : undefined;
  const id = p.add(ROLE.passenger, FLOOR.airside, 0, 0, trial.speed, 0, 0x6464, trial.members);
  p.serial[id] = trial.serial;
  p.cabinLuggage[id] = trial.rollers;
  const probes = new Map<Crowd, ReturnType<typeof probe>>();
  const actors = Array.from({ length: trial.members }, () => [] as Frame[]);
  const step = CONFIG.dt;
  let pause = 0;
  let x = 0, y = 0;
  for (let n = 0; n < trial.duration * hz; n++) {
    const t = n / hz;
    if (n % (hz * step) === 0) {
      const stopped = trial.mode === 'stop' && (t < 1 || (t >= 2.5 && t < 4));
      p.act[id] = stopped ? ACT.idle : ACT.walk;
      p.facing[id] = trial.mode === 'turn' && t >= 2 ? Math.PI / 2 : 0;
      p.px[id] = x;
      p.py[id] = y;
      if (!stopped) {
        const speed = trial.mode === 'accelerate' && t >= 1 && t < 2.5 ? 2.6 : trial.speed;
        x += speed * step * Math.cos(p.facing[id]);
        y += speed * step * Math.sin(p.facing[id]);
      }
      p.x[id] = x;
      p.y[id] = y;
    }
    const repeats = n === hz / 2 || n === hz || n === 3 * hz ? 2 : 1;
    for (let pass = 0; pass < repeats; pass++) {
      stage?.camera.position.set(x, 1, 5 - y);
      layer.update(p, (n % (hz * step)) / (hz * step), 5, x, y, 30000 + t, undefined, undefined, undefined, stage);
      const rows = new Map<Crowd, number>();
      for (let member = 0; member < trial.members; member++) {
        const actor = layer['crowdOf'](p, id, member, false, close)!;
        if (actor.model.geometry.hasAttribute('portrait') !== close) throw Error('Unexpected detail level for ' + actor.model.info.id);
        if (!probes.has(actor)) probes.set(actor, probe(actor));
        const instance = rows.get(actor) ?? 0;
        if (instance >= actor.mesh.count) throw Error('Missing actor at ' + t + ' s');
        rows.set(actor, instance + 1);
        const frame = probes.get(actor)!(instance);
        if (member < trial.rollers) {
          const key = carryOnKey(trial.serial, member);
          const model = travelModel(models, personalStyle(key), key);
          const mesh = layer['bags'].group.children.find(o => o.userData.caseIds.includes(key)) as InstancedMesh;
          const index = mesh?.userData.caseIds.indexOf(key);
          if (model?.info.pull && mesh && index >= 0 && index < mesh.count) frame.bag = bagSample(model, mesh, index, frame);
        }
        if (!pass) actors[member].push(frame);
        else {
          const was = actors[member][n];
          for (const [i, at] of frame.points.entries()) pause = Math.max(pause, at.distanceTo(was.points[i]));
          if (frame.bag && was.bag) pause = Math.max(pause, Math.abs(frame.bag.degrees - was.bag.degrees));
        }
      }
    }
  }
  return { hz, actors, pause };
}

type Run = ReturnType<typeof recordWalk>;

function complete(frame: Frame, roller: boolean) {
  if (!frame?.live || !Number.isFinite(frame.gap)) return false;
  if (roller && (!frame.bag || !Number.isFinite(frame.bag.grip + frame.bag.wheel + frame.bag.degrees))) return false;
  return frame.points.length === joints.length && frame.points.every(p => Number.isFinite(p.x + p.y + p.z))
    && frame.shoes.length === 2 && frame.shoes.every(a => a.length > 0 && a.length % 3 === 0 && a.every(Number.isFinite));
}

function measure(frames: Frame[], hz: number) {
  // Follow the same material point for as long as it stays on the deck.
  // Following the shoe centre would count a roll over the toe as sliding.
  const pins = frames[0].shoes.map(sole => new Float32Array(sole.length).fill(NaN));
  const support = [0, 0], raised = [false, false], strike: number[][] = [[], []], phases: number[] = [];
  const both: boolean[] = [];
  let overlap = 0, flight = 0, drift = 0, depth = 0, gap = 0;
  let grip = 0, wheel = 0, lowAngle = Infinity, highAngle = -Infinity;
  let speed = 0, midpoint = 0, fastest = '', bend = '';
  const center = new Vector3();
  for (let n = 0; n < frames.length; n++) {
    const frame = frames[n], previous = frames[n - 1];
    let contacts = 0, phase = 0;
    for (const side of [0, 1]) {
      const shoe = frame.shoes[side], pin = pins[side];
      let low = Infinity;
      for (let i = 0; i < shoe.length; i += 3) {
        low = Math.min(low, shoe[i + 1]);
        if (shoe[i + 1] > .002) pin[i] = NaN;
        else if (!Number.isFinite(pin[i])) {
          pin[i] = shoe[i];
          pin[i + 2] = shoe[i + 2];
        } else drift = Math.max(drift, Math.hypot(shoe[i] - pin[i], shoe[i + 2] - pin[i + 2]));
      }
      depth = Math.max(depth, -low);
      if (low < .003) {
        contacts++;
        support[side]++;
        if (raised[side]) strike[side].push(n / hz);
        raised[side] = false;
      } else if (low > .015) {
        raised[side] = true;
        phase += side ? 1 : -1;
      }
    }
    phases.push(phase);
    both.push(contacts === 2);
    if (contacts === 2) overlap++;
    if (!contacts) flight++;
    gap = Math.max(gap, frame.gap);
    if (frame.bag) {
      grip = Math.max(grip, frame.bag.grip);
      wheel = Math.max(wheel, Math.abs(frame.bag.wheel));
      lowAngle = Math.min(lowAngle, frame.bag.degrees);
      highAngle = Math.max(highAngle, frame.bag.degrees);
    }
    if (!previous) continue;
    for (const [i, current] of frame.points.entries()) {
      const before = previous.points[i];
      const v = current.distanceTo(before) * hz;
      if (v > speed) { speed = v; fastest = joints[i] + ' at ' + (n / hz).toFixed(3) + ' s'; }
      if (n < 2) continue;
      const offset = center.lerpVectors(current, frames[n - 2].points[i], .5).distanceTo(before);
      if (offset > midpoint) { midpoint = offset; bend = joints[i] + ' at ' + ((n - 1) / hz).toFixed(3) + ' s'; }
    }
  }
  const cycles = strike.flatMap(a => a.slice(1).map((at, i) => at - a[i])).sort((a, b) => a - b);
  const cadence = cycles.length ? 120 / cycles[Math.floor(cycles.length / 2)] : 0;
  const proportion = (n: number) => 100 * n / frames.length;
  return { hz, phases, both, cadence, drift, depth, gap, grip, wheel, rock: highAngle - lowAngle,
    speed, fastest, midpoint, bend, support: support.map(proportion), overlap: proportion(overlap), flight: proportion(flight) };
}

function rounded(values: number[]) { return values.map(v => Number(v.toFixed(3))); }
function millimetres(...values: number[]) { return rounded(values.map(v => v * 1000)); }

/** Public separately so tests can corrupt a measurement and verify detection. */
export function judgeWalk(trial: GaitTrial, recordings: Run[]): Finding[] {
  const findings: Finding[] = [];
  const add = (check: string, location: string, value: Finding['value'], ok: boolean, tolerance: string, suggestion: string) =>
    findings.push({ check, location, value, severity: ok ? 'pass' : 'fail', tolerance, suggestion });
  const runs = rates.map(hz => recordings.find(r => r.hz === hz)!);
  if (!runs.every(r => r?.actors.length === trial.members)) {
    add('Display rates', trial.name, recordings.map(r => r.hz), false, '30, 60 and 120 Hz with all party members',
      'Keep the same travellers in each replay.');
    return findings;
  }
  const pause = Math.max(...runs.map(r => r.pause));
  add('Pause stability', trial.name, Number.isFinite(pause) ? pause : 'missing', pause === 0,
    'No change in joint positions or roller pitch at a repeated time', 'Avoid advancing a step while the simulation is paused.');
  const swings: number[][] = [];
  for (let member = 0; member < trial.members; member++) {
    const location = trial.name + ' · ' + trial.serial + ' · member ' + (member + 1);
    const roller = member < trial.rollers;
    const present = runs.every(r => {
      const a = r.actors[member];
      if (a?.length !== trial.duration * r.hz) return false;
      // Array.every skips missing slots in a partially recorded motion.
      for (const f of a) {
        if (!complete(f, roller) || f.shoes[0].length !== a[0].shoes[0].length
          || f.shoes[1].length !== a[0].shoes[1].length) return false;
      }
      return true;
    });
    add('Live skin and prop samples', location, runs.map(r => r.actors[member]?.length ?? 0), present,
      'All finite rows at 30, 60 and 120 Hz', 'Inspect the submitted pose texture, skinned soles and assigned case.');
    if (!present) continue;
    const data = runs.map(r => measure(r.actors[member], r.hz));
    const main = data[1], frames = runs[1].actors[member];
    swings.push(main.phases);
    const drift = Math.max(...data.map(d => d.drift)), depth = Math.max(...data.map(d => d.depth));
    const gap = Math.max(...data.map(d => d.gap));
    add('Sole drift, penetration and ankle gap (mm)', location, millimetres(drift, depth, gap),
      drift <= .010 && depth <= .002 && gap <= .002, 'Within 10, 2 and 2 mm at every display rate',
      'Keep the planted material point fixed and check shin reach over a change of direction.');
    if (roller) {
      const grip = Math.max(...data.map(d => d.grip)), wheel = Math.max(...data.map(d => d.wheel));
      const rock = Math.max(...data.map(d => d.rock));
      add('Handle gap and wheel height error (mm)', location, millimetres(grip, wheel), grip <= .002 && wheel <= .002,
        'Within 2 mm of the right palm and floor', 'Fit the grip and wheel tilt to this exact submitted hand row.');
      if (trial.mode === 'walk') add('Roller pitch range (degrees)', location, rounded([rock]), rock < 7,
        'Under 7° during a steady walk', 'Let the elbow open so the case does not rock with each footfall.');
    }
    if (trial.mode === 'walk' || trial.mode === 'run') {
      const run = trial.mode === 'run', child = frames[0].child;
      const cadence = run ? [135, 215] : child ? [120, 235] : [75, 155];
      const ok = data.every(d => d.cadence >= cadence[0] && d.cadence <= cadence[1] && (run
        ? d.flight >= 8 && d.flight <= 45 && d.overlap <= 3
        : d.flight === 0 && d.overlap >= 10 && d.overlap <= 36 && d.support.every(v => v >= 50 && v <= 73)));
      add('Steps/min, left, right, double support and flight (%)', location,
        rounded([main.cadence, ...main.support, main.overlap, main.flight]), ok,
        cadence.join('–') + ' steps/min, ' + (run ? '8–45% flight, ≤3% double support'
          : '50–73% stance on each side, 10–36% double support, no flight'),
        'Inspect the heel strikes, toe-off and swing length for this leg length and speed.');
    }
    if (trial.mode === 'stop') {
      for (const [start, end] of [[.55, .95], [3.5, 3.95]]) {
        const active = data.reduce((n, d) => n + d.both.slice(Math.ceil(start * d.hz), Math.floor(end * d.hz))
          .filter(v => !v).length, 0);
        add('Settled shoes', location + ' · ' + start + ' s', active, active === 0, 'Both feet resting while waiting',
          'Finish the raised foot first and then bring up the trailing foot.');
      }
    }
    // At 60 Hz use two different tests. Bound the largest step, then
    // check how far the middle pose departs from smooth local motion.
    const pace = trial.mode === 'accelerate' ? 2.6 : trial.speed;
    const maxSpeed = 5 * pace + .75, maxOffset = .01 + .02 * pace;
    add('Fastest tracked point (m/s)', location + ' · ' + main.fastest, rounded([main.speed]), main.speed <= maxSpeed,
      'Up to ' + maxSpeed.toFixed(2) + ' m/s at 60 Hz', 'Check for a discontinuous pose or an abrupt landing correction.');
    add('Midpoint deviation (mm)', location + ' · ' + main.bend, millimetres(main.midpoint), main.midpoint <= maxOffset,
      'Up to ' + (maxOffset * 1000).toFixed(1) + ' mm between neighbouring 60 Hz samples',
      'Scrub across this instant for a pop at the knee or a sudden change of support.');
    let error = 0, where = '';
    for (const run of runs.slice(0, 2)) {
      for (const [n, f] of run.actors[member].entries()) {
        const reference = runs[2].actors[member][n * 120 / run.hz];
        for (const [i, point] of f.points.entries()) {
          const d = point.distanceTo(reference.points[i]);
          if (d > error) {
            error = d;
            where = ' · ' + run.hz + ' Hz · ' + joints[i] + ' at ' + (n / run.hz).toFixed(3) + ' s';
          }
        }
      }
    }
    add('Same-time pose difference (mm)', location + where, millimetres(error), error <= .015,
      'Up to 15 mm against 120 Hz', 'Compare pursuit integration and step phase at the same simulation time.');
  }
  if (swings.length === trial.members && swings.length > 1) {
    for (let m = 1; m < swings.length; m++) {
      const different = swings[m].filter((p, i) => p !== swings[0][i]).length / swings[m].length;
      add('Independent steps (%)', trial.name + ' · leader and member ' + (m + 1), rounded([different * 100]),
        different >= .15, 'Different swing feet or support phases for at least 15% of the walk',
        'Follow each member’s own ground distance and stride length.');
    }
  }
  return findings;
}

export function critiqueGait() {
  const findings: Finding[] = [], coverage: string[] = [];
  for (const close of [false, true]) for (const source of trials) {
    const trial = { ...source, name: (close ? 'Portrait · ' : 'Standard · ') + source.name };
    try {
      const runs = rates.map(hz => recordWalk(trial, hz, close));
      findings.push(...judgeWalk(trial, runs));
      const total = runs.flatMap(r => r.actors).reduce((n, frames) => n + frames.length, 0);
      coverage.push(trial.name + ' · party ' + trial.serial + ' · ' + total + ' actor frames at 30, 60 and 120 Hz');
    } catch (error) {
      findings.push({ check: 'Record ground motion', location: trial.name, severity: 'unavailable',
        value: error instanceof Error ? error.message : String(error), tolerance: 'Every motion recorded',
        suggestion: 'Check the traveller rig, pose bindings and case batches before retrying.' });
    }
  }
  return results(findings, coverage, [
    'Controlled paths over a level departure floor. Both meshes tested at full gait weight. The portrait uses a 5 m camera. Uses the renderer’s skin texture and instance data on the CPU. Does not test lighting, the GPU driver, other pedestrians or obstacles.',
    'Slip tracks each material point while within 2 mm of the ground. Support uses a 3 mm band and footfalls require a preceding 15 mm lift.',
    'The steady-walk reference is roughly 60% stance and 20% double support. Cadence uses successive strikes of the same foot. The displayed percentages are at 60 Hz and checked at all three rates.',
    'Speed and midpoint deviation are review budgets scaled to pace. They include scripted instant corners and changes of speed. Ten points cover the palms, legs, hips and neck.',
    'Rigid soles and carry-on rollers only. Gate seating, stairs, bridge gradients, claim, clothing deformation and boarding have separate motions.',
  ]);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const report = critiqueGait();
  console.log(JSON.stringify(report, null, 2));
  if (report.summary.fail || report.summary.unavailable) process.exitCode = 1;
}
