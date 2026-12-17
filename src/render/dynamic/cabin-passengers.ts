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
import { CabinActors } from './cabin-actors.ts';
import { memberTraits } from './party-members.ts';
import { travelClip, placeTravelBag } from './travel-bag.ts';
import { FootShadows } from './foot-shadows.ts';

export interface Appearance {
  walker: Crowd;
  seed: number;
  outfit: number;
  size: number;
  child: boolean;
}

function overheadLighting(material: Material): void {
  const original = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    original.call(material, shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
       float fill = 0.28 + 0.15 * dot(normal, mat3(viewMatrix) * vec3(0., 1., 0.));
       totalEmissiveRadiance += diffuseColor.rgb * fill / toneMappingExposure;`);
  };
  material.customProgramCacheKey = () => 'cabin-crowd';
}

export class CabinPassengers {
  readonly group = new Group();
  readonly bridge = new Set<number>();
  private readonly crowds = new Map<string, Crowd>();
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
      overheadLighting(crowd.mesh.material as Material);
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
    const c = Math.cos(plane.heading), s = Math.sin(plane.heading);
    for (const crowd of this.crowds.values()) crowd.begin();
    for (const { batch } of this.steps.values()) batch.begin();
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
      if (stair !== undefined) {
        let moving = this.steps.get(crowd);
        if (!moving) {
          // One stair, under six metres including the turns at both ends.
          const batch = new CabinActors(model, look.seed, 16);
          batch.mesh.name = 'stair-' + model.info.id;
          overheadLighting(batch.mesh.material as Material);
          this.group.add(batch.mesh);
          moving = { batch, actor: new StairActor(model) };
          this.steps.set(crowd, moving);
        }
        const roller = style && travelModel(this.models, style, key);
        let hand;
        if (style && roller && roller.info.grip) {
          const local = placeTravelBag(this.matrix, this.models, style, model, frame, look.size,
            0, 0, 0, -Math.PI / 2, 0, 0, 0, p.walking, false, key);
          hand = stairCarry(local, roller, stair, look.size);
          local.premultiply(placement(this.origin, x, y, h, face));
          this.bags.add(key, local, style, carryWeight(stair));
          const e = local.elements;
          bag(key, e[12], -e[14], e[13] + 0.3);
        }
        const pose = moving.actor.step(frame, look.size, stair, p.inbound ? -1 : 1, hand);
        moving.batch.draw(pose, x, y, h, face, look.outfit, look.size);
        person(p, x, y, h, look.child ? 1.17 : look.size * 1.75);
        return;
      }
      crowd.add(x, y, h, face, frame, look.outfit, look.size);
      person(p, x, y, h, look.child ? 1.17 : look.size * 1.75);
      if (style) {
        const matrix = placeTravelBag(this.matrix, this.models, style, model, frame, look.size, x, y, h, face,
          x - TRAILING_BAG * Math.cos(face), y - TRAILING_BAG * Math.sin(face), h, p.walking, false, key);
        this.bags.add(key, matrix, style);
        const e = matrix.elements;
        bag(key, e[12], -e[14], e[13] + 0.3);
      }
    }, id => this.bridge.add(id));
    this.bags.end();
    for (const { batch } of this.steps.values()) batch.end();
    this.shadows.update(this.crowds.values());
    for (const crowd of this.crowds.values()) crowd.end();
  }
}
