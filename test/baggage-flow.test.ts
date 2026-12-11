// Physical custody is conserved independently of how many passengers the camera renders.
import { expect, it } from 'vitest';
import { closestOnSegment } from '../src/shared/geo.ts';
import { claimSeparation } from '../src/sim/terminal/claim-clearance.ts';
import { ACT, STEP } from '../src/sim/terminal/people.ts';
import { caseLie, claimBeltLength, claimPickupSpot, handleAhead } from '../src/shared/claim-belt.ts';
import { FlightBook } from '../src/sim/airside/flights.ts';
import type { Rotation } from '../src/sim/schedule.ts';
import { Sim } from '../src/sim/sim.ts';
import { BaggageRamp } from '../src/sim/terminal/baggage-ramp.ts';
import { BaggageClaim } from '../src/sim/terminal/baggage-claim.ts';
import { ClaimLine, type ClaimStance, type WaitingSpot } from '../src/sim/terminal/baggage-stands.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { balanced, counts, plain, site } from './helpers/bag-room.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

const rotation:Rotation = { id:0, airline:'UA', type:'B738', tail:'N1', arrFlight:'UA 1', depFlight:'UA 2',
  from:'LAX', to:'SEA', arr:0,dep:3600,paxIn:45,paxOut:45,stand:'E2',customs:false,internationalOut:false };
const belt = {x:0,y:0,length:22,width:6,heading:0,floor:FLOOR.arrivals,level:0.6,place:1};
function visits() {
  const book = new FlightBook([rotation,{...rotation,id:1,stand:'E4'}]);
  book.extendTo(0);
  return [...book.visits.values()].filter(v=>v.sta===0);
}

it('loads bags checked at a desk and bags changing planes by their ids once through the bag room or straight across, and gives them back when the flight is called off', () => {
  const c = counts(), ramp = new BaggageRamp(c, plain, site()), [arrival, onward] = visits();
  arrival.onBlockAt = 0;
  // Two checked at 200 are through the bag room by 440 and on the make-up's cart; two changing
  // planes are off the arrival at 154 and, the onward flight leaving within the hour, straight
  // across to its stand by 184.
  const local = ramp.accept(onward, 2, 200, false), through = ramp.transfer(arrival, onward, 0, 2, false);
  expect(ramp.current(arrival.id, 100)).toMatchObject({ direction: 'unload', bags: 2, caseIds: through, endsAt: 154 });
  expect(c).toMatchObject({ checked: 2, transferAccepted: 2, pendingOutbound: 4, loaded: 0, tailToTail: 2, sortedTransfers: 0 });
  ramp.advance(395);
  expect(ramp.inBagRoom(onward.id)).toEqual({ sorting: 2, cart: 0, late: 0 });
  // Nothing goes into an aircraft not yet at its stand.
  expect(ramp.current(onward.id, 395)).toBeUndefined();
  onward.onBlockAt = 400; onward.deplaned = onward.rotation.paxIn;
  ramp.advance(400);
  expect(ramp.current(onward.id, 510)).toMatchObject({ direction: 'load', startsAt: 500, endsAt: 520, caseIds: through });
  ramp.advance(520);
  expect(c).toMatchObject({ loaded: 2, pendingOutbound: 2 });
  expect(ramp.inBagRoom(onward.id)).toEqual({ sorting: 0, cart: 2, late: 0 });
  // The cart, not full, goes out when the make-up closes at 1800, a minute from the stand.
  ramp.advance(1799);
  expect(c.carts).toBe(0);
  ramp.advance(1800);
  expect(c).toMatchObject({ carts: 1, carted: 2 });
  ramp.advance(1860);
  const job = ramp.current(onward.id, 1880)!;
  expect(job).toMatchObject({ direction: 'load', startsAt: 1878, caseIds: local });
  ramp.advance(job.endsAt - 0.1);
  expect(c.loaded).toBe(2);
  ramp.advance(job.endsAt);
  expect(c).toMatchObject({ loaded: 4, pendingOutbound: 0 });
  expect(ramp.inHold(onward.id)).toEqual([...through, ...local]);
  expect(ramp.routeOf(onward.id, through[0])).toEqual({ via: 'across', left: 154, at: 184 });
  expect(ramp.routeOf(onward.id, local[1])).toEqual({ via: 'cart', left: 1800, at: 1860 });
  // One checked once the make-up has closed misses the flight; the flight called off, every bag goes back to its owner.
  ramp.accept(onward, 1, 1900, false);
  onward.outboundCancelled = true;
  ramp.advance(1900); ramp.advance(1905);
  expect(c).toMatchObject({ checked: 3, transferAccepted: 2, returned: 5, loaded: 0, pendingOutbound: 0 });
  expect(ramp.manifest(onward.id)).toBe(0);
  expect(balanced(c)).toBe(true);

  // Begun warm, the ledger puts in at once what would have gone in already: a full cart out at 360,
  // at the stand at 420, in from 438 to 514; one bag more still on the make-up's cart.
  const cold = counts(), reconstructed = new BaggageRamp(cold, plain, site());
  arrival.deplaned = arrival.rotation.paxIn;
  reconstructed.accept(arrival, 16, 120, false);
  reconstructed.accept(arrival, 1, 300, false);
  reconstructed.advance(600, true);
  expect(cold).toMatchObject({ checked: 17, loaded: 16, pendingOutbound: 1, carts: 1 });
  expect(reconstructed.inBagRoom(arrival.id).cart).toBe(1);
  reconstructed.accept(arrival, 2, 3500, false);
  reconstructed.accept(arrival, 1, 500, true);
  expect(cold).toMatchObject({ checked: 20, misrouted: 1, pendingOutbound: 3 });
  expect(balanced(cold)).toBe(true);
  // Begun cold, nothing goes in before the next step.
  const fresh = new BaggageRamp(counts(), plain, site());
  fresh.accept(arrival, 16, 120, false);
  fresh.advance(600);
  expect(fresh.current(arrival.id, 610)).toBeUndefined();
  expect(fresh.current(arrival.id, 620)).toMatchObject({ direction: 'load', startsAt: 618 });
});

