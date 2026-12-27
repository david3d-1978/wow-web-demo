import * as T from 'three';
import { assetPack, placement, instanceMotion, animateRig, hasFX } from '/engine/rendering/renderer.js';
import { effectPool } from '/engine/animation/model-effects.js';
import { localLights } from '/engine/rendering/materials.js';
import { triangleIndex } from './walk.js';
import { binary, textures } from './scene-textures.js';

const identity = new T.Matrix4();
const maxResident = 10;
const maxTextureBytes = 96 * 1024 * 1024;

// Split by locality first, then keep copies of a given model together.
// Small interiors (including the inn) fit in one draw/texture batch.
function partition(placements) {
  const cells = new Map(),
    chunks = [];
  for (const loc of placements) {
    const [id, x, y, z] = loc;
    const key = placements.length <= 512 ? 0 : [x, y, z].map((n) => Math.floor((n + 32) / 64)).join(',');
    if (!cells.has(key)) cells.set(key, new Map());
    const models = cells.get(key);
    if (!models.has(id)) models.set(id, []);
    models.get(id).push(loc);
  }
  for (const cell of cells.values()) {
    let chunk;
    for (const [id, locs] of cell) {
      for (const loc of locs) {
        if (!chunk || chunk.count === 512 || (chunk.models.size === 64 && !chunk.models.has(id))) {
          chunk = { bounds: new T.Box3(), models: new Map(), rooms: new Set(), count: 0 };
          chunks.push(chunk);
        }
        for (const room of loc[10]) chunk.rooms.add(room);
        chunk.count++;
        chunk.bounds.expandByPoint(new T.Vector3().fromArray(loc, 1));
        if (!chunk.models.has(id)) chunk.models.set(id, []);
        chunk.models.get(id).push(loc);
      }
    }
  }
  return chunks;
}

async function build(chunk, pool, signal, compact) {
  const ids = [...chunk.models.keys()].sort((a, b) => a - b);
  const raw = await binary('doodads?ids=' + ids.join(','), signal);
  const n = new DataView(raw).getUint32(0, true);
  const data = JSON.parse(new TextDecoder().decode(new Uint8Array(raw, 4, n)));
  const lease = await pool.acquire(data.textures, null, signal, false);
  const root = new T.Group(),
    geometry = new Map();
  const pack = assetPack(root, data, raw.slice(4 + n), lease.maps, geometry);
  const lights = localLights(null),
    owned = [],
    rigs = [],
    motions = [],
    hulls = [],
    instances = [];
  const sparks = effectPool(root, lease.maps, { quads: 2048, edges: 256, range: compact ? 230 : 88 });
  let count = 0;
  function dispose() {
    root.removeFromParent();
    sparks.dispose();
    for (const rig of rigs) {
      rig.mixer.stopAllAction();
      rig.mixer.uncacheRoot(rig.mesh);
      rig.mesh.skeleton.dispose();
    }
    for (const mesh of instances) mesh.dispose();
    for (const [g] of geometry.values()) g.dispose();
    for (const m of pack.materials.values()) m.dispose();
    for (const m of owned) m.dispose();
    lease.release();
  }
  try {
    let slice = performance.now();
    signal.throwIfAborted();
    for (const [id, locs] of chunk.models) {
      const obj = data.props[id];
      if (!obj) continue;
      if (performance.now() - slice > 5) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        signal.throwIfAborted();
        slice = performance.now();
      }
      const mesh =
        !obj.bones && obj.parts.length ? new T.InstancedMesh(...pack.geometry(obj), locs.length) : null;
      if (mesh) {
        instances.push(mesh);
        root.add(mesh);
        const motion = instanceMotion(obj, mesh, lease.maps, owned);
        if (motion) motions.push(motion);
      }
      for (let i = 0; i < locs.length; i++) {
        const loc = locs[i],
          rgb = loc[9];
        const matrix = placement([...loc.slice(1, 9), 0, 0, 0, 0, 0, 0, 1]);
        if (obj.hull) {
          const [vertices, indices] = obj.hull;
          const pos = new T.BufferAttribute(pack.f32(vertices).slice(), 3);
          pos.applyMatrix4(matrix);
          hulls.push({ v: pos.array, t: pack.u16(indices), stride: 3 });
        }
        const tint = rgb ? new T.Color(...rgb.map((v) => 0.35 + (0.78 * v) / 255)) : null;
        mesh?.setMatrixAt(i, matrix);
        if (mesh && tint) mesh.setColorAt(i, tint);
        const rig = obj.bones ? pack.createRig(obj, String(id), true) : null;
        if (rig) {
          rigs.push(rig);
          rig.mesh.applyMatrix4(matrix);
          rig.mesh.updateMatrixWorld(true);
          rig.motion = instanceMotion(obj, rig.mesh, lease.maps, owned, false, tint);
        }
        lights.doodad(String(id), obj, matrix, rig);
        if (hasFX(obj)) sparks.add(obj, matrix, rig, rig?.mesh);
        count++;
      }
    }
    return {
      root,
      hull: hulls.length ? triangleIndex(hulls) : null,
      count,
      lights: lights.sources,
      emitters: sparks.sources.length,
      rigs: rigs.length,
      dispose,
      update(camera, dt, time) {
        for (const rig of rigs) {
          rig.mesh.visible = compact || rig.mesh.position.distanceToSquared(camera.position) < 110 ** 2;
          if (!rig.mesh.visible) continue;
          animateRig(rig, dt, camera);
          rig.motion?.(rig.animation, rig.actions[rig.animation]?.time ?? time, dt);
        }
        for (const update of motions) update(0, time, dt);
        sparks.update(dt, camera);
      },
    };
  } catch (error) {
    dispose();
    throw error;
  }
}

