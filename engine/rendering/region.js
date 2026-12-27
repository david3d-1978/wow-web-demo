import * as T from '/three/three.module.js';
import { assetPack } from './renderer.js';
import { meshEffects } from '../animation/model-effects.js';
import { layerBank } from './transitions.js';
import { daylight } from './daylight.js';
import { fogVolume } from './volume.js';
import { air, clearAir, updateAir } from './air.js';
import { glowPass } from './glow.js';

const fallback = [
  [0, 0x485580, 0x414b70, 0x02051b, 0x0a1428, 0x142035, 0x252438, 320, 0.3, 0],
  [720, 0xffb984, 0xb0a3b2, 0x382449, 0xc26a56, 0xc98376, 0x817462, 360, 0.3, 0],
  [1440, 0xffe7ba, 0xc9def8, 0x236bbd, 0x83b7da, 0xa6c8d2, 0x99887c, 460, 0.32, 0],
  [2160, 0xffb984, 0xb0a3b2, 0x382449, 0xc26a56, 0xc98376, 0x817462, 360, 0.3, 0],
];

const colorFields = [1, 2, 3, 4, 5, 6, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19];
const scalars = [7, 8, 9, 20, 21, 22, 23, 24, 25, 26, 27];
// Zero is a missing distance in modern LightData. Mixing it literally
// would pull the far plane through the player when a classic zone loads.
function scalar(row, j) {
  if (j === 7) return row[j] > 10 ? row[j] : 650;
  if (j === 8) return row[j] || 0.32;
  if (j === 20) return row[j] || 3;
  if (j === 22) return row[j] || 0.003;
  if (j === 23) return row[j] || (row[20] || 3) * 0.4;
  if (j === 24) return row[j] || 0.85;
  return row[j] ?? 0;
}
function frame() {
  const out = new Array(28).fill(0);
  for (const j of colorFields) out[j] = new T.Color();
  return out;
}

// LightData uses half-minute ticks, including a segment across midnight.
// Grade identifiers are discrete. Interpolate their results, never their IDs.
function track(keys, tick, out) {
  let i = 0;
  while (i < keys.length && tick >= keys[i][0]) i++;
  const a = keys[i - 1] ?? keys.at(-1),
    b = keys[i] ?? keys[0];
  const t = (tick - a[0] + (i ? 0 : 2880)) / (b[0] - a[0] + (i && i < keys.length ? 0 : 2880));
  for (const j of colorFields) {
    const n = a[j],
      m = b[j];
    const component = (shift) => T.MathUtils.lerp((n >> shift) & 255, (m >> shift) & 255, t) / 255;
    out[j].setRGB(component(16), component(8), component(0));
  }
  for (const j of scalars) out[j] = T.MathUtils.lerp(scalar(a, j), scalar(b, j), t);
  out.grade = [a[28] || a[29], b[28] || b[29], t];
}
function mix(a, b, t) {
  for (const j of colorFields) a[j].lerp(b[j], t);
  for (const j of scalars) a[j] = T.MathUtils.lerp(a[j], b[j], t);
  if (t > 0.5 && (b.grade[0] || b.grade[1])) a.grade = b.grade;
}

