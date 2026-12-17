import {describe,expect,it} from 'vitest';
import {InstancedMesh,Matrix4,Vector3,type Group} from 'three';
import {loadModelsFromDisk} from './helpers/models.ts';
import {loadLayoutFromDisk} from './helpers/layout.ts';
import {insideShape} from './helpers/inside.ts';
import {posedVertices} from './helpers/posed.ts';
import {Sim} from '../src/sim/sim.ts';
import {People, ROLE} from '../src/sim/terminal/people.ts';
import {FLOOR} from '../src/sim/terminal/plan.ts';
import {checkedStyle, CHECKED_STYLES, LuggageBatches, luggageModel, personalStyle, travelModel, walkingGeometry} from '../src/render/models/luggage.ts';
import {placeTravelBag, travelClip} from '../src/render/dynamic/travel-bag.ts';
import {CHILD, CREW, PeopleLayer, TRAVELLERS} from '../src/render/dynamic/people-layer.ts';
import {claimPalm, withClaimMotions} from '../src/render/models/claim-motion.ts';
import {placement, type Model} from '../src/render/models/library.ts';

it('retains the incoming receipt at bag drop and clears it when a party slot is recycled',()=>{
  const sim=new Sim(loadLayoutFromDisk(),{seed:7,startTime:28800,people:true}),terminal=sim.terminals!;
  const visit=[...sim.airside.book.visits.values()].find(v=>terminal.plan.checkin.has(v.rotation.airline))!;
  const desk=terminal.plan.checkin.get(visit.rotation.airline)![0],way=terminal.plan.places.find(p=>p.kind==='curb')!;
  terminal['enterAt'](visit,2,2,way,desk);
  const [person,ids]=[...terminal.people.departureCases.entries()].at(-1)!;
  expect(ids).toHaveLength(2);expect(new Set(ids).size).toBe(2);
  terminal['onServed'](person,terminal['queueAt'](desk),0);
  expect(terminal.recentCheckinCases().slice(-2).map(c=>c.id)).toEqual(ids);
  expect(terminal.people.departureCases.has(person)).toBe(false);
  terminal['enterAt'](visit,1,1,way,desk);
  const [slot,stored]=[...terminal.people.departureCases.entries()].at(-1)!;
  expect(stored[0]).toBeGreaterThan(ids[1]);
  terminal.people.remove(slot);
  expect(terminal.people.departureCases.has(slot)).toBe(false);
});

// Everyone the people layer draws with a bag of their own holds it in their right hand as they walk,
// run or stand about: one on wheels pulled on them behind, the arm out and back, trailing out to the
// side of the hand; one without carried at the side by its handle, standing with the feet under the
// hips. It keeps clear of them, and a bag on wheels stays on them on the floor, leaning back as a bag
// on two wheels must to roll. Grown-up travellers and children have cabin bags and, before bag drop,
// checked ones; crew their flight cases. Nobody runs with a checked bag.
const HOLDERS = [...TRAVELLERS.map(([id]) => id), CHILD, ...CREW];
const CABIN = [...new Set(Array.from({length: 64}, (_, k) => personalStyle(k + 1)))];

