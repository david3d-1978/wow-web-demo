import * as T from '/three/three.module.js';
import { batch } from './effects.js';
import { blending, keyIndex, sample } from '../rendering/materials.js';

const V = T.Vector3;
const random = () => Math.random() * 2 - 1;
// WebWowViewerCpp's emitter and GPU paths share a 128-value table. Each
// particle keeps its phase, including across pauses and variable frame rates.
const twinkleTable = Float32Array.from({ length: 128 }, () => Math.random());
const clamp = T.MathUtils.clamp;
const turn = new T.Matrix4().makeRotationZ(Math.PI / 2);

function evaluate(curve, clip, time, clock, c, fallback) {
  if (!curve) return fallback;
  const t = curve.period ? ((clock % curve.period) + curve.period) % curve.period : Math.max(0, time);
  return sample(curve.keys ?? curve.by[clip], t, c, fallback, curve.step);
}

// M2TextureTransform rotates and scales about the center of the texture.
// Sample each transform once, even when it drives several SKIN batches.
function uvAnimator(curves) {
  const q = new T.Quaternion(),
    to = new T.Quaternion(),
    matrix = new T.Matrix3();
  const targets = [];
  function update(id, time, clock) {
    const { rotation, scale, translation } = curves;
    const keys = rotation?.keys ?? rotation?.by?.[id];
    q.identity();
    if (keys?.length) {
      const t = rotation.period ? clock % rotation.period : time;
      const j = keyIndex(keys, t);
      const a = keys[j],
        b = keys[j + 1];
      q.fromArray(a, 1).normalize();
      if (b && !rotation.step && t > a[0])
        q.slerp(to.fromArray(b, 1).normalize(), (t - a[0]) / (b[0] - a[0]));
    }
    const sx = evaluate(scale, id, time, clock, 1, 1),
      sy = evaluate(scale, id, time, clock, 2, 1);
    const tx = evaluate(translation, id, time, clock, 1, 0) - 0.5,
      ty = evaluate(translation, id, time, clock, 2, 0) - 0.5;
    const { x, y, z, w } = q;
    const a = (1 - 2 * (y * y + z * z)) * sx,
      b = 2 * (x * y - z * w) * sy;
    const c = 2 * (x * y + z * w) * sx,
      d = (1 - 2 * (x * x + z * z)) * sy;
    matrix.set(a, b, 0.5 + a * tx + b * ty, c, d, 0.5 + c * tx + d * ty, 0, 0, 1);
    for (const target of targets) target.copy(matrix);
  }
  return { targets, update };
}

export function meshEffects(actor, mesh) {
  const animated = new Map();
  const transforms = new Map();
  actor.parts.forEach((part, i) => {
    const { effectTracks, uvRefs } = part[4],
      mat = mesh.material[i];
    if (effectTracks) animated.set(mat, effectTracks);
    uvRefs?.forEach((ref, j) => {
      if (ref < 0 || !actor.uvAnimations[ref]) return;
      if (!transforms.has(ref)) transforms.set(ref, uvAnimator(actor.uvAnimations[ref]));
      const targets = transforms.get(ref).targets,
        target = mat.userData.uvMatrices[j];
      if (!targets.includes(target)) targets.push(target);
    });
  });
  let clock = 0;
  return (id, time, dt) => {
    clock += dt;
    for (const animator of transforms.values()) animator.update(id, time, clock);
    for (const [mat, t] of animated) {
      mat.opacity = evaluate(t.alpha, id, time, clock, 1, 1) * evaluate(t.weight, id, time, clock, 1, 1);
      mat.visible = mat.opacity > 0.001 && !mat.userData.hiddenGeoset;
      if (mat.visible && mat.userData.layerWeights)
        mat.userData.layerWeights.set(
          evaluate(t.weight2, id, time, clock, 1, 1),
          evaluate(t.weight3, id, time, clock, 1, 1),
        );
      if (mat.visible && t.color) {
        mat.color.setRGB(
          evaluate(t.color, id, time, clock, 1, 1),
          evaluate(t.color, id, time, clock, 2, 1),
          evaluate(t.color, id, time, clock, 3, 1),
        );
        if (mat.userData.doodadTint) mat.color.multiply(mat.userData.doodadTint);
      }
    }
  };
}

