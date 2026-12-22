// The cabin and the walker on its bridge share the same outfit, serial, size
// and luggage. Only the fitted pose atlas and the ceiling lights are local.
import { Group, Matrix4, Vector3, type Material } from 'three';
import { cabinWalk, inLocker, type CabinWalker, type OpenCabin } from '../../sim/terminal/cabin-walk.ts';
import { CONFIG } from '../../sim/config.ts';
import { carryOnKey } from '../../sim/terminal/inspect.ts';
import { TRAILING_BAG, type People } from '../../sim/terminal/people.ts';
import { withCabinMotion, cabinMotion, rowSample } from '../models/cabin-motion.ts';
import { cabinPassenger } from '../models/cabin-pose.ts';
import { Crowd, outfitTable, placement, type Model, type Models } from '../models/library.ts';
import { LuggageBatches, personalStyle, travelModel } from '../models/luggage.ts';
import { onStair, stairCarry, StairActor, carryWeight } from '../models/stair-motion.ts';
import { aisleHeadroom, aisleMotion, aisleStride } from '../models/aisle-motion.ts';
import { CabinRig, ease } from '../models/cabin-rig.ts';
import { CabinActors, fromLocker } from './cabin-actors.ts';
import { memberTraits } from './party-members.ts';
import { travelClip, placeTravelBag } from './travel-bag.ts';
import { FootShadows } from './foot-shadows.ts';
import { lightTravellers } from '../bridge-light.ts';
import { CabinLight } from '../models/cabin-light.ts';
import { travellerFace } from '../models/traveller-face.ts';
import type { CabinLockers } from '../models/cabin-lockers.ts';
import { cabinOf, CABIN_STAIRS, type CabinSeat } from '../../shared/cabin.ts';
import { JET_BRIDGE, sillPlateLength } from '../../shared/jet-bridge.ts';
import { overheads, parkedCase } from '../models/cabin-bin.ts';
import { binMotion, settleAtShelf } from '../models/bin-motion.ts';
import { BIN_ACTION, binPhase } from '../models/bin-timing.ts';
import { arrivingLids } from '../models/cabin-retrieval.ts';
import { checkSeat } from '../models/check-seat.ts';
import { CrewSteps } from './crew-steps.ts';
import { CabinPasses } from './cabin-pass.ts';
import { SeatGestures } from '../models/cabin-clasp.ts';
import { restAmount, restPose } from '../models/cabin-rest.ts';
import { SeatedHead } from '../models/cabin-gaze.ts';
import { SeatAttention } from './seat-attention.ts';
import { LapBelts } from '../models/cabin-belts.ts';

export interface Appearance {
  walker: Crowd;
  seed: number;
  outfit: number;
  size: number;
  child: boolean;
}

export interface SeatedFlight {
  seats: readonly { seat: CabinSeat; look: number; member: number }[];
  pose: Matrix4;
}

function cabinKey({ rider }: CabinWalker): number {
  return carryOnKey(rider.party.serial, rider.member);
}

class Passage extends CabinActors {
  readonly rig: CabinRig;
  // Same identity as the roller. Only record instances at the locker.
  readonly reachIds: number[] = [];
  readonly reachPhase: number[] = [];
  constructor(crowd: Crowd, row: Crowd | undefined, seed: number, light?: CabinLight, stowed = false) {
    super(crowd.model, seed, row ? 512 : crowd.capacity, row?.model, stowed);
    this.rig = new CabinRig(crowd.model);
    if (row) Object.assign(this.mesh.userData, { reachIds:this.reachIds, reachPhase:this.reachPhase });
    this.mesh.name = (row ? 'passage-' : 'bridge-walker-') + crowd.model.info.id + (stowed ? '-standing-aside' : '');
    if (light) light.apply(this.mesh.material as Material, 'person');
    else lightTravellers(this.mesh.material as Material, true);
  }

  override begin(): void {
    super.begin();
    this.reachIds.length = 0;
    this.reachPhase.length = 0;
  }
}

/** Doors on unselected flights. Keep their live strides and retractable
 * rollers in the bridge light, without building seat poses or a cabin. */
