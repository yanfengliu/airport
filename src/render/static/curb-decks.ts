// Three-dimensional geometry for terminal curbside sidewalks, raised center islands and painted
// pedestrian zebra crosswalks, built from the shared layout computation in shared/curb-decks.ts.

import * as THREE from 'three';
import { KERB_RISE, type CurbCrosswalk, type CurbDecks, type CurbStrip } from '../../shared/curb-decks.ts';
import { CUT_BELOW } from '../../shared/road-cuttings.ts';
import { ELEVATED_FROM } from '../../shared/road-spec.ts';
import { MeshBuilder, shade, type RGB } from '../builder.ts';
import { OPENED, ORDER, PALETTE, decalMaterial, decalMesh, slabTexture, solidMesh } from './common.ts';
import type { CutAway } from './cut-away.ts';
import { mark } from './cuttings.ts';

/** World-space metres per repeat of the concrete sidewalk slab texture. */
const SLAB_TILE = 8;
/** Vertical tuck below the asphalt surface for kerb faces, metres. */
const KERB_TUCK = 0.1;
/** Vertical tuck below ground-level curbs so strips on sloped/sunken roads never float, metres. */
const GROUND_SKIRT = 0.4;
/** Inset of elevated underside soffits from road kerbs so they meet road decks without coplanar overlap, metres. */
const SOFFIT_INSET = 0.22;
/** Continental zebra crosswalk stripe width and spacing across the roadway, metres. */
const STRIPE_WIDTH = 0.55;
const STRIPE_PITCH = 1.1;
const STRIPE_EDGE_INSET = 0.45;
const ELEVATED_STRIPE_LIFT = 0.025;

function addQuad(
  b: MeshBuilder,
  p0: [number, number, number],
  p1: [number, number, number],
  p2: [number, number, number],
  p3: [number, number, number],
  nx: number,
  ny: number,
  nz: number,
  c: RGB,
  worldUv = false,
): void {
  const uv = (p: [number, number, number]): [number, number] => (worldUv ? [p[0] / SLAB_TILE, p[1] / SLAB_TILE] : [0, 0]);
  const [u0, v0] = uv(p0);
  const [u1, v1] = uv(p1);
  const [u2, v2] = uv(p2);
  const [u3, v3] = uv(p3);
  const i0 = b.vertex(p0[0], p0[1], p0[2], nx, ny, nz, c, u0, v0);
  const i1 = b.vertex(p1[0], p1[1], p1[2], nx, ny, nz, c, u1, v1);
  const i2 = b.vertex(p2[0], p2[1], p2[2], nx, ny, nz, c, u2, v2);
  const i3 = b.vertex(p3[0], p3[1], p3[2], nx, ny, nz, c, u3, v3);
  b.quad(i0, i1, i2, i3);
}

