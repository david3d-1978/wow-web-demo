import * as T from '/three/three.module.js';
import { material, localLights } from './materials.js';
import { materialMotion, particles } from './effects.js';
import { horizon } from './horizon.js';
import { avatarKey, lookKey } from './classes.js';

import { streaming, texturePool, request, north, west, span } from './stream.js';

const V = T.Vector3,
  chunk = 100 / 3,
  step = chunk / 8;
export const mapPoint = (p) => [(west - p.y) * 0.96, (north - p.x) * 0.96];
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

function placement(a) {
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
function landscape(tile, d, f32, bytes) {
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
  const tiles = new T.DataArrayTexture(bytes(d.maps), 256, 256, d.maps[1] / (256 * 256 * 4));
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
  const mat = new T.MeshLambertMaterial();
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, {
      tiles: { value: tiles },
      splat: { value: alpha },
      layers: { value: layers },
    });
    s.vertexShader =
      'varying vec2 tileUV;\n' + s.vertexShader.replace('#include <uv_vertex>', 'tileUV=uv;');
    s.fragmentShader =
      'varying vec2 tileUV; uniform highp sampler2DArray tiles; uniform sampler2D splat,layers;\n' +
      s.fragmentShader.replace(
        '#include <map_fragment>',
        `
      vec2 size=vec2(16.,16.);
      vec4 ids=floor(texture2D(layers,tileUV/size)*255.+.5);
      vec3 w=texture2D(splat,(floor(tileUV)+(fract(tileUV)*63.+.5)/64.)/size).rgb;
      vec2 t=tileUV*8.;
      vec3 base=texture(tiles,vec3(t,ids.x)).rgb;
      base=mix(base,texture(tiles,vec3(t,ids.y)).rgb,w.r);
      base=mix(base,texture(tiles,vec3(t,ids.z)).rgb,w.g);
      diffuseColor.rgb*=mix(base,texture(tiles,vec3(t,ids.w)).rgb,w.b);
    `,
      );
  };
  const ground = new T.Mesh(geo, mat);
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
  scene.add(water);
  height.cut = (x, y) => cut((west - y) / step, (north - x) / step);
  return height;
}

