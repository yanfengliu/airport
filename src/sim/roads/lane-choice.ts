// Which lanes of a road keep a driver on its way, which lane it takes where a new one opens, and
// whether a way can be driven at all for the changes of lane it asks.
//
// All are worked out from the road and the way ahead alone, with nothing of the traffic in them,
// so that the traffic, which moves a vehicle into the lane, and whoever draws the vehicle, which
// lays its lane's path through the junction before it is there (pose.ts), come to the same lane.

import { CONFIG } from '../config.ts';
import { turnHalfSpan } from './lane-path.ts';
import { JUNCTION_LENGTH, RUNS_ON, type Connection, type Link, type RoadNet } from './net.ts';

/**
 * The most junctions ahead the choice of lane looks through. How far it looks is what bounds it
 * (`lookDistance`): the map cuts a road into a link wherever anything joins or leaves it, a dozen
 * in a few hundred metres about the terminals, and this only keeps the work bounded.
 */
const LOOK_AHEAD = 24;
/** How far ahead a driver sorts into lane: about forty seconds of driving, as the signs allow. */
export const lookDistance = (link: Link): number => Math.max(320, link.speed * 40);

/**
 * Nobody starts a change of lane within `end` metres of the end of a link, a dive past whoever is
 * waiting there, nor before its rear is `start` metres onto the link, where those coming on behind
 * cannot see it (`RoadTraffic.considerLaneChange`).
 */
export const NO_CHANGE = { end: 3, start: 1 } as const;

/**
 * How far onto `link` the front of a vehicle `length` metres long is, at the soonest, once it has
 * moved over a lane on it: it begins once all of it is on the link (`NO_CHANGE`), and a change of
 * lane takes `CONFIG.driving.laneChangeSeconds` at the link's speed.
 */
export const movedOverBy = (link: Link, length: number): number => length + NO_CHANGE.start + CONFIG.driving.laneChangeSeconds * link.speed;

/**
 * Whether a vehicle `length` metres long can begin to move over a lane on `link` at all: once all
 * of it is on the link, and short of the last place a change may begin (`NO_CHANGE`). It is in the
 * lane it moves to from the moment it begins (`RoadTraffic.moveToLane`).
 */
export const canBeginOn = (link: Link, length: number): boolean => length + NO_CHANGE.start <= link.len - NO_CHANGE.end;

/** The lanes of a link from which a way can be followed, inclusive. */
export interface Lanes {
  lo: number;
  hi: number;
  /**
   * How far along the link a driver has to be for the next junction of its way that it does not
   * plan for yet to have come near enough: the lanes are to be worked out again from there.
   * Infinity where they were worked out for all it will ever plan for from this link.
   */
  again: number;
}

/** The connections a way takes from a link, and the link each is taken from: scratch for `lanesFor`. */
const CHAIN = new Array<Connection>(LOOK_AHEAD);
const SOURCES = new Array<Link>(LOOK_AHEAD);

/** Start a long vehicle in the inner turning lane and finish it in
 * the outer one. Staying inside sends the nose over the opposite edge
 * of the exit. Hugging the kerb all the way cuts the inside corner. */
export function wideRight(c: Connection, length: number): boolean {
  return !!c.crossing && c.turn < -RUNS_ON && turnHalfSpan(length) > CONFIG.driving.turnRadius * Math.SQRT2;
}

/** Can a driver change lanes on an unbroken two-lane stretch before
 * the next junction? A turn on the next street need not close a lane
 * of this crossing if there's room to sort after it. */
function roomAfterCrossing(net: RoadNet, at: number, count: number, length: number, pastCurbs: boolean): boolean {
  for (let k = at + 1; k < count; k++) {
    const link = SOURCES[k];
    if (link.lanes !== 2 || link.signal || link.hold) break;
    const clear = pastCurbs ? Math.min(link.len, net.kerbFrom[link.id]) : link.len;
    if (movedOverBy(link, length) <= clear) return true;
    const c = CHAIN[k];
    if (c.lo !== 0 || c.hi !== 1 || c.base !== 0 || Math.abs(c.turn) >= RUNS_ON) break;
  }
  return false;
}