it('keeps each moving case in exactly one custody across the fractional handoff and reports separately lost cases',()=>{
  const c={arrived:0,delivered:0,collected:0,lost:0, swept: 0}, claim=new BaggageClaim([belt],c);
  claim.register(91,40,2,0,10,false); claim.register(92,40,2,0,10,false);
  claim.register(93,41,1,0,10,false); claim.register(94,42,1,0,10,true);
  claim.advance(20,()=>false);
  const before=claim.cases(0,20);
  expect(before.map(b=>b.id).sort()).toEqual([91,92,93]);
  expect(new Set(before.map(b=>b.fedAt)).size).toBe(3);
  expect(c).toEqual({arrived:4,delivered:3,collected:0,lost:0, swept: 0});
  const phase=0.4, first=claim.pickup(40,0,phase,20);
  const contact=first.wait+20;
  claim.advance(contact,()=>false);
  expect(c.collected).toBe(0);
  const next=claim.pickup(40,0,phase,contact);
  const handAt=contact+next.wait;
  claim.advance(handAt,party=>party===40);
  const hand=claim.passengerCases(40,handAt)[0];
  expect(hand).toMatchObject({carousel:0,contactPhase:phase,contactAt:handAt});
  // A quarter of a second before the hand meets it, its handle is a quarter of a second short of the owner.
  expect(claim.cases(0,handAt-0.25).find(b=>b.id===hand.id)!.phase).toBeCloseTo(phase-handleAhead(caseLie(hand.id))/claimBeltLength(belt)-0.25/(claimBeltLength(belt)/0.5),4);
  expect(claim.cases(0,handAt).some(b=>b.id===hand.id)).toBe(false);
  expect(claim.cases(0,handAt).some(b=>b.id===93)).toBe(true);
  expect(claim.pickup(40,0,phase,handAt).done).toBe(false);
  expect(claim.passengerCases(41,handAt)).toHaveLength(0);
  claim.forget(40);
  expect(claim.passengerCases(40,handAt+1).map(h=>h.id)).toEqual([hand.id]);
  expect(claim.pickup(42,0,phase,911).done).toBe(true);
  expect(c.lost).toBe(1);
  expect(c.arrived).toBe(c.collected+c.lost+claim.inside);
});

