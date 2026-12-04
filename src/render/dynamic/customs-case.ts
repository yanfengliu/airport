// A party's checked cases while customs has them out of its hands in the secondary room: lying on
// the X-ray's belt from when each is lifted on until it is lifted off the far end, carried along at
// the belt's speed and stopping there behind any still waiting to be lifted off; or lying on the
// bench while an officer goes through them, three across its top and any more on the floor beside
// it. Where, not how they are drawn: the people layer draws each as a case lying on its back.

import { Matrix4 } from 'three';
import { CONFIG } from '../../sim/config.ts';
import type { CustomsExit } from '../../sim/terminal/customs-exit.ts';
import { SIZE } from '../../sim/terminal/fittings.ts';
import { FLOOR_HEIGHT } from '../../sim/terminal/plan.ts';
import { placement } from '../models/library.ts';
import { CASE_SCALE, type CaseBody } from './claim-case.ts';

/** What the people layer is told of a party customs is looking at: as `Terminals.inspectionOf` gives it. */
export interface Inspection {
  room: number;
  look: 'xray' | 'open' | null;
  station: number;
  since: number;
  until: number;
  on: readonly number[];
  off: readonly number[];
}

/** A case set down: its middle, how high the top it lies on is, and the way its length runs. */
export interface SetDown {
  x: number;
  y: number;
  top: number;
  heading: number;
}

/** Metres above the floor the X-ray's belt runs (the security lanes' X-ray). */
export const XRAY_BELT = 0.785;
/** Metres between the middles of cases lying side by side on a bench, how many fit on it, and a case's length lying down with room between. */
const ACROSS = 0.6;
const ON_BENCH = 3;
const GAP = 0.85;

/**
 * Where each of `bags` cases of a party lies at `now`, in the order its cases went to customs, null
 * for one in hand: on the X-ray's belt or the bench of `exit`, as `inspection` says.
 */
export function setDown(bags: number, inspection: Inspection | null, exit: CustomsExit | undefined, floor: number, now: number): (SetDown | null)[] {
  const out: (SetDown | null)[] = Array.from({ length: bags }, () => null);
  if (!inspection || !exit || inspection.station < 0) return out;
  const ground = FLOOR_HEIGHT[floor] ?? 0;
  if (inspection.look === 'xray') {
    const [ax, ay] = exit.xray.on, [bx, by] = exit.xray.off;
    const run = Math.hypot(bx - ax, by - ay), [ux, uy] = [(bx - ax) / run, (by - ay) / run];
    let ahead = Infinity;
    for (let b = 0; b < bags; b += 1) {
      const on = inspection.on[b], off = inspection.off[b];
      if (!(now >= on) || now >= off) continue;
      // Along the belt at its speed, to its end, behind the case ahead still there.
      const along = Math.min(run, (now - on) * CONFIG.customs.belt, ahead - GAP);
      ahead = along;
      out[b] = { x: ax + ux * along, y: ay + uy * along, top: ground + XRAY_BELT, heading: Math.atan2(uy, ux) };
    }
    return out;
  }
  if (inspection.look === 'open' && now >= inspection.since && now < inspection.until) {
    const bench = exit.benches[inspection.station];
    if (!bench) return out;
    const [x, y, facing] = bench.at;
    const [vx, vy] = [Math.cos(facing + Math.PI / 2), Math.sin(facing + Math.PI / 2)];
    const [length, , height] = SIZE.bench;
    const top = Math.min(bags, ON_BENCH);
    for (let b = 0; b < bags; b += 1) {
      // Across the bench's top, or on the floor past its end.
      const along = b < ON_BENCH ? (b - (top - 1) / 2) * ACROSS : length / 2 + 0.5 + (b - ON_BENCH) * ACROSS;
      out[b] = { x: x + vx * along, y: y + vy * along, top: ground + (b < ON_BENCH ? height : 0), heading: facing };
    }
  }
  return out;
}

/**
 * A case lying on its back, its front up, its middle at `at` and its length along `at.heading`, on
 * the top it lies on: drawn at `body.scale`, or the checked cases' scale.
 */
export function lyingCaseMatrix(out: Matrix4, at: SetDown, body: CaseBody): Matrix4 {
  const S = body.scale ?? CASE_SCALE;
  // Lying back, its length runs from its wheels at the origin away from the way it faces.
  const along = ((body.bottom + body.top) / 2) * S, across = ((body.left + body.right) / 2) * S;
  const [c, s] = [Math.cos(at.heading), Math.sin(at.heading)];
  return placement(out, at.x + c * along + s * across, at.y + s * along - c * across, at.top - body.back * S, at.heading, S, S, S, -Math.PI / 2);
}
