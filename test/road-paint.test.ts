// What is painted along a road where another lies beside it, and what of a road is a deck and what
// is paint on the ground (src/render/static/roads.ts): piece by piece on edges made up by hand,
// then as the meshes built for small scenes and for the map.

import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RoadEdge, Roads } from '../src/shared/layout.ts';
import { LANE_WIDTH, SHOULDER } from '../src/shared/road-spec.ts';
import { MeshBuilder, ribbon } from '../src/render/builder.ts';
import { ORDER } from '../src/render/static/common.ts';
import { DECK_LIFT, ELEVATED_FROM, LAYER, LINE_ROOM, buildRoads, deckSurface, heightRuns, joinedRuns, roadWidth, strips } from '../src/render/static/roads.ts';
import { LANE_PERIOD, laneTexture, type LaneSpec } from '../src/render/textures.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { SCENES, fittedScene, slipIn } from './helpers/road-scenes.ts';

const M = 'motorway' as const;
const L = 'motorway_link' as const;

/** A one-way road east along y = 0 with a point every 10 m, as high at each as `heights` says. */
function edge(heights: readonly number[], more: Partial<RoadEdge> = {}): RoadEdge {
  const pts = heights.flatMap((z, k) => [k * 10, 0, z]);
  return { a: 0, b: 1, pts, len: (heights.length - 1) * 10, cls: M, lanes: 2, back: 0, speed: 29, ...more };
}

const level = (points: number): number[] => new Array<number>(points).fill(0);

/** Every one of `list` is `value`, to a thousandth of a millimetre. */
function all(list: readonly number[], value: number): void {
  expect(list.length).toBeGreaterThan(0);
  list.forEach((w, k) => expect(w, `point ${k}`).toBeCloseTo(value, 6));
}

describe('the stretches of a road with one paint', () => {
  it('is the whole road, with its own edge lines, where nothing lies beside it', () => {
    expect(joinedRuns(edge(level(5)))).toEqual([{ from: 0, to: 4, left: 0, right: 0 }]);
  });

  it('changes a side at the point where the other road is first there, and not a point sooner', () => {
    // A lesser road on the left of the last three points: the stretch into the first of them still has the edge line.
    expect(joinedRuns(edge(level(5), { joined: { left: [0, 0, 3, 3, 3] } }))).toEqual([{ from: 0, to: 2, left: 0, right: 0 }, { from: 2, to: 4, left: 3, right: 0 }]);
    // And leaving one: the dotted line gives way to the solid one only where the solid one has begun.
    expect(joinedRuns(edge(level(5), { joined: { right: [2, 2, 2, 0, 0] } }))).toEqual([{ from: 0, to: 2, left: 0, right: 2 }, { from: 2, to: 4, left: 0, right: 0 }]);
  });

  it('has each side as it is, whatever the other is', () => {
    const runs = joinedRuns(edge(level(5), { joined: { left: [1, 1, 1, 1, 1], right: [0, 0, 3, 3, 3] } }));
    expect(runs).toEqual([{ from: 0, to: 2, left: 1, right: 0 }, { from: 2, to: 4, left: 1, right: 3 }]);
  });

  it('takes a road lying against its right for no change: the edge line there is white already', () => {
    expect(joinedRuns(edge(level(5), { joined: { right: [0, 1, 1, 1, 0] } }))).toEqual([{ from: 0, to: 4, left: 0, right: 0 }]);
    // On the left it is a change: a white line in place of the yellow one.
    expect(joinedRuns(edge(level(5), { joined: { left: [0, 1, 1, 1, 0] } })).map((run) => run.left)).toEqual([0, 1, 0]);
  });
});

