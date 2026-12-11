// Everyone in the terminals, passengers and staff alike, followed every step for ten minutes of
// the real airport (tools/studies/everyone.ts, seed 8 from 07:00, as the app opens it), for steps
// through what nobody walks through. On 30 November, ten minutes held 3,877 steps through
// furniture (x-ray belts, booths, gondolas, podiums, tables), 1,590 steps ending inside a piece,
// 6,364 steps through indoor walls and 2,571 through shops' walls and glass. The walking grid's
// 2.5 m cells counted a piece of furniture only where it covered a cell's middle, which a belt,
// booth or gondola often does not; now the sides of every piece are walls to walkers, and a walker
// whose way to its place in the next cell would cut a wall's end, a piece or a rope aims for the
// cell's middle instead. The walls and glass drawn round shops, cafés, lounges and restrooms were
// not walls to the grid at all; now they are, but for their doors and open sides.
//
// On 30 November, the step a walker chose came to count what a wall adds to it; a walker heads for
// the nearest-the-goal cell in sight and never for one further than the last; the plan cuts
// doorways where the map draws walls without them (src/sim/terminal/doorways.ts); and the walls
// between lines and their own desks are opened. Ten minutes then held about 560 steps through
// walls, 490 through furniture, 200 ending inside a piece and 330 through shops' and restrooms'
// walls, most of them people walking straight to a point, standing in a line or going to their
// server, and walkers on the few metres after stepping across from one floor to the next. What
// remains is held below and lowered as it is fixed.
//
// In and around the airport's lines, the same ten minutes (tools/studies/lines.ts; the two studies
// watch one run, since the half hour the app warms the airport up for is most of either). On 29
// November a gate's boarding scan could finish with the passenger still 17.6 m from the reader,
// people called to a security lane crossed the line's ropes to reach it, people moving up a line
// cut across its lanes at the turns, and walkers going elsewhere walked through lines' ropes some
// 5,000 times in ten minutes. Now a service ends only once the person has reached the desk and
// been there their share of it; people in a line move up along it and turn between lanes in the
// gaps the ropes leave; someone called leaves by the line's head; walkers go round lines' ropes as
// round walls. On 30 November people joining a line still went straight from where their walk to
// it ended to their place, across its empty lanes (749 times in ten minutes); now they go round
// the ropes to the entrance, or to the open back of the first lane when their place is in it, and
// someone bound for the file past the ropes from between them goes along the line to its entrance
// and out (2). What remains is held below and lowered as it is fixed.
//
// On 3 December, with the floors kept off the roads that run through them (docs/design/storeys.md),
// arrivals coming down at D's exit, over the edge of a road the ground floor stops short of, stepped
// off the paving and through the glass along it onto the floor, 616 steps in ten minutes; now
// someone who comes onto a floor where there is none under them steps onto the nearest of it, and
// nobody steps through that glass or onto a road.
//
// On 4 December (review 0 of work unit 9, F12), someone moved straight to a point, along a line or
// up to a desk, across the step between two buildings' storeys, kept the height they left; now
// anyone standing on a floor is at its height where they stand.
//
// On 4 December too (F10), someone coming onto another floor stayed where they stood if that was in
// a cell of it, though it might be beyond the glass along a road, and was put at the middle of the
// nearest cell if it was not, on one slab too: past every checkpoint's lanes and at every exit,
// 4 to 9 m on, through what was between, 260 of 362 changes of floor in ten minutes. Now on one
// slab they stay where they stand and walk on to the nearest cell they can see, and only those
// going to another storey are put on it: where they stand if that is in its nearest cell with
// nothing between them and its middle, else at that middle. Exits D and F stood among their
// checkpoints' lanes, and everyone leaving by them walked through a belt to it (at D, 55 steps
// ending inside one in these ten minutes); now they stand where their gates walk to them through
// nothing.
//
// On 8 December (owner report: "People are still walking through chairs as if physics doesn't
// exist") the seats were nothing to walkers at all: a gate's rows and a lounge's armchairs stood on
// open floor as far as the walking grid knew, and everyone bound for a seat walked straight to it
// from wherever they were, through the rows between. Now a row of seats and an armchair are solid
// to everyone but their own sitter, who steps into the seat from the floor in front of it; a walker
// steers by the corners of the way round what stands between (src/sim/behaviour/walking/
// ways-round.ts) rather than from one cell's middle to the next; and people in a line move up along
// it. The ten minutes hold no step through a seat that is not the walker's own, 183 through walls
// (750 allowed before), 339 through furniture (700; most of them check-in agents going to their
// posts behind the counters, through the desks they work in), 120 through rooms' walls (450), and
// in the lines 3 steps through a rope by people in them (415 allowed) and 17 by people passing
// (2,900).
//
// On 8 December too (owner report: "Why is the planned path like this?", a way shown stepping from
// side to side down a concourse, and "the planned path is precisely the person is going to walk on
// in the future"), the way shown was the walking grid's cells from middle to middle, which nobody
// walked; in a line it went straight across the ropes to the counter. Now it is worked out by
// walking the person ahead by the rules that move them (`People.plannedPath`), and a walker picks
// a whole straight stretch at a time, as far as it can see clear. The last six tests hold it for
// everyone in the terminals: asking changes nothing, no step of those followed ends off the way
// shown before it, and the ways turn where something is in the way.

