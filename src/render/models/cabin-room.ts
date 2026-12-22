// One reusable room in aircraft-local coordinates. Looking down removes
// the roof. From the side only the walls between the eye and the aisle drop.
import * as THREE from 'three';
import { airframe, type AirframeType } from '../../shared/airframe.ts';
import { CABIN_FLOOR_DEPTH, cabinOf, type Cabin, type CabinClass, type CabinDeck } from '../../shared/cabin.ts';
import { rgb, shade } from '../builder.ts';
import { stepMounts } from './crew-step.ts';
import { CabinParts, cabinSeats } from './cabin-seats.ts';
import { placard } from './cabin-signs.ts';
import { deckSlab, forwardStair, upperVestibule } from './cabin-stairs.ts';
import { cabinWall } from './cabin-walls.ts';
import { CEILING } from './cabin-bin.ts';
import { serviceWall, cabinLighting, doorMarker } from './cabin-service.ts';
import { CabinLockers } from './cabin-lockers.ts';
import { CabinLight } from './cabin-light.ts';
import { crossingFittings } from './cabin-crossing.ts';

function cabinFinish(light: CabinLight): THREE.Material {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, side: THREE.DoubleSide });
  light.apply(material);
  return material;
}

const SECTION_CARPET: Record<CabinClass, { floor: number; aisle: number; trim: number; curtain: number; trimMetal: number; label: string }> = {
  first: { floor: 0x3b262c, aisle: 0x4b2e36, trim: 0xd1b37d, curtain: 0x522833, trimMetal: 0xcfb27c, label: 'FIRST' },
  business: { floor: 0x213042, aisle: 0x2a3f57, trim: 0xb7a789, curtain: 0x1d3450, trimMetal: 0xc2a26b, label: 'BUSINESS' },
  premium: { floor: 0x233b44, aisle: 0x2d505c, trim: 0x7eb8be, curtain: 0x1d505d, trimMetal: 0x9aa6b1, label: 'PREMIUM' },
  economy: { floor: 0x28333f, aisle: 0x40566a, trim: 0x9faea5, curtain: 0x2c4763, trimMetal: 0x9aa6b1, label: 'ECONOMY' },
};

function floorParts(c: Cabin, deck: CabinDeck, outer: number): CabinParts {
  const b = new CabinParts();
  stepMounts(b,deck.seats);
  deckSlab(b, c, outer, -CABIN_FLOOR_DEPTH / 2, CABIN_FLOOR_DEPTH, 0x28333f, deck !== c.decks[0]);
  const end = c.door - 0.56;
  // Base aisle runner + class-distinct carpet & aisle strips per cabin section.
  for (const y of deck.aisles) {
    const run = end - c.aft, x = c.aft + run / 2;
    b.block(x, y, 0.001, run, 0.55, 0.002, 0x40566a);
    for (const side of [-1, 1]) {
      b.block(x, y + side * 0.246, 0.002, run, 0.013, 0.003, 0x9faea5);
      b.block(x, y + side * 0.276, 0.002, run, 0.031, 0.003, 0x111d2a);
    }
  }
  for (const sec of deck.sections) {
    if (sec.cabinClass === 'economy') continue;
    const style = SECTION_CARPET[sec.cabinClass];
    const lo = Math.max(c.aft + 0.12, sec.aft), hi = Math.min(end - 0.04, sec.fore);
    if (hi <= lo + 0.1) continue;
    const mid = (lo + hi) / 2, len = hi - lo;
    // Seating deck carpet tint + matching aisle runner & gold/silver accent borders.
    b.block(mid, 0, 0.0005, len, deck.wall * 2 - 0.06, 0.001, style.floor);
    for (const y of deck.aisles) {
      b.block(mid, y, 0.0015, len, 0.51, 0.002, style.aisle);
      for (const side of [-1, 1]) {
        b.block(mid, y + side * 0.246, 0.0026, len, 0.015, 0.003, style.trim);
      }
    }
  }
  b.block((c.fore + end) / 2, 0, 0.001, c.fore - end, deck.wall * 2, 0.002, 0x7a8790);
  // The transverse aisle is a continuous piece of non-slip flooring.
  // Its edge strips run to the door sills rather than underneath the seats.
  for (const { x, width } of c.exits) {
    b.block(x, 0, 0.003, width, deck.wall * 2, 0.004, 0x6b7b87);
    for (const dir of [-1,1]) {
      b.block(x + dir * (width/2 - 0.040), 0, 0.005, 0.065, deck.wall * 2, 0.002, 0x364553);
      b.block(x + dir * (width/2 - 0.040), 0, 0.006, 0.018, deck.wall * 2, 0.002, 0xd7edc7);
    }
  }
  return b;
}

