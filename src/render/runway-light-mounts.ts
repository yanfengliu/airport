// Hardware remains in the daylight and on a dark circuit. A tiny fitted cover plate
// in the movement area, breakaway posts on the shoulder and lamp racks over the bay.
import * as THREE from 'three';
import { box, disc, MeshBuilder, rgb, shade, type RGB } from './builder.ts';
import type { LightRack, RunwayLamp, RunwayLighting } from './runway-lights.ts';

const steel = rgb(0x858e92), trim = rgb(0xc9ced1), ring = rgb(0x343d46), lens = rgb(0xb5cbc9);
const ochre = rgb(0xde8616), amber = rgb(0xffbd26), timber = rgb(0x756757);

function inset(): MeshBuilder {
  const b = new MeshBuilder();
  disc(b, 0, 0, 0.004, 0.155, ring, 12);
  disc(b, 0, 0, 0.006, 0.129, steel, 12);
  for (const side of [-1, 1]) {
    const a = side * 0.02, z = side * 0.09;
    const c = side === 1 ? lens : trim;
    b.quad(b.vertex(a, -side * 0.043, 0.012, 0, 0, 1, ring), b.vertex(z, -side * 0.054, 0.008, 0, 0, 1, c),
      b.vertex(z, side * 0.054, 0.008, 0, 0, 1, c), b.vertex(a, side * 0.043, 0.012, 0, 0, 1, ring));
    for (const x of [-0.069, 0.069]) disc(b, x, side * 0.089, 0.008, 0.011, ring, 4);
  }
  return b;
}

/** A turned body, along +x on a pier, upright on a post. Its last ring is capped. */
function shell(b: MeshBuilder, profile: [number, number, RGB][], upright: boolean): void {
  const n = upright ? 8 : 16;
  let previous: number[] = [];
  for (const [s, r, c] of profile) {
    const row = [];
    for (let i = 0; i < n; i++) {
      const t = i * 2 * Math.PI / n, u = Math.cos(t), v = Math.sin(t);
      row.push(upright ? b.vertex(u * r, v * r, s, u, v, 0, c) : b.vertex(s, u * r, v * r, 0, u, v, c));
    }
    if (previous.length) for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      b.quad(previous[i], previous[j], row[j], row[i]);
    }
    previous = row;
  }
  const [s, r, c] = profile[profile.length - 1];
  if (upright) disc(b, 0, 0, s, r, c, n);
  else {
    // Segmented concentric ridges return different highlights across the convex glass.
    for (const [radius, depth, slope, tint] of [[1, 0, .56, .52], [.86, .002, .26, 1.07],
      [.72, .004, .46, .68], [.55, .005, .19, 1.04], [.32, .006, .34, .76]] as const) {
      const row = [];
      for (let i = 0; i < n; i++) {
        const t = i * 2 * Math.PI / n, u = Math.cos(t), v = Math.sin(t);
        row.push(b.vertex(s + depth, u * radius * r, v * radius * r,
          Math.sqrt(1-slope*slope), u * slope, v * slope, shade(c, tint)));
      }
      if (radius !== 1) for (let i = 0; i < n; i++) {
        const j = (i+1)%n;
        b.quad(previous[i],previous[j],row[j],row[i]);
      }
      previous = row;
    }
    const centre = b.vertex(s+.007, 0, 0, 1, 0, 0, trim);
    for (let i = 0; i < n; i++) b.tri(centre, previous[i], previous[(i + 1) % n]);
  }
}

function shoulder(): MeshBuilder {
  const b = new MeshBuilder();
  // Local origin is the middle of the double-sided glass.
  disc(b, 0, 0, -0.384, 0.17, steel, 10);
  shell(b, [[-0.389, 0.055, ochre], [-0.31, 0.035, amber], [-0.155, 0.035, ochre],
    [-0.12, 0.092, amber], [-0.069, 0.092, ochre], [-0.064, 0.067, trim],
    [0.048, 0.067, lens], [0.057, 0.083, ring], [0.079, 0.079, amber]], true);
  return b;
}

function projector(flasher: boolean, glass: RGB = lens): MeshBuilder {
  const b = new MeshBuilder();
  // Mount it by the yoke behind the lens, with a shallow dark hood.
  const base = flasher ? -0.65 : -0.31;
  box(b, -0.14, 0, base, -0.095, 0.038, 0.038, 0, ochre, amber);
  box(b, -0.14, 0, -0.155, -0.086, 0.068, 0.118, 0, steel, trim);
  box(b, -0.175, 0, -0.09, 0.09, 0.08, 0.088, 0, ochre, amber);
  shell(b, [[-0.195, 0.088, ochre], [-0.089, 0.136, amber], [-0.031, 0.136, ring],
    [-0.022, 0.128, steel], [-0.017, 0.121, trim], [-0.014, 0.108, ring], [-0.008, 0.10, glass]], false);
  for (const side of [-1,1]) {
    box(b, -0.13, side*.121, -.14, .02, .022, .009, 0, steel, trim);
    box(b, -0.13, side*.133, -.018, .018, .018, .01, 0, ring, steel);
    for (const vertical of [-1,1]) box(b, -.021, side*.081, vertical*.081-.005, vertical*.081+.005, .013, .005, 0, steel, trim);
  }
  if (flasher) {
    box(b, -0.14, 0, -0.65, -0.60, 0.24, 0.23, 0, steel, trim);
    box(b, -0.17, 0, -0.56, -0.27, 0.105, 0.115, 0, ochre, amber);
  }
  return b;
}

