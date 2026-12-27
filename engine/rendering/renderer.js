import * as T from '/three/three.module.js';
import { airMaterial } from './air.js';
import { material } from './materials.js';
import { meshEffects, effectPool } from '../animation/model-effects.js';
import { span } from './stream.js';

const V = T.Vector3,
  chunk = 100 / 3,
  step = chunk / 8;
const clamp = T.MathUtils.clamp;
// SDR geosets. Some looks (markings, moustaches) also use a face layer.
const earrings = [[], [302], [303], [304]];
const faceParts = {
  humanMale: [[], [102], [202], [102, 202, 302]],
  humanFemale: earrings,
  bloodElfMale: [[], [102], [104], [108]],
  bloodElfFemale: earrings,
  dwarfMale: [
    [102, 302],
    [104, 304],
    [107, 307],
    [110, 310],
  ],
  dwarfFemale: earrings,
  nightElfMale: [[], [103, 204, 302], [106, 205, 305], [107, 207, 307]],
  nightElfFemale: [[], [], [], []],
  orcMale: [[], [102], [106], [109]],
  orcFemale: [[], [102], [105], [108]],
  undeadMale: [
    [101, 1901],
    [102, 202, 1901],
    [103, 203, 1901],
    [104, 204, 1901],
  ],
  undeadFemale: [[1901], [202, 1901], [203, 1901], [204, 1901]],
};

export function placement(a) {
  if (a.length === 15)
    return placement(a.slice(8)).multiply(
      new T.Matrix4().compose(
        new V(...a),
        new T.Quaternion(...a.slice(3, 7)).normalize(),
        new V().setScalar(a[7]),
      ),
    );
  const [x, y, z, rx, ry, rz, s] = a,
    rad = Math.PI / 180;
  return new T.Matrix4()
    .makeRotationFromEuler(new T.Euler(rz * rad, rx * rad, ry * rad, 'ZYX'))
    .scale(new V(s, s, s))
    .setPosition(x, y, z);
}

