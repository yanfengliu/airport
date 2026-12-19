// Creative, lived-in 3D residential yard props and organic ground details for Peninsula
// neighbourhoods: backyard trampolines, A-frame swing sets with slides, kiddie splash pools,
// pool floaties and cushioned chaise loungers, stone fire pit circles with glowing embers and
// colourful Adirondack chairs, charcoal kettle & gas BBQ stations with coolers, redwood picnic
// tables, striped hammocks, pergola string lights, sandboxes, soccer goals, cornhole games,
// doghouses, scattered kids' toys, wheelbarrows, firewood stacks, Recology wheelie bins,
// driveway basketball hoops, casual folding lawn chairs, and untidy lawn wear/leaf patches.
//
// Every solid primitive uses a strictly right-handed (forward, side, +Z) frame so all faces
// wind outward (verified by test/residential-yards.test.ts).

import { MeshBuilder, rgb, shade, type RGB } from '../builder.ts';

function frac(v: number): number {
  return v - Math.floor(v);
}

function pick<T>(list: readonly T[], r: number): T {
  return list[Math.min(list.length - 1, Math.floor(frac(r) * list.length))];
}

const ADIRONDACK_COLOURS: RGB[] = [
  0x2c6f8c, // coastal teal-blue
  0xb84336, // barn red
  0x3c6b47, // California sage
  0x9a6d48, // weathered cedar
  0xd49635, // warm ochre yellow
  0x2d435e, // deep navy
  0xe2ddd0, // sunlit cream
].map(rgb);

const TOY_COLOURS: RGB[] = [
  0xd63c32, // bright toy red
  0x2c7cc4, // toy blue
  0xebbb2f, // sunshine yellow
  0x3ea34d, // play green
  0xe36b2c, // coral orange
  0xd85a90, // flamingo pink
].map(rgb);

const SHADED: [number, number, number] = [0, 0, 0];

/** Strictly outward-wound box in a right-handed frame `(fx, fy)` & `sx = -fy, sy = fx`. */
export function localBox(
  b: MeshBuilder,
  cx: number,
  cy: number,
  angle: number,
  f0: number,
  f1: number,
  s0: number,
  s1: number,
  h0: number,
  h1: number,
  sideCol: RGB,
  topCol = sideCol,
): void {
  if (f1 <= f0 + 0.005 || s1 <= s0 + 0.005 || h1 <= h0 + 0.005) return;
  const fx = Math.cos(angle);
  const fy = Math.sin(angle);
  const sx = -fy;
  const sy = fx;
  const p0x = cx + fx * f0 + sx * s0, p0y = cy + fy * f0 + sy * s0;
  const p1x = cx + fx * f1 + sx * s0, p1y = cy + fy * f1 + sy * s0;
  const p2x = cx + fx * f1 + sx * s1, p2y = cy + fy * f1 + sy * s1;
  const p3x = cx + fx * f0 + sx * s1, p3y = cy + fy * f0 + sy * s1;
  SHADED[0] = sideCol[0] * 0.9;
  SHADED[1] = sideCol[1] * 0.9;
  SHADED[2] = sideCol[2] * 0.9;
  // Side 0: p0 -> p1, normal (-sx, -sy)
  let v0 = b.vertex(p0x, p0y, h0, -sx, -sy, 0, SHADED);
  let v1 = b.vertex(p1x, p1y, h0, -sx, -sy, 0, SHADED);
  let v2 = b.vertex(p1x, p1y, h1, -sx, -sy, 0, sideCol);
  let v3 = b.vertex(p0x, p0y, h1, -sx, -sy, 0, sideCol);
  b.quad(v0, v1, v2, v3);
  // Side 1: p1 -> p2, normal (fx, fy)
  v0 = b.vertex(p1x, p1y, h0, fx, fy, 0, SHADED);
  v1 = b.vertex(p2x, p2y, h0, fx, fy, 0, SHADED);
  v2 = b.vertex(p2x, p2y, h1, fx, fy, 0, sideCol);
  v3 = b.vertex(p1x, p1y, h1, fx, fy, 0, sideCol);
  b.quad(v0, v1, v2, v3);
  // Side 2: p2 -> p3, normal (sx, sy)
  v0 = b.vertex(p2x, p2y, h0, sx, sy, 0, SHADED);
  v1 = b.vertex(p3x, p3y, h0, sx, sy, 0, SHADED);
  v2 = b.vertex(p3x, p3y, h1, sx, sy, 0, sideCol);
  v3 = b.vertex(p2x, p2y, h1, sx, sy, 0, sideCol);
  b.quad(v0, v1, v2, v3);
  // Side 3: p3 -> p0, normal (-fx, -fy)
  v0 = b.vertex(p3x, p3y, h0, -fx, -fy, 0, SHADED);
  v1 = b.vertex(p0x, p0y, h0, -fx, -fy, 0, SHADED);
  v2 = b.vertex(p0x, p0y, h1, -fx, -fy, 0, sideCol);
  v3 = b.vertex(p3x, p3y, h1, -fx, -fy, 0, sideCol);
  b.quad(v0, v1, v2, v3);
  // Top face
  v0 = b.vertex(p0x, p0y, h1, 0, 0, 1, topCol);
  v1 = b.vertex(p1x, p1y, h1, 0, 0, 1, topCol);
  v2 = b.vertex(p2x, p2y, h1, 0, 0, 1, topCol);
  v3 = b.vertex(p3x, p3y, h1, 0, 0, 1, topCol);
  b.quad(v0, v1, v2, v3);
}

const PRISM_COS = new Float64Array(32);
const PRISM_SIN = new Float64Array(32);