function rack(b: MeshBuilder, r: LightRack): void {
  const u = Math.cos(r.heading), v = Math.sin(r.heading);
  // The support line sits 14 cm behind the glass. Positive across is left
  // of the landing direction, opposite the way the bulbs face.
  const part = (along: number, across: number, bottom: number, top: number, depth: number, half: number, c: RGB) => {
    box(b, r.x + u * along + v * across, r.y + v * along - u * across,
      bottom, top, depth, half, r.heading, c, shade(c, 1.18));
  };
  const a = Math.min(-r.span - 0.26, r.access - 0.22), z = Math.max(r.span + 0.26, r.access + 0.22);
  const mid = (z + a) / 2, extent = (z - a) / 2;
  // Same 2.6 m deck elevation as ground.ts. Pilings continue below low water.
  part(-0.32, mid, 2.44, 2.595, 0.46, extent, timber);
  part(-0.731, mid, 2.59, 2.66, 0.032, extent, steel);
  part(0.1, mid, 2.59, 2.66, 0.028, extent, steel);
  part(-0.14, mid, 2.89, 3.022, 0.078, extent, steel);
  part(-0.14, mid, 2.99, 3.03, 0.09, extent, ochre);
  part(-0.058, mid, 2.93, 2.952, 0.012, extent, ring);
  const intervals = Math.ceil((z - a) / 4);
  for (let i = 0; i <= intervals; i++) {
    const across = a + 0.15 + (z - a - 0.30) * i / intervals;
    part(-0.29, across, -2, 2.45, 0.104, 0.104, timber);
    part(-0.14, across, 2.58, 2.90, 0.055, 0.055, steel);
  }
  part(-0.50, 0, 2.6, 2.97, 0.11, 0.18, steel);
  part(-0.50, 0, 2.97, 2.99, 0.125, 0.195, trim);
}

// Cap the edges of the mapped pier decks under the service runs. Give the
// otherwise one-sided boardwalk a fascia, longitudinal conduit and curb.
function pierEdges(b: MeshBuilder, line: readonly number[]): void {
  for (let i = 2; i < line.length; i += 2) {
    const dx = line[i]-line[i-2], dy = line[i+1]-line[i-1], span = Math.hypot(dx,dy);
    if (!span) continue;
    const h = Math.atan2(dy,dx), x = line[i]-dx/2, y = line[i+1]-dy/2;
    for (const side of [-1,1]) {
      const ax = x-dy/span*side*1.15, ay = y+dx/span*side*1.15;
      box(b,ax,ay,2.38,2.63,span/2,.057,h,timber,steel);
      box(b,ax,ay,2.63,2.68,span/2,.032,h,steel,trim);
    }
    for (let d=1.4;d<span;d+=2.8) {
      box(b,line[i]-dx*d/span,line[i+1]-dy*d/span,2.595,2.603,.014,1.09,h,ring,timber);
    }
    // The mapped transverse spurs have long unsupported ends between the
    // existing 18 m pile bents. Carry both curb beams to the last bent.
    if (span < 50) for (const d of [0.55, span - 0.55]) {
      const cx = line[i]-dx*d/span, cy = line[i+1]-dy*d/span;
      box(b,cx,cy,2.29,2.45,.13,1.23,h,timber,steel);
      for (const side of [-1,1]) box(b,cx-dy*.91*side/span,cy+dx*.91*side/span,-2,2.31,.095,.095,h,timber,timber);
    }
  }
}

/** One material, five instanced housings and one static rack mesh, irrespective of
 * lamp count. The PAPI housing itself already belongs to airfield-props. */
export function addRunwayMounts(group: THREE.Group, layout: RunwayLighting, piers: readonly number[][]): void {
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  const matrix = new THREE.Matrix4();
  function copies(name: string, b: MeshBuilder, list: RunwayLamp[]): void {
    if (!list.length) return;
    const mesh = new THREE.InstancedMesh(b.build(), material, list.length);
    mesh.name = 'runway-' + name;
    for (const [i, l] of list.entries()) {
      matrix.makeRotationY(l.aim).setPosition(l.x, l.mount === 'inset' ? 0 : l.h, -l.y);
      mesh.setMatrixAt(i, matrix);
    }
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  copies('insets', inset(), layout.lamps.filter(l => l.mount === 'inset'));
  copies('posts', shoulder(), layout.lamps.filter(l => l.mount === 'post' && l.kind !== 'reil'));
  copies('identifiers', projector(true), layout.lamps.filter(l => l.kind === 'reil'));
  copies('projectors', projector(false), layout.lamps.filter(l => l.mount === 'rack' && l.front !== 'red'));
  copies('red-projectors', projector(false, rgb(0xce2b22)), layout.lamps.filter(l => l.mount === 'rack' && l.front === 'red'));
  const b = new MeshBuilder();
  for (const line of piers) pierEdges(b, line);
  for (const r of layout.racks) rack(b, r);
  // Extra upright for each sequencer above its steady centre lamp.
  for (const l of layout.lamps) if (l.mount === 'rack' && l.kind === 'sequence' && l.h > 3.5) {
    box(b, l.x - 0.20 * Math.cos(l.aim), l.y - 0.20 * Math.sin(l.aim), 3.02, l.h - 0.1, 0.036, 0.036, l.aim, steel, trim);
  }
  const racks = new THREE.Mesh(b.build(), material);
  racks.name = 'runway-racks';
  racks.receiveShadow = true;
  racks.castShadow = true;
  group.add(racks);
}
