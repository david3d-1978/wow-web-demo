import * as T from '/three/three.module.js';

// FFXGlow-style low-frequency blur and squared glow in display space.
// One full-size copy, two quarter-size targets, no depth or CPU readbacks.
export function glowPass(renderer) {
  const size = new T.Vector2();
  const camera = new T.Camera();
  const quad = new T.Mesh(new T.PlaneGeometry(2, 2));
  quad.frustumCulled = false;
  const targets = [0, 1].map(() => new T.WebGLRenderTarget(1, 1, { depthBuffer: false }));
  let copy,
    blurActive = false;
  function shader(fragmentShader) {
    return new T.ShaderMaterial({
      uniforms: {
        source: { value: null },
        blurred: { value: null },
        axis: { value: new T.Vector2() },
        gain: { value: 0 },
        gradeA: { value: null },
        gradeB: { value: null },
        gradeC: { value: null },
        gradeD: { value: null },
        gradeMix: { value: new T.Vector4() },
        contrast: { value: new T.Vector3(1, 1, 1) },
      },
      depthTest: false,
      depthWrite: false,
      vertexShader: 'varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}',
      fragmentShader:
        'varying vec2 v; uniform sampler2D source,blurred; uniform vec2 axis; uniform float gain;\n' +
        fragmentShader,
    });
  }
  const blur = shader(`
    void main(){
      vec3 c=texture2D(source,v).rgb*.227027;
      c+=(texture2D(source,v+axis*1.384615).rgb+texture2D(source,v-axis*1.384615).rgb)*.316216;
      c+=(texture2D(source,v+axis*3.230769).rgb+texture2D(source,v-axis*3.230769).rgb)*.070270;
      gl_FragColor=vec4(c,1.);
    }`);
  const combine = shader(`
    uniform sampler2D gradeA,gradeB,gradeC,gradeD;
    uniform vec4 gradeMix; uniform vec3 contrast;
    // The blue slices are laid out left-to-right. Bilinear filtering
    // handles red and green, then we interpolate the two blue neighbors.
    vec3 grade(sampler2D table,vec3 color){
      vec2 size=vec2(textureSize(table,0));
      vec3 p=clamp(color,0.,1.)*(size.y-1.);
      vec2 uv=(p.rg+.5+vec2(size.y*floor(p.b),0.))/size;
      return mix(texture2D(table,uv).rgb,texture2D(table,uv+vec2(1./size.y,0.)).rgb,fract(p.b));
    }
    void main(){
      vec4 base=texture2D(source,v);
      vec3 c=base.rgb;
      if(gain>0.){
        vec3 soft=texture2D(blurred,v).rgb;
        c=mix(c,soft,min(.18,.22*gain));
        vec3 light=soft*soft*gain*base.a;
        // Smooth shoulder keeps highlights from turning into white patches.
        c+=light*(1.-c)/max(vec3(.001),1.-c+light);
      }
      vec3 src=c;
      if(gradeMix.x>0.)c+=(grade(gradeA,src)-src)*gradeMix.x;
      if(gradeMix.y>0.)c+=(grade(gradeB,src)-src)*gradeMix.y;
      if(gradeMix.z>0.)c+=(grade(gradeC,src)-src)*gradeMix.z;
      if(gradeMix.w>0.)c+=(grade(gradeD,src)-src)*gradeMix.w;
      c*=contrast;
      gl_FragColor=vec4(c,base.a);
    }`);
  function draw(strength, lut = null) {
    const { x: w, y: h } = renderer.getDrawingBufferSize(size);
    if (!w || !h || (strength <= 0 && !lut)) return;
    if (!copy || copy.image.width !== w || copy.image.height !== h) {
      copy?.dispose();
      copy = new T.FramebufferTexture(w, h);
      copy.minFilter = copy.magFilter = T.LinearFilter;
      for (const target of targets) target.setSize(Math.ceil(w / 4), Math.ceil(h / 4));
    }
    if (blurActive && strength <= 0) for (const target of targets) target.dispose();
    blurActive = strength > 0;
    renderer.copyFramebufferToTexture(copy);
    const previous = renderer.getRenderTarget();
    try {
      quad.material = blur;
      // Two separable blur scales in the same ping-pong pair.
      const steps = strength > 0 ? (w * h > 3000000 ? 2 : 4) : 0;
      for (let i = 0; i < steps; i++) {
        blur.uniforms.source.value = i ? targets[1 - (i % 2)].texture : copy;
        const width = i < 2 ? 3 : 8;
        blur.uniforms.axis.value.set(i % 2 ? 0 : width / w, i % 2 ? width / h : 0);
        renderer.setRenderTarget(targets[i % 2]);
        renderer.render(quad, camera);
      }
      renderer.setRenderTarget(previous);
      quad.material = combine;
      combine.uniforms.source.value = copy;
      combine.uniforms.blurred.value = steps ? targets[1].texture : null;
      combine.uniforms.gradeA.value = lut?.textures[0] ?? null;
      combine.uniforms.gradeB.value = lut?.textures[1] ?? null;
      combine.uniforms.gradeC.value = lut?.textures[2] ?? null;
      combine.uniforms.gradeD.value = lut?.textures[3] ?? null;
      if (lut) combine.uniforms.gradeMix.value.copy(lut.weights);
      else combine.uniforms.gradeMix.value.setScalar(0);
      if (lut) combine.uniforms.contrast.value.copy(lut.tint);
      else combine.uniforms.contrast.value.setScalar(1);
      combine.uniforms.gain.value = strength;
      renderer.render(quad, camera);
    } finally {
      renderer.setRenderTarget(previous);
    }
  }
  function dispose() {
    copy?.dispose();
    for (const rt of targets) rt.dispose();
    blur.dispose();
    combine.dispose();
    quad.geometry.dispose();
  }
  return { draw, dispose };
}
