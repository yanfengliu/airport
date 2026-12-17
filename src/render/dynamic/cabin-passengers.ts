// The cabin and the walker on its bridge share the same outfit, serial, size
// and luggage. Only the fitted pose atlas and the ceiling lights are local.
import { Group, Matrix4, type Material } from 'three';
import { cabinWalk, type CabinWalker, type OpenCabin } from '../../sim/terminal/cabin-walk.ts';
import { TRAILING_BAG, type People } from '../../sim/terminal/people.ts';
import { withCabinMotion, cabinMotion } from '../models/cabin-motion.ts';
import { cabinPassenger } from '../models/cabin-pose.ts';
import { Crowd, outfitTable, placement, type Models } from '../models/library.ts';
import { LuggageBatches, personalStyle, travelModel } from '../models/luggage.ts';
import { onStair, stairCarry, StairActor, carryWeight } from '../models/stair-motion.ts';
import { aisleMotion, aisleStride } from '../models/aisle-motion.ts';
import { CabinRig, ease } from '../models/cabin-rig.ts';
import { CabinActors } from './cabin-actors.ts';
import { memberTraits } from './party-members.ts';
import { travelClip, placeTravelBag } from './travel-bag.ts';
import { FootShadows } from './foot-shadows.ts';
import { CabinLight } from '../models/cabin-light.ts';

export interface Appearance {
  walker: Crowd;
  seed: number;
  outfit: number;
  size: number;
  child: boolean;
}

class Passage extends CabinActors {
  readonly rig: CabinRig;
  constructor(crowd: Crowd, row: Crowd, seed: number, light: CabinLight) {
    super(crowd.model, seed, 512, row.model);
    this.rig = new CabinRig(crowd.model);
    this.mesh.name = 'passage-' + crowd.model.info.id;
    light.apply(this.mesh.material as Material);
  }
}

export class CabinPassengers {
  readonly group = new Group();
  private readonly light = new CabinLight();
  readonly bridge = new Set<number>();
  private readonly crowds = new Map<string, Crowd>();
  private readonly file = new Map<Crowd, Passage>();
  private readonly steps = new Map<Crowd, { actor: StairActor; batch: CabinActors }>();
  private readonly shadows = new FootShadows(512);
  private readonly bags: LuggageBatches;
  private readonly models: Models | null;
  private readonly matrix = new Matrix4();
  private readonly origin = new Matrix4();

  constructor(models: Models | null) {
    this.models = models;
    this.group.name = 'cabin-travellers';
    this.shadows.mesh.name = 'cabin-foot-shadows';
    this.bags = new LuggageBatches(models, 'cabin-bags', 512, 'cabin');
    this.light.apply(this.bags.material, 'case');
    this.group.add(this.shadows.mesh, this.bags.group);
    this.group.visible = false;
  }

  private dressed(look: Appearance, row: boolean): Crowd {
    const { walker, child, seed } = look;
    const name = (row ? 'row-' : 'aisle-') + walker.model.info.id;
    let crowd = this.crowds.get(name);
    if (!crowd) {
      const actor = row ? withCabinMotion(cabinPassenger(walker.model, child)) : walker.model;
      crowd = new Crowd(actor, 512, outfitTable(walker.model, false, seed));
      crowd.mesh.name = name;
      this.light.apply(crowd.mesh.material as Material, row ? undefined : 'person');
      this.group.add(crowd.mesh);
      this.crowds.set(name, crowd);
    }
    return crowd;
  }

