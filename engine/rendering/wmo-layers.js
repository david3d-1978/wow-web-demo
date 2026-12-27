import * as T from '/three/three.module.js';

// MOMT shader numbers, not the internal pixel-shader enum. Keep gloss,
// height and vertex occlusion independent of fragment opacity.
const fourLayers = `
  vec4 weights = vec4(vSurface.rgb, max(0., 1. - dot(vSurface.rgb, vec3(1.))));
  vec4 heights = vec4(
    texture2D(height0, vMapUv).a, texture2D(height1, vLayerUV).a,
    texture2D(height2, vSurfaceUV.xy).a, texture2D(height3, vSurfaceUV.zw).a
  );
  vec4 coverage = weights * surfacePresent * max(heights, heightFloor);
  float peak = max(max(coverage.x, coverage.y), max(coverage.z, coverage.w));
  coverage *= clamp(1. + coverage - peak, 0., 1.);
  float sum = dot(coverage, vec4(1.));
  // A missing layer must not send the normalization to NaN. Sample
  // outside divergent branches so mip derivatives stay well-defined.
  coverage = sum > 0. ? coverage / sum : vec4(1., 0., 0., 0.);
  vec4 paint = texture2D(map, vMapUv) * coverage.x
             + texture2D(surface1, vLayerUV) * coverage.y
             + texture2D(surface2, vSurfaceUV.xy) * coverage.z
             + texture2D(surface3, vSurfaceUV.zw) * coverage.w;
  diffuseColor.rgb *= paint.rgb * (1. - vSurface.a);
  vec3 gloss = paint.rgb * paint.a;
`;

// In three.js vViewPosition points toward the eye. Sphere-map in view
// space, independently of the four tiled surface UV sets.
const environment = `
  vec3 ray = reflect(-normalize(vViewPosition), normalize(normal)) + vec3(0.,0.,1.);
  vec2 sphereUV = vec2(0.5) - 0.5 * ray.xy * inversesqrt(max(dot(ray,ray), 1e-6));
  outgoingLight += texture2D(wmoEnv, sphereUV).rgb * gloss;
`;

// Derive a tangent frame from the secondary UVs. Fade the offset near
// grazing angles and on degenerate UVs to avoid jumping across the atlas.
const parallax = `
  vec3 eye = normalize(vViewPosition);
  vec3 N = normalize(vNormal);
  vec3 dx = dFdx(-vViewPosition), dy = dFdy(-vViewPosition);
  vec2 du = dFdx(vLayerUV), dv = dFdy(vLayerUV);
  vec3 tx = cross(dy,N), ty = cross(N,dx);
  vec3 T = tx * du.x + ty * dv.x;
  vec3 B = tx * du.y + ty * dv.y;
  vec2 shift = vec2(dot(T,eye),dot(B,eye)) * inversesqrt(max(1e-9,max(dot(T,T),dot(B,B))));
  vec3 depthControl = sRGBTransferOETF(texture2D(depthControlMap, vLayerUV)).rgb;
  shift *= 0.25 * depthControl.r / max(0.35,abs(dot(eye,N)));
  vec4 mid = texture2D(middleLayer, vLayerUV - shift);
  vec4 back = texture2D(backLayer, vThirdUV - shift);
  vec3 deep = mix(back.rgb + mid.rgb * mid.a, detail.rgb, depthControl.g);
  glow = mix(back.rgb * back.a, detail.rgb, depthControl.b) * (1. - vPrimary);
  paint = mix(vec4(deep, detail.a), paint, vPrimary);
`;

