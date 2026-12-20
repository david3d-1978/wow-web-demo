import * as T from '/three/three.module.js';
import { address, north, west, span, request } from './stream.js';
import { darkness } from './materials.js';
const moonlight = new T.Color(0x65799f);

// WDL layout: outer 17x17 corners and an extra sample in each cell.
// The short skirt hides cracks where a coarse edge meets full-resolution ADT.
function distantTile(col, row, bytes) {
  const heights = new Int16Array(bytes, 0, 545),
    points = [],
    uv = [],
    indices = [];
  function vertex(x, y, h) {
    points.push(north - (row - 49 + y / 16) * span, west - (col - 31 + x / 16) * span, h - 55);
    uv.push(x / 16, y / 16);
    return points.length / 3 - 1;
  }
  for (let i = 0; i < 289; i++) vertex(i % 17, Math.floor(i / 17), heights[i]);
  for (let i = 0; i < 256; i++) {
    const x = i % 16,
      y = Math.floor(i / 16),
      a = y * 17 + x;
    const m = vertex(x + 0.5, y + 0.5, heights[289 + i]);
    indices.push(a, a + 17, m, a + 17, a + 18, m, a + 18, a + 1, m, a + 1, a, m);
  }
  for (const [start, step] of [
    [0, 1],
    [16, 17],
    [288, -1],
    [272, -17],
  ]) {
    let previous;
    for (let i = 0; i <= 16; i++) {
      const a = start + i * step;
      const bottom = vertex(a % 17, Math.floor(a / 17), heights[a] - 20);
      if (i) indices.push(a - step, a, bottom, a - step, bottom, previous);
      previous = bottom;
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(points, 3));
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  g.setIndex(indices);
  const map = new T.DataTexture(new Uint8Array(bytes, 1090), 128, 128);
  map.colorSpace = T.SRGBColorSpace;
  map.magFilter = map.minFilter = T.LinearFilter;
  map.needsUpdate = true;
  const mesh = new T.Mesh(g, new T.MeshBasicMaterial({ map, side: T.DoubleSide }));
  mesh.name = 'WDL_' + col + '_' + row;
  return mesh;
}

export function horizon(scene, stream, available) {
  const tiles = new Map();
  let next = 0,
    level = 0;
  function release(key, t) {
    tiles.delete(key);
    t.controller?.abort();
    if (!t.mesh) return;
    t.mesh.removeFromParent();
    t.mesh.geometry.dispose();
    t.mesh.material.map.dispose();
    t.mesh.material.dispose();
  }
  async function load(item) {
    const { key, col, row } = item;
    const controller = (item.controller = new AbortController());
    try {
      const bytes = await request(
        '/data/horizon-' + col + '-' + row + '.bin',
        'arrayBuffer',
        controller.signal,
      );
      if (tiles.get(key) !== item) return;
      item.mesh = distantTile(col, row, bytes);
      item.mesh.visible = false;
      scene.add(item.mesh);
    } catch {
      // An isolated missing minimap must not block the detailed ADT.
      item.retry = performance.now() + 30000;
    } finally {
      item.controller = null;
    }
  }
  function update(dt, cam, altitude) {
    const target = T.MathUtils.smoothstep(altitude, 10, 165);
    if (!level && !target) return;
    level += (target - level) * (1 - Math.exp(-3 * dt));
    if (Math.abs(level - target) < 0.005) level = target;
    cam.far = 250 + 570 * level;
    cam.updateProjectionMatrix();
    if (!level) {
      for (const [key, t] of tiles) release(key, t);
      next = 0;
      return;
    }
    const now = performance.now();
    if (now >= next) {
      next = now + 170;
      const p = cam.position,
        [a, b] = address(p.x, p.y),
        wanted = [];
      for (let col = a - 2; col <= a + 2; col++)
        for (let row = b - 2; row <= b + 2; row++) {
          const key = col + ',' + row;
          if (!available.has(key)) continue;
          const dx = Math.max(0, Math.abs(north - (row - 48.5) * span - p.x) - span / 2);
          const dy = Math.max(0, Math.abs(west - (col - 30.5) * span - p.y) - span / 2);
          const d = Math.hypot(dx, dy);
          if (d < cam.far + 95) wanted.push({ key, col, row, d });
        }
      const keep = new Set(wanted.map((t) => t.key));
      for (const [key, t] of tiles) if (!keep.has(key)) release(key, t);
      let budget = 3;
      for (const t of tiles.values()) if (t.controller) budget--;
      for (const item of wanted.sort((a, b) => a.d - b.d)) {
        if (budget <= 0) break;
        const t = tiles.get(item.key) ?? item;
        if (t.mesh || t.controller || t.retry > now) continue;
        tiles.set(t.key, t);
        load(t);
        budget--;
      }
    }
    for (const [key, t] of tiles)
      if (t.mesh) {
        t.mesh.visible = !stream.active.get(key)?.group.visible;
        if (t.mesh.visible) t.mesh.material.color.set(0xffffff).lerp(moonlight, darkness.value);
      }
  }
  return {
    update,
    get level() {
      return level;
    },
    get count() {
      return tiles.size;
    },
    get visible() {
      let n = 0;
      for (const t of tiles.values()) if (t.mesh?.visible) n++;
      return n;
    },
  };
}
