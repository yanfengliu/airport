// Check the submitted geometry against the fitted desks, case movement
// against the visible belt, and the displays against service transitions.
import { pathToFileURL } from 'node:url';
import * as T from 'three';
import { loadLayoutFromDisk } from '../../test/helpers/layout.ts';
import { loadModelsFromDisk } from '../../test/helpers/models.ts';
import { CONFIG } from '../../src/sim/config.ts';
import { Rng } from '../../src/sim/rng.ts';
import { BaggageLogistics } from '../../src/sim/terminal/baggage-logistics.ts';
import { Sim } from '../../src/sim/sim.ts';
import { postAt } from '../../src/sim/terminal/staff-doors.ts';
import { ROPE_FOOT } from '../../src/sim/terminal/queue.ts';
import type { Terminals } from '../../src/sim/terminal/terminals.ts';
import { placement, type Models } from '../../src/render/models/library.ts';
import { CHECKED_STYLES, checkedGeometry } from '../../src/render/models/luggage.ts';
import { BaggageLogisticsLayer } from '../../src/render/dynamic/baggage-logistics-layer.ts';
import { CheckinBelt, onDesk } from '../../src/render/dynamic/checkin-case.ts';
import { distinctCorners, SupportSurface } from '../../src/render/dynamic/support-surface.ts';
import { counterBays, deskDisplays, deskSignal, type CounterBay } from '../../src/render/static/checkin-signs.ts';
import { checkinGeometry, feedPitch, returnPitch } from '../../src/render/static/checkin-desk.ts';
import { checkinQueues } from '../../src/render/static/checkin-queue.ts';
import { MODEL_OF, STANCHIONS } from '../../src/render/static/interiors.ts';
import { results, type Finding } from './critic-result.ts';

function judge(check:string, location:string, value:Finding['value'], ok:boolean, tolerance:string, suggestion:string):Finding {
  return {check,location,value,tolerance,suggestion:ok?'':suggestion,severity:ok?'pass':'fail'};
}

const millimetres = (n:number) => Number.isFinite(n) ? +(n*1000).toFixed(3) : 'No contact';

/** These transitions include an assigned but still approaching traveller,
 * a relief handover, and the closure after the last occupied counter. */
export function signalCheck(signal=deskSignal) {
  const sequence = [
    { open:false, attended:true, serving:-1, arrived:false, arrivedAt:Infinity },
    { open:true, attended:false, serving:-1, arrived:false, arrivedAt:Infinity },
    { open:true, attended:true, serving:-1, arrived:false, arrivedAt:Infinity },
    { open:true, attended:true, serving:17, arrived:false, arrivedAt:Infinity },
    { open:true, attended:true, serving:17, arrived:true, arrivedAt:10.1 },
    { open:true, attended:true, serving:17, arrived:true, arrivedAt:10 },
    { open:false, attended:true, serving:17, arrived:true, arrivedAt:8 },
    { open:false, attended:false, serving:-1, arrived:true, arrivedAt:8 },
  ];
  const states=sequence.map(s=>signal(s,10));
  const expected=['Closed','Standby','Open','Next','Next','In use','In use','Closed'];
  return judge('Desk signals','Call, arrival, handover and closure',states.join(' → '),
    expected.every((v,i)=>states[i]===v),'Only attended, unoccupied desks may call the next person',
    'Check the service start, presence of a member of staff and the final party before closure.');
}

function deskSpace(bay:CounterBay) {
  const f=bay.fixture;
  return placement(new T.Matrix4(),f.x,f.y,bay.h,f.heading-Math.PI/2);
}

function calibration(t:Terminals,bay:CounterBay) {
  const p=t.plan.places[bay.place], yaw=(111-p.heading*180/Math.PI)*Math.PI/180;
  const horizontal=11*Math.sin(66*Math.PI/180);
  const target=new T.Vector3(p.x,t.plan.heightAt(p.floor,p.x,p.y)+1,-p.y);
  const camera=new T.PerspectiveCamera(42,16/9,.44,60000);
  camera.position.set(-Math.sin(yaw)*horizontal,11*Math.cos(66*Math.PI/180),Math.cos(yaw)*horizontal).add(target);
  camera.lookAt(target);
  camera.updateMatrixWorld();
  return camera;
}

