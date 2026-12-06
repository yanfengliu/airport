import * as THREE from 'three';
import { beforeAll, expect, it, vi } from 'vitest';
import { claimBeltLength, claimBeltPoint, claimPickupSpot } from '../src/shared/claim-belt.ts';
import { BaggageClaim } from '../src/sim/terminal/baggage-claim.ts';
import { People, ROLE, STEP } from '../src/sim/terminal/people.ts';
import { FLOOR, FLOOR_HEIGHT } from '../src/sim/terminal/plan.ts';
import { Sim } from '../src/sim/sim.ts';
import { PeopleLayer } from '../src/render/dynamic/people-layer.ts';
import { CASE_GRIP, caseColour, slotAtHandle, SPINNER_BODY } from '../src/render/dynamic/claim-case.ts';
import { claimPalm } from '../src/render/models/claim-motion.ts';
import { buildInteriors } from '../src/render/static/interiors.ts';
import { standInCanvases } from './helpers/canvas.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const t=new Sim(loadLayoutFromDisk(),{seed:7,startTime:8*3600,people:true}).terminals!, f=t.fittings;
const models=loadModelsFromDisk(['traveller-92f20c','spinner-suitcase-1a55f1','baggage-reclaim-carousel-7ceef0','check-in-agent-229fce','gate-check-in-agent']);
const level=FLOOR_HEIGHT[FLOOR.arrivals], matrix=new THREE.Matrix4();
let scene:ReturnType<typeof buildInteriors>;
beforeAll(()=>{
  standInCanvases();
  try {scene=buildInteriors(t.map,t,models);} finally {vi.unstubAllGlobals();}
  scene.arrivals.visible=true;
});

