import * as T from 'three';

export async function binary(url, signal) {
  const response = await fetch('/api/' + url, { signal, cache: 'no-store' });
  if (!response.ok) throw Error((await response.json()).error);
  return response.arrayBuffer();
}

// Each stream loads one scene batch at a time. Reserve all shared entries before
// awaiting I/O so unloading the last neighbor cannot close their ImageBitmaps.
export function textures() {
  const cache = new Map();
  let bytes = 0;
  async function acquire(ids, progress, signal, dense) {
    const fresh = [],
      owned = [];
    for (const id of ids) {
      let record = cache.get(id);
      if (!record) {
        record = { id, refs: 0, size: 0 };
        cache.set(id, record);
        fresh.push(record);
      }
      record.refs++;
      owned.push(record);
    }
    function release() {
      for (const record of owned)
        if (--record.refs === 0) {
          cache.delete(record.id);
          bytes -= record.size;
          record.texture?.image?.close?.();
          record.texture?.dispose();
        }
    }
    let cursor = 0,
      done = 0;
    async function decode(r, chunk) {
      let bitmap;
      if (chunk.size)
        try {
          bitmap = await createImageBitmap(chunk, {
            premultiplyAlpha: 'none',
            colorSpaceConversion: 'none',
          });
        } catch {
          /* a missing BLP should not hide the terrain */
        }
      const texture = bitmap
        ? new T.Texture(bitmap)
        : new T.DataTexture(new Uint8Array([144, 148, 150, 255]), 1, 1);
      texture.flipY = false;
      texture.wrapS = texture.wrapT = T.RepeatWrapping;
      texture.colorSpace = String(r.id).startsWith('mask-') ? T.NoColorSpace : T.SRGBColorSpace;
      texture.anisotropy = 2;
      texture.needsUpdate = true;
      r.texture = texture;
      r.size = texture.image.width * texture.image.height * 4;
      bytes += r.size;
    }
    async function worker() {
      while (cursor < fresh.length) {
        signal.throwIfAborted();
        const batch = fresh.slice(cursor, cursor + 24);
        cursor += 24;
        const raw = await binary(
          'map-textures?dense=' + Number(dense) + '&keys=' + batch.map((r) => r.id).join(','),
          signal,
        );
        const view = new DataView(raw);
        let off = 0;
        await Promise.all(
          batch.map((r) => {
            const len = view.getUint32(off, true);
            off += 4;
            const block = new Blob([new Uint8Array(raw, off, len)], { type: 'image/webp' });
            off += len;
            return decode(r, block);
          }),
        );
        signal.throwIfAborted();
        done += batch.length;
        progress?.(done / fresh.length);
      }
    }
    const results = await Promise.allSettled(Array.from({ length: 3 }, worker));
    const bad = results.find((r) => r.status === 'rejected');
    if (bad) {
      release();
      throw bad.reason;
    }
    return { maps: owned.map((r) => r.texture), release };
  }
  return {
    acquire,
    get size() {
      return cache.size;
    },
    get bytes() {
      return bytes;
    },
  };
}
