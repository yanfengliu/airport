// Regenerate fitted deck elevations (metres above apron) for the SFO bridge alignments.
// node tools/sim/bridge-grades.ts
// For each accepted type, use its actual parked pose, sill, drum, and usable telescoping floor.
// At candidate grade g each sill permits a rotunda-height interval of sill ± g × tunnel run.
// The terminal permits departures floor ± g × fixed run. Bisect to find the lowest grade for
// which every interval overlaps. This changes no map, gate markers or registered model.
import { readFileSync } from 'node:fs';
import { LAYOUT_FILES, type Layout } from '../../src/shared/layout.ts';
import { bridgeLines, doorFor, JET_BRIDGE, tunnelSpan } from '../../src/shared/jet-bridge.ts';
import { airframe } from '../../src/shared/airframe.ts';
import { fuselageAt, newFuselage } from '../../src/sim/airfield/path.ts';
import { standPath } from '../../src/sim/airside/aircraft.ts';
import { AIRCRAFT } from '../../src/sim/fleet.ts';
import { Sim } from '../../src/sim/sim.ts';

const layout = Object.fromEntries(LAYOUT_FILES.map(k => [
  k, JSON.parse(readFileSync(new URL('../../public/data/' + k + '.json', import.meta.url), 'utf8')),
])) as Layout;
const sim = new Sim(layout, { seed: 7, startTime: 4 * 3600 });
for (const line of bridgeLines(layout)) {
  const usable = sim.usableStands.get(line.stand);
  if (usable === undefined) continue;
  const limits: { sill: number; run: number }[] = [];
  for (const type of Object.values(AIRCRAFT)) {
    if (type.span > usable + 0.5) continue;
    const path = standPath(sim.airside.net, line.stand, type.length);
    if (!path) continue;
    const pose = fuselageAt(path, path.total, newFuselage());
    const door = doorFor({ ...pose, type }, line.end.x0, line.end.y0);
    const cab = JET_BRIDGE.door - JET_BRIDGE.drum;
    const length = Math.hypot(door.x + door.nx * cab - line.end.x0, door.y + door.ny * cab - line.end.y0);
    const { back, front } = tunnelSpan(length);
    limits.push({ sill: airframe(type).doors.front.sill, run: front - back });
  }
  if (!limits.length) continue;
  const fixedRun = line.fixed.reduce((sum, l) => sum + l.run, 0);
  let low = 0, high = 1, elevation = line.threshold.height;
  for (let i = 0; i < 40; i++) {
    const grade = (low + high) / 2;
    let bottom = line.threshold.height - grade * fixedRun, top = line.threshold.height;
    for (const { sill, run } of limits) {
      bottom = Math.max(bottom, sill - grade * run);
      top = Math.min(top, sill + grade * run);
    }
    if (bottom <= top) { high = grade; elevation = bottom; } else low = grade;
  }
  console.log(line.stand + ' ' + elevation.toFixed(4) + ' m; maximum ' + (high * 100).toFixed(2) + '%');
}
