import { BufferGeometry, Float32BufferAttribute, type Material } from 'three';
import { rowSample, sampleRow } from '../models/cabin-motion.ts';
import { pivotRow, lockerRow, type LockerTurn, type RowPivot } from '../models/cabin-turn.ts';
import { Crowd, outfitTable, type Model } from '../models/library.ts';
import type { Bay } from '../../shared/cabin-overheads.ts';
import type { CabinRig } from '../models/cabin-rig.ts';
import type { binMotion } from '../models/bin-motion.ts';
import type { CabinSeat } from '../../shared/cabin.ts';

export interface RowTransfer {
  /** The final settled row. */
  seat: CabinSeat;
  /** Distance from seat.x to the walker's origin in metres. */
  ahead: number;
  /** Zero standing in the aisle, one ready to shuffle. */
  amount: number;
  /** Walk direction relative to the nose during the turn, in radians. */
  yaw?: number;
  pivot?: RowPivot;
  locker?: LockerTurn;
}

/** Start the foot transfer before the upper body turns away from
 * the locker. Someone waiting for a neighbour stays facing the shelf. */
export function fromLocker(rig: CabinRig, seat: CabinSeat, bay: Bay, stop: number,
  inbound: boolean, phase: number, motion: ReturnType<typeof binMotion>, wait = false): RowTransfer | undefined {
  if (wait || phase < .87) return;
  const side = bay.locker.side;
  return {
    seat, ahead: stop - seat.x - side*motion.x, amount: motion.row,
    locker: {
      rig, phase, left: side*motion.z, face: side*Math.PI/2 + motion.yaw,
      slot: -side*(bay.x-stop), trail: inbound ? side : -side,
    },
  };
}

function rowMaterial(material: Material, portrait: boolean): void {
  const draw = material.onBeforeCompile, key = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    draw.call(material, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 rowPosition;')
      .replace('#include <project_vertex>', `if (look.w < 0.) {
              int b = int(${portrait ? 'rowNormal.w' : 'bone'} + 0.5);
              vec4 q = vec4(rowPosition, 1.);
              int g = int(look.x + 0.5) + 1;
              vec3 row = vec3(dot(texelFetch(uPoses, ivec2(b * 3, g), 0), q),
                              dot(texelFetch(uPoses, ivec2(b * 3 + 1, g), 0), q),
                              dot(texelFetch(uPoses, ivec2(b * 3 + 2, g), 0), q));
              transformed = mix(transformed, row, -look.w);
            }
            #include <project_vertex>`);
    if (portrait) {
      shader.vertexShader = '#define ROW_TRANSFER\nattribute vec4 rowNormal;\n' + shader.vertexShader
        .replace('#include <defaultnormal_vertex>', `if (look.w < 0.) {
            vec3 seated = drapeNormal(rowNormal.xyz, int(rowNormal.w + .5), int(look.x + .5) + 1);
            objectNormal = mix(objectNormal, seated, -look.w);
          }
          #include <defaultnormal_vertex>`)
        .replace('mix(transformed, row, -look.w)', 'mix(transformed, drape(row,q,g,b), -look.w)')
        .replace('vec4 q = vec4(rowPosition, 1.);', 'vec4 q = vec4(expression(rowPosition), 1.);');
    }
  };
  material.customProgramCacheKey = () => key + '-row-transfer';
}

// A small, separate texture for passengers whose feet or hands are fixed to
// the cabin. Preserve the ordinary crowd's shared, read-only pose atlas.
export class CabinActors extends Crowd {
  private nextFrame = 0;
  private readonly fitted?: Model;

