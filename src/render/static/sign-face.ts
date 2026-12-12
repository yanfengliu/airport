// Printed faces on the terminal's signs and passenger-facing desk screens.
import * as THREE from 'three';
import { MeshBuilder, rgb } from '../builder.ts';

const WHITE = rgb(0xffffff);
/** Fractions across and down the canvas, measured from its top left. */
type Print = [left: number, right: number, top: number, bottom: number];

export function signFace(b: MeshBuilder, x: number, y: number, h: number, facing: number, depth: number, halfW: number, halfH: number, [left, right, top, bottom]: Print): void {
  const nx = Math.cos(facing), ny = Math.sin(facing);
  const corner = (side: number, up: number) => b.vertex(
    x + nx * depth - side * ny * halfW, y + ny * depth + side * nx * halfW,
    h + up * halfH, nx, ny, 0, WHITE, side < 0 ? left : right, 1 - (up < 0 ? bottom : top),
  );
  b.quad(corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1));
}

/** The boarding desk model at gates, baggage service and customs. Cover the sample destination
 * and time just in front of the bezel, which stands 0.36 m behind the counter's centre. */
export function deskScreen(b: MeshBuilder, x: number, y: number, floor: number, facing: number, print: Print): void {
  signFace(b, x, y, floor + 2.12, facing, -0.355, 0.614, 0.211, print);
}

export function printedSigns(b: MeshBuilder, canvas: HTMLCanvasElement, name: string): THREE.Mesh {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  const mesh = new THREE.Mesh(b.build(), new THREE.MeshBasicMaterial({ map: texture }));
  mesh.name = name;
  mesh.matrixAutoUpdate = false;
  return mesh;
}
