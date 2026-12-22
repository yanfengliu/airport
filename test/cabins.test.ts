import { DoubleSide, MeshBasicMaterial, PerspectiveCamera, Raycaster, Vector3 } from 'three';
import { expect, it, vi } from 'vitest';
import { apronCamera, atStand, cabinCamera, cabinOffers, cabinPreset, cabinUnderCamera, followLens, nextCabin } from '../src/app/cabins.ts';
import { MapCamera } from '../src/render/camera.ts';
import { cabinSeats } from '../src/render/models/cabin-seats.ts';
import { cabinOf } from '../src/shared/cabin.ts';
import { Aircraft } from '../src/sim/airside/aircraft.ts';
import type { Visit } from '../src/sim/airside/flights.ts';
import { CONFIG } from '../src/sim/config.ts';
import { AIRCRAFT, AIRLINES } from '../src/sim/fleet.ts';
import { Rng } from '../src/sim/rng.ts';
import type { Sim } from '../src/sim/sim.ts';
import { BoardingCabin, LandingCabin } from '../src/sim/terminal/cabin-traffic.ts';
import { seatOrder } from '../src/sim/terminal/cabin-route.ts';
import { cabinWalk } from '../src/sim/terminal/cabin-walk.ts';
import { People, ROLE } from '../src/sim/terminal/people.ts';

function stand(side: number) {
  const aircraft: Aircraft[] = [];
  const byIdMap = new Map<number, Aircraft>();
  const t = {
    inboundCabins: new WeakMap<Visit, LandingCabin>(), outboundCabins: new WeakMap<Visit, BoardingCabin>(),
    flightSeats: (v: Visit, departing: boolean) => seatOrder(AIRCRAFT[v.rotation.type],
      departing ? v.rotation.paxOut : v.rotation.paxIn, departing, new Rng(12)).map(seat => ({ seat, look: seat.index, member: 0 })),
    bridges: { side: () => side, occupied: () => false }, people: new People(1, [], () => 0),
  };
  const sim = { airside: { aircraft, byIdMap }, terminals: t, time: 204 } as unknown as Sim;
  function dock(type = AIRCRAFT.A320) {
    const n = aircraft.length;
    const visit = { stand: 'X' + n, rotation: { type: type.id, paxIn: 50, paxOut: 50 }, onBlockAt: 100,
      doorsClosed: false, deplaned: 0, boarded: 0 } as Visit;
    const plane = new Aircraft(n, visit, type, AIRLINES[0]);
    plane.phase = 'parked';
    plane.x = -241 - n * 101;
    plane.y = 22;
    plane.heading = -0.718;
    aircraft.push(plane);
    byIdMap.set(plane.id, plane);
    return plane;
  }
  return { sim, t, dock };
}

function localEye(view: ReturnType<typeof cabinCamera>, plane: Aircraft) {
  const tilt = view.tilt * Math.PI / 180, bearing = view.bearing * Math.PI / 180;
  const dx = view.x - plane.x - Math.sin(bearing) * Math.sin(tilt) * view.distance;
  const dy = view.y - plane.y - Math.cos(bearing) * Math.sin(tilt) * view.distance;
  const s = Math.sin(plane.heading), c = Math.cos(plane.heading);
  return { x: dx * c + dy * s, y: dy * c - dx * s };
}

function checkAisle(view: ReturnType<typeof cabinCamera>, plane: Aircraft, level: number, aisle: number) {
  // The close 64° lens at 16:9. Give the near plane the full 5% slack
  // that MapCamera allows between projection matrix updates.
  const lens = new PerspectiveCamera(64, 16 / 9, 2, 60_000);
  vi.stubGlobal('window', new EventTarget());
  const camera = new MapCamera(lens, new EventTarget() as HTMLElement);
  try {
    camera.setView(view, true);
    lens.near /= 0.95;
    lens.updateProjectionMatrix();
    lens.updateMatrixWorld();
    const side = Math.sign(localEye(view, plane).y - aisle);
    const floor = plane.alt + cabinOf(plane.type).decks[level].floor;
    for (const u of [-1, 1]) for (const v of [-1, 1]) {
      const point = new Vector3(u, v, -1).unproject(lens);
      const y = (-point.z - plane.y) * Math.cos(plane.heading) - (point.x - plane.x) * Math.sin(plane.heading);
      expect((y - aisle) * side, plane.type.id).toBeGreaterThan(0.24);
      expect(point.y - floor, plane.type.id).toBeLessThan(1.68);
    }
  } finally {
    camera.dispose();
    vi.unstubAllGlobals();
  }
}

