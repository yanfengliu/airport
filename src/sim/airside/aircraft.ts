// One aircraft, from short final to the stand and back into the air.

import { gears, mainAxle, rollingDistance, wheelbase } from '../../shared/aircraft-gear.ts';
import { angleDiff } from '../../shared/geo.ts';
import type { RunwayEndInfo, RunwayExit, TaxiNet } from '../airfield/net.ts';
import { arcPieces, buildPath, coveredPieces, fuselageAt, newFuselage, speedFor, type Fuselage, type Path, type Piece, type Shape } from '../airfield/path.ts';
import { newMover, type Mover, type Traffic } from '../airfield/traffic.ts';
import { CONFIG } from '../config.ts';
import { AIRCRAFT, type AircraftType, type Airline } from '../fleet.ts';
import { approachHeight, approachPitch, approachSlope, climbPitch, climbSpeed, crabAngle, flareProgress, touchdownSpeed, towards } from './flight.ts';
import type { Rng } from '../rng.ts';
import type { Wind } from '../weather.ts';
import { NOT_YET, type Visit } from './flights.ts';
import { pushPieces, pushbackOptions, type PushbackOption } from './pushback.ts';
import type { Tower } from './tower.ts';

export type Phase = 'approach' | 'landing' | 'taxiIn' | 'parked' | 'pushback' | 'starting' | 'taxiOut' | 'lineUp' | 'takeoff' | 'climb' | 'goAround' | 'gone';

/** Metres between the places along a path at which it is checked for being on a runway. */
const STRIP_STEP = 2;
/** Metres beyond each end of a runway that still count as on it. */
const STRIP_END = 40;
/** The nose sits this far behind the lead point of its path. */
const FRONT = CONFIG.taxi.bodyMargin / 3;
// Stand planning also calls this with synthetic lengths, centred on the axle.
const axles = new Map(Object.values(AIRCRAFT).map(type => {
  const axle = mainAxle(type);
  const base = wheelbase(gears[type.id]);
  return [type.length, { axle, base }] as const;
}));
function shapeOf(length: number, reversing = false): Shape {
  return { length, front: FRONT, reversing, ...axles.get(length) };
}
/** Length of centreline a departure turns onto before stopping to line up, beyond its own length. */
const LINE_UP_RUN = 55;
/** Metres beyond its stopping distance for which an aircraft takes the ground ahead of it. */
const LOOK_AHEAD = 15;

export interface AirsideServices {
  net: TaxiNet;
  traffic: Traffic;
  tower: Tower;
  rng: Rng;
  now: number;
  wind: Wind;
  /** Extra cost of using an arc: against the habitual flow, or against where others are routed. */
  arcCost(arc: number): number;
  /** Mark the arcs every other aircraft has still to taxi along, for choosing a route that meets few of them. */
  planFor(aircraft: number): void;
  /** Is someone else routed along this arc the other way? Valid after `planFor`. */
  opposed(arc: number): boolean;
  /** Is the stand empty, clear of its neighbours for this visit's aircraft, and not promised to another about to arrive? */
  standFree(stand: string, forVisit: number): boolean;
  /** Another stand for a visit whose own is taken, none of `avoid`; null if there is none. */
  otherStand(visit: Visit, avoid?: ReadonlySet<string>): string | null;
  /** Aircraft queued or on their way to depart from a runway end. */
  departuresFor(end: string): number;
  /**
   * Leave a landing slot on arrival runway end `end` empty at or soon after `after`, for a
   * departure that needs it; returns the time of the gap.
   */
  openGap(end: string, after: number): number;
  /** Can a departure facing along `arc` taxi from there to runway `end` at all, whoever is in the way? */
  leadsTo(arc: number, end: string): boolean;
  event(kind: string, text: string, aircraft: number): void;
}

interface Crossing {
  runway: string;
  /** Runway end the distance is measured from, and the distance along the runway. */
  refEnd: string;
  along: number;
}

interface Stop {
  /** Lead-point distance at which to stop. */
  s: number;
  kind: 'cross' | 'lineUp' | 'runway' | 'stand' | 'pushed';
  /** For a crossing: the runways crossed in one go, and where the tail is clear of the last. */
  crossings?: Crossing[];
  clearAt?: number;
}

/** One way of pushing back from a stand, with the path the push follows and where on it the push ends. */
export interface PushPlan {
  push: PushbackOption;
  path: Path;
  pushEnd: number;
  speed: number;
}

/** Compare the same swept tiles as the push clearance. A path may carry
 * a continuation well past tug release, which belongs to neither push. */
function sharedLane(a: PushPlan, b: PushPlan): boolean {
  const { tiles, from } = a.path;
  for (let i = 0; i < tiles.length && from[i] <= a.pushEnd; i++) {
    const j = b.path.index.get(tiles[i]);
    if (j !== undefined && b.path.from[j] <= b.pushEnd) return true;
  }
  return false;
}

interface WaitingPush {
  id: number;
  plan: PushPlan;
}

/** Test actual wheel demand, not just the heading change from arc to arc.
 * Two individually acceptable turns only a metre apart can be a U-turn.
 * Recheck borderline routes at half-metre intervals and ignore the unused
 * continuation on the far side of the tug release. */
function steerable(path: Path, type: AircraftType, to = path.total): boolean {
  const { powered, tow, wideTow, b752 } = CONFIG.taxi.steering;
  const limit = type.id === 'B752' ? b752
    : !path.shape.reversing ? powered
    : type.body === 'wide' || type.body === 'super' ? wideTow : tow;
  const base = wheelbase(gears[type.id]);
  const maximum = Math.tan(limit * Math.PI / 180) / base;
  if (path.curvature < maximum * .8) return true;
  const body = newFuselage();
  for (let s = path.origin; ; s = Math.min(s + .5, to)) {
    fuselageAt(path, s, body);
    if (!(Math.abs(body.turn) <= maximum * Math.abs(body.travel))) return false;
    if (s >= to) return true;
  }
}

/** The ways of pushing an aircraft of a type back from the stand whose stop point is `standNode`. */
export function pushPlansFor(net: TaxiNet, standNode: number, type: AircraftType): PushPlan[] {
  const body = type.length + CONFIG.taxi.bodyMargin;
  // Put on the push where it stands: nose the same distance short of the stop point.
  const origin = type.length + 2 * FRONT;
  const plans: PushPlan[] = [];
  const stand = net.nodes[standNode].stand;
  const rest = stand ? standPath(net, stand, type.length) : null;
  const dock = rest ? fuselageAt(rest, rest.total, newFuselage()) : undefined;
  for (const push of pushbackOptions(net, standNode, body + 10)) {
    // A swing is slower than a push down the painted line.
    const speed = push.pieces ? CONFIG.taxi.pushbackSpeed * 0.7 : CONFIG.taxi.pushbackSpeed;
    const path = buildPath(net, pushPieces(net, push).map((p) => ({ ...p, speed })), shapeOf(type.length, true), origin, dock);
    const pushEnd = Math.min(path.total, push.joinAt + body + 9);
    if (pushEnd >= origin + 1 && steerable(path, type, pushEnd)) plans.push({ push, path, pushEnd, speed });
  }
  return plans;
}

/** The path an aircraft of a length follows along a stand's own line from the taxiway to the stop. */
export function leadInPath(net: TaxiNet, stand: string, length: number): Path | null {
  const arcs = net.standLine(stand)?.arcsIn ?? [];
  if (!arcs.length) return null;
  return buildPath(net, arcPieces(net, arcs), shapeOf(length), 0);
}

/** A way from a runway turn-off to a stand, as a landing aircraft would follow it. */
export interface WayIn {
  exit: RunwayExit;
  arcs: number[];
  cost: number;
  /** Built when first asked for, by `wayInPath`. */
  path: Path | null;
}

/** How many of the best ways in a landing tries before it gives up on its stand. */
const WAYS_TRIED = 5;

/**
 * The ways a landing on runway end `end` could take to the stand at `standNode`, best first, as
 * many as it would try: from each turn-off it can still make, rolling at `speed` from
 * `fromThreshold` metres beyond the threshold, the route that meets nobody if there is one, else
 * the usual route. Call `svc.planFor` first, so that the routes of others are known.
 */
