// Which lane leads into which where roads join and part (RoadNet.connect), on the small scenes of
// road-scenes.ts and on the map: lanes lead where they point, none crosses another to get there,
// and the stretch where two roads' lanes lie one over the other is known.

import { beforeAll, describe, expect, it } from 'vitest';
import type { Roads } from '../src/shared/layout.ts';
import { LANE_WIDTH } from '../src/shared/road-spec.ts';
import { RoadNet, type LanePoint, type Link } from '../src/sim/roads/net.ts';
import type { Pose } from '../src/sim/roads/pose.ts';
import { loadLayoutFromDisk, loadMappedLayoutFromDisk } from './helpers/layout.ts';
import { LONE, SCENES, fittedScene, place, run, type FittedScene } from './helpers/road-scenes.ts';
import { roadsOf } from './helpers/small-roads.ts';

const made = (name: keyof typeof SCENES): FittedScene => fittedScene(SCENES[name].ways, SCENES[name].speed);
/** A link's connections as [first lane, last lane, the way led into, the lane the first lands in]. */
const leads = (on: FittedScene, way: number): number[][] => on.net.links[on.link(way)].next.map((c) => [c.lo, c.hi, on.net.links[c.link].edge, c.base]);
/** The lane of the next link each lane of a link lands in, by `way` of the next link. */
const lands = (on: FittedScene, way: number, next: number): number[] => {
  const link = on.net.links[on.link(way)];
  const c = link.next.find((c) => on.net.links[c.link].edge === next)!;
  return Array.from({ length: c.hi - c.lo + 1 }, (_, k) => on.net.landingLane(c, c.lo + k));
};
/** How far apart the middles of two lanes are, `s` metres along each of their links. */
function apart(net: RoadNet, a: Link, laneA: number, sa: number, b: Link, laneB: number, sb: number): number {
  const p: LanePoint = { x: 0, y: 0, z: 0, heading: 0 };
  const q: LanePoint = { x: 0, y: 0, z: 0, heading: 0 };
  net.point(a, sa, laneA, p);
  net.point(b, sb, laneB, q);
  return Math.hypot(p.x - q.x, p.y - q.y);
}