function source(actor, e, rig, particle, placement, owner) {
  const offset = new V(...e.position);
  const bone = rig?.bones[e.bone];
  const parent = bone ?? owner ?? rig?.mesh;
  if (bone) offset.sub(new V().fromArray(actor.bones[e.bone], 1));
  const base = new T.Matrix4().makeTranslation(offset);
  if (particle) base.multiply(turn);
  if (!parent && placement) base.premultiply(placement);
  const matrix = new T.Matrix4();
  const anchor = {
    getWorldPosition(out) {
      out.setFromMatrixPosition(base);
      return parent ? out.applyMatrix4(parent.matrixWorld) : out;
    },
  };
  return {
    e,
    anchor,
    owner,
    live: { length: 0 },
    alpha: 1,
    brightness: 1,
    matrix,
    clock: 0,
    clip: null,
    time: 0,
    move(dt, time, clip) {
      this.clock += dt;
      this.time = time;
      this.clip = clip;
      if (parent) matrix.multiplyMatrices(parent.matrixWorld, base);
      else matrix.copy(base);
    },
    get(name, c = 1, fallback = e[name] ?? 0, ago = 0) {
      if (name === 'enabled' && this.spell && !this.spell.active) return 0;
      return evaluate(e.tracks[name], this.clip, this.time - ago, this.clock - ago, c, fallback);
    },
  };
}

// Each edge stores both ends in model space at birth. A moving head is drawn
// between samples so that emission frequency is independent of display FPS.
function ribbon(group, maps, src, n) {
  const { e, matrix } = src;
  const g = new T.BufferGeometry();
  function attr(name, size) {
    const a = new T.BufferAttribute(new Float32Array(n * 2 * size), size).setUsage(T.DynamicDrawUsage);
    g.setAttribute(name, a);
    return a;
  }
  const xyz = attr('position', 3),
    uv = attr('uv', 2),
    color = attr('color', 4);
  const indices = [];
  for (let j = 0; j < n * 2 - 2; j += 2) indices.push(j, j + 1, j + 2, j + 1, j + 3, j + 2);
  g.setIndex(indices);
  g.setDrawRange(0, 0);
  const mat = new T.MeshBasicMaterial({
    map: maps[e.texture],
    side: T.DoubleSide,
    vertexColors: true,
    depthWrite: false,
    depthTest: !(e.flags & 8),
    transparent: true,
    alphaTest: e.blend === 1 ? 0.5 : 0,
    ...blending(e.blend),
  });
  const mesh = new T.Mesh(g, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = e.priority * 10 + (e.blend === 4 ? 4 : 3);
  group.add(mesh);
  const history = Array.from({ length: n }, () => ({
    a: new V(),
    b: new V(),
    color: new T.Vector4(),
    time: 0,
  }));
  const top = new V(),
    bottom = new V(),
    prevTop = new V(),
    prevBottom = new V(),
    axis = new V();
  const interval = Math.max(1 / e.rate, e.life / (n - 2));
  let first = 0,
    count = 0,
    next = 0,
    on = false;
  function record(edge, ago, dt) {
    const t = dt ? clamp(1 - ago / dt, 0, 1) : 1;
    edge.a.lerpVectors(prevBottom, bottom, t);
    edge.b.lerpVectors(prevTop, top, t);
    edge.color.set(
      src.get('color', 1, 1, ago),
      src.get('color', 2, 1, ago),
      src.get('color', 3, 1, ago),
      src.get('alpha', 1, 1, ago),
    );
    edge.time = src.clock - ago;
  }
  function reset() {
    first = count = next = 0;
    on = false;
    g.setDrawRange(0, 0);
  }
  function update(dt) {
    const now = src.clock;
    while (count && now - history[first].time > e.life) {
      first = (first + 1) % n;
      count--;
    }
    const enabled = !!src.get('enabled', 1, 1);
    if (enabled) {
      axis.setFromMatrixColumn(matrix, 1);
      top.setFromMatrixPosition(matrix).addScaledVector(axis, src.get('above', 1, 1));
      bottom.setFromMatrixPosition(matrix).addScaledVector(axis, -src.get('below', 1, 1));
      if (!on) {
        first = count = 0;
        next = now;
        prevTop.copy(top);
        prevBottom.copy(bottom);
      }
      while (next <= now && count < n - 1) {
        record(history[(first + count++) % n], now - next, dt);
        next += interval;
      }
      record(history[(first + count) % n], 0, dt);
      prevTop.copy(top);
      prevBottom.copy(bottom);
    }
    on = enabled;
    // The first sample after a reset is already the head. Do not submit a
    // degenerate segment until there are two distinct sample times.
    const length = count + Number(on && count > 0 && now - history[(first + count - 1) % n].time > 1e-6);
    g.setDrawRange(0, Math.max(0, length - 1) * 6);
    if (length < 2) return;
    const [rows, cols] = e.grid,
      slot = src.get('slot');
    const u = (slot % cols) / cols + src.get('scroll', 1),
      v = Math.floor(slot / cols) / rows + src.get('scroll', 2);
    for (let i = 0; i < length; i++) {
      const edge = history[(first + i) % n],
        age = now - edge.time,
        z = e.gravity * age * age;
      const { a, b, color: c } = edge;
      xyz.setXYZ(2 * i, a.x, a.y, a.z + z);
      xyz.setXYZ(2 * i + 1, b.x, b.y, b.z + z);
      uv.setXY(2 * i, u + age / e.life / cols, v);
      uv.setXY(2 * i + 1, u + age / e.life / cols, v + 1 / rows);
      const r = c.x * src.brightness,
        g = c.y * src.brightness,
        b1 = c.z * src.brightness,
        a1 = c.w * src.alpha;
      color.setXYZW(2 * i, r, g, b1, a1);
      color.setXYZW(2 * i + 1, r, g, b1, a1);
    }
    for (const a of [xyz, uv, color]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, length * 2 * a.itemSize);
      a.needsUpdate = true;
    }
  }
  return { update, reset, mesh };
}