// Z up throughout. Keep the exact 4-triangle fan of every ADT cell for foot placement.
export function landscape(tile, d, f32, bytes) {
  const scene = tile.group,
    north = 9460 - (tile.row - 32) * span,
    west = (32 - tile.col) * span - 60;
  const holes = bytes(d.holes);
  function cut(col, row) {
    const cell = (Math.floor(row / 8) * 16 + Math.floor(col / 8)) * 8 + Math.floor(row % 8);
    return (holes[cell] & (1 << Math.floor(col % 8))) !== 0;
  }
  const h = f32(d.height),
    positions = [],
    uv = [],
    idx = [];
  for (let r = 0; r < 16; r++)
    for (let c = 0; c < 16; c++) {
      const start = positions.length / 3;
      for (let i = 0; i < 145; i++) {
        const j = i % 17,
          x = c + (j < 9 ? j : j - 8.5) / 8,
          y = r + (Math.floor(i / 17) + (j < 9 ? 0 : 0.5)) / 8;
        positions.push(north - y * chunk, west - x * chunk, h[start + i]);
        uv.push(x, y);
        if (j < 8 && i < 136 && !cut(x * 8, y * 8)) {
          const a = start + i;
          idx.push(a, a + 17, a + 9, a + 17, a + 18, a + 9, a + 18, a + 1, a + 9, a + 1, a, a + 9);
        }
      }
    }
  function height(x, y) {
    const col = clamp((west - y) / step, 0, 127.999999),
      row = clamp((north - x) / step, 0, 127.999);
    const i =
      (Math.floor(row / 8) * 16 + Math.floor(col / 8)) * 145 + ((row % 8) | 0) * 17 + ((col % 8) | 0);
    const a = col % 1,
      b = row % 1,
      m = h[i + 9];
    if (b < Math.min(a, 1 - a)) return h[i] * (1 - a - b) + h[i + 1] * (a - b) + 2 * b * m;
    if (b > Math.max(a, 1 - a)) return h[i + 17] * (b - a) + h[i + 18] * (a + b - 1) + 2 * (1 - b) * m;
    if (a < 0.5) return h[i] * (1 - a - b) + h[i + 17] * (b - a) + 2 * a * m;
    return h[i + 1] * (a - b) + h[i + 18] * (a + b - 1) + 2 * (1 - a) * m;
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const size = d.mapSize ?? 256;
  const tiles = new T.DataArrayTexture(bytes(d.maps), size, size, d.maps[1] / (size * size * 4));
  tiles.colorSpace = T.SRGBColorSpace;
  tiles.minFilter = T.LinearMipmapLinearFilter;
  tiles.magFilter = T.LinearFilter;
  tiles.wrapS = tiles.wrapT = T.RepeatWrapping;
  tiles.generateMipmaps = true;
  tiles.anisotropy = 4;
  tiles.needsUpdate = true;
  const alpha = new T.DataTexture(bytes(d.alpha), 1024, 1024);
  alpha.minFilter = alpha.magFilter = T.LinearFilter;
  alpha.needsUpdate = true;
  const layers = new T.DataTexture(bytes(d.layers), 16, 16);
  layers.needsUpdate = true;
  tile.extra.push(tiles, alpha, layers);
  const overlays = (d.overlays ?? []).map(([lookup, weights]) => {
    const info = new T.DataTexture(bytes(lookup), 16, 32);
    const masks = new T.DataArrayTexture(bytes(weights), 64, 64, weights[1] / (64 * 64 * 4));
    masks.minFilter = masks.magFilter = T.LinearFilter;
    info.needsUpdate = masks.needsUpdate = true;
    tile.extra.push(info, masks);
    return { info, masks };
  });
  const mat = new T.MeshLambertMaterial();
  // A single view can contain legacy terrain and extended tiles together.
  mat.customProgramCacheKey = () => 'adt-layers-' + overlays.length;
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, {
      tiles: { value: tiles },
      splat: { value: alpha },
      layers: { value: layers },
    });
    s.vertexShader =
      'varying vec2 tileUV;\n' + s.vertexShader.replace('#include <uv_vertex>', 'tileUV=uv;');
    let uniforms = '', blend = '';
    overlays.forEach(({ info, masks }, i) => {
      s.uniforms['layerInfo' + i] = { value: info };
      s.uniforms['layerMasks' + i] = { value: masks };
      uniforms += `uniform sampler2D layerInfo${i}; uniform highp sampler2DArray layerMasks${i};\n`;
      // Explicit UV gradients keep mip selection valid in divergent branches.
      blend += `{
        ivec2 chunk = ivec2(floor(tileUV));
        vec2 page = floor(texelFetch(layerInfo${i}, chunk + ivec2(0,16), 0).rg * 255. + .5);
        if (page.y > 0.) {
          vec4 extraIds = floor(texelFetch(layerInfo${i}, chunk, 0) * 255. + .5);
          vec4 mask = texture(layerMasks${i}, vec3(localUV, page.x));
          for (int j = 0; j < 4; j++) {
            if (float(j) < page.y && mask[j] > 0.)
              base = mix(base, textureGrad(tiles, vec3(t, extraIds[j]), dx, dy).rgb, mask[j]);
          }
        }
      }`;
    });
    s.fragmentShader =
      uniforms + 'varying vec2 tileUV; uniform highp sampler2DArray tiles; uniform sampler2D splat,layers;\n' +
      s.fragmentShader.replace(
        '#include <map_fragment>',
        `
      vec2 size=vec2(16.,16.);
      vec4 ids=floor(texture2D(layers,tileUV/size)*255.+.5);
      vec2 localUV=(fract(tileUV)*63.+.5)/64.;
      vec3 w=texture2D(splat,(floor(tileUV)+localUV)/size).rgb;
      vec2 t=tileUV*8.;
      vec3 base=texture(tiles,vec3(t,ids.x)).rgb;
      base=mix(base,texture(tiles,vec3(t,ids.y)).rgb,w.r);
      base=mix(base,texture(tiles,vec3(t,ids.z)).rgb,w.g);
      base=mix(base,texture(tiles,vec3(t,ids.w)).rgb,w.b);
      ${overlays.length ? 'vec2 dx=dFdx(t), dy=dFdy(t);' : ''}
      ${blend}
      diffuseColor.rgb*=base;
    `,
      );
  };
  const ground = new T.Mesh(geo, airMaterial(mat));
  ground.userData.airCaster = true;
  ground.receiveShadow = true;
  scene.add(ground);
  const water = new T.InstancedMesh(
    new T.PlaneGeometry(step + 0.01, step + 0.01),
    new T.MeshPhongMaterial({ color: 0x438c92, transparent: true, opacity: 0.78, shininess: 70 }),
    d.water.length,
  );
  const surfaces = new Map();
  d.water.forEach(([c, r, z], i) => {
    surfaces.set(r * 128 + c, z);
    water.setMatrixAt(
      i,
      new T.Matrix4().makeTranslation(north - (r + 0.5) * step, west - (c + 0.5) * step, z),
    );
  });
  height.water = (x, y) =>
    surfaces.get(Math.floor((north - x) / step) * 128 + Math.floor((west - y) / step));
  airMaterial(water.material);
  scene.add(water);
  height.cut = (x, y) => cut((west - y) / step, (north - x) / step);
  return height;
}

