// The car parks the airport's road traffic parks in and comes out of: every parking lot and
// multi-storey car park the map draws inside the airport's boundary, each with its floor and the
// roads into and out of it.
//
// The map draws a car park as an outline and the roads to it up to its gate; its aisles and ramps
// are not in the road network. So a road that stops at a car park, with no other road meeting it
// there, is a way in, and one that starts there, with none joining it, a way out: one whose end
// lies inside the outline or short of it by no more than `CONFIG.carParks.gate`, the road drawn to
// the gate and the outline round the bays. Whether the roads reach a way in, and lead on from a
// way out, is the traffic's to find (`AirportTraffic`). Design: docs/design/car-parks.md.

import { twiceArea } from '../../shared/convex.ts';
import { flatRingDistance } from '../../shared/geo.ts';
import type { Layout, PolygonData } from '../../shared/layout.ts';
import { inPolygon } from '../../shared/parking.ts';
import { CONFIG } from '../config.ts';
import type { Link, RoadNet } from './net.ts';

export interface CarPark {
  /** Its name on the map, or '' where it has none. */
  name: string;
  poly: PolygonData;
  /** Its floor, m²: its area, times its storeys for a multi-storey car park. */
  size: number;
}

/** The car parks inside the airport's boundary: the parking lots and multi-storey car parks the map draws whose middle lies inside it. */
export function carParks(layout: Pick<Layout, 'land' | 'buildings'>): CarPark[] {
  const { storey } = CONFIG.carParks;
  const lots = layout.land.surfaces.filter((s) => s.kind === 'parking').map((s) => ({ name: s.name ?? '', poly: s.poly, size: area(s.poly) }));
  const garages = layout.buildings.buildings
    .filter((b) => b.kind === 'garage')
    .map((b) => ({ name: b.name ?? '', poly: b.poly, size: area(b.poly) * Math.max(1, Math.round((b.height - (b.minHeight ?? 0)) / storey)) }));
  return [...lots, ...garages].filter((park) => {
    const [x, y] = middle(park.poly.outer);
    return layout.land.airport.some((airport) => inPolygon(airport, x, y));
  });
}

/**
 * The roads at a car park: those that end at it with no other road meeting them there
 * (`Link.exits`), and those that start at it with none joining them (`Link.enters`). No motorway
 * stops at a car park.
 */
export function roadsAt(net: RoadNet, park: CarPark): { ending: Link[]; starting: Link[] } {
  const at = (pts: readonly number[], i: number): boolean => inPolygon(park.poly, pts[i], pts[i + 1]) || flatRingDistance(pts[i], pts[i + 1], park.poly.outer) <= CONFIG.carParks.gate;
  const roads = net.links.filter((l) => l.cls !== 'motorway');
  return {
    ending: roads.filter((l) => l.exits && at(l.pts, l.pts.length - 3)),
    starting: roads.filter((l) => l.enters && at(l.pts, 0)),
  };
}

function area(poly: PolygonData): number {
  return Math.abs(twiceArea(poly.outer)) / 2 - (poly.holes ?? []).reduce((sum, hole) => sum + Math.abs(twiceArea(hole)) / 2, 0);
}

function middle(ring: readonly number[]): [number, number] {
  let x = 0;
  let y = 0;
  for (let i = 0; i < ring.length; i += 2) [x, y] = [x + ring[i], y + ring[i + 1]];
  return [x / (ring.length / 2), y / (ring.length / 2)];
}
