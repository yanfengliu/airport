// Paused, nothing drawn moves (owner report, 2026-12-05: people standing about, the water and the
// lights that flash went on moving while the simulation stood, kept by the wall clock, and a walker
// stood still crept on a stride by a rounding each frame). For the controls drive: opens the app
// with the panels hidden, pauses it with the space bar and, from each view once the camera has
// settled, takes two pictures 1.37 s of real time apart, which is no multiple of anything that
// loops or flashes (the idle clip's 2.5 s, a beacon's 1.3 s, the strobes' 1.1 s, the approach
// flashers' 0.55 s). A flasher is lit for a twentieth of a second, so two pictures can both miss
// it: the scene's own state is compared as well, everything a frame sets for the GPU to draw from
// (each object's place, what instances it draws and how, its material's settings and uniforms, its
// textures' placing), which moves with any clock left running whether or not a picture shows it.

/** The views, each with what in it would move if a clock ran on while paused. */
export const PAUSED_VIEWS = [
  // Customs G's line in the morning, the airport's longest then (523 in line at 08:30 on seed 7):
  // people standing in it and past its ropes, and walking to the booths. Looked at in Terminal 3's
  // checkpoint line until 6 December, where a change to the day's course left 18 standing in view.
  { name: 'people standing in line', query: 't=08:30&inside=departures', view: { x: -1289, y: -222, distance: 40, bearing: 200, tilt: 55 }, standing: 20 },
  // The bay off the ends of runways 28L and 28R by day: the water.
  { name: 'the water', query: 't=08:30', view: { x: 2000, y: -900, distance: 700, bearing: 290, tilt: 60 } },
  // The same by night: the approach lights out on their piers, with the flashes that run down them.
  { name: 'the lights that flash', query: 't=21:30', view: { x: 2000, y: -900, distance: 700, bearing: 290, tilt: 60 }, flashing: 20 },
];

/** Pixels that differ between two PNG pictures of one size, counted in the page. */
const differing = ([a, b]) =>
  (async () => {
    const load = async (data) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      return image;
    };
    const [x, y] = await Promise.all([load(a), load(b)]);
    const canvas = new OffscreenCanvas(x.width, x.height);
    const g = canvas.getContext('2d');
    g.drawImage(x, 0, 0);
    const p = g.getImageData(0, 0, x.width, x.height).data;
    g.clearRect(0, 0, x.width, x.height);
    g.drawImage(y, 0, 0);
    const q = g.getImageData(0, 0, x.width, x.height).data;
    let n = 0;
    for (let i = 0; i < p.length; i += 4) if (p[i] !== q[i] || p[i + 1] !== q[i + 1] || p[i + 2] !== q[i + 2]) n += 1;
    return n;
  })();

/**
 * A hash of everything a frame sets for drawing, per object of the scene in the order it is walked:
 * where it is and whether it shows; the instances it draws, their matrices and their per-instance
 * attributes; any attribute rewritten as it goes; its material's numbers, colours and uniforms; and
 * how its textures are placed on it.
 */
const fingerprint = () => {
  const bits = new DataView(new ArrayBuffer(4));
  const out = {};
  let index = 0;
  window.__sfo.stage.scene.traverse((o) => {
    let h = 2166136261;
    const mix = (n) => {
      bits.setFloat32(0, n);
      h = Math.imul(h ^ bits.getUint32(0), 16777619) >>> 0;
    };
    const many = (array, n = array.length) => {
      for (let i = 0; i < n; i += 1) mix(array[i]);
    };
    const value = (v) => {
      if (typeof v === 'number') mix(v);
      else if (typeof v === 'boolean') mix(v ? 1 : 0);
      else if (v?.isTexture) many([v.offset.x, v.offset.y, v.repeat.x, v.repeat.y, v.rotation, v.center.x, v.center.y]);
      else if (v?.isVector2 || v?.isVector3 || v?.isVector4 || v?.isColor || v?.isQuaternion || v?.isEuler) many(v.toArray());
      else if (v?.isMatrix3 || v?.isMatrix4) many(v.elements);
      else if (Array.isArray(v) || ArrayBuffer.isView(v)) for (const x of v) value(x);
    };
    many(o.matrixWorld.elements);
    mix(o.visible ? 1 : 0);
    const g = o.geometry;
    const drawn = o.isInstancedMesh ? o.count : -1;
    if (o.isInstancedMesh) {
      mix(o.count);
      many(o.instanceMatrix.array, o.count * 16);
    }
    if (g) {
      mix(g.drawRange.start);
      mix(g.drawRange.count === Infinity ? -1 : g.drawRange.count);
      for (const a of Object.values(g.attributes)) {
        if (a.isInstancedBufferAttribute) many(a.array, drawn >= 0 ? drawn * a.itemSize : a.array.length);
        else if (a.usage === 35048) many(a.array); // three.js DynamicDrawUsage: rewritten as it goes
      }
    }
    for (const m of [o.material].flat()) {
      if (!m) continue;
      for (const [key, v] of Object.entries(m)) if (key !== 'id' && key !== 'version' && key !== 'uniforms') value(v);
      if (m.uniforms) for (const u of Object.values(m.uniforms)) value(u.value);
    }
    out[`${index}:${o.name}`] = h;
    index += 1;
  });
  return out;
};