// On 9 December (owner report: "This is how the restroom looks? It looks like shit.") every
// restroom the map draws became a room shut but for a doorway (src/sim/terminal/restroom-fit.ts).
// Walled so, forty people in these ten minutes cut the corner of one that lies across the only way
// from a landside hall to the passage on from it, and a dozen more went through three others the
// walking grid has no way round; those four are left open floor (src/sim/terminal/concourse.ts),
// and nobody steps through a restroom's wall. Then the door of every shop, café and lounge was put
// where the concourse is, as a restroom's doorway is, not in its longest edge with any floor
// outside: a cleaner leaving a café that opened only into the café next door went out through a
// restroom's wall, and steps through rooms' glass fell from 71 to 45. Asked again with that, a
// fifth restroom lay across a way: its walls stand on the gates' floor as well as check-in's, where
// they are one slab, and there is no way round it on the gates'. It is open floor too.

import { describe, expect, it } from 'vitest';
import type { Sim } from '../src/sim/sim.ts';
import { insidePolygon, roomWalls } from '../src/sim/terminal/fittings.ts';
import { POSE } from '../src/sim/terminal/people.ts';
import { appSim } from '../tools/studies/study.ts';
import { watchEveryone, type EveryoneStudy } from '../tools/studies/everyone.ts';
import { studyLines, type LineStudy } from '../tools/studies/lines.ts';
import { watchPaths, type PathStudy } from '../tools/studies/paths.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { once } from './helpers/once.ts';

/**
 * Ten minutes from 07:00 on seed 8, as the app opens it, with the studies watching each step; and
 * as they begin, everyone's way asked, and every twelfth of them followed for the first 300 steps
 * with their way asked again before each (tools/studies/paths.ts). Asking changes nothing, which
 * that study holds, so the other two see the ten minutes they always did.
 */
const studies = once((): { everyone: EveryoneStudy; lines: LineStudy; paths: PathStudy; sim: Sim } => {
  const sim = appSim(loadLayoutFromDisk(), 8, 7 * 3600);
  const everyone = watchEveryone(sim, 1);
  const paths = watchPaths(sim, 12, 300, 6);
  const lines = studyLines(sim, 1200, 0, (step) => {
    everyone.look(step);
    paths.look(step);
  });
  return { everyone: everyone.study, lines, paths: paths.study, sim };
});
/** How often a rule was broken; by those whose key matches `who`, or by everyone but them. */
const total = (rule: string, who?: RegExp, but = false): number => Object.entries(studies().everyone.counts).filter(([k]) => k.startsWith(`${rule}:`) && (!who || who.test(k) !== but)).reduce((n, [, v]) => n + v, 0);
const crossings = (doing: string): number => studies().lines.byDoing[`rope: ${doing}`] ?? 0;

