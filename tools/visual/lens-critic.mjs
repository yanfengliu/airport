// Inspect native PNGs from npm run visual, a boarding replay or a folder
// of stills. No browser is started. Every view is an independent shot.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { PNG } from 'playwright-core/lib/utilsBundle';
import { framingChecks, imageChecks, inspectStill, subjectBox } from './lens-image.mjs';
import { inspectFilm, shotKey } from './lens-motion.mjs';
import { critiqueReach } from './reach-critic.ts';
import { MOST, BLOCK, TURN } from './jumps.mjs';

const usage = `node tools/visual/lens-critic.mjs <capture-directory> [--video] [--all-stills] [--night] [--out report.json]
  Analyzes up to 12 stills per replay angle, or each image of a sweep.
  --video also decodes up to 900 consecutive frames per WebM on the CPU.
  --night applies low-light expectations to stills without time metadata.
  --self-test runs controlled positive and negative examples without a movie.
  Output is JSON. Hard failures set the process exit code to 1.`;

function isNight(frame, name, fallback) {
  const time=frame.time;
  if (typeof time==='number') return (time/3600)%24<6 || (time/3600)%24>=19;
  const label=(time || '')+' '+name;
  if (/night|dusk|dawn|low-light/i.test(label)) return true;
  if (/morning|midday|day|afternoon/i.test(label)) return false;
  const match=label.match(/\b(\d\d?):\d\d/);
  if (match) return +match[1]<6 || +match[1]>=19;
  return fallback;
}

function shots(dir,m) {
  if (m.views) return Object.entries(m.views).map(([name,v])=>({name,...v}));
  const scenes=m.captures ?? m.scenes;
  if (scenes) return scenes.map(s=>({name:s.file ?? s.tag+'.png',frames:[{...s,file:s.file ?? s.tag+'.png'}]}));
  return readdirSync(dir).filter(s=>/\.png$/i.test(s) && !/-(jumps|detail)\.png$/i.test(s)).sort()
    .map(file=>({name:file,frames:[{file}]}));
}

// Include both ends, plus what's happening just after each change of
// phase. Spend the remaining budget evenly across the rest of the shot.
function select(stills,subject,all) {
  if (all || stills.length<=12) return stills;
  const chosen=new Set([stills[0],stills.at(-1)]);
  let phase;
  for (const f of stills) {
    const current=f.row?.[subject(f)]?.phase;
    if (current!==phase && chosen.size<12) chosen.add(f);
    phase=current;
  }
  const left=12-chosen.size, remaining=stills.filter(f=>!chosen.has(f));
  for (let i=0;i<left;i++) chosen.add(remaining[Math.floor((i+.5)/left*remaining.length)]);
  return [...chosen].sort((a,b)=>a.ms-b.ms);
}

const rank={pass:0,unavailable:1,warn:2,fail:3};
function strongest(bucket,location,item) {
  const prior=bucket.get(item.check);
  if (!prior || rank[prior.severity]<rank[item.severity] ||
    (prior.severity===item.severity && prior.risk<item.risk)) bucket.set(item.check,{location,...item});
}

function captureFile(dir,name,suffix) {
  if (!name || basename(name)!==name || !name.toLowerCase().endsWith(suffix)) throw Error('Expected a local '+suffix+' capture');
  return join(dir,name);
}

function cadence(frames,fps,count) {
  let error=0, when;
  for (const [index,f] of frames.entries()) {
    if (f.index!==index || !Number.isFinite(f.ms) || !Number.isFinite(f.poseTime)) {
      return {check:'Movie timeline',severity:'fail',value:index,tolerance:'Consecutive indices with both clocks',
        suggestion:'Rebuild the replay manifest using the same input clock.'};
    }
    const expected=index*1000/fps;
    const miss=Math.max(Math.abs(f.ms-expected),Math.abs(1000*(f.poseTime-frames[0].poseTime)-expected));
    if (miss>error) {error=miss;when=f.ms;}
  }
  if (count!==frames.length) return {check:'Movie timeline',severity:'fail',value:frames.length,
    tolerance:count+' frames',suggestion:'Inspect encoder input count and replay duration.'};
  return {check:'Movie timeline',severity:error>.51?'fail':'pass',value:+error.toFixed(4),
    point:error>.51 ? ' at '+when+' ms' : undefined, tolerance:'≤0.51 ms including timestamp rounding',
    suggestion:'Check for a dropped sample or a pause leaking into simulated time.'};
}

