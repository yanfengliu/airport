import * as THREE from 'three';
import { expect, it } from 'vitest';
import { cabinOf } from '../src/shared/cabin.ts';
import { CabinRoom } from '../src/render/models/cabin-room.ts';
import { overheads, SHELF } from '../src/render/models/cabin-bin.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';

it.each(Object.values(AIRCRAFT))('keeps the entrance, aisles and sightlines clear in the $id cabin', type => {
  const cabin = cabinOf(type), { door, radius } = cabin;
  const ray = new THREE.Raycaster();
  for (const [level, deck] of cabin.decks.entries()) {
    for (const side of [1, -1]) {
      const room = new CabinRoom(type, side, level);
      const group = room.group;
      group.updateMatrixWorld(true);
      const meshes: THREE.Mesh[] = [];
      group.traverse(m => { if (m instanceof THREE.Mesh) meshes.push(m); });
      const floor = deck.floor;
      const through = (x: number, y: number, h: number, dx: number, dy: number, dh: number) => {
        ray.set(new THREE.Vector3(x, floor + h, -y), new THREE.Vector3(dx, dh, -dy));
        return ray.intersectObjects(meshes.filter(o => o.visible), false)[0];
      };
      room.reveal(new THREE.Vector3(door, floor + 1.6, 0));
      expect(group.getObjectByName('cabin-ceiling')?.visible).toBe(true);
      const bins = group.children.filter(o => o.name === 'cabin-bins');
      expect(bins).toHaveLength(2);
      const centre = group.children.filter(o => o.name === 'cabin-central-bins');
      expect(centre).toHaveLength(deck.aisles.length === 2 ? 2 : 0);
      for (const bin of bins) expect(new THREE.Box3().setFromObject(bin).min.y - floor).toBeGreaterThan(1.679);
      // Check the actual cart fronts and retaining tabs on both sides of
      // the crew door, and the space where service staff would stand.
      const width = deck.wall - 0.459;
      const count = Math.floor((width - 0.02) / (0.301 + 0.013));
      expect(count).toBeGreaterThanOrEqual(2);
      for (let i = 0; i < count; i++) {
        const y = side * (0.459 + (i + 0.5) * (width - 0.02) / count);
        for (const [h, inset] of [[0.60, 0.493], [1.023, 0.547]]) {
          const hit = through(door, y, h, 1, 0, 0);
          expect(hit.object.name).toBe('cabin-service');
          expect(cabin.fore - hit.point.x).toBeCloseTo(inset, 3);
          expect(hit.distance).toBeGreaterThan(0.65);
        }
      }
      expect(cabin.fore - through(door, 0, 0.93, 1, 0, 0).point.x).toBeLessThan(0.16);
      if (!level) {
        for (const x of [door - 0.50, door, door + 0.50]) {
          for (const h of [0.01, 1.2, 1.97]) {
            expect(through(x, 0, h, 0, side, 0)).toBeUndefined();
            expect(through(x, 0, h, 0, -side, 0).distance).toBeLessThanOrEqual(radius + 0.1);
          }
        }
        expect(through(door, side * radius, 0.1, 0, 0, -1).distance).toBeCloseTo(0.10, 2);
      }
      for (const aisle of deck.aisles) {
        for (const edge of [-0.252, 0, 0.252]) {
          for (const h of [0.12, 0.62, 1.20, 1.67, 1.92]) {
            const hit = through(door - 0.4, aisle + edge, h, -1, 0, 0);
            expect(hit.point.x, hit.object.name).toBeLessThan(deck.seats.at(-1)!.x - 0.21);
          }
        }
      }
      room.reveal(new THREE.Vector3(door, floor + 5, -side * 6));
      expect(group.getObjectByName('cabin-ceiling')?.visible).toBe(false);
      expect(group.children.filter(o => o.name === 'cabin-wall' && o.visible)).toHaveLength(1);
      room.dispose();
    }
  }
});