describe('the strips a road is laid as', () => {
  const half = (2 * LANE_WIDTH[M] + 2 * SHOULDER[M]) / 2;
  const lanes = LANE_WIDTH[M];

  it('is one strip of the whole width on top, where nothing lies beside it', () => {
    const [only, ...rest] = strips(edge(level(4)));
    expect(rest).toEqual([]);
    expect(only).toMatchObject({ from: 0, to: 3, left: 0, right: 0, layer: LAYER.top });
    expect(only.lefts).toEqual([half, half, half, half]);
    expect(only.rights).toEqual([half, half, half, half]);
    expect(roadWidth(edge(level(4)))).toBe(2 * half);
  });

  it('is laid whole, under the greater road, where it is the lesser of two', () => {
    const laid = strips(edge(level(5), { joined: { left: [0, 0, 3, 3, 3] } }));
    expect(laid.map((s) => [s.from, s.to, s.left, s.layer])).toEqual([[0, 2, 0, LAYER.top], [2, 4, 3, LAYER.lesser]]);
    for (const s of laid) expect([...s.lefts, ...s.rights].every((w) => w === half)).toBe(true);
  });

  it('stops at the dotted line where another runs together with it, with its shoulder beyond laid lowest of all', () => {
    const laid = strips(edge(level(4), { joined: { right: [2, 2, 2, 2] } }));
    expect(laid.map((s) => s.layer)).toEqual([LAYER.top, LAYER.shoulder]);
    const [top, shoulder] = laid;
    // The lanes and room for the line along them, and no more; the other side as wide as it was.
    all(top.rights, lanes + LINE_ROOM);
    all(top.lefts, half);
    // The shoulder from just inside the line, so that nothing shows between the two, out to the road's edge.
    all(shoulder.rights, half);
    all(shoulder.lefts, LINE_ROOM - lanes);
    expect(top.rights[0] + shoulder.lefts[0]).toBeCloseTo(2 * LINE_ROOM, 9);
    // Both with the dotted line in their paint: what shows of it is the top one's.
    expect([top.right, shoulder.right]).toEqual([2, 2]);
    // And the same on the left.
    const [over, other] = strips(edge(level(4), { joined: { left: [2, 2, 2, 2] } }));
    all(over.lefts, lanes + LINE_ROOM);
    all(over.rights, half);
    all(other.lefts, half);
    all(other.rights, LINE_ROOM - lanes);
  });

  it('is no wider anywhere than the road is paved where it tapers', () => {
    // Drawn in by 2 m on the right at its end.
    const tapered = edge(level(8), { taper: [0, 0, 0, 2], joined: { right: [2, 2, 2, 2, 2, 2, 2, 2] } });
    const [top, shoulder] = strips(tapered);
    expect(shoulder.rights[0]).toBe(half);
    expect(shoulder.rights[7]).toBeCloseTo(half - 2, 9);
    expect(top.rights[7]).toBeCloseTo(Math.min(half - 2, lanes + LINE_ROOM), 9);
    for (let k = 0; k < 8; k += 1) expect(top.rights[k]).toBeLessThanOrEqual(shoulder.rights[k]);
  });
});

