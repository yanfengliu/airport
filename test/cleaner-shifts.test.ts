// Run the real custodial dispatch and walks in the fitted airport. There are
// no flights, passengers or other shifts on the floor during the replay.
import { expect, it } from 'vitest';
import { crewTours } from '../src/sim/behaviour/work/crews.ts';
import { CONFIG } from '../src/sim/config.ts';
import { Sim } from '../src/sim/sim.ts';
import { clockAt } from '../src/sim/terminal/inspect.ts';
import { ACT, ROLE } from '../src/sim/terminal/people.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

const H = 3600;

it('splits the extra crew evenly and keeps overnight stations staffed across midnight', () => {
  const tours = crewTours(CONFIG.staff.cleaners, CONFIG.staff.shiftsFrom, CONFIG.staff.shiftHours);
  expect(tours.map((t) => [t.start / H, t.end / H, t.first, t.limit])).toEqual([
    [5, 14, 14, 36], [6, 14, 0, 14], [14, 22, 0, 14], [14, 23, 14, 36], [22, 30, 0, 14],
  ]);
  const overnight = crewTours({ day: 5, night: 2, from: 22, to: 6 }, 6, 8);
  expect(overnight.filter((t) => t.first === 2)).toEqual([{ start: 22 * H, end: 30 * H, first: 2, limit: 5 }]);
  const always = crewTours({ day: 5, night: 2, from: 0, to: 24 }, 6, 8);
  expect(always.reduce((n, t) => n + ((t.limit - t.first) * (t.end - t.start)) / H, 0)).toBe(5 * 24);
});

it('follows a day of cleaners from arrival through shifts, breaks and final calls to the way home', () => {
  const startTime = 4 * H;
  const t = new Sim(loadLayoutFromDisk(), { seed: 7, startTime, people: true }).terminals!;
  const p = t.people;
  const turns = t['shiftsOfCleaners'];
  for (let id = 0; id < p.high; id += 1) if (p.alive[id] && p.role[id] !== ROLE.cleaner) p.remove(id);
  const records = new Map<number, { breaks: number[]; away: boolean; start: number; first: number; left: boolean }>();
  const errors = new Set<string>();
  const assigned = new Map<number, number>();
  const rooms = [...t['restrooms'].values()];
  const dt = CONFIG.dt;
  let completed = 0;
  let late = 0;
  let over = 0;
  let longest = 0;
  const leaving = p.events!.left;
  p.events!.left = (id) => {
    const d = turns.get(id)!;
    const way = t.cameBy(id);
    if (d.phase !== 'leaving' || way !== d.way || Math.hypot(p.x[id] - way.x, p.y[id] - way.y) >= 4) errors.add('wrong exit');
    const record = records.get(d.serial);
    if (record) record.left = true;
    leaving(id);
  };
  for (let now = startTime; now <= 31 * H; now += dt) {
    t['now'] = now;
    if (now % 5 === 0) {
      // Busy handovers. Trigger a simultaneous call at every restroom
      // one minute before the afternoon and night shifts.
      if (now === 14 * H - 60 || now === 22 * H - 60) {
        for (const room of rooms) {
          room.uses = CONFIG.restrooms.cleanAfter;
          room.used[0] = true;
        }
      }
      t['manageCleaners'](now);
      t['tendRestrooms']();
      for (const room of rooms) {
        const key = room.place.id;
        if (room.janitor >= 0) {
          const sn = p.serial[room.janitor];
          const old = assigned.get(key);
          if (old !== undefined && old !== sn) errors.add('reassigned while busy');
          if (turns.get(room.janitor)?.phase !== 'job') errors.add('sent while away');
          assigned.set(key, sn);
        } else if (assigned.delete(key)) {
          if (room.uses || !room.facility.open || room.used.some(Boolean)) errors.add('did not reopen clean');
          completed += 1;
        }
      }
    }
    p.step(now, dt, 0, 1);
    for (const [id, d] of turns) {
      if (d.start < startTime || d.start >= 28 * H) continue;
      if (!p.alive[id] || d.serial !== p.serial[id]) errors.add('slot reused');
      let r = records.get(d.serial);
      if (!r) {
        const way = t.cameBy(id);
        if (!way || now < d.start - CONFIG.staff.longest || Math.hypot(p.x[id] - way.x, p.y[id] - way.y) > 0.66) errors.add('wrong entrance');
        r = { breaks: [], away: false, start: d.start, first: Infinity, left: false };
        records.set(d.serial, r);
      }
      if (d.phase === 'ready' || d.phase === 'job') r.first = Math.min(r.first, now);
      if (d.phase === 'job' && now >= d.end) late += 1;
      if (d.phase === 'ready' && (now < d.start || now >= d.end)) errors.add('working outside shift');
      longest = Math.max(longest, Math.hypot(p.x[id] - p.px[id], p.y[id] - p.py[id]));
      const away = p.act[id] === ACT.away;
      if (away && Math.hypot(p.x[id] - d.base.points.door[0], p.y[id] - d.base.points.door[1]) > 0.02) errors.add('away from the door');
      if (away && (d.phase === 'rest' || d.phase === 'meal')) {
        if (!r.away) {
          r.breaks.push(0);
          if (d.phase === 'meal' && now - d.start > CONFIG.staff.breaks.meal.every * H) over += 1;
        }
        r.breaks[r.breaks.length - 1] += dt;
      }
      if (now % 60 === 0) {
        const view = t.inspectPerson(d.serial);
        if (!view?.shift?.includes(`${clockAt(d.start)}–${clockAt(d.end)}`)) errors.add('lost shift');
        if (d.phase === 'leaving' && !view?.headingTo.includes(d.way.name || d.way.kind)) errors.add('lost exit');
      }
      r.away = away;
    }
  }
  expect(rooms.length).toBeGreaterThan(30);
  expect(completed).toBe(rooms.length * 2);
  expect(late).toBeGreaterThan(0);
  expect(longest).toBeLessThan(CONFIG.staff.pace * dt + 0.001);
  expect(over).toBe(0);
  expect(records.size).toBe(86);
  for (const r of records.values()) {
    expect(r.first).toBeGreaterThanOrEqual(r.start);
    expect(r.first).toBeLessThanOrEqual(r.start + 5);
    expect(r.breaks).toEqual([900, 1800, 900]);
    expect(r.left).toBe(true);
  }
  expect([...errors]).toEqual([]);
});

