// Cabin views stay attached to a real visit. Opening one never spawns a
// passenger or advances the clock, even when jumping to another stand.
import { MIN_DISTANCE, type CameraView } from '../render/camera.ts';
import { cabinOf, type CabinSeat } from '../shared/cabin.ts';
import { bridgeExtension } from '../shared/jet-bridge.ts';
import type { Aircraft } from '../sim/airside/aircraft.ts';
import { CONFIG } from '../sim/config.ts';
import type { Sim } from '../sim/sim.ts';
import { cabinWalk, type OpenCabin } from '../sim/terminal/cabin-walk.ts';
import { decodeCarryOnKey } from '../sim/terminal/inspect.ts';
import type { PeopleLayer } from '../render/dynamic/people-layer.ts';
import { isDeparture, type SelectedEntity } from './inspect.ts';

export type CabinAngle = 'cutaway' | 'aisle' | 'seat' | 'door' | 'whole';
export type CabinAction = CabinAngle | 'deck' | 'boarding' | 'arriving' | 'leave';
export interface CabinView extends OpenCabin {
  side: number;
  /** A deliberately opened view rides with its aircraft, even after the doors close. */
  attached?: boolean;
  /** Until the bridge opens, everyone is seated. No terminal walkers are created. */
  seated?: { seat: CabinSeat; look: number; member: number }[];
  departing?: boolean;
}

function ownerKey(target: SelectedEntity) {
  return target.kind === 'person' ? { serial: target.serial, member: target.member ?? 0 }
    : target.kind === 'bag' ? decodeCarryOnKey(target.id) : undefined;
}

/** At seat height a case can be hidden by a seat back. Point at its
 * actual displayed centre, or the locker when the door has closed. */
export function cabinMarker(sim: Sim, room: CabinView, target: SelectedEntity,
  layer: Pick<PeopleLayer, 'positionOfBag' | 'positionOfPerson'>) {
  const key = ownerKey(target), t = sim.terminals;
  if (!key || !t) return;
  const member = t.onBoard(key.serial, key.member, sim.time);
  if (member?.plane !== room.plane) return;
  const { h, rider, rise } = member.walker;
  const [bottom, top] = cabinOf(room.plane.type).decks;
  if (top && (room.level ? h <= bottom.floor : h >= top.floor)) return;
  const seat = rider.route.seat.label;
  if (target.kind === 'bag') {
    const point = layer.positionOfBag(target.id) ?? t.bagWorldHint(target.id, sim.time);
    if (point) return { ...point, seat, label: rise === undefined ? 'Carry-on' : 'Overhead bin' };
  } else {
    const point = layer.positionOfPerson(key.serial, key.member, 0.72);
    if (point) return { ...point, seat, label: 'Passenger' };
  }
}

/** Only live cabin occupants and their personal bags can keep this lens.
 * A checked bag on a ramp cart still gets the ordinary map follow. */
export function followedCabin(sim: Sim, target: SelectedEntity, current?: CabinView): CabinView | undefined {
  const key = ownerKey(target);
  const t = sim.terminals;
  if (!key || !t) return;
  const member = t.onBoard(key.serial, key.member, sim.time);
  if (!member) {
    if (!current) return;
    const person = t.personBySerial(key.serial);
    if (person >= 0 && t.bridges.flightOf(person) === current.plane.visit) return { ...current, level: 0 };
    return;
  }
  const { plane, walker } = member;
  const [bottom, top] = cabinOf(plane.type).decks;
  const level = top && walker.h > (bottom.floor + top.floor) / 2 ? 1 : 0;
  return atStand(sim, plane, sim.time, level);
}

/** Retain a hand-aimed cutaway on owner/bag links. An eye down in the
 * aisle would drive through seat backs while moving with a passenger. */
export function followLens(sim: Sim, room: CabinView, current: CabinView | undefined, view: CameraView): CameraView {
  if (room.plane !== current?.plane || view.distance < 7.2 || view.distance > 15 || view.tilt > 72) {
    return cabinCamera(sim, room, 'cutaway');
  }
  const decks = cabinOf(room.plane.type).decks;
  const shift = decks[room.level].floor - decks[current.level].floor;
  return shift ? { ...view, h: (view.h ?? 0) + shift } : view;
}

export function atStand(sim: Sim, plane: Aircraft, time: number, level = 0): CabinView | undefined {
  const t = sim.terminals, visit = plane.visit;
  if (!t || plane.phase !== 'parked' || visit.doorsClosed || bridgeExtension(visit, time) < 1) return;
  const side = t.bridges.side(visit);
  if (!side) return;
  const outbound = t.outboundCabins.get(visit);
  const landed = t.inboundCabins.get(visit);
  const inbound = !outbound && landed && (landed.at < landed.parties.length || t.bridges.occupied(visit)) ? landed : undefined;
  return { plane, level, side, inbound, outbound };
}