it('never substitutes another flight for the selected aircraft, even when already inside', () => {
  const { sim, dock } = stand(1);
  const other = dock(), plane = dock(AIRCRAFT.A388);
  const pick = { kind: 'aircraft', id: plane.id } as const;
  expect(cabinPreset(sim, 160, null)?.plane).toBe(other);
  expect(cabinPreset(sim, 160, pick)?.plane).toBe(plane);
  const upper = atStand(sim, plane, 160, 1)!;
  expect(cabinPreset(sim, 160, pick, upper)).toEqual({ ...upper, attached: true });
  expect(cabinPreset(sim, 160, { ...pick, id: other.id }, upper)?.level).toBe(0);
  plane.visit.doorsClosed = true;
  expect(cabinPreset(sim, 160, pick, upper)?.level).toBe(1);
  plane.phase = 'taxiOut';
  expect(cabinPreset(sim, 160, pick)?.plane).toBe(plane);
  plane.phase = 'gone';
  expect(cabinPreset(sim, 160, pick)).toBeUndefined();
  expect(cabinPreset(sim, 160, { ...pick, id: 9999 })).toBeUndefined();
  expect(cabinPreset(sim, 160, null)?.plane).toBe(other);
});

it('uses the selected ticket to put Aisle by the row and keep the locker in frame', () => {
  for (const type of Object.values(AIRCRAFT)) {
    const { sim, t, dock } = stand(1), plane = dock(type);
    plane.visit.rotation.paxOut = type.seats;
    const plan = cabinOf(type), outbound = new BoardingCabin(plane.visit, 1, new Rng(42));
    outbound.seated(type.seats, () => t.people.reserveSerial());
    for (const [level, deck] of plan.decks.entries()) {
      const cabin = { plane, level, side: 1, outbound };
      expect(cabinCamera(sim,cabin,'aisle',{kind:'person',serial:-1})).toEqual(cabinCamera(sim,cabin,'aisle'));
      for (const aisle of deck.aisles) for (const bank of [-1,1]) {
        const options = outbound.passengers.filter(({route:{seat}}) =>
          seat.deck===level && seat.aisle===aisle && (seat.y-aisle)*bank>0);
        const passenger = options[Math.floor(options.length/2)];
        const view = cabinCamera(sim,cabin,'aisle',{kind:'person',serial:passenger.party.serial});
        const { seat } = passenger.route;
        const which = type.id+' '+seat.label;
        expect(view.nearLimit,which).toBeLessThan(.04);
        checkAisle(view,plane,level,aisle);
        const from = localEye(view, plane);
        const stop = seat.x+.5*CONFIG.turnaround.cabin.rowOffset;
        expect((from.y-aisle)*bank,which).toBeLessThan(-.35);
        expect(Math.abs(from.x-stop),which).toBeCloseTo(1.79);
        expect(from.x,which).toBeGreaterThan(plan.aft);
        expect(from.x,which).toBeLessThan(plan.door);
        expect(deck.dividers.some(d=>(d.x-from.x)*(d.x-stop)<=0),which).toBe(false);
        const tilt = view.tilt*Math.PI/180, bearing=view.bearing*Math.PI/180;
        const eyeY = view.h!+Math.cos(tilt)*view.distance;
        const lens = new PerspectiveCamera(64,16/9,.035,60_000);
        lens.position.set(view.x-Math.sin(bearing)*Math.sin(tilt)*view.distance,eyeY,
          -view.y+Math.cos(bearing)*Math.sin(tilt)*view.distance);
        lens.lookAt(view.x,view.h!,-view.y);
        lens.updateMatrixWorld();
        const c=Math.cos(plane.heading),s=Math.sin(plane.heading);
        for (const x of [stop-.35,stop+.35]) for (const h of [.68,2.06]) {
          const y=aisle+bank*.29;
          const p=new Vector3(plane.x+x*c-y*s,plane.alt+deck.floor+h,-plane.y-x*s-y*c).project(lens);
          expect(Math.max(Math.abs(p.x),Math.abs(p.y)),which).toBeLessThan(.94);
          expect(p.z,which).toBeLessThan(1);
        }
      }
    }
  }
});

