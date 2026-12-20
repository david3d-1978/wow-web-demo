import * as T from '/three/three.module.js';

// Track keys store time followed by one or more components.
export function sample(keys, t, c = 1, fallback = 1, step = false) {
  if (!keys?.length) return fallback;
  let i = 0;
  while (i + 1 < keys.length && keys[i + 1][0] <= t) i++;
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

export function material(maps, tex, mode, fx, ambient, cast) {
  const flags = fx.flags ?? 4;
  const unlit = fx.unlit || cast;
  const Type = unlit ? T.MeshBasicMaterial : T.MeshLambertMaterial;
  const alpha = mode < 2 && (fx.opacity || fx.weight) ? 2 : mode;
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
      s.uniforms.indoorAmbient = { value: new T.Vector3(...ambient) };
      s.vertexShader =
        'attribute vec4 baked; varying vec4 vBaked;\n' +
        s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvBaked=baked;');
      const lightChunk = T.ShaderChunk.lights_fragment_begin.replace(
        'getDirectionalLightInfo( directionalLight, directLight );',
        'getDirectionalLightInfo( directionalLight, directLight ); directLight.color *= vBaked.a;',
      );
      s.fragmentShader =
        'varying vec4 vBaked; uniform vec3 indoorAmbient;\n' +
        s.fragmentShader.replace('#include <lights_fragment_begin>', lightChunk).replace(
          '#include <opaque_fragment>',
          `
          vec3 inside = diffuseColor.rgb * (indoorAmbient + vBaked.rgb * 1.85);
          outgoingLight = reflectedLight.directDiffuse + mix(inside,reflectedLight.indirectDiffuse+diffuseColor.rgb*vBaked.rgb,vBaked.a);
          #include <opaque_fragment>`,
        );
    };
  } else if (fx.env !== undefined && !unlit) {
    const mod = fx.shader === 32768 || fx.shader === 14;
    mat.customProgramCacheKey = () => 'm2-reflection-' + fx.shader;
    mat.onBeforeCompile = (s) => {
      s.uniforms.envLayer = { value: maps[fx.env] };
      s.uniforms.glossMask = { value: maps[fx.mask] };
      s.fragmentShader =
        'uniform sampler2D envLayer,glossMask;\n' +
        s.fragmentShader.replace(
          '#include <opaque_fragment>',
          `
        vec3 r=reflect(-normalize(vViewPosition),normal);
        vec4 metal=texture2D(envLayer,vec2(0.5)+vec2(0.5,-0.5)*r.xy);
        float mask=texture2D(glossMask,vMapUv).r;
        ${mod ? 'outgoingLight*=mix(vec3(1.),metal.rgb*2.,mask);' : 'outgoingLight+=metal.rgb*metal.a*mask;'}
        #include <opaque_fragment>`,
        );
    };
  }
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
  return mat;
}

// Keep a fixed light count so walking between buildings never recompiles
// all shaders. The tavern has no MOLT lights: use the actual fire locations.
export function localLights(scene, sources = []) {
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
    if (id === '198291') add(matrix, [0, 0, -0.45], 0xffc373, 6, 6, true);
  }
  function update(cam, clock) {
    for (const src of sources) {
      if (src.bone) src.position.copy(src.offset).applyMatrix4(src.bone.matrixWorld);
      src.d = src.position.distanceToSquared(cam.position);
    }
    sources.sort((a, b) => a.d - b.d);
    pool.forEach((light, i) => {
      const s = sources[i];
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
      light.intensity = s.intensity * pulse * Math.min(1, (400 - s.d) / 140);
    });
  }
  return { add, doodad, update, pool, sources };
}