// Geometry and animation tables refer to one binary pack. A tile's closures
// and typed-array views become collectible together when its group is released.
const actorUpdates = new WeakMap();
export function updateActors(group, dt, camera) {
  for (const update of actorUpdates.get(group) ?? []) update(dt, camera);
}
export const hasMotion = (obj) => obj.parts.some((p) => p[4]?.uvRefs || p[4]?.effectTracks);
export const hasFX = (obj) => !!(obj.emitters?.length || obj.ribbons?.length);

// Static materials and textures stay shared. Animated uniforms belong to the
// instance: two creatures can have the same mesh and different active clips.
export function instanceMotion(obj, mesh, maps, owned, body = false, tint = null) {
  const animated = hasMotion(obj);
  if (!animated && !body && !tint) return null;
  mesh.material = mesh.material.map((base, i) => {
    const [tex, , , mode, fx] = obj.parts[i];
    const tinted = tint && !base.isMeshBasicMaterial;
    if (!body && !tinted && !fx.uvRefs && !fx.effectTracks) return base;
    // Material.clone() loses shader callbacks and serializes Matrix3 uniforms.
    const mat = material(maps, tex, mode, fx, obj.ambient);
    if (tinted) {
      mat.color.copy(tint);
      mat.userData.doodadTint = tint;
    }
    owned.push(mat);
    return mat;
  });
  return animated ? meshEffects(obj, mesh) : null;
}

