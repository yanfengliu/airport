import { expect, it } from 'vitest';
import { critiqueReplay, type BoardingRecord } from '../tools/visual/replay-critic.ts';

function capture(): BoardingRecord {
  const target = '1A', flight='01', gate='A1', seed=7, width=2560, height=1440;
  const door = [{seat:'1B',serial:3,member:0},{seat:target,serial:4,member:0}];
  const row = (i:number) => ({
    '1B': {serial:3,member:0,phase:i===0 || i>=4?'seated':'making room', face:0, floor:1,
      x:i===0 || i>=4?0:-.8,y:i===0 || i>=4?.5:0},
    '1A': {serial:4,member:0,phase:['stowing','waiting','entering row','seated','seated'][i],
      face:0, floor:1, x:i<2?.55:0, y:i<2?0:i===2?.5:1},
  });
  const frames = Array.from({length:5},(_,i) => ({
    ms:1000*i, time:10+i, poseTime:9.5+i, speed:1, row:row(i), exposure:1,
  }));
  const angle = (yaw:number) => ({
    camera: {
      anchor: {door,blockers:['1B'],entered:['1B',target],seat:target,flight,gate,seed,tick:.5,hudHidden:true,aisle:0,rowX:0},
      quality:{width,height,antialias:true,shadows:true,pixelRatio:1}, fov:46,
      worldMatrix:[yaw,...Array(15).fill(1)], projection:Array(16).fill(1),
    },
    frames:structuredClone(frames),
    pausedSample:{...structuredClone(frames[2]),speed:0,heldMs:750},
  });
  return {target,gate,flight,seed,start:10,durationMs:4000,pauseMs:2000,viewport:{width,height},
    views:{ wide:angle(1), seat:angle(2) }};
}

it('rejects changed identity, order, mixed angles, missing contacts, jumps and motion during pause', () => {
  const m = capture();
  expect(critiqueReplay(m).summary.fail).toBe(0);
  const { wide:w, seat:s } = m.views;
  w.frames[1].row['1A'].serial++;
  w.camera.anchor.door.reverse();
  s.camera.worldMatrix = w.camera.worldMatrix;
  w.frames[1].row['1B'].y=.5;
  w.frames[2].row['1A'].x=-.8;
  w.frames[2].row['1A'].y=0;
  w.frames[3].row['1A'].x=6;
  s.pausedSample!.row['1A'].x++;
  const problems = critiqueReplay(m).findings.filter(f=>f.severity==='fail').map(f=>f.check);
  expect(problems).toEqual(expect.arrayContaining(['Seat ownership','Actual door order','Repeatable flight',
    'Different viewpoints','Wait, cross and sit','Live separation','Row discontinuity','Pause and resume']));
  w.camera.anchor.door = [];
  expect(critiqueReplay(m).summary.unavailable).toBe(1);
});

it('rejects an already open door passed off as a visible first lift', () => {
  const m = arrivingCapture();
  for (const frame of m.views.wide.frames) frame.doorAngle=90;
  const fails=critiqueReplay(m).findings.filter(f=>f.severity==='fail');
  expect(fails).toHaveLength(1);
  expect(fails[0]).toMatchObject({check:'One hinge stroke',location:'wide'});
});

function arrivingCapture() {
  const m = capture();
  m.arriving = true;
  const level = { side:-1, deck:0, row:1, aisle:0, duration:3 };
  for (const view of Object.values(m.views)) {
    Object.assign(view.camera.anchor, { door:[], entered:[], blockers:[], strip:['1A','1B'], collecting:[
      { ...level, seat:'1A', serial:4, member:0, key:-33 },
      { ...level, seat:'1B', serial:3, member:0, key:-25 },
    ] });
    const pose = (standing:boolean) => standing ? [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1] :
      [1,0,0,0, 0,0,1,0, 0,-1,0,0, 0,1.9,0,1];
    for (const [i,f] of view.frames.entries()) {
      const a=f.row['1A'], b=f.row['1B'];
      a.x=Math.max(i-1,0); a.y=i===0?-.5:0;
      a.phase=i===0?'leaving row':i===1?'retrieving':'aisle';
      b.phase=i<2?'seated':i===2?'leaving row':i===3?'retrieving':'aisle';
      b.x=0; b.y=i<2?-1:i===2?-.5:0;
      if (i===1) a.bin=.7;
      if (i===3) b.bin=1.6;
      f.doorAngle = i===0 ? 0 : 90;
      f.cases = { '1A':{ key:-33, pose:pose(i>=2) }, '1B':{ key:-25, pose:pose(i>=4) } };
    }
    view.pausedSample={...structuredClone(view.frames[2]),speed:0,heldMs:750};
  }
  return m;
}

it('checks the rendered door and case orientations on arrival, including the held frame', () => {
  const m = arrivingCapture();
  expect(critiqueReplay(m).findings.filter(f=>f.severity!=='pass')).toEqual([]);
  const { wide, seat } = m.views;
  wide.frames[2].doorAngle = 80;
  seat.frames[3].cases!['1A'].key=-25;
  wide.frames[1].row['1B'].phase='retrieving';
  seat.camera.anchor.collecting![1].side=1;
  const failures = critiqueReplay(m).findings.filter(f=>f.severity==='fail').map(f=>f.check);
  expect(failures).toEqual(expect.arrayContaining(['One hinge stroke','Cases travel with their owners',
    'Step out, retrieve and leave','Pause and resume','Repeatable flight']));
});

it('rejects missing angles, impossible camera receipts and early removal from an unopened bin', () => {
  const m = arrivingCapture();
  m.plannedViews=['wide','seat','oblique'];
  m.views.wide.frames[1].doorAngle=17;
  m.views.wide.frames[1].cases!['1A'].pose[5]=.55;
  m.views.wide.camera.anchor.collecting![1].row=2;
  const failures = critiqueReplay(m).findings.filter(f=>f.severity==='fail').map(f=>f.check);
  expect(failures).toEqual(expect.arrayContaining(['Same compartment','Cases travel with their owners','Different viewpoints']));
});
