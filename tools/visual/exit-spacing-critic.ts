import { Matrix4, Vector3, Box3 } from 'three';
import type { Visit } from '../../src/sim/airside/flights.ts';
import { LandingCabin, type LandingPassenger } from '../../src/sim/terminal/cabin-traffic.ts';
import { Rng } from '../../src/sim/rng.ts';
import { AIRCRAFT } from '../../src/sim/fleet.ts';
import { CONFIG } from '../../src/sim/config.ts';
import { CHILD, TRAVELLERS } from '../../src/render/dynamic/people-layer.ts';
import { aisleMotion } from '../../src/render/models/aisle-motion.ts';
import { rowSample, sampleRow, withCabinMotion } from '../../src/render/models/cabin-motion.ts';
import { cabinPassenger } from '../../src/render/models/cabin-pose.ts';
import { CabinRig, readBone } from '../../src/render/models/cabin-rig.ts';
import { withClaimMotions } from '../../src/render/models/claim-motion.ts';
import { personalStyle, travelModel } from '../../src/render/models/luggage.ts';
import { travellerFace } from '../../src/render/models/traveller-face.ts';
import { loadModelsFromDisk } from '../../test/helpers/models.ts';
import { results, type Finding } from './critic-result.ts';

const cfg=CONFIG.turnaround.cabin;

// +X is left in the body frame, Z is forward. Bound the entire foot,
// not the ankle joint. Linear interpolation of the shuffle poses stays
// inside the union of all 24 samples on either foot.
function feet() {
  const shoes = new Box3(), matrix = new Matrix4(), point = new Vector3();
  const cast = [...TRAVELLERS.map(([id]) => id), CHILD];
  const models = loadModelsFromDisk(cast);
  let poses = 0;
  for (const id of cast) {
    const child = id === CHILD;
    const walker = travellerFace(withClaimMotions(models.get(id)!, child ? 'child' : 'adult'));
    const fit = withCabinMotion(cabinPassenger(walker,child));
    const { position, bone } = fit.geometry.attributes;
    const legs = new Map<number, Vector3[]>();
    for (const i of new Set(fit.geometry.index!.array)) {
      const b = bone.getX(i);
      if (b < 14 || b >= 22) continue;
      if (!legs.has(b)) legs.set(b, []);
      legs.get(b)!.push(new Vector3().fromBufferAttribute(position,i));
    }
    const row = new Float32Array(fit.info.bones!*12);
    for (const size of child ? [1] : [.94,.97,1,1.03,1.059]) for (let j=0;j<24;j++) {
      const sample = rowSample(fit,size,1,j/100);
      sampleRow(fit,sample,row);
      for (const [joint,vertices] of legs) {
        readBone(row,joint,matrix);
        for (const v of vertices) {
          point.copy(v).applyMatrix4(matrix).multiplyScalar(sample.size);
          if (point.y < .59) shoes.expandByPoint(point);
        }
      }
      poses++;
    }
  }
  return { shoes, poses };
}

function rollers() {
  const styles = new Set(Array.from({length:128},(_,i) => personalStyle(-1-i)));
  const id = 'senior-traveller', models = loadModelsFromDisk([id,...styles]);
  const walker = travellerFace(withClaimMotions(models.get(id)!,'adult'));
  const bag = new Box3(), rig = new CabinRig(walker), matrix = new Matrix4(), v = new Vector3();
  for (const style of styles) {
    const roller = travelModel(models,style,-1)!;
    aisleMotion(rig,walker.info.poses!.pullRight[0],1,roller,matrix,1,.4,{stride:1});
    const p = roller.geometry.attributes.position;
    for (let i=0;i<p.count;i++) bag.expandByPoint(v.fromBufferAttribute(p,i).applyMatrix4(matrix));
  }
  return { bag, styles };
}

/** Time until the first foot enters the swept path, less time until
 * the trailing edge passes the toes. Negative means simultaneous use. */
export function caseMargin(first:LandingPassenger, next:LandingPassenger, shoes:Box3, bag:Box3) {
  const seat = next.route.seat;
  const lateral = seat.y < seat.aisle ? shoes.max.x - bag.min.x : bag.max.x - shoes.min.x;
  const length = shoes.max.z - bag.min.z + (seat.width > .655 ? .055 : 0) - cfg.rowOffset;
  const gap = next.freeAt - next.bagTime - first.freeAt;
  return gap - lateral / cfg.shuffle - length / cfg.aisleSpeed;
}

export function critiqueCaseSpacing() {
  const { shoes, poses } = feet(), { bag, styles } = rollers();
  const findings:Finding[] = [];
  let pairs = 0;
  for (const type of Object.values(AIRCRAFT)) {
    let minimum = Infinity, where = '';
    for (const seed of [7, 701, 2143]) {
      let id = 0;
      const cabin = new LandingCabin({rotation:{type:type.id,paxIn:type.seats},deplaned:0} as Visit,
        1,{due:80,seconds:1.5},new Rng(seed),() => 1,() => ++id);
      const lanes = new Map<number,LandingPassenger>();
      for (const party of cabin.parties) {
        const current = party.travellers[0], { seat,lane } = current.route;
        const previous = lanes.get(lane);
        lanes.set(lane,current);
        if (!previous?.bagTime || previous.route.seat.row !== seat.row) continue;
        const margin = caseMargin(previous,current,shoes,bag);
        if (!Number.isFinite(margin) || margin < minimum) {
          minimum = margin;
          where = seed + ' · ' + previous.route.seat.label + ' to ' + seat.label;
        }
        pairs++;
      }
    }
    findings.push({check:'Case past toes before next sidestep',location:type.id + ' · ' + where,
      value:Number.isFinite(minimum) ? Math.round(minimum*1000) + ' ms' : 'missing',
      severity:where && Number.isFinite(minimum) && minimum >= .033 ? 'pass' : 'fail',
      tolerance:'At least 33 ms between swept envelopes',
      suggestion:'Allow for the extended right arm, rear wheels, leading shoe and the forward offset of the wide seats.'});
  }
  findings.push({check:'Sampled the full case and shoe range',location:'Same-row exits',value:poses+' poses · '+styles.size+' styles · '+pairs+' pairs',
    severity:poses >= 2500 && styles.size >= 3 && pairs > 500 && bag.max.y <= .55 + 1e-5 ? 'pass' : 'fail',
    tolerance:'All body scales and three roller types below 55 cm', suggestion:'Check the actor, pose and bag inventories.'});
  return results(findings,[pairs+' same-row pairs at a busy exit across three seeds and all cabins.'],
    ['Conservative lower-leg and rigid shell envelopes on the straight aisle. Excludes grips, turns, earlier passengers blocked at the sill and adjacent rows.']);
}
