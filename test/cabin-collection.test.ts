import { expect, it } from 'vitest';
import { cabinOf } from '../src/shared/cabin.ts';
import { AIRCRAFT, type AircraftType } from '../src/sim/fleet.ts';
import { CONFIG } from '../src/sim/config.ts';
import type { Visit } from '../src/sim/airside/flights.ts';
import { Rng } from '../src/sim/rng.ts';
import { LandingCabin } from '../src/sim/terminal/cabin-traffic.ts';
import { collections, nextCollections } from '../src/sim/terminal/cabin-collection.ts';
import { cabinWalk } from '../src/sim/terminal/cabin-walk.ts';
import { People } from '../src/sim/terminal/people.ts';
import type { Aircraft } from '../src/sim/airside/aircraft.ts';

function landing(type: AircraftType) {
  const visit = { id: 91, rotation: { type: type.id, paxIn: type.seats }, deplaned: 0 } as Visit;
  const rng = new Rng(751);
  const people = new People(type.seats,[],()=>0);
  const door = { due: 70, seconds: 2 };
  const inbound = new LandingCabin(visit, 1, door, rng, () => 1 + rng.int(3), () => people.reserveSerial());
  const plane = { visit, type } as Aircraft;
  return { door, plane, people, inbound };
}

it.each([AIRCRAFT.A21N,AIRCRAFT.B77W,AIRCRAFT.A388])(
  'shows the people actually collecting and the next bags on this deck of a $id', type => {
    const { door, plane, people, inbound } = landing(type);
    const owners = inbound.parties.flatMap(p=>p.travellers).filter(r=>r.bagTime>0);
    const list = collections(inbound);
    expect(list).toHaveLength(owners.length);
    expect(new Set(list.map(item=>item.rider)).size).toBe(owners.length);
    expect(list.every(item=>owners.includes(item.rider))).toBe(true);
    expect(list.every((item,i)=>!i || list[i-1].start<=item.start)).toBe(true);
    let active = 0;
    const decks = cabinOf(type).decks;
    for (const [level] of decks.entries()) {
      const deck = list.filter(item=>item.rider.route.seat.deck===level);
      expect(deck.length).toBeGreaterThan(5);
      expect(nextCollections(inbound,level,-1000,8).next.map(i=>i.partyIndex)).toEqual(deck.slice(0,8).map(i=>i.partyIndex));
    }
    let concurrent = 0;
    for (let time=0; inbound.at<inbound.parties.length; time+=CONFIG.dt) {
      if (time>=inbound.due) inbound.release(door,time);
      for (const [level] of decks.entries()) {
        const actual: string[] = [];
        cabinWalk({ plane, inbound, level }, people, time, 1, person => {
          if (person.atBin !== undefined && person.atBin < person.rider.bagTime) actual.push(person.rider.route.seat.label);
        });
        const { now, next } = nextCollections(inbound,level,time,8);
        const current = next.filter(item=>item.start<now && now<=item.done).map(item=>item.rider.route.seat.label);
        // Boundaries exactly on the half-second tick depend on rounding
        // the length before or after multiplying by the walking speed.
        if (!list.some(item=>Math.min(Math.abs(item.start-now),Math.abs(item.done-now))<1e-7)) {
          if (current.sort().join() !== actual.sort().join()) throw Error(type.id+' t='+time+' '+current+' vs '+actual);
          concurrent = Math.max(concurrent,current.length);
        }
        active += current.length;
      }
    }
    expect(active).toBeGreaterThan(0);
    if (type.id==='B77W') expect(concurrent).toBeGreaterThan(1);
    expect(nextCollections(inbound,0,1e6,8).next).toHaveLength(0);
  });