/** A bridge can dock between ticks. Use the same instant as the controls
 * and keep no reference to an earlier airport after a time jump. */
export function cabinOffers(sim: Sim, time: number) {
  let arriving = false, boarding = false;
  for (const plane of sim.airside.aircraft) {
    const open = atStand(sim, plane, time);
    if (open?.inbound) arriving = true;
    if (open?.outbound) boarding = true;
    if (arriving && boarding) break;
  }
  return { arriving, boarding };
}

/** Centre the first cutaway near someone moving. At high occupancies,
 * favour the place the head of a queue is slowing for a bag or a seat. */
function activity(sim: Sim, cabin: CabinView, selected?: SelectedEntity | null) {
  const target = selected && ownerKey(selected);
  let chosen: CabinSeat | undefined;
  const deck = cabinOf(cabin.plane.type).decks[cabin.level];
  let score = -1, x = deck.seats[0].x, aisle = deck.aisles[0], binSide = 0;
  let rowX: number | undefined;
  const front = new Map<number, number>(), lastStop = new Map<number, number>();
  let walking = 0, moving = 0, seated = 0;
  cabinWalk(cabin, sim.terminals!.people, sim.time, 1, p => {
    if (target && target.serial === p.rider.party.serial && target.member === p.rider.member &&
      p.rider.route.seat.deck === cabin.level) chosen = p.rider.route.seat;
    if (p.rise === 0) seated++;
    else {
      moving++;
      if (p.walking) walking++;
      const { aisle: y, x: stop } = p.rider.route.seat;
      front.set(y, Math.min(p.x, front.get(y) ?? Infinity));
      lastStop.set(y, Math.min(stop, lastStop.get(y) ?? Infinity));
    }
    const weight = p.atBin !== undefined ? 4 : p.rise ? 3 : p.walking ? 2 : p.rise === 0 ? 0 : 1;
    if (weight > score || (weight === score && p.x > x)) {
      score = weight;
      x = p.x;
      rowX = p.rise === undefined ? undefined : p.rider.route.seat.x;
      aisle = p.rider.route.seat.aisle;
      binSide = p.atBin === undefined ? 0 : Math.sign(p.rider.route.seat.y - aisle);
    }
  });
  return { x, aisle, rowX, binSide, chosen, walking, moving, seated, head: front.get(aisle), lastStop: lastStop.get(aisle) };
}

/** New flights with passengers crossing the threshold outrank cabins where
 * everyone is already seated. Repeated clicks visit other operating gates. */
export function nextCabin(sim: Sim, time: number, previous?: Aircraft, direction?: 'boarding' | 'arriving'): CabinView | undefined {
  const candidates: { cabin: CabinView; score: number }[] = [];
  for (const plane of sim.airside.aircraft) {
    const cabin = atStand(sim, plane, time);
    if (!cabin || direction === 'boarding' && !cabin.outbound || direction === 'arriving' && !cabin.inbound) continue;
    const a = activity(sim, cabin);
    const flowing = a.moving > 0;
    const score = (flowing ? 1000 : 0) + (a.walking ? 200 : 0) + Math.min(a.walking, 12) * 3
      + Math.min(a.moving, 18) + Math.min(a.seated, 40) / 4 + (cabin.inbound || cabin.outbound ? 10 : 0);
    candidates.push({ cabin, score });
  }
  const active = candidates.filter(c => c.score >= 1000);
  const choices = active.length ? active : candidates;
  choices.sort((a, b) => b.score - a.score || a.cabin.plane.id - b.cabin.plane.id);
  const index = choices.findIndex(c => c.cabin.plane === previous);
  return choices[index + 1]?.cabin ?? choices[0]?.cabin;
}

/** Only the automatic tour needs a working jet bridge. The selected flight
 * keeps its own cabin through touchdown, the turnaround and departure. */
function aboard(sim: Sim, plane: Aircraft, time: number, current?: CabinView): CabinView | undefined {
  if (plane.phase === 'gone' || sim.airside.byIdMap.get(plane.id) !== plane) return;
  const level = current?.level ?? 0;
  const docked = atStand(sim, plane, time, level);
  if (docked) return { ...docked, attached: true };
  const t = sim.terminals, v = plane.visit;
  const departing = isDeparture(plane);
  const count = Math.max(0, Math.round(departing ? v.boarded : v.rotation.paxIn - v.deplaned));
  if (current?.departing === departing && current.seated?.length === count) return current;
  const manifest = departing && t?.outboundCabins.get(v);
  // Preserve actual assigned seats after boarding. Arrivals use their
  // flight's party and seat draw even before the door opens.
  const seated = manifest && manifest.passengers.length === count
    ? manifest.passengers.map(p => ({ seat: p.route.seat, look: p.party.look ?? p.party.serial, member: p.member }))
    : (t?.flightSeats(v, departing) ?? []).slice(departing ? 0 : v.deplaned, departing ? count : v.rotation.paxIn);
  return { plane, level, side: current?.side ?? 1, attached: true, seated, departing };
}