it('keeps the same selected cabin from approach through a remote turn and climb without a bridge', () => {
  const { sim, dock } = stand(0);
  const plane = dock(), pick = { kind: 'aircraft', id: plane.id } as const;
  const view = { x: plane.x, y: plane.y, distance: 6, tilt: 80, bearing: 0 };
  plane.phase = 'approach';
  let room = cabinPreset(sim, 120, pick)!;
  for (const phase of ['approach', 'goAround', 'landing', 'taxiIn', 'parked'] as const) {
    plane.phase = phase;
    room = cabinUnderCamera(sim, 120, view, room)!;
    expect(room.plane).toBe(plane);
    expect(room.seated).toHaveLength(50);
    expect(room.departing).toBe(false);
    expect(nextCabin(sim, 120)).toBeUndefined();
  }
  plane.visit.deplaned = 50;
  plane.visit.boarded = 37;
  plane.visit.doorsClosed = true;
  for (const phase of ['parked', 'pushback', 'starting', 'taxiOut', 'lineUp', 'takeoff', 'climb'] as const) {
    plane.phase = phase;
    room = cabinUnderCamera(sim, 260, view, room)!;
    expect(room.seated).toHaveLength(37);
    expect(room.departing).toBe(true);
    expect(cabinPreset(sim, 260, pick)?.plane).toBe(plane);
  }
  expect(cabinUnderCamera(sim, 260, { ...view, distance: 100 }, room)).toBeUndefined();
  plane.phase = 'gone';
  expect(cabinUnderCamera(sim, 260, view, room)).toBeUndefined();
});

it('transfers the actual occupied seats and outfits across door closure', () => {
  const { sim, dock, t } = stand(1);
  const plane = dock(), v = plane.visit;
  const manifest = new BoardingCabin(v, 1, new Rng(99));
  t.outboundCabins.set(v, manifest);
  v.deplaned = 50;
  v.boarded = 21;
  manifest.seated(v.boarded, () => t.people.reserveSerial());
  const room = cabinPreset(sim, 200, { kind: 'aircraft', id: plane.id })!;
  expect(room.outbound).toBe(manifest);
  v.doorsClosed = true;
  const closed = cabinUnderCamera(sim, 201, cabinCamera(sim, room, 'aisle'), room)!;
  expect(closed.seated).toEqual(manifest.passengers.map(p => ({ seat: p.route.seat, look: p.party.serial, member: p.member })));
});