function collisions(stream) {
  const { height } = stream;
  const cells = new Map(),
    ray = new T.Raycaster(),
    down = new V(0, 0, -1);
  function add(mesh, index) {
    mesh.updateMatrixWorld();
    const box = new T.Box3().setFromObject(mesh);
    // Most airborne probes pass well above the scenery in these cells.
    mesh.userData.low = box.min.z;
    mesh.userData.high = box.max.z;
    for (let x = Math.floor(box.min.x / 12); x <= box.max.x / 12; x++)
      for (let y = Math.floor(box.min.y / 12); y <= box.max.y / 12; y++) {
        const key = x + ',' + y;
        if (!cells.has(key)) cells.set(key, new Set());
        cells.get(key).add(mesh);
        index.push([key, mesh]);
      }
  }
  function innAt(p) {
    const cell = cells.get(Math.floor(p.x / 12) + ',' + Math.floor(p.y / 12));
    if (!cell) return false;
    for (const m of cell) {
      if (!m.userData.inn || m.userData.high < p.z - 1.6 || m.userData.low > p.z + 0.55) continue;
      ray.set(new V(p.x, p.y, p.z + 0.55), down);
      ray.far = 2.15;
      if (ray.intersectObject(m, false).length) return true;
    }
    return false;
  }
  function hit(p, v, distance) {
    ray.set(p, v);
    ray.far = distance;
    const list = new Set();
    const end = p.z + v.z * distance,
      lo = Math.min(p.z, end),
      hi = Math.max(p.z, end);
    for (let i = 0, n = Math.ceil(distance / 4); i <= n; i++) {
      const a = (distance * i) / n;
      const key = Math.floor((p.x + v.x * a) / 12) + ',' + Math.floor((p.y + v.y * a) / 12);
      for (const m of cells.get(key) || []) if (m.userData.high >= lo && m.userData.low <= hi) list.add(m);
    }
    return ray.intersectObjects([...list], false)[0];
  }
  // Probe the occupied storey, not the footprint of the whole WMO. A hill
  // can have several galleries beneath it, with open sky above the summit.
  const up = new V(0, 0, 1);
  function shelter(p) {
    const floor = hit(new V(p.x, p.y, p.z + 0.55), down, 2.3)?.object.userData;
    const roof = hit(new V(p.x, p.y, p.z + 1.25), up, 45)?.object.userData;
    const buried = p.z < height(p.x, p.y) - 1 && !height.cut(p.x, p.y);
    const cave = !!((floor?.cave || roof?.cave) && (buried || roof?.cave || floor?.indoor));
    return { cave, covered: cave || !!roof?.building || !!floor?.indoor };
  }
  function floor(x, y, z) {
    if (stream.instance && x > 4000) {
      const ground = hit(new V(x, y, z + 0.62), down, 5);
      return ground?.point.z ?? -55;
    }
    const ground = height(x, y);
    const hole = height.cut(x, y);
    const tunnel = underMoonbrook(x, y, z) || belowCave(x, y, z, ground);
    const top = hit(new V(x, y, z + (tunnel ? 0.62 : 0.52)), down, hole || tunnel ? 12 : 3);
    if ((hole || tunnel) && top) return top.point.z;
    return Math.max(ground, top?.point.z ?? -Infinity);
  }
  function underMoonbrook(x, y, z) {
    return x < -1613 && x > -1905 && y > 1390 && y < 1655 && (height.cut(x, y) || z < height(x, y) - 0.45);
  }
  function belowCave(x, y, z, ground) {
    if (z >= ground - 0.45) return false;
    const cell = cells.get(Math.floor(x / 12) + ',' + Math.floor(y / 12));
    if (cell)
      for (const m of cell) {
        if (m.userData.cave && m.userData.low < z + 1 && m.userData.high > z - 2) return true;
      }
    return false;
  }
  function move(p, dx, dy) {
    const x = p.x + dx,
      y = p.y + dy;
    const inside = stream.instance && x > 4000;
    if (!inside && !stream.at(x, y)) return false;
    const indoor = inside || underMoonbrook(p.x, p.y, p.z) || belowCave(p.x, p.y, p.z, height(p.x, p.y));
    const v = new V(dx, dy, 0),
      d = v.length();
    if (!d) return false;
    const next = floor(x, y, p.z);
    if (
      hit(new V(p.x, p.y, p.z + 0.72), v.normalize(), d + (indoor ? 0.2 : 0.33)) ||
      next > p.z + (indoor ? 0.62 : 0.5) ||
      (indoor && p.z - next > 3.5)
    )
      return false;
    p.x = x;
    p.y = y;
    return true;
  }
  function register(colliders) {
    const index = [];
    for (const mesh of colliders) add(mesh, index);
    return () => {
      for (const [key, mesh] of index) {
        const cell = cells.get(key);
        cell.delete(mesh);
        if (!cell.size) cells.delete(key);
      }
    };
  }
  return { register, hit, floor, move, height, stream, innAt, shelter };
}

