import * as T from '/three/three.module.js';
import { blending, sample } from './materials.js';

export function materialMotion(mat, fx, once = false) {
  if (fx.scroll) mat.map = mat.map.clone();
  return (time) => {
    const get = (track, c = 1) => (track ? sample(track[1], once ? time : time % (track[0] || 1), c) : 1);
    if (fx.color) mat.color.setRGB(get(fx.color), get(fx.color, 2), get(fx.color, 3));
    mat.opacity = get(fx.opacity) * get(fx.weight);
    if (fx.scroll) mat.map.offset.set(get(fx.scroll), get(fx.scroll, 2));
  };
}

const random = () => Math.random() * 2 - 1;
const V = T.Vector3;
function spawn(source, age) {
  const { e, anchor } = source;
  const v = e.speed * (1 + random() * e.variation),
    az = random() * (e.azimuth || Math.PI * 2) * 0.5,
    el = random() * e.spread;
  const dir = new V(Math.sin(el) * Math.cos(az), Math.sin(el) * Math.sin(az), Math.cos(el));
  const start = (
    e.shape === 2
      ? dir.clone().multiplyScalar(e.width + Math.random() * (e.depth - e.width))
      : new V(random() * e.width * 0.5, random() * e.depth * 0.5, 0)
  )
    .add(anchor.position)
    .applyMatrix4(anchor.parent.matrixWorld);
  const speed = dir.transformDirection(anchor.parent.matrixWorld).multiplyScalar(v * source.scale);
  if (source.inverse) {
    start.applyMatrix4(source.inverse);
    speed.transformDirection(source.inverse).multiplyScalar(v);
  }
  return {
    start,
    speed,
    age,
    angle: e.spin[0] + random() * e.spin[1],
    spin: e.spin[2] + random() * e.spin[3],
  };
}