function layerBlend(shader, detail, third, depth, masked) {
  let mix = '';
  if (detail) {
    if (shader === 6 || shader === 18)
      mix = 'paint.rgb = mix(paint.rgb, detail.rgb, detail.a * (1. - vPrimary));';
    if (shader === 7 || shader === 8) mix = 'paint = mix(detail, paint, vPrimary);';
    if (shader === 9 || shader === 12) mix = 'glow = detail.rgb * detail.a * vPrimary;';
    if (shader === 15)
      mix = `
      glow = detail.rgb * detail.a * (1. - vPrimary);
      paint.rgb = mix(detail.rgb * (1. - detail.a), paint.rgb, vPrimary);`;
    if (shader === 19) mix = 'paint.rgb *= mix(vec3(1.), 2. * detail.rgb, vPrimary);';
    if (shader === 20) mix = 'paint.rgb = mix(paint.rgb, detail.rgb, detail.a * (1. - modulate.a));';
    if (depth) mix = parallax;
  }
  if (masked) {
    // Reflection is part of the masked albedo, before lighting.
    mix = `
      vec3 metal = paint.rgb * 2. * texture2D(wmoEnv, vEnvUV).rgb;
      ${
        detail
          ? shader === 11
            ? 'metal = mix(metal, detail.rgb, detail.a * vPrimary);'
            : 'metal += detail.rgb * detail.a * vPrimary;'
          : ''
      }
      paint.rgb = mix(metal, paint.rgb, paint.a);`;
  }
  let gloss = 'paint.rgb * paint.a';
  if (shader === 1 || shader === 3) gloss = 'vec3(paint.a)';
  if (shader === 2) gloss = 'vec3(min(1.,4. * paint.r * paint.a))';
  if (shader === 8 && detail) gloss = 'vec3(detail.a * (1. - vPrimary))';
  return `
    vec4 paint = texture2D(map, vMapUv);
    float opacityMask = paint.a;
    vec3 glow = vec3(0.);
    ${detail ? 'vec4 detail = texture2D(wmoDetail, vLayerUV);' : ''}
    ${
      third
        ? 'vec4 modulate = texture2D(wmoModulate, vThirdUV);'
        : shader === 20
          ? 'vec4 modulate = vec4(.5, .5, .5, 0.);'
          : ''
    }
    ${mix}
    ${third ? 'paint.rgb *= 2. * modulate.rgb;' : ''}
    diffuseColor.rgb *= paint.rgb;
    ${[3, 5, 17, 22].includes(shader) ? '' : 'diffuseColor.a *= opacityMask;'}
    vec3 gloss = ${gloss};
  `;
}

// Keep highlights tied to the first scene light. No constant "metal tint"
// on zero-alpha stone, and no direct sunlight through indoor walls.
const highlight = `
  #if NUM_DIR_LIGHTS > 0
    vec3 halfDir = normalize(directionalLights[0].direction + normalize(vViewPosition));
    float shine = pow(max(0., dot(halfDir,normal)),32.);
    outgoingLight += directionalLights[0].color * shine * gloss * 0.18;
  #endif
`;

export function scrollWmo(mat, fx) {
  const compile = mat.onBeforeCompile;
  const key = mat.customProgramCacheKey();
  mat.customProgramCacheKey = () => key + '-scroll';
  const speed = new T.Vector4(...fx.wmoScroll);
  const offset = { value: new T.Vector4() };
  mat.onBeforeRender = () => {
    const t = performance.now() * 0.001;
    offset.value.copy(speed).multiplyScalar(t);
  };
  mat.onBeforeCompile = (s, renderer) => {
    compile.call(mat, s, renderer);
    s.uniforms.uvScroll = offset;
    // Parallax keeps the first UV static and scrolls the third in its place.
    const primary = fx.wmo === 22 ? '' : '\nvMapUv += fract(uvScroll.xy);';
    const third = fx.wmo === 22 ? ' + fract(uvScroll.xy)' : '';
    s.vertexShader =
      'uniform vec4 uvScroll;\n' +
      s.vertexShader
        .replace('#include <uv_vertex>', '#include <uv_vertex>' + primary)
        .replace('vLayerUV = layerUV;', 'vLayerUV = layerUV + fract(uvScroll.zw);')
        .replace('vLayer=vec3(layerUV,', 'vLayer=vec3(layerUV + fract(uvScroll.zw),')
        .replace('vThirdUV = surfaceUV3;', 'vThirdUV = surfaceUV3' + third + ';');
  };
}