export class BridgePassengers {
  readonly group = new Group();
  readonly file = new Map<Crowd, Passage>();
  readonly bags: LuggageBatches;

  constructor(models: Models | null) {
    this.group.name = 'bridge-travellers';
    this.group.visible = false;
    this.bags = new LuggageBatches(models, 'bridge-bags', 32, 'cabin');
    lightTravellers(this.bags.material, true);
    this.group.add(this.bags.group);
  }

  begin(): void {
    this.group.visible = false;
    this.bags.begin();
    for (const actor of this.file.values()) actor.begin();
  }

  passage({ walker, seed }: Appearance): Passage {
    this.group.visible = true;
    let actor = this.file.get(walker);
    if (!actor) {
      actor = new Passage(walker, undefined, seed);
      this.file.set(walker, actor);
      this.group.add(actor.mesh);
    }
    return actor;
  }

  end(): void {
    this.bags.end();
    for (const actor of this.file.values()) actor.end();
  }
}

export class CabinPassengers {
  readonly group = new Group();
  private readonly light = new CabinLight();
  readonly bridge = new Set<number>();
  private readonly crowds = new Map<string, Crowd>();
  private readonly file = new Map<Crowd, Passage>();
  private readonly aside = new Map<Crowd, Passage>();
  private readonly gestures = new Map<Crowd, { actor: SeatGestures; batch: CabinActors; head: SeatedHead }>();
  private readonly live: CabinActors[] = [];
  private readonly attention = new SeatAttention();
  private readonly steps = new Map<Crowd, { actor: StairActor; batch: CabinActors }>();
  private readonly shadows = new FootShadows(512);
  private readonly bags: LuggageBatches;
  private readonly ledges = new CrewSteps();
  private readonly passes = new CabinPasses(32);
  private readonly belts = new LapBelts();
  private readonly models: Models | null;
  private readonly matrix = new Matrix4();
  private readonly origin = new Matrix4();
  private readonly centre = new Vector3();
  private readonly stored: CabinWalker[] = [];
  private cabLength = 0;
  private clock = 0;

  constructor(models: Models | null) {
    this.models = models;
    this.group.name = 'cabin-travellers';
    this.group.matrixAutoUpdate = false;
    this.shadows.mesh.name = 'cabin-foot-shadows';
    this.bags = new LuggageBatches(models, 'cabin-bags', 512, 'cabin');
    this.light.apply(this.bags.material, 'case');
    this.passes.mesh.name = 'cabin-passes';
    this.light.apply(this.passes.mesh.material as Material);
    this.light.apply(this.belts.mesh.material);
    this.light.apply(this.ledges.mesh.material);
    this.group.add(...this.ledges.parts, this.belts.mesh, this.belts.loose, this.belts.moving);
    this.group.add(this.shadows.mesh, this.bags.group, this.passes.mesh);
    this.group.visible = false;
  }

  private dressed(look: Appearance, row: boolean): Crowd {
    const { walker, child, seed } = look;
    const name = (row ? 'row-' : 'aisle-') + walker.model.info.id;
    let crowd = this.crowds.get(name);
    if (!crowd) {
      const wearer = travellerFace(walker.model);
      const actor = row ? withCabinMotion(cabinPassenger(wearer, child)) : wearer;
      crowd = new Crowd(actor, 512, outfitTable(walker.model, false, seed));
      crowd.mesh.name = name;
      this.light.apply(crowd.mesh.material as Material, row ? undefined : 'person');
      this.group.add(crowd.mesh);
      this.crowds.set(name, crowd);
    }
    return crowd;
  }

  private seated(crowd: Crowd, seed: number) {
    let seated = this.gestures.get(crowd);
    if (!seated) {
      const actor = new SeatGestures(crowd.model);
      const batch = new CabinActors(actor.model, seed, 512);
      batch.mesh.name = 'gesture-' + crowd.model.info.id;
      this.light.apply(batch.mesh.material as Material);
      seated = { actor, batch, head: new SeatedHead(crowd.model) };
      this.gestures.set(crowd, seated);
      this.live.push(batch);
      this.group.add(batch.mesh);
    }
    return seated;
  }