export function fittedDisplays(t: Terminals,bays:CounterBay[],model:T.BufferGeometry,arrivals:boolean) {
  const where=arrivals?'Arrivals · transfer desks':'Departures · ticketing hall';
  const wanted=[...t.queues].filter(([id])=>t.plan.places[id].kind==='checkin' &&
    arrivals===t.plan.recheck.some(p=>p.id===id)).reduce((n,[,q])=>n+q.servers.length,0);
  const unique=new Set(bays.map(d=>d.place+'/'+d.number)).size;
  const mapping=judge('Server coverage',where,unique,unique===wanted&&bays.length===wanted&&wanted>0,
    'A numbered module for each of '+wanted+' fitted servers','Find a missing, duplicate or displaced fixture.');
  if (!bays.length) return [mapping];
  const {geometry, starts} = deskDisplays(bays);
  const pos=geometry.getAttribute('position');
  let facing=0, farthest=0, nearest=Infinity, width=Infinity, height=Infinity, offscreen=0;
  const panel=new T.Mesh(model,new T.MeshBasicMaterial({side:T.DoubleSide}));
  const ray=new T.Raycaster();
  // For a check-in post the assigned place is fixed inside the module.
  // The floor's path predicates are only needed at a holdroom.
  const floor={ open:()=>true, stand:()=>true, clear:()=>true, through:()=>false };
  const deck=new SupportSurface(model);
  let clearance=0, offset=0;
  for (const [i,bay] of bays.entries()) {
    const server=t.queues.get(bay.place)!.servers[bay.server];
    const pose=deskSpace(bay);
    const person=new T.Vector3(-.5,0,1.705).applyMatrix4(pose);
    facing=Math.max(facing,person.distanceTo(new T.Vector3(server.x,t.plan.heightAt(bay.fixture.floor,server.x,server.y),-server.y)));
    const inverse=pose.invert();
    const [ax,ay]=postAt(t.plan.places[bay.place],server,floor);
    const at=new T.Vector3(ax,t.plan.heightAt(bay.fixture.floor,ax,ay),-ay).applyMatrix4(inverse);
    offset=Math.max(offset,at.distanceTo(new T.Vector3(-.5,0,-.3)));
    for (const x of [-.19,0,.19]) for (const z of [-.14,0,.14])
      clearance=Math.max(clearance,Math.abs(deck.at(at.x+x,at.z+z)-at.y));
    for (let screen=0;screen<(arrivals?2:3);screen++) {
      const points=[0,1,2,3].map(k=>new T.Vector3().fromBufferAttribute(pos,starts[i]+screen*4+k));
      const centre=points[0].clone().lerp(points[2],.5).applyMatrix4(inverse);
      ray.set(centre,new T.Vector3(0,0,screen===1?1:-1));
      const d=ray.intersectObject(panel)[0]?.distance ?? Infinity;
      nearest=Math.min(nearest,d);
      farthest=Math.max(farthest,d);
      if (!arrivals || screen) continue;
      const camera=calibration(t,bay);
      for (const p of points) {
        p.project(camera);
        if (Math.max(Math.abs(p.x),Math.abs(p.y),Math.abs(p.z))>=1) offscreen++;
      }
      width=Math.min(width,1280*Math.abs(points[0].x-points[1].x));
      height=Math.min(height,720*Math.abs(points[0].y-points[3].y));
    }
  }
  panel.material.dispose();
  geometry.dispose();
  const checks=[mapping, judge('Passenger stop',where,millimetres(facing),facing<.002,
    'At most 2 mm from the service point including floor height','Compare the passenger and desk coordinate frames.'),
    judge('Agent footwell',where,millimetres(offset)+' / '+millimetres(clearance),offset<.002 && clearance<.004,
      'Centre at the assigned post within 2 mm, floor under the stance within 4 mm including the mat',
      'Check which side of the desk the agent stands on, mat thickness and case conveyor clearance.'),
    judge('Display mounting',where,millimetres(farthest),nearest>.0001&&farthest<.005,
      'Each display lies 0.1–5 mm in front of its support','Check the monitor tilt or the customer bezel.')];
  if (arrivals) checks.push(judge('Size of the lane signs','Operations · A and G at 2560 × 1440',
    [Math.floor(width),Math.floor(height)],width>=64&&height>=32&&!offscreen,
    'All panel corners in frame, each face at least 64 × 32 pixels','Check the seat of the panel and the Operations framing.'));
  return checks;
}

