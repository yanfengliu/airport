import { expect, it } from 'vitest';
import type { Terminals } from '../src/shared/layout.ts';
import { CONFIG } from '../src/sim/config.ts';
import { ClaimAisles } from '../src/sim/terminal/claim-aisles.ts';
import { claimSeparation } from '../src/sim/terminal/claim-clearance.ts';
import { receivingCells } from '../src/sim/terminal/claim-vestibule.ts';
import { InnerWalls, insidePolygon, type Fittings } from '../src/sim/terminal/fittings.ts';
import { NavGrid } from '../src/sim/behaviour/walking/grid.ts';
import type { TerminalPlan } from '../src/sim/terminal/plan.ts';

it('shares finite hall cells across two belts, preserving both pickup legs, waits, rooms and partitions', () => {
  const rect = (left:number, bottom:number, right:number, top:number) => ({
    outer:[left,bottom,right,bottom,right,top,left,top],
  });
  const hall = rect(0,0,82,60), coffee = rect(24,12,31,19), office = rect(0,45,30,60);
  const storeroom = rect(8,23,16,29);
  const data: Terminals = {buildings:[],pois:[],closed:[{floor:'arrivals',poly:storeroom,doors:[]}],areas:[
    {kind:'hall',level:0,poly:hall}, {kind:'food',level:0,poly:coffee}, {kind:'room',level:0,poly:office},
  ]};
  const grid = new NavGrid([rect(-15,-15,95,75)],2.5, CONFIG.walking.way);
  const wall = new InnerWalls([{floor:'arrivals',pts:[39,0,39,60]}],[]);
  const plan = {grids:[grid],claimAisles:new ClaimAisles(data),mappedFloors:{rooms:['arrivals','arrivals','arrivals']}} as unknown as TerminalPlan;
  const waits = [[21.25,26.25,0],[31.25,31.25,0]];
  const fittings = {claimSpots:waits} as Fittings;
  const fronts = [15,30].map(x=>[{
    x:x+1.25,y:16.25,approach:{x:x+1.25,y:20},entry:{x:x+6.25,y:21.25},
    waitCell:grid.cellAt(x+6.25,21.25),waitPoint:0,touchPoint:0,phase:0,
  }]);
  const stool = grid.cellAt(18.75,31.25);
  grid.extra[stool] = 40;
  const cells = receivingCells(plan,fittings,fronts,wall,data);
  expect(cells.every(row=>row.length>=20 && row.length<=72)).toBe(true);
  expect(new Set(cells.flat()).size).toBe(cells.flat().length);
  for (const [i,row] of cells.entries()) for (const id of row) {
    const x=grid.cx[id], y=grid.cy[id];
    expect(insidePolygon(hall,x,y)).toBe(true);
    expect(insidePolygon(coffee,x,y) || insidePolygon(office,x,y) || insidePolygon(storeroom,x,y)).toBe(false);
    expect(x).toBeLessThan(39);
    expect(id).not.toBe(stool);
    expect(Math.abs(x-fronts[i][0].entry.x)+Math.abs(y-fronts[i][0].entry.y)).toBeLessThanOrEqual(20);
    for (const front of fronts.flat()) expect(claimSeparation({x,y},front)).toBeGreaterThanOrEqual(2.1**2);
    for (const [wx,wy] of waits) expect(Math.hypot(x-wx,y-wy)).toBeGreaterThanOrEqual(2.1);
  }
});
