import { CanvasTexture, Mesh, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace, type Matrix4 } from 'three';
import type { Visit } from '../../sim/airside/flights.ts';
import { PASS } from '../models/register-motion.ts';
import { MobilePasses } from './mobile-pass.ts';

const ink = '#112639', blue = '#055c71', white = '#fffefa';

function paint(ctx: CanvasRenderingContext2D, visit: Visit, seat: string): void {
  const { depFlight, to } = visit.rotation;
  function rect(x: number, y: number, w: number, h: number, colour: string) {
    ctx.fillStyle = colour;
    ctx.fillRect(x, y, w, h);
  }
  function text(x: number, y: number, size: number, width: number, label: string, colour = ink) {
    ctx.fillStyle = colour;
    ctx.font = 'bold ' + size + 'px Arial, sans-serif';
    ctx.fillText(label, x, y, width);
  }
  ctx.textAlign = 'center';
  rect(0, 0, 180, 384, white);
  rect(0, 0, 180, 60, blue);
  text(90, 40, 28, 164, 'SFO → ' + to, white);
  text(90, 94, 23, 160, depFlight);
  // Borrow the visual hierarchy from IATA's BCBP guide §2.3.3.
  text(90, 127, 18, 110, 'SEAT', blue);
  text(90, 188, 68, 157, seat);
  rect(20, 204, 140, 2, '#c6d6db');
  text(90, 236, 23, 150, 'GATE ' + visit.stand, blue);
  // A fixed decorative matrix. Nothing identifying is encoded.
  for (let i = -10; i <= 10; i++) for (let j = -10; j <= 10; j++) {
    const ring = Math.max(Math.abs(i), Math.abs(j));
    const mark = ring < 6 ? ring % 2 === 0 : ((i * 13 + j * 7 + i * j * 3) & 31) < 15;
    if (mark) rect(88 + i * 5, 302 + j * 5, 5, 5, ink);
  }
  rect(65, 370, 50, 4, ink);
}

function display() {
  const canvas = document.createElement('canvas');
  canvas.width = 180;
  canvas.height = 384;
  const context = canvas.getContext('2d')!;
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  const face = new PlaneGeometry(PASS.width - 0.007, PASS.length - 0.010)
    .rotateX(Math.PI / 2).translate(0, -PASS.depth / 2 - 0.0009, 0);
  const screen = new Mesh(face, new MeshBasicMaterial({ map, toneMapped: false, fog: false }));
  // Preserve a luminous white ticket when compositing cabin light in HDR.
  // The direct pass already sends the display texture to the canvas as is.
  screen.onBeforeRender = renderer => {
    screen.material.color.setScalar(renderer.getRenderTarget() ? 3 / renderer.toneMappingExposure : 1);
  };
  screen.name = 'boarding-pass-screen';
  screen.matrixAutoUpdate = false;
  return { screen, context, map, key: '' };
}

/** Pool by simultaneous readers, never by passenger. Only the faces
 * held towards the eye need a legible display in the cabin. */
export class CabinPasses extends MobilePasses {
  private readonly screens: ReturnType<typeof display>[] = [];

  show(at: Matrix4, visit: Visit, seat: string): void {
    const i = this.mesh.count++;
    this.mesh.setMatrixAt(i, at);
    if (typeof document === 'undefined') return;
    let item = this.screens[i];
    if (!item) {
      item = this.screens[i] = display();
      this.mesh.add(item.screen);
    }
    const { to, depFlight } = visit.rotation;
    const key = [to, depFlight, visit.stand, seat].join('/');
    if (key !== item.key) {
      paint(item.context, visit, seat);
      item.key = key;
      item.map.needsUpdate = true;
    }
    item.screen.matrix.copy(at);
    item.screen.matrixWorldNeedsUpdate = true;
  }

  override end(): void {
    super.end();
    for (const [i, item] of this.screens.entries()) item.screen.visible = i < this.mesh.count;
  }
}