it('keeps a cleaner on an occupied restroom across shift changeover until cleaned and reopened', () => {
  const at = 14 * H;
  const from = at - 90;
  const release = at + 180;
  const dt = CONFIG.dt;
  const t = new Sim(loadLayoutFromDisk(), { seed: 8, startTime: from, people: true }).terminals!;
  const p = t.people;
  for (let id = 0; id < p.high; id += 1) if (p.alive[id] && p.role[id] !== ROLE.cleaner) p.remove(id);
  const metric = (r: { place: { floor: number; x: number; y: number } }) => Math.min(
    ...t['cleaners'].filter((id) => p.floor[id] === r.place.floor).map((id) => Math.hypot(p.x[id] - r.place.x, p.y[id] - r.place.y)),
  );
  const room = [...t['restrooms'].values()].sort((a, b) => metric(a) - metric(b))[0];
  const [x, y] = p.pointAt(room.stalls[0]);
  const passenger = p.add(ROLE.passenger, room.place.floor, x, y, 1, 0, 33);
  t['activityPlace'][passenger] = room.place.id;
  expect(room.facility.arrive(passenger)).toBe(0);
  room.uses = CONFIG.restrooms.cleanAfter;
  room.used[0] = true;
  // Injecting a non-cleaner id into the list must never dispatch the passenger.
  t['cleaners'].unshift(passenger);
  t['sendJanitor'](room);
  t['cleaners'].splice(t['cleaners'].indexOf(passenger), 1);
  const worker = room.janitor;
  const serial = p.serial[worker];
  const duty = t['shiftsOfCleaners'].get(worker)!;
  expect(worker).not.toBe(passenger);
  expect(duty.end).toBe(at);

  let cleaned = 0;
  let exited = 0;
  let waited = false;
  let served = false;
  for (let now = from; now <= at + 3600; now += dt) {
    t['now'] = now;
    if (now === release) {
      t['leaveRestroom'](passenger);
      p.remove(passenger);
    }
    if (now % 5 === 0) {
      t['manageCleaners'](now);
      t['tendRestrooms']();
    }
    p.step(now, dt, 0, 1);
    if (!p.alive[worker]) {
      exited = now;
      break;
    }
    expect(p.serial[worker]).toBe(serial);
    const card = t.inspectPerson(serial)!;
    if (now < release) {
      expect(room.cleaning).toBe(false);
      expect(room.janitor).toBe(worker);
      expect(duty.phase).toBe('job');
      if (!room.facility.open && p.act[worker] === ACT.wait && now > at) {
        waited = true;
        expect(card.now).toMatch(/^Waiting for /);
        expect(card.shift).toContain('Finishing');
      }
    }
    if (room.cleaning) {
      expect(room.facility.users).toBe(0);
      served = true;
      expect(room.janitor).toBe(worker);
    }
    if (room.janitor < 0) {
      if (!cleaned) cleaned = now;
      expect(room.facility.open).toBe(true);
      expect(room.used[0]).toBe(false);
    }
  }
  expect(waited).toBe(true);
  expect(served).toBe(true);
  expect(cleaned).toBeGreaterThan(release);
  expect(exited).toBeGreaterThan(cleaned);
});