export function assetPack(scene, d, buf, maps, sharedGeometry = null, common = null) {
  const f32 = (a) => new Float32Array(buf, ...a),
    bytes = (a) => new Uint8Array(buf, ...a),
    u16 = (a) => new Uint16Array(buf, ...a);
  const materials = new Map();
  function geometry(obj, cast = null) {
    if (sharedGeometry?.has(obj)) return sharedGeometry.get(obj);
    const g = new T.BufferGeometry(),
      v = new T.InterleavedBuffer(f32(obj.v), 8),
      mats = [];
    for (const [attr, len, off] of [
      ['position', 3, 0],
      ['normal', 3, 3],
      ['uv', 2, 6],
    ])
      g.setAttribute(attr, new T.InterleavedBufferAttribute(v, len, off));
    if (obj.daylight) g.userData.daylight = obj.daylight;
    if (obj.light) g.setAttribute('baked', new T.BufferAttribute(bytes(obj.light), 4, true));
    if (obj.secondUV) g.setAttribute('secondUV', new T.BufferAttribute(f32(obj.secondUV), 2));
    if (obj.layerUV || obj.layerWeight || obj.surfaceUV) {
      const primary = g.getAttribute('uv');
      const coords = (ref) => ref ? new T.BufferAttribute(f32(ref), 2) : primary;
      g.setAttribute('layerUV', coords(obj.layerUV));
      if (obj.layerWeight)
        g.setAttribute('layerWeight', new T.BufferAttribute(bytes(obj.layerWeight), 1, true));
      if (obj.surfaceUV) {
        g.setAttribute('surfaceUV3', coords(obj.surfaceUV[0]));
        g.setAttribute('surfaceUV4', coords(obj.surfaceUV[1]));
        if (obj.surfaceWeights)
          g.setAttribute('surfaceWeights', new T.BufferAttribute(bytes(obj.surfaceWeights), 4, true));
      }
    }
    g.setIndex(new T.BufferAttribute(u16(obj.t), 1));
    for (const [tex, start, count, mode, fx = {}] of obj.parts) {
      const key = JSON.stringify([cast?.name, tex, mode, fx, obj.ambient]);
      if (!materials.has(key)) {
        const mat = material(maps, tex, mode, fx, obj.ambient, cast);
        materials.set(key, mat);
      }
      g.addGroup(start, count, mats.length);
      mats.push(materials.get(key));
    }
    const result = [g, mats];
    sharedGeometry?.set(obj, result);
    return result;
  }
  function createRig(obj, kind, scenery = false, cast = null) {
    const [g, m] = geometry(obj, cast);
    if (!g.hasAttribute('skinIndex')) {
      const skin = new T.InterleavedBuffer(bytes(obj.skin), 8);
      g.setAttribute('skinIndex', new T.InterleavedBufferAttribute(skin, 4, 4));
      g.setAttribute('skinWeight', new T.InterleavedBufferAttribute(skin, 4, 0, true));
    }
    const mesh = new T.SkinnedMesh(g, m);
    const bones = obj.bones.map((b, i) => {
      const bone = new T.Bone();
      bone.name = 'b' + i;
      bone.position.fromArray(b, 1);
      if (b[0] >= 0) bone.position.sub(new V().fromArray(obj.bones[b[0]], 1));
      return bone;
    });
    bones.forEach((b, i) => (bones[obj.bones[i][0]] ?? mesh).add(b));
    mesh.bind(new T.Skeleton(bones));
    mesh.castShadow = mesh.receiveShadow = true;
    const mounts = [],
      owned = [];
    const actor = !scenery && !cast && kind !== 'preview';
    const motion = actor ? instanceMotion(obj, mesh, maps, owned, kind === 'human') : null;
    const gearGroup = actor && (obj.gear || hasFX(obj)) ? new T.Group() : null;
    const gearMaps = common?.maps ?? maps;
    const gearFX = gearGroup ? effectPool(gearGroup, maps) : null;
    let dirty = true,
      active = false;
    for (const [i, gear, scale, slot, item] of obj.gear || []) {
      // Only the helmets live in the race pack. Other gear references world.bin.
      const shared = common && slot !== 11 ? common : null;
      const textures = shared?.maps ?? maps;
      function attach(index, at, offhand) {
        const rig = gear.bones ? (shared?.createRig ?? createRig)(gear, item, true) : null;
        const piece = rig?.mesh ?? new T.Mesh(...(shared?.geometry ?? geometry)(gear));
        piece.name = 'slot' + at;
        piece.scale.setScalar(scale);
        piece.castShadow = piece.receiveShadow = true;
        bones[index].add(piece);
        mounts.push({
          piece,
          slot: at,
          item,
          rig,
          gear,
          textures,
          offhand,
          motion: instanceMotion(gear, piece, textures, owned),
        });
      }
      attach(i, slot, false);
      if (
        kind === 'human' &&
        slot === 1 &&
        d.equipment.items[item].hands === 1 &&
        d.equipment.items[item].weapon !== 'wand'
      ) {
        attach(obj.leftHand, 2, true);
      }
    }
    function updateGear(dt, cam) {
      if (!mesh.parent || (!gearFX && !motion)) return;
      if (!mesh.visible || mesh.position.distanceToSquared(cam.position) > 180 ** 2) {
        if (active) gearFX?.reset();
        active = false;
        if (gearGroup) gearGroup.visible = false;
        return;
      }
      active = true;
      motion?.(self.animation, current?.time ?? mixer.time, dt);
      if (!gearFX) return;
      gearGroup.visible = true;
      if (dirty) {
        gearFX.clear();
        if (hasFX(obj)) gearFX.add(obj, null, self, mesh);
        for (const { piece, gear, rig, textures } of mounts)
          if (piece.visible && hasFX(gear)) gearFX.add(gear, null, rig, piece, textures);
        dirty = false;
      }
      if (gearFX.sources.length && gearGroup.parent !== mesh.parent) mesh.parent.add(gearGroup);
      if (gearFX.sources.length) mesh.updateWorldMatrix(true, true);
      for (const { piece, rig, motion } of mounts) {
        if (!piece.visible) continue;
        if (rig) {
          piece.updateWorldMatrix(true, false);
          animateRig(rig, dt, cam, self);
        }
        motion?.(rig?.animation ?? 0, rig?.actions[rig.animation]?.time ?? mixer.time, dt);
      }
      gearFX.update(dt, cam);
    }
    let dress, disposePreview, bodyAtlas;
    if (kind === 'human') {
      const canvas = document.createElement('canvas');
      canvas.width = obj.custom ? 1024 : maps[d.textures.indexOf(obj.bodyKey)].image.width;
      canvas.height = 512;
      const ctx = canvas.getContext('2d'),
        skinMap = new T.CanvasTexture(canvas);
      bodyAtlas = skinMap;
      skinMap.flipY = false;
      skinMap.colorSpace = T.SRGBColorSpace;
      skinMap.anisotropy = 4;
      disposePreview = () => {
        for (const root of [mesh, gearGroup]) {
          root.removeFromParent();
          root.traverse((node) => {
            node.skeleton?.dispose();
            node.geometry?.dispose();
          });
        }
        skinMap.dispose();
        mixer.stopAllAction();
        mixer.uncacheRoot(mesh);
      };
      dress = (equipped, outfit = null) => {
        const { items, layers, capes } = d.equipment;
        for (const { piece, item, slot, offhand } of mounts) {
          const show = equipped[offhand ? 'off' : items[item].slot] === item;
          if (show !== piece.visible) dirty = true;
          piece.visible = show;
          piece.name = piece.visible ? 'slot' + slot : 'stored-' + item;
        }
        const look = obj.look;
        ctx.drawImage(obj.skinImage ?? maps[d.textures.indexOf(obj.bodyKey)].image, 0, 0);
        if (outfit) {
          for (const [x, y, h, id] of outfit.layers) ctx.drawImage(outfit.maps[id].image, x, y, 256, h);
        } else
          for (const [slot, x, y, h, variants] of layers) {
            const value = variants[equipped[slot]];
            const id = Array.isArray(value) ? value[Number(obj.female)] : value;
            if (id !== undefined) ctx.drawImage(gearMaps[id].image, x, y, 256, h);
          }
        skinMap.needsUpdate = true;
        const robe = outfit?.robe ?? equipped.chest === 'arcanistChest';
        const visible = new Set([
          0,
          equipped.head ? 1 : look ? look.hair + 2 : obj.style,
          !obj.custom && obj.bodyKey === 'human' ? 701 : 702,
          outfit?.pieces && obj.parts.some((p) => p[4].geoset === 2002) ? 2002 : 2001,
          2201,
          2301,
          1702,
          robe ? 1302 : 1301,
          !obj.custom && obj.bodyKey === 'human' ? 1801 : 1802,
          equipped.hands ? 403 : 401,
          !robe && equipped.feet ? 503 : 501,
        ]);
        if (look) for (const id of faceParts[obj.custom][look.feature]) visible.add(id);
        if (equipped.back || outfit?.cloak != null) visible.add(1502);
        mesh.material.forEach((mat, i) => {
          const { geoset, fixedMap, hair } = obj.parts[i][4];
          mat.visible = visible.has(geoset);
          mat.userData.hiddenGeoset = !mat.visible;
          if (hair) mat.map = maps[d.hair[look.color]];
          if (fixedMap) return;
          mat.map =
            geoset === 1502
              ? outfit?.cloak != null
                ? outfit.maps[outfit.cloak]
                : gearMaps[capes[equipped.back] ?? capes.cape]
              : skinMap;
        });
      };
    }
    mesh.frustumCulled = false;
    const mixer = new T.AnimationMixer(mesh),
      actions = {};
    // Global loops are shared by the stand, draw and release sequences.
    const global = new Map();
    for (const [id, [length, tracks]] of Object.entries(obj.clips)) {
      const parsed = [];
      for (const [i, k, t, v, inter, period] of tracks) {
        const Track = k === 1 ? T.QuaternionKeyframeTrack : T.VectorKeyframeTrack;
        const track = new Track(
          'b' + i + '.' + ['position', 'quaternion', 'scale'][k],
          f32(t),
          f32(v),
          inter ? T.InterpolateLinear : T.InterpolateDiscrete,
        );
        if (scenery && period) {
          if (!global.has(period)) global.set(period, new Map());
          global.get(period).set(track.name, track);
        } else parsed.push(track);
      }
      actions[id] = mixer.clipAction(new T.AnimationClip(id, length, parsed));
    }
    for (const [period, curves] of global)
      mixer.clipAction(new T.AnimationClip('loop' + period, period, [...curves.values()])).play();
    let current;
    function play(id, once = false, reverse = false, rate = 1) {
      const next = actions[id] ?? actions[0];
      if (next === current && !once) return;
      if (current !== next) current?.fadeOut(0.1);
      const same = next === current;
      current = next.reset().setLoop(once ? T.LoopOnce : T.LoopRepeat, once ? 1 : Infinity);
      current.clampWhenFinished = once;
      current.setEffectiveTimeScale(reverse ? -rate : rate);
      if (reverse) current.time = current.getClip().duration;
      if (!same) current.fadeIn(0.1);
      current.play();
    }
    if (!cast && actions[0]) {
      play(0);
      // Paired raid attachments share the same initial animation phase.
      mixer.update(kind === 'tier' ? 0 : 0.3 + Math.random());
    }
    const self = {
      mesh,
      bodyKey: obj.bodyKey,
      bodyAtlas,
      // Copy the actual character (including custom skin) without creating
      // every equippable weapon or sharing the player's material state.
      previewBody:
        kind === 'human'
          ? (equipped) => {
              const gear = equipped
                ? obj.gear.filter(
                    ([, , , slot, id]) => slot > 2 && equipped[d.equipment.items[id].slot] === id,
                  )
                : [];
              return createRig({ ...obj, gear }, 'human');
            }
          : null,
      sockets: obj.sockets,
      height: obj.custom ? obj.bones[obj.sockets[11]][3] + 0.23 : 2.1,
      head: bones[obj.sockets?.[11]],
      disposePreview,
      dress,
      gearFX,
      gearGroup,
      mounts,
      updateGear,
      play,
      mixer,
      actions,
      bones,
      castingHand: bones[obj.leftHand],
      weaponHand: bones[obj.sockets?.[1]],
      kind,
      duration: (id) => actions[id]?.getClip().duration || 0,
      soundModel: obj.soundModel,
      mountInfo: obj.mountInfo,
      seat: obj.seat === undefined ? null : bones[obj.seat],
      billboards: obj.billboards,
      get animation() {
        return current ? Number(current.getClip().name) : 0;
      },
    };
    if (gearFX || motion) {
      let updates;
      mesh.addEventListener('added', () => {
        updates = actorUpdates.get(mesh.parent);
        if (!updates) actorUpdates.set(mesh.parent, (updates = new Set()));
        updates.add(updateGear);
      });
      mesh.addEventListener('removed', () => {
        updates?.delete(updateGear);
        gearFX?.clear();
        gearGroup?.removeFromParent();
        dirty = true;
        for (const mat of owned) mat.dispose();
        for (const mount of mounts) mount.rig?.mesh.skeleton.dispose();
      });
    }
    scene.add(mesh);
    return self;
  }
  return { geometry, createRig, bytes, f32, u16, materials };
}