/**
 * For each of `PAUSED_VIEWS`, opened from `origin`: how far the simulation's clock ran between the
 * two pictures, how many pixels differ above the credit line, which objects of the scene changed
 * what they draw from, how many people stand still within 25 m of where the camera looks and how
 * many lights flash, so that a view with nothing in it to move cannot pass for one that stands still.
 * `each` is called with each view's result while that view is still on the screen.
 */
export async function pausedPictures(page, origin, each = async () => {}) {
  const out = [];
  let opened = '';
  for (const { name, query, view, standing = 0, flashing = 0 } of PAUSED_VIEWS) {
    if (query !== opened) {
      await page.goto(`${origin}/?hud=0&ops=0&seed=7&${query}`);
      await page.waitForFunction(() => window.__sfo?.ready === true, null, { timeout: 120_000 });
      await page.keyboard.press('Space');
      opened = query;
    }
    await page.evaluate((v) => window.__sfo.camera.setView(v, true), view);
    await page.waitForFunction(() => window.__sfo.settled(), null, { timeout: 30_000 });
    await page.waitForTimeout(1000);
    // The credit line counts frames a second, which may change while paused: the pictures stop above it.
    const size = page.viewportSize();
    const top = await page.evaluate(() => Math.min(...[...document.querySelectorAll('body *')].filter((e) => /OpenStreetMap/.test(e.textContent ?? '') && e.children.length === 0).map((e) => e.getBoundingClientRect().top)));
    const clip = { x: 0, y: 0, width: size.width, height: Math.max(1, Math.min(size.height, Math.floor(top)) - 2) };
    const t0 = await page.evaluate(() => window.__sfo.time());
    const before = await page.evaluate(fingerprint);
    const a = await page.screenshot({ clip });
    await page.waitForTimeout(1370);
    const b = await page.screenshot({ clip });
    const after = await page.evaluate(fingerprint);
    const t1 = await page.evaluate(() => window.__sfo.time());
    const pixels = a.equals(b) ? 0 : await page.evaluate(differing, [a.toString('base64'), b.toString('base64')]);
    const changed = Object.keys({ ...before, ...after }).filter((k) => before[k] !== after[k]);
    const seen = await page.evaluate(([x, y]) => {
      const p = window.__sfo.sim().terminals?.people;
      let still = 0;
      if (p) for (let i = 0; i < p.high; i += 1) if (p.alive[i] && Math.hypot(p.x[i] - x, p.y[i] - y) < 25 && p.x[i] === p.px[i] && p.y[i] === p.py[i]) still += 1;
      // Each light that flashes, fixed or on something moving, has a period above 0.
      let flashing = 0;
      window.__sfo.world.lights.group.traverse((o) => {
        const flash = o.geometry?.attributes?.flash;
        if (!flash) return;
        const n = Math.min(flash.count, o.geometry.drawRange.count);
        for (let k = 0; k < n; k += 1) if (flash.array[k * 3] > 0) flashing += 1;
      });
      return { still, flashing, night: window.__sfo.stage.day < 0.5 };
    }, [view.x, view.y]);
    const result = { name, clock: t1 - t0, pixels, objects: Object.keys(before).length, changed, ...seen, needs: { standing, flashing }, clip: clip.height };
    out.push(result);
    await each(result);
  }
  return out;
}

/** Whether a view's result shows a picture that stood still while paused, with in it what would move. */
export function stoodStill(r) {
  return r.clock === 0 && r.pixels === 0 && r.changed.length === 0 && r.objects > 100 && r.still >= r.needs.standing && (r.needs.flashing === 0 || (r.night && r.flashing >= r.needs.flashing));
}
