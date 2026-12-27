import * as T from '/three/three.module.js';

// Pixel indices follow commonM2Material.slang. Each expression supplies
// diffuse RGB, coverage (when used), then the unlit contribution.
const combiners = {
  0: ['a.rgb'],
  1: ['a.rgb', 'a.a'],
  2: ['a.rgb*b.rgb', 'b.a'],
  3: ['2.*a.rgb*b.rgb', '2.*b.a'],
  4: ['2.*a.rgb*b.rgb'],
  5: ['a.rgb*b.rgb'],
  6: ['a.rgb*b.rgb', 'a.a*b.a'],
  7: ['2.*a.rgb*b.rgb', '2.*a.a*b.a'],
  8: ['a.rgb', 'a.a+b.a', 'b.rgb'],
  9: ['2.*a.rgb*b.rgb', 'a.a'],
  10: ['a.rgb', 'a.a', 'b.rgb'],
  11: ['a.rgb*b.rgb', 'a.a'],
  12: ['mix(2.*a.rgb*b.rgb,a.rgb,a.a)'],
  13: ['a.rgb', null, 'b.rgb*b.a'],
  14: ['a.rgb', null, 'b.rgb*b.a*(1.-a.a)'],
  15: ['mix(2.*a.rgb*b.rgb,a.rgb,a.a)', null, 'c.rgb*c.a*layerWeights.y'],
  16: ['a.rgb', 'a.a', 'b.rgb*b.a'],
  17: ['a.rgb', 'a.a+b.a*dot(b.rgb,vec3(.3,.59,.11))', 'b.rgb*b.a*(1.-a.a)'],
  18: ['mix(mix(a.rgb,b.rgb,b.a),a.rgb,a.a)'],
  19: ['mix(2.*a.rgb*b.rgb,c.rgb,c.a)'],
  20: ['a.rgb', null, 'b.rgb*b.a*layerWeights.x'],
  21: ['a.rgb', 'a.a+b.a', 'b.rgb*(1.-a.a)'],
  22: ['mix(a.rgb*b.rgb,a.rgb,a.a)'],
  23: ['a.rgb', 'a.a', 'b.rgb*b.a*layerWeights.x'],
  25: ['mix(2.*a.rgb*b.rgb,a.rgb,a.a)*(1.-glowAmount)', null, 'c.rgb*glowAmount'],
  26: ['crossfade.rgb', 'crossfade.a'],
  27: ['mix(mix(2.*a.rgb*b.rgb,c.rgb,c.a),a.rgb,a.a)'],
  28: ['crossfade.rgb', 'crossfade.a*d.a'],
  29: ['mix(a.rgb,b.rgb,b.a)'],
  33: ['a.rgb', 'a.a'],
  36: ['a.rgb*b.rgb', 'a.a*b.a'],
};

function coord(index, wrap, sampler) {
  const name = 'layerCoord' + index;
  if (wrap === 3) return name;
  // Restrict sampling to texel centers on non-wrapping axes without cloning
  // a texture that another layer needs in repeat mode.
  const half = '(vec2(.5)/vec2(textureSize(' + sampler + ',0)))';
  return (
    'mix(clamp(' +
    name +
    ',' +
    half +
    ',1.-' +
    half +
    '),' +
    name +
    ',vec2(' +
    (wrap & 1) +
    ',' +
    ((wrap >> 1) & 1) +
    '))'
  );
}

export function layeredMaterial(mat, maps, fx, mode) {
  const { pixel, coords, edge } = fx;
  const recipe = combiners[pixel];
  if (!recipe) return;
  const [color, coverage, emission] = recipe;
  const layers = [null, fx.env ?? fx.overlay, fx.glow, fx.coverage];
  const matrices = fx.uvRefs?.map((ref) => (ref < 0 ? null : new T.Matrix3()));
  if (matrices) mat.userData.uvMatrices = matrices;
  const weights = new T.Vector2(1, 1);
  if ([15, 20, 23, 25, 26, 28].includes(pixel)) mat.userData.layerWeights = weights;
  const reflect = coords.includes('E');
  const mask = fx.mask !== undefined;
  const key = [pixel, coords, mode === 0, edge, mask, fx.wrap, fx.uvRefs?.map((i) => i >= 0)].join('/');
  mat.customProgramCacheKey = () => 'm2-layers/' + key;
  mat.onBeforeCompile = (s) => {
    let vertex = fx.secondUV ? 'attribute vec2 secondUV;\n' : '';
    let fragment = 'uniform vec2 layerWeights;\n',
      vary = '',
      setup = '',
      read = '';
    s.uniforms.layerWeights = { value: weights };
    if (reflect || edge) {
      setup += `
      #ifdef USE_SKINNING
      vec3 layerNormal=normalize(transformedNormal);
      #else
      vec3 layerNormal=normalize(normalMatrix*normal);
      #endif
      vec3 eyeDir=normalize(mvPosition.xyz);
      `;
      if (reflect)
        setup +=
          'vec3 sphere=reflect(eyeDir,layerNormal)+vec3(0.,0.,1.);vec2 sphereUV=.5-.5*sphere.xy/max(length(sphere),.00001);';
      if (edge) {
        vary += 'varying float layerFade;\n';
        setup +=
          'float facing=clamp(dot(-eyeDir,layerNormal),0.,1.);layerFade=clamp(2.7*facing*facing-.4,0.,1.);';
      }
    }
    for (let i = 0; i < coords.length; i++) {
      const sampler = i ? 'layerSampler' + i : 'map';
      if (i) {
        fragment += 'uniform sampler2D ' + sampler + ';\n';
        s.uniforms[sampler] = { value: maps[layers[i]] };
      }
      vary += 'varying vec2 layerCoord' + i + ';\n';
      let uv = coords[i] === 'E' ? 'sphereUV' : coords[i] === '2' ? 'secondUV' : 'uv';
      if (matrices?.[i]) {
        const matrix = 'layerMatrix' + i;
        vertex += 'uniform mat3 ' + matrix + ';\n';
        s.uniforms[matrix] = { value: matrices[i] };
        uv = '(' + matrix + '*vec3(' + uv + ',1.)).xy';
      }
      setup += 'layerCoord' + i + '=' + uv + ';\n';
      read += 'vec4 ' + 'abcd'[i] + '=texture2D(' + sampler + ',' + coord(i, fx.wrap[i], sampler) + ');\n';
    }
    if (mask) {
      fragment += 'uniform sampler2D baseMask;\n';
      s.uniforms.baseMask = { value: maps[fx.mask] };
      read += 'a.a=texture2D(baseMask,' + coord(0, fx.wrap[0], 'baseMask') + ').r;\n';
    }
    if (pixel === 25) read += 'float glowAmount=clamp(c.a*layerWeights.y,0.,1.);';
    if (pixel === 26 || pixel === 28) read += 'vec4 crossfade=mix(mix(a,b,layerWeights.x),c,layerWeights.y);';
    if (edge) read += 'diffuseColor*=layerFade;';
    read += 'diffuseColor.rgb*=' + color + ';';
    if (mode !== 0 && coverage) read += 'diffuseColor.a*=(' + coverage + ');';
    s.vertexShader =
      vertex +
      vary +
      s.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n' + setup);
    s.fragmentShader = fragment + vary + s.fragmentShader.replace('#include <map_fragment>', read);
    if (emission)
      s.fragmentShader = s.fragmentShader.replace(
        '#include <opaque_fragment>',
        'outgoingLight+=' + emission + ';\n#include <opaque_fragment>',
      );
  };
}