describe('what of a road is a deck', () => {
  // Up over a hump and down again, with a point at just the height a deck begins from.
  const hump = edge([0, 0, 0.5, 1, 2, ELEVATED_FROM + 0.1, ELEVATED_FROM, 0]);

  it('is every stretch with an end that is up, so that a deck begins and ends at points on the ground', () => {
    expect(heightRuns(hump)).toEqual([{ from: 0, to: 2, up: false }, { from: 2, to: 6, up: true }, { from: 6, to: 7, up: false }]);
    expect(heightRuns(edge(level(4)))).toEqual([{ from: 0, to: 3, up: false }]);
    expect(heightRuns(edge([6, 6, 6]))).toEqual([{ from: 0, to: 2, up: true }]);
  });

  it('is told for a part of the road as for the whole', () => {
    expect(heightRuns(hump, 3, 7)).toEqual([{ from: 3, to: 6, up: true }, { from: 6, to: 7, up: false }]);
    expect(heightRuns(hump, 0, 2)).toEqual([{ from: 0, to: 2, up: false }]);
    expect(heightRuns(hump, 4, 4)).toEqual([]);
  });

  it('has its running surface a little above the deck where the road is up, and at the road’s own height where it comes down', () => {
    const surface = deckSurface(hump);
    const heights = hump.pts.filter((_, i) => i % 3 === 2);
    expect(surface.filter((_, i) => i % 3 === 2)).toEqual(heights.map((z) => (z > ELEVATED_FROM ? z + DECK_LIFT : z)));
    expect(surface.filter((_, i) => i % 3 !== 2)).toEqual(hump.pts.filter((_, i) => i % 3 !== 2));
    // The road's own points are not written to.
    expect(hump.pts[11]).toBe(1);
    // So where a deck stretch meets a ground stretch, the two are at one height.
    for (const run of heightRuns(hump)) {
      if (!run.up) continue;
      for (const k of [run.from, run.to]) if (k > 0 && k < 7) expect(surface[k * 3 + 2], `point ${k}`).toBe(hump.pts[k * 3 + 2]);
    }
  });

  it('meets the ground with no step on every road of the map', () => {
    const { roads } = loadLayoutFromDisk();
    let ends = 0;
    let both = 0;
    roads.edges.forEach((e, id) => {
      const runs = heightRuns(e);
      const last = e.pts.length / 3 - 1;
      // Every stretch is in one run, in order.
      expect(runs[0].from, `edge ${id}`).toBe(0);
      expect(runs[runs.length - 1].to, `edge ${id}`).toBe(last);
      runs.forEach((run, r) => {
        if (r) expect(run.from, `edge ${id}`).toBe(runs[r - 1].to);
        if (r) expect(run.up, `edge ${id}`).toBe(!runs[r - 1].up);
      });
      if (runs.length > 1) both += 1;
      const surface = deckSurface(e);
      for (const run of runs) {
        if (!run.up) continue;
        for (const k of [run.from, run.to]) {
          if ((k === 0 && run.from === 0) || (k === last && run.to === last)) continue;
          ends += 1;
          expect(surface[k * 3 + 2], `edge ${id}, point ${k}`).toBe(e.pts[k * 3 + 2]);
          expect(e.pts[k * 3 + 2], `edge ${id}, point ${k}`).toBeLessThanOrEqual(ELEVATED_FROM);
        }
      }
    });
    // Roads that are a deck for part of their length and paint for the rest.
    // 38 of the map's roads, with 39 places where deck meets paint.
    expect(both).toBeGreaterThan(20);
    expect(ends).toBeGreaterThanOrEqual(both);
  });
});

/** The vertices a builder was given: where each is on the map, how high, and where in the texture. */
function vertices(builder: MeshBuilder): { x: number; y: number; h: number; u: number; v: number }[] {
  const geometry = builder.build();
  const position = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');
  return Array.from({ length: position.count }, (_, i) => ({ x: position.getX(i), y: -position.getZ(i), h: position.getY(i), u: uv.getX(i), v: uv.getY(i) }));
}

describe('a strip laid along part of a road, or over part of its width', () => {
  const pts = [0, 0, 0, 10, 0, 1, 20, 0, 2, 30, 0, 3, 40, 0, 4];
  const white = [1, 1, 1] as const;

  it('is the same strip as the whole road’s between the two points, the paint along it carrying on', () => {
    const whole = new MeshBuilder();
    ribbon(whole, pts, 3, 8, white, { vLength: LANE_PERIOD });
    const part = new MeshBuilder();
    ribbon(part, pts, 3, 8, white, { vLength: LANE_PERIOD, from: 1, to: 3 });
    // A left and a right vertex for each point.
    expect(vertices(part)).toEqual(vertices(whole).slice(2, 8));
    expect(part.triangleCount).toBe(4);
    expect(vertices(part)[0].v).toBeCloseTo(10 / LANE_PERIOD, 6);
    // Two parts that share a point have the same two vertices there.
    const rest = new MeshBuilder();
    ribbon(rest, pts, 3, 8, white, { vLength: LANE_PERIOD, from: 3, to: 4 });
    expect(vertices(rest).slice(0, 2)).toEqual(vertices(part).slice(4, 6));
  });

  it('reaches as far to each side as it is told, with the paint where it is on the whole width', () => {
    const b = new MeshBuilder();
    // From 1 m left of the line to 3 m right of it, of a road 8 m wide; then from 2 m right of it to 4 m.
    ribbon(b, pts, 3, 8, white, { lefts: [1, 1, 1, 1, 1], rights: [3, 3, 3, 3, 3], from: 0, to: 1 });
    ribbon(b, pts, 3, 8, white, { lefts: [-2, -2, -2, -2, -2], rights: [4, 4, 4, 4, 4], from: 0, to: 1 });
    const [left, right, , , inner, outer] = vertices(b);
    expect([left.y, right.y]).toEqual([1, -3]);
    expect([left.u, right.u]).toEqual([(4 - 1) / 8, (4 + 3) / 8]);
    expect([inner.y, outer.y]).toEqual([-2, -4]);
    expect([inner.u, outer.u]).toEqual([(4 + 2) / 8, 1]);
  });
});

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
  colour: string;
}