export function cabinPreset(sim: Sim, time: number, selected: SelectedEntity | null, current?: CabinView): CabinView | undefined {
  if (selected?.kind !== 'aircraft') return nextCabin(sim, time, current?.plane);
  const plane = sim.airside.byIdMap.get(selected.id);
  if (!plane) return;
  return aboard(sim, plane, time, current?.plane === plane ? current : undefined);
}

/** Cut only when focused on the aircraft itself or the last few metres
 * of its bridge. Pulling back to see the apron restores the ordinary hull. */
export function cabinUnderCamera(sim: Sim, time: number, view: CameraView, current?: CabinView): CabinView | undefined {
  if (view.distance > 82) return;
  if (current?.attached) {
    const a = current.plane;
    const dx = view.x - a.x, dy = view.y - a.y;
    const across = dy * Math.cos(a.heading) - dx * Math.sin(a.heading);
    if (Math.abs(across) > cabinOf(a.type).radius + 7 || Math.hypot(dx, dy) > a.type.length * 0.5 + 7) return;
    return aboard(sim, a, time, current);
  }
  let best = Infinity, selected: CabinView | undefined;
  for (const plane of sim.airside.aircraft) {
    if (plane.phase !== 'parked') continue;
    const dx = view.x - plane.x, dy = view.y - plane.y;
    if (dx * dx + dy * dy > 50 ** 2) continue;
    const keep = current?.plane === plane;
    if (!keep && view.distance > 65) continue;
    const at = atStand(sim, plane, time, keep ? current.level : 0);
    if (!at || (!keep && !at.inbound && !at.outbound)) continue;
    const c = Math.cos(plane.heading), s = Math.sin(plane.heading);
    const x = dx * c + dy * s, y = dy * c - dx * s;
    const plan = cabinOf(plane.type);
    const hull = Math.hypot(Math.max(0, x - plan.fore, plan.aft - x), Math.max(0, Math.abs(y) - plan.radius));
    const sill = Math.hypot(x - plan.door, y - plan.radius * at.side);
    const d = Math.min(hull, Math.max(0, sill - 3));
    if (d > (keep ? 7 : 2.1) || d >= best) continue;
    best = d;
    selected = at;
  }
  return selected;
}

