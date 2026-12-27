import { airMaterial } from './air.js';
import * as T from '/three/three.module.js';
import { wmoMaterial, scrollWmo } from './wmo-layers.js';
import { layeredMaterial } from './m2-layers.js';

// Shared by streamed WMO batches. No material churn at dusk.
export const darkness = { value: 0 };

// Short particle ramps are common. Baked UV and color tracks can have
// hundreds of keys, so narrow those to a small interval before scanning.
export function keyIndex(keys, t) {
  let i = 0, end = keys.length;
  while (end - i > 12) {
    const mid = (i + end) >>> 1;
    if (keys[mid][0] <= t) i = mid;
    else end = mid;
  }
  while (i + 1 < end && keys[i + 1][0] <= t) i++;
  return i;
}

// Track keys store time followed by one or more components.
export function sample(keys, t, c = 1, fallback = 1, step = false) {
  if (!keys?.length) return fallback;
  const i = keyIndex(keys, t);
  const a = keys[i],
    b = keys[i + 1];
  if (!b || step || t <= a[0]) return a[c];
  return a[c] + ((b[c] - a[c]) * (t - a[0])) / (b[0] - a[0]);
}

// M2BlendingModeToEGxBlendEnum, shared with particle emitters.
export function blending(mode) {
  if (mode <= 2) return { blending: T.NormalBlending };
  const factors = {
    3: [T.OneFactor, T.OneFactor],
    4: [T.SrcAlphaFactor, T.OneFactor],
    5: [T.DstColorFactor, T.ZeroFactor],
    6: [T.DstColorFactor, T.SrcColorFactor],
    7: [T.OneFactor, T.OneMinusSrcAlphaFactor],
  };
  const [blendSrc, blendDst] = factors[mode] ?? factors[4];
  return {
    blending: T.CustomBlending,
    blendSrc,
    blendDst,
    blendSrcAlpha: mode === 7 ? T.OneFactor : T.ZeroFactor,
    blendDstAlpha: mode === 7 ? T.OneMinusSrcAlphaFactor : T.OneFactor,
  };
}

// Three forces opaque fragment alpha to 1. Preserve fractional M2 opacity
// without moving constant or strictly on/off geosets to the transparent queue.
function fades(track) {
  if (!track) return false;
  const fractional = (keys) =>
    keys.some(([, a]) => a > 0 && a < 1) || (!track.step && keys.some(([, a]) => a !== keys[0][1]));
  return track.keys ? fractional(track.keys) : Object.values(track.by).some(fractional);
}