it.each([AIRCRAFT.A320, AIRCRAFT.B77W, AIRCRAFT.A388])('fits the raised $id lid between the case and ceiling fixtures', type => {
  const cabin = cabinOf(type);
  for (const [level, deck] of cabin.decks.entries()) {
    const room = new CabinRoom(type, 1, level);
    const lamps = (room.group.getObjectByName('cabin-ceiling') as THREE.Mesh).geometry.getAttribute('position');
    const { lockers } = overheads(cabin, level);
    const fore = Math.max(...lockers.map(b => b.x + b.length / 2));
    let low = Infinity, high = -Infinity, throat = Infinity, raised = 0;
    // Include the diffuser, vents and joints over the moving panel. The
    // entrance signs are forward of this run and have their own checks.
    for (let j = 0; j < lamps.count; j++) {
      if (lamps.getX(j) > fore || !deck.aisles.some(y => Math.abs(lamps.getZ(j) + y) < SHELF.front)) continue;
      low = Math.min(low, lamps.getY(j));
    }
    room.reveal(new THREE.Vector3(cabin.door, deck.floor + 1.5, 0));
    for (const box of lockers) room.lockers.open(box.seats[0], 1);
    const transform = new THREE.Matrix4(), point = new THREE.Vector3();
    for (const bank of room.lockers.groups) {
      const doors = bank.getObjectByName('locker-doors') as THREE.InstancedMesh;
      const vertices = doors.geometry.getAttribute('position');
      for (let i = 0; i < doors.count; i++) {
        doors.getMatrixAt(i, transform);
        // With a horizontal lid the latch is uppermost and the skin is
        // closest to the entering roller. Both include the hinge offset.
        expect(Math.abs(transform.elements[6])).toBeCloseTo(1, 6);
        for (let j = 0; j < vertices.count; j++) {
          point.fromBufferAttribute(vertices, j).applyMatrix4(transform);
          high = Math.max(high, point.y);
          throat = Math.min(throat, point.y);
        }
        raised++;
      }
    }
    expect(raised).toBe(lockers.length);
    expect(raised).toBeGreaterThan(10);
    expect(Number.isFinite(low)).toBe(true);
    expect(low - high).toBeGreaterThan(0.001);
    // Keep the lower bound used for the full bag sweep in bin-lift.
    expect(throat).toBeGreaterThanOrEqual(SHELF.hinge - 0.016);
    room.dispose();
  }
});

it('retains the active cutaway shelf, then restores the correct closed doors when the eye returns', () => {
  const room = new CabinRoom(AIRCRAFT.A320, 1, 0);
  const { floor, seats } = room.deck;
  const near = new THREE.Vector3(1, floor + 1.65, 0);
  room.reveal(near);
  const bank = room.group.getObjectByName('cabin-bins')!;
  const doors = bank.getObjectByName('locker-doors') as THREE.InstancedMesh;
  const shelves = bank.getObjectByName('locker-shelves') as THREE.InstancedMesh;
  const target = seats.find(s => s.label === '14F')!;
  const saved = [doors, shelves].map(m => m.instanceMatrix.array.slice());
  const count = doors.count;
  const ray = new THREE.Raycaster(new THREE.Vector3(target.x + 0.325, 1.887, 0), new THREE.Vector3(0, 0, 1));
  doors.updateMatrix();
  expect(ray.intersectObject(doors, false).length).toBeGreaterThan(0);
    room.lockers.inspect(target);
    expect(ray.intersectObject(doors, false)).toHaveLength(0);
    expect(doors.count).toBe(count - 1);
    expect(shelves.count).toBe(count);
    expect(room.lockers.accessible(target)).toBe(true);
    room.reveal(near);
    expect(doors.count).toBe(count);
    expect(doors.instanceMatrix.array).toEqual(saved[0]);
    expect(room.lockers.accessible(target)).toBe(false);
  room.lockers.open(target, 1);
    room.lockers.inspect(target);
    expect(doors.count).toBe(count);
  expect(ray.intersectObject(doors, false)).toHaveLength(0);
  expect(room.lockers.accessible(target)).toBe(true);
  room.reveal(new THREE.Vector3(1, floor + 5, 8));
  expect(doors.count).toBe(0);
  room.lockers.open(target, 1);
  room.lockers.open(target, 0.5);
  expect(doors.count).toBe(1);
  expect(ray.intersectObject(doors, false)).toHaveLength(0);
  expect(ray.intersectObject(shelves, false)[0].point.z).toBeGreaterThan(0.9);
  room.reveal(near);
  expect(room.lockers.accessible(target)).toBe(false);
  for (const [i, part] of [doors, shelves].entries()) {
    expect(part.count).toBe(count);
    expect(part.instanceMatrix.array).toEqual(saved[i]);
  }
  room.dispose();
});

