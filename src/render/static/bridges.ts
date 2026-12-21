// The jet bridges as mapped, from each terminal door out to its stand. All but the last length of
// each are the fixed walkway: Polyfork's jet bridge's fixed link, tiled along the mapped line, on
// its post at each bend, to the rotunda on its pedestal where the moving tunnel turns. The last
// length telescopes out to the aircraft's door and is drawn as it moves by
// src/render/dynamic/bridge-layer.ts. tools/models/polyfork.ts cuts the bridge into these parts.
// Without the models, each length is a box on a post.

import { lightWalkway } from '../bridge-light.ts';
import * as THREE from 'three';
import { fixedGallery, galleryMesh } from './fixed-gallery.ts';
import { jointRoofAndFloor } from '../dynamic/joint-walls.ts';
import type { Layout } from '../../shared/layout.ts';
import { MeshBuilder, box, extrudePolygon, rgb } from '../builder.ts';
import { flatMaterial, propInstances, type Model, type Models } from '../models/library.ts';
import { solidMesh } from './common.ts';

import { bridgeLines, JET_BRIDGE, type BridgeEnd, type BridgeLine } from '../../shared/jet-bridge.ts';
export { bridgeLines, BRIDGE_FLOOR, BRIDGE_ROOF, BRIDGE_SHORTEST, BRIDGE_PARKED, BRIDGE_RETRACT, ROTUNDA_GAP, JET_BRIDGE, parkedReach, type BridgeEnd, type Length } from '../../shared/jet-bridge.ts';

export const BRIDGE_TUNNEL = rgb(0xcfd3d6);
export const BRIDGE_STEEL = rgb(0x8a9097);

/** The parts of the bridge, by model id. */
export const BRIDGE_PARTS = {
  link: 'jet-bridge-link',
  post: 'jet-bridge-post',
  rotunda: 'jet-bridge-rotunda',
  tunnel: 'jet-bridge-tunnel',
  cab: 'jet-bridge-cab',
  wheels: 'jet-bridge-wheels',
  legs: 'jet-bridge-legs',
  lift: 'jet-bridge-lift',
} as const;

export interface Bridges {
  group: THREE.Group;
  /** The moving ends, for the bridge layer. */
  ends: BridgeEnd[];
}

/** Open-ended fallback gallery, with a real upward-facing floor at local height zero. */
export function fallbackGallery(b: MeshBuilder, x: number, y: number, half: number, width: number, heading: number): void {
  box(b, x, y, -0.15, 0, half, width, heading, BRIDGE_STEEL, BRIDGE_STEEL);
  for (const side of [-1, 1]) {
    box(b, x - Math.sin(heading) * (width - 0.08) * side, y + Math.cos(heading) * (width - 0.08) * side,
      0, 2.6, half, 0.08, heading, BRIDGE_TUNNEL, BRIDGE_TUNNEL);
  }
  box(b, x, y, 2.6, 2.75, half, width, heading, BRIDGE_TUNNEL, BRIDGE_TUNNEL);
}

/** Round landing at a swivel. A square corner would overhang the walking surface of a descending ramp. */
export function fallbackLanding(b: MeshBuilder, x: number, y: number, jointDistance: number): void {
  // Cover the two corners of the mating deck at every swing angle. A disc reaching
  // only the centre of its edge leaves a crescent-shaped hole under the outer foot.
  const radius = Math.hypot(jointDistance, JET_BRIDGE.linkHalf) / Math.cos(Math.PI / 24);
  const ring: number[] = [];
  for (let i = 0; i < 24; i++) {
    const angle = 2 * Math.PI * i / 24;
    ring.push(x + radius * Math.cos(angle), y + radius * Math.sin(angle));
  }
  extrudePolygon(b, { outer: ring }, -0.15, 0, BRIDGE_STEEL, BRIDGE_STEEL);
  extrudePolygon(b, { outer: ring }, 2.6, 2.75, BRIDGE_TUNNEL, BRIDGE_TUNNEL);
}

function fallbackFixed(lines: readonly BridgeLine[]): THREE.Mesh {
  const builder = new MeshBuilder();
  const parts: { end: number; floor: number; support: boolean }[] = [];
  for (const line of lines) {
    for (const l of line.fixed) {
      box(builder, l.x1, l.y1, 0, l.endHeight - 0.15, 0.45, 0.45, l.heading, BRIDGE_STEEL, BRIDGE_STEEL);
      parts.push({ end: builder.vertexCount, floor: l.endHeight, support: true });
    }
    fallbackLanding(builder, line.end.x0, line.end.y0, JET_BRIDGE.tunnel[0] - JET_BRIDGE.rotunda);
    parts.push({ end: builder.vertexCount, floor: line.rotundaHeight, support: false });
  }
  const mesh = solidMesh(builder, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.2 }), 'jet-bridges');
  const pos = mesh.geometry.getAttribute('position');
  const offsets = new Float32Array(pos.count);
  let i = 0;
  for (const part of parts) for (; i < part.end; i++) {
    const height = pos.getY(i);
    offsets[i] = part.support ? height - part.floor : height;
    if (!part.support) pos.setY(i, height + part.floor);
  }
  mesh.geometry.setAttribute('deckOffset', new THREE.BufferAttribute(offsets, 1));
  mesh.geometry.computeVertexNormals();
  mesh.geometry.computeBoundingSphere();
  return mesh;
}

