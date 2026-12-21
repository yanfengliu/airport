// Roads: painted on the ground where they are at grade, built as decks on piers where they fly.

import { finishBuild, type Built } from '../../shared/build-steps.ts';
import * as THREE from 'three';
import type { ParapetSuppression } from '../../shared/curb-decks.ts';
import type { RoadClass, RoadEdge, Roads } from '../../shared/layout.ts';
import { passageOnTheGround } from '../../shared/apron-roads.ts';
import type { Carried } from '../../shared/piers.ts';
import type { Cuttings } from '../../shared/road-cuttings.ts';
import { DECK_LIFT, ELEVATED_FROM, LANE_WIDTH, SHOULDER, pavedSides, surfaceHeight } from '../../shared/road-spec.ts';
import { streetIntersections } from '../../shared/street-network.ts';
import { MeshBuilder, disc, ribbon, shade, type RGB } from '../builder.ts';
import { roadJunctions, type Corner } from '../road-junctions.ts';
import { LANE_PERIOD, laneRibbonWidth, laneTexture, localStreetTexture, sidewalkTexture, type LaneSpec } from '../textures.ts';
import { ORDER, PALETTE, decalMaterial, decalMesh, grainTexture, solidMesh } from './common.ts';
import { roadAttributes, roadSurface } from './road-surface.ts';
import type { CutAway } from './cut-away.ts';
import { deck, piers } from './structures.ts';

/** Classes drawn as plain asphalt, without lane paint. */
const PLAIN = new Set<RoadClass>(['local', 'service', 'airside']);
/** Above this height a road on the ground has sides down to it. */
const RAISED_FROM = 0.05;
// Where a road is on a deck and how high its running surface is laid on it: shared with the
// paving the terminals' floors keep off (src/shared/paving.ts).
export { DECK_LIFT, ELEVATED_FROM };

export function laneSpec(e: RoadEdge): LaneSpec {
  return { forward: e.lanes, back: e.back, laneWidth: LANE_WIDTH[e.cls], shoulder: SHOULDER[e.cls] };
}

export function roadWidth(e: RoadEdge): number {
  return laneRibbonWidth(laneSpec(e));
}

/** A stretch of an edge, from one of its points to another, with one paint all the way. */
export interface PaintRun {
  from: number;
  to: number;
  /** What is along each side, as `RoadEdge.joined` has it: 0 the edge line, 1 a solid white line, 2 a dotted one, 3 none. */
  left: number;
  right: number;
}

/**
 * The stretches of an edge along which each of its sides is one thing all the way. Between two
 * points that differ, the side is as the lower of the two has it: a line gives way to a lesser
 * one only where the lesser one has begun.
 */
export function joinedRuns(e: RoadEdge): PaintRun[] {
  const last = e.pts.length / 3 - 1;
  const { left, right } = e.joined ?? {};
  if (!left && !right) return [{ from: 0, to: last, left: 0, right: 0 }];
  const runs: PaintRun[] = [];
  for (let k = 0; k < last; k += 1) {
    const l = left ? Math.min(left[k], left[k + 1]) : 0;
    // On the right an edge line and a solid white line are the same line.
    const r = right ? Math.min(right[k], right[k + 1]) : 0;
    const run = runs[runs.length - 1];
    if (run && run.left === l && run.right === (r === 1 ? 0 : r)) run.to = k + 1;
    else runs.push({ from: k, to: k + 1, left: l, right: r === 1 ? 0 : r });
  }
  return runs;
}

const LEFT_PAINT = [undefined, 'lane', 'dotted', 'none'] as const;
const RIGHT_PAINT = [undefined, undefined, 'dotted', 'none'] as const;

/**
 * Where two roads going the same way lie on each other, what is drawn over what, lowest first:
 * the greater road's shoulder beyond its dotted line; the lesser road, whole; and everything else,
 * the greater road's lanes among it, which there go no further than the dotted line. So the lesser
 * road's own edge line shows right up to where the two are one, on the greater road's shoulder.
 */