  private passage(look: Appearance, stowed=false): Passage {
    const crowd = this.dressed(look, false);
    const lane = stowed ? this.aside : this.file;
    let file = lane.get(crowd);
    if (!file) {
      file = new Passage(crowd, this.dressed(look, true), look.seed, this.light, stowed);
      lane.set(crowd, file);
      this.live.push(file);
      this.group.add(file.mesh);
    }
    return file;
  }

  /** Shorten the bridge stride before entering the doorway. On arrival,
   * reverse the same transition after the last step in the aircraft. */
  crossing(look: Appearance, frame: number, style: string | undefined, key: number,
    x: number, y: number, h: number, face: number, distance: number, gait: number, offset: number, walking: boolean, companions: boolean,
    bag: (id: number, x: number, y: number, h: number) => void,
    bridge?: { crowd: BridgePassengers; length: number; tail: boolean }): boolean {
    // The whole family is already in single file on the level cab.
    // Shorten the step at its swivel before moving a roller inwards.
    const pace = aisleStride(look.size) * (look.child ? 0.76 : 1);
    const landing = companions ? JET_BRIDGE.drum - JET_BRIDGE.tunnel[1] : 0;
    const step = ease((distance + (bridge?.length ?? this.cabLength) + landing) / pace);
    if (!step) return false;
    const roller = style ? travelModel(this.models, style, key) : undefined;
    if (style && !roller?.info.grip) return false;
    const actor = bridge ? bridge.crowd.passage(look) : this.passage(look);
    if (style) placeTravelBag(this.matrix, this.models, style, look.walker.model, frame, look.size,
      0, 0, 0, -Math.PI / 2, 0, TRAILING_BAG, 0, walking, false, key);
    // Stand the case up at the side, then draw it in over one stride.
    const approach = distance + 2.5, transition = 0.9;
    // Keep the suitcase alongside the hip through a group turn.
    // A trailing case sweeps across the next person's feet.
    const tilt = companions ? step : ease(approach / transition);
    const beside = companions ? ease((-distance - 1.8) / pace) : 0;
    const following = approach - CONFIG.turnaround.bridge.rollerSpacing;
    const across = ease((following - transition / 2) / pace);
    const { pose, retract } = aisleMotion(actor.rig, frame, look.size, roller, this.matrix, step, gait / pace + offset, { across, tilt, beside });
    if (!bridge?.tail) actor.draw(pose, x, y, h, face, look.outfit, look.size);
    if (style && roller) {
      this.matrix.premultiply(placement(this.origin, x, y, h, face));
      (bridge?.crowd.bags ?? this.bags).add(key, this.matrix, style, retract, distance);
      const [lx, ly, lz, w, height, depth] = roller.info.box;
      const mid = this.centre.set(lx + w / 2, ly + height / 2, lz + depth / 2).applyMatrix4(this.matrix);
      bag(key, mid.x, -mid.z, mid.y);
    }
    return true;
  }

