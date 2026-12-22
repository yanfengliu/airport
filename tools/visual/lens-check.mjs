// Controlled defects for the visual critic. Each positive example changes
// one feature of a comparable negative control. Nothing here uses a browser.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Matrix4 } from 'three';
import { PNG } from 'playwright-core/lib/utilsBundle';
import { critique } from './lens-critic.mjs';
import { inspectStill, imageChecks, subjectBox, framingChecks } from './lens-image.mjs';
import { Motion } from './lens-motion.mjs';
import { BLOCK, MOST, TURN } from './jumps.mjs';

const width=320, height=192;
function raster(paint) {
  const data=Buffer.alloc(width*height*4);
  for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
    const value=paint(x,y), index=4*(width*y+x);
    data[index+3]=255;
    data.set(value,index);
  }
  return {width,height,data};
}

const normal=raster((x,y)=>((x>>4)+(y>>4))%2 ? [36,43,104] : [225,187,82]);
function image(input,dark=false) {
  return imageChecks(inspectStill(input,{x0:120,x1:200,y0:60,y1:140}),dark);
}

function box(x,zoom=1) {
  const camera={anchor:{heading:0,plane:{x:0,y:0}},
    worldMatrix:new Matrix4().makeTranslation(0,.88,0).elements,
    projection:new Matrix4().makeScale(zoom,zoom,zoom).elements};
  return framingChecks(subjectBox(camera,'2C',{'2C':{x,y:0,rise:0,floor:0}},{width,height}));
}

function movie(kind) {
  const trace=new Motion(25);
  for (let k=0;k<25;k++) {
    const cut=k>=12 && (kind==='cut' || kind==='flash');
    const pixels=new Uint8Array(384*216).fill(cut?220:25);
    const frame=kind==='hold' && k>=8 && k<=11 ? 7 : k;
    const edge=12+3*frame+(kind==='jump' && k>=12 ? 115 : 0);
    for (let y=58;y<126;y++) {
      const row=384*y;
      pixels.fill(cut?44:196,row+edge,row+edge+46);
      if (kind==='shimmer' && k%2===1) pixels.fill(225,row+248,row+268);
    }
    trace.add(pixels,kind==='cut' && cut ? 'door' : 'seat');
  }
  return trace.results();
}

const severity=(list,name)=>list.find(f=>f.check===name)?.severity;
export async function verify() {
  const checked=[];
  function pair(check,good,bad,expected='warn') {
    assert.equal(severity(good,check),'pass','Negative control for '+check);
    assert.equal(severity(bad,check),expected,'Positive control for '+check);
    checked.push(check);
  }
  const clean=image(normal);
  const neutral=image(raster(()=>[128,128,128]));
  pair('Transparent pixels',clean,image(raster(()=>[0,0,0,0])),'fail');
  pair('Black clipping',clean,image(raster(()=>[0,0,0])),'fail');
  pair('White clipping',clean,image(raster(()=>[255,255,255])),'fail');
  pair('Flat fill',clean,image(raster(()=>[20,80,170])),'fail');
  pair('Lightness range',clean,neutral);
  pair('Colour separation',clean,image(raster((x)=>new Array(3).fill(x%32<16?36:182))));
  pair('Subject contrast',clean,image(raster((x,y)=>x>=120 && x<200 && y>=60 && y<140 ?
    [96,96,96] : x%32<16 ? [20,74,50] : [213,245,213])));
  pair('Alternating lines',clean,image(raster(x=>x%2 ? [42,42,42]:[206,206,206])));
  pair('Edge definition',clean,image(raster(x=>new Array(3).fill(Math.round(128+98*Math.cos(x*.2))))));
  const dusk=raster(x=>x%32<16 ? [18,18,18] : [50,50,50]);
  pair('Lightness range',image(dusk,true),image(dusk));
  assert.equal(severity(image(dusk,true),'Colour separation'),undefined);
  pair('Subject margin',box(0),box(1.5),'fail');
  pair('Subject scale',box(0),box(0,.15));
  const smooth=movie('smooth');
  pair('Frame change',movie('cut'),movie('flash'),'fail');
  pair('Motion burst',smooth,movie('jump'));
  pair('Interrupted movement',smooth,movie('hold'));
  pair('Reversing pixels',smooth,movie('shimmer'));

  // Exercise real PNG decoding, both manifest formats and missing evidence.
  const dir=mkdtempSync(join(tmpdir(),'sfo-lens-'));
  const png=join(dir,'frame.png'), path=join(dir,'manifest.json');
  try {
    const run=async manifest=>{
      writeFileSync(path,JSON.stringify(manifest));
      return (await critique(dir)).findings;
    };
    writeFileSync(png,PNG.sync.write(normal));
    const sweep=(worst,moved,over=1)=>run({size:[width,height],
      jumps:{block:BLOCK,most:MOST,turn:TURN,sheet:{over,worst:MOST+over}},
      captures:[{file:'frame.png',time:'day',jumps:{worst,moved,over:Number(worst>MOST)}}]});
    const baseline=await sweep(MOST,0);
    pair('Depth instability',baseline,await sweep(MOST+1,0),'fail');
    pair('Unpaused pixels',baseline,await sweep(MOST,10));
    assert.equal(severity(baseline,'Depth control'),undefined);
    assert.equal(severity(await sweep(0,0,0),'Depth control'),'fail');
    assert.equal(severity(await sweep(0,undefined),'Depth control'),'fail');
    const replay=(miss,exposure=1,cut=false)=>run({viewport:{width,height},video:{fps:25,durationSeconds:.08},
      views:{seat:{frames:[{file:'frame.png',ms:0,index:0,poseTime:800,exposure:1},
        {ms:40,index:1,poseTime:800.04+miss,exposure,cameraId:cut?'next':undefined}]}}});
    pair('Movie timeline',await replay(0),await replay(.04),'fail');
    pair('Exposure step',await replay(0),await replay(0,2));
    assert.equal(severity(await replay(0,2,true),'Exposure step'),undefined);
    const mismatch=await run({viewport:{width:width+1,height},stillsMs:[0,125],
      views:{seat:{frames:[{file:'frame.png',ms:0}]}}});
    assert.equal(severity(mismatch,'Native resolution'),'fail');
    assert.equal(severity(mismatch,'Missing timestamp'),'fail');
    unlinkSync(png);
    const absent=await sweep(0,0);
    assert.equal(severity(absent,'Missing still'),'fail');
    assert.equal(severity(absent,'Stills'),'fail');
  } finally {
    for (const file of [path,png]) if (existsSync(file)) unlinkSync(file);
    rmdirSync(dir);
  }
  return {pairs:checked.length,checks:[...new Set(checked)],missing:'rejected'};
}