it.each([50,650])('shows a case emerging from a public feed, reaching its owner’s palm and leaving the belt exactly once at camera %dm',camera=>{
  const counts={arrived:0,delivered:0,collected:0,lost:0, swept: 0}, ledger=new BaggageClaim(f.carousels,counts);
  const index=f.carouselsOf.get(t.plan.claim.get('D')!.domestic.id)![1], c=f.carousels[index];
  const phase=.28,[x,y,face]=claimPickupSpot(c,phase);
  const p=new People(8,t.plan.grids,()=>level);
  const person=p.add(ROLE.passenger,FLOOR.arrivals,x,y,1.4,0,0), other=p.add(ROLE.passenger,FLOOR.arrivals,x+2,y+2,1.3,0,0);
  p.facing[person]=face;
  const layer=new PeopleLayer(16,models); layer.fittings=f; layer.claims={passengerCases:(id,now)=>ledger.passengerCases(id,now)};
  const world=Object.assign(Object.create(t) as typeof t,{carouselCases:(i:number,n:number)=>ledger.cases(i,n)});
  ledger.register(901,person,1,index,0,false);ledger.register(912,other,1,index,0,false);ledger.register(955,other,1,index,0,true);
  const atEdge=(id:number,carousel:number,fraction:number)=>{
    const [sx,sy]=claimPickupSpot(f.carousels[carousel],fraction);
    return Math.hypot(p.x[id]-sx,p.y[id]-sy)<.05;
  };
  ledger.advance(0,atEdge);const first=ledger.cases(index,0)[0].id;
  // The hand meets the case when its handle, not the middle of its slot, comes to the owner.
  const loop=claimBeltLength(c)*2, contact=slotAtHandle(c,phase,first)*loop;
  const render=(now:number)=>{
    layer.update(p,1,camera,x,y,now);scene.update(world,now,camera);
    return [scene.arrivals.getObjectByName('interior-claim-bags'),layer.group.getObjectByName('passenger-checked-cases')] as THREE.InstancedMesh[];
  };
  const [feed]=render(0), portal=scene.arrivals.getObjectByName('interior-down-claim-feed-hoods') as THREE.Mesh;
  expect(portal.geometry.index!.count).toBeGreaterThan(30*f.carousels.length);
  const [fx,fy,along]=claimBeltPoint(c,0), nx=-Math.sin(along),ny=Math.cos(along);
  // How far in from the belt's run the case's underside reaches, at its nearest and furthest corners.
  const [initial,middle,out]=[0,1.3,2.6].map(now=>{
    render(now);feed.getMatrixAt(feed.userData.caseIds.indexOf(first),matrix);
    const b=SPINNER_BODY, corners=[[b.left,b.bottom],[b.right,b.bottom],[b.right,b.top],[b.left,b.top]].map(([u,v])=>{
      const at=new THREE.Vector3(u,v,b.back).applyMatrix4(matrix);
      return (at.x-fx)*nx+(-at.z-fy)*ny;
    });
    return [Math.min(...corners),Math.max(...corners)];
  });
  // Out of the hood over the island, and then all of it on the plates: in from the rim (0.6 m out) and short of the island (0.6 m in).
  expect(initial[0]).toBeGreaterThan(1.0);expect(middle[1]).toBeLessThan(initial[1]-.4);
  expect(out[0]).toBeGreaterThan(-.62);expect(out[1]).toBeLessThan(.45);
  const roofRay=new THREE.Raycaster(new THREE.Vector3(fx+nx*1.65,level+3,-fy-ny*1.65),new THREE.Vector3(0,-1,0));
  expect(roofRay.intersectObject(portal)[0]?.point.y).toBeGreaterThan(level+1.5);
  ledger.advance(contact-2,atEdge);ledger.pickup(person,index,phase,contact-1);
  let before:THREE.Vector3 | undefined,wasHeld=false;
  const frames=new Set<number>(), coloured=new THREE.Color(), original=new THREE.Color();
  for(let k=-35;k<=80;k++){
    const now=contact+k/60;
    // Commit the next simulation step while the display still interpolates its predecessor.
    if(k===-10) ledger.advance(contact+.05,atEdge);
    const [belt,held]=render(now);
    const slotB=belt.userData.caseIds.indexOf(first),slotH=held.userData.caseIds.indexOf(first);
    expect(Number(slotB>=0)+Number(slotH>=0)).toBe(1);
    expect(slotH>=0).toBe(k>=0);
    for (const mesh of [belt,held]) {
      if (!mesh.count) continue;
      expect(mesh.instanceMatrix.updateRanges).toEqual([{start:0,count:16*mesh.count}]);
      expect(mesh.instanceColor!.updateRanges).toEqual([{start:0,count:3*mesh.count}]);
    }
    expect(belt.userData.caseIds).toHaveLength(k>=0?1:2);
    if(k===-1){belt.getMatrixAt(slotB,matrix);before=new THREE.Vector3().setFromMatrixPosition(matrix);belt.getColorAt(slotB,original);}
    if(slotH<0)continue;
    const crowd=layer['crowdOf'](p,person,0)!;
    // Read the actual submitted look, ankles and instance matrix. The GPU rotates
    // the upper body about the hip and ankle; the feet keep their authored pose.
    const frame=crowd.look.getX(0), hip=crowd.look.getW(0), flex=crowd.look.getZ(0), ankle=crowd.ankle.getX(0);
    frames.add(frame);
    const palm=claimPalm(crowd.model,frame,0,new THREE.Vector3()), right=new THREE.Vector3(1,0,0);
    palm.y-=hip;palm.applyAxisAngle(right,flex);palm.y+=hip;palm.applyAxisAngle(right,ankle);
    crowd.mesh.getMatrixAt(0,matrix);palm.applyMatrix4(matrix);
    expect(matrix.elements[13]).toBeCloseTo(level,3);
    const [bx,by,direction]=claimBeltPoint(c,phase);
    expect((matrix.elements[12]-bx)*Math.sin(direction)+(-matrix.elements[14]-by)*(-Math.cos(direction))).toBeGreaterThan(.9);
    held.getMatrixAt(slotH,matrix);
    const actual=CASE_GRIP.clone().applyMatrix4(matrix);
    expect(actual.distanceTo(palm)).toBeLessThan(.002);
    if(k===0)expect(new THREE.Vector3().setFromMatrixPosition(matrix).distanceTo(before!)).toBeLessThan(.02);
    held.getColorAt(slotH,coloured);expect(coloured.equals(original)).toBe(true);
    wasHeld=true;
  }
  expect(wasHeld).toBe(true);expect(frames.size).toBeGreaterThan(10);
  ledger.pickup(person,index,phase,contact+1.5);
  expect(counts.collected).toBe(1);
  render(contact+2);const held=layer.group.getObjectByName('passenger-checked-cases') as THREE.InstancedMesh;
  held.getMatrixAt(0,matrix);const stopped=matrix.clone();
  // Drawn again with the clock standing, as when paused, the case held stays where it was.
  render(contact+2);held.getMatrixAt(0,matrix);expect(matrix.equals(stopped)).toBe(true);
  p.px[person]=x;p.x[person]=x+2;
  render(contact+4);held.getMatrixAt(0,matrix);
  expect(new THREE.Vector3().setFromMatrixPosition(matrix).distanceTo(new THREE.Vector3().setFromMatrixPosition(stopped))).toBeGreaterThan(1.5);
});