export const LAYER = { shoulder: 0, lesser: 1, top: 2 } as const;
/** How far past the edge of its lanes, metres, the greater road's top layer goes: room for the line along them. */
export const LINE_ROOM = 0.15;

/** A stretch of an edge to lay as one strip: its paint, its layer, and how far it reaches either side of the edge's line at each point. */
export interface Strip extends PaintRun {
  layer: number;
  lefts: number[];
  rights: number[];
}

export function strips(e: RoadEdge): Strip[] {
  const half = roadWidth(e) / 2;
  const n = e.pts.length / 3;
  const whole = pavedSides(e) ?? { lefts: new Array<number>(n).fill(half), rights: new Array<number>(n).fill(half) };
  const lanes = half - SHOULDER[e.cls];
  const out: Strip[] = [];
  for (const run of joinedRuns(e)) {
    if (run.left === 3 || run.right === 3) out.push({ ...run, layer: LAYER.lesser, ...whole });
    else if (run.left === 2 || run.right === 2) {
      const lefts = run.left === 2 ? whole.lefts.map((w) => Math.min(w, lanes + LINE_ROOM)) : whole.lefts;
      const rights = run.right === 2 ? whole.rights.map((w) => Math.min(w, lanes + LINE_ROOM)) : whole.rights;
      out.push({ ...run, layer: LAYER.top, lefts, rights });
      // And what is beyond the line on each such side, from just inside it.
      const inside = new Array<number>(n).fill(LINE_ROOM - lanes);
      if (run.left === 2) out.push({ ...run, layer: LAYER.shoulder, lefts: whole.lefts, rights: inside });
      if (run.right === 2) out.push({ ...run, layer: LAYER.shoulder, lefts: inside, rights: whole.rights });
    } else out.push({ ...run, layer: LAYER.top, ...whole });
  }
  return out;
}

/** A stretch of an edge, from one of its points to another, that is on a deck all the way or on the ground all the way. */
export interface HeightRun {
  from: number;
  to: number;
  up: boolean;
}

/**
 * The stretches of an edge between `from` and `to` that are each drawn one way: as a deck from
 * the last point on the ground before the road is up to the first after it, and painted on the
 * ground elsewhere. A slip road that comes down off a bridge to lie on the road it joins is a
 * deck and then paint, in one edge.
 */
export function heightRuns(e: RoadEdge, from = 0, to = e.pts.length / 3 - 1): HeightRun[] {
  const up = (k: number): boolean => e.pts[k * 3 + 2] > ELEVATED_FROM;
  const runs: HeightRun[] = [];
  for (let k = from; k < to; k += 1) {
    const high = up(k) || up(k + 1);
    const run = runs[runs.length - 1];
    if (run && run.up === high) run.to = k + 1;
    else runs.push({ from: k, to: k + 1, up: high });
  }
  return runs;
}

/**
 * An edge's points with a deck's running surface as high as it is laid: lifted where the road is
 * up and not where it is down, so that the surface comes down to the ground where the deck does.
 */
export function deckSurface(e: RoadEdge): number[] {
  const pts = e.pts.slice();
  for (let i = 2; i < pts.length; i += 3) pts[i] = surfaceHeight(pts[i]);
  return pts;
}

const maxZ = (e: RoadEdge): number => {
  let z = 0;
  for (let i = 2; i < e.pts.length; i += 3) z = Math.max(z, e.pts[i]);
  return z;
};

/**
 * Plain asphalt where surface streets meet, so lane paint does not run through the junction: a
 * disc at each, at the junction's own height, below the ground where the roads there are sunk.
 */
