// How far the picture jumps when the eye turns by a hair: the visual sweep's check for surfaces that
// fight (z-fighting), which the plan's "It looks like an airport" criterion rules out and which,
// until this, only an eye on every capture could find.
//
// After the pop meter of mote.gs (github.com/3merillon/mote, MIT), which draws one camera twice,
// once with the detail of the last frame and once with this frame's, and counts how much the picture
// jumps in patches, so that every difference is a change of detail and nothing else. Here the scene
// is drawn twice and only the eye differs, turned by TURN degrees about its own place. The turn goes
// into the projection, so the camera stays where it is: nothing comes nearer, nothing passes behind
// anything else, and the shadows, which follow the point looked at, stay where they are. Every point
// on the screen moves sideways by about a fifth of a pixel, the same everywhere. Along an outline a
// few pixels change, and a thing thinner than a pixel may come or go. But where two surfaces lie in
// one place and the rounding of depth decides which shows, the least change of the projection draws
// the winner again at every pixel, and a whole patch changes. So a block of the picture in which a
// large share of the pixels change a lot is a surface that fights.
//
// Two other ways of moving the eye were tried and dropped. Turning the camera about the point it
// looks at moves what is near the camera by pixels, not tenths: a jet bridge's cab close in front lit
// up along every edge. Narrowing the lens moves each point out from the middle by its distance from
// it, so the middle hardly moves, less than the rasteriser rounds to, and a sheet that fights there
// was missed.
//
// Measured at 2560x1440 (2026-12-19, an RTX 4090, the clock stopped): clean views reach at most 175
// jumping pixels (changed by more than 48 of 255) in a 32x32 block in the sweep's 90 captures, and 124
// in the 13 presets at dawn, noon, dusk and night, on thin things far off and the edges of things
// near. The deliberate sheet (src/render/fighting-sheet.ts) gave at least 278 in every preset at those
// times, and over 600 in all but the Arrivals view. More than 256 is taken for a surface that fights.
// A smaller turn lowers the clean views' worst (40 at 0.002°), but leaves the sheet under the limit in
// some views (254 at 0.002°, 255 at 0.001°).
//
// Its first run found Boarding Area C's walls drawn over Harvey Milk Terminal 1's, 460 in a block
// (test/terminal-shells.test.ts, docs/design/depth.md).
//
// Two pictures drawn with nothing changed must come out the same: a pixel that differs moved while
// paused (a clock left running, a fade still going), and is kept out of the jumps and counted apart.
// The pictures are read from the canvas, not the screen: the panels over it are not the scene, and
// the credit line counts frames, which change while paused. The page must keep its drawing buffer
// (`?capture=1`), or the canvas reads blank, which is reported and is not a pass.

/** Degrees the eye is turned between the two pictures, about its own place, by its projection. */
export const TURN = 0.005;
/** A pixel jumps when one of its colours changes by more than this, of 255. */
export const STEP = 48;
/** Pixels a side of the square blocks counted. */
export const BLOCK = 32;
/** Jumping pixels a block may hold; with more it is a sheet that fights. */
export const MOST = 256;

/**
 * In the page: the canvas twice, then the canvas with the eye turned by `turn` degrees, then the
 * eye put back. Returns each block's count of jumping pixels over `most`, the worst count, how many
 * pixels moved between the first two pictures, whether the first picture was blank, and, when asked
 * and any block is over, a PNG of the first picture with the jumping pixels in red and the blocks
 * over the limit framed in magenta.
 */