  update(cabin: OpenCabin | undefined, people: People, time: number, alpha: number,
    appearance: (p: CabinWalker) => Appearance | undefined,
    person: (rider: CabinWalker, x: number, y: number, h: number, height: number) => void,
    bag: (id: number, x: number, y: number, h: number) => void, lockers?: CabinLockers, selectedBag?: number): void {
    this.bridge.clear();
    this.stored.length = 0;
    this.group.visible = !!cabin;
    this.clock = time;
    this.attention.begin();
    if (!cabin) return;
    const { plane } = cabin;
    this.group.matrix.identity();
    this.group.matrixWorldNeedsUpdate = true;
    this.light.place(plane, cabin.level);
    this.cabLength = JET_BRIDGE.door - JET_BRIDGE.drum + sillPlateLength(plane.type);
    this.passes.mesh.count = 0;
    this.ledges.begin();
    this.belts.begin();
    const bays = overheads(cabinOf(plane.type), cabin.level).bySeat;
    const retrieval = cabin.inbound ?
      arrivingLids(cabin.inbound, bays, time, (seat, visible) => lockers?.open(seat, 1, visible ? 1 : 0)) : undefined;
    const c = Math.cos(plane.heading), s = Math.sin(plane.heading);
    for (const crowd of this.crowds.values()) crowd.begin();
    for (const { batch } of this.steps.values()) batch.begin();
    for (const batch of this.live) batch.begin();
    this.bags.begin();
    const drawBag = (key: number, style: string, model: Model, retract: number, pastSill = 1, visible = 1) => {
      this.bags.add(key, this.matrix, style, retract, pastSill, 0, visible);
      // The pivot goes from wheels down to wheels first. Keep the pick
      // target inside the case while the hand turns it onto its edge.
      const [x, y, z, w, h, d] = model.info.box;
      const mid = this.centre.set(x + w / 2, y + h / 2, z + d / 2).applyMatrix4(this.matrix);
      bag(key, mid.x, -mid.z, mid.y);
    };
    cabinWalk(cabin, people, time, alpha, this.attention.add, id => this.bridge.add(id));
    this.attention.passengers.forEach(p => {
      const look = appearance(p);
      if (!look) return;
      const { party, member, route } = p.rider;
      const x = plane.x + c * p.x - s * p.y;
      const y = plane.y + s * p.x + c * p.y;
      const h = plane.alt + p.h, face = plane.heading + p.face;
      const crowd = this.dressed(look, p.rise !== undefined);
      const { model } = crowd;
      if (lockers && inLocker(p) && this.bags.available) this.stored.push(p);
      if (p.rise !== undefined) {
        const pose = rowSample(model, look.size, p.rise, p.y - route.seat.y);
        const clasp = p.belt === undefined ? undefined : this.belts.add(model, pose.size, x, y, h, face, p.belt, p.inbound);
        const gaze = this.attention.look(p, time);
        const amount = restAmount(p, time, clasp);
        if (clasp || gaze || pose.mix || amount) {
          const { actor, batch, head } = this.seated(crowd, look.seed);
          const rest = amount ? restPose(party.look ?? party.serial, member, route.seat) : undefined;
          const movement = actor.sample(pose.frame, pose.size, amount ? undefined : clasp, pose, rest, amount);
          if (gaze) head.turn(movement, pose.size, route.seat.width, gaze);
          batch.draw(movement, x, y, h, face, look.outfit, pose.size);
        } else crowd.add(x, y, h, face, pose.frame, look.outfit, pose.size);
        const ahead = 0.32 * p.rise;
        person(p, x + ahead * c, y + ahead * s, h, look.child ? 1.10 : (1.42 + 0.16 * p.rise) * pose.size);
        return;
      }

      const key = cabinKey(p);
      const style = p.bag && this.bags.available ? personalStyle(key) : undefined;
      const carrying = style && travelClip(this.models, style, false, p.walking, false);
      const [first, count] = crowd.pose(carrying && model.info.poses?.[carrying] ? carrying : p.walking ? 'walk' : 'stand');
      const traits = memberTraits(party.serial, member, party.size);
      const stride = (model.info.stride ?? 1.55) * look.size * traits.gaitStride;
      const phase = p.walking ? (p.inbound ? -p.distance : p.distance) / stride + traits.phaseOffset : time / 4 + traits.idleOffset;
      const frame = first + Math.floor((phase - Math.floor(phase)) * count);
      const stair = route.seat.deck ? onStair(p.distance - route.legs[3].start) : undefined;
      // The bridge approach has already brought the case upright.
      const luggage = style ? travelModel(this.models, style, key) : undefined;
      const roller = luggage?.info.grip ? luggage : undefined;
      if (style) placeTravelBag(this.matrix, this.models, style, model, frame, look.size,
        0, 0, 0, -Math.PI / 2, 0, TRAILING_BAG, 0, p.walking, false, key);

      let pose: Float32Array | undefined, retract = 0;
      let file = (p.yieldingRow ? this.aside : this.file).get(crowd);
      // The roller can already be fully carried while the feet are
      // still turning. Blend to the short stride through both landings.
      if (stair === undefined || stair < 0 || stair > CABIN_STAIRS.steps) {
        file ??= this.passage(look, p.yieldingRow);
        const pace = aisleStride(look.size) * (look.child ? 0.76 : 1);
        const cycles = (p.inbound ? -1 : 1) * p.distance / pace + traits.phaseOffset;
        const headroom = aisleHeadroom(route, p.distance);
        ({ pose, retract } = aisleMotion(file.rig, frame, look.size, roller, this.matrix, 1, p.pivot ? 0 : cycles,
          p.pivot ? { headroom, stride: 0, remaining: 0 } : { headroom, stride: p.stride, remaining: route.length - p.distance }));
      }
      if (stair !== undefined) {
        let moving = this.steps.get(crowd);
        if (!moving) {
          // Stair shoes are at two different levels. Keep them out of
          // the flat carpet contact-shadow batch.
          const batch = new CabinActors(model, look.seed, 16);
          batch.mesh.name = 'stair-' + model.info.id;
          this.light.apply(batch.mesh.material as Material);
          this.group.add(batch.mesh);
          moving = { batch, actor: new StairActor(model) };
          this.steps.set(crowd, moving);
        }
        const hand = roller && stairCarry(this.matrix, roller, stair, look.size, retract);
        retract += (1 - retract) * carryWeight(stair);
        const placed = moving.actor.step(frame, look.size, stair, p.inbound ? -1 : 1, hand, pose);
        moving.batch.draw(placed, x, y, h, face, look.outfit, look.size);
      } else if (p.atBin !== undefined && roller && file && style && p.rider.bagTime) {
        const { seat } = route, bay = bays.get(seat)!;
        const duration = p.rider.bagTime;
        const lid = p.inbound && retrieval ? retrieval(p.rider) : 'both';
        const t = binPhase(p.inbound ? duration - p.atBin : p.atBin, duration, lid);
        if (!p.inbound && !t && duration > BIN_ACTION) {
          const pass = checkSeat(file.rig, look.size, bay.locker.side, p.atBin, duration - BIN_ACTION, traits.idleOffset);
          if (pass) {
            const at = placement(this.origin, x, y, h, plane.heading + Math.PI).multiply(pass);
            this.passes.show(at, plane.visit, seat.label);
          }
        }
        const motion = binMotion(file.rig, look.size, roller, this.matrix, bay, p.x, p.inbound, t, retract, p.waitAtShelf, lid);
        if (p.waitAtShelf && t > .95) {
          // The latch has caught. Relax into the same two-foot stance
          // that starts the sidestep, still facing the seated passengers.
          const last = motion.pose.slice();
          const { pose: rest } = aisleMotion(file.rig, frame, look.size, undefined, this.matrix, 1, 0,
            { headroom: aisleHeadroom(route, p.distance), stride: 0, remaining: 0 });
          settleAtShelf(last, rest, t, motion.stepped);
          motion.pose = last;
        }
        lockers?.open(seat, motion.open, p.inbound && retrieval ? retrieval.cutaway(p.rider, t) : 1);
        const side = bay.locker.side, forward = -side * motion.x, left = side * motion.z;
        const ax = x + forward * c - left * s, ay = y + forward * s + left * c;
        const facing = plane.heading + side * Math.PI / 2;
        if (motion.tread) this.ledges.add(placement(this.origin, x, y, h, facing), motion.tread);
        const row = fromLocker(file.rig, seat, bay, p.x, p.inbound, t, motion, p.waitAtShelf);
        file.reachIds[file.count] = key;
        file.reachPhase[file.count] = t;
        file.draw(motion.pose, ax, ay, h, facing + motion.yaw, look.outfit, look.size, row);
        person(p, ax, ay, h, look.size * 1.75);
        if (!motion.open && t > 0.5) {
          if (lockers) this.stored.push(p);
          return;
        }
        this.matrix.premultiply(placement(this.origin, x, y, h, facing));
        drawBag(key, style, roller, motion.retract, 1, t > .75 ? lockers?.visibility(seat) : 1);
        return;
      } else if (pose && file && p.pivot) {
        // The turn is built in aircraft coordinates with the feet on
        // their own pivots. Only rotate by the aircraft heading here.
        const pivot = { ...p.pivot, rig: file.rig };
        file.draw(pose, x, y, h, plane.heading, look.outfit, look.size,
          { seat: route.seat, ahead: p.x - route.seat.x, amount: p.rowBlend!, pivot });
      } else if (pose && file) {
        // Duck and shift the feet into the same fitted stance used by
        // the sideways shuffle, in reverse order when leaving the row.
        const turn = p.inbound ? 0.42 : CONFIG.turnaround.cabin.stowing.turn;
        const amount = p.bag ? 0 : p.rowBlend ?? ease(1 - (route.length - p.distance) / turn);
        const row = amount ? { seat: route.seat, ahead: p.x - route.seat.x, amount, yaw: p.face } : undefined;
        file.draw(pose, x, y, h, face, look.outfit, look.size, row);
      } else {
        crowd.add(x, y, h, face, frame, look.outfit, look.size);
      }
      person(p, x, y, h, look.child ? 1.17 : look.size * 1.75);
      if (style && luggage) {
        this.matrix.premultiply(placement(this.origin, x, y, h, face));
        drawBag(key, style, luggage, retract, p.distance);
      }
    });
    // Draw the other cases after all active doors have been found. The
    // order in which passenger parties are visited must not affect this.
    if (selectedBag !== undefined && lockers) {
      const item = this.stored.find(p => cabinKey(p) === selectedBag);
      if (item) lockers.inspect(item.rider.route.seat);
    }
    for (const p of this.stored) {
      const { seat } = p.rider.route;
      if (!lockers!.accessible(seat)) continue;
      const key = cabinKey(p);
      const style = personalStyle(key), roller = travelModel(this.models, style, key);
      if (!roller?.info.grip) continue;
      const bay = bays.get(seat)!, side = bay.locker.side;
      const x = plane.x + c * bay.x - s * seat.aisle, y = plane.y + s * bay.x + c * seat.aisle;
      const at = placement(this.origin, x, y, p.h + plane.alt, plane.heading + side * Math.PI / 2);
      parkedCase(this.matrix, roller, p.inbound ? side : -side).premultiply(at);
      drawBag(key, style, roller, 1, 1, lockers!.visibility(seat));
    }
  }

