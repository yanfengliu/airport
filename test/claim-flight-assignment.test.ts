import { expect, it } from 'vitest';
import { BaggageClaim } from '../src/sim/terminal/baggage-claim.ts';
import { DESTINATIONS } from '../src/sim/fleet.ts';
import { Sim } from '../src/sim/sim.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

it('lists a shared flight once, from its first expected case to the last pickup, excluding missing cases', () => {
  const belt = { x: 0, y: 0, length: 22, width: 5, heading: 0, floor: 0, level: 0.6, place: 0 };
  const claim = new BaggageClaim([belt, belt], { arrived: 0, delivered: 0, collected: 0, lost: 0, swept: 0 });
  const loads = () => claim.flightLoads(0, id => Math.floor(id / 10));
  claim.register(10, 1, 1, 0, 0, false);
  claim.register(11, 2, 1, 0, 8, false);
  claim.register(20, 3, 1, 0, 500, false);
  claim.register(30, 4, 1, 0, 0, true);
  claim.register(40, 5, 1, 1, 0, false);
  expect(loads()).toEqual(new Map([[1, false], [2, false]]));
  claim.advance(1, () => true);
  expect(loads()).toEqual(new Map([[1, true], [2, false]]));
  claim.advance(20, () => true);
  for (const party of [1, 2]) {
    const { wait } = claim.pickup(party, 0, 0.5, 20);
    claim.advance(20 + wait, () => true);
    expect(loads().has(1)).toBe(party === 1);
  }
  expect(loads()).toEqual(new Map([[2, false]]));
});

it('shows the public number and inbound flight matching each real circling case', () => {
  const sim = new Sim(loadLayoutFromDisk(), { seed: 7, startTime: 12 * 3600, people: true });
  const t = sim.terminals!;
  sim.warmUp(1800, 0);
  const halls = new Set<number>();
  for (let sample = 0; sample < 3; sample += 1) {
    if (sample > 0) sim.run(300);
    for (const [index, c] of t.fittings.carousels.entries()) {
      const local = t.fittings.carouselsOf.get(c.place)!.indexOf(index) + 1;
      const expected = c.publicNumber ?? local;
      expect(t.carouselLabel(index).beltLabel).toBe('Carousel ' + expected);
      const flights = t.carouselFlights(index);
      const actual = new Set<number>();
      for (const item of t.carouselCases(index, sim.time)) {
        const bag = t.inspectBag(item.id)!;
        const visit = sim.airside.book.visits.get(bag.visitId!)!;
        actual.add(visit.id);
        halls.add(c.publicTerminal ?? 0);
        expect(bag.now).toContain('Carousel ' + expected);
        expect(flights).toContainEqual({ id: visit.id, flight: visit.rotation.arrFlight,
          origin: DESTINATIONS[visit.rotation.from].city, onBelt: true });
      }
      expect(flights.filter(f => f.onBelt).map(f => f.id)).toEqual([...actual].sort((a, b) => a - b));
    }
  }
  expect(halls).toEqual(new Set([0, 2, 3]));
}, 60_000);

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
