// One real arrival, turnaround and departure per type. Isolating the aircraft
// keeps the fixture cheap without bypassing the tower, the path solver or any
// takeoff/landing transitions. Every measurement below uses the submitted mesh.
import { type Group, InstancedMesh, Matrix4 } from 'three';
import { loadLayoutFromDisk } from '../../test/helpers/layout.ts';
import { loadModelsFromDisk } from '../../test/helpers/models.ts';
import { GseLayer } from '../../src/render/dynamic/gse-layer.ts';
import { GSE_MODELS } from '../../src/render/dynamic/gse-places.ts';
import { AircraftLayer } from '../../src/render/dynamic/aircraft-layer.ts';
import { modelFit, OWN_MODEL } from '../../src/shared/airframe.ts';
import { TaxiNet } from '../../src/sim/airfield/net.ts';
import type { Aircraft, Phase } from '../../src/sim/airside/aircraft.ts';
import { Airside } from '../../src/sim/airside/airside.ts';
import { usableStands } from '../../src/sim/airside/stands.ts';
import { SOUTHEAST_PLAN, WEST_PLAN } from '../../src/sim/airside/tower.ts';
import { CONFIG } from '../../src/sim/config.ts';
import { AIRCRAFT, type AircraftType } from '../../src/sim/fleet.ts';
import { Rng } from '../../src/sim/rng.ts';
import { buildSchedule } from '../../src/sim/schedule.ts';
import { pavement } from './aircraft-pavement.ts';
import { measureGlazing } from './aircraft-glazing.ts';
import { measureA380Nose } from './aircraft-nose.ts';
import { fixedPanels, tractorSupport, tyreShadeGap, wellOpening } from './aircraft-support.ts';
import { clearance, ductIntrusions, fans, gearClearance, panelMotion, readSurface, silhouette, wheelRoll, wingSections, type Sections, type Surface } from './aircraft-mesh.ts';

const dt = CONFIG.dt;
const degrees = 180 / Math.PI;
const pitch = (pose: Matrix4) => Math.asin(pose.elements[1]) * degrees;
const peak = () => ({ value: 0, where: '' });
function record(stat: ReturnType<typeof peak>, value: number, plane: Aircraft, now: number) {
  if (value <= stat.value) return;
  stat.value = value;
  stat.where = plane.phase + ' at ' + plane.x.toFixed(0) + ', ' + plane.y.toFixed(0) + ' m · ' + now.toFixed(1) + ' s';
}

/** Perpendicular displacement of the main bogie centre divided by time. A
 * constant-radius turn around an instantaneous centre on the axle gives 0. */
export function lateralSpeed(from: Matrix4, to: Matrix4, axle: number, seconds: number) {
  const a = from.elements, b = to.elements;
  const dx = b[12] - a[12] + axle * (b[0] - a[0]);
  const dz = b[14] - a[14] + axle * (b[2] - a[2]);
  const x = a[0] + b[0], z = a[2] + b[2];
  return Math.abs(dx * z - dz * x) / Math.hypot(x, z) / seconds;
}

/** Measure the two submitted nose tyres together, cancelling the motion of
 * each tyre about the swivel. The gear batch starts with this pair. */
function nosePose(batch: unknown, out: Matrix4, scratch: Matrix4): boolean {
  if (!(batch instanceof InstancedMesh) || batch.count < 2) return false;
  batch.getMatrixAt(0, out);
  batch.getMatrixAt(1, scratch);
  const a = out.elements, b = scratch.elements;
  a[12] = (a[12] + b[12]) / 2;
  a[14] = (a[14] + b[14]) / 2;
  return Number.isFinite(a[12] + a[14]) && Math.hypot(a[0], a[2]) > 0;
}

export function steeringAngle(body: Matrix4, nose: Matrix4) {
  const a = body.elements, b = nose.elements;
  return degrees * Math.abs(Math.atan2(a[2]*b[0] - a[0]*b[2], a[0]*b[0] + a[2]*b[2]));
}

/** Maximum movement of the origin, nose, tail or either wingtip at a step seam. */
export function boundaryGap(a: Matrix4, b: Matrix4, type: AircraftType) {
  const u = a.elements, v = b.elements;
  const d = (i: number) => u[i] - v[i];
  const distance = (i: number, r: number) => Math.hypot(d(12) + d(i) * r, d(13) + d(i+1) * r, d(14) + d(i+2) * r);
  return Math.max(distance(0, 0), distance(0, type.length / 2), distance(0, -type.length / 2),
    distance(8, type.span / 2), distance(8, -type.span / 2));
}

