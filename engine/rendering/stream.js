import * as T from '/three/three.module.js';

// ADT column increases east (-Y), row increases south (-X). Use a
// distance to the tile *edge*, so a border crossing doesn't swap 3 rows.
export const span = 1600 / 3,
  north = 9460 - 17 * span,
  west = span - 60;
export function address(x, y) {
  return [31 + Math.floor((west - y) / span), 49 + Math.floor((north - x) / span)];
}
const key = (a, b) => a + ',' + b;
const loadRadius = 220,
  keepRadius = 246;
function distance(a, b, p) {
  const dx = Math.max(0, Math.abs(north - (b - 48.5) * span - p.x) - span / 2);
  const dy = Math.max(0, Math.abs(west - (a - 30.5) * span - p.y) - span / 2);
  return Math.hypot(dx, dy);
}

export async function request(url, format, signal) {
  const response = await fetch(url, { signal, cache: 'no-store' });
  if (response.status === 503 && url === '/data/world.json')
    throw Error('无法读取游戏资源。请查看服务窗口，运行 Setup.cmd 或 npm run configure 检查客户端目录。');
  if (!response.ok) throw Error(url + ' HTTP ' + response.status);
  return response[format]();
}

// One decoded texture and GPU handle per BLP variant across actors and all ADTs.
export function texturePool() {
  const cache = new Map(),
    loader = new T.TextureLoader();
  let decodedBytes = 0;
  function release(ids) {
    for (const id of ids) {
      const ref = cache.get(id);
      if (--ref.users === 0) {
        decodedBytes -= ref.bytes;
        ref.texture?.image?.close?.();
        ref.texture?.dispose();
        cache.delete(id);
      }
    }
  }
  async function acquire(ids, progress = () => {}, signal, compact = false) {
    const owned = [],
      maps = new Array(ids.length);
    let next = 0,
      done = 0;
    async function worker() {
      while (next < ids.length) {
        signal?.throwIfAborted();
        const i = next++,
          id = ids[i];
        const key = compact && !cache.has(id) ? 'small:' + id : id;
        let ref = cache.get(key);
        if (!ref) {
          ref = { users: 0, bytes: 0 };
          cache.set(key, ref);
          // Use the native 256px mip in dense districts, before transfer and decode.
          const variant = compact ? 'small-' : '';
          ref.promise = loader.loadAsync('/data/' + variant + id + '.webp').then((t) => {
            ref.bytes = t.image.width * t.image.height * 4;
            decodedBytes += ref.bytes;
            t.colorSpace = String(id).startsWith('mask-') ? T.NoColorSpace : T.SRGBColorSpace;
            t.wrapS = t.wrapT = T.RepeatWrapping;
            t.flipY = false;
            t.anisotropy = 4;
            return (ref.texture = t);
          });
        }
        owned.push(key);
        ref.users++;
        maps[i] = await ref.promise;
        progress(++done / ids.length);
      }
    }
    const results = await Promise.allSettled(Array.from({ length: 10 }, worker));
    const bad = results.find((r) => r.status === 'rejected');
    if (bad) {
      release(owned);
      throw bad.reason;
    }
    return { maps, release: () => release(owned) };
  }
  return {
    acquire,
    get bytes() {
      return decodedBytes;
    },
    get size() {
      return cache.size;
    },
  };
}