describe('lanes that run on into the next road', () => {
  it('lead where they point at a merge', () => {
    // The slip road's lane onto the road's outer lane, which the road's own outer lane leads to as well.
    const taper = made('taper');
    expect(leads(taper, 0)).toEqual([[0, 1, 2, 0]]);
    expect(leads(taper, 1)).toEqual([[0, 0, 2, 1]]);
    // Onto the lane the road gains.
    const gain = made('gain');
    expect(leads(gain, 0)).toEqual([[0, 1, 2, 0]]);
    expect(leads(gain, 1)).toEqual([[0, 0, 2, 2]]);
    // A ramp of two onto the fifth lane and the sixth.
    const weave = made('weave');
    expect(leads(weave, 0)).toEqual([[0, 4, 2, 0]]);
    expect(leads(weave, 1)).toEqual([[0, 1, 2, 4]]);
    // Two roads of one lane into one, and into two.
    const zip = made('zip');
    expect([leads(zip, 0), leads(zip, 1)]).toEqual([[[0, 0, 2, 0]], [[0, 0, 2, 0]]]);
    const swap = made('swap');
    expect([leads(swap, 0), leads(swap, 1)]).toEqual([[[0, 0, 2, 0]], [[0, 0, 2, 1]]]);
  });

  it('lead where they point at a fork', () => {
    const fork = made('fork');
    expect(leads(fork, 0)).toEqual([[0, 1, 1, 0], [2, 2, 2, 0]]);
    // The middle lane of three leads both ways.
    const option = made('option');
    expect(leads(option, 0)).toEqual([[0, 1, 1, 0], [1, 2, 2, 0]]);
    const weave = made('weave');
    expect(leads(weave, 2)).toEqual([[0, 4, 3, 0], [4, 5, 4, 0]]);
    const swap = made('swap');
    expect(leads(swap, 2)).toEqual([[0, 0, 3, 0], [1, 1, 4, 0]]);
    for (const [on, way] of [[fork, 0], [option, 0], [weave, 2], [swap, 2]] as const) expect(on.net.links[on.link(way)].pointed).toBe(true);
  });

  it('end in the lane beside where the road has one fewer', () => {
    // Three lanes into two: the right-hand one ends, and what is in it lands in the lane beside.
    const drop = made('drop');
    expect(lands(drop, 0, 1)).toEqual([0, 1, 1]);
    // A ramp of two where the road gains no lane: both land in its outer lane, the inner one
    // running into it and the outer one ending. Neither reaches the road's middle lane.
    const double = made('double');
    expect(lands(double, 0, 2)).toEqual([0, 1, 2]);
    expect(lands(double, 1, 2)).toEqual([2, 2]);
  });

  it('keep their order across the road where two roads come in side by side, whichever the map lists first', () => {
    // Two slip roads of one lane into a street of two narrower ones, as the fit leaves them: each ends beside the
    // other, not at the node, and neither over a lane of the street. They point the same way, so which is on the
    // left is told from where they lie, and the one on the left leads to the left-hand lane.
    for (const first of [1, -1]) {
      const roads = roadsOf(
        [
          { pts: [[-300, 2.6 * first], [0, 0]], lanes: 1, back: 0, cls: 'motorway_link' },
          { pts: [[-300, -2.6 * first], [0, 0]], lanes: 1, back: 0, cls: 'motorway_link' },
          { pts: [[0, 0], [300, 0]], lanes: 2, back: 0, cls: 'tertiary' },
        ],
        22,
      );
      roads.edges[0].pts = [-300, 2.6 * first, 0, 0, 2.6 * first, 0];
      roads.edges[1].pts = [-300, -2.6 * first, 0, 0, -2.6 * first, 0];
      const net = new RoadNet(roads);
      const lane = (way: number): number => net.links.find((l) => l.edge === way)!.next[0].base;
      const [left, right] = first > 0 ? [0, 1] : [1, 0];
      expect([lane(left), lane(right)], `the one on the ${first > 0 ? 'left' : 'right'} listed first`).toEqual([0, 1]);
    }
  });

  it('bring what is in a lane that ends across before the road has narrowed, not after', () => {
    // Three lanes into two: the right-hand lane's paving ends at the node. A car left in it is still in it 45 m
    // before, and in the lane beside by the node.
    const drop = made('drop');
    const before = drop.net.links[drop.link(0)];
    const after = drop.net.links[drop.link(1)];
    const car = place(drop, 'car', [0, 1], 2, before.len - 120, 25);
    const pose: Pose = { x: 0, y: 0, z: 0, heading: 0 };
    const p: LanePoint = { x: 0, y: 0, z: 0, heading: 0 };
    const off = { own: 0, beside: 0, early: 0, late: 0 };
    run(drop, 9, () => {
      for (const between of [0.25, 0.5, 0.75, 1]) {
        drop.poser.pose(car, between, pose);
        if (pose.x >= -60 && pose.x <= -45) {
          off.early += 1;
          off.own = Math.max(off.own, Math.abs(pose.y - drop.net.point(before, before.len + pose.x, 2, p).y));
        } else if (pose.x >= -3 && pose.x <= 30) {
          off.late += 1;
          off.beside = Math.max(off.beside, Math.abs(pose.y - drop.net.point(after, Math.max(0, pose.x), 1, p).y));
        }
      }
    });
    expect(Math.min(off.early, off.late)).toBeGreaterThan(3);
    expect(off.own).toBeLessThan(0.3);
    expect(off.beside).toBeLessThan(0.5);
  });

  it('lead somewhere of their own on a short piece of road too: that is not the inside of a junction', () => {
    // 40 m of three lanes before they part into two and a slip road of one.
    const on = fittedScene(LONE.shortFork.ways, LONE.shortFork.speed);
    const piece = on.net.links[on.link(1)];
    expect(piece.len).toBeLessThan(60);
    expect(piece.pointed).toBe(true);
    expect(leads(on, 1)).toEqual([[0, 1, 2, 0], [2, 2, 3, 0]]);
    // What is in each lane and wants the slip road goes onto it from the lane that leads there and from the one
    // beside, and from two lanes off where its own lane leads.
    const into = [0, 1, 2].map((lane) => on.net.links[on.net.leadsTo(piece, lane, on.link(3))!.link].edge);
    expect(into).toEqual([2, 3, 3]);
  });

  it('would cross as the map draws the roads', () => {
    // As mapped the ramp's line comes in to the middle of the road, and its lanes with it: pointed
    // at the middle of five lanes, they would be led into the middle of the six.
    const mapped = new RoadNet(made('weave').mapped);
    const ramp = mapped.links.find((l) => l.edge === 1)!;
    expect(ramp.next[0].base).toBeLessThan(4);
  });
});

