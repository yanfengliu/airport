// Which lanes of a road keep a driver on its way, which lane it takes where a new one opens, and
// whether a way can be driven at all for the changes of lane it asks.
//
// All are worked out from the road and the way ahead alone, with nothing of the traffic in them,
// so that the traffic, which moves a vehicle into the lane, and whoever draws the vehicle, which
// lays its lane's path through the junction before it is there (pose.ts), come to the same lane.

import { CONFIG } from '../config.ts';
import { JUNCTION_LENGTH, type Connection, type Link, type RoadNet } from './net.ts';

/**
 * The most junctions ahead the choice of lane looks through. How far it looks is what bounds it
 * (`lookDistance`): the map cuts a road into a link wherever anything joins or leaves it, a dozen
 * in a few hundred metres about the terminals, and this only keeps the work bounded.
 */
const LOOK_AHEAD = 24;
/** How far ahead a driver sorts into lane: about forty seconds of driving, as the signs allow. */
export const lookDistance = (link: Link): number => Math.max(320, link.speed * 40);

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
const CHAIN: Connection[] = [];
const SOURCES: Link[] = [];

/**
 * Which lanes of `link` keep a driver `s` metres along it on its way, which is `route[at]` and
 * the links after: looking several junctions ahead, so that the lane for a turn two junctions on
 * is taken in good time. A driver with a place to pull up at on `stopLink` plans no further than
 * that, and comes to it in the lane beside the kerb lane, out of the way of whoever stands at the
 * kerb: on that link itself the kerb lane is good as well, which it pulls in to where there is a
 * space (`RoadTraffic.pullIn`). A driver going on past a curb keeps out of its kerb lane where its
 * way lets it (`RoadNet.kerbFrom`); with `pastCurbs` false, the lanes are those its way needs, as
 * though there were no curbs.
 */
export function lanesFor(net: RoadNet, link: Link, s: number, route: readonly number[], at: number, stopLink: number, out: Lanes, pastCurbs = true): Lanes {
  // The connections the route takes from here, as far as the driver is thinking: the junctions
  // within the next few hundred metres. Sorting into lane any earlier wastes the other lanes.
  CHAIN.length = 0;
  SOURCES.length = 0;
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
    CHAIN.push(c);
    SOURCES.push(net.links[from]);
    from = nextId;
    reach += net.links[nextId].len;
    if (nextId === stopLink) {
      curbLane = kerbBeside(net.links[nextId]);
      break;
    }
  }
  let lo = 0;
  let hi = link.lanes - 1;
  if (CHAIN.length) {
    // Backwards from the furthest junction: a lane is good if it can be taken into a good lane,
    // the one it runs into or one that opens beside that for it (`RoadNet.entryFirst`). Where
    // none can, the lanes that come in nearest to one are: the fewest lanes to cross once on
    // that road.
    let goodLo = curbLane >= 0 ? curbLane : 0;
    let goodHi = curbLane >= 0 ? curbLane : Infinity;
    for (let k = CHAIN.length - 1; k >= 0; k -= 1) {
      const c = CHAIN[k];
      const into = net.links[c.link];
      // A curb's kerb lane is where vehicles stand to load, and a driver going on past them keeps
      // out of it where its way lets it. Onto a road whose kerb they stand at from nearer its start
      // than it takes to move over at its speed (`RoadNet.kerbFrom`), it comes in another lane, if
      // one keeps it on its way: come in the kerb lane, it would find them standing in its lane
      // before it could move out round them.
      const intoKerb = into.lanes - 1;
      if (pastCurbs && intoKerb > 0 && goodLo < intoKerb && goodHi >= intoKerb && net.kerbFrom[into.id] < CONFIG.driving.laneChangeSeconds * into.speed) goodHi = intoKerb - 1;
      // Inside a junction the turn is made from any lane (`RoadNet.leadsTo`), and one that the
      // turn is not marked from goes where the nearest that is does. A short piece of a road
      // whose lanes each lead somewhere of their own is not that.
      const source = SOURCES[k];
      const any = source.len < JUNCTION_LENGTH && !source.pointed;
      const first = any ? 0 : c.lo;
      const last = any ? source.lanes - 1 : c.hi;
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
      // lane there and that road has room to move over on at its speed before anyone stands at its
      // own kerb.
      const kerb = source.lanes - 1;
      if (pastCurbs && newLo === kerb && least === 0 && kerb > 0 && !any && kerb - 1 >= first && net.kerbFrom[source.id] < Infinity) {
        const short = Math.max(0, goodLo - net.entryLast(c, kerb - 1), net.entryFirst(c, kerb - 1) - goodHi);
        if (short === 1 && goodLo > net.entryLast(c, kerb - 1) && CONFIG.driving.laneChangeSeconds * into.speed <= Math.min(into.len, net.kerbFrom[into.id])) newLo = kerb - 1;
      }
      goodLo = newLo;
      goodHi = newHi;
    }
    lo = goodLo;
    hi = goodHi;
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
 * `route[at]` and the links after from the link `c` leads into. The lane its own runs into, if
 * its way can be followed from there. If not, and lanes open at the node beside that one for its
 * lane alone (`Connection.opensLeft`), the nearest of those from which it can, or the nearest to
 * one from which it can: a driver bound for a turning lane goes straight into it where it begins.
 */
export function entryLane(net: RoadNet, c: Connection, lane: number, route: readonly number[], at: number, stopLink: number): number {
  const landed = net.landingLane(c, lane);
  if (c.opensLeft === 0 && c.opensRight === 0) return landed;
  const first = net.entryFirst(c, lane);
  const last = net.entryLast(c, lane);
  if (first === last) return landed;
  const wanted = lanesFor(net, net.links[c.link], 0, route, at, stopLink, AHEAD);
  if (landed < wanted.lo) return Math.min(last, wanted.lo);
  if (landed > wanted.hi) return Math.max(first, wanted.hi);
  return landed;
}