/** Outward-wound tapered prism/cylinder with optional top cap (CCW around +Z). */
function addPrism(
  b: MeshBuilder,
  cx: number,
  cy: number,
  rBot: number,
  rTop: number,
  h0: number,
  h1: number,
  sides: number,
  sideCol: RGB,
  topCol: RGB | null = sideCol,
): void {
  const step = (Math.PI * 2) / sides;
  for (let i = 0; i < sides; i += 1) {
    const a = i * step;
    PRISM_COS[i] = Math.cos(a);
    PRISM_SIN[i] = Math.sin(a);
  }
  SHADED[0] = sideCol[0] * 0.88;
  SHADED[1] = sideCol[1] * 0.88;
  SHADED[2] = sideCol[2] * 0.88;
  for (let i = 0; i < sides; i += 1) {
    const j = i + 1 === sides ? 0 : i + 1;
    const am = (i + 0.5) * step;
    const nx = Math.cos(am);
    const ny = Math.sin(am);
    const ci = PRISM_COS[i], si = PRISM_SIN[i];
    const cj = PRISM_COS[j], sj = PRISM_SIN[j];
    const v0 = b.vertex(cx + ci * rBot, cy + si * rBot, h0, nx, ny, 0, SHADED);
    const v1 = b.vertex(cx + cj * rBot, cy + sj * rBot, h0, nx, ny, 0, SHADED);
    const v2 = b.vertex(cx + cj * rTop, cy + sj * rTop, h1, nx, ny, 0, sideCol);
    const v3 = b.vertex(cx + ci * rTop, cy + si * rTop, h1, nx, ny, 0, sideCol);
    b.quad(v0, v1, v2, v3);
  }
  if (topCol) {
    const c = b.vertex(cx, cy, h1, 0, 0, 1, topCol);
    const first = b.vertexCount;
    for (let i = 0; i < sides; i += 1) {
      b.vertex(cx + PRISM_COS[i] * rTop, cy + PRISM_SIN[i] * rTop, h1, 0, 0, 1, topCol);
    }
    for (let i = 0; i < sides; i += 1) {
      const j = i + 1 === sides ? 0 : i + 1;
      b.tri(c, first + i, first + j);
    }
  }
}

/** Add a flat organic ground decal ellipse/patch with radial UV [0..1] for soft alpha feathering. */
export function addGroundPatch(
  b: MeshBuilder,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  angle: number,
  col: RGB,
  seed = 1,
  sides = 10,
): void {
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  const c = b.vertex(cx, cy, 0, 0, 0, 1, col, 0.5, 0.5);
  const pts: [number, number, number, number][] = [];
  for (let i = 0; i < sides; i += 1) {
    const t = (i / sides) * Math.PI * 2;
    const wobble = 0.88 + frac(seed * (13.7 + i * 7.3)) * 0.24;
    const ux = Math.cos(t);
    const uy = Math.sin(t);
    const lx = ux * rx * wobble;
    const ly = uy * ry * wobble;
    pts.push([cx + lx * ca - ly * sa, cy + lx * sa + ly * ca, 0.5 + ux * 0.5, 0.5 + uy * 0.5]);
  }
  for (let i = 0; i < sides; i += 1) {
    const j = (i + 1) % sides;
    const v0 = b.vertex(pts[i][0], pts[i][1], 0, 0, 0, 1, col, pts[i][2], pts[i][3]);
    const v1 = b.vertex(pts[j][0], pts[j][1], 0, 0, 0, 1, col, pts[j][2], pts[j][3]);
    b.tri(c, v0, v1);
  }
}

/** Add a narrow worn grass/dirt footpath strip with softly feathered side edges (UV u=0..1, v=0.5). */
export function addWornPath(
  b: MeshBuilder,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  halfW: number,
  col: RGB,
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  if (len < 0.6) return;
  const nx = (-dy / len) * halfW;
  const ny = (dx / len) * halfW;
  const v0 = b.vertex(x0 - nx, y0 - ny, 0, 0, 0, 1, col, 0.02, 0.5);
  const v1 = b.vertex(x0 + nx, y0 + ny, 0, 0, 0, 1, col, 0.98, 0.5);
  const v2 = b.vertex(x1 + nx, y1 + ny, 0, 0, 0, 1, col, 0.98, 0.5);
  const v3 = b.vertex(x1 - nx, y1 - ny, 0, 0, 0, 1, col, 0.02, 0.5);
  b.quad(v0, v1, v2, v3);
}