  update(cabin: OpenCabin | undefined, people: People, time: number, alpha: number,
    appearance: (p: CabinWalker) => Appearance | undefined,
    person: (rider: CabinWalker, x: number, y: number, h: number, height: number) => void,
    bag: (id: number, x: number, y: number, h: number) => void): void {
    this.bridge.clear();
    this.group.visible = !!cabin;
    if (!cabin) return;
    const { plane } = cabin;
    this.light.place(plane, cabin.level);
    const c = Math.cos(plane.heading), s = Math.sin(plane.heading);
    for (const crowd of this.crowds.values()) crowd.begin();
    for (const { batch } of this.steps.values()) batch.begin();
    for (const batch of this.file.values()) batch.begin();
    this.bags.begin();
    cabinWalk(cabin, people, time, alpha, p => {
      const look = appearance(p);
      if (!look) return;
      const { party, member, route } = p.rider;
      const x = plane.x + c * p.x - s * p.y;
      const y = plane.y + s * p.x + c * p.y;
      const h = plane.alt + p.h, face = plane.heading + p.face;
      const crowd = this.dressed(look, p.rise !== undefined);
      const { model } = crowd;
      if (p.rise !== undefined) {
        const pose = cabinMotion(model, look.size, p.rise, p.y - route.seat.y);
        crowd.add(x, y, h, face, pose.frame, look.outfit, pose.size);
        const ahead = 0.32 * p.rise;
        person(p, x + ahead * c, y + ahead * s, h, look.child ? 1.10 : (1.42 + 0.16 * p.rise) * pose.size);
        return;
      }

      const key = -(party.serial * 8 + member + 1);
      const style = p.bag && this.bags.available ? personalStyle(key) : undefined;
      const carrying = style && travelClip(this.models, style, false, p.walking, false);
      const [first, count] = crowd.pose(carrying && model.info.poses?.[carrying] ? carrying : p.walking ? 'walk' : 'stand');
      const traits = memberTraits(party.serial, member, party.size);
      const stride = (model.info.stride ?? 1.55) * look.size * traits.gaitStride;
      const phase = p.walking ? (p.inbound ? -p.distance : p.distance) / stride + traits.phaseOffset : time / 4 + traits.idleOffset;
      const frame = first + Math.floor((phase - Math.floor(phase)) * count);
      const stair = route.seat.deck ? onStair(p.distance - route.legs[3].start) : undefined;
      const upstairs = route.seat.deck && p.distance > route.legs[3].start;
      // Allow the whole case through the sill on the bridge stride. A
      // passenger going upstairs can keep that stride across the lobby.
      const narrow = upstairs ? 1 : route.seat.deck ? 0 : ease((p.distance - TRAILING_BAG) / 0.84);
      const luggage = style ? travelModel(this.models, style, key) : undefined;
      const roller = luggage?.info.grip ? luggage : undefined;
      if (style) placeTravelBag(this.matrix, this.models, style, model, frame, look.size,
        0, 0, 0, -Math.PI / 2, 0, TRAILING_BAG, 0, p.walking, false, key);

      let pose: Float32Array | undefined, retract = 0;
      let file = this.file.get(crowd);
      if (narrow && (stair === undefined || carryWeight(stair) < 1)) {
        if (!file) {
          file = new Passage(crowd, this.dressed(look, true), look.seed, this.light);
          this.file.set(crowd, file);
          this.group.add(file.mesh);
        }
        const pace = aisleStride(look.size) * (look.child ? 0.76 : 1);
        const cycles = (p.inbound ? -1 : 1) * p.distance / pace + traits.phaseOffset;
        ({ pose, retract } = aisleMotion(file.rig, frame, look.size, roller, this.matrix, narrow, cycles));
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
      } else if (pose && file) {
        // Duck and shift the feet into the same fitted stance used by
        // the sideways shuffle, in reverse order when leaving the row.
        const amount = p.bag ? 0 : ease(1 - (route.length - p.distance) / 0.42);
        const row = amount ? { seat: route.seat, ahead: p.x - route.seat.x, amount } : undefined;
        file.draw(pose, x, y, h, face, look.outfit, look.size, row);
      } else {
        crowd.add(x, y, h, face, frame, look.outfit, look.size);
      }
      person(p, x, y, h, look.child ? 1.17 : look.size * 1.75);
      if (style) {
        this.matrix.premultiply(placement(this.origin, x, y, h, face));
        this.bags.add(key, this.matrix, style, retract, p.distance);
        const e = this.matrix.elements;
        bag(key, e[12], -e[14], e[13] + 0.3);
      }
    }, id => this.bridge.add(id));
    this.bags.end();
    for (const { batch } of this.steps.values()) batch.end();
    this.shadows.update(this.crowds.values(), this.file.values());
    for (const batch of this.file.values()) batch.end();
    for (const crowd of this.crowds.values()) crowd.end();
  }
}
