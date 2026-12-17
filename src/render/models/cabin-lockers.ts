import { Group, InstancedMesh, Matrix4, Mesh, Vector3, type Material } from 'three';
import type { Cabin, CabinSeat } from '../../shared/cabin.ts';
import { CEILING, overheads, SHELF, type Locker } from './cabin-bin.ts';
import { CabinParts } from './cabin-seats.ts';
import { rowMarker } from './cabin-signs.ts';
import { passengerServices, SERVICE_HEIGHT } from './passenger-services.ts';

const TRIM = 0x8294a0, EDGE = 0x506577, WHITE = 0xe4e9e7, BACK = 0x445667;
const WIDTH = SHELF.back - SHELF.front, height = SHELF.hinge - 1.695;

function shelf(side: number, section = false): CabinParts {
  const b = new CabinParts();
  const y = side * WIDTH / 2;
  const skin = SHELF.floor - SERVICE_HEIGHT;
  b.block(0, y, SHELF.floor - SHELF.hinge - skin/2, 1, WIDTH, skin, 0xb4c2c9, 0.003);
  if (section) {
    // The exposed rim follows the same cut as the removed fuselage.
    b.block(0, side * (WIDTH - 0.006), -height + 0.025, 1, 0.014, 0.05, EDGE);
    b.block(0, side * WIDTH, -height + 0.044, 1, 0.006, 0.009, 0xf6b442);
  } else b.block(0, side * (WIDTH - 0.006), -height / 2, 1, 0.012, height, BACK);
  b.block(0, side * 0.010, SHELF.floor - SHELF.hinge - 0.0125, 1, 0.042, 0.025, EDGE, 0.003);
  const end = section ? 0.089 : height;
  for (const sign of [-1, 1]) {
    // Set the side dividers behind the closed panel.
    b.block(sign * 0.494, y + side * 0.008, -height + end / 2, 0.012, WIDTH - 0.016, end, TRIM);
    if (section) b.block(sign * 0.494, y, -height + end, 0.014, WIDTH, 0.006, 0xf6b442);
  }
  return b;
}

function door(side: number): CabinParts {
  const b = new CabinParts();
  // Close onto the shelf with a 1 mm seam above the fixed row strip.
  const lid = SHELF.hinge - SHELF.floor - 0.001;
  // Offset the skin inside the hinge. At 90 degrees the 13 mm
  // inside face clears the tallest roller and the 8 mm latch faces up.
  b.block(0, side * 0.005, -lid / 2, 0.997, 0.016, lid, WHITE, 0.007);
  b.block(0, -side * 0.003, -lid + 0.011, 0.985, 0.003, 0.019, 0xbbc6cd, 0.001);
  b.block(0, -side * 0.004, -height + 0.089, 0.232, 0.004, 0.062, EDGE, 0.002);
  b.block(0, -side * 0.006, -height + 0.097, 0.195, 0.004, 0.031, 0xd2dadb, 0.002);
  b.block(0, -side * 0.006, -height + 0.067, 0.055, 0.004, 0.006, 0x4baa8b);
  return b;
}

interface Rack {
  side: number;
  centre: boolean;
  shown: boolean;
  base: Mesh;
  shelves: InstancedMesh;
  doors: InstancedMesh;
  section?: Mesh;
  panels: Panel[];
}

interface Panel {
  rack: Rack;
  index: number;
  at: number;
  box: Locker;
  opening: number;
}

const across = new Vector3(1, 1, 1);
const matrix = new Matrix4();
function install(panel: Panel, reset: boolean): void {
  const { box, at, rack } = panel;
  const { x, aisle, length, side } = box;
  across.x = length;
  const z = -aisle - side * SHELF.front;
  if (reset) {
    rack.shelves.setMatrixAt(at, matrix.makeScale(length, 1, 1).setPosition(x, SHELF.hinge, z));
    rack.shelves.instanceMatrix.needsUpdate = true;
  }
  matrix.makeRotationX(-side * panel.opening * Math.PI / 2).scale(across);
  rack.doors.setMatrixAt(at, matrix.setPosition(x, SHELF.hinge, z));
  rack.doors.instanceMatrix.needsUpdate = true;
}

/** Removable upper lining, banks of shelves and independently hinged
 * fronts. In cutaway, retain a shelf in use even on the open side. */
export class CabinLockers {
  readonly groups: Group[] = [];
  private readonly banks: Rack[] = [];
  private readonly panels = new Map<CabinSeat, Panel>();
  private readonly active = new Set<Panel>();
  private inspected?: Panel;
  private readonly wall: number;

