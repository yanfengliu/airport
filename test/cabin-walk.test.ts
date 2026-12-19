import { expect, it } from 'vitest';
import { InstancedMesh, Matrix4, ShaderLib, Vector3, type Material, type WebGLRenderer } from 'three';
import { claimPalm } from '../src/render/models/claim-motion.ts';
import { carryOnModel, CHECKED_STYLES, pulledGrip } from '../src/render/models/luggage.ts';
import { PeopleLayer, CHILD } from '../src/render/dynamic/people-layer.ts';
import { cabinOf } from '../src/shared/cabin.ts';
import { turningParty, memberOnTurn } from '../src/render/dynamic/bridge-formation.ts';
import { posedVertices } from './helpers/posed.ts';
import { Aircraft } from '../src/sim/airside/aircraft.ts';
import type { Visit } from '../src/sim/airside/flights.ts';
import { AIRCRAFT, AIRLINES } from '../src/sim/fleet.ts';
import { Rng } from '../src/sim/rng.ts';
import { BoardingCabin, LandingCabin } from '../src/sim/terminal/cabin-traffic.ts';
import { cabinWalk, type OpenCabin } from '../src/sim/terminal/cabin-walk.ts';
import { BRIDGE_FILE_SPACING, BRIDGE_FLOW, People, ROLE } from '../src/sim/terminal/people.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const models = loadModelsFromDisk(['traveller-92f20c', CHILD, 'spinner-suitcase-1a55f1']);
const type = AIRCRAFT.A320, room = cabinOf(type);
const path = [9, 0.6, 0].map(d => ({ x: room.door, y: room.radius + d, height: room.decks[0].floor }));

it('keeps the case in the same palm on the same stride across either boarding door', () => {
  const cast = loadModelsFromDisk(['business-flyer', 'traveller-92f20c', ...CHECKED_STYLES]);
  const layer = new PeopleLayer(256, cast), at = new Matrix4();
  layer.floors = [false, false, false];
  const styles = new Set<string>(), rigs = new Set<string>();
  const point = new Vector3();
  let toe = 0, heel = 0;
  let crossing = 0, maxError = 0, step = 0, tail = 0, entry = Infinity;
  for (const side of [-1, 1]) for (const serial of [1, 5, 8, 10, 11, 14]) {
    const people = new People(2, [], () => 0);
    const visit = { id: 1, rotation: { type: type.id, paxOut: 1 } } as Visit;
    const plane = new Aircraft(3, visit, type, AIRLINES[0]);
    const board = new BoardingCabin(visit, side, new Rng(42));
    const id = people.add(ROLE.passenger, 1, 0, 0, 1.25, 4, 0, 1, serial);
    people.cabinLuggage[id] = 1;
    board.admit(people, id);
    people.followBridge(id, [4.75, 0.6, 0].map(d => ({
      x: room.door, y: side * (room.radius + d), height: room.decks[0].floor,
    })), BRIDGE_FLOW.boarding);
    let previous: Vector3 | undefined, wasInside = false;
    for (let now = 0.5; now <= 4.5; now += 0.5) {
      people.step(now, 0.5, 0, 1);
      if (!people.bridge[id]) break;
      for (let j = 0; j < 12; j++) {
        const alpha = j / 12;
        layer.update(people, alpha, 10, room.door, 0, now - 0.5 + alpha * 0.5, { plane, level: 0, outbound: board });
        const bodies: InstancedMesh[] = [], bags: InstancedMesh[] = [];
        layer.group.traverseVisible(o => {
          if (!(o instanceof InstancedMesh) || !o.count) return;
          if (/^(passage|aisle|crowd)-/.test(o.name)) bodies.push(o);
          if (o.userData.caseIds?.length) bags.push(o);
        });
        expect(bodies).toHaveLength(1);
        expect(bags).toHaveLength(1);
        const actor = bodies[0], name = actor.name.slice(actor.name.indexOf('-') + 1), style = bags[0].userData.modelId;
        rigs.add(name);
        styles.add(style);
        actor.getMatrixAt(0, at);
        const frame = actor.geometry.getAttribute('look').getX(0);
        // Read the fitted pose and the moving handle, including the blend
        // into the short stride on the last part of the bridge.
        const material = actor.material as Material;
        const shader = { ...ShaderLib.lambert, uniforms: {} } as Parameters<Material['onBeforeCompile']>[0];
        material.onBeforeCompile(shader, {} as WebGLRenderer);
        const live = { ...cast.get(name)!, poses: shader.uniforms.uPoses.value.image.data };
        const wrist = claimPalm(live, frame, 1, new Vector3()).applyMatrix4(at);
        const z = at.elements[14], distance = room.radius + side * z, inside = distance >= -0.0001;
        // The full bridge stride can kick the heels of the person
        // ahead. Measure the two extremes as the file approaches.
        if (distance > -3.15 && distance < -2.3) {
          for (const v of posedVertices(live, frame, at)) if (v.bone >= 14 && v.bone <= 21) {
            toe = Math.max(toe, side * (v.at.z - z));
            heel = Math.max(heel, side * (z - v.at.z));
          }
        }
        bags[0].getMatrixAt(0, at);
        // Only the shell crossing the following passenger's footpath
        // limits their next step. A tilted case farther out is clear.
        if (distance < 0) {
          const xyz = bags[0].geometry.getAttribute('position');
          for (let i = 0; i < xyz.count; i++) {
            point.fromBufferAttribute(xyz, i).applyMatrix4(at);
            if (Math.abs(point.x - room.door) < 0.20 && point.y - room.decks[0].floor < 0.56) {
              tail = Math.max(tail, side * (z - point.z));
              entry = Math.min(entry, distance);
            }
          }
        }
        if (Math.abs(room.radius + side * at.elements[14]) < 0.4) {
          // The roller is still in the opening even after its owner has
          // stepped inside. Sweep its full width past both jambs.
          const geometry = bags[0].geometry;
          if (!geometry.boundingBox) geometry.computeBoundingBox();
          const bounds = geometry.boundingBox!.clone().applyMatrix4(at);
          expect(Math.max(bounds.max.x - room.door, room.door - bounds.min.x)).toBeLessThan(0.35);
        }
        const item = carryOnModel(cast.get(style)!);
        const retract = bags[0].geometry.getAttribute('retract')?.getX(0) ?? 0;
        const grip = pulledGrip(item, new Vector3()).lerp(new Vector3(...item.info.grip!), retract).applyMatrix4(at);
        maxError = Math.max(maxError, grip.distanceTo(wrist));
        if (previous && inside && !wasInside) {
          step = Math.max(step, previous.distanceTo(grip));
          crossing++;
        }
        previous = grip;
        wasInside = inside;
      }
    }
  }
  expect(toe).toBeGreaterThan(0.2);
  expect(toe + heel).toBeLessThan(BRIDGE_FILE_SPACING);
  expect(entry).toBeGreaterThan(-1.12);
  expect(tail).toBeGreaterThan(0.4);
  expect(tail).toBeLessThan(0.54);
  expect(crossing).toBe(12);
  expect(rigs.size).toBe(2);
  expect(styles.size).toBe(3);
  expect(maxError).toBeLessThan(0.002);
  expect(step).toBeLessThan(0.09);
});