/** What was filled on a canvas made while `recordingCanvases` stands in for the page. */
interface Painted {
  width: number;
  height: number;
  rects: Rect[];
}

/** Stand in for the page's canvases with ones that keep what is filled on them: each texture's `image` is then its own record. */
function recordingCanvases(): void {
  vi.stubGlobal('document', {
    createElement: (): Painted & { getContext: () => unknown } => {
      const rects: Rect[] = [];
      const ctx = {
        fillStyle: '',
        createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        putImageData(): void {},
        fillRect(x: number, y: number, w: number, h: number): void {
          rects.push({ x, y, w, h, colour: this.fillStyle });
        },
        beginPath(): void {},
        moveTo(): void {},
        lineTo(): void {},
        stroke(): void {},
        fill(): void {},
      };
      return { width: 0, height: 0, rects, getContext: () => ctx };
    },
  });
}

const WHITE = 'rgba(232,232,226,0.95)';
const YELLOW = 'rgba(226,186,60,0.95)';

/**
 * What is painted on a lane texture along the line `at` metres from the left edge of a road
 * `metres` wide: its colour, in how many pieces, how much of the texture's length they cover and
 * how wide the line is, metres. Null where nothing is.
 */
function lineOn(texture: THREE.Texture, metres: number, at: number): { colour: string; pieces: number; share: number; width: number } | null {
  const canvas = texture.image as Painted;
  const px = canvas.width / metres;
  const on = canvas.rects.filter((r) => Math.abs(r.x + r.w / 2 - at * px) < 0.5);
  if (!on.length) return null;
  expect(new Set(on.map((r) => r.colour)).size).toBe(1);
  return { colour: on[0].colour, pieces: on.length, share: on.reduce((sum, r) => sum + r.h, 0) / canvas.height, width: on[0].w / px };
}

describe('the paint of a road’s lanes', () => {
  afterEach(() => vi.unstubAllGlobals());
  const spec: LaneSpec = { forward: 2, back: 0, laneWidth: LANE_WIDTH[M], shoulder: SHOULDER[M] };
  const metres = 2 * LANE_WIDTH[M] + 2 * SHOULDER[M];
  const LINE = 0.18;
  const whole = (colour: string) => ({ colour, pieces: 1, share: 1, width: LINE });

  function lineAt(painted: LaneSpec, at: number): ReturnType<typeof lineOn> {
    recordingCanvases();
    const found = lineOn(laneTexture(painted), metres, at);
    return found && { ...found, width: Math.round(found.width * 1000) / 1000 };
  }

  it('is a yellow line on the left of a one-way road, a white one on its right, and dashes between its lanes', () => {
    expect(lineAt(spec, SHOULDER[M])).toEqual(whole(YELLOW));
    expect(lineAt(spec, metres - SHOULDER[M])).toEqual(whole(WHITE));
    expect(lineAt(spec, SHOULDER[M] + LANE_WIDTH[M])).toEqual({ colour: WHITE, pieces: 1, share: 0.25, width: LINE });
  });

  it('is a white line on the left where another road lies against that side', () => {
    expect(lineAt({ ...spec, left: 'lane' }, SHOULDER[M])).toEqual(whole(WHITE));
  });

  it('is a dotted line where another road runs together with it: a metre of line in every four', () => {
    const dots = { colour: WHITE, pieces: 3, share: 3 / LANE_PERIOD, width: LINE };
    expect(lineAt({ ...spec, left: 'dotted' }, SHOULDER[M])).toEqual(dots);
    expect(lineAt({ ...spec, right: 'dotted' }, metres - SHOULDER[M])).toEqual(dots);
    // The other side is as it was.
    expect(lineAt({ ...spec, left: 'dotted' }, metres - SHOULDER[M])).toEqual(whole(WHITE));
    expect(lineAt({ ...spec, right: 'dotted' }, SHOULDER[M])).toEqual(whole(YELLOW));
  });

  it('is no line at all on the side where the line is the other road’s to draw', () => {
    expect(lineAt({ ...spec, left: 'none' }, SHOULDER[M])).toBeNull();
    expect(lineAt({ ...spec, left: 'none' }, metres - SHOULDER[M])).not.toBeNull();
    expect(lineAt({ ...spec, right: 'none' }, metres - SHOULDER[M])).toBeNull();
    expect(lineAt({ ...spec, right: 'none' }, SHOULDER[M])).not.toBeNull();
  });

  it('is wholly on the strip that stops at a dotted line: the line is no wider than the room left for it', () => {
    // The line is painted with its middle on the edge of the lanes, and the strip goes `LINE_ROOM` beyond that.
    expect(LINE / 2).toBeLessThan(LINE_ROOM - 0.02);
    expect(LINE_ROOM).toBeLessThan(SHOULDER[L] / 2);
  });
});