/** Backyard trampoline: black bounce mat, bright safety spring pad, 6 steel legs & enclosure poles/ring. */
export function addTrampoline(b: MeshBuilder, cx: number, cy: number, seed: number): void {
  const padCol = pick([rgb(0x2278b8), rgb(0x28997e), rgb(0x3a8c4a), rgb(0x2c4f8a)], seed * 7.3);
  const matCol = rgb(0x23262b);
  const steel = rgb(0x8e969e);
  const poleCol = rgb(0x2a2e34);
  const rOuter = 1.62;
  const rMat = 1.34;
  const matH = 0.78;
  // Bright padded safety rim ring (8-sided prism) + dark bounce mat slightly raised inside.
  addPrism(b, cx, cy, rOuter, rOuter, matH - 0.1, matH, 8, padCol, padCol);
  addPrism(b, cx, cy, rMat, rMat, matH, matH + 0.03, 8, matCol, matCol);
  // 6 steel legs + 6 upright enclosure net poles + top safety ring bars.
  const poles = 6;
  const topH = 2.28;
  for (let i = 0; i < poles; i += 1) {
    const a = (i / poles) * Math.PI * 2 + seed * 3.1;
    const lx = cx + Math.cos(a) * (rOuter - 0.12);
    const ly = cy + Math.sin(a) * (rOuter - 0.12);
    localBox(b, lx, ly, a, -0.04, 0.04, -0.04, 0.04, 0, matH - 0.08, steel, steel);
    const px = cx + Math.cos(a) * (rOuter - 0.04);
    const py = cy + Math.sin(a) * (rOuter - 0.04);
    localBox(b, px, py, a, -0.03, 0.03, -0.03, 0.03, matH, topH, poleCol, poleCol);
    // Horizontal top safety rim segment connecting pole i to pole i+1.
    const aNext = ((i + 1) / poles) * Math.PI * 2 + seed * 3.1;
    const nx = cx + Math.cos(aNext) * (rOuter - 0.04);
    const ny = cy + Math.sin(aNext) * (rOuter - 0.04);
    const mx = (px + nx) * 0.5;
    const my = (py + ny) * 0.5;
    const segLen = Math.hypot(nx - px, ny - py);
    const segAng = Math.atan2(ny - py, nx - px);
    localBox(b, mx, my, segAng, -segLen * 0.5, segLen * 0.5, -0.025, 0.025, topH - 0.05, topH, padCol, padCol);
  }
  // Occasional bright bouncy ball sitting right on the trampoline mat!
  if (frac(seed * 19.1) < 0.65) {
    const ballCol = pick(TOY_COLOURS, seed * 23.7);
    addPrism(b, cx + 0.42, cy - 0.28, 0.16, 0.14, matH + 0.03, matH + 0.31, 6, ballCol, shade(ballCol, 1.08));
  }
}

/** Classic backyard wooden A-frame swing set with two bright swings and a yellow/red side slide. */
export function addSwingSet(b: MeshBuilder, cx: number, cy: number, angle: number, seed: number): void {
  const cedar = rgb(0x946842);
  const darkWood = shade(cedar, 0.85);
  const chain = rgb(0x6e747a);
  const seat1 = pick(TOY_COLOURS, seed * 11.3);
  const seat2 = pick(TOY_COLOURS, seed * 17.9);
  const slideCol = frac(seed * 29.3) < 0.55 ? rgb(0xebb82a) : rgb(0xd44034);
  const span = 1.45;
  const topH = 2.15;

  // Left and right A-frame leg supports (approximated cleanly as crisp splayed timber legs).
  for (const sSide of [-span, span]) {
    for (const fOff of [-0.62, 0.62]) {
      localBox(b, cx, cy, angle, fOff - 0.06, fOff + 0.06, sSide - 0.06, sSide + 0.06, 0, topH * 0.55, cedar, darkWood);
      localBox(b, cx, cy, angle, fOff * 0.45 - 0.06, fOff * 0.45 + 0.06, sSide - 0.06, sSide + 0.06, topH * 0.5, topH, cedar, darkWood);
    }
    // Cross brace on A-frame
    localBox(b, cx, cy, angle, -0.58, 0.58, sSide - 0.04, sSide + 0.04, 0.85, 0.96, darkWood, darkWood);
  }
  // Overhead top timber beam
  localBox(b, cx, cy, angle, -0.07, 0.07, -span - 0.2, span + 0.2, topH - 0.12, topH + 0.06, cedar, shade(cedar, 1.06));
  // Two hanging swings (chains + colourful seats)
  for (const [sPos, sCol] of [[-0.55, seat1], [0.45, seat2]] as const) {
    localBox(b, cx, cy, angle, -0.02, 0.02, sPos - 0.22, sPos - 0.19, 0.55, topH - 0.12, chain, chain);
    localBox(b, cx, cy, angle, -0.02, 0.02, sPos + 0.19, sPos + 0.22, 0.55, topH - 0.12, chain, chain);
    localBox(b, cx, cy, angle, -0.14, 0.14, sPos - 0.24, sPos + 0.24, 0.5, 0.57, sCol, shade(sCol, 1.08));
  }
  // Small slide deck & compact angled bright slide chute staying cleanly within radius 1.85 m!
  const deckS0 = span - 0.35;
  const deckS1 = span + 0.35;
  localBox(b, cx, cy, angle, -0.42, 0.38, deckS0, deckS1, 1.05, 1.15, cedar, shade(cedar, 1.04));
  for (let step = 0; step < 4; step += 1) {
    const f0 = 0.25 + step * 0.28;
    const f1 = f0 + 0.3;
    const hTop = 1.08 - step * 0.24;
    localBox(b, cx, cy, angle, f0, f1, span - 0.16, span + 0.24, Math.max(0.06, hTop - 0.12), hTop, slideCol, shade(slideCol, 1.08));
  }
}

/** Inflatable round backyard kiddie splash pool with bright sparkling aqua water & floating toy! */
export function addKiddiePool(b: MeshBuilder, cx: number, cy: number, seed: number): void {
  const rimCol = frac(seed * 13.7) < 0.68 ? rgb(0x3ba4e0) : rgb(0xe6685c);
  const waterCol = rgb(0x3ec5e0);
  const deepWater = rgb(0x28a8c9);
  const r = 0.96 + frac(seed * 19.3) * 0.22;
  // Two stacked inflatable vinyl rings + sparkling turquoise water disc sitting cleanly ON TOP of the rim cap!
  addPrism(b, cx, cy, r, r, 0, 0.19, 10, rimCol, shade(rimCol, 1.08));
  addPrism(b, cx, cy, r * 0.97, r * 0.97, 0.19, 0.35, 10, shade(rimCol, 1.06), rgb(0xf4f7fa));
  addPrism(b, cx, cy, r * 0.81, r * 0.81, 0.35, 0.37, 10, waterCol, waterCol);
  addPrism(b, cx, cy, r * 0.56, r * 0.56, 0.37, 0.38, 10, deepWater, deepWater);
  // Little floating yellow rubber duck / pink beach ball on top of the aqua water!
  const toyCol = frac(seed * 31.1) < 0.5 ? rgb(0xf5cf38) : rgb(0xe85a82);
  addPrism(b, cx + r * 0.24, cy - r * 0.16, 0.14, 0.11, 0.38, 0.54, 6, toyCol, shade(toyCol, 1.1));
}

