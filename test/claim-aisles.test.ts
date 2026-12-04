import { expect, it } from 'vitest';
import { Sim } from '../src/sim/sim.ts';
import { People, ROLE, STEP } from '../src/sim/terminal/people.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { insidePolygon } from '../src/sim/terminal/fittings.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { once } from './helpers/once.ts';

// One airport for the three halls: each walks people of its own over the plan and the fittings,
// which they read, and over the arrivals floor's count of who is in each cell, which they change
// and which is put back to the airport's own before each hall.
const airport = once(() => {
  const t = new Sim(loadLayoutFromDisk(), {seed:7, startTime:0, people:true}).terminals!;
  return { t, occupancy: t.plan.grids[FLOOR.arrivals].occupancy.slice() };
});

it.each(['D', 'E', 'F'])('walks from the %s exit to every assigned public claim spot without crossing any carousel', letter => {
  const { t, occupancy } = airport();
  const hall = t.plan.claim.get(letter)!.domestic, exit = t.plan.exit.get(letter)!;
  const grid = t.plan.grids[FLOOR.arrivals];
  grid.occupancy.set(occupancy);
  const first = grid.nearestCell(exit.x, exit.y, 60);
  const field = t.plan.field(hall);
  const rings = t.fittings.carousels.flatMap(c => c.track ? [{outer:c.track.outline}] : []);
  expect(rings).toHaveLength(11);
  expect(t.fittings.carouselsOf.get(hall.id)).toHaveLength(letter === 'D' ? 4 : 7);
  const capacity = t.fittings.carouselsOf.get(hall.id)!.reduce((n,i) => n + t.fittings.claimSpots[i].length/3, 0);
  const people = new People(capacity, t.plan.grids, (floor, cell) => t.plan.heights[floor][cell]);
  people.claimAisles = t.plan.claimAisles;
  const toHall = people.addField(FLOOR.arrivals, field, hall.x, hall.y);
  const goals: [number,number][] = [];
  for (const index of t.fittings.carouselsOf.get(hall.id)!) {
    const spots = t.fittings.claimSpots[index];
    for (let i=0; i<spots.length; i+=3) {
      const x=spots[i], y=spots[i+1], id=people.add(ROLE.passenger,FLOOR.arrivals,grid.cx[first],grid.cy[first],1.3,0,i*709);
      expect(id).toBeGreaterThanOrEqual(0);
      goals[id] = [x,y];
      people.setScript(id, [STEP.walk,toHall,STEP.point,people.addPoint(x,y,spots[i+2])]);
    }
  }
  expect(goals.length).toBe(capacity);
  expect(goals.length).toBeGreaterThan(100);
  for (let tick=0; tick<1400; tick++) {
    people.step(tick*0.5,0.5,0,1);
    for (let id=0; id<goals.length; id++) {
      const x=people.x[id], y=people.y[id];
      if (rings.some(r => insidePolygon(r,x,y) || insidePolygon(r,(x+people.px[id])/2,(y+people.py[id])/2))) {
        throw new Error('Passenger ' + id + ' crossed a belt at ' + x + ', ' + y);
      }
    }
    if (goals.every(([x,y],id) => Math.hypot(people.x[id]-x,people.y[id]-y)<0.01)) return;
  }
  const stuck=goals.flatMap(([x,y],id) => Math.hypot(people.x[id]-x,people.y[id]-y)>0.01 ? [id] : []);
  expect(stuck, 'every person reaches their own claim spot').toEqual([]);
});
