// Interior light is dominated by large sources. Use the resolved
// depth of the actual animated surfaces to estimate nearby occluders.
// No velocity history, repeated scene draws or extra normal attribute.
import {
  BufferGeometry, Camera, DepthStencilFormat, DepthTexture, Float32BufferAttribute, HalfFloatType,
  Mesh, NearestFilter, RedFormat, Scene, ShaderMaterial, UnsignedInt248Type, Vector2, Vector4,
  WebGLRenderTarget, type PerspectiveCamera, type WebGLRenderer,
} from 'three';

const vertexShader = `
  void main(){ gl_Position=vec4(position,1.); }
`;
const cameraSpace = `
  uniform sampler2D cameraDepth;
  uniform vec4 aperture; // z conversion and slope per pixel at one metre
  uniform vec2 resolution;
  float metres(ivec2 pixel){
    ivec2 uv=clamp(pixel,ivec2(0),ivec2(resolution)-1);
    float raw=texelFetch(cameraDepth,uv,0).r;
    return aperture.x / (1. - aperture.y * raw);
  }
  vec3 surface(ivec2 p){
    vec2 xy=(vec2(p)+.5-.5*resolution)*aperture.zw;
    return metres(p)*vec3(xy,-1.);
  }
`;

// Measure the maximum obstructed angle in each azimuth. Pair opposite
// rays to avoid a directional bias against a wall. Take the derivative
// on the shallower side of each depth edge, in view space.
const horizon = cameraSpace + `
  vec3 slope(vec3 origin, ivec2 at, ivec2 d) {
    vec3 f=surface(at+d)-origin, b=origin-surface(at-d);
    return abs(f.z)<abs(b.z)?f:b;
  }
  float ridge(ivec2 at, vec3 p, vec3 n, vec2 line, float span, float start) {
    float peak=0.;
    for(int j=0;j<5;++j){
      float step=(float(j)+start)*.2;
      ivec2 delta=ivec2(round(line*(1.8+(span-1.8)*step*step)));
      ivec2 q=at+delta;
      if(any(lessThan(q,ivec2(0)))||any(greaterThanEqual(q,ivec2(resolution))))continue;
      vec3 v=surface(q)-p;
      float d2=dot(v,v);
      // The nearest few millimetres retain almost all of their
      // influence. Limit visibility to a 36 cm neighbourhood.
      float close=max(0.,1.-d2*7.71605);
      float block=(dot(n,v)-.0006) * inversesqrt(max(1.e-9,d2)) - .045;
      peak=max(peak,block*close*close);
    }
    return peak;
  }
  void main(){
    ivec2 at=ivec2(gl_FragCoord.xy);
    vec3 p=surface(at);
    float z=-p.z;
    if (z>36.){ gl_FragColor=vec4(1.);return; }
    vec3 n=normalize(cross(slope(p,at,ivec2(1,0)),slope(p,at,ivec2(0,1))));
    float span=clamp(.36/(aperture.w*z),3.,184.);
    // A stationary, evenly interleaved pattern. One sample is
    // guaranteed near the pixel and the rest reach across the row.
    float seed=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
    float angle=.62831853*seed;
    vec2 dir=vec2(cos(angle),sin(angle));
    float total=0.;
    for(int i=0;i<5;++i) {
      float s=.15+.78*fract(seed+float(i)*.618034);
      total+=ridge(at,p,n, dir,span,s);
      total+=ridge(at,p,n,-dir,span,1.-s);
      dir=mat2(.809017,.587785,-.587785,.809017)*dir;
    }
    float value=exp2(-.302*total);
    gl_FragColor=vec4(mix(value,1.,smoothstep(24.,36.,z)));
  }
`;

