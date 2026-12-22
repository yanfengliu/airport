import * as T from 'three';
import { staffOutfits } from '../../../src/render/models/foundry-wardrobe.ts';
import { CabinRig } from '../../../src/render/models/cabin-rig.ts';
import { staffViews, inspectStaff, type Employee } from './uniforms.ts';
import { results } from '../critic-result.ts';
import { wallStudy } from './wall.ts';
import { renderPopulated, Stage } from '../../../src/render/stage.ts';
import { CHILD, TRAVELLERS } from '../../../src/render/dynamic/people-layer.ts';
import { CabinActors } from '../../../src/render/dynamic/cabin-actors.ts';
import { Crowd, decode, outfitTable, type ModelInfo } from '../../../src/render/models/library.ts';
import { CabinLight } from '../../../src/render/models/cabin-light.ts';
import { cabinSeats } from '../../../src/render/models/cabin-seats.ts';
import { withClaimMotions } from '../../../src/render/models/claim-motion.ts';
import { travellerFace } from '../../../src/render/models/traveller-face.ts';
import { withCabinMotion, rowSample } from '../../../src/render/models/cabin-motion.ts';
import { cabinPassenger } from '../../../src/render/models/cabin-pose.ts';
import { SeatGestures } from '../../../src/render/models/cabin-clasp.ts';
import { restPose } from '../../../src/render/models/cabin-rest.ts';
import { cabinOf } from '../../../src/shared/cabin.ts';
import { AIRCRAFT } from '../../../src/sim/fleet.ts';
import { construction, diagnostic, outfits } from './diagnostics.ts';
import { difference, measure, part, type Capture } from './pixels.ts';
import { inspect, seatViews, type Study, type Subject } from './inspect.ts';

const type = AIRCRAFT.A21N;
const deck = cabinOf(type).decks[0];
const seat = deck.seats.find(s => s.label === '26F')!;
const targets = [...TRAVELLERS.map(([id]) => id), CHILD];
const outfits26 = new Map([['passenger-ac425a', 14], ['family-traveller-9af47e', 19], ['luxury-first-class-guest', 26]]);
const day = 8.5, night = 23;
const studio = document.querySelector<HTMLCanvasElement>('#sheet')!;
const ink = studio.getContext('2d', { alpha: false })!;
const stage = new Stage({ canvas: document.querySelector<HTMLCanvasElement>('#view')!, preserveDrawingBuffer: true });
const { renderer, camera, scene } = stage;
const gl = renderer.getContext();
const rig = new T.Group();
scene.add(rig);
camera.near = .015;
camera.far = 30;
camera.aspect = 1;
camera.updateProjectionMatrix();
const light = new CabinLight();
const base = new T.MeshStandardMaterial({ vertexColors: true, side: T.DoubleSide, roughness: .78 });
light.apply(base);
const chair = cabinSeats({ ...deck, seats: [seat] }, base)[0];
const study: Study = { targets, subjects: [], seat: {}, shaders: [], shots: {}, seatErrors: construction(chair.geometry).bad };
const probes = new Map<T.InstancedMesh, [T.Material, T.Material]>();
const settings: Record<string, unknown> = {};
const bg = new T.Color(0x556675);
const black = new T.Color(0);
const loads = new Map<string, Capture>();
let side = 448;

function register(mesh: T.InstancedMesh, classes?: Uint8Array) {
  const material = mesh.material as T.Material;
  if (classes) mesh.geometry.setAttribute('studioLabel', new T.Uint8BufferAttribute(classes, 1));
  probes.set(mesh, [material, diagnostic(material, mesh === chair)]);
  const key = material.customProgramCacheKey();
  if (!study.shaders.includes(key)) study.shaders.push(key);
  rig.add(mesh);
  mesh.visible = false;
}
register(chair);

async function fetchAsset(url: string) {
  const response = await fetch(url);
  if (!response.ok) throw Error(url + ' returned ' + response.status);
  return response;
}

