import * as T from 'three';
import { assetPack } from '/engine/rendering/renderer.js';
const textureLoader = new T.TextureLoader();
// The converter deduplicates by BLP ID. Two independently switchable slots
// can share a BLP in one display and diverge in another.
function skinBindings(data) {
  if (!data.palettes?.length) return [];
  const variable = data.palettes[0].textures;
  const textures = [],
    lookup = new Map(),
    bindings = [];
  function bind(target, key, slot) {
    const index = target[key];
    if (index === undefined) return;
    const replaceable = slot in variable;
    const id = (replaceable ? slot : 'fixed') + '/' + index;
    if (!lookup.has(id)) {
      const value = data.textures[index],
        dest = textures.length;
      textures.push(value);
      lookup.set(id, dest);
      if (replaceable) {
        const [mode, file] = String(value).split('-');
        bindings.push({ dest, slot, mode: file ? mode : 'normal', file: Number(file ?? value) });
      }
    }
    target[key] = lookup.get(id);
  }
  for (const part of data.actor.parts) {
    const fx = part[4];
    bind(part, 0, fx.textureType);
    bind(fx, 'mask', fx.textureType);
    bind(fx, 'env', fx.envType);
    bind(fx, 'glow', fx.glowType);
    bind(fx, 'overlay', fx.overlayType);
  }
  for (const e of [...data.actor.emitters, ...data.actor.ribbons]) {
    bind(e, 'texture', e.textureType);
    for (const layer of e.layers ?? []) bind(layer, 'texture', layer.textureType);
  }
  data.textures = textures;
  return bindings;
}

export async function resources(fid, params, signal, pool) {
  const url = params.travel
    ? '/api/travel-mount?key=' + encodeURIComponent(params.travel)
    : params.resident
      ? '/api/resident?kind=' + encodeURIComponent(params.resident)
      : params.weapon
        ? '/api/weapon?key=' + encodeURIComponent(params.weapon)
        : '/api/model?' + new URLSearchParams({ id: fid, ...params });
  const response = await fetch(url, { signal });
  if (!response.ok) throw Error((await response.json()).error);
  const raw = await response.arrayBuffer(),
    n = new DataView(raw).getUint32(0, true);
  const data = JSON.parse(new TextDecoder().decode(new Uint8Array(raw, 4, n)));
  const bindings = skinBindings(data);
  const buf = raw.slice(4 + n);
  if (pool) {
    const batch = await pool.acquire(data.textures, null, signal, false);
    const root = new T.Group(), geometry = new Map();
    try {
      const pack = assetPack(root, data, buf, batch.maps, geometry);
      return { root, pack, geometry, data, release: batch.release };
    } catch (error) {
      batch.release();
      throw error;
    }
  }
  const maps = [],
    missing = [];
  if (data.body)
    for (const [tex, , , , fx] of data.actor.parts)
      if (fx.textureType === 1) data.textures[tex] = 'body-' + (data.model ?? fid);
  let cursor = 0;
  async function next() {
    while (cursor < data.textures.length && !signal.aborted) {
      const i = cursor++,
        id = String(data.textures[i]);
      const [mode, key] = id.includes('-') ? id.split('-') : ['normal', id];
      let t;
      if (key !== 'neutral')
        try {
          const url = '/api/texture?id=' + key + '&mode=' + mode;
          if (data.groups && mode === 'normal') {
            // WMO gloss/height alpha can be zero on fully visible surfaces.
            // Match scene-textures.js and bypass HTML image premultiplication.
            const response = await fetch(url, { signal });
            if (!response.ok) throw Error(response.status);
            const bitmap = await createImageBitmap(await response.blob(), {
              premultiplyAlpha: 'none',
              colorSpaceConversion: 'none',
            });
            t = new T.Texture(bitmap);
            t.needsUpdate = true;
            t.addEventListener('dispose', () => bitmap.close());
          } else t = await textureLoader.loadAsync(url);
        } catch {
          missing.push(key);
        }
      if (!t) {
        t = new T.DataTexture(new Uint8Array([170, 177, 186, 255]), 1, 1);
        t.needsUpdate = true;
      }
      t.flipY = false;
      t.wrapS = t.wrapT = T.RepeatWrapping;
      t.colorSpace = mode === 'mask' ? T.NoColorSpace : T.SRGBColorSpace;
      t.anisotropy = 4;
      maps[i] = t;
    }
  }
  await Promise.all(Array.from({ length: 6 }, next));
  if (signal.aborted) {
    maps.forEach((t) => t.dispose());
    signal.throwIfAborted();
  }
  const root = new T.Group(),
    geometry = params.resident || params.travel ? new Map() : null,
    pack = assetPack(root, data, buf, maps, geometry);
  return { root, pack, maps, bindings, data, missing, geometry };
}