/** Separate the source model's concrete base and column so only its pedestal stretches to the raised floor. */
function rotundaParts(model: Model): { upper: Model; pedestal: Model } {
  const geometry = model.geometry;
  const indices = geometry.getIndex()!;
  const p = geometry.getAttribute('position');
  const upper: number[] = [], pedestal: number[] = [];
  for (let i = 0; i < indices.count; i += 3) {
    const a = indices.getX(i), b = indices.getX(i + 1), c = indices.getX(i + 2);
    // The column meets the bottom casing (y 3.10) at y 3.15.
    const low = Math.min(p.getY(a), p.getY(b), p.getY(c));
    const high = Math.max(p.getY(a), p.getY(b), p.getY(c));
    (low < 3.05 || (low > 3.14 && high < 3.16) ? pedestal : upper).push(a, b, c);
  }
  const part = (index: number[]): Model => {
    const g = geometry.clone();
    g.setIndex(index);
    return { ...model, geometry: g };
  };
  return { upper: part(upper), pedestal: part(pedestal) };
}

export function buildBridges(layout: Pick<Layout, 'airfield' | 'terminals'>, models: Models, lines: readonly BridgeLine[] = bridgeLines(layout), gallery?: ReturnType<typeof galleryMesh>): Bridges {
  const group = new THREE.Group();
  group.name = 'jet-bridges';
  const ends: BridgeEnd[] = [];
  const link = models.get(BRIDGE_PARTS.link);
  const post = models.get(BRIDGE_PARTS.post);
  const rotunda = models.get(BRIDGE_PARTS.rotunda);
  const drawn = link && post && rotunda;
  const posts: { x: number; y: number; h: number; facing: number; sy: number }[] = [];
  const rotundas: { x: number; y: number; h: number; facing: number }[] = [];
  for (const { stand, fixed: lengths, end, rotundaHeight } of lines) {
    const into = lengths.at(-1)?.heading ?? end.heading;
    ends.push({ stand, x0: end.x0, y0: end.y0, x1: end.x1, y1: end.y1, height: rotundaHeight, fixedHeading: into });
    if (!drawn) continue;
    // The rotunda where the end turns, facing along the walkway that comes to it.
    rotundas.push({ x: end.x0 - Math.cos(into) * JET_BRIDGE.rotunda, y: end.y0 - Math.sin(into) * JET_BRIDGE.rotunda, h: rotundaHeight - JET_BRIDGE.linkFloor, facing: into - Math.PI / 2 });
    lengths.forEach((l, k) => {
      const ux = Math.cos(l.heading);
      const uy = Math.sin(l.heading);
      const last = k === lengths.length - 1;
      if (!last) posts.push({ x: l.x1 - ux * JET_BRIDGE.post, y: l.y1 - uy * JET_BRIDGE.post, h: 0, facing: l.heading - Math.PI / 2, sy: (l.endHeight - 0.30) / 3.75 });
    });
  }
  if (drawn) {
    const material = flatMaterial();
    const links = fixedGallery(gallery ?? galleryMesh(lines, layout.terminals.buildings, link.geometry, JET_BRIDGE.linkFloor), lightWalkway(flatMaterial(), 'link'));
    const { upper, pedestal } = rotundaParts(rotunda);
    upper.geometry = jointRoofAndFloor(upper.geometry, JET_BRIDGE.linkFloor);
    const parts = [
      links, propInstances(post, material, posts, 'jet-bridge-posts'),
      propInstances(upper, lightWalkway(flatMaterial(), 'rotunda'), rotundas, 'jet-bridge-rotundas'),
      propInstances(pedestal, material, rotundas.map(p => ({ ...p, sy: (3.15 + p.h) / 3.15, h: 0 })), 'jet-bridge-rotunda-pedestals'),
    ];
    for (const mesh of parts) {
      mesh.castShadow = true;
      group.add(mesh);
    }
  } else {
    const source = new MeshBuilder();
    fallbackGallery(source, 0, 0, 3.35, JET_BRIDGE.linkHalf, 0);
    const landings = fallbackFixed(lines);
    group.add(landings, fixedGallery(galleryMesh(lines, layout.terminals.buildings, source.build(), 0), lightWalkway(new THREE.MeshStandardMaterial({ vertexColors: true }), 'link')));
  }
  return { group, ends };
}