export function waysIn(svc: AirsideServices, end: string, stand: string, standNode: number, fromThreshold: number, speed: number): WayIn[] {
  const net = svc.net;
  const options: WayIn[] = [];
  for (const exit of net.exits(end)) {
    const run = exit.along - fromThreshold;
    const needed = Math.max(0, speed * speed - exit.speed * exit.speed) / (2 * 2.2) + 80;
    if (run < needed) continue;
    const settings = { stand, arcCost: svc.arcCost };
    const clear = svc.opposed(exit.arc) ? null : net.route([exit.arc], standNode, { ...settings, closed: svc.opposed });
    const route = clear ?? net.route([exit.arc], standNode, settings);
    if (!route) continue;
    options.push({ exit, arcs: [exit.arc, ...route.arcs], cost: run / 32 + route.seconds + (exit.angle > 1.2 ? 12 : 0) + (clear ? 0 : 600), path: null });
    if (options.length >= 8) break;
  }
  options.sort((a, b) => a.cost - b.cost);
  return options.slice(0, WAYS_TRIED);
}

/** The path of a way in for an aircraft of a type, starting on the runway behind the turn-off so the body has somewhere to be. */
export function wayInPath(net: TaxiNet, info: RunwayEndInfo, way: WayIn, type: AircraftType): Path {
  if (way.path) return way.path;
  // Project the mapped junction onto the runway centreline, as on departure.
  // The main axle rounds this corner only once the lead point reaches it.
  const along = way.exit.along + info.end.displaced;
  const x = info.end.x + info.ux * along, y = info.end.y + info.uy * along;
  const lead = type.length + CONFIG.taxi.bodyMargin + 14;
  const runUp: Piece = { pts: [x - info.ux * lead, y - info.uy * lead, x, y], speed: way.exit.speed };
  const pieces = arcPieces(net, way.arcs);
  pieces[0].pts = [x, y, ...pieces[0].pts.slice(2)];
  way.path = buildPath(net, [runUp, ...pieces], shapeOf(type.length), lead);
  return way.path;
}

/** Seconds from the landing threshold until the nose is `distance` metres beyond it. */
export function landingRollSeconds(vApp: number, distance: number): number {
  const touch = CONFIG.approach.touchdownBeyondThreshold;
  if (distance <= touch) return distance / vApp;
  const v0 = touchdownSpeed(vApp);
  const coast = 28;
  const a = 1.9;
  const brakeDistance = (v0 * v0 - coast * coast) / (2 * a);
  const d = distance - touch;
  if (d <= brakeDistance) return touch / vApp + (v0 - Math.sqrt(Math.max(0, v0 * v0 - 2 * a * d))) / a;
  return touch / vApp + (v0 - coast) / a + (d - brakeDistance) / coast;
}

function approachSpeed(distance: number, vApp: number): number {
  const { slowFrom, slowTo, initialSpeed } = CONFIG.approach;
  if (distance >= slowFrom) return initialSpeed;
  if (distance <= slowTo) return vApp;
  return vApp + ((initialSpeed - vApp) * (distance - slowTo)) / (slowFrom - slowTo);
}

/** Seconds to fly the approach from `distance` out to the touchdown point. */
export function approachSeconds(distance: number, vApp: number): number {
  let t = 0;
  for (let d = distance; d > 0; d -= 250) t += Math.min(250, d) / approachSpeed(Math.max(0, d - 125), vApp);
  return t;
}

/** One runway as a strip of ground: its centreline from one end, and the end distances are measured from. */
interface Strip {
  runway: string;
  refEnd: string;
  x: number;
  y: number;
  ux: number;
  uy: number;
  length: number;
}

const strips = new WeakMap<TaxiNet, Strip[]>();

function stripsOf(net: TaxiNet): Strip[] {
  let list = strips.get(net);
  if (!list) {
    list = [];
    const seen = new Set<string>();
    for (const info of net.runwayEnds.values()) {
      if (seen.has(info.runway.id)) continue;
      seen.add(info.runway.id);
      list.push({ runway: info.runway.id, refEnd: info.end.name, x: info.end.x, y: info.end.y, ux: info.ux, uy: info.uy, length: info.runway.length });
    }
    strips.set(net, list);
  }
  return list;
}

/** A stretch of a path over which the fuselage is on a runway's strip. */
export interface Stretch {
  runway: string;
  refEnd: string;
  /** Distance along the runway from `refEnd` where the fuselage comes nearest its centreline. */
  along: number;
  nearest: number;
  /** Lead-point distances: the nose comes onto the strip after `enter`, the tail is off it by `leave`. -Infinity and Infinity when already on at the start, or still on at the end. */
  enter: number;
  leave: number;
}

/**
 * Where along a path, from `from` on, the fuselage is on a runway: within the strip either side of
 * its centreline and between its ends. This is the ground the tower gives out, whatever lines the
 * map draws on it: a taxiway mapped along the pavement is the runway as much as the runway is.
 */
export function runwayStretches(net: TaxiNet, path: Path, from: number): Stretch[] {
  const body = newFuselage();
  const open = new Map<string, Stretch>();
  const done: Stretch[] = [];
  const half = CONFIG.runway.strip;
  const list = stripsOf(net);
  for (let s = from; ; s = Math.min(path.total, s + STRIP_STEP)) {
    fuselageAt(path, s, body);
    for (const r of list) {
      const an = (body.nx - r.x) * r.ux + (body.ny - r.y) * r.uy;
      const cn = -(body.nx - r.x) * r.uy + (body.ny - r.y) * r.ux;
      const at = (body.tx - r.x) * r.ux + (body.ty - r.y) * r.uy;
      const ct = -(body.tx - r.x) * r.uy + (body.ty - r.y) * r.ux;
      const on = Math.min(cn, ct) < half && Math.max(cn, ct) > -half && Math.max(an, at) > -STRIP_END && Math.min(an, at) < r.length + STRIP_END;
      const current = open.get(r.runway);
      if (on) {
        const along = (body.x - r.x) * r.ux + (body.y - r.y) * r.uy;
        const nearest = Math.abs(-(body.x - r.x) * r.uy + (body.y - r.y) * r.ux);
        if (!current) open.set(r.runway, { runway: r.runway, refEnd: r.refEnd, along, nearest, enter: s <= from ? -Infinity : s - STRIP_STEP, leave: s });
        else {
          current.leave = s;
          if (nearest < current.nearest) {
            current.nearest = nearest;
            current.along = along;
          }
        }
      } else if (current) {
        // The last place still on was `leave`; the tail is off by the next.
        current.leave += STRIP_STEP;
        done.push(current);
        open.delete(r.runway);
      }
    }
    if (s >= path.total) break;
  }
  for (const current of open.values()) {
    current.leave = Infinity;
    done.push(current);
  }
  return done.sort((p, q) => p.enter - q.enter || p.leave - q.leave);
}

/** The path an aircraft of a length stands on when parked at a stand: its line, with the lead point at the stop. */
export function standPath(net: TaxiNet, stand: string, length: number): Path | null {
  const arcs = net.standLine(stand)?.arcsIn ?? [];
  if (!arcs.length) return null;
  return buildPath(net, arcPieces(net, arcs), shapeOf(length), Infinity);
}

export class Aircraft {
  readonly id: number;
  readonly visit: Visit;
  readonly type: AircraftType;
  readonly airline: Airline;
  phase: Phase = 'approach';

  /** Pose now and one step ago, for drawing between steps. Heading is radians from east. */
  x = 0;
  y = 0;
  alt = 0;
  heading = 0;
  pitch = 0;
  bank = 0;
  /** Rate of climb, m/s: below zero going down, zero on the ground. */
  climb = 0;
  px = 0;
  py = 0;
  palt = 0;
  pheading = 0;
  ppitch = 0;
  speed = 0;

  /** Signed rolling distances and unwrapped yaw from touchdown to line-up.
   * Accumulated on the simulation clock so parking and changing path do not
   * reset tread phase. The straight takeoff roll has its own exact integral. */
  mainRoll = 0;
  noseRoll = 0;
  groundYaw = 0;
  pmainRoll = 0;
  pnoseRoll = 0;
  pgroundYaw = 0;
  /** Signed curvature of the main-wheel track, radians per metre. */
  curvature = 0;
  pcurvature = 0;

  /** Airborne, the ground track follows the runway even when the nose points into a crosswind. */
  get track(): number {
    return this.info && (this.phase === 'approach' || this.phase === 'climb' || this.phase === 'goAround') ? this.info.heading : this.heading;
  }

  /** The approach profile gives horizontal speed directly. Climb profiles include the vertical component. */
  get groundSpeed(): number {
    return this.phase === 'climb' || this.phase === 'goAround' ? Math.sqrt(Math.max(0, this.speed * this.speed - this.climb * this.climb)) : this.speed;
  }