it('only enters a docked cabin automatically and retains it through small camera movements', () => {
  const { sim, t, dock } = stand(1);
  const a = dock(), b = dock(), c = dock();
  const rng = new Rng(21);
  const arrival = new LandingCabin(a.visit, 1, { due: 208, seconds: 2 }, rng, () => 2, () => t.people.reserveSerial());
  t.inboundCabins.set(a.visit, arrival);
  t.outboundCabins.set(b.visit, new BoardingCabin(b.visit, 1, rng));
  expect(atStand(sim, a, 139)).toBeUndefined();
  expect(cabinOffers(sim, 139.99)).toEqual({ arriving: false, boarding: false });
  expect(cabinOffers(sim, 140)).toEqual({ arriving: true, boarding: true });
  // Time jumps rebuild the simulation and can land on the very same tick.
  expect(cabinOffers(stand(-1).sim, 140)).toEqual({ arriving: false, boarding: false });
  expect(nextCabin(sim, 140, undefined, 'arriving')?.plane).toBe(a);
  expect(nextCabin(sim, 140, a, 'boarding')?.plane).toBe(b);
  expect(nextCabin(sim, 140)?.plane).toBe(a);
  const view = { x: a.x, y: a.y, tilt: 40, bearing: 22, distance: 58 };
  const showing = cabinUnderCamera(sim, 150, view)!;
  expect(showing.plane).toBe(a);
  expect(cabinUnderCamera(sim, 150, { ...view, x: c.x })).toBeUndefined();
  expect(cabinUnderCamera(sim, 150, { ...view, distance: 70 })).toBeUndefined();
  expect(cabinUnderCamera(sim, 150, { ...view, distance: 70 }, showing)?.plane).toBe(a);
  expect(cabinUnderCamera(sim, 150, apronCamera(showing), showing)).toBeUndefined();
  arrival.at = arrival.parties.length;
  expect(cabinOffers(sim, 150)).toEqual({ arriving: false, boarding: true });
  expect(nextCabin(sim, 150, b, 'arriving')).toBeUndefined();
  a.visit.doorsClosed = true;
  expect(cabinUnderCamera(sim, 151, view, showing)).toBeUndefined();
  b.phase = 'pushback';
  expect(nextCabin(sim, 152, undefined, 'boarding')).toBeUndefined();
});

it('keeps all five sights attached to the same cabin on both bridge sides and both decks', () => {
  for (const type of Object.values(AIRCRAFT)) for (const side of [-1, 1]) {
    const { sim, dock } = stand(side), plane = dock(type);
    const plan = cabinOf(type);
    for (const [level, deck] of plan.decks.entries()) {
      const room = atStand(sim, plane, 160, level)!;
      for (const angle of ['door', 'aisle', 'seat', 'cutaway', 'whole'] as const) {
        if (angle === 'door' && level) continue;
        const view = cabinCamera(sim, room, angle);
        const tracking = followLens(sim, room, room, view);
        expect(tracking.distance).toBeLessThan(15);
        expect(tracking.h! + tracking.distance * Math.cos(tracking.tilt * Math.PI / 180) - deck.floor).toBeGreaterThan(3);
        if (angle === 'cutaway') expect(tracking).toEqual(view);
        expect(cabinUnderCamera(sim, 160, view, room)?.level).toBe(level);
        expect(view.distance).toBeGreaterThanOrEqual(3);
        const tilt = view.tilt * Math.PI / 180;
        const h = view.h! + Math.cos(tilt) * view.distance - deck.floor;
        if (angle === 'cutaway' || angle === 'whole') expect(h).toBeGreaterThan(3);
        else if (angle === 'seat') {
          const { y } = localEye(view, plane);
          expect(h).toBeGreaterThan(1.28);
          expect(h).toBeLessThan(1.30);
          expect(deck.wall - Math.abs(y)).toBeCloseTo(0.029);
          expect(view.nearLimit).toBeLessThan(0.04);
        }
        else {
          const { y } = localEye(view, plane);
          expect(h).toBeGreaterThan(1.50);
          expect(h).toBeLessThan(1.75);
          expect(Math.abs(y)).toBeLessThan(deck.wall);
          if (angle === 'door') expect(side * y).toBeLessThan(-1);
          if (angle === 'aisle') checkAisle(view, plane, level, deck.aisles[0]);
        }
      }
    }
  }
});