it('queues a full carousel until individual physical slots come back past the feed',()=>{
  const c={arrived:0,delivered:0,collected:0,lost:0, swept: 0}, claim=new BaggageClaim([belt],c);
  const capacity=Math.floor(claimBeltLength(belt)/1.25);
  for(let id=0;id<capacity+5;id++) claim.register(id,id,1,0,0,false);
  claim.advance(650,()=>false);
  expect(claim.cases(0,650)).toHaveLength(capacity);
  const owner=claim.cases(0,650)[0].party;
  const due=650+claim.pickup(owner,0,0.5,650).wait;
  claim.advance(due,()=>true);
  claim.advance(due+2*claimBeltLength(belt)/0.5,()=>true);
  expect(c).toMatchObject({delivered:capacity+1,collected:1});
  expect(claim.inside).toBe(capacity+4);
});

it('reserves a family-sized belt frontage and separate rear wait until the first group has physically vacated',()=>{
  const front:ClaimStance={x:1,y:1,phase:0.2,waitCell:0,waitPoint:0,touchPoint:0};
  const neighbor={...front,x:2};
  const wait={x:2,y:-2,point:0,cell:0};
  const line=new ClaimLine([front,neighbor],[wait]);
  const people={alive:Uint8Array.of(1,1),serial:Float64Array.of(10,11),x:Float32Array.of(1,2),y:Float32Array.of(1,-2)};
  expect(line.reserve(line.fronts,10,0,3,1,1)).toBe(front);
  expect(line.reserve(line.fronts,11,1,3,1,1)).toBeUndefined();
  expect(line.reserve(line.waits,11,1,3,1,1)).toBe(wait);
  line.leave(10); line.clearVacated(people);
  expect(line.reserve(line.fronts,11,1,3,1,1)).toBeUndefined();
  people.x[0]=5;
  line.clearVacated(people);
  expect(line.reserve(line.fronts,11,1,3,1,1)).toBe(front);
  expect(line.owns(11,1,1)).toBe(true);
  expect(line.owns(10,1,1)).toBe(false);
});

it('frees Claim 4 frontage after a solo passenger steps back to wait for their second case', () => {
  // Terminal 2 Claim 4, phase .935, and its nearest mapped waiting-strip position.
  const front: ClaimStance = {x:-765.4436717149065, y:-262.26295959074884, phase:0.935, waitCell:0, waitPoint:0, touchPoint:0};
  const wait = {x:-765.1922827588107, y:-261.51387835739934, point:0, cell:0};
  expect(Math.hypot(front.x-wait.x,front.y-wait.y)).toBeCloseTo(0.79014,4);
  const line = new ClaimLine([front],[wait]);
  const people = {alive:Uint8Array.of(1,1), serial:Float64Array.of(10,11),
    x:Float32Array.of(front.x,wait.x), y:Float32Array.of(front.y,wait.y)};
  const claim = new BaggageClaim([belt],{arrived:0,delivered:0,collected:0,lost:0, swept: 0});
  claim.register(1,10,1,0,0,false);
  claim.register(2,10,1,0,600,false);
  claim.advance(1,()=>false);
  expect(line.reserve(line.fronts,10,0,1,front.x,front.y)).toBe(front);
  const contact = 1+claim.pickup(10,0,front.phase,1).wait;
  claim.advance(contact,() => line.owns(10,front.x,front.y));
  expect(claim.waitingForFeed(10,contact+1,0)).toBe(true);
  line.leave(10);
  expect(line.reserve(line.waits,10,0,1,front.x,front.y)).toBe(wait);
  people.x[0]=(front.x+wait.x)/2; people.y[0]=(front.y+wait.y)/2;
  line.clearVacated(people);
  expect(line.reserve(line.fronts,11,1,1,wait.x,wait.y)).toBeUndefined();
  people.x[0]=wait.x; people.y[0]=wait.y;
  line.clearVacated(people);
  expect(line.owns(10,wait.x,wait.y)).toBe(true);
  expect(line.reserve(line.fronts,11,1,2,wait.x,wait.y)).toBeUndefined();
  expect(line.reserve(line.fronts,11,1,1,wait.x,wait.y)).toBe(front);
});