describe('lanes of two roads that lie one over the other', () => {
  it('are known to each other for as far as they do, where a lane leads both ways', () => {
    const option = made('option');
    const { net } = option;
    const on = net.links[option.link(1)];
    const slip = net.links[option.link(2)];
    expect(on.twins[0]).toEqual([]);
    expect(slip.twins[1]).toEqual([]);
    expect(on.twins[1]).toEqual([{ link: slip.id, lane: 0, until: slip.twins[0][0].until }]);
    expect(slip.twins[0]).toEqual([{ link: on.id, lane: 1, until: on.twins[1][0].until }]);
    // Until they are a lane apart, less the half metre two vehicles may be drawn nearer than that.
    const until = on.twins[1][0].until;
    const clear = (LANE_WIDTH[on.cls] + LANE_WIDTH[slip.cls]) / 2 - 0.5;
    expect(until).toBeGreaterThan(60);
    expect(until).toBeLessThan(150);
    expect(apart(net, on, 1, until, slip, 0, until)).toBeGreaterThanOrEqual(clear);
    expect(apart(net, on, 1, until - 5, slip, 0, until - 5)).toBeLessThan(clear);
    expect(apart(net, on, 1, 0, slip, 0, 0)).toBeLessThan(0.5);
  });

  it('are none where each lane leads one way only', () => {
    for (const name of ['fork', 'swap', 'gain', 'taper', 'drop'] as const) {
      const on = made(name);
      for (const link of on.net.links) expect(link.twins.flat(), `${name}, way ${link.edge}`).toEqual([]);
    }
  });

  it('leave each lane the rest of its road to itself', () => {
    // A lane's own stretch: from where it is clear of a lane that sprang from the same one, to
    // where another road's lane runs into the lane it leads to.
    const option = made('option');
    const on = option.net.links[option.link(1)];
    const slip = option.net.links[option.link(2)];
    const until = on.twins[1][0].until;
    expect(option.net.ownStretch(on, 0)).toEqual([0, on.len]);
    expect(option.net.ownStretch(on, 1)).toEqual([until, on.len]);
    expect(option.net.ownStretch(slip, 0)).toEqual([until, slip.len]);

    const taper = made('taper');
    const { net } = taper;
    const main = net.links[taper.link(0)];
    const ramp = net.links[taper.link(1)];
    expect(net.ownStretch(main, 0)).toEqual([0, main.len]);
    const [from, to] = net.ownStretch(main, 1);
    const [rampFrom, rampTo] = net.ownStretch(ramp, 0);
    expect([from, rampFrom]).toEqual([0, 0]);
    // The last hundred metres and more of each is where the two run together.
    const back = main.len - to;
    expect(back).toBeGreaterThan(80);
    expect(back).toBeLessThanOrEqual(150);
    expect(ramp.len - rampTo).toBe(back);
    const clear = (LANE_WIDTH[main.cls] + LANE_WIDTH[ramp.cls]) / 2 - 0.5;
    expect(apart(net, main, 1, to, ramp, 0, rampTo)).toBeGreaterThanOrEqual(clear);
    expect(apart(net, main, 1, to + 5, ramp, 0, rampTo + 5)).toBeLessThan(clear);

    // A lane with a lane of its own to run on into has all of its road.
    const gain = made('gain');
    for (const link of gain.net.links) for (let lane = 0; lane < link.lanes; lane += 1) expect(gain.net.ownStretch(link, lane)).toEqual([0, link.len]);
  });

  it('are not taken for one where one road passes over the other', () => {
    // The fork again, with the slip road climbing away at once: 3 m up within 30 m.
    const ways = SCENES.option.ways.map((way, i) => (i === 2 ? { ...way, pts: way.pts.map(([x, y]) => [x, y, x / 10]) } : way));
    const lifted = fittedScene(ways, 29);
    const on = lifted.net.links[lifted.link(1)];
    const level = made('option');
    expect(on.twins[1][0].until).toBeLessThanOrEqual(25);
    expect(level.net.links[level.link(1)].twins[1][0].until).toBeGreaterThan(60);
  });
});

