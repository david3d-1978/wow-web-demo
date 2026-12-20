// CPU check of the actual Three.js rig and effect buffers. No network, DOM or GPU.
import { registerHooks } from 'node:module';
import { readSync } from 'node:fs';
import * as T from 'three';

registerHooks({
  resolve(name, ctx, next) {
    if (name === '/three/three.module.js') return next('three', ctx);
    return next(name, ctx);
  },
});
const { assetPack } = await import('../engine/rendering/renderer.js');
const { modelEffects, meshEffects } = await import('../engine/animation/model-effects.js');

function check(raw) {
  const len = raw.readUInt32LE();
  const data = JSON.parse(raw.toString('utf8', 4, len + 4)),
    actor = data.actor;
  const root = new T.Group(),
    group = new T.Group();
  const maps = data.textures.map(() => new T.Texture());
  const pack = assetPack(root, data, raw.buffer.slice(len + 4), maps);
  const ids = Object.keys(actor.clips);
  const rig = ids.length && actor.bones.length ? pack.createRig(actor, 'preview') : null;
  const mesh = rig?.mesh ?? new T.Mesh(...pack.geometry(actor));
  const surfaces = meshEffects(actor, mesh);
  const fx = modelEffects(group, maps, actor, rig);
  let maxQuads = 0,
    maxEdges = 0;
  function inspect() {
    let quads = 0,
      edges = 0;
    for (const { geometry: g } of group.children) {
      if (g.isInstancedBufferGeometry) {
        if (g.instanceCount > g.attributes.center.count) throw Error('instance overflow');
        quads += g.instanceCount;
      } else {
        if (g.drawRange.count > g.index.count) throw Error('ribbon overflow');
        edges += g.drawRange.count / 6;
      }
      for (const a of Object.values(g.attributes)) {
        const count = (a.isInstancedBufferAttribute ? g.instanceCount : a.count) * a.itemSize;
        for (let i = 0; i < count; i++) if (!Number.isFinite(a.array[i])) throw Error('nonfinite vertex');
      }
    }
    maxQuads = Math.max(maxQuads, quads);
    maxEdges = Math.max(maxEdges, edges);
  }
  const missing = () => (actor.emitters.length && !maxQuads) || (actor.ribbons.length && !maxEdges);
  function simulate(id, dense, period = 0) {
    if (rig) {
      rig.mixer.stopAllAction();
      rig.actions[id].reset().play().paused = true;
    }
    fx.reset();
    const duration = actor.clips[id]?.[0] ?? 1;
    const steps = dense ? Math.ceil((period || Math.min(30, duration)) * 12) : 2;
    for (let frame = 0; frame < steps; frame++) {
      const time = dense ? (frame / 12) % duration : duration * (0.4 + frame * 0.1);
      const dt = dense ? 1 / 12 : Math.min(duration * 0.1, 0.1);
      if (rig) {
        rig.actions[id].time = time;
        rig.mixer.update(0);
        mesh.updateMatrixWorld(true);
      }
      surfaces(id, time, dt);
      fx.update(dt, time, id);
      if (dense || frame === 1) inspect();
      if (dense && !missing()) break;
    }
  }
  const actions = ids.length ? ids : [null];
  for (const id of actions) simulate(id, false);
  // A short attack/death pulse can be over long before mid-clip.
  for (const id of actions) {
    if (!missing()) break;
    simulate(id, true);
  }
  // Global timers keep running across action loops (e.g. foxpet at 110 s).
  if (missing()) {
    let period = 0;
    for (const e of [...actor.emitters, ...actor.ribbons])
      for (const t of Object.values(e.tracks)) period = Math.max(period, t.period || 0);
    if (period) simulate(actions[0], true, Math.min(period, 300));
  }
  return [ids.length, maxQuads, maxEdges, group.children.length];
}

function read(n) {
  const buf = Buffer.alloc(n);
  for (let i = 0; i < n;) {
    const step = readSync(0, buf, i, n - i);
    if (!step) throw Error('unexpected end of model');
    i += step;
  }
  return buf;
}
for (;;) {
  const n = read(4).readUInt32LE();
  if (!n) break;
  const raw = read(n);
  // Reproducible particle variations, isolated to this audit process.
  let seed = 42;
  Math.random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  try {
    console.log(JSON.stringify(check(raw)));
  } catch (e) {
    console.log(JSON.stringify(String(e.message).slice(0, 120)));
  }
}