  constructor(model: Model, seed: number, capacity: number, fitted?: Model, stowed = false) {
    const poses = new Float32Array(model.info.bones! * 12 * Math.min(4, capacity));
    // Share both rest positions by reference. The row mesh has the same
    // vertex order but its sleeves, coat and knees are folded for the seat.
    let geometry = model.geometry;
    if (fitted) {
      // A passenger briefly standing to let someone pass has already put
      // their shoulder bag away. Use the same visible pieces on the way
      // out, while waiting in the aisle, and on the way back in.
      geometry = new BufferGeometry().setIndex(stowed ? fitted.geometry.index : model.geometry.index);
      for (const [key, attribute] of Object.entries(model.geometry.attributes)) geometry.setAttribute(key, attribute);
      geometry.setAttribute('rowPosition', fitted.geometry.attributes.position);
      if (model.geometry.hasAttribute('portrait')) {
        // Instancing and the two skins occupy all sixteen input locations.
        // Store the seated neck joint beside its normal, in the fourth lane.
        const { normal,bone } = fitted.geometry.attributes;
        const row = new Float32BufferAttribute(new Float32Array(4*normal.count),4);
        for (let i=0;i<normal.count;i++) row.setXYZW(i,normal.getX(i),normal.getY(i),normal.getZ(i),bone.getX(i));
        geometry.setAttribute('rowNormal',row);
      }
    }
    super({ ...model, geometry, poses }, capacity, outfitTable(model, false, seed));
    this.fitted = fitted;
    if (fitted) rowMaterial(this.mesh.material as Material, model.geometry.hasAttribute('portrait'));
  }

  override begin(): void {
    this.nextFrame = 0;
    super.begin();
  }

  draw(pose: Float32Array, x: number, y: number, h: number, face: number, outfit: number, size: number, row?: RowTransfer): void {
    if (this.count >= this.capacity) throw new RangeError('More cabin actors than seats');
    // A short aisle usually has only one or two wearers of any given
    // outfit. Grow the live texture with the file, not the plane size.
    const frame = this.nextFrame++;
    if (row) this.nextFrame++;
    let data = this.model.poses!;
    if (this.nextFrame * pose.length > data.length) {
      const height = Math.min(2 * this.capacity, Math.max(this.nextFrame, 2 * data.length / pose.length));
      const grown = new Float32Array(height * pose.length);
      grown.set(data);
      this.poseTexture.dispose();
      this.poseTexture.image = { data: grown, width: pose.length / 4, height };
      this.model.poses = data = grown;
    }
    data.set(pose, frame * pose.length);
    if (row) {
      const fitted = this.fitted!, { seat } = row;
      const target = rowSample(fitted, size, 1, seat.aisle - seat.y);
      if ((row.locker || row.pivot) && fitted.foldedLegs) {
        sampleRow(fitted, target, data, (frame + 1) * pose.length);
        if (row.locker) lockerRow(data, frame, fitted, seat, size, target.size, row.ahead, row.locker);
        else pivotRow(data, frame, fitted, seat, size, target.size, row.pivot!);
        this.add(x, y, h, face, frame, outfit, size, 0, -row.amount);
        return;
      }
      // Pivot the crouch three quarters towards the nose about its own hips.
      // Rotating the whole distance to the seat sweeps the passenger
      // sideways into the seat ahead. Convert back to the walker's frame.
      const yaw = row.yaw ?? 0, turn = 0.75 * Math.atan2(Math.sin(yaw), Math.cos(yaw));
      const c = Math.cos(turn), s = Math.sin(turn), hip = 0.32 / size;
      const forward = hip + ((seat.width > 0.655 ? 0.055 : 0) - row.ahead) / size;
      const dx = s * hip - Math.sin(yaw) * forward, dz = Math.cos(yaw) * forward - c * hip;
      const scale = target.size / size, dest = (frame + 1) * pose.length;
      sampleRow(fitted,target,data,dest);
      for (let i = 0; i < pose.length; i += 12) {
        for (let j = i; j < i + 4; j++) {
          const x = data[dest + j] * scale, z = data[dest + j + 8] * scale;
          data[dest + j] = c * x - s * z;
          data[dest + j + 4] *= scale;
          data[dest + j + 8] = s * x + c * z;
        }
        data[dest + i + 3] += dx;
        data[dest + i + 11] += dz;
      }
    }
    // Hip pitch stays zero here. Its unused pivot carries the blend weight.
    this.add(x, y, h, face, frame, outfit, size, 0, row ? -row.amount : 0);
  }

  override end(): void {
    // Most outfits have no active gesture. Skip empty batches in the scene traversal.
    this.mesh.visible = this.count > 0;
    if (this.count) this.poseTexture.needsUpdate = true;
    super.end();
  }
}