it('keeps the row marker readable from eye level during the full swing of the door', () => {
  const type = AIRCRAFT.B77W, room = new CabinRoom(type, 1, 0);
  const ray = new THREE.Raycaster(), eye = new THREE.Vector3(), point = new THREE.Vector3();
  room.group.updateMatrixWorld(true);
  const banks = overheads(cabinOf(type), 0).lockers.filter(b => b.row === 14);
  expect(banks).toHaveLength(4);
  for (const box of banks) {
    eye.set(box.x + 0.32, room.deck.floor + 1.55, -box.aisle);
    // The coloured dividing stroke separates row number and seat letters.
    const split = (0.058 - (box.centre ? 2 : 4) * 0.026) / 2 - 0.003;
    point.set(box.x + split * box.side, room.deck.floor + SHELF.floor - 0.0125,
      -box.aisle - box.side * (SHELF.front - 0.013));
    ray.set(eye, point.clone().sub(eye).normalize());
    for (const fraction of [0, 0.05, 0.3, 0.7, 1]) {
      room.reveal(eye);
      room.lockers.open(box.seats[0], fraction);
      const hit = ray.intersectObjects(room.lockers.groups)[0];
      expect(hit.point.distanceTo(point)).toBeLessThan(0.0001);
      const colour = (hit.object as THREE.Mesh).geometry.getAttribute('color');
      expect(colour.getY(hit.face!.a)).toBeGreaterThan(0.7);
    }
  }
  room.dispose();
});

it('reveals the complete bank behind the selected aisle without hiding the other aisle in plan', () => {
  for (const [type, level] of [[AIRCRAFT.B789, 0], [AIRCRAFT.A388, 1]] as const) {
    const room = new CabinRoom(type, 1, level);
    const { floor, aisles, seats } = room.deck;
    const banks = room.lockers.groups.filter(g => g.name === 'cabin-central-bins');
    expect(banks).toHaveLength(2);
    for (const aisle of aisles) {
      const eye = new THREE.Vector3(0, floor + 4.5, -Math.sign(aisle) * 8);
      const target = seats.find(s => s.aisle === aisle && Math.abs(s.y) < Math.abs(aisle))!;
      const active = () => banks.filter(g => (g.getObjectByName('locker-doors') as THREE.InstancedMesh).count);
      room.reveal(eye, -aisle);
      room.lockers.open(target, 0.8);
      expect(active()).toHaveLength(1);
      const [shown] = active();
      expect(shown.children.every(o => o.visible)).toBe(true);
      for (const part of shown.children) if (part instanceof THREE.InstancedMesh) {
        expect(part.count).toBeGreaterThan(1);
        expect(part.count).toBe(part.instanceMatrix.count);
      }
      room.reveal(eye, aisle);
      expect(active()).toHaveLength(0);
      room.reveal(eye, 0);
      expect(active()).toHaveLength(0);
      eye.y = floor + 12;
      room.reveal(eye, 0);
      for (const bank of room.lockers.groups) {
        expect((bank.getObjectByName('locker-shelves') as THREE.InstancedMesh).count).toBe(0);
      }
    }
    room.dispose();
  }
});
