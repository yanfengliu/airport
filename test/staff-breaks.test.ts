// Staff through their breaks (work unit 7, M3): the meals of the day shift, every post and every
// member of staff looked at each tick from 09:35 to 10:50 on seed 4. Those on duty at the start came
// at 06:00, and their meals fall from 09:30 to 10:30; some came later, and their rests fall in it
// too. A holder goes on a break only once someone covering it is at the post, or, with nobody come
// to cover it in time, with the post shut once its counter has finished its customer; walks straight
// to the post's door and is behind it, off the floor and not drawn, for the break's length; and walks
// straight back, when the cover goes back behind the door. A covered post is worked throughout, and
// nobody is called to a counter with nobody at it to work it. A place has out no more covers than its
// share of its posts held, so that only where covers are shared, at check-in, passport control and
// customs at the way out, is a post ever shut for a break. At the start the breaks planned are those
// still to come, staggered.
// Behind a door for another reason are the police of a checkpoint with someone held, and whoever is
// held (test/checkpoint-officers.test.ts): the officer is out from the post on its work from when
// they are called until they are back at it, the post not worked meanwhile though its holder is on
// a break, and each is behind the door for as long as the holding says, not a break's length.
// Bound: the airport's breaks as kept by keepPosts (test/behaviour-work.test.ts holds the rules on
// a made-up scene); a gate's agents have none here (M4).

import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/sim/config.ts';
import { Sim } from '../src/sim/sim.ts';
import { ACT, ROLE } from '../src/sim/terminal/people.ts';
import type { Place } from '../src/sim/terminal/plan.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { once } from './helpers/once.ts';

const layout = loadLayoutFromDisk();
const { rest, meal, stagger, wait, covers: shares } = CONFIG.staff.breaks;
const PACE = CONFIG.staff.pace;
const START = 9 * 3600 + 35 * 60;

