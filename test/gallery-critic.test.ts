import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, test } from 'vitest';
import { critiqueGallery } from '../tools/visual/gallery-critic.ts';

const folder = 'airport-day/row26-test/';
const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000a00000005a0'+'00'.repeat(24),'hex');
const film = Buffer.concat([Buffer.from('1a45dfa3','hex'),Buffer.from('webm'),Buffer.alloc(40)]);
const build = ['main-test.js','index-test.js'];

function publication() {
  const temp = mkdtempSync(join(tmpdir(),'sfo-gallery-'));
  const gallery = join(temp,'gallery');
  function save(file: string, data: string | Buffer) {
    const path = join(gallery,file);
    mkdirSync(dirname(path),{ recursive:true });
    writeFileSync(path,data);
  }
  const html = '<link href="stream.css"><a href="../critics/quick/index.html">Quick checks</a>' +
    '<script src="stream.js"></script><script src="manifest.js"></script>';
  save('index.html',html);
  save('stream.js','throw Error("Do not execute")');
  save('stream.css','main {}');
  save('../critics/quick/index.html','Report');
  const door = ['1A','26D','2A','2B','2C','26E','26F','3A','3B','4B','4C'].map((seat,i) =>
    ({ seat, serial:100 + Math.floor(i/2), member:i%2 }));
  const entered = door.slice(-8).map(p => p.seat);
  const anchor = { flight:'HA 491', gate:'A12', seed:7, seat:'26F', time:30632, blockers:['26D','26E'], door, entered };
  const views = ['seat','wide','oblique'].map((lens,i) => {
    const file = folder+lens+'.png', video = folder+lens+'.webm';
    save(file,png);
    save(video,film);
    return { name:['Seat level','Overhead','Diagonal'][i], film:video, frames:[{ file, ms:40*i }] };
  });
  const replay = { id:'replay', title:'Boarding', caption:'Entering the aisle', section:'Boarding', flight:'HA 491 · A12',
    views, evidence:folder+'flight.json', entered:[...entered], order:'Through the door · 26D 2nd · 26E 6th · 26F 7th',
    duration:28, fps:25, moments:[[0,'Start'],[12,'Turn']], date:new Date(3000).toISOString() };
  const receipt = { build, flight:anchor.flight, gate:anchor.gate, seed:7, target:'26F', enteredBeforeClip:entered,
    durationMs:28000, video:{ fps:25, durationSeconds:28 },
    views:Object.fromEntries(views.map(v => [v.film.slice(folder.length,-5),{ video:v.film.slice(folder.length),
      poster:v.frames[0].file.slice(folder.length), posterMs:v.frames[0].ms, frames:700, camera:{anchor:structuredClone(anchor)} }])) };
  const file = 'airport-day/cabin-test/seat-10000.png';
  save(file,png);
  const still = { id:'bin', title:'Stowing', caption:'Bag lift', section:'Boarding', date:new Date(1000).toISOString(),
    views:[{name:'Seat level',frames:[{file,ms:10000,stamp:new Date(1000).toISOString()}]}], focus:{ angle:1, ms:10000, label:'See lift' }, index:0 };
  const data = { revision:4000, aliases:{ aboard:'replay', stowing:'bin' }, stories:[replay,still] };
  function publish() {
    save('manifest.js','window.receiveGallery('+JSON.stringify(data)+');\n');
    save(folder+'flight.json',JSON.stringify(receipt));
  }
  return { temp, gallery, save, html, data, replay, receipt, still, publish };
}

function withGallery(run: (f: ReturnType<typeof publication>) => void) {
  const f = publication();
  try { f.publish(); run(f); } finally { rmSync(f.temp,{ recursive:true, force:true }); }
}

test('offline stream, links, flight records and counted door positions match the current build',() => {
  withGallery(({gallery}) => {
    const { findings,summary } = critiqueGallery(gallery,[...build].reverse());
    expect(summary.pass).toBeGreaterThan(0);
    expect(findings.filter(f => f.severity !== 'pass')).toEqual([]);
    expect(critiqueGallery(gallery,['main-test.js','index-stale.js']).summary.fail).toBeGreaterThan(0);
  });
});

test('only an unversioned inspection tolerates an older capture without recorded door positions',() => {
  withGallery(({gallery,replay,receipt,publish}) => {
    for (const v of Object.values(receipt.views)) Reflect.deleteProperty(v.camera.anchor,'door');
    Reflect.deleteProperty(replay,'order');
    publish();
    expect(critiqueGallery(gallery).summary).toMatchObject({ unavailable:1, fail:0 });
    expect(critiqueGallery(gallery,build).summary.fail).toBeGreaterThan(0);
  });
});

test('the aisle camera is required exactly when recorded and uses the same flight clock',() => withGallery(f => {
  const aisle = { ...structuredClone(f.receipt.views.seat), poster:'aisle.png', video:'aisle.webm' };
  f.receipt.views.aisle = aisle;
  f.save(folder+aisle.poster,png);
  f.save(folder+aisle.video,film);
  const check = () => { f.publish(); return critiqueGallery(f.gallery,build).summary.fail; };
  expect(check()).toBeGreaterThan(0);
  f.replay.views.push({name:'Aisle',film:folder+aisle.video,frames:[{file:folder+aisle.poster,ms:aisle.posterMs}]});
  expect(check()).toBe(0);
  aisle.camera.anchor.time += .04;
  expect(check()).toBeGreaterThan(0);
  Reflect.deleteProperty(f.receipt.views,'aisle');
  expect(check()).toBeGreaterThan(0);
}));