/** Floating pool donut ring, beach ball & stainless ladder rails on an in-ground swimming pool. */
export function addPoolExtras(
  b: MeshBuilder,
  cx: number,
  cy: number,
  angle: number,
  halfS: number,
  halfF: number,
  seed: number,
): void {
  const floatCol = pick([rgb(0xee6b9c), rgb(0xf59c38), rgb(0x58d4a0), rgb(0xf2d344)], seed * 17.3);
  const ballCol = pick(TOY_COLOURS, seed * 29.1);
  const chrome = rgb(0xd4dce0);
  const fx = Math.cos(angle);
  const fy = Math.sin(angle);
  const sx = -fy;
  const sy = fx;
  // Floating inflatable donut / lounge raft on the water surface (h = 0.02..0.18 m).
  const fOff = (frac(seed * 11.7) - 0.5) * halfF * 0.85;
  const sOff = (frac(seed * 13.1) - 0.5) * halfS * 0.85;
  const rx = cx + fx * fOff + sx * sOff;
  const ry = cy + fy * fOff + sy * sOff;
  addPrism(b, rx, ry, 0.44, 0.42, 0.02, 0.18, 8, floatCol, shade(floatCol, 1.1));
  addPrism(b, rx, ry, 0.18, 0.18, 0.16, 0.19, 8, rgb(0x28a0be), rgb(0x28a0be));
  // Floating colorful beach ball on the opposite corner!
  const bx = cx - fx * fOff * 0.6 - sx * sOff * 0.7;
  const by = cy - fy * fOff * 0.6 - sy * sOff * 0.7;
  addPrism(b, bx, by, 0.19, 0.16, 0.02, 0.28, 6, ballCol, rgb(0xfaf8f2));
  // Stainless steel pool ladder grab rails at the side coping edge (strictly clear of the +f chaise loungers!)
  const sideAng = angle + Math.PI * 0.5;
  const lx = cx + sx * (halfS + 0.08) - fx * (halfF * 0.45);
  const ly = cy + sy * (halfS + 0.08) - fy * (halfF * 0.45);
  for (const d of [-0.22, 0.22]) {
    localBox(b, lx, ly, sideAng, -0.03, 0.03, d - 0.025, d + 0.025, 0, 0.68, chrome, chrome);
    localBox(b, lx, ly, sideAng, -0.35, 0.03, d - 0.025, d + 0.025, 0.64, 0.69, chrome, chrome);
  }
}

/** Cushioned poolside sun lounger / chaise chair facing `facing` radians. */
export function addPoolLounger(
  b: MeshBuilder,
  x: number,
  y: number,
  baseH: number,
  facing: number,
  seed: number,
): void {
  const frame = rgb(0xdad8d0);
  const cushion = pick([rgb(0x4b93b8), rgb(0xd9684c), rgb(0x469474), rgb(0xd4a442), rgb(0x3a5b82)], seed * 19.3);
  // Low reclining sun bed frame + bright beach-towel cushion + raised backrest.
  localBox(b, x, y, facing, -0.78, 0.78, -0.31, 0.31, baseH + 0.24, baseH + 0.34, frame, frame);
  localBox(b, x, y, facing, -0.72, 0.72, -0.27, 0.27, baseH + 0.34, baseH + 0.42, cushion, shade(cushion, 1.08));
  localBox(b, x, y, facing, -0.76, -0.36, -0.28, 0.28, baseH + 0.42, baseH + 0.78, cushion, shade(cushion, 1.06));
  // Four short legs
  for (const f of [-0.65, 0.65]) {
    for (const s of [-0.26, 0.26]) {
      localBox(b, x, y, facing, f - 0.04, f + 0.04, s - 0.04, s + 0.04, baseH, baseH + 0.24, frame, frame);
    }
  }
}

/** Colorful Adirondack / casual backyard lounge chair (seat height 0.44 m, wide arms & slanted back). */
export function addAdirondackChair(
  b: MeshBuilder,
  x: number,
  y: number,
  baseH: number,
  facing: number,
  seed: number,
): void {
  const col = pick(ADIRONDACK_COLOURS, seed * 13.3);
  const dark = shade(col, 0.86);
  // Base legs & seat slab (0.43 m seat height matches Crowd's `sit` pose!)
  localBox(b, x, y, facing, -0.26, 0.24, -0.28, 0.28, baseH, baseH + 0.41, dark, col);
  localBox(b, x, y, facing, -0.28, 0.26, -0.3, 0.3, baseH + 0.4, baseH + 0.46, col, shade(col, 1.06));
  // Wide signature Adirondack paddle armrests
  localBox(b, x, y, facing, -0.28, 0.3, -0.36, -0.24, baseH + 0.56, baseH + 0.62, col, shade(col, 1.08));
  localBox(b, x, y, facing, -0.28, 0.3, 0.24, 0.36, baseH + 0.56, baseH + 0.62, col, shade(col, 1.08));
  // Tall fan-shaped backrest
  localBox(b, x, y, facing, -0.32, -0.23, -0.28, 0.28, baseH + 0.46, baseH + 0.96, col, shade(col, 1.04));
}