/** One-way and of a class whose lanes are fitted. */
const fits = (l: Link): boolean => l.opposing === 0 && l.cls !== 'service' && l.cls !== 'airside';
const fast = (l: Link): boolean => l.cls === 'motorway' || l.cls === 'motorway_link';
const turn = (from: number, to: number): number => Math.abs(Math.atan2(Math.sin(to - from), Math.cos(to - from)));
/** Roads that meet at less than this run on into each other, radians. */
const SHALLOW = 0.6;

interface Measure {
  /** How far each lane that runs on steps sideways at its node, metres: all of them, and those between freeways and their ramps. */
  steps: number[];
  fastSteps: number[];
  /** Links that two roads or more run on into, and those of them where the lanes come in crossed; and likewise the links that part. */
  joins: number;
  crossedJoins: Link[];
  forks: number;
  crossedForks: Link[];
  /** Metres of lane lying over a lane of another road going the same way: within 160 m along the road of a node both come to or both come from, elsewhere, and over two such lanes at once. */
  overNear: number;
  overElsewhere: number;
  overTwo: number;
}

/**
 * How well the lanes of the one-way roads fit each other, measured from where the lanes are and
 * what they lead to, with nothing taken from the fit itself.
 */
function measure(roads: Roads): Measure {
  const net = new RoadNet(roads);
  const p: LanePoint = { x: 0, y: 0, z: 0, heading: 0 };
  const q: LanePoint = { x: 0, y: 0, z: 0, heading: 0 };
  const out: Measure = { steps: [], fastSteps: [], joins: 0, crossedJoins: [], forks: 0, crossedForks: [], overNear: 0, overElsewhere: 0, overTwo: 0 };
  const heading = (link: Link, s: number): number => net.point(link, s, 0, p).heading;
  for (const a of net.links) {
    if (!fits(a)) continue;
    for (const c of a.next) {
      const b = net.links[c.link];
      if (!fits(b) || turn(heading(a, a.len), heading(b, 0)) > SHALLOW) continue;
      for (let lane = c.lo; lane <= c.hi; lane += 1) {
        // A lane that ends there, with no lane of its own to run on into, steps across by a lane as it must.
        const to = c.base + lane - c.lo;
        if (to < 0 || to > b.lanes - 1) continue;
        const step = apart(net, a, lane, a.len, b, to, 0);
        out.steps.push(step);
        if (fast(a) && fast(b)) out.fastSteps.push(step);
      }
    }
  }
  // Lanes in order across the road, 20 m short of the node and 20 m past it: the lanes they lead to are in the same order.
  for (const b of net.links) {
    if (!fits(b) || b.prev.length < 2) continue;
    const along = heading(b, 0);
    net.point(b, 0, 0, q);
    const feeders: { across: number; lands: number }[] = [];
    let shallow = true;
    for (const id of b.prev) {
      const a = net.links[id];
      const c = a.next.find((c) => c.link === b.id)!;
      if (!fits(a) || turn(heading(a, a.len), along) > SHALLOW) shallow = false;
      for (let lane = c.lo; lane <= c.hi; lane += 1) {
        net.point(a, Math.max(0, a.len - 20), lane, p);
        feeders.push({ across: (p.x - q.x) * Math.sin(along) - (p.y - q.y) * Math.cos(along), lands: net.landingLane(c, lane) });
      }
    }
    if (!shallow) continue;
    out.joins += 1;
    feeders.sort((x, y) => x.across - y.across);
    if (feeders.some((f, i) => i > 0 && f.lands < feeders[i - 1].lands)) out.crossedJoins.push(b);
  }
  for (const a of net.links) {
    if (!fits(a) || a.next.length < 2) continue;
    const along = heading(a, a.len);
    net.point(a, a.len, 0, q);
    const led: { across: number; lane: number }[] = [];
    let shallow = true;
    for (const c of a.next) {
      const b = net.links[c.link];
      if (!fits(b) || turn(along, heading(b, 0)) > SHALLOW) shallow = false;
      for (let lane = c.lo; lane <= c.hi; lane += 1) {
        net.point(b, Math.min(b.len, 20), net.landingLane(c, lane), p);
        led.push({ across: (p.x - q.x) * Math.sin(along) - (p.y - q.y) * Math.cos(along), lane });
      }
    }
    if (!shallow) continue;
    out.forks += 1;
    led.sort((x, y) => x.across - y.across);
    if (led.some((l, i) => i > 0 && l.lane < led[i - 1].lane)) out.crossedForks.push(a);
  }
  // A point of each lane every 5 m, and the lanes of other roads whose own points are within most of a lane of it.
  interface Sample {
    x: number;
    y: number;
    z: number;
    heading: number;
    link: Link;
    lane: number;
    s: number;
  }
  const EVERY = 5;
  const CELL = 12;
  const NEAR = 2.4;
  const grid = new Map<number, Sample[]>();
  const samples: Sample[] = [];
  for (const link of net.links) {
    if (!fits(link)) continue;
    for (let lane = 0; lane < link.lanes; lane += 1) {
      for (let s = EVERY / 2; s < link.len; s += EVERY) {
        net.point(link, s, lane, p);
        const sample = { x: p.x, y: p.y, z: p.z, heading: p.heading, link, lane, s };
        samples.push(sample);
        const key = Math.floor(p.x / CELL) * 100003 + Math.floor(p.y / CELL);
        const cell = grid.get(key);
        if (cell) cell.push(sample);
        else grid.set(key, [sample]);
      }
    }
  }
  const runOn = (a: Link, b: Link): boolean => a.next.some((c) => c.link === b.id) || b.next.some((c) => c.link === a.id);
  /** The nodes within 160 m of a point of a link going on along the road (`ahead`), or back along it, through whatever it leads to or from. */
  const reached = (link: Link, s: number, ahead: boolean): Set<number> => {
    const found = new Map<number, number>();
    const walk = (at: Link, gone: number): void => {
      const node = ahead ? at.to : at.from;
      if (gone > 160 || (found.get(node) ?? Infinity) <= gone) return;
      found.set(node, gone);
      for (const other of ahead ? at.next.map((c) => c.link) : at.prev) walk(net.links[other], gone + net.links[other].len);
    };
    walk(link, ahead ? link.len - s : s);
    return new Set(found.keys());
  };
  /** Whether two points of two roads are within 160 m of a node both roads come to, or both come from. */
  const meet = (a: Sample, b: Sample, ahead: boolean): boolean => {
    const nodes = reached(b.link, b.s, ahead);
    for (const node of reached(a.link, a.s, ahead)) if (nodes.has(node)) return true;
    return false;
  };
  for (const a of samples) {
    const cx = Math.floor(a.x / CELL);
    const cy = Math.floor(a.y / CELL);
    const over = new Set<number>();
    let near = true;
    for (let i = -1; i <= 1; i += 1) {
      for (let j = -1; j <= 1; j += 1) {
        for (const b of grid.get((cx + i) * 100003 + cy + j) ?? []) {
          if (b.link.edge === a.link.edge || runOn(a.link, b.link)) continue;
          if (Math.hypot(a.x - b.x, a.y - b.y) > NEAR || Math.abs(a.z - b.z) > 2 || turn(a.heading, b.heading) > 0.26) continue;
          over.add(b.link.id * 16 + b.lane);
          if (!meet(a, b, true) && !meet(a, b, false)) near = false;
        }
      }
    }
    if (!over.size) continue;
    if (over.size > 1) out.overTwo += EVERY;
    if (near) out.overNear += EVERY;
    else out.overElsewhere += EVERY;
  }
  return out;
}