/** Eye and target specified in metres in the aircraft frame. */
export function cabinCamera(sim: Sim, cabin: CabinView, angle: CabinAngle, selected?: SelectedEntity | null): CameraView {
  const { plane, level, side } = cabin;
  const plan = cabinOf(plane.type), deck = plan.decks[level];
  const floor = plane.alt + deck.floor;
  const shot = (ex: number, ey: number, eh: number, tx: number, ty: number, th: number): CameraView => {
    const c = Math.cos(plane.heading), s = Math.sin(plane.heading);
    const dx = tx - ex, dy = ty - ey, dh = eh - th;
    // The same galley view in a regional jet spans less than the orbit
    // minimum. Extend its sightline or the camera backs through the wall.
    const length = Math.hypot(dx, dy, dh), distance = Math.max(MIN_DISTANCE, length);
    const reach = distance / length - 1;
    tx += dx * reach;
    ty += dy * reach;
    th -= dh * reach;
    return {
      x: plane.x + tx * c - ty * s, y: plane.y + tx * s + ty * c, h: floor + th,
      distance,
      bearing: Math.atan2(dx * c - dy * s, dx * s + dy * c) * 180 / Math.PI,
      tilt: Math.atan2(Math.hypot(dx, dy), dh) * 180 / Math.PI,
    };
  };
  const { x, aisle, rowX, binSide, head, lastStop, chosen } = cabin.seated
    ? { x: (plan.fore + plan.aft) / 2, aisle: deck.aisles[0], rowX: undefined, binSide: 0, chosen: undefined, head: undefined, lastStop: undefined }
    : activity(sim, cabin, selected);
  const { door, aft, fore, radius } = plan;
  if (angle === 'aisle' && chosen) {
    // A window seat cannot see the compartment over the passenger's
    // head. When the user has picked a ticket, look along the aisle
    // from just over the opposite armrest. Keep the lens still when
    // the row empties or the line advances past it.
    const stop = chosen.x + .5 * CONFIG.turnaround.cabin.rowOffset;
    const bank = Math.sign(chosen.y - chosen.aisle);
    const towards = cabin.inbound ? 1 : -1;
    // Give priority to the end clear of the approaching line. Keep
    // the eye away from a class divider, galley, or standing traveller.
    for (const dir of [towards, -towards]) {
      const along = dir * 1.79;
      const eye = stop + along, offset = chosen.aisle - bank * .44;
      if (eye < aft + .5 || eye > door - .75 ||
        deck.dividers.some(d => (d.x-stop)*dir >= -.05 && (d.x-eye)*dir <= .12)) continue;
      let clear = true;
      cabinWalk(cabin, sim.terminals!.people, sim.time, 1, p => {
        if (p.rise === 0) return;
        const dx = p.x + .32 * (p.rise ?? 0) - eye;
        if (Math.abs(dx) < .34 && Math.hypot(dx, p.y-offset) < .34) clear = false;
      });
      if (clear) return { ...shot(eye, offset, 1.50, stop, chosen.aisle + bank * .04, 1.24), nearLimit:.035 };
    }
  }
  if (angle === 'seat') {
    // A window beside the active aisle. Align with the legroom even
    // if the traveller is still in a cross-aisle or turning at the door.
    let row = deck.seats[0], gap = Infinity;
    for (const seat of deck.seats) {
      if (seat.aisle !== aisle) continue;
      const d = Math.abs((rowX ?? x - CONFIG.turnaround.cabin.rowOffset) - seat.x);
      if (d < gap) {
        row = seat;
        gap = d;
      }
    }
    // In a single aisle, prefer the less crowded side. People having
    // to step past the lens matter more than seated neighbours. Decide
    // once when the viewer clicks Seat, never flip underneath them.
    let bank = deck.aisles.length === 1 ? -binSide || side : Math.sign(aisle);
    if (deck.aisles.length === 1 && !cabin.seated) {
      let crowd = 0;
      cabinWalk(cabin, sim.terminals!.people, sim.time, 1, p => {
        const seat = p.rider.route.seat;
        if (p.rise !== undefined && seat.x === row.x) {
          crowd += Math.sign(seat.y) * (p.rise ? 4 : Math.abs(seat.y));
        }
      });
      if (bank * crowd > 0.1) bank = -bank;
    }
    // Eye level above a 45 cm cushion, close to the window surround.
    // The ordinary 12 cm clipping plane here slices through heads.
    const at = bank * (deck.wall - 0.029);
    const eye = row.x + CONFIG.turnaround.cabin.rowOffset;
    return { ...shot(eye, at, 1.293, eye - 0.07, aisle - bank, 1.155), nearLimit: 0.035 };
  }
  if (angle === 'door') {
    // Watch from beside the galley instead of putting the eye in a queue.
    if (cabin.inbound) return shot(door - 2.34, side * (radius + 3.1), 3.69, door + 0.21, side * (radius - 0.46), 1.02);
    return shot(door + 0.35, -side * (deck.wall - 0.22), 1.68, door - 0.32, side * (radius - 0.20), 0.91);
  }
  if (angle === 'whole') {
    const mid = (fore + aft) / 2, width = (fore - aft) * 0.82;
    return shot(mid + 2.5, side * width * 0.58, width * 0.82, mid, 0, 0.4);
  }
  const aim = Math.max(aft + 4.5, Math.min(door - 3.45, x - 0.55));
  if (angle === 'aisle') {
    if (cabin.seated) return shot(door - 1.1, aisle, 1.60, door - 6, aisle, 1.29);
    // Keep the centred shot only when everyone stops short of the eye.
    // Otherwise watch from just above the aisle seat. The near plane
    // must clear both the shelf overhead and passing shoulders.
    const offset = (Math.sign(aisle) || side) * 0.49;
    if (cabin.outbound && head !== undefined && head - aft > 3.5) {
      const eye = Math.max(aft + 0.9, head - 3.7);
      if (lastStop !== undefined && lastStop - eye > 0.65) return shot(eye, aisle, 1.63, eye + 5, aisle, 1.15);
      return shot(eye, aisle + offset, 1.54, eye + 4.2, aisle - 0.3 * offset, 1.21);
    }
    const eye = Math.min(door - 1.1, aim + 4.5);
    return shot(eye, aisle + offset, 1.55, eye - 4.5, aisle - 0.09 * offset, 1.24);
  }
  // Look across the aisle into the open shelf, including the centre
  // bank of a twin-aisle jet. Keep the bridge side at other times.
  if (binSide) return shot(x + 4.4, aisle - binSide * 7.8, 4.5, x, aisle, 0.88);
  return shot(aim + 4.05, side * (radius + 4.4), 6.4, aim, 0, 0.54);
}

export function apronCamera(cabin: CabinView): CameraView {
  const { plane, side } = cabin;
  return { x: plane.x, y: plane.y, h: plane.alt + 2, distance: Math.max(100, plane.type.length * 1.82),
    bearing: 90 + 64 * side - plane.heading * 180 / Math.PI, tilt: 49 };
}
