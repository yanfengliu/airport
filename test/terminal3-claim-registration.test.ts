import { expect, it } from 'vitest';
import { hasTerminal3ClaimLayout, terminal3ClaimBelts, terminal3ClaimEntrance, terminal3ClaimHall } from '../src/shared/terminal3-claim.ts';
import { claimTrack } from '../src/shared/claim-track.ts';
import { InnerWalls, insidePolygon } from '../src/sim/terminal/fittings.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

it('registers Terminal 3 claims 4–10 from doors 7 to 1 inside the public arrivals footprint', () => {
  const map=loadLayoutFromDisk().terminals;
  const shell=map.buildings.find(b=>b.name==='Terminal 3')!.poly;
  const privateRooms=(map.closed ?? []).filter(room=>room.floor==='arrivals');
  const walls=new InnerWalls(map.walls ?? [],privateRooms);
  expect(hasTerminal3ClaimLayout(map)).toBe(true);
  expect(hasTerminal3ClaimLayout({buildings:[]})).toBe(false);
  expect(terminal3ClaimBelts.map(b=>b.number)).toEqual([4,5,6,7,8,9,10]);
  // The public diagram has two broad islands separated by narrow islands.
  expect(terminal3ClaimBelts.filter(b=>b.width>10).map(b=>b.number)).toEqual([5,8]);
  expect(insidePolygon(terminal3ClaimHall,terminal3ClaimEntrance.x,terminal3ClaimEntrance.y)).toBe(true);
  expect(Math.hypot(terminal3ClaimEntrance.x+961.4,terminal3ClaimEntrance.y+111.7)).toBeLessThan(12);
  for (const room of privateRooms) {
    const r=room.poly.outer;
    for (let k=0;k<r.length;k+=2) expect(insidePolygon(terminal3ClaimHall,r[k],r[k+1])).toBe(false);
  }
  for (const [i,belt] of terminal3ClaimBelts.entries()) {
    if (i) expect(belt.x).toBeGreaterThan(terminal3ClaimBelts[i-1].x);
    expect(claimTrack(belt.outline).perimeter).toBeGreaterThan(25);
    expect(insidePolygon({outer:belt.outline},belt.x,belt.y)).toBe(true);
  }
  for (const ring of [terminal3ClaimHall.outer,...terminal3ClaimBelts.map(b=>b.outline)]) {
    for (let i=0;i<ring.length;i+=2) {
      const j=(i+2)%ring.length, dx=ring[j]-ring[i], dy=ring[j+1]-ring[i+1], length=Math.hypot(dx,dy);
      if (ring!==terminal3ClaimHall.outer) {
        expect(walls.across(0,ring[i]+dx/2,ring[i+1]+dy/2,Math.atan2(dy,dx),length/2,.25)).toBe(false);
      }
      for (let along=0;along<length;along+=.4) {
        const x=ring[i]+dx*along/length, y=ring[i+1]+dy*along/length;
        expect(insidePolygon(shell,x,y)).toBe(true);
        expect(privateRooms.some(room=>insidePolygon(room.poly,x,y))).toBe(false);
        if (ring!==terminal3ClaimHall.outer) expect(insidePolygon(terminal3ClaimHall,x,y)).toBe(true);
      }
    }
  }
});