it('looks through the legroom as someone in the row stands up, without cutting through seat backs', () => {
  const material = new MeshBasicMaterial({ side: DoubleSide });
  for (const type of Object.values(AIRCRAFT)) {
    const { sim, t, dock } = stand(1), plane = dock(type);
    plane.visit.rotation.paxOut = type.seats;
    const outbound = new BoardingCabin(plane.visit, 1, new Rng(42));
    outbound.seated(type.seats, () => t.people.reserveSerial());
    for (const [level, deck] of cabinOf(type).decks.entries()) {
      const meshes = cabinSeats(deck, material);
      for (const aisle of deck.aisles) for (const bank of [-1, 1]) {
        const rows = outbound.passengers.filter(({ route: { seat } }) =>
          seat.deck === level && seat.aisle === aisle && (seat.y - aisle) * bank > 0);
        const rider = rows[Math.floor(rows.length / 2)];
        const { seat } = rider.route;
        rider.atRow = sim.time - rider.bagTime - rider.rowTime / 2;
        const view = cabinCamera(sim, { plane, level, side: 1, outbound }, 'seat');
        rider.atRow = -Infinity;
        const eye = localEye(view, plane);
        const which = type.id + ' ' + seat.label;
        expect(eye.x, which).toBeCloseTo(seat.x + CONFIG.turnaround.cabin.rowOffset);
        expect(Math.sign(eye.y), which).toBe(deck.aisles.length === 1 ? -bank : Math.sign(aisle));
        const h = view.h! - plane.alt - deck.floor + Math.cos(view.tilt * Math.PI / 180) * view.distance;
        const origin = new Vector3(eye.x, h, -eye.y);
        for (const dx of [-0.075, 0, 0.075]) for (const height of [0.88, 1.2, 1.48, 1.635]) {
          const target = new Vector3(eye.x + dx, height, -aisle).sub(origin);
          const length = target.length();
          expect(new Raycaster(origin, target.normalize(), 0, length).intersectObjects(meshes).length, which).toBe(0);
        }
      }
    }
  }
});

it('keeps the Aisle eye clear as aft-bound passengers walk past it', () => {
  for (const type of Object.values(AIRCRAFT)) for (const side of [-1, 1]) {
    const { sim, t, dock } = stand(side), plane = dock(type);
    const aftSeat = cabinOf(type).seats.filter(s => s.deck === 0).at(-1)!;
    plane.visit.rotation.paxOut = 1;
    const outbound = new BoardingCabin(plane.visit, side, new Rng(42), [aftSeat]);
    const id = t.people.add(ROLE.passenger, 0, 0, 0, 1.2, 0, 0, 1);
    outbound.admit(t.people, id);
    outbound.receive(t.people, id);
    const rider = outbound.passengers[0];
    const level = rider.route.seat.deck;
    const cabin = { plane, level, side, outbound };
    const aisle = rider.route.legs.at(-1)!;
    rider.previous = rider.distance = aisle.start;
    const view = cabinCamera(sim, cabin, 'aisle');
    checkAisle(view, plane, level, rider.route.seat.aisle);
    const eye = localEye(view, plane);
    let nearest = Infinity;
    for (let tick = 0; tick < 32; tick++) {
      sim.time += 0.5;
      outbound.advance(sim.time, 0.5);
      cabinWalk(cabin, t.people, sim.time, 1, p => {
        nearest = Math.min(nearest, Math.hypot(p.x - eye.x, p.y - eye.y));
      });
    }
    expect(nearest, type.id).toBeGreaterThan(0.4);
    expect(nearest, type.id).toBeLessThan(0.7);
  }
});

it('looks into a shelf in use from across its own aisle, including the centre bank', () => {
  for (const type of Object.values(AIRCRAFT)) for (const side of [-1, 1]) {
    const { sim, t, dock } = stand(side), plane = dock(type);
    plane.visit.rotation.paxOut = type.seats;
    const outbound = new BoardingCabin(plane.visit, side, new Rng(42));
    outbound.seated(type.seats, () => t.people.reserveSerial());
    for (const [level, deck] of cabinOf(type).decks.entries()) {
      const cabin = { plane, level, side, outbound };
      const eye = () => localEye(cabinCamera(sim, cabin, 'cutaway'), plane);
      expect(Math.sign(eye().y)).toBe(side);
      for (const aisle of deck.aisles) for (const bank of [-1, 1]) {
        const rider = outbound.passengers.find(({ route: { seat } }) =>
          seat.deck === level && seat.aisle === aisle && (seat.y - aisle) * bank > 0)!;
        rider.bagTime = 4;
        rider.atRow = sim.time - 2;
        expect((eye().y - aisle) * bank, type.id + ' ' + rider.route.seat.label).toBeLessThan(0);
        rider.atRow = -Infinity;
      }
    }
  }
});
