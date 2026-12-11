// The security checkpoints at work on the map (src/sim/terminal/screening.ts and the staffing and
// screening in src/sim/terminal/terminals.ts): every open lane worked by three officers, each at
// their own post and turned to their work; passengers through each step of a lane, each step
// answered by the officer whose it is; some gone over with a wand, some with a bag opened, and one
// now and then held and led away by the police, let go again and on to their gate; nobody left
// standing in a lane. The steps themselves, on a made-up lane, are in test/screening.test.ts, and
// the poses they are drawn in, in test/screening-poses.test.ts.
//
// On 9 December the owner asked "Why is there no one working at the security gate? There needs to
// be security guards and personnel, scanning baggage, scanning people with metal detector,
// arresting potential suspects, checking ids, etc." Until then one officer stood past the far end
// of each open lane's belt and did nothing anyone could see, and passengers stood by the belt and
// walked out across the scanner's side.

import { beforeAll, describe, expect, it } from 'vitest';
import { Sim } from '../src/sim/sim.ts';
import { CONFIG } from '../src/sim/config.ts';
import { ACT, DOING, ROLE, type People } from '../src/sim/terminal/people.ts';
import { FLOOR, type Place } from '../src/sim/terminal/plan.ts';
import { JOB, SPOT, laneSpot, postOf, wayIndex, type Lane } from '../src/sim/terminal/screening.ts';
import type { Terminals } from '../src/sim/terminal/terminals.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

const layout = loadLayoutFromDisk();
const DT = CONFIG.dt;

/** Where a point is in a lane's own frame: along the way through it and across to its left, from its belt. */
function inLane(lane: Lane, x: number, y: number): [number, number] {
  const [ux, uy] = [Math.cos(lane.heading), Math.sin(lane.heading)];
  return [(x - lane.x) * ux + (y - lane.y) * uy, -(x - lane.x) * uy + (y - lane.y) * ux];
}

interface Checkpoint { place: Place; lanes: Lane[] }

function checkpointsOf(t: Terminals): Checkpoint[] {
  return t.plan.places.filter((p) => p.kind === 'checkpoint' && t.queues.has(p.id)).map((place) => ({ place, lanes: t.queues.get(place.id)!.servers.map((_, i) => t.laneAt(place, i)) }));
}

/** The lane someone stands in, if any: between its own belt and the next lane's, from before its stand to past its belt's end. */
function laneOf(checkpoints: readonly Checkpoint[], p: People, id: number): { at: Checkpoint; lane: number; a: number; c: number } | null {
  for (const at of checkpoints) {
    if (at.place.floor !== p.floor[id]) continue;
    for (let lane = 0; lane < at.lanes.length; lane += 1) {
      const [a, c] = inLane(at.lanes[lane], p.x[id], p.y[id]);
      if (a > -2.6 && a < 8 && c > -0.35 && c < 1.75) return { at, lane, a, c };
    }
  }
  return null;
}

const near = (p: People, id: number, [x, y]: readonly [number, number], within = 0.06): boolean => Math.hypot(p.x[id] - x, p.y[id] - y) < within;
const turned = (a: number, b: number): number => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

// The terminals are fitted out anew for each seed, and the staff doors with them: at most
// checkpoints one door at an end of the aisle behind the belts, at Checkpoint E with nine lanes one
// behind each lane, and at Checkpoint C with nine a wall down to the last belt's end. The lanes
// each checkpoint had on 9 December, before a lane's stand and its officers' places were asked to
// fit within the walls too, for four such fit-outs.
const LANES: Record<number, Record<string, number>> = {
  8: { 'Checkpoint A': 12, 'Checkpoint B': 14, 'Checkpoint C': 8, 'Checkpoint D': 13, 'Checkpoint E': 8, 'Checkpoint F': 22, 'Checkpoint G': 15 },
  7: { 'Checkpoint A': 10, 'Checkpoint B': 15, 'Checkpoint C': 8, 'Checkpoint D': 10, 'Checkpoint E': 9, 'Checkpoint F': 16, 'Checkpoint G': 13 },
  4: { 'Checkpoint A': 12, 'Checkpoint B': 15, 'Checkpoint C': 9, 'Checkpoint D': 13, 'Checkpoint E': 8, 'Checkpoint F': 15, 'Checkpoint G': 12 },
  1: { 'Checkpoint A': 14, 'Checkpoint B': 15, 'Checkpoint C': 9, 'Checkpoint D': 13, 'Checkpoint E': 9, 'Checkpoint F': 16, 'Checkpoint G': 12 },
};

