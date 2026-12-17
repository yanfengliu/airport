// Keep the stand plan stable when a jet fits its parking bay but cannot
// make the turn in. Work on the daily schedule only. Airside still owns
// the real lock on the stand, the shared taxilane and the pushback.
import type { Stand } from '../shared/layout.ts';
import { DAY } from './behaviour/time/day.ts';
import { CONFIG } from './config.ts';
import { AIRCRAFT } from './fleet.ts';
import type { Rotation } from './schedule.ts';

const { before, after } = CONFIG.schedule.standBuffer;
const buffer = before + after;
const span = (r: Rotation) => AIRCRAFT[r.type].span;

// Long stays can meet the next day's opening bank. Rotations each last
// at most 12.5 hours, so only the adjacent copies can intersect.
function overlap(a: Rotation, b: Rotation): number {
  const common = (shift: number) => Math.min(a.dep, b.dep + shift) - Math.max(a.arr, b.arr + shift);
  return Math.max(0, buffer + Math.max(common(-DAY), common(0), common(DAY)));
}

interface Bay {
  stand: Stand;
  shared: Bay[];
  held: Set<Rotation>;
}

// In order of importance. Scheduled conflicts can remain when the ramp
// is full. Prefer fewer, then shorter ones, then protect the buffer.
type Cost = [conflicts: number, seconds: number, buffered: number, moves: number, remote: number, area: number, distance: number];
function cheaper(a: Cost, b: Cost): boolean {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
}

export function recoverStands(day: Rotation[], stands: readonly Stand[], conflicts: ReadonlyMap<string, readonly string[]>): void {
  const bays = new Map<string, Bay>();
  for (const stand of stands) bays.set(stand.id, { stand, shared: [], held: new Set() });
  for (const [id, bay] of bays) {
    bay.shared.push(bay);
    for (const shared of conflicts.get(id) ?? []) {
      const other = bays.get(shared);
      if (other) bay.shared.push(other);
    }
  }
  const fits = (r: Rotation, bay: Bay) => span(r) <= bay.stand.span + 0.5;
  const allowed = (r: Rotation, bay: Bay) => fits(r, bay) && (!r.customs || bay.stand.id === r.designStand ||
    bay.stand.area === 'A' || bay.stand.area === 'G' || bay.stand.area === 'remote');
  const put = (r: Rotation, bay: Bay) => {
    r.stand = bay.stand.id;
    for (const b of bay.shared) b.held.add(r);
  };
  const release = (r: Rotation) => {
    for (const b of bays.get(r.stand)!.shared) b.held.delete(r);
  };

  function score(r: Rotation, bay: Bay, moving?: Rotation): Cost {
    const home = bays.get(r.designStand!)!.stand, to = bay.stand;
    let occupied = 0, seconds = 0, protectedTime = 0;
    for (const f of bay.held) {
      if (f === moving) continue;
      const crossing = overlap(f, r);
      protectedTime += crossing;
      if (crossing > buffer) {
        occupied++;
        seconds += crossing - buffer;
      }
    }
    return [occupied, seconds, protectedTime, Number(to !== home), Number(!to.contact),
      Number(home.area !== to.area), Math.hypot(to.x - home.x, to.y - home.y)];
  }

  // A second flight can give up the stand only if its replacement has a
  // clear slot including both buffers and does not block the first one.
  function alternative(r: Rotation, reserved: Bay) {
    let best: { bay: Bay; cost: Cost } | undefined;
    for (const bay of bays.values()) {
      if (!allowed(r, bay) || reserved.shared.includes(bay)) continue;
      // Moving off one paint also clears its reservation on the adjacent paint.
      const cost = score(r, bay, r);
      if (!cost[2] && (!best || cheaper(cost, best.cost))) best = { bay, cost };
    }
    return best;
  }

  function rebook(r: Rotation): boolean {
    const original = r.stand;
    release(r);
    let best: Bay | undefined, least: Cost | undefined;
    for (const bay of bays.values()) {
      if (!allowed(r, bay)) continue;
      const cost = score(r, bay);
      if (!least || cheaper(cost, least)) {
        best = bay;
        least = cost;
      }
    }
    if (!best || !least) throw new Error('No stand can receive ' + r.type);
    let other: { flight: Rotation; bay: Bay } | undefined;
    if (least[2]) {
      for (const bay of bays.values()) {
        if (!allowed(r, bay)) continue;
        const blocking = [...bay.held].filter(f => overlap(f, r));
        if (blocking.length !== 1) continue;
        const next = alternative(blocking[0], bay);
        if (!next) continue;
        const pair = score(r, bay, blocking[0]);
        for (let i = 0; i < pair.length; i++) pair[i] += next.cost[i];
        if (cheaper(pair, least)) {
          least = pair;
          best = bay;
          other = { flight: blocking[0], bay: next.bay };
        }
      }
    }
    if (other) {
      release(other.flight);
      put(other.flight, other.bay);
    }
    put(r, best);
    return original !== r.stand;
  }

  const displaced: Rotation[] = [];
  for (const r of day) {
    r.designStand = r.stand;
    const bay = bays.get(r.stand)!;
    if (fits(r, bay)) put(r, bay);
    else displaced.push(r);
  }
  // Place the widest jets first. Then give the smaller, more flexible
  // aircraft at a contested stand the first chance to move elsewhere.
  displaced.sort((a, b) => span(b) - span(a) || a.arr - b.arr);
  for (const r of displaced) rebook(r);
  const bySpan = day.slice().sort((a, b) => span(a) - span(b) || b.arr - a.arr);
  for (let pass = 0; pass < CONFIG.schedule.recoveryPasses; pass++) {
    let changed = false;
    for (const r of bySpan) {
      if ([...bays.get(r.stand)!.held].some(f => f !== r && overlap(f, r)) && rebook(r)) changed = true;
    }
    if (!changed) break;
  }
}