  /** Runway end in use; distance to go to touchdown on approach; distance along the runway on it. */
  runwayEnd = '';
  distance = 0;
  along = 0;
  thresholdTime = 0;
  /** True while the path is being followed tail first. */
  reversing = false;
  /** When the aircraft last found itself unable to move though it wanted to; -1 while moving. */
  waitingSince = -1;
  /**
   * For the instruments: why it is standing when it wants to move, the aircraft in its way (-1 if
   * none is known) and the tile of ground in question (-1 if none).
   */
  holdKind = '';
  holdBy = -1;
  holdRes = -1;
  /** For the instruments: why its last request to start a journey was refused. */
  refusal = '';
  /** The ground of the ways in to its stand it may take, given when its approach starts, until its way is fixed. */
  wayIn: ReadonlySet<number> | null = null;
  /** What last kept it at a stop, kept until it moves. */
  private limitKind = '';
  private limitBy = -1;

  /** True once a landing has its way off the runway and on to its stand. */
  get wayFixed(): boolean {
    return this.exit !== null;
  }

  /** The ground an arrival still has to pass over to its stand: its path once fixed, else the ways in it was given. */
  wayInGround(): { has(tile: number): boolean } | null {
    if (this.phase === 'landing' || this.phase === 'taxiIn' || (this.phase === 'approach' && this.exit)) return this.mover.path?.index ?? null;
    return this.phase === 'approach' ? this.wayIn : null;
  }

  readonly mover: Mover;
  /** The aircraft's length plus a margin, for sizing the room it needs. */
  readonly body: number;

  private info: RunwayEndInfo | null = null;
  private decided = false;
  private exit: RunwayExit | null = null;
  private exitAlong = 0;
  private vacateAt = 0;
  private nextReport = 0;
  private stops: Stop[] = [];
  private crossing: Stop | null = null;
  private nextAsk = 0;
  /** A gap in the landings has been asked for and is good until this time. */
  private gapUntil = 0;
  private timer = 0;
  private departureArcs: number[] = [];
  /** Taxiway arcs the pushback runs along, tail first. */
  private pushArcs: number[] = [];
  private taxiStops: Stop[] = [];
  /** No replacement route yet. Finish any push or cleared crossing, then hold. */
  private runwayHold = false;
  private rollFrom = 0;
  private clearOfRunway = false;
  /** While parked: the ways of pushing back from the stand, and the ways out already worked out. */
  private pushPlans: PushPlan[] | null = null;
  private readonly taxiPaths = new Map<string, { path: Path; stops: Stop[]; ok: boolean }>();
  /** Since when it has been ready to push back and asking; -1 when not. */
  private readySince = -1;
  /** The path it stands on when parked, built when a failed push has to put it back there. */
  private parkedPath: Path | null = null;
  /** Stands found unreachable on this arrival: a parked neighbour is in the way in. */
  private readonly avoid = new Set<string>();
  private readonly fuse: Fuselage = newFuselage();

  constructor(id: number, visit: Visit, type: AircraftType, airline: Airline) {
    this.id = id;
    this.visit = visit;
    this.type = type;
    this.airline = airline;
    this.mover = newMover(id);
    this.body = type.length + CONFIG.taxi.bodyMargin;
  }

  /** The arcs this aircraft has still to taxi along, each in the direction it will travel it. */
  routeAhead(out: number[]): void {
    const path = this.mover.path;
    if (this.phase === 'pushback' || this.phase === 'starting') {
      // The stretch it is pushed along is taken both ways: tail first now, nose first on the way out.
      for (const arc of this.pushArcs) out.push(arc, arc ^ 1);
      for (const arc of this.departureArcs) out.push(arc);
      return;
    }
    if (!path || (this.phase !== 'taxiIn' && this.phase !== 'taxiOut' && this.phase !== 'landing' && this.phase !== 'approach')) return;
    const behind = this.mover.s - this.body;
    for (let i = 0; i < path.arcs.length; i += 1) {
      const ends = i + 1 < path.arcs.length ? path.arcStart[i + 1] : path.total;
      if (ends > behind) out.push(path.arcs[i]);
    }
  }

  /** Pure read-only 3D polyline of this aircraft's planned remaining trajectory (glide, taxiways, pushback, rollout, climb). */
  plannedPath(net: TaxiNet): { x: number; y: number; h: number }[] {
    if (this.phase === 'gone') return [];
    const pts: { x: number; y: number; h: number }[] = [{ x: this.x, y: this.y, h: this.alt }];
    const pushPt = (x: number, y: number, h: number): void => {
      const prev = pts[pts.length - 1];
      if (!prev || Math.hypot(x - prev.x, y - prev.y, h - prev.h) > 1.5) pts.push({ x, y, h });
    };
    const sampleTaxiPath = (path: Path, fromS: number, toS = path.total): void => {
      const body = newFuselage();
      const start = Math.max(0, Math.min(path.total, fromS));
      const span = Math.min(path.total, toS) - start;
      if (span <= 0) return;
      const steps = Math.max(2, Math.ceil(span / 16));
      for (let i = 1; i <= steps; i += 1) {
        fuselageAt(path, start + (span * i) / steps, body);
        pushPt(body.x, body.y, 0.35);
      }
    };
    const sampleArcs = (arcs: readonly number[]): void => {
      for (const arcId of arcs) {
        const arcPts = net.arcPoints(arcId);
        if (!arcPts) continue;
        for (let i = 0; i < arcPts.length; i += 2) pushPt(arcPts[i], arcPts[i + 1], 0.35);
      }
    };

    // A held aircraft has no clearance to continue along the old route. Show only the
    // remaining push or crossing and room to come to a stop.
    if (this.runwayHold && this.mover.path) {
      const { path, s, v } = this.mover;
      if (this.phase === 'pushback') sampleTaxiPath(path, s, this.stops[0].s);
      if (this.phase === 'taxiOut') {
        const halt = (this.crossing?.clearAt ?? s) + (v * v) / (2 * CONFIG.taxi.decel);
        sampleTaxiPath(path, s, Math.min(this.stops[0].s, halt));
      }
      return pts;
    }

    if (this.phase === 'approach' && this.info) {
      const touch = this.info.end.displaced + CONFIG.approach.touchdownBeyondThreshold;
      const dist = Math.max(0, this.distance);
      const steps = Math.max(6, Math.min(24, Math.ceil(dist / 220)));
      for (let i = 1; i <= steps; i += 1) {
        const rem = dist * (1 - i / steps);
        const along = touch - rem;
        const h = rem > 1 ? approachHeight(rem) : 0.35;
        pushPt(this.info.end.x + this.info.ux * along, this.info.end.y + this.info.uy * along, h);
      }
      if (this.mover.path) {
        const turnDist = Math.max(touch, this.exitAlong);
        pushPt(this.info.end.x + this.info.ux * turnDist, this.info.end.y + this.info.uy * turnDist, 0.35);
        sampleTaxiPath(this.mover.path, this.mover.path.origin);
      }
      return pts;
    }

    if ((this.phase === 'landing' || this.phase === 'taxiIn') && this.mover.path) {
      if (this.phase === 'landing' && this.info && this.exitAlong > this.along + 15) {
        pushPt(this.info.end.x + this.info.ux * this.exitAlong, this.info.end.y + this.info.uy * this.exitAlong, 0.35);
      }
      sampleTaxiPath(this.mover.path, this.phase === 'landing' ? this.mover.path.origin : this.mover.s);
      return pts;
    }

    if (this.phase === 'pushback' || this.phase === 'starting') {
      if (this.mover.path) sampleTaxiPath(this.mover.path, this.mover.s);
      sampleArcs(this.departureArcs);
      return pts;
    }

    if ((this.phase === 'taxiOut' || this.phase === 'lineUp') && this.mover.path) {
      sampleTaxiPath(this.mover.path, this.mover.s);
      if (this.phase === 'lineUp') {
        const depInfo = this.info ?? (this.visit.departureRunway ? net.runwayEnds.get(this.visit.departureRunway) ?? null : null);
        if (depInfo) {
          const lift = Math.min(depInfo.runway.length, 2100);
          pushPt(depInfo.end.x + depInfo.ux * lift, depInfo.end.y + depInfo.uy * lift, 0.35);
        }
      }
      return pts;
    }

    if (this.phase === 'takeoff' || this.phase === 'climb' || this.phase === 'goAround') {
      const c = Math.cos(this.track), s = Math.sin(this.track);
      const rwyLen = this.info?.runway.length ?? 2200;
      if (this.phase === 'takeoff' && this.info) {
        const lift = Math.min(rwyLen, Math.max(this.along + 400, 1800));
        pushPt(this.info.end.x + this.info.ux * lift, this.info.end.y + this.info.uy * lift, 0.35);
        pushPt(this.info.end.x + this.info.ux * (lift + 2200), this.info.end.y + this.info.uy * (lift + 2200), 320);
      } else {
        pushPt(this.x + c * 2200, this.y + s * 2200, this.alt + 260);
      }
      return pts;
    }

    // Parked aircraft: if departing and a departure runway is already known, indicate the stand cleanly.
    return pts;
  }