/** Whether two stretches cross. */
function crosses(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean {
  const side = (px: number, py: number, qx: number, qy: number, rx: number, ry: number): number => (qx - px) * (ry - py) - (qy - py) * (rx - px);
  return side(ax, ay, bx, by, cx, cy) * side(ax, ay, bx, by, dx, dy) < 0 && side(cx, cy, dx, dy, ax, ay) * side(cx, cy, dx, dy, bx, by) < 0;
}

describe.each(Object.keys(LANES).map(Number))('a security checkpoint as it is laid out, fitted out by seed %i', (seed) => {
  let t: Terminals;
  let checkpoints: Checkpoint[];
  beforeAll(() => {
    t = new Sim(layout, { seed, startTime: 7 * 3600, people: true }).terminals!;
    checkpoints = checkpointsOf(t);
  });

  it('has as many lanes as before its officers and stands were given their places', () => {
    expect(Object.fromEntries(checkpoints.map((c) => [c.place.name, c.lanes.length]))).toEqual(LANES[seed]);
  });

  it('gives each lane a stand, three posts clear of the furniture, of each other and of where passengers stand, each post a way from a staff door through nothing solid, and the police a place to stand by', () => {
    const faults: string[] = [];
    for (const { place, lanes } of checkpoints) {
      const items = t.fittings.items.filter((f) => f.floor === place.floor && Math.hypot(f.x - place.x, f.y - place.y) < 90);
      const under = (x: number, y: number, kinds: readonly string[], margin: number): string | null => {
        for (const f of items) {
          if (!kinds.includes(f.kind)) continue;
          const [c, s] = [Math.cos(f.heading), Math.sin(f.heading)];
          if (Math.abs((x - f.x) * c + (y - f.y) * s) < f.length / 2 + margin && Math.abs(-(x - f.x) * s + (y - f.y) * c) < f.width / 2 + margin) return f.kind;
        }
        return null;
      };
      const walls = t.plan.walls.filter((w) => w.floor === (place.floor === FLOOR.arrivals ? 'arrivals' : 'departures'));
      // What a way goes through, if anything: a wall crossed, or a belt, bins or a stand, sampled along each leg with a little to spare.
      const through = (way: readonly (readonly number[])[]): string | null => {
        for (let k = 1; k < way.length; k += 1) {
          const [ax, ay, bx, by] = [...way[k - 1], ...way[k]];
          for (const w of walls) for (let i = 2; i < w.pts.length; i += 2) if (crosses(ax, ay, bx, by, w.pts[i - 2], w.pts[i - 1], w.pts[i], w.pts[i + 1])) return 'a wall';
          const n = Math.ceil(Math.hypot(bx - ax, by - ay) / 0.1);
          for (let j = 0; j <= n; j += 1) {
            const hit = under(ax + ((bx - ax) * j) / n, ay + ((by - ay) * j) / n, ['xray', 'bins', 'idstand'], 0.12);
            if (hit) return hit;
          }
        }
        return null;
      };
      expect(items.filter((f) => f.kind === 'idstand').length, `${place.name} stands`).toBe(lanes.length);
      const ways = t.staffWayOf(place).ways;
      // A way for each lane's three posts, and the police's: none without a point.
      expect(ways.length, `${place.name} ways`).toBe(3 * lanes.length + 1);
      expect(ways.filter((way) => way.length < 2).length, `${place.name} ways without a door`).toBe(0);
      expect(t.staffWayOf(place).makeshift, `${place.name} makeshift`).toBe(false);
      const posts: { what: string; at: [number, number] }[] = [];
      const stops: { what: string; at: [number, number] }[] = [];
      lanes.forEach((lane, i) => {
        for (const [name, job] of [['belt', JOB.belt], ['scanner', JOB.scan], ['documents', JOB.documents]] as const) {
          const post = postOf(lane, job);
          posts.push({ what: `${place.name} lane ${i + 1} ${name} post`, at: post.at });
          // The way's last point is the post, and it has a door to come by: straight from one behind its own belt, or round the belt's end.
          const way = ways[wayIndex(lanes.length, i, job)];
          if (way.length < (job === JOB.belt ? 2 : 3)) faults.push(`${place.name} lane ${i + 1} ${name}: a way of ${way.length} points`);
          if (way.length > 5) faults.push(`${place.name} lane ${i + 1} ${name}: a way of ${way.length} points, more than a walk in from outside has steps for`);
          if (Math.hypot(way[way.length - 1][0] - post.at[0], way[way.length - 1][1] - post.at[1]) > 1e-6) faults.push(`${place.name} lane ${i + 1} ${name}: its way does not end at its post`);
          const hit = through(way);
          if (hit) faults.push(`${place.name} lane ${i + 1} ${name}: its way goes through ${hit}`);
          // The further officers come round the belt's end from behind it: by no point in front of the belts' ends but in their own lane's corridor.
          way.slice(0, -1).forEach(([x, y], k) => {
            const [a, c] = inLane(lane, x, y);
            if (a < 6.9 && !(job !== JOB.belt && c > 0.3 && c < 1.3)) faults.push(`${place.name} lane ${i + 1} ${name}: point ${k} of its way is ${a.toFixed(2)} m along the lane, ${c.toFixed(2)} m across`);
          });
        }
        for (const name of ['documents', 'before', 'scanner', 'wand', 'collect', 'search', 'pass'] as const) stops.push({ what: `${place.name} lane ${i + 1} ${name}`, at: laneSpot(lane, SPOT[name]) });
        stops.push({ what: `${place.name} lane ${i + 1} belt`, at: [lane.x, lane.y] });
      });
      const police = ways[wayIndex(lanes.length, 0, JOB.police)];
      const stand = police[police.length - 1] as [number, number];
      if (police.length > 5) faults.push(`${place.name} police: a way of ${police.length} points`);
      const hit = through(police);
      if (hit) faults.push(`${place.name} police: their way goes through ${hit}`);
      // Out of the way of whoever goes through a lane or comes out of one: in no lane's corridor, between its belt and the next, and a metre and more from every lane's way out.
      lanes.forEach((lane, i) => {
        const [a, c] = inLane(lane, stand[0], stand[1]);
        if (a > -3 && a < 12 && c > -0.13 && c < 1.63) faults.push(`${place.name} police: in lane ${i + 1}'s corridor, ${a.toFixed(2)} m along it`);
        if (a > 5 && a < 12 && Math.abs(c - SPOT.pass[1]) < 1) faults.push(`${place.name} police: ${Math.abs(c - SPOT.pass[1]).toFixed(2)} m from lane ${i + 1}'s way out`);
      });
      posts.push({ what: `${place.name} police post`, at: stand });
      // Someone held at a lane is come for and led to the police's door by walks through nothing solid; at a lane with no such walk nobody is held.
      let holding = 0;
      lanes.forEach((lane, i) => {
        const walks = t.heldWalks(place, i);
        if (!walks) return;
        holding += 1;
        const [beside, at] = [laneSpot(lane, [SPOT.held[0], SPOT.held[1] + 0.75]), laneSpot(lane, SPOT.held)];
        const other = laneSpot(lane, [SPOT.held[0], SPOT.held[1] - 0.75]);
        const ends = (walk: readonly (readonly number[])[], from: readonly number[], to: readonly number[]): boolean => Math.hypot(walk[0][0] - from[0], walk[0][1] - from[1]) < 1e-6 && Math.hypot(walk[walk.length - 1][0] - to[0], walk[walk.length - 1][1] - to[1]) < 1e-6;
        // The officer from their post to a step beside them; both from there, by where they stand, to the police's door.
        if (!ends(walks.police, stand, beside) && !ends(walks.police, stand, other)) faults.push(`${place.name} lane ${i + 1}: the police's walk to someone held does not go from their post to beside them`);
        if (!ends(walks.away, walks.police[walks.police.length - 1], police[0]) || Math.hypot(walks.away[1][0] - at[0], walks.away[1][1] - at[1]) > 1e-6) faults.push(`${place.name} lane ${i + 1}: the walk away with someone held does not go by them to the police's door`);
        if (walks.police.length > 3 || walks.away.length > 5) faults.push(`${place.name} lane ${i + 1}: walks of ${walks.police.length} and ${walks.away.length} points for someone held`);
        for (const [what, walk] of [['to someone held', walks.police], ['away with someone held', walks.away], ['of someone held from their bag', [laneSpot(lane, SPOT.search), at]]] as const) {
          const hit = through(walk);
          if (hit) faults.push(`${place.name} lane ${i + 1}: the walk ${what} goes through ${hit}`);
        }
      });
      // Nearly every lane can hold: all but a last lane behind a wall, or a few lanes beyond a pillar from the police.
      expect(holding, `${place.name} lanes someone may be held at`).toBeGreaterThanOrEqual(lanes.length - 3);
      for (const post of posts) {
        const hit = under(post.at[0], post.at[1], ['xray', 'bins', 'idstand', 'scanner', 'arch', 'podium', 'plant', 'bin'], 0.2);
        if (hit) faults.push(`${post.what}: in ${hit}`);
        for (const other of posts) if (other !== post && Math.hypot(other.at[0] - post.at[0], other.at[1] - post.at[1]) < 0.6) faults.push(`${post.what}: ${Math.hypot(other.at[0] - post.at[0], other.at[1] - post.at[1]).toFixed(2)} m from ${other.what}`);
        for (const stop of stops) if (Math.hypot(stop.at[0] - post.at[0], stop.at[1] - post.at[1]) < 0.4) faults.push(`${post.what}: ${Math.hypot(stop.at[0] - post.at[0], stop.at[1] - post.at[1]).toFixed(2)} m from ${stop.what}`);
      }
      // Nor does anyone stop in furniture: the scanner and the arch are walked through, the rest stood clear of.
      for (const stop of stops) {
        const hit = under(stop.at[0], stop.at[1], ['xray', 'bins', 'idstand'], 0.1);
        if (hit) faults.push(`${stop.what}: in ${hit}`);
      }
    }
    expect(faults.slice(0, 12)).toEqual([]);
  });
});

describe('a security checkpoint at work', () => {
  it('is worked at every open lane by three officers at their posts, each answering the passenger at their step; and nobody is left in a lane', () => {
    const sim = new Sim(layout, { seed: 8, startTime: 7 * 3600, people: true });
    const t = sim.terminals!;
    const p = t.people;
    const checkpoints = checkpointsOf(t);
    const faults: string[] = [];
    const seen: Record<string, number> = { show: 0, load: 0, scan: 0, arms: 0, collect: 0, watch: 0, attended: 0, trays: 0, stowed: 0, leaving: 0 };
    // Seconds each passenger has been in a lane, by serial; and those held meanwhile.
    const inLaneFor = new Map<number, number>();
    const wasHeld = new Set<number>();
    const stepOf: Record<number, [keyof typeof SPOT | 'belt', string, number, number]> = {
      [DOING.show]: ['documents', 'show', JOB.documents, DOING.check],
      [DOING.scan]: ['scanner', 'scan', JOB.scan, DOING.wave],
      [DOING.arms]: ['wand', 'arms', JOB.scan, DOING.wand],
      [DOING.watch]: ['search', 'watch', JOB.belt, DOING.search],
      [DOING.load]: ['belt', 'load', -1, 0],
      [DOING.collect]: ['collect', 'collect', -1, 0],
    };
    const trays: number[] = [];
    // The lanes' furniture that nobody who works there walks through, by where it stands.
    const solid = t.fittings.items.filter((f) => f.kind === 'xray' || f.kind === 'bins' || f.kind === 'idstand');
    const inSolid = (floor: number, x: number, y: number): string | null => {
      for (const f of solid) {
        if (f.floor !== floor || Math.abs(f.x - x) > 5 || Math.abs(f.y - y) > 5) continue;
        const [c, sn] = [Math.cos(f.heading), Math.sin(f.heading)];
        if (Math.abs((x - f.x) * c + (y - f.y) * sn) < f.length / 2 - 0.1 && Math.abs(-(x - f.x) * sn + (y - f.y) * c) < f.width / 2 - 0.1) return f.kind;
      }
      return null;
    };
    const walked = new Set<number>();
    for (let k = 0; k < (50 * 60) / DT; k += 1) {
      sim.step();
      const now = sim.time;
      for (const h of t.heldNow()) wasHeld.add(p.serial[h.person]);
      // Whoever works a lane, coming to it, at it or leaving it, let go half way or not, is never in its furniture.
      for (let id = 0; id < p.high; id += 1) {
        if (!p.alive[id] || (p.role[id] !== ROLE.security && p.role[id] !== ROLE.officer) || p.act[id] === ACT.away) continue;
        if (Math.hypot(p.x[id] - p.px[id], p.y[id] - p.py[id]) < 1e-4) continue;
        walked.add(p.serial[id]);
        const hit = inSolid(p.floor[id], p.x[id], p.y[id]);
        if (hit) faults.push(`officer #${p.serial[id]} walking through a ${hit} at ${p.x[id].toFixed(1)}, ${p.y[id].toFixed(1)}`);
      }
      // The posts: every lane that calls people has its three officers, three different people, each where they belong and turned to their work.
      if (k % 10 === 0) {
        for (const { place, lanes } of checkpoints) {
          t.queues.get(place.id)!.servers.forEach((s, i) => {
            if (!s.open || !s.attended) return;
            seen.attended += 1;
            const ids = t.lanePosts(place, i).map((key) => t.workerAt(key));
            if (ids.some((id) => id < 0) || new Set(ids).size !== 3) return void faults.push(`${place.name} lane ${i + 1}: called to with officers ${ids.join(', ')}`);
            [JOB.belt, JOB.scan, JOB.documents].forEach((job, j) => {
              const post = postOf(lanes[i], job);
              if (p.role[ids[j]] !== ROLE.security) faults.push(`${place.name} lane ${i + 1}: post ${j} worked by someone of role ${p.role[ids[j]]}`);
              if (!near(p, ids[j], post.at)) faults.push(`${place.name} lane ${i + 1}: the officer of post ${j} is ${Math.hypot(p.x[ids[j]] - post.at[0], p.y[ids[j]] - post.at[1]).toFixed(2)} m from it`);
              else if (turned(p.facing[ids[j]], post.facing) > 0.02) faults.push(`${place.name} lane ${i + 1}: the officer of post ${j} faces ${p.facing[ids[j]].toFixed(2)}, not ${post.facing.toFixed(2)}`);
            });
          });
        }
      }
      // The posts someone stands at: whoever works one, and a holder seeing its work out before a break nobody covers.
      const stoodAt = new Set(t.postHolders().filter((h) => h.worked || (h.onBreak === 'closing' && h.atPost)).map((h) => h.key));
      // The steps: whoever does something with their hands stands where it is done, and the officer whose step it is answers.
      for (let id = 0; id < p.high; id += 1) {
        if (!p.alive[id] || p.role[id] !== ROLE.passenger || p.act[id] === ACT.away) continue;
        const busy = now < p.doingUntil[id] ? p.doing[id] : DOING.none;
        if (busy === DOING.none && p.act[id] !== ACT.served && p.act[id] !== ACT.exit) continue;
        const where = laneOf(checkpoints, p, id);
        if (!where) continue;
        const serial = p.serial[id];
        if (!wasHeld.has(serial)) inLaneFor.set(serial, (inLaneFor.get(serial) ?? 0) + DT);
        // Nobody walks off from a lane with someone still on their way out of it: in the scanner, at the belt's end, by an opened bag.
        if (p.act[id] === ACT.exit) {
          seen.leaving += 1;
          for (const key of t.lanePosts(where.at.place, where.lane)) if (!stoodAt.has(key)) faults.push(`#${serial} at ${where.at.place.name} lane ${where.lane + 1}: on their way out of it, and nobody at post ${key}`);
        }
        const step = stepOf[busy];
        if (!step || busy === DOING.held) continue;
        const [spot, name, job, answer] = step;
        const lane = where.at.lanes[where.lane];
        const at = spot === 'belt' ? ([lane.x, lane.y] as const) : laneSpot(lane, SPOT[spot]);
        // Standing: not on the last of the way there.
        if (Math.hypot(p.x[id] - p.px[id], p.y[id] - p.py[id]) > 1e-4) continue;
        if (!near(p, id, at)) {
          faults.push(`#${serial} at ${where.at.place.name} lane ${where.lane + 1}: ${name} ${Math.hypot(p.x[id] - at[0], p.y[id] - at[1]).toFixed(2)} m from where it is done`);
          continue;
        }
        seen[name] += 1;
        if (busy === DOING.scan && lane.arch) faults.push(`#${serial} at ${where.at.place.name} lane ${where.lane + 1}: hands up in an arch`);
        if (job < 0) continue;
        const officer = t.workerAt(t.lanePosts(where.at.place, where.lane)[job === JOB.belt ? 0 : job === JOB.scan ? 1 : 2]);
        // An officer may have just gone on a break, their cover on the way: then nobody answers; otherwise theirs does.
        if (officer >= 0 && !(now < p.doingUntil[officer] && p.doing[officer] === answer)) faults.push(`#${serial} at ${where.at.place.name} lane ${where.lane + 1}: ${name}, and the officer does ${now < p.doingUntil[officer] ? p.doing[officer] : 0}, not ${answer}`);
      }
      // What rides the belts is on a belt, between where things are put on it and its end.
      if (k % 10 === 0) {
        t.beltTrays(now, trays);
        for (let j = 0; j < trays.length; j += 4) {
          seen.trays += 1;
          const on = checkpoints.some(({ place, lanes }) => place.floor === trays[j + 2] && lanes.some((lane) => {
            const [a, c] = inLane(lane, trays[j], trays[j + 1]);
            return Math.abs(c - (-0.75)) < 0.01 && a > -0.9 && a < 6.4;
          }));
          if (!on) faults.push(`a tray at ${trays[j].toFixed(1)}, ${trays[j + 1].toFixed(1)} on no belt`);
        }
        for (let id = 0; id < p.high; id += 1) if (p.alive[id] && t.thingsOnBelt(id, now)) {
          seen.stowed += 1;
          if (!laneOf(checkpoints, p, id) && !t.heldNow().some((h) => h.person === id)) faults.push(`#${p.serial[id]}: their things on a belt, and they nowhere in a lane`);
        }
      }
      if (faults.length > 40) break;
    }
    expect(faults.slice(0, 12)).toEqual([]);
    // Enough of each seen for the above to have held of something.
    expect(seen.attended).toBeGreaterThan(5000);
    for (const [name, least] of [['show', 2000], ['load', 10000], ['scan', 1000], ['collect', 3000], ['arms', 300], ['watch', 600], ['trays', 2000], ['stowed', 2000], ['leaving', 20000]] as const) expect(seen[name], name).toBeGreaterThan(least);
    expect(t.screened.wanded).toBeGreaterThan(60);
    expect(t.screened.searched).toBeGreaterThan(40);
    // Officers seen on their feet: those come to lanes opened in the fifty minutes, covers, and those let go.
    expect(walked.size).toBeGreaterThan(150);
    // Nobody left in a lane: the longest anyone was in one, a large party at the belt and a bag opened after.
    const longest = Math.max(...inLaneFor.values());
    expect(inLaneFor.size).toBeGreaterThan(1200);
    expect(longest).toBeLessThan(280);
    // And the lines are served as they were: within the ten minutes the lanes are opened for, and a little.
    for (const { place } of checkpoints) {
      const queue = t.queues.get(place.id)!;
      expect(queue.totalServed, place.name).toBeGreaterThan(100);
      expect(queue.totalWait / queue.totalServed, `${place.name} mean wait`).toBeLessThan(600);
      expect(queue.longestWait, `${place.name} longest wait`).toBeLessThan(900);
    }
  }, 120_000);

  it('holds someone for the police, who lead them away by the staff door; lets them go again, on to their gate; and the officer goes back to stand by', () => {
    // Every traveller on their own whose bag is opened is held, here: one at a time at each checkpoint.
    const held = CONFIG.screening.held as { share: number; away: [number, number]; police: number };
    const kept = { ...held };
    Object.assign(held, { share: 1, away: [240, 420], police: 120 });
    try {
      const sim = new Sim(layout, { seed: 8, startTime: 7 * 3600, people: true });
      const t = sim.terminals!;
      const p = t.people;
      const faults: string[] = [];
      // Each one held: by serial, what was seen of them.
      const cases = new Map<number, { id: number; place: Place; waitedFrom: number; led: number; gone: number; back: number; apart: number[]; behind: number; airside: boolean; left: boolean; ledWith: number }>();
      for (let k = 0; k < (75 * 60) / DT; k += 1) {
        sim.step();
        const now = sim.time;
        for (const h of t.heldNow()) {
          const serial = p.serial[h.person];
          let c = cases.get(serial);
          if (!c) cases.set(serial, c = { id: h.person, place: h.place, waitedFrom: -1, led: -1, gone: -1, back: -1, apart: [], behind: 0, airside: false, left: false, ledWith: -1 });
          if (h.state === 'waiting' && c.waitedFrom < 0) c.waitedFrom = now;
          if (h.state === 'waiting') {
            // By their opened bag, not moving, until they are come for.
            const [a, cc] = inLane(t.laneAt(h.place, [...t.queues.get(h.place.id)!.servers.keys()].find((i) => near(p, h.person, laneSpot(t.laneAt(h.place, i), SPOT.search), 0.05)) ?? 0), p.x[h.person], p.y[h.person]);
            if (Math.hypot(a - SPOT.search[0], cc - SPOT.search[1]) > 0.05) faults.push(`#${serial}: waiting for the police ${Math.hypot(a - SPOT.search[0], cc - SPOT.search[1]).toFixed(2)} m from their bag`);
          }
          if (h.state === 'led') {
            if (c.led < 0) c.led = now;
            const police = t.workerAt(`${h.place.id}:police`);
            if (p.act[h.person] === ACT.away) {
              if (c.gone < 0) c.gone = now;
            } else if (c.gone < 0) {
              // On the way to the door: hands behind their back, the officer a step behind and no further.
              if (!(now < p.doingUntil[h.person] && p.doing[h.person] === DOING.held)) faults.push(`#${serial}: led away with their hands free`);
              const officer = [...Array(p.high).keys()].find((id) => p.alive[id] && p.role[id] === ROLE.officer && now < p.doingUntil[id] && p.doing[id] === DOING.escort && p.floor[id] === h.place.floor && Math.hypot(p.x[id] - p.x[h.person], p.y[id] - p.y[h.person]) < 6);
              if (officer === undefined) faults.push(`#${serial}: led away by nobody (the post's officer is ${police})`);
              else {
                c.ledWith = officer;
                if (p.act[officer] !== ACT.away && now - c.led > 2) c.apart.push(Math.hypot(p.x[officer] - p.x[h.person], p.y[officer] - p.y[h.person]));
              }
            }
          }
        }
        for (const [serial, c] of cases) {
          if (!p.alive[c.id] || p.serial[c.id] !== serial) {
            c.left = true;
            continue;
          }
          if (c.gone >= 0 && c.back < 0 && p.act[c.id] !== ACT.away) c.back = now;
          if (c.gone >= 0 && c.back < 0) c.behind += DT;
          if (p.floor[c.id] === FLOOR.airside) c.airside = true;
        }
        if (faults.length > 40) break;
      }
      expect(faults.slice(0, 12)).toEqual([]);
      const all = [...cases.values()];
      expect(all.length).toBeGreaterThan(12);
      expect(new Set(all.map((c) => c.place.name)).size).toBeGreaterThanOrEqual(5);
      // Those held long enough ago to have been through all of it.
      const through = all.filter((c) => c.waitedFrom >= 0 && c.waitedFrom < sim.time - 20 * 60);
      expect(through.length).toBeGreaterThan(6);
      for (const c of through) {
        const who = `#${p.serial[c.id]} at ${c.place.name}`;
        // Come for within two minutes, led to the door, behind it as long as said, and out again.
        expect(c.led - c.waitedFrom, `${who}: come for`).toBeLessThan(120);
        expect(c.led, who).toBeGreaterThan(0);
        expect(c.gone - c.led, `${who}: to the door`).toBeLessThan(150);
        expect(c.gone, who).toBeGreaterThan(0);
        expect(c.back, `${who}: out again`).toBeGreaterThan(0);
        expect(c.behind, `${who}: behind the door`).toBeGreaterThanOrEqual(240 - 2 * DT);
        expect(c.behind, `${who}: behind the door`).toBeLessThanOrEqual(420 + 2 * DT);
        // The officer kept a step behind: never on top of them, never left behind, and with them at
        // every step of the walk from two seconds into it. Few steps, at the lane by the door: a quick
        // walker is through it three and a half seconds after they are come for. (Until 9 December
        // this asked for more than two steps seen, whoever walked and wherever from.)
        expect(c.apart.length, `${who}: led`).toBe(Math.round((c.gone - c.led - 2) / DT) - 1);
        expect(c.apart.length, `${who}: led`).toBeGreaterThan(0);
        expect(Math.min(...c.apart), `${who}: the officer's nearest`).toBeGreaterThan(0.45);
        expect(Math.max(...c.apart), `${who}: the officer's furthest`).toBeLessThan(2.2);
      }
      // Let go, they went on airside, or home if their flight shut while they were held; nobody is
      // held for ever. (Until 9 December this asked after whoever had their place among the people
      // at the end: one let go at Checkpoint C after their flight had shut went home by the curb,
      // and the next to be given the place, on their way in, was asked.)
      const longAgo = all.filter((c) => c.back >= 0 && c.back < sim.time - 6 * 60);
      expect(longAgo.length).toBeGreaterThan(3);
      for (const [serial, c] of cases) if (longAgo.includes(c)) expect(c.airside || c.left, `#${serial}: airside after being let go, or gone`).toBe(true);
      expect(t.screened.held).toBe(all.filter((c) => c.led >= 0).length);
      expect(t.screened.released).toBeGreaterThanOrEqual(through.length - 1);
      expect(t.heldNow().length).toBeLessThanOrEqual(7);
      // The officers are back at their posts by the lanes, or with someone now.
      for (const h of t.postHolders().filter((h) => h.key.endsWith(':police'))) {
        const busy = t.heldNow().some((x) => `${x.place.id}:police` === h.key);
        if (!busy && h.onBreak === 'no' && p.act[h.holder] !== ACT.away) expect(h.atPost || p.act[h.holder] === ACT.toPoint || p.act[h.holder] === ACT.wait, `${h.key} back at their post`).toBe(true);
      }
    } finally {
      Object.assign(held, kept);
    }
  }, 180_000);

  it('leads someone held away at a walk, the officer a step behind, however fast they came; and lets them go at their own pace again', () => {
    // Until 10 December one running for a flight whose doors were about to close was led away at
    // their run, the officer running too and five metres behind them (at Checkpoint E, seed 8 from
    // 07:00, once its lanes opened spread along their row). Here everyone of a boarding flight not
    // yet at its gate runs for it, so that some of those held come running, and the flights of
    // some begin to close while they are held. Everyone comes with no bags to check in, half an
    // hour to an hour before their flight, about when it begins to board: some reach the
    // checkpoint after it has begun, running, and some just before, and are held as it begins. And
    // three in ten have a bag opened at the belt's end, so that each checkpoint holds someone again
    // soon after it lets the last one go. (Until 10 December everyone came as on any day, and the
    // cases came about on seed 8 alone: on each of seeds 1 to 4 one count or the other fell short.)
    const held = CONFIG.screening.held as { share: number; away: [number, number]; police: number };
    const kept = { ...held };
    const turnaround = CONFIG.turnaround as { hurryFrom: number };
    const hurryFrom = turnaround.hurryFrom;
    const search = CONFIG.screening.search as { share: number };
    const searched = search.share;
    const showUps = Object.values(CONFIG.travellers.showUp) as { errand: number; lateShare: number; late: [number, number] }[];
    const shownUp = showUps.map((s) => ({ ...s }));
    Object.assign(held, { share: 1, away: [240, 420], police: 120 });
    turnaround.hurryFrom = 60;
    search.share = 0.3;
    for (const s of showUps) Object.assign(s, { errand: 0, lateShare: 1, late: [1800, 3600] });
    try {
      const sim = new Sim(layout, { seed: 8, startTime: 7 * 3600, people: true });
      const t = sim.terminals!;
      const p = t.people;
      const [walk, run] = [CONFIG.staff.pace, CONFIG.turnaround.run[0]];
      // Each one held, by serial: their pace as they stood by their bag, and as they were led; the
      // officer's distance from them at each step of it from two seconds in; their pace once let go.
      const cases = new Map<number, { id: number; place: string; came: number; led: number; ledAt: number; apart: number[]; behind: boolean; out: number }>();
      for (let k = 0; k < (75 * 60) / DT; k += 1) {
        sim.step();
        const now = sim.time;
        const holding = new Set<number>();
        for (const h of t.heldNow()) {
          const serial = p.serial[h.person];
          holding.add(serial);
          let c = cases.get(serial);
          if (!c) cases.set(serial, (c = { id: h.person, place: h.place.name, came: -1, led: -1, ledAt: 0, apart: [], behind: false, out: -1 }));
          if (h.state === 'waiting') c.came = p.speed[h.person];
          if (h.state !== 'led' || c.behind) continue;
          if (p.act[h.person] === ACT.away) {
            c.behind = true;
            continue;
          }
          if (c.led < 0) c.led = now;
          c.ledAt = Math.max(c.ledAt, p.speed[h.person]);
          const officer = [...Array(p.high).keys()].find((id) => p.alive[id] && p.role[id] === ROLE.officer && now < p.doingUntil[id] && p.doing[id] === DOING.escort && p.floor[id] === h.place.floor && Math.hypot(p.x[id] - p.x[h.person], p.y[id] - p.y[h.person]) < 6);
          if (officer !== undefined && p.act[officer] !== ACT.away && now - c.led > 2) c.apart.push(Math.hypot(p.x[officer] - p.x[h.person], p.y[officer] - p.y[h.person]));
        }
        // Out from behind the door, and let go.
        for (const [serial, c] of cases) if (c.behind && c.out < 0 && !holding.has(serial) && p.alive[c.id] && p.serial[c.id] === serial && p.act[c.id] !== ACT.away) c.out = p.speed[c.id];
      }
      const led = [...cases.values()].filter((c) => c.led >= 0);
      expect(led.filter((c) => c.came >= run && c.out >= 0).length, 'held who came running, led away and let go').toBeGreaterThanOrEqual(3);
      // Those who walked in and were let go running: their flight began to close while they were held.
      expect(led.filter((c) => c.came < run && c.out >= run).length, 'held who walked in and ran once let go').toBeGreaterThanOrEqual(1);
      for (const c of led) {
        const who = `#${p.serial[c.id]} at ${c.place}, come at ${c.came.toFixed(2)} m/s`;
        expect(c.came, who).toBeGreaterThan(0);
        // At a walk: the officer's own pace, or theirs if slower (as paces are kept, in single
        // precision); and the officer a step behind.
        expect(c.ledAt, `${who}: led away at`).toBe(Math.fround(Math.min(c.came, walk)));
        if (c.apart.length > 0) {
          expect(Math.min(...c.apart), `${who}: the officer's nearest`).toBeGreaterThan(0.45);
          expect(Math.max(...c.apart), `${who}: the officer's furthest`).toBeLessThan(2.2);
        }
        // Let go, at their own pace again: one running for their flight runs on for it.
        if (c.out >= 0) expect(c.out, `${who}: let go at`).toBeGreaterThanOrEqual(c.came);
      }
    } finally {
      Object.assign(held, kept);
      turnaround.hurryFrom = hurryFrom;
      search.share = searched;
      showUps.forEach((s, k) => Object.assign(s, shownUp[k]));
    }
  }, 180_000);

  it('sets the officer leading someone held off a second after them, and brings one who falls behind back to a step behind them at a brisk walk', () => {
    // Until 11 December the officer leading someone held to the staff door had a second's wait in
    // their script, lost a step setting off after it, and walked at the pace the one held was led
    // at all the way there. Where each stood from the first point, and the part of a step each lost
    // arriving at it, could leave them two seconds behind the whole way (2.34 m at 1.17 m/s at
    // Checkpoint C, seed 5 from 07:00, in 'sees someone held through…' below), or once they walked
    // briskly while further back, over two metres behind for the first seconds of it (Checkpoint F,
    // seed 8 from 07:00, with the walk that looks on past its next stretch). Here each one led
    // hurries on at twice that pace for their first two seconds, so that every officer falls two
    // to three metres behind: they are to set off a second after the one held sets off, half a
    // second after being called to lead them, and be a step behind them again twelve seconds in.
    const held = CONFIG.screening.held as { share: number; away: [number, number]; police: number };
    const kept = { ...held };
    const search = CONFIG.screening.search as { share: number };
    const searched = search.share;
    Object.assign(held, { share: 1, away: [240, 420], police: 120 });
    search.share = 0.3;
    try {
      const sim = new Sim(layout, { seed: 8, startTime: 7 * 3600, people: true });
      const t = sim.terminals!;
      const p = t.people;
      // Each one led, by serial: their officer, where the officer stood and when they set off, when
      // the one held was first seen led and at what pace, and the officer's distance from them at
      // each step of the way from twelve seconds in.
      const cases = new Map<number, { id: number; place: string; officer: number; x: number; y: number; setOff: number; led: number; pace: number; apart: number[]; away: boolean }>();
      for (let k = 0; k < (45 * 60) / DT; k += 1) {
        sim.step();
        const now = sim.time;
        for (const h of t.heldNow()) {
          if (h.state !== 'led' || h.police < 0) continue;
          const serial = p.serial[h.person];
          let c = cases.get(serial);
          const o = h.police;
          if (!c) cases.set(serial, (c = { id: h.person, place: h.place.name, officer: o, x: p.x[o], y: p.y[o], setOff: -1, led: now, pace: p.speed[h.person], apart: [], away: false }));
          if (c.setOff < 0 && Math.hypot(p.x[o] - c.x, p.y[o] - c.y) > 0.05) c.setOff = now;
          if (c.away) continue;
          if (p.act[h.person] === ACT.away) {
            c.away = true;
            continue;
          }
          // Hurrying on for two seconds, and at the pace they are led at after.
          p.speed[h.person] = now - c.led < 2 ? 2 * c.pace : c.pace;
          if (now - c.led > 12 && p.act[o] !== ACT.away) c.apart.push(Math.hypot(p.x[o] - p.x[h.person], p.y[o] - p.y[h.person]));
        }
      }
      const set = [...cases.values()].filter((c) => c.setOff >= 0);
      expect(set.length, 'officers seen setting off').toBeGreaterThanOrEqual(10);
      for (const c of set) expect(c.setOff - c.led, `#${p.serial[c.id]} at ${c.place}: the officer set off after, seconds`).toBeLessThanOrEqual(1.5);
      const seen = [...cases.values()].filter((c) => c.apart.length > 0);
      expect(seen.length, 'led long enough to be seen twelve seconds in').toBeGreaterThanOrEqual(10);
      for (const c of seen) {
        const who = `#${p.serial[c.id]} at ${c.place}`;
        expect(Math.min(...c.apart), `${who}: the officer's nearest`).toBeGreaterThan(0.45);
        expect(Math.max(...c.apart), `${who}: the officer's furthest`).toBeLessThan(2.2);
      }
    } finally {
      Object.assign(held, kept);
      search.share = searched;
    }
  }, 180_000);

  it("keeps someone held behind the door as long as the hold is, though their flight's doors close meanwhile", () => {
    // Until 10 December the doors closing on the flight of someone held behind a checkpoint's staff
    // door sent them home from behind it at once, 357.5 s into a hold of 480 s at the least
    // (Checkpoint F, seed 4 from 09:35, in test/staff-breaks.test.ts). Here everyone screened is
    // held, for 20 to 25 minutes, and comes half an hour to an hour before their flight, so that
    // the doors of some close while they are behind the door. A checkpoint holds one at a time, so
    // two hours of it: over the 75 minutes it ran until 11 December only seed 8 let more than ten
    // go, and seeds 1 to 7 let 5, 6, 7, 9, 8, 8 and 10 go. Over two hours seeds 1 to 8 let 15, 10,
    // 14, 17, 18, 18, 17 and 18 go, and the flights of 6, 0, 2, 2, 2, 5, 1 and 4 of them close
    // meanwhile: on seed 2's quiet morning too few to count.
    const held = CONFIG.screening.held as { share: number; away: [number, number]; police: number };
    const kept = { ...held };
    const showUps = Object.values(CONFIG.travellers.showUp) as { errand: number; lateShare: number; late: [number, number] }[];
    const shownUp = showUps.map((s) => ({ ...s }));
    Object.assign(held, { share: 1, away: [1200, 1500], police: 120 });
    for (const s of showUps) Object.assign(s, { errand: 0, lateShare: 1, late: [1800, 3600] });
    try {
      const sim = new Sim(layout, { seed: 8, startTime: 7 * 3600, people: true });
      const t = sim.terminals!;
      const p = t.people;
      const visits = (t as unknown as { book: { visits: Map<number, { doorsClosed: boolean }> } }).book.visits;
      // Each one behind the door, by serial: when they went in and came out, and whether their
      // flight's doors closed between.
      const cases = new Map<number, { id: number; place: string; inAt: number; outAt: number; flight?: { doorsClosed: boolean }; closedIn: boolean; closed: boolean }>();
      for (let k = 0; k < (120 * 60) / DT; k += 1) {
        sim.step();
        const now = sim.time;
        const holding = new Set<number>();
        for (const h of t.heldNow()) {
          const serial = p.serial[h.person];
          holding.add(serial);
          if (h.state !== 'led' || p.act[h.person] !== ACT.away || cases.has(serial)) continue;
          const flight = visits.get(p.visit[h.person]);
          cases.set(serial, { id: h.person, place: h.place.name, inAt: now, outAt: -1, flight, closedIn: flight?.doorsClosed ?? false, closed: false });
        }
        for (const [serial, c] of cases) {
          if (c.outAt >= 0 || holding.has(serial) && p.act[c.id] === ACT.away) continue;
          if (p.alive[c.id] !== 1 || p.serial[c.id] !== serial || p.act[c.id] === ACT.away) continue;
          c.outAt = now;
          c.closed = !c.closedIn && (c.flight?.doorsClosed ?? false);
        }
      }
      const out = [...cases.values()].filter((c) => c.outAt >= 0);
      expect(out.length, 'held behind the door and let go').toBeGreaterThan(10);
      expect(out.filter((c) => c.closed).length, "held whose flight's doors closed while they were behind the door").toBeGreaterThanOrEqual(1);
      for (const c of out) expect(c.outAt - c.inAt, `#${p.serial[c.id]} at ${c.place}${c.closed ? ', their flight closed meanwhile' : ''}: behind the door`).toBeGreaterThanOrEqual(held.away[0]);
    } finally {
      Object.assign(held, kept);
      showUps.forEach((s, k) => Object.assign(s, shownUp[k]));
    }
  }, 180_000);

  it('leaves nobody standing by their bag for an officer who is no longer coming: they go on', () => {
    const held = CONFIG.screening.held as { share: number; away: [number, number]; police: number };
    const kept = { ...held };
    Object.assign(held, { share: 1 });
    try {
      const sim = new Sim(layout, { seed: 8, startTime: 7 * 3600, people: true });
      const t = sim.terminals!;
      const p = t.people;
      // The first few held: as each is seen waiting, the officer on the way to them is taken from the world.
      const cases: { id: number; serial: number; at: number; place: string }[] = [];
      for (let k = 0; k < (40 * 60) / DT && cases.length < 4; k += 1) {
        sim.step();
        for (const h of t.heldNow()) {
          if (h.state !== 'waiting' || h.police < 0 || cases.some((c) => c.serial === p.serial[h.person])) continue;
          p.remove(h.police);
          cases.push({ id: h.person, serial: p.serial[h.person], at: sim.time, place: h.place.name });
        }
      }
      expect(cases.length).toBe(4);
      const airside = new Set<number>();
      const gone = new Set<number>();
      let longest = 0;
      for (let k = 0; k < (12 * 60) / DT; k += 1) {
        sim.step();
        for (const c of cases) {
          const here = p.alive[c.id] === 1 && p.serial[c.id] === c.serial;
          if (!here) gone.add(c.serial);
          else if (p.floor[c.id] === FLOOR.airside) airside.add(c.serial);
          // Let go within a look or two of the staff's keeping, never led off, and no longer held.
          if (t.heldNow().some((h) => h.person === c.id && here)) longest = Math.max(longest, sim.time - c.at);
          if (here && p.act[c.id] === ACT.away) throw new Error(`#${c.serial} led away by nobody`);
        }
      }
      expect(longest).toBeLessThan(12);
      for (const c of cases) expect(airside.has(c.serial) || gone.has(c.serial), `#${c.serial} at ${c.place}: airside after their officer was gone`).toBe(true);
      expect(airside.size).toBeGreaterThanOrEqual(3);
    } finally {
      Object.assign(held, kept);
    }
  }, 120_000);

  it('sees someone held through though the officer with them is let go from the post meanwhile, relieved at a change of shift or done covering a break', () => {
    // Until 10 December the hold ended with the officer's time at the post: done covering a break
    // as its holder came back, the officer leading someone away at Checkpoint B turned back, and
    // the one held went on to the door and behind it alone (seed 8 from 07:00, with everyone on
    // their own whose bag is opened held, as above); and one waiting for an officer let go had
    // their bag closed and went on. Here everyone at a post has a four-minute rest every quarter of
    // an hour, none staggered, so that the covers at the checkpoints' police posts are sent back
    // while out for someone held, at checkpoints that hold one after another from 07:00: as it was,
    // one led away at Checkpoint D went the last of the way to the door without their officer.
    const held = CONFIG.screening.held as { share: number; away: [number, number]; police: number };
    const kept = { ...held };
    const breaks = CONFIG.staff.breaks as { rest: { minutes: number; every: number; least: number }; stagger: number };
    const [rest, stagger] = [{ ...breaks.rest }, breaks.stagger];
    Object.assign(held, { share: 1, away: [240, 420], police: 120 });
    Object.assign(breaks.rest, { minutes: 4, every: 0.25, least: 0.2 });
    breaks.stagger = 0;
    try {
      const sim = new Sim(layout, { seed: 8, startTime: 7 * 3600, people: true });
      const t = sim.terminals!;
      const p = t.people;
      // Each one held, by serial, from when their officer is called: whether the officer was let go
      // from the post while with them, when they were led away and whether behind the door, and the
      // steps of the way there, from two seconds into it as above, without the officer a step
      // behind them leading them.
      const cases = new Map<number, { id: number; place: string; key: string; from: number; officer: number; serial: number; handed: boolean; led: number; away: boolean; alone: number }>();
      for (let k = 0; k < (75 * 60) / DT; k += 1) {
        sim.step();
        const posts = new Map(t.postHolders().map((h) => [h.key, h]));
        for (const h of t.heldNow()) {
          let c = cases.get(p.serial[h.person]);
          if (!c && h.state === 'waiting' && h.police >= 0) {
            const key = `${h.place.id}:police`;
            cases.set(p.serial[h.person], (c = { id: h.person, place: h.place.name, key, from: sim.time, officer: h.police, serial: p.serial[h.police], handed: false, led: -1, away: false, alone: 0 }));
          }
          if (!c) continue;
          const post = posts.get(c.key);
          if (!post || (post.holder !== c.officer && post.cover !== c.officer)) c.handed = true;
          if (h.state !== 'led') continue;
          if (c.led < 0) c.led = sim.time;
          const o = c.officer;
          if (p.act[h.person] === ACT.away) c.away = true;
          else if (!c.away && sim.time - c.led > 2 && !(p.alive[o] === 1 && p.serial[o] === c.serial && sim.time < p.doingUntil[o] && p.doing[o] === DOING.escort && (p.act[o] === ACT.away || Math.hypot(p.x[o] - p.x[h.person], p.y[o] - p.y[h.person]) < 2.2))) c.alone += 1;
        }
      }
      const handed = [...cases.values()].filter((c) => c.handed && c.from < sim.time - 15 * 60);
      expect(handed.length).toBeGreaterThan(2);
      for (const c of handed) {
        const who = `#${p.serial[c.id]} at ${c.place}`;
        expect(c.led >= 0 && c.away, `${who}: led away and behind the door`).toBe(true);
        expect(c.alone, `${who}: steps led with their officer not a step behind`).toBe(0);
      }
    } finally {
      Object.assign(held, kept);
      Object.assign(breaks.rest, rest);
      breaks.stagger = stagger;
    }
  }, 180_000);
});