// Geometry and animation tables refer to one binary pack. A tile's closures
// and typed-array views become collectible together when its group is released.
function assetPack(scene, d, buf, maps, sharedGeometry = null, common = null) {
  const f32 = (a) => new Float32Array(buf, ...a),
    bytes = (a) => new Uint8Array(buf, ...a),
    u16 = (a) => new Uint16Array(buf, ...a);
  const materials = new Map(),
    motions = [],
    animatedMaps = [];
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
    if (obj.light) g.setAttribute('baked', new T.BufferAttribute(bytes(obj.light), 4, true));
    if (obj.layerUV) {
      g.setAttribute('layerUV', new T.BufferAttribute(f32(obj.layerUV), 2));
      g.setAttribute('layerWeight', new T.BufferAttribute(bytes(obj.layerWeight), 1, true));
    }
    g.setIndex(new T.BufferAttribute(u16(obj.t), 1));
    for (const [tex, start, count, mode, fx = {}] of obj.parts) {
      const key = JSON.stringify([cast?.name, tex, mode, fx, obj.ambient]);
      if (!materials.has(key)) {
        const mat = material(maps, tex, mode, fx, obj.ambient, cast);
        if (fx.scroll || fx.color || fx.weight || fx.opacity)
          (cast?.motions ?? motions).push(materialMotion(mat, fx, !!cast));
        if (fx.scroll) animatedMaps.push(mat.map);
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
    const mounts = [];
    const gearGroup = obj.gear ? new T.Group() : null;
    const gearMaps = common?.maps ?? maps;
    const gearFX = gearGroup ? particles(gearGroup, gearMaps) : null;
    for (const [i, gear, scale, slot, item] of obj.gear || []) {
      // Only the helmets live in the race pack. Other gear references world.bin.
      const shared = common && slot !== 11 ? common : null;
      const rig = gear.bones ? (shared?.createRig ?? createRig)(gear, item, true) : null;
      const piece = rig?.mesh ?? new T.Mesh(...(shared?.geometry ?? geometry)(gear));
      piece.name = 'slot' + slot;
      piece.scale.setScalar(scale);
      piece.castShadow = piece.receiveShadow = true;
      bones[i].add(piece);
      mounts.push({ piece, slot, item, rig });
      if (
        kind === 'human' &&
        slot === 1 &&
        d.equipment.items[item].hands === 1 &&
        d.equipment.items[item].weapon !== 'wand'
      ) {
        const left = piece.clone();
        bones[obj.leftHand].add(left);
        mounts.push({ piece: left, slot: 2, item, offhand: true });
      }
      if (rig) gearFX.add(gear, new T.Matrix4().makeScale(scale, scale, scale), rig, null, piece);
    }
    function updateGear(dt, cam) {
      if (!gearGroup || !mesh.parent) return;
      if (gearGroup.parent !== mesh.parent) mesh.parent.add(gearGroup);
      for (const { piece, rig } of mounts) {
        if (!rig || !piece.visible) continue;
        piece.updateWorldMatrix(true, false);
        animateRig(rig, dt, cam);
      }
      gearFX.update(dt, cam);
    }
    let dress, disposePreview;
    if (kind === 'human') {
      const canvas = document.createElement('canvas');
      canvas.width = obj.custom ? 1024 : maps[d.textures.indexOf(obj.bodyKey)].image.width;
      canvas.height = 512;
      const ctx = canvas.getContext('2d'),
        skinMap = new T.CanvasTexture(canvas);
      skinMap.flipY = false;
      skinMap.colorSpace = T.SRGBColorSpace;
      skinMap.anisotropy = 4;
      mesh.material = m.map((mat) => mat.clone());
      disposePreview = () => {
        for (const root of [mesh, gearGroup]) {
          root.removeFromParent();
          root.traverse((node) => {
            node.skeleton?.dispose();
            node.geometry?.dispose();
          });
        }
        for (const material of mesh.material) material.dispose();
        skinMap.dispose();
        mixer.stopAllAction();
        mixer.uncacheRoot(mesh);
      };
      dress = (equipped, outfit = null) => {
        const { items, layers, capes } = d.equipment;
        for (const { piece, item, slot, offhand } of mounts) {
          piece.visible = equipped[offhand ? 'off' : items[item].slot] === item;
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
          2001,
          2201,
          2301,
          1702,
          robe ? 1302 : 1301,
          !obj.custom && obj.bodyKey === 'human' ? 1801 : 1802,
          equipped.hands ? 403 : 401,
          !robe && equipped.feet ? 503 : 501,
        ]);
        if (look) for (const id of faceParts[obj.custom][look.feature]) visible.add(id);
        if (equipped.back) visible.add(1502);
        mesh.material.forEach((mat, i) => {
          const { geoset, fixedMap, hair } = obj.parts[i][4];
          mat.visible = visible.has(geoset);
          if (hair) mat.map = maps[d.hair[look.color]];
          if (fixedMap) return;
          mat.map = geoset === 1502 ? gearMaps[capes[equipped.back] ?? capes.cape] : skinMap;
        });
      };
    }
    mesh.frustumCulled = false;
    const mixer = new T.AnimationMixer(mesh),
      actions = {};
    for (const [id, [length, tracks]] of Object.entries(obj.clips)) {
      const parsed = [],
        global = new Map();
      for (const [i, k, t, v, inter, period] of tracks) {
        const Track = k === 1 ? T.QuaternionKeyframeTrack : T.VectorKeyframeTrack;
        const track = new Track(
          'b' + i + '.' + ['position', 'quaternion', 'scale'][k],
          f32(t),
          f32(v),
          inter ? T.InterpolateLinear : T.InterpolateDiscrete,
        );
        if (scenery && period) {
          if (!global.has(period)) global.set(period, []);
          global.get(period).push(track);
        } else parsed.push(track);
      }
      for (const [period, curves] of global)
        mixer.clipAction(new T.AnimationClip('loop' + period, period, curves)).play();
      actions[id] = mixer.clipAction(new T.AnimationClip(id, length, parsed));
    }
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
    if (!cast) {
      play(0);
      mixer.update(0.3 + Math.random());
    }
    scene.add(mesh);
    return {
      mesh,
      bodyKey: obj.bodyKey,
      // Copy the actual character (including custom skin) without creating
      // every equippable weapon or sharing the player's material state.
      previewBody: kind === 'human' ? () => createRig({ ...obj, gear: [] }, 'human') : null,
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
      bones,
      castingHand: bones[obj.leftHand],
      weaponHand: bones[obj.sockets?.[1]],
      kind,
      duration: (id) => actions[id]?.getClip().duration || 0,
      seat: obj.seat === undefined ? null : bones[obj.seat],
      billboards: obj.billboards,
      get animation() {
        return Number(current.getClip().name);
      },
    };
  }
  return { geometry, createRig, bytes, f32, u16, motions, materials, animatedMaps };
}