/** Stone backyard fire pit with charred logs & warm glowing dusk embers (`glow`). */
export function addFirePit(b: MeshBuilder, glow: MeshBuilder, cx: number, cy: number): void {
  const stone = rgb(0x8a857c);
  const cap = rgb(0xa39d92);
  const ash = rgb(0x2a2726);
  const log = rgb(0x4f3a29);
  const ember = rgb(0xff842b);
  addPrism(b, cx, cy, 0.62, 0.58, 0, 0.36, 8, stone, cap);
  addPrism(b, cx, cy, 0.42, 0.42, 0.32, 0.38, 8, ash, ash);
  // Crossed firewood logs
  localBox(b, cx, cy, 0.4, -0.32, 0.32, -0.06, 0.06, 0.36, 0.48, log, log);
  localBox(b, cx, cy, 1.9, -0.3, 0.3, -0.06, 0.06, 0.38, 0.5, log, log);
  // Warm glowing fire embers (lights up at golden hour & night via NightGlow!)
  addPrism(glow, cx, cy, 0.26, 0.16, 0.37, 0.55, 6, ember, rgb(0xffbd54));
}

/** Backyard BBQ grill (classic round charcoal kettle OR stainless gas grill) + beverage cooler! */
export function addBbqStation(
  b: MeshBuilder,
  glow: MeshBuilder,
  x: number,
  y: number,
  baseH: number,
  angle: number,
  seed: number,
): void {
  const kettle = frac(seed * 17.3) < 0.52;
  if (kettle) {
    // Classic Weber-style charcoal kettle grill on tripod legs
    const body = frac(seed * 23.1) < 0.72 ? rgb(0x24262b) : rgb(0xa63128);
    const chrome = rgb(0xb8c0c6);
    for (let i = 0; i < 3; i += 1) {
      const a = angle + (i / 3) * Math.PI * 2;
      localBox(b, x + Math.cos(a) * 0.24, y + Math.sin(a) * 0.24, a, -0.025, 0.025, -0.025, 0.025, baseH, baseH + 0.68, chrome, chrome);
    }
    addPrism(b, x, y, 0.24, 0.33, baseH + 0.58, baseH + 0.84, 8, body, body);
    // Warm glowing charcoal ember bed + propped lid
    addPrism(glow, x, y, 0.26, 0.24, baseH + 0.83, baseH + 0.89, 6, rgb(0xff6b24), rgb(0xffa63d));
    localBox(b, x, y, angle, -0.34, -0.26, -0.22, 0.22, baseH + 0.84, baseH + 1.18, body, shade(body, 1.1));
  } else {
    // Stainless steel gas BBQ island with side prep shelves
    const steel = rgb(0x9ca4ac);
    const dark = rgb(0x363a40);
    localBox(b, x, y, angle, -0.28, 0.28, -0.45, 0.45, baseH, baseH + 0.86, dark, steel);
    localBox(b, x, y, angle, -0.24, 0.26, -0.74, 0.74, baseH + 0.82, baseH + 0.88, steel, shade(steel, 1.08));
    localBox(b, x, y, angle, -0.24, 0.22, -0.42, 0.42, baseH + 0.88, baseH + 1.18, steel, shade(steel, 1.12));
  }
  // Hard-sided Igloo beverage cooler sitting casually beside the BBQ!
  const coolerCol = frac(seed * 31.7) < 0.55 ? rgb(0x286eb5) : rgb(0xc93a32);
  const fx = Math.cos(angle);
  const fy = Math.sin(angle);
  const sx = -fy;
  const sy = fx;
  const cx = x + sx * 0.92 + fx * 0.08;
  const cy = y + sy * 0.92 + fy * 0.08;
  localBox(b, cx, cy, angle + 0.18, -0.22, 0.22, -0.32, 0.32, baseH, baseH + 0.36, coolerCol, coolerCol);
  localBox(b, cx, cy, angle + 0.18, -0.23, 0.23, -0.33, 0.33, baseH + 0.36, baseH + 0.42, rgb(0xf0eee8), rgb(0xf6f4ee));
}

/** Classic California redwood picnic table with two attached benches; returns 2-4 seat positions. */
export function addPicnicTable(
  b: MeshBuilder,
  cx: number,
  cy: number,
  baseH: number,
  angle: number,
): { x: number; y: number; h: number; facing: number }[] {
  const wood = rgb(0x946240);
  const dark = shade(wood, 0.84);
  // Tabletop (1.76 m long along s, 0.78 m wide along f, h = 0.74 m)
  localBox(b, cx, cy, angle, -0.39, 0.39, -0.88, 0.88, baseH + 0.69, baseH + 0.75, wood, shade(wood, 1.06));
  // Two attached benches along f = -0.68 and f = +0.68 (seat height 0.44 m)
  localBox(b, cx, cy, angle, -0.82, -0.54, -0.88, 0.88, baseH + 0.4, baseH + 0.45, wood, shade(wood, 1.04));
  localBox(b, cx, cy, angle, 0.54, 0.82, -0.88, 0.88, baseH + 0.4, baseH + 0.45, wood, shade(wood, 1.04));
  // Support legs
  for (const s of [-0.62, 0.62]) {
    localBox(b, cx, cy, angle, -0.7, 0.7, s - 0.05, s + 0.05, baseH + 0.28, baseH + 0.36, dark, dark);
    localBox(b, cx, cy, angle, -0.3, 0.3, s - 0.05, s + 0.05, baseH, baseH + 0.69, dark, dark);
    localBox(b, cx, cy, angle, -0.72, -0.64, s - 0.05, s + 0.05, baseH, baseH + 0.4, dark, dark);
    localBox(b, cx, cy, angle, 0.64, 0.72, s - 0.05, s + 0.05, baseH, baseH + 0.4, dark, dark);
  }
  const fx = Math.cos(angle);
  const fy = Math.sin(angle);
  const sx = -fy;
  const sy = fx;
  const seats: { x: number; y: number; h: number; facing: number }[] = [];
  for (const sOff of [-0.42, 0.42]) {
    seats.push({
      x: cx - fx * 0.68 + sx * sOff,
      y: cy - fy * 0.68 + sy * sOff,
      h: baseH,
      facing: angle,
    });
    seats.push({
      x: cx + fx * 0.68 + sx * sOff,
      y: cy + fy * 0.68 + sy * sOff,
      h: baseH,
      facing: angle + Math.PI,
    });
  }
  return seats;
}