it('seats each pull bar at the shell without shortening the fixed carry loops or the walking handle', () => {
  const models = loadModelsFromDisk(CABIN);
  expect(CABIN.length).toBeGreaterThanOrEqual(3);
  for (const id of CABIN) {
    const source = models.get(id)!, model = travelModel(models, id, -1)!;
    const { grip, pull, box } = model.info;
    const closed = model.geometry.attributes.position, open = walkingGeometry(model).attributes.position;
    const moving = new Set<number>();
    for (let r = 0; r < pull!.ranges.length; r += 2) {
      const [start, count] = pull!.ranges.slice(r, r + 2);
      for (let i = start; i < start + count; i++) moving.add(i);
    }
    let bar = 0, roof = 0, height = 0, fixed = 0;
    const k = box[3] / source.info.box[3];
    for (let i = 0; i < closed.count; i++) {
      if (moving.has(i)) {
        bar = Math.max(bar, closed.getY(i));
        height = Math.max(height, open.getY(i));
      } else {
        if (closed.getX(i) > 0.1) roof = Math.max(roof, closed.getY(i));
        const y = source.geometry.attributes.position.getY(i) * k;
        // Leave the wheel assemblies unchanged.
        if (y <= 0.068) fixed = Math.max(fixed, Math.abs(closed.getY(i) - y));
      }
    }
    expect(fixed, id).toBeLessThan(1e-6);
    expect(box[4], id).toBeCloseTo(source.info.size[1] * k, 5);
    expect(bar, id).toBeLessThanOrEqual(box[4] + 1e-6);
    expect(roof, id).toBeGreaterThan(0.39);
    expect(bar, id).toBeCloseTo(grip![1], 5);
    expect(bar - roof, id).toBeGreaterThan(0.03);
    expect(bar - roof, id).toBeLessThan(0.041);
    expect(height, id).toBeCloseTo(pulledOut(model).y, 5);
    expect(height, id).toBeGreaterThan(0.96);
  }
});

it('slides the telescoping handle of each cabin roller independently, including when the batch grows', () => {
  const models = loadModelsFromDisk(CABIN);
  const batches = new LuggageBatches(models, 'steps', 1, 'cabin');
  const progress = [0, 0.18, 0.8, 1];
  for (const id of CABIN) {
    for (const [i, amount] of progress.entries()) batches.add(-1 - i, new Matrix4(), id, amount);
    const mesh = batches.group.children.find(m => m.userData.modelId === id) as InstancedMesh;
    const { retract, position, pullSlide } = mesh.geometry.attributes;
    const model = travelModel(models, id, -1)!;
    const pulled = walkingGeometry(model).attributes.position;
    const closed = model.geometry.attributes.position;
    expect(mesh.count).toBe(4);
    for (const [i, amount] of progress.entries()) {
      let high = -Infinity, error = 0;
      for (let j = 0; j < position.count; j++) {
        const y = position.getY(j) + pullSlide.getX(j) * retract.getX(i);
        error = Math.max(error, Math.abs(y - ((1 - amount) * pulled.getY(j) + amount * closed.getY(j))));
        high = Math.max(high, y);
      }
      expect(error).toBeLessThan(1e-6);
      if (amount === 1) expect(high).toBeLessThan(0.56);
      if (!amount) expect(high).toBeGreaterThan(0.96);
    }
  }
});
const holding = loadModelsFromDisk([...HOLDERS, ...CHECKED_STYLES, ...CABIN, 'pilot-flight-case']);
/** The bags each may have, and whether checked. */
const bagsOf = (who: string): [string, boolean][] => CREW.includes(who) ? [['pilot-flight-case', false]]
  : [...CABIN.map((s): [string, boolean] => [s, false]), ...CHECKED_STYLES.map((s): [string, boolean] => [s, true])];
/** How far into a bag a person may come and still only be touching it (m). */
const TOUCH = 0.02;
/** Where a bag is held, its handle pulled out: its grip moved on as far as the walking shape moved the end of the handle. */
function pulledOut(model: Model): Vector3 {
  const grip = new Vector3(...model.info.grip!), pull = model.info.pull;
  if (!pull) return grip;
  const axis = pull.axis === 'x' ? 0 : 1, before = model.geometry.getAttribute('position'), after = walkingGeometry(model).getAttribute('position');
  let end = -Infinity, moved = -Infinity;
  for (let r = 0; r < pull.ranges.length; r += 2) for (let i = pull.ranges[r]; i < pull.ranges[r] + pull.ranges[r + 1]; i++) {
    end = Math.max(end, before.getComponent(i, axis)); moved = Math.max(moved, after.getComponent(i, axis));
  }
  return grip.setComponent(axis, grip.getComponent(axis) + moved - end);
}