function path(points) {
  const p = points.map((v) => new V(...v));
  if ((p.length - 1) % 3) return new T.CatmullRomCurve3(p);
  const curve = new T.CurvePath();
  for (let i = 0; i + 3 < p.length; i += 3) curve.add(new T.CubicBezierCurve3(...p.slice(i, i + 4)));
  return curve;
}

// Pool simulation state per emitter, but instance quads across compatible bones.
function emitter(src, g, capacity) {
  const { e, matrix } = src;
  const spline = e.spline && path(e.spline);
  const limit = Math.floor(capacity / (e.trail && e.head ? 2 : 1));
  const pool = [];
  const tiles = e.grid[0] * e.grid[1];
  const cellStart = e.randomStart ? Math.floor(Math.random() * tiles) : 0;
  const threshold = e.blend === 1 ? 128 / 255 : e.blend ? 1 / 255 : 0;
  const pos = new V(),
    velocity = new V(),
    wind = new V(...e.wind),
    previous = e.follow && !e.local ? new V() : null,
    planeX = e.plane ? new V(1, 0, 0) : null,
    planeY = e.plane ? new V(0, 1, 0) : null,
    radial = e.stopAtCenter ? new V() : null;
  let live = 0,
    fraction = 0,
    fresh = true;
  function reset() {
    live = fraction = 0;
    src.live.length = 0;
    fresh = true;
  }
  function spawn(age) {
    if (live >= limit) return;
    const life = clamp(src.get('life', 1, e.life, age) + e.lifeVar * random(), 0, 60);
    if (age >= life) return;
    const p = (pool[live++] ??= {
      start: new V(),
      speed: new V(),
      gravity: new V(),
      uv: e.layers ? new Float32Array(8) : null,
    });
    if (e.twinkle) p.phase = Math.floor(Math.random() * 128);
    p.age = age;
    p.life = life;
    const theta = random() * src.get('spread'),
      az = random() * src.get('azimuth');
    const x = src.get('width'),
      y = src.get('depth'),
      z = src.get('zSource');
    const dir = p.speed,
      start = p.start;
    if (spline) {
      const t = clamp(x + Math.random() * (y - x), 0, 1);
      start.copy(spline.getPointAt(t));
      dir.set(0, 0, 1);
      if (theta) dir.applyAxisAngle(spline.getTangentAt(t), theta);
    } else if (e.shape === 2) {
      dir.set(Math.cos(theta) * Math.cos(az), Math.cos(theta) * Math.sin(az), Math.sin(theta));
      start.copy(dir).multiplyScalar(x + Math.random() * (y - x));
      if (e.up) dir.set(0, 0, 1);
    } else {
      start.set(random() * x * 0.5, random() * y * 0.5, 0);
      dir.set(Math.sin(theta) * Math.cos(az), Math.sin(theta) * Math.sin(az), Math.cos(theta));
    }
    if (e.shape === 2 ? z !== 0 : z >= 0.001) dir.set(start.x, start.y, start.z - z).normalize();
    dir.multiplyScalar(src.get('speed') * (1 + random() * src.get('variation')));
    if (!e.local) {
      dir.add(start).applyMatrix4(matrix);
      start.applyMatrix4(matrix);
      dir.sub(start);
    }
    p.gravity.set(
      src.get('gravity', 1, e.gravity[0]),
      src.get('gravity', 2, e.gravity[1]),
      src.get('gravity', 3, e.gravity[2]),
    );
    p.angle = e.spin[0] + random() * e.spin[1];
    p.spin = e.spin[2] + random() * e.spin[3];
    if (e.randomSpin && Math.random() < 0.5) {
      p.angle = -p.angle;
      p.spin = -p.spin;
    }
    const vary = random();
    p.sx = Math.max(0.0001, 1 + e.scaleVar[0] * vary);
    p.sy = e.independentScale ? Math.max(0.0001, 1 + e.scaleVar[1] * random()) : p.sx;
    p.cell = e.randomCell ? Math.floor(Math.random() * tiles) : cellStart;
    if (p.uv)
      for (let j = 0; j < 4; j++) {
        p.uv[j] = Math.random();
        p.uv[4 + j] = e.uvSpeed[j] + random() * e.uvSpeed[j + 4];
      }
  }
  const { center, tint, params, trail, scroll, cutoff } = g.attributes;
  const mult = e.mult ?? [1, 1];
  function draw(p, t, isTrail, size) {
    const tail = isTrail ? (e.growTail ? Math.min(p.age, e.tail) : e.tail) : 0;
    const i = g.instanceCount++,
      age = p.age;
    center.setXYZ(i, pos.x, pos.y, pos.z);
    cutoff.setX(i, Math.max(threshold, sample(e.cutoff, t, 1, 0)));
    // Reuse the trail attribute for a velocity-facing head. A zero-speed
    // head still uses its ordinary billboard. Plane bases are batch-optional.
    const align = !isTrail && e.alignVelocity && velocity.lengthSq() > 2.3841858e-7;
    if (align && !e.plane) trail.setXYZW(i, velocity.x, velocity.y, velocity.z, -1);
    else trail.setXYZW(i, velocity.x * tail, velocity.y * tail, velocity.z * tail, Number(isTrail));
    let angle = p.angle + age * p.spin;
    if (e.plane && !isTrail) {
      g.attributes.planeX.setXYZ(i, planeX.x, planeX.y, planeX.z);
      g.attributes.planeY.setXYZ(i, planeY.x, planeY.y, planeY.z);
      if (align) {
        const x = velocity.dot(planeX), y = velocity.dot(planeY);
        if (x || y) angle += Math.atan2(-y, -x);
      }
    }
    tint.setXYZW(
      i,
      sample(e.color, t, 1) * mult[0] * src.brightness,
      sample(e.color, t, 2) * mult[0] * src.brightness,
      sample(e.color, t, 3) * mult[0] * src.brightness,
      sample(e.alpha, t) * mult[1] * src.alpha,
    );
    const cells = isTrail ? e.tailCells : e.cells;
    const tile = (Math.floor(sample(cells, t, 1, 0)) + (isTrail ? cellStart : p.cell)) % tiles;
    params.setXYZW(
      i,
      sample(e.scale, t) * size * p.sx,
      sample(e.scale, t, 2) * size * p.sy,
      angle,
      tile,
    );
    if (scroll) for (let j = 0; j < 4; j++) scroll.array[4 * i + j] = p.uv[j] + p.uv[4 + j] * age;
  }
  function update(dt) {
    if (previous) {
      pos.setFromMatrixPosition(matrix);
      if (!fresh && dt > 0) {
        const [lo, a, hi, b] = e.follow;
        velocity.subVectors(pos, previous);
        const factor =
          hi === lo ? 0 : clamp(a + ((b - a) * (velocity.length() / dt - lo)) / (hi - lo), 0, 1);
        for (let j = 0; j < live; j++) pool[j].start.addScaledVector(velocity, factor);
      }
      previous.copy(pos);
    }
    for (let i = live - 1; i >= 0; i--) {
      const p = pool[i];
      if ((p.age += dt) >= p.life) {
        pool[i] = pool[--live];
        pool[live] = p;
      }
    }
    // One-shot casts start empty. Integrate short emission spikes from the
    // first frame instead of warming a full lifetime of spell particles.
    if (fresh && src.spell) {
      fresh = false;
      fraction = 0.5;
    }
    if (fresh) {
      fresh = false;
      const rate = clamp(src.get('rate'), 0, 1500);
      // Warm continuous effects, without inventing a trail for a past pose.
      if (rate && src.get('enabled', 1, 1)) {
        const span = clamp(src.get('life'), 0, 60);
        const count = Math.min(limit, Math.ceil(span * rate));
        for (let i = 0; i < count; i++) spawn(((i + Math.random()) * span) / count);
      }
    } else {
      const steps = Math.ceil(dt * (src.spell ? 180 : 120));
      for (let j = 0; j < steps; j++) {
        const ago = dt * (1 - (j + 0.5) / steps);
        if (!src.get('enabled', 1, 1, ago)) continue;
        fraction += (clamp(src.get('rate', 1, e.rate, ago) + random() * e.rateVar, 0, 1500) * dt) / steps;
        while (fraction >= 1) {
          fraction--;
          spawn(ago);
        }
      }
    }
    const size = matrix.getMaxScaleOnAxis();
    if (e.plane && e.local) {
      planeX.setFromMatrixColumn(matrix, 0).normalize();
      planeY.setFromMatrixColumn(matrix, 1).normalize();
    }
    for (let i = 0; i < live; i++) {
      const p = pool[i],
        a = p.age,
        t = a / p.life;
      let scale = size;
      if (e.twinkle) {
        const [speed, percent, low, high] = e.twinkle;
        const value = twinkleTable[(Math.trunc(a * speed) + p.phase) & 127];
        if (value > percent) continue;
        scale *= low + (high - low) * value;
        if (scale <= 0) continue;
      }
      // Negative M2 drag accelerates embers away from the wing. Integrate
      // velocity and position together so the trail uses the current speed.
      const growth = Math.min(12, -e.drag * a);
      const travel = Math.abs(e.drag) > 1e-5 ? -Math.expm1(growth) / e.drag : a;
      const acceleration = Math.abs(e.drag) > 1e-5 ? (a - travel) / e.drag : 0.5 * a * a;
      pos
        .copy(p.start)
        .addScaledVector(p.speed, travel)
        .addScaledVector(wind, acceleration)
        .addScaledVector(p.gravity, acceleration);
      velocity
        .copy(p.speed)
        .multiplyScalar(Math.exp(growth))
        .addScaledVector(wind, travel)
        .addScaledVector(p.gravity, travel);
      // Inward sphere effects expire at the emitter instead of passing
      // through it and reappearing on the opposite side.
      if (radial) {
        if (e.local) radial.copy(pos);
        else radial.setFromMatrixPosition(matrix).sub(pos).negate();
        if (radial.dot(velocity) > 0) {
          pool[i--] = pool[--live];
          pool[live] = p;
          continue;
        }
      }
      if (e.local) {
        velocity.add(pos).applyMatrix4(matrix);
        pos.applyMatrix4(matrix);
        velocity.sub(pos);
      }
      if (e.head) draw(p, t, false, scale);
      if (e.trail) draw(p, t, true, scale);
    }
    src.live.length = live;
  }
  return { update, reset };
}