const files = new Map<string, { info: ModelInfo; url: string }>();
async function wardrobe() {
  for (const root of ['/models/', '/models/foundry/']) {
    const index = await (await fetchAsset(root + 'index.json')).json();
    for (const info of index.models as ModelInfo[]) files.set(info.id, { info, url: root + info.file });
  }
  return Promise.all(targets.map(async (id, i) => {
    const file = files.get(id);
    if (!file) throw Error('Missing cabin model ' + id);
    const raw = decode(file.info, await (await fetchAsset(file.url)).arrayBuffer());
    const child = id === CHILD, seed = i + 2;
    const walker = withClaimMotions(raw, child ? 'child' : 'adult');
    const wearer = travellerFace(walker);
    const colours = outfitTable(walker, false, seed);
    const standing = new Crowd(wearer, 1, colours);
    light.apply(standing.mesh.material as T.Material, 'person');
    const folded = withCabinMotion(cabinPassenger(wearer, child));
    const gesture = new SeatGestures(folded);
    const seated = new CabinActors(gesture.model, seed, 1);
    light.apply(seated.mesh.material as T.Material);
    const walk = construction(standing.mesh.geometry, wearer);
    const sit = construction(seated.mesh.geometry, gesture.model);
    register(standing.mesh, walk.classes);
    register(seated.mesh, sit.classes);
    const outfit = outfits26.get(id) ?? 1 + ((17 * i + 2) % 31);
    const subject: Subject = { id, outfit, ...outfits(walker, colours, outfit), badVertices: walk.bad + sit.bad,
      triangles: walk.triangles + sit.triangles, skinShape: walk.shape, fibres: walk.fibres,
      expectsHair: !!walker.info.parts?.some(p => p === 'hair' || p === 'Silver hair'),
      views: {}, changed: 0, relit: 0, night: 0 };
    const row = rowSample(folded, 1, 0);
    const settled = gesture.sample(row.frame, row.size, undefined, row, restPose(seed, 0, seat));
    seated.begin();
    seated.draw(settled, seat.x, seat.y, 0, 0, outfit, row.size);
    seated.end();
    // CabinActors.end enables nonempty batches, including this offstage one.
    seated.mesh.visible = false;
    const eye = child ? 1.07 : id.startsWith('spectator') ? 1.435 : 1.604;
    return { subject, standing, seated, eye, child };
  }));
}

function sheet(title: string, subtitle: string, columns: number, rows: number) {
  studio.width = side * columns;
  studio.height = 78 + (side + 31) * rows;
  ink.fillStyle = '#142029';
  ink.fillRect(0, 0, studio.width, studio.height);
  ink.fillStyle = '#f1f5f4';
  ink.font = '600 25px system-ui';
  ink.fillText(title, 16, 32);
  ink.font = '16px system-ui';
  ink.fillStyle = '#aec7d4';
  ink.fillText(subtitle, 16, 59);
}

function paint(i: number, label: string, columns: number, pair?: 'body' | 'change') {
  const x = i % columns * side, y = 78 + Math.floor(i / columns) * (side + 31);
  if (pair) {
    const shift = pair === 'body' ? 0 : side / 2;
    ink.drawImage(renderer.domElement, side / 4, 0, side / 2, side, x + shift, y, side / 2, side);
  } else ink.drawImage(renderer.domElement, x, y);
  ink.fillStyle = '#d4e2e7';
  ink.font = '16px monospace';
  ink.fillText(label, x + 10, y + side + 21);
}

function illuminate(name: string, hour: number, heading = 0) {
  rig.rotation.y = heading;
  rig.updateMatrixWorld();
  const focus = new T.Vector3(seat.x, 1, -seat.y).applyMatrix4(rig.matrixWorld);
  // The actor instance matrices are cabin-local, like the in-flight view.
  // Rotate the cabin and its frame together, keeping the real window and
  // aisle strips registered when lighting the same face from the side.
  const pose = rig.matrixWorld.clone().setPosition(0, -deck.floor, 0);
  light.place({ x: 0, y: 0, heading, alt: -deck.floor, type }, 0, pose);
  stage.update(hour * 3600, focus, 4, true);
  stage.sky.visible = false;
  renderer.setSize(side, side, false);
  settings[name] = { hour, heading, exposure: renderer.toneMappingExposure, sun: stage.sun.position.toArray(),
    sunPower: stage.sun.intensity, skyPower: stage.hemisphere.intensity };
  // Only the chair casts shadows. Keep the production shadow map fixed
  // while moving the camera between tiles of a given lighting setup.
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  chair.visible = true;
  frame(20, 12, .7, 2.1, true);
  scene.background = bg;
  stage.render(true);
  chair.visible = false;
}

function frame(yaw: number, pitch: number, height: number, distance: number, row: boolean, offset = 0) {
  const target = new T.Vector3(seat.x + offset, height, -(row ? seat.y : seat.aisle));
  const a = T.MathUtils.degToRad(yaw), t = T.MathUtils.degToRad(pitch);
  camera.position.set(Math.cos(a) * Math.cos(t), Math.sin(t), Math.sin(a) * Math.cos(t))
    .multiplyScalar(distance).add(target).applyMatrix4(rig.matrixWorld);
  camera.lookAt(target.applyMatrix4(rig.matrixWorld));
}