it('fits the whole cabin case in a sizer without shrinking checked luggage or the crew case', () => {
  expect(CABIN.length).toBeGreaterThan(2);
  const batches = new LuggageBatches(holding, 'size-check', 1, 'personal');
  for (const style of CABIN) {
    const original = holding.get(style)!, checked = travelModel(holding, style, 24)!;
    const carry = travelModel(holding, style, -24)!;
    expect(checked).toBe(original);
    expect(carry).not.toBe(checked);
    expect(travelModel(holding, style, -25)).toBe(carry);
    const size = carry.geometry.boundingBox!.getSize(new Vector3());
    expect(size.x).toBeLessThanOrEqual(0.35);
    expect(size.y).toBeLessThanOrEqual(0.56);
    expect(size.z).toBeLessThanOrEqual(0.23);
    expect(size.y).toBeGreaterThan(0.48);
    expect(checked.info.size[1]).toBeGreaterThan(0.62);
    expect(pulledOut(carry).distanceTo(pulledOut(checked))).toBeLessThan(0.0001);
    batches.begin();
    for (const key of [24, -24, -25]) batches.add(key, new Matrix4(), style);
    batches.end();
    const live = (batches.group.children as InstancedMesh[]).filter(m => m.count);
    expect(live).toHaveLength(2);
    expect(live.find(m => m.count === 1)!.geometry).toBe(walkingGeometry(checked));
    expect(live.find(m => m.count === 2)!.geometry).toBe(walkingGeometry(carry));
  }
  expect(travelModel(holding, 'pilot-flight-case', -24)).toBe(holding.get('pilot-flight-case'));
});

it('pulls the handle of a bag on wheels out to a carry-on\'s, about a metre from its wheels, its tubes still running down into the case', () => {
  for (const model of [...holding.values(), ...CABIN.map(id => travelModel(holding, id, -1)!)]) {
    const { id, pull } = model.info;
    if (!pull) continue;
    const axis = pull.axis === 'x' ? 0 : 1, xyz = walkingGeometry(model).getAttribute('position'), handle = new Set<number>();
    for (let r = 0; r < pull.ranges.length; r += 2) for (let i = pull.ranges[r]; i < pull.ranges[r] + pull.ranges[r + 1]; i++) handle.add(i);
    let caseEnd = -Infinity, handleFoot = Infinity, lowest = Infinity;
    for (let i = 0; i < xyz.count; i++) {
      const at = xyz.getComponent(i, axis);
      if (handle.has(i)) handleFoot = Math.min(handleFoot, at); else caseEnd = Math.max(caseEnd, at);
      lowest = Math.min(lowest, at);
    }
    expect(handleFoot, `${id}: the handle into its case`).toBeLessThan(caseEnd);
    // Stood upright, or the duffel, whose handle is at one end with its wheels at the other, on its end.
    const reach = pulledOut(model).getComponent(axis) - lowest;
    expect(reach, `${id}: its grip from its wheels`).toBeGreaterThan(0.95);
    expect(reach, `${id}: its grip from its wheels`).toBeLessThan(1.05);
  }
});

it('draws no one holding a bag with no handle, which stands beside them', () => {
  const spinner = loadModelsFromDisk(['spinner-suitcase-1a55f1']);
  for (const style of [...CHECKED_STYLES, ...CABIN]) for (const walking of [true, false]) expect(travelClip(spinner, style, false, walking, false), style).toBeUndefined();
});

