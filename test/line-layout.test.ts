// Where the airport's service lines stand: check-in halls, security checkpoints, customs and the
// gates' boarding lines. Two lines' waiting areas on one level would put their ropes through each
// other and their people in each other's lanes; an indoor wall through a waiting area puts ropes
// through the wall; a security lane on the far side of a wall from its line has its travellers
// walk through the wall to reach it; a checkpoint laid out along a step of the walking grid stands
// at an angle to the building; an exit put by the plan before the lanes are laid can stand among
// them, those leaving by it walking through a belt to it. Each was seen in the app (seed 8, 07:00)
// or the walking study before it was held here.
// Bound: the layout as built, and from it the three ways people take that it alone decides: from a
// line's head to the server that called, out from the server once served, and into a line from
// where a walk to it ends. How people use the lines otherwise, test/line-membership.test.ts,
// test/line-joining.test.ts and the studies in tools/studies/.

import { beforeAll, describe, expect, it } from 'vitest';
import { Sim } from '../src/sim/sim.ts';
import { ACT, STEP } from '../src/sim/terminal/people.ts';
import { Obstacles } from '../src/sim/behaviour/walking/obstacles.ts';
import { cellToTake } from '../src/sim/behaviour/walking/steering.ts';
import { CONFIG } from '../src/sim/config.ts';
import { doorFacing, FLOOR, squaredTo, type Place } from '../src/sim/terminal/plan.ts';
import { LANE_WIDTH, SPACING, wayToServer, wayFromServer, type ServiceQueue } from '../src/sim/terminal/queue.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

const layout = loadLayoutFromDisk();

/** Whether segment a–b crosses segment c–d, touching aside. */
function crosses(a: readonly number[], b: readonly number[], c: readonly number[], d: readonly number[]): boolean {
  const o = (p: readonly number[], q: readonly number[], r: readonly number[]): number => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const [d1, d2, d3, d4] = [o(c, d, a), o(c, d, b), o(a, b, c), o(a, b, d)];
  return ((d1 > 1e-9 && d2 < -1e-9) || (d1 < -1e-9 && d2 > 1e-9)) && ((d3 > 1e-9 && d4 < -1e-9) || (d3 < -1e-9 && d4 > 1e-9));
}

function inside(poly: readonly (readonly number[])[], x: number, y: number): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/** The corners of a line's waiting area. */
function corners(queue: ServiceQueue): number[][] {
  const s = queue.shape;
  const [ux, uy] = [Math.cos(s.heading), Math.sin(s.heading)];
  const [L, H] = [s.length / 2, s.width / 2];
  return [[L, H], [L, -H], [-L, -H], [-L, H]].map(([a, b]) => [s.x + ux * a - uy * b, s.y + uy * a + ux * b]);
}