export function junctionDiscs(roads: Roads): { x: number; y: number; z: number; radius: number }[] {
  const incident = new Map<number, RoadEdge[]>();
  roads.edges.forEach((e) => {
    for (const end of [e.a, e.b]) (incident.get(end) ?? incident.set(end, []).get(end)!).push(e);
  });
  const discs: { x: number; y: number; z: number; radius: number }[] = [];
  for (const [index, list] of incident) {
    const node = roads.nodes[index];
    if (list.length < 3 || node.z > ELEVATED_FROM) continue;
    if (list.some((e) => e.cls.startsWith('motorway') || e.tunnel || PLAIN.has(e.cls))) continue;
    const widths = list.map(roadWidth).sort((p, q) => q - p);
    discs.push({ x: node.x, y: node.y, z: Math.min(0, node.z), radius: Math.min(widths[0], widths[1] + 2) / 2 });
  }
  return discs;
}

/**
 * The roads. `carried` says where a deck needs no pier under it, as where a building carries it,
 * and `open` gives the ends of the tunnels that are in the open (shared/road-cuttings.ts): the rest
 * of a tunnel is not drawn, but for the airside passages through the terminals' ground floors,
 * which are on the ground (shared/apron-roads.ts). `cut` gives each deck that lies over an arrivals
 * curb a twin without it, which the Arrivals view draws instead (cut-away.ts).
 */
export function buildRoads(
  roads: Roads,
  carried: Carried = () => false,
  open: Cuttings['ends'] = [],
  suppressParapet?: ReadonlyMap<number, ParapetSuppression>,
  cut?: CutAway,
): THREE.Group {
  return finishBuild(prepareRoads(roads, carried, open, suppressParapet, cut));
}

export function* prepareRoads(
  roads: Roads,
  carried: Carried = () => false,
  open: Cuttings['ends'] = [],
  suppressParapet?: ReadonlyMap<number, ParapetSuppression>,
  cut?: CutAway,
): Generator<void, THREE.Group> {
  return drawRoads(yield* roadMeshes(roads, carried, open, suppressParapet, cut), cut);
}