  private noteLimit(kind: string, by: number): void {
    this.limitKind = kind;
    this.limitBy = by;
  }

  /** Position on a runway for the tower, or null when not on one. */
  runwayPosition(): { along: number; speed: number } | null {
    if (this.phase === 'landing' || this.phase === 'takeoff' || this.phase === 'lineUp') return { along: this.along, speed: this.speed };
    if (this.phase === 'climb' && !this.clearOfRunway) return { along: this.along, speed: this.speed };
    return null;
  }

  // ---- starting points ------------------------------------------------------------------

  /** Begin on final approach to `end`, due over the threshold at `threshold`. */
  startApproach(svc: AirsideServices, end: string, threshold: number): void {
    this.phase = 'approach';
    this.runwayEnd = end;
    this.info = svc.net.runwayEnds.get(end)!;
    this.thresholdTime = threshold;
    const vApp = this.type.vApp;
    // Start as far out as puts the aircraft over the threshold on time.
    const beyond = CONFIG.approach.touchdownBeyondThreshold;
    const toGo = threshold - svc.now + beyond / vApp;
    let distance: number = CONFIG.approach.startDistance;
    while (distance > 3000 && approachSeconds(distance, vApp) > toGo) distance -= 250;
    this.distance = distance;
    this.speed = approachSpeed(distance, vApp);
    this.decided = false;
    this.visit.state = 'approach';
    this.visit.arrivalRunway = end;
    this.visit.aircraft = this.id;
    svc.tower.addInbound(this.id, end, threshold, this.type.wake);
    this.flyApproach(svc, 0);
    this.snapPose();
  }

  /** Begin parked at the visit's stand, as if it had arrived earlier. */
  startParked(svc: AirsideServices): boolean {
    const path = standPath(svc.net, this.visit.stand, this.type.length);
    if (!path || !svc.traffic.open(this.mover, path)) return false;
    svc.traffic.place(this.mover, path, svc.now);
    this.phase = 'parked';
    this.reversing = false;
    this.visit.state = 'atStand';
    this.visit.aircraft = this.id;
    if (this.visit.onBlockAt === NOT_YET) this.visit.onBlockAt = this.visit.sta;
    this.speed = 0;
    this.poseOnPath();
    this.snapPose();
    return true;
  }

  // ---- stepping -------------------------------------------------------------------------

  step(svc: AirsideServices, dt: number): void {
    this.px = this.x;
    this.py = this.y;
    this.palt = this.alt;
    this.pheading = this.heading;
    this.ppitch = this.pitch;
    const rolling = this.phase === 'landing' || this.phase === 'taxiIn' || this.phase === 'pushback' || this.phase === 'taxiOut';
    this.pmainRoll = this.mainRoll;
    this.pnoseRoll = this.noseRoll;
    this.pgroundYaw = this.groundYaw;
    this.pcurvature = this.curvature;
    switch (this.phase) {
      case 'approach':
        this.flyApproach(svc, dt);
        break;
      case 'goAround':
        this.flyGoAround(svc, dt);
        break;
      case 'landing':
        this.rollOut(svc, dt);
        break;
      case 'taxiIn':
      case 'taxiOut':
      case 'pushback':
        this.taxi(svc, dt);
        break;
      case 'starting':
        this.timer -= dt;
        if (this.timer <= 0) this.beginTaxiOut(svc);
        break;
      case 'lineUp':
        this.holdOnRunway(svc);
        break;
      case 'takeoff':
      case 'climb':
        this.flyDeparture(svc, dt);
        break;
      default:
        break;
    }
    if (rolling) this.rollWheels();
  }

  private rollWheels(): void {
    const dx = this.x - this.px, dy = this.y - this.py;
    if (dx === 0 && dy === 0) return;
    const turn = angleDiff(this.heading, this.pheading);
    const distance = rollingDistance(dx, dy, this.pheading, turn);
    const base = wheelbase(gears[this.type.id]);
    const cross = base * turn;
    this.mainRoll += distance;
    this.noseRoll += Math.sign(distance) * Math.sqrt(distance * distance + cross * cross);
    this.groundYaw += turn;
  }

  private snapPose(): void {
    this.px = this.x;
    this.py = this.y;
    this.palt = this.alt;
    this.pheading = this.heading;
    this.ppitch = this.pitch;
  }

  // ---- approach and landing -------------------------------------------------------------

  private flyApproach(svc: AirsideServices, dt: number): void {
    const info = this.info!;
    const vApp = this.type.vApp;
    // The speed that comes off in the flare comes off through it, not at the moment the wheels touch.
    const target = approachSpeed(this.distance, vApp) - CONFIG.approach.flareBleed * flareProgress(this.distance);
    this.speed += Math.max(-1.2 * dt, Math.min(1.2 * dt, target - this.speed));
    this.distance -= this.speed * dt;
    const beyond = CONFIG.approach.touchdownBeyondThreshold;
    const touchdownAlong = info.end.displaced + beyond;
    const along = touchdownAlong - this.distance;
    this.x = info.end.x + info.ux * along;
    this.y = info.end.y + info.uy * along;
    this.heading = info.heading + crabAngle(info.heading, this.speed, svc.wind, 1 - flareProgress(this.distance));
    // Down the glide path to the aiming point, then the flare: the path flattens, the nose comes up
    // with it, and the wheels meet the runway beyond the point aimed at.
    this.alt = approachHeight(this.distance);
    this.pitch = approachPitch(this.distance);
    this.climb = -this.speed * approachSlope(this.distance);
    this.bank = 0;

    if (svc.now >= this.nextReport) {
      this.nextReport = svc.now + 4;
      const toThreshold = this.distance - beyond;
      this.thresholdTime = toThreshold > 0 ? svc.now + approachSeconds(toThreshold, vApp) : svc.now + toThreshold / vApp;
      const crossings = svc.tower
        .crossingsAlong(this.runwayEnd)
        .filter((c) => c.along - info.end.displaced < 2600)
        .map((c) => ({ across: c.across, seconds: landingRollSeconds(vApp, c.along - info.end.displaced + 70) }));
      svc.tower.updateInbound(this.id, this.runwayEnd, this.thresholdTime, crossings);
      this.visit.eta = Math.max(this.visit.eta, this.thresholdTime + 6 * 60);
    }
    if (!this.decided && this.alt <= CONFIG.approach.decisionHeight) {
      this.decided = true;
      let reason = '';
      if (!svc.tower.mayLand(this.id, this.runwayEnd)) {
        const state = svc.tower.closed.has(info.runway.id) ? 'closed' : 'not clear';
        reason = `runway ${this.runwayEnd} ${state}`;
      }
      // The way off the runway and on to a stand is fixed before the wheels touch: a landing that
      // could find none would be left standing on the runway with nowhere to go.
      if (!reason && !this.chooseExit(svc, CONFIG.approach.touchdownBeyondThreshold, touchdownSpeed(vApp), Math.max(0, this.thresholdTime - svc.now))) {
        reason = `no way off the runway (${this.refusal})`;
        const key = `no way off: ${this.refusal.replace(/#\d+/, '#')}`;
        svc.tower.goAroundReasons[key] = (svc.tower.goAroundReasons[key] ?? 0) + 1;
      }
      if (reason) {
        this.phase = 'goAround';
        this.visit.goArounds += 1;
        svc.tower.wentAround(this.id, this.runwayEnd);
        svc.event('go-around', `${this.visit.rotation.arrFlight} going around, ${reason}`, this.id);
        return;
      }
    }
    if (this.distance <= 0) {
      this.phase = 'landing';
      this.alt = 0;
      this.climb = 0;
      this.along = touchdownAlong - this.distance;
      this.speed = Math.min(this.speed, touchdownSpeed(vApp));
      this.visit.state = 'landed';
      this.visit.landedAt = svc.now;
      this.nextAsk = 0;
      svc.tower.touchedDown(this.id, this.runwayEnd);
      svc.event('landed', `${this.visit.rotation.arrFlight} landed ${this.runwayEnd}`, this.id);
    }
  }

  private flyGoAround(svc: AirsideServices, dt: number): void {
    const info = this.info!;
    const go = CONFIG.goAround;
    this.speed = towards(this.speed, go.speed, go.accel * dt);
    // The descent is stopped and turned into a climb no faster than a firm pull-up does it, so a
    // little more height goes first; the nose follows the path flown.
    this.climb = towards(this.climb, go.climbRate, CONFIG.flight.verticalAccel * dt);
    this.alt += this.climb * dt;
    this.pitch = towards(this.pitch, Math.asin(this.climb / this.speed) + go.attitude, CONFIG.flight.pitchRate * dt);
    this.heading = info.heading + crabAngle(info.heading, this.groundSpeed, svc.wind);
    this.distance -= this.groundSpeed * dt;
    const along = info.end.displaced + CONFIG.approach.touchdownBeyondThreshold - this.distance;
    this.x = info.end.x + info.ux * along;
    this.y = info.end.y + info.uy * along;
    if (along > info.runway.length + 6500) {
      this.phase = 'gone';
      // Back into the arrival flow for another try.
      this.visit.state = 'scheduled';
      this.visit.aircraft = -1;
      this.visit.eta = svc.now + svc.rng.range(11, 15) * 60;
      this.visit.delayNote = 'Go-around';
    }
  }

