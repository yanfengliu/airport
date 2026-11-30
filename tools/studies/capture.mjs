// Open the built app at each moment a study wrote (moments.json) and capture it, with the person
// the moment is about ringed and a caption saying what happened. The app is opened at the study's
// clock and seed, paused, and its own simulation stepped to the moment; the airport's checksum must
// match the study's, or the capture is of some other moment and the tool says so.
//
//   npm run build && node tools/studies/capture.mjs <moments.json> [--size 1600x1000] [--only <name>]
//
// Writes <name>.png beside moments.json. Exit code 1 on a checksum mismatch or a page error.

import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const dist = join(root, 'dist');
const argv = process.argv.slice(2);
const option = (name, fallback) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : fallback);
const file = resolve(argv[0]);
const [width, height] = option('size', '1600x1000').split('x').map(Number);
const only = option('only', '');
const moments = JSON.parse(readFileSync(file, 'utf8')).filter((m) => !only || m.name === only);

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.glb': 'model/gltf-binary', '.bin': 'application/octet-stream' };
const server = createServer((req, res) => {
  let path = normalize(join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
  if (!path.startsWith(dist)) return void res.writeHead(403).end();
  if (existsSync(path) && statSync(path).isDirectory()) path = join(path, 'index.html');
  if (!existsSync(path)) return void res.writeHead(404).end('not found');
  res.writeHead(200, { 'content-type': MIME[extname(path)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
  createReadStream(path).pipe(res);
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));

const browser = await chromium.launch({ headless: true, channel: 'chromium', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
let code = 0;
try {
  for (const m of moments) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    page.on('pageerror', (e) => {
      console.log(`[pageerror] ${e.message}`);
      code = 1;
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/?capture=1&t=${m.clock}&seed=${m.seed}&speed=0&hud=0&inside=${m.inside}`);
    await page.waitForFunction(() => window.__sfo?.ready === true, null, { timeout: 180_000 });
    const at = await page.evaluate((m) => {
      const sim = window.__sfo.sim();
      for (let i = 0; i < m.steps; i += 1) sim.step();
      window.__sfo.camera.setView(m.view, true);
      window.advanceTime(16);
      const people = sim.terminals.people;
      const here = m.person >= 0 && people.alive[m.person] === 1 && people.serial[m.person] === m.serial;
      // Cut away everything more than 3.5 m above the person's floor (roofs, upper floors, the
      // AirTrain overhead), as the app's own cut-away does for the terminal roofs.
      window.__sfo.stage.renderer.clippingPlanes = [{ normal: { x: 0, y: -1, z: 0 }, constant: (m.person >= 0 ? people.h[m.person] : m.view.h) + 3.5 }];
      return { checksum: sim.checksum(), here, x: people.x[m.person], y: people.y[m.person], h: people.h[m.person] };
    }, m);
    if (at.checksum !== m.checksum) {
      console.log(`${m.name}: the app's checksum ${at.checksum} is not the study's ${m.checksum}: not the same moment`);
      code = 1;
    }
    await page.waitForTimeout(600);
    // Ring the person: their place in the world projected through the app's own camera.
    await page.evaluate(({ at, caption, ring: wanted }) => {
      const camera = window.__sfo.stage.camera;
      camera.updateMatrixWorld();
      const v = camera.matrixWorldInverse.elements;
      const p = camera.projectionMatrix.elements;
      const world = [at.x, at.h + 0.9, -at.y, 1];
      const mul = (m, a) => [0, 1, 2, 3].map((r) => m[r] * a[0] + m[4 + r] * a[1] + m[8 + r] * a[2] + m[12 + r] * a[3]);
      const clip = mul(p, mul(v, world));
      const sx = ((clip[0] / clip[3] + 1) / 2) * innerWidth;
      const sy = ((1 - clip[1] / clip[3]) / 2) * innerHeight;
      const ring = document.createElement('div');
      ring.style.cssText = `position:fixed;left:${sx - 34}px;top:${sy - 34}px;width:68px;height:68px;border:3px solid #ff2d55;border-radius:50%;pointer-events:none;z-index:99`;
      const note = document.createElement('div');
      note.textContent = caption;
      note.style.cssText = 'position:fixed;left:12px;bottom:12px;max-width:80%;padding:8px 12px;background:rgba(255,255,255,0.92);font:15px sans-serif;color:#111;border-radius:4px;z-index:99';
      document.body.append(note);
      if (wanted) document.body.append(ring);
    }, { at, caption: m.caption, ring: m.person >= 0 });
    await page.waitForTimeout(100);
    const out = join(dirname(file), `${m.name}.png`);
    await page.screenshot({ path: out });
    console.log(`${out}${at.checksum === m.checksum ? '' : ' (checksum mismatch)'}${at.here ? '' : ' (person gone)'}`);
    await page.close();
  }
} catch (error) {
  console.error(error.message);
  code = 1;
} finally {
  await browser.close();
  server.close();
}
process.exit(code);