export function wmoMaterial(mat, maps, fx, baked) {
  const modern = fx.wmo === 23;
  const detail = fx.detail != null;
  const third = fx.modulation != null;
  const depth = detail && !fx.unlit && !!fx.depthLayers?.every((i) => i != null);
  const masked = [11, 17].includes(fx.wmo) && fx.reflection != null;
  const reflect = !masked && fx.reflection != null && !fx.unlit;
  const specular = !fx.unlit && [1, 2, 8].includes(fx.wmo);
  const compile = mat.onBeforeCompile;
  mat.customProgramCacheKey = () =>
    ['wmo', fx.wmo, baked, reflect, fx.unlit, detail, third, depth, masked].join('/');
  mat.onBeforeCompile = (s, renderer) => {
    compile.call(mat, s, renderer);
    const bind = (name, slot) => (s.uniforms[name] = { value: maps[slot] ?? null });
    let attributes = '',
      varyings = '',
      vertex = '',
      samplers = '';
    if (modern || detail) {
      attributes += 'attribute vec2 layerUV;\n';
      varyings += 'varying vec2 vLayerUV;\n';
      vertex +=
        fx.wmo === 8 ? 'vLayerUV = (modelViewMatrix*vec4(position,1.)).xy*.24;\n' : 'vLayerUV = layerUV;\n';
    }
    if (modern) {
      attributes += 'attribute vec2 surfaceUV3, surfaceUV4; attribute vec4 surfaceWeights;\n';
      varyings += 'varying vec4 vSurfaceUV, vSurface;\n';
      vertex += 'vSurfaceUV = vec4(surfaceUV3, surfaceUV4); vSurface = surfaceWeights.bgra;\n';
      samplers += `
        uniform sampler2D surface1, surface2, surface3, height0, height1, height2, height3;
        uniform vec4 surfacePresent, heightFloor;
      `;
      for (let i = 0; i < 4; i++) {
        if (i) bind('surface' + i, fx.surfaces[i]);
        bind('height' + i, fx.heights[i]);
      }
      s.uniforms.surfacePresent = { value: new T.Vector4(...fx.surfaces.map((id) => (id == null ? 0 : 1))) };
      s.uniforms.heightFloor = { value: new T.Vector4(...fx.heights.map((id) => (id == null ? 1 : 0.004))) };
    } else if (detail) {
      attributes += 'attribute float layerWeight;\n';
      varyings += 'varying float vPrimary;\n';
      vertex += 'vPrimary = layerWeight;\n';
      samplers += 'uniform sampler2D wmoDetail;\n';
      bind('wmoDetail', fx.detail);
    }
    if (third || depth) {
      attributes += 'attribute vec2 surfaceUV3;\n';
      varyings += 'varying vec2 vThirdUV;\n';
      vertex += 'vThirdUV = surfaceUV3;\n';
    }
    if (third) {
      samplers += 'uniform sampler2D wmoModulate;\n';
      bind('wmoModulate', fx.modulation);
    }
    if (depth) {
      samplers += 'uniform sampler2D middleLayer, backLayer, depthControlMap;\n';
      ['middleLayer', 'backLayer', 'depthControlMap'].forEach((name, i) => bind(name, fx.depthLayers[i]));
    }
    if (masked) {
      varyings += 'varying vec2 vEnvUV;\n';
      vertex += `
        vec3 R = reflect(normalize((modelViewMatrix*vec4(position,1.)).xyz),normalize(normalMatrix*normal));
        vEnvUV = vec2(.5) - .5 * R.xy * inversesqrt(max(1e-6, 2.+2.*R.z));
      `;
    }
    if (reflect || masked) {
      samplers += 'uniform sampler2D wmoEnv;\n';
      bind('wmoEnv', fx.reflection);
    }
    s.vertexShader =
      attributes +
      varyings +
      s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + vertex);
    // Insert after baked/direct diffuse lighting and before fog and sRGB output.
    s.fragmentShader =
      samplers +
      varyings +
      s.fragmentShader
        .replace(
          '#include <map_fragment>',
          modern ? fourLayers : layerBlend(fx.wmo, detail, third, depth, masked),
        )
        .replace(
          '#include <opaque_fragment>',
          `
        ${reflect ? environment : ''}
        ${specular ? (baked ? 'gloss *= vBaked.a;' : '') + highlight : ''}
        ${!modern && !fx.unlit ? 'outgoingLight += glow;' : ''}
        #include <opaque_fragment>
      `,
        );
  };
}
