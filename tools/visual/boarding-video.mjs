// Feed exactly one native frame per 40 ms of simulated time to Playwright's
// VP8 encoder. No screen capture, background desktop or wall-clock pacing.
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const FPS = 25;

export function encoderPath(chromium) {
  // Chromium and FFmpeg are siblings in Playwright's browser cache. On
  // macOS Chromium's executable is several folders into the .app bundle.
  let dir = dirname(chromium.executablePath());
  while (dir !== dirname(dir) && !/[/\\]chromium-\d+$/.test(dir)) dir = dirname(dir);
  const cache = dirname(dir);
  const binary = { win32: 'ffmpeg-win64.exe', linux: 'ffmpeg-linux', darwin: 'ffmpeg-mac' }[process.platform];
  if (binary && dir !== cache && existsSync(cache)) {
    const versions = readdirSync(cache).filter(name => /^ffmpeg-\d+$/.test(name));
    for (const entry of versions.sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))) {
      const file = join(cache, entry, binary);
      if (existsSync(file)) return file;
    }
  }
  throw Error('Missing Playwright FFmpeg. Run npx playwright install chromium.');
}

export async function encode(encoder, file, run) {
  const child = spawn(encoder, [
    '-hide_banner', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS),
    '-c:v', 'mjpeg', '-i', 'pipe:0', '-an', '-c:v', 'libvpx', '-pix_fmt', 'yuv420p',
    '-g', String(FPS), '-crf', '6', '-b:v', '20M', '-threads', '6', '-deadline', 'realtime', '-speed', '4',
    '-n', file,
  ], { windowsHide: true, stdio: ['pipe', 'ignore', 'inherit'] });
  const closed = new Promise(resolve => child.once('close', resolve));
  let error;
  child.on('error', e => { error = e; });
  child.stdin.on('error', e => { error = e; });
  console.log('FFmpeg PID', child.pid);
  try {
    await run(async jpeg => {
      if (error) throw error;
      await new Promise((resolve, reject) => {
        child.stdin.write(jpeg, e => e ? reject(e) : resolve());
      });
    });
  } finally {
    child.stdin.end();
    const timeout = setTimeout(() => child.kill(), 15_000);
    try { await closed; } finally { clearTimeout(timeout); }
  }
  if (error) throw error;
  if (child.exitCode !== 0) throw Error('FFmpeg failed to encode ' + file);
}
