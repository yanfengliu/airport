// The lights of the road network's junctions: each junction's stop lines shared into turns by the
// roads that cross (`RoadNet.lights`), and timed by who is waiting at them, as the library's
// lights are (src/sim/behaviour/driving/signals.ts).

import { GREEN, type Light, type Lights, lightsFor, showing, stepLights } from '../behaviour/driving/signals.ts';
import { CONFIG } from '../config.ts';
import type { Link, RoadNet } from './net.ts';

const SIGNAL = CONFIG.driving.signal;

export class Signals {
  /** Every junction's lights, numbered as `Link.lights`, their lines by the links that end at them. */
  readonly junctions: Lights[];

  /** `amberFor` says how long the amber lasts at the end of a road of a given limit, m/s; a turn's is its fastest road's. */
  constructor(net: RoadNet, amberFor: (speed: number) => number) {
    this.junctions = net.lights.map((turns) => lightsFor(turns, turns.map((lines) => Math.max(...lines.map((id) => amberFor(net.links[id].speed))))));
  }

  /** What the light at the end of a link shows; green where there is none. */
  light(link: Link): Light {
    return link.signal ? showing(this.junctions[link.lights], link.turn) : GREEN;
  }

  /** How long the amber at the end of a link lasts, seconds. */
  amber(link: Link): number {
    return this.junctions[link.lights].amber[link.turn];
  }

  /** Move every junction's lights on to `now`; `wanted` says of a line, by the link that ends at it, whether anyone is at it or coming to it. */
  step(now: number, wanted: (line: number) => boolean): void {
    for (const j of this.junctions) stepLights(j, now, wanted, SIGNAL);
  }
}