it('keeps the front reserved throughout a walk to a more distant holding spot when the near spots are occupied', () => {
  const front: ClaimStance = {x:-765.4436717149065,y:-262.26295959074884,phase:0.935,waitCell:0,waitPoint:0,touchPoint:0};
  const waits = [[-766.8225231058502,-261.1851757351372],[-764.0789864767862,-261.16597326926666],
    [-769.0491156698993,-261.8809859114025]].map(([x,y],point)=>({x,y,cell:0,point}));
  const line = new ClaimLine([front],waits);
  const people = {alive:Uint8Array.of(1,1,1,1),serial:Float64Array.of(10,11,12,13),
    x:Float32Array.of(front.x,waits[0].x,waits[1].x,front.x),y:Float32Array.of(front.y,waits[0].y,waits[1].y,front.y)};
  expect(line.reserve(line.fronts,10,0,1,front.x,front.y)).toBe(front);
  for (let i=0;i<2;i++) expect(line.reserve(line.waits,11+i,1+i,2,waits[i].x,waits[i].y)).toBe(waits[i]);
  line.leave(10);
  expect(line.reserve(line.waits,10,0,1,front.x,front.y)).toBe(waits[2]);
  people.x[0]=-767.2430419921875; people.y[0]=-262.2146301269531;
  line.clearVacated(people);
  expect(line.reserve(line.fronts,13,3,1,front.x,front.y)).toBeUndefined();
  people.x[0]=waits[2].x; people.y[0]=waits[2].y;
  line.clearVacated(people);
  expect(line.reserve(line.fronts,13,3,1,front.x,front.y)).toBe(front);
});

it('matches a full geometric scan through mixed-size arrivals, handovers, departures and recycled identities', () => {
  const fronts = Array.from({length:36},(_,i) => ({x:(i%12)*0.79,y:Math.floor(i/12)*1.9,phase:i/36,waitCell:0,waitPoint:0,touchPoint:0}));
  const waits = fronts.map(p=>({x:p.x+0.15,y:p.y+1,point:0,cell:0}));
  const fast = new ClaimLine(fronts,waits), reference = new ClaimLine(fronts,waits);
  // Fresh coordinates use the full occupied list in the reference line.
  const allFronts=fronts.map(p=>({...p})), allWaits=waits.map(p=>({...p}));
  const people={alive:new Uint8Array(24).fill(1),serial:Float64Array.from({length:24},(_,i)=>100+i),
    x:new Float32Array(24),y:new Float32Array(24)};
  let random=17;
  const draw=(n:number)=>{random=(Math.imul(random,1664525)+1013904223)>>>0;return Math.floor(random*n/4294967296);};
  for(let turn=0;turn<1200;turn++) {
    const id=draw(24), party=people.serial[id], size=1+draw(4);
    if (turn%9===0) {fast.leave(party);reference.leave(party);}
    if (turn%13===0) people.serial[id]+=1000;
    if (turn%3===0) {fast.clearVacated(people);reference.clearVacated(people);}
    const front=draw(2)===0, x=draw(11), y=draw(6);
    const best=fast.reserve<ClaimStance | WaitingSpot>(front?fronts:waits,people.serial[id],id,size,x,y);
    const other=reference.reserve<ClaimStance | WaitingSpot>(front?allFronts:allWaits,people.serial[id],id,size,x,y);
    expect(best).toEqual(other);
    if (best && turn%5!==0) {people.x[id]=best.x;people.y[id]=best.y;}
  }
});