describe('everyone walking in the terminals, ten minutes from 07:00', () => {
  it('walks round furniture, seldom through it or into it', () => {
    expect(Object.values(studies().everyone.steps).reduce((a, b) => a + b, 0)).toBeGreaterThan(500_000);
    expect(total('furniture')).toBeLessThan(420);
    expect(total('inside', /agent/, true)).toBeLessThan(75);
    // Check-in agents come to their posts along the row of desk modules, through the modules they
    // work in, since each module's belt runs back to the wall behind and leaves no way along the
    // row: once a desk, so a row of 17 at each agent who comes or goes in the ten minutes (two of
    // them on one day's run, five on another's). Held apart, so that it cannot hide anyone else's.
    expect(total('inside', /agent/)).toBeLessThan(180);
  });

  it('walks nobody through a row of seats or an armchair that is not their own', () => {
    // Thousands sit at the gates in these ten minutes, and hundreds come to a seat or get up from one.
    const p = studies().sim.terminals!.people;
    let sitting = 0;
    for (let id = 0; id < p.high; id += 1) if (p.alive[id] && p.pose[id] === POSE.sitting) sitting += 1;
    expect(sitting).toBeGreaterThan(300);
    expect(total('seat')).toBe(0);
  });

  it('keeps walls between rooms, held where the map gives them no door', () => {
    expect(total('wall')).toBeLessThan(260);
    // 7 on 9 December, all through the glass of shops, cafés and lounges: 45 before a room across a
    // way had a door on each side, a room the walking floor does not reach had no customers and a
    // shop's place was in its shop (src/sim/terminal/fittings.ts `moreDoors`, `standingInside`;
    // src/sim/terminal/plan.ts `cellInside`), 71 before their doors were put where the concourse
    // is, and 120 the day before.
    expect(total('room')).toBeLessThan(10);
  });

  it('walks nobody through a restroom\'s wall: in and out by its doorway, and round it otherwise', () => {
    const { sim, everyone } = studies();
    const t = sim.terminals!;
    // The restrooms stand walled, with people in them as the ten minutes end.
    const walled = t.fittings.rooms.filter((r) => r.kind === 'toilets' && roomWalls(r, sim.layout.terminals.areas[r.room].poly.outer).length >= 3);
    expect(walled.length).toBeGreaterThan(60);
    const p = t.people;
    let inside = 0;
    for (let id = 0; id < p.high; id += 1) {
      if (p.alive[id] && walled.some((r) => (r.floor === 0) === (p.floor[id] === 0) && insidePolygon(sim.layout.terminals.areas[r.room].poly, p.x[id], p.y[id]))) inside += 1;
    }
    expect(inside).toBeGreaterThan(10);
    expect(Object.entries(everyone.rooms).filter(([what]) => what.startsWith('toilets'))).toEqual([]);
    // What the study calls a restroom's wall, so that none found is none there: the other rooms' are found.
    expect(Object.keys(everyone.rooms).every((what) => /^(shop|food|lounge|toilets) (wall|glass)$/.test(what))).toBe(true);
  });

  it('moves nobody more than a step at a time on a floor', () => {
    expect(total('jump')).toBe(0);
  });

  it('keeps everyone off the roads that run through the floors, behind the glass along them', () => {
    expect(total('road')).toBe(0);
  });

  it('keeps everyone at the height of the floor where they stand, however they moved there', () => {
    expect(total('height')).toBe(0);
  });

  it('keeps everyone out of the viaducts\' columns, on the curbs and in the halls under them', () => {
    // Until 10 December nobody knew of them but the renderer: in these ten minutes travellers walked
    // into a column on the curbs fifteen times, and a road's columns stood in Baggage Claim D (test/piers.test.ts).
    expect(total('pier')).toBe(0);
  });

  it('lands everyone who comes onto another floor on it, off the roads, on their side of the glass along them', () => {
    // 390 changes of floor on 4 December, as many again before the ten minutes.
    expect(studies().everyone.landed).toBeGreaterThan(250);
    expect(total('landing')).toBe(0);
  });
});

describe('walking in and around the lines, ten minutes from 07:00', () => {
  it('serves people at the desk, lane, booth or reader that called them', () => {
    expect(studies().lines.served).toBeGreaterThan(400);
    // Within a metre of the server when the service ends, every one.
    expect(studies().lines.endDistances.filter((d) => d > 1)).toEqual([]);
  });

  it('brings people called out of a line by its head and across to their server, seldom through a rope', () => {
    expect(crossings('served')).toBeLessThan(8);
  });

  it('moves people up a line along it, turning between its lanes where the ropes leave room', () => {
    expect(crossings('queued, moving up')).toBeLessThan(5);
  });

  it('brings people joining a line round its ropes and in, not across its lanes', () => {
    expect(crossings('queued, joining')).toBeLessThan(5);
  });

  it('sends walkers going elsewhere round the lines rather than through their ropes', () => {
    expect(crossings('walk, passing another line') + crossings('toPoint, passing another line') + crossings('idle, passing another line')).toBeLessThan(60);
  });
});