async function skyModel(bytes, signal) {
  const header = new DataView(bytes).getUint32(0, true);
  const { model, period, length, sizes } = JSON.parse(
    new TextDecoder().decode(new Uint8Array(bytes, 4, header)),
  );
  const data = bytes.slice(4 + header, 4 + header + length);
  let start = 4 + header + length;
  const textures = [];
  let mesh, pack;
  function dispose() {
    mesh?.removeFromParent();
    mesh?.geometry.dispose();
    pack?.materials.forEach((mat) => mat.dispose());
    for (const tex of textures) {
      tex.image.close();
      tex.dispose();
    }
  }
  try {
    for (const size of sizes) {
      signal.throwIfAborted();
      const bitmap = await createImageBitmap(
        new Blob([new Uint8Array(bytes, start, size)], { type: 'image/webp' }),
        { premultiplyAlpha: 'none', colorSpaceConversion: 'none' },
      );
      start += size;
      const tex = new T.Texture(bitmap);
      tex.flipY = false;
      tex.wrapS = tex.wrapT = T.RepeatWrapping;
      tex.colorSpace = T.SRGBColorSpace;
      tex.needsUpdate = true;
      textures.push(tex);
    }
    signal.throwIfAborted();
    pack = assetPack(null, {}, data, textures);
    mesh = new T.Mesh(...pack.geometry(model));
    const advance = meshEffects(model, mesh);
    mesh.frustumCulled = false;
    mesh.renderOrder = -900;
    mesh.visible = false;
    const opacity = { value: 0 };
    mesh.geometry.computeBoundingSphere();
    const extent = mesh.geometry.boundingSphere;
    const scale = 0.84 / Math.max(0.001, extent.radius + extent.center.length());
    // Draw M2 layers behind all world geometry, in original SKIN batch order.
    for (const mat of pack.materials.values()) {
      mat.transparent = true;
      mat.side = T.DoubleSide;
      mat.forceSinglePass = true;
      mat.fog = false;
      mat.depthWrite = false;
      const compile = mat.onBeforeCompile,
        key = mat.customProgramCacheKey();
      mat.customProgramCacheKey = () => key + '/sky';
      mat.onBeforeCompile = (s, r) => {
        compile.call(mat, s, r);
        s.uniforms.skyWeight = opacity;
        let fade = 'gl_FragColor.a*=skyWeight;';
        if (mat.blending === T.CustomBlending) {
          if (mat.blendSrc === T.OneFactor) fade += 'gl_FragColor.rgb*=skyWeight;';
          if (mat.blendSrc === T.DstColorFactor)
            fade +=
              'gl_FragColor.rgb=mix(vec3(' +
              (mat.blendDst === T.ZeroFactor ? '1.' : '.5') +
              '),gl_FragColor.rgb,skyWeight);';
        }
        s.fragmentShader =
          'uniform float skyWeight;\n' +
          s.fragmentShader.replace('#include <dithering_fragment>', fade + '\n#include <dithering_fragment>');
        s.vertexShader = s.vertexShader.replace(
          '#include <project_vertex>',
          '#include <project_vertex>\ngl_Position.z=gl_Position.w;',
        );
      };
    }
    return {
      dispose,
      mesh,
      update(camera, hour, now, dt, flags, weight) {
        opacity.value = weight;
        mesh.position.copy(camera.position);
        mesh.scale.setScalar(camera.far * scale);
        advance(0, flags & 1 ? (period * hour) / 24 : (now * 0.001) % (period || 86400), dt);
      },
    };
  } catch (e) {
    dispose();
    throw e;
  }
}

