// Run after the beauty frame has been saved. Draw the original skin and
// roller with a signed colour signal added at the very end of their own
// shaders. Subtract two renders of the same pose. Everything in front of
// them (including a translucent cutaway) attenuates that signal. Never
// advance the simulation or feed these diagnostic draws to the encoder.
export function measureReach(key) {
  const { stage } = window.__sfo, { scene, renderer, camera } = stage;
  const gl = renderer.getContext();
  const { drawingBufferWidth: width, drawingBufferHeight: height } = gl;
  const changed = [], hidden = [];
  const state = window.reachProbe ??= { materials:new Map(), width, height,
    positive:new Uint8Array(width*height*4), negative:new Uint8Array(width*height*4) };
  if (width !== state.width || height !== state.height) throw Error('Viewport changed during replay');
  const prior = gl.getError();
  if (prior !== gl.NO_ERROR) throw Error('WebGL error before masks, 0x' + prior.toString(16));
  const saved = renderer.shadowMap.autoUpdate;
  const mark = (mesh, index, person) => {
    const original = mesh.material;
    let target = state.materials.get(mesh);
    if (!target || target.original !== original) {
      target?.material.dispose();
      const material = original.clone();
      const id = { value:index }, sign = { value:0 }, isolated = { value:false };
      material.customProgramCacheKey = () => original.customProgramCacheKey() + '-measure-' + person;
      material.onBeforeCompile = (shader, context) => {
        original.onBeforeCompile(shader, context);
        Object.assign(shader.uniforms, { inspected:id, positive:sign, isolate:isolated });
        // Positive green and blue identify the two hands. Negative green
        // identifies the head. Interpolate across joint seams like the skin.
        const parts = person ? '1.-step(vec3(.5),abs(vec3(bone)-vec3(9.,13.,5.)))' : 'vec3(0.)';
        // ANGLE counts gl_InstanceID against the 16 attribute budget.
        // Every live actor already has its own unique pose-texture row.
        const who = person ? 'int(look.x+.5)' : 'gl_InstanceID';
        shader.vertexShader = 'uniform int inspected; varying vec4 mark;\n' +
          shader.vertexShader.replace('#include <project_vertex>',
            '#include <project_vertex>\nmark=vec4(float(' + who + '==inspected), ' + parts + ');');
        const signal = person ? 'positive*vec3(1.,mark.yz)+vec3(0.,(1.-positive)*mark.w,0.)' : 'vec3(1.-positive,0.,0.)';
        shader.fragmentShader = 'uniform float positive; uniform bool isolate; varying vec4 mark;\n' +
          shader.fragmentShader.replace('#include <dithering_fragment>',
            '#include <dithering_fragment>\nif(mark.x>.5)gl_FragColor.rgb=' + signal + ';else if(isolate)discard;');
        if (!shader.fragmentShader.includes('if(mark.x>') || !shader.vertexShader.includes('==inspected'))
          throw Error('Missing mask hook for ' + mesh.name);
      };
      target = { original, material, sign, id, isolated, mesh, person };
      state.materials.set(mesh, target);
    }
    target.id.value = person ? mesh.geometry.getAttribute('look').getX(index) : index;
    target.isolated.value = false;
    mesh.material = target.material;
    changed.push(target);
  };

  function pass(value, pixels) {
    for (const target of changed) target.sign.value = value;
    renderer.render(scene,camera);
    gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    const error = gl.getError();
    if (gl.isContextLost() || error !== gl.NO_ERROR) throw Error('Reach mask read failed, 0x' + error.toString(16));
  }
  function count() {
    const { positive, negative } = state;
    pass(1,positive);
    pass(0,negative);
    let body=0, head=0, first=0, second=0, bag=0;
    for (let i=0;i<positive.length;i+=4) {
      const r=positive[i]-negative[i];
      if (r > 0) body+=r;
      else bag-=r;
      const g=positive[i+1]-negative[i+1];
      if (g>0) first+=g;
      else head-=g;
      second+=positive[i+2]-negative[i+2];
    }
    const pixels = n => Math.round(n/255);
    // No material sends negative red without a separately tagged bag.
    // Preserve that residual as measured noise. Counting the sign of
    // a one-pixel depth disagreement as luggage invents an object.
    const tagged = changed.some(t => !t.person);
    return { body:pixels(body), head:pixels(head), hands:[pixels(first),pixels(second)],
      bag:tagged ? pixels(bag) : 0, residual:tagged ? 0 : pixels(bag) };
  }

  try {
    scene.getObjectByName('cabin-travellers')?.traverseVisible(mesh => {
      if (!mesh.isInstancedMesh) return;
      const { reachIds, caseIds } = mesh.userData;
      const index = (reachIds ?? caseIds)?.indexOf(key) ?? -1;
      if (index >= 0 && index < mesh.count) mark(mesh,index,!!reachIds);
    });
    if (!changed.some(target => target.person)) return null;
    if (changed.filter(t => t.person).length !== 1 || changed.length > 2) throw Error('Duplicate cabin instance');
    const carrier = changed.find(t=>t.person);
    const phase = carrier.mesh.userData.reachPhase[carrier.mesh.userData.reachIds.indexOf(key)];
    renderer.shadowMap.autoUpdate = false;
    const visible = count();
    // Hold the framing, the pose and the case fixed. Remove the other
    // people and the aircraft from the depth test to measure overlap.
    for (const target of changed) target.isolated.value = true;
    scene.traverseVisible(o => {
      if ((o.isMesh || o.isPoints || o.isLine || o.isSprite) && !changed.some(t => t.mesh === o)) {
        hidden.push(o);
        o.visible=false;
      }
    });
    return { key, phase, visible, isolated:count(), casePresent:changed.some(t => !t.person) };
  } finally {
    for (const o of hidden) o.visible=true;
    for (const target of changed) target.mesh.material=target.original;
    renderer.shadowMap.autoUpdate=saved;
    if (changed.length) stage.render(true);
  }
}

export function releaseProbe() {
  if (!window.reachProbe) return;
  for (const target of window.reachProbe.materials.values()) target.material.dispose();
  delete window.reachProbe;
}