/** Colorful striped backyard hammock slung between two dark-wood/steel frame posts. */
export function addHammock(b: MeshBuilder, cx: number, cy: number, angle: number, seed: number): void {
  const frame = rgb(0x463d36);
  const c1 = pick([rgb(0xd96b38), rgb(0x2e7d9e), rgb(0xc9424b), rgb(0x498c58)], seed * 17.1);
  const c2 = rgb(0xf0e8d4);
  // Base runner & angled end posts (2.7 m span along s)
  localBox(b, cx, cy, angle, -0.35, 0.35, -1.35, 1.35, 0, 0.07, frame, frame);
  localBox(b, cx, cy, angle, -0.05, 0.05, -1.38, -1.28, 0, 1.05, frame, frame);
  localBox(b, cx, cy, angle, -0.05, 0.05, 1.28, 1.38, 0, 1.05, frame, frame);
  // Draped striped canvas sling (3 stepped panels forming a gentle catenary dip)
  localBox(b, cx, cy, angle, -0.42, 0.42, -1.16, -0.58, 0.72, 0.78, c1, c1);
  localBox(b, cx, cy, angle, -0.45, 0.45, -0.58, 0.58, 0.58, 0.64, c2, c2);
  localBox(b, cx, cy, angle, -0.42, 0.42, 0.58, 1.16, 0.72, 0.78, c1, c1);
}

/** Wooden backyard pergola over a deck with warm evening cafe string-light bulbs (`glow`). */
export function addPergola(
  b: MeshBuilder,
  glow: MeshBuilder,
  cx: number,
  cy: number,
  baseH: number,
  angle: number,
  halfF: number,
  halfS: number,
): void {
  const wood = rgb(0x734a30);
  const top = shade(wood, 1.08);
  const topH = baseH + 2.48;
  // 4 corner posts
  for (const f of [-halfF + 0.15, halfF - 0.15]) {
    for (const s of [-halfS + 0.15, halfS - 0.15]) {
      localBox(b, cx, cy, angle, f - 0.07, f + 0.07, s - 0.07, s + 0.07, baseH, topH, wood, top);
    }
  }
  // Perimeter beams & 4 slatted shade rafters
  for (const f of [-halfF + 0.15, halfF - 0.15]) {
    localBox(b, cx, cy, angle, f - 0.08, f + 0.08, -halfS, halfS, topH - 0.12, topH + 0.04, wood, top);
  }
  const rafters = 4;
  for (let i = 0; i < rafters; i += 1) {
    const s = -halfS + 0.25 + (i / (rafters - 1)) * (halfS * 2 - 0.5);
    localBox(b, cx, cy, angle, -halfF - 0.12, halfF + 0.12, s - 0.04, s + 0.04, topH + 0.02, topH + 0.12, wood, top);
  }
  // Warm cafe string bulbs hung along the outer edge of the pergola!
  const warm = rgb(0xffe19c);
  for (let i = 0; i < 5; i += 1) {
    const s = -halfS + 0.3 + (i / 4) * (halfS * 2 - 0.6);
    localBox(glow, cx, cy, angle, -halfF + 0.1, -halfF + 0.2, s - 0.05, s + 0.05, topH - 0.22, topH - 0.1, warm, warm);
  }
}

/** Wooden kids' sandbox filled with warm play sand, red bucket & yellow toy truck. */
export function addSandbox(b: MeshBuilder, cx: number, cy: number, angle: number): void {
  const wood = rgb(0x9a724d);
  const sand = rgb(0xdcc796);
  localBox(b, cx, cy, angle, -0.78, 0.78, -0.78, 0.78, 0, 0.24, wood, shade(wood, 1.06));
  localBox(b, cx, cy, angle, -0.66, 0.66, -0.66, 0.66, 0.16, 0.26, sand, sand);
  // Red beach bucket & yellow toy dump truck sitting in the sand!
  addPrism(b, cx + 0.25, cy + 0.15, 0.08, 0.11, 0.26, 0.44, 6, rgb(0xd93c32), rgb(0xd93c32));
  localBox(b, cx - 0.22, cy - 0.16, angle + 0.5, -0.16, 0.16, -0.11, 0.11, 0.26, 0.44, rgb(0xf0be2e), rgb(0xf0be2e));
}

