import { expect, it } from 'vitest';
import { BaggageClaim } from '../src/sim/terminal/baggage-claim.ts';

it('keeps a flight together while directing later flights to the least occupied eligible belt', () => {
  const belt = {x:0,y:0,length:22,width:5,heading:0,floor:0,level:0.6,place:0};
  const claim = new BaggageClaim([belt,belt,belt],{arrived:0,delivered:0,collected:0,lost:0, swept: 0});
  const f1={id:0}, f2={id:2}, f3={id:4};
  expect(claim.assignFlight(f1,[0,1])).toBe(0);
  claim.register(1,14,1,0,60,false);
  expect(claim.assignFlight(f2,[0,1])).toBe(1);
  claim.advance(65,()=>false);
  expect(claim.cases(0,65).map(c=>c.id)).toEqual([1]);
  expect(claim.assignFlight(f3,[0,1])).toBe(1);
  expect(claim.assignFlight(f1,[0,1])).toBe(0);
  expect(claim.assignFlight({id:0},[])).toBe(-1);
});

it('uses spare space on a larger eligible belt when a smaller belt already has a case waiting', () => {
  const small={x:0,y:0,length:16,width:5,heading:0,floor:0,level:0.6,place:0};
  const large={...small,length:32};
  const claim=new BaggageClaim([small,large],{arrived:0,delivered:0,collected:0,lost:0, swept: 0});
  const smallCapacity=Math.floor((2*(small.length-small.width)+Math.PI*(small.width-1.2))/1.25);
  for(let i=0;i<smallCapacity+1;i++) claim.register(i+1,i+1,1,0,0,false);
  for(let i=0;i<smallCapacity+2;i++) claim.register(i+1000,i+1000,1,1,0,false);
  claim.advance(360,()=>false);
  expect(claim.cases(0,360)).toHaveLength(smallCapacity);
  expect(claim.cases(1,360)).toHaveLength(smallCapacity+2);
  expect(claim.assignFlight({id:0},[0,1])).toBe(1);
});
