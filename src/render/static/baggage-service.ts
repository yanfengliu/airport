// The claim halls' baggage service offices as drawn; where each stands and what is where in it is
// the simulation's (src/sim/terminal/baggage-office.ts). Along each office's back, the airline's
// panel, the office's door in it at the end of the counter, and "Baggage Service" across it over the
// counter; the same on the counter's screen, in front of the demonstration destination the desk's
// model carries. The counter is drawn with the furniture, the pen's rope with the lines' ropes, and
// the bags held in the pen with the bags on the belts.

import * as THREE from 'three';
import { OFFICE, officePoint, type BaggageService } from '../../sim/terminal/baggage-office.ts';
import { SIZE } from '../../sim/terminal/fittings.ts';
import { MeshBuilder, box, rgb } from '../builder.ts';

/** The panel's height, and its sign's middle and half height, metres above the floor. */
const PANEL_HEIGHT = 2.8;
const SIGN_HEIGHT = 2.42;
const SIGN_HALF_HEIGHT = 0.2;
const SIGN_HALF_WIDTH = 1.5;
/** The panel's half thickness, about the office's back line. */
const PANEL_HALF = 0.06;
const DOOR_HEIGHT = 2.1;
const PANEL = rgb(0x1d3557);
const PANEL_TOP = rgb(0x24426b);
const DOOR = rgb(0x2b2f36);
const DOOR_FRAME = rgb(0x9aa3ad);

/** The length of an office along its wall. */
function officeLength(): number {
  return OFFICE.gap + SIZE.servicedesk[0] + OFFICE.pen + OFFICE.end;
}

/** Each office's panel and door, on its floor, `levelOf` it metres up. */
export function baggageServicePanels(b: MeshBuilder, services: readonly BaggageService[], levelOf: (s: BaggageService) => number): void {
  for (const s of services) {
    const h = levelOf(s);
    const length = officeLength();
    const heading = Math.atan2(s.uy, s.ux);
    const [px, py] = officePoint(s, length / 2, 0);
    box(b, px, py, h, h + PANEL_HEIGHT, length / 2, PANEL_HALF, heading, PANEL, PANEL_TOP);
    // The door, a little proud of the panel, in a frame.
    const [dx, dy] = officePoint(s, OFFICE.gap / 2, PANEL_HALF + 0.02);
    box(b, dx, dy, h, h + DOOR_HEIGHT + 0.06, OFFICE.gap / 2 - 0.02, 0.02, heading, DOOR_FRAME, DOOR_FRAME);
    const [ix, iy] = officePoint(s, OFFICE.gap / 2, PANEL_HALF + 0.03);
    box(b, ix, iy, h, h + DOOR_HEIGHT, OFFICE.gap / 2 - 0.08, 0.02, heading, DOOR, DOOR);
  }
}

/** "Baggage Service" on each office's panel and its counter's screen, on its floor, `levelOf` it metres up: one printed face atlas, one draw call. */
export function baggageServiceFaces(services: readonly BaggageService[], levelOf: (s: BaggageService) => number): THREE.Mesh | null {
  if (!services.length) return null;
  // The panel's sign above, the screen's below.
  const [width, signHeight, screenWidth, screenHeight] = [512, 72, 256, 88];
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = signHeight + screenHeight;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#1d3557';
  ctx.fillRect(0, 0, width, signHeight);
  ctx.fillStyle = '#193351';
  ctx.fillRect(0, signHeight, screenWidth, screenHeight);
  ctx.fillStyle = 'white';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 40px Helvetica, Arial, sans-serif';
  ctx.fillText('BAGGAGE SERVICE', width / 2, signHeight / 2 + 2);
  ctx.font = 'bold 28px Helvetica, Arial, sans-serif';
  ctx.fillText('Baggage', screenWidth / 2, signHeight + screenHeight * 0.3);
  ctx.fillText('Service', screenWidth / 2, signHeight + screenHeight * 0.7);
  const b = new MeshBuilder();
  const white = rgb(0xffffff);
  const rows = canvas.height;
  // A face standing at (x, y), its middle `z` up, facing `facing`, `depth` out from there, its texture from u0 to u1 across and v0 to v1 down the atlas.
  const face = (x: number, y: number, z: number, facing: number, depth: number, halfW: number, halfH: number, u0: number, u1: number, v0: number, v1: number): void => {
    const [nx, ny] = [Math.cos(facing), Math.sin(facing)];
    const vertex = (side: number, up: number) => b.vertex(
      x + nx * depth - side * ny * halfW,
      y + ny * depth + side * nx * halfW,
      z + up * halfH, nx, ny, 0, white,
      side < 0 ? u0 : u1, 1 - (up < 0 ? v1 : v0) / rows,
    );
    b.quad(vertex(-1, -1), vertex(1, -1), vertex(1, 1), vertex(-1, 1));
  };
  for (const s of services) {
    const h = levelOf(s);
    const facing = Math.atan2(s.ny, s.nx);
    const [sx, sy] = officePoint(s, OFFICE.gap + SIZE.servicedesk[0] / 2, 0);
    face(sx, sy, h + SIGN_HEIGHT, facing, PANEL_HALF + 0.005, SIGN_HALF_WIDTH, SIGN_HALF_HEIGHT, 0, 1, 0, signHeight);
    // The desk model's screen, as at the gates.
    face(s.counter[0], s.counter[1], h + 2.12, s.counter[2], -0.355, 0.614, 0.211, 0, screenWidth / width, signHeight, signHeight + screenHeight);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  const mesh = new THREE.Mesh(b.build(), new THREE.MeshBasicMaterial({ map: texture }));
  mesh.name = 'interior-baggage-service-signs';
  mesh.matrixAutoUpdate = false;
  return mesh;
}
