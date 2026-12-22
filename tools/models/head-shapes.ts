// Only the CC0 target data from MPFB. Keep the app's skeleton, expression
// timing, outfits and exported mesh completely independent of the add-on.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { Vector3 } from 'three';

const revision = '30c159e4632ce72a6c0c6ec9650987cf432608cc';
const root = 'https://raw.githubusercontent.com/makehumancommunity/mpfb2/' + revision + '/src/mpfb/data/targets/';
const digest = 'f5c36b95ef4410b48668fc2734fac4d63577f03cd60e22d493c2ebfbef02d5e6';
const families = ['african','asian','caucasian'];
const ages = ['young','old','child'];
const builds = ['female','male'];
const forms = ['diamond','oval','round','square','fat-incr','age-incr'];
const gestures = ['eye-left-closure','eye-right-closure','eyebrows-left-up','eyebrows-right-up',
  'mouth-corner-puller','mouth-open','mouth-upward-retraction'];
const name = (path:string) => path.replaceAll('/','_') + '.target.gz';

async function sources(offline?: string) {
  const files = [
    ...families.flatMap(f => ages.flatMap(a => builds.map(b => 'macrodetails/'+[f,b,a].join('-')))),
    ...forms.map(key => 'head/head-'+key),
    ...families.flatMap(f => gestures.map(g => 'expression/units/'+f+'/'+g)),
  ].sort((a,b) => name(a)<name(b) ? -1 : 1);
  const data = new Map<string,Buffer>();
  async function worker(i: number) {
    for (; i<files.length; i+=4) {
      const path = files[i];
      if (offline) data.set(path,readFileSync(join(offline,name(path))));
      else {
        const response = await fetch(root+path+'.target.gz');
        if (!response.ok) throw Error(path + ' returned HTTP ' + response.status);
        data.set(path,Buffer.from(await response.arrayBuffer()));
      }
    }
  }
  await Promise.all([0,1,2,3].map(worker));
  const hash = createHash('sha256');
  for (const file of files) {
    const bytes = data.get(file)!;
    hash.update(name(file)+'='+bytes.length+' ').update(bytes);
  }
  if (hash.digest('hex')!==digest) throw Error('Unexpected shape sources');
  return data;
}

export async function headShapes(ids:number[], head: number[], eye: number[], offline?: string) {
  const files = await sources(offline);
  // Anchor at the eye joints before discarding the rest of the body. The
  // targets include large translations due to differences in stature.
  function offset(file:string) {
    const all = new Map<number,Vector3>();
    const bytes = gunzipSync(files.get(file)!);
    for (const line of bytes.toString().trim().split(/\r?\n/)) {
      const [i,x,y,z] = line.split(/\s+/).map(Number);
      all.set(i,new Vector3(x,y,z).multiplyScalar(100));
    }
    const zero = new Vector3();
    const move = eye.reduce((s,i) => s.add(all.get(i) ?? zero),new Vector3()).divideScalar(eye.length);
    const out = new Float32Array(head.length);
    for (const [i,id] of ids.entries()) {
      const p = all.get(id) ?? zero, k = 3*i;
      // Preserve symmetry at the nose. Blend the lateral eye shift
      // smoothly across the bridge so the two tear ducts stay in place.
      const a = Math.min(1,Math.max(-1,head[k]/3000));
      out[k] = p.x - move.x * a * (1.5 - .5*a*a);
      out[k+1] = p.y - move.y;
      out[k+2] = p.z - move.z;
    }
    return out;
  }
  // Quarter millimetres suffice for fitting and are finer than one
  // pixel in the nearest live cabin view. Keep signed bytes lossless.
  const shapes: Record<string,string> = {};
  function blend(key:string, paths:string[], scale=1) {
    const group = paths.map(offset);
    const data = new Int8Array(head.length);
    for (let i=0; i<head.length; i++) {
      const mm = group.reduce((sum,p) => sum+p[i],0) * scale/group.length;
      const y = head[i-i%3+1]/100, z = head[i-i%3+2]/100;
      // Leave the cap, the ear attachment and the open edge of the
      // neck in the rig's frame. Feather the boundary in all directions.
      const ramp = (x:number) => x<=0 ? 0 : x>=1 ? 1 : x*x*(3-2*x);
      const area = ramp((z-5)/46) * ramp((y+124)/24) * ramp((68-y)/39);
      const step = Math.round(mm*4*area);
      if (step < -128 || step > 127) throw Error('Out of range '+key+' '+mm+' at '+y+','+z);
      data[i] = step;
    }
    shapes[key] = Buffer.from(data.buffer).toString('base64');
  }
  for (const age of ages) for (const [b,build] of builds.entries()) {
    const paths = families.map(f => 'macrodetails/'+[f,build,age].join('-'));
    if (age==='young') paths.forEach((path,i) => blend('form'+(3*b+i),[path]));
    else blend(age + b,paths);
  }
  for (const shape of forms) blend(shape,['head/head-'+shape]);
  const action = (key:string, ids:number[]) => blend(key,families.flatMap(f=>ids.map(i=>'expression/units/'+f+'/'+gestures[i])),ids.length);
  action('close',[0,1]);
  action('brows',[2,3]);
  action('smile',[4]);
  blend('part',families.map(f=>'expression/units/'+f+'/'+gestures[5]),.5);
  action('lip',[6]);
  return { credit:'MakeHuman Community, MPFB shape targets, CC0 1.0', root, digest, shapes };
}