function read(): Capture {
  const pixels = (diagnostics: boolean) => {
    for (const [mesh, materials] of probes) if (mesh.visible) mesh.material = materials[diagnostics ? 1 : 0];
    scene.background = diagnostics ? black : bg;
    if (diagnostics) renderPopulated(renderer, scene, camera);
    else stage.render(true);
    const data = new Uint8Array(4 * side * side);
    gl.readPixels(0, 0, side, side, gl.RGBA, gl.UNSIGNED_BYTE, data);
    if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) throw Error('Studio WebGL readback failed');
    return data;
  };
  const label = pixels(true);
  const rgba = pixels(false);
  return { label, rgba, width: side };
}

const titles: Record<string, string> = {
  front: '01   /   Portraits     ·     Morning, forward key',
  profile: '02   /   Profiles     ·     Morning, 58° to port',
  body: '03   /   Wardrobe     ·     Assigned and alternate outfits in pairs',
  rest: '04   /   Settled passengers     ·     26F, night strips',
};

function models(cast: Awaited<ReturnType<typeof wardrobe>>, mode: string) {
  side = 448;
  const seated = mode === 'rest', body = mode === 'body' || mode === 'change';
  const hour = mode === 'night' || seated ? night : day;
  illuminate(mode, hour, mode === 'side' ? Math.PI / 2 : 0);
  if (titles[mode]) sheet(titles[mode],
    'SFO    /    A321neo    ·    ' + (hour === day ? '08:30' : '23:00') + ' local    ·    clear    ·    ACES / sRGB    ·    448 px native crops    ·    23 travellers + seat control', 6, 4);
  for (const [i, { subject: s, standing, seated: settled, eye, child }] of cast.entries()) {
    const actor = seated ? settled : standing;
    const outfit = mode === 'change' ? s.alternate : s.outfit;
    if (!seated) {
      standing.begin();
      standing.add(seat.x, seat.aisle, 0, 0, standing.pose('stand')[0], outfit);
      standing.end();
    }
    actor.clock.value = mode === 'profile' ? .42 : 0;
    actor.mesh.visible = true;
    chair.visible = seated;
    if (rig.children.some(m => m.visible && m !== actor.mesh && m !== chair)) throw Error('Multiple actors for ' + s.id);
    if (seated) frame(28, 11, .86, 1.66, true, .08);
    else if (body) frame(21, 2, child ? .61 : .89, child ? 1.89 : 2.72, false);
    else frame(mode === 'profile' ? -58 : 0, -9, eye - .072, child ? .465 : .54, false, .03);
    const image = read();
    if (!i) {
      const frame = rig.matrixWorld.clone().invert();
      const azimuth = (v: T.Vector3) => {
        v.transformDirection(frame);
        return T.MathUtils.radToDeg(Math.atan2(v.z, v.x));
      };
      study.shots[mode] = { view: azimuth(camera.getWorldDirection(new T.Vector3()).negate()),
        key: azimuth(stage.sun.position.clone().sub(stage.sun.target.position)), exposure: renderer.toneMappingExposure };
    }
    s.views[mode] = measure(image);
    if (mode === 'front' || mode === 'body') loads.set(s.id, image);
    if (mode === 'side') s.relit = difference(image, loads.get(s.id)!, part.face);
    if (mode === 'night') s.night = difference(image, loads.get(s.id)!, part.face);
    if (mode === 'change') s.changed = difference(image, loads.get(s.id)!, part.clothes);
    if (titles[mode] || body) {
      const label = String(i+1).padStart(2, '0') + '   ' + s.id + '   /   ' + s.outfit + (body ? ' + ' + s.alternate : '');
      paint(i, mode === 'change' ? '' : label, 6, mode === 'body' || mode === 'change' ? mode : undefined);
    }
    actor.mesh.visible = false;
  }
  if (titles[mode]) {
    chair.visible = true;
    frame(mode === 'profile' ? 153 : 25, 10, .70, 2, true);
    scene.background = bg;
    stage.render(true);
    paint(23, '24   A21N   /   26F', 6);
    chair.visible = false;
  }
  if (mode === 'night' || mode === 'change') loads.clear();
}

function service(walker: ReturnType<typeof withClaimMotions>, i:number) {
  const id=walker.info.id;
  const wearer=travellerFace(walker);
  const table=outfitTable(walker,true,2+i);
  const actor=new Crowd(wearer,1,table,true);
  const { classes,shape,bad,triangles,fibres }=construction(actor.mesh.geometry,wearer);
  const { paletteRows }=outfits(walker,table,0);
  const hands=new CabinRig(wearer);
  const palms=hands.palms.map((p,k)=>p.distanceTo(hands.bind[k?13:9]));
  const subject:Employee = { id,shape,triangles,fibres,paletteRows,badVertices:bad,views:{},relit:0,crown:0,palms };
  register(actor.mesh,classes);
  const choice=(5*i+23)%32;
  actor.begin();
  actor.add(seat.x,seat.aisle,0,0,actor.pose('stand')[0],choice);
  actor.end();
  actor.mesh.visible=false;
  actor.clock.value=.42;
  const rest=new CabinRig(walker).bind;
  const eye=rest[5].y+.084*rest[4].y/1.42;
  return { actor,subject,choice,eye };
}