function lookup(bytes) {
  const size = bytes.byteLength === 256 ? 4 : 32;
  if (bytes.byteLength !== size ** 3 * 4) throw Error('Unknown color cube');
  const tex = new T.DataTexture(new Uint8Array(bytes), size * size, size);
  tex.minFilter = tex.magFilter = T.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

// Shared runtime for the browser and the game. WMO queries use the optional
// placement index. The game worker receives integer world coordinates.
export function regionLight(scene, renderer, { game = false, map = false, fid = 775971 } = {}) {
  const base = frame(),
    goal = frame(),
    local = frame(),
    overcast = frame();
  const origin = new T.Vector3(-9460, 60, 55);
  const world = new T.Vector3(),
    last = new T.Vector3(Infinity, 0, 0);
  const beams = daylight(scene, renderer, air);
  const boxes = layerBank(2, (key) => entry('skybox', key, skyModel)),
    grades = layerBank(4, (key) => entry('grade', key, lookup)),
    lut = { textures: new Array(4), weights: new T.Vector4(), tint: new T.Vector3(1, 1, 1) };
  let loading = false,
    profile,
    nextQuery = 0,
    lastUpdate = 0,
    post,
    active = false;
  let volume,
    ready = false,
    goalGlow = 0.25,
    id = 0,
    glow = 0.25,
    cloud = 0,
    hour = 12,
    controller = new AbortController();
  const url = (kind, file) => (game ? '/data/' + kind + '-' + file + '.bin' : '/api/' + kind + '?id=' + file);
  async function request(p, now) {
    const { signal } = controller;
    last.copy(p);
    nextQuery = now + 450;
    loading = true;
    world.copy(p);
    if (map || game) world.add(origin);
    world.round();
    let endpoint = '/api/atmosphere?id=' + fid;
    if (game) endpoint = '/data/light-' + world.toArray().join('-') + '.json';
    else endpoint += (map ? '' : '&local=1') + '&x=' + world.x + '&y=' + world.y + '&z=' + world.z;
    try {
      const response = await fetch(endpoint, { signal });
      if (!response.ok) throw Error('LightData');
      const result = await response.json();
      if (!signal.aborted) profile = result;
    } catch {
      if (!signal.aborted) last.x = Infinity;
    } finally {
      if (!signal.aborted) loading = false;
    }
  }
  function entry(kind, file, decode) {
    const cancel = new AbortController(),
      signal = cancel.signal;
    const resource = {
      file,
      dispose() {
        cancel.abort();
        resource.value?.dispose();
        resource.value = null;
      },
    };
    fetch(url(kind, file), { signal })
      .then((response) => {
        if (!response.ok) throw Error(kind);
        return response.arrayBuffer();
      })
      .then((bytes) => decode(bytes, signal))
      .then((value) => {
        if (signal.aborted) value.dispose();
        else {
          resource.value = value;
          if (value.mesh) scene.add(value.mesh);
        }
      })
      .catch((error) => {
        resource.failed = true;
        if (!signal.aborted) console.warn('Unavailable ' + kind, file, error.message);
      });
    return resource;
  }
  function resolveSky(main, area, weight) {
    const candidates = new Map();
    function add(sky, value) {
      if (!sky || value <= 0) return;
      const [file, flags] = sky;
      const previous = candidates.get(file)?.[1] ?? 0;
      candidates.set(file, [file, value + previous, flags]);
    }
    function include(source, w) {
      const storm = source.stormSky ? cloud : 0;
      add(source.sky, w * (1 - storm));
      add(source.stormSky, w * storm);
    }
    include(main, 1 - weight);
    if (area) include(area, weight);
    boxes.target([...candidates.values()].sort((a, b) => b[1] - a[1]).slice(0, 2));
  }
  function sample(p, now, h, amount, grading = true) {
    if (!loading && now >= nextQuery && (!Number.isFinite(last.x) || last.distanceToSquared(p) > 576))
      request(p, now);
    hour = h;
    cloud = amount;
    const { main, local: area, weight } = profile ?? {};
    if (!main) {
      track(fallback, h * 120, base);
      return game ? null : base;
    }
    function apply(source, out) {
      track(source.clear, h * 120, out);
      if (cloud && source.cloud.length) {
        track(source.cloud, h * 120, overcast);
        mix(out, overcast, cloud);
      }
    }
    apply(main, goal);
    if (area) {
      apply(area, local);
      mix(goal, local, weight);
    }
    const dominant = area && weight > 0.5 ? area : main;
    id = dominant.id;
    goalGlow = T.MathUtils.lerp(main.glow, area?.glow ?? main.glow, weight);
    resolveSky(main, area, weight);
    const [a, b, t] = goal.grade;
    if (grading)
      grades.target([
        [a, 1 - t],
        [b, t],
      ]);
    else grades.clear();
    if (!ready) {
      mix(base, goal, 1);
      glow = goalGlow;
      ready = true;
    }
    return base;
  }
  function update(camera, dome, fog, now, disabled = false, mist = 0, volumes = true) {
    const dt = Math.min(0.15, (now - lastUpdate) * 0.001);
    lastUpdate = now;
    const u = dome.material.uniforms;
    active = !!id && !disabled;
    const factor = 1 - Math.exp(-dt * 2.25);
    if (ready) {
      mix(base, goal, factor);
      glow += (goalGlow - glow) * factor;
    }
    boxes.advance(factor);
    grades.advance(factor);
    let backdrop = 0,
      coverageWeight = 0;
    for (const box of boxes.items.values()) {
      if (!box.value) continue;
      box.value.mesh.visible = active && dome.visible && box.weight > 0;
      if (!box.value.mesh.visible) continue;
      box.value.update(camera, hour, now, dt, box.flags, box.weight);
      coverageWeight += box.weight;
      if (box.flags & 4) backdrop += box.weight;
    }
    u.fogBackdrop.value = backdrop;
    if (!active) {
      beams.dispose();
      clearAir();
      u.skyParams.value.w = 0;
      return;
    }
    const bands = u.bands.value;
    const blend = cloud * 0.81;
    for (const [i, idx] of [4, 10, 11, 12, 13, 14, 16, 18].entries()) {
      const c = base[idx];
      const fallback = i === 4 ? base[1] : i === 6 ? base[2] : u.horizon.value;
      bands[i].copy(c.r + c.g + c.b > 0 ? c : fallback).lerp(u.horizon.value, blend);
    }
    bands[6].lerp(base[15], 0.18);
    const coverage = T.MathUtils.lerp(T.MathUtils.clamp(base[25], 0, 1), 0.12, coverageWeight);
    u.skyParams.value.set(
      coverage,
      T.MathUtils.clamp(base[24] || 0.85, 0, 0.995),
      Math.min(1, base[27]) * (1 - cloud) * u.daylight.value,
      1,
    );
    u.cloudDrift.value.set(camera.position.x * 0.0006, camera.position.y * 0.0006);
    // WMO camera Z is local to the placement. ADT scenes use the game origin.
    updateAir(
      base,
      u,
      map || game ? 55 : (profile.originHeight ?? 0),
      0.68 + 0.32 * cloud,
      cloud,
      fog.far,
      fog.near,
    );
    if (volumes) {
      volume ??= fogVolume(scene, renderer);
      volume.update(camera, u, air, now, cloud, fog.far, mist);
      beams.update(camera, u, now, cloud, mist);
    } else {
      beams.dispose();
      volume?.dispose();
      volume = null;
      clearAir();
    }
  }
  function draw(bloom, grading = true) {
    if (active) {
      lut.weights.setScalar(0);
      lut.textures.fill(null);
      let i = 0;
      for (const layer of grades.items.values()) {
        if (!layer.value || !layer.weight) continue;
        lut.textures[i] = layer.value;
        lut.weights.setComponent(i++, layer.weight * 0.85);
      }
      lut.strength = i;
      const c = base[2],
        mean = (c.r + c.g + c.b) / 3;
      lut.tint
        .set(c.r - mean, c.g - mean, c.b - mean)
        .multiplyScalar(0.075)
        .addScalar(1);
    }
    const grade = active && grading && (bloom || lut.strength > 0);
    if (!bloom && !grade) {
      post?.dispose();
      post = null;
      return;
    }
    post ??= glowPass(renderer);
    post.draw(bloom ? (active ? 0.12 + 0.52 * glow : 0.25) : 0, grade ? lut : null);
  }
  function reset() {
    beams.dispose();
    clearAir();
    active = loading = false;
    profile = null;
    id = nextQuery = 0;
    glow = 0.25;
    last.x = Infinity;
    controller.abort();
    controller = new AbortController();
    volume?.dispose();
    volume = null;
    ready = false;
    boxes.clear();
    grades.clear();
    lut.textures.fill(null);
    post?.dispose();
    post = null;
  }
  return {
    sample,
    update,
    draw,
    reset,
    get id() {
      return id;
    },
    get state() {
      return {
        light: id,
        sky: [...boxes.items.values()].find((item) => item.value)?.file ?? 0,
        skies: [...boxes.items.values()].map(({ file, weight }) => [file, weight]),
        volume: volume?.state,
        shafts: beams.state,
        grades: [...grades.items.keys()].filter((k) => grades.items.get(k).value),
        glow,
      };
    },
  };
}