/** Backyard soccer goal frame + soccer ball & scattered colorful balls. */
export function addSoccerGoal(b: MeshBuilder, cx: number, cy: number, angle: number, seed: number): void {
  const white = rgb(0xf0f2f4);
  const net = rgb(0xd0d6dc);
  const w = 0.92;
  const h = 1.18;
  // Front posts + crossbar + rear angled depth frame
  localBox(b, cx, cy, angle, -0.04, 0.04, -w, -w + 0.07, 0, h, white, white);
  localBox(b, cx, cy, angle, -0.04, 0.04, w - 0.07, w, 0, h, white, white);
  localBox(b, cx, cy, angle, -0.04, 0.04, -w, w, h - 0.07, h, white, white);
  localBox(b, cx, cy, angle, -0.68, 0.02, -w, -w + 0.05, 0, 0.06, net, net);
  localBox(b, cx, cy, angle, -0.68, 0.02, w - 0.05, w, 0, 0.06, net, net);
  localBox(b, cx, cy, angle, -0.68, -0.62, -w, w, 0, 0.06, net, net);
  // Crisp soccer ball sitting out in front of the goal!
  const fx = Math.cos(angle);
  const fy = Math.sin(angle);
  const bx = cx + fx * (1.1 + frac(seed * 7.1) * 0.8);
  const by = cy + fy * (1.1 + frac(seed * 7.1) * 0.8);
  addPrism(b, bx, by, 0.13, 0.12, 0, 0.23, 6, rgb(0x282b30), rgb(0xf4f5f7));
}

/** Pair of painted cornhole bean-bag boards facing each other on the grass; returns 2 player stand spots. */
export function addCornhole(
  b: MeshBuilder,
  cx: number,
  cy: number,
  angle: number,
): { x: number; y: number; h: number; facing: number }[] {
  const fx = Math.cos(angle);
  const fy = Math.sin(angle);
  const sep = 2.0;
  const cols: [RGB, RGB] = [rgb(0xc73d36), rgb(0x2e64a8)];
  const spots: { x: number; y: number; h: number; facing: number }[] = [];
  for (let i = 0; i < 2; i += 1) {
    const dir = i === 0 ? -1 : 1;
    const bx = cx + fx * dir * sep;
    const by = cy + fy * dir * sep;
    const boardAng = i === 0 ? angle : angle + Math.PI;
    // Slightly tilted plywood box
    localBox(b, bx, by, boardAng, -0.52, 0.52, -0.3, 0.3, 0.08, 0.24, cols[i], shade(cols[i], 1.1));
    localBox(b, bx, by, boardAng, -0.45, -0.36, -0.28, 0.28, 0, 0.24, rgb(0xc8b292), rgb(0xc8b292));
    // Dark target hole on top
    localBox(b, bx, by, boardAng, -0.32, -0.14, -0.09, 0.09, 0.24, 0.255, rgb(0x222226), rgb(0x222226));
    spots.push({
      x: cx + fx * dir * (sep + 0.85),
      y: cy + fy * dir * (sep + 0.85),
      h: 0,
      facing: boardAng,
    });
  }
  return spots;
}

/** Scattered colorful kids' toys left out on the lawn (cozy ride-on toy car, little slide, bouncy balls, hula hoop). */
export function addScatteredKidsToys(b: MeshBuilder, cx: number, cy: number, seed: number): void {
  const ang = frac(seed * 21.3) * Math.PI * 2;
  const style = frac(seed * 31.7);
  if (style < 0.38) {
    // Classic red-and-yellow kids' cozy coupe ride-on toy car!
    localBox(b, cx, cy, ang, -0.38, 0.38, -0.22, 0.22, 0.09, 0.42, rgb(0xd9342c), rgb(0xd9342c));
    localBox(b, cx, cy, ang, -0.22, 0.14, -0.2, 0.2, 0.42, 0.72, rgb(0xf2c630), rgb(0xf2c630));
    // 4 black wheels
    for (const f of [-0.24, 0.24]) {
      for (const s of [-0.23, 0.23]) {
        localBox(b, cx, cy, ang, f - 0.09, f + 0.09, s - 0.04, s + 0.04, 0, 0.18, rgb(0x26282c), rgb(0x26282c));
      }
    }
  } else if (style < 0.72) {
    // Primary-colored plastic toddler slide left on the grass!
    localBox(b, cx, cy, ang, -0.45, -0.1, -0.24, 0.24, 0, 0.62, rgb(0x2e78c4), rgb(0x2e78c4));
    localBox(b, cx, cy, ang, -0.1, 0.38, -0.2, 0.2, 0.28, 0.56, rgb(0xd93d32), rgb(0xe84a3e));
    localBox(b, cx, cy, ang, 0.36, 0.78, -0.2, 0.2, 0.04, 0.32, rgb(0xd93d32), rgb(0xe84a3e));
  } else {
    // Bright plastic tricycle / toy wagon + scattered colorful balls
    localBox(b, cx, cy, ang, -0.34, 0.34, -0.2, 0.2, 0.12, 0.32, rgb(0xd43830), rgb(0xd43830));
    localBox(b, cx, cy, ang, 0.32, 0.62, -0.04, 0.04, 0.24, 0.38, rgb(0x363a40), rgb(0x363a40));
  }
  // 1-2 bright bouncy balls / beach toys tossed nearby on the grass!
  const b1Col = pick(TOY_COLOURS, seed * 43.1);
  addPrism(b, cx + Math.cos(ang + 1.2) * 0.95, cy + Math.sin(ang + 1.2) * 0.95, 0.14, 0.12, 0, 0.25, 6, b1Col, shade(b1Col, 1.1));
  if (frac(seed * 53.3) < 0.6) {
    const b2Col = pick(TOY_COLOURS, seed * 61.7);
    addPrism(b, cx + Math.cos(ang - 1.5) * 1.15, cy + Math.sin(ang - 1.5) * 1.15, 0.11, 0.1, 0, 0.2, 6, b2Col, shade(b2Col, 1.1));
  }
}

