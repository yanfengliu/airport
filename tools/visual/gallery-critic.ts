// Audit the offline publication as data. Never load the stream or its callbacks.
import { closeSync, openSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual as same } from 'node:util';
import { results, type Finding } from './critic-result.ts';

interface Frame { file: string; ms?: number; stamp?: string }
interface Story {
  id: string; section: string; date: string; title: string; caption: string; index?: number;
  views: { name?: string; frames: Frame[]; film?: string }[];
  focus?: { label: string; angle: number; ms: number };
  duration?: number; fps?: number; moments?: [number, string][];
}
interface Replay extends Story {
  evidence: string; duration: number; fps: number; flight: string; entered: string[]; order?: string;
  moments: [number, string][];
}
interface Anchor {
  flight: string; gate: string; seed: number; seat: string; time?: number; blockers: string[]; entered: string[];
  door?: { seat: string; serial: number; member: number }[];
}
interface Receipt {
  build: string[]; flight: string; gate: string; seed: number; target: string; enteredBeforeClip: string[];
  durationMs: number; video: { fps: number; durationSeconds: number };
  views: Record<string, { poster: string; posterMs: number; video: string; frames: number; camera: { anchor: Anchor } }>;
}

const nonempty = (s: unknown) => typeof s === 'string' && s.trim().length > 0;
const unique = (items: unknown[]) => new Set(items).size === items.length;
const inside = (i: number, n: number) => Number.isInteger(i) && i >= 0 && i < n;
const ordered = (times: number[]) => times.every((t,i) => Number.isFinite(t) && t >= 0 && (!i || t > times[i-1]));
const names = ['Seat level', 'Overhead', 'Diagonal', 'Aisle'];
const iso = (stamp: string) => Number.isFinite(Date.parse(stamp)) && new Date(stamp).toISOString() === stamp;
// Decimal seconds such as 17.4 can land a single rounding step short
// of frame 435. Round only after checking the distance to a tick.
function wholeFrames(seconds: number, fps: number) {
  const count = seconds*fps, nearest = Math.round(count);
  return Number.isSafeInteger(nearest) && Math.abs(count-nearest) < 1e-8 ? nearest : NaN;
}

function timeline({ duration = 0, fps = 0, moments = [] }: Story) {
  return duration > 0 && Number.isInteger(fps) && fps > 0 && wholeFrames(duration,fps) > 0 && moments[0]?.[0] === 0 &&
    ordered(moments.map(m => m[0])) && moments.every(([t,label]) =>
      t < duration && wholeFrames(t,fps) >= 0 && nonempty(label));
}

// Only literal, local, ordinary files. Reject Windows drives, encoded traversal and junctions.
function local(root: string, file: string) {
  if (!file.split('/').every(s => /^[\w-][\w.-]*$/.test(s) && !s.endsWith('.')) ||
      /(^|\/)(evidence|archive|baseline)(\/|$)/i.test(file)) throw Error('Invalid public path ' + file);
  const path = join(root,file);
  if (realpathSync(path) !== path) throw Error('Redirected file ' + file);
  const stat = statSync(path);
  if (!stat.isFile() || !stat.size) throw Error('Missing or empty file ' + file);
  return path;
}

function media(root: string, file: string, film: boolean) {
  const path = local(root,file);
  const fd = openSync(path,'r'), head = Buffer.alloc(40);
  try {
    if (readSync(fd,head) === head.length && (film
      ? file.endsWith('.webm') && head.readUInt32BE() === 0x1a45dfa3 && head.includes('webm')
      : file.endsWith('.png') && head.toString('hex',0,8) === '89504e470d0a1a0a' &&
        head.toString('ascii',12,16) === 'IHDR' && head.readUInt32BE(16) === 2560 && head.readUInt32BE(20) === 1440)) return;
    throw Error('Invalid media header ' + file);
  } finally { closeSync(fd); }
}

function doorOrder(anchor: Anchor) {
  const { door, blockers, seat } = anchor;
  if (door === undefined) return;
  const seats = door.map(p => p.seat), row = [...blockers,seat];
  if (!unique(seats) || !unique(row) || !blockers.length || !unique(door.map(p => p.serial + '/' + p.member)) ||
      !door.every(p => /^\d+[A-Z]$/.test(p.seat) && Number.isSafeInteger(p.serial) && Number.isSafeInteger(p.member) && p.member >= 0) ||
      !same(seats.slice(-8),anchor.entered) || !anchor.entered.includes(seat) || !row.every(s => seats.includes(s)) ||
      !blockers.every(s => seats.indexOf(s) < seats.indexOf(seat))) return null;
  const rules = new Intl.PluralRules('en-US',{type:'ordinal'});
  const suffix: Record<string,string> = { one:'st', two:'nd', few:'rd', other:'th' };
  return 'Through the door · ' + seats.flatMap((s,i) =>
    row.includes(s) ? [s + ' ' + (i+1) + suffix[rules.select(i+1)]] : []).join(' · ');
}

