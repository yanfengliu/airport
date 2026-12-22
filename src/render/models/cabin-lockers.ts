import { Group, InstancedBufferAttribute, InstancedMesh, Matrix4, Mesh, Vector3, type Material } from 'three';
import type { Cabin, CabinSeat } from '../../shared/cabin.ts';
import { CEILING, overheads, SHELF, type Locker } from './cabin-bin.ts';
import { CabinParts } from './cabin-seats.ts';
import { rowMarker } from './cabin-signs.ts';
import { passengerServices } from './passenger-services.ts';
import {
  FOOT, PIN, gasSprings, lockerBack, lockerChannel, lockerDoor, lockerLining, lockerMount, lockerShelf, releaseFlag,
} from './locker-shell.ts';

const WIDTH = SHELF.back - SHELF.front;

interface Rack {
  side: number;
  centre: boolean;
  shown: boolean;
  base: Mesh;
  shelves: InstancedMesh;
  doors: InstancedMesh;
  channel: Mesh;
  edge: InstancedMesh;
  cutaway: InstancedMesh[];
  reveal: InstancedBufferAttribute;
  mounts: InstancedMesh;
  backs: InstancedMesh;
  barrels: InstancedMesh;
  rods: InstancedMesh;
  flags: InstancedMesh;
  section?: Mesh;
  panels: Panel[];
}

interface Panel {
  rack: Rack;
  index: number;
  at: number;
  stroke: number;
  box: Locker;
  opening: number;
}

const across = new Vector3(1, 1, 1);
const matrix = new Matrix4();
function support({ rack, box }: Panel, section = false): void {
  matrix.makeScale(box.length, 1, 1).setPosition(box.x, SHELF.hinge, -box.aisle - box.side * SHELF.front);
  if (!rack.mounts.visible) {
    rack.edge.visible = true;
    rack.edge.setMatrixAt(rack.edge.count++, matrix);
    rack.edge.instanceMatrix.needsUpdate = true;
    return;
  }
  rack.channel.visible = true;
  rack.mounts.setMatrixAt(rack.mounts.count++, matrix);
  rack.mounts.instanceMatrix.needsUpdate = true;
  if (!section && rack.backs.visible) {
    rack.backs.setMatrixAt(rack.backs.count++, matrix);
    rack.backs.instanceMatrix.needsUpdate = true;
  }
}