it('keeps a four-person family clear of both legs into Claim 4 phase .755, including when the endpoint fits', () => {
  const front:ClaimStance={x:-756.2942611864007,y:-263.2061066647123,phase:.755,waitCell:0,waitPoint:0,touchPoint:0,
    approach:{x:-755.8292794322274,y:-262.478665523136},entry:{x:-757.6405326357129,y:-259.20546910351874}};
  const wait:WaitingSpot={x:-756.3901182747862,y:-261.08176938631544,point:0,cell:0};
  expect(Math.hypot(wait.x-front.x,wait.y-front.y)).toBeGreaterThan(2.1);
  expect(claimSeparation(front,wait)).toBeLessThan(2.1**2);
  const line=new ClaimLine([front],[wait]);
  expect(line.reserve(line.waits,1,0,4,wait.x,wait.y)).toBe(wait);
  expect(line.reserve(line.fronts,2,1,4,front.x,front.y)).toBeUndefined();
  const reverse=new ClaimLine([front],[wait]);
  expect(reverse.reserve(reverse.fronts,2,1,4,front.x,front.y)).toBe(front);
  expect(reverse.reserve(reverse.waits,1,0,4,wait.x,wait.y)).toBeUndefined();
});

it('waits for an actual position before walking a new arrival into a completely filled claim strip', () => {
  const sim=new Sim(loadLayoutFromDisk(),{seed:7,startTime:28800,people:true});
  const t=sim.terminals!, p=t.people;
  const line=t['claimLines'][17], entrance=t.plan.exit.get('A')!;
  const occupied:number[]=[];
  for(const w of line.waits) {
    const id=p.add(0,FLOOR.arrivals,w.x,w.y,1,0,0,4);
    if(line.reserve([w],p.serial[id],id,4,w.x,w.y)) occupied.push(id);
    else p.remove(id);
  }
  expect(occupied.length).toBeGreaterThan(8);
  const scripts=new Map<number,number[]>(), set=p.setScript.bind(p);
  p.setScript=(id,steps)=>{scripts.set(id,[...steps]);set(id,steps);};
  const visits=[...sim.airside.book.visits.values()].filter(v=>v.stand.startsWith('A'));
  for(let i=0;i<300 && ![...scripts].some(([id,s])=>t['carouselOf'][id]===17 && s.includes(STEP.floor));i++) {
    t['spawnArriving'](visits[i%visits.length],4);
  }
  const [id,steps]=[...scripts].find(([person,s])=>t['carouselOf'][person]===17 && s.includes(STEP.floor))!;
  p.setScript=set;
  const start=steps.findIndex((op,k)=>k%2===0 && op===STEP.floor && steps[k+1]===FLOOR.arrivals);
  expect(start).toBeGreaterThanOrEqual(0);
  p.floor[id]=FLOOR.arrivals;p.x[id]=entrance.x;p.y[id]=entrance.y;p.syncFloorCell(id);
  set(id,steps.slice(start+2));
  for(let k=0;k<30;k++) p.step(t['now']+k,1,id,p.capacity);
  expect(p.act[id]).toBe(ACT.wait);
  expect(Math.hypot(p.x[id]-entrance.x,p.y[id]-entrance.y)).toBeLessThan(.05);
  for(const f of line.fronts) expect(claimSeparation({x:p.x[id],y:p.y[id]},f)).toBeGreaterThan(2.1**2);
  // The same party has lifted one case and is waiting for a later case. With no rear
  // position available it must physically clear the frontage for the next owner.
  const serial=p.serial[id];
  const front=line.reserve(line.fronts,serial,id,4,p.x[id],p.y[id])!;
  expect(front).toBeDefined();
  p.x[id]=front.x;p.y[id]=front.y;p.syncFloorCell(id);
  t['pickupSpot'].set(serial,{person:id,stance:front});
  line.leave(serial);
  t['onNotify'](id,3);
  expect(line.reserve([front],90000001,0,4,front.x,front.y)).toBeUndefined();
  for(let k=30;k<150;k++) {
    p.step(t['now']+k,1,id,p.capacity);
    line.clearVacated(p);
  }
  expect(Math.hypot(p.x[id]-front.x,p.y[id]-front.y)).toBeGreaterThan(2.15);
  expect(line.reserve([front],90000001,0,4,front.x,front.y)).toBe(front);
  line.clearVacated(p);
  // Once one waiting family leaves, this same arrival can take a real position.
  for(const other of occupied) p.remove(other);
  line.clearVacated(p);
  for(let k=150;k<220 && !line.waits.some(w=>line.owns(p.serial[id],w.x,w.y));k++) p.step(t['now']+k,1,id,p.capacity);
  expect(line.waits.some(w=>line.owns(p.serial[id],w.x,w.y))).toBe(true);
});

