import * as THREE from 'three';
import { beforeAll, expect, it, vi } from 'vitest';
import { claimPickupSpot } from '../src/shared/claim-belt.ts';
import { buildInteriors } from '../src/render/static/interiors.ts';
import { BaggageRoomScene, ROOM_MODELS } from '../src/render/baggage-room-scene.ts';
import { CHECKED_STYLES, checkedStyle, checkedGeometry } from '../src/render/models/luggage.ts';
import { claimPalm } from '../src/render/models/claim-motion.ts';
import { CASE_GRIP, bendAtHip, slotAtHandle } from '../src/render/dynamic/claim-case.ts';
import { PeopleLayer } from '../src/render/dynamic/people-layer.ts';
import { placement } from '../src/render/models/library.ts';
import { People, ROLE } from '../src/sim/terminal/people.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { Sim } from '../src/sim/sim.ts';
import { standInCanvases } from './helpers/canvas.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { surfaceGap } from './helpers/surface-gap.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const receipts = [1, 2, 3, 6, 16, 17];
const library = loadModelsFromDisk([...CHECKED_STYLES, ...ROOM_MODELS, 'business-flyer', 'ramp-baggage-handler', 'check-in-desk-run-b96c12']);
const airport = new Sim(loadLayoutFromDisk(), {seed:7, startTime:28800, people:true}).terminals!;
let scene: ReturnType<typeof buildInteriors>;
beforeAll(() => {
  standInCanvases();
  try { scene=buildInteriors(airport.map,airport,library); } finally { vi.unstubAllGlobals(); }
  scene.arrivals.visible = scene.departures.visible = true;
});

function submitted(group:THREE.Group, name:string, id:number) {
  const mesh = group.getObjectByName(name+'-'+checkedStyle(id)) as THREE.InstancedMesh;
  expect(mesh.userData.caseIds).toContain(id);
  expect(mesh.userData.modelId).toBe(checkedStyle(id));
  expect(mesh.geometry).toBe(checkedGeometry(library,id));
  const transform = new THREE.Matrix4();
  mesh.getMatrixAt(mesh.userData.caseIds.indexOf(id),transform);
  return {shape:mesh.geometry, transform};
}

it('rests every checked model on the drawn scale, incline, and rear conveyor at check-in', () => {
  const place = airport.plan.places.find(p=>p.kind==='checkin' && airport.queues.get(p.id)?.servers.length)!;
  const server = airport.queues.get(place.id)!.servers[0];
  const nearest = airport.fittings.items.filter(f=>f.kind==='desk').reduce((a,b)=>
    Math.hypot(a.x-server.x,a.y-server.y)<Math.hypot(b.x-server.x,b.y-server.y)?a:b);
  // Sample the submitted millwork, including its calibrated guards and
  // slats. The source model has a taller and narrower incline.
  const mesh = scene.departures.children.find(o=>o.name.startsWith('interior-up-check-in-desk-run-b96c12-')) as THREE.InstancedMesh;
  expect(mesh.geometry).not.toBe(library.get('check-in-desk-run-b96c12')!.geometry);
  const desk = new THREE.Mesh(mesh.geometry,new THREE.MeshBasicMaterial());
  const inverse = placement(new THREE.Matrix4(),nearest.x,nearest.y,airport.plan.heightAt(place.floor,nearest.x,nearest.y),nearest.heading-Math.PI/2).invert();
  const reported = receipts.map(id=>({id, at:100, place:place.id, server:0}));
  const world = Object.assign(Object.create(airport) as typeof airport, {recentCheckinCases:()=>reported});
  for (const age of [0,.425,2,3.187,3.625,4.075,4.261,4.535,5.2,5.91]) {
    scene.update(world,100+age,50);
    for (const id of receipts) {
      const {shape, transform} = submitted(scene.departures,'interior-checkin-bags',id);
      const floorGap = surfaceGap(shape,transform.premultiply(inverse),desk);
      expect(Math.abs(floorGap),checkedStyle(id)).toBeLessThan(.003);
    }
  }
}, 30_000);