function addStrip(
  topMesh: MeshBuilder,
  sideMesh: MeshBuilder,
  strip: CurbStrip,
  topTone: RGB,
  kerbTone: RGB,
  fasciaTone: RGB,
  soffitTone: RGB,
  marks?: ArrayLike<number>,
): void {
  const secs = strip.sections;
  const n = secs.length;
  if (n < 2) return;
  const isIsland = strip.kind === 'island';
  // The mark of each stretch between two sections, and of the cap at either end its stretch's.
  const [topMark, sideMark] = [topMesh.mark, sideMesh.mark];
  const mark = (i: number): void => {
    topMesh.mark = sideMesh.mark = marks ? marks[i] : topMark;
  };

  for (let i = 0; i < n - 1; i += 1) {
    const s0 = secs[i];
    const s1 = secs[i + 1];
    mark(i);
    // Top walking surface: (A0, B0, B1, A1), normal = normalize((B0 - A0) x (A1 - A0)) pointing +Z.
    const ux = s0.bx - s0.ax;
    const uy = s0.by - s0.ay;
    const uz = s0.zb - s0.za;
    const vx = s1.ax - s0.ax;
    const vy = s1.ay - s0.ay;
    const vz = s1.za - s0.za;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const nl = Math.hypot(nx, ny, nz) || 1;
    if (nz < 0) {
      nx = -nx;
      ny = -ny;
      nz = -nz;
    }
    nx /= nl;
    ny /= nl;
    nz /= nl;
    addQuad(
      topMesh,
      [s0.ax, s0.ay, s0.za],
      [s0.bx, s0.by, s0.zb],
      [s1.bx, s1.by, s1.zb],
      [s1.ax, s1.ay, s1.za],
      nx,
      ny,
      nz,
      topTone,
      true,
    );

    // Travel vector along A and outward normal (-R) facing the roadway.
    const tlA = Math.hypot(s1.ax - s0.ax, s1.ay - s0.ay) || 1;
    const txA = (s1.ax - s0.ax) / tlA;
    const tyA = (s1.ay - s0.ay) / tlA;
    const outAx = -tyA;
    const outAy = txA;
    const botA0 = strip.elevated ? s0.za - KERB_RISE - KERB_TUCK : s0.za - KERB_RISE - GROUND_SKIRT;
    const botA1 = strip.elevated ? s1.za - KERB_RISE - KERB_TUCK : s1.za - KERB_RISE - GROUND_SKIRT;
    addQuad(
      sideMesh,
      [s0.ax, s0.ay, s0.za],
      [s1.ax, s1.ay, s1.za],
      [s1.ax, s1.ay, botA1],
      [s0.ax, s0.ay, botA0],
      outAx,
      outAy,
      0,
      kerbTone,
    );

    // Far edge B: kerb facing the inner roadway for center islands; slab edge down to soffit for elevated sidewalks.
    const tlB = Math.hypot(s1.bx - s0.bx, s1.by - s0.by) || 1;
    const txB = (s1.bx - s0.bx) / tlB;
    const tyB = (s1.by - s0.by) / tlB;
    const outBx = tyB;
    const outBy = -txB;
    if (isIsland) {
      const botB0 = strip.elevated ? s0.zb - KERB_RISE - KERB_TUCK : s0.zb - KERB_RISE - GROUND_SKIRT;
      const botB1 = strip.elevated ? s1.zb - KERB_RISE - KERB_TUCK : s1.zb - KERB_RISE - GROUND_SKIRT;
      addQuad(
        sideMesh,
        [s1.bx, s1.by, s1.zb],
        [s0.bx, s0.by, s0.zb],
        [s0.bx, s0.by, botB0],
        [s1.bx, s1.by, botB1],
        outBx,
        outBy,
        0,
        kerbTone,
      );
    } else if (strip.elevated) {
      addQuad(
        sideMesh,
        [s1.bx, s1.by, s1.zb],
        [s0.bx, s0.by, s0.zb],
        [s0.bx, s0.by, s0.bottomZ],
        [s1.bx, s1.by, s1.bottomZ],
        outBx,
        outBy,
        0,
        fasciaTone,
      );
    }

    // Elevated underside soffit tying roadway decks and terminal together into one continuous structure.
    if (strip.elevated) {
      const w0 = Math.hypot(s0.bx - s0.ax, s0.by - s0.ay) || 1;
      const w1 = Math.hypot(s1.bx - s1.ax, s1.by - s1.ay) || 1;
      const inA0 = Math.min(SOFFIT_INSET, w0 * 0.25) / w0;
      const inA1 = Math.min(SOFFIT_INSET, w1 * 0.25) / w1;
      const inB0 = isIsland ? Math.min(SOFFIT_INSET, w0 * 0.25) / w0 : 0;
      const inB1 = isIsland ? Math.min(SOFFIT_INSET, w1 * 0.25) / w1 : 0;
      const sa0x = s0.ax + (s0.bx - s0.ax) * inA0;
      const sa0y = s0.ay + (s0.by - s0.ay) * inA0;
      const sb0x = s0.bx - (s0.bx - s0.ax) * inB0;
      const sb0y = s0.by - (s0.by - s0.ay) * inB0;
      const sa1x = s1.ax + (s1.bx - s1.ax) * inA1;
      const sa1y = s1.ay + (s1.by - s1.ay) * inA1;
      const sb1x = s1.bx - (s1.bx - s1.ax) * inB1;
      const sb1y = s1.by - (s1.by - s1.ay) * inB1;
      addQuad(
        sideMesh,
        [sa0x, sa0y, s0.bottomZ],
        [sa1x, sa1y, s1.bottomZ],
        [sb1x, sb1y, s1.bottomZ],
        [sb0x, sb0y, s0.bottomZ],
        0,
        0,
        -1,
        soffitTone,
      );
    }
  }

  // Start end cap (facing -T) and finish end cap (facing +T).
  mark(0);
  const first = secs[0];
  const next = secs[1];
  const fl = Math.hypot(next.ax - first.ax, next.ay - first.ay) || 1;
  const startNx = -(next.ax - first.ax) / fl;
  const startNy = -(next.ay - first.ay) / fl;
  const startBotA = strip.elevated ? first.bottomZ : first.za - KERB_RISE - GROUND_SKIRT;
  const startBotB = strip.elevated ? first.bottomZ : first.zb - KERB_RISE - GROUND_SKIRT;
  addQuad(
    sideMesh,
    [first.bx, first.by, first.zb],
    [first.ax, first.ay, first.za],
    [first.ax, first.ay, startBotA],
    [first.bx, first.by, startBotB],
    startNx,
    startNy,
    0,
    strip.elevated ? fasciaTone : kerbTone,
  );

  mark(n - 2);
  const prev = secs[n - 2];
  const last = secs[n - 1];
  const ll = Math.hypot(last.ax - prev.ax, last.ay - prev.ay) || 1;
  const endNx = (last.ax - prev.ax) / ll;
  const endNy = (last.ay - prev.ay) / ll;
  const endBotA = strip.elevated ? last.bottomZ : last.za - KERB_RISE - GROUND_SKIRT;
  const endBotB = strip.elevated ? last.bottomZ : last.zb - KERB_RISE - GROUND_SKIRT;
  addQuad(
    sideMesh,
    [last.ax, last.ay, last.za],
    [last.bx, last.by, last.zb],
    [last.bx, last.by, endBotB],
    [last.ax, last.ay, endBotA],
    endNx,
    endNy,
    0,
    strip.elevated ? fasciaTone : kerbTone,
  );
  topMesh.mark = topMark;
  sideMesh.mark = sideMark;
}

