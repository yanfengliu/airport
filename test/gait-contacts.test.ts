import { expect, it } from 'vitest';
import { Matrix4, Vector3, type Material } from 'three';
import { loadModelsFromDisk } from './helpers/models.ts';
import { GroundTracks, WalkingCrowd } from '../src/render/dynamic/gait-crowd.ts';
import { type GroundSample } from '../src/render/dynamic/gait-motion.ts';
import { PartyMemberStore, type MemberPose } from '../src/render/dynamic/party-members.ts';
import { FootShadows, RollerShadows } from '../src/render/dynamic/foot-shadows.ts';
import { placeTravelBag } from '../src/render/dynamic/travel-bag.ts';
import { CabinRig, readBone } from '../src/render/models/cabin-rig.ts';
import { claimPalm, withClaimMotions } from '../src/render/models/claim-motion.ts';
import { travellerFace } from '../src/render/models/traveller-face.ts';
import { outfitTable, type Model } from '../src/render/models/library.ts';
import { CHECKED_STYLES, personalStyle, pulledGrip, travelModel, walkingGeometry } from '../src/render/models/luggage.ts';
import { carryOnKey } from '../src/sim/terminal/inspect.ts';

const name = 'traveller-92f20c';
const models = loadModelsFromDisk([name, ...CHECKED_STYLES]);
const model = withClaimMotions(models.get(name)!, 'adult');
const outfits = outfitTable(model, false, 7);
const stride = model.info.bones! * 12, key = carryOnKey(1819, 0);
const sample = (time: number): GroundSample => ({
  clip: 'pullRight', phase: .12, time, face: 0, speed: 1.32, size: 1, walking: true,
  running: false, key, stride: 1, x: 1.32 * time, y: 0,
});

function draw(crowd: WalkingCrowd, p: GroundSample): Model {
  crowd.begin();
  const frame = crowd.pose(p.clip)[0];
  crowd.gait(p, frame, 1);
  crowd.add(p.x, p.y, 0, p.face, frame, 0);
  crowd.prepare();
  crowd.end();
  return crowd.liveRows!;
}

it('keeps special motions intact among live walkers through texture growth and a return to the atlas', () => {
  const crowd = new WalkingCrowd(model, 70, outfits);
  const shader = { uniforms: {} as Record<string, { value: unknown }>,
    vertexShader: '#include <common>\n#include <begin_vertex>', fragmentShader: '' };
  (crowd.mesh.material as Material).onBeforeCompile(shader as never, {} as never);
  expect(shader.vertexShader).toContain('gl_InstanceID');
  const previous = shader.uniforms.uPoses.value;
  const [pickup] = crowd.pose('pickup');
  const fixed = model.poses!.slice(stride * pickup, stride * (pickup + 1));
  crowd.begin();
  for (let i = 0; i < 70; i++) {
    if (i % 5 === 0) crowd.gait({ ...sample(0), x: i, key: i }, pickup, 1);
    crowd.add(i, 0, 0, 0, pickup, 0);
  }
  crowd.prepare();
  crowd.end();
  const mixed = crowd.liveRows!.poses!;
  expect(mixed.length).toBe(stride * 70);
  expect(shader.uniforms.uPoses.value).not.toBe(previous);
  expect(crowd.model).toBe(model);
  for (const i of [1, 29, 43, 64, 69]) expect(mixed.slice(i * stride, (i + 1) * stride)).toEqual(fixed);
  expect(mixed.slice(0, stride)).not.toEqual(fixed);
  crowd.begin();
  crowd.add(0, 0, 0, 0, pickup, 0);
  crowd.prepare();
  crowd.end();
  expect(crowd.liveRows).toBeUndefined();
  expect(shader.uniforms.uPoses.value).toBe(previous);
});

it('retains the same step across detail switches and pause, then forgets an actor after a missed frame', () => {
  const tracks = new GroundTracks();
  const plain = new WalkingCrowd(model, 4, outfits, true, tracks);
  const detailed = new WalkingCrowd(travellerFace(model), 4, outfits, true, tracks);
  const control = new WalkingCrowd(model, 4, outfits);
  const portraitControl = new WalkingCrowd(detailed.model, 4, outfits);
  const legs = (m: Model) => m.poses!.slice(14 * 12, 22 * 12);
  for (let n = 0; n < 38; n++) {
    const p = sample(n / 60);
    const active = n > 10 && n < 26 ? detailed : plain;
    tracks.begin();
    // The higher detail shoe has its own heel and toe geometry.
    const ordinary = draw(control, p), portrait = draw(portraitControl, p);
    const expected = legs(active === plain ? ordinary : portrait);
    expect(legs(draw(active, p))).toEqual(expected);
    expect(legs(draw(active, p))).toEqual(expected);
    tracks.end();
  }
  tracks.begin();
  tracks.end();
  tracks.begin();
  const p = sample(38 / 60);
  expect(legs(draw(plain, p))).toEqual(legs(draw(new WalkingCrowd(model, 4, outfits), p)));
  tracks.end();
});