// Every additional solid has connected faces and its own set of indices.
// Grow out from the floor and catalogue triangles through the solid bounds.
function fittedHardware(mesh:T.BufferGeometry) {
  const p=mesh.getAttribute('position'), idx=mesh.getIndex()!;
  const first:number=mesh.userData.catalogVertices;
  const roots = Int32Array.from({length:p.count},(_,i)=>i);
  const root=(v:number):number=>roots[v]===v?v:(roots[v]=root(roots[v]));
  const panels:T.Triangle[]=[];
  const point=(k:number)=>new T.Vector3().fromBufferAttribute(p,k);
  for (let i=0;i<idx.count;i+=3) {
    const a=idx.getX(i), b=idx.getX(i+1), c=idx.getX(i+2);
    if (a<first) panels.push(new T.Triangle(point(a),point(b),point(c)));
    else roots[root(a)]=roots[root(b)]=root(c);
  }
  const regions=new Map<number,T.Box3>();
  for (let i=first;i<p.count;i++) {
    const k=root(i);
    if (!regions.has(k)) regions.set(k,new T.Box3());
    regions.get(k)!.expandByPoint(point(i));
  }
  return {panels,regions};
}

export function hardwareCheck(mesh:T.BufferGeometry,where:string) {
  const {panels,regions}=fittedHardware(mesh);
  const floating=new Set(regions.values()), grounded:T.Box3[]=[];
  for (let n=Infinity; n>floating.size;) {
    n=floating.size;
    for (const part of floating) {
      const tolerance=part.clone().expandByScalar(.001);
      if (tolerance.min.y<=0 || grounded.some(b=>tolerance.intersectsBox(b)) ||
        panels.some(t=>tolerance.intersectsTriangle(t))) {
        floating.delete(part);
        grounded.push(part);
      }
    }
  }
  return judge('Unattached fittings',where,floating.size,regions.size>0&&floating.size===0,
    'Each added fitting touches the floor, a catalogue triangle or another supported part within 1 mm',
    'Inspect the monitor rails, bracket feet and added scale and desk trim.');
}

/** A pointwise support test at each pose uses the finished equipment,
 * separate from the catalogue's original belt that drives the animation. */
