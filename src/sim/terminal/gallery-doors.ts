// The gate rooms and the international arrivals galleries share a height, but are shown
// on different cutaways. Cross the boundary on foot, starting under a covered approach.
import type { Terminals } from '../../shared/layout.ts';
import type { Obstacles } from '../behaviour/walking/obstacles.ts';
import { CONFIG } from '../config.ts';
import { insidePolygon } from './fittings.ts';
import { FLOOR, type TerminalPlan } from './plan.ts';

export interface GalleryDoor {
  /** Centre on the mapped wall, facing into the gallery. */
  x: number;
  y: number;
  heading: number;
  gates: string[];
  approach: { x: number; y: number; cell: number };
  inside: { x: number; y: number };
}

/** Nearest clear crossing for each international gate room. At the root of a wing a
 * gate can open straight into the passport hall. At the end several gates can feed
 * one door. Sample the actual edges so a turn in the gallery never bisects a door. */
export function galleryDoors(data: Terminals, plan: TerminalPlan, obstacles: Obstacles[], frontage: Obstacles): Map<number, GalleryDoor> {
  const doors = new Map<number, GalleryDoor>();
  const air = plan.grids[FLOOR.airside], arrivals = plan.grids[FLOOR.arrivals];
  const { outside, inside, cover, halfWidth, margin, step, clear } = CONFIG.walking.gallery;
  const inset = halfWidth + margin;
  for (const [gate, room] of plan.holdroom) {
    const hall = plan.customs.get(room.area);
    if (!hall) continue;
    let nearest: GalleryDoor | undefined;
    let best = Infinity;
    for (const area of data.areas) {
      if (area.name !== 'Sterile corridor ' + room.area && area.name !== 'Primary queueing ' + room.area) continue;
      const edge = area.poly.outer;
      for (let i = 0, j = edge.length - 2; i < edge.length; j = i, i += 2) {
        const dx = edge[i] - edge[j], dy = edge[i + 1] - edge[j + 1];
        const length = Math.hypot(dx, dy);
        if (length < 2 * inset) continue;
        const side = Math.sign((room.x - edge[j]) * dy - (room.y - edge[j + 1]) * dx);
        const nx = -side * dy / length, ny = side * dx / length;
        for (let along = inset; along <= length - inset; along += step) {
          const x = edge[j] + dx * along / length, y = edge[j + 1] + dy * along / length;
          const distance = Math.hypot(x - room.x, y - room.y);
          if (distance >= best) continue;
          const ax = x - nx * outside, ay = y - ny * outside;
          const bx = x + nx * inside, by = y + ny * inside;
          const cell = air.cellAt(ax, ay), landing = arrivals.cellAt(bx, by);
          if (cell < 0 || landing < 0 || !insidePolygon(area.poly, bx, by) || insidePolygon(area.poly, ax, ay)) continue;
          if (frontage.within(ax - cover * nx, ay - cover * ny, bx, by, halfWidth)) continue;
          if (Math.abs(plan.heightAt(FLOOR.airside, ax, ay) - plan.heightAt(FLOOR.arrivals, bx, by)) > 0.01) continue;
          if (air.canReach(room.cell, cell) === false || arrivals.canReach(landing, hall.cell) === false) continue;
          const gateSide = obstacles[FLOOR.airside];
          if (gateSide.clearance(ax, ay, clear) < clear || gateSide.crosses(air.cx[cell], air.cy[cell], ax, ay)) continue;
          if (obstacles[FLOOR.arrivals].within(ax, ay, bx, by, halfWidth)) continue;
          const heading = Math.atan2(ny, nx);
          const neighbour = [...doors.values()].find((d) => Math.hypot(d.x - x, d.y - y) < 2 * inset);
          if (neighbour && Math.cos(neighbour.heading - heading) < 0.99) continue;
          nearest = neighbour ?? { x, y, heading, gates: [], approach: { x: ax, y: ay, cell }, inside: { x: bx, y: by } };
          best = distance;
        }
      }
    }
    if (!nearest) throw new Error(`No entrance to the arrivals gallery from gate ${gate}`);
    nearest.gates.push(gate);
    doors.set(room.id, nearest);
  }
  return doors;
}
