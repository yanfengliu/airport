// Boulevard, avenue, and residential parkway street trees lining urban sidewalks outside SFO:
// London plane / sycamore shade trees and ornamental street trees planted neatly outside the
// pedestrian sidewalk with urban tree wells on commercial avenues, strict clearances from
// intersections, crosswalks, driveways, road lamps, signals, buildings, and the airport boundary.

import * as THREE from 'three';
import type { Layout, PolygonData } from '../../shared/layout.ts';
import { ELEVATED_FROM, roadWidth } from '../../shared/road-spec.ts';
import { SIDEWALK_WIDTH, URBAN_STREET_CLASSES } from '../../shared/street-network.ts';
import { insidePolygon } from '../../sim/terminal/fittings.ts';
import { MeshBuilder, disc, rgb, type RGB } from '../builder.ts';
import type { Models } from '../models/library.ts';
import type { SignalSite } from '../road-signal-sites.ts';
import { ORDER, decalMaterial, decalMesh, ofTheGround, solidMesh } from './common.ts';
import { TREE_TINT_FACTORS, buildFoundryBlocks, planBlocks, treeMaterialFor, type FoundryInstance } from './foundry-blocks.ts';
import {
  BROADLEAF_TINTS,
  ORNAMENTAL_TINTS,
  SpacingGrid,
  TRUNK_BARK,
  addTrunk,
  buildFoliagePrototypes,
  buildInstancedBlocks,
  type DrivewayClearance,
  type FoliageInstance,
} from './residential-yards.ts';
import type { RoadLamp } from './road-lamps.ts';
import type { YardPlan } from './yard-layout.ts';

export interface StreetTrees {
  group: THREE.Group;
  positions: [number, number][];
  count: number;
}

function hash2(x: number, y: number): number {
  const v = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return v - Math.floor(v);
}

function frac(v: number): number {
  return v - Math.floor(v);
}

function pick<T>(list: readonly T[], r: number): T {
  return list[Math.min(list.length - 1, Math.floor(frac(r) * list.length))];
}

/** Fast airport-boundary containment test with an outward buffer so airport roads stay clear. */
function makeAirportGuard(airportPolys: readonly PolygonData[], margin: number): (x: number, y: number) => boolean {
  const boxes = airportPolys.map((poly) => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < poly.outer.length; i += 2) {
      const px = poly.outer[i];
      const py = poly.outer[i + 1];
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }
    return { poly, minX: minX - margin, maxX: maxX + margin, minY: minY - margin, maxY: maxY + margin };
  });
  return (x: number, y: number): boolean => {
    for (const b of boxes) {
      if (x < b.minX || x > b.maxX || y < b.minY || y > b.maxY) continue;
      if (insidePolygon(b.poly, x, y)) return true;
      for (const [dx, dy] of [[margin, 0], [-margin, 0], [0, margin], [0, -margin]]) {
        if (insidePolygon(b.poly, x + dx, y + dy)) return true;
      }
    }
    return false;
  };
}

/** Add a flat square urban tree-well (cast-iron curb rim + dark soil pit) aligned to street tangent (tx, ty). */
function addTreeWell(b: MeshBuilder, x: number, y: number, tx: number, ty: number, half: number): void {
  const nx = -ty;
  const ny = tx;
  const quad = (h: number, col: RGB): void => {
    const v0 = b.vertex(x - tx * h - nx * h, y - ty * h - ny * h, 0, 0, 0, 1, col);
    const v1 = b.vertex(x + tx * h - nx * h, y + ty * h - ny * h, 0, 0, 0, 1, col);
    const v2 = b.vertex(x + tx * h + nx * h, y + ty * h + ny * h, 0, 0, 0, 1, col);
    const v3 = b.vertex(x - tx * h + nx * h, y - ty * h + ny * h, 0, 0, 0, 1, col);
    b.quad(v0, v1, v2, v3);
  };
  quad(half, rgb(0x4c4e52));
  quad(half - 0.12, rgb(0x524030));
}