export function material(maps, tex, mode, fx, ambient, cast) {
  const flags = fx.flags ?? 4;
  const unlit = fx.unlit || cast;
  const Type = unlit ? T.MeshBasicMaterial : T.MeshLambertMaterial;
  const tracks = fx.effectTracks;
  const alpha = mode < 2 && (fades(tracks?.alpha) || fades(tracks?.weight)) ? 2 : mode;
  const mat = new Type({
    map: maps[tex],
    side: flags & 4 ? T.DoubleSide : T.FrontSide,
    fog: !(flags & 2),
    depthTest: !(flags & 8),
    depthWrite: !(flags & 16) && alpha < 2,
    transparent: alpha >= 2,
    alphaTest: mode === 1 ? 0.5 : 0,
    ...blending(alpha),
  });
  if (ambient && !unlit) {
    // MOHD ambient and MOCV baked light. Only portal vertices interpolate
    // between the indoor lighting and outdoor sky / shadowed sun.
    mat.customProgramCacheKey = () => 'wmo-light';
    mat.onBeforeCompile = (s) => {
      const color = (i) => new T.Vector3().fromArray(ambient, ambient.length === 9 ? i * 3 : 0);
      s.uniforms.indoorAmbient = { value: color(0) };
      s.uniforms.indoorHorizon = { value: color(1) };
      s.uniforms.indoorGround = { value: color(2) };
      s.vertexShader =
        'attribute vec4 baked; varying vec4 vBaked;\n' +
        s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvBaked=baked;');
      const lightChunk = T.ShaderChunk.lights_fragment_begin.replace(
        'getDirectionalLightInfo( directionalLight, directLight );',
        'getDirectionalLightInfo( directionalLight, directLight ); directLight.color *= vBaked.a;',
      );
      s.fragmentShader =
        'varying vec4 vBaked; uniform vec3 indoorAmbient, indoorHorizon, indoorGround;\n' +
        s.fragmentShader.replace('#include <lights_fragment_begin>', lightChunk).replace(
          '#include <opaque_fragment>',
          `
          float up = inverseTransformDirection(normal, viewMatrix).z;
          vec3 roomLight = mix(indoorHorizon, up > 0.0 ? indoorAmbient : indoorGround, abs(up));
          vec3 inside = diffuseColor.rgb * (roomLight + vBaked.rgb * 1.85);
          outgoingLight = reflectedLight.directDiffuse + mix(inside,reflectedLight.indirectDiffuse+diffuseColor.rgb*vBaked.rgb,vBaked.a);
          #include <opaque_fragment>`,
        );
    };
  } else if (fx.pixel !== undefined) {
    layeredMaterial(mat, maps, fx, mode);
  } else if (fx.env !== undefined && !unlit) {
    const retainDiffuse = [32768, 32771, 32785].includes(fx.shader);
    const mod = retainDiffuse || fx.shader === 14;
    const glow = fx.glow !== undefined;
    mat.customProgramCacheKey = () => 'm2-reflection-' + fx.shader + (glow ? '-glow' : '');
    mat.onBeforeCompile = (s) => {
      s.uniforms.envLayer = { value: maps[fx.env] };
      if (fx.shader !== 14) s.uniforms.glossMask = { value: maps[fx.mask] };
      if (glow) s.uniforms.glowLayer = { value: maps[fx.glow] };
      s.fragmentShader =
        (glow ? 'uniform sampler2D glowLayer;\n' : '') +
        'uniform sampler2D envLayer,glossMask;\n' +
        s.fragmentShader.replace(
          '#include <opaque_fragment>',
          `
        vec3 r=reflect(-normalize(vViewPosition),normal);
        vec4 metal=texture2D(envLayer,vec2(0.5)+vec2(0.5,-0.5)*r.xy);
        // Legacy Opaque_Mod2xNA (14) applies the reflection to the full base.
        float mask=${fx.shader === 14 ? '1.0' : 'texture2D(glossMask,vMapUv).r'};
        ${retainDiffuse ? 'mask=1.-mask;' : ''}
        ${fx.shader === 32777 ? '' : mod ? 'outgoingLight*=mix(vec3(1.),metal.rgb*2.,mask);' : 'outgoingLight+=metal.rgb*metal.a*mask;'}
        ${glow ? 'vec4 glow=texture2D(glowLayer,vMapUv);' : ''}
        ${
          !glow
            ? ''
            : fx.shader === 32777
              ? 'outgoingLight*=mix(metal.rgb*2.,glow.rgb,glow.a);'
              : fx.shader === 32785
                ? 'outgoingLight=mix(outgoingLight,glow.rgb,glow.a);'
                : 'outgoingLight+=glow.rgb*glow.a;'
        }
        #include <opaque_fragment>`,
        );
    };
  }
  if (fx.wmo !== undefined) wmoMaterial(mat, maps, fx, !!ambient);
  if (fx.layer !== undefined) {
    const compile = mat.onBeforeCompile;
    mat.customProgramCacheKey = () => (ambient ? 'wmo-light-layer' : 'wmo-layer');
    mat.onBeforeCompile = (s, renderer) => {
      compile.call(mat, s, renderer);
      s.uniforms.layerMap = { value: maps[fx.layer] };
      s.vertexShader =
        'attribute vec2 layerUV; attribute float layerWeight; varying vec3 vLayer;\n' +
        s.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvLayer=vec3(layerUV,layerWeight);',
        );
      s.fragmentShader =
        'uniform sampler2D layerMap; varying vec3 vLayer;\n' +
        s.fragmentShader.replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          diffuseColor.rgb = mix(texture2D(layerMap, vLayer.xy).rgb, diffuseColor.rgb, vLayer.z);`,
        );
    };
  }
  if (fx.wmoScroll) scrollWmo(mat, fx);
  if (fx.window) {
    mat.userData.window = true;
    const compile = mat.onBeforeCompile,
      key = mat.customProgramCacheKey();
    mat.customProgramCacheKey = () => key + '-glass';
    mat.onBeforeCompile = (s, renderer) => {
      compile.call(mat, s, renderer);
      s.uniforms.nightGlow = darkness;
      s.fragmentShader =
        'uniform float nightGlow;\n' +
        s.fragmentShader.replace(
          '#include <opaque_fragment>',
          `float pane = smoothstep(.055,.34,dot(diffuseColor.rgb,vec3(.32,.55,.13)));
         outgoingLight += nightGlow * pane * (diffuseColor.rgb * vec3(1.35,.91,.55) + vec3(.24,.092,.012));
         #include <opaque_fragment>`,
        );
    };
  }
  const layers = [fx.env, fx.overlay, fx.glow, fx.mask, fx.layer, fx.coverage, fx.detail, fx.reflection, fx.modulation, ...(fx.depthLayers ?? []),
    ...(fx.surfaces ?? []), ...(fx.heights ?? [])].filter((id) => id != null);
  if (layers.length) mat.userData.layers = layers.map((id) => maps[id]);
  return airMaterial(mat);
}

// Local flame / glass centers in the client M2 coordinate system.
const fixtures = {
  189825: [0.09, 0.96, 2.86],
  198303: [0.09, 0.96, 2.86],
  368829: [-0.24, 0.03, 4.32],
  190613: [0, 0, 3.2],
  190614: [0, 0, 3.3],
  198327: [0, 0, 0.44],
  198328: [0, 0, 0.44],
  198292: [0, 0, -0.45],
  197440: [0, 0, 1.05],
  197436: [0.01, -0.26, 0.43],
  197437: [0.04, -0.08, 0.68],
  199815: [0, 0, 2.12],
  199820: [0, 0, 2],
  199823: [-0.19, 0, 0.25],
};

