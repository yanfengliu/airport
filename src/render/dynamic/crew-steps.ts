import { InstancedMesh, Matrix4, MeshLambertMaterial } from 'three';
import { CabinParts } from '../models/cabin-seats.ts';
import { guideDepth, TREAD, type StepPosition } from '../models/crew-step.ts';

// The origin is at the front edge of the tread, on top of the rubber.
// In the frame of a traveller at the bin, +z points into the seat.
export function stepGeometry() {
  const { width: w, depth: d, rail, runner } = TREAD;
  const b = new CabinParts();
  b.block(0, -(d+.0004)/2, -.014, w, d-.0004, .017, 0x9ba9b3, .004);
  b.block(0, -d/2, -.005, w-.01, d-.01, .006, 0x2c3138, .002);
  for (let i = 1; i <= 8; i++) b.block(0, -.012*i, -.001, w-.019, .005, .002, 0x525c62);
  b.block(0, -.001, -.012, w-.012, .002, .006, 0xf1b639);
  for (const sign of [-1, 1]) b.block(sign*runner, -rail/2-.008, -.026, .014, rail, .011, 0x627180, .002);
  return b.build();
}

export function guideGeometry() {
  const b = new CabinParts();
  // Round the caps of the fixed-length second slides. The upper
  // surface stays below the pad, even when the runners are nested.
  for (const sign of [-1, 1]) b.block(sign*TREAD.runner, .068, -.033, .022, .212, .018, 0x4a5765, .003);
  return b.build();
}

function trackGeometry() {
  const b = new CabinParts();
  b.block(0, -.017, -.044, 1, .032, .017, 0x3f4f5c);
  return b.build();
}

// A carriage along the seat edge lets the two positions share one
// housing. The traveller does not ride the slide as it extends.
export class CrewSteps {
  readonly mesh = new InstancedMesh(stepGeometry(), new MeshLambertMaterial({ vertexColors: true }), 32);
  readonly guides = new InstancedMesh(guideGeometry(), this.mesh.material, 32);
  readonly track = new InstancedMesh(trackGeometry(), this.mesh.material, 32);
  readonly parts = [this.mesh, this.guides, this.track];
  private readonly offset = new Matrix4();

  constructor() {
    this.mesh.name = 'cabin-steps';
    this.guides.name = 'cabin-step-runners';
    this.track.name = 'cabin-step-carriage';
    for (const part of this.parts) {
      part.frustumCulled = false;
      part.castShadow = part.receiveShadow = true;
    }
    this.begin();
  }

  begin(): void {
    for (const part of this.parts) part.count = 0;
  }

  add(aisle: Matrix4, step: StepPosition): void {
    const { home, back, x, edge } = step;
    if (this.mesh.count >= this.mesh.instanceMatrix.count) throw Error('Too many simultaneous cabin steps');
    this.mesh.setMatrixAt(this.mesh.count++, this.offset.makeTranslation(x, TREAD.rise, edge).premultiply(aisle));
    this.guides.setMatrixAt(this.guides.count++, this.offset.makeTranslation(x, TREAD.rise, guideDepth(step)).premultiply(aisle));
    const span = Math.abs(home-x) + TREAD.width;
    this.offset.makeScale(span, 1, 1).setPosition((x+home)/2, TREAD.rise, back);
    this.track.setMatrixAt(this.track.count++, this.offset.premultiply(aisle));
    for (const part of this.parts) part.instanceMatrix.needsUpdate = true;
  }
}
