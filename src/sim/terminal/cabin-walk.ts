// Sample the people walking inside a parked aircraft. All distances and
// times come from the same half-second intervals as the terminal walkers.
// This is read-only, including when a paused flight is viewed for the first time.
import type { Aircraft } from '../airside/aircraft.ts';
import { CONFIG } from '../config.ts';
import { inAisle } from './cabin-route.ts';
import type { BoardingCabin, BoardingPassenger, CabinParty, LandingCabin, Occupant } from './cabin-traffic.ts';
import { BRIDGE_FLOW, type People } from './people.ts';

const cfg = CONFIG.turnaround.cabin;
const smooth = (u: number) => u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u);

export interface OpenCabin {
  plane: Aircraft;
  level: number;
  inbound?: LandingCabin;
  outbound?: BoardingCabin;
}

export interface CabinWalker {
  rider: Occupant;
  inbound: boolean;
  /** Position in the aircraft frame. In a row this is the seat anchor. */
  x: number;
  y: number;
  h: number;
  face: number;
  distance: number;
  walking: boolean;
  /** Recent forward motion, from a settled halt to full walking speed. */
  stride?: number;
  /** Zero seated and one crossing the row. Absent in the aisle. */
  rise?: number;
  /** Time spent standing beside the bin so far, increasing for both flows. */
  atBin?: number;
  /** Time since settling, or time left before rising on arrival. */
  atSeat?: number;
  /** Zero loose, one fastened. Only present while fully seated. */
  belt?: number;
  /** True while waiting in the aisle for a seated row-mate to stand up and let them in. */
  waitingForRow?: boolean;
  /** True while temporarily standing up / stepping into the aisle to let an inner row-mate past. */
  yieldingRow?: boolean;
  /** Blend between the open aisle and the fitted sideways stance at the aisle mouth. */
  rowBlend?: number;
  /** Progress along the same reserved step out of the row and back. */
  pivot?: { stepX: number; progress: number; fromShelf: boolean };
  /** Face the locker until the neighbours clear, even after closing it. */
  waitAtShelf?: boolean;
  bag: boolean;
}

/** Changing places after a lift never brings the case back out of the locker. */
export function inLocker(p: CabinWalker): boolean {
  return p.rider.bagTime > 0 && (p.rise !== undefined || !!p.waitingForRow || !!p.yieldingRow);
}

/** From the fitted sideways stance, step along the aisle, turn towards
 * the row, then reverse the same path. Both directions use walking feet. */
function stepAside(rider: Occupant, distance: number, u: number, stepX: number, waiting: boolean, fromShelf=false): CabinWalker {
  const { seat, legs } = rider.route;
  const shift = smooth(u), x = seat.x + cfg.rowOffset + stepX * shift;
  const face = Math.sign(seat.y - seat.aisle) * Math.PI / 2 * (fromShelf ? 1 : shift);
  const walking = u > 0 && u < 1;
  return { rider, inbound: false, x, y: seat.aisle, h: legs.at(-1)!.h, face, walking,
    pivot: { stepX, progress: Math.max(0, Math.min(1, u)), fromShelf },
    rowBlend: fromShelf ? 0 : 1 - smooth(Math.abs(stepX) * shift / cfg.rowSpacing), distance: distance - stepX * shift,
    stride: walking ? Math.sin(Math.PI * u) : 0, bag: false, waitingForRow: waiting, yieldingRow: !waiting };
}

/** Signed distance past the sill at the drawing instant, using the same
 * interpolated coordinates as the bridge. Take the handle with its owner. */
export function insideDistance(people: People, person: number, alpha: number): number {
  const x = people.px[person] + (people.x[person] - people.px[person]) * alpha;
  const y = people.py[person] + (people.y[person] - people.py[person]) * alpha;
  return people.pastSill(person, x, y);
}

function onBridge(people: People, party: CabinParty, direction: number): boolean {
  const i = party.person;
  return i >= 0 && !!people.alive[i] && people.serial[i] === party.serial && people.bridge[i] === direction;
}