/**
 * Plant boulevard, avenue, and residential parkway street trees along urban streets outside SFO.
 */
export function buildStreetTrees(
  layout: Layout,
  yardPlan: YardPlan,
  existingTrees: readonly [number, number][] = [],
  driveways: readonly DrivewayClearance[] = [],
  lamps: readonly RoadLamp[] = [],
  signals: readonly SignalSite[] = [],
  models?: Models,
): StreetTrees {
  const { positions, ...meshes } = streetTreeMeshes(layout, yardPlan, existingTrees, driveways, lamps, signals, models);
  return { group: drawStreetTrees(meshes, models), positions, count: positions.length };
}

export function streetTreeMeshes(
  layout: Layout,
  yardPlan: YardPlan,
  existingTrees: readonly [number, number][],
  driveways: readonly DrivewayClearance[],
  lamps: readonly RoadLamp[],
  signals: readonly SignalSite[],
  models?: Models,
) {
  const inAirport = makeAirportGuard(layout.land.airport, 32);

  // Build spatial grids for intersections, road lamps, traffic signals, driveways, and existing trees.
  const degree = new Int32Array(layout.roads.nodes.length);
  for (const e of layout.roads.edges) {
    if (e.tunnel) continue;
    degree[e.a] += 1;
    degree[e.b] += 1;
  }
  const junctionGrid = new SpacingGrid(12);
  for (let i = 0; i < layout.roads.nodes.length; i += 1) {
    const n = layout.roads.nodes[i];
    if (degree[i] >= 3 || n.signal) junctionGrid.add(n.x, n.y);
  }
  const lampGrid = new SpacingGrid(8);
  for (const l of lamps) lampGrid.add(l.foot.x, l.foot.y);
  const signalGrid = new SpacingGrid(10);
  for (const s of signals) if (s.mast) signalGrid.add(s.mast.foot.x, s.mast.foot.y);

  // Exact OBB spatial grid for every residential driveway and front walkway so zero street trees land on paving.
  const DRIVE_CELL = 24;
  const driveCells = new Map<string, DrivewayClearance[]>();
  for (const d of driveways) {
    const rad = Math.hypot(d.halfFront, d.halfSide) + 1.0;
    const c0x = Math.floor((d.cx - rad) / DRIVE_CELL);
    const c1x = Math.floor((d.cx + rad) / DRIVE_CELL);
    const c0y = Math.floor((d.cy - rad) / DRIVE_CELL);
    const c1y = Math.floor((d.cy + rad) / DRIVE_CELL);
    for (let gx = c0x; gx <= c1x; gx += 1) {
      for (let gy = c0y; gy <= c1y; gy += 1) {
        const k = `${gx},${gy}`;
        let list = driveCells.get(k);
        if (!list) {
          list = [];
          driveCells.set(k, list);
        }
        list.push(d);
      }
    }
  }
  const hitsDriveway = (px: number, py: number, pad: number): boolean => {
    const list = driveCells.get(`${Math.floor(px / DRIVE_CELL)},${Math.floor(py / DRIVE_CELL)}`);
    if (!list) return false;
    for (const d of list) {
      const dx = px - d.cx;
      const dy = py - d.cy;
      const pf = Math.abs(dx * d.fx + dy * d.fy);
      const ps = Math.abs(dx * d.sx + dy * d.sy);
      if (pf <= d.halfFront + pad && ps <= d.halfSide + pad) return true;
    }
    return false;
  };

  const yardTreeGrid = new SpacingGrid(8);
  for (const [tx, ty] of existingTrees) yardTreeGrid.add(tx, ty);
  const streetTreeGrid = new SpacingGrid(10);

  const wells = new MeshBuilder();
  const trunks = new MeshBuilder();
  const broadleaf: FoliageInstance[] = [];
  const ornamental: FoliageInstance[] = [];
  const useFoundryTrees = Boolean(
    models?.has('peninsula-broadleaf-tree') &&
      models?.has('california-coast-live-oak') &&
      models?.has('ornamental-flowering-tree'),
  );
  const sycamoreFoundry: FoundryInstance[] = [];
  const oakFoundry: FoundryInstance[] = [];
  const ornamentalFoundry: FoundryInstance[] = [];
  const positions: [number, number][] = [];

  for (const e of layout.roads.edges) {
    if (e.tunnel || e.curb || !URBAN_STREET_CLASSES.has(e.cls)) continue;
    const isArterial = e.cls !== 'local';
    const roadHalf = roadWidth(e) / 2;
    const treeOffset = roadHalf + SIDEWALK_WIDTH + (isArterial ? 0.58 : 0.68);
    const spacing = isArterial ? 18.5 : 16.5;

    // Walk along polyline segments, tracking arc length for rhythmic boulevard spacing.
    const pts = e.pts;
    let totalLen = 0;
    for (let i = 3; i < pts.length; i += 3) {
      totalLen += Math.hypot(pts[i] - pts[i - 3], pts[i + 1] - pts[i - 2]);
    }
    if (totalLen < 16) continue;

    for (const side of [1, -1] as const) {
      let nextDist = 9.5 + (side > 0 ? 0 : spacing * 0.45);
      let walked = 0;
      for (let i = 3; i < pts.length; i += 3) {
        const x0 = pts[i - 3];
        const y0 = pts[i - 2];
        const z0 = pts[i - 1];
        const x1 = pts[i];
        const y1 = pts[i + 1];
        const z1 = pts[i + 2];
        const seg = Math.hypot(x1 - x0, y1 - y0);
        if (seg < 0.1) continue;
        if (z0 > ELEVATED_FROM || z1 > ELEVATED_FROM || z0 < -0.15 || z1 < -0.15) {
          walked += seg;
          continue;
        }
        const tx = (x1 - x0) / seg;
        const ty = (y1 - y0) / seg;
        const nx = -ty * side;
        const ny = tx * side;

        while (nextDist <= walked + seg && nextDist <= totalLen - 9.0) {
          const t = (nextDist - walked) / seg;
          const cx = x0 + (x1 - x0) * t + nx * treeOffset;
          const cy = y0 + (y1 - y0) * t + ny * treeOffset;
          nextDist += spacing;

          if (inAirport(cx, cy)) continue;
          if (!junctionGrid.canPlace(cx, cy, 9.0)) continue;
          if (!lampGrid.canPlace(cx, cy, 4.2)) continue;
          if (!signalGrid.canPlace(cx, cy, 6.5)) continue;
          if (hitsDriveway(cx, cy, 0.55)) continue;
          if (!yardTreeGrid.canPlace(cx, cy, 5.2)) continue;
          if (!streetTreeGrid.canPlace(cx, cy, 7.5)) continue;
          if (!yardPlan.pointClear(cx, cy, 0.48, -1)) continue;
          if (!yardPlan.clearOfBuildings(cx, cy, 1.25, -1)) continue;

          streetTreeGrid.add(cx, cy);
          positions.push([cx, cy]);

          const h = hash2(cx, cy);
          const yaw = frac(h * 19.3) * Math.PI * 2;
          const useBroadleaf = isArterial ? frac(h * 7.1) < 0.68 : frac(h * 7.1) < 0.46;
          const bark = pick(TRUNK_BARK, h * 31.7);

          if (isArterial) {
            addTreeWell(wells, cx, cy, tx, ty, 0.62);
          } else {
            disc(wells, cx, cy, 0, 0.58, rgb(0x574534), 8);
          }

          if (useFoundryTrees) {
            if (useBroadleaf) {
              const isOak = !isArterial && frac(h * 11.3) < 0.28;
              const sXZ = (isArterial ? 1.42 : 1.28) + frac(h * 13.7) * 0.44;
              const sY = sXZ * (0.94 + frac(h * 23.1) * 0.16);
              const inst: FoundryInstance = { x: cx, y: cy, h: 0, facing: yaw, sx: sXZ, sy: sY, sz: sXZ, tint: pick(TREE_TINT_FACTORS, h * 41.3) };
              if (isOak) oakFoundry.push(inst);
              else sycamoreFoundry.push(inst);
            } else {
              const sXZ = (isArterial ? 1.32 : 1.18) + frac(h * 17.9) * 0.42;
              const sY = sXZ * (0.94 + frac(h * 29.3) * 0.18);
              ornamentalFoundry.push({ x: cx, y: cy, h: 0, facing: yaw, sx: sXZ, sy: sY, sz: sXZ, tint: pick(TREE_TINT_FACTORS, h * 47.9) });
            }
          } else if (useBroadleaf) {
            const scale = (isArterial ? 0.88 : 0.78) + frac(h * 13.7) * 0.36;
            const sY = scale * (0.94 + frac(h * 23.1) * 0.18);
            addTrunk(trunks, cx, cy, 0.21 * scale, 0.13 * scale, 2.85 * sY, bark);
            broadleaf.push({ x: cx, y: cy, yaw, sXZ: scale, sY, tint: pick(BROADLEAF_TINTS, h * 41.3) });
          } else {
            const scale = (isArterial ? 0.82 : 0.72) + frac(h * 17.9) * 0.32;
            const sY = scale * (0.92 + frac(h * 29.3) * 0.2);
            addTrunk(trunks, cx, cy, 0.15 * scale, 0.1 * scale, 2.35 * sY, bark);
            ornamental.push({ x: cx, y: cy, yaw, sXZ: scale, sY, tint: pick(ORNAMENTAL_TINTS, h * 47.9) });
          }
        }
        walked += seg;
      }
    }
  }

  return {
    positions, wells, trunks, broadleaf, ornamental, useFoundryTrees,
    sycamoreFoundry: planBlocks(sycamoreFoundry, 640), oakFoundry: planBlocks(oakFoundry, 640),
    ornamentalFoundry: planBlocks(ornamentalFoundry, 640),
  };
}

