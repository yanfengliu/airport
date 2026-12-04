import { expect, it } from 'vitest';
import type { Terminals as TerminalData } from '../src/shared/layout.ts';
import { CONFIG } from '../src/sim/config.ts';
import { BaggageClaim } from '../src/sim/terminal/baggage-claim.ts';
import { ClaimLine } from '../src/sim/terminal/baggage-stands.ts';
import { ClaimAisles } from '../src/sim/terminal/claim-aisles.ts';
import { receivingCells } from '../src/sim/terminal/claim-vestibule.ts';
import { InnerWalls, type Fittings } from '../src/sim/terminal/fittings.ts';
import { NavGrid } from '../src/sim/behaviour/walking/grid.ts';
import { People, STEP } from '../src/sim/terminal/people.ts';
import type { TerminalPlan } from '../src/sim/terminal/plan.ts';
import { Terminals } from '../src/sim/terminal/terminals.ts';

it('collects the circulating case after walking 462 metres through a narrow receiving hall', () => {
  const hall = { outer: [0,0,470,0,470,2.5,0,2.5] };
  const data: TerminalData = { buildings:[], pois:[], areas:[{kind:'hall',level:0,poly:hall}], closed:[] };
  const grid = new NavGrid([hall],2.5, CONFIG.walking.way);
  const plan = { grids:[grid], claimAisles:new ClaimAisles(data), mappedFloors:{rooms:['arrivals']} } as unknown as TerminalPlan;
  const people = new People(8,[grid],() => 0.6);
  const approach = {x:3.75,y:1.25};
  const front = {x:1.25,y:1.25,approach,entry:approach,phase:0.5,waitCell:grid.cellAt(3.75,1.25),
    waitPoint:people.addPoint(3.75,1.25),touchPoint:people.addPoint(1.25,1.25)};
  const fittings = {claimSpots:[[3.75,1.25,0]]} as Fittings;
  const cells = receivingCells(plan,fittings,[[front]],new InnerWalls([],[]),data)[0];
  const waits = cells.map(cell => ({cell,x:grid.cx[cell],y:grid.cy[cell],point:people.addPoint(grid.cx[cell],grid.cy[cell])}));
  const line = ClaimLine.inHall([front],[],waits);
  const counts = {arrived:0,delivered:0,collected:0,lost:0, swept: 0};
  const reclaim = new BaggageClaim([{x:0,y:0,length:16,width:4,heading:0,floor:0,level:0.6,place:0}],counts);
  const id=people.add(0,0,463.25,1.25,1.3,0,0,1), owner=people.serial[id];
  reclaim.register(700001,owner,1,0,0,false);
  // Use the normal terminal dispatcher and walker with only the components of this hall.
  const terminal:Terminals = Object.assign(Object.create(Terminals.prototype), {plan,people,book:{visits:new Map()},
    now:0,claimLines:[line],claimFields:new Map(),reclaim,pickupSpot:new Map(),carouselOf:new Int16Array(8),
    activityPlace:new Int16Array(8),bags:new Uint8Array(8)});
  const atClaim=3, leave=4;
  let admissions=0;
  people.events = {called() {},served() {},left() {},serviceTime:() => 0,notify(person,event) {
    if (event === leave) return;
    if (event === atClaim) admissions++;
    terminal['onNotify'](person,event);
  }};
  people.setScript(id,[STEP.notify,atClaim]);
  for(let second=0;second<2000 && !counts.collected;second++) {
    terminal['now']=second;
    reclaim.advance(second,(party,carousel,phase) => terminal['atPickupEdge'](party,carousel,phase));
    people.step(second,1,0,1);
    line.clearVacated(people);
  }
  expect(admissions).toBe(2);
  expect(counts).toEqual({arrived:1,delivered:1,collected:1,lost:0,swept:0});
  expect(reclaim.passengerCases(owner,terminal['now']).map(item=>item.id)).toEqual([700001]);
});