// Game tiles share one pool across placements. Actors and the inspector own
// smaller pools with independent clocks. No GPU buffers until first use.
export function effectPool(group, maps, { quads = 4096, edges = 2048, range = 165 } = {}) {
  const batches = new Map(),
    sources = [],
    point = new V();
  const sets = new Map();
  let sealed = false;
  function add(actor, placement, rig, owner = null, textures = maps, spell = null) {
    if (sealed) throw Error('Clear the effect pool before changing its owners');
    if (!sets.has(textures)) sets.set(textures, sets.size);
    function register(e, b) {
      const s = source(actor, e, rig, !!b, placement, owner);
      s.batch = b;
      s.rig = rig;
      s.spell = spell;
      s.textures = textures;
      s.active = false;
      s.previousPosition = owner ? new V() : null;
      sources.push(s);
    }
    for (const e of actor.emitters ?? []) {
      const key = JSON.stringify([
        sets.get(textures),
        e.texture,
        e.blend,
        e.priority,
        e.grid,
        e.layers,
        e.uvScale,
        e.thirdRGB,
        e.plane,
      ]);
      if (!batches.has(key)) batches.set(key, { size: 0, mesh: null });
      register(e, batches.get(key));
    }
    for (const e of actor.ribbons ?? []) register(e, null);
  }
  function allocate(list, budget) {
    // Small flames and sparks get their full quota before large smoke banks.
    let remaining = list.length;
    for (const s of list.sort((a, b) => a.e.capacity - b.e.capacity)) {
      const min = s.batch ? (s.e.head && s.e.trail ? 2 : 1) : 4;
      const share = Math.min(s.e.capacity, Math.max(min, Math.floor(budget / remaining--)));
      s.capacity = share <= budget ? share : 0;
      budget -= s.capacity;
      if (s.batch) s.batch.size += s.capacity;
    }
  }
  function prepare(s) {
    const b = s.batch;
    if (!b) return ribbon(group, s.textures, s, s.capacity);
    if (!b.mesh) {
      b.mesh = batch(group, s.textures[s.e.texture], s.e, b.size, s.textures);
      b.mesh.geometry.instanceCount = 0;
      b.attributes = Object.values(b.mesh.geometry.attributes).filter((a) => a.isInstancedBufferAttribute);
    }
    return emitter(s, b.mesh.geometry, s.capacity);
  }
  function resetSource(s) {
    s.sim?.reset();
    if (s.sim?.mesh) s.sim.mesh.visible = false;
    s.clock = 0;
    s.active = false;
  }
  function reset() {
    for (const s of sources) resetSource(s);
    for (const b of batches.values()) if (b.mesh) b.mesh.visible = false;
  }
  function release(mesh) {
    if (!mesh) return;
    mesh.removeFromParent();
    mesh.geometry.dispose();
    mesh.material.dispose();
  }
  function clear() {
    for (const b of batches.values()) release(b.mesh);
    for (const s of sources) release(s.sim?.mesh);
    sources.length = 0;
    batches.clear();
    sets.clear();
    sealed = false;
  }
  function update(dt, camera = null, time = null, id = null) {
    if (!sources.length) return;
    if (!sealed) {
      allocate(
        sources.filter((s) => s.batch),
        quads,
      );
      allocate(
        sources.filter((s) => !s.batch),
        edges,
      );
      sealed = true;
    }
    for (const b of batches.values()) if (b.mesh) b.mesh.geometry.instanceCount = 0;
    dt = clamp(dt, 0, 0.25);
    for (const s of sources) {
      if (!s.capacity) continue;
      if (s.spell) {
        if (s.serial !== s.spell.serial) {
          s.serial = s.spell.serial;
          resetSource(s);
        }
        if (!s.spell.active && !s.live.length && !s.sim?.mesh?.visible) continue;
      }
      if (camera) {
        const dist = s.anchor.getWorldPosition(point).distanceToSquared(camera.position);
        if ((s.owner && !s.owner.visible) || dist > range * range) {
          if (s.active) resetSource(s);
          continue;
        }
        // One/One ignores alpha. Premultiplied overlays need both factors.
        // Multiplicative modes (5/6) must not fade toward black.
        const fade = 1 - T.MathUtils.smoothstep(dist, range * range * 0.4, range * range);
        const blend = s.e.blend;
        if (blend === 3 || blend === 7) s.brightness = fade;
        if (blend <= 2 || blend === 4 || blend === 7) s.alpha = fade;
        if (s.previousPosition) {
          if (s.active && s.previousPosition.distanceToSquared(point) > 144) resetSource(s);
          s.previousPosition.copy(point);
        }
      }
      const clip = id ?? s.rig?.animation ?? 0;
      if (s.active && s.clip !== clip) resetSource(s);
      s.sim ??= prepare(s);
      s.active = true;
      s.move(dt, time ?? s.spell?.time ?? s.rig?.actions[clip]?.time ?? s.clock + dt, clip);
      s.sim.update(dt);
      if (s.sim.mesh) s.sim.mesh.visible = s.sim.mesh.geometry.drawRange.count > 0;
    }
    for (const b of batches.values()) {
      if (!b.mesh) continue;
      const count = b.mesh.geometry.instanceCount;
      b.mesh.visible = count > 0;
      if (count)
        for (const a of b.attributes) {
          a.clearUpdateRanges();
          a.addUpdateRange(0, count * a.itemSize);
          a.needsUpdate = true;
        }
    }
  }
  return { add, update, reset, sources, clear, dispose: clear };
}

export function modelEffects(group, maps, actor, rig) {
  const pool = effectPool(group, maps);
  pool.add(actor, null, rig);
  return { reset: pool.reset, update: (dt, time, id) => pool.update(dt, null, time, id) };
}