  /**
   * Pick where to leave the runway, fix the route to the stand, and take the ground to get off the
   * runway. Done before the wheels touch, so that no landing is ever left on a runway with nowhere
   * to go. `fromThreshold` and `speed` are where and how fast the aircraft will be when it starts
   * to roll towards a turn-off, `inSeconds` from now. False when no way off can be had.
   */
  private chooseExit(svc: AirsideServices, fromThreshold: number, speed: number, inSeconds: number): boolean {
    // A stand whose every way in runs over ground a parked aircraft rests on is passed over for
    // another; the stands nearby are often shut in by the same aircraft, so several are tried.
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const result = this.chooseExitTo(svc, fromThreshold, speed, inSeconds);
      if (result !== 'shut in') return result === 'ok';
    }
    return false;
  }

  private chooseExitTo(svc: AirsideServices, fromThreshold: number, speed: number, inSeconds: number): 'ok' | 'no' | 'shut in' {
    const info = this.info!;
    const net = svc.net;
    const traffic = svc.traffic;
    const standNode = this.resolveStand(svc);
    if (standNode === null) return 'no';
    svc.planFor(this.id);
    let parkedInTheWay = 0;
    const tried = waysIn(svc, this.runwayEnd, this.visit.stand, standNode, fromThreshold, speed);
    this.refusal = tried.length ? '' : 'no way to the stand';
    for (const option of tried) {
      const path = wayInPath(net, info, option, this.type);
      if (!steerable(path, this.type)) {
        this.refusal = 'way in too tight to steer';
        continue;
      }
      const turnSpeed = Math.min(option.exit.speed, speedFor(path, path.origin, path.total, CONFIG.taxi.decel));
      const run = option.exit.along - fromThreshold - path.track.lag - (path.shape.axle ?? 0);
      if (run < (speed * speed - turnSpeed * turnSpeed) / (2 * CONFIG.runway.brakingHard)) {
        this.refusal = 'too fast to make the turn-off';
        continue;
      }
      const parked = traffic.restingOn(this.mover, path);
      if (parked !== -1) {
        this.refusal = `way in runs over ground #${parked} rests on`;
        parkedInTheWay += 1;
        continue;
      }
      if (!traffic.open(this.mover, path)) {
        this.refusal = 'turn-off is held';
        continue;
      }
      const found = this.findStops(net, path, path.origin, 'stand', info.runway.id);
      if (!found.ok || found.vacateAt <= 0) {
        this.refusal = 'no room to stop short of a runway after the turn-off';
        continue;
      }
      // The way has to be free at least far enough to get the tail off the runway, and it cannot wait.
      if (!traffic.begin(this.mover, path, null, true, svc.now) || !traffic.reserve(this.mover, found.vacateAt + 2, svc.now, true)) {
        this.refusal = `turn-off not clear of #${this.mover.blockedBy}`;
        traffic.remove(this.mover);
        continue;
      }
      this.refusal = '';
      this.mover.startAt = svc.now + inSeconds + run / Math.max(20, (speed + turnSpeed) / 2);
      this.exit = { ...option.exit, speed: turnSpeed };
      this.exitAlong = run + fromThreshold + info.end.displaced;
      this.vacateAt = found.vacateAt;
      this.stops = found.stops;
      return 'ok';
    }
    this.exit = null;
    // Every way in runs over ground a parked aircraft rests on: this stand cannot be reached now.
    if (tried.length && parkedInTheWay === tried.length) {
      this.avoid.add(this.visit.stand);
      return 'shut in';
    }
    return 'no';
  }

  /** The node of the stand to taxi to, changing stand if the planned one is taken or cannot be reached. */
  private resolveStand(svc: AirsideServices): number | null {
    if (this.avoid.has(this.visit.stand) || !svc.standFree(this.visit.stand, this.visit.id)) {
      const other = svc.otherStand(this.visit, this.avoid);
      if (other && other !== this.visit.stand) {
        svc.event('gate-change', `${this.visit.rotation.arrFlight} gate changed ${this.visit.stand} to ${other}`, this.id);
        this.visit.stand = other;
      } else if (!other) {
        // Nothing else is free: the stands found blocked are worth another look.
        this.refusal = 'no stand free';
        this.avoid.clear();
        return null;
      }
    }
    return svc.net.standNode.get(this.visit.stand) ?? null;
  }

  private rollOut(svc: AirsideServices, dt: number): void {
    const info = this.info!;
    if (!this.exit && svc.now >= this.nextAsk) {
      // Only for an aircraft that touched down without a way off, which the decision height rules out.
      this.nextAsk = svc.now + 1.5;
      this.chooseExit(svc, this.along - info.end.displaced, this.speed, 0);
    }
    const exitSpeed = this.exit ? this.exit.speed : 0;
    const remaining = this.exit ? this.exitAlong - this.along : info.runway.length - 60 - this.along;
    // Carry a full tick at the entry speed before transferring onto the
    // curve so an exit between samples never inherits excess speed.
    const braking = Math.max(0, remaining - exitSpeed * dt);
    const allowed = Math.sqrt(exitSpeed * exitSpeed + 2 * CONFIG.runway.brakingEasy * braking);
    const coast = Math.max(exitSpeed, 28);
    let accel = 0;
    if (this.speed > allowed) accel = -Math.min(CONFIG.runway.brakingHard, (this.speed * this.speed - exitSpeed * exitSpeed) / (2 * Math.max(1, braking)) + 0.3);
    else if (this.speed > coast) accel = -1.9;
    else if (this.speed < Math.min(coast, allowed) - 0.5 && remaining > 5) accel = 0.6;
    this.speed = Math.max(Math.min(exitSpeed, this.speed), this.speed + accel * dt);
    this.along += this.speed * dt;
    this.x = info.end.x + info.ux * this.along;
    this.y = info.end.y + info.uy * this.along;
    this.heading = info.heading;
    // The nose is lowered onto the runway, not dropped.
    this.pitch = Math.max(0, this.pitch - CONFIG.flight.derotation * dt);
    if (this.exit && this.along >= this.exitAlong) {
      // The runway locates the centre, the path a point ahead of the nose.
      // Start at the same pose and carry only the fraction of this tick
      // already travelled past it into the curved part of the exit.
      this.phase = 'taxiIn';
      this.mover.s = this.mover.path!.origin + (this.along - this.exitAlong);
      this.poseOnPath();
      this.mover.v = this.speed;
      this.mover.startAt = svc.now;
      this.reversing = false;
      this.nextAsk = svc.now;
    }
  }

  // ---- taxiing --------------------------------------------------------------------------

  /**
   * Where the path makes the aircraft stop for the tower: with its nose short of each runway strip
   * it comes onto, and at its end. `from` is where the aircraft is put on the path. A stretch it is
   * on from the start can only be the roll-out of a landing on `own`; it ends at `vacateAt`, with
   * the tail off the strip. `ok` is false when the path cannot be followed under the tower's rules:
   * it starts on another runway, ends on one it was not cleared to stay on, or has no room to stop
   * short of a runway it must stop for.
   */
  private findStops(net: TaxiNet, path: Path, from: number, purpose: 'stand' | 'depart', own: string | null): { stops: Stop[]; vacateAt: number; ok: boolean } {
    const stops: Stop[] = [];
    let vacateAt = 0;
    let ok = true;
    let earliest = from;
    for (const stretch of runwayStretches(net, path, from)) {
      if (stretch.enter === -Infinity) {
        if (stretch.runway !== own || stretch.leave === Infinity) ok = false;
        vacateAt = Math.max(vacateAt, stretch.leave);
        earliest = Math.max(earliest, stretch.leave);
        continue;
      }
      const holdAt = stretch.enter - 1;
      const crossing: Crossing = { runway: stretch.runway, refEnd: stretch.refEnd, along: stretch.along };
      if (stretch.leave === Infinity) {
        // Only a departure ends on a runway, the one it lines up on.
        if (purpose !== 'depart' || holdAt < earliest + 2) ok = false;
        stops.push({ s: Math.max(holdAt, earliest + 2), kind: 'lineUp' });
        break;
      }
      const last = stops[stops.length - 1];
      if (last && last.kind === 'cross' && holdAt < last.clearAt! + 2) {
        // No room to stop between two runways: cross both in one go.
        last.crossings!.push(crossing);
        last.clearAt = Math.max(last.clearAt!, stretch.leave);
      } else {
        if (holdAt < earliest + 2) ok = false;
        stops.push({ s: Math.max(holdAt, earliest + 2), kind: 'cross', crossings: [crossing], clearAt: stretch.leave });
      }
      earliest = Math.max(earliest, stretch.leave);
    }
    stops.push({ s: path.total, kind: purpose === 'stand' ? 'stand' : 'runway' });
    return { stops, vacateAt, ok };
  }

  private taxi(svc: AirsideServices, dt: number): void {
    const mover = this.mover;
    const path = mover.path!;
    const stop = this.stops[0];
    const stopAt = stop ? stop.s : path.total;
    // Take the ground ahead as far as it takes to stop, and a little more.
    const reach = mover.s + (mover.v * mover.v) / (2 * CONFIG.taxi.decel) + LOOK_AHEAD;
    const limit = svc.traffic.limit(mover, Math.min(stopAt, reach), svc.now);
    const hold = this.runwayHold && this.phase === 'taxiOut' && !this.crossing;
    const cap = hold ? Math.max(0, mover.v - CONFIG.taxi.decel * dt) : this.phase === 'pushback' ? CONFIG.taxi.pushbackSpeed : Infinity;
    const target = Math.min(cap, speedFor(path, mover.s, limit, CONFIG.taxi.decel));
    mover.v += Math.max(-2.2 * dt, Math.min(CONFIG.taxi.accel * dt, target - mover.v));
    // Finish the last centimetre of a stop before changing paths. A hold
    // for traffic may instead leave the lead point just short of the limit.
    if (mover.v < 0.05 && target < 0.05 && limit < stopAt) mover.v = 0;
    mover.s = Math.min(limit, mover.s + mover.v * dt);
    if (mover.s >= limit - 0.02) mover.v = Math.min(mover.v, target);
    this.speed = mover.v;
    svc.traffic.release(mover);
    this.poseOnPath();

    if (this.vacateAt > 0 && mover.s >= this.vacateAt) {
      this.vacateAt = 0;
      svc.tower.vacated(this.id, this.runwayEnd);
    }
    if (this.crossing && mover.s >= this.crossing.clearAt!) {
      for (const c of this.crossing.crossings!) svc.tower.crossed(this.id, c.runway);
      this.crossing = null;
    }
    if (mover.v < 0.2 && mover.s < path.total - 0.5) {
      if (this.waitingSince < 0) this.waitingSince = svc.now;
      const ground = mover.s < stopAt - 0.6 ? svc.traffic.waitingOn(mover) : null;
      if (hold) {
        this.holdKind = `runway ${this.runwayEnd} closed`;
        this.holdBy = -1;
        this.holdRes = -1;
      } else if (svc.now < mover.startAt) {
        this.holdKind = 'planned start';
        this.holdBy = -1;
        this.holdRes = -1;
      } else if (ground) {
        this.holdKind = svc.traffic.holderOf(ground.res) === ground.by ? 'ground held' : 'right of way';
        this.holdBy = ground.by;
        this.holdRes = ground.res;
      } else {
        this.holdKind = this.limitKind || 'stop';
        this.holdBy = this.limitBy;
        this.holdRes = -1;
      }
    } else {
      this.waitingSince = -1;
      this.holdKind = '';
      this.holdBy = -1;
      this.holdRes = -1;
      if (mover.v > 0.5) this.limitKind = '';
    }
    // Standing time is kept as a whole number of stretches: each is added when it ends.
    if (this.waitingSince < 0 && mover.waitingSince >= 0) mover.stood += svc.now - mover.waitingSince;
    mover.waitingSince = this.waitingSince;
    if (!hold && stop && mover.v === 0 && mover.s >= stop.s - 0.6) this.atStop(svc, stop);
  }

  private atStop(svc: AirsideServices, stop: Stop): void {
    const mover = this.mover;
    switch (stop.kind) {
      case 'stand':
        this.stops = [];
        this.phase = 'parked';
        svc.traffic.finish(mover);
        // Parked, it rests on its stand's ground and no more, which is what its neighbours are planned around.
        this.parkedPath = standPath(svc.net, this.visit.stand, this.type.length);
        if (this.parkedPath) svc.traffic.trim(mover, this.parkedPath);
        this.waitingSince = -1;
        mover.waitingSince = -1;
        this.avoid.clear();
        this.visit.state = 'atStand';
        this.visit.onBlockAt = svc.now;
        this.visit.eta = svc.now;
        svc.event('on-block', `${this.visit.rotation.arrFlight} on stand ${this.visit.stand}`, this.id);
        return;
      case 'pushed':
        this.stops = [];
        this.phase = 'starting';
        this.waitingSince = -1;
        mover.waitingSince = -1;
        this.timer = svc.rng.range(CONFIG.taxi.engineStart[0], CONFIG.taxi.engineStart[1]);
        mover.pauseUntil = svc.now + this.timer;
        return;
      case 'runway': {
        const info = this.info!;
        this.stops = [];
        this.phase = 'lineUp';
        this.waitingSince = -1;
        mover.waitingSince = -1;
        this.along = (this.x - info.end.x) * info.ux + (this.y - info.end.y) * info.uy;
        this.rollFrom = this.along;
        this.speed = 0;
        this.heading = info.heading;
        this.clearOfRunway = false;
        svc.tower.linedUp(this.id, this.runwayEnd);
        return;
      }
      default:
        break;
    }
    if (svc.now < this.nextAsk) return;
    this.nextAsk = svc.now + 3;
    if (stop.kind === 'cross') {
      const granted: Crossing[] = [];
      for (const c of stop.crossings!) {
        if (!svc.tower.mayCross(this.id, c.runway, c.refEnd, c.along, svc.now)) {
          this.noteLimit(`cross: ${svc.tower.denial}`, svc.tower.deniedBy);
          break;
        }
        granted.push(c);
      }
      let room = false;
      if (granted.length === stop.crossings!.length) {
        // Never onto a runway without the ground to get off it on the far side.
        room = svc.traffic.reserve(mover, stop.clearAt! + 2, svc.now, false);
        if (!room) this.noteLimit('cross: no room beyond the runway', mover.blockedBy);
        // With the tower's leave in hand it wants its ground now: nobody new is let past it.
        mover.firm = !room;
      }
      if (!room) {
        // Not every runway is free, or there is no room on the far side: give them back and wait.
        for (const c of granted) svc.tower.crossed(this.id, c.runway);
        return;
      }
      this.crossing = stop;
      this.stops.shift();
      this.nextAsk = svc.now;
      return;
    }
    if (stop.kind === 'lineUp') {
      // The same time on the runway the take-off clearance will ask for, after the time it takes to
      // roll onto the runway and stop there: cleared any later, it would stand lined up in the way
      // of the next landing.
      const rollSeconds = (this.type.vRot + CONFIG.climb.liftOffOverRotation) / CONFIG.runway.takeoffAccel[this.type.body] + 6;
      const lineUpSeconds = (mover.path!.total - mover.s) / 4 + 12;
      if (!svc.tower.mayLineUp(this.id, this.runwayEnd, svc.now, lineUpSeconds, rollSeconds)) {
        this.noteLimit(`line up: ${svc.tower.denial}`, svc.tower.deniedBy);
        // The gap asked for on the way out has gone by: ask for another.
        const landing = svc.tower.arrivalEndOn(this.runwayEnd);
        if (landing && svc.now > this.gapUntil) this.gapUntil = svc.openGap(landing, svc.now + 120) + 150;
        return;
      }
      if (!svc.traffic.reserve(mover, mover.path!.total, svc.now, false)) {
        this.noteLimit('line up: no room on the runway', mover.blockedBy);
        svc.tower.cancelLineUp(this.id, this.runwayEnd, svc.now);
        return;
      }
      this.stops.shift();
      this.nextAsk = svc.now;
    }
  }

  // ---- parked, pushback, taxi out -------------------------------------------------------

  /** After a long wait protect just the shortest usable push. No ground is
   * taken here. Crews already moving keep their clearances and a parked
   * neighbour blocking this path must be free to leave first. */
  private waitingPush(svc: AirsideServices, later: Aircraft): PushPlan | undefined {
    if (!this.pushPlans || this.readySince < 0 || this.readySince >= later.readySince ||
      svc.now - this.readySince < CONFIG.taxi.pushPriority) return;
    for (const end of svc.tower.departureEnds(this.type.body, svc.departuresFor)) {
      if (svc.departuresFor(end) >= CONFIG.taxi.queueLimit) return;
      let shortest: PushPlan | undefined;
      for (const plan of this.pushPlans) {
        if (shortest && shortest.pushEnd <= plan.pushEnd) continue;
        if (!svc.leadsTo(plan.push.forward, end)) continue;
        if (svc.traffic.restingOn(this.mover, plan.path, plan.pushEnd) === -1) shortest = plan;
      }
      if (shortest) return shortest;
    }
  }

  /** Called while parked, once the flight is ready to go: push back if the way is clear. */
  tryPushback(svc: AirsideServices, ready: readonly Aircraft[]): boolean {
    if (this.phase !== 'parked' || svc.now < this.nextAsk) return false;
    this.nextAsk = svc.now + 12;
    const standNode = svc.net.standNode.get(this.visit.stand);
    if (standNode === undefined) return false;
    if (this.readySince < 0) this.readySince = svc.now;
    const ends = svc.tower.departureEnds(this.type.body, (e) => svc.departuresFor(e));
    if (!ends.length) {
      this.refusal = 'no suitable runway open';
      return false;
    }
    // The ways of pushing back from this stand, each with the path it follows: worked out once.
    this.pushPlans ??= pushPlansFor(svc.net, standNode, this.type);
    // The runway with the shortest queue first. Another of the same kind only when there is no way
    // to that one at all from here: a way that is only blocked for now is waited for.
    const waiting: WaitingPush[] = [];
    for (const other of ready) {
      const plan = other.waitingPush(svc, this);
      if (plan) waiting.push({ id: other.id, plan });
    }
    const planned = { done: false };
    for (const end of ends) {
      if (svc.departuresFor(end) >= CONFIG.taxi.queueLimit) {
        this.refusal = 'runway queue full';
        return false;
      }
      const result = this.pushTo(svc, end, planned, waiting);
      if (result !== 'no way') return result === 'pushed';
    }
    return false;
  }

  /** Push back for runway `end` if the way is clear: 'no way' when no way of pushing back leads there. */
  private pushTo(svc: AirsideServices, end: string, planned: { done: boolean }, waiting: WaitingPush[]): 'pushed' | 'held' | 'no way' {
    const net = svc.net;
    const traffic = svc.traffic;
    const info = net.runwayEnds.get(end);
    const lineUps = new Set(net.lineUpNodes(end).map((n) => n.node));
    if (!info || !lineUps.size || !this.pushPlans) return 'no way';
    const goal = (node: number, arc: number): boolean => lineUps.has(node) && net.arcBlock(arc).kind === 'twy';
    const origin = this.type.length + 2 * FRONT;
    this.refusal = this.pushPlans.length ? '' : 'no way to push back';
    const options: { plan: PushPlan; route: number[]; cost: number }[] = [];
    // Whether any way of pushing back leads to the runway, free or not.
    let leads = false;
    for (const plan of this.pushPlans) {
      // A push that is blocked for now, and leads to this runway once it is clear, is waited for;
      // one that leads elsewhere is no way to this runway, blocked or not.
      const parked = traffic.restingOn(this.mover, plan.path, plan.pushEnd);
      if (parked !== -1) {
        this.refusal = `push runs over ground #${parked} rests on`;
        if (svc.leadsTo(plan.push.forward, end)) leads = true;
        continue;
      }
      const held = traffic.heldAhead(this.mover, plan.path, plan.pushEnd);
      if (held !== -1) {
        this.refusal = `push not clear of #${held}`;
        if (svc.leadsTo(plan.push.forward, end)) leads = true;
        continue;
      }
      const prior = waiting.length && waiting.find(w => sharedLane(w.plan, plan));
      if (prior) {
        this.refusal = `tug lane requested earlier by #${prior.id}`;
        if (svc.leadsTo(plan.push.forward, end)) leads = true;
        continue;
      }
      if (!planned.done) {
        svc.planFor(this.id);
        planned.done = true;
      }
      // A way out that meets nobody if there is one; else the usual way, waiting where it must.
      const settings = { arcCost: svc.arcCost, stand: this.visit.stand };
      const clear = net.route([plan.push.forward], goal, { ...settings, closed: svc.opposed });
      const route = clear ?? net.route([plan.push.forward], goal, settings);
      if (!route || !route.arcs.length) {
        if (!this.refusal) this.refusal = 'no way out';
        continue;
      }
      leads = true;
      // A long push costs its own time and keeps the taxilane shut while it lasts.
      options.push({ plan, route: route.arcs, cost: route.seconds + (2 * (plan.push.joinAt + this.body)) / CONFIG.taxi.pushbackSpeed + (clear ? 0 : 300) });
    }
    options.sort((a, b) => a.cost - b.cost);
    for (const option of options.slice(0, 3)) {
      const { push, path: pushPath, pushEnd, speed } = option.plan;
      // The way out: from the tail forward through the nose to the taxiway junction, then the
      // route to the runway and a short way down its centreline.
      const run = this.body + LINE_UP_RUN;
      const key = `${this.pushPlans.indexOf(option.plan)}:${end}:${option.route.join(',')}`;
      let way = this.taxiPaths.get(key);
      if (!way) {
        const covered = coveredPieces(net, pushPath, pushEnd, push.joinAt, 12);
        const built = this.departurePath(net, info, [...covered, ...(push.link ?? [])], option.route, origin);
        const found = this.findStops(net, built, origin, 'depart', null);
        way = { path: built, stops: found.stops, ok: found.ok && steerable(built, this.type) };
        if (this.taxiPaths.size > 12) this.taxiPaths.clear();
        this.taxiPaths.set(key, way);
      }
      if (!way.ok) {
        this.refusal = 'way out has no room to steer or stop short of a runway';
        continue;
      }
      const taxiPath = way.path;
      const parkedOut = traffic.restingOn(this.mover, taxiPath);
      if (parkedOut !== -1) {
        this.refusal = `way out runs over ground #${parkedOut} rests on`;
        continue;
      }
      const begun = traffic.begin(this.mover, pushPath, taxiPath, false, svc.now);
      this.mover.pauseUntil = svc.now + (pushEnd - origin) / speed + CONFIG.taxi.engineStart[0];
      this.mover.askingSince = this.readySince;
      // The whole push at once, or stay on the stand: nobody stops half way out of a gate.
      if (!begun || !traffic.reserve(this.mover, pushEnd, svc.now, false)) {
        this.refusal = `push not clear of #${this.mover.blockedBy}`;
        this.parkedPath ??= standPath(net, this.visit.stand, this.type.length)!;
        traffic.place(this.mover, this.parkedPath, svc.now);
        this.mover.askingSince = -1;
        continue;
      }
      this.refusal = '';
      this.readySince = -1;
      this.mover.askingSince = -1;
      this.phase = 'pushback';
      this.reversing = true;
      this.runwayEnd = end;
      this.info = info;
      this.stops = [{ s: pushEnd, kind: 'pushed' }];
      this.departureArcs = option.route;
      this.pushArcs = push.out.filter((arc) => net.arcBlock(arc).kind === 'twy');
      this.pushPlans = null;
      this.parkedPath = null;
      this.taxiPaths.clear();
      this.taxiStops = [...way.stops];
      if (!this.taxiStops.some((s) => s.kind === 'lineUp')) this.taxiStops.splice(this.taxiStops.length - 1, 0, { s: Math.max(origin + 1, taxiPath.total - run - CONFIG.runway.holdDistance), kind: 'lineUp' });
      this.visit.state = 'pushback';
      this.visit.offBlockAt = svc.now;
      this.visit.departureRunway = end;
      this.nextAsk = svc.now;
      svc.event('pushback', `${this.visit.rotation.depFlight} pushing back from ${this.visit.stand} for runway ${end}`, this.id);
      return 'pushed';
    }
    return leads ? 'held' : 'no way';
  }

  /** Taxi from the tug's release through the junction and onto the runway centreline. */
  private departurePath(net: TaxiNet, info: RunwayEndInfo, lead: Piece[], arcs: number[], origin: number): Path {
    const last = net.nodes[net.arcTo(arcs[arcs.length - 1])];
    // A mapped junction may lie metres off the centreline. Join it while taxiing so
    // both sets of wheels are straight before stopping, with no sideways jump on release.
    const along = (last.x - info.end.x) * info.ux + (last.y - info.end.y) * info.uy;
    const at = (d: number) => [info.end.x + info.ux * (along + d), info.end.y + info.uy * (along + d)];
    const onRunway: Piece = { pts: [last.x, last.y, ...at(LINE_UP_RUN), ...at(this.body + LINE_UP_RUN)], speed: 8 };
    return buildPath(net, [...lead, ...arcPieces(net, arcs), onRunway], shapeOf(this.type.length), origin);
  }

  /** Check an assigned departure after a closure, and again while waiting for a way out. */
  recheckRunway(svc: AirsideServices): void {
    if (this.phase !== 'taxiOut' && this.phase !== 'pushback' && this.phase !== 'starting') return;
    const runway = svc.tower.runwayOf(this.runwayEnd);
    // The wheels may still be turning in from the taxiway under a clearance already given.
    if (runway.cleared === this.id) return;
    if (!svc.tower.closed.has(runway.id)) {
      if (this.runwayHold) this.resumeDeparture(svc);
      return;
    }
    runway.asking.delete(this.id);
    const alreadyHeld = this.runwayHold;
    this.runwayHold = true;
    if (this.crossing) return;
    const ends = svc.tower.departureEnds(this.type.body, (end) => svc.departuresFor(end));
    if (ends.length && this.divert(svc, ends)) return;
    if (!alreadyHeld) svc.event('runways', `${this.visit.rotation.depFlight} holding for a route after ${this.runwayEnd} closed`, this.id);
  }

  /** Keep the line already travelled and the aircraft's braking distance. Change only the route beyond. */
  private divert(svc: AirsideServices, ends: string[]): boolean {
    const { net, traffic } = svc;
    const mover = this.mover;
    const old = mover.next ?? mover.path!;
    const origin = mover.next ? old.origin : mover.s;
    const through = mover.next ? origin : origin + (mover.v * mover.v) / (2 * CONFIG.taxi.decel);
    let k = 0;
    while (k + 1 < old.arcs.length && old.arcStart[k + 1] <= through) k += 1;
    const start = old.arcs[k];
    // The first few metres can be a tug swing, off the network. Keep the exact points
    // and speeds up to the first arc so the wheels stay where they were.
    const lead: Piece[] = [];
    for (let i = 0; old.cum[i] < old.arcStart[0]; i += 1) lead.push({ pts: old.pts.slice(i * 2, i * 2 + 4), speed: old.limit[i] });
    svc.planFor(this.id);
    for (const end of ends) {
      const info = net.runwayEnds.get(end)!;
      const lineUps = new Set(net.lineUpNodes(end).map((n) => n.node));
      const goal = (node: number, arc: number): boolean => lineUps.has(node) && net.arcBlock(arc).kind === 'twy';
      const settings = { arcCost: svc.arcCost, stand: this.visit.stand };
      const route = net.route([start], goal, { ...settings, closed: svc.opposed }) ?? net.route([start], goal, settings);
      if (!route) continue;
      const arcs = [...old.arcs.slice(0, k + 1), ...route.arcs];
      const path = this.departurePath(net, info, lead, arcs, origin);
      if (!steerable(path, this.type)) continue;
      // Sample the strips from the original departure point so a hold line under the nose
      // stays put, including when a line-up becomes a crossing to the parallel runway.
      const found = this.findStops(net, path, this.type.length + 2 * FRONT, 'depart', null);
      if (!found.ok) continue;
      const stops = found.stops.filter((stop) => stop.kind !== 'cross' || stop.clearAt! > origin);
      if (stops[0].s < origin || !stops.some((stop) => stop.kind === 'lineUp')) continue;
      if (!traffic.redirect(mover, path, Math.min(through, stops[0].s))) continue;
      const previous = this.runwayEnd;
      this.departureArcs = arcs;
      if (mover.next) this.taxiStops = stops;
      else this.stops = stops;
      this.info = info;
      this.runwayEnd = end;
      this.visit.departureRunway = end;
      this.resumeDeparture(svc);
      svc.event('runways', `${this.visit.rotation.depFlight} rerouted from ${previous} to ${end}`, this.id);
      return true;
    }
    return false;
  }

  private resumeDeparture(svc: AirsideServices): void {
    this.runwayHold = false;
    this.nextAsk = svc.now;
    this.noteLimit('', -1);
    this.holdKind = '';
    this.holdBy = -1;
    this.holdRes = -1;
    if (this.phase === 'taxiOut') this.requestGap(svc);
  }

  private beginTaxiOut(svc: AirsideServices): void {
    const mover = this.mover;
    svc.traffic.advance(mover, svc.now);
    this.reversing = false;
    this.phase = 'taxiOut';
    const start = fuselageAt(mover.path!, mover.s, this.fuse);
    this.curvature = start.turn / start.travel;
    this.visit.state = 'taxiOut';
    this.stops = this.taxiStops;
    this.taxiStops = [];
    this.nextAsk = svc.now;
    if (!this.runwayHold) this.requestGap(svc);
  }

  private requestGap(svc: AirsideServices): void {
    // A departure from a runway that also takes landings, either way, needs a hole in the arrivals.
    this.gapUntil = 0;
    const landing = svc.tower.arrivalEndOn(this.runwayEnd);
    if (landing) {
      const lineUp = this.stops.find((s) => s.kind === 'lineUp')!;
      this.gapUntil = svc.openGap(landing, svc.now + (lineUp.s - this.mover.s) / 11 + 40) + 150;
    }
  }

  /** Lined up and waiting: ask to go. */
  private holdOnRunway(svc: AirsideServices): void {
    if (svc.now < this.nextAsk) return;
    this.nextAsk = svc.now + 1;
    const accel = CONFIG.runway.takeoffAccel[this.type.body];
    const toRotate = (this.type.vRot + CONFIG.climb.liftOffOverRotation) / accel;
    const crossings = svc.tower
      .crossingsAlong(this.runwayEnd)
      .filter((c) => c.along > this.along)
      .map((c) => ({ across: c.across, from: Math.sqrt((2 * Math.max(1, c.along - 80 - this.along)) / accel), to: Math.sqrt((2 * (c.along + 80 - this.along)) / accel) }));
    if (!svc.tower.mayTakeOff(this.id, this.runwayEnd, svc.now, this.type.wake, toRotate + 6, crossings)) {
      this.refusal = `take off: ${svc.tower.denial}`;
      return;
    }
    this.refusal = '';
    this.phase = 'takeoff';
    this.visit.state = 'airborne';
    svc.event('takeoff', `${this.visit.rotation.depFlight} cleared for take-off ${this.runwayEnd}`, this.id);
  }

  private flyDeparture(svc: AirsideServices, dt: number): void {
    const info = this.info!;
    const type = this.type;
    if (this.phase === 'takeoff') {
      this.speed += CONFIG.runway.takeoffAccel[type.body] * dt;
      if (this.speed >= type.vRot) this.pitch = Math.min(CONFIG.flight.rotationLimit, this.pitch + CONFIG.flight.rotation * dt);
      if (this.speed >= type.vRot + CONFIG.climb.liftOffOverRotation) {
        this.phase = 'climb';
        this.climb = 0;
        this.visit.airborneAt = svc.now;
      }
    } else {
      // The rate of climb builds from nothing as the wheels leave the ground, to what the type
      // climbs at; the nose follows the path flown.
      this.speed = Math.min(climbSpeed(type), this.speed + CONFIG.climb.accel * dt);
      this.climb = towards(this.climb, CONFIG.climb.rate[type.body], CONFIG.climb.build * dt);
      this.alt += this.climb * dt;
      this.pitch = towards(this.pitch, climbPitch(type, this.speed, this.climb), CONFIG.flight.pitchRate * dt);
    }
    this.along += this.groundSpeed * dt;
    this.x = info.end.x + info.ux * this.along;
    this.y = info.end.y + info.uy * this.along;
    this.heading = info.heading;
    if (this.phase === 'climb') {
      const fraction = Math.min(1, (svc.now - this.visit.airborneAt) / CONFIG.weather.crabAfterLiftOff);
      this.heading += crabAngle(info.heading, this.groundSpeed, svc.wind, fraction);
    }
    // The ground it lined up on is its own until the tail has rolled well off it.
    if (this.mover.path && this.along - this.rollFrom > this.type.length + 25) svc.traffic.remove(this.mover);
    if (!this.clearOfRunway && this.along > info.runway.length + 350) {
      this.clearOfRunway = true;
      svc.tower.departed(this.id, this.runwayEnd);
    }
    if (this.along > info.runway.length + 9000 || this.alt > 1500) {
      if (!this.clearOfRunway) svc.tower.departed(this.id, this.runwayEnd);
      this.phase = 'gone';
      this.visit.state = 'done';
    }
  }

  /** Put the mean main axle on its track, tangent to the direction of roll. */
  private poseOnPath(): void {
    const mover = this.mover;
    const path = mover.path;
    if (!path) return;
    const at = fuselageAt(path, mover.s, this.fuse);
    if (at.ok) this.heading = at.heading;
    this.curvature = at.turn / at.travel;
    this.x = at.x;
    this.y = at.y;
    this.alt = 0;
    this.pitch = 0;
    this.bank = 0;
    this.climb = 0;
  }
}
