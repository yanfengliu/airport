import { DirectionalLight, DoubleSide, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, PerspectiveCamera, Raycaster, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { fixedPanels, tyreShadeGap } from '../tools/visual/aircraft-support.ts';
import { AircraftGroundShade } from '../src/render/dynamic/aircraft-ground-shade.ts';
import { lightsOf } from '../src/render/models/aircraft.ts';
import { fittedJet } from '../src/render/models/aircraft-variants.ts';
import { AircraftLayer, prepareFleet } from '../src/render/dynamic/aircraft-layer.ts';
import { aircraftMotion } from '../src/render/dynamic/aircraft-motion.ts';
import type { Stage } from '../src/render/stage.ts';
import { airframe, modelFit, OWN_MODEL } from '../src/shared/airframe.ts';
import { frontSillRadius } from '../src/shared/jet-bridge.ts';
import { openAircraftDoor } from '../src/render/models/aircraft-door.ts';
import { Aircraft } from '../src/sim/airside/aircraft.ts';
import { approachPitch } from '../src/sim/airside/flight.ts';
import { NOT_YET, type Visit } from '../src/sim/airside/flights.ts';
import { CONFIG } from '../src/sim/config.ts';
import { AIRCRAFT, AIRLINES, type AircraftType } from '../src/sim/fleet.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const types = Object.values(AIRCRAFT);
const models = loadModelsFromDisk(types.map(t => modelFit(t)?.id ?? OWN_MODEL[t.id]));
const fleet = prepareFleet(models);
const layer = new AircraftLayer(models, [], fleet);
function aircraft(type: AircraftType, id = 4) {
  const visit = { landedAt: NOT_YET, airborneAt: NOT_YET, onBlockAt: NOT_YET, offBlockAt: NOT_YET } as Visit;
  return new Aircraft(id, visit, type, AIRLINES[0]);
}

const part = (kind: string) => layer.group.getObjectByName('flight-' + kind) as InstancedMesh;
function at(mesh: InstancedMesh, index = 0) {
  const pose = new Matrix4();
  mesh.getMatrixAt(index, pose);
  return pose;
}

it('picks the actual main tyre and its shadow owner and clears both once the gear is tucked away', () => {
  const a = aircraft(AIRCRAFT.A320), b = aircraft(AIRCRAFT.B77W, 9);
  a.x = a.px = 80;
  a.phase = b.phase = 'parked';
  layer.update([a,b], 1);
  const tyre = part('tyre');
  expect(tyre.count).toBe(20);
  for (const key of ['tyre','rim','leg','beam','inlet','flap','spoiler']) {
    const m = part(key);
    expect(m.castShadow && m.receiveShadow && m.visible).toBe(true);
  }
  const point = new Vector3().setFromMatrixPosition(at(tyre,tyre.count-1));
  const shot = new Raycaster(point.clone().add(new Vector3(0,.44,12)), new Vector3(0,0,-1));
  expect(shot.intersectObject(tyre,false)[0].instanceId).toBe(tyre.count-1);
  expect(layer.pick(shot)?.id).toBe(b.id);
  b.visit.airborneAt = 1;
  b.phase = 'climb';
  b.alt = b.palt = 800;
  layer.update([b], 1, null, 30);
  expect(layer.pick(shot)).toBeNull();
  for (const key of ['tyre','rim','leg','beam','cover','wheelFar']) {
    expect(part(key).count).toBe(0);
    expect(part(key).visible).toBe(false);
  }
});

it('keeps the rendered aircraft, shadows and wheel count through near, distant and off-axis cuts', () => {
  const a = aircraft(AIRCRAFT.A388);
  a.phase = 'parked';
  const camera = new PerspectiveCamera(42,16/9,.1,12000);
  const sun = new DirectionalLight();
  sun.position.set(-20,50,30);
  const stage = { camera, sun, renderer: { domElement: { height: 1440 } } } as Stage;
  const draw = (x: number, distance: number) => {
    camera.position.set(x,8,distance);
    camera.lookAt(x,8,0);
    layer.update([a],1,null,60,undefined,undefined,true,stage);
    return ['tyre','wheelFar','fan','inletFar'].map(k => part(k).count);
  };
  expect(draw(0,120)).toEqual([22,0,4,0]);
  expect(draw(0,4000)).toEqual([0,22,0,4]);
  // Out of the camera, but a low sun may still project a visible shadow.
  expect(draw(500,120)).toEqual([22,0,4,0]);
  sun.position.x = sun.target.position.x = 500;
  expect(draw(500,120)).toEqual([0,0,0,0]);
  expect(draw(0,120)).toEqual([22,0,4,0]);
});

it('removes the blue well plates on the original 737 and A220 as well as the unpainted plates', () => {
  for (const type of [AIRCRAFT.B738, AIRCRAFT.BCS3, AIRCRAFT.A320]) {
    const fit = modelFit(type)!;
    const before = fittedJet(models.get(fit.id)!, type, fit, lightsOf(type));
    const after = layer.group.getObjectByName('aircraft-' + type.id) as InstancedMesh;
    expect(fixedPanels(before, type), type.id).toBeGreaterThan(0);
    expect(fixedPanels(after.geometry, type), type.id).toBe(0);
    const mesh = new Mesh(after.geometry, new MeshBasicMaterial());
    for (const z of [-.014, -.004, .004, .014]) {
      const ray = new Raycaster(new Vector3(.332 * type.length, 0, z * type.span), new Vector3(0, 1, 0));
      const hit = ray.intersectObject(mesh, false)[0];
      expect(hit.distance / type.height, type.id).toBeGreaterThan(.137);
      expect(hit.distance / type.height, type.id).toBeLessThan(.151);
    }
    mesh.material.dispose();
  }
});

it('keeps the wheel patches under the steering axle without intercepting the ray or marking a distant runway', () => {
  const a = aircraft(AIRCRAFT.B77W);
  a.phase = 'taxiIn';
  a.x = a.px = 2350;
  a.y = a.py = -1530;
  a.heading = a.pheading = -.75;
  a.curvature = a.pcurvature = .011;
  layer.update([a], .37, null, 0);
  const shade = layer.group.getObjectByName('aircraft-contact') as AircraftGroundShade;
  expect(tyreShadeGap(layer.group)).toBeLessThan(.001);
  const i = shade.count - 1, last = at(shade, i);
  const ray = new Raycaster(new Vector3().setFromMatrixPosition(last).setY(3), new Vector3(0, -1, 0));
  expect(shade.castShadow || shade.receiveShadow || shade.material.depthWrite).toBe(false);
  expect(ray.intersectObject(shade, false)).toEqual([]);
  const shifted = last.clone();
  shifted.elements[12] += .2;
  shade.setMatrixAt(i, shifted);
  expect(tyreShadeGap(layer.group)).toBeGreaterThan(.15);
  layer.update([a], .37, null, 0);
  expect(at(shade, i)).toEqual(last);
  a.phase = 'approach';
  a.alt = a.palt = 25;
  layer.update([a], .37, null, 0);
  expect(part('tyre').count).toBe(14);
  expect(shade.count).toBe(0);
});

it('softens a contact patch with wheel lift, then clears it completely', () => {
  const shade = new AircraftGroundShade('sample', 1);
  const weights = shade.geometry.getAttribute('density');
  let lastWeight = Infinity, lastRadius = 0;
  for (const lift of [0, .04, .13, .36, .64]) {
    shade.begin();
    shade.wheel(new Matrix4().makeTranslation(0, .502 + lift, 0), .5, .28);
    shade.end();
    expect(shade.count).toBe(1);
    const radius = at(shade).elements[0];
    const weight = weights.getX(0) + weights.getY(0);
    expect(radius).toBeGreaterThan(lastRadius);
    expect(weight).toBeLessThan(lastWeight);
    expect(weight).toBeLessThan(.8);
    lastRadius = radius;
    lastWeight = weight;
  }
  shade.begin();
  shade.wheel(new Matrix4().makeTranslation(0, 1.3, 0), .5, .28);
  shade.end();
  expect(shade.visible).toBe(false);
});

it('spools down, stays parked and starts in sequence on the simulation clock, including a seek back', () => {
  const a = aircraft(AIRCRAFT.A320);
  a.phase = 'parked';
  a.visit.onBlockAt = 100;
  const pair = (time: number) => {
    layer.update([a],1,null,time);
    return [at(part('fan')),at(part('fan'),1)];
  };
  expect(pair(100)).not.toEqual(pair(100.17));
  const resting = pair(180);
  expect(pair(203)).toEqual(resting);
  a.phase = 'pushback';
  a.visit.offBlockAt = 204;
  const start = pair(211);
  expect(start[0]).not.toEqual(resting[0]);
  expect(start[1]).toEqual(resting[1]);
  expect(pair(214)[1]).not.toEqual(resting[1]);
  expect(pair(211)).toEqual(start);
});

it('tracks gear and speed brakes through approach, touchdown and go-around', () => {
  const a = aircraft(AIRCRAFT.B789);
  const motion = () => aircraftMotion(a, 1, 10, 0);
  a.phase = 'approach';
  a.alt = 600;
  expect(motion().gear).toBe(1);
  a.alt = 523;
  expect(motion().gear).toBeCloseTo(.5,1);
  a.alt = 60;
  expect(motion()).toMatchObject({ gear: 0, flap: 1, spoilers: 0 });
  a.phase = 'goAround';
  a.climb = -2;
  expect(motion()).toMatchObject({ gear: 0, flap: 1, spoilers: 0 });
  a.climb = 8;
  a.alt = 120;
  expect(motion().gear).toBeCloseTo(.6,1);
  a.alt = 500;
  expect(motion()).toMatchObject({ gear: 1, flap: 0, spoilers: 0 });
  a.phase = 'landing';
  a.alt = 0;
  a.visit.landedAt = 10;
  expect(motion().spoilers).toBe(0);
  a.visit.landedAt = 9.54;
  expect(motion().spoilers).toBeCloseTo(.5,6);
  a.visit.landedAt = 9;
  expect(motion().spoilers).toBe(1);
});

it('settles a 777 truck rear axle first and only spins the nose hub after contact', () => {
  const a = aircraft(AIRCRAFT.B77W);
  a.phase = 'landing';
  a.visit.landedAt = 100;
  a.speed = 71;
  const settle = (seconds: number) => {
    a.along = CONFIG.approach.touchdownBeyondThreshold + 90 + a.speed*seconds;
    a.pitch = Math.max(0,approachPitch(0)-CONFIG.flight.derotation*seconds);
    layer.update([a],1,null,100+seconds);
    const axles = [2,4,6].map(i => {
      const m = at(part('tyre'),i), p = part('tyre').geometry.getAttribute('position');
      const v = new Vector3();
      let low = Infinity;
      for (let j=0; j<p.count; j++) low = Math.min(low,v.fromBufferAttribute(p,j).applyMatrix4(m).y);
      return low;
    });
    const nose = at(part('rim'),1);
    // Relative hub orientation excludes the nose-down motion of the body.
    const body = at(layer.group.getObjectByName('aircraft-B77W') as InstancedMesh);
    nose.premultiply(body.invert());
    return { axles, spin: Math.atan2(nose.elements[1],nose.elements[0]) };
  };
  const first = settle(0), half = settle(.25), level = settle(.5);
  expect(first.axles[2]).toBeGreaterThan(.2);
  expect(half.axles[2]).toBeGreaterThan(.05);
  expect(half.axles[2]).toBeLessThan(first.axles[2]);
  for (const y of [first.axles[0],half.axles[0],...level.axles]) expect(y).toBeCloseTo(.002,4);
  expect(settle(2.8).spin).toBeCloseTo(0,5);
  expect(settle(3).spin).toBeCloseTo(0,5);
  expect(Math.abs(settle(3.1).spin)).toBeGreaterThan(.01);
  expect(settle(3.21999).spin).toBeCloseTo(settle(3.22001).spin,2);
});

it('loads all twenty A380 main tyres while the nose remains high', () => {
  const a = aircraft(AIRCRAFT.A388);
  a.phase = 'landing';
  a.visit.landedAt = 100;
  a.pitch = approachPitch(0)-CONFIG.flight.derotation*CONFIG.dt;
  layer.update([a],1,null,100+CONFIG.dt);
  const tyre = part('tyre'), p = tyre.geometry.getAttribute('position'), v = new Vector3();
  expect(tyre.count).toBe(22);
  for (let i=0; i<tyre.count; i++) {
    const m = at(tyre,i);
    let low = Infinity;
    for (let j=0; j<p.count; j++) low = Math.min(low,v.fromBufferAttribute(p,j).applyMatrix4(m).y);
    if (i<2) expect(low).toBeGreaterThan(1);
    else expect(low).toBeCloseTo(.002,4);
  }
});

it('packs only referenced shell vertices with finite unit normals on every aircraft',()=>{
  const v=new Vector3();
  for (const type of types) {
    const body=layer.group.getObjectByName('aircraft-'+type.id) as InstancedMesh;
    const {position,normal}=body.geometry.attributes;
    expect(new Set(body.geometry.index!.array).size,type.id).toBe(position.count);
    expect(normal.count).toBe(position.count);
    let error=0;
    for(let i=0;i<normal.count;i++) error=Math.max(error,Math.abs(v.fromBufferAttribute(normal,i).length()-1));
    expect(error,type.id).toBeLessThan(1e-5);
  }
});

it('meets the unchanged boarding plate on the fitted A380, then clears both door apertures',()=>{
  const type=AIRCRAFT.A388;
  const body=layer.group.getObjectByName('aircraft-A388') as InstancedMesh;
  const material=new MeshBasicMaterial({side:DoubleSide});
  const {x,sill}=airframe(type).doors.front;
  expect(x).toBeCloseTo(27.626,6);
  expect(sill).toBeCloseTo(6.68304,6);
  for (const side of [-1,1] as const) {
    const ray=new Raycaster(new Vector3(x,sill,-side*12),new Vector3(0,0,side));
    const closed=new Mesh(body.geometry,material);
    const hit=ray.intersectObject(closed,false)[0];
    expect(Math.abs(hit.point.z+side*frontSillRadius(type))).toBeLessThan(.002);
    const open=new Mesh(openAircraftDoor(body.geometry,type,side),material);
    ray.far=11;
    for (const width of [-.44,0,.44]) for(const height of [.08,.9,1.8]) {
      ray.ray.origin.set(x+width,sill+height,-side*12);
      // Only the recessed back wall of the vestibule should remain in this sightline.
      const wall=ray.intersectObject(open,false)[0];
      expect(wall.point.z).toBeCloseTo(-side*(frontSillRadius(type)-1.04),5);
    }
    open.geometry.dispose();
  }
  material.dispose();
});

it('keeps the fan inside the inlet through the formerly exposed upper and lower quadrants',()=>{
  for(const type of types) {
    const a=aircraft(type);
    a.phase='parked';
    layer.update([a],1,null,61);
    layer.group.updateMatrixWorld();
    const ray=new Raycaster(new Vector3(),new Vector3(-1,0,0));
    const inlet=part('inlet'),fan=part('fan');
    inlet.computeBoundingSphere();
    fan.computeBoundingSphere();
    const body=layer.group.getObjectByName('aircraft-'+type.id) as InstancedMesh;
    body.computeBoundingSphere();
    for(let i=0;i<fan.count;i++) {
      const transform=at(fan,i);
      const axis=new Vector3().setFromMatrixPosition(transform);
      const radius=new Vector3().setFromMatrixScale(transform).x;
      for (const sign of [-1,1]) for(const offset of [-.1,0,.1]) {
        ray.ray.origin.set(axis.x+2*radius,axis.y+sign*.98*radius,axis.z+offset*radius);
        const hit=ray.intersectObjects([body,fan,inlet],false)[0]?.object;
        expect(hit===fan || hit===inlet,type.id).toBe(true);
      }
    }
  }
});

describe.each(types)('$id articulated gear', type => {
  it('keeps ground travel and fan power continuous at the takeoff-to-climb boundary', () => {
    const a = aircraft(type);
    a.phase = 'takeoff';
    const step = CONFIG.dt * CONFIG.runway.takeoffAccel[type.body];
    while (a.speed+step < type.vRot+CONFIG.climb.liftOffOverRotation) a.speed += step;
    const prior = aircraftMotion(a,1,60,0);
    a.speed += step;
    a.phase = 'climb';
    a.visit.airborneAt = 60 + CONFIG.dt;
    const first = aircraftMotion(a,0,60,0);
    expect(first.power).toBeCloseTo(prior.power,8);
    expect(first.travel).toBeCloseTo(prior.travel,8);
    const lift = aircraftMotion(a,1,a.visit.airborneAt,0);
    expect(lift.travel-first.travel).toBeCloseTo(a.speed*CONFIG.dt,8);
    expect(lift.gear).toBe(0);
    expect(aircraftMotion(a,1,64,0).travel).toBeCloseTo(aircraftMotion(a,1,65,0).travel,8);
  });

  it('has tucked the moving wheels and struts inside the actual shell before omitting them', () => {
    const a = aircraft(type);
    a.phase = 'climb';
    a.visit.airborneAt = 0;
    a.alt = a.palt = 130;
    let lo = 0, hi = 20;
    for (let k = 0; k < 15; k++) {
      const mid = (lo+hi)/2;
      if (aircraftMotion(a,1,mid,0).gear === 1) hi = mid;
      else lo = mid;
    }
    layer.update([a],1,null,lo);
    const body = layer.group.getObjectByName('aircraft-' + type.id) as InstancedMesh;
    // Index the real fuselage and door triangles by their horizontal
    // footprint. This lets us ray-test every gear vertex on all 11 types.
    const cells = new Map<number,Vector3[]>();
    const key = (x:number,z:number) => Math.floor(x)*1024+Math.floor(z);
    for (const mesh of [body,part('door')]) for (let j=0; j<mesh.count; j++) {
      const g = mesh.geometry, p = g.getAttribute('position'), matrix = at(mesh,j);
      const points = Array.from({length:p.count},(_,i)=>new Vector3().fromBufferAttribute(p,i).applyMatrix4(matrix));
      const index = g.index;
      const vertex = (i:number) => points[index?.getX(i) ?? i];
      for (let i=0; i<(index?.count ?? p.count); i+=3) {
        const u=vertex(i),v=vertex(i+1),w=vertex(i+2);
        for (let x=Math.floor(Math.min(u.x,v.x,w.x)); x<=Math.max(u.x,v.x,w.x); x++) {
          for (let z=Math.floor(Math.min(u.z,v.z,w.z)); z<=Math.max(u.z,v.z,w.z); z++) {
            const cell=key(x,z), tris=cells.get(cell) ?? [];
            tris.push(u,v,w);
            cells.set(cell,tris);
          }
        }
      }
    }
    const ray = new Raycaster(new Vector3(),new Vector3(0,1,0)).ray;
    const pt = new Vector3(), hit = new Vector3();
    let protrusion = 0;
    expect(part('tyre').count).toBeGreaterThan(0);
    for (const name of ['tyre','leg','cover','beam','rim']) {
      const m = part(name), p = m.geometry.getAttribute('position');
      for (let i=0; i<m.count; i++) {
        const matrix = at(m,i);
        for (let j=0; j<p.count; j++) {
          pt.fromBufferAttribute(p,j).applyMatrix4(matrix);
          ray.origin.set(pt.x,0,pt.z);
          const tris = cells.get(key(pt.x,pt.z)) ?? [];
          let low=Infinity, high=-Infinity;
          for(let t=0;t<tris.length;t+=3) if(ray.intersectTriangle(tris[t],tris[t+1],tris[t+2],false,hit)) {
            low=Math.min(low,hit.y); high=Math.max(high,hit.y);
          }
          if (!Number.isFinite(low)) throw Error(name + ' outside aircraft shell');
          protrusion = Math.max(protrusion, low-pt.y, pt.y-high);
        }
      }
    }
    expect(protrusion).toBeLessThan(.01);
    layer.update([a],1,null,hi);
    expect(part('tyre').count).toBe(0);
  });
});
