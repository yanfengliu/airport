import { describe, expect, it } from 'vitest';
import { InstancedMesh, Matrix4, Points, Vector3 } from 'three';
import { Lights } from '../src/render/lights.ts';
import { runwayLighting } from '../src/render/runway-lights.ts';
import { flashIntensity } from '../src/render/runway-light-layer.ts';
import { airfieldFurniture, airfieldLamps } from '../src/render/static/airfield-props.ts';
import { critiqueAirfield } from '../tools/visual/airfield-critic.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

describe('SFO runway circuits', () => {
  const layout = loadLayoutFromDisk();
  const furniture = airfieldLamps(airfieldFurniture(layout));
  const plan = runwayLighting(layout.airfield,layout.land,furniture.slopes);

  it('passes independent geometry, colour, circuit and timing checks from every direction', () => {
    const report = critiqueAirfield();
    expect(report.findings.filter(f => f.severity !== 'pass')).toEqual([]);
    expect(new Set(report.findings.filter(f=>f.check==='PAPI').map(f=>f.location)).size).toBe(8);
  });

  it('detects planted wrong-face, missing, reversed, misaligned and unsupported lights', () => {
    const fault = structuredClone(plan);
    const get = (kind: string, end: string) => fault.lamps.find(l => l.kind === kind && l.end === end)!;
    get('centre','10L').back = 'green';
    get('edge','19R').front = 'yellow';
    get('threshold','01L').x += 4;
    get('touchdown','19L').aim += Math.PI;
    get('approach','28L').y += .3;
    get('sequence','28R').flash = 0;
    get('reil','10L').flash = .15;
    get('papi','10R').split = 0;
    fault.racks.pop();
    const failed = critiqueAirfield(fault).findings.filter(f=>f.severity==='fail').map(f=>f.check+' '+f.location);
    expect(failed).toEqual(expect.arrayContaining(['Centreline 28R','Edges 19R','Threshold and end 01L',
      'Touchdown zone 19L','Approach bars 28L','Sequencer and REIL 28R','Sequencer and REIL 10L',
      'PAPI 10R','Mounts Field and bay']));
  });

  it('sweeps far to near twice per second and keeps the REIL pair together', () => {
    const sorted = plan.lamps.filter(l=>l.kind==='sequence' && l.end==='28R').sort((a,b)=>a.flash-b.flash);
    const pair = plan.lamps.filter(l=>l.kind==='reil' && l.end==='01L');
    for (const time of [0, 32001.5, 86399.5]) {
      for (const [i,l] of sorted.entries()) {
        const t = time+l.flash/2+.0001;
        const output = sorted.map(p=>flashIntensity(t,p.flash));
        expect(output.indexOf(Math.max(...output))).toBe(i);
        expect(flashIntensity(t,pair[0].flash)).toBe(flashIntensity(t,pair[1].flash));
      }
    }
  });

  it('matches hardware and actual GPU attributes, suppressing only the closed strip', () => {
    const lights = new Lights(layout.airfield,layout.roads,layout.land,1,furniture);
    const group = lights.group;
    const points = group.getObjectByName('runway-lenses') as Points;
    const { position, axis } = points.geometry.attributes;
    const plate = group.getObjectByName('runway-insets') as InstancedMesh;
    const projectors = group.getObjectByName('runway-projectors') as InstancedMesh;
    const red = group.getObjectByName('runway-red-projectors') as InstancedMesh;
    const mat = new Matrix4();
    const target = new Vector3();
    let iInset=0, iProjector=0, iRed=0;
    let missed=0;
    for (const [i,l] of plan.lamps.entries()) {
      if (layout.airfield.runways[axis.getZ(i)].id !== l.runway) missed++;
      if (Math.abs(axis.getX(i)-Math.cos(l.aim))>1e-6 || Math.abs(axis.getY(i)+Math.sin(l.aim))>1e-6) missed++;
      if (l.mount === 'inset') plate.getMatrixAt(iInset++,mat);
      else if (l.mount === 'rack' && l.front === 'red') red.getMatrixAt(iRed++,mat);
      else if (l.mount === 'rack') projectors.getMatrixAt(iProjector++,mat);
      else continue;
      target.setFromMatrixPosition(mat);
      if (l.mount==='inset') target.y += l.h;
      if (target.distanceTo(new Vector3().fromBufferAttribute(position,i))>.0002) missed++;
    }
    expect(missed).toBe(0);
    expect(iInset).toBe(plate.count);
    expect(iProjector).toBe(projectors.count);
    expect(iRed).toBe(red.count);
    lights.begin(0,new Set(['10L/28R']));
    lights.end(0,0,1440,42,.00004);
    expect(group.visible).toBe(true);
    expect(projectors.visible).toBe(true);
    expect(group.getObjectByName('moving-lights')!.visible).toBe(false);
  });
});