function addCrosswalk(builder: MeshBuilder, cw: CurbCrosswalk, lift: number, paint: RGB): void {
  const tx = Math.cos(cw.heading);
  const ty = Math.sin(cw.heading);
  const rx = ty;
  const ry = -tx;
  const usable = cw.span - 2 * STRIPE_EDGE_INSET;
  if (usable < STRIPE_WIDTH) return;
  const count = Math.max(2, Math.floor((usable + STRIPE_PITCH - STRIPE_WIDTH) / STRIPE_PITCH));
  const step = count > 1 ? (usable - STRIPE_WIDTH) / (count - 1) : 0;
  const hl = cw.width / 2;
  const hw = STRIPE_WIDTH / 2;
  const z = cw.z + lift;
  for (let i = 0; i < count; i += 1) {
    const off = -cw.span / 2 + STRIPE_EDGE_INSET + hw + i * step;
    const cx = cw.x + rx * off;
    const cy = cw.y + ry * off;
    // Counter-clockwise viewed from +Z: (e1 = +R, e2 = +T) => R x T = +Z.
    const p0: [number, number, number] = [cx - rx * hw - tx * hl, cy - ry * hw - ty * hl, z];
    const p1: [number, number, number] = [cx + rx * hw - tx * hl, cy + ry * hw - ty * hl, z];
    const p2: [number, number, number] = [cx + rx * hw + tx * hl, cy + ry * hw + ty * hl, z];
    const p3: [number, number, number] = [cx - rx * hw + tx * hl, cy - ry * hw + ty * hl, z];
    addQuad(builder, p0, p1, p2, p3, 0, 0, 1, paint);
  }
}

/**
 * Build the 3D meshes for all terminal sidewalks, center islands and crosswalks. `cut` gives each
 * that has some over an arrivals curb a twin without it, which the Arrivals view draws instead
 * (cut-away.ts).
 */