function install(panel: Panel, reset: boolean): void {
  const { box, at, rack } = panel;
  const { x, aisle, length, side } = box;
  across.x = length;
  const z = -aisle - side * SHELF.front;
  if (reset) {
    rack.shelves.setMatrixAt(at, matrix.makeScale(length, 1, 1).setPosition(x, SHELF.hinge, z));
    rack.shelves.instanceMatrix.needsUpdate = true;
  }
  const angle = panel.opening * Math.PI / 2;
  matrix.makeRotationX(-side * angle).scale(across);
  rack.doors.setMatrixAt(at, matrix.setPosition(x, SHELF.hinge, z));
  rack.doors.instanceMatrix.needsUpdate = true;
  if (!angle) return;
  rack.flags.setMatrixAt(panel.stroke, matrix);
  rack.flags.instanceMatrix.needsUpdate = true;
  // Both stays pivot in a plane normal to the hinge. Keep the barrel
  // pinned to the cheek, and the rod pinned to the moving skin.
  const s = Math.sin(angle), c = Math.cos(angle);
  const h = PIN.h * c - PIN.depth * s, d = PIN.depth * c + PIN.h * s;
  const tilt = Math.atan2(FOOT.h - h, side * (FOOT.depth - d));
  rack.barrels.setMatrixAt(panel.stroke, matrix.makeRotationX(tilt).scale(across)
    .setPosition(x, SHELF.hinge + FOOT.h, z - side * FOOT.depth));
  rack.rods.setMatrixAt(panel.stroke, matrix.makeRotationX(tilt + Math.PI).scale(across)
    .setPosition(x, SHELF.hinge + h, z - side * d));
  rack.barrels.instanceMatrix.needsUpdate = rack.rods.instanceMatrix.needsUpdate = true;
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
  private readonly section: Material;

  constructor(cabin: Cabin, level: number, material: Material) {
    // When the observer is looking through a removed bank, reveal a
    // local section as the door starts to swing. The full cabin stays
    // opaque, and the reveal is a pure function of the hinge angle.
    this.section = material.clone();
    this.section.transparent = true;
    this.section.forceSinglePass = true;
    this.section.customProgramCacheKey = () => 'section-' + material.customProgramCacheKey();
    this.section.onBeforeCompile = (shader, renderer) => {
      material.onBeforeCompile(shader, renderer);
      shader.vertexShader = 'attribute float reveal; varying float vReveal;\n' +
        shader.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\nvReveal = reveal;');
      shader.fragmentShader = 'varying float vReveal;\n' + shader.fragmentShader.replace(
        '#include <opaque_fragment>', 'diffuseColor.a *= vReveal;\n#include <opaque_fragment>');
    };
    const { lockers } = overheads(cabin, level);
    const { aisles, wall } = cabin.decks[level];
    this.wall = wall;
    for (const aisle of aisles) for (const side of [-1, 1]) {
      const boxes = lockers.filter(box => box.side === side && box.aisle === aisle);
      const first = boxes[0];
      const lineup = new CabinParts(), rail = new CabinParts(), cut = new CabinParts();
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
        lockerLining(lineup, mid, length, outside, side, w);
        lockerChannel(rail, mid, length, bound, side, w);
        lineup.block(mid, aisle + side * (SHELF.front + WIDTH / 2), CEILING - 0.006, length, WIDTH, 0.010, 0xa4b4bd);
        if (next) end = next.x + next.length / 2;
      }
      for (const box of boxes) rowMarker(lineup, box);
      const base = new Mesh(lineup.build(), material);
      base.add(...passengerServices(boxes, material));
      const bank = new Group();
      bank.name = first.centre ? 'cabin-central-bins' : 'cabin-bins';
      const shelves = new InstancedMesh(lockerShelf(side).build(), material, boxes.length);
      const doors = new InstancedMesh(lockerDoor(side).build(), material, boxes.length);
      bank.add(base, shelves, doors);
      shelves.name = 'locker-shelves';
      doors.name = 'locker-doors';
      // A hidden full bank may be replaced by any single open compartment.
      // Its bounds can move from the nose to the tail in the same frame.
      shelves.frustumCulled = doors.frustumCulled = false;
      for (const part of [base, shelves, doors]) part.castShadow = part.receiveShadow = true;
      this.groups.push(bank);
      // Looking through a removed wall, stop at the inner beam where
      // the webs meet the cheeks. Expose only the length of this bay.
      cut.block(0, side * (WIDTH + .01), -.016, 1, .024, .032, 0x94a7b1, .004);
      cut.block(0, side * (WIDTH + .022), -.018, 1, .003, .009, 0x364956);
      const channel = new Mesh(rail.build(), material), edge = new InstancedMesh(cut.build(), material, boxes.length);
      edge.frustumCulled = false;
      edge.count = 0;
      channel.name = 'locker-channel';
      edge.name = 'locker-cut-beam';
      channel.visible = edge.visible = false;
      shelves.add(channel, edge);
      // Keep the extra fittings out of the closed bank's draw calls.
      const moving = (name: string, parts: CabinParts) => {
        const m = new InstancedMesh(parts.build(), material, boxes.length);
        m.name = 'locker-' + name;
        m.count = 0;
        m.frustumCulled = false;
        m.castShadow = m.receiveShadow = true;
        shelves.add(m);
        return m;
      };
      const rack: Rack = {
        side, centre: first.centre, shown: true, base, shelves, doors, panels: [], channel, edge,
        cutaway: [], reveal: new InstancedBufferAttribute(new Float32Array(boxes.length), 1),
        mounts: moving('mounts', lockerMount(side, w)), backs: moving('backs', lockerBack(side)),
        flags: moving('flags', releaseFlag(side)),
        barrels: moving('barrels', gasSprings(false)), rods: moving('rods', gasSprings(true)),
      };
      rack.cutaway = [shelves, doors, edge, rack.flags, rack.barrels, rack.rods, rack.mounts, rack.backs];
      for (const part of rack.cutaway) part.geometry.setAttribute('reveal', rack.reveal);
      this.banks.push(rack);
      for (const [index, box] of boxes.entries()) {
        const panel = { rack, index, at: index, stroke: 0, box, opening: 0 };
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
      rack.edge.visible = false;
      rack.edge.count = 0;
      for (const mesh of rack.cutaway) mesh.material = rack.shown ? rack.base.material : this.section;
      rack.backs.visible = -rack.side * (eye.z + rack.panels[0].box.aisle) < SHELF.back;
      rack.mounts.visible = rack.centre ? rack.backs.visible : -rack.side * eye.z < this.wall;
      rack.channel.visible = !rack.shown && !rack.centre && rack.mounts.visible;
      rack.mounts.count = rack.backs.count = rack.flags.count = rack.barrels.count = rack.rods.count = 0;
      if (rack.section) rack.section.visible = false;
      shelves.count = doors.count = rack.shown ? doors.instanceMatrix.count : 0;
    }
  }

  open(seat: CabinSeat, fraction: number, work = 1): void {
    const panel = this.panels.get(seat);
    if (!panel || fraction <= panel.opening) return;
    const { rack } = panel;
    if (!rack.shown && !work) return;
    const reset = !rack.shown && !panel.opening;
    if (!panel.opening) {
      panel.stroke = rack.flags.count++;
      rack.barrels.count = rack.rods.count = rack.flags.count;
    }
    if (reset) {
      support(panel);
      panel.at = rack.shelves.count++;
      rack.doors.count++;
      this.active.add(rack.panels[panel.at]);
    }
    panel.opening = Math.min(fraction, 1);
    if (!rack.shown) {
      const t = Math.min(1, panel.opening / .64);
      rack.reveal.setX(panel.at, t*t*(3 - 2*t)*work);
      rack.reveal.needsUpdate = true;
    }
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
        rack.section = new Mesh(lockerShelf(rack.side, true).build(), rack.base.material);
        rack.section.name = 'locker-section';
        rack.section.receiveShadow = true;
        rack.base.parent!.add(rack.section);
      }
      rack.section.position.set(box.x, SHELF.hinge, -box.aisle - box.side * SHELF.front);
      rack.section.scale.x = box.length;
      rack.section.visible = true;
      // The extra mount is after the active doors and has no door of its own.
      rack.reveal.setX(rack.shelves.count, 1);
      rack.reveal.needsUpdate = true;
      support(panel, true);
    }
  }

  dispose(): void {
    this.section.dispose();
  }

  /** Include the contents in the cutaway. Otherwise a stored roller
   * pops into existence on the first fraction of a degree of hinge travel. */
  visibility(seat: CabinSeat): number {
    const panel = this.panels.get(seat);
    if (!panel || panel.rack.shown || panel === this.inspected) return 1;
    return panel.opening ? panel.rack.reveal.getX(panel.at) : 0;
  }

  accessible(seat: CabinSeat): boolean {
    const panel = this.panels.get(seat);
    return !!panel && (!!panel.opening || panel === this.inspected);
  }
}