it('walks an arriving claimant to its real belt edge, then walks away and exits with the same case',()=>{
  const sim=new Sim(loadLayoutFromDisk(),{seed:7,startTime:28800,people:true});
  const t=sim.terminals!, p=t.people;
  expect(t['claimStances'].every(stances=>stances.length>0)).toBe(true);
  for (const [i,line] of t['claimLines'].entries()) {
    // Assume the entire rear strip is filled with four-person parties. A claimant must still
    // have several places to approach from outside the belt and lift a circulating case.
    const open=line.fronts.filter(front => line.waits.every(wait => {
      const back=front.approach!;
      return closestOnSegment([wait.x,wait.y],[front.x,front.y],[back.x,back.y]).distance>=2.1
        && closestOnSegment([wait.x,wait.y],[back.x,back.y],[front.entry!.x,front.entry!.y]).distance>=2.1;
    }));
    expect(open.length, 'unobstructed pickup aisles at belt ' + i).toBeGreaterThanOrEqual(3);
    expect(line.waits.length, 'mapped holding positions at belt ' + i).toBeGreaterThanOrEqual(12);
  }
  let person=-1, serial=-1, caseId=-1, originX=0,originY=0, travelled=0, exited=false, loaded=false;
  // The case is theirs to the end: in hand as the claim hall has it, or as they carry it out to a
  // parked car by a garage's elevator (`exitByGarage`), until they put it in the trunk of the car
  // they leave in, by a kerb or on a garage's deck. Until 10 December the first on this morning to
  // take a case off a belt left by a kerb, with it in hand to the last; now it is someone who walks
  // out to a car on the Domestic Garage's deck, loads it and then walks round to the door.
  const holds=(id:number)=>t.passengerCases(id,sim.time).some(h=>h.id===caseId) || Boolean(p.departureCases.get(id)?.includes(caseId));
  const notify=p.events!.notify, curbAction=p.events!.curbAction!;
  p.events!.curbAction=(id,action)=>{
    if(id===person && p.serial[id]===serial && action==='loadBags') {
      expect(holds(id)).toBe(true);
      loaded=true;
    }
    curbAction(id,action);
  };
  p.events!.notify=(id,event)=>{
    if(person<0 && event===4) {
      const acquired=t.passengerCases(id,sim.time);
      if(acquired.length) {
        const h=acquired.reduce((latest,h)=>h.contactAt>latest.contactAt?h:latest), belt=t.fittings.carousels[h.carousel], [x,y]=claimPickupSpot(belt,h.contactPhase);
        expect(Math.hypot(x-p.x[id],y-p.y[id])).toBeLessThan(0.15);
        expect(p.cell[id]).toBe(t.plan.grids[FLOOR.arrivals].cellAt(p.x[id],p.y[id]));
        person=id; serial=p.serial[id]; caseId=h.id; originX=x;originY=y;
      }
    }
    notify(id,event);
  };
  for(let tick=0;tick<3600 && !exited;tick++) {
    sim.step();
    if(person<0) continue;
    if(!p.alive[person] || p.serial[person]!==serial) exited=true;
    else {
      if(!loaded) expect(holds(person)).toBe(true);
      travelled=Math.max(travelled,Math.hypot(p.x[person]-originX,p.y[person]-originY));
    }
  }
  expect(exited).toBe(true);
  expect(travelled).toBeGreaterThan(5);
  const b=t.stats.bags;
  expect(b.arrived).toBe(b.collected+b.lost+b.swept+t.arrivingBagsInside());
  expect(b.loaded+b.pendingOutbound+b.returned+b.leftBehind+b.misrouted+b.offloaded).toBe(b.checked+b.transferAccepted);
},120000);