describe('the way shown of everyone in the terminals, at 07:00', () => {
  /** Legs of the ways shown that go through something whose name matches. */
  const through = (what: RegExp): number => Object.entries(studies().paths.through).filter(([k]) => what.test(k)).reduce((n, [, v]) => n + v, 0);

  it('is asked of everyone without changing anything of anyone\'s', () => {
    expect(studies().paths.asked).toBeGreaterThan(1500);
    expect(studies().paths.legs).toBeGreaterThan(25_000);
    expect(studies().paths.pure).toBe(true);
  });

  it('is the way they walk: no step ends off the way shown before it', () => {
    // Every twelfth person for 300 steps, each step of theirs against the way shown before it; a
    // step in which they were told something new, or called to a counter, is not the way's to know.
    // How many steps they move is down to who the twelfth people are: 9,313 when this was written
    // on 9 December, 9,105 on the morning of 10 December, and 7,000 once the lanes at security
    // opened spread along their rows that day, with 9 of those followed walking for most of the
    // 300 steps where 16 had, though of everyone in the terminals as many were moving at each step of the ten
    // minutes (26.4% of them where it had been 26.2%).
    const { followed, moved, off, findings } = studies().paths;
    expect(followed).toBeGreaterThan(120);
    expect(moved).toBeGreaterThan(6_000);
    expect(findings.filter((f) => f.rule === 'off').map((f) => `serial ${f.serial} at step ${f.step}: ${f.note}`)).toEqual([]);
    expect(off).toBe(0);
  });

  it('stays the way shown from one step to the next, but for what nobody could have told them', () => {
    // A point of the way shown after a step lies more than a metre from the way shown before it
    // only where they were told something new or called in the step, or the way goes by a line,
    // whose end is where the people in it have left it.
    const { compared, shifted, findings } = studies().paths;
    expect(compared).toBeGreaterThan(30_000);
    expect(findings.filter((f) => f.rule === 'shifted').map((f) => `serial ${f.serial} at step ${f.step}: ${f.note}`)).toEqual([]);
    expect(shifted).toBe(0);
  });

  it('turns where something is in the way, seldom out of it', () => {
    // Of 11,958 turns between two stretches of one walk, 27 could have been walked straight past,
    // 12.2 m of 362 km of way and 1.5 m at the worst. Shown as the grid's cells from middle to
    // middle, as until 8 December, every way stepped from side to side all along it.
    // How many turns there are says only that the study saw enough of them for its share and its
    // worst to mean something, not how good they are. Since 10 December a walk goes straight on
    // past the stretch it picks to the furthest place of the next few in clear sight
    // (`nextStretch`), and so turns less: over these ten minutes on seeds 1 to 8, 13,225, 8,982,
    // 17,806, 21,480, 13,273, 15,047, 17,263 and 15,618 turns before, and 10,953, 7,565, 14,230,
    // 18,855, 11,078, 12,268, 14,033 and 11,958 after. So more than 9,000 now, not 12,000, with
    // room under every seed but seed 2, whose light morning is short of nearly every count this
    // study asks for, before and after.
    const { turns, metres, outOfTheWay, worstTurn } = studies().paths;
    expect(turns).toBeGreaterThan(9_000);
    expect(outOfTheWay / metres).toBeLessThan(0.0025);
    expect(worstTurn).toBeLessThan(7);
  });

  it('goes all the way: a departing passenger\'s through security to their gate, and along the jet bridge to the aircraft once it boards', () => {
    // Past what someone has been told so far, their way goes on by what they will be told next
    // (`Terminals.expectedNext`). Until 8 December it ended where their instructions did: at the
    // end of security's lanes for everyone still landside, and at the gate's door for those boarding.
    const { toGate, toAircraft, shortOfGate, findings } = studies().paths;
    expect(toGate).toBeGreaterThan(1000);
    expect(toAircraft).toBeGreaterThan(20);
    expect(findings.filter((f) => f.rule === 'short').map((f) => `serial ${f.serial}: ${f.note}`)).toEqual([]);
    expect(shortOfGate).toBe(0);
  });

  it('goes through no rope and no seat that is not theirs, and through a wall only where the map gives it no door', () => {
    // 183 of 31,866 legs: 175 through the walls and glass of rooms the map draws without a door
    // that can be walked to, 6 past the bins at Checkpoint 4, 2 of agents through their own desks.
    expect(studies().paths.seatSteps).toBeGreaterThan(300);
    expect(through(/rope/)).toBe(0);
    expect(through(/seats|armchair/)).toBe(0);
    expect(through(/./)).toBeLessThan(240);
  });
});