export function streaming(scene, manifest, pool, buildTile) {
  const available = new Set(manifest.tiles.map((t) => key(...t))),
    active = new Map(),
    failures = new Map();
  let instance = null,
    loading = null,
    lastCheck = -Infinity,
    focus = null,
    ahead = null;
  const wanted = (a, b) =>
    distance(a, b, focus) <= keepRadius || (ahead && distance(a, b, ahead) <= loadRadius);
  const stats = { loaded: 0, unloaded: 0, bytes: 0, peak: 0 };
  const at = (x, y) => active.get(key(...address(x, y)));
  function area(x, y) {
    const tile = at(x, y);
    if (!tile) return 0;
    const column = Math.floor(((west - y) / span) * 16) - (tile.col - 31) * 16;
    const row = Math.floor(((north - x) / span) * 16) - (tile.row - 49) * 16;
    return tile.areas[row * 16 + column] ?? 0;
  }
  const height = (x, y) => at(x, y)?.height(x, y) ?? 0;
  height.cut = (x, y) => at(x, y)?.height.cut(x, y) ?? false;
  height.water = (x, y) => at(x, y)?.height.water(x, y);

  async function load(col, row, progress, signal, interior = false) {
    const name = key(col, row);
    const url = interior ? '/data/deadmines' : '/data/tile-' + manifest.tileVersion + '-' + col + '-' + row;
    const pack = await manifest.readTile?.(col, row, signal);
    const data = pack?.data ?? (await request(url + '.json', 'json', signal));
    if (!interior && (data.col !== col || data.row !== row)) throw Error('ADT 坐标不匹配');
    const mini = data.mini ? new Image() : null;
    if (mini) mini.src = url + '.webp';
    const [buffer, maps] = await Promise.allSettled([
      pack?.buffer ?? request(url + '.bin', 'arrayBuffer', signal),
      pool.acquire(data.textures, progress, signal, data.textures.length >= 400),
    ]);
    if (maps.status === 'rejected') throw maps.reason;
    const group = new T.Group();
    group.name = interior ? 'Deadmines' : 'Azeroth_' + col + '_' + row;
    const tile = {
      col,
      row,
      group,
      mini,
      interior,
      areas: data.terrain?.areas,
      colliders: [],
      lights: [],
      extra: [],
      bytes: 0,
      distance: interior ? () => 0 : (p) => distance(col, row, p),
    };
    function dispose() {
      group.removeFromParent();
      tile.detach?.();
      tile.sparks?.dispose();
      tile.bursts?.dispose();
      const disposable = new Set(tile.extra);
      group.traverse((obj) => {
        if (obj.geometry) disposable.add(obj.geometry);
        if (obj.material) for (const m of [].concat(obj.material)) disposable.add(m);
        if (obj.isInstancedMesh) disposable.add(obj);
        if (obj.skeleton) disposable.add(obj.skeleton);
      });
      for (const resource of disposable) resource.dispose();
      maps.value.release();
    }
    tile.dispose = dispose;
    try {
      if (buffer.status === 'rejected') throw buffer.reason;
      signal?.throwIfAborted();
      tile.bytes = buffer.value.byteLength;
      await buildTile(tile, data, buffer.value, maps.value.maps, signal, focus);
      if (signal?.aborted || (!interior && (instance || (focus && !wanted(col, row))))) {
        dispose();
        return;
      }
      tile.attach();
      scene.add(group);
      if (interior) {
        loading?.controller.abort();
        instance = tile;
        for (const t of active.values()) {
          t.dispose();
          stats.bytes -= t.bytes;
          stats.unloaded++;
        }
        active.clear();
        return tile;
      }
      active.set(name, tile);
      stats.loaded++;
      stats.bytes += tile.bytes;
      stats.peak = Math.max(stats.peak, active.size);
      failures.delete(name);
    } catch (e) {
      dispose();
      throw e;
    }
  }
  function update(p, forecast = null) {
    if (instance) return;
    focus = p;
    ahead = forecast;
    const now = performance.now();
    if (now - lastCheck < 180) return;
    lastCheck = now;
    for (const [name, t] of active) {
      if (wanted(t.col, t.row)) continue;
      t.dispose();
      active.delete(name);
      stats.bytes -= t.bytes;
      stats.unloaded++;
    }
    if (loading) {
      // In particular, Home must not wait behind a remote cold conversion.
      if (!wanted(loading.a, loading.b)) loading.controller.abort();
      return;
    }
    const [col, row] = address(p.x, p.y);
    const nearby = [];
    for (let a = col - 1; a <= col + 1; a++)
      for (let b = row - 1; b <= row + 1; b++) {
        const name = key(a, b),
          d = distance(a, b, p);
        const predict = ahead ? distance(a, b, ahead) : Infinity;
        if (
          (d <= loadRadius || (active.size < 4 && predict <= loadRadius)) &&
          available.has(name) &&
          !active.has(name) &&
          !(failures.get(name) > now)
        )
          nearby.push({ a, b, d: d <= loadRadius ? d : loadRadius + predict, name });
      }
    const next = nearby.sort((a, b) => a.d - b.d)[0];
    if (!next) return;
    // After a sharp turn, drop a speculative tile before loading one
    // needed now. Never replace the collision neighborhood with a forecast.
    if (ahead && active.size >= 4) {
      let victim;
      for (const tile of active.values()) {
        if (tile.distance(p) > loadRadius && (!victim || tile.distance(p) > victim.distance(p)))
          victim = tile;
      }
      if (!victim) return;
      victim.dispose();
      active.delete(key(victim.col, victim.row));
      stats.bytes -= victim.bytes;
      stats.unloaded++;
    }
    loading = { ...next, controller: new AbortController() };
    return load(next.a, next.b, undefined, loading.controller.signal)
      .catch((e) => {
        if (e.name === 'AbortError') return;
        console.warn('地块加载失败，将重试', next.name, e);
        failures.set(next.name, performance.now() + 10000);
      })
      .finally(() => {
        loading = null;
        lastCheck = -Infinity;
      });
  }
  // Check a small safety margin around the rider, including neighboring
  // tiles that own parts of a large WMO. No new requests from this probe.
  function ready(p, radius) {
    const [col, row] = address(p.x, p.y);
    if (!at(p.x, p.y)) return false;
    for (let a = col - 1; a <= col + 1; a++)
      for (let b = row - 1; b <= row + 1; b++) {
        if (distance(a, b, p) > radius) continue;
        const id = key(a, b);
        if (available.has(id) && !active.has(id)) return false;
      }
    return true;
  }
  async function restore(point) {
    if (!available.has(key(...address(point.x, point.y)))) return false;
    // Called before the first frame. A bridge can belong to an adjacent
    // ADT, so wait for the normal working set before resolving the floor.
    lastCheck = -Infinity;
    for (let i = 0; i < 4; i++) {
      const task = update(point);
      if (!task) break;
      await task;
    }
    return !!at(point.x, point.y);
  }
  function drawMap(ctx, cx, cy) {
    for (const { mini, col, row } of active.values()) {
      if (!mini?.naturalWidth) continue;
      ctx.drawImage(
        mini,
        Math.round(160 + ((col - 31) * 512 - cx) * 3),
        Math.round(160 + ((row - 49) * 512 - cy) * 3),
        1536,
        1536,
      );
    }
  }
  return {
    load,
    dispose() {
      loading?.controller.abort();
      instance?.dispose();
      for (const tile of active.values()) tile.dispose();
      active.clear();
      stats.bytes = 0;
    },
    enterMine: (progress) => load(null, null, progress, undefined, true),
    get instance() {
      return instance;
    },
    leaveMine() {
      instance?.dispose();
      instance = null;
      lastCheck = -Infinity;
    },
    active,
    at,
    area,
    height,
    update,
    restore,
    ready,
    drawMap,
    address,
    stats,
    get textures() {
      return pool.size;
    },
    get textureBytes() {
      return pool.bytes;
    },
    get loading() {
      return loading?.name ?? null;
    },
    missing(x, y) {
      const id = key(...address(x, y));
      return !available.has(id)
        ? '已到达地图边缘'
        : failures.has(id)
          ? '地块加载失败，正在重试'
          : '正在加载前方地形…';
    },
  };
}