/** Sleek class divider bulkheads and gathered curtains between cabin classes, keeping
 * every aisle corridor (`|y - aisle| < 0.275`) completely clear for walking and sightlines. */
function classDividers(deck: CabinDeck): CabinParts | null {
  if (!deck.dividers.length) return null;
  const b = new CabinParts();
  const clearHalf = 0.276;
  const aislesSorted = [...deck.aisles].sort((a, q) => a - q);
  // Partition [-wall, +wall] into solid lateral spans between the outer walls and the clear aisles.
  const spans: [number, number][] = [];
  let cursor = -deck.wall + 0.02;
  for (const aisle of aislesSorted) {
    if (aisle - clearHalf > cursor + 0.12) spans.push([cursor, aisle - clearHalf]);
    cursor = aisle + clearHalf;
  }
  if (deck.wall - 0.02 > cursor + 0.12) spans.push([cursor, deck.wall - 0.02]);

  const warmInk = shade(rgb(0xfff4dc), 2.0);
  for (const div of deck.dividers) {
    const foreStyle = SECTION_CARPET[div.foreClass];
    const aftStyle = SECTION_CARPET[div.aftClass];
    const panelHex = div.foreClass === 'first' ? 0x5c3e2a : div.foreClass === 'business' ? 0x314152 : 0xcbd3d7;
    const linerHex = div.foreClass === 'first' ? 0xe7dfd1 : 0xdbe1e4;
    const h = 1.62;
    for (const [y0, y1] of spans) {
      const w = y1 - y0, cy = (y0 + y1) / 2;
      // Thin structural bulkhead (6 cm thick) with metallic top rail, wood/liner faces and kick plate.
      b.block(div.x, cy, h / 2, 0.056, w, h, panelHex, 0.012);
      b.block(div.x - 0.024, cy, h / 2 + 0.06, 0.012, w - 0.04, h - 0.18, linerHex, 0.006);
      b.block(div.x, cy, 0.06, 0.062, w, 0.12, 0x26323e, 0.006);
      b.block(div.x, cy, h + 0.014, 0.068, w + 0.006, 0.028, foreStyle.trimMetal, 0.008);
      // Gathered fabric divider curtain tucked cleanly onto the aisle-facing edge of the bulkhead.
      for (const edgeY of [y0, y1]) {
        const nearAisle = aislesSorted.some(a => Math.abs(Math.abs(edgeY - a) - clearHalf) < 0.02);
        if (!nearAisle) continue;
        const inward = edgeY === y0 ? 1 : -1;
        for (let fold = 0; fold < 3; fold++) {
          b.block(div.x - 0.012 + (fold % 2) * 0.014, edgeY + inward * (0.032 + fold * 0.032), h / 2 + 0.03,
            0.032, 0.028, h - 0.10, foreStyle.curtain, 0.010);
        }
      }
      // Subtle class badge on the aft-facing bulkhead looking towards the higher class (on the widest span).
      if (w >= 0.85) {
        const tag = foreStyle.label;
        const pw = tag.length * 0.034 + 0.08;
        b.block(div.x - 0.033, cy, 1.38, 0.012, pw, 0.082, 0x1a2735, 0.005);
        placard(b, div.x - 0.040, cy, 1.38, -1, 0).words(tag, 0, 0.032, warmInk, 0.004);
        const aftTag = aftStyle.label;
        const aw = aftTag.length * 0.030 + 0.07;
        b.block(div.x + 0.033, cy, 1.38, 0.012, aw, 0.076, 0x1a2735, 0.005);
        placard(b, div.x + 0.040, cy, 1.38, 1, 0).words(aftTag, 0, 0.028, warmInk, 0.004);
      }
    }
  }
  return b;
}