it('keeps multiple owners and both hands identifiable, including an interrupted and repeated rendering frame',()=>{
  const index=f.carouselsOf.get(t.plan.claim.get('D')!.domestic.id)![0],c=f.carousels[index];
  const p=new People(12,t.plan.grids,()=>level), phase=.35, [x,y,face]=claimPickupSpot(c,phase);
  const a=p.add(ROLE.passenger,FLOOR.arrivals,x,y,1.4,0,0,2),b=p.add(ROLE.passenger,FLOOR.arrivals,x+3,y+2,1.4,0,0);
  const mk=(id:number,member:number,contactAt:number,side=0)=>({id,member,side,carousel:index,contactPhase:phase,reachAt:contactAt-.55,contactAt,liftedAt:contactAt+.70});
  const family=[mk(47,0,8),mk(52,1,9),mk(66,0,20,1)], other=[mk(81,0,6)];
  const layer=new PeopleLayer(16,models);layer.fittings=f;
  const assignments=new Map([[a,family],[b,other]]);
  layer.claims={passengerCases:(id,now)=>(assignments.get(id)??[]).filter(c=>c.reachAt<=now)};
  p.facing[a]=face;p.facing[b]=face;p.luggage[a]=3;p.luggage[b]=1;
  for (const camera of [50,650,50]) {
    layer.update(p,1,camera,x,y,20.35);
    const cases=layer.group.getObjectByName('passenger-checked-cases') as THREE.InstancedMesh;
    const generic=layer.group.getObjectByName('luggage') as THREE.InstancedMesh;
    expect(generic.count).toBe(0);expect(cases.userData.caseIds).toEqual([47,66,52,81]);
    const crowd=layer['crowdOf'](p,a,0)!;expect(crowd.count).toBe(3);
    for(const [i,owner,hand] of [[0,0,0],[1,0,1],[2,1,0],[3,2,0]]) {
      const palm=claimPalm(crowd.model,crowd.look.getX(owner),hand,new THREE.Vector3());
      const axis=new THREE.Vector3(1,0,0), hip=crowd.look.getW(owner);
      palm.y-=hip;palm.applyAxisAngle(axis,crowd.look.getZ(owner));palm.y+=hip;
      palm.applyAxisAngle(axis,crowd.ankle.getX(owner));
      crowd.mesh.getMatrixAt(owner,matrix);palm.applyMatrix4(matrix);
      cases.getMatrixAt(i,matrix);expect(CASE_GRIP.clone().applyMatrix4(matrix).distanceTo(palm)).toBeLessThan(.002);
    }
  }
});

it.each([50,650])('draws a baggage service runner, an agent, lifting a case nobody came for off the belt into their hand as an owner does, at camera %dm',camera=>{
  // The office's staff are agents; they lift a bag off the belt with the same reach and grip as a traveller.
  const index=f.carouselsOf.get(t.plan.claim.get('D')!.domestic.id)![0],c=f.carousels[index];
  const p=new People(4,t.plan.grids,()=>level), phase=.35, [x,y,face]=claimPickupSpot(c,phase);
  const runner=p.add(ROLE.agent,FLOOR.arrivals,x,y,1.3,0,0);
  p.facing[runner]=face;
  const hand={id:7001,member:0,side:0,carousel:index,contactPhase:phase,reachAt:7.45,contactAt:8,liftedAt:8.7};
  const layer=new PeopleLayer(8,models);layer.fittings=f;
  layer.claims={passengerCases:(id,now)=>id===runner && hand.reachAt<=now ? [hand] : []};
  for (const now of [7, 20]) {
    layer.update(p,1,camera,x,y,now);
    const cases=layer.group.getObjectByName('passenger-checked-cases') as THREE.InstancedMesh;
    if (now<hand.reachAt) { expect(cases.userData.caseIds).toEqual([]); continue; }
    expect(cases.userData.caseIds).toEqual([7001]);
    const crowd=layer['crowdOf'](p,runner,0)!;
    expect(['check-in-agent-229fce','gate-check-in-agent']).toContain(crowd.model.info.id);
    const palm=claimPalm(crowd.model,crowd.look.getX(0),0,new THREE.Vector3());
    const axis=new THREE.Vector3(1,0,0), hip=crowd.look.getW(0);
    palm.y-=hip;palm.applyAxisAngle(axis,crowd.look.getZ(0));palm.y+=hip;
    palm.applyAxisAngle(axis,crowd.ankle.getX(0));
    crowd.mesh.getMatrixAt(0,matrix);palm.applyMatrix4(matrix);
    cases.getMatrixAt(0,matrix);expect(CASE_GRIP.clone().applyMatrix4(matrix).distanceTo(palm)).toBeLessThan(.002);
  }
});

