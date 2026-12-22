import { CylinderGeometry, Group, InstancedMesh, Matrix4, Mesh, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { AircraftLayer } from '../src/render/dynamic/aircraft-layer.ts';
import { airframe, modelFit, OWN_MODEL } from '../src/shared/airframe.ts';
import { Aircraft } from '../src/sim/airside/aircraft.ts';
import type { Visit } from '../src/sim/airside/flights.ts';
import { AIRCRAFT, AIRLINES } from '../src/sim/fleet.ts';
import { critiqueAircraft } from '../tools/visual/aircraft-critic.ts';
import { measureGlazing } from '../tools/visual/aircraft-glazing.ts';
import { barrelRipple, measureA380Nose } from '../tools/visual/aircraft-nose.ts';
import { boundaryGap, lateralSpeed, observeAircraft, replayGap, steeringAngle } from '../tools/visual/aircraft-flight.ts';
import { clearance, ductIntrusions, fans, gearClearance, panelMotion, readSurface, silhouette, wheelRoll, wingSections, type Surface } from '../tools/visual/aircraft-mesh.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { once } from './helpers/once.ts';

const type = AIRCRAFT.A320;
const flights = once(observeAircraft);
const fitted = once(()=>new AircraftLayer(loadModelsFromDisk([OWN_MODEL.A388,modelFit(type)!.id,modelFit(AIRCRAFT.B77W)!.id])));
const shell=(id:string)=>(fitted().group.getObjectByName('aircraft-'+id) as InstancedMesh).geometry.clone();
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
      'Flaps', 'Spoilers', 'Flight continuity', 'Time coherence', 'Flight deck glazing', 'Cabin glazing', 'Window reveals',
      'Tyre shadows', 'Tug ground contact', 'Fixed gear panels', 'Nose well doors', 'Taxi rotation', 'Taxi pavement', 'Axle sideslip', 'Nose steering', 'Tow speed', 'Tug coupling', 'Nose tyre scrub', 'Turning wheels between ticks', 'Taxi lateral acceleration',
      'Fan clearance', 'Forebody sections', 'Radome curvature', 'Flight deck panels', 'Barrel straightness'];
    const report = critiqueAircraft(evidence);
    expect(report.findings.filter(f => physical.includes(f.check) && f.severity !== 'pass')).toEqual([]);
  });

  it('flags ground gaps, static plates, doors left open and airborne apron marks', () => {
    const evidence = structuredClone(flights());
    const d = evidence.data.find(r => r.id === 'B77W')!;
    const check = (name: string) => critiqueAircraft(evidence).findings.find(f => f.check === name && f.location.startsWith(d.id));
    expect(check('Nose well doors')?.severity).toBe('pass');
    d.ground = d.transit;
    d.panels = 16;
    d.tugGap = .05;
    d.highShade = 1;
    for (const name of ['Nose well doors', 'Fixed gear panels', 'Tug ground contact', 'Tyre shadows']) {
      expect(check(name)?.severity, name).toBe('fail');
    }
    d.highShade = 0;
    d.shadeGap = .1;
    expect(check('Tyre shadows')?.severity).toBe('fail');
  });

  it('rejects transient skid in either axle between clean end poses, or a missing turn sample', () => {
    const evidence = structuredClone(flights());
    const d = evidence.data[0];
    const turn = () => critiqueAircraft(evidence).findings.find(f => f.check === 'Turning wheels between ticks' && f.location.startsWith(d.id));
    expect(turn()?.severity).toBe('pass');
    d.lateralMain.value = .31;
    expect(turn()?.severity).toBe('fail');
    d.lateralMain.value = .004;
    d.lateralNose.value = .68;
    expect(turn()?.severity).toBe('fail');
    d.lateralNose.value = .008;
    d.subframes = 0;
    expect(turn()?.severity).toBe('fail');
  });

  it('rejects excessive towing even at an angle permitted for powered taxi', () => {
    const evidence = structuredClone(flights());
    const d = evidence.data.find(r => r.id === 'A388')!;
    const steering = () => critiqueAircraft(evidence).findings.find(f => f.check === 'Nose steering' && f.location.startsWith('A388'));
    d.steering.value = 67;
    d.towing.value = 59.5;
    expect(steering()?.severity).toBe('pass');
    d.towing.value = 61;
    expect(steering()?.severity).toBe('fail');
    d.towing.value = 59.5;
    d.steering.value = 71;
    expect(steering()?.severity).toBe('fail');
  });

  it('distinguishes a cone from a rounded A380 nose with identical endpoints',()=>{
    const body=shell('A388'), clean=measureA380Nose(body);
    expect(clean).toMatchObject({sections:12,open:0,panels:6,visible:6});
    expect(clean.error).toBeLessThan(.18);
    const p=body.getAttribute('position'), tip=AIRCRAFT.A388.length/2;
    for(let i=0;i<p.count;i++) {
      const d=tip-p.getX(i);
      if (d>=1.5) continue;
      const u=Math.max(0,d/1.5);
      p.setY(i,5.8+(p.getY(i)-5.8)*Math.sqrt(u));
      p.setZ(i,p.getZ(i)*Math.sqrt(u));
    }
    const damaged=measureA380Nose(body);
    expect(damaged.error).toBeGreaterThan(.18);
    expect(damaged.metrics.every(m=>m.angle<12 && m.ratio<.42)).toBe(true);
    const evidence=structuredClone(flights());
    const aircraft=evidence.data.find(d=>d.id==='A388')!;
    aircraft.nose=damaged;
    const failed=critiqueAircraft(evidence).findings.filter(f=>f.severity==='fail').map(f=>f.check);
    expect(failed).toEqual(expect.arrayContaining(['Radome curvature','Forebody sections']));
  });

  it('finds a split or doubled seam and independently counts each of the six exposed panes',()=>{
    const body=shell('A388'),p=body.getAttribute('position'),col=body.getAttribute('color'),t=body.index!;
    const all=Array.from(t.array);
    const i=all.findIndex((v,i)=>i%3===0 && p.getX(v)>35.2);
    expect(i).toBeGreaterThan(0);
    body.setIndex([...all.slice(0,i),...all.slice(i+3)]);
    expect(measureA380Nose(body).open).toBe(3);
    body.setIndex([...all,...all.slice(i,i+3)]);
    expect(measureA380Nose(body).open).toBe(3);
    body.setIndex(all);
    for(let i=0;i<p.count;i++) if(p.getX(i)>31 && p.getZ(i)>0) col.setXYZ(i,.8,.8,.8);
    expect(measureA380Nose(body)).toMatchObject({open:0,panels:3,visible:3});
  });

  it('finds a local dent in the upper window belt between two true barrel sections',()=>{
    const body=shell('A388'), p=body.getAttribute('position');
    // The straight gasket edge crosses the barrel facet by about 1.1 mm.
    // Hold that join below 2 mm, stricter than the 10 mm panel screen.
    expect(barrelRipple(body)).toBeLessThan(.002);
    for(let i=0;i<p.count;i++) if(Math.abs(p.getX(i)-10)<.45 && p.getY(i)>10.48 && p.getZ(i)>0) {
      p.setZ(i,p.getZ(i)-.09);
    }
    expect(barrelRipple(body)).toBeGreaterThan(.06);
  });

  it('reports the height of the barrel independently of local nose shape',()=>{
    const body=shell('A388');
    const before=measureA380Nose(body);
    body.translate(0,.7,0);
    const after=measureA380Nose(body);
    expect(after.error).toBeCloseTo(before.error,5);
    expect(after.shoulder).toBeCloseTo(before.shoulder,5);
    expect(after.datum-before.datum).toBeCloseTo(.7,5);
    const evidence=structuredClone(flights());
    const d=evidence.data.find(d=>d.id==='A388')!;
    const shoulder=()=>critiqueAircraft(evidence).findings.find(f=>f.check==='Shoulder and barrel');
    d.nose={...after,shoulder:.04,datum:.07};
    expect(shoulder()?.severity).toBe('pass');
    d.nose.datum=.36;
    expect(shoulder()?.severity).toBe('warn');
    d.nose.datum=0;
    d.nose.shoulder=.34;
    expect(shoulder()?.severity).toBe('warn');
  });

  it('catches a lone blank window, a missing upper reveal and a fixed duct at blade-tip radius',()=>{
    const type=AIRCRAFT.B39M, original=shell(type.id), p=original.getAttribute('position');
    const clean=measureGlazing(original,type);
    expect(clean).toMatchObject({panels:[40,40],gaps:0,missing:0});
    const blank=original.clone(), paint=blank.getAttribute('color');
    const inPane=(i:number)=>Math.abs(p.getX(i)-1.77)<.15 && p.getZ(i)>1.8;
    for(let i=0;i<p.count;i++) if(inPane(i)) paint.setXYZ(i,.8,.8,.8);
    expect(measureGlazing(blank,type).gaps).toBe(1);
    const toKeep:number[]=[], t=original.index!;
    for(let i=0;i<t.count;i+=3) {
      const vertices=[t.getX(i),t.getX(i+1),t.getX(i+2)];
      if (!vertices.every(inPane)||!vertices.some(j=>p.getY(j)>4.61)) toKeep.push(...vertices);
    }
    original.setIndex(toKeep);
    expect(measureGlazing(original,type).missing).toBe(1);

    const wide=AIRCRAFT.B77W, inlet=shell(wide.id);
    expect(ductIntrusions(inlet,wide)).toBe(0);
    const e=airframe(wide).sides[0].engines[0];
    const positions=inlet.getAttribute('position');
    const obstruction=[[.64,-.11],[.64,.11],[.8,0]];
    for (const [k,[dy,dz]] of obstruction.entries()) positions.setXYZ(inlet.index!.getX(k),
      e.front-.55*e.radius,e.z+e.radius*dy,e.y+e.radius*dz);
    expect(ductIntrusions(inlet,wide)).toBeGreaterThan(0);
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
    d.steering.value = 76;
    d.scrub.value = 2;
    d.tractor.value = 4;
    d.coupling.value = .9;
    d.sideLoad.value = 3;
    d.contacts--;
    expect(statuses().get('Taxi pavement')).toBe('fail');
    d.contacts++;
    d.shoulders++;
    expect(statuses().get('Taxi pavement')).toBe('warn');
    d.uncovered++;
    d.pitchRate.value = 7;
    d.repeat = .01;
    const bad = statuses();
    for (const check of ['Runway contact','All tyres down','Tyre count','Touchdown','Flare','Rotation','Gear retraction',
      'Axle sideslip','Taxi pavement','Nose steering','Tow speed','Tug coupling','Nose tyre scrub','Taxi lateral acceleration','Flight continuity','Time coherence']) expect(bad.get(check), check).toBe('fail');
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

  it('detects a frozen steering axle even with a perfect main-wheel track', () => {
    const body = new Matrix4().makeRotationY(.3);
    const nose = new Matrix4().makeRotationY(.3 + .6);
    expect(steeringAngle(body, nose)).toBeCloseTo(.6 * 180 / Math.PI);
    expect(steeringAngle(body, body)).toBe(0);
    const next = nose.clone().setPosition(3 * Math.cos(.9), 0, -3 * Math.sin(.9));
    expect(lateralSpeed(nose, next, 0, .5)).toBeCloseTo(0, 9);
    expect(lateralSpeed(body, body.clone().copyPosition(next), 0, .5)).toBeGreaterThan(3);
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
