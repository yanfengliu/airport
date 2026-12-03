// A golf or ski bag off the odd-size claim is pulled away on its wheels in its owner's left hand,
// the arm held out and back as their own walk goes on, the bag trailing a little out from the hand:
// so it keeps clear of them every step, and while they stand with it, feet under their hips and on
// the floor; and a case carried in their other hand, the arm a little out, hangs along that side, at
// most touching them. Every grown-up traveller drawn is held to it (a child never has one: the party
// gives golf and ski bags to its grown-ups). The claim travellers' drawing puts each in the hand the
// party gave it, whichever was taken off first.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CASE_GRIP, CASE_SCALE, claimActor, handCaseMatrix } from '../src/render/dynamic/claim-case.ts';
import { ClaimTravellers } from '../src/render/dynamic/claim-travellers.ts';
import { TRAVELLERS } from '../src/render/dynamic/people-layer.ts';
import { claimPalm, withClaimMotions } from '../src/render/models/claim-motion.ts';
import { Crowd, outfitTable, placement } from '../src/render/models/library.ts';
import { CHECKED_STYLES, checkedBody, checkedGeometry, checkedStyle, ODD_MODELS } from '../src/render/models/luggage.ts';
import { ODD_KINDS, oddCaseId } from '../src/shared/odd-size.ts';
import { Sim } from '../src/sim/sim.ts';
import type { PassengerCase } from '../src/sim/terminal/baggage-claim.ts';
import { insideShape } from './helpers/inside.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { posedVertices } from './helpers/posed.ts';

const people = TRAVELLERS.map(([id]) => id);
const models = loadModelsFromDisk([...people, ...CHECKED_STYLES, ...Object.values(ODD_MODELS)]);
const airport = new Sim(loadLayoutFromDisk(), { seed: 7, startTime: 8 * 3600, people: true }).terminals!;
const belt = airport.fittings.carousels.findIndex(c => c.track), c = airport.fittings.carousels[belt];
/** How far into a bag a person may come and still only be touching it: their clothes, or the bag, giving that much (m). */
const TOUCH = 0.02;
/** The arm holding each hand's bag: its upper arm, forearm and hand. */
const ARM = [[7, 8, 9], [11, 12, 13]];
/** A case of each checked style, by its id. */
const cases = CHECKED_STYLES.map(style => { for (let id = 1; ; id++) if (checkedStyle(id) === style) return id; });

describe.each(people)('a golf or ski bag pulled away by %s', who => {
  it('keeps clear of them walking and standing, and so does a case carried in the other hand', () => {
    const model = withClaimMotions(models.get(who)!), poses = model.info.poses!;
    const stride = model.info.stride ?? 1.4, inverse = new THREE.Matrix4(), local = new THREE.Vector3();
    // A case or bag of each kind in turn; lifted off at 1.25 s, looked at long after, so the walker is at their party's place.
    const held = (id: number, side: number) => ({ id, member: 0, side, carousel: belt, contactPhase: 0.3, reachAt: 0, contactAt: 0.55, liftedAt: 1.25 });
    const steps = [...Array.from({ length: poses.walk[1] }, (_, k) => [true, (k + 0.5) / poses.walk[1] * stride] as const), [false, 0] as const];
    const through: string[] = [];
    for (const [k, kind] of ODD_KINDS.entries()) for (const pulling of [1, 2]) {
      // The bag alone, the right hand free; and the bag with a case in the right hand.
      const odd = held(oddCaseId(300 + k, kind), 0), things = pulling === 2 ? [odd, held(cases[(k * 3 + pulling) % cases.length], 1)] : [odd];
      for (const [walking, walked] of steps) {
        const walker = claimActor(model, odd, c, 5, 0, 0, 0, 0.4, 1, walked, 0, checkedBody(models, odd.id), walking, pulling);
        const what = `${kind}${pulling === 2 ? ' and a case' : ''} ${walking ? `walking, frame ${walker.frame}` : 'standing'}`;
        expect(walker.pull, what).toBe(1);
        const body = placement(new THREE.Matrix4(), walker.x, walker.y, walker.h, walker.face, 1, 1, 1);
        for (const item of things) {
          const shape = checkedGeometry(models, item.id)!;
          inverse.copy(handCaseMatrix(new THREE.Matrix4(), model, walker, item, c, 1, 5, item.side, checkedBody(models, item.id))).invert();
          // Every vertex of them, but the arm that holds it, outside it, or touching it: no more than 2 cm in, as far as a coat or a soft bag gives.
          const into = posedVertices(model, walker.frame, body, ARM[item.side]).filter(v => insideShape(shape, local.copy(v.at).applyMatrix4(inverse), TOUCH / (item === odd ? 1 : CASE_SCALE)));
          if (into.length) through.push(`${what}: ${item === odd ? kind : checkedStyle(item.id)} through ${into.length} of them, bones ${[...new Set(into.map(v => v.bone))]}`);
        }
      }
    }
    expect(through).toEqual([]);
  });
});

