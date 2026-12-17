import { BufferGeometry, type Material } from 'three';
import { cabinMotion } from '../models/cabin-motion.ts';
import { Crowd, outfitTable, type Model } from '../models/library.ts';
import type { CabinSeat } from '../../shared/cabin.ts';

export interface RowTransfer {
  /** The final settled row. Both poses look forward, towards the nose. */
  seat: CabinSeat;
  /** Distance from seat.x to the walker's origin in metres. */
  ahead: number;
  /** Zero standing in the aisle, one ready to shuffle. */
  amount: number;
}

function rowMaterial(material: Material): void {
  const draw = material.onBeforeCompile, key = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    draw.call(material, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 rowPosition;')
      .replace('#include <project_vertex>', `if (look.w < 0.) {
              int b = int(bone + 0.5);
              vec4 q = vec4(rowPosition, 1.);
              int g = int(look.x + 0.5) + 1;
              vec3 row = vec3(dot(texelFetch(uPoses, ivec2(b * 3, g), 0), q),
                              dot(texelFetch(uPoses, ivec2(b * 3 + 1, g), 0), q),
                              dot(texelFetch(uPoses, ivec2(b * 3 + 2, g), 0), q));
              transformed = mix(transformed, row, -look.w);
            }
            #include <project_vertex>`);
  };
  material.customProgramCacheKey = () => key + '-row-transfer';
}

// A small, separate texture for passengers whose feet or hands are fixed to
// the cabin. Preserve the ordinary crowd's shared, read-only pose atlas.
export class CabinActors extends Crowd {
  private nextFrame = 0;
  private readonly fitted?: Model;

  constructor(model: Model, seed: number, capacity: number, fitted?: Model) {
    const poses = new Float32Array(model.info.bones! * 12 * Math.min(4, capacity));
    // Share both rest positions by reference. The row mesh has the same
    // vertex order but its sleeves, coat and knees are folded for the seat.
    let geometry = model.geometry;
    if (fitted) {
      geometry = new BufferGeometry().setIndex(model.geometry.index);
      for (const [key, attribute] of Object.entries(model.geometry.attributes)) geometry.setAttribute(key, attribute);
      geometry.setAttribute('rowPosition', fitted.geometry.attributes.position);
    }
    super({ ...model, geometry, poses }, capacity, outfitTable(model, false, seed));
    this.fitted = fitted;
    if (fitted) rowMaterial(this.mesh.material as Material);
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
      const target = cabinMotion(fitted, size, 1, seat.aisle - seat.y);
      const dz = ((seat.width > 0.655 ? 0.055 : 0) - row.ahead) / size;
      const scale = target.size / size, source = target.frame * pose.length, dest = (frame + 1) * pose.length;
      for (let i = 0; i < pose.length; i++) {
        data[dest + i] = fitted.poses![source + i] * scale + (i % 12 === 11 ? dz : 0);
      }
    }
    // Hip pitch stays zero here. Its unused pivot carries the blend weight.
    this.add(x, y, h, face, frame, outfit, size, 0, row ? -row.amount : 0);
  }

  override end(): void {
    if (this.count) this.poseTexture.needsUpdate = true;
    super.end();
  }
}
