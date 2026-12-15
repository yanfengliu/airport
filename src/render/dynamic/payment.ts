// The bankcard or folded notes travel in the lead shopper's hand. Their
// dimensions stay fixed even when the person is especially tall or short.
import { DoubleSide, DynamicDrawUsage, Group, InstancedMesh, Matrix4, MeshLambertMaterial } from 'three';
import { MeshBuilder, rgb, type RGB } from '../builder.ts';
import { placement, uploadInstances, type Model } from '../models/library.ts';
import { placePayment } from '../models/register-motion.ts';

function tender(cash: boolean, capacity: number) {
  const b = new MeshBuilder();
  // ISO/IEC 7810 ID-1 and a US note (6.14 by 2.61 inches), folded once.
  const half = cash ? 0.00015 : 0.00038;
  function face(x: number, z: number, width: number, length: number, paint: RGB, rise: number) {
    const corner = (u: number, v: number) => b.vertex(x + u * width / 2, -z - v * length / 2,
      half + rise, 0, 0, 1, paint);
    b.quad(corner(-1, -1), corner(-1, 1), corner(1, 1), corner(1, -1));
  }
  if (cash) {
    face(0, 0, 0.066, 0.078, rgb(0xe1e7cb), 0);
    face(0, 0, 0.058, 0.069, rgb(0x52735a), 0.0001);
    face(0, 0, 0.054, 0.065, rgb(0xb7cca7), 0.0002);
    face(0, 0.025, 0.033, 0.009, rgb(0x6f896f), 0.0003);
  } else {
    face(0, 0, 0.05398, 0.0856, rgb(0x10639d), 0);
    face(0.016, 0, 0.011, 0.0856, rgb(0x31bfd3), 0.0001);
    const gold = rgb(0xf5c16c);
    for (const x of [-0.004, 0, 0.004]) for (const z of [0.022, 0.027]) {
      face(x - 0.005, z, 0.0036, 0.0046, gold, 0.00015);
    }
    face(-0.003, -0.013, 0.036, 0.002, rgb(0xd7ebf1), 0.00015);
  }
  const mesh = new InstancedMesh(b.build(), new MeshLambertMaterial({ vertexColors: true, side: DoubleSide }), capacity);
  mesh.name = cash ? 'folded-notes' : 'payment-cards';
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  mesh.count = 0;
  mesh.visible = false;
  return mesh;
}

export class Payments {
  readonly group = new Group();
  private readonly notes: InstancedMesh;
  private readonly cards: InstancedMesh;
  private readonly local = new Matrix4();
  private readonly world = new Matrix4();

  constructor(capacity: number) {
    this.notes = tender(true, capacity);
    this.cards = tender(false, capacity);
    this.group.name = 'payments';
    this.group.add(this.notes, this.cards);
  }

  begin(): void {
    this.cards.count = this.notes.count = 0;
  }

  present(model: Model, frame: number, scale: number, cash: boolean, x: number, y: number, h: number, face: number): void {
    if (!placePayment(this.local, model, frame, scale)) return;
    const mesh = cash ? this.notes : this.cards;
    mesh.setMatrixAt(mesh.count++, placement(this.world, x, y, h, face).multiply(this.local));
  }

  end(): void {
    for (const mesh of [this.cards, this.notes]) {
      mesh.visible = mesh.count > 0;
      if (mesh.visible) uploadInstances(mesh.instanceMatrix, mesh.count);
    }
  }
}
