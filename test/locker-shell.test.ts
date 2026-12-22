import { Box3, InstancedMesh, Matrix4, MeshBasicMaterial, Object3D, Ray, Raycaster, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { binLift } from '../src/render/models/bin-lift.ts';
import { CabinLockers } from '../src/render/models/cabin-lockers.ts';
import { CHECKED_STYLES, personalStyle, travelModel } from '../src/render/models/luggage.ts';
import { overheads, SHELF } from '../src/shared/cabin-overheads.ts';
import { cabinOf } from '../src/shared/cabin.ts';
import { CONFIG } from '../src/sim/config.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const cabin = cabinOf(AIRCRAFT.A320);
const row = overheads(cabin, 0).lockers.filter(b => b.row === 14);
const instances = (bank: Object3D, name: string) => bank.getObjectByName('locker-' + name) as InstancedMesh;
const pose = (m: InstancedMesh, index = 0) => {
  const at = new Matrix4();
  m.getMatrixAt(index, at);
  return at;
};

it('pins the telescoping stays to the moving lid and fixed cheek through both mirrored sweeps', () => {
  const lockers = new CabinLockers(cabin, 0, new MeshBasicMaterial());
  expect(row).toHaveLength(2);
  for (const [i, box] of row.entries()) {
    const bank = lockers.groups[i];
    const doors = instances(bank, 'doors'), flags = instances(bank, 'flags');
    const barrels = instances(bank, 'barrels'), rods = instances(bank, 'rods');
    const along = new Vector3(0, 0, 1), down = new Vector3(0, -1, 0);
    const eye = new Vector3(box.x, 5, 0);
    // Seek in both directions. Reports from two owners of a shared bay
    // should extend the same mechanism once, to the wider opening.
    for (const step of [1, 25, 50, 75, 100, 62, 9]) {
      lockers.reveal(eye, eye.y, 0);
      lockers.open(box.seats[0], step / 200);
      lockers.open(box.seats[1], step / 100);
      for (const part of [doors, flags, barrels, rods]) expect(part.count).toBe(1);
      const door = pose(doors), barrel = pose(barrels), rod = pose(rods);
      expect(pose(flags).elements).toEqual(door.elements);
      expect(down.clone().transformDirection(door).y).toBeCloseTo(-Math.cos(step * Math.PI / 200), 6);
      const pin = new Vector3(0, -0.106, -box.side * 0.010).applyMatrix4(door);
      const foot = new Vector3(box.x, SHELF.hinge - 0.27, -box.aisle - box.side * (SHELF.front + 0.236));
      expect(new Vector3().setFromMatrixPosition(rod).distanceTo(pin)).toBeLessThan(1e-6);
      expect(new Vector3().setFromMatrixPosition(barrel).distanceTo(foot)).toBeLessThan(1e-6);
      const axis = pin.clone().sub(foot).normalize();
      expect(along.clone().transformDirection(barrel).dot(axis)).toBeCloseTo(1, 6);
      expect(along.clone().transformDirection(rod).dot(axis)).toBeCloseTo(-1, 6);
      const reach = (m: InstancedMesh) => m.geometry.boundingBox!.max.z;
      expect(pin.distanceTo(foot)).toBeGreaterThan(reach(barrels));
      expect(pin.distanceTo(foot)).toBeLessThan(reach(barrels) + reach(rods) - 0.02);
    }
    lockers.reveal(new Vector3(box.x, 1.55, 0), 1.55, 0);
    expect(doors.count).toBe(doors.instanceMatrix.count);
    for (const part of [flags, barrels, rods]) expect(part.count).toBe(0);
  }
});

it('connects a cut bay to the surviving wall and exposes the roller when looking through the removed wall', () => {
  const lockers = new CabinLockers(cabin, 0, new MeshBasicMaterial());
  const box = row[0], bank = lockers.groups[0];
  const mounts = instances(bank, 'mounts'), backs = instances(bank, 'backs'), doors = instances(bank, 'doors');
  const beam = bank.getObjectByName('locker-cut-beam')!;
  const channel = bank.getObjectByName('locker-channel')!;
  const reveal = (height: number, z: number) => {
    lockers.reveal(new Vector3(box.x, height, z), height, 0);
    lockers.open(box.seats[0], 1);
    bank.updateMatrixWorld(true);
  };
  reveal(5, 0);
  expect(channel.visible).toBe(true);
  expect(mounts.count).toBe(1);
  expect(backs.count).toBe(1);
  expect(beam.visible).toBe(false);
  const wall = cabin.decks[0].wall;
  const bracket = mounts.geometry.boundingBox!.clone().applyMatrix4(pose(mounts));
  expect(bracket.max.z).toBeCloseTo(wall, 5);
  expect(bracket.min.z).toBeCloseTo(SHELF.back - box.aisle, 5);
  const raised = pose(doors);
  reveal(2.7, wall + 1.5);
  expect(channel.visible).toBe(false);
  expect(beam.visible).toBe(true);
  expect(mounts.count + backs.count).toBe(0);
  expect(pose(doors).elements).toEqual(raised.elements);
  const behind = new Raycaster(new Vector3(box.x, 2, wall + 1.5), new Vector3(0, 0, -1), 0, wall + 1);
  const visible: Object3D[] = [];
  bank.traverseVisible(node => visible.push(node));
  expect(behind.intersectObjects(visible, false)).toHaveLength(0);
  // Looking out through the windows from an actual seat restores the full
  // banks and leaves the very same door open, at its original position.
  reveal(1.37, -wall + 0.3);
  expect(beam.visible || channel.visible).toBe(false);
  expect(doors.count).toBe(doors.instanceMatrix.count);
  expect([...Array(doors.count).keys()].map(i => pose(doors, i).elements)).toContainEqual(raised.elements);
});

it('reveals just the cut beams belonging to the doors in motion and recovers after a seek', () => {
  const material = new MeshBasicMaterial();
  const lockers = new CabinLockers(cabin, 0, material);
  const [a, b] = overheads(cabin, 0).lockers.filter(l => l.side === row[0].side);
  const bank = lockers.groups[0];
  const beam = instances(bank, 'cut-beam'), door = instances(bank, 'doors');
  const weight = beam.geometry.getAttribute('reveal');
  const eye = new Vector3(a.x, 2.8, 5);
  lockers.reveal(eye, 2.8, 0);
  lockers.open(a.seats[0], .32);
  lockers.open(b.seats[0], .01);
  expect(beam.count).toBe(2);
  expect(beam.material).not.toBe(material);
  expect(door.geometry.getAttribute('reveal')).toBe(weight);
  expect(weight.getX(0)).toBeCloseTo(.5);
  expect(weight.getX(1)).toBeLessThan(.001);
  for (const [i, box] of [a,b].entries()) {
    const bounds = beam.geometry.boundingBox!.clone().applyMatrix4(pose(beam, i));
    expect(bounds.min.x).toBeCloseTo(box.x - box.length/2, 5);
    expect(bounds.max.x).toBeCloseTo(box.x + box.length/2, 5);
  }
  lockers.open(b.seats[0], .83);
  expect(beam.count).toBe(2);
  expect(weight.getX(1)).toBe(1);
  lockers.reveal(eye, 2.8, 0);
  lockers.inspect(a.seats[0]);
  expect(beam.count).toBe(1);
  expect(weight.getX(0)).toBe(1);
  lockers.reveal(new Vector3(0,1.6,0), 1.6, 0);
  expect(beam.count).toBe(0);
  expect(door.material).toBe(material);
  lockers.dispose();
});

it('keeps a 4 mm gap between every roller and both moving stays at the shortest three-place pitch', () => {
  const lockers = new CabinLockers(cabin, 0, new MeshBasicMaterial());
  const models = loadModelsFromDisk(CHECKED_STYLES);
  const styles = new Set(Array.from({ length: 64 }, (_, i) => personalStyle(-i - 1)));
  const { bySeat, lockers: boxes } = overheads(cabin, 0);
  const eye = new Vector3(0, 5, 0), lift = new Matrix4(), bounds = new Box3();
  const ray = new Ray(), point = new Vector3(), tip = new Vector3();
  let samples = 0;
  for (const [i, bank] of lockers.groups.entries()) {
    const barrel = instances(bank, 'barrels'), rod = instances(bank, 'rods');
    const { max } = barrel.geometry.boundingBox!;
    const radius = max.y, offset = max.x - radius;
    const box = boxes.filter(b => b.side === row[i].side && b.seats.length === 3)
      .sort((a, b) => a.length - b.length)[0];
    expect(box.length).toBeCloseTo(0.752, 5);
    const pad = new Vector3(radius * box.length, radius, radius).addScalar(0.004);
    for (const seat of box.seats) for (const style of styles) for (const inbound of [false, true]) {
      const stop = seat.x + CONFIG.turnaround.cabin.rowOffset;
      const roller = travelModel(models, style, -1)!;
      roller.geometry.computeBoundingBox();
      // Project actual attachment points into the lift's aisle coordinates.
      const end = (mesh: InstancedMesh, sign: number, out: Vector3) => {
        out.set(sign * offset, 0, 0).applyMatrix4(pose(mesh));
        out.set(-box.side * (out.x - stop), out.y, -box.side * (out.z + box.aisle));
      };
      for (let t = 0; t <= 500; t++) {
        const { open } = binLift(lift, roller, bySeat.get(seat)!, stop, inbound, t / 500, 0);
        if (!open) continue;
        lockers.reveal(eye, eye.y, 0);
        lockers.open(seat, open);
        bounds.copy(roller.geometry.boundingBox!).applyMatrix4(lift).expandByVector(pad);
        for (const sign of [-1, 1]) {
          end(barrel, sign, ray.origin);
          end(rod, sign, tip);
          ray.direction.subVectors(tip, ray.origin).normalize();
          if (bounds.containsPoint(ray.origin) ||
              ray.intersectBox(bounds, point) && ray.origin.distanceTo(point) <= ray.origin.distanceTo(tip)) {
            throw Error('Stay intersects ' + style + ' at ' + seat.label + ' on step ' + t);
          }
          samples++;
        }
      }
    }
  }
  expect(samples).toBeGreaterThan(30000);
});
