// A CPU-only inspection of the delivered movie. FFmpeg's local Playwright
// build supports the image2 muxer and PNG. A pipe keeps only one decoded
// picture and the history of each pixel in memory.
import { spawn } from 'node:child_process';
import { PNG } from 'playwright-core/lib/utilsBundle';
import { encoderPath } from './boarding-video.mjs';

const width = 384, height = 216;
const round = v => Math.round(v*1000)/1000;
const median = numbers => {
  const a=numbers.sort((a,b)=>a-b);
  return (a[Math.floor((a.length-1)/2)] + a[Math.floor(a.length/2)])/2;
};

async function* pictures(file, maxFrames) {
  const { chromium } = await import('playwright');
  const child=spawn(encoderPath(chromium), [
    '-hide_banner','-nostdin','-loglevel','error','-threads','1','-i',file,
    '-an','-fps_mode','passthrough','-frames:v',String(maxFrames),'-vf','scale='+width+':'+height+':flags=area',
    '-threads','1','-pix_fmt','gray','-c:v','png','-compression_level','1','-f','image2','-update','1','pipe:1',
  ], {windowsHide:true,stdio:['ignore','pipe','pipe']});
  let error, log='';
  child.once('error',e=>{error=e;});
  child.stderr.on('data',buf=>{if (log.length<500) log+=buf.toString();});
  const done=new Promise(resolve=>child.once('close',resolve));
  const timeout=setTimeout(()=>{error=Error('Decoder did not finish within two minutes');child.kill();},120000);
  try {
    let data=Buffer.alloc(0), at=8;
    for await (const chunk of child.stdout) {
      data=Buffer.concat([data,chunk]);
      if (data.length>4*width*height) throw Error('Oversize decoder output');
      while (at+12<=data.length) {
        const next=at+12+data.readUInt32BE(at);
        if (next>data.length) break;
        const end=data.toString('ascii',at+4,at+8)==='IEND';
        at=next;
        if (!end) continue;
        const png=PNG.sync.read(data.subarray(0,at));
        if (png.width!==width || png.height!==height) throw Error('Unexpected movie inspection size');
        const grey=new Uint8Array(width*height);
        for (let i=0;i<grey.length;i++) grey[i]=png.data[4*i];
        yield grey;
        data=data.subarray(at);
        at=8;
      }
    }
    const code=await done;
    if (error) throw error;
    if (code!==0 || data.length) throw Error(log.trim() || 'Movie decoder left incomplete output');
  } finally {
    clearTimeout(timeout);
    if (child.exitCode===null && child.signalCode===null) child.kill();
    await done;
  }
}

// Blank time between poses is meaningful. A pause alone does not indicate
// stutter. Only count holds interrupting visible movement and flag them
// for inspection. A declared camera change starts a fresh comparison.
export class Motion {
  constructor(fps) {
    this.fps=fps;
    this.frames=0;
    this.runs=[];
  }

  add(pixels, camera, ms=this.frames*1000/this.fps) {
    if (!this.previous || camera!==this.camera) {
      this.runs.push([]);
      this.streak=new Int8Array(pixels.length);
      this.delta=new Int16Array(pixels.length);
      this.camera=camera;
    } else {
      if (pixels.length!==this.previous.length) throw Error('Movie dimensions changed within a shot');
      let changed=0, reversing=0, x=0, y=0, rx=0, ry=0;
      for (let i=0;i<pixels.length;i++) {
        const d=pixels[i]-this.previous[i];
        if (Math.abs(d)>24) {
          changed++;
          x += i%width;
          y += Math.floor(i/width);
          // Require repeated returns to the same two tones. Otherwise
          // passing faces, hands and high-contrast clothes look like a strobe.
          this.streak[i]=Math.abs(d+this.delta[i])<10 ? Math.min(10,this.streak[i]+1) : 1;
          if (this.streak[i]>=3) {
            reversing++;
            rx+=i%width;
            ry+=Math.floor(i/width);
          }
        } else this.streak[i]=0;
        this.delta[i]=d;
      }
      const centre=(x,y,n)=>n ? [Math.round(x/n/width*100),Math.round(y/n/height*100)] : undefined;
      this.runs.at(-1).push({ms,changed:100*changed/pixels.length,reversing:100*reversing/pixels.length,
        region:centre(x,y,changed),flash:centre(rx,ry,reversing)});
    }
    this.previous=pixels;
    this.frames++;
  }