/** Cute pitched-roof redwood doghouse + red food bowl. */
export function addDoghouse(b: MeshBuilder, cx: number, cy: number, angle: number): void {
  const wall = rgb(0xa3744c);
  const roof = rgb(0x6e4332);
  localBox(b, cx, cy, angle, -0.45, 0.45, -0.38, 0.38, 0, 0.58, wall, roof);
  localBox(b, cx, cy, angle, -0.5, 0.5, -0.42, 0.42, 0.58, 0.72, roof, shade(roof, 1.08));
  localBox(b, cx, cy, angle, -0.5, 0.5, -0.22, 0.22, 0.72, 0.86, roof, shade(roof, 1.12));
  // Dark front entry cutout
  localBox(b, cx, cy, angle, 0.43, 0.47, -0.15, 0.15, 0, 0.42, rgb(0x221d1a), rgb(0x221d1a));
  // Red dog bowl right outside the entrance
  const fx = Math.cos(angle);
  const fy = Math.sin(angle);
  addPrism(b, cx + fx * 0.72, cy + fy * 0.72, 0.12, 0.1, 0, 0.09, 6, rgb(0xc93a32), rgb(0x5292b8));
}

/** Garden wheelbarrow filled with dark mulch/soil + wooden handles. */
export function addWheelbarrow(b: MeshBuilder, cx: number, cy: number, angle: number, seed: number): void {
  const tray = frac(seed * 19.7) < 0.5 ? rgb(0x3a6e43) : rgb(0xb03a30);
  const wood = rgb(0x9a7552);
  const soil = rgb(0x4b392a);
  // Handles & legs
  localBox(b, cx, cy, angle, -0.55, 0.45, -0.18, -0.13, 0.32, 0.37, wood, wood);
  localBox(b, cx, cy, angle, -0.55, 0.45, 0.13, 0.18, 0.32, 0.37, wood, wood);
  localBox(b, cx, cy, angle, -0.26, -0.2, -0.18, 0.18, 0, 0.32, rgb(0x404448), rgb(0x404448));
  // Front rubber wheel
  localBox(b, cx, cy, angle, 0.36, 0.58, -0.05, 0.05, 0, 0.26, rgb(0x282a2e), rgb(0x282a2e));
  // Metal tray + soil mound
  localBox(b, cx, cy, angle, -0.24, 0.34, -0.26, 0.26, 0.34, 0.62, tray, soil);
}

/** Stacked firewood rack against a fence or side wall. */
export function addFirewoodStack(b: MeshBuilder, cx: number, cy: number, angle: number): void {
  const bark = rgb(0x6b5039);
  const cut = rgb(0xb8966e);
  localBox(b, cx, cy, angle, -0.24, 0.24, -0.78, 0.78, 0, 0.72, cut, bark);
  localBox(b, cx, cy, angle, -0.2, 0.2, -0.68, 0.68, 0.72, 0.9, cut, bark);
}

/** Iconic Peninsula/SF Recology trash, recycling & compost wheelie bins (blue, green, dark grey). */
export function addWheelieBins(b: MeshBuilder, cx: number, cy: number, angle: number): void {
  const cols: RGB[] = [rgb(0x2968a8), rgb(0x3a7a42), rgb(0x383c42)];
  for (let i = 0; i < 3; i += 1) {
    const sOff = (i - 1) * 0.58;
    localBox(b, cx, cy, angle, -0.24, 0.24, sOff - 0.22, sOff + 0.22, 0, 0.88, cols[i], shade(cols[i], 0.88));
  }
}

/** Driveway basketball hoop (black pole, white backboard with red shooter's square & orange rim). */
export function addBasketballHoop(b: MeshBuilder, cx: number, cy: number, angle: number): void {
  const pole = rgb(0x2a2d32);
  const board = rgb(0xf0f2f4);
  const rim = rgb(0xe65c28);
  // Base ballast + upright pole
  localBox(b, cx, cy, angle, -0.45, 0.1, -0.32, 0.32, 0, 0.24, pole, pole);
  localBox(b, cx, cy, angle, -0.1, 0.04, -0.07, 0.07, 0.2, 2.95, pole, pole);
  // Extension arm + white backboard facing +f toward driveway
  localBox(b, cx, cy, angle, 0.02, 0.52, -0.06, 0.06, 2.82, 2.94, pole, pole);
  localBox(b, cx, cy, angle, 0.48, 0.55, -0.58, 0.58, 2.65, 3.45, board, board);
  // Orange hoop rim + red square accent
  localBox(b, cx, cy, angle, 0.55, 0.96, -0.22, 0.22, 2.74, 2.8, rim, rim);
  localBox(b, cx, cy, angle, 0.54, 0.57, -0.2, 0.2, 2.8, 3.12, rim, rim);
}

/** Untidy backyard project clutter: blue/olive tarp over stacked supplies or lumber pile! */
export function addMessyTarpPile(b: MeshBuilder, cx: number, cy: number, angle: number, seed: number): void {
  const tarp = frac(seed * 13.1) < 0.62 ? rgb(0x2d68a6) : rgb(0x6b7556);
  const wood = rgb(0xb89668);
  localBox(b, cx, cy, angle, -0.52, 0.52, -0.82, 0.82, 0, 0.52, tarp, shade(tarp, 1.08));
  localBox(b, cx, cy, angle + 0.14, -0.32, 0.36, -0.68, 0.58, 0.52, 0.72, shade(tarp, 0.92), tarp);
  // Couple of loose planks sticking out from one end
  localBox(b, cx, cy, angle, -0.25, 0.25, 0.65, 1.25, 0, 0.18, wood, shade(wood, 1.08));
}