it('keeps each receipt’s geometry through reclaim, hand contact, and walking at both camera distances', () => {
  const index = airport.fittings.carouselsOf.get(airport.plan.claim.get('D')!.domestic.id)![0];
  const belt = airport.fittings.carousels[index], phase = .28;
  const [x,y,face] = claimPickupSpot(belt,phase), level = airport.plan.heightAt(FLOOR.arrivals, x, y);
  const people = new People(4,airport.plan.grids,()=>level);
  const owner = people.add(ROLE.passenger,FLOOR.arrivals,x,y,1.4,0,0);
  people.facing[owner]=face;
  const layer = new PeopleLayer(8,library);
  layer.fittings=airport.fittings;
  expect(new Set(receipts.map(checkedStyle))).toEqual(new Set(CHECKED_STYLES));
  for (const id of receipts) {
    const item = {id, member:0, side:0, carousel:index, contactPhase:phase, reachAt:8, contactAt:9, liftedAt:10};
    layer.claims={passengerCases:()=>[item]};
    // Until the hand meets it the case is in the slot that brings its handle to the owner.
    const world = Object.assign(Object.create(airport) as typeof airport,{carouselCases:(c:number,t:number)=>
      c===index && t<9 ? [{id, phase:slotAtHandle(belt,phase,id), party:owner, fedAt:0}] : []});
    for (const camera of [50,650]) {
      scene.update(world,8.999,camera);
      const resting = submitted(scene.arrivals,'interior-claim-bags',id);
      for (const time of [9,9.5,11]) {
        scene.update(world,time,camera);
        layer.update(people,1,camera,x,y,time);
        const held = submitted(layer.group,'passenger-checked-cases',id);
        expect(held.shape).toBe(resting.shape);
        const beltMesh = scene.arrivals.getObjectByName('interior-claim-bags-'+checkedStyle(id)) as THREE.InstancedMesh;
        expect(beltMesh.count).toBe(0);
        const crowd=layer['crowdOf'](people,owner,0)!;
        expect(crowd.model.info.id).toBe('business-flyer');
        const palm=claimPalm(crowd.model,crowd.look.getX(0),0,new THREE.Vector3()), body=new THREE.Matrix4();
        bendAtHip(palm,crowd.look.getZ(0),crowd.look.getW(0)); bendAtHip(palm,crowd.ankle.getX(0),0);
        crowd.mesh.getMatrixAt(0,body); palm.applyMatrix4(body);
        const grip = CASE_GRIP.clone().applyMatrix4(held.transform);
        expect(grip.distanceTo(palm)).toBeLessThan(.002);
        if (time===9) expect(grip.distanceTo(CASE_GRIP.clone().applyMatrix4(resting.transform))).toBeLessThan(.002);
      }
    }
  }
});

it('replays each tagged silhouette from the cart through the handler’s hand onto the real intake plates', () => {
  const room = new BaggageRoomScene(library);
  expect(room.worker.model.info.id).toBe('ramp-baggage-handler');
  for (const id of receipts) for (const age of [0,2,3.55]) {
    room.update([{id,fedAt:0}],age);
    room.scene.updateMatrixWorld(true);
    const bag = room.bags[0];
    expect(bag.userData).toMatchObject({caseId:id, modelId:checkedStyle(id)});
    expect(bag.geometry).toBe(checkedGeometry(library,id));
    if (age===2) {
      const palm = claimPalm(room.worker.model,room.worker.look.getX(0),0,new THREE.Vector3()), body = new THREE.Matrix4();
      room.worker.mesh.getMatrixAt(0,body);
      bendAtHip(palm,room.worker.ankle.getX(0),0).applyMatrix4(body);
      expect(palm.distanceTo(CASE_GRIP.clone().applyMatrix4(bag.matrixWorld))).toBeLessThan(.001);
    } else {
      const ground = room.scene.getObjectByName(age===0?'room-cart':'room-intake') as THREE.Mesh;
      const gap = surfaceGap(bag.geometry,bag.matrixWorld,ground);
      expect(gap).toBeGreaterThan(-.002);
      expect(gap).toBeLessThan(.012);
    }
  }
}, 30_000);