const finish = cameraSpace + `
  uniform sampler2D lightBuffer,shade;
  uniform float contactStrength;
  float contact(ivec2 at) {
    float base=texelFetch(shade,at,0).r;
    float z=metres(at);
    if(z>36.)return 1.;
    float width=max(.005,z*aperture.w*4.);
    float d=base, weight=1.;
    for(int y=-2;y<=2;y++) for(int x=-2;x<=2;x++) {
      if(x==0&&y==0) continue;
      ivec2 p=clamp(at+ivec2(x,y),ivec2(0),ivec2(resolution)-1);
      float depth=(metres(p)-z)/width;
      float w=exp2(-.33*float(x*x+y*y)-depth*depth);
      d+=texelFetch(shade,p,0).r*w; weight+=w;
    }
    return d/weight;
  }
  void main() {
    ivec2 at=ivec2(gl_FragCoord.xy);
    vec4 pixel=texelFetch(lightBuffer,at,0);
    float visible=contact(at);
    // Keep the bright parts of the diffuser and direct sun alive.
    float high=max(pixel.r,max(pixel.g,pixel.b))*toneMappingExposure;
    float ambient=mix(.88,.3,smoothstep(.58,2.8,high));
    pixel.rgb *= mix(1.,visible,ambient * contactStrength);
    gl_FragColor=pixel;
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

// Rough upper bound on transient render target storage, excluding
// allocator overhead. A 4K frame with 4× MSAA uses about 483 MiB.
function targetBytes(width:number, height:number, samples:number): number {
  return width * height * ((1 + samples) * (8 + 4) + 1);
}

export function fitsInterior(width:number,height:number,samples:number,maxSide:number):boolean {
  return width>0 && height>0 && width<=maxSide && height<=maxSide &&
    targetBytes(width,height,samples) <= 512*1024*1024;
}

export class InteriorShade {
  readonly available: boolean;
  private readonly maxSide: number;
  private readonly image:WebGLRenderTarget;
  private readonly horizon:WebGLRenderTarget;
  private readonly scene=new Scene();
  private readonly camera=new Camera();
  private readonly triangle:Mesh<BufferGeometry,ShaderMaterial>;
  private readonly aperture=new Vector4();
  private readonly resolution=new Vector2();
  private readonly shade:ShaderMaterial;
  private readonly composite:ShaderMaterial;
  private active=false;

  constructor(renderer:WebGLRenderer) {
    const gl=renderer.getContext() as WebGL2RenderingContext;
    this.maxSide = Math.min(renderer.capabilities.maxTextureSize,gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));
    const samples=(format:number) =>
      Array.from((gl.getInternalformatParameter(gl.RENDERBUFFER,format,gl.SAMPLES) as Int32Array | null) ?? []);
    const color=renderer.extensions.has('EXT_color_buffer_float');
    const msaa=color ? samples(gl.RGBA16F).filter(n=>n<=4&&samples(gl.DEPTH24_STENCIL8).includes(n)) : [];
    const count=Math.max(0,...msaa);
    this.available=color && count>=2;
    const depthTexture=new DepthTexture(1,1,UnsignedInt248Type);
    depthTexture.format=DepthStencilFormat;
    this.image=new WebGLRenderTarget(1,1,{ type:HalfFloatType, samples:count, stencilBuffer:true,
      depthTexture, minFilter:NearestFilter,magFilter:NearestFilter,resolveStencilBuffer:false });
    this.horizon=new WebGLRenderTarget(1,1,{ format:RedFormat,depthBuffer:false,
      minFilter:NearestFilter,magFilter:NearestFilter });
    const cameraDepth={ value:depthTexture },aperture={ value:this.aperture },resolution={ value:this.resolution };
    const common={ vertexShader,depthTest:false,depthWrite:false };
    this.shade=new ShaderMaterial({ ...common, fragmentShader:horizon,
      uniforms:{cameraDepth,aperture,resolution}, toneMapped:false });
    this.composite=new ShaderMaterial({ ...common, fragmentShader:finish,
      uniforms:{cameraDepth,aperture,resolution,contactStrength:{value:1},lightBuffer:{value:this.image.texture},shade:{value:this.horizon.texture}} });
    const geometry=new BufferGeometry();
    geometry.setAttribute('position',new Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3));
    this.triangle=new Mesh(geometry,this.shade);
    this.triangle.frustumCulled=false;
    this.scene.add(this.triangle);
  }

  // A multisampled and a resolved colour/depth pair, plus one R8 texture.
  // Above the budget use the ordinary stage at native resolution.
  render(renderer:WebGLRenderer,camera:PerspectiveCamera,draw:()=>void,strength=1):boolean {
    renderer.getDrawingBufferSize(this.resolution);
    const {x:w,y:h}=this.resolution;
    if (!this.available || renderer.getRenderTarget() ||
      !fitsInterior(w,h,this.image.samples,this.maxSide)) return false;
    this.active=true;
    this.composite.uniforms.contactStrength.value=strength;
    this.image.setSize(w,h);
    this.horizon.setSize(w,h);
    const p=camera.projectionMatrix.elements;
    this.aperture.set(camera.near,1-camera.near/camera.far,2/(p[0]*w),2/(p[5]*h));
    const reset=renderer.info.autoReset, target=renderer.getRenderTarget();
    try {
      renderer.setRenderTarget(this.image);
      draw();
      renderer.info.autoReset=false;
      renderer.setRenderTarget(this.horizon);
      this.triangle.material=this.shade;
      renderer.render(this.scene,this.camera);
      renderer.setRenderTarget(target);
      this.triangle.material=this.composite;
      renderer.render(this.scene,this.camera);
      return true;
    } finally {
      renderer.info.autoReset=reset;
      if (renderer.getRenderTarget()!==target) renderer.setRenderTarget(target);
    }
  }

  quality() {
    if (!this.active) return null;
    const { width, height, samples } = this.image;
    return { width, height, samples, colour:'RGBA16F', depth:'D24S8', shade:'R8',
      estimatedBytes:targetBytes(width,height,samples) };
  }

  release() {
    if(!this.active)return;
    this.image.dispose(); this.horizon.dispose();
    this.active=false;
  }

  dispose() {
    this.release();
    this.triangle.geometry.dispose();
    this.shade.dispose();
    this.composite.dispose();
  }
}