describe.each(people)('%s standing with a golf or ski bag', who => {
  it('stands on the floor, feet under the hips, with a case in the other hand or not', () => {
    const model = withClaimMotions(models.get(who)!), poses = model.info.poses!, still = new THREE.Matrix4();
    for (const clip of ['pullStand', 'pullCarryStand']) for (let f = poses[clip][0]; f < poses[clip][0] + poses[clip][1]; f++) {
      const feet = posedVertices(model, f, still).filter(v => [16, 17, 20, 21].includes(v.bone)).map(v => v.at.y);
      expect(Math.abs(Math.min(...feet)), `${clip} frame ${f}`).toBeLessThan(0.001);
    }
  });
});

describe('the claim travellers\' drawing', () => {
  it('pulls a golf or ski bag in the hand the party gave it and carries a case in the other, whichever came off first', () => {
    const who = 'traveller-92f20c', model = withClaimMotions(models.get(who)!), poses = model.info.poses!;
    const travellers = new ClaimTravellers(models), group = new THREE.Group(), crowd = new Crowd(model, 2, outfitTable(models.get(who)!, false, 1));
    travellers.install(group);
    const taken = (id: number, side: number, at: number): PassengerCase => ({ id, member: 0, side, carousel: belt, contactPhase: 0.3, reachAt: at, contactAt: at + 0.55, liftedAt: at + 1.25 });
    const golf = oddCaseId(301, 'golf-bag'), other = cases[1], matrix = new THREE.Matrix4(), body = new THREE.Matrix4();
    for (const owned of [[taken(other, 1, 0), taken(golf, 0, 20)], [taken(golf, 0, 0), taken(other, 1, 20)]]) for (const walking of [true, false]) {
      const what = `${owned[0].id === golf ? 'the golf bag' : 'the case'} first, ${walking ? 'walking' : 'standing'}`;
      crowd.begin(); travellers.begin();
      expect(travellers.draw(owned, 0, crowd, airport.fittings, 40, 5, 0, 0, 0.4, 1, walking, 1, 0.7, 0), what).toBe(true);
      crowd.end(); travellers.end();
      // Pulling with the one hand and carrying with the other, walking or standing.
      const frame = crowd.look.getX(0), [first, count] = walking ? poses.pullCarry : poses.pullCarryStand;
      expect(frame >= first && frame < first + count, `${what}: frame ${frame}`).toBe(true);
      crowd.mesh.getMatrixAt(0, body);
      // Each by its handle in the hand it was given: the golf bag in hand 0, the case in hand 1.
      for (const item of owned) {
        const mesh = group.children.flatMap(g => g.children).find(m => (m as THREE.InstancedMesh).userData.caseIds?.includes(item.id)) as THREE.InstancedMesh;
        mesh.getMatrixAt(mesh.userData.caseIds.indexOf(item.id), matrix);
        const grip = CASE_GRIP.clone().applyMatrix4(matrix);
        for (const hand of [0, 1]) {
          const palm = claimPalm(model, frame, hand, new THREE.Vector3()).applyMatrix4(body), apart = grip.distanceTo(palm);
          if (hand === item.side) expect(apart, `${what}: ${item.id === golf ? 'golf bag' : 'case'} in hand ${hand}`).toBeLessThan(0.01);
          else expect(apart, `${what}: ${item.id === golf ? 'golf bag' : 'case'} not in hand ${hand}`).toBeGreaterThan(0.2);
        }
      }
    }
  });
});
