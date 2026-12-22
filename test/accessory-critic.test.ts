import { expect, it } from 'vitest';
import { Vector3 } from 'three';
import { articles, screenWorn, type ArticleFrame } from '../tools/visual/accessory-critic.ts';
import { bodyTrials } from '../tools/visual/body-samples.ts';

it('retains the travel wallet and neck rest on the aisle and row meshes',()=>{
  const trial={ ...bodyTrials[0],actor:'family-parent-traveller',name:'Arriving with a roller',
    duration:3.97,alreadyOpen:true,inbound:true,step:0 };
  const items=articles(trial,['cushion','wallet']);
  expect(items.map(s=>s.series.length).every(n=>n>30)).toBe(true);
  expect(screenWorn(items).summary).toEqual({pass:4,fail:0,warn:0,unavailable:0});
  expect(screenWorn(articles(trial,['camera'])).summary.unavailable).toBe(4);
});

it('detects missing cloth, shrinking objects and one-frame skips even when both ends match',()=>{
  const series:ArticleFrame[]=Array.from({length:21},(_,i)=>({
    phase:1-.007*i,mean:new Vector3(i*.007,1.39,.044),radius:.112,missing:0,
  }));
  const evaluate=()=>screenWorn([{where:'test',series}]).summary;
  expect(evaluate().pass).toBe(4);
  series[11].missing=1;
  series[12].radius=.01;
  expect(evaluate().fail).toBe(2);
  series[13].mean.z+=.067;
  expect(evaluate().fail).toBe(4);
  series[14].radius=NaN;
  expect(evaluate().unavailable).toBe(4);
  expect(screenWorn([]).summary.unavailable).toBe(4);
});