function aftBulkhead(c: Cabin, deck: CabinDeck): CabinParts {
  const b = new CabinParts();
  const x = c.aft;
  b.block(x + 0.045, 0, CEILING / 2, 0.09, 2 * deck.wall, CEILING, 0xd3dbdd);
  b.block(x + 0.106, 0, 0.975, 0.041, 0.792, 1.95, 0x465564, 0.018);
  b.block(x + 0.129, 0, 0.975, 0.025, 0.75, 1.91, 0x8a9da7, 0.009);
  b.block(x + 0.156, -0.273, 0.891, 0.06, 0.061, 0.229, 0x465564, 0.025);
  const depth = 0.45;
  for (const side of [-1, 1]) {
    const w = deck.wall - 0.455, y = side * (0.455 + w / 2);
    const unit = (u: number, h: number, d: number, width: number, height: number, colour: number) =>
      b.block(x + u, y, h, d, width, height, colour, 0.01);
    unit(0.09 + depth / 2, 0.95, depth, w, 1.90, 0x96a2ab);
    unit(depth + 0.098, 1.012, 0.076, w, 0.059, 0x374754);
    unit(depth + 0.096, 1.627, 0.022, w - 0.031, 0.501, 0xd1d8d8);
    const n = Math.round(w / 0.37);
    for (let i = 0; i < n; i++) {
      const cy = y - w / 2 + (i + 0.5) * w / n;
      b.block(x + (depth + 0.098), cy, 0.507, 0.038, w / n - 0.02, 0.87, 0x51636c, 0.009);
      b.block(x + (depth + 0.125), cy, 0.862, 0.021, w / n - 0.074, 0.052, 0xd8e1e2, 0.008);
      b.block(x + (depth + 0.131), cy, 0.753, 0.031, 0.058, 0.088, 0xba4430, 0.011);
    }
  }
  return b;
}

export class CabinRoom {
  readonly group = new THREE.Group();
  readonly deck: CabinDeck;
  readonly lockers: CabinLockers;
  readonly light = new CabinLight();
  private readonly material = cabinFinish(this.light);
  private readonly sides: { side: number; wall: THREE.Mesh }[] = [];
  private readonly top: THREE.Mesh;
  private readonly cabin: Cabin;

  constructor(type: AirframeType, side: number, level: number) {
    const c = this.cabin = cabinOf(type), d = this.deck = c.decks[level];
    this.group.name = 'cabin-' + type.id + '-' + level;
    this.group.position.y = d.floor;
    const outer = level ? d.wall + 0.183 : airframe(type).ry;
    const put = (b: CabinParts, name: string) => {
      const mesh = new THREE.Mesh(b.build(), this.material);
      mesh.name = 'cabin-' + name;
      mesh.castShadow = mesh.receiveShadow = true;
      this.group.add(mesh);
      return mesh;
    };
    put(floorParts(c, d, outer), 'floor');
    if (c.decks.length > 1) put(forwardStair(c, level), 'stairs');
    this.group.add(...cabinSeats(d, this.material));
    const dividers = classDividers(d);
    if (dividers) put(dividers, 'class-dividers');
    const service = serviceWall(c, d, CEILING);
    const crossings = crossingFittings(service, c, d);
    put(service, 'service');
    put(aftBulkhead(c, d), 'aft-bulkhead');
    for (const sign of [-1, 1]) {
      const { rim, panel } = cabinWall(c, d, sign, outer, !level && sign === side, crossings);
      doorMarker(panel, c, d, sign, !level && sign === side);
      put(rim, 'sill');
      const wall = put(panel, 'wall');
      this.sides.push({ side: sign, wall });
    }
    this.lockers = new CabinLockers(c, level, this.material);
    this.group.add(...this.lockers.groups);
    const top = new CabinParts();
    deckSlab(top, c, outer, CEILING + 0.015, 0.030, 0xd9e0e1, level + 1 < c.decks.length);
    if (level + 1 < c.decks.length) upperVestibule(top, c);
    cabinLighting(top, c, d, side || 1, CEILING);
    this.top = put(top, 'ceiling');
  }

  /** Eye in the local body frame used by the aircraft renderer. */
  reveal(eye: THREE.Vector3, focusZ = 0): void {
    const h = eye.y - this.deck.floor;
    const below = h < CEILING;
    const inside = below && Math.abs(eye.z) < this.deck.wall;
    this.top.visible = inside || below && Math.abs(eye.x - this.cabin.door) < 0.54;
    this.lockers.reveal(eye, h, focusZ);
    for (const { side, wall } of this.sides) {
      wall.visible = below || -side * eye.z < this.deck.wall;
    }
  }

  dispose(): void {
    this.group.traverse(node => {
      if (node instanceof THREE.InstancedMesh) node.dispose();
      if (node instanceof THREE.Mesh) node.geometry.dispose();
    });
    this.lockers.dispose();
    this.material.dispose();
  }
}