it('keeps companions in file until both have cleared the bridge cab', () => {
  const p = new People(2, [], () => 0);
  const id = p.add(ROLE.passenger, 0, 0, 0, 1, 0, 0, 2);
  p.followBridge(id, path, BRIDGE_FLOW.arriving);
  for (let t = 0.5; t <= 3.5; t += 0.5) p.step(t, 0.5, 0, 1);
  const turn = turningParty(p, id, p.x[id], p.y[id], 1)!;
  const first = memberOnTurn(turn, 0, 2), next = memberOnTurn(turn, 1, 2);
  expect(first.x).toBeCloseTo(next.x, 5);
  expect(first.y - next.y).toBeCloseTo(BRIDGE_FILE_SPACING, 5);
});

for (const size of [1, 2, 3, 4]) for (const inbound of [true, false]) {
  it(`draws all ${size} members exactly once throughout an interpolated ${inbound ? 'arrival' : 'departure'}`, () => {
    const r = new Rng(42);
    const people = new People(2, [], () => 0);
    const visit = { id: 1, rotation: { type: type.id, paxIn: size, paxOut: size }, deplaned: 0 } as Visit;
    const plane = new Aircraft(3, visit, type, AIRLINES[0]);
    const cabin: OpenCabin = { plane, level: 0 };
    const layer = new PeopleLayer(256, models);
    layer.floors = [false, false, false];
    const door = { due: 0, seconds: 2 };
    const arrive = new LandingCabin(visit, 1, door, r, () => size, () => people.reserveSerial());
    const board = new BoardingCabin(visit, 1, r);
    const party = arrive.release(door, 0);
    const id = people.add(ROLE.passenger, 1, 0, 0, 1.25, 4, 0, size, party.serial);
    // Match real terminal bridge setup: arriving party's roller count comes from LandingCabin.
    const expectedBags = inbound ? party.bags : 1;
    people.cabinLuggage[id] = expectedBags;
    if (inbound) {
      cabin.inbound = arrive;
      party.person = id;
    } else {
      cabin.outbound = board;
      board.admit(people, id);
    }
    people.followBridge(id, path, inbound ? BRIDGE_FLOW.arriving : BRIDGE_FLOW.boarding);
    let crossing = 0, moved = 0;
    for (let now = 0.5; now <= 14; now += 0.5) {
      people.step(now, 0.5, 0, 1);
      if (!people.bridge[id]) {
        if (inbound) break;
        if (people.alive[id]) {
          board.receive(people, id);
          people.remove(id);
        }
        board.advance(now, 0.5);
      }
      for (const alpha of [0, 0.1, 0.35, 0.66, 0.98, 1]) {
        const time = now - 0.5 + alpha * 0.5;
        let inside = 0;
        cabinWalk(cabin, people, time, alpha, p => { inside++; if (p.distance > 0.01) moved++; });
        if (inside && inside < size) crossing++;
        layer.update(people, alpha, 10, room.door, 0, time, cabin);
        const seen = layer.drawnPeople(), bags = layer.drawnBags();
        expect(seen.count, String(now) + '/' + alpha).toBe(size);
        expect(new Set(seen.serial.slice(0, size))).toEqual(new Set([party.serial]));
        expect(bags.count).toBe(expectedBags);
        if (expectedBags) expect(bags.id[0]).toBe(-(party.serial * 8 + 1));
      }
    }
    if (size > 1) expect(crossing).toBeGreaterThan(0);
    if (!inbound || size > 1) expect(moved).toBeGreaterThan(0);
    if (!inbound) {
      // The only slot can already be in use by someone completely unrelated.
      expect(people.add(ROLE.passenger, 0, 0, 0, 1, 0, 0)).toBe(id);
      for (let now = 14.5; now < 180; now += 0.5) board.advance(now, 0.5);
      const seats: number[] = [];
      cabinWalk(cabin, people, 180, 1, p => {
        expect(p.rise).toBe(0);
        expect(p.x).toBe(p.rider.route.seat.x);
        expect(p.y).toBeCloseTo(p.rider.route.seat.y);
        expect(p.rider.party.serial).not.toBe(people.serial[id]);
        seats.push(p.rider.route.seat.index);
      });
      expect(new Set(seats).size).toBe(size);
    }
    layer.update(people, 1, 10);
    expect(layer.group.getObjectByName('cabin-travellers')!.visible).toBe(false);
  });
}