describe.each(HOLDERS)('%s with a bag of their own', who => {
  it('holds it by its handle in the right hand, clear of them, a bag on wheels on them on the floor, walking, running or standing', () => {
    const model = withClaimMotions(holding.get(who)!), poses = model.info.poses!, face = 0.7, floor = 0.6;
    const body = placement(new Matrix4(), 3, 2, floor, face, 1, 1, 1), bag = new Matrix4(), inverse = new Matrix4(), local = new Vector3(), v = new Vector3();
    // Walking running, walking, standing (running or not): pulled, or carried, and a checked bag never run with.
    const drawn = new Map<string, Set<string>>();
    for (const [style, checked] of bagsOf(who)) {
      const clips = [[true, true], [true, false], [false, true], [false, false]].map(([walking, running]) => travelClip(holding, style, checked, walking, running)!);
      expect(clips, `${style}${checked ? ', checked' : ''}`).toEqual(luggageModel(holding, style)!.info.pull
        ? [checked ? 'pullRight' : 'pullRightRun', 'pullRight', 'pullRightIdle', 'pullRightIdle'] : ['carryRight', 'carryRight', 'carryRightIdle', 'carryRightIdle']);
      for (const clip of clips) drawn.set(clip, (drawn.get(clip) ?? new Set()).add(style));
    }
    const through: string[] = [];
    for (const [clip, styles] of drawn) {
      const [first, count] = poses[clip];
      for (let f = first; f < first + count; f++) {
        // Every vertex of them but the arm that holds it.
        const vertices = posedVertices(model, f, body, [11, 12, 13]), palm = claimPalm(model, f, 1, new Vector3()).applyMatrix4(body);
        for (const style of styles) {
          const bagModel = luggageModel(holding, style)!, shape = walkingGeometry(bagModel), xyz = shape.getAttribute('position'), what = `${style} in ${clip} frame ${f - first}`;
          placeTravelBag(bag, holding, style, model, f, 1, 3, 2, floor, face, 0, 0, floor, !clip.endsWith('Idle'), false);
          const grip = pulledOut(bagModel).applyMatrix4(bag);
          expect(grip.distanceTo(palm), `${what}: its handle in the hand`).toBeLessThan(0.002);
          let low = new Vector3(0, Infinity, 0);
          for (let i = 0; i < xyz.count; i++) if (v.fromBufferAttribute(xyz, i).applyMatrix4(bag).y < low.y) low = v.clone();
          if (bagModel.info.pull) {
            expect(Math.abs(low.y - floor), `${what}: on its wheels on the floor`).toBeLessThan(0.002);
            const lean = Math.atan2(Math.hypot(grip.x - low.x, grip.z - low.z), grip.y - low.y) * 180 / Math.PI;
            expect(lean, `${what}: leaning back on its wheels`).toBeGreaterThan(10);
          } else expect(low.y, `${what}: off the floor`).toBeGreaterThan(floor);
          inverse.copy(bag).invert();
          const into = vertices.filter(p => insideShape(shape, local.copy(p.at).applyMatrix4(inverse), TOUCH));
          if (into.length) through.push(`${what}: through ${into.length} of them, bones ${[...new Set(into.map(p => p.bone))]}`);
        }
        // Stood still with a bag carried, on the floor with the feet under the hips.
        if (clip === 'carryRightIdle') {
          const feet = posedVertices(model, f, new Matrix4()).filter(p => [16, 17, 20, 21].includes(p.bone)).map(p => p.at.y);
          expect(Math.abs(Math.min(...feet)), `${clip} frame ${f - first}: feet on the floor`).toBeLessThan(0.001);
        }
      }
    }
    expect(through).toEqual([]);
  });
});