// Conservative room visibility, only for a complete connected portal graph.
// Start in every group whose bounds overlap the camera. A visible room can
// only reveal another indoor room through a portal intersecting the frustum.
function roomVisibility(building, { rooms, portals }) {
  if (!portals?.length) return;
  const nodes = new Map(rooms.map((id, i) => [id, { mesh: building.children[i], links: [] }]));
  for (const [a, b, ...v] of portals) {
    if (!nodes.has(a) || !nodes.has(b)) return;
    const box = new T.Box3(new T.Vector3().fromArray(v), new T.Vector3().fromArray(v, 3)).expandByScalar(0.5);
    nodes.get(a).links.push({ to: b, box });
    nodes.get(b).links.push({ to: a, box });
  }
  const visible = new Set([rooms[0]]);
  for (const id of visible) for (const e of nodes.get(id).links) visible.add(e.to);
  if (visible.size !== rooms.length) return;
  for (const node of nodes.values()) {
    node.window = new T.Box2();
    node.mesh.geometry.computeBoundingBox();
    node.bounds = node.mesh.geometry.boundingBox.clone().expandByScalar(2);
  }
  const frustum = new T.Frustum(),
    matrix = new T.Matrix4(),
    queue = [];
  const screen = new T.Box2(new T.Vector2(-1, -1), new T.Vector2(1, 1));
  const projected = new T.Box3(),
    aperture = new T.Box2();
  return (camera) => {
    visible.clear();
    if (camera) {
      camera.updateMatrixWorld();
      frustum.setFromProjectionMatrix(
        matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
      );
      queue.length = 0;
      for (const [id, node] of nodes) {
        node.window.makeEmpty();
        if (node.bounds.containsPoint(camera.position)) {
          node.window.copy(screen);
          visible.add(id);
          queue.push(node);
        }
      }
      // Intersect successive openings in screen space, so a turn in a
      // corridor also hides the rooms behind the turn. Merge alternate
      // paths conservatively. A portal crossing the near plane stays open.
      for (let i = 0; i < queue.length; i++) {
        const node = queue[i];
        for (const { box, to } of node.links) {
          const next = nodes.get(to);
          if (next.window.containsBox(node.window) || !frustum.intersectsBox(box)) continue;
          if (box.intersectsPlane(frustum.planes[5])) aperture.copy(node.window);
          else {
            projected.copy(box).applyMatrix4(matrix);
            aperture.min.copy(projected.min);
            aperture.max.copy(projected.max);
            aperture.intersect(node.window);
          }
          if (aperture.isEmpty() || next.window.containsBox(aperture)) continue;
          next.window.union(aperture);
          queue.push(next);
          visible.add(to);
        }
      }
    }
    for (const [id, node] of nodes) node.mesh.visible = !visible.size || visible.has(id);
    return visible.size ? visible : null;
  };
}