// In both directions, elapsed is positive on the seat side of the aisle stop,
// negative on the door side. Recover the same motion backwards for arrivals.
function place(cabin: OpenCabin, rider: Occupant, inbound: boolean, distance: number, elapsed: number,
  walking: boolean, draw: (p: CabinWalker) => void, stride?: number, time?: number): void {
  const { route, bagTime, rowTime } = rider, { seat } = route;
  const above = seat.deck && distance >= route.legs[3].start + route.legs[3].length;
  // A passenger on the stairs can be seen from both decks through the stairwell.
  if (cabin.level ? !seat.deck || distance < route.legs[3].start : above) return;
  const boarder = !inbound ? (rider as BoardingPassenger) : undefined;
  const yieldDelay = boarder?.yieldDelay ?? 0;

  let reseated = -Infinity;
  if (boarder?.yields && time !== undefined) {
    for (const y of boarder.yields) {
      if (time < y.start) break;
      if (time >= y.end) { reseated = y.end; continue; }
      if (time >= y.edgeAt && time <= y.backAt) {
        const along = Math.min(time - y.edgeAt, y.backAt - time) / (y.outAt - y.edgeAt);
        draw(stepAside(rider, distance, along, y.stepX, false));
        return;
      }
      // Stay facing the nose until the hips are clear of the armrest.
      // Traverse the same fitted row poses as a passenger taking a seat.
      const out = time < y.edgeAt;
      const t = out ? time - y.riseAt : y.end - time;
      const rise = smooth(t / cfg.sit);
      const across = Math.max(0, (t - cfg.sit) * cfg.shuffle);
      const remaining = seat.y - seat.aisle;
      const side = Math.sign(remaining);
      const belt = t > 0 ? undefined : Math.max(0, y.belt - (time - y.start) / cfg.belt.motion);
      draw({ rider, inbound: false, x: seat.x + (seat.width > 0.655 ? 0.055 * rise : 0),
        y: seat.y - side * Math.min(Math.abs(remaining), across), h: route.legs.at(-1)!.h,
        face: 0, distance, walking: false, rise, belt, yieldingRow: true, bag: false });
      return;
    }
  }
  const across = elapsed - bagTime - yieldDelay;
  if (across >= 0) {
    const rise = 1 - smooth((across - rowTime) / cfg.sit);
    const shift = Math.max(0, Math.min(1, across / rowTime));
    const y = seat.aisle + (seat.y - seat.aisle) * shift;
    const x = seat.x + (seat.width > 0.655 ? 0.055 * rise : 0);
    const seated = reseated > -Infinity ? time! - reseated : across - rowTime - cfg.sit;
    const atSeat = rise === 0 ? Math.max(0, seated) : undefined;
    const belt = atSeat === undefined ? undefined : Math.max(0, Math.min(1, (atSeat - rider.beltWait) / cfg.belt.motion));
    draw({ rider, inbound, x, y, h: route.legs.at(-1)!.h, face: 0, distance, walking: false, rise, atSeat, belt, bag: false });
    return;
  }
  // Outbound passenger has finished stowing their bag and is waiting in the aisle while row-mate(s) step out.
  if (!inbound && yieldDelay > 0 && elapsed >= bagTime) {
    const turn = boarder!.stepTime;
    const along = Math.min(elapsed - bagTime, -across) / turn;
    draw(stepAside(rider, distance, along, cfg.rowSpacing, true, bagTime > 0 && elapsed - bagTime < turn));
    return;
  }
  const pose = inAisle(route, distance);
  if (inbound) pose.face += Math.PI;
  // Travellers with a roller keep it directly behind them until they
  // stop. The turn at the bin is part of the lift.
  const side = Math.sign(seat.y - seat.aisle);
  const waitAtShelf = !!boarder?.blockers && bagTime > 0;
  if (elapsed >= 0) {
    pose.face = side * Math.PI / 2 * (waitAtShelf ? 1 : 1 - smooth((elapsed - bagTime + 0.65) / 0.65));
  } else if (!bagTime && distance > route.length - cfg.stowing.turn) {
    const turn = !inbound ? -side * Math.PI : Math.atan2(-Math.sin(pose.face), Math.cos(pose.face));
    pose.face += turn * smooth(1 - (route.length - distance) / cfg.stowing.turn);
  }
  const atBin = elapsed >= 0 ? (inbound ? bagTime - elapsed : elapsed) : undefined;
  const bag = bagTime > 0;
  draw({ rider, inbound, ...pose, distance, walking, stride, atBin, bag, waitAtShelf });
}