export function replayGap(a: Surface, b: Surface) {
  if (a.points.length !== b.points.length || a.triangles.length !== b.triangles.length ||
    a.triangles.some((v,i) => v !== b.triangles[i])) return Infinity;
  let gap = 0;
  for (let i = 0; i < a.points.length; i++) gap = Math.max(gap, a.points[i].distanceTo(b.points[i]));
  return gap;
}

const probe = new Matrix4();

/** Compare independent submitted transforms. Narrow-body bars run between
 * the axle and the physical vertical pin on the tug model. Wide-body
 * axles sit inside the fork between two transverse rollers. Include yaw
 * mismatch as the gap between two unit vectors, measured one metre out. */
export function towAlignment(group: Group, nose: Matrix4, wide: boolean): number {
  const a = nose.elements;
  const r = Math.hypot(a[0], a[2]), c = a[0] / r, s = a[2] / r;
  const tractor = group.getObjectByName(wide ? 'gse-towbarless' : 'gse-pushback');
  if (!(tractor instanceof InstancedMesh) || tractor.count !== 1) return Infinity;
  tractor.getMatrixAt(0, probe);
  const t = probe.elements;
  const pin = wide ? -3.15 : 2.9;
  const x = t[12] + pin * t[8], z = t[14] + pin * t[10];
  const y = t[13] + pin * t[9] + .54 * t[5];
  const sign = wide ? 1 : -1;
  let gap = Math.hypot(sign * t[8] - c, sign * t[10] - s);
  if (wide) {
    gap = Math.max(gap, Math.hypot(x - a[12], z - a[14]));
    const rollers = group.getObjectByName('gse-grip');
    if (!(rollers instanceof InstancedMesh) || rollers.count !== 2) return Infinity;
    for (let i = 0; i < 2; i++) {
      rollers.getMatrixAt(i, probe);
      const dx = t[12] - a[12], dz = t[14] - a[14];
      if ((dx * c + dz * s) * (i ? 1 : -1) <= 0) return Infinity;
      gap = Math.max(gap, Math.abs(dx * s - dz * c), Math.abs(Math.hypot(dx, t[13] - a[13], dz) - r - .125));
    }
  } else {
    const bar = group.getObjectByName('gse-towbar');
    if (!(bar instanceof InstancedMesh) || bar.count !== 1) return Infinity;
    bar.getMatrixAt(0, probe);
    const dx = t[8] / 2, dy = t[9] / 2, dz = t[10] / 2;
    gap = Math.max(gap,
      Math.hypot(t[12] - dx - a[12], t[13] - dy - a[13], t[14] - dz - a[14]),
      Math.hypot(t[12] + dx - x, t[13] + dy - y, t[14] + dz - z));
  }
  return gap;
}

