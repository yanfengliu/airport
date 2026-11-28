import { hasTerminal3ClaimLayout, terminal3ClaimHall } from './terminal3-claim.ts';
import { pointInPolygon, closestOnSegment, ringCentroid, type Vec2 } from './geo.ts';
import type { AreaKind, IndoorFloor, PolygonData, TerminalBuilding, Terminals } from './layout.ts';

// Domestic arrivals/claim halls are mapped at OSM 0, international arrivals at 1.
// Their public signage reads Level 1 and Level 2 respectively.
// https://www.flysfo.com/maps/static-maps
const ARRIVALS_LEVEL = new Map([
  ['Harvey Milk Terminal 1', 0], ['Boarding Area C', 0], ['Terminal 2', 0], ['Terminal 3', 0],
  ['International Terminal Main Hall', 1], ['International Boarding Area A', 1], ['International Boarding Area G', 1],
]);
const PUBLIC_KINDS = new Set<AreaKind>(['claim', 'hall', 'corridor', 'toilets', 'shop', 'food']);

function ring(values: number[]): Vec2[] {
  const points: Vec2[] = [];
  for (let i = 0; i < values.length; i += 2) points.push([values[i], values[i + 1]]);
  return points;
}

function polygon(shape: PolygonData) {
  const outer = ring(shape.outer), holes = shape.holes?.map(ring);
  return { outer, contains: (x: number, y: number) => pointInPolygon(x, y, outer, holes) };
}

/** Storey evidence for presentation. The level of a point alone does not establish public access. */
export function passengerFloorEvidence(terminals: Terminals) {
  const buildings = terminals.buildings.flatMap(building => {
    const lower = ARRIVALS_LEVEL.get(building.name);
    return lower === undefined ? [] : [{building, lower, shape: polygon(building.poly)}];
  });
  // The international wings have split-level boarding rooms. Number 1 is used for
  // both gate waiting rooms and the separate, labelled arriving-passenger galleries.
  const galleries = terminals.areas.filter(area => area.kind === 'corridor' && area.level === 1
    && (area.name === 'Sterile corridor A' || area.name === 'Sterile corridor G'));
  const arrivalsRoutes = galleries.map(area => polygon(area.poly));
  function locate(x: number, y: number, level: number): { building: TerminalBuilding; floor: IndoorFloor } | undefined {
    for (const {building, lower, shape} of buildings) {
      if ((level !== lower && level !== lower + 1) || !shape.contains(x, y)) continue;
      if (building.name.startsWith('International Boarding Area') && level === lower
        && !arrivalsRoutes.some(route => route.contains(x, y))) return undefined;
      return { building, floor: level === lower ? 'arrivals' : 'departures' };
    }
  }
  function doorFloor(x: number, y: number, level: number) {
    const exact = locate(x, y, level);
    if (exact) return exact.floor;
    // Coordinates in the public extract round to decimetres. A threshold on
    // the façade may consequently lie a few centimetres outside its polygon.
    for (const {shape} of buildings) {
      for (let i = 0; i < shape.outer.length; i++) {
        const a = shape.outer[i], b = shape.outer[(i + 1) % shape.outer.length];
        const hit = closestOnSegment([x, y], a, b);
        if (hit.distance > 0.2) continue;
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (!length) continue;
        const dx = (b[1] - a[1]) * 0.25 / length, dy = (a[0] - b[0]) * 0.25 / length;
        for (const sign of [1, -1]) {
          const inside = locate(hit.point[0] + sign * dx, hit.point[1] + sign * dy, level);
          if (inside) return inside.floor;
        }
      }
    }
  }
  const rooms = terminals.areas.map((area): IndoorFloor | undefined => {
    if (area.kind === 'claim' || galleries.includes(area)) return 'arrivals';
    const shape = polygon(area.poly), [x, y] = ringCentroid(shape.outer);
    const building = buildings.find(entry => entry.shape.contains(x, y));
    if (area.level === 1 && building?.building.name.startsWith('International Boarding Area')) return undefined;
    if (shape.contains(x, y)) {
      const found = locate(x, y, area.level);
      if (found) return found.floor;
    }
    // A concave passenger hall can wrap around the curb, leaving its centroid
    // outside. Its boundary must agree about which of the two public storeys it uses.
    const floors = new Set<IndoorFloor>();
    for (const [sx, sy] of shape.outer) {
      const found = locate(sx, sy, area.level);
      if (found) floors.add(found.floor);
    }
    return floors.size === 1 ? [...floors][0] : undefined;
  });
  const publicArrivalAreas = terminals.areas.filter((area, i) => rooms[i] === 'arrivals' && PUBLIC_KINDS.has(area.kind));
  if (hasTerminal3ClaimLayout(terminals)) publicArrivalAreas.push({kind:'hall',name:'Terminal 3 Baggage Claim',level:0,poly:terminal3ClaimHall});
  return { locate, doorFloor, rooms, publicArrivalAreas };
}