test('a newer airfield film keeps the boarding alias and has an independent film clock',() => withGallery(f => {
  const airfield = { ...f.replay, id:'approach', section:'Airfield', title:'Approach lights', date:new Date(3500).toISOString(),
    duration:4, fps:60, moments:[[0,'Start'],[0.1,'Sweep']], views:[{ name:'Pilot', film:'runway.webm',frames:[{ file:'approach.png',ms:0 }] }] };
  Reflect.deleteProperty(airfield,'evidence');
  f.save('runway.webm',film);
  f.save('approach.png',png);
  f.data.stories.unshift(airfield);
  f.publish();
  expect(critiqueGallery(f.gallery,build).summary.fail).toBe(0);
  airfield.moments.push([5,'Out of range']);
  f.publish();
  expect(critiqueGallery(f.gallery,build).summary.fail).toBeGreaterThan(0);
}));

test('17.4 seconds at 25 fps is exactly 435 pictures, with a final cue at 17.36', () => withGallery(f => {
  f.replay.duration = f.receipt.video.durationSeconds = 17.4;
  f.receipt.durationMs = 17400;
  for (const r of Object.values(f.receipt.views)) r.frames = 435;
  f.replay.moments.push([17.36,'Last visible frame']);
  f.publish();
  expect(critiqueGallery(f.gallery,build).summary.fail).toBe(0);
  f.replay.duration = f.receipt.video.durationSeconds = 17.401;
  f.receipt.durationMs = 17401;
  f.publish();
  expect(critiqueGallery(f.gallery,build).summary.fail).toBeGreaterThan(0);
}));

const faults: Record<string,(f: ReturnType<typeof publication>)=>void> = {
  'duplicate story': f => f.data.stories.push({...f.still}),
  'stale order': f => f.data.stories.reverse(),
  'capture from the future': f => f.data.revision = 500,
  'old stamp': f => f.still.date = new Date(500).toISOString(),
  'stale boarding link': f => f.data.aliases.aboard = 'bin',
  'wrong camera key': f => f.replay.views.reverse(),
  'wrong camera label': f => f.replay.views[1].name = 'Diagonal',
  'wrong still clock': f => f.still.views[0].frames[0].ms++,
  'wrong frame count': f => f.receipt.views.wide.frames--,
  'switched identity': f => f.receipt.views.oblique.camera.anchor.door[1].serial++,
  'wrong place': f => f.replay.order = f.replay.order.replace('6th','5th'),
  'wrong visible strip': f => f.replay.entered.reverse(),
  'invalid cue': f => f.replay.moments.push([28,'End']),
  'fractional cue': f => f.replay.moments.push([14.0001,'Turn']),
  'off-frame jump': f => f.still.focus.ms++,
  'missing angle': f => f.still.focus.angle = 4,
  'missing frame': f => f.still.index = 2,
  'broken film': f => f.save(f.replay.views[0].film,'not a movie'),
  'broken report': f => f.save('index.html',f.html.replace('quick/','old/')),
  'old build': f => { f.still.views[0].frames[0].file = 'airport-day/cabin-old/seat.png'; f.save('airport-day/cabin-old/seat.png',png); },
  'private comparison': f => { f.replay.evidence = 'evidence/old.json'; f.save('evidence/old.json',JSON.stringify(f.receipt)); },
  'broken still': f => f.still.views[0].frames[0].file = 'airport-day/cabin-test/missing.png',
};
test.each(Object.keys(faults))('reports %s',name => withGallery(f => {
  faults[name](f);
  f.publish();
  expect(critiqueGallery(f.gallery,build).summary.fail).toBeGreaterThan(0);
}));

test('rejects executable data, absolute paths, traversal, and redirects outside the gallery',() => withGallery(f => {
  f.save('manifest.js','window.receiveGallery((globalThis.executedGallery = true));');
  expect(critiqueGallery(f.gallery).summary.fail).toBeGreaterThan(0);
  expect(Reflect.has(globalThis,'executedGallery')).toBe(false);
  f.save('../private/file.png',png);
  const paths = ['../private/file.png',join(f.temp,'private','file.png'),'%2e%2e/private/file.png',
    '//server/share/file.png','https://example.org/file.png','..\\private\\file.png'];
  try {
    symlinkSync(join(f.temp,'private'),join(f.gallery,'redirect'),'junction');
    paths.push('redirect/file.png');
  } catch (error) {
    // Windows AppContainer prohibits creation of junctions, even under its own temporary directory.
    if (process.platform !== 'win32' || (error as NodeJS.ErrnoException).code !== 'EPERM') throw error;
  }
  f.still.section = 'Airfield';
  for (const file of paths) {
    f.still.views[0].frames[0].file = file;
    f.publish();
    expect(critiqueGallery(f.gallery).summary.fail,file).toBeGreaterThan(0);
  }
}));