const measure = async ([turn, step, block, most, picture]) => {
  const sfo = window.__sfo;
  const camera = sfo.stage.camera;
  const canvas = sfo.stage.renderer.domElement;
  const frames = (n) => new Promise((done) => {
    const next = () => (n-- <= 0 ? done() : requestAnimationFrame(next));
    requestAnimationFrame(next);
  });
  const width = canvas.width, height = canvas.height;
  const board = new OffscreenCanvas(width, height);
  const g = board.getContext('2d', { willReadFrequently: true });
  const read = () => {
    g.clearRect(0, 0, width, height);
    g.drawImage(canvas, 0, 0);
    return g.getImageData(0, 0, width, height);
  };
  // The turn goes into the projection, P × R: the camera's place and the point it looks at are the
  // map camera's, which sets them every frame and which the shadows follow, and nothing but
  // updateProjectionMatrix (on a change of lens or near plane, neither of which comes while paused)
  // writes the projection back.
  const projection = camera.projectionMatrix.clone();
  const set = (m) => {
    camera.projectionMatrix.copy(m);
    camera.projectionMatrixInverse.copy(m).invert();
  };
  // "Settled" leaves the map camera still easing the last hair towards where it was sent, which
  // moves the picture a little every frame: put it there first.
  sfo.camera.snap();
  let first, again, b;
  try {
    await frames(3);
    first = read();
    await frames(3);
    again = read().data;
    set(projection.clone().multiply(new projection.constructor().makeRotationY((turn * Math.PI) / 180)));
    await frames(3);
    b = read().data;
  } finally {
    set(projection);
  }
  await frames(2);

  const a = first.data;
  // The same picture drawn twice with nothing changed must come out the same: a pixel that differs
  // moved while paused (a clock left running, a fade still going), which is counted apart and kept
  // out of the jumps, so that it is not taken for a sheet that fights.
  let moved = 0;
  const still = new Uint8Array(width * height);
  for (let p = 0, i = 0; p < still.length; p += 1, i += 4) {
    if (a[i] === again[i] && a[i + 1] === again[i + 1] && a[i + 2] === again[i + 2]) still[p] = 1;
    else moved += 1;
  }
  // Blank: hardly any pixel of a coarse sample differs from the first.
  let varied = 0, sampled = 0;
  for (let i = 0; i < a.length; i += 4 * 97) {
    sampled += 1;
    if (Math.abs(a[i] - a[0]) + Math.abs(a[i + 1] - a[1]) + Math.abs(a[i + 2] - a[2]) > 24) varied += 1;
  }
  const columns = Math.ceil(width / block), rows = Math.ceil(height / block);
  const counts = new Uint32Array(columns * rows);
  const jumped = picture ? new Uint8Array(width * height) : null;
  for (let y = 0; y < height; y += 1) {
    const row = Math.floor(y / block) * columns;
    for (let x = 0; x < width; x += 1) {
      const p = y * width + x, i = p * 4;
      if (still[p] && (Math.abs(a[i] - b[i]) > step || Math.abs(a[i + 1] - b[i + 1]) > step || Math.abs(a[i + 2] - b[i + 2]) > step)) {
        counts[row + Math.floor(x / block)] += 1;
        if (jumped) jumped[p] = 1;
      }
    }
  }
  let worst = 0;
  const over = [];
  counts.forEach((n, k) => {
    worst = Math.max(worst, n);
    if (n > most) over.push({ x: (k % columns) * block, y: Math.floor(k / columns) * block, n });
  });
  let png = null;
  if (picture && over.length) {
    for (let p = 0; p < jumped.length; p += 1) {
      if (!jumped[p]) continue;
      a[p * 4] = 255;
      a[p * 4 + 1] = 0;
      a[p * 4 + 2] = 0;
    }
    g.putImageData(first, 0, 0);
    g.strokeStyle = '#ff00ff';
    g.lineWidth = 2;
    for (const o of over) g.strokeRect(o.x + 1, o.y + 1, block - 2, block - 2);
    const bytes = new Uint8Array(await (await board.convertToBlob({ type: 'image/png' })).arrayBuffer());
    let text = '';
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    png = btoa(text);
  }
  return { width, height, worst, over, moved, blank: varied < sampled * 0.01, png };
};

/**
 * The jumps of the view on the screen. `picture` asks for the marked PNG (base64) when a block is
 * over the limit. The projection is put back as it was.
 */
export function jumps(page, { picture = true } = {}) {
  return page.evaluate(measure, [TURN, STEP, BLOCK, MOST, picture]);
}

/**
 * The same with the deliberate sheet laid down in front of the camera and taken away after: what
 * the check must find, or it cannot be trusted to find a sheet that fights anywhere else.
 */
export async function jumpsWithSheet(page) {
  await page.evaluate(() => window.__sfo.fightingSheet(true));
  try {
    return await jumps(page, { picture: false });
  } finally {
    await page.evaluate(() => window.__sfo.fightingSheet(false));
  }
}

/** Whether a measurement shows no sheet that fights, and was of something drawn. */
export function steady(r) {
  return !r.blank && r.over.length === 0;
}