/** The meshes of a group by name, each with how high its vertices are. */
function meshes(group: THREE.Group): Map<string, { mesh: THREE.Mesh; points: { x: number; y: number; h: number }[] }> {
  const found = new Map<string, { mesh: THREE.Mesh; points: { x: number; y: number; h: number }[] }>();
  for (const child of group.children) {
    const mesh = child as THREE.Mesh;
    const position = mesh.geometry.getAttribute('position');
    found.set(mesh.name, { mesh, points: Array.from({ length: position.count }, (_, i) => ({ x: position.getX(i), y: -position.getZ(i), h: position.getY(i) })) });
  }
  return found;
}

describe('the roads as they are built to be drawn', () => {
  afterEach(() => vi.unstubAllGlobals());
  const key = (cls: typeof M | typeof L, lanes: number, left: number, right: number, layer: number): string => `${lanes}|0|${LANE_WIDTH[cls]}|${SHOULDER[cls]}|${left}|${right}|${layer}`;

  it('lays a slip road that lies against a road under that road, and the road’s shoulder under both where they run together', () => {
    recordingCanvases();
    // A slip road joins two lanes that stay two: it runs together with the road's outer lane to the node.
    const built = meshes(buildRoads(fittedScene(SCENES.taper.ways, SCENES.taper.speed).roads));
    const lesser = built.get(`road-${key(L, 1, 3, 0, LAYER.lesser)}`)!;
    const top = built.get(`road-${key(M, 2, 0, 2, LAYER.top)}`)!;
    const shoulder = built.get(`road-${key(M, 2, 0, 2, LAYER.shoulder)}`)!;
    const plain = built.get(`road-${key(M, 2, 0, 0, LAYER.top)}`)!;
    for (const made of [lesser, top, shoulder, plain]) expect(made).toBeDefined();
    // Drawn in that order on the ground, and all of it after the casing and before the junctions.
    expect(shoulder.mesh.renderOrder).toBeLessThan(lesser.mesh.renderOrder);
    expect(lesser.mesh.renderOrder).toBeLessThan(top.mesh.renderOrder);
    expect(plain.mesh.renderOrder).toBe(top.mesh.renderOrder);
    expect(shoulder.mesh.renderOrder).toBeGreaterThanOrEqual(ORDER.road);
    expect(top.mesh.renderOrder).toBeLessThan(ORDER.junction);
    // The road's top strip goes no further south than its lanes and the line along them; its shoulder strip takes up from just inside that.
    const south = (points: { y: number }[]): number => Math.min(...points.map((p) => p.y));
    const north = (points: { y: number }[]): number => Math.max(...points.map((p) => p.y));
    expect(south(top.points)).toBeCloseTo(-(LANE_WIDTH[M] + LINE_ROOM), 2);
    expect(north(shoulder.points)).toBeCloseTo(-(LANE_WIDTH[M] - LINE_ROOM), 2);
    expect(south(shoulder.points)).toBeCloseTo(-(LANE_WIDTH[M] + SHOULDER[M]), 2);
    // No deck in a scene on the ground.
    expect([...built.keys()].filter((name) => name.startsWith('road-deck-'))).toEqual([]);
  });

  it('gives a road with a slip road against it no other paint on its right, and a lesser road none on that side', () => {
    recordingCanvases();
    // The road after has a lane for the slip road: it lies against the road's lanes all the way.
    const { roads } = fittedScene(SCENES.gain.ways, SCENES.gain.speed);
    expect(roads.edges[0].joined!.right!.includes(1)).toBe(true);
    const built = meshes(buildRoads(roads));
    const names = [...built.keys()].filter((name) => /^road-\d/.test(name)).sort();
    expect(names).toEqual([`road-${key(M, 2, 0, 0, LAYER.top)}`, `road-${key(M, 3, 0, 0, LAYER.top)}`, `road-${key(L, 1, 0, 0, LAYER.top)}`, `road-${key(L, 1, 3, 0, LAYER.lesser)}`].sort());
  });

  it('paints each strip as what lies beside it there says', () => {
    recordingCanvases();
    const line = (roads: Roads, name: string, cls: typeof M | typeof L, lanes: number, right: boolean): ReturnType<typeof lineOn> => {
      const built = meshes(buildRoads(roads)).get(name);
      expect(built, name).toBeDefined();
      const metres = lanes * LANE_WIDTH[cls] + 2 * SHOULDER[cls];
      const found = lineOn((built!.mesh.material as THREE.MeshLambertMaterial).map!, metres, right ? metres - SHOULDER[cls] : SHOULDER[cls]);
      return found && { ...found, width: 0 };
    };
    const solid = (colour: string) => ({ colour, pieces: 1, share: 1, width: 0 });
    const dotted = { colour: WHITE, pieces: 3, share: 3 / LANE_PERIOD, width: 0 };
    // A slip road in from the right that runs together with the road's outer lane.
    const taper = fittedScene(SCENES.taper.ways, SCENES.taper.speed).roads;
    for (const layer of [LAYER.top, LAYER.shoulder]) {
      expect(line(taper, `road-${key(M, 2, 0, 2, layer)}`, M, 2, true)).toEqual(dotted);
      expect(line(taper, `road-${key(M, 2, 0, 2, layer)}`, M, 2, false)).toEqual(solid(YELLOW));
    }
    // The slip road has no line on the side the road is on, and its own edge line on the other.
    expect(line(taper, `road-${key(L, 1, 3, 0, LAYER.lesser)}`, L, 1, false)).toBeNull();
    expect(line(taper, `road-${key(L, 1, 3, 0, LAYER.lesser)}`, L, 1, true)).toEqual(solid(WHITE));
    expect(line(taper, `road-${key(L, 1, 0, 0, LAYER.top)}`, L, 1, false)).toEqual(solid(YELLOW));
    // The same from the left: the road's dotted line is on its left, and the slip road has none on its right.
    const mirrored = fittedScene(SCENES.taper.ways.map((w, i) => (i === 1 ? { ...w, pts: slipIn(-1) } : w)), SCENES.taper.speed).roads;
    expect(line(mirrored, `road-${key(M, 2, 2, 0, LAYER.top)}`, M, 2, false)).toEqual(dotted);
    expect(line(mirrored, `road-${key(M, 2, 2, 0, LAYER.top)}`, M, 2, true)).toEqual(solid(WHITE));
    expect(line(mirrored, `road-${key(L, 1, 0, 3, LAYER.lesser)}`, L, 1, true)).toBeNull();
    expect(line(mirrored, `road-${key(L, 1, 0, 3, LAYER.lesser)}`, L, 1, false)).toEqual(solid(YELLOW));
    // A slip road lying against the road's left, with a lane of its own after: the line between them is white, not the yellow of a left edge.
    const against = fittedScene(SCENES.gain.ways.map((w, i) => (i === 1 ? { ...w, pts: slipIn(-1) } : w)), SCENES.gain.speed).roads;
    expect(against.edges[0].joined!.left!.includes(1)).toBe(true);
    expect(line(against, `road-${key(M, 2, 1, 0, LAYER.top)}`, M, 2, false)).toEqual(solid(WHITE));
    expect(line(against, `road-${key(M, 2, 0, 0, LAYER.top)}`, M, 2, false)).toEqual(solid(YELLOW));
  });

  // A slip road down from six metres at one in a hundred, joining a road on the ground.
  const ramp = (): Roads =>
    fittedScene(
      [
        { pts: [[-600, 0, 0], [0, 0, 0]], lanes: 2, back: 0, cls: M },
        { pts: slipIn(1).map(([x, y]) => [x, y, -x / 100]), lanes: 1, back: 0, cls: L },
        { pts: [[0, 0, 0], [600, 0, 0]], lanes: 3, back: 0, cls: M },
      ],
      29,
    ).roads;

  it('builds a road that comes down off a deck as a deck and then paint, meeting at one height', () => {
    recordingCanvases();
    const roads = ramp();
    const slip = roads.edges[1];
    const runs = heightRuns(slip);
    expect(runs.map((run) => run.up)).toEqual([true, false]);
    const foot = runs[0].to;
    const built = meshes(buildRoads(roads));
    const deck = built.get(`road-deck-${key(L, 1, 0, 0, LAYER.top)}`)!;
    const ground = built.get(`road-${key(L, 1, 0, 0, LAYER.top)}`)!;
    const joined = built.get(`road-${key(L, 1, 3, 0, LAYER.lesser)}`)!;
    for (const made of [deck, ground, joined]) expect(made).toBeDefined();
    // Nothing of the lesser stretch is up: where it lies on the road it is on the ground with it.
    expect(built.has(`road-deck-${key(L, 1, 3, 0, LAYER.lesser)}`)).toBe(false);
    expect(Math.max(...joined.points.map((p) => p.h))).toBe(0);
    // The deck's surface is a little above the road while it is up, and comes down to the road's own height at its foot.
    const [fx, fz] = [slip.pts[foot * 3], slip.pts[foot * 3 + 2]];
    expect(fz).toBeLessThanOrEqual(ELEVATED_FROM);
    expect(fz).toBeGreaterThan(0);
    expect(Math.max(...deck.points.map((p) => p.h))).toBeCloseTo(6 + DECK_LIFT, 6);
    expect(Math.min(...deck.points.map((p) => p.h))).toBeCloseTo(fz, 6);
    // And the paint on the ground takes up from that height at that point.
    expect(Math.max(...ground.points.map((p) => p.h))).toBeCloseTo(fz, 6);
    const at = (points: { x: number; h: number }[]): number[] => points.filter((p) => Math.abs(p.x - fx) < 0.5).map((p) => p.h);
    expect(at(deck.points).length).toBe(2);
    expect(at(ground.points).length).toBe(2);
    for (const h of [...at(deck.points), ...at(ground.points)]) expect(h).toBeCloseTo(fz, 6);
    // The deck itself and its sides are built for it.
    expect(built.get('road-structures')!.points.length).toBeGreaterThan(0);
  });

  it('lights a deck’s surface as the ground’s is lit, and keeps the layers apart on it', () => {
    recordingCanvases();
    // The scene's sky light falls on standard materials only: a deck lit by it is paler than the same road on the ground.
    const { roads } = loadLayoutFromDisk();
    const built = meshes(buildRoads(roads));
    let decks = 0;
    let layers = 0;
    for (const [name, { mesh }] of built) {
      const material = mesh.material as THREE.MeshLambertMaterial;
      if (name === 'road-structures') continue;
      expect(material.type, name).toBe('MeshLambertMaterial');
      if (!name.startsWith('road-deck-')) continue;
      decks += 1;
      // Nearer the eye by its layer: the lesser road's as it is, the top one above it and a shoulder below.
      const layer = Number(name.split('|').pop());
      expect(material.polygonOffset, name).toBe(layer !== LAYER.lesser);
      expect(material.polygonOffsetFactor, name).toBeCloseTo(LAYER.lesser - layer, 9);
      expect(material.polygonOffsetUnits, name).toBeCloseTo(2 * (LAYER.lesser - layer), 9);
      expect(material.depthWrite, name).toBe(true);
      if (layer !== LAYER.top) layers += 1;
    }
    expect(decks).toBeGreaterThan(10);
    // Some roads lie on each other up on a deck, too.
    expect(layers).toBeGreaterThan(0);
    expect(built.get('road-plain-decks')!.points.length).toBeGreaterThan(0);
    // On the ground the layers are told apart by the order they are drawn in.
    for (const [name, { mesh }] of built) {
      if (!/^road-\d/.test(name)) continue;
      expect(mesh.renderOrder, name).toBe(ORDER.road + Number(name.split('|').pop()) / 4);
    }
  });
});
