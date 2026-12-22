// Run against the working TypeScript and published models in a private,
// transient Vite server. The ordinary app, gallery and dist stay untouched.
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { existsSync } from 'node:fs';
import { createServer } from 'vite';
import { results } from './critic-result.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const entry = 'tools/visual/studio/index.html';
const modes = ['front', 'side', 'profile', 'night', 'body', 'change', 'rest', 'seat', 'uniforms', 'post', 'reverse', 'late'];
const source = ['stage.ts', 'interior-shade.ts', 'dynamic/cabin-actors.ts', 'dynamic/people-layer.ts',
  ...['library', 'fibre-light', 'portrait-skin', 'cabin-light', 'cabin-seats', 'cabin-clasp',
    'seat-upholstery', 'traveller-face', 'traveller-wardrobe', 'traveller-hair', 'travel-accessories',
    'staff-wardrobe', 'foundry-wardrobe', 'traveller-legs', 'traveller-arms'].map(k => 'models/' + k + '.ts')];

async function revision() {
  const hash = createHash('sha256');
  for (const file of source) hash.update(file).update(await readFile(join(root, 'src/render', file)));
  return { source, sha256: hash.digest('hex') };
}

function alive(pid) {
  try { process.kill(pid, 0); return true; }
  catch (e) { return e.code !== 'ESRCH'; }
}

async function closeStudio({ server, host, page, browser, context, pids, cache }) {
  const errors = [];
  const close = async f => { try { await f(); } catch (e) { errors.push(e.message); } };
  if (page && !page.isClosed()) await close(() => page.evaluate(() => window.disposeStudio?.()));
  await close(() => context?.close());
  await close(() => browser?.close());
  await close(async () => {
    if (!host) return;
    try { await host.close(); } catch { await host.kill(); }
  });
  await close(() => server?.close());
  // CDP reports the exact children of this private browser, including
  // its GPU process. Never sweep other browser sessions by executable.
  for (let i = 0; i < 12 && [...pids].some(alive); i++) await delay(100);
  for (const pid of pids) if (alive(pid)) await close(async () => {
    process.kill(pid, 'SIGKILL');
    await delay(100);
    if (alive(pid)) throw Error('Studio process still running (' + pid + ')');
  });
  await close(() => rm(cache, { recursive: true, force: true, maxRetries: 4 }));
  return errors;
}

/** Full native readback on an isolated browser. Output must be fresh. */
export async function critique({ out }) {
  const dir = resolve(out);
  await mkdir(dir, { recursive: true });
  if ((await readdir(dir)).length) throw Error('Studio output must be empty: ' + dir);
  const cache = await mkdtemp(join(dir, '.vite-'));
  const session = { pids: new Set(), cache };
  const errors = [];
  let report, measurements, ready = false;
  try {
    const build = await revision();
    const browserCache = join(root,'artifacts/pw');
    if (existsSync(browserCache)) process.env.PLAYWRIGHT_BROWSERS_PATH ??= browserCache;
    const { chromium } = await import('playwright');
    const host = session.host = await chromium.launchServer({
      host: '127.0.0.1', headless: true, channel: 'chromium',
      args: ['--enable-gpu', '--ignore-gpu-blocklist', '--sfo-studio=' + randomUUID()],
    });
    session.pids.add(host.process().pid);
    const server = session.server = await createServer({
      root, configFile: false, cacheDir: cache, logLevel: 'error',
      server: { host: '127.0.0.1', port: 0, open: false, hmr: false, watch: null },
      optimizeDeps: { include: ['three'], entries: [entry] },
    });
    await server.listen();
    const browser = session.browser = await chromium.connect(host.wsEndpoint());
    const context = session.context = await browser.newContext({ viewport: { width: 2688, height: 1994 }, deviceScaleFactor: 1 });
    const page = session.page = await context.newPage();
    const cdp = await browser.newBrowserCDPSession();
    const record = async () => {
      const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
      for (const { id } of processInfo) if (Number.isInteger(id) && id > 1 && id !== process.pid) session.pids.add(id);
    };
    await record();
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', e => errors.push(e.message));
    page.on('response', response => {
      if (response.status() >= 400) errors.push(response.status() + ' ' + new URL(response.url()).pathname);
    });
    ready = true;
    await page.goto(new URL(entry, server.resolvedUrls.local[0]).href);
    await page.waitForFunction(() => !!window.studioReady, undefined, { timeout: 30000 });
    await record();
    for (const mode of modes) {
      const pixels = await page.evaluate(async kind => (await window.studioReady).render(kind), mode);
      if (errors.length) throw Error(errors.join('\n').slice(0, 2400));
      if (pixels) await writeFile(join(dir, (mode === 'change' ? 'wardrobe' : mode) + '.png'),
        Buffer.from(pixels, 'base64'), { flag: 'wx' });
    }
    ({ report, measurements } = await page.evaluate(async () => (await window.studioReady).result()));
    measurements.build = build;
    measurements.browser = browser.version();
    await record();
    if (errors.length) throw Error(errors.join('\n').slice(0, 2400));
    if ((await revision()).sha256 !== build.sha256) throw Error('Shader sources changed during the capture. Rerun on one revision.');
  } catch (e) {
    const problem = (errors[0] || e.message).slice(0, 2400);
    const missing = !ready || /webgl context|webgl is not supported/i.test(problem);
    report = results([{ check: 'Studio runtime', location: entry, severity: missing ? 'unavailable' : 'fail',
      value: problem, tolerance: 'All controlled views rendered on one revision without browser, asset or shader errors',
      suggestion: 'Check headless Chromium WebGL support, Vite module loading and the material compile log.' }], [],
      ['The capture stopped before all required views were verified.']);
  } finally {
    const issues = await closeStudio(session);
    if (issues.length) report = results([...report.findings, { check: 'Studio cleanup', location: entry, severity: 'fail',
      value: issues.join('\n'), tolerance: 'All studio resources released', suggestion: 'Inspect the private browser and cache shutdown.' }],
      report.coverage, report.limits);
  }
  if (measurements) await writeFile(join(dir, 'measurements.json'), JSON.stringify(measurements));
  await writeFile(join(dir, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [flag, out, ...extra] = process.argv.slice(2);
  if (flag !== '--out' || !out || extra.length) throw Error('Usage: node tools/visual/studio-critic.mjs --out DIR');
  const { summary, findings } = await critique({ out });
  console.log(summary);
  for (const f of findings) if (f.severity !== 'pass') console.log(f.severity, f.location, f.check, f.value);
  if (summary.fail || summary.unavailable) process.exitCode = 1;
}