// Render billboard quads in batches per BLP texture, blend mode and atlas layout.
function batch(scene, texture, e, capacity) {
  const g = new T.InstancedBufferGeometry().copy(new T.PlaneGeometry(2, 2));
  const attributes = { center: 3, tint: 4, params: 4, trail: 3 };
  for (const [key, n] of Object.entries(attributes))
    g.setAttribute(
      key,
      new T.InstancedBufferAttribute(new Float32Array(capacity * n), n).setUsage(T.DynamicDrawUsage),
    );
  const mat = new T.ShaderMaterial({
    uniforms: { sheet: { value: texture }, grid: { value: new T.Vector2(e.grid[1], e.grid[0]) } },
    depthWrite: false,
    transparent: true,
    ...blending(e.blend),
    vertexShader: `
    attribute vec3 center,trail;attribute vec4 tint,params;
    varying vec2 tex;varying vec4 rgba;uniform vec2 grid;
    void main(){
     vec4 p=viewMatrix*vec4(center,1.);
     float s=sin(params.z),c=cos(params.z);
     vec3 tail=mat3(viewMatrix)*trail;
     if(dot(tail.xy,tail.xy)>.0001){
       p.xyz-=tail*uv.x;
       p.xy+=normalize(vec2(-tail.y,tail.x))*position.y*params.y;
     }else p.xy+=mat2(c,s,-s,c)*(position.xy*params.xy);
     tex=(vec2(uv.x,1.-uv.y)+vec2(mod(params.w,grid.x),floor(params.w/grid.x)))/grid;
     rgba=tint;rgba.a*=1.-smoothstep(85.,165.,-p.z);
     gl_Position=projectionMatrix*p;
    }`,
    fragmentShader: `
    uniform sampler2D sheet;varying vec2 tex;varying vec4 rgba;
    void main(){
     gl_FragColor=texture2D(sheet,tex)*rgba;
     ${e.blend === 1 ? 'if(gl_FragColor.a<0.5) discard;' : ''}
     #include <colorspace_fragment>
    }`,
  });
  const mesh = new T.Mesh(g, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = e.blend === 4 ? 4 : 3;
  scene.add(mesh);
  return g;
}

export function particles(scene, maps) {
  const sources = [],
    batches = new Map(),
    pos = new V();
  function add(obj, matrix, rig, spell = null, owner = null) {
    for (const e of obj.emitters) {
      const anchor = new T.Object3D();
      anchor.position.fromArray(e.position);
      if (rig) {
        anchor.position.sub(new V().fromArray(obj.bones[e.bone], 1));
        rig.bones[e.bone].add(anchor);
      } else {
        const parent = new T.Object3D();
        parent.applyMatrix4(matrix);
        parent.add(anchor);
        parent.updateMatrixWorld();
      }
      const k = [e.texture, e.blend, ...e.grid].join(':');
      if (!batches.has(k)) batches.set(k, { e, capacity: 0 });
      const group = batches.get(k);
      group.capacity +=
        Math.ceil(e.life * Math.max(e.rate, ...(e.emission?.[1] || []).map((k) => k[1]))) + 3;
      sources.push({
        e,
        anchor,
        owner,
        inverse: owner && e.local ? new T.Matrix4() : null,
        previous: owner && e.follow ? new V() : null,
        delta: new V(),
        group,
        scale: matrix.getMaxScaleOnAxis(),
        wind: new V(...e.wind),
        gravity: new V(...e.gravity),
        live: [],
        time: 0,
        elapsed: 0,
        active: false,
        spell,
      });
    }
  }
  function update(dt, camera) {
    for (const b of batches.values()) {
      b.g ??= batch(scene, maps[b.e.texture], b.e, b.capacity);
      b.g.instanceCount = 0;
    }
    for (const src of sources) {
      const {
        e,
        anchor,
        group: { g },
        live,
        scale,
      } = src;
      if (
        (src.owner && !src.owner.visible) ||
        pos.setFromMatrixPosition(anchor.parent.matrixWorld).distanceToSquared(camera.position) > 180 * 180
      ) {
        src.active = false;
        live.length = 0;
        continue;
      }
      // Attached emitters either move in model space (0x10) or inherit
      // a speed-dependent fraction of weapon movement (0x4000).
      if (src.inverse) src.inverse.copy(src.owner.matrixWorld).invert();
      if (src.previous) {
        const [lo, a, hi, b] = e.follow;
        const current = pos.setFromMatrixPosition(src.owner.matrixWorld);
        src.delta.subVectors(current, src.previous);
        const speed = dt ? src.delta.length() / dt : 0;
        const factor = hi === lo ? 0 : T.MathUtils.clamp(a + ((b - a) * (speed - lo)) / (hi - lo), 0, 1);
        if (!src.active || src.delta.lengthSq() > 16) live.length = 0;
        else for (const p of live) p.start.addScaledVector(src.delta, factor);
        src.previous.copy(current);
      }
      if (src.spell) {
        const cast = src.spell;
        if (cast.serial !== src.serial) {
          src.serial = cast.serial;
          src.elapsed = 0.5;
          live.length = 0;
        }
        if (!cast.active && !live.length) continue;
        // Integrate the short emission peaks even when one frame crosses several M2 keys.
        if (cast.active) {
          const steps = Math.ceil(dt * 180);
          for (let k = 0; k < steps; k++) {
            const age = (dt * (k + 0.5)) / steps;
            const time = Math.max(0, cast.time - age);
            let enabled = true;
            for (const [t, on] of e.enabled?.[1] || []) if (t <= time) enabled = !!on;
            if (enabled) src.elapsed += (sample(e.emission?.[1], time, 1, e.rate) * dt) / steps;
            while (src.elapsed >= 1) {
              src.elapsed--;
              live.push(spawn(src, age - dt));
            }
          }
        }
      } else if (src.owner && e.emission?.[1].length > 1) {
        // Some attached effects (e.g. Rift Stalker lightning) pulse on a
        // global sequence. Negative rate keys delimit silent intervals.
        const [period, keys] = e.emission;
        if (!src.active) {
          src.time = 0;
          src.elapsed = 0.99;
          src.active = true;
        }
        const steps = Math.ceil(dt * 120);
        for (let j = 0; j < steps; j++) {
          const step = dt / steps;
          const rate = sample(keys, src.time % period);
          src.elapsed += Math.max(0, rate) * step;
          src.time += step;
          while (src.elapsed >= 1) {
            src.elapsed--;
            live.push(spawn(src, -j * step));
          }
        }
      } else {
        if (e.rate <= 0 || e.life <= 0) continue;
        if (!src.active) {
          src.elapsed = Math.random() / e.rate;
          for (let age = src.elapsed; age < e.life; age += 1 / e.rate) live.push(spawn(src, age));
          src.active = true;
        }
        src.elapsed += dt;
        while (src.elapsed >= 1 / e.rate) {
          src.elapsed -= 1 / e.rate;
          live.push(spawn(src, 0));
        }
      }
      const { center, tint, params, trail } = g.attributes;
      for (let j = live.length - 1; j >= 0; j--) {
        const particle = live[j],
          age = (particle.age += dt);
        if (age >= e.life) {
          live.splice(j, 1);
          continue;
        }
        const t = age / e.life;
        const travel = e.drag ? (1 - Math.exp(-e.drag * age)) / e.drag : age;
        pos
          .copy(particle.start)
          .addScaledVector(particle.speed, travel)
          .addScaledVector(src.wind, age - travel);
        pos.addScaledVector(src.gravity, 0.5 * age * age * (src.inverse ? 1 : scale));
        if (src.inverse) pos.applyMatrix4(src.owner.matrixWorld);
        const i = g.instanceCount++;
        const tail = Math.min(e.tail || 0, age);
        const direction = src.delta.copy(particle.speed);
        if (src.inverse)
          direction
            .transformDirection(src.owner.matrixWorld)
            .multiplyScalar(particle.speed.length() * scale);
        trail.setXYZ(i, direction.x * tail, direction.y * tail, direction.z * tail);
        center.setXYZ(i, pos.x, pos.y, pos.z);
        tint.setXYZW(
          i,
          sample(e.color, t, 1),
          sample(e.color, t, 2),
          sample(e.color, t, 3),
          sample(e.alpha, t),
        );
        const tile = Math.min(e.grid[0] * e.grid[1] - 1, Math.floor(sample(e.cells, t, 1, 0)));
        params.setXYZW(
          i,
          sample(e.scale, t) * scale,
          sample(e.scale, t, 2) * scale,
          particle.angle + age * particle.spin,
          tile,
        );
      }
    }
    for (const { g } of batches.values())
      for (const k of ['center', 'tint', 'params', 'trail']) g.attributes[k].needsUpdate = true;
  }
  return { add, update, sources };
}
