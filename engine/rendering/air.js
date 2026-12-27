import * as T from '/three/three.module.js';

// A page draws one environment at a time. Streamed batches share the same
// small uniform block. The regular Three fog still closes the streaming edge.
const uniform = (value) => ({ value });
export const air = {
  shafts: uniform(null),
  paneMap: uniform(null),
  paneClip: uniform(new T.Matrix4()),
  beam:uniform(new T.Vector4()),
  airGrid: uniform(new T.Vector4()),
  airVolume: uniform(null),
  airLayer: uniform(new T.Vector4()), // height, falloff, low & high extinction
  airSun: uniform(new T.Vector4()), // direction, cutoff
  airTint: uniform(new T.Color()),
  airEnd: uniform(new T.Color()),
  airLight: uniform(new T.Color()),
  airParams: uniform(new T.Vector4()), // strength, far tint distance, exposure, near bias
};
export function clearAir() {
  air.beam.value.w=0;
  air.airParams.value.z = 0;
  air.airVolume.value = null;
}

export function updateAir(frame, u, origin, amount, cloud, far, near) {
  const density = frame[20] || 3;
  const altitudeDensity = frame[23] || density * 0.4;
  air.airLayer.value.set(
    frame[21] - origin,
    T.MathUtils.clamp(frame[22] || 0.003, 0.0002, 0.05),
    T.MathUtils.clamp(density, 0, 16) * 0.00048,
    T.MathUtils.clamp(altitudeDensity, 0, 16) * 0.00048,
  );
  const dir = u.sunDir.value;
  air.airSun.value.set(dir.x, dir.y, dir.z, T.MathUtils.clamp(frame[24] || 0.85, 0, 0.995));
  air.airParams.value.set(
    Math.min(1, frame[27]) * u.daylight.value * (1 - cloud),
    Math.max(far, frame[26]),
    amount,
    Math.min(near * 0.4, frame[9]),
  );
  const setColor = (target, src) =>
    target.value
      .copy(src.r + src.g + src.b > 0 ? src : u.horizon.value)
      .lerp(u.horizon.value, 0.32 + 0.58 * cloud)
      .convertLinearToSRGB();
  setColor(air.airTint, frame[19]);
  setColor(air.airEnd, frame[17]);
  setColor(air.airLight, frame[18]);
}

// The atlas contains path-integrated direct, indirect and total extinction.
// Clamp within each slice to avoid linear filtering across tile boundaries.
const vertex = `
#ifdef USE_FOG
  vAir=(vec4(mvPosition.xyz,0.)*viewMatrix).xyz;
#endif
`;
const fragment = `
#ifdef USE_FOG
  if(airParams.z>0.) {
    float r=length(vAir);
    float depth=max(0.,vFogDepth-airParams.w);
    vec2 halfCell=2./vec2(textureSize(airVolume,0));
    vec2 pixel=clamp(gl_FragCoord.xy*airGrid.xy,halfCell,1.-halfCell);
    float slice=clamp(sqrt(depth/airGrid.z)*16.,0.,16.);
    float lo=max(0.,floor(slice)-1.);
    float hi=min(15.,floor(slice));
    vec2 u0=(pixel+vec2(mod(lo,4.),floor(lo*.25)))*.25;
    vec2 u1=(pixel+vec2(mod(hi,4.),floor(hi*.25)))*.25;
    vec3 path=mix(texture2D(airVolume,u0).rgb,texture2D(airVolume,u1).rgb,fract(slice));
    path*=min(1.,slice);
    float toSun=dot(vAir/max(r,.001),airSun.xyz);
    float sun=clamp((toSun-airSun.w)/(1.-airSun.w),0.,1.);
    float farMix=clamp(r/airParams.y,0.,1.);
    float high=1.-exp(-max(0.,(cameraPosition.z+vAir.z*.5-airLayer.x)*airLayer.y));
    vec3 haze=mix(fogColor,airTint,.55*high);
    haze=mix(haze,airEnd,farMix*farMix*farMix);
    vec3 direct=mix(haze,airLight,sun*sun*sun*airParams.x);
    vec3 indirect=mix(haze,airLight,.18*airParams.x);
    vec3 scattered=haze*path.b*.32+(direct*path.r+indirect*path.g)*.68;
    gl_FragColor.rgb+=airParams.z*(scattered-gl_FragColor.rgb*path.b);
    if(beam.w>.001){
      float z=clamp(vFogDepth,0.,24.);
      vec2 inset=vec2(1.5,1.)/vec2(textureSize(shafts,0));
      vec2 uv=clamp(gl_FragCoord.xy*airGrid.xy,inset,1.-inset);
      float i=max(0.,floor(z)-1.);
      float j=min(23.,floor(z));
      vec2 tiles=vec2(3.,2.);
      float ti=floor(i*.25),tj=floor(j*.25);
      float a=texture2D(shafts,(uv+vec2(mod(ti,3.),floor(ti/3.)))/tiles)[int(mod(i,4.))];
      float b=texture2D(shafts,(uv+vec2(mod(tj,3.),floor(tj/3.)))/tiles)[int(mod(j,4.))];
      float shaft=mix(a,b,fract(z))*min(1.,z);
      vec3 projected=(paneClip*vec4(cameraPosition+vAir,1.)).xyz;
      // Filter the four visibility tests, not the packed depths. This keeps
      // the projected window lattice smooth even on a sloping receiver.
      vec2 dims=vec2(textureSize(paneMap,0));
      vec2 texel=clamp(projected.xy*dims-.5,vec2(0.),dims-1.001);
      float spot=0.;
      for(int k=0;k<4;k++){
        vec2 offset=vec2(k%2,k/2);
        vec4 aperture=texelFetch(paneMap,ivec2(floor(texel)+offset),0);
        float gap=abs(projected.z-dot(aperture.ba,vec2(1.,1./255.)))*96.;
        vec2 weight=1.-abs(offset-fract(texel));
        spot+=weight.x*weight.y*(1.-smoothstep(.05,.22,gap))*aperture.r;
      }
      float phase=.88+.4*pow(max(0.,toSun),4.);
      vec3 radiance=beam.rgb*beam.w*(spot*.45+shaft*phase*1.32);
      gl_FragColor.rgb+=radiance*(1.-.6*gl_FragColor.rgb);
    }
  }
#endif
`;
export function airMaterial(mat) {
  if (!mat.fog || mat.blending === T.AdditiveBlending || mat.blending === T.CustomBlending) return mat;
  const compile = mat.onBeforeCompile;
  const key =
    mat.customProgramCacheKey() +
    (mat.onBeforeCompile === T.Material.prototype.onBeforeCompile ? '-air' : '');
  mat.customProgramCacheKey = () => key;
  mat.onBeforeCompile = (s, renderer) => {
    compile.call(mat, s, renderer);
    Object.assign(s.uniforms, air);
    s.vertexShader =
      'varying vec3 vAir;\n' +
      s.vertexShader.replace('#include <fog_vertex>', vertex + '\n#include <fog_vertex>');
    s.fragmentShader =
      'uniform sampler2D shafts,paneMap; uniform mat4 paneClip; uniform vec4 beam; varying vec3 vAir; uniform vec4 airLayer,airSun,airParams,airGrid; uniform sampler2D airVolume; uniform vec3 airTint,airEnd,airLight;\n' +
      s.fragmentShader.replace('#include <fog_fragment>', fragment + '\n#include <fog_fragment>');
  };
  return mat;
}
