// Passengers ride in fixed places in the physical cars, even when a train changes ends. The
// terminal walker and the rail party meet at the station signal. Animate the exchange recorded
// there over the dwell, using simulation time so that pausing freezes feet as well as trains.
import * as THREE from 'three';
import type { AirTrainPassengers, RailParty } from '../../sim/terminal/airtrain.ts';
import { carIndex, type Transit } from '../../sim/transit/trains.ts';
import { platformPose, SHUTTLE_FLOOR, underRailLights } from '../airtrain-platform.ts';
import { Crowd, OUTFITS, outfitTable, type Models } from '../models/library.ts';
import { DOORS_MOVE } from './train-layer.ts';

interface Pose { x: number; y: number; z: number; heading: number }
const CHARACTERS = ['city-commuter-52a53f', 'passenger-ac425a', 'student-with-backpack-65d2b4', 'traveller-92f20c'];
const clamp = (v: number) => Math.max(0, Math.min(1, v));

export class RailPassengers {
  readonly group = new THREE.Group();
  private readonly crowds: Crowd[] = [];

  constructor(models: Models) {
    this.group.name = 'airtrain-passengers';
    for (const id of CHARACTERS) {
      const m = models.get(id);
      if (!m?.poses) continue;
      const crowd = new Crowd(m, 512, outfitTable(m, false, this.crowds.length + 1));
      underRailLights(crowd.mesh.material as THREE.MeshLambertMaterial, 0.26);
      this.crowds.push(crowd);
      this.group.add(crowd.mesh);
    }
  }

  update(transit: Transit, traffic: AirTrainPassengers | null, alpha: number, now: number, camera?: THREE.Camera): void {
    if (!this.crowds.length) return;
    for (const crowd of this.crowds) crowd.begin();
    const near = (pose: Pose) => !camera || Math.hypot(pose.x - camera.position.x, pose.y + camera.position.z, pose.z - camera.position.y) < 480;
    if (traffic) {
      for (const route of transit.routes) {
        if (route.kind !== 'airtrain') continue;
        for (const stop of route.stops) {
          const queue = traffic.waiting.get(stop);
          if (!queue?.length) continue;
          const places = Array.from({ length: route.cars }, (_, i) => platformPose(route, stop, i));
          if (!near(places[0])) continue;
          let index = 0;
          for (const party of queue) {
            for (let i = 0; i < party.size; i += 1, index += 1) {
              const row = Math.floor(index / route.cars);
              if (row >= 30) continue;
              this.draw(places[index % route.cars], party.first + i, along(row), across(row), Math.PI / 2, now, false);
            }
          }
        }
      }
      for (const [train, manifest] of traffic.manifests) {
        const route = transit.routes[train.route];
        const poses = Array.from({ length: route.cars }, (_, i) => {
          const pose = { x: 0, y: 0, z: 0, heading: 0, visible: false };
          transit.carPose(train, carIndex(train, route, i), pose, alpha);
          return pose;
        });
        if (!near(poses[0])) continue;
        const since = train.doorsUntil < 0 ? Infinity : train.doorsUntil - route.stops[train.target].dwell;
        const drawParty = (party: RailParty, leaving: boolean) => {
          for (let i = 0; i < party.size; i += 1) {
            const seat = party.seats[i], pose = poses[seat % route.cars];
            const place = Math.floor(seat / route.cars);
            // Two banks of five rows, three places across. The live load includes standing
            // overflow even at the busiest stops where drawing more would overlap bodies.
            if (!pose.visible || place >= 30) continue;
            const sign = train.reversed ? -1 : 1;
            // Alternate the sides and spread a light load out along both banks.
            const bay = place * 7 % 30;
            const cabinX = sign * (bay % 2 ? -1 : 1) * (1.38 + Math.floor(bay % 10 / 2) * 0.69);
            const cabinY = sign * [0.55, -0.55, 0][Math.floor(bay / 10)];
            const id = party.first + i;
            if (leaving || party.boardedAt >= since) {
              const row = leaving ? place : Math.floor((party.queue + i) / route.cars);
              // Let riders out on one side of the doorway and in on the other. Late boarders
              // have only the remaining open time. Never show a crossing with the doors shut.
              const start = Math.max(since + DOORS_MOVE, leaving ? since : party.boardedAt) + Math.min(row * 0.75, 11) + (leaving ? 0 : 1);
              const span = Math.min(6, train.doorsUntil - DOORS_MOVE - start);
              const progress = span < 0.8 ? 1 : clamp((now - start) / span);
              if (leaving && progress >= 1) continue;
              if (leaving || progress < 1) {
                const out = leaving ? progress : 1 - progress;
                const lane = leaving ? -0.4 : 0.4;
                const aisle = clamp(out / 0.4), walk = clamp((out - 0.4) / 0.6);
                const px = cabinX + (lane - cabinX) * aisle + ((leaving ? -along(row) : along(row)) - lane) * clamp((walk - 0.55) / 0.45);
                const py = cabinY * (1 - aisle) + (leaving ? 5.15 : across(row)) * walk;
                const facing = aisle < 1 ? ((cabinX > 0) === leaving ? Math.PI : 0) : (leaving ? -1 : 1) * Math.PI / 2;
                this.draw(pose, id, px, py, facing, now, progress > 0);
                continue;
              }
            }
            const facing = cabinY === 0 ? (cabinX > 0 ? Math.PI : 0) : Math.sign(cabinY) * Math.PI / 2;
            this.draw(pose, id, cabinX, cabinY, facing + (id % 5 - 2) * 0.16, now, false);
          }
        };
        for (const party of manifest.aboard) drawParty(party, false);
        if (train.doorsUntil >= 0) for (const party of manifest.leaving) drawParty(party, true);
      }
    }
    for (const crowd of this.crowds) crowd.end();
  }

  private draw(pose: Pose, id: number, along: number, across: number, facing: number, time: number, walking: boolean): void {
    const crowd = this.crowds[id % this.crowds.length];
    const [first, length] = crowd.pose(walking ? 'walk' : 'idle');
    const cycle = time / (walking ? 1.1 : 4.6) + id * 0.317;
    const frame = first + Math.floor((cycle % 1) * length);
    const c = Math.cos(pose.heading), s = Math.sin(pose.heading);
    crowd.add(pose.x + c * along + s * across, pose.y + s * along - c * across, pose.z + SHUTTLE_FLOOR, pose.heading + facing, frame, (id * 7) % OUTFITS);
  }
}

// Leave a clear lane in front of each door.
const along = (row: number) => (row % 2 ? -1 : 1) * (1.2 + Math.floor(row % 10 / 2) * 0.81);
const across = (row: number) => 2.58 + Math.floor(row / 10) * 0.97;
