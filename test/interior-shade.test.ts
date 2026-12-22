import { expect, it } from 'vitest';
import { PerspectiveCamera, Vector2, type WebGLRenderer, type WebGLRenderTarget } from 'three';
import { fitsInterior, InteriorShade } from '../src/render/interior-shade.ts';
import { referenceWall } from '../tools/visual/studio/wall.ts';

it('uses a converged cosine-weighted hemisphere, including the radius and a lifted edge', () => {
  for (const rise of [0, .2]) for (const distance of [.01,.022,.04,.065,.09,.13,.18,.25,.35,.5]) {
    expect(Math.abs(referenceWall(distance,rise)-referenceWall(distance,rise,360))).toBeLessThan(.003);
  }
  expect(referenceWall(.36,0)).toBe(1);
  expect(referenceWall(.01,0)).toBeLessThan(.65);
  expect(referenceWall(.01,.2)).toBeGreaterThan(.95);
});

it('keeps full resolution or falls back when a target exceeds the size or storage budget', () => {
  expect(fitsInterior(3840,2160,4,4096)).toBe(true);
  expect(fitsInterior(5120,2880,4,8192)).toBe(false);
  expect(fitsInterior(4200,600,4,4096)).toBe(false);
  expect(fitsInterior(0,600,4,4096)).toBe(false);
});

function rendererStub(colour:number[],depth:number[]) {
  let target:WebGLRenderTarget | null=null;
  const gl = { RGBA16F:1, DEPTH24_STENCIL8:2, getParameter:()=>8192,
    getInternalformatParameter:(_:number,format:number)=>new Int32Array(format===1 ? colour : depth) };
  return {
    getContext:()=>gl, capabilities:{maxTextureSize:8192}, extensions:{has:()=>true},
    getDrawingBufferSize:(v:Vector2)=>v.set(2560,1440),
    info:{autoReset:true}, getRenderTarget:()=>target, setRenderTarget:(t:WebGLRenderTarget | null)=>{target=t;},
  } as unknown as WebGLRenderer;
}

it('rejects unsupported sample counts before attempting a draw', () => {
  const renderer=rendererStub([4],[2]);
  const shade=new InteriorShade(renderer);
  expect(shade.render(renderer,new PerspectiveCamera(),()=>{ throw Error('Invoked'); })).toBe(false);
  shade.dispose();
});

it('restores the canvas, counters and resources when the draw aborts', () => {
  const renderer=rendererStub([4,2],[2]);
  const shade=new InteriorShade(renderer);
  let released=0;
  expect(()=>shade.render(renderer,new PerspectiveCamera(),()=>{
    const image=renderer.getRenderTarget()!;
    expect(image.samples).toBe(2);
    image.addEventListener('dispose',()=>released++);
    throw Error('Interrupted');
  })).toThrow('Interrupted');
  expect(renderer.info.autoReset).toBe(true);
  expect(renderer.getRenderTarget()).toBeNull();
  expect(shade.quality()).toMatchObject({width:2560,height:1440,samples:2,estimatedBytes:2560*1440*37});
  shade.release();
  expect(shade.quality()).toBeNull();
  shade.dispose();
  expect(released).toBe(1);
});
