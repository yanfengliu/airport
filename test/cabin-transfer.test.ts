import { Box3, Matrix4, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { cabinOf } from '../src/shared/cabin.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';
import { CHILD, TRAVELLERS } from '../src/render/dynamic/people-layer.ts';
import { withClaimMotions } from '../src/render/models/claim-motion.ts';
import { travellerFace } from '../src/render/models/traveller-face.ts';
import { aisleMotion } from '../src/render/models/aisle-motion.ts';
import { CabinRig, ease } from '../src/render/models/cabin-rig.ts';
import { rowSample, withCabinMotion } from '../src/render/models/cabin-motion.ts';
import { placement } from '../src/render/models/library.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { posedVertices } from './helpers/posed.ts';
import { cabinPassenger } from '../src/render/models/cabin-pose.ts';
import { CabinActors } from '../src/render/dynamic/cabin-actors.ts';
import { FootShadows } from '../src/render/dynamic/foot-shadows.ts';

it.each(['base', 'dressed'])('meets the exact first row pose and keeps shoe contact across mixed live and fitted frames (%s)', version => {
  const ids = [...TRAVELLERS.map(([id]) => id), CHILD];
  const models = loadModelsFromDisk(ids);
  const seats = [cabinOf(AIRCRAFT.A21N).seats.at(-1)!, cabinOf(AIRCRAFT.B789).seats[0]];
  const shadows = new FootShadows(8);
  const identity = new Matrix4();
  let samples = 0;
  for (const id of ids) {
    const child = id === CHILD;
    const actor = withClaimMotions(models.get(id)!, child ? 'child' : 'adult');
    const source = version === 'dressed' ? travellerFace(actor) : actor;
    const fitted = withCabinMotion(cabinPassenger(source, child));
    const rig = new CabinRig(source);
    const actors = new CabinActors(source, 5, 4, fitted);
    expect(actors.mesh.geometry.attributes.rowPosition).toBe(fitted.geometry.attributes.position);
    expect(source.geometry.attributes.rowPosition).toBeUndefined();
    // At 22 cm short of the stop the turning passenger used to swing
    // their upper arm through the next seat on the opposite bank.
    const approaching = cabinOf(AIRCRAFT.A21N).seats.filter(s => s.label === '3C' || s.label === '3D');
    expect(approaching).toHaveLength(2);
    for (const seat of approaching) {
      const [start, count] = source.info.poses!.walk, phase = 0.375, size = child ? 1 : 1.059;
      const pose = aisleMotion(rig, start + Math.floor(count * phase), size, undefined, identity, 1, phase).pose;
      const amount = ease(1 - 0.22 / 0.75), ahead = 0.62;
      const yaw = Math.PI - Math.sign(seat.y - seat.aisle) * Math.PI * amount;
      actors.begin();
      actors.draw(pose, ahead, 0, 0, yaw, 0, size, { seat, ahead, amount, yaw });
      const place = new Matrix4();
      actors.mesh.getMatrixAt(0, place);
      const from = posedVertices(actors.model, 0, place);
      const to = posedVertices({ ...fitted, poses: actors.model.poses }, 1, place);
      let width = 0;
      for (const i of new Set(source.geometry.index!.array)) {
        const v = from[i].at.lerp(to[i].at, -actors.look.getW(0));
        if (v.x > 0.485 && v.y > 0.38 && v.y < 1.33) width = Math.max(width, Math.abs(v.z));
      }
      expect(width, id).toBeLessThan(0.27);
    }
    for (const [n, seat] of seats.entries()) {
      const size = child ? 1 : n ? 1.059 : 0.948;
      const pose = aisleMotion(rig, source.info.poses!.stand[0], size, undefined, new Matrix4(), 1).pose;
      const ahead = 0.40;
      actors.begin();
      const weights = [0.5, 0, 1, 0];
      for (const amount of weights) actors.draw(pose, ahead, 0, 0, 0, 0, size, amount ? { seat, ahead, amount } : undefined);
      actors.end();
      shadows.update([], [actors]);
      expect(actors.mesh.count).toBe(4);
      expect(actors.model.poses!.length).toBeGreaterThanOrEqual(6 * pose.length);
      const row = rowSample(fitted, size, 1, seat.aisle - seat.y);
      const draw = placement(new Matrix4(), seat.width > 0.655 ? 0.055 : 0, 0, 0, 0, row.size, row.size, row.size);
      const end = posedVertices(fitted, row.frame, draw);
      const after = posedVertices(fitted, row.next, draw);
      for (let i=0;i<end.length;i++) end[i].at.lerp(after[i].at,row.mix);
      let missed = 0;
      for (const [i, amount] of weights.entries()) {
        const f = actors.look.getX(i);
        expect(f).toBe([0, 2, 3, 5][i]);
        expect(-actors.look.getW(i)).toBeCloseTo(amount);
        const points = posedVertices(actors.model, f, identity);
        const matrix = new Matrix4();
        actors.mesh.getMatrixAt(i, matrix);
        if (amount) {
          const rowPoints = posedVertices({ ...fitted, poses: actors.model.poses }, f + 1, identity);
          for (const [j, p] of points.entries()) {
            p.at.lerp(rowPoints[j].at, amount);
            if (amount === 1) missed = Math.max(missed, p.at.clone().applyMatrix4(matrix).distanceTo(end[j].at));
          }
        }
        for (const [name, foot] of [['leftSole', 16], ['rightSole', 20]] as const) {
          const box = new Box3();
          for (const p of points) if (p.bone === foot || p.bone === foot + 1) box.expandByPoint(p.at);
          const centre = box.getCenter(new Vector3());
          const attr = shadows.mesh.geometry.getAttribute(name);
          expect(attr.getX(i)).toBeCloseTo(centre.x, 5);
          expect(attr.getY(i)).toBeCloseTo(centre.z, 5);
          expect(attr.getZ(i)).toBeCloseTo(box.min.y, 5);
        }
      }
      expect(missed, id).toBeLessThan(0.000001);
      samples++;
    }
  }
  expect(samples).toBe(ids.length * seats.length);
});
