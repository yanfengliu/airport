import { expect, it } from 'vitest';
import { InstancedMesh, Matrix4 } from 'three';
import type { PassengerCase } from '../src/sim/terminal/baggage-claim.ts';
import { PeopleLayer } from '../src/render/dynamic/people-layer.ts';
import { claimPickupSpot } from '../src/shared/claim-belt.ts';
import { terminal2ClaimNumber } from '../src/shared/claim-track.ts';
import { Sim } from '../src/sim/sim.ts';
import { People, ROLE, STEP } from '../src/sim/terminal/people.ts';
import { FLOOR, FLOOR_HEIGHT } from '../src/sim/terminal/plan.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const terminal = new Sim(loadLayoutFromDisk(), {seed:7, startTime:0, people:true}).terminals!;
const models = loadModelsFromDisk(['traveller-92f20c','neighborhood-child-8cc5ac','spinner-suitcase-1a55f1']);
const floor = FLOOR.arrivals, level = FLOOR_HEIGHT[floor];
const rings = terminal.fittings.carousels.flatMap(c => c.track ? [c.track.outline] : []);
const claim = terminal.fittings.carousels.findIndex(c => c.track && terminal2ClaimNumber(c.track.outline) === 4);
const carousel = terminal.fittings.carousels[claim];
type Point = [number, number];
const distance = (a:Point, b:Point) => Math.hypot(a[0]-b[0], a[1]-b[1]);

function signedDistance(x:number, y:number, ring:number[]):number {
  let closest = Infinity, inside = false;
  for (let i=0,j=ring.length-2; i<ring.length; j=i,i+=2) {
    const dx=ring[i]-ring[j], dy=ring[i+1]-ring[j+1];
    const u=Math.max(0,Math.min(1,((x-ring[j])*dx+(y-ring[j+1])*dy)/(dx*dx+dy*dy)));
    closest=Math.min(closest,Math.hypot(x-ring[j]-u*dx,y-ring[j+1]-u*dy));
    if ((ring[i+1]>y)!==(ring[j+1]>y) && x<ring[j]+(y-ring[j+1])*dx/dy) inside=!inside;
  }
  return inside ? -closest : closest;
}

it.each([[2,55],[4,55],[2,650],[4,650]])('keeps all %i relatives clear and separated on the full D exit–Claim 4 walk at %im', (size, camera) => {
  const grid=terminal.plan.grids[floor], exit=terminal.plan.exit.get('D')!, hall=terminal.plan.claim.get('D')!.domestic;
  const start=grid.nearestCell(exit.x,exit.y,60), p=new People(8,terminal.plan.grids,()=>level);
  p.claimAisles=terminal.plan.claimAisles;
  const id=p.add(ROLE.passenger,floor,grid.cx[start],grid.cy[start],1.3,0,0,size);
  const spots=terminal.fittings.claimSpots[claim], target=claimPickupSpot(carousel,.65);
  let closest=0;
  for (let i=3;i<spots.length;i+=3) if(Math.hypot(spots[i]-target[0],spots[i+1]-target[1]) <
    Math.hypot(spots[closest]-target[0],spots[closest+1]-target[1])) closest=i;
  p.setScript(id,[STEP.walk,p.addField(floor,terminal.plan.field(hall),hall.x,hall.y),
    STEP.point,p.addPoint(spots[closest],spots[closest+1]), STEP.point,p.addPoint(...target), STEP.wait,15]);
  const layer=new PeopleLayer(16,models); layer.fittings=terminal.fittings;
  const cases:PassengerCase[]=[];
  layer.claims={passengerCases:(_id,now)=>cases.filter(item=>now>=item.reachAt)};
  const matrix=new Matrix4(), startAt:Point=[p.x[id],p.y[id]];
  let last:Point[] = [], minClear=Infinity, minApart=Infinity, maxStep=0, waited=0, samples=0, tick=0;
  let nearest=Infinity, nearEnd=Infinity, walkClear=Infinity;
  const present=(alpha:number,now:number)=>{
    const x=p.px[id]+(p.x[id]-p.px[id])*alpha, y=p.py[id]+(p.y[id]-p.py[id])*alpha;
    layer.update(p,alpha,camera,x,y,now);
    const slots=new Map<string,number>(), current:Point[]=[];
    const distanceToBelt=Math.min(...rings.map(r=>signedDistance(x,y,r)));
    for(let m=0;m<size;m++) {
      const active=cases.some(item=>item.member===m && item.reachAt<=now), crowd=layer['crowdOf'](p,id,m)!;
      const mesh=camera<420 || active ? crowd.mesh : layer['bodies'];
      const n=slots.get(mesh.uuid)??0; slots.set(mesh.uuid,n+1);
      if(mesh.count<=n) throw new Error('Missing person '+m+' at '+now);
      mesh.getMatrixAt(n,matrix); const q:Point=[matrix.elements[12],-matrix.elements[14]];
      if(distanceToBelt<3) {
        for(const r of rings) {
          const clearance=signedDistance(...q,r);
          minClear=Math.min(minClear,clearance);
          if (!active) walkClear=Math.min(walkClear,clearance);
        }
        if(last[m]) maxStep=Math.max(maxStep,distance(q,last[m]));
      }
      for(const s of current) minApart=Math.min(minApart,distance(q,s));
      current.push(q); samples++;
    }
    last=current; nearest=Math.min(nearest,distanceToBelt);
    const held=layer.group.getObjectByName('passenger-checked-cases') as InstancedMesh;
    expect(held.userData.caseIds).toEqual(cases.filter(item=>now>=item.contactAt).map(item=>item.id));
  };
  for (;tick<420 && waited<1;tick++) {
    p.step(tick/2,.5,0,1);
    for(let k=1;k<=30;k++) present(k/30,tick/2+k/60);
    if(Math.hypot(p.x[id]-target[0],p.y[id]-target[1])<.002) waited+=.5;
  }
  expect(waited).toBe(1); expect(samples).toBeGreaterThan(size*1000); expect(nearest).toBeLessThan(.47);
  for(const q of last) expect(distance(q,startAt)).toBeGreaterThan(60);
  // Both adults in turn take their own case at the real shared spot. The
  // family keeps its positions while each adult comes out of the row and back.
  const arrived=tick/2;
  for(const member of [0,1]) {
    const contactAt=arrived+1+member*2.5;
    cases.push({id:90+member,member,side:0,carousel:claim,contactPhase:.65,reachAt:contactAt-.55,contactAt,liftedAt:contactAt+.70});
  }
  for(let k=1;k<=360;k++) present(1,arrived+k/60);
  p.setScript(id,[STEP.point,p.addPoint(hall.x,hall.y),STEP.wait,10]);
  for(let i=0;i<260;i++) {
    p.step(arrived+6+i/2,.5,0,1);
    for(let k=1;k<=30;k++) present(k/30,arrived+6+i/2+k/60);
    nearEnd=Math.hypot(p.x[id]-hall.x,p.y[id]-hall.y);
    if(nearEnd<.02) break;
  }
  expect(nearEnd,'the family walks away with its luggage').toBeLessThan(.02);
  expect(walkClear,'clearance for a fully extended running foot').toBeGreaterThan(.87);
  expect(minClear,'smallest displayed centre-to-surveyed-rim distance').toBeGreaterThan(.298);
  expect(minApart,'smallest simultaneous inter-person distance').toBeGreaterThan(.47);
  expect(maxStep,'largest movement between consecutive 60 Hz presentations at the belts').toBeLessThan(.15);
});
