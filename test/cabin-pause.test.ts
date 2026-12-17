import { expect, it } from 'vitest';
import { InstancedMesh, ShaderLib, type Material, type WebGLRenderer } from 'three';
import { Aircraft } from '../src/sim/airside/aircraft.ts';
import type { Visit } from '../src/sim/airside/flights.ts';
import { AIRCRAFT, AIRLINES } from '../src/sim/fleet.ts';
import { CONFIG } from '../src/sim/config.ts';
import { Rng } from '../src/sim/rng.ts';
import { BoardingCabin, LandingCabin, type Occupant } from '../src/sim/terminal/cabin-traffic.ts';
import { cabinWalk, type CabinWalker } from '../src/sim/terminal/cabin-walk.ts';
import { People, ROLE } from '../src/sim/terminal/people.ts';
import { CabinPassengers } from '../src/render/dynamic/cabin-passengers.ts';
import { withClaimMotions } from '../src/render/models/claim-motion.ts';
import { Crowd, outfitTable } from '../src/render/models/library.ts';
import { CHECKED_STYLES } from '../src/render/models/luggage.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const type = AIRCRAFT.B77W;
const visit = { id: 501, rotation: { type: type.id, paxIn: type.seats, paxOut: type.seats }, deplaned: 0 } as Visit;
const { dt } = CONFIG;

it('sends identical bones at the same instant across a boarding stop or restart', () => {
  const id = 'backpacker-f56207';
  const models = loadModelsFromDisk([id, ...CHECKED_STYLES]);
  const actor = withClaimMotions(models.get(id)!, 'adult');
  const walker = new Crowd(actor, 100, outfitTable(actor, false, 1));
  const look = { walker, seed: 1, outfit: 0, size: 1.053, child: false };
  const cabin = new CabinPassengers(models);
  const plane = new Aircraft(5, visit, type, AIRLINES[0]);
  const people = new People(4, [], () => 0), r = new Rng(7254);
  const outbound = new BoardingCabin(visit, 1, r);
  const previous = new Map<Occupant, { walking: boolean; pose: Float32Array }>();
  const transitions = new Set<string>();
  let next = 0, changes = 0, worst = 0;
  for (let t = 0; t <= 140; t += dt) {
    if (t >= next && outbound.room >= 1.1) {
      const slot = people.add(ROLE.passenger, 0, 0, 0, 1.1, 0, 0, r.chance(0.15) ? 3 : 1);
      if (r.chance(0.34)) people.cabinLuggage[slot] = 1;
      outbound.admit(people, slot);
      outbound.receive(people, slot);
      people.remove(slot);
      next = t + 2 + r.range(0, 2);
    }
    outbound.advance(t, dt);
    for (const alpha of [0, 1]) {
      const visible: CabinWalker[] = [];
      cabin.update({ plane, level: 0, outbound }, people, t - dt + alpha * dt, alpha, p => {
        if (p.rise !== undefined || p.atBin !== undefined || p.distance < 1 || p.rider.route.length - p.distance < 1) return;
        visible.push(p);
        return look;
      }, () => {}, () => {});
      cabin.end();
      if (!visible.length) continue;
      const mesh = cabin.group.getObjectByName('passage-' + id) as InstancedMesh;
      expect(mesh.count).toBe(visible.length);
      const material = mesh.material as Material;
      const shader = { ...ShaderLib.lambert, uniforms: {} } as Parameters<Material['onBeforeCompile']>[0];
      material.onBeforeCompile(shader, {} as WebGLRenderer);
      const frames: Float32Array = shader.uniforms.uPoses.value.image.data;
      const n = actor.info.bones! * 12;
      for (const [i, { rider, walking, bag }] of visible.entries()) {
        const offset = n * mesh.geometry.getAttribute('look').getX(i);
        if (alpha) previous.set(rider, { walking, pose: frames.slice(offset, offset + n) });
        else {
          const last = previous.get(rider);
          if (!last || last.walking === walking) continue;
          changes++;
          transitions.add([bag, walking].join('/'));
          for (let j = 0; j < n; j++) worst = Math.max(worst, Math.abs(last.pose[j] - frames[offset + j]));
        }
      }
    }
  }
  expect(changes).toBeGreaterThan(60);
  expect(transitions.size).toBe(4);
  expect(worst).toBeLessThan(1e-5);
});

it('lets arrivals settle and resume even inside a single simulation tick', () => {
  const plane = new Aircraft(5, visit, type, AIRLINES[0]);
  const people = new People(4, [], () => 0), r = new Rng(7254);
  const door = { due: 60, seconds: 1.5 };
  const inbound = new LandingCabin(visit, 1, door, r, () => 1 + r.int(3), () => people.reserveSerial());
  const previous = new Map<Occupant, number>();
  let settling = 0, paused = 0, starting = 0, worst = 0;
  for (let tick = 55; tick < 115; tick += dt) {
    while (door.due <= tick && inbound.at < inbound.parties.length) inbound.release(door, door.due);
    for (let i = 0; i < dt * 60; i++) {
      const now = tick - dt + i / 60;
      cabinWalk({ plane, level: 0, inbound }, people, now, i / (dt * 60), p => {
        if (p.rise !== undefined || p.atBin !== undefined || p.distance < 1) return;
        const prior = previous.get(p.rider), weight = p.stride!;
        if (prior !== undefined) {
          worst = Math.max(worst, Math.abs(weight - prior));
          if (!p.walking && prior > weight) settling++;
          if (!p.walking && weight === 0) paused++;
          if (p.walking && prior < weight) starting++;
        }
        previous.set(p.rider, weight);
      });
    }
  }
  expect(Math.min(settling, paused, starting)).toBeGreaterThan(100);
  expect(worst).toBeLessThan(0.13);
});