// A single tree species can span an entire 533-yard ADT. Cull individual
// instances outside fog range while retaining one draw batch per species.
export function instanceCuller(mesh) {
  mesh.computeBoundingSphere();
  const matrices = mesh.instanceMatrix.array.slice(),
    colors = mesh.instanceColor?.array.slice();
  const m = new T.Matrix4(),
    sphere = new T.Sphere(),
    bounds = [];
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, m);
    sphere.copy(mesh.geometry.boundingSphere).applyMatrix4(m);
    bounds.push(sphere.clone());
  }
  return (point) => {
    let count = 0;
    for (let i = 0; i < bounds.length; i++) {
      const b = bounds[i];
      // Keep large silhouettes through the fade without extending small props.
      const range = b.radius >= 5 ? 234 : 190;
      if (point.distanceToSquared(b.center) > (range + b.radius) ** 2) continue;
      mesh.instanceMatrix.array.set(matrices.subarray(i * 16, i * 16 + 16), count * 16);
      if (colors) mesh.instanceColor.array.set(colors.subarray(i * 3, i * 3 + 3), count * 3);
      count++;
    }
    mesh.count = count;
    mesh.visible = count > 0;
    mesh.instanceMatrix.needsUpdate = true;
    if (colors) mesh.instanceColor.needsUpdate = true;
  };
}
const parentQ = new T.Quaternion(),
  face = new T.Quaternion().setFromEuler(new T.Euler(Math.PI / 2, 0, Math.PI / 2, 'YXZ'));
export function animateRig(rig, dt, cam, wearer = null) {
  if (wearer?.actions && rig.actions[0] && (rig.actions[160] || rig.actions[161])) {
    const pose = wearer.animation;
    const drawing = wearer.drawDuration || pose === 29 || pose === 48;
    const action = drawing ? 160 : pose === 46 || pose === 49 ? 161 : 0;
    const id = rig.actions[action] ? action : 0;
    const time = wearer.actions[pose]?.time ?? 0;
    // Hold the end of the draw, and play one release per shot. Repeated
    // attacks can wrap the same character clip without a change of pose ID.
    if (rig.animation !== id || (id && time < rig.wearerTime)) {
      const rate = id === 160 && wearer.drawDuration ? rig.duration(id) / wearer.drawDuration : 1;
      rig.play(id, id !== 0, false, rate);
    }
    rig.wearerTime = time;
  }
  rig.mixer.update(dt);
  for (const i of rig.billboards) {
    const b = rig.bones[i];
    b.parent.getWorldQuaternion(parentQ);
    b.quaternion.copy(parentQ.invert()).multiply(cam.quaternion).multiply(face);
  }
  rig.mesh.updateMatrixWorld();
}
