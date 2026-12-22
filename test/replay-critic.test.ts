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