// Distant fixtures keep their halos even outside the point-light pool.
function lampHalos(scene, shade) {
  const positions = new T.BufferAttribute(new Float32Array(128 * 3), 3).setUsage(T.DynamicDrawUsage);
  const g = new T.BufferGeometry();
  g.setAttribute('position', positions);
  const points = new T.Points(
    g,
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      uniforms: { night: shade },
      vertexShader: `
      varying float falloff;
      void main(){
        vec4 p=modelViewMatrix*vec4(position,1.);
        falloff=(1.-smoothstep(58.,100.,-p.z))*smoothstep(.3,2.,-p.z);
        gl_Position=projectionMatrix*p;
        gl_PointSize=clamp(1120./max(.5,-p.z),6.,144.);
      }`,
      fragmentShader: `
      varying float falloff;
      uniform float night;
      void main(){
        float r=length(gl_PointCoord-.5)*2.;
        gl_FragColor=vec4(1.,.65,.19,falloff*night*(.36*exp(-5.*r*r)+.44*exp(-80.*r*r)));
      }`,
    }),
  );
  points.frustumCulled = false;
  scene.add(points);
  return (near) => {
    let n = 0;
    if (shade.value > 0.02)
      for (const s of near) {
        if (!s.fixture) continue;
        s.position.toArray(positions.array, n++ * 3);
        if (n === positions.count) break;
      }
    points.visible = n > 0;
    if (n) {
      positions.needsUpdate = true;
      g.setDrawRange(0, n);
    }
  };
}

// Keep a fixed light count so walking between buildings never recompiles
// all shaders. The tavern has no MOLT lights: use the actual fire locations.
export function localLights(scene, sources = [], shade = darkness) {
  const halos = scene && lampHalos(scene, shade),
    near = [];
  const pool = Array.from({ length: scene ? 4 : 0 }, () => {
    const light = new T.PointLight(0xffb462, 0, 7, 2);
    scene.add(light);
    return light;
  });
  function add(matrix, point, color, intensity, radius, flicker = false) {
    sources.push({
      position: new T.Vector3(...point).applyMatrix4(matrix),
      color: new T.Color(color),
      intensity,
      radius,
      flicker,
      phase: sources.length * 2.39,
    });
  }
  function doodad(id, obj, matrix, rig) {
    if (fixtures[id] && !obj.lamps?.length) {
      add(matrix, fixtures[id], 0xffb45a, 16, 10, true);
      sources.at(-1).fixture = true;
    }
    for (const lamp of obj.lamps ?? []) {
      add(matrix, lamp.position, 0xffffff, 1, 1);
      const bone = rig?.bones[lamp.bone];
      const offset = new T.Vector3(...lamp.position);
      if (bone) offset.sub(new T.Vector3().fromArray(obj.bones[lamp.bone], 1));
      Object.assign(sources.at(-1), { lamp, offset, bone });
    }
    if (id === '198076' || id === '190890') {
      const center = new T.Vector3();
      for (const e of obj.emitters) center.add(new T.Vector3(...e.position));
      center.divideScalar(obj.emitters.length);
      const large = id === '190890';
      add(matrix, center.toArray(), 0xffb363, large ? 14 : 4.5, large ? 9 : 5.8, true);
    }
    if (['199806', '199807', '199808', '199401'].includes(id) && obj.emitters?.length)
      add(matrix, obj.emitters[0].position, 0xffb363, 2.2, 4, true);
    if (id === '198291') add(matrix, [0, 0, 0.53], 0xffc373, 6, 6, true);
  }
  function update(cam, clock) {
    near.length = 0;
    for (const src of sources) {
      if (src.bone) src.position.copy(src.offset).applyMatrix4(src.bone.matrixWorld);
      src.d = src.position.distanceToSquared(cam.position);
      if (src.d < 400 || (src.fixture && shade.value > 0.02 && src.d < 10000)) near.push(src);
    }
    near.sort((a, b) => a.d - b.d);
    halos?.(near);
    pool.forEach((light, i) => {
      const s = near[i];
      if (!s || s.d > 400) {
        light.intensity = 0;
        return;
      }
      light.position.copy(s.position);
      if (s.lamp) {
        const { color, intensity, radius, enabled } = s.lamp;
        const value = (track, c = 1, fallback = 1) =>
          sample(track?.[1], clock % (track?.[0] || 1), c, fallback, track === enabled);
        s.color.setRGB(value(color), value(color, 2), value(color, 3));
        s.radius = Math.max(0.1, value(radius, 1, 3));
        s.intensity = value(enabled) ? value(intensity) : 0;
      }
      light.color.copy(s.color);
      light.distance = s.radius;
      const pulse = s.flicker
        ? 1 + 0.07 * Math.sin(clock * 9 + s.phase) + 0.04 * Math.sin(clock * 17 + s.phase)
        : 1;
      light.intensity =
        s.intensity *
        pulse *
        Math.min(1, (400 - s.d) / 140) *
        (s.fixture ? 0.12 + 1.8 * shade.value : 1 + 0.55 * shade.value);
    });
  }
  return { add, doodad, update, pool, sources };
}