it('draws travellers walking, running and standing, and crew walking, in the people layer with their bag in hand, a run timed to its stride', () => {
  const people = new People(8, [], () => 0), layer = new PeopleLayer(16, holding);
  // Each moved east the step before (the simulation's step is half a second), or not: walking, running,
  // standing, hurrying to bag drop with a checked case, which they walk with, and crew walking.
  const receipt = Array.from({length: 200}, (_, k) => k + 1).find(k => checkedStyle(k) === 'checked-trunk-suitcase')!;
  const cast = ([[ROLE.passenger, 0.7, 'pullRight'], [ROLE.passenger, 1.5, 'pullRightRun'], [ROLE.passenger, 0, 'pullRightIdle'], [ROLE.passenger, 1.5, 'pullRight', receipt], [ROLE.crew, 0.7, 'pullRight']] as const).map(([role, step, clip, checked], i) => {
    const id = people.add(role, FLOOR.landside, i * 3, 2, 1.4, 0, 0), key = checked ?? -(people.serial[id] * 8 + 1);
    people.px[id] = people.x[id] - step;
    if (checked) { people.departureCases.set(id, [checked]); people.luggage[id] = 1; } else people.cabinLuggage[id] = 1;
    return {id, clip, key, style: checked ? checkedStyle(checked) : personalStyle(key, role === ROLE.crew)};
  });
  const at = new Matrix4();
  /** The crowd instance that draws `id`, found where they stand, and the frame it is drawn in. */
  const drawnAs = (id: number) => {
    const crowds = layer.group.children.filter((m): m is InstancedMesh => m instanceof InstancedMesh && m.name.startsWith('crowd-') && m.count > 0);
    const found = crowds.flatMap(m => Array.from({length: m.count}, (_, i) => ({m, i}))).filter(({m, i}) => { m.getMatrixAt(i, at); return Math.abs(at.elements[12] - people.x[id]) < 0.01; });
    expect(found).toHaveLength(1);
    const {m, i} = found[0];
    m.getMatrixAt(i, at);
    return {model: withClaimMotions(holding.get(m.name.slice('crowd-'.length))!), frame: Math.round(m.geometry.getAttribute('look').getX(i)), body: at.clone()};
  };
  layer.update(people, 1, 50, 4, 2);
  const bags = (layer.group.getObjectByName('luggage-batches') as Group).children as InstancedMesh[];
  const first = new Map<number, number>();
  for (const {id, clip, key, style} of cast) {
    const what = `${people.role[id] === ROLE.crew ? 'crew' : 'traveller'} in ${clip} with ${style}${key > 0 ? ', checked' : ''}`, {model, frame, body} = drawnAs(id);
    const [start, count] = model.info.poses![clip];
    expect(frame - start, `${what}: drawn in its clip`).toBeGreaterThanOrEqual(0);
    expect(frame - start, `${what}: drawn in its clip`).toBeLessThan(count);
    const palm = claimPalm(model, frame, 1, new Vector3()).applyMatrix4(body);
    const mesh = bags.find(b => (b.userData.caseIds as number[]).slice(0, b.count).includes(key))!;
    expect(mesh?.userData.modelId, what).toBe(style);
    mesh.getMatrixAt((mesh.userData.caseIds as number[]).indexOf(key), at);
    expect(pulledOut(holding.get(style)!).applyMatrix4(at).distanceTo(palm), `${what}: its handle in the hand`).toBeLessThan(0.002);
    first.set(id, frame);
  }
  // A quarter of a stride on, a quarter of the way through the clip: a run timed to the run's stride and
  // a walk to the walk's, at the size they are drawn, so that a planted foot stays planted.
  for (const {id, clip} of cast) if (clip !== 'pullRightIdle') {
    const {model, body} = drawnAs(id), stride = clip === 'pullRightRun' ? model.info.runStride! : model.info.stride!;
    expect(stride).toBeGreaterThan(0.5);
    const on = stride * body.getMaxScaleOnAxis() / 4;
    people.x[id] += on; people.px[id] += on;
  }
  layer.update(people, 1, 50, 4, 2);
  for (const {id, clip} of cast) if (clip !== 'pullRightIdle') {
    const {model, frame} = drawnAs(id), count = model.info.poses![clip][1], quarter = count / 4;
    const advance = ((frame - first.get(id)!) % count + count) % count;
    expect(Math.abs(advance - quarter), `${clip}: frames on for a quarter stride`).toBeLessThanOrEqual(1);
  }
});

it('retains receipt-to-mesh identity across a draw reorder and capacity growth',()=>{
  const models=loadModelsFromDisk(CHECKED_STYLES),renderer=new LuggageBatches(models,'sample',1);
  const matrix=new Matrix4(),ids=Array.from({length:80},(_,i)=>i+1);
  for(const keys of [ids,[...ids].reverse(),ids.slice(0,5)]){
    renderer.begin();for(const id of keys)renderer.add(id,matrix);renderer.end();
    const drawn=renderer.group.children.flatMap(mesh=>mesh.userData.caseIds.map((id:number)=>{
      expect(mesh.userData.modelId).toBe(checkedStyle(id));return id;
    }));
    expect(drawn.sort((a,b)=>a-b)).toEqual([...keys].sort((a,b)=>a-b));
  }
});