  results() {
    const output=[];
    const events=this.runs.flat();
    const add=(check,severity,value,tolerance,suggestion,at)=>{
      const region=at?.region ? ' near '+at.region.join('%, ')+'%' : '';
      output.push({check,severity,value:round(value),tolerance,suggestion,
        point:at ? ' at '+round(at.ms/1000)+' s'+region : undefined});
    };
    if (events.length<7) return [{check:'Motion',severity:'unavailable',value:events.length,
      tolerance:'≥7 comparable frame pairs',suggestion:'Record a longer uninterrupted shot.'}];
    const peak=events.reduce((a,b)=>a.changed>=b.changed?a:b);
    const flicker=events.reduce((a,b)=>a.reversing>=b.reversing?a:b);
    add('Frame change',peak.changed>45?'fail':peak.changed>25?'warn':'pass',peak.changed,
      '≤25% of pixels changing by >24 levels per frame, 45% fails',
      'Inspect a camera jump, exposure flash or an object entering the near plane.',peak);
    add('Reversing pixels',flicker.reversing>.08?'warn':'pass',flicker.reversing,
      '≤0.08% changing direction on three successive differences',
      'Inspect thin edges, specular motion, depth ties and codec ringing.',{...flicker,region:flicker.flash});
    let worst=0, when, longest=0, hold, windows=0;
    for (const run of this.runs) {
      let first;
      for (let i=0;i<run.length;i++) {
        const e=run[i];
        if (e.changed<.01) {
          if (first===undefined) first=i;
        } else if (first!==undefined) {
          if (first>0 && run[first-1].changed>.15 && e.changed>.15 && i-first>longest) {
            longest=i-first;
            hold=run[first];
          }
          first=undefined;
        }
        if (i<3 || i+3>=run.length) continue;
        windows++;
        const local=run.slice(i-3,i+4).filter(f=>f!==e);
        const typical=median(local.map(f=>f.changed));
        // A floor of 0.15 percentage points avoids reporting isolated
        // compression noise and short blinks as enormous motion bursts.
        const jump=e.changed/(typical+.15);
        if (jump>worst) { worst=jump;when=e; }
      }
    }
    if (windows) add('Motion burst',worst>4?'warn':'pass',worst,
      '≤4× neighbouring median plus 0.15 pp floor',
      'Scrub three frames each way for a pose handoff or a suddenly visible object.',when);
    else output.push({check:'Motion burst',severity:'unavailable',value:0,tolerance:'≥1 uninterrupted eight-frame window',
      suggestion:'Hold the camera for a longer sample.'});
    const frozen=peak.changed<.01;
    if (frozen) longest=Math.max(...this.runs.map(run=>run.length));
    add('Interrupted movement',frozen || longest/this.fps>=.12?'warn':'pass',1000*longest/this.fps,
      '<120 ms held between moving frames',
      'Check duplicate frame output, animation cadence and intentional dwell.',hold);
    return output;
  }
}

// A camera cut or a lens move invalidates direct pixel correspondences.
// Standard replays store one transform per view. An optional per-frame
// transform takes precedence during a moving inspection.
export function shotKey(frame) {
  const camera=frame.camera ?? frame;
  return JSON.stringify([frame.cameraId,camera.worldMatrix,camera.projection]);
}

export async function inspectFilm(file, frames, fps) {
  if (!Number.isFinite(fps) || fps<=0 || !frames.length) throw Error('Movie timeline is missing');
  const max=Math.min(frames.length,900);
  const motion=new Motion(fps);
  for await (const pixels of pictures(file,max+1)) {
    const f=frames[motion.frames];
    if (f && motion.frames<max) motion.add(pixels,shotKey(f),f.ms);
    else if (max===frames.length) throw Error('Movie has more frames than the manifest');
  }
  if (motion.frames!==max) throw Error('Decoded '+motion.frames+' of '+max+' expected movie frames');
  return { frames:motion.frames, findings:motion.results() };
}