export function* roadMeshes(
  roads: Roads,
  carried: Carried,
  open: Cuttings['ends'],
  suppressParapet?: ReadonlyMap<number, ParapetSuppression>,
  cut?: CutAway,
) {
  const casing = new MeshBuilder();
  const plain = new MeshBuilder();
  const localRoad = new MeshBuilder();
  const plainDeck = new MeshBuilder();
  const junction = new MeshBuilder();
  const crosswalks = new MeshBuilder();
  const raisedJunction = new MeshBuilder();
  const structure = new MeshBuilder();
  const painted = new Map<string, { spec: LaneSpec; layer: number; ground: MeshBuilder; raised: MeshBuilder }>();
  const concrete = PALETTE.concrete;
  const white: RGB = [1, 1, 1];

  const paint = (spec: LaneSpec, left: number, right: number, layer: number) => {
    const key = `${spec.forward}|${spec.back}|${spec.laneWidth}|${spec.shoulder}|${left}|${right}|${layer}`;
    let entry = painted.get(key);
    if (!entry) {
      const l = LEFT_PAINT[left], r = RIGHT_PAINT[right];
      entry = { spec: { ...spec, ...(l ? { left: l } : {}), ...(r ? { right: r } : {}) }, layer, ground: new MeshBuilder(), raised: new MeshBuilder() };
      painted.set(key, entry);
    }
    return entry;
  };

  // `marks`: the stretches of its deck over an arrivals curb, which the Arrivals view leaves out
  // with the bents that hold them up.
  const lay = (e: RoadEdge, suppress?: ParapetSuppression, marks?: Uint8Array): void => {
    const spec = laneSpec(e);
    const width = laneRibbonWidth(spec);
    const runs = heightRuns(e);
    const up = runs.some((run) => run.up);
    if (up) {
      deck(structure, e.pts, width, concrete, 1.05, suppress, marks);
      piers(structure, e.pts, width, concrete, undefined, carried, marks);
    } else if (maxZ(e) > RAISED_FROM) {
      // Raised a little, as where a road comes off a deck or onto one: its sides down to the
      // ground, so that it does not float.
      deck(structure, e.pts, width, concrete, 0);
    }
    const surface = up ? deckSurface(e) : e.pts;
    // Narrower towards an end where it is wider there than the road it meets.
    const tapered = pavedSides(e);
    const sides = tapered ?? {};
    const cased = tapered ? { lefts: tapered.lefts.map((w) => w + 1.2), rights: tapered.rights.map((w) => w + 1.2) } : {};
    if (PLAIN.has(e.cls)) {
      const tone = e.cls === 'airside' ? shade(PALETTE.asphalt, 1.25) : PALETTE.asphalt;
      for (const run of runs) {
        const stretch = { from: run.from, to: run.to };
        if (run.up) ribbon(plainDeck, surface, 3, width, tone, { vLength: width, ...sides, ...stretch, marks });
        else if (e.cls === 'local') {
          ribbon(casing, e.pts, 3, width + 2.4, PALETTE.roadCasing, { vLength: 3, ...cased, ...stretch });
          ribbon(localRoad, e.pts, 3, width, white, { vLength: 10, ...sides, ...stretch });
        } else {
          ribbon(plain, e.pts, 3, width, tone, { vLength: width, ...sides, ...stretch });
        }
      }
      return;
    }
    if (!e.cls.startsWith('motorway')) {
      for (const run of runs) if (!run.up) ribbon(casing, e.pts, 3, width + 2.4, PALETTE.roadCasing, { vLength: 3, ...cased, from: run.from, to: run.to });
    }
    // Its paint, with the line along whatever lies against another road as the two of them have it.
    for (const strip of strips(e)) {
      const entry = paint(spec, strip.left, strip.right, strip.layer);
      for (const run of heightRuns(e, strip.from, strip.to)) {
        const laid = { vLength: LANE_PERIOD, lefts: strip.lefts, rights: strip.rights, from: run.from, to: run.to };
        if (run.up) ribbon(entry.raised, surface, 3, width, white, { ...laid, marks });
        else ribbon(entry.ground, e.pts, 3, width, white, laid);
      }
    }
  };
  // A raised surface intersection carries no barriers across its lanes. Close just its outer
  // boundary down to grade. The approaching paint ends exactly at the plain asphalt.
  const joined = new Set<RoadEdge>();
  const skirt = (a: Corner, b: Corner): void => {
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const nx = (b.y - a.y) / length, ny = (a.x - b.x) / length;
    const vertex = (v: Corner, h: number) => structure.vertex(v.x, v.y, h, nx, ny, 0, concrete);
    structure.quad(vertex(a, 0), vertex(b, 0), vertex(b, b.h), vertex(a, a.h));
  };
  // A full repeating tile of the same asphalt grain as the lane strips, without edge lines.
  const tileWidth = 3.2;
  for (const j of roadJunctions(roads)) {
    for (const e of j.edges) joined.add(e);
    for (let i = 0; i < j.plain; i += 1) {
      const p = j.triangles[i];
      const top = (k: number) => raisedJunction.vertex(p[k], p[k + 1], p[k + 2], 0, 0, 1, white, p[k] / tileWidth, p[k + 1] / LANE_PERIOD);
      raisedJunction.tri(top(0), top(4), top(8));
    }
    for (const [i, arm] of j.arms.entries()) {
      const next = j.arms[(i + 1) % j.arms.length].right;
      skirt(arm.left, next);
      const b = paint(laneSpec(arm.edge), 0, 0, LAYER.top).raised;
      const corner = (v: Corner) => b.vertex(v.x, v.y, v.h, 0, 0, 1, white, v.u, v.s / LANE_PERIOD);
      let l = -1, r = -1;
      for (const [k, [a, d]] of arm.sections.entries()) {
        const left = corner(a), right = corner(d);
        if (k) {
          b.quad(r, right, left, l);
          const [prevL, prevR] = arm.sections[k - 1];
          skirt(prevR, d);
          skirt(a, prevL);
        }
        l = left;
        r = right;
      }
    }
  }
  let batch = 0;
  for (let i = 0; i < roads.edges.length; i += 1) {
    if (++batch % 1100 === 0) yield;
    const e = roads.edges[i];
    if (joined.has(e)) continue;
    if (!e.tunnel || passageOnTheGround(e)) lay(e, suppressParapet?.get(i), cut?.over.segments.get(i));
  }
  // The open end of a tunnel is the tunnel's road for as far as it is open, with its own edge lines.
  for (const end of open) {
    const e = roads.edges[end.edge];
    let len = 0;
    for (let i = 3; i < end.pts.length; i += 3) len += Math.hypot(end.pts[i] - end.pts[i - 3], end.pts[i + 1] - end.pts[i - 2]);
    lay({ a: e.a, b: e.b, pts: end.pts, len, cls: e.cls, lanes: e.lanes, back: e.back, speed: e.speed });
  }

  for (const j of junctionDiscs(roads)) disc(junction, j.x, j.y, j.z, j.radius, PALETTE.asphalt);

  // Urban street intersections: rounded sidewalk corner pads, local-street asphalt discs (so curb
  // gutters stop cleanly at corners), and painted continental/parallel crosswalks + stop bars.
  const urban = streetIntersections(roads);
  for (const c of urban.sidewalkCorners) disc(casing, c.x, c.y, c.z, c.radius, PALETTE.roadCasing, 16);
  for (const j of urban.localJunctions) disc(junction, j.x, j.y, j.z, j.radius, PALETTE.asphalt, 16);
  for (const p of urban.localArmPatches) ribbon(junction, [p.x0, p.y0, p.x1, p.y1], 2, p.width, PALETTE.asphalt);
  const paintQuad = (cx: number, cy: number, tx: number, ty: number, nx: number, ny: number, halfL: number, halfW: number, color: RGB): void => {
    const v0 = crosswalks.vertex(cx - tx * halfL - nx * halfW, cy - ty * halfL - ny * halfW, 0, 0, 0, 1, color);
    const v1 = crosswalks.vertex(cx + tx * halfL - nx * halfW, cy + ty * halfL - ny * halfW, 0, 0, 0, 1, color);
    const v2 = crosswalks.vertex(cx + tx * halfL + nx * halfW, cy + ty * halfL + ny * halfW, 0, 0, 0, 1, color);
    const v3 = crosswalks.vertex(cx - tx * halfL + nx * halfW, cy - ty * halfL + ny * halfW, 0, 0, 0, 1, color);
    crosswalks.quad(v0, v1, v2, v3);
  };
  const walkWhite = shade(PALETTE.paintWhite, 0.94);
  for (const cw of urban.crosswalks) {
    if (cw.zebra) {
      // Continental zebra bars across the carriageway.
      const barHalfW = 0.24;
      const pitch = 0.96;
      const count = Math.max(2, Math.floor((cw.halfWidth * 2 - 0.3) / pitch));
      const span = (count - 1) * pitch;
      for (let k = 0; k < count; k += 1) {
        const off = -span / 2 + k * pitch;
        paintQuad(cw.x + cw.nx * off, cw.y + cw.ny * off, cw.tx, cw.ty, cw.nx, cw.ny, cw.depth / 2, barHalfW, walkWhite);
      }
    } else {
      // Classic California residential parallel-line crosswalk.
      for (const s of [-cw.depth / 2 + 0.14, cw.depth / 2 - 0.14]) {
        paintQuad(cw.x + cw.tx * s, cw.y + cw.ty * s, cw.tx, cw.ty, cw.nx, cw.ny, 0.13, cw.halfWidth, walkWhite);
      }
    }
    if (cw.stopBar) {
      // Incoming approach lane sits on the +n (left when facing AWAY from junction) side of a right-hand-traffic road.
      const barDist = cw.depth / 2 + 1.15;
      const laneHalf = Math.max(1.1, cw.halfWidth * 0.46);
      const laneOff = cw.halfWidth * 0.5;
      paintQuad(cw.x + cw.tx * barDist + cw.nx * laneOff, cw.y + cw.ty * barDist + cw.ny * laneOff, cw.tx, cw.ty, cw.nx, cw.ny, 0.2, laneHalf, walkWhite);
    }
  }

  // Close V-shaped outer wedge gaps where two ground-level outdoor airside apron road segments meet at a bend
  // (fills ONLY the exact exterior bend arc between the two ribbon ends — zero bulge on straight edges or building glass).
  const airsideTone = shade(PALETTE.asphalt, 1.25);
  const airsideEnds = new Map<number, { tx: number; ty: number; half: number }[]>();
  const addAirEnd = (nid: number, tx: number, ty: number, half: number): void => {
    const len = Math.hypot(tx, ty);
    if (len < 1e-4) return;
    let list = airsideEnds.get(nid);
    if (!list) { list = []; airsideEnds.set(nid, list); }
    list.push({ tx: tx / len, ty: ty / len, half });
  };
  for (const e of roads.edges) {
    if (e.cls !== 'airside' || e.tunnel) continue;
    const nPts = e.pts.length;
    if (nPts < 6) continue;
    const half = roadWidth(e) / 2;
    addAirEnd(e.a, e.pts[3] - e.pts[0], e.pts[4] - e.pts[1], half);
    addAirEnd(e.b, e.pts[nPts - 6] - e.pts[nPts - 3], e.pts[nPts - 5] - e.pts[nPts - 2], half);
  }
  for (const [nid, ends] of airsideEnds) {
    if (ends.length < 2) continue;
    const n = roads.nodes[nid];
    if (!n || n.z > ELEVATED_FROM || carried(n.x, n.y)) continue;
    // Only fill degree-2 bend wedges (degree >= 3 junctions already overlap smoothly across intersecting ribbons).
    if (ends.length !== 2) continue;
    const [u, v] = ends;
    const cross = u.tx * v.ty - u.ty * v.tx;
    if (Math.abs(cross) < 0.04) continue; // Straight within ~2.3° — no wedge gap
    // Outer normals pointing away from the inner bend corner
    const n1x = cross > 0 ? u.ty : -u.ty;
    const n1y = cross > 0 ? -u.tx : u.tx;
    const n2x = cross > 0 ? -v.ty : v.ty;
    const n2y = cross > 0 ? v.tx : -v.tx;
    const a1 = Math.atan2(n1y, n1x);
    let da = Math.atan2(n2y, n2x) - a1;
    while (da > Math.PI) da -= Math.PI * 2;
    while (da < -Math.PI) da += Math.PI * 2;
    const r = Math.min(u.half, v.half);
    const scale = 1 / Math.max(2, r * 2);
    const segs = Math.max(3, Math.ceil((Math.abs(da) / Math.PI) * 12));
    const center = junction.vertex(n.x, n.y, n.z, 0, 0, 1, airsideTone, n.x * scale, n.y * scale);
    const arc: number[] = [];
    for (let i = 0; i <= segs; i += 1) {
      const a = a1 + (da * i) / segs;
      const px = n.x + Math.cos(a) * r;
      const py = n.y + Math.sin(a) * r;
      arc.push(junction.vertex(px, py, n.z, 0, 0, 1, airsideTone, px * scale, py * scale));
    }
    for (let i = 0; i < segs; i += 1) {
      if (da >= 0) junction.tri(center, arc[i], arc[i + 1]);
      else junction.tri(center, arc[i + 1], arc[i]);
    }
  }

  const attributes = new Map<MeshBuilder, ReturnType<typeof roadAttributes>>();
  return { tileWidth, raisedJunction, casing, plain, localRoad, junction, crosswalks, structure, plainDeck, painted, attributes };
}