export function interior(scene, building, decor, obstacles, status) {
  const visibility = roomVisibility(building, decor);
  const chunks = partition(decor.placements);
  const pool = textures(),
    root = new T.Group();
  const lights = localLights(root, [], { value: 0.55 });
  for (const light of decor.lights) lights.add(identity, ...light);
  const fixed = lights.sources.length;
  const resident = new Map(),
    last = new T.Vector3(Infinity, 0, 0);
  const stop = new AbortController();
  let time = 0,
    queue = [],
    busy = false,
    missing = 0;
  scene.add(root);
  function report() {
    let count = 0,
      fx = 0,
      rigs = 0;
    obstacles?.clear();
    lights.sources.length = fixed;
    for (const layer of resident.values()) {
      if (layer.hull) obstacles?.add(layer.hull);
      count += layer.count;
      fx += layer.emitters;
      rigs += layer.rigs;
      lights.sources.push(...layer.lights);
    }
    status({
      count,
      fx,
      rigs,
      lights: lights.sources.length,
      bytes: pool.bytes,
      missing,
      loading: busy || queue.length > 0,
    });
  }
  function schedule(point) {
    last.copy(point);
    for (const c of chunks) c.distance = c.bounds.distanceToPoint(point);
    chunks.sort((a, b) => a.distance - b.distance);
    queue = [];
    for (const [c, layer] of resident) {
      if (c.distance > 136) {
        layer.dispose();
        resident.delete(c);
      }
    }
    for (const c of chunks.slice(0, maxResident)) {
      if (c.distance < 92 && !c.failed && !resident.has(c)) queue.push(c);
    }
    report();
  }
  async function load(c) {
    busy = true;
    try {
      const layer = await build(c, pool, stop.signal, chunks.length === 1);
      if (stop.signal.aborted || c.distance > 136) {
        layer.dispose();
        return;
      }
      resident.set(c, layer);
      root.add(layer.root);
      missing += c.count - layer.count - (c.missing || 0);
      c.missing = c.count - layer.count;
      // Keep the closest chunk even if its textures alone exceed the budget.
      for (
        let i = chunks.length - 1;
        i >= 0 && resident.size > 1 && (resident.size > maxResident || pool.bytes > maxTextureBytes);
        i--
      ) {
        const far = chunks[i];
        if (!resident.has(far)) continue;
        resident.get(far).dispose();
        resident.delete(far);
      }
    } catch (error) {
      if (stop.signal.aborted) return;
      c.failed = true;
      missing += c.count - (c.missing || 0);
      console.warn('WMO doodads', error);
    } finally {
      busy = false;
      if (!stop.signal.aborted) report();
    }
  }
  // An immersive start can be far beyond the preview's streaming radius.
  // Prime only nearby prop hulls and share the regular one-at-a-time queue.
  let pending;
  async function prime(point, signal) {
    schedule(point);
    while (!stop.signal.aborted) {
      signal.throwIfAborted();
      if (busy) {
        await pending;
        continue;
      }
      if (!queue.length || queue[0].distance > 8) return;
      const chunk = queue.shift();
      if (!resident.has(chunk)) await (pending = load(chunk));
    }
  }
  function update(camera, focus, dt, walking) {
    time += dt;
    if (focus.distanceToSquared(last) > 36) schedule(focus);
    if (!busy && queue.length) {
      const c = queue.shift();
      if (!resident.has(c)) pending = load(c);
      else report();
    }
    const visible = visibility?.(walking ? camera : null);
    for (const [chunk, layer] of resident) {
      let show = !visible;
      if (visible)
        for (const id of chunk.rooms)
          if (visible.has(id)) {
            show = true;
            break;
          }
      layer.root.visible = show;
      if (show) layer.update(camera, dt, time);
    }
    lights.update(camera, time);
  }
  function dispose() {
    visibility?.(null);
    stop.abort();
    obstacles?.clear();
    root.removeFromParent();
    for (const layer of resident.values()) layer.dispose();
    resident.clear();
    root.traverse((o) => {
      o.geometry?.dispose();
      o.material?.dispose();
    });
  }
  return { update, dispose, prime };
}