it('shows each tagged case on the check-in belt only after its own release and keeps its ramp colour', () => {
  const desk = t.plan.places.find(p => p.kind === 'checkin' && t.queues.get(p.id)?.servers.length)!;
  const records = [17, 29].map((id, index) => ({ id, at:102+1.2*index, place:desk.id, server:0 }));
  const world = Object.assign(Object.create(t) as typeof t, {recentCheckinCases:() => records});
  const bags = scene.departures.getObjectByName('interior-checkin-bags') as THREE.InstancedMesh;
  scene.departures.visible = true;
  for (const [time, expected] of [[101, []], [102, [17]], [104, [17,29]], [108.5, [29]], [112, []]] as const) {
    scene.update(world, time, 50);
    expect(bags.userData.caseIds).toEqual(expected);
    expect(bags.count).toBe(expected.length);
    expected.forEach((id,i) => {
      const actual = new THREE.Color();
      bags.getColorAt(i, actual);
      expect(actual.getHex()).toBe(caseColour(id,new THREE.Color()).getHex());
    });
  }
});

it.each([50,650])('keeps a collected case in its owner’s hand through the L1–landside change at camera %dm', camera=>{
  const index=f.carouselsOf.get(t.plan.claim.get('D')!.domestic.id)![0];
  const c=f.carousels[index], phase=.28, [sx,sy]=claimPickupSpot(c,phase);
  const ground=t.plan.grids[FLOOR.arrivals], upper=t.plan.grids[FLOOR.landside];
  const common=Array.from(upper.cx.keys()).filter(i=>ground.cellAt(upper.cx[i],upper.cy[i])>=0)
    .reduce((best,i)=>Math.hypot(upper.cx[i]-sx,upper.cy[i]-sy)<Math.hypot(upper.cx[best]-sx,upper.cy[best]-sy)?i:best);
  const x=upper.cx[common], y=upper.cy[common];
  const people=new People(2,t.plan.grids,(floor,cell)=>t.plan.heights[floor][cell]);
  const person=people.add(ROLE.passenger,FLOOR.arrivals,sx,sy,1.4,0,0), party=people.serial[person];
  const ledger=new BaggageClaim(f.carousels,{arrived:0,delivered:0,collected:0,lost:0, swept: 0});
  const atEdge=()=>Math.hypot(people.x[person]-sx,people.y[person]-sy)<.01;
  ledger.register(2084,party,1,index,0,false);
  ledger.advance(0,atEdge);
  const contact=phase*claimBeltLength(c)*2;
  ledger.pickup(party,index,phase,contact-1); ledger.advance(contact+.01,atEdge);
  expect(ledger.pickup(party,index,phase,contact+2).done).toBe(true);
  people.luggage[person]=1;
  const garage=t.plan.places.find(place=>place.kind==='garage' && place.floor===FLOOR.landside)!;
  const field=people.addField(garage.floor,t.plan.field(garage),garage.x,garage.y);
  people.setScript(person,[STEP.point,people.addPoint(x,y),STEP.floor,FLOOR.landside,STEP.walk,field]);
  const layer=new PeopleLayer(4,models);
  layer.fittings=f; layer.claims={passengerCases:(id,now)=>ledger.passengerCases(people.serial[id],now)};
  const bags=layer.group.getObjectByName('passenger-checked-cases') as THREE.InstancedMesh;
  const generic=layer.group.getObjectByName('luggage') as THREE.InstancedMesh;
  const crowd=layer['crowdOf'](people,person,0)!;
  let changed=false, walked=0;
  for(let tick=0;tick<120 && walked<1.5;tick++){
    const now=contact+3+tick*.5;
    people.step(now,.5,0,1);
    for(const alpha of [0,.5,1]){
      layer.update(people,alpha,camera,people.x[person],people.y[person],now);
      expect(bags.userData.caseIds).toEqual([2084]); expect(generic.count).toBe(0);
      crowd.mesh.getMatrixAt(0,matrix);
      const feet=people.ph[person]+(people.h[person]-people.ph[person])*alpha;
      expect(matrix.elements[13]).toBeCloseTo(feet,4);
      const palm=claimPalm(crowd.model,crowd.look.getX(0),0,new THREE.Vector3()).applyMatrix4(matrix);
      bags.getMatrixAt(0,matrix);
      expect(CASE_GRIP.clone().applyMatrix4(matrix).distanceTo(palm)).toBeLessThan(.002);
    }
    if(people.floor[person]===FLOOR.landside){
      changed=true; walked=Math.hypot(people.x[person]-x,people.y[person]-y);
    }
  }
  expect(changed).toBe(true); expect(people.h[person]).toBeCloseTo(t.plan.heightAt(FLOOR.landside,people.x[person],people.y[person]),4);
  expect(walked).toBeGreaterThanOrEqual(1.5);
});