function fly(scene: Airside, layer: AircraftLayer, tugs: GseLayer, type: AircraftType, paved: ReturnType<typeof pavement>) {
  const body = layer.group.getObjectByName('aircraft-' + type.id);
  if (!(body instanceof InstancedMesh)) throw new Error('Missing instanced body');
  const tyres = layer.group.getObjectByName('flight-tyre');
  const w0 = new Matrix4(), w1 = new Matrix4(), tmp = new Matrix4();
  const prevBody = new Matrix4(), prevNose = new Matrix4(), bodyAt = new Matrix4(), noseAt = new Matrix4();
  const lateralMain = peak(), lateralNose = peak(), coupling = peak();
  const axle = new Matrix4(), wide = type.body === 'wide' || type.body === 'super';
  let coupled = 0;
  let ground = NaN, leaves = NaN, transit = 0, closed = NaN, tugGap = NaN, shadeSamples = 0, shadeGap = 0, highShade = NaN;
  const panels = fixedPanels(body.geometry, type);
  const shade = layer.group.getObjectByName('aircraft-contact');
  let subframes = 0;
  const steering = peak(), towing = peak(), tractor = peak(), scrub = peak(), sideLoad = peak();
  let taxiSteps = 0, noseSteps = 0, contacts = 0, shoulders = 0, uncovered = 0;
  let edge = '';
  const phases = new Set<Phase>();
  const m0 = new Matrix4(), m1 = new Matrix4(), prior = new Matrix4();
  const seam = peak(), speed = peak(), pitchRate = peak(), taxiRate = peak(), slide = peak(), contact = peak();
  let profile: ReturnType<typeof silhouette> | undefined;
  let glazing: ReturnType<typeof measureGlazing> | undefined;
  let nose: ReturnType<typeof measureA380Nose> | undefined, blocked = NaN;
  let previous: Phase | undefined, route = '';
  let final: Sections | undefined, roll: Sections | undefined, parked: Sections | undefined;
  let touches = 0, floor = Infinity, tail = Infinity;
  let landed = NaN, touchPitch = NaN, touchNose = NaN, noseDown = NaN;
  let lastMain = NaN, maxSink = 0, finalSink = 0;
  let rotated = NaN, airborne = NaN, liftPitch = NaN, liftNose = NaN;
  let engines: ReturnType<typeof fans> | undefined, repeat = NaN;
  let wheels: ReturnType<typeof wheelRoll> | undefined;
  let high = NaN, low = NaN, stowed = NaN, transitions = 0, lastGear = 0, gearStep = 0;
  let steps = 0;
  const scratch: Surface = { points:[],triangles:[] };
  const draw = (a: Aircraft, alpha: number, m: Matrix4) => {
    const now = scene.now - (1 - alpha) * dt;
    layer.update([a], alpha, null, now);
    if (a.phase === 'pushback') {
      tugs.update([a], now, alpha, 25);
      const gap = nosePose(tyres, axle, tmp) ? towAlignment(tugs.group, axle, wide) : Infinity;
      record(coupling, gap, a, now);
      coupled++;
    }
    if (!body.visible || body.count !== 1) throw new Error('Body missing in ' + a.phase);
    body.getMatrixAt(0, m);
    if (!m.elements.every(Number.isFinite)) throw new Error('Non-finite pose in ' + a.phase);
    return m;
  };
  // Bound even a broken route to five simulated hours, with no wall clock or GPU.
  for (; steps < 5 * 3600 / dt && !scene.totals.departed; steps++) {
    scene.step(dt);
    const a = scene.aircraft[0];
    if (!a || a.phase === 'parked' && previous === a.phase) continue;
    const { phase } = a, { now } = scene;
    phases.add(phase);
    const taxi = phase === 'taxiIn' || phase === 'taxiOut' || phase === 'pushback';
    draw(a, 0, m0);
    const first = taxi && nosePose(tyres, w0, tmp);
    draw(a, 1, m1);
    if (taxi && (phase !== previous || steps % 20 === 0)) {
      shadeGap = Math.max(shadeGap, tyreShadeGap(layer.group));
      shadeSamples++;
      if (phase === 'pushback' && previous !== phase) tugGap = tractorSupport(tugs.group, wide);
    }
    if (previous) record(seam, boundaryGap(prior, m0, type), a, now);
    prior.copy(m1);
    const u = m0.elements, v = m1.elements;
    record(pitchRate, Math.abs(pitch(m1) - pitch(m0)) / dt, a, now);
    if (phase === 'approach' || phase === 'landing' || phase === 'takeoff' || phase === 'climb') {
      const rate = Math.hypot(v[12] - u[12], v[14] - u[14]) / dt;
      record(speed, Math.abs(rate - a.groundSpeed), a, now);
    }
    if (taxi) {
      const yaw = Math.atan2(u[2] * v[0] - u[0] * v[2], u[0] * v[0] + u[2] * v[2]);
      record(taxiRate, degrees * Math.abs(yaw) / dt, a, now);
      record(sideLoad, Math.hypot(v[12]-u[12],v[14]-u[14]) * Math.abs(yaw) / (dt*dt), a, now);
      taxiSteps++;
      if (first && nosePose(tyres, w1, tmp)) {
        noseSteps++;
        if (tyres instanceof InstancedMesh) for (let i = 0; i < tyres.count; i++) {
          tyres.getMatrixAt(i, tmp);
          const x = tmp.elements[12], z = tmp.elements[14];
          const ground = paved(x,z);
          contacts++;
          if (ground === 'pavement') continue;
          if (!edge || ground === 'uncovered' && !uncovered) edge = phase + ' tyre at ' + x.toFixed(1) + ', ' + (-z).toFixed(1) + ' m · ' + now + ' s';
          if (ground === 'shoulder') shoulders++;
          else uncovered++;
        }
        record(phase === 'pushback' ? towing : steering, steeringAngle(m1, w1), a, now);
        if (phase === 'pushback') {
          const p = w0.elements, q = w1.elements;
          record(tractor, Math.hypot(q[12]-p[12],q[14]-p[14]) / dt, a, now);
        }
        record(scrub, lateralSpeed(w0, w1, 0, dt), a, now);
        // Short chords detect brief skids at either end of a frame. A
        // linear tween can be exact at both ticks yet slip through a bend.
        if (profile && Math.abs(yaw) > .002) {
          prevBody.copy(m0);
          prevNose.copy(w0);
          const divisions = 20;
          for (let i = 1; i <= divisions; i++) {
            const alpha = i / divisions, t = now - (1 - alpha) * dt;
            draw(a, alpha, bodyAt);
            if (!nosePose(tyres, noseAt, tmp)) throw new Error('Missing wheel pair on ' + type.id);
            record(lateralMain, lateralSpeed(prevBody, bodyAt, profile.gear.mainX, dt / divisions), a, t);
            record(lateralNose, lateralSpeed(prevNose, noseAt, 0, dt / divisions), a, t);
            prevBody.copy(bodyAt);
            prevNose.copy(noseAt);
            subframes++;
          }
        }
      }
      if (profile) record(slide, lateralSpeed(m0, m1, profile.gear.mainX, dt), a, now);
    }

    if (phase === 'landing' && previous === 'approach') {
      landed = now;
      touchPitch = pitch(m1);
      route = a.runwayEnd + ' → ' + a.visit.stand;
    }
    if (phase === 'takeoff' && pitch(m1) > .1 && !Number.isFinite(rotated)) rotated = now;
    if (phase === 'climb' && previous === 'takeoff') {
      airborne = now;
      liftPitch = pitch(m1);
      route += ' → ' + a.runwayEnd;
    }

    // Inspect both ends of the touchdown and rotation, including frames
    // between simulation ticks. On the ground each main truck must support
    // the aircraft. In the air tail clearance is still relative to pavement.
    const close = phase === 'approach' && a.alt < 12 || phase === 'landing' && now - landed <= 6 ||
      phase === 'takeoff' && a.speed >= type.vRot - 5 || phase === 'climb' && now - airborne <= 1;
    const stop = phase === 'parked' || phase === 'lineUp' && previous !== phase;
    if (close || stop) {
      for (const alpha of close ? [.5, 1] : [1]) {
        const pose = close ? draw(a, alpha, new Matrix4()) : m1;
        const needCuts = alpha===1 && (phase==='parked' || phase==='approach' && !final ||
          phase==='landing' && (!profile || !roll));
        const geometry = readSurface(layer.group,pose,scratch,needCuts);
        const h = clearance(geometry, pose, type);
        const alt = a.palt + alpha * (a.alt - a.palt);
        touches++;
        floor = Math.min(floor, h.floor);
        tail = Math.min(tail, h.tail);
        if (phase !== 'climb' || alt === 0) {
          record(contact, Math.max(Math.abs(h.left - alt), Math.abs(h.right - alt),
            Math.abs(pitch(pose)) < .01 ? Math.abs(h.nose - alt) : 0), a, now);
        }
        if (phase === 'approach' || now === landed) {
          const main = Math.min(h.left, h.right);
          if (Number.isFinite(lastMain)) {
            const sink = (lastMain - main) / (dt / 2);
            maxSink = Math.max(maxSink, sink);
            if (lastMain <= 1) finalSink = Math.max(finalSink, sink);
          }
          lastMain = main;
        }
        if (alpha !== 1) continue;
        if (phase === 'approach' && !final) final = wingSections(geometry, type);
        if (now === landed) touchNose = h.nose;
        if (phase === 'landing' && !Number.isFinite(noseDown) && h.nose < .025) {
          noseDown = now - landed;
          profile = silhouette(geometry, type);
        }
        if (phase === 'landing' && now - landed >= 2 && !roll) roll = wingSections(geometry, type);
        if (phase === 'parked') {
          profile = silhouette(geometry, type);
          if (type.body === 'wide') {
            const opening = wellOpening(layer.group, pose);
            ground = opening.length;
            leaves = opening.sides;
          }
          glazing = measureGlazing(body.geometry,type);
          blocked = ductIntrusions(body.geometry,type);
          if (type.id==='A388') nose = measureA380Nose(body.geometry);
          parked = wingSections(geometry, type);
        }
        if (now === airborne) liftNose = h.nose;
      }
    }
    if (phase === 'climb' && profile && (now - airborne <= 24 || a.alt >= 700 && !Number.isFinite(high))) {
      // Mid-tick samples expose binary gear hiding even when the terminal
      // state is clean. The distance is in the body frame, independent of altitude.
      for (const alpha of [.5, 1]) {
        const scratchPose = draw(a, alpha, new Matrix4());
        const h = gearClearance(readSurface(layer.group,scratchPose,scratch,false),profile);
        const fraction = h.gear / profile.belly;
        if (type.body === 'wide') transit = Math.max(transit, wellOpening(layer.group, scratchPose).sides);
        if (now - airborne <= 24) {
          if (fraction > .035 && fraction < .55) transitions++;
          const rise = Math.min(.55, fraction);
          gearStep = Math.max(gearStep, Math.abs(rise - lastGear));
          lastGear = rise;
        }
        if (alpha === 1 && a.alt >= 700) {
          high = a.alt;
          highShade = shade instanceof InstancedMesh ? shade.count : NaN;
          if (type.body === 'wide') closed = wellOpening(layer.group, scratchPose).sides;
          low = h.floor;
          stowed = fraction;
        }
      }
    }
    if (phase === 'takeoff' && a.speed >= 30 && !engines) {
      // Irregular intervals avoid aliasing RPM to a single regularly sampled angle.
      const poses: Matrix4[] = [];
      const samples = [.19, .263, .353, .19].map(t => {
        const pose = draw(a, t, new Matrix4());
        poses.push(pose);
        return readSurface(layer.group,pose);
      });
      engines = fans(samples, type);
      const p = poses[0].elements, q = poses[1].elements;
      wheels = wheelRoll(samples[0], samples[1], type.length, Math.hypot(p[12]-q[12], p[14]-q[14]));
      repeat = Math.max(replayGap(samples[0], samples[3]), boundaryGap(poses[0], poses[3], type));
    }
    previous = phase;
  }
  return {
    id: type.id, route, phases: [...phases], departed: scene.totals.departed, steps, profile, glazing, nose, blocked, engines, wheels, repeat,
    panels, ground, leaves, transit, closed, tugGap, shadeSamples, shadeGap, highShade,
    seam, speed, pitchRate, taxiRate, slide, contact, touches, floor, tail,
    subframes, lateralMain, lateralNose, coupled, coupling, taxiSteps, noseSteps, steering, towing, tractor, scrub, sideLoad, contacts, shoulders, uncovered, edge,
    touchPitch, touchNose, noseDown, maxSink, finalSink, rotation: airborne - rotated, liftPitch, liftNose, high, low, stowed, transitions, gearStep,
    flaps: parked && final ? panelMotion(parked, final, 'flaps') : NaN,
    spoilers: final && roll ? panelMotion(final, roll, 'spoilers') : NaN,
  };
}