export function cabinWalk(cabin: OpenCabin, people: People, time: number, alpha: number,
  draw: (p: CabinWalker) => void, bridge?: (id: number) => void): void {
  const { inbound, outbound } = cabin;
  if (inbound) {
    const clock = inbound.clock(time);
    // Reconstruct a short distance history from the same reservation times.
    // Followers inherit the motion of the passenger blocking their lane.
    const recent = cfg.stepSettle * cfg.aisleSpeed;
    const earlier = [-Infinity, -Infinity, -Infinity, -Infinity];
    const tail = [-Infinity, -Infinity, -Infinity, -Infinity], moving = [false, false, false, false];
    for (const [i, party] of inbound.parties.entries()) {
      let leader: number;
      const issued = i < inbound.at;
      if (issued) {
        if (!onBridge(people, party, BRIDGE_FLOW.arriving)) {
          // A party released since the earlier sample can still explain
          // why the next passenger is just now coming to a halt.
          const then = party.due - clock + cfg.stepSettle;
          if (then > 0) for (const p of party.travellers) {
            earlier[p.route.lane] = then * cfg.aisleSpeed + p.trail + p.gap;
          }
          continue;
        }
        bridge?.(party.person);
        leader = -people.bridgeDistance(party.person, alpha);
      } else {
        leader = (party.due - clock) * cfg.aisleSpeed;
      }
      for (const rider of party.travellers) {
        // People can rise and queue independently in each aisle. Outside
        // the turn follow the shared file, then the actual bridge stride.
        const { lane, hold, length } = rider.route;
        // Ease back into bridge spacing after the last companion
        // reaches the bottom tread. No change at either handoff.
        const open = party.regroup && !issued ? Math.min(1, leader / party.regroup) : 0;
        const target = leader + rider.trail - open * rider.advance;
        const free = issued ? target : (rider.freeAt - clock) * cfg.aisleSpeed;
        const behind = tail[lane];
        const s = issued ? target : Math.max(free, Math.min(target, hold), behind);
        if (issued || s > behind + 1e-6) moving[lane] = issued || free >= hold || target <= hold;
        const priorOpen = party.regroup && !issued ? Math.min(1, (leader + recent) / party.regroup) : 0;
        const priorTarget = leader + recent + rider.trail - priorOpen * rider.advance;
        const prior = issued ? priorTarget : Math.max(free + recent, Math.min(priorTarget, hold), earlier[lane]);
        earlier[lane] = prior + rider.gap;
        tail[lane] = s + rider.gap;
        if (issued && s <= 0.0001) continue;
        const delta = free - length;
        place(cabin, rider, true, Math.min(length, s), delta / cfg.aisleSpeed, moving[lane] && delta < 0, draw,
          smooth((Math.min(length, prior) - s) / recent));
      }
    }
  }
  if (outbound) for (const rider of outbound.passengers) {
    const { party, route } = rider;
    let s: number, walking: boolean, stride: number | undefined;
    if (party.person >= 0) {
      if (!onBridge(people, party, BRIDGE_FLOW.boarding)) continue;
      if (!rider.member) bridge?.(party.person);
      s = insideDistance(people, party.person, alpha) - rider.trail;
      if (s < -0.0001) continue;
      walking = people.bridgeDistance(party.person, 1) > people.bridgeDistance(party.person, 0);
    } else {
      s = rider.previous + (rider.distance - rider.previous) * alpha;
      walking = rider.distance > rider.previous;
      // One additional step of history covers the start of this interval.
      const last = rider.priorSpeed ?? cfg.aisleSpeed;
      const speed = (rider.distance - rider.previous) / CONFIG.dt;
      const weight = Math.min(1, alpha * CONFIG.dt / cfg.stepSettle);
      stride = smooth((last + (speed - last) * weight) / cfg.aisleSpeed);
    }
    const delta = s < route.length ? (s - route.length) / cfg.aisleSpeed : time - rider.atRow;
    place(cabin, rider, false, s, delta, walking && delta < 0, draw, stride, time);
  }
}