/** A build needs just the triangles when projecting light pools onto roads. */
export function drawRoads(data: Built<ReturnType<typeof roadMeshes>>, cut?: CutAway, paint = true): THREE.Group {
  const { tileWidth, raisedJunction, casing, plain, localRoad, junction, crosswalks, structure, plainDeck, painted } = data;
  const group = new THREE.Group();
  group.name = 'roads';
  function surface(builder: MeshBuilder, material: THREE.Material, name: string, raised = false) {
    if (!paint) data.attributes.set(builder, roadAttributes(builder.build()));
    return roadSurface(builder, material, name, raised, data.attributes.get(builder));
  }
  const grain = paint ? grainTexture() : null;
  if (raisedJunction.vertexCount) {
    const map = paint ? laneTexture({ forward: 1, back: 0, laneWidth: tileWidth, shoulder: 0, left: 'none', right: 'none' }) : null;
    if (map) map.wrapS = THREE.RepeatWrapping;
    group.add(solidMesh(raisedJunction, new THREE.MeshLambertMaterial({ map }), 'road-raised-junctions', false));
  }
  group.add(decalMesh(casing, ORDER.roadCasing, decalMaterial({ map: paint ? sidewalkTexture() : null }), 'road-casing'));
  group.add(surface(plain, decalMaterial({ map: grain }), 'road-plain'));
  if (localRoad.vertexCount) group.add(surface(localRoad, decalMaterial({ map: paint ? localStreetTexture() : null }), 'road-local'));
  group.add(decalMesh(junction, ORDER.junction, decalMaterial({ map: grain }), 'road-junctions'));
  if (crosswalks.vertexCount) group.add(decalMesh(crosswalks, ORDER.paint, decalMaterial(), 'road-crosswalks'));
  const deckMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 });
  const structures = solidMesh(structure, deckMaterial, 'road-structures');
  group.add(structures);
  cut?.twin(structures, structure);
  // A deck's running surface is lit as the ground's is, so that a road is one colour where it comes
  // down off a deck: the sky's light on the solid things of the scene is not on what is painted
  // on the ground, and would make every deck paler than the road either side of it.
  const plainDecks = surface(plainDeck, new THREE.MeshLambertMaterial({ vertexColors: true, map: grain }), 'road-plain-decks', true);
  group.add(plainDecks);
  cut?.twin(plainDecks, plainDeck);
  // The layers in their order: on the ground by being drawn one after another, on a deck by each
  // standing a hair nearer the eye than the one below. Entries that differ only in `layer` share
  // one CanvasTexture so identical road specs are neither painted nor uploaded twice.
  const laneTextures = new Map<string, ReturnType<typeof laneTexture>>();
  for (const [key, entry] of [...painted].sort((p, q) => p[1].layer - q[1].layer)) {
    const specKey = key.slice(0, key.lastIndexOf('|'));
    let texture = laneTextures.get(specKey);
    if (paint && !texture) laneTextures.set(specKey, (texture = laneTexture(entry.spec)));
    if (entry.ground.vertexCount) {
      const mesh = surface(entry.ground, decalMaterial({ map: texture }), `road-${key}`);
      mesh.renderOrder = ORDER.road + entry.layer / 4;
      group.add(mesh);
    }
    if (entry.raised.vertexCount) {
      const nearer = entry.layer - LAYER.lesser;
      const material = new THREE.MeshLambertMaterial({ map: texture ?? null, polygonOffset: nearer !== 0, polygonOffsetFactor: -nearer, polygonOffsetUnits: -2 * nearer });
      const raised = surface(entry.raised, material, `road-deck-${key}`, true);
      group.add(raised);
      cut?.twin(raised, entry.raised);
    }
  }
  return group;
}