export function critiqueGallery(directory: string, build?: readonly string[]) {
  const findings: Finding[] = [], coverage: string[] = [];
  const limits = ['Checks public file headers and replay records. Playback and physical contact need separate checks.'];
  let location = 'index.html';
  function check(name: string, ok: boolean | 'unavailable', value: Finding['value'], tolerance: string, suggestion: string) {
    const severity = ok === 'unavailable' ? ok : ok ? 'pass' : 'fail';
    findings.push({ check: name, location, severity, value, tolerance, suggestion: ok === true ? '' : suggestion });
  }
  try {
    const root = realpathSync(directory);
    const read = (file: string) => readFileSync(local(root,file),'utf8');
    const html = read('index.html');
    local(root,'stream.js');
    local(root,'stream.css');
    const scripts = Array.from(html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/gi),m => m[1]);
    check('Offline stream', same(scripts,['stream.js','manifest.js']) && html.includes('href="stream.css"'),
      scripts.join(', ') || 'Missing scripts','Stream loads before manifest','Restore the local stream scripts and stylesheet.');
    const link = html.match(/<a\b[^>]*\bhref="\.\.\/critics\/((?:quick\/)?index\.html)"[^>]*>[^<\s]/i)?.[1];
    const report = join(root,'..','critics');
    if (link) local(report,link);
    check('Critic link', !!link, link ?? 'Missing','Reachable local report','Link the published critic report.');

    location = 'manifest.js';
    const wrapper = /^window\.receiveGallery\(([\s\S]+)\);$/.exec(read(location).trim());
    if (!wrapper) throw Error('Expected a single gallery data callback.');
    const { revision, aliases, stories }: { revision: number; aliases: Record<string,string>; stories: Story[] } = JSON.parse(wrapper[1]);
    const ids = stories.map(s => s.id);
    const replay = stories.find(s => s.id === 'replay') as Replay;
    const keys = stories.map(s => s.title.trim().toLowerCase());
    const covers = stories.map(s => s.views[0].frames[s.index ?? 0]?.file);
    check('Distinct current stories', !!ids.length && unique(ids) && unique(keys) && unique(covers) &&
      ids.every(id => /^[a-z][a-z\d-]*$/.test(id)) && ![...keys,...ids].some(k => /\b(archive|baseline|before and after)\b/i.test(k)),
      ids.join(', ') || 'Empty','One current card per subject','Replace the previous card and keep comparisons private.');
    check('Newest first', Number.isSafeInteger(revision) && revision <= Date.now() && stories.every(({date},i) =>
      iso(date) && Date.parse(date) <= revision && (!i || date <= stories[i-1].date)), stories[0]?.date ?? 'Empty',
      'Capture times descend and precede publication','Sort by capture time before publishing a new revision.');
    check('Stream aliases', aliases.aboard === 'replay' && stories.find(s => s.section === 'Boarding')?.id === 'replay' &&
      Object.entries(aliases).every(([key,id]) => !ids.includes(key) && ids.includes(id)) &&
      (!ids.includes('bin') || aliases.stowing === 'bin') && (!aliases['row-side'] || aliases['row-side'] === 'replay'),
      aliases.aboard ?? 'Missing','Boarding opens the latest replay and every alias resolves','Repair the deep links.');

    location = '#replay';
    const rec: Receipt = JSON.parse(read(replay.evidence));
    const mains = rec.build.filter(s => /^main-[\w-]+\.js$/.test(s));
    const hash = mains[0]?.slice(5,-3);
    const folder = 'airport-day/row26-' + hash + '/';
    check('Replay build', mains.length === 1 && unique(rec.build) && (!build || same([...rec.build].sort(),[...build].sort())) &&
      replay.evidence === folder+'flight.json', hash ?? 'Missing','Replay path and script set match the capture',
      'Publish the current build and its own flight record together.');
    const { duration, fps, moments } = replay;
    const tick = (ms: number) => Number.isSafeInteger(ms) && ms >= 0 && ms < duration*1000 && ms*fps % 1000 === 0;
    check('Replay timeline', timeline(replay) && rec.video.fps === fps &&
      rec.durationMs === duration*1000 && rec.video.durationSeconds === duration,
      moments.length,'Chronological cues on movie frames','Rebuild the cues from the recording clock.');
    const anchor = rec.views.seat.camera.anchor;
    const lenses = ['seat', 'wide', 'oblique'];
    if (Object.hasOwn(rec.views,'aisle')) lenses.push('aisle');
    check('Camera records', Object.keys(rec.views).length === lenses.length &&
      replay.views.length === lenses.length && replay.flight === rec.flight+' · '+rec.gate &&
      lenses.every((lens,i) => {
        const v = replay.views[i], r = rec.views[lens], a = r.camera.anchor;
        return v.name === names[i] && v.film === folder+r.video && r.video === lens+'.webm' && r.poster === lens+'.png' &&
          v.frames.length === 1 && v.frames[0].file === folder+r.poster && v.frames[0].ms === r.posterMs &&
          tick(r.posterMs) && r.frames === wholeFrames(duration,fps) && a.flight === rec.flight && a.gate === rec.gate &&
          a.seed === rec.seed && a.seat === rec.target && a.time === anchor.time && same(a.blockers,anchor.blockers) &&
          same(a.door,anchor.door) && same(a.entered,rec.enteredBeforeClip);
      }), replay.views.length,'Every recorded angle has a matching film, poster, start time and passenger list',
      'Publish all recorded angles from a single flight.');
    const order = doorOrder(anchor);
    const strip = replay.entered.length === 8 && unique(replay.entered) && same(replay.entered,rec.enteredBeforeClip);
    const missing = !build && order === undefined && replay.order === undefined && strip;
    check('Door order', missing ? 'unavailable' : strip && !!order && replay.order === order,
      replay.order ?? 'Missing full door order','Visible positions and last eight entrants match the passenger list',
      'Capture actual door identities in all views and derive positions from that list.');
    const checked = new Set<string>(), films = new Set<string>();
    for (const story of stories) {
      location = '#' + story.id;
      const frames = story.views.flatMap(v => v.frames), stamps = frames.map(f => f.stamp).filter(s => s !== undefined);
      const focus = story.focus;
      const valid = nonempty(story.title) && nonempty(story.caption) && nonempty(story.section) &&
        (!stamps.length || (stamps.length === frames.length && stamps.every(iso) && stamps.sort().at(-1) === story.date)) &&
        (!focus || (inside(focus.angle,replay.views.length) && tick(focus.ms) && nonempty(focus.label))) &&
        unique(story.views.map(v => v.name)) &&
        story.views.every(v => {
          const times = v.frames.map(f => f.ms);
          if (!inside(story.index ?? 0,v.frames.length) || (story.views.length > 1 && !nonempty(v.name))) return false;
          if (story === replay) return true;
          if (v.film || story.duration !== undefined) return story.section !== 'Boarding' && !!v.film &&
            !('evidence' in story) && timeline(story) && v.frames.length === 1;
          if (!same(times,story.views[0].frames.map(f => f.ms))) return false;
          if (times.length > 1 && !ordered(times.map(t => t ?? NaN))) return false;
          if (story.section !== 'Boarding') return true;
          const lens = lenses[names.indexOf(v.name ?? '')];
          return !!lens && v.frames.every(f => f.ms !== undefined && inside(f.ms,rec.durationMs+1) &&
            f.file === 'airport-day/cabin-'+hash+'/'+lens+'-'+String(f.ms).padStart(5,'0')+'.png');
        });
      if (!valid) check('Card navigation',false,story.id,'Valid cover, angle, clock and synchronized stills',
        'Match the capture timestamps, frame indexes and build to the film.');
      for (const view of story.views) {
        if (view.film !== undefined) {
          if (films.has(view.film)) throw Error('Duplicate film ' + view.film);
          media(root,view.film,true);
          films.add(view.film);
        }
        for (const { file } of view.frames) if (!checked.has(file)) { media(root,file,false); checked.add(file); }
      }
    }
    location = 'manifest.js';
    check('Local media',true,checked.size,'Full resolution PNGs and local WebM headers','');
    coverage.push(stories.length+' stories, '+checked.size+' distinct stills, '+films.size+' films');
  } catch (e) {
    check('Published data',false,e instanceof Error ? e.message : String(e),'Readable local data and media',
      'Repair the missing or malformed publication and rerun the checks.');
  }
  return results(findings,coverage,limits);
}