export function caseChecks(library:Models,source:T.BufferGeometry,finished:T.BufferGeometry) {
  // A vertical column can contain both the belt and an overhead rail.
  // Test the finished catalogue surface for support, then separately
  // bound every added part against the swept case, including handles.
  const parts=fittedHardware(finished).regions;
  const moving=new T.Box3();
  const deck=new T.BufferGeometry();
  deck.setAttribute('position',finished.getAttribute('position'));
  const beltIndices=finished.getIndex()!.array.filter(i=>i<finished.userData.catalogVertices);
  deck.setIndex(new T.BufferAttribute(beltIndices,1));
  const belt=new CheckinBelt(source), support=new SupportSurface(deck);
  const matrix=new T.Matrix4(), p=new T.Vector3();
  let peak=0, slip=0, frames=0, clearance=Infinity;
  const styles=[];
  for (const style of CHECKED_STYLES) {
    const shape=library.get(style)?.geometry;
    if (!shape) continue;
    styles.push(style);
    const corners=distinctCorners(shape);
    if (!shape.boundingBox) shape.computeBoundingBox();
    const centre=shape.boundingBox!.getCenter(new T.Vector3());
    // For this stop, the passenger and module transforms cancel exactly.
    for (let k=0; k<=120;k++) {
      const at=k/20;
      belt.caseMatrix(matrix,shape,at,-.5,-1.705,0,Math.PI/2);
      p.copy(centre).applyMatrix4(matrix);
      slip=Math.max(slip,Math.abs(p.x-(.61-1.09*returnPitch(at)/16)),Math.abs(p.z-(.85-1.75*feedPitch(at)/29)));
      let gap=Infinity;
      moving.makeEmpty();
      for (const v of corners) {
        p.copy(v).applyMatrix4(matrix);
        moving.expandByPoint(p);
        gap=Math.min(gap,p.y-support.at(p.x,p.z));
      }
      for (const fixed of parts.values()) {
        const x=Math.max(fixed.min.x-moving.max.x,moving.min.x-fixed.max.x);
        const y=Math.max(fixed.min.y-moving.max.y,moving.min.y-fixed.max.y);
        const z=Math.max(fixed.min.z-moving.max.z,moving.min.z-fixed.max.z);
        clearance=Math.min(clearance,Math.max(x,y,z));
      }
      peak=Math.max(peak,Math.abs(gap));
      frames++;
    }
  }
  deck.dispose();
  const where=styles.length+' styles · '+frames+' poses at 20 Hz';
  return [
    judge('Case support',where,millimetres(peak),styles.length===6&&frames===726&&peak<.001,
      'All six styles within 1 mm of the finished belt at a support vertex',
      'Inspect the belt scale, incline, rear rollers and new trim.'),
    judge('Clearance from new hardware',where,millimetres(clearance),frames===726&&parts.size>0&&clearance>=.001,
      'At least 1 mm between each case envelope and each new fitting on a separating axis',
      'Check the guard ends, mounting rails and the case turn above the rear belt.'),
    judge('Tread displacement',where,millimetres(slip),frames===726&&slip<.001,
      'One drop, the displacement in each belt direction follows the case within 1 mm',
      'Check the feed speed, pitch and the turn onto the collector.'),
  ];
}

export function queueChecks(group:T.Group,where:string) {
  const mesh = group.getObjectByName('counter-posts') as T.InstancedMesh;
  const web = group.getObjectByName('counter-webbing') as T.Mesh;
  if (!mesh?.count || !web?.geometry.index?.count)
    return [judge('Counter barriers',where,0,false,'At least one post and connected webbing','Check the queue assignments.')];
  const box=new T.Box3(), pose=new T.Matrix4();
  const clipsAt=new Set<number>(), bins=new Map<number,T.Vector3[]>();
  const cell=(x:number,z:number)=>Math.floor(x)*65536+Math.floor(z);
  mesh.geometry.computeBoundingBox();
  let error=0, closest=Infinity;
  const target=2*ROPE_FOOT;
  for (let i=0;i<mesh.count;i++) {
    mesh.getMatrixAt(i,pose);
    box.copy(mesh.geometry.boundingBox!).applyMatrix4(pose);
    error=Math.max(error,Math.abs(box.max.x-box.min.x-target),Math.abs(box.max.z-box.min.z-target));
    const p=new T.Vector3().setFromMatrixPosition(pose);
    const key=cell(p.x,p.z);
    for (const other of bins.get(key) ?? []) closest=Math.min(closest,p.distanceToSquared(other));
    for (let x=-1; x<=1; x++) for (let z=-1; z<=1; z++) {
      const k=cell(p.x+x,p.z+z);
      if (!bins.has(k)) bins.set(k,[]);
      bins.get(k)!.push(p);
    }
    const h=Math.round(1000*(p.y+.97));
    for (let delta=-1; delta<=1; delta++) clipsAt.add(h+delta);
  }
  // Highest points of a web are the clips, above the cloth itself.
  const top=web.geometry.getAttribute('position'), pin=new T.Vector3();
  let worst=0, clips=0;
  for (let i=0;i<top.count;i++) {
    if (!clipsAt.has(Math.round(top.getY(i)*1000))) continue;
    pin.fromBufferAttribute(top,i);
    let d=Infinity;
    for (const p of bins.get(cell(pin.x,pin.z)) ?? []) {
      if (Math.abs(pin.y-p.y-.97)>.002) continue;
      d=Math.min(d,(pin.x-p.x)**2+(pin.z-p.z)**2);
    }
    clips++;
    worst=Math.max(worst,d);
  }
  return [
    judge('Width of post bases',where,millimetres(error),error<.001,
      'At most 1 mm error on either axis of the 35 cm bases','Fit the belt length between upright posts.'),
    judge('Crowded corners',where,Number.isFinite(closest)?millimetres(Math.sqrt(closest)):'≥ 1000',closest>=(target-.001)**2,
      'At least one base diameter between posts','Check for doubled posts where two runs meet.'),
    judge('Belt clips',where,millimetres(Math.sqrt(worst)),clips>0&&worst<.078**2,
      'Every 97 cm high clip ends within 78 mm of a post centre','Check the end fittings at a one-lane return.'),
  ];
}