describe('staff through their breaks', () => {
  const watch = once(() => {
    const sim = new Sim(layout, { seed: 4, startTime: START, people: true });
    const t = sim.terminals!;
    const p = t.people;
    // A post's place and its server there, as the terminal has them: -1 for a shop's counter and a baggage service office's, whose staff have one way.
    const placeOf = (key: string): Place => t.placeOfPost(key)!.place;
    const indexOf = (key: string): number => Math.max(0, t.placeOfPost(key)!.server);
    // Its way from its door: its own, where a place's posts have more than one each (a security lane's three).
    const wayOf = (key: string): [number, number][] => t.staffWayOf(placeOf(key)).ways[t.placeOfPost(key)!.way ?? indexOf(key)];
    // Metres from a post's door to the post, along its way.
    const legsOf = (key: string): number => wayOf(key).reduce((sum, [x, y], i, way) => sum + (i ? Math.hypot(x - way[i - 1][0], y - way[i - 1][1]) : 0), 0);
    const serverOf = (key: string) => (t.placeOfPost(key)!.server < 0 ? undefined : t.queues.get(placeOf(key).id)?.servers[indexOf(key)]);
    const look = () => new Map(t.postHolders().map((h) => [h.key, { ...h, serial: p.serial[h.holder], coverSerial: h.cover >= 0 ? p.serial[h.cover] : -1 }]));
    const seen = { breaks: 0, covered: 0, shut: 0, closing: 0, back: 0, calls: 0, unworkedCalls: 0, coveredCalls: 0, coversIn: 0, coversOut: 0, mostCovers: 0, letGo: 0 };
    const coveredAt = new Map<string, number>();
    const shutAt = new Set<string>();
    const gates = new Set<string>();
    const faults: string[] = [];
    // The breaks planned at the start: the next of each holder with any.
    const planned = t.postHolders().flatMap((h) => (h.nextBreak >= 0 ? [h.nextBreak] : []));
    // Those let go from behind a door, by serial: where they came out.
    const letGo = new Map<number, { x: number; y: number; at: number }>();
    // Each holder away from their post on a break, by serial: the post, when they left it, whether covered.
    const away = new Map<number, { key: string; left: number; covered: boolean }>();
    // Each stretch behind a door, by serial: since when; how long the finished ones lasted, and each person's last.
    const behind = new Map<number, number>();
    const lengths: number[] = [];
    // The same for those behind a door with someone held, and for those held: since when, and how long each stretch lasted.
    const heldBehind = new Map<number, { since: number; police: boolean }>();
    const heldLengths: { police: boolean; length: number }[] = [];
    const lastBehind = new Map<number, number>();
    // Covers let go, by serial: the post, and by when they should be through its door.
    const goingBack = new Map<number, { key: string; by: number }>();
    let last = look();
    const serving = new Map<string, number>();
    for (const [placeId, q] of t.queues) q.servers.forEach((s, i) => serving.set(`${placeId}:${i}`, s.serving));
    for (let tick = 0; tick < 75 * 120; tick += 1) {
      sim.run(0.5);
      const now = look();
      const covers = new Set<number>();
      for (const [key, h] of now) {
        if (h.coverSerial >= 0) covers.add(h.coverSerial);
        // A gate's agents have no breaks here: they are at the gate only for a flight (M4).
        if (placeOf(key).kind === 'holdroom') {
          gates.add(key);
          if (h.nextBreak >= 0 || h.onBreak !== 'no') faults.push(`${key}: a gate's agent with a break`);
        }
        const before = last.get(key);
        if (!before || before.serial !== h.serial) continue;
        // A cover brought: from the post's door.
        if (h.coverSerial >= 0 && h.coverSerial !== before.coverSerial) {
          seen.coversIn += 1;
          const [dx, dy] = wayOf(key)[0];
          if (!(Math.hypot(p.x[h.cover] - dx, p.y[h.cover] - dy) < 0.7)) faults.push(`cover #${h.coverSerial} for ${key} brought ${Math.hypot(p.x[h.cover] - dx, p.y[h.cover] - dy).toFixed(1)} m from its door`);
        }
        // A post is shut for a break only once nobody has come to cover it in the time a cover is waited for.
        if (before.onBreak === 'no' && (h.onBreak === 'closing' || (h.onBreak === 'yes' && !h.worked))) {
          seen.closing += 1;
          if (sim.time < before.nextBreak + wait) faults.push(`${key}: shut for a break ${(before.nextBreak + wait - sim.time).toFixed(0)} s before a cover was given up on`);
        }
        if (before.onBreak !== 'yes' && h.onBreak === 'yes') {
          seen.breaks += 1;
          const covered = h.worked;
          if (covered) {
            seen.covered += 1;
            coveredAt.set(placeOf(key).kind, (coveredAt.get(placeOf(key).kind) ?? 0) + 1);
          } else {
            seen.shut += 1;
            shutAt.add(placeOf(key).kind);
            if (h.cover < 0 && (serverOf(key)?.serving ?? -1) >= 0) faults.push(`${key}: holder went on a break with the post shut while its counter served`);
          }
          if (h.atPost) faults.push(`${key}: holder still at the post on going on a break`);
          away.set(h.serial, { key, left: sim.time, covered });
        }
        // A covered post is worked throughout its holder's break, but while whoever covers it is out on its work: the police, with someone held.
        if (h.onBreak === 'yes' && away.get(h.serial)?.covered && !h.worked && !(h.cover >= 0 && t.withHeld(h.cover))) faults.push(`${key}: covered post not worked at ${sim.time}`);
        const went = away.get(h.serial);
        if (went && h.atPost && !before.atPost) {
          // Back at the post: straight to the door and back at a walk, and the break's length behind it;
          // each point of the way reached takes up the rest of its tick, as does going through the door.
          const walks = sim.time - went.left - (lastBehind.get(h.serial) ?? NaN);
          const most = (2 * legsOf(key)) / PACE + (2 * wayOf(key).length + 2) * CONFIG.dt;
          if (!(walks <= most)) faults.push(`${key}: away ${walks.toFixed(1)} s more than the break, walking ${most.toFixed(1)} s at most`);
          away.delete(h.serial);
        }
        if (before.onBreak === 'yes' && h.onBreak === 'no') {
          seen.back += 1;
          if (!h.atPost) faults.push(`${key}: back from a break, not at the post`);
          // A cover released while out with someone held finishes the hold behind the door before leaving.
          if (before.coverSerial >= 0) {
            const held = t.withHeld(before.cover) ? CONFIG.screening.held.police + 60 : 0;
            goingBack.set(before.coverSerial, { key, by: sim.time + held + legsOf(key) / PACE + 10 });
          }
        }
      }
      for (const [placeId, q] of t.queues) {
        q.servers.forEach((s, i) => {
          const key = `${placeId}:${i}`;
          if (s.serving >= 0 && s.serving !== serving.get(key)) {
            seen.calls += 1;
            if (!now.get(key)?.worked) seen.unworkedCalls += 1;
            else if (now.get(key)!.onBreak === 'yes') seen.coveredCalls += 1;
          }
          serving.set(key, s.serving);
        });
      }
      // A cover is brought only while a place has out fewer than its share of its posts held, as many
      // as it held before or now; those out stay till their holders are back, though posts close.
      const atPlace = new Map<Place, { held: number; before: number; covers: number; brought: boolean }>();
      const count = (key: string) => atPlace.get(placeOf(key)) ?? atPlace.set(placeOf(key), { held: 0, before: 0, covers: 0, brought: false }).get(placeOf(key))!;
      for (const [key, h] of now) {
        const n = count(key);
        n.held += 1;
        if (h.cover >= 0) n.covers += 1;
        if (h.coverSerial >= 0 && h.coverSerial !== last.get(key)?.coverSerial) n.brought = true;
      }
      for (const key of last.keys()) count(key).before += 1;
      for (const [place, n] of atPlace) {
        const share = shares[place.kind] ?? 0;
        const most = share > 0 ? Math.max(1, Math.round(share * Math.max(n.held, n.before))) : 0;
        seen.mostCovers = Math.max(seen.mostCovers, n.covers);
        if (n.brought && n.covers > most) faults.push(`${place.name}: a cover brought with ${n.covers} out for ${Math.max(n.held, n.before)} posts held`);
      }
      // Those working the posts are out at them: the holders, and the covers of those behind their doors.
      for (const id of t.onPosts()) if (p.act[id] === ACT.away) faults.push(`#${p.serial[id]} behind a door, said to work a post`);
      const holders = new Set([...now.values()].map((h) => h.serial));
      const alive = new Set<number>();
      const heldNow = new Set(t.heldNow().map((h) => h.person));
      for (let id = 0; id < p.high; id += 1) {
        if (!p.alive[id]) continue;
        const serial = p.serial[id];
        alive.add(serial);
        // Out of sight in a garage's elevator, riding between its deck and the terminal: not behind a door.
        if (t.garageRideOf(id) !== null) continue;
        // Cleaners follow their own shift & break roster behind beat staff doors (verified in test/cleaner-shifts.test.ts).
        if (p.role[id] === ROLE.cleaner) {
          if (p.act[id] === ACT.away && p.cell[id] !== -1) faults.push(`cleaner #${serial} behind a door and in a cell`);
          continue;
        }
        // Behind a door for someone held, or held: not on a break, and its length is the holding's.
        if (p.act[id] === ACT.away && !behind.has(serial) && (heldBehind.has(serial) || t.withHeld(id) || heldNow.has(id))) {
          if (!heldBehind.has(serial)) heldBehind.set(serial, { since: sim.time, police: !heldNow.has(id) });
          if (p.cell[id] !== -1) faults.push(`#${serial} behind a door and in a cell`);
          continue;
        }
        if (heldBehind.has(serial)) {
          heldLengths.push({ police: heldBehind.get(serial)!.police, length: sim.time - heldBehind.get(serial)!.since });
          heldBehind.delete(serial);
        }
        if (p.act[id] === ACT.away) {
          if (!behind.has(serial)) {
            behind.set(serial, sim.time);
            // Behind the door of the post they hold, off the walking floor.
            const went = away.get(serial);
            const door = went ? wayOf(went.key)[0] : null;
            if (!door || Math.hypot(p.x[id] - door[0], p.y[id] - door[1]) > 0.05) faults.push(`#${serial} went behind a door not their post's`);
          }
          if (p.cell[id] !== -1) faults.push(`#${serial} behind a door and in a cell`);
        } else if (behind.has(serial)) {
          lengths.push(sim.time - behind.get(serial)!);
          lastBehind.set(serial, sim.time - behind.get(serial)!);
          behind.delete(serial);
          // Let go while behind the door, their post no longer wanted: out by it, and gone from it.
          if (!holders.has(serial)) letGo.set(serial, { x: p.x[id], y: p.y[id], at: sim.time });
        }
        const out = letGo.get(serial);
        if (out && (Math.hypot(p.x[id] - out.x, p.y[id] - out.y) > 0.05 || sim.time > out.at + 2)) {
          faults.push(`#${serial}, let go behind a door, walked ${Math.hypot(p.x[id] - out.x, p.y[id] - out.y).toFixed(1)} m from it`);
          letGo.delete(serial);
        }
        // A cover let go goes back through the door, and is not taken for another post on the way.
        const going = goingBack.get(serial);
        if (going && covers.has(serial)) faults.push(`#${serial} let go from ${going.key} and covering again`);
        if (going && sim.time > going.by) {
          faults.push(`cover #${serial} let go from ${going.key} still about`);
          goingBack.delete(serial);
        }
      }
      for (const serial of goingBack.keys()) {
        if (alive.has(serial)) continue;
        seen.coversOut += 1;
        goingBack.delete(serial);
      }
      for (const serial of letGo.keys()) {
        if (alive.has(serial)) continue;
        seen.letGo += 1;
        letGo.delete(serial);
      }
      // Let go from behind a door and gone through it within the tick.
      for (const serial of behind.keys()) {
        if (alive.has(serial)) continue;
        seen.letGo += 1;
        behind.delete(serial);
      }
      last = now;
    }
    // Still behind a door at the end: not longer than the longest break.
    for (const since of behind.values()) if (sim.time - since > meal.minutes * 60) faults.push(`behind a door for ${sim.time - since} s`);
    return { seen, faults, lengths, heldLengths, coveredAt, shutAt, planned, gates };
  });

  it('plans at the start only the breaks still to come, staggered', () => {
    const { planned } = watch();
    expect(planned.length).toBeGreaterThan(150);
    expect(planned.filter((at) => at <= START)).toEqual([]);
    // The meals of those at work since 06:00, due at 10:00 but up to half an hour earlier or later.
    const meals = planned.filter((at) => at < 10.5 * 3600);
    expect(Math.max(...meals) - Math.min(...meals)).toBeGreaterThan(stagger * 1.5);
  });

  it('gives the holders their breaks, covered where someone can be spared and with the post shut where not', () => {
    const { seen, coveredAt, faults, gates } = watch();
    expect(faults).toEqual([]);
    // Gates boarding in the window, whose agents take no break at them.
    expect(gates.size).toBeGreaterThan(10);
    expect(seen.breaks).toBeGreaterThan(150);
    expect(seen.covered).toBeGreaterThan(150);
    expect(seen.shut).toBeGreaterThanOrEqual(3);
    expect(seen.closing).toBeGreaterThanOrEqual(seen.shut);
    // Shut only where covers are shared: a lane's crew covers its own, and a shop has a second hand;
    // customs' officers at a hall's way out and in its secondary room have one for every four.
    const { shutAt } = watch();
    expect([...shutAt].filter((kind) => kind !== 'checkin' && kind !== 'customs' && kind !== 'secondary')).toEqual([]);
    expect(seen.mostCovers).toBeGreaterThan(1);
    // At every kind of post with breaks, some covered.
    for (const kind of ['checkpoint', 'checkin', 'customs', 'secondary', 'shop', 'food']) expect(coveredAt.get(kind) ?? 0, kind).toBeGreaterThan(0);
    expect(seen.back).toBeGreaterThan(100);
  });

  it('keeps each behind the door for the break\'s length, and brings and sends back the covers by the door', () => {
    const { seen, lengths, heldLengths } = watch();
    expect(lengths.length).toBeGreaterThan(100);
    expect(lengths.filter((s) => s !== rest.minutes * 60 && s !== meal.minutes * 60)).toEqual([]);
    // Behind a door with someone held, as long as the police are; held, as long as that lasts.
    const held = CONFIG.screening.held;
    expect(heldLengths.filter((h) => (h.police ? h.length !== held.police : h.length < held.away[0] || h.length > held.away[1] + 1)).map((h) => `${h.police ? 'police' : 'held'} ${h.length} s`)).toEqual([]);
    expect(seen.coversIn).toBeGreaterThan(150);
    expect(seen.coversOut).toBeGreaterThan(100);
  });

  it('calls nobody to a counter with nobody at it to work it', () => {
    const { seen } = watch();
    expect(seen.calls).toBeGreaterThan(1000);
    expect(seen.unworkedCalls).toBe(0);
    // A covered counter goes on calling.
    expect(seen.coveredCalls).toBeGreaterThan(50);
  });

  it('lets go someone on a break whose post closes, out by the door they went behind and gone through it at once', () => {
    // An officer behind the door of the lane of a checkpoint that shuts first, the last of its open
    // lanes in the order they open in (`openingOrder`; spread along the row since 10 December), and
    // the checkpoint closed: its lanes shut from the last opened as its line empties, before the
    // officer's break is over. Start at the opening of the meal window.
    // Later the line can take longer to drain than the time left on
    // the break, in which case the officer should indeed walk back out.
    const sim = new Sim(layout, { seed: 4, startTime: 9 * 3600 + 30 * 60, people: true });
    const t = sim.terminals!;
    const p = t.people;
    const here = (id: number, serial: number): boolean => p.alive[id] === 1 && p.serial[id] === serial;
    let found: { key: string; id: number; serial: number; cover: number; coverSerial: number; legs: number; closed: number } | null = null;
    for (let s = 0; s < 3600 && !found; s += 5) {
      sim.run(5);
      for (const h of t.postHolders()) {
        const { place, server: lane } = t.placeOfPost(h.key)!;
        if (place.kind !== 'checkpoint' || h.onBreak !== 'yes' || p.act[h.holder] !== ACT.away) continue;
        const queue = t.queues.get(place.id)!;
        if (lane !== queue.openingOrder[queue.openServers - 1]) continue;
        if (sim.setCheckpointClosed(place.id, true) !== null || !t.closedCheckpoints.has(place.id)) continue;
        const way = t.staffWayOf(place).ways[t.placeOfPost(h.key)!.way ?? lane];
        const legs = way.reduce((sum, [x, y], i) => sum + (i ? Math.hypot(x - way[i - 1][0], y - way[i - 1][1]) : 0), 0);
        found = { key: h.key, id: h.holder, serial: p.serial[h.holder], cover: h.cover, coverSerial: h.cover >= 0 ? p.serial[h.cover] : -1, legs, closed: sim.time };
        break;
      }
    }
    expect(found).not.toBeNull();
    const { key, id, serial, cover, coverSerial, legs, closed } = found!;
    let gone = -1;
    let cameOut = false;
    expect(coverSerial).toBeGreaterThanOrEqual(0);
    let coverGone = -1;
    for (let tick = 0; tick < 2 * 3600 && (gone < 0 || coverGone < 0); tick += 1) {
      sim.run(0.5);
      if (gone < 0 && here(id, serial) && p.act[id] !== ACT.away) cameOut = true;
      if (gone < 0 && !t.postHolders().some((h) => h.key === key)) {
        gone = sim.time;
        // Let go behind the door: through it at once, never back on the floor.
        expect(here(id, serial)).toBe(false);
      }
      if (coverGone < 0 && !here(cover, coverSerial)) coverGone = sim.time;
    }
    expect(gone).toBeGreaterThan(closed);
    expect(coverGone).toBeGreaterThanOrEqual(gone);
    expect(cameOut).toBe(false);
    expect(gone - closed).toBeLessThan(20 * 60);
    // The cover finishes the lane's work and goes back through the door: the walk, and a few seconds.
    expect(coverGone - gone).toBeLessThan(legs / PACE + 10);
  });
});