describe('the lanes of the map', () => {
  let mapped: Measure;
  let fitted: Measure;
  beforeAll(() => {
    mapped = measure(loadMappedLayoutFromDisk().roads);
    fitted = measure(loadLayoutFromDisk().roads);
  });
  const over = (steps: number[], metres: number): number => steps.filter((s) => s > metres).length;

  it('run on from one freeway link into the next without stepping sideways', () => {
    // As the map draws them, two in five of the lanes that run on between freeways and ramps step
    // by a metre and more at the node, some by the width of the road.
    expect(mapped.fastSteps.length).toBeGreaterThan(400);
    expect(over(mapped.fastSteps, 1)).toBeGreaterThan(150);
    expect(Math.max(...mapped.fastSteps)).toBeGreaterThan(8);
    // Fitted, a dozen: at ramps that end in a junction, and where a ramp narrows beside another.
    expect(fitted.fastSteps.length).toBeGreaterThan(400);
    expect(over(fitted.fastSteps, 1)).toBeLessThanOrEqual(13);
    expect(Math.max(...fitted.fastSteps)).toBeLessThan(2.2);
    // And on every kind of one-way road, under a third of what there was, and by more than 2 m at
    // little more than half of the places there were: what is left is at junctions on the
    // streets, where the roads that meet are not side by side.
    expect(over(mapped.steps, 1)).toBeGreaterThan(600);
    expect(over(mapped.steps, 2)).toBeGreaterThan(28);
    expect(over(fitted.steps, 1)).toBeLessThan(200);
    expect(over(fitted.steps, 2)).toBeLessThan(20);
  });

  it('do not cross where roads join or part', () => {
    // As mapped, at a third of the joins and a quarter of the forks a lane is led across another.
    expect(mapped.joins).toBeGreaterThan(60);
    expect(mapped.forks).toBeGreaterThan(60);
    expect(mapped.crossedJoins.length).toBeGreaterThan(15);
    expect(mapped.crossedForks.length).toBeGreaterThan(12);
    // Fitted: nowhere that a road parts, and at two places where two roads of two lanes become
    // one of two, on the terminal's own roads and on East Millbrae Avenue. Never on a freeway or a ramp.
    expect(fitted.crossedJoins.filter(fast)).toEqual([]);
    expect(fitted.crossedJoins.length).toBeLessThanOrEqual(2);
    expect(fitted.crossedForks.length).toBe(0);
  });

  it('lie over a lane of another road only where the two run together into one', () => {
    // As mapped: 10 km of lane over another road's lane, some of it over two at once, and some
    // nowhere near a node the two roads both come to or both come from.
    expect(mapped.overNear + mapped.overElsewhere).toBeGreaterThan(9000);
    expect(mapped.overTwo).toBeGreaterThan(700);
    expect(mapped.overElsewhere).toBeGreaterThan(200);
    // Fitted: under half of that, each stretch the last of a slip road before the node where it
    // joins or the first after the one where it leaves...
    expect(fitted.overNear).toBeLessThan(4500);
    // ...none anywhere else, and never over two lanes.
    expect(fitted.overElsewhere).toBe(0);
    expect(fitted.overTwo).toBe(0);
  });

  it('carry on along the road that keeps its name, where another like it parts from it or joins it', () => {
    // Two roads of as many lanes and one class out of a node, or into one, one of them with the
    // name of the road before, or after, and as many lanes as it: all of those lanes run straight
    // on between the two, and it is the other that is a lane over. As the map lists them, the
    // other comes first at three forks of the Arrivals road and one of the Departures road.
    const net = new RoadNet(loadLayoutFromDisk().roads);
    const alike = (pair: readonly Link[]): boolean => pair.length === 2 && pair.every(fits) && pair[0].lanes === pair[1].lanes && pair[0].cls === pair[1].cls;
    const found = { parting: 0, joining: 0 };
    for (const link of net.links) {
      if (!fits(link) || !link.name) continue;
      for (const joining of [false, true]) {
        const pair = joining ? link.prev.map((id) => net.links[id]) : link.next.map((c) => net.links[c.link]);
        if (!alike(pair)) continue;
        const named = pair.filter((other) => other.name === link.name && other.lanes === link.lanes);
        if (named.length !== 1) continue;
        found[joining ? 'joining' : 'parting'] += 1;
        const c = joining ? net.connection(named[0].id, link.id)! : net.connection(link.id, named[0].id)!;
        expect([c.lo, c.hi, c.base], `${link.name}, link ${link.id}, ${joining ? 'joined by' : 'parting into'} link ${named[0].id}`).toEqual([0, link.lanes - 1, 0]);
      }
    }
    expect(found.parting).toBeGreaterThanOrEqual(9);
    expect(found.joining).toBeGreaterThanOrEqual(16);
  });
});
