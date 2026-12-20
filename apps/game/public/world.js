import * as T from '/three/three.module.js';
import { localLights } from '/engine/rendering/materials.js';
import { meshEffects, effectPool } from '/engine/animation/model-effects.js';
import { streamWarmup } from './preload.js';
import { horizon } from '/engine/rendering/horizon.js';
import { avatarKey, lookKey } from './classes.js';
import { streaming, texturePool, request, north, west } from '/engine/rendering/stream.js';
import {
  assetPack,
  placement,
  landscape,
  instanceCuller,
  instanceMotion,
  hasMotion,
  hasFX,
  animateRig,
  updateActors,
} from '/engine/rendering/renderer.js';
export { assetPack, placement, landscape, instanceCuller };
const V = T.Vector3;
export const mapPoint = (p) => [(west - p.y) * 0.96, (north - p.x) * 0.96];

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

export async function loadWorld(scene, progress, renderer, camera) {
  const [d, buf] = await Promise.all([
    request('/data/world.json', 'json'),
    request('/data/world.bin', 'arrayBuffer'),
  ]);
  const pool = texturePool();
  const preload = streamWarmup(renderer, camera, scene);
  const { maps } = await pool.acquire(d.textures, (n) => progress(0.32 * n));
  const { createRig, bytes, geometry: commonGeometry } = assetPack(scene, d, buf, maps);
  const lights = localLights(scene),
    stream = streaming(scene, d, pool, buildTile),
    world = collisions(stream);
  world.warmFrame = preload.frame;
  world.horizon = horizon(scene, stream, new Set(d.tiles.map((t) => t.join(','))));
  const solid = new T.MeshBasicMaterial({ side: T.DoubleSide });
  async function buildTile(tile, d, buf, maps, signal, focus) {
    const scene = tile.group;
    const { geometry, createRig, bytes, f32, u16, materials } = assetPack(scene, d, buf, maps);
    const cullers = [],
      motions = [];
    if (tile.interior) {
      const shared = new Map();
      const actors = assetPack(scene, d, buf, maps, shared);
      tile.actor = (kind) => actors.createRig(d.actors[kind], kind);
      tile.audio = Object.fromEntries(Object.entries(d.sounds).map(([k, a]) => [k, bytes(a)]));
      tile.extra.push({
        dispose() {
          for (const [g] of shared.values()) g.dispose();
          for (const m of actors.materials.values()) m.dispose();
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
      sparks = effectPool(scene, maps, { quads: 12288, edges: 2048 }),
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
      // Move vertex scans into the sliced builder. Registering the collision
      // grid on the first visible frame should only transform cached bounds.
      if (!g.boundingBox) g.computeBoundingBox();
      if (!g.boundingSphere) g.computeBoundingSphere();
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
          mesh.matrixAutoUpdate = false;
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
          rig.mesh.applyMatrix4(matrix);
          rig.mesh.updateMatrixWorld(true);
          rigs.push(rig);
        }
        if (hasFX(obj)) sparks.add(obj, matrix, rig, rig?.mesh);
        const update = rig && instanceMotion(obj, rig.mesh, maps, tile.extra, false, tint);
        if (update) {
          motions.push((clock, dt) => {
            if (rig.mesh.visible) update(rig.animation, rig.actions[rig.animation]?.time ?? clock, dt);
          });
        }
        if (hull) collider(hull, matrix);
      });
      if (hull) tile.extra.push(hull);
      if (mesh) {
        if (hasMotion(obj)) {
          const update = instanceMotion(obj, mesh, maps, tile.extra);
          motions.push((clock, dt) => update(0, clock, dt));
        }
        if (mesh.count > 3) cullers.push(instanceCuller(mesh));
        mesh.castShadow = mesh.receiveShadow = true;
        scene.add(mesh);
      }
    }

    if (d.spells) {
      tile.bursts = effectPool(scene, maps);
      tile.spells = createCasts(d.spells, createRig, tile.bursts);
    }
    tile.extra.push(...materials.values());
    Object.assign(tile, { rigs, sparks, motions, cullers, lastCull: new V(Infinity, 0, 0) });
    // Small rural tiles benefit from lazy upload. Only stage dense districts
    // where hundreds of terrain and building textures would arrive together.
    if (signal && focus && !tile.interior && maps.length >= 256) await preload.prepare(tile, focus, signal);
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
    const sparks = effectPool(root, lease.maps);
    const owned = [];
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
      sparks.dispose();
      for (const mat of owned) mat.dispose();
      for (const mat of pack.materials.values()) mat.dispose();
      lease.release();
    }
    try {
      signal.throwIfAborted();
      for (const [slot, model] of data.parts) {
        const rig = model.bones ? pack.createRig(model, 'tier', true) : null;
        const piece = rig?.mesh ?? new T.Mesh(...pack.geometry(model));
        parts.push({ slot, piece, motion: instanceMotion(model, piece, lease.maps, owned), rig });
        if (rig) rigs.push(rig);
        if (hasFX(model)) sparks.add(model, null, rig, piece);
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
        avatar.mesh.updateMatrixWorld(true);
        for (const rig of rigs) if (rig.mesh.visible) animateRig(rig, dt, camera);
        for (const { piece, rig, motion } of parts)
          if (piece.visible)
            motion?.(rig?.animation ?? 0, rig?.actions[rig.animation]?.time ?? elapsed, dt);
        sparks.update(dt, camera);
      }
      return { dress, update, dispose, sparks, parts };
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
      const cast = { name, active: false, time: 0, serial: 0 };
      const rig = createRig(obj, name, false, cast);
      rig.mesh.visible = false;
      rig.mesh.castShadow = rig.mesh.receiveShadow = false;
      rig.mesh.renderOrder = 2;
      cast.rig = rig;
      spells[name] = cast;
      if (hasMotion(obj)) cast.motion = meshEffects(obj, rig.mesh);
      bursts.add(obj, null, rig, null, undefined, cast);
    }
    return spells;
  }
  const bursts = effectPool(scene, maps, { quads: 12288 });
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
      return tiles().flatMap((t) => t.motions);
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
      cast.motion?.(0, cast.time, dt);
      animateRig(cast.rig, dt, cam);
    }
  }
  // Called after movement and NPC animation, so all attachment matrices
  // correspond to the pose being rendered, including streamed populations.
  world.updateActors = (dt, cam) => {
    updateActors(scene, dt, cam);
    for (const tile of tiles()) if (tile.group.visible) updateActors(tile.group, dt, cam);
  };
  world.update = (dt, cam) => {
    clock += dt;
    lights.update(cam, clock);
    for (const tile of tiles()) {
      const visible = tile.distance(cam.position) < 215;
      if (tile.group.visible && !visible) tile.sparks.reset();
      tile.group.visible = visible;
      if (!tile.group.visible) continue;
      if (tile.lastCull.distanceToSquared(cam.position) > 10 ** 2) {
        tile.lastCull.copy(cam.position);
        for (const cull of tile.cullers) cull(cam.position);
      }
      for (const rig of tile.rigs) {
        if (rig.mesh.position.distanceToSquared(cam.position) > (tile.interior ? 122 : 200) ** 2) {
          rig.mesh.visible = false;
          continue;
        }
        rig.mesh.visible = true;
        animateRig(rig, dt, cam);
      }
      for (const motion of tile.motions) motion(clock, dt);
      if (tile.spells) {
        updateCasts(tile.spells, dt, cam);
        tile.bursts.update(dt, cam);
      }
      tile.sparks.update(dt, cam);
    }
    updateCasts(spells, dt, cam);
    bursts.update(dt, cam);
  };
  return world;
}