/**
 * Which lanes of `link` keep a driver `s` metres along it on its way, which is `route[at]` and
 * the links after: looking several junctions ahead, so that the lane for a turn two junctions on
 * is taken in good time. A driver with a place to pull up at on `stopLink` plans no further than
 * that, and comes to it in the lane beside the kerb lane, out of the way of whoever stands at the
 * kerb: on that link itself the kerb lane is good as well, which it pulls in to where there is a
 * space (`RoadTraffic.pullIn`). A driver going on past a curb keeps out of its kerb lane where its
 * way lets it (`RoadNet.kerbFrom`), as far as a vehicle `length` metres long can move over where it
 * has to (`movedOverBy`, `canBeginOn`); with `pastCurbs` false, the lanes are those its way needs, as though there
 * were no curbs, and `length` counts for nothing.
 */
export function lanesFor(net: RoadNet, link: Link, s: number, route: readonly number[], at: number, stopLink: number, out: Lanes, length: number, pastCurbs = true): Lanes {
  // The connections the route takes from here, as far as the driver is thinking: the junctions
  // within the next few hundred metres. Sorting into lane any earlier wastes the other lanes.
  let count = 0;
  let from = link.id;
  let reach = link.len - s;
  const look = lookDistance(link);
  out.again = Infinity;
  // A curb stop ahead is as far as the driver plans: it is come to in the lane beside the kerb lane.
  let curbLane = -1;
  for (let k = 0; k < LOOK_AHEAD; k += 1) {
    const nextId = route[at + k];
    if (nextId === undefined) break;
    // Further off than the driver plans for yet: it will from where this junction has come near
    // enough, and not only from the next road, which may be too short to sort into lane on.
    if (reach > look) {
      out.again = s + reach - look;
      break;
    }
    const c = net.connection(from, nextId);
    if (!c) break;
    CHAIN[count] = c;
    SOURCES[count++] = net.links[from];
    from = nextId;
    reach += net.links[nextId].len;
    if (nextId === stopLink) {
      curbLane = kerbBeside(net.links[nextId]);
      break;
    }
  }
  let lo = 0;
  let hi = link.lanes - 1;
  if (count) {
    // Backwards from the furthest junction: a lane is good if it can be taken into a good lane,
    // the one it runs into or one that opens beside that for it (`RoadNet.entryFirst`). Where
    // none can, the lanes that come in nearest to one are: the fewest lanes to cross once on
    // that road.
    let goodLo = curbLane >= 0 ? curbLane : 0;
    let goodHi = curbLane >= 0 ? curbLane : Infinity;
    for (let k = count - 1; k >= 0; k -= 1) {
      const c = CHAIN[k];
      const into = net.links[c.link];
      const source = SOURCES[k];
      // One lane gives every route the same answer on this link.
      if (source.lanes === 1) {
        goodLo = goodHi = 0;
        continue;
      }
      if (pastCurbs) goodHi = offKerb(net, into, goodLo, goodHi, length);
      // On the way to a crossing choose a marked lane *before* entering
      // it. If no marked lane was reachable a short piece between two
      // carriageways can still admit a driver from another lane (leadsTo).
      const crossing = source.signal || (k > 0 && source.hold > 0 &&
        (source.junction >= 0 || source.next.some(turn => net.links[turn.link].prev.length > 1)));
      const any = source.len < JUNCTION_LENGTH && !source.pointed && !crossing;
      let first = any ? 0 : c.lo;
      let last = any ? source.lanes - 1 : c.hi;
      if (wideRight(c, length)) first = last = c.lo;
      else if (c.crossing && c.base === 0 && c.hi - c.lo === 1 && roomAfterCrossing(net, k, count, length, pastCurbs)) {
        // A driver turning left across the divided road keeps left,
        // leaving room for someone turning right from the other side.
        goodLo = c.lo;
        goodHi = k > 0 && CHAIN[k - 1].turn > RUNS_ON ? c.lo : c.hi;
        continue;
      }
      // An outer lane pointing at a turn as well as at the same receiving
      // lane as its neighbour is a turn pocket. Keep through traffic clear.
      if (crossing && !source.pointed && Math.abs(c.turn) < RUNS_ON) {
        if (first < last && c.base < 0 && source.next.some(t => t.turn > RUNS_ON)) first++;
        if (first < last && c.base + last - c.lo >= into.lanes && source.next.some(t => t.turn < -RUNS_ON)) last--;
      }
      // With one candidate, or when every landing lane is good, none
      // can be better than another. There is no extra kerb exception
      // here: it requires the lane beside the kerb to be a candidate.
      if (first === last || goodLo === 0 && goodHi >= into.lanes - 1) {
        goodLo = first;
        goodHi = last;
        continue;
      }
      let newLo = -1;
      let newHi = -1;
      let least = Infinity;
      for (let lane = first; lane <= last; lane += 1) {
        // How many lanes short of a good one it comes in: none, for one taken into one. Not by
        // where it runs alone: on the short piece of a junction every lane goes where the
        // nearest marked for the turn does, but a lane that opens there opens for that one only.
        const off = Math.max(0, goodLo - net.entryLast(c, lane), net.entryFirst(c, lane) - goodHi);
        if (off < least) {
          least = off;
          newLo = lane;
        }
        if (off === least) newHi = lane;
      }
      // And where its way needs the kerb lane further on, it sorts into it on the road it needs it
      // on, not along a curb before: where only the kerb lane is good on a road whose kerb vehicles
      // stand at, the lane beside it is too, if it comes onto the next road one lane short of a good
      // lane there, that road has room to move over on at its speed before anyone stands at its own
      // kerb, and the vehicle can begin to move over on it at all (`canBeginOn`). Without that last,
      // a truck was sent along a curb in the lane beside to a road too short for it to begin to move
      // over on, all of it on the road, before the last place a change may begin, and missed its
      // turn (review 3, F35). The room before the next curb is not counted from where a long vehicle
      // may begin: in the lane it moves to as soon as it begins, it comes in behind whoever stands
      // at that curb's start as anyone moving over does; so counted, buses and trucks were held to
      // the kerb lane along the curb before, behind those loading, and in the made-up corridors stood
      // there after a chance to go round twice to four times as long.
      const kerb = source.lanes - 1;
      if (pastCurbs && newLo === kerb && least === 0 && kerb > 0 && !any && kerb - 1 >= first && net.kerbFrom[source.id] < Infinity) {
        const short = Math.max(0, goodLo - net.entryLast(c, kerb - 1), net.entryFirst(c, kerb - 1) - goodHi);
        if (short === 1 && goodLo > net.entryLast(c, kerb - 1) && canBeginOn(into, length) && CONFIG.driving.laneChangeSeconds * into.speed <= Math.min(into.len, net.kerbFrom[into.id])) newLo = kerb - 1;
      }
      goodLo = newLo;
      goodHi = newHi;
    }
    // Keep both receiving lanes through the far side of the turn.
    // With room on the road beyond, do not cut into the other file
    // while its first car is still coming round the corner.
    const c = CHAIN[0];
    const leaving = link.junction >= 0 && !link.signal && !link.hold && link.lanes === 2 &&
      link.prev.length > 1 && c.base === 0 && c.lo === 0 && c.hi === 1 &&
      (!pastCurbs || net.kerbFrom[link.id] === Infinity) &&
      link.prev.some(id => net.connection(id, link.id)?.crossing) && roomAfterCrossing(net, 0, count, length, pastCurbs);
    lo = leaving ? 0 : goodLo;
    hi = leaving ? 1 : goodHi;
  }
  if (stopLink === link.id) {
    lo = kerbBeside(link);
    hi = link.lanes - 1;
  }
  out.lo = lo;
  out.hi = Math.min(hi, link.lanes - 1);
  return out;
}

