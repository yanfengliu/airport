import { Matrix4, Ray, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { CABIN_STAIRS, cabinOf } from '../src/shared/cabin.ts';
import { CONFIG } from '../src/sim/config.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';
import { seatRoute } from '../src/sim/terminal/cabin-route.ts';
import { TRAVELLERS, CHILD } from '../src/render/dynamic/people-layer.ts';
import { placeTravelBag } from '../src/render/dynamic/travel-bag.ts';
import { CabinActors } from '../src/render/dynamic/cabin-actors.ts';
import { FootShadows } from '../src/render/dynamic/foot-shadows.ts';
import { CabinParts } from '../src/render/models/cabin-seats.ts';
import { upperVestibule } from '../src/render/models/cabin-stairs.ts';
import { CabinRig } from '../src/render/models/cabin-rig.ts';
import { aisleHeadroom, aisleMotion, aisleStride } from '../src/render/models/aisle-motion.ts';
import { claimPalm, withClaimMotions } from '../src/render/models/claim-motion.ts';
import { personalStyle, pulledGrip, travelModel } from '../src/render/models/luggage.ts';
import { travellerFace } from '../src/render/models/traveller-face.ts';
import { posedVertices } from './helpers/posed.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const ids = [...TRAVELLERS.map(([id]) => id), CHILD];
const bags = [...new Set(Array.from({ length: 64 }, (_, i) => personalStyle(-i - 1)))];
const models = loadModelsFromDisk([...ids, ...bags]);

it('grows the live pose rows together and measures each new foot contact even at a reused index', () => {
  const actor = models.get(ids[0])!, rig = new CabinRig(actor);
  const crowd = new CabinActors(actor, 1, 40), shadows = new FootShadows(40);
  const before = actor.poses!.slice();
  const shoe = shadows.mesh.geometry.getAttribute('leftSole');
  for (const count of [1, 37, 2]) {
    crowd.begin();
    for (let i = 0; i < count; i++) {
      rig.sample(actor.info.poses!.stand[0]);
      for (const bone of [16, 17]) rig.pose[bone].elements[13] += (i + count) / 100;
      crowd.draw(rig.finish(), 0, 0, 0, 0, 0, 1);
    }
    crowd.end();
    shadows.update([], [crowd]);
    expect(shadows.mesh.count).toBe(count);
    const offset = actor.info.poses!.stand[0] * rig.result.length;
    for (let i = 0; i < count; i++) {
      const frame = crowd.look.getX(i);
      const k = 16 * 12 + 7;
      const delta = crowd.model.poses![frame * rig.result.length + k] - before[offset + k];
      expect(delta).toBeCloseTo((i + count) / 100);
      expect(shoe.getZ(i)).toBeCloseTo(delta, 2);
    }
  }
  expect(actor.poses).toEqual(before);
});

it.each(['base', 'dressed'])('keeps both shoulders between the armrests and a grounded roller clear of two successive strides (%s)', version => {
  const gap = CONFIG.turnaround.bridge;
  const half = Math.min(...Object.values(AIRCRAFT).flatMap(t => cabinOf(t).seats.map(s =>
    Math.abs(s.y - s.aisle) - s.width / 2)));
  const matrix = new Matrix4(), point = new Vector3();
  let width = 0, floor = 0, leading = 0, heel = 0, caseTail = 0, caseNose = Infinity, head = 0;
  for (const id of ids) {
    const source = withClaimMotions(models.get(id)!, id === CHILD ? 'child' : 'adult');
    const actor = version === 'dressed' ? travellerFace(source) : source;
    const rig = new CabinRig(actor);
    const { position, bone } = actor.geometry.attributes;
    const indices = [...new Set(actor.geometry.index!.array)];
    const foot = rig.bind[16].clone();
    const origin = new Vector3();
    for (const size of id === CHILD ? [1] : [0.94, 1.059]) {
      for (const style of id === CHILD ? [''] : ['', ...bags]) {
        const roller = style ? travelModel(models, style, -1)! : undefined;
        const [first, frames] = actor.info.poses![roller ? 'pullRight' : 'walk'];
        for (let i = 0; i <= 24; i++) {
          const frame = i === 24 ? actor.info.poses![roller ? 'pullRightIdle' : 'stand'][0] : first + i % frames;
          const phase = i / 24;
          const { pose } = aisleMotion(rig, frame, size, roller, matrix.identity(), 1, phase);
          let lowest = Infinity;
          for (const j of indices) {
            const k = 12 * bone.getX(j);
            const x = position.getX(j), y = position.getY(j), z = position.getZ(j);
            const u = size * (pose[k] * x + pose[k+1] * y + pose[k+2] * z + pose[k+3]);
            const h = size * (pose[k+4] * x + pose[k+5] * y + pose[k+6] * z + pose[k+7]);
            const v = size * (pose[k+8] * x + pose[k+9] * y + pose[k+10] * z + pose[k+11]);
            width = Math.max(width, Math.abs(u));
            lowest = Math.min(lowest, h);
            head = Math.max(head, h);
            if (h < 0.56) {
              leading = Math.max(leading, v);
              heel = Math.max(heel, -v);
            }
          }
          floor = Math.max(floor, Math.abs(lowest));
          if (i <= 12) {
            point.copy(foot).applyMatrix4(rig.pose[16]).multiplyScalar(size);
            point.z += phase * aisleStride(size) * (id === CHILD ? 0.76 : 1);
            if (!i) origin.copy(point);
            expect(point.distanceTo(origin), id).toBeLessThan(1e-5);
          }
          if (roller && !i) {
            roller.geometry.computeBoundingBox();
            const box = roller.geometry.boundingBox!.clone().applyMatrix4(matrix);
            width = Math.max(width, -box.min.x, box.max.x);
            floor = Math.max(floor, Math.abs(box.min.y));
            caseTail = Math.max(caseTail, -box.min.z);
            caseNose = Math.min(caseNose, -box.max.z);
          }
        }
      }
    }
  }
  expect(width).toBeLessThan(half - 0.008);
  expect(head).toBeLessThan(1.98);
  expect(floor).toBeLessThan(0.001);
  expect(caseNose - heel).toBeGreaterThan(0.025);
  expect(gap.rollerSpacing - caseTail - leading).toBeGreaterThan(0.025);
  expect(gap.fileSpacing - heel - leading).toBeGreaterThan(0.025);
});

it('tucks a high hat at the sill and stair lamp and eases upright between rows', () => {
  const matrix = new Matrix4(), point = new Vector3(), size = 1.059;
  const tall: string[] = [];
  for (const [id] of TRAVELLERS) {
    const actor = withClaimMotions(models.get(id)!, 'adult');
    const { position, bone } = actor.geometry.attributes;
    const hat = [...new Set(actor.geometry.index!.array)].filter(j => size * position.getY(j) > 1.98);
    if (!hat.length) continue;
    tall.push(id);
    const rig = new CabinRig(actor);
    const frame = actor.info.poses!.stand[0];
    for (const type of [AIRCRAFT.A21N, AIRCRAFT.A388]) {
      const seat = cabinOf(type).seats.at(-1)!;
      const route = seatRoute(type, 1, seat);
      const start = route.legs.at(-1)!.start;
      expect(aisleHeadroom(route, 0)).toBeLessThan(1.98);
      expect(aisleHeadroom(route, start + (seat.deck ? 0.55 : 0))).toBeLessThan(1.98);
      let previous = 0;
      for (let i = 0; i <= 150; i++) {
        const headroom = aisleHeadroom(route, start + i * CONFIG.turnaround.cabin.aisleSpeed / 60);
        aisleMotion(rig, frame, size, undefined, matrix.identity(), 1, 0, { headroom });
        const pitch = Math.atan2(rig.pose[5].elements[6], rig.pose[5].elements[5]);
        if (i) expect(Math.abs(previous - pitch), id).toBeLessThan(0.015);
        else expect(pitch, id).toBeGreaterThan(0.1);
        previous = pitch;
        let top = 0;
        for (const j of hat) {
          point.fromBufferAttribute(position, j).applyMatrix4(rig.pose[bone.getX(j)]);
          top = Math.max(top, size * point.y);
        }
        expect(top, id).toBeLessThan(headroom + 1e-5);
        const a = rig.joint(14), b = rig.joint(15), c = rig.joint(16);
        const bend = b.clone().sub(a).angleTo(c.clone().sub(b));
        expect(bend, id).toBeLessThan(0.47);
        if (i === 150) {
          expect(top, id).toBeGreaterThan(1.98);
          expect(bend, id).toBeLessThan(0.10);
          expect(pitch, id).toBeCloseTo(0, 5);
        }
      }
    }
  }
  expect(tall).toContain('winter-ski-traveller');
  expect(tall.length).toBeGreaterThan(1);
});

it('keeps the leading edge of the hat out from under the low A380 landing light', () => {
  const type = AIRCRAFT.A388, cabin = cabinOf(type), deck = cabin.decks[1];
  const top = new CabinParts();
  upperVestibule(top, cabin);
  const light = top.build().getAttribute('position');
  const actor = withClaimMotions(models.get('winter-ski-traveller')!, 'adult');
  const { bone, position } = actor.geometry.attributes;
  const crown = [...new Set(actor.geometry.index!.array)].filter(i => position.getY(i) > 1.75);
  const rig = new CabinRig(actor), matrix = new Matrix4(), point = new Vector3();
  const [first, frames] = actor.info.poses!.walk;
  for (const aisle of deck.aisles) {
    const seat = deck.seats.filter(s => s.aisle === aisle).at(-1)!;
    const route = seatRoute(type, 1, seat), last = route.legs.at(-1)!;
    let edge = Infinity, low = Infinity, gap = Infinity;
    for (let i = 0; i < light.count; i++) {
      if (Math.abs(light.getZ(i) + aisle) > 0.065) continue;
      edge = Math.min(edge, light.getX(i));
      low = Math.min(low, light.getY(i) - CABIN_STAIRS.rise);
    }
    expect(low).toBeCloseTo(1.983, 4);
    for (const size of [1.055, 1.059]) for (const direction of [1, -1]) for (let i = 0; i <= 90; i++) {
      const distance = last.start + i * CONFIG.turnaround.cabin.aisleSpeed / 60;
      const phase = (direction * distance / aisleStride(size) + 100) % 1;
      aisleMotion(rig, first + Math.floor(frames * phase), size, undefined, matrix.identity(), 1, phase,
        { headroom: aisleHeadroom(route, distance) });
      const x = last.x - (distance - last.start);
      for (const j of crown) {
        point.fromBufferAttribute(position, j).applyMatrix4(rig.pose[bone.getX(j)]);
        // Test the whole width of the brim, including the return towards the stairs.
        if (x - direction * size * point.z >= edge) gap = Math.min(gap, low - size * point.y);
      }
    }
    expect(Number.isFinite(gap)).toBe(true);
    expect(gap).toBeGreaterThan(0.008);
  }
});

it('takes weight on a bent knee, then straightens over a planted foot in the aisle', () => {
  // Normalized.mat, Walk/s0x8/i0/jointAngles/KneeAngles. Ten equal-weight
  // participants, 414 strides. Allow for the shorter return in a narrow aisle.
  const roller = travelModel(models, bags[0], -1)!;
  const matrix = new Matrix4();
  for (const [id] of TRAVELLERS) {
    const actor = withClaimMotions(models.get(id)!, 'adult'), rig = new CabinRig(actor);
    for (const bag of [undefined, roller]) {
      const [first, count] = actor.info.poses![bag ? 'pullRight' : 'walk'];
      const knee = (phase: number | undefined, hip: number) => {
        const frame = phase == null ? actor.info.poses![bag ? 'pullRightIdle' : 'stand'][0] : first + Math.floor(count * phase);
        aisleMotion(rig, frame, 1, bag, matrix.identity(), 1, phase);
        const a = rig.joint(hip), b = rig.joint(hip + 1), c = rig.joint(hip + 2);
        return (Math.atan2(b.z - a.z, a.y - b.y) - Math.atan2(c.z - b.z, b.y - c.y)) * 180 / Math.PI;
      };
      for (const hip of [14, 18]) {
        const at = (f: number) => knee((f + (hip === 14 ? 0 : 0.5)) % 1, hip);
        expect(at(0), id).toBeLessThan(10);
        expect(at(0.12), id).toBeGreaterThan(8);
        expect(at(0.12), id).toBeLessThan(16);
        expect(at(0.3), id).toBeLessThan(11);
        expect(at(0.75), id).toBeGreaterThan(40);
        expect(knee(undefined, hip), id).toBeLessThan(10);
      }
    }
  }
});

it('keeps both forearms and hands clear of the shirt when children walk and stop in the aisle', () => {
  const actor = withClaimMotions(models.get(CHILD)!, 'child'), rig = new CabinRig(actor);
  const index = actor.geometry.index!.array, { bone, slot } = actor.geometry.attributes;
  const shirt: [number, number, number][] = [];
  for (let i = 0; i < index.length; i += 3) {
    const face: [number, number, number] = [index[i], index[i + 1], index[i + 2]];
    if (face.every(j => bone.getX(j) < 4 && actor.info.parts![slot.getX(j)] === 'top')) shirt.push(face);
  }
  const limbs = [8, 9, 12, 13], checked = new Set<number>();
  const skin = [...new Set(index)].filter(j => limbs.includes(bone.getX(j)));
  const [first, count] = actor.info.poses!.walk;
  const matrix = new Matrix4(), ray = new Ray(), hit = new Vector3();
  let clearance = Infinity, jointError = 0, lengthError = 0;
  for (let i = 0; i <= count; i++) {
    const frame = i === count ? actor.info.poses!.stand[0] : first + i;
    const { pose } = aisleMotion(rig, frame, 1, undefined, matrix, 1, i / count);
    const points = posedVertices({ ...actor, poses: pose }, 0, matrix);
    for (let b = 6; b <= 13; b++) {
      const parent = b === 6 || b === 10 ? 3 : b - 1;
      const joint = rig.bind[b].clone().applyMatrix4(rig.pose[parent]);
      jointError = Math.max(jointError, joint.distanceTo(rig.joint(b)));
      const length = rig.bind[b].distanceTo(rig.bind[parent]);
      lengthError = Math.max(lengthError, Math.abs(rig.joint(b).distanceTo(rig.joint(parent)) - length));
    }
    // Probe from outside the shirt, so a hand completely hidden inside
    // still fails even when none of its edges cross the shirt surface.
    for (const j of skin) {
      const { at, bone } = points[j], side = bone < 10 ? 1 : -1;
      ray.origin.set(side, at.y, at.z);
      ray.direction.set(-side, 0, 0);
      for (const [a, b, c] of shirt) {
        if (!ray.intersectTriangle(points[a].at, points[b].at, points[c].at, false, hit)) continue;
        checked.add(bone);
        clearance = Math.min(clearance, side * (at.x - hit.x));
      }
    }
  }
  expect(checked).toEqual(new Set(limbs));
  expect(clearance).toBeGreaterThan(0.005);
  expect(jointError).toBeLessThan(1e-5);
  expect(lengthError).toBeLessThan(1e-5);
});

it('keeps free adult elbows, hands and bare forearms clear of torso layers in the aisle', () => {
  const roller = travelModel(models, bags[0], -1)!;
  const matrix = new Matrix4(), ray = new Ray(), hit = new Vector3();
  const cloth = new Set(['body', 'top', 'coat', 'Catalog cloth', 'bottom', 'belt', 'back']);
  let bare = 0;
  for (const [id] of TRAVELLERS) {
    const actor = withClaimMotions(models.get(id)!, 'adult'), rig = new CabinRig(actor);
    const index = actor.geometry.index!.array, { bone, slot } = actor.geometry.attributes;
    const part = (j: number) => actor.info.parts![slot.getX(j)];
    const skin = (j: number) => part(j) === 'hands' || part(j) === 'body';
    const active = [...new Set(index)];
    const torso: [number, number, number][] = [];
    for (let i = 0; i < index.length; i += 3) {
      const face: [number, number, number] = [index[i], index[i + 1], index[i + 2]];
      if (face.every(j => bone.getX(j) < 4 && cloth.has(part(j)))) torso.push(face);
    }
    for (const elbow of [8, 12]) {
      const side = elbow === 8 ? 1 : -1;
      const sleeved = active.some(j => bone.getX(j) === elbow && !skin(j));
      if (!sleeved) bare++;
      const exposed = active.filter(j => skin(j) &&
        (bone.getX(j) === elbow + 1 || (!sleeved && bone.getX(j) === elbow)));
      expect(exposed.length, id).toBeGreaterThan(0);
      let margin = Infinity;
      for (const bag of elbow === 8 ? [undefined, roller] : [undefined]) for (const size of [0.94, 1.059]) {
        const [first, count] = actor.info.poses![bag ? 'pullRight' : 'walk'];
        for (const phase of [0, 0.25, 0.5]) {
          const frame = first + Math.floor(phase * count);
          const { pose } = aisleMotion(rig, frame, size, bag, matrix.identity(), 1, phase);
          const points = posedVertices({ ...actor, poses: pose }, 0, matrix.identity());
          for (const p of [rig.joint(elbow), ...exposed.map(j => points[j].at)]) {
            ray.origin.set(side, p.y, p.z);
            ray.direction.set(-side, 0, 0);
            for (const [a, b, c] of torso) {
              const u = points[a].at, v = points[b].at, w = points[c].at;
              if (p.y < Math.min(u.y, v.y, w.y) || p.y > Math.max(u.y, v.y, w.y)) continue;
              if (!ray.intersectTriangle(u, v, w, false, hit) || side * hit.x <= 0) continue;
              margin = Math.min(margin, side * (p.x - hit.x));
            }
          }
        }
      }
      expect(Number.isFinite(margin), id).toBe(true);
      expect(margin, id).toBeGreaterThan(0.001);
    }
  }
  expect(bare).toBeGreaterThan(0);
});

it('lets each free hand swing opposite its shoe and lowers the palm when waiting', () => {
  const roller = travelModel(models, bags[0], -1)!;
  const matrix = new Matrix4();
  for (const [id] of TRAVELLERS) {
    const actor = withClaimMotions(models.get(id)!, 'adult');
    const rig = new CabinRig(actor);
    for (const size of [0.94, 1.059]) for (const bag of [undefined, roller]) {
      const [first, n] = actor.info.poses![bag ? 'pullRight' : 'walk'];
      for (const right of bag ? [0] : [0, 1]) {
        const joint = right ? 11 : 7;
        const sample = (phase?: number) => {
          const frame = phase == null ? actor.info.poses![bag ? 'pullRightIdle' : 'stand'][0] : first + Math.floor(n * phase);
          aisleMotion(rig, frame, size, bag, matrix.identity(), 1, phase);
          const shoulder = rig.joint(joint), elbow = rig.joint(joint + 1);
          const hand = rig.palms[right].clone().applyMatrix4(rig.pose[joint + 2]);
          const foot = rig.joint(right ? 20 : 16);
          const flex = elbow.clone().sub(shoulder).angleTo(hand.clone().sub(elbow));
          expect(flex, id).toBeGreaterThan(0.55);
          expect(flex, id).toBeLessThan(1.1);
          return { hand: hand.z * size, foot: foot.z * size, height: hand.y / shoulder.y };
        };
        const a = sample(0), b = sample(0.5), rest = sample();
        expect((a.hand - b.hand) * (a.foot - b.foot), id).toBeLessThan(0);
        expect(Math.abs(a.hand - b.hand), id).toBeGreaterThan(0.10);
        expect(Math.abs(rest.hand - (a.hand + b.hand) / 2), id).toBeLessThan(0.01);
        expect(rest.height, id).toBeLessThan(0.69);
      }
    }
  }
});

it('keeps the right hand on every telescoping handle through the turn from the bridge', () => {
  const matrix = new Matrix4(), grip = new Vector3(), hand = new Vector3();
  let error = 0;
  expect(bags.length).toBeGreaterThanOrEqual(3);
  for (const [id] of TRAVELLERS) {
    const actor = withClaimMotions(models.get(id)!, 'adult'), rig = new CabinRig(actor);
    for (const style of bags) for (const size of [0.94, 1.059]) for (const walk of [true, false]) {
      const bag = travelModel(models, style, -1)!;
      const [first, frames] = actor.info.poses![walk ? 'pullRight' : 'pullRightIdle'];
      const live = { ...actor, poses: rig.result };
      for (let i = 0; i <= 12; i++) {
        const frame = first + i % frames;
        placeTravelBag(matrix, models, style, actor, frame, size, 0, 0, 0, -Math.PI / 2, 0, 0, 0, walk, false, -1);
        const { retract } = aisleMotion(rig, frame, size, bag, matrix, i / 12);
        pulledGrip(bag, grip).lerp(new Vector3(...bag.info.grip!), retract).applyMatrix4(matrix);
        claimPalm(live, 0, 1, hand).multiplyScalar(size);
        error = Math.max(error, hand.distanceTo(grip));
      }
    }
  }
  expect(error).toBeLessThan(0.0001);
});

it('keeps the waistband behind the jacket on the bridge and down the aisle', () => {
  const ray = new Ray(), hit = new Vector3();
  const roller = travelModel(models, bags[0], -1)!;
  const tested: string[] = [];
  for (const [id] of TRAVELLERS) {
    const actor = withClaimMotions(models.get(id)!, 'adult'), rig = new CabinRig(actor);
    const { position, bone, slot } = actor.geometry.attributes;
    const parts = actor.info.parts!, index = actor.geometry.index!.array;
    const points = new Map<number, Vector3>();
    const faces: [number, number, number, boolean][] = [];
    let swings = false;
    for (let i = 0; i < index.length; i += 3) {
      const tri = [index[i], index[i + 1], index[i + 2]];
      const part = parts[slot.getX(tri[0])];
      if (part !== 'bottom' && part !== 'coat' && part !== 'Catalog cloth') continue;
      if (!tri.every(j => [0, 14, 18].includes(bone.getX(j)) && parts[slot.getX(j)] === part)) continue;
      if (part !== 'bottom' && tri.some(j => bone.getX(j) !== 0)) swings = true;
      for (const j of tri) if (!points.has(j)) points.set(j, new Vector3());
      faces.push([tri[0], tri[1], tri[2], part === 'bottom']);
    }
    // Short static jackets end at the hips. A swinging thigh still
    // needs room at this edge, including on a full bridge stride.
    if (!faces.some(f => !f[3]) || !faces.some(f => f[3])) continue;
    const heights = swings ? [-.06, -.03, 0, .03] : [-.102, -.096, -.09, -.06, -.03, 0, .03];
    let worst = -Infinity;
    for (const amount of swings ? [1] : [0, 1]) for (const bag of [undefined, roller]) for (let step = 0; step < 8; step++) {
      const [first, count] = actor.info.poses![bag ? 'pullRight' : 'walk'];
      const phase = step / 8;
      aisleMotion(rig, first + Math.floor(count * phase), 1, bag, new Matrix4(), amount, phase);
      const hip = rig.joint(0).y;
      for (const [j, v] of points) v.fromBufferAttribute(position, j).applyMatrix4(rig.pose[bone.getX(j)]);
      // Only rays that actually hit both layers count. The trousers
      // should remain fully visible below the moving edge of the coat.
      for (const side of [-1, 1]) for (const x of [-.12, -.09, -.06, .06, .09, .12]) {
        for (const dy of heights) {
          ray.origin.set(x, hip + dy, side);
          ray.direction.set(0, 0, -side);
          let jacket = -Infinity, trousers = -Infinity;
          for (const [a, b, c, bottom] of faces) {
            if (!ray.intersectTriangle(points.get(a)!, points.get(b)!, points.get(c)!, true, hit)) continue;
            if (bottom) trousers = Math.max(trousers, side * hit.z);
            else jacket = Math.max(jacket, side * hit.z);
          }
          if (jacket > 0) worst = Math.max(worst, trousers - jacket);
        }
      }
    }
    expect(Number.isFinite(worst), id).toBe(true);
    expect(worst, id).toBeLessThan(0);
    tested.push(id);
  }
  expect(tested).toContain('winter-ski-traveller');
  expect(tested).toContain('visitor-with-badge-1005a3');
  expect(tested).toContain('business-flyer');
  expect(tested).toContain('commuter-student');
  expect(tested.length).toBeGreaterThan(1);
});

it('keeps the sides of a tucked shirt below the coat as the wearer walks down the aisle', () => {
  const roller = travelModel(models, bags[0], -1)!;
  const ray = new Ray(), hit = new Vector3();
  const checked: string[] = [];
  for (const [id] of TRAVELLERS) {
    const actor = withClaimMotions(models.get(id)!, 'adult'), rig = new CabinRig(actor);
    const { position, bone, slot } = actor.geometry.attributes;
    const parts = actor.info.parts!, index = actor.geometry.index!.array;
    const points = new Map<number, Vector3>(), shirt = new Set<number>();
    const panels: [Vector3, Vector3, Vector3][] = [];
    const point = (i: number) => {
      if (!points.has(i)) points.set(i, new Vector3());
      return points.get(i)!;
    };
    for (let j = 0; j < index.length; j += 3) {
      const tri = [index[j], index[j + 1], index[j + 2]];
      if (!tri.every(i => [0, 1, 2, 3, 14, 18].includes(bone.getX(i)))) continue;
      if (tri.every(i => ['coat', 'Catalog cloth'].includes(parts[slot.getX(i)]))) {
        panels.push([point(tri[0]), point(tri[1]), point(tri[2])]);
      }
      for (const i of tri) {
        if (parts[slot.getX(i)] !== 'top' || position.getY(i) > 1.24 || Math.abs(position.getX(i)) < 0.05) continue;
        shirt.add(i);
        point(i);
      }
    }
    if (!panels.length || !shirt.size) continue;
    let worst = -Infinity, covered = 0;
    for (const size of [0.94, 1.059]) for (const bag of [undefined, roller]) for (let j = 0; j < 8; j++) {
      const [first, count] = actor.info.poses![bag ? 'pullRight' : 'walk'];
      const phase = j / 8;
      aisleMotion(rig, first + Math.floor(phase * count), size, bag, new Matrix4(), 1, phase);
      for (const [i, v] of points) v.fromBufferAttribute(position, i).applyMatrix4(rig.pose[bone.getX(i)]);
      for (const i of shirt) {
        // Only compare where this side of the coat actually exists.
        // A ray through the open centre can reach the back panel.
        const p = points.get(i)!;
        ray.direction.set(-p.x, 0, -p.z).normalize();
        ray.origin.copy(p).addScaledVector(ray.direction, -1);
        let closest = Infinity;
        for (const [a, b, c] of panels) {
          if (Math.min(a.y, b.y, c.y) > p.y || Math.max(a.y, b.y, c.y) < p.y) continue;
          if (ray.intersectTriangle(a, b, c, true, hit) && hit.x * p.x + hit.z * p.z > 0) {
            closest = Math.min(closest, hit.distanceTo(ray.origin));
          }
        }
        if (!Number.isFinite(closest)) continue;
        covered++;
        worst = Math.max(worst, closest - 1);
      }
    }
    expect(covered, id).toBeGreaterThan(shirt.size * 20);
    expect(worst, id).toBeLessThan(0);
    checked.push(id);
  }
  expect(checked).toContain('city-commuter-52a53f');
  expect(checked).toContain('vacation-tourist');
  expect(checked.length).toBeGreaterThan(6);
});