export function drawStreetTrees(data: Omit<ReturnType<typeof streetTreeMeshes>, 'positions'>, models?: Models): THREE.Group {
  const { wells, trunks, broadleaf, ornamental, useFoundryTrees, sycamoreFoundry, oakFoundry, ornamentalFoundry } = data;
  const group = new THREE.Group();
  group.name = 'street-trees';
  if (wells.vertexCount) {
    group.add(decalMesh(wells, ORDER.surface + 0.8, ofTheGround(decalMaterial()), 'street-tree-wells'));
  }
  if (useFoundryTrees && models) {
    const broadGroup = new THREE.Group();
    broadGroup.name = 'street-trees-broadleaf';
    if (sycamoreFoundry.length) {
      const m = models.get('peninsula-broadleaf-tree')!;
      broadGroup.add(buildFoundryBlocks('street-trees-sycamore', m, treeMaterialFor(m), sycamoreFoundry));
    }
    if (oakFoundry.length) {
      const m = models.get('california-coast-live-oak')!;
      broadGroup.add(buildFoundryBlocks('street-trees-oak', m, treeMaterialFor(m), oakFoundry));
    }
    if (broadGroup.children.length) group.add(broadGroup);
    if (ornamentalFoundry.length) {
      const m = models.get('ornamental-flowering-tree')!;
      group.add(buildFoundryBlocks('street-trees-ornamental', m, treeMaterialFor(m), ornamentalFoundry));
    }
  } else {
    if (trunks.vertexCount) {
      const trunkMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.94, metalness: 0 });
      group.add(solidMesh(trunks, trunkMat, 'street-tree-trunks', false));
    }
    const protos = buildFoliagePrototypes();
    const foliageMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.88,
      metalness: 0,
      flatShading: false,
    });
    if (broadleaf.length) group.add(buildInstancedBlocks('street-trees-broadleaf', protos.broadleaf, foliageMat, broadleaf, true));
    if (ornamental.length) group.add(buildInstancedBlocks('street-trees-ornamental', protos.ornamental, foliageMat, ornamental, true));
  }

  return group;
}