export type AircraftEvidence = ReturnType<typeof fly>;

export function observeAircraft() {
  const types = Object.values(AIRCRAFT);
  const model = (type: AircraftType) => modelFit(type)?.id ?? OWN_MODEL[type.id];
  const models = loadModelsFromDisk([...types.map(model), GSE_MODELS.pushback.id!, GSE_MODELS.towbarless.id!]);
  const tugs = new GseLayer(new Set(), models);
  const layer = new AircraftLayer(models);
  const field = loadLayoutFromDisk().airfield;
  const net = new TaxiNet(field);
  const paved = pavement(field);
  const usable = usableStands(net, [...WEST_PLAN.arrivals, ...SOUTHEAST_PLAN.arrivals],
    [...WEST_PLAN.departures, ...WEST_PLAN.longDepartures, ...SOUTHEAST_PLAN.departures]);
  const stands = field.stands.filter(s => usable.span.has(s.id)).map(s => ({ ...s, span: usable.span.get(s.id)! }));
  const rng = new Rng(3);
  const schedule = buildSchedule(rng.fork('schedule'), stands,
    { visits: CONFIG.visitsPerDay, conflicts: usable.conflicts, parkingSpan: usable.parkingSpan });
  const data: AircraftEvidence[] = [], missing: string[] = [];
  for (const type of types) {
    const visit = schedule.filter(r => r.type === type.id && r.arr > 12 * 3600)
      .sort((a,b) => (a.dep - a.arr) - (b.dep - b.arr))[0];
    if (!visit || !models.has(model(type))) {
      missing.push(type.id + (visit ? ' missing fitted model' : ' missing rotation'));
      continue;
    }
    const scene = new Airside(net, usable, [visit], rng.fork('airside'), visit.arr - 600);
    data.push(fly(scene, layer, tugs, type, paved));
  }
  return { data, missing };
}