/** The lane beside a link's kerb lane, in which a driver goes along the kerb to a space at it: the kerb lane itself on a road of one lane. */
export const kerbBeside = (link: Link): number => Math.max(0, link.lanes - 2);

/**
 * The highest of the lanes `lo` to `hi` of `into` that a driver going on past a curb, in a vehicle
 * `length` metres long, comes onto it in. A curb's kerb lane is where vehicles stand to load, and a
 * driver going on past them keeps out of it where its way lets it: onto a road whose kerb they stand
 * at from nearer its start than it could move over by (`RoadNet.kerbFrom`, `movedOverBy`), it comes
 * in another of those lanes, if there is one. Come in the kerb lane, it would find them standing in
 * its lane before it could move out round them.
 */
function offKerb(net: RoadNet, into: Link, lo: number, hi: number, length: number): number {
  const kerb = into.lanes - 1;
  return kerb > 0 && lo < kerb && hi >= kerb && net.kerbFrom[into.id] < movedOverBy(into, length) ? kerb - 1 : hi;
}

const AHEAD: Lanes = { lo: 0, hi: 0, again: Infinity };
/**
 * Whether a driver on `from` may plan the way `route` for the changes of lane it asks: on no road
 * of it more than the road gives room for at its speed, a change taking
 * `CONFIG.driving.laneChangeSeconds` and the next begun `changeAgain` after the last, all done by
 * the road's end. On each road the driver comes in, at best, in whichever of the lanes the road
 * before leads into it is nearest to those the road leads on from to the next of its way; inside a
 * junction the turn is made from any lane (`lanesFor`). It is a rule for planning a way and asks
 * more than driving one, where the last change may still be made as the junction opens
 * (`RoadNet.leadsTo`), and a driver alone on the road makes its turn so. Where a road it comes off
 * in one lane joins another on one side, and its way leaves that road on the far side a little
 * further on, that is the only way to the turn: in traffic, where each change waits for a gap,
 * some make it and the rest miss the turn.
 */
