import { Mesh, Raycaster, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { CabinRoom } from '../src/render/models/cabin-room.ts';
import { cabinOf } from '../src/shared/cabin.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';

it('carries the widebody exits through both skins and clears the whole cross-aisle up to the header', () => {
  const ray = new Raycaster();
  let doors = 0;
  for (const type of Object.values(AIRCRAFT)) {
    const cabin = cabinOf(type);
    if (type.body !== 'wide') {
      expect(cabin.exits).toEqual([]);
      continue;
    }
    const room = new CabinRoom(type, 1, 0), { floor, wall } = room.deck;
    room.group.updateMatrixWorld(true);
    room.reveal(new Vector3(cabin.door, floor + 1.55, 0));
    const meshes: Mesh[] = [];
    room.group.traverseVisible(m => { if (m instanceof Mesh) meshes.push(m); });
    // Paint stations on the 64 m exterior mesh, ahead of and behind the wing.
    const stations = [12.8, -6.6].map(x => x * type.length / 64);
    expect(cabin.exits.map(e => e.x)).toEqual(stations);
    for (const x of stations) for (const side of [-1, 1]) {
      const across = (dx: number, h: number) => {
        ray.set(new Vector3(x + dx, floor + h, 0), new Vector3(0, 0, -side));
        return ray.intersectObjects(meshes, false)[0];
      };
      // There is a real opening in the middle, but no ordinary seat
      // windows, continuous bin trim, or low lamp above the passage.
      expect(across(0, 1.38)).toBeUndefined();
      for (const dx of [-0.53, -0.33, 0, 0.33, 0.53]) {
        for (const h of [0.05, 0.41, 0.92, 1.22, 1.67, 1.72, 1.81, 1.95]) {
          const hit = across(dx, h);
          expect(hit?.object.name, type.id + ' ' + [x, side, dx, h]).toBe('cabin-wall');
          expect(hit.distance).toBeGreaterThan(wall - 0.21);
        }
      }
      for (const f of [0, 0.3, 0.7, 0.92]) {
        ray.set(new Vector3(x, floor + 0.2, -side * f * wall), new Vector3(0, -1, 0));
        expect(ray.intersectObjects(meshes, false)[0].distance).toBeCloseTo(0.195, 3);
      }
      ray.set(new Vector3(x + 0.45, floor + 0.08, -side * (wall - 0.17)), new Vector3(0, -1, 0));
      expect(ray.intersectObjects(meshes, false)[0].distance).toBeCloseTo(0.073, 3);
      doors++;
    }
    room.dispose();
  }
  expect(doors).toBeGreaterThanOrEqual(12);
});

it('fits four retained carts in the 777 centre galley without narrowing either aisle', () => {
  const room = new CabinRoom(AIRCRAFT.B77W, 1, 0), { floor, aisles } = room.deck;
  const ray = new Raycaster(), x = cabinOf(AIRCRAFT.B77W).exits[1].x;
  room.group.updateMatrixWorld(true);
  const bank = room.group.getObjectByName('cabin-service')!;
  for (const i of [-1.5, -0.5, 0.5, 1.5]) {
    const y = i * 0.345;
    // The latch centre is 665 mm from the door line. Its outer face
    // projects another 12 mm towards that line and the screw 11.5 mm more.
    for (const [h, fromDoor] of [[0.60, 0.707], [1.023, 0.653], [1.052, 0.6415]]) {
      ray.set(new Vector3(x, floor + h, -y), new Vector3(1, 0, 0));
      expect(ray.intersectObject(bank)[0].distance).toBeCloseTo(fromDoor, 3);
    }
  }
  for (const y of aisles) {
    for (const dy of [-0.49, 0, 0.49]) for (const h of [0.04, 0.63, 1.02, 1.12, 1.54, 1.95]) {
      ray.set(new Vector3(x, floor + h, -y - dy), new Vector3(1, 0, 0));
      expect(ray.intersectObject(bank)[0]?.distance ?? Infinity).toBeGreaterThan(1.7);
    }
  }
  room.dispose();
});

it('faces the lavatory doors across the 777 cross-aisle and blanks the side lining behind them', () => {
  const room = new CabinRoom(AIRCRAFT.B77W, 1, 0), { floor, aisles, wall } = room.deck;
  const ray = new Raycaster(), x = cabinOf(AIRCRAFT.B77W).exits[1].x;
  room.group.updateMatrixWorld(true);
  const bank = room.group.getObjectByName('cabin-service')!;
  const walls = room.group.children.filter(m => m.name === 'cabin-wall');
  for (const y of aisles) {
    const side = Math.sign(y);
    for (const half of [-1, 1]) {
      const door = side * (wall - 1.4224 / 2 - 0.135 + half * 0.069);
      ray.set(new Vector3(x, floor + 0.926, -door), new Vector3(-1, 0, 0));
      expect(ray.intersectObject(bank)[0].distance).toBeCloseTo(0.647, 3);
    }
    // On the straight sidewall, between the 37 mm corner radii.
    for (const dx of [-0.755, -1.06, -1.31, -1.62]) {
      ray.set(new Vector3(x + dx, floor + 0.97, -y), new Vector3(0, 0, -side));
      expect(ray.intersectObject(bank)[0].distance).toBeCloseTo(wall - Math.abs(y) - 1.4224, 3);
      expect(ray.intersectObjects(walls)[0].distance).toBeCloseTo(wall - Math.abs(y), 3);
      // From above, the top of the cap stands alone. Coplanar faces
      // flickered across the roof when the ceiling was removed.
      ray.set(new Vector3(x + dx, floor + 3, -side * (wall - 0.313)), new Vector3(0, -1, 0));
      const [cap, lower] = ray.intersectObject(bank);
      expect(lower.distance - cap.distance).toBeGreaterThan(0.01);
    }
  }
  room.dispose();
});

it('keeps the folded seat, harness and phone outside the door strip at each intermediate exit', () => {
  let deep = 0, slim = 0;
  const ray = new Raycaster();
  for (const type of Object.values(AIRCRAFT).filter(t => t.body === 'wide')) {
    const room = new CabinRoom(type, 1, 0), { floor, wall } = room.deck;
    room.group.updateMatrixWorld(true);
    const fittings = room.group.getObjectByName('cabin-service')!;
    const walls = room.group.children.filter(m => m.name === 'cabin-wall');
    for (const [i, { x, width }] of cabinOf(type).exits.entries()) {
      const small = type.id === 'A359' && i === 1;
      const facing = type.id === 'B77W' && i === 1 ? -1 : 1;
      const depth = small ? 0.10 : 0.2921;
      for (const side of [-1, 1]) {
        const y = side * (wall - 0.425);
        // From the cross-aisle towards the seat, at the underside of the
        // folded pan, the centre buckle and the handset.
        for (const [h, v, projection] of [[0.663, 0, small ? 0.0975 : 0.2225],
          [0.978, 0, small ? 0.097 : 0.137], [1.329, 0.423, 0.077]]) {
          ray.set(new Vector3(x, floor + h, -y + side * v), new Vector3(-facing, 0, 0));
          const gap = ray.intersectObject(fittings)[0].distance - width/2;
          expect(gap).toBeCloseTo(depth + 0.019 - projection, 3);
          expect(gap).toBeGreaterThan(0.018);
        }
        // The casing ends at the partition, which backs onto solid lining.
        const back = x - facing * (width / 2 + depth + 0.038);
        // Start beside the galley, not inside the middle bank of carts.
        const aisle = Math.abs(room.deck.aisles[0]);
        ray.set(new Vector3(back, floor + 0.973, -side * aisle), new Vector3(0, 0, -side));
        expect(ray.intersectObjects(walls)[0].distance).toBeCloseTo(wall - aisle, 3);
        expect(ray.intersectObject(fittings)[0].distance).toBeCloseTo(wall - aisle - 0.964, 3);
        if (small) slim++;
        else deep++;
      }
    }
    room.dispose();
  }
  expect([deep, slim]).toEqual([10, 2]);
});
