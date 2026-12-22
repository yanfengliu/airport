import { Matrix4 } from 'three';
import { expect, it } from 'vitest';
import { cabinOf } from '../src/shared/cabin.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';
import { CONFIG } from '../src/sim/config.ts';
import { CHILD, TRAVELLERS } from '../src/render/dynamic/people-layer.ts';
import { withClaimMotions } from '../src/render/models/claim-motion.ts';
import { travellerFace } from '../src/render/models/traveller-face.ts';
import { cabinMotion, withCabinMotion } from '../src/render/models/cabin-motion.ts';
import { cabinPassenger } from '../src/render/models/cabin-pose.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { posedVertices } from './helpers/posed.ts';

it.each(['base', 'dressed'])('leaves room for the next pair of cuffs even when a vacant seat puts both feet out at once (%s)', version => {
  const ids = [...TRAVELLERS.map(([id]) => id), CHILD];
  const models = loadModelsFromDisk(ids);
  const reach = Array.from({ length: 24 }, () => [0, 0]);
  for (const id of ids) {
    const child = id === CHILD;
    const actor = withClaimMotions(models.get(id)!, child ? 'child' : 'adult');
    const walker = version === 'dressed' ? travellerFace(actor) : actor;
    const row = withCabinMotion(cabinPassenger(walker, child));
    const shown = [...new Set(row.geometry.index!.array)];
    for (const size of child ? [1] : [0.94, 0.97, 1, 1.03, 1.059]) {
      const place = new Matrix4().makeScale(size, size, size);
      for (const [cm, span] of reach.entries()) {
        const points = posedVertices(row, cabinMotion(row, size, 1, cm / 100).frame, place);
        for (const i of shown) {
          span[0] = Math.max(span[0], -points[i].at.x);
          span[1] = Math.max(span[1], points[i].at.x);
        }
      }
    }
  }
  // Each pose covers a centimetre of a 24 cm stride. Test both ends of its
  // interval, including the ties. A traveller 55 cm back can have a different
  // phase because their stride ends at a different seat.
  function strides(d: number) {
    const length = Math.abs(d);
    return Array.from({ length: Math.round(length * 100 + 1e-8) + 1 }, (_, i) => ({
      low: Math.max(0, length - (i + 0.5) / 100),
      high: Math.min(length, length - (i - 0.5) / 100),
      span: reach[((-Math.sign(d) * i) % 24 + 24) % 24],
    }));
  }
  const gap = CONFIG.turnaround.cabin.rowSpacing, checked = new Set<string>();
  let worst = Infinity;
  for (const type of Object.values(AIRCRAFT)) for (const { seats } of cabinOf(type).decks) {
    for (const a of seats) for (const b of seats) {
      if (a === b || a.row !== b.row || a.aisle !== b.aisle) continue;
      const x = a.y - a.aisle, y = b.y - b.aisle, same = x * y > 0;
      if (same ? Math.abs(x) > Math.abs(y) : x < 0) continue;
      const key = x.toFixed(5) + '/' + y.toFixed(5);
      if (checked.has(key)) continue;
      checked.add(key);
      const sequence = strides(y);
      for (const u of strides(x)) for (const v of sequence) {
        if (v.high - u.low < gap - 1e-8) continue;
        const centres = same ? Math.max(gap, v.low - u.high) : u.low + Math.max(v.low, u.low + gap);
        worst = Math.min(worst, centres - u.span[Number(y > 0)] - v.span[Number(y < 0)]);
      }
    }
  }
  expect(Number.isFinite(worst)).toBe(true);
  expect(worst).toBeGreaterThan(0.003);
});