  constructor(cabin: Cabin, level: number, material: Material) {
    const { lockers } = overheads(cabin, level);
    const { aisles, wall } = cabin.decks[level];
    this.wall = wall;
    for (const aisle of aisles) for (const side of [-1, 1]) {
      const boxes = lockers.filter(box => box.side === side && box.aisle === aisle);
      const first = boxes[0];
      const lineup = new CabinParts();
      const bound = first.centre ? 0 : side * wall;
      const outside = aisle + side * SHELF.back;
      const w = Math.abs(bound - outside);
      // The lining and the lamp behind a locker stop at the same rib.
      // Running the trim across an exit masks the sign and cuts the
      // available headroom over the cross-aisle to just 1.68 m.
      let end = first.x + first.length / 2;
      for (const [i, box] of boxes.entries()) {
        const next = boxes[i + 1];
        if (next && !cabin.exits.some(e => e.x < box.x && e.x > next.x)) continue;
        const start = box.x - box.length / 2;
        const mid = (start + end) / 2, length = end - start;
        lineup.block(mid, outside + side * w / 2, 1.878, length, w, 0.389, 0xbac6cc, 0.01);
        lineup.block(mid, outside + side * w / 2, 1.689, length, w, 0.016, 0xfff3d1, 0.007);
        lineup.block(mid, aisle + side * (SHELF.front + WIDTH / 2), CEILING - 0.006, length, WIDTH, 0.010, EDGE);
        if (next) end = next.x + next.length / 2;
      }
      for (const box of boxes) rowMarker(lineup, box);
      const base = new Mesh(lineup.build(), material);
      base.add(...passengerServices(boxes, material));
      const bank = new Group();
      bank.name = first.centre ? 'cabin-central-bins' : 'cabin-bins';
      const shelves = new InstancedMesh(shelf(side).build(), material, boxes.length);
      const doors = new InstancedMesh(door(side).build(), material, boxes.length);
      bank.add(base, shelves, doors);
      shelves.name = 'locker-shelves';
      doors.name = 'locker-doors';
      // A hidden full bank may be replaced by any single open compartment.
      // Its bounds can move from the nose to the tail in the same frame.
      shelves.frustumCulled = doors.frustumCulled = false;
      for (const part of [base, shelves, doors]) part.castShadow = part.receiveShadow = true;
      this.groups.push(bank);
      const rack: Rack = { side, centre: first.centre, shown: true, base, shelves, doors, panels: [] };
      this.banks.push(rack);
      for (const [index, box] of boxes.entries()) {
        const panel = { rack, index, at: index, box, opening: 0 };
        rack.panels.push(panel);
        install(panel, true);
        for (const seat of box.seats) this.panels.set(seat, panel);
      }
    }
  }

  /** Close the last frame's doors first. Reset only those instances that
   * were moved. No state survives seeking backwards or hiding a traveller. */
  reveal(eye: Vector3, height: number, focusZ: number): void {
    this.inspected = undefined;
    for (const panel of this.active) {
      panel.opening = 0;
      panel.at = panel.index;
      install(panel, true);
    }
    this.active.clear();
    // Above a 45° sightline to seated shoulders, cut the window banks
    // too. Otherwise the plan loses the outer seats along one whole side.
    const sideView = Math.abs(eye.z) > this.wall && height - 1 < Math.abs(eye.z);
    for (const rack of this.banks) {
      const { shelves, doors } = rack;
      // Looking into the nearer aisle shows its complete centre rack.
      // Looking beyond it cuts that rack so the other aisle stays clear.
      rack.shown = height < CEILING || sideView && rack.side * eye.z > 0 && (!rack.centre || rack.side * focusZ > SHELF.front);
      rack.base.visible = rack.shown;
      if (rack.section) rack.section.visible = false;
      shelves.count = doors.count = rack.shown ? doors.instanceMatrix.count : 0;
    }
  }

  open(seat: CabinSeat, fraction: number): void {
    const panel = this.panels.get(seat);
    if (!panel || fraction <= panel.opening) return;
    const { rack } = panel;
    const reset = !rack.shown && !panel.opening;
    if (reset) {
      panel.at = rack.shelves.count++;
      rack.doors.count++;
      this.active.add(rack.panels[panel.at]);
    }
    panel.opening = Math.min(fraction, 1);
    this.active.add(panel);
    install(panel, reset);
  }

  /** After resolving all real door movements, cut through the closed
   * compartment containing the selected bag. Do not move the hinge or
   * change any neighbouring door. The next reveal restores the bank. */
  inspect(seat: CabinSeat): void {
    const panel = this.panels.get(seat);
    if (!panel || this.inspected || panel.opening) return;
    this.inspected = panel;
    const { rack, box } = panel;
    if (rack.shown) {
      // Omit just this front. Copy the last door in its actual pose.
      const last = --rack.doors.count;
      if (last !== panel.at) {
        rack.doors.getMatrixAt(last, matrix);
        rack.doors.setMatrixAt(panel.at, matrix);
        rack.doors.instanceMatrix.needsUpdate = true;
        this.active.add(panel);
      }
    } else {
      if (!rack.section) {
        rack.section = new Mesh(shelf(rack.side, true).build(), rack.base.material);
        rack.section.name = 'locker-section';
        rack.section.receiveShadow = true;
        rack.base.parent!.add(rack.section);
      }
      rack.section.position.set(box.x, SHELF.hinge, -box.aisle - box.side * SHELF.front);
      rack.section.scale.x = box.length;
      rack.section.visible = true;
    }
  }

  accessible(seat: CabinSeat): boolean {
    const panel = this.panels.get(seat);
    return !!panel && (!!panel.opening || panel === this.inspected);
  }
}
