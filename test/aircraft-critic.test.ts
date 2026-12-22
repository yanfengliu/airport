import { CylinderGeometry, Group, InstancedMesh, Matrix4, Mesh, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { AircraftLayer } from '../src/render/dynamic/aircraft-layer.ts';
import { airframe, modelFit } from '../src/shared/airframe.ts';
import { Aircraft } from '../src/sim/airside/aircraft.ts';
import type { Visit } from '../src/sim/airside/flights.ts';
import { AIRCRAFT, AIRLINES } from '../src/sim/fleet.ts';
import { critiqueAircraft } from '../tools/visual/aircraft-critic.ts';
import { measureGlazing } from '../tools/visual/aircraft-glazing.ts';
import { boundaryGap, lateralSpeed, observeAircraft, replayGap } from '../tools/visual/aircraft-flight.ts';
import { clearance, fans, gearClearance, panelMotion, readSurface, silhouette, wheelRoll, wingSections, type Surface } from '../tools/visual/aircraft-mesh.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { once } from './helpers/once.ts';

const type = AIRCRAFT.A320;
const flights = once(observeAircraft);
const parked = once(() => {
  const layer = new AircraftLayer(loadModelsFromDisk([modelFit(type)!.id]));
  const a = new Aircraft(1, {} as Visit, type, AIRLINES[0]);
  a.phase = 'parked';
  a.x = a.px = 1090;
  a.y = a.py = -123;
  a.heading = a.pheading = -1.1;
  layer.update([a], 1);
  const m = new Matrix4();
  (layer.group.getObjectByName('aircraft-A320') as InstancedMesh).getMatrixAt(0, m);
  return readSurface(layer.group, m);
});
const edit = (fn: (v: Vector3) => void): Surface => {
  const { points, triangles } = parked();
  return { points: points.map(p => { const q = p.clone(); fn(q); return q; }), triangles };
};

describe('fitted aircraft in motion', () => {
  it('observes a real touchdown, turnaround, rotation and sustained climb for each designator', () => {
    const evidence = flights();
    expect(evidence.missing).toEqual([]);
    expect(evidence.data.map(d => d.id).sort()).toEqual(Object.keys(AIRCRAFT).sort());
    for (const d of evidence.data) {
      expect(d.touches, d.id).toBeGreaterThan(25);
      expect(d.high, d.id).toBeGreaterThanOrEqual(700);
      expect(d.engines?.intakes, d.id).toBe(AIRCRAFT[d.id].engines);
    }
    const physical = ['Flight coverage', 'Wing silhouette', 'Runway contact', 'Touchdown', 'Flare', 'Rotation', 'Intakes',
      'Tyre count', 'Wheel stations', 'Tyre shape', 'All tyres down', 'Gear retraction', 'Rolling hubs', 'Fan motion',
      'Flaps', 'Spoilers', 'Flight continuity', 'Time coherence', 'Flight deck glazing', 'Cabin glazing'];
    const report = critiqueAircraft(evidence);
    expect(report.findings.filter(f => physical.includes(f.check) && f.severity !== 'pass')).toEqual([]);
  });

  it('catches hidden cockpit glass and a missing window belt on just one side', () => {
    const layer = new AircraftLayer(loadModelsFromDisk([modelFit(type)!.id]));
    const geometry = (layer.group.getObjectByName('aircraft-A320') as InstancedMesh).geometry;
    const clean = measureGlazing(geometry,type);
    expect(clean.reach).toBe(1);
    expect(clean.cockpit).toBeGreaterThan(.35);
    const broken = geometry.clone();
    const p = broken.getAttribute('position'), colour = broken.getAttribute('color');
    for (let j=0; j<p.count; j++) if (p.getZ(j)>0) {
      if (p.getX(j)>.39*type.length) p.setZ(j,0);
      else colour.setXYZ(j,.8,.8,.8);
    }
    const damaged = measureGlazing(broken,type);
    expect(damaged.panels).toEqual([clean.panels[0],0]);
    expect(damaged.cockpit).toBe(0);
    const bad = structuredClone(flights());
    bad.data.find(d=>d.id===type.id)!.glazing=damaged;
    expect(critiqueAircraft(bad).findings.filter(f=>f.location.startsWith(type.id+' ') && f.severity==='fail').map(f=>f.check))
      .toEqual(expect.arrayContaining(['Flight deck glazing','Cabin glazing']));
  });

  it('rejects a missing type, ground contact faults, violent transitions and frozen parts independently', () => {
    const fixture = structuredClone(flights());
    const d = fixture.data.find(d => d.id === type.id)!;
    const statuses = () => new Map(critiqueAircraft(fixture).findings
      .filter(f => f.location.startsWith(type.id + ' ')).map(f => [f.check, f.severity]));
    Object.assign(d, {
      low: .65, stowed: .88, transitions: 7, flaps: .3, spoilers: .35,
      engines: { intakes: 2, rotating: 2 }, wheels: { mains: 4, hubs: 4, rolling: 4 },
    });
    d.slide.value = .04;
    d.taxiRate.value = 5;
    expect([...statuses()].filter(([, status]) => status !== 'pass')).toEqual([]);

    d.contact.value = .11;
    d.profile!.gear.wheelGap = .04;
    d.profile!.gear.left = 0;
    d.profile!.gear.wheelbase *= .7;
    d.noseDown = .5;
    d.finalSink = 3;
    d.liftNose = .1;
    d.transitions = 0;
    expect(statuses().get('Gear retraction')).toBe('warn'); // binary hiding
    d.stowed = .12;
    d.engines!.rotating = 0;
    d.wheels!.rolling = 0;
    d.flaps = d.spoilers = 0;
    d.taxiRate.value = 44;
    d.slide.value = 5;
    d.pitchRate.value = 7;
    d.repeat = .01;
    const bad = statuses();
    for (const check of ['Runway contact','All tyres down','Tyre count','Touchdown','Flare','Rotation','Gear retraction',
      'Axle sideslip','Flight continuity','Time coherence']) expect(bad.get(check), check).toBe('fail');
    for (const check of ['Wheel stations','Fan motion','Rolling hubs','Flaps','Spoilers','Taxi rotation']) expect(bad.get(check), check).toBe('warn');
    fixture.data.pop();
    expect(critiqueAircraft(fixture).findings.find(f => f.check === 'Fitted fleet')!.severity).toBe('fail');
  });

  it('detects a clipped wingtip, a shortened fin, floating bogie and incomplete retraction on actual facets', () => {
    const original = parked();
    const profile = silhouette(original, type);
    expect(profile.gear).toMatchObject({ nose: 2, left: 2, right: 2 });
    const damaged = edit(p => {
      if (p.z > type.span * .3) p.z *= .8;
      if (p.x < -.2 * type.length && p.y > .7 * type.height) p.y *= .8;
      if (p.y < .4 && p.z < -1) p.y += .09;
    });
    const b = silhouette(damaged, type);
    expect(b.symmetry).toBeGreaterThan(1);
    expect(profile.height - b.height).toBeGreaterThan(1);
    expect(clearance(damaged, new Matrix4(), type).left).toBeGreaterThan(.08);
    expect(replayGap(original, damaged)).toBeGreaterThan(1);
    const raised = edit(p => { if (Math.abs(p.z) < profile.gear.width/2 + .2) p.y = Math.max(p.y, profile.belly * .8); });
    expect(gearClearance(raised, profile).gear).toBeGreaterThan(.55 * profile.belly);
    expect(gearClearance(original, profile).gear).toBeLessThan(.01);
  });

  it('recognises moving intake blades, a single stuck engine and relative panel motion on both wings', () => {
    const e = airframe(type).sides[0].engines[0];
    const turned = (one: boolean) => edit(p => {
      if (one && p.z < 0 || p.x < e.front - e.radius) return;
      const y = p.y - e.z, z = p.z - Math.sign(p.z) * e.y;
      if (Math.hypot(y,z) >= .8 * e.radius) return;
      const angle = .65;
      p.y += y * (Math.cos(angle)-1) - z * Math.sin(angle);
      p.z += z * (Math.cos(angle)-1) + y * Math.sin(angle);
    });
    expect(fans([parked(), parked()], type)).toEqual({ intakes: 2, rotating: 0 });
    expect(fans([parked(), turned(true)], type).rotating).toBe(1);
    expect(fans([parked(), turned(false)], type).rotating).toBe(2);
    const blocked = (s: Surface) => {
      const r = e.radius, i = s.points.length;
      const lid = [[-2,-2],[2,-2],[0,2]].map(([y,z]) => new Vector3(e.front+r*.1,e.z+y*r,e.y+z*r));
      return { points: [...s.points,...lid], triangles: [...s.triangles,i,i+1,i+2] };
    };
    expect(fans([blocked(parked()),blocked(turned(false))],type).rotating).toBe(1);
    const clean = wingSections(parked(), type);
    const lift = (dy: number, one = false) => wingSections(edit(p => {
      if ((!one || p.z > 0) && p.x < -1 && Math.abs(p.z) > 5) p.y += dy;
    }), type);
    expect(panelMotion(clean, lift(-.6), 'flaps')).toBeGreaterThan(.08);
    expect(panelMotion(clean, lift(.9), 'spoilers')).toBeGreaterThan(.06);
    expect(panelMotion(clean, lift(-.6, true), 'flaps')).toBeCloseTo(0);
    const translated = wingSections(edit(p => { p.y += 1; }), type);
    expect(panelMotion(clean, translated, 'spoilers')).toBeCloseTo(0);
  });

  it('tracks separate hubs through reversible wheel rotation and removes body translation', () => {
    const group = new Group();
    const tyre = new Mesh(new CylinderGeometry(.5, .5, .24, 16, 1, true).rotateX(Math.PI / 2));
    const hub = new Mesh(new CylinderGeometry(.24, .24, .05, 10, 1, true).rotateX(Math.PI / 2));
    tyre.position.set(0,.5,1.5);
    hub.position.set(0,.5,1.62);
    group.add(tyre, hub);
    const a = readSurface(group, new Matrix4());
    const move = (turn: number) => {
      group.position.x = .6;
      hub.rotation.z = turn;
      return wheelRoll(a, readSurface(group, new Matrix4().makeTranslation(.6,0,0)), 36, .6);
    };
    expect(move(-1.2)).toEqual({ mains: 1, hubs: 1, rolling: 1 });
    expect(move(0).rolling).toBe(0);
    expect(move(1.2).rolling).toBe(0);
    hub.visible = false;
    const smooth = readSurface(group, new Matrix4().makeTranslation(.6,0,0));
    expect(wheelRoll(smooth, smooth, 36, .6)).toEqual({ mains: 1, hubs: 0, rolling: 0 });
  });

  it('allows a circular turn about the main axle line and catches sideways skating and a yaw seam', () => {
    const axle = -3, r = 30;
    const path = (angle: number) => new Matrix4().makeRotationY(angle).setPosition(
      r * Math.sin(angle) - axle * Math.cos(angle), 0, r * (Math.cos(angle) - 1) + axle * Math.sin(angle));
    const a = path(0), b = path(.15);
    expect(lateralSpeed(a,b,axle,.5)).toBeCloseTo(0, 8);
    b.elements[14] += 2;
    expect(lateralSpeed(a,b,axle,.5)).toBeGreaterThan(3);
    expect(boundaryGap(a, a.clone(), type)).toBe(0);
    expect(boundaryGap(a, a.clone().multiply(new Matrix4().makeRotationY(.1)), type)).toBeGreaterThan(1);
  });
});
