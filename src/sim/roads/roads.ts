// Everything on the public roads, stepped together: the network, the vehicles on it, and the
// traffic that enters at the edges of the map.

import type { Roads } from '../../shared/layout.ts';
import type { Rng } from '../rng.ts';
import { AirportTraffic } from './airport.ts';
import type { CarPark } from './car-parks.ts';
import { ThroughTraffic } from './demand.ts';
import { RoadNet } from './net.ts';
import { Starts } from './starts.ts';
import { RoadTraffic } from './traffic.ts';

/** A road that ends within this distance of the edge of the mapped area leaves the map there. */
const EDGE_MARGIN = 150;

function edgeOf(bounds: readonly [number, number, number, number]) {
  const [west, south, east, north] = bounds;
  return (x: number, y: number): boolean => x < west + EDGE_MARGIN || x > east - EDGE_MARGIN || y < south + EDGE_MARGIN || y > north - EDGE_MARGIN;
}

export class RoadSim {
  readonly net: RoadNet;
  readonly traffic: RoadTraffic;
  readonly through: ThroughTraffic;
  readonly airport: AirportTraffic;
  /** Where vehicles wait to come onto the roads, through traffic and the airport's together. */
  readonly starts = new Starts();

  /** `bounds` is the mapped area: west, south, east, north, in metres; `parks` the car parks (`carParks`). */
  constructor(roads: Roads, bounds: readonly [number, number, number, number], parks: readonly CarPark[], rng: Rng) {
    this.net = new RoadNet(roads);
    this.traffic = new RoadTraffic(this.net, rng.fork('drivers'));
    const atEdge = edgeOf(bounds);
    this.through = new ThroughTraffic(this.net, rng.fork('through'), atEdge, this.starts);
    this.airport = new AirportTraffic(this.net, roads.edges, rng.fork('airport'), atEdge, parks, this.starts);
    this.linkTraffic();
  }

  reconnect(bounds: readonly [number, number, number, number]): void {
    this.linkTraffic();
    this.traffic.reconnect();
    this.airport.reconnect(edgeOf(bounds));
    this.through.reconnect();
  }

  private linkTraffic(): void {
    this.traffic.onArrive = (vehicle) => this.airport.arrived(vehicle);
    this.traffic.onLeave = (vehicle) => {
      this.through.left(vehicle);
      this.airport.left(vehicle);
    };
  }

  /** Who is due comes, and waits where it comes on; those waiting come on while there is room; then everybody drives. */
  step(dt: number, now: number, secondsOfDay: number): void {
    this.through.step(this.traffic, dt, now, secondsOfDay);
    this.airport.step(this.traffic, dt, now, secondsOfDay);
    this.starts.letOn(this.traffic, now);
    this.traffic.step(dt, now);
  }

  /** A number that changes if anything about the traffic does; for the determinism test. */
  checksum(): number {
    let h = 2166136261;
    for (const v of this.traffic.vehicles) {
      h ^= (v.id * 31 + v.link * 7 + Math.round(v.s * 4)) | 0;
      h = Math.imul(h, 16777619);
    }
    return (h ^ this.traffic.stats.finished) >>> 0;
  }
}
