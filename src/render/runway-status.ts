import type { Airside } from '../sim/airside/airside.ts';

/** A closure immediately stops new clearances. Wait for the last
 * committed landing or departure before covering the end markings
 * and extinguishing the lights. Crossings use the taxiway lights. */
export function darkRunways(airside: Pick<Airside,'tower'|'byIdMap'>, out: Set<string>): ReadonlySet<string> {
  out.clear();
  const { tower, byIdMap } = airside;
  for (const id of tower.closed) {
    const strip = tower.runways.get(id);
    if (!strip || strip.cleared!==null || strip.inbound.some(a=>byIdMap.get(a.aircraft)?.wayFixed)) continue;
    let using = false;
    for (const a of strip.occupants.values()) if (a.kind!=='crossing') using = true;
    if (!using) out.add(id);
  }
  return out;
}