// A single tree species can span an entire 533-yard ADT. Cull individual
// instances outside fog range while retaining one draw batch per species.
function instanceCuller(mesh) {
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
function animateRig(rig, dt, cam) {
  rig.mixer.update(dt);
  for (const i of rig.billboards) {
    const b = rig.bones[i];
    b.parent.getWorldQuaternion(parentQ);
    b.quaternion.copy(parentQ.invert()).multiply(cam.quaternion).multiply(face);
  }
  rig.mesh.updateMatrixWorld();
}

export async function loadWorld(scene, progress) {
  const [d, buf] = await Promise.all([
    request('/data/world.json', 'json'),
    request('/data/world.bin', 'arrayBuffer'),
  ]);
  const pool = texturePool();
  const { maps } = await pool.acquire(d.textures, (n) => progress(0.32 * n));
  const { createRig, bytes, motions, geometry: commonGeometry } = assetPack(scene, d, buf, maps);
  const lights = localLights(scene),
    stream = streaming(scene, d, pool, buildTile),
    world = collisions(stream);
  world.horizon = horizon(scene, stream, new Set(d.tiles.map((t) => t.join(','))));
  const solid = new T.MeshBasicMaterial({ side: T.DoubleSide });
  async function buildTile(tile, d, buf, maps) {
    const scene = tile.group;
    const { geometry, createRig, bytes, f32, u16, motions, materials, animatedMaps } = assetPack(
      scene,
      d,
      buf,
      maps,
    );
    const cullers = [];
    if (tile.interior) {
      const shared = new Map();
      const actors = assetPack(scene, d, buf, maps, shared);
      tile.actor = (kind) => actors.createRig(d.actors[kind], kind);
      tile.audio = Object.fromEntries(Object.entries(d.sounds).map(([k, a]) => [k, bytes(a)]));
      tile.extra.push({
        dispose() {
          for (const [g] of shared.values()) g.dispose();
          for (const m of actors.materials.values()) m.dispose();
          for (const t of actors.animatedMaps) t.dispose();
        },
      });
      // Span the gap normally occupied by a server-side gangplank.
      const deck = new T.BoxGeometry(24, 5, 0.32);
      const uv = deck.getAttribute('uv');
      for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * 5);
      const bridge = new T.Mesh(deck, new T.MeshLambertMaterial({ map: maps[d.bridge] }));
      bridge.position.set(4884.6, 4847.9, -20.27);
      bridge.rotation.y = 0.067;
      bridge.updateMatrix();
      scene.add(bridge);
      collider(deck, bridge.matrix);
      const { land, pivot, plans } = d.interior;
      const transform = new T.Matrix4().makeTranslation(5000, 5000, 0).multiply(placement(pivot).invert());
      const surroundings = new T.Group();
      surroundings.applyMatrix4(transform);
      scene.add(surroundings);
      for (const [index, terrain] of land.entries()) {
        landscape(
          { group: surroundings, col: 33, row: 31 + index, extra: tile.extra },
          terrain,
          f32,
          bytes,
        );
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      tile.plans = [];
      tile.toMap = new T.Matrix4().makeTranslation(-9460, 60, 55).multiply(transform.clone().invert());
      for (const [bounds, ref] of plans) {
        const bitmap = await createImageBitmap(new Blob([bytes(ref)], { type: 'image/webp' }));
        tile.plans.push({ bounds, bitmap });
        tile.extra.push({ dispose: () => bitmap.close() });
      }
    } else tile.height = landscape(tile, d.terrain, f32, bytes);
    const rigs = [],
      sparks = particles(scene, maps),
      sources = tile.lights;
    const lights = localLights(null, sources);
    let slice = performance.now();
    function pause() {
      return new Promise((resolve) =>
        setTimeout(() => {
          slice = performance.now();
          resolve();
        }, 0),
      );
    }
    function collider(g, m, group) {
      const mesh = new T.Mesh(g, solid);
      if (group)
        Object.assign(mesh.userData, {
          building: true,
          inn: group.inn,
          indoor: group.indoor,
          cave: group.cave,
        });
      mesh.applyMatrix4(m);
      tile.colliders.push(mesh);
    }
    for (const building of Object.values(d.buildings)) {
      for (const loc of building.placements)
        for (const entry of building.lights ?? []) lights.add(placement(loc), ...entry);
      for (const group of building.groups) {
        if (performance.now() - slice > 6) await pause();
        const [g, m] = geometry(group);
        for (const loc of building.placements) {
          const mesh = new T.Mesh(g, m),
            matrix = placement(loc);
          mesh.applyMatrix4(matrix);
          mesh.castShadow = mesh.receiveShadow = true;
          scene.add(mesh);
          if (group.collision) {
            const hull = new T.BufferGeometry();
            hull.setAttribute('position', g.getAttribute('position'));
            hull.setIndex(new T.BufferAttribute(u16(group.collision), 1));
            tile.extra.push(hull);
            collider(hull, matrix, group);
          } else collider(g, matrix, group);
        }
      }
    }
    for (const [id, obj] of Object.entries(d.props)) {
      if (performance.now() - slice > 6) await pause();
      const mesh =
        !obj.bones && obj.parts.length
          ? new T.InstancedMesh(...geometry(obj), obj.placements.length)
          : null;
      let hull;
      if (obj.hull) {
        hull = new T.BufferGeometry();
        hull.setAttribute('position', new T.BufferAttribute(f32(obj.hull[0]), 3));
        hull.setIndex(new T.BufferAttribute(u16(obj.hull[1]), 1));
      }
      obj.placements.forEach((loc, i) => {
        const matrix = placement(loc);
        mesh?.setMatrixAt(i, matrix);
        const rgb = obj.tints?.[i];
        const tint = rgb ? new T.Color(...rgb.map((v) => 0.35 + (0.78 * v) / 255)) : null;
        if (mesh && obj.tints) mesh.setColorAt(i, tint ?? new T.Color(1, 1, 1));
        const rig = obj.bones ? createRig(obj, id, true) : null;
        lights.doodad(id, obj, matrix, rig);
        if (rig) {
          if (tint)
            rig.mesh.material = rig.mesh.material.map((mat) => {
              if (mat.isMeshBasicMaterial) return mat;
              const copy = mat.clone();
              copy.color.copy(tint);
              copy.onBeforeCompile = mat.onBeforeCompile;
              copy.customProgramCacheKey = mat.customProgramCacheKey;
              return copy;
            });
          rig.mesh.applyMatrix4(matrix);
          rig.mesh.updateMatrixWorld(true);
          rigs.push(rig);
        }
        sparks.add(obj, matrix, rig);
        if (hull) collider(hull, matrix);
      });
      if (hull) tile.extra.push(hull);
      if (mesh) {
        if (mesh.count > 3) cullers.push(instanceCuller(mesh));
        mesh.castShadow = mesh.receiveShadow = true;
        scene.add(mesh);
      }
    }

    if (d.spells) tile.spells = createCasts(d.spells, createRig, sparks);
    tile.extra.push(...materials.values(), ...animatedMaps);
    Object.assign(tile, { rigs, sparks, motions, cullers, lastCull: new V(Infinity, 0, 0) });
    tile.attach = () => {
      const detach = world.register(tile.colliders);
      world.effects.lights.sources.push(...sources);
      tile.detach = () => {
        detach();
        const removed = new Set(sources);
        const all = world.effects.lights.sources;
        const kept = all.filter((s) => !removed.has(s));
        all.length = 0;
        all.push(...kept);
      };
    };
  }
  world.palettes = d.palettes;
  world.music = d.music;
  world.customAvatar = async (appearance, signal) => {
    const key = lookKey(appearance);
    const root = '/data/avatar-' + key;
    const [data, buffer] = await Promise.all([
      request(root + '.json', 'json', signal),
      request(root + '.bin', 'arrayBuffer', signal),
    ]);
    const obj = data.actor;
    obj.bodyKey = avatarKey(appearance);
    obj.gear = d.actors.human.gear.map(([, item, scale, slot, id]) => [
      obj.sockets[slot],
      obj.helms[id] ?? item,
      scale,
      slot,
      id,
    ]);
    data.equipment = d.equipment;
    const lease = await pool.acquire(data.textures, undefined, signal);
    const pack = assetPack(scene, data, buffer, lease.maps, null, {
      createRig,
      geometry: commonGeometry,
      maps,
    });
    let skin;
    const clone = () => pack.createRig(obj, 'human');
    const dispose = () => {
      skin?.release();
      lease.release();
      for (const m of pack.materials.values()) m.dispose();
      for (const t of pack.animatedMaps) t.dispose();
    };
    try {
      const rig = clone();
      rig.mesh.visible = false;
      const cleanup = rig.disposePreview;
      rig.disposePreview = () => {
        cleanup();
        dispose();
      };
      rig.copyAvatar = clone;
      rig.customize = async (look, signal) => {
        const name = ['skin', key, look.skin, look.face, look.color, look.feature].join('-');
        if (name !== skin?.name) {
          const next = await pool.acquire([name], undefined, signal);
          if (signal.aborted) {
            next.release();
            signal.throwIfAborted();
          }
          skin?.release();
          skin = next;
          skin.name = name;
          obj.skinImage = skin.maps[0].image;
        }
        obj.look = { ...look };
      };
      return rig;
    } catch (error) {
      dispose();
      throw error;
    }
  };
  world.avatar = (key) => {
    const source = d.actors[key];
    if (!source.gear)
      source.gear = d.actors.human.gear.map(([, item, scale, slot, id]) => [
        source.sockets[slot],
        source.helms[id] ?? item,
        scale,
        slot,
        id,
      ]);
    return createRig(source, 'human');
  };
  world.actor = (kind) => createRig(d.actors[kind], kind);
  world.openOutfit = async (human, avatar, tier, signal) => {
    const appearance = human.profile.data.appearance;
    const body = appearance?.race ? lookKey(appearance) : 'humanMale';
    const url = '/data/tier-' + human.role + '-' + tier + '-' + body;
    const [data, buffer] = await Promise.all([
      request(url + '.json', 'json', signal),
      request(url + '.bin', 'arrayBuffer', signal),
    ]);
    const lease = await pool.acquire(data.textures, undefined, signal);
    const root = new T.Group(),
      rigs = [],
      parts = [];
    const pack = assetPack(root, data, buffer, lease.maps);
    const sparks = particles(root, lease.maps);
    let elapsed = 0;
    function dispose() {
      for (const rig of rigs) {
        rig.mixer.stopAllAction();
        rig.mixer.uncacheRoot(rig.mesh);
        rig.mesh.skeleton.dispose();
      }
      for (const { piece } of parts) {
        piece.removeFromParent();
        piece.geometry.dispose();
      }
      root.removeFromParent();
      for (const batch of root.children) {
        batch.geometry.dispose();
        batch.material.dispose();
      }
      for (const mat of pack.materials.values()) mat.dispose();
      for (const map of pack.animatedMaps) map.dispose();
      lease.release();
    }
    try {
      signal.throwIfAborted();
      for (const [slot, model] of data.parts) {
        const rig = model.bones ? pack.createRig(model, 'tier', true) : null;
        const piece = rig?.mesh ?? new T.Mesh(...pack.geometry(model));
        parts.push({ slot, piece });
        if (rig) {
          rigs.push(rig);
          sparks.add(model, new T.Matrix4(), rig, null, piece);
        }
        avatar.bones[avatar.sockets[slot]].add(piece);
      }
      avatar.mesh.parent.add(root);
      function dress(helm) {
        for (const { slot, piece } of parts) piece.visible = slot !== 11 || helm;
        // Crowns, the Aldor collar and Might's open faceguard leave the scalp visible.
        const open = human.role === 'mage' ? tier < 5 : human.role === 'warrior' && tier === 1;
        avatar.dress({ head: helm && !open, hands: true, feet: true }, { ...data, maps: lease.maps });
      }
      function update(dt, camera) {
        elapsed += dt;
        for (const motion of pack.motions) motion(elapsed);
        avatar.mesh.updateMatrixWorld(true);
        for (const rig of rigs) if (rig.mesh.visible) animateRig(rig, dt, camera);
        sparks.update(dt, camera);
      }
      return { dress, update, dispose, sparks, parts, motions: pack.motions };
    } catch (e) {
      dispose();
      throw e;
    }
  };
  world.openPopulation = async (region, signal) => {
    const [data, buffer] = await Promise.all([
      request('/data/' + region + '.json', 'json', signal),
      request('/data/' + region + '.bin', 'arrayBuffer', signal),
    ]);
    const lease = await pool.acquire(data.textures, undefined, signal);
    const geometry = new Map();
    const pack = assetPack(scene, data, buffer, lease.maps, geometry);
    return {
      sounds: Object.fromEntries(Object.entries(data.sounds).map(([name, ref]) => [name, pack.bytes(ref)])),
      actor: (kind) => pack.createRig(data.actors[kind], kind),
      dispose() {
        for (const [g] of geometry.values()) g.dispose();
        for (const m of pack.materials.values()) m.dispose();
        for (const t of pack.animatedMaps) t.dispose();
        lease.release();
      },
    };
  };
  world.equipment = d.equipment;
  world.atlas = d.atlas;
  world.airways = d.airways;
  world.audio = Object.fromEntries(Object.entries(d.sounds).map(([name, ref]) => [name, bytes(ref)]));
  function createCasts(definitions, createRig, bursts) {
    const spells = {};
    for (const [name, obj] of Object.entries(definitions)) {
      const cast = { name, motions: [], active: false, time: 0, serial: 0 };
      const rig = createRig(obj, name, false, cast);
      rig.mesh.visible = false;
      rig.mesh.castShadow = rig.mesh.receiveShadow = false;
      rig.mesh.renderOrder = 2;
      cast.rig = rig;
      spells[name] = cast;
      bursts.add(obj, new T.Matrix4(), rig, cast);
    }
    return spells;
  }
  const bursts = particles(scene, maps);
  const spells = createCasts(d.spells, createRig, bursts);
  const castByName = (name) => spells[name] ?? stream.instance?.spells?.[name];
  world.spell = (name, actor, duration, height = 0, follow = false, socket = null) => {
    const cast = castByName(name),
      rig = cast.rig;
    cast.active = true;
    cast.serial++;
    cast.time = 0;
    cast.duration = duration ?? rig.duration(0);
    cast.follow = follow ? actor : null;
    cast.socket = socket;
    cast.height = height;
    rig.mesh.position.copy(actor.mesh.position);
    rig.mesh.position.z += height;
    socket?.getWorldPosition(rig.mesh.position);
    rig.mesh.rotation.z = actor.mesh.rotation.z;
    rig.mesh.visible = true;
    rig.play(0, true);
  };
  world.projectile = (name, source, target, duration) => {
    const main = source.weapon === 'crossbow' || (source.weapon === 'wand' && name === 'arcaneShot');
    world.spell(name, source, duration, 1.4, false, main ? source.weaponHand : source.castingHand);
    const cast = castByName(name);
    cast.from = cast.rig.mesh.position.clone();
    cast.to = target;
  };
  world.endSpell = (name) => {
    const cast = castByName(name);
    cast.active = cast.rig.mesh.visible = false;
    cast.socket = cast.follow = cast.to = null;
  };
  let clock = 0;
  const tiles = () => (stream.instance ? [stream.instance] : [...stream.active.values()]);
  world.effects = {
    get rigs() {
      return tiles().flatMap((t) => t.rigs);
    },
    sparks: {
      get sources() {
        return tiles().flatMap((t) => t.sparks.sources);
      },
    },
    get motions() {
      return [...motions, ...tiles().flatMap((t) => t.motions)];
    },
    spells,
    bursts,
    lights,
  };
  await stream.load(31, 49, (n) => progress(0.32 + 0.34 * n));
  await stream.load(32, 49, (n) => progress(0.66 + 0.34 * n));
  function updateCasts(spells, dt, cam) {
    for (const cast of Object.values(spells)) {
      if (!cast.active) continue;
      cast.time += dt;
      if (cast.time >= cast.duration) {
        world.endSpell(cast.name);
        continue;
      }
      if (cast.to) {
        const mesh = cast.rig.mesh;
        mesh.position.copy(cast.to.mesh.position);
        mesh.position.z += cast.to.h * 0.55;
        mesh.rotation.z = Math.atan2(mesh.position.y - cast.from.y, mesh.position.x - cast.from.x);
        mesh.position.lerp(cast.from, 1 - cast.time / cast.duration);
      }
      if (cast.follow) {
        cast.rig.mesh.position.copy(cast.follow.mesh.position);
        cast.rig.mesh.position.z += cast.height;
        cast.socket?.getWorldPosition(cast.rig.mesh.position);
        cast.rig.mesh.rotation.z = cast.follow.mesh.rotation.z;
      }
      for (const motion of cast.motions) motion(cast.time);
      animateRig(cast.rig, dt, cam);
    }
  }
  world.update = (dt, cam) => {
    clock += dt;
    lights.update(cam, clock);
    for (const motion of motions) motion(clock);
    for (const tile of tiles()) {
      tile.group.visible = tile.distance(cam.position) < 215;
      if (!tile.group.visible) continue;
      if (tile.lastCull.distanceToSquared(cam.position) > 10 ** 2) {
        tile.lastCull.copy(cam.position);
        for (const cull of tile.cullers) cull(cam.position);
      }
      for (const motion of tile.motions) motion(clock);
      for (const rig of tile.rigs) {
        if (rig.mesh.position.distanceToSquared(cam.position) > (tile.interior ? 122 : 200) ** 2) {
          rig.mesh.visible = false;
          continue;
        }
        rig.mesh.visible = true;
        animateRig(rig, dt, cam);
      }
      if (tile.spells) updateCasts(tile.spells, dt, cam);
      tile.sparks.update(dt, cam);
    }
    updateCasts(spells, dt, cam);
    bursts.update(dt, cam);
  };
  return world;
}