function uniformViews(team:ReturnType<typeof service>[], mode:string) {
  side=496;
  const close=mode==='uniforms'||mode==='late';
  const angle=close?4:mode==='post'?27:-146;
  const hour=mode==='late'?18.1:10;
  illuminate(mode,hour,mode==='late'?Math.PI/2:0);
  const label=mode==='uniforms'?'Portraits':mode==='post'?'On duty':mode==='reverse'?'From behind':'Late light';
  sheet('Terminal    /    '+label,'SFO    /    '+angle+'°    ·    '+(mode==='late'?'18:06':'10:00')+
    ' local    ·    direct and sky light    ·    ACES / sRGB    ·    496 px crops',5,Math.ceil(team.length/5));
  for (const [i,{subject:s,actor,choice,eye}] of team.entries()) {
    actor.mesh.visible=true;
    frame(angle,close?-4:4,close?eye-.094:.89,close?.78:2.68,false,close?.04:0);
    const capture=read();
    s.views[mode]=measure(capture);
    if (mode==='uniforms') {
      loads.set(s.id,capture);
      let j=capture.label.length-4;
      while (j>=0 && capture.label[j]<8) j-=4;
      s.crown=side-1-Math.floor(j/(side*4));
    }
    if (mode==='late') {
      s.relit=difference(capture,loads.get(s.id)!,part.face);
      loads.delete(s.id);
    }
    paint(i,s.id+'   /   '+choice,5);
    actor.mesh.visible=false;
  }
}

async function staff() {
  return Promise.all(Object.keys(staffOutfits).map(async (id,i)=>{
    const file=files.get(id);
    if (!file) throw Error('Missing uniform model '+id);
    const raw=decode(file.info,await (await fetchAsset(file.url)).arrayBuffer());
    return service(withClaimMotions(raw),i);
  }));
}

function seatStudy() {
  side = 1024;
  sheet('05   /   Economy seat     ·     26F',
    'SFO    /    A321neo    ·    native 1024 px crops    ·    clear morning and night    ·    production cover and cabin lighting', 2, 2);
  const views = [
    [25, 16, .68, 2.05, .01], [160, 2, .68, 2.04, -.03],
    [-5, 3, .90, .31, -.16], [-40, 11, 1.06, .84, -.17],
  ];
  for (const [i, view] of seatViews.entries()) {
    illuminate('seat-' + view, view === 'night' ? night : day);
    const [yaw, pitch, height, distance, x] = views[i];
    chair.visible = true;
    frame(yaw, pitch, height, distance, true, x);
    study.seat[view] = measure(read());
    paint(i, ['Front and pan', 'Tray, latch and pocket', 'Jacquard and stitching', 'Head pad under the night strips'][i], 2);
  }
}

async function init() {
  const cast = await wardrobe();
  const team = await staff();
  study.subjects = cast.map(c => c.subject);
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  return {
    render(mode: string) {
      if (staffViews.some(name=>mode===name)) {
        uniformViews(team,mode);
        return studio.toDataURL('image/png').split(',')[1];
      }
      if (mode === 'seat') seatStudy();
      else models(cast, mode);
      return (titles[mode] && mode !== 'body' || mode === 'change' || mode === 'seat')
        ? studio.toDataURL('image/png').split(',')[1] : '';
    },
    result() {
      const actor = inspect(study), uniforms = team.map(t=>t.subject);
      const employees = inspectStaff(uniforms);
      const { report: light, measurements: wall } = wallStudy(renderer);
      const report = results([...actor.findings, ...employees.findings, ...light.findings],
        [...actor.coverage, ...employees.coverage, ...light.coverage], [...actor.limits, ...employees.limits, ...light.limits]);
      const gpu = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown';
      return { report, measurements: { three: T.REVISION, gpu, settings, study, uniforms, wall } };
    },
  };
}

Object.assign(window, {
  studioReady: init(),
  disposeStudio() {
    for (const [mesh, materials] of probes) {
      mesh.geometry.dispose();
      for (const material of materials) material.dispose();
      mesh.dispose();
    }
    base.dispose();
    stage.dispose();
    renderer.forceContextLoss();
  },
});