it('puts foot and wheel shadows under the actual shoes and case, with the palm on the handle', () => {
  const crowd = new WalkingCrowd(model, 4, outfits);
  const feet = new FootShadows(4), shadows = new RollerShadows(4);
  const style = personalStyle(key), roller = travelModel(models, style, key)!;
  const shell = walkingGeometry(roller).getAttribute('position');
  const { position, bone } = model.geometry.attributes;
  const actor = new Matrix4(), bag = new Matrix4(), patch = new Matrix4(), v = new Vector3();
  const rig = new CabinRig(model);
  let contact = 0, lift = 0, worst = 0, slide = 0;
  const mark = new Map<number, Vector3>();
  for (let n = 0; n < 80; n++) {
    const p = sample(n / 60), live = draw(crowd, p);
    crowd.mesh.getMatrixAt(0, actor);
    feet.update([crowd]);
    const low = [Infinity, Infinity];
    for (const b of [16, 17, 20, 21]) readBone(live.poses!, b, rig.pose[b]);
    for (let i = 0; i < position.count; i++) {
      const b = bone.getX(i), side = b >= 20 ? 1 : 0;
      if (![16, 17, 20, 21].includes(b)) continue;
      v.fromBufferAttribute(position, i).applyMatrix4(rig.pose[b]).applyMatrix4(actor);
      low[side] = Math.min(low[side], v.y);
      if (v.y > .002) mark.delete(i);
      else if (mark.has(i)) slide = Math.max(slide, v.distanceTo(mark.get(i)!));
      else mark.set(i, v.clone());
    }
    for (const [i, attr] of ['leftSole', 'rightSole'].entries()) {
      const height = feet.mesh.geometry.getAttribute(attr).getZ(0);
      worst = Math.max(worst, Math.abs(height - low[i]));
      if (height > .025) lift++;
    }
    if (Math.abs(Math.min(...low)) < .001) contact++;
    placeTravelBag(bag, models, style, live, 0, 1, p.x, p.y, 0, 0, 0, 0, 0, true, false, key);
    const hand = claimPalm(live, 0, 1, new Vector3()).applyMatrix4(actor);
    const grip = pulledGrip(roller, new Vector3()).applyMatrix4(bag);
    worst = Math.max(worst, hand.distanceTo(grip));
    shadows.begin();
    shadows.add(roller, bag, 0);
    shadows.end();
    shadows.mesh.getMatrixAt(0, patch);
    patch.invert();
    let wheel = Infinity, offset = Infinity, left = Infinity, right = -Infinity;
    for (let i = 0; i < shell.count; i++) {
      v.fromBufferAttribute(shell, i).applyMatrix4(bag);
      const h = v.y;
      if (h > wheel + 1e-5) continue;
      v.applyMatrix4(patch);
      if (h < wheel - 1e-5) left = right = v.x;
      else { left = Math.min(left, v.x); right = Math.max(right, v.x); }
      if (h < wheel) {
        wheel = h;
        offset = Math.abs(v.z);
      }
    }
    worst = Math.max(worst, Math.abs(wheel));
    expect(offset).toBeLessThan(.018);
    // The tyre patches are centred at x = ±.24 in shadow coordinates.
    expect(Math.abs((left + right) / 2)).toBeLessThan(.01);
    expect(Math.abs((right - left) / 2 - .24)).toBeLessThan(.06);
  }
  expect(contact).toBe(80);
  expect(lift).toBeGreaterThan(15);
  expect(worst).toBeLessThan(.001);
  expect(slide).toBeLessThan(.003);
});

it('keeps a companion at the same place across display rates', () => {
  function walk(hz: number) {
    const store = new PartyMemberStore(2), pose = {} as MemberPose;
    const steps: Vector3[] = [];
    for (let n = 0; n < 4 * hz; n++) {
      const t = n / hz;
      store.step({ id: 0, member: 0, serial: 1805, size: 2, fresh: n === 0, now: t,
        goalX: t * 1.25, goalY: .55, targetFace: 0, partyHeading: 0, partySpeed: 1.25,
        partyWalking: true, abreast: 1, file: 0, constrained: false, lockFace: false }, pose);
      if (!(n % (hz / 30))) steps.push(new Vector3(pose.x, pose.y, pose.walked));
    }
    return steps;
  }
  const high = walk(120);
  for (const hz of [30, 60]) {
    expect(Math.max(...walk(hz).map((p, i) => p.distanceTo(high[i])))).toBeLessThan(.005);
  }
});

it('keeps both shoes joined to the shins while breaking into a run and slowing down', () => {
  const rig = new CabinRig(model), crowd = new WalkingCrowd(model, 1, outfits);
  const last = [new Vector3(), new Vector3()];
  let x = 0, jump = 0, gap = 0;
  for (let n = 0; n < 240; n++) {
    const run = n >= 60 && n < 150;
    const speed = run ? 2.6 : 1.3;
    const live = draw(crowd, { ...sample(n / 60), x, speed, running: run, clip: run ? 'pullRightRun' : 'pullRight' });
    for (const [i, b] of [16, 20].entries()) {
      const endpoint = rig.bind[b].clone().applyMatrix4(readBone(live.poses!, b - 1));
      const ankle = rig.bind[b].clone().applyMatrix4(readBone(live.poses!, b));
      gap = Math.max(gap, ankle.distanceTo(endpoint));
      ankle.x += x;
      if (n) jump = Math.max(jump, ankle.distanceTo(last[i]));
      last[i].copy(ankle);
    }
    x += speed / 60;
  }
  expect(gap).toBeLessThan(.001);
  expect(jump).toBeLessThan(.23);
});