  /** Between stands, the seats, people and fastened belts are all fixed
   * in the same aircraft frame. These are not walkers on the ground. */
  seatedFlight(cabin: OpenCabin, flight: SeatedFlight, appearance: (look: number, member: number) => Appearance | undefined): void {
    this.group.matrix.copy(flight.pose);
    this.light.place(cabin.plane, cabin.level, flight.pose);
    const { floor } = cabinOf(cabin.plane.type).decks[cabin.level];
    for (const { seat, look, member } of flight.seats) {
      if (seat.deck !== cabin.level) continue;
      const person = appearance(look, member);
      if (!person) continue;
      const crowd = this.dressed(person, true);
      const pose = cabinMotion(crowd.model, person.size, 0);
      const { actor, batch } = this.seated(crowd, person.seed);
      const movement = actor.sample(pose.frame, pose.size, undefined, undefined, restPose(look, member, seat));
      batch.draw(movement, seat.x, seat.y, floor, 0, person.outfit, pose.size);
      this.belts.add(crowd.model, pose.size, seat.x, seat.y, floor, 0);
    }
  }

  /** Bridge actors join these same pose rows before the frame is uploaded. */
  end(): void {
    if (!this.group.visible) return;
    this.passes.end();
    this.belts.end();
    this.bags.end();
    for (const { batch } of this.steps.values()) {
      batch.clock.value = this.clock;
      batch.end();
    }
    this.shadows.update(this.crowds.values(), this.live);
    for (const batch of this.live) {
      batch.clock.value = this.clock;
      batch.end();
    }
    for (const crowd of this.crowds.values()) {
      crowd.clock.value = this.clock;
      crowd.end();
    }
  }
}