export function deckMeshes(decks: CurbDecks, cut?: CutAway) {
  const topBuilder = new MeshBuilder();
  const sideBuilder = new MeshBuilder();
  const groundWalks = new MeshBuilder();
  const raisedWalks = new MeshBuilder();

  const sidewalkTop = shade(PALETTE.concrete, 1.08);
  const islandTop = shade(PALETTE.concrete, 1.03);
  const kerbTone = shade(PALETTE.concrete, 0.85);
  const fasciaTone = PALETTE.concrete;
  const soffitTone = shade(PALETTE.concrete, 0.7);

  const marksOf = (strip: CurbStrip): Uint8Array | undefined => cut?.over.strips.get(strip);
  /** Each strip whose top is drawn, the pieces bridging two of them too. */
  const drawn: CurbStrip[] = [...decks.sidewalks, ...decks.islands];
  for (const strip of decks.sidewalks) addStrip(topBuilder, sideBuilder, strip, sidewalkTop, kerbTone, fasciaTone, soffitTone, marksOf(strip));
  // Bridge tiny angular pie-slice seams where two consecutive curb edges of the same building and
  // floor meet at a bend (e.g. lane-count transitions along a curved terminal frontage).
  for (const a of decks.sidewalks) {
    const end = a.sections[a.sections.length - 1];
    for (const b of decks.sidewalks) {
      if (b === a || b.building !== a.building || b.floor !== a.floor || b.elevated !== a.elevated) continue;
      const start = b.sections[0];
      const gapA = Math.hypot(start.ax - end.ax, start.ay - end.ay);
      const gapB = Math.hypot(start.bx - end.bx, start.by - end.by);
      if (gapA > 3 || gapB > 8 || (gapA < 0.05 && gapB < 0.05)) continue;
      // Left out with either stretch it bridges.
      const bridged = (marksOf(a)?.[a.sections.length - 2] ?? 0) || (marksOf(b)?.[0] ?? 0);
      const bridge = { ...a, sections: [end, start] };
      addStrip(topBuilder, sideBuilder, bridge, sidewalkTop, kerbTone, fasciaTone, soffitTone, [bridged]);
      drawn.push(bridge);
    }
  }
  for (const strip of decks.islands) addStrip(topBuilder, sideBuilder, strip, islandTop, kerbTone, fasciaTone, soffitTone, marksOf(strip));

  for (const cw of decks.crosswalks) {
    raisedWalks.mark = cut?.over.crosswalks.has(cw) ? 1 : 0;
    if (cw.z > ELEVATED_FROM) addCrosswalk(raisedWalks, cw, ELEVATED_STRIPE_LIFT, PALETTE.paintWhite);
    else addCrosswalk(groundWalks, cw, 0, PALETTE.paintWhite);
  }
  raisedWalks.mark = 0;

  // With what lies over the arrivals curbs left out, an arrivals walk that lies below the ground,
  // as Terminal 1's sidewalk does down to its sunken road, is seen with the ground left undrawn
  // over it, as over a road in a cutting (cuttings.ts): marked where it is seen, at its own height,
  // so that no gap opens at its edges.
  const sunken = new MeshBuilder();
  for (const strip of cut ? drawn : []) {
    if (strip.floor !== 'arrivals' || strip.elevated || !strip.sections.some((q) => Math.min(q.za, q.zb) < -CUT_BELOW)) continue;
    for (let i = 0; i + 1 < strip.sections.length; i += 1) {
      const [s0, s1] = [strip.sections[i], strip.sections[i + 1]];
      addQuad(sunken, [s0.ax, s0.ay, s0.za], [s0.bx, s0.by, s0.zb], [s1.bx, s1.by, s1.zb], [s1.ax, s1.ay, s1.za], 0, 0, 1, sidewalkTop);
    }
  }
  return { topBuilder, sideBuilder, groundWalks, raisedWalks, sunken };
}

export function buildCurbDeckMeshes(decks: CurbDecks, cut?: CutAway) {
  return drawDecks(deckMeshes(decks, cut), cut);
}

export function drawDecks(meshes: ReturnType<typeof deckMeshes>, cut?: CutAway): THREE.Group {
  const group = new THREE.Group();
  group.name = 'curb-decks';
  const { topBuilder, sideBuilder, groundWalks, raisedWalks, sunken } = meshes;
  if (topBuilder.vertexCount) {
    const topMat = new THREE.MeshStandardMaterial({ vertexColors: true, map: slabTexture(), roughness: 0.9, metalness: 0 });
    const tops = solidMesh(topBuilder, topMat, 'curb-sidewalks');
    group.add(tops);
    cut?.twin(tops, topBuilder);
  }
  if (sideBuilder.vertexCount) {
    const sideMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 });
    const sides = solidMesh(sideBuilder, sideMat, 'curb-structures');
    group.add(sides);
    cut?.twin(sides, sideBuilder);
  }
  if (groundWalks.vertexCount) {
    group.add(decalMesh(groundWalks, ORDER.paintText + 1, decalMaterial(), 'curb-crosswalks-ground'));
  }
  if (cut && sunken.vertexCount) {
    const opening = new THREE.Mesh(sunken.build(), mark(OPENED));
    opening.name = 'curb-sunken-openings';
    opening.renderOrder = -1000;
    opening.matrixAutoUpdate = false;
    group.add(opening);
    cut.only(opening);
  }
  if (raisedWalks.vertexCount) {
    const walkMat = new THREE.MeshLambertMaterial({
      vertexColors: true,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -12,
    });
    const mesh = new THREE.Mesh(raisedWalks.build(), walkMat);
    mesh.name = 'curb-crosswalks-raised';
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
    cut?.twin(mesh, raisedWalks);
  }

  return group;
}