// Case 3410 was drawn twice for a tick at G. Exercise real logistics, including
// party drops that fall between ticks, without advancing a full airport day.
export function handoffChecks(t: Terminals, library: Models, layer = new BaggageLogisticsLayer(library)) {
  const network = t.baggageLogistics.network;
  const rechecks = t.plan.recheck;
  const rows = [...rechecks.map(p => network.checkinByPlace.get(p.id)!),
    network.checkins.find(c => !rechecks.some(p => p.id === c.placeId))!];
  const desk = new CheckinBelt(library.get(MODEL_OF.desk!)!.geometry);
  const matrix = new T.Matrix4(), end = new T.Matrix4();
  const centre = new T.Vector3(), prior = new T.Vector3(), exit = new T.Vector3();
  const rotation = new T.Quaternion(), target = new T.Quaternion(), scale = new T.Vector3();
  let missing = 0, duplicates = 0, changes = 0, worstScale = 0, worstAngle = 0;
  let step = 0, join = 0, drift = 0, picking = 0, frames = 0;
  const styles = new Set<T.BufferGeometry>();
  for (const row of rows) {
    const arrivals = rechecks.some(p => p.id === row.placeId);
    const place = t.plan.places[row.placeId];
    layer.setInside(arrivals ? 'arrivals' : 'departures');
    for (const [i,id] of [3410,1,2,3,6,16,17].entries()) {
      const log = new BaggageLogistics(network, new Rng(7), () => undefined, () => '', 0);
      const server = i % row.serverExits.length;
      // A party's next suitcase is tagged 1.2 s after its predecessor.
      const at = 100 + 1.2*i, release = at + CONFIG.baggageLogistics.deskBeltSeconds;
      const fixture = t.queues.get(row.placeId)!.servers[server];
      const shape = checkedGeometry(library,id)!;
      const h = t.plan.heightAt(place.floor,fixture.x,fixture.y);
      desk.caseMatrix(end, shape, release-at, fixture.x, fixture.y, h, place.heading);
      end.decompose(centre, target, scale);
      shape.boundingBox!.getCenter(exit).applyMatrix4(end);
      log.onSortScheduled(id, 1, at, at+1800, at, at+2100, {onScreen:false,searched:false,keyed:false}, 'desk');
      log.onCheckinDrop(id, 1, row.placeId, server, at, arrivals ? 2 : undefined);

      let now = 0, previous = false;
      for (let frame = -26; frame <= 44; frame++) {
        const elapsed = frame / 50, time = release + elapsed;
        const tick = Math.ceil(time / CONFIG.dt - 1e-8) * CONFIG.dt;
        if (tick !== now) {
          log.step(tick);
          now = tick;
        }
        const alpha = Math.min(1, 1 - (tick-time)/CONFIG.dt);
        layer.update(log, alpha, 10, time);
        const waiting = onDesk(at,time);
        let count = +waiting;
        if (waiting) desk.caseMatrix(matrix, shape, time-at, fixture.x, fixture.y, h, place.heading);
        layer.group.traverseVisible(obj => {
          const mesh = obj as T.InstancedMesh;
          if (!mesh.userData.caseIds) return;
          for (let slot = 0; slot < mesh.count; slot++) {
            if (mesh.userData.caseIds[slot] !== id) continue;
            count++;
            if (mesh.geometry !== shape) changes++;
            styles.add(mesh.geometry);
            mesh.getMatrixAt(slot,matrix);
          }
        });
        frames++;
        if (count === 0) { missing++; previous = false; continue; }
        if (count > 1) duplicates++;
        matrix.decompose(centre,rotation,scale);
        shape.boundingBox!.getCenter(centre).applyMatrix4(matrix);
        worstScale = Math.max(worstScale,...scale.toArray().map(v => Math.abs(v-.75)));
        worstAngle = Math.max(worstAngle,rotation.angleTo(target));
        if (previous) step = Math.max(step,centre.distanceTo(prior));
        prior.copy(centre);
        previous = true;
        if (frame === 0) join = Math.max(join,centre.distanceTo(exit));
        if (elapsed >= CONFIG.dt) {
          const speed = CONFIG.baggageLogistics.conveyorSpeed;
          const dx = centre.x-exit.x + Math.sin(row.heading)*speed*elapsed;
          const dz = centre.z-exit.z + Math.cos(row.heading)*speed*elapsed;
          drift = Math.max(drift,Math.hypot(dx,dz));
        }
        const pick = layer.positionOfBag(id);
        if (waiting === Boolean(pick)) changes++;
        if (pick) picking = Math.max(picking,Math.hypot(centre.x-pick.x,centre.z+pick.y,centre.y-pick.h));
      }
    }
  }
  const where = 'Check-in and A/G recheck · '+frames+' frames at 50 Hz';
  const mm = (d:number) => +(1000*d).toFixed(3);
  return [
    judge('One visible receipt',where,[missing,duplicates],!missing && !duplicates && frames>0,
      'No gap or double submission, including the last fraction of a tick','Use the interpolated pose time in both layers.'),
    judge('Case identity and picking',where,[changes,styles.size,mm(picking)],
      !changes && styles.size===CHECKED_STYLES.length && picking<.001,
      'One pick per case, all six fitted meshes retained, pick within 1 mm of centre','Keep the same model and track the centre, not the handle.'),
    judge('Case scale and direction',where,[+worstScale.toFixed(5),+(worstAngle*180/Math.PI).toFixed(3)],
      worstScale < .001 && worstAngle < .01,'Scale error under 0.001 and turn under 0.01 radians','Carry the desk scale and leading end onto the rear belt.'),
    judge('Exit, step and belt travel',where,[join,step,drift].map(mm),
      join<.001 && step<.04 && drift<.002,'Under 1 mm discontinuity, 40 mm per frame and 2 mm drift at speed',
      'Check the support point, first partial tick and motion along the row.'),
  ];
}