it('keeps a stagger down the tunnel and rolls through the swivel without a heading snap', () => {
  // A right-angle approach to a 3.2 m cab and a short sill plate.
  for (const flow of [BRIDGE_FLOW.arriving, BRIDGE_FLOW.boarding]) for (const side of [-1, 1]) {
    const p = new People(4, [], () => 0);
    const id = p.add(ROLE.passenger, 0, 0, 0, 1, 0, 0, 4);
    p.cabinLuggage[id] = 2;
    const points = [[20, 0], [1.08, 0], [0, 0], [0, 3.2], [0, 3.8]];
    p.followBridge(id, points.map(([x, y]) => ({ x, y: side * y, height: 3 })), flow);
    let open = 0, swivel = 0, maxYaw = 0, maxSpeed = 0;
    const last = new Map<number, ReturnType<typeof memberOnTurn>>();
    for (let t = 0.5; t < 27 && p.bridge[id]; t += 0.5) {
      p.step(t, 0.5, 0, 1);
      if (!p.bridge[id]) break;
      for (let j = 0; j < 10; j++) {
        const a = j / 10, x = p.px[id] + a * (p.x[id] - p.px[id]), y = p.py[id] + a * (p.y[id] - p.py[id]);
        const group = turningParty(p, id, x, y, a);
        if (!group) continue;
        const walkers = Array.from({ length: 4 }, (_, m) => memberOnTurn(group, m, 4));
        if (x > 7 && x < 12) {
          // The case of the second adult trails to the right. Keep
          // the first child on that adult's left and clear of the case.
          const [lead, adult, child] = walkers;
          const left = (q: typeof lead) => (q.y - adult.y) * Math.cos(adult.face);
          expect(left(lead)).toBeLessThan(-0.55);
          expect(left(child)).toBeGreaterThan(-0.08);
          open++;
        }
        for (const [m, q] of walkers.entries()) {
          const prev = last.get(m);
          if (prev && Math.hypot(q.x, q.y) < 1.5) {
            const yaw = q.face - prev.face;
            maxYaw = Math.max(maxYaw, Math.abs(Math.atan2(Math.sin(yaw), Math.cos(yaw))));
            maxSpeed = Math.max(maxSpeed, 20 * Math.hypot(q.x - prev.x, q.y - prev.y));
            swivel++;
          }
          last.set(m, q);
        }
      }
    }
    expect(open).toBeGreaterThan(90);
    expect(swivel).toBeGreaterThan(140);
    expect(maxYaw).toBeLessThan(0.08);
    expect(maxSpeed).toBeLessThan(1.65);
  }
});