/** The least distance between segment a–b and segment c–d. */
function segmentGap(a: readonly number[], b: readonly number[], c: readonly number[], d: readonly number[]): number {
  if (crosses(a, b, c, d)) return 0;
  const toSegment = (p: readonly number[], q: readonly number[], r: readonly number[]): number => {
    const [dx, dy] = [r[0] - q[0], r[1] - q[1]];
    const k = Math.max(0, Math.min(1, ((p[0] - q[0]) * dx + (p[1] - q[1]) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(p[0] - q[0] - k * dx, p[1] - q[1] - k * dy);
  };
  return Math.min(toSegment(a, c, d), toSegment(b, c, d), toSegment(c, a, b), toSegment(d, a, b));
}

/** The segments of a line's ropes, each x, y to x, y. */
function ropeSegments(queue: ServiceQueue): number[][][] {
  const out: number[][][] = [];
  for (const rope of queue.ropes()) for (let i = 2; i < rope.length; i += 2) out.push([[rope[i - 2], rope[i - 1]], [rope[i], rope[i + 1]]]);
  return out;
}

/** Whether two convex outlines share floor: an edge of one crosses an edge of the other, or one holds a corner of the other. */
function overlap(a: number[][], b: number[][]): boolean {
  if (a.some(([x, y]) => inside(b, x, y)) || b.some(([x, y]) => inside(a, x, y))) return true;
  return a.some((p, i) => b.some((q, j) => crosses(p, a[(i + 1) % a.length], q, b[(j + 1) % b.length])));
}

describe('the service lines, as laid out', () => {
  let lines: { place: Place; queue: ServiceQueue }[] = [];
  let walls: { level: 'arrivals' | 'departures'; pts: number[] }[] = [];
  let sim: Sim;
  beforeAll(() => {
    sim = new Sim(layout, { seed: 8, startTime: 7 * 3600, people: true });
    const t = sim.terminals!;
    lines = [...t.queues].map(([placeId, queue]) => ({ place: t.plan.places[placeId], queue }));
    walls = t.plan.walls.map((w) => ({ level: w.floor, pts: w.pts }));
  });
  const levelOf = (p: Place): 'arrivals' | 'departures' => (p.floor === 0 ? 'arrivals' : 'departures');

  it('keeps every waiting area clear of every other on its level', () => {
    expect(lines.length).toBeGreaterThan(100);
    const clashes: string[] = [];
    for (let i = 0; i < lines.length; i += 1) {
      for (let j = i + 1; j < lines.length; j += 1) {
        if (levelOf(lines[i].place) !== levelOf(lines[j].place)) continue;
        if (overlap(corners(lines[i].queue), corners(lines[j].queue))) clashes.push(`${lines[i].place.name} and ${lines[j].place.name}`);
      }
    }
    expect(clashes).toEqual([]);
  });

  it('leaves room to walk between any two lines\' ropes on a level', () => {
    // Clear of each other is not enough: on 3 December gate A15's line ended 9 cm from A12's, the
    // feet of their stanchions over each other, and four other pairs of gates' lines stood under
    // half a metre apart. Two lines' ropes are a lane's width apart at the least, as a line's own are.
    const ropes = lines.map(({ queue }) => ropeSegments(queue));
    const near: string[] = [];
    let pairs = 0;
    for (let i = 0; i < lines.length; i += 1) {
      for (let j = i + 1; j < lines.length; j += 1) {
        if (levelOf(lines[i].place) !== levelOf(lines[j].place)) continue;
        pairs += 1;
        let least = Infinity;
        for (const [a, b] of ropes[i]) for (const [c, d] of ropes[j]) least = Math.min(least, segmentGap(a, b, c, d));
        if (least < LANE_WIDTH - 1e-6) near.push(`${lines[i].place.name} and ${lines[j].place.name}: ${least.toFixed(2)} m`);
      }
    }
    expect(pairs).toBeGreaterThan(5000);
    expect(near).toEqual([]);
  });

  it('faces every gate\'s readers out of its door, square to the wall it is in', () => {
    // Laid out by the way the parked aircraft points, a quarter of the gates' lines ran at more than
    // 30° to their walls, gate A15's at 45° to A12's beside it (3 December); and once the readers
    // faced the door, turning a line to the floor behind as other places' are turned eleven gates'
    // lanes a quarter turn from their readers as drawn. The two lanes stand side by side across the
    // way out, each scanned party walks on out of the door, where there is floor ahead to walk, and
    // each lane's reader, as drawn, faces back into the room.
    const polys = layout.terminals.buildings.map((b) => b.poly);
    const readers = sim.terminals!.fittings.items.filter((f) => f.kind === 'reader');
    const gates = lines.filter((l) => l.place.kind === 'holdroom');
    const off: string[] = [];
    const degrees = (a: number): string => ((a * 180) / Math.PI).toFixed(0);
    let walkedOn = 0;
    for (const { place, queue } of gates) {
      const stand = layout.airfield.stands.find((s) => `Gate ${s.id}` === place.name)!;
      const out = doorFacing(polys, stand.door![0], stand.door![1], stand.heading + Math.PI);
      const [ux, uy] = [Math.cos(out), Math.sin(out)];
      const [a, b] = queue.servers;
      if (b && Math.abs(((b.x - a.x) * ux + (b.y - a.y) * uy) / Math.hypot(b.x - a.x, b.y - a.y)) > 0.02) off.push(`${place.name}: lanes side by side along the way out, ${degrees(out)}°`);
      for (const s of queue.servers) {
        if (Math.hypot(s.exitX - s.x, s.exitY - s.y) > 0.01) {
          walkedOn += 1;
          const exit = Math.atan2(s.exitY - s.y, s.exitX - s.x);
          if (!(Math.cos(exit - out) > 0.9998)) off.push(`${place.name}: out of the readers at ${degrees(exit)}°, the wall's way out ${degrees(out)}°`);
        }
        // A fitting's heading runs along its length, a quarter turn from the way it faces.
        const reader = readers.reduce((best, f) => (Math.hypot(f.x - s.x, f.y - s.y) < Math.hypot(best.x - s.x, best.y - s.y) ? f : best));
        const faces = reader.heading - Math.PI / 2;
        if (!(Math.hypot(reader.x - s.x, reader.y - s.y) < 1.5 && Math.cos(faces - out - Math.PI) > 0.9998)) off.push(`${place.name}: reader drawn facing ${degrees(faces)}°, the wall's way out ${degrees(out)}°`);
      }
    }
    expect(gates.length).toBeGreaterThan(100);
    expect(walkedOn).toBeGreaterThan(50);
    expect(off).toEqual([]);
  });

  it('waits every gate\'s line at its own readers', () => {
    // Moved aside to be longer, gate A14's line had its head 10.7 m from its readers and A15's 7 m,
    // and F18's beside the readers of F17, the next gate, its people walking through them. A gate's
    // line waits straight behind its readers, along the glass from beside them or fanned out between,
    // back from them no more than a step and a half.
    const spot = { x: 0, y: 0, dx: 0, dy: 0 };
    const far: string[] = [];
    let gates = 0;
    for (const { place, queue } of lines) {
      if (place.kind !== 'holdroom') continue;
      gates += 1;
      queue.spotAt(0, spot);
      const mx = queue.servers.reduce((sum, s) => sum + s.x, 0) / queue.servers.length;
      const my = queue.servers.reduce((sum, s) => sum + s.y, 0) / queue.servers.length;
      const d = Math.hypot(spot.x - mx, spot.y - my);
      if (d > 6) far.push(`${place.name}: ${d.toFixed(1)} m`);
    }
    expect(gates).toBeGreaterThan(100);
    expect(far).toEqual([]);
  });

  it('stands a line past its ropes in no other line\'s waiting area', () => {
    // A line longer than its ropes goes on past them in one file, and past that in a crowd round
    // its end, on the floor there is; that is no other line's lanes (Terminals.layOutLine's
    // `tail`). The first 250 places past each line's ropes.
    const areas = lines.map(({ queue }) => corners(queue));
    const spot = { x: 0, y: 0, dx: 0, dy: 0 };
    const wrong = new Set<string>();
    let placed = 0;
    lines.forEach(({ place, queue }, i) => {
      for (let k = 1; k <= 250; k += 1) {
        queue.spotAt(queue.roped + k * 0.85, spot);
        placed += 1;
        lines.forEach((other, j) => {
          if (j !== i && levelOf(other.place) === levelOf(place) && inside(areas[j], spot.x, spot.y)) wrong.add(`${place.name}'s line past its ropes in the line of ${other.place.name}`);
        });
      }
    });
    expect(placed).toBeGreaterThan(25_000);
    expect([...wrong]).toEqual([]);
  });

  it('steps the crowd past every line\'s file up in towards its end, never back, seldom round it, and leaves nobody behind', () => {
    // Where the floor has no more room for a line's file, the rest bunch up round its end, each in
    // a place of their own, and as the line moves up they step in towards the end
    // (ServiceQueue.crowdPlaceAt). Until 9 December someone with none of their own ways out on floor
    // they could stand on took a place of the crowd's order, a new one at every step up, across the
    // crowd: at 10:00 on seed 7, at Checkpoints E and F, they went round and round it as the line
    // moved up (the owner: "These people keep walking in circle while in queue as if they cannot
    // find a good spot to stand still"). Filled as here, 138 of the 139 lines stepped someone back
    // from the file's end, up to 85 m; 13,214 steps up went more than 2.5 m round it, one person's
    // at 60 steps up in 60; and on 54 lines they walked more than half as far again as it took them
    // in. Kept to a stride at every step up, as first fixed, someone on a patch of floor of their own
    // among a hold room's seats stood there as the crowd moved up, and walked 62 m to the file when
    // it was their turn. Each line filled 150 past its file and moved up 60 places; every place
    // stood at, at every third step up, one the line lets its crowd stand at (`crowdMay`: on floor,
    // off the file, out of the ropes and in sight of the file's end).
    const spot = { x: 0, y: 0, dx: 0, dy: 0 };
    const faults: string[] = [];
    let [moves, crowds, stood, round, into] = [0, 0, 0, 0, 0];
    for (const { place, queue } of lines) {
      const may = (queue as unknown as { crowdMay(x: number, y: number): boolean }).crowdMay.bind(queue);
      let barred = 0;
      queue.spotAt(queue.roped + queue.tailRoom, spot);
      const [ex, ey] = [spot.x, spot.y];
      const people = Math.ceil((queue.roped + queue.tailRoom) / SPACING) + 150;
      for (let p = 0; p < people; p += 1) queue.join(1_000_000 + p, 0);
      const inCrowd = (i: number): boolean => queue.inCrowd(i * SPACING);
      // Where each stands, as People places them: as much line ahead as those before them take.
      const stand = (asked: boolean): number[][] =>
        queue.line.map((p, i) => {
          queue.spotAt(i * SPACING, spot, p);
          if (asked && inCrowd(i)) {
            stood += 1;
            if (!may(spot.x, spot.y)) barred += 1;
          }
          return [spot.x, spot.y];
        });
      let before = stand(true);
      let [back, walked, nearer, n, intoFile] = [0, 0, 0, 0, 0];
      const rounds = new Map<number, number>();
      for (let up = 0; up < 60; up += 1) {
        // The head is served and gone: everyone moves up a place.
        queue.leave(queue.line[0]);
        const after = stand(up % 3 === 2);
        for (let i = 1; i < before.length; i += 1) {
          if (!inCrowd(i)) continue;
          const [[x0, y0], [x1, y1]] = [before[i], after[i - 1]];
          const step = Math.hypot(x1 - x0, y1 - y0);
          if (!inCrowd(i - 1)) {
            // The first of the crowd, into the file's last place.
            intoFile = Math.max(intoFile, step);
            into += 1;
            continue;
          }
          const closer = Math.hypot(x0 - ex, y0 - ey) - Math.hypot(x1 - ex, y1 - ey);
          [back, walked, nearer, n] = [Math.max(back, -closer), walked + step, nearer + closer, n + 1];
          if (Math.sqrt(Math.max(0, step * step - closer * closer)) > 2.5) rounds.set(queue.line[i - 1], (rounds.get(queue.line[i - 1]) ?? 0) + 1);
        }
        before = after;
      }
      while (queue.line.length) queue.leave(queue.line[0]);
      moves += n;
      if (n) crowds += 1;
      for (const times of rounds.values()) round += times;
      // Never further from the file's end; on the whole in towards it, not round it; more than a
      // stride round it seldom and by nobody often (to a place of the crowd's order once on a patch
      // of floor of their own, with nowhere nearer the end within a stride); and nobody left so far
      // behind that they walk far to the file.
      if (back > 0.01 || walked > 1.5 * nearer + 0.01 * n) faults.push(`${place.name}: ${back.toFixed(2)} m back at most, ${walked.toFixed(0)} m walked for ${nearer.toFixed(0)} m nearer the file's end`);
      if (Math.max(0, ...rounds.values()) > 2) faults.push(`${place.name}: someone more than a stride round the file's end at ${Math.max(...rounds.values())} steps up`);
      if (intoFile > 12) faults.push(`${place.name}: someone walked ${intoFile.toFixed(1)} m from the crowd to the file`);
      if (barred) faults.push(`${place.name}: ${barred} places stood at where its crowd may not stand`);
    }
    expect(crowds).toBeGreaterThan(100);
    expect(moves).toBeGreaterThan(900_000);
    expect(stood).toBeGreaterThan(300_000);
    expect(into).toBeGreaterThan(5_000);
    expect(round).toBeLessThan(moves / 1000);
    expect(faults.slice(0, 8)).toEqual([]);
  });

  it('ropes a customs line as wide as there is room for in front of its booths', () => {
    // A customs hall's line stands in ropes as wide as its row of booths, its head sending each
    // party on to whichever booth is free. 18 m wide until 6 December, in front of rows of 43 and
    // 49 m, they held 365 each, and at Customs G's busiest (1,055 in line at 10:02 on seed 8) the
    // rest bunched up in the corridor behind. Where the map's walls part the floor before a row,
    // as at Customs G, the ropes take the room on one side: 3 m wider to either side, they would
    // reach past the row, stand across a wall, off the floor or on another line's waiting area.
    const grids = sim.terminals!.plan.grids;
    const customs = lines.filter(({ place }) => place.kind === 'customs');
    expect(customs.length).toBe(2);
    for (const { place, queue } of customs) {
      const s = queue.shape;
      const [ux, uy] = [Math.cos(s.heading), Math.sin(s.heading)];
      const across = queue.servers.map((v) => -(v.x - s.x) * uy + (v.y - s.y) * ux);
      const [rowFrom, rowTo] = [Math.min(...across) - 1.5, Math.max(...across) + 1.5];
      expect(s.width, place.name).toBeGreaterThanOrEqual(18);
      for (const side of [-1, 1]) {
        const wider = { ...s, x: s.x - uy * side * 1.5, y: s.y + ux * side * 1.5, width: s.width + 3 };
        const box = corners({ shape: wider } as ServiceQueue);
        // Past the end of the row on that side: no wider there.
        if (side < 0 ? -1.5 - wider.width / 2 < rowFrom : 1.5 + wider.width / 2 > rowTo) continue;
        const walled = walls.some((w) => {
          if (w.level !== levelOf(place)) return false;
          for (let k = 2; k + 1 < w.pts.length; k += 2) {
            const [a, b] = [[w.pts[k - 2], w.pts[k - 1]], [w.pts[k], w.pts[k + 1]]];
            if (inside(box, a[0], a[1]) || inside(box, b[0], b[1]) || box.some((p, i) => crosses(p, box[(i + 1) % 4], a, b))) return true;
          }
          return false;
        });
        let offFloor = false;
        for (let a = -0.5; a <= 0.5 && !offFloor; a += 0.05) {
          for (let b = -0.5; b <= 0.5 && !offFloor; b += 0.05) {
            const [x, y] = [wider.x + ux * a * (wider.length - 0.1) - uy * b * (wider.width - 0.1), wider.y + uy * a * (wider.length - 0.1) + ux * b * (wider.width - 0.1)];
            if (grids[place.floor].cellAt(x, y) < 0) offFloor = true;
          }
        }
        const onAnother = lines.some((o) => o.queue !== queue && levelOf(o.place) === levelOf(place) && overlap(box, corners(o.queue)));
        expect(walled || offFloor || onAnother, `${place.name} 3 m wider to the ${side < 0 ? 'one' : 'other'} side`).toBe(true);
      }
    }
  });

  it('runs no indoor wall through a waiting area', () => {
    const through: string[] = [];
    for (const { place, queue } of lines) {
      const box = corners(queue);
      for (const w of walls) {
        if (w.level !== levelOf(place)) continue;
        for (let k = 2; k + 1 < w.pts.length; k += 2) {
          const [a, b] = [[w.pts[k - 2], w.pts[k - 1]], [w.pts[k], w.pts[k + 1]]];
          if (inside(box, a[0], a[1]) || inside(box, b[0], b[1]) || box.some((p, i) => crosses(p, box[(i + 1) % 4], a, b))) {
            through.push(place.name);
            break;
          }
        }
      }
    }
    expect([...new Set(through)]).toEqual([]);
  });

  it('reaches every security lane from the head of its line without passing a wall', () => {
    const behind: string[] = [];
    let lanes = 0;
    for (const { place, queue } of lines.filter((l) => l.place.kind === 'checkpoint')) {
      const head = { x: 0, y: 0, dx: 0, dy: 0 };
      queue.spotAt(0, head);
      for (const [i, s] of queue.servers.entries()) {
        lanes += 1;
        const mouth = [s.approachX, s.approachY];
        if (walls.some((w) => w.level === 'departures' && w.pts.some((_, k) => k >= 2 && k % 2 === 0 && crosses([head.x, head.y], mouth, [w.pts[k - 2], w.pts[k - 1]], [w.pts[k], w.pts[k + 1]])))) behind.push(`${place.name} lane ${i + 1}`);
      }
    }
    expect(lanes).toBeGreaterThan(60);
    expect(behind).toEqual([]);
  });

  it('reaches every desk, booth and gate reader from the head of its line without passing a wall', () => {
    // On 30 November 103 of 256 check-in desks were across a wall from the head of their line;
    // laying lines out clear of walls left 31, three halls whose desks stand against the building's
    // wall with a mapped wall a metre or two in front of them, no room for a line on their side, and
    // 7 of 53 customs booths and the readers at 5 gates (9 in all). The map's walls there are surely
    // open: where one stands between a line's head and its own desk, booth or reader, there is now a
    // way through it for whoever is called (Terminals.openServicePassages).
    // The way whoever is called takes (People.approachServer): from the head a step out past the
    // ropes, then by the server's approach, if it has one, to it.
    const behind: string[] = [];
    const servers: Record<string, number> = {};
    for (const { place, queue } of lines.filter((l) => l.place.kind !== 'checkpoint')) {
      const head = { x: 0, y: 0, dx: 0, dy: 0 };
      const out = { x: 0, y: 0, dx: 0, dy: 0 };
      queue.spotAt(0, head);
      queue.headExit(out);
      for (const [i, s] of queue.servers.entries()) {
        servers[place.kind] = (servers[place.kind] ?? 0) + 1;
        const legs = [[head.x, head.y], [out.x, out.y], ...(Number.isNaN(s.approachX) ? [] : [[s.approachX, s.approachY]]), [s.x, s.y]];
        const through = legs.some((from, k) => k > 0 && walls.some((w) => w.level === levelOf(place) && w.pts.some((_, j) => j >= 2 && j % 2 === 0 && crosses(legs[k - 1], from, [w.pts[j - 2], w.pts[j - 1]], [w.pts[j], w.pts[j + 1]]))));
        if (through) behind.push(`${place.name} ${i + 1}`);
      }
    }
    expect(servers.checkin).toBeGreaterThan(200);
    expect(servers.customs).toBeGreaterThan(40);
    expect(servers.holdroom).toBeGreaterThan(150);
    expect(behind).toEqual([]);
  });

  it('walks those called to their desk, booth, reader or lane there through no drawn wall', () => {
    // The check above tests the way from a line's head to each server, which is where the passages
    // are cut; this follows the people called, ten minutes from 07:00, on two mornings. On main on
    // 30 November seed 8 had 69 steps through walls (Southwest's and another hall's desks), and seed
    // 3 had 35 more at Customs G: people called while still walking up a long empty line went
    // straight for their booth across it, those called on joining an empty line went straight from
    // outside its ropes, and those leaving by the head turned for their desk short of the step the
    // passages are cut from. Now none.
    for (const seed of [8, 3]) {
      const s = new Sim(layout, { seed, startTime: 7 * 3600, people: true });
      const t = s.terminals!;
      const p = t.people;
      const drawn = [new Obstacles(), new Obstacles()];
      for (const w of t.plan.walls) for (let i = 2; i < w.pts.length; i += 2) drawn[w.floor === 'arrivals' ? 0 : 1].add(w.pts[i - 2], w.pts[i - 1], w.pts[i], w.pts[i + 1]);
      const was = new Map<number, [number, number]>();
      let steps = 0;
      const through: string[] = [];
      for (let step = 0; step < 1200; step += 1) {
        s.step();
        for (let id = 0; id < p.high; id += 1) {
          if (!p.alive[id] || p.act[id] !== ACT.served) {
            was.delete(id);
            continue;
          }
          const before = was.get(id);
          was.set(id, [p.x[id], p.y[id]]);
          if (!before) continue;
          steps += 1;
          if (drawn[p.floor[id] === 0 ? 0 : 1].crosses(before[0], before[1], p.x[id], p.y[id])) through.push(`seed ${seed}: ${p.x[id].toFixed(1)},${p.y[id].toFixed(1)}`);
        }
      }
      expect(steps).toBeGreaterThan(40_000);
      expect(through.slice(0, 5)).toEqual([]);
    }
  });

  it('brings those joining a line laid past the edge of the walking floor round its ropes from the floor, to no point off it', () => {
    // A line's way in ends at a cell near its entrance and then a point a metre and a half out from
    // it, or the nearest round about on floor that can be walked (`Terminals.entryWay`). Where none
    // is, as where a line is laid out past the edge of the walking floor, the walk went on to a
    // point off it all the same, and from there straight in: through the end of the line's rope, at
    // Checkpoint C from 07:00 on every seed and at Checkpoint E on seeds 1 to 7, until 10 December.
    // Now it ends at the middle of the cell, which has no furniture in it, and the line brings them
    // round its ropes and in from there: no point a way in goes to is off the floor or in furniture.
    const t = sim.terminals!;
    const points = (t.people as unknown as { points: number[] }).points;
    const furniture = t.fittings.items.filter((f) => f.kind !== 'board');
    const inFurniture = (floor: number, x: number, y: number): string | undefined => furniture.find((f) => {
      if ((f.floor === 0) !== (floor === 0) || Math.abs(f.x - x) > 6 || Math.abs(f.y - y) > 6) return false;
      const [c, sn] = [Math.cos(f.heading), Math.sin(f.heading)];
      return Math.abs((x - f.x) * c + (y - f.y) * sn) < f.length / 2 && Math.abs(-(x - f.x) * sn + (y - f.y) * c) < f.width / 2;
    })?.kind;
    const off: string[] = [];
    let middles = 0;
    // The lines joined by their way in: check-in's and the checkpoints'.
    const joined = lines.filter(({ place }) => place.kind === 'checkin' || place.kind === 'checkpoint');
    for (const { place } of joined) {
      const way = (t as unknown as { entryWay(place: Place): number[] }).entryWay(place);
      for (let i = 0; i < way.length; i += 2) {
        if (way[i] !== STEP.point) continue;
        const [x, y] = [points[way[i + 1] * 2], points[way[i + 1] * 2 + 1]];
        const grid = t.plan.grids[place.floor];
        const cell = grid.cellAt(x, y);
        if (cell < 0) off.push(`${place.name}: to ${x.toFixed(1)},${y.toFixed(1)}`);
        else if (inFurniture(place.floor, x, y)) off.push(`${place.name}: into a ${inFurniture(place.floor, x, y)} at ${x.toFixed(1)},${y.toFixed(1)}`);
        if (cell >= 0 && grid.cx[cell] === x && grid.cy[cell] === y) middles += 1;
      }
    }
    expect(joined.length).toBeGreaterThan(30);
    // Checkpoint C's on this morning, laid past the edge of the floor.
    expect(middles).toBeGreaterThan(0);
    expect(off).toEqual([]);
  });

  it('has nobody join a line from inside furniture', () => {
    // On 30 November a passenger's walk to Checkpoint G ended in one of its lanes' x-ray belts: the
    // line is joined at its front, across the aisle from the lanes, and a walk on the grid ends once
    // within a cell of where it is going, at the walker's own spot in that cell, which was among the
    // belts; and at Checkpoints B and F the point a metre and a half out from the entrance was
    // itself in a lane's trays. Now the walk ends at a cell clear of furniture and steps straight to
    // a point just outside the entrance that is clear of it too. Ten minutes of the airport, every
    // join watched.
    const s = new Sim(layout, { seed: 7, startTime: 6.5 * 3600, people: true });
    const t = s.terminals!;
    const people = t.people;
    const furniture = t.fittings.items.filter((f) => f.kind !== 'board');
    const inFurniture = (floor: number, x: number, y: number): string | null => {
      for (const f of furniture) {
        if ((f.floor === 0) !== (floor === 0) || Math.abs(f.x - x) > 6 || Math.abs(f.y - y) > 6) continue;
        const [c, sn] = [Math.cos(f.heading), Math.sin(f.heading)];
        if (Math.abs((x - f.x) * c + (y - f.y) * sn) < f.length / 2 && Math.abs(-(x - f.x) * sn + (y - f.y) * c) < f.width / 2) return f.kind;
      }
      return null;
    };
    const queuedBefore = new Uint8Array(people.capacity);
    let joins = 0;
    const bad: string[] = [];
    for (let step = 0; step < 1200; step += 1) {
      s.step();
      for (let id = 0; id < people.high; id += 1) {
        const queued = people.alive[id] === 1 && people.queue[id] >= 0 ? 1 : 0;
        if (queued && !queuedBefore[id]) {
          joins += 1;
          const kind = inFurniture(people.floor[id], people.x[id], people.y[id]);
          if (kind) bad.push(`${t.plan.places[[...t.queues.keys()][people.queue[id]]]?.name ?? people.queue[id]}: joined from inside a ${kind} at ${people.x[id].toFixed(1)},${people.y[id].toFixed(1)}`);
        }
        queuedBefore[id] = queued;
      }
    }
    expect(joins).toBeGreaterThan(300);
    expect(bad.slice(0, 5)).toEqual([]);
  });

  it('serves nobody inside furniture, and walks those called there and on through nothing walkers keep clear of', () => {
    // On 3 December, from 11:00 on seed 3, those stamped at passport control walked straight on
    // from the window through the front corner of the booth: every one of 53 windows' ways out ran
    // through a booth, and at Customs A the last booth, alone, stood against the one before it with
    // no way between. A podium stood on a boarding lane's spot at gates D6 and F18, the next gate's,
    // and those boarding there scanned from inside it and walked out through it; at 11 gates the
    // podium stood on the way from the head of the line to a reader; and the way out of Checkpoint
    // C's last lane ended beyond a wall. Now each steps aside in front of its booth and walks on past
    // its side, a last booth alone stands beside its server, nothing is set out where people stand to
    // be served or on their ways there and out, a lane lets out short of a wall, and where a wall the
    // map draws stands across a way in or out there is a way through it.
    const t = sim.terminals!;
    const furniture = t.fittings.items.filter((f) => f.kind !== 'board');
    const inside = (floor: number, x: number, y: number): string | null => {
      for (const f of furniture) {
        if ((f.floor === 0) !== (floor === 0) || Math.abs(f.x - x) > 6 || Math.abs(f.y - y) > 6) continue;
        const [c, sn] = [Math.cos(f.heading), Math.sin(f.heading)];
        if (Math.abs((x - f.x) * c + (y - f.y) * sn) < f.length / 2 && Math.abs(-(x - f.x) * sn + (y - f.y) * c) < f.width / 2) return f.kind;
      }
      return null;
    };
    const bad: string[] = [];
    const ways: Record<string, number> = {};
    let ins = 0;
    for (const { place, queue } of lines) {
      const level = t.people.obstacles![place.floor];
      for (const [i, s] of queue.servers.entries()) {
        const kind = inside(place.floor, s.x, s.y);
        if (kind) bad.push(`${place.name} ${i + 1}: served inside a ${kind}`);
        const legs = wayFromServer(s);
        if (legs.length) ways[place.kind] = (ways[place.kind] ?? 0) + 1;
        for (const [ax, ay, bx, by] of legs) if (level.crosses(ax, ay, bx, by)) bad.push(`${place.name} ${i + 1}: the way out from ${ax.toFixed(1)},${ay.toFixed(1)} to ${bx.toFixed(1)},${by.toFixed(1)} crosses something`);
        ins += 1;
        for (const [ax, ay, bx, by] of wayToServer(queue, s)) if (level.crosses(ax, ay, bx, by)) bad.push(`${place.name} ${i + 1}: the way in from ${ax.toFixed(1)},${ay.toFixed(1)} to ${bx.toFixed(1)},${by.toFixed(1)} crosses something`);
      }
    }
    expect(ways.checkpoint).toBeGreaterThan(60);
    expect(ways.customs).toBeGreaterThan(40);
    expect(ways.holdroom).toBeGreaterThan(150);
    expect(ins).toBeGreaterThan(500);
    expect(bad).toEqual([]);
  });

  it('stands every exit where those leaving by it walk to it from its gates through nothing, in sight of the landside floor on its slab', () => {
    // On 4 December Exit D stood between the ends of two of Checkpoint D's lanes, by one's bins,
    // and Exit F among F's, laid out after the plan put the exits: everyone leaving by them walked
    // through a belt to it, 55 people in ten minutes at D.
    const t = sim.terminals!;
    const land = t.plan.grids[FLOOR.landside];
    const faults: string[] = [];
    for (const [area, exit] of t.plan.exit) {
      const grid = t.plan.grids[exit.floor];
      const stack = t.plan.places.filter((p) => p.kind === 'holdroom' && p.area === area && p.floor === exit.floor && p.cell >= 0).map((p) => p.cell);
      expect(stack.length, exit.name).toBeGreaterThan(0);
      // Step by step from the gates, never through a wall, a rope or the side of a piece of furniture.
      const reached = new Uint8Array(grid.count);
      for (const c of stack) reached[c] = 1;
      while (stack.length) {
        const c = stack.pop()!;
        for (let k = 0; k < 8; k += 1) {
          const n = grid.neighbours[c * 8 + k];
          if (n < 0 || reached[n] || grid.through[c * 8 + k] > 0) continue;
          reached[n] = 1;
          stack.push(n);
        }
      }
      if (!reached[exit.cell]) faults.push(`${exit.name}: not walked to through nothing`);
      if ([exit.x, exit.y].join() !== [grid.cx[exit.cell], grid.cy[exit.cell]].join()) faults.push(`${exit.name}: off the middle of its cell`);
      // Off the airside where the landside floor is on its slab, a landside cell in sight to walk on
      // to, not one to be put at the middle of across the lanes (as at F, on 4 December).
      const taken = cellToTake(land, exit.x, exit.y, CONFIG.walking.enterReach, t.people.obstacles![FLOOR.landside]);
      if (taken < 0) faults.push(`${exit.name}: no landside floor within reach`);
      else if (Math.abs(t.plan.heights[FLOOR.landside][taken] - t.plan.heights[exit.floor][exit.cell]) < 0.01 && t.people.obstacles![FLOOR.landside].crosses(exit.x, exit.y, land.cx[taken], land.cy[taken])) faults.push(`${exit.name}: no landside floor in sight`);
    }
    expect(t.plan.exit.size).toBe(7);
    expect(faults).toEqual([]);
  });

  it('squares a checkpoint up to the walls around it, unless the lanes its busiest hour needs fit only the way its concourse is entered', () => {
    const t = sim.terminals!;
    const departures = t.plan.walls.filter((w) => w.floor === 'departures').map((w) => w.pts);
    const outlines = layout.terminals.buildings.map((b) => [...b.poly.outer, b.poly.outer[0], b.poly.outer[1]]);
    const squared: string[] = [];
    for (const { place, queue } of lines.filter((l) => l.place.kind === 'checkpoint')) {
      // The plan squares the checkpoint where it was found, within a cell of where it stands.
      const square = squaredTo(place.heading, place.x, place.y, [...departures, ...outlines]);
      // Any quarter turn of the walls' own way is square to them; within a degree and a half.
      if (Math.abs(Math.sin(2 * (place.heading - square))) < 0.05) squared.push(place.name);
      else {
        // Not square: then a quarter turn of the way in, and the busiest hour needed more lanes than fit square.
        expect(Math.abs(Math.sin(2 * (place.heading - place.wayIn!))), place.name).toBeLessThan(1e-6);
        expect(queue.servers.length, place.name).toBeGreaterThanOrEqual(8);
      }
    }
    // Checkpoints C and E fit fewer of their lanes square to their walls (5 of 8 and 6 of 13) than
    // along the way in (8 and 10), and G's line, square, would wait across a wall from its lanes;
    // those three stand along the way in, the four others square.
    expect(squared.length).toBeGreaterThanOrEqual(4);
  });
});

describe('the way out through a gate\'s door, on a made-up building', () => {
  // A building 40 m by 20 m turned 30°, and doors in its walls, near them and far from them.
  const turn = Math.PI / 6;
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  const world = (a: number, b: number): [number, number] => [a * c - b * s, a * s + b * c];
  const building = { outer: [[-20, -10], [20, -10], [20, 10], [-20, 10]].flatMap(([a, b]) => world(a, b)) };
  const facing = (a: number, b: number, toward: number): number => doorFacing([building], ...world(a, b), toward);
  const same = (h: number, want: number): boolean => Math.abs(Math.sin(h - want)) < 1e-9 && Math.cos(h - want) > 0;

  it('faces a door in a wall out of the building, square to the wall, whichever way the aircraft points', () => {
    for (const toward of [turn + 1.2, turn - 1.2, turn + Math.PI]) {
      expect(same(facing(20, 3, toward), turn)).toBe(true);
      expect(same(facing(-6, 10, toward), turn + Math.PI / 2)).toBe(true);
      expect(same(facing(-20, -4, toward), turn + Math.PI)).toBe(true);
      expect(same(facing(9, -10, toward), turn - Math.PI / 2)).toBe(true);
    }
  });

  it('finds the wall a door stands a little in from, and faces it the aircraft\'s side of square', () => {
    // 2 m in from the end wall: inside the building both ways, so the aircraft's side says which.
    expect(same(facing(18, 0, turn + 0.5), turn)).toBe(true);
    expect(same(facing(18, 0, turn + Math.PI - 0.5), turn + Math.PI)).toBe(true);
    // Out beyond the wall the same.
    expect(same(facing(22, 0, turn - 0.5), turn)).toBe(true);
  });

  it('keeps the aircraft\'s way where no wall is within reach', () => {
    expect(facing(0, 0, 1.234)).toBe(1.234);
    expect(facing(40, 0, -0.5)).toBe(-0.5);
  });
});