// Compare the exposure control only across nearby timestamps at the
// same lens. One fifth of a stop is roughly a 15% change in light.
function exposure(frames) {
  let max=-1, at;
  for (let i=1;i<frames.length;i++) {
    const a=frames[i-1], b=frames[i];
    if (!(b.ms>a.ms && b.ms-a.ms<=100) || shotKey(a)!==shotKey(b)) continue;
    if (!(a.exposure>0 && b.exposure>0)) continue;
    const delta=Math.abs(Math.log2(b.exposure/a.exposure));
    if (delta>max) { max=delta;at=b.ms; }
  }
  if (max<0) return;
  return {check:'Exposure step',severity:max>.2?'warn':'pass',value:+max.toFixed(3),
    point:' at '+at/1000+' s',tolerance:'≤0.20 EV in adjacent samples up to 100 ms apart',
    suggestion:'Inspect adaptation speed and resets at the day or weather change.'};
}

export async function critique(directory,{video=false,allStills=false,night=false}={}) {
  const dir=resolve(directory), manifest=join(dir,'manifest.json');
  const m=existsSync(manifest) ? JSON.parse(readFileSync(manifest,'utf8').replace(/^\uFEFF/,'')) : {};
  const findings=[], views=shots(dir,m);
  const limits=[
    'Editorial thresholds flag review areas. Passing them cannot establish realism or taste.',
    'Clipping uses RGB 0–6 or 249–255. Contrast uses linearized sRGB lightness with HUD margins excluded.',
    'Projected shoulders are approximate. A visible location can still be occluded.',
  ];
  const problem=(check,location,message,severity='fail')=>findings.push({check,location,severity,value:message,
    tolerance:'Complete capture evidence',suggestion:'Supply a fresh matching capture and its manifest.'});
  const add=(where,{point,risk,...finding})=>findings.push({...finding,location:where+(point??'')});
  let expected=0, inspected=0, framed=0, analysed=0, filmFrames=0, scheduled=0, jumps=0, lowLight=0;
  const collection=new Map();
  if (m.arriving) limits.push('The framing check follows the second carrier once the first starts walking away.');
  if (m.errors?.length) problem('Capture errors','manifest.json',m.errors[0]);
  if (m.plannedViews) {
    const missing = m.plannedViews.filter(name=>!m.views?.[name]?.frames?.length);
    if (missing.length) problem('Incomplete capture','manifest.json','Missing views '+missing.join(', '));
  }
  for (const {name,camera,frames} of views) {
    const stills=frames.filter(f=>f.file);
    const target=m.target ?? camera?.anchor?.seat;
    const next=m.arriving && camera?.anchor?.collecting?.[1]?.seat;
    const subject=f=>next && f.row?.[target]?.phase==='aisle' ? next : target;
    const bucket=m.views ? new Map() : collection;
    expected+=stills.length;
    if (m.views && m.stillsMs) {
      const times=new Set(stills.map(f=>f.ms));
      const missing=m.stillsMs.filter(ms=>!times.has(ms));
      if (missing.length) problem('Missing timestamp',name,missing.length+' missing, first '+missing[0]+' ms');
    }
    const missing=stills.filter(f=>!existsSync(captureFile(dir,f.file,'.png')));
    if (missing.length) problem('Missing still',name,missing.length+' missing, first '+missing[0].file);
    const viewport=m.viewport ?? (m.size && {width:m.size[0],height:m.size[1]});
    const projections=new Map();
    const missingLens=camera?.following && frames.some(f=>!(f.camera ?? f).worldMatrix);
    if (target && viewport && camera) {
      for (const f of frames) {
        const lens=f.camera ?? (f.worldMatrix ? f : undefined);
        if (camera.following && !lens?.worldMatrix) continue;
        const focus=subject(f);
        const box=subjectBox(lens ? {...camera,...lens} : camera,focus,f.row,viewport);
        if (!box) {
          problem('Framing',name+' at '+f.ms+' ms','Missing pose or lens for '+focus);
          break;
        }
        framed++;
        const label=name+' '+focus+' at '+f.ms/1000+' s';
        for (const result of framingChecks(box)) strongest(bucket,label,result);
        if (f.file) projections.set(f.file,box);
      }
      if (!projections.size) problem('Framing',name,'No target positions','unavailable');
    } else if (m.views) problem('Framing',name,'Missing tracked subject or camera','unavailable');
    for (const f of select(stills,subject,allStills)) {
      const file=captureFile(dir,f.file,'.png');
      if (!existsSync(file)) continue;
      try {
        const picture=PNG.sync.read(readFileSync(file));
        if (viewport && (viewport.width!==picture.width || viewport.height!==picture.height)) {
          problem('Native resolution',f.file,picture.width+'×'+picture.height+' expected '+viewport.width+'×'+viewport.height);
          continue;
        }
        const dark=isNight(f,name,night);
        if (dark) lowLight++;
        const metrics=inspectStill(picture,projections.get(f.file));
        for (const result of imageChecks(metrics,dark)) strongest(bucket,f.file,result);
        inspected++;
        if (f.jumps) {
          const { worst,moved,over }=f.jumps;
          if (![worst,moved,over].every(n=>Number.isInteger(n) && n>=0)) continue;
          jumps++;
          strongest(bucket,f.file,{check:'Depth instability',severity:over || worst>MOST?'fail':'pass',
            value:worst,risk:worst,tolerance:'≤'+MOST+' pixels per '+BLOCK+'×'+BLOCK+' block',
            suggestion:'Inspect the jump overlay for coplanar surfaces.'});
          strongest(bucket,f.file,{check:'Unpaused pixels',severity:moved?'warn':'pass',value:moved,risk:moved,
            tolerance:'0 pixels moving while paused',suggestion:'Drive animated materials from the paused simulation clock.'});
        }
      } catch (error) { problem('Image decode',f.file,error.message); }
    }
    if (m.views) {
      if (!stills.length) problem('Stills',name,'Empty still list');
      for (const result of bucket.values()) add(result.location,result);
      const light=!missingLens && exposure(frames);
      if (light) add(name,light);
      if (m.video) {
        const film=frames.filter(f=>f.index!==undefined);
        const count=Math.round(m.video.durationSeconds*m.video.fps);
        const where=name+'.webm';
        scheduled+=count;
        add(where,cadence(film,m.video.fps,count));
        if (video && missingLens) {
          problem('Motion',where,'Following camera without frame transforms','unavailable');
        } else if (video) {
          try {
            const output=await inspectFilm(captureFile(dir,where,'.webm'),film,m.video.fps);
            filmFrames+=output.frames;
            for (const item of output.findings) add(where,item);
            analysed++;
          } catch(error) {problem('Movie decode',where,error.message);}
        }
      }
    }
  }
  for (const result of collection.values()) add(result.location,result);
  if (m.captures && (!(m.jumps?.sheet?.over>0 && m.jumps.sheet.worst>MOST) ||
    m.jumps.most!==MOST || m.jumps.block!==BLOCK || m.jumps.turn!==TURN || jumps!==expected))
    problem('Depth control','manifest.json','Missing positive control or mismatched sweep');
  if (!inspected) problem('Stills','capture directory','No usable native frames');
  if (inspected && !findings.some(f=>f.check==='Edge definition'))
    problem('Edge definition','all images','Too few isolated contours','unavailable');
  if (!framed && !m.views) problem('Framing','all images','No subject track','unavailable');
  if (!analysed && (!video || !scheduled))
    problem('Motion','all images',scheduled ? 'Use --video to inspect the supplied movies' : 'No continuous movie',video?'fail':'unavailable');
  if (analysed) limits.push('Motion uses 384×216 luma, up to 900 frames per clip. Locations are change centroids. Check native detail separately.');
  if (lowLight) limits.push('Low-light scenes allow lower contrast and skip the colour threshold.');
  const reach=m.views && m.target && m.viewport ? critiqueReach(m) : undefined;
  if (reach) {
    findings.push(...reach.findings);
    limits.push(...reach.limits);
  }
  const summary={pass:0,warn:0,fail:0,unavailable:0};
  findings.sort((a,b)=>rank[b.severity]-rank[a.severity]);
  for (const item of findings) summary[item.severity]++;
  const coverage=[inspected+'/'+expected+' stills, '+lowLight+' low light',framed+' subject projections',
    filmFrames+'/'+scheduled+' film frames decoded',jumps+' paused depth checks',...(reach?.coverage ?? [])];
  return {summary,findings,coverage,limits};
}

async function main() {
  const {positionals,values}=parseArgs({allowPositionals:true,options:{
    video:{type:'boolean'},night:{type:'boolean'},'all-stills':{type:'boolean'},out:{type:'string'},
    help:{type:'boolean'},'self-test':{type:'boolean'},
  }});
  if (values.help) return console.log(usage);
  if (values['self-test']) {
    const {verify}=await import('./lens-check.mjs');
    return console.log(JSON.stringify(await verify()));
  }
  if (positionals.length!==1) throw Error(usage);
  const report=await critique(positionals[0],{video:values.video,allStills:values['all-stills'],night:values.night});
  const json=JSON.stringify(report,null,2)+'\n';
  if (values.out) {
    if (!values.out.endsWith('.json') || basename(values.out)==='manifest.json') throw Error('Use a separate JSON report path');
    writeFileSync(values.out,json);
    console.log(JSON.stringify({file:values.out,summary:report.summary,coverage:report.coverage}));
  } else process.stdout.write(json);
  if (report.summary.fail) process.exitCode=1;
}

if (import.meta.main) main().catch(error=>{console.error(error.message);process.exitCode=1;});
