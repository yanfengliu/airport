import { describe, expect, it, vi } from 'vitest';
import { Obstacles } from '../src/sim/behaviour/walking/obstacles.ts';
import { ACT, People, ROLE } from '../src/sim/terminal/people.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { PeopleLayer, TRAVELLERS } from '../src/render/dynamic/people-layer.ts';
import { memberTraits, type MemberPose } from '../src/render/dynamic/party-members.ts';
import type { SeatPose } from '../src/render/dynamic/seat-transition.ts';
import { WalkingRoom } from '../src/render/dynamic/walking-room.ts';
import { CHECKED_STYLES } from '../src/render/models/luggage.ts';
import { crossingDrift, crossings, judgeCrossing, recordCrossing } from '../tools/visual/crossing-critic.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const step: MemberPose = {
  x: 0, y: 0, face: 0, speed: 1.2, walked: 0, walking: true, traits: memberTraits(7, 0, 1),
};
const seat: SeatPose = { ...step, active: false, rejoining: false, blend: 0, canSeparate: false };

function pass(room: WalkingRoom, time: number, floor = 2, bounds?: Obstacles, base = 0) {
  room.begin(time);
  const people = [0, 1].map(i => {
    const dx = i ? -1.2 : 1.2;
    const party = room.hold(1, [{ ...step, x: dx * time, face: i ? Math.PI : 0 }], [seat]);
    room.add(party, base + i, i ? floor : 2, bounds, 5 * 5, true, dx, 0, 0);
    return party.poses[0];
  });
  room.resolve();
  return people.map(p => [p.x, p.y, p.face, p.speed]);
}

describe('independent parties sharing the concourse', () => {
  it('holds still on pause, resets on seek and keeps previous identities out of a new encounter', () => {
    const room = new WalkingRoom();
    const fresh = pass(room, 0);
    expect(Math.abs(fresh[0][1] - fresh[1][1])).toBeGreaterThan(.8);
    expect(fresh[0][1]).toBeLessThan(0);
    expect(fresh[1][1]).toBeGreaterThan(0);
    pass(room, .15);
    const held = pass(room, .3);
    for (let i = 0; i < 20; i++) expect(pass(room, .3)).toEqual(held);
    expect(pass(room, 0)).toEqual(fresh);
    expect(pass(room, 0, 2, undefined, 211)).toEqual(fresh);
    expect(pass(room, 0, 1, undefined, 307).map(p => p[1])).toEqual([0, 0]);
    room.begin(.1); // outside the near layer
    expect(pass(room, .3)).toEqual(pass(new WalkingRoom(), .3));
  });

  it('takes the free side of a wall when two travellers are already abreast of each other', () => {
    const bounds = new Obstacles();
    bounds.add(-3, .47, 3, .47);
    const [a, b] = pass(new WalkingRoom(), 0, 2, bounds);
    expect(a[1]).toBeLessThan(-.53);
    expect(b[1]).toBeLessThan(.2);
    expect(Math.abs(a[1] - b[1])).toBeGreaterThan(.8);
    expect(bounds.clearance(b[0], b[1], .3)).toBeGreaterThan(.28);
  });

  it('keeps a serviced passenger and their checked case on their mark when a walker passes', () => {
    const p = new People(4, [], () => 0);
    const id = p.add(ROLE.passenger, FLOOR.landside, 0, 0, 1, 0, 0, 1, 41);
    p.act[id] = ACT.served;
    p.departureCases.set(id, [251]);
    p.luggage[id] = 1;
    const layer = new PeopleLayer(8, loadModelsFromDisk([TRAVELLERS[0][0], ...CHECKED_STYLES]));
    layer.update(p, 0, 6);
    const person = layer.positionOfPerson(41), bag = layer.positionOfBag(251);
    expect(person).toBeTruthy();
    expect(bag).toBeTruthy();
    const other = p.add(ROLE.passenger, FLOOR.landside, 0, 0, 1, 0, 0, 1, 42);
    p.x[other] = .5;
    p.act[other] = ACT.walk;
    layer.update(p, 0, 6);
    expect(layer.positionOfPerson(41)).toEqual(person);
    expect(layer.positionOfBag(251)).toEqual(bag);
    expect(Math.abs(layer.positionOfPerson(42)!.y)).toBeGreaterThan(.75);
    expect(p.x[other]).toBe(.5);
    expect(p.py[other]).toBe(0);
  });

  it('replays the F12 family pile-up and detects a missing actor, case, or bad placement', () => {
    const scene = { ...crossings[0], seconds: .5 };
    const issues = (run: ReturnType<typeof recordCrossing>) =>
      judgeCrossing(scene, run).filter(f => f.severity !== 'pass').map(f => f.check);
    const run = recordCrossing(scene);
    expect(issues(run)).toEqual([]);
    expect(run.count).toBe(18);
    expect(run.bags).toBe(3);
    expect(issues({ ...run, count: 17 })).toContain('Visible travellers and cases');
    expect(issues({ ...run, bags: 2 })).toContain('Visible travellers and cases');
    expect(issues({ ...run, pick: .03 })).toContain('Visible travellers and cases');
    expect(issues({ ...run, grip: .02 })).toContain('Roller contact');
    expect(issues({ ...run, wallHits: 1 })).toContain('Clearance and cohesion');
    const disabled = vi.spyOn(WalkingRoom.prototype, 'resolve').mockImplementation(() => undefined);
    try {
      const blocked = recordCrossing(scene);
      expect(blocked.contacts.some(s => s.includes('10883.2') && s.includes('10927.2'))).toBe(true);
      expect(issues(blocked)).toContain('Body and case intersections');
    } finally {
      disabled.mockRestore();
    }
  });

  it('keeps a four-way merge steady while approaching with the camera, then releases the walkers', () => {
    const scene = crossings.find(c => c.enter)!;
    const [reference, ...other] = [30, 60, 120].map(rate => recordCrossing(scene, rate, false));
    for (const run of [reference, ...other]) {
      expect(run.count).toBe(4);
      expect(run.peak).toBeLessThan(2);
      expect(run.spacing).toBeGreaterThan(.75);
      expect(run.release).toBeLessThan(.02);
      expect(run.paused).toBe(0);
    }
    for (const run of other) expect(crossingDrift(reference.track, run.track)).toBeLessThan(.04);
    other[0].track[200][1].x += .2;
    expect(crossingDrift(reference.track, other[0].track)).toBeGreaterThan(.15);
  });
});
