// Compare the shipping composite with the cosine-weighted view
// from a flat surface beside an upright 25 cm panel. Raise that panel
// and repeat. Distances are in metres. No photograph or clock input.
import * as T from 'three';
import { InteriorShade } from '../../../src/render/interior-shade.ts';
import { results, type Finding } from '../critic-result.ts';

const samples = [.01,.022,.04,.065,.09,.13,.18,.25,.35,.50];
const reflectance = .24;
const height = .25;

// Uniform samples on the projected unit disc give a cosine-weighted
// hemisphere. Only count rays that hit the test panel. The 36 cm
// neighbourhood and its falloff are artistic choices in the renderer.
export function referenceWall(distance:number, rise:number, rings=180) {
  let sum=0;
  for (let k=0;k<rings;k++) {
    const r2=(k+.5)/rings, y=Math.sqrt(1-r2);
    for (let j=0;j<2*rings;j++) {
      const z=Math.sqrt(r2)*Math.sin(Math.PI*(j+.5)/rings);
      if (z<=0) continue;
      const t=distance/z;
      if (t>=.36 || y*t<rise || y*t>rise+height) continue;
      sum+=(1-t*t/(.36*.36))**2;
    }
  }
  return 1-.88*sum/(2*rings*rings);
}

export function wallStudy(renderer:T.WebGLRenderer) {
  const oldSize=renderer.getSize(new T.Vector2()), exposure=renderer.toneMappingExposure;
  const size=768, ratio=renderer.getPixelRatio();
  const shade=new InteriorShade(renderer);
  const scene=new T.Scene(), camera=new T.PerspectiveCamera(46,1,.05,60);
  camera.position.set(0,.78,1.28);
  camera.lookAt(0,0,.15);
  camera.updateMatrixWorld();
  const material=new T.MeshBasicMaterial();
  const floor=new T.Mesh(new T.PlaneGeometry(4,4),material);
  const panel=new T.Mesh(new T.PlaneGeometry(4,height),material);
  floor.rotateX(-Math.PI/2);
  scene.add(floor,panel);
  const gl=renderer.getContext(), buffer=new Uint8Array(160*4);
  const read=(distance:number)=>{
    const p=new T.Vector3(0,0,distance).project(camera);
    const y=Math.floor(size*(p.y*.5+.5));
    gl.readPixels(size/2-80,y,160,1,gl.RGBA,gl.UNSIGNED_BYTE,buffer);
    if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) throw Error('Corner readback failed');
    let total=0;
    for (let i=0;i<buffer.length;i+=4)total+=buffer[i+1];
    return total/160;
  };
  const draw=()=>renderer.render(scene,camera);
  const finding=(check:string,value:number,limit:number,tolerance:string,suggestion:string):Finding=>({
    check, value:+value.toFixed(4), location:'Calibrated corner', severity:value<=limit?'pass':'fail',tolerance,suggestion });
  try {
    if (!shade.available) return { measurements: {},report:results([{
      check:'Contact shadows',location:'Studio GPU',severity:'unavailable',value:'Unsupported depth and colour target',
      tolerance:'Linear MSAA and depth resolve',suggestion:'Check support for multisample half-float targets.' }],[],[]) };
    renderer.toneMappingExposure=.6;
    if (ratio !== 1) renderer.setPixelRatio(1);
    renderer.setSize(size,size,false);
    // Calibrate the display response independently. The probe reads
    // display values, after the renderer applies its actual ACES curve.
    const levels:number[]=[];
    panel.visible=false;
    for(let i=0;i<=40;i++) {
      material.color.setScalar(reflectance*i/40);
      draw();
      levels.push(read(.25));
    }
    const fraction=(pixel:number)=>{
      const i=levels.findIndex(v=>v>=pixel);
      if (!i) return 0;
      if (i<0) return 1;
      return (i-1+(pixel-levels[i-1])/(levels[i]-levels[i-1]))/40;
    };
    const bare=samples.map(read);
    function run(rise:number) {
      panel.position.y=height/2+rise;
      if (!shade.render(renderer,camera,draw)) throw Error('Reference render skipped');
      return samples.map(read);
    }
    const open=run(0);
    panel.visible=true;
    const contact=run(0), lifted=run(.20), back=run(0);
    // Recover identical light after a camera exit, a resize and a return.
    shade.release();
    renderer.setSize(size+32,size+32,false);
    if (!shade.render(renderer,camera,draw)) throw Error('Resize skipped');
    renderer.setSize(size,size,false);
    const reentered=run(0);
    const difference=(a:number[],b:number[])=>Math.max(...a.map((v,i)=>Math.abs(v-b[i])));
    const expected=samples.map(d=>referenceWall(d,0));
    const raised=samples.map(d=>referenceWall(d,.20));
    const error=(curve:number[],target:number[])=>Math.sqrt(curve.reduce((s,v,i)=>s+(fraction(v)-target[i])**2,0)/curve.length);
    const change=fraction(lifted[0])-fraction(contact[0]);
    const records: Finding[]=[
      finding('Reference scale',levels.filter((v,i)=>i>0 && v<=levels[i-1]).length,0,
        'All 41 grey levels increase strictly', 'Check the sample positions and the exposure.'),
      finding('Display transform',difference(open,bare),2,'Within two levels of the direct 8-bit render on the clear plane',
        'Check the order of the exposure, tone mapping and sRGB conversions.'),
      finding('Wall contact',error(contact,expected),.095,'RMS reflected-light error at most 9.5 percentage points',
        'Compare the radius and the horizon estimate against the cosine reference.'),
      finding('Reflected light under the lifted panel',error(lifted,raised),.10,'RMS error within ten percentage points',
        'Inspect the background revealed along the edge.'),
      { ...finding('Newly exposed strip',change,1,'At least 20% of unobstructed light returns at 1 cm',
        'Check the height of the blocker and the depth sample.'),severity:change>=.2?'pass' as const:'fail' as const },
      finding('Exit, resize and return',difference(reentered,contact),1,'Within one 8-bit level of the original view',
        'Check the depth attachment size and the lifetime of the resolved textures.'),
      finding('Repeated pose',difference(back,contact),1,'Within one 8-bit level after moving the panel away and back',
        'Look for stale targets or dependence on previous frames.'),
    ];
    return { report:results(records,['25 cm screen at two heights · 10 distances · 160 pixels per reading',
      '64,800 reference rays per point, 36 cm falloff'],[
      'Direct diffuse comparisons use an untextured linear grey plane. No specular light or interreflection.',
      'The screen-space estimate cannot see surfaces behind the camera or another surface.',
    ]),measurements:{samples,levels,bare,open,contact,lifted,back,reentered,expected,raised} };
  } finally {
    if (ratio !== 1) renderer.setPixelRatio(ratio);
    renderer.setSize(oldSize.x,oldSize.y,false);
    renderer.toneMappingExposure=exposure;
    floor.geometry.dispose();panel.geometry.dispose();material.dispose();
    shade.dispose();
  }
}