export function drivable(net: RoadNet, from: number, route: readonly number[]): boolean {
  const { laneChangeSeconds, changeAgain } = CONFIG.driving;
  const anyLane = (link: Link): boolean => link.len < JUNCTION_LENGTH && !link.pointed;
  for (let k = 0; k + 1 < route.length; k += 1) {
    const before = net.links[k ? route[k - 1] : from];
    const link = net.links[route[k]];
    const into = net.connection(before.id, link.id);
    const onto = net.connection(link.id, route[k + 1]);
    if (!into || !onto) return false;
    if (anyLane(link)) continue;
    const [first, last] = anyLane(before) ? [0, before.lanes - 1] : [into.lo, into.hi];
    let inLo = Infinity;
    let inHi = -Infinity;
    for (let lane = first; lane <= last; lane += 1) {
      inLo = Math.min(inLo, net.entryFirst(into, lane));
      inHi = Math.max(inHi, net.entryLast(into, lane));
    }
    const changes = Math.max(0, onto.lo - inHi, inLo - onto.hi);
    if (changes > 0 && ((changes - 1) * changeAgain + laneChangeSeconds) * link.speed > link.len) return false;
  }
  return true;
}

/**
 * The lane of the link after that a driver in `lane` goes into by connection `c`, on its way by
 * `route[at]` and the links after from the link `c` leads into, in a vehicle `length` metres long.
 * The lane its own runs into, if its way can be followed from there. If not, and lanes open at the
 * node beside that one for its lane alone (`Connection.opensLeft`), the nearest of those from which
 * it can, or the nearest to one from which it can: a driver bound for a turning lane goes straight
 * into it where it begins. Going on past a curb, not its kerb lane where another will do, as the
 * lanes it came in were chosen (`lanesFor`): left to where its lane ran into, it came in among
 * those loading, from lanes chosen to keep it out of their way. With `pastCurbs` false, as though
 * there were no curbs.
 */
export function entryLane(net: RoadNet, c: Connection, lane: number, route: readonly number[], at: number, stopLink: number, length: number, pastCurbs = true): number {
  if (wideRight(c, length)) return net.landingLane(c, c.hi);
  const landed = net.landingLane(c, lane);
  if ((!c.opensLeft || lane > c.lo) && (!c.opensRight || lane < c.hi)) return landed;
  const first = net.entryFirst(c, lane);
  const last = net.entryLast(c, lane);
  if (first === last) return landed;
  const into = net.links[c.link];
  const wanted = lanesFor(net, into, 0, route, at, stopLink, AHEAD, length, pastCurbs);
  const hi = pastCurbs ? offKerb(net, into, wanted.lo, wanted.hi, length) : wanted.hi;
  if (landed < wanted.lo) return Math.min(last, wanted.lo);
  if (landed > hi) return Math.max(first, hi);
  return landed;
}