export function critiqueConcourse() {
  const t=new Sim(loadLayoutFromDisk(),{seed:7,startTime:30600,people:true,roads:false}).terminals!;
  const library=loadModelsFromDisk([MODEL_OF.desk!,STANCHIONS,...CHECKED_STYLES]);
  const source=library.get(MODEL_OF.desk!)!.geometry;
  const findings:Finding[]=[signalCheck(),...handoffChecks(t,library)];
  for (const arrivals of [true,false]) {
    const where=arrivals?'A and G':'Departures';
    const geometry=checkinGeometry(source,!arrivals), bays=counterBays(t,arrivals);
    findings.push(...fittedDisplays(t,bays,geometry,arrivals),hardwareCheck(geometry,where));
    if (!arrivals) findings.push(...caseChecks(library,source,geometry));
    const queues=checkinQueues(t,arrivals,library.get(STANCHIONS)!.geometry);
    findings.push(...queueChecks(queues?.mesh ?? new T.Group(),where));
    geometry.dispose();
  }
  return results(findings,[
    'Check-in and recheck bays on both levels, six suitcase styles, 20 Hz for six seconds.',
    'Seeded receipt 3410 and six styles handed off to the collector at G, A and Departures, including between-tick releases.',
    'Synthetic staffing changes plus projection at both transfer shortcuts.',
  ],[
    'Checks mounting bounds and a 38 × 28 cm stance. Text recognition, full body motion and passing obstructions require the live view.',
    'The contact test samples one case at a time. Oversize items, queues of cases and motion inside the chute are separate.',
  ]);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  const report=critiqueConcourse();
  console.log(JSON.stringify(report,null,2));
  if (report.summary.fail) process.exitCode=1;
}
