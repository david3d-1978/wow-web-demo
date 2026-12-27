import { atmosphere } from './atmosphere.js';
import * as T from 'three';
import { OrbitControls } from '/three/OrbitControls.js';
import { population, worldSpawns } from './population.js';
import { interior } from './interior.js';
import { attr, Bilingual } from './language.js';
import { travelUI } from './travel.js';
import { prepareWalk, startWalk, safeStart } from './walk.js';
import { waypoints } from './waypoints.js';
import { tourMap } from './tour-map.js';
import { resources } from './model-data.js';
import { fitAvatar } from './fitting.js';
import { meshEffects, modelEffects } from '/engine/animation/model-effects.js';

const $ = (id) => document.getElementById(id);

// Spread only bright visible pixels, so the glow respects mesh occlusion.
// Blur at quarter resolution and keep the studio's transparent background.
function particleBloom(renderer, emitters) {
  const tint = new T.Vector3();
  for (const e of emitters) if (e.color.length) tint.add(new T.Vector3().fromArray(e.color[0], 1));
  tint
    .divideScalar(Math.max(tint.x, tint.y, tint.z, 0.001))
    .multiplyScalar(0.56)
    .addScalar(0.42);
  const cam = new T.Camera(),
    quad = new T.Mesh(new T.PlaneGeometry(2, 2));
  quad.frustumCulled = false;
  const buffers = [0, 1].map(() => new T.WebGLRenderTarget(1, 1, { depthBuffer: false }));
  const size = new T.Vector2();
  let frame;
  function pass(code) {
    return new T.ShaderMaterial({
      depthWrite: false,
      depthTest: false,
      uniforms: { image: { value: null }, stepUV: { value: new T.Vector2() }, tint: { value: tint } },
      vertexShader: 'varying vec2 coord;void main(){coord=uv;gl_Position=vec4(position.xy,0.,1.);}',
      fragmentShader:
        'varying vec2 coord;uniform sampler2D image;uniform vec2 stepUV;uniform vec3 tint;void main(){' +
        code +
        '}',
    });
  }
  const blur = pass(`
    vec3 sum=vec3(0.);
    for(int i=-8;i<=8;i++){
      vec3 c=texture2D(image,coord+stepUV*float(i)).rgb;
      // Threshold only the first pass. A single saturated channel in the
      // purple or blue fringe should not trigger a second bright halo.
      if(stepUV.x>0.) c*=smoothstep(.65,.98,dot(c,vec3(.2126,.7152,.0722)));
      sum+=c*exp(-float(i*i)/20.)*.127;
    }
    gl_FragColor=vec4(sum,1.);
  `);
  const composite = pass('gl_FragColor=vec4(texture2D(image,coord).rgb*tint*.22,0.);');
  composite.transparent = true;
  composite.blending = T.AdditiveBlending;
  composite.premultipliedAlpha = true;
  function draw() {
    const { x: w, y: h } = renderer.getDrawingBufferSize(size);
    if (!w || !h) return;
    if (!frame || frame.image.width !== w || frame.image.height !== h) {
      frame?.dispose();
      frame = new T.FramebufferTexture(w, h);
      frame.magFilter = frame.minFilter = T.LinearFilter;
      for (const b of buffers) b.setSize(Math.ceil(w / 4), Math.ceil(h / 4));
    }
    renderer.copyFramebufferToTexture(frame);
    const auto = renderer.autoClear;
    renderer.autoClear = false;
    try {
      quad.material = blur;
      for (let i = 0; i < 2; i++) {
        blur.uniforms.image.value = i ? buffers[0].texture : frame;
        blur.uniforms.stepUV.value.set(i ? 0 : h / w / 160, i ? 1 / 160 : 0);
        renderer.setRenderTarget(buffers[i]);
        renderer.render(quad, cam);
      }
      renderer.setRenderTarget(null);
      quad.material = composite;
      composite.uniforms.image.value = buffers[1].texture;
      renderer.render(quad, cam);
    } finally {
      renderer.setRenderTarget(null);
      renderer.autoClear = auto;
    }
  }
  return {
    draw,
    dispose() {
      frame?.dispose();
      buffers.forEach((b) => b.dispose());
      quad.geometry.dispose();
      blur.dispose();
      composite.dispose();
    },
  };
}

export function studio(toast) {
  const box = $('viewport');
  const renderer = new T.WebGLRenderer({ alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  box.append(renderer.domElement);
  const scene = new T.Scene(),
    cam = new T.PerspectiveCamera(36, 1, 0.01, 500);
  cam.up.set(0, 0, 1);
  const controls = new OrbitControls(cam, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.11;
  controls.autoRotateSpeed = 1.7;
  const sun = new T.DirectionalLight(0xffecd6, 2.65);
  sun.position.set(5, -3, 8);
  const edge = new T.DirectionalLight(0xc7e8ff, 2.1);
  edge.position.set(-4, 3, 5);
  const hemi = new T.HemisphereLight(0xf2f6ff, 0xc5bdba, 2.1);
  scene.add(sun, edge, hemi);
  const grid = new T.GridHelper(12, 48, 0x9bb6c7, 0x91a9bd);
  grid.rotation.x = Math.PI / 2;
  grid.material.transparent = true;
  grid.material.opacity = 0.16;
  scene.add(grid);
  const shadow = new T.Mesh(
    new T.PlaneGeometry(1, 1),
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader:
        'varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader:
        'varying vec2 v;void main(){float d=length(v-.5);gl_FragColor=vec4(.025,.04,.07,.67*(1.-smoothstep(.04,.5,d)));}',
    }),
  );
  scene.add(shadow);
  let current = null;
  controls.addEventListener('start', () => {
    if (current) current.manual = true;
  });
  const rideView = new T.Vector3(0.82, -1, 0.28).normalize();
  const rideRight = new T.Vector3().crossVectors(cam.up, rideView).normalize();
  const rideUp = new T.Vector3().crossVectors(rideView, rideRight);
  function fit() {
    if (!current || current.walker) return;
    current.manual = false;
    const { size, center, building } = current;
    const dir = (
      current.rider ? rideView : building ? new T.Vector3(1, -1, 0.69) : new T.Vector3(1, -0.48, 0.21)
    ).normalize();
    const span = Math.max(size.z, (Math.hypot(size.x, size.y) * 0.76) / cam.aspect, 0.05);
    const distance =
      current.rider && current.fitDistance ? current.fitDistance : span * (building ? 2.55 : 2.12);
    controls.target.copy(center);
    cam.position.copy(center).addScaledVector(dir, distance);
    cam.near = distance / 500;
    cam.far = distance * 35;
    cam.updateProjectionMatrix();
    controls.minDistance = distance * 0.035;
    controls.maxDistance = distance * 8;
    controls.update();
  }
  const observer = new ResizeObserver(() => {
    if (!box.clientWidth || !box.clientHeight) return;
    renderer.setSize(box.clientWidth, box.clientHeight, false);
    cam.aspect = box.clientWidth / box.clientHeight;
    cam.updateProjectionMatrix();
    if (current?.rider) frameMount();
    else fit();
  });
  observer.observe(box);
  function toggle(name, fn) {
    $(name).onclick = () => {
      const enabled = $(name).getAttribute('aria-pressed') !== 'true';
      $(name).setAttribute('aria-pressed', enabled);
      fn(enabled);
    };
  }
  $('reset').onclick = fit;
  toggle('spin', (enabled) => (controls.autoRotate = enabled));
  toggle('grid', (enabled) => (grid.visible = enabled));
  toggle('particles', (enabled) => {
    if (current?.fxGroup) current.fxGroup.visible = enabled;
  });
  toggle('wire', (enabled) => {
    current?.rider?.fit.wire(enabled);
    if (current) for (const mat of current.pack.materials.values()) mat.wireframe = enabled;
  });
  let parked = null;
  function dispose(model) {
    const { root, pack, maps, rig } = model;
    rig?.mixer.stopAllAction();
    rig?.mesh.skeleton.dispose();
    root.removeFromParent();
    model.fxGroup?.traverse((m) => m.material?.dispose());
    model.weather?.dispose();
    model.bloom?.dispose();
    root.traverse((m) => m.geometry?.dispose());
    for (const m of pack.materials.values()) m.dispose();
    for (const t of maps) t.dispose();
  }
  function updateInterior(camera, dt) {
    const { decor, walker } = current;
    if (!decor) return;
    const enabled = walker
      ? walker.immersive
      : (current.arrival?.immersive ?? $('decor').getAttribute('aria-pressed') === 'true');
    if (!enabled) {
      if (current.inside) {
        current.inside.dispose();
        current.inside = null;
        $('decorStats').textContent = '';
        $('decorStats').removeAttribute('title');
      }
      return;
    }
    current.inside ??= interior(scene, current.root, decor, current.course?.world.obstacles, (stats) => {
      const { count, lights, fx, rigs, bytes, missing, loading } = stats;
      const out = $('decorStats');
      out.textContent =
        'M2 ' +
        count +
        ' / ' +
        decor.placements.length +
        (loading ? ' …' : '') +
        (missing ? ' ⚠ ' + missing : '');
      const memory = (bytes / 1048576).toFixed(1) + ' MiB';
      attr(
        out,
        'title',
        new Bilingual(
          rigs + ' 个动画实例 · ' + fx + ' 个发射器 · ' + lights + ' 个光源 · 贴图 ' + memory,
          rigs + ' animated · ' + fx + ' emitters · ' + lights + ' lights · textures ' + memory,
        ),
      );
    });
    const focus =
      walker || camera.position.distanceToSquared(controls.target) < 110 ** 2
        ? camera.position
        : controls.target;
    current.inside.update(camera, current.arrival?.point ?? focus, dt, !!walker);
  }
  async function enterWalk(signal, immersive) {
    const model = current;
    const source = immersive ? worldSpawns(model.fid, signal) : null;
    const pick = model.pins.selection();
    let walker;
    const arrival = { point: pick?.spawn, immersive };
    try {
      if (pick) {
        model.arrival = arrival;
        updateInterior(cam, 0);
        if (immersive) await model.inside?.prime(pick.spawn, signal);
        signal.throwIfAborted();
      }
      walker = await startWalk(model.course, scene, renderer.domElement, signal, shadow, pick, {
        toast, changed:()=>walker?.controls?.update()
      });
    } finally {
      if (model.arrival === arrival) model.arrival = null;
    }
    const spawns = await source;
    if (signal.aborted || current !== model) {
      walker.dispose();
      throw new DOMException('Preview changed', 'AbortError');
    }
    if (pick) {
      if (!walker.start) model.pins.fallback();
      else {
        if (pick.spawn.distanceTo(walker.start.spawn) > 0.35) toast('已调整到附近的安全位置');
        pick.spawn.copy(walker.start.spawn);
      }
    }
    walker.immersive = immersive;
    if (immersive)
      walker.population = population(
        model.fid,
        scene,
        shadow,
        walker,
        model.course.world,
        signal,
        spawns,
        model.sound,
        model.decor,
      );
    model.walker = walker;
    walker.controls=travelUI({signal,toast,getWalker:()=>walker});
    // Both inn layouts share the upstairs guest room. This is a camera
    // bookmark only. The lighting itself comes from the loaded geometry.
    const visitWindow = [106747, 106851].includes(Number(model.fid)) ? () => {
      const spot = safeStart(model.course.world, new T.Vector3(9, -5, 7.35), -2.8, walker.height);
      if (!spot) return false;
      walker.teleport({spawn: spot.spawn, yaw: -2.8});
      return true;
    } : null;
    model.weather.walk(true, visitWindow);
    walker.map = tourMap(model, walker, signal, toast);
    model.pins.update(0);
    grid.visible = shadow.visible = controls.enabled = false;
    for (const mat of model.pack.materials.values()) mat.wireframe = false;
  }
  function exitWalk() {
    if (!current?.walker) return;
    current.weather.walk(false);
    current.walker.dispose();
    current.walker = null;
    controls.enabled = shadow.visible = true;
    grid.visible = $('grid').getAttribute('aria-pressed') === 'true';
    for (const mat of current.pack.materials.values())
      mat.wireframe = $('wire').getAttribute('aria-pressed') === 'true';
  }
  function resetWalk() {
    current?.walker?.reset();
  }
  // Keep at most one detached character while the next mount is loading.
  function clear(keepRider = false) {
    exitWalk();
    controls.enabled = true;
    if (!current) return;
    if (current.rider) {
      const rider = current.rider;
      rider.root.removeFromParent();
      rider.fit.reset();
      if (keepRider) parked = rider;
      else rider.fit.dispose();
    }
    current.inside?.dispose();
    current.pins?.dispose();
    dispose(current);
    current = null;
    renderer.renderLists.dispose();
  }
  async function load(fid, params, signal) {
    const { root, pack, maps, bindings, data, missing } = await resources(fid, params, signal);
    const actor = data.actor;
    let rig = null;
    clear();
    if (parked && !data.ride?.seat) {
      parked.fit.dispose();
      parked = null;
    }
    current = { fid, root, pack, maps, bindings, building: !actor, ride: data.ride };
    try {
      if (actor?.bones?.length && Object.keys(actor.clips).length) {
        rig = pack.createRig(actor, 'preview');
        current.rig = rig;
      } else {
        for (const mesh of actor ? [actor] : data.groups) {
          const part = new T.Mesh(...pack.geometry(mesh));
          if (!actor) part.userData.airCaster = part.material.some((mat) => !mat.transparent);
          root.add(part);
        }
      }
      for (const mat of pack.materials.values())
        mat.wireframe = $('wire').getAttribute('aria-pressed') === 'true';
      scene.add(root);
      root.updateMatrixWorld(true);
      const bounds = new T.Box3().setFromObject(root, true);
      if (actor?.parts.some((part) => part[4].effectTracks || part[4].uvRefs)) {
        const mesh = rig?.mesh ?? root.children[0];
        current.meshEffects = meshEffects(actor, mesh);
        current.meshEffects(Object.keys(actor.clips)[0], 0, 0);
        // Hidden summoning meshes may be many times larger than the creature.
        if (mesh.material.some((m) => !m.visible)) {
          const visible = new T.Box3(),
            v = new T.Vector3();
          for (const part of mesh.geometry.groups) {
            if (!mesh.material[part.materialIndex].visible) continue;
            for (let i = part.start; i < part.start + part.count; i++)
              visible.expandByPoint(mesh.getVertexPosition(mesh.geometry.index.getX(i), v));
          }
          if (!visible.isEmpty()) bounds.copy(visible.applyMatrix4(mesh.matrixWorld));
        }
      }
      if (actor && !actor.parts.length) {
        for (const e of [...actor.emitters, ...actor.ribbons]) {
          const radius = e.scale
            ? Math.max(0.1, ...e.scale.map((k) => Math.max(k[1], k[2]))) +
              0.5 * Math.max(Math.abs(e.width), Math.abs(e.depth), Math.abs(e.speed * e.life))
            : 0.5;
          bounds.union(
            new T.Box3().setFromCenterAndSize(
              new T.Vector3(...e.position),
              new T.Vector3().setScalar(2 * radius),
            ),
          );
        }
      }
      const size = bounds.getSize(new T.Vector3()),
        center = bounds.getCenter(new T.Vector3());
      if (bounds.isEmpty() || !Number.isFinite(size.length())) throw Error('无法计算模型边界');
      current.bounds = bounds;
      current.center = center;
      current.size = size;
      const width = Math.max(size.x, size.y, size.z * 0.45, 0.1);
      grid.position.copy(center);
      grid.position.z = bounds.min.z - 0.003 * width;
      grid.scale.setScalar(width);
      shadow.position.copy(grid.position);
      shadow.scale.set(width * 1.45, width * 1.35, 1);
      fit();
      if (actor?.emitters?.length || actor?.ribbons?.length) {
        const group = new T.Group();
        group.visible = $('particles').getAttribute('aria-pressed') === 'true';
        root.add(group);
        current.fxGroup = group;
        current.fx = modelEffects(group, maps, actor, rig);
        current.refreshParticles = true;
        const lights = actor.emitters.filter((e) => e.blend === 4 || e.blend === 3);
        if (lights.length) current.bloom = particleBloom(renderer, lights);
      }
      const triangles = (actor ? [actor] : data.groups).reduce(
        (s, obj) => s + obj.parts.reduce((total, p) => total + p[2] / 3, 0),
        0,
      );
      current.decor = data.decor;
      current.sound = data.sound;
      current.course = prepareWalk(data, pack);
      current.weather = atmosphere(renderer, scene, sun, hemi, fid, { edge, course: current.course });
      if (current.course) {
        current.mapGroups = data.groups;
        current.pins = waypoints(scene, renderer.domElement, cam, current, toast);
      }
      return { data, triangles, missing, rig, canWalk: !!current.course };
    } catch (e) {
      clear();
      throw e;
    }
  }
  // Keep the rider upright while following the animated attachment, just as
  // in the game. A saddle bone can use an arbitrary local axis convention.
  function pose(time) {
    const { rig, rider, phase, duration, lift = 0 } = current;
    if (!rig) return;
    const t = T.MathUtils.smoothstep(time, 0, duration || 1);
    const airborne =
      phase === 'takeoff' ? t : phase === 'land' ? 1 - t : phase === 'fly' || phase === 'hover' ? 1 : 0;
    rig.mesh.position.z = lift * airborne;
    if (!rider) return;
    const { bone, offset } = current.ride.seat;
    const position = rider.root.position.fromArray(offset);
    rig.bones[bone].localToWorld(position);
    current.root.worldToLocal(position);
    rider.action.time = rider.clock % rider.action.getClip().duration;
    rider.rig.mixer.update(0);
    rider.motion?.(rider.posture, rider.action.time, 0);
  }
  // Sample a bounded subset of posed vertices when changing motion. The
  // bind pose can have folded wings or a rider standing far below the saddle.
  function frameMount() {
    const { rig, rider, action, duration, bounds: base } = current;
    if (!rider || !action) {
      base.getSize(current.size);
      base.getCenter(current.center);
    } else {
      // Fit the projected silhouette including depth: the nearer wingtip
      // can extend beyond a simple world-space bounding box in perspective.
      const v = new T.Vector3();
      const ky = Math.tan(T.MathUtils.degToRad(cam.fov / 2)) * 0.76,
        kx = ky * cam.aspect;
      let left = -Infinity,
        right = -Infinity,
        top = -Infinity,
        bottom = -Infinity,
        front = -Infinity,
        back = Infinity;
      const saved = action.time;
      const silhouettes = [rig.mesh, rider.rig.mesh, ...rider.fit.meshes];
      for (let sample = 0; sample < 9; sample++) {
        action.time = (duration * sample) / 9;
        rig.mixer.update(0);
        pose(action.time);
        current.root.updateMatrixWorld(true);
        for (const mesh of silhouettes) {
          const n = mesh.geometry.attributes.position.count;
          const step = Math.max(1, Math.ceil(n / (mesh === rig.mesh || mesh === rider.rig.mesh ? 720 : 100)));
          for (let i = 0; i < n; i += step) {
            mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld);
            const x = v.dot(rideRight),
              y = v.dot(rideUp),
              z = v.dot(rideView);
            left = Math.max(left, -x + z * kx);
            right = Math.max(right, x + z * kx);
            bottom = Math.max(bottom, -y + z * ky);
            top = Math.max(top, y + z * ky);
            front = Math.max(front, z);
            back = Math.min(back, z);
          }
        }
      }
      action.time = saved;
      rig.mixer.update(0);
      pose(saved);
      const depth = (back + front) * 0.5;
      if (!Number.isFinite(depth)) return;
      current.center
        .copy(rideView)
        .multiplyScalar(depth)
        .addScaledVector(rideRight, (right - left) * 0.5)
        .addScaledVector(rideUp, (top - bottom) * 0.5);
      current.fitDistance = Math.max(
        0.5,
        (left + right) / (2 * kx) - depth,
        (bottom + top) / (2 * ky) - depth,
      );
    }
    if (!current.manual) fit();
  }
  function posture(rider, id) {
    rider.rig.mixer.stopAllAction();
    rider.clock = 0;
    rider.posture = rider.rig.actions[id] ? id : 91;
    rider.action = rider.rig.actions[rider.posture].reset().stopFading().setEffectiveWeight(1).play();
    rider.action.paused = true;
  }
  async function setRider(fid, scale, signal, stance = 91, look = {}) {
    const model = current;
    if (!model?.ride || !model.rig) return;
    const { seat } = model.ride;
    if (fid && !model.rig.bones[seat?.bone]) throw Error('当前模型没有可用的鞍座挂点');
    let next = model.rider ?? parked;
    parked = null;
    if (next && (next.fid !== fid || next.raid !== look.raid)) {
      next.fit.dispose();
      next = model.rider = null;
    }
    if (fid && !next) {
      const bundle = await resources(fid, { rider: 1, raid: look.raid || 0 }, signal);
      if (signal.aborted || current !== model) {
        bundle.maps.forEach((t) => t.dispose());
        throw new DOMException('Preview changed', 'AbortError');
      }
      const fit = fitAvatar(bundle, scene, signal);
      next = { ...bundle, rig: fit.rig, fit, fid, raid: look.raid };
      next.motion = meshEffects(bundle.data.actor, fit.rig.mesh);
    }
    model.rider = next;
    if (next) {
      const height = Math.max(0.1, seat.height);
      const size = height < 0.6 ? 1 / scale : T.MathUtils.clamp(1 / scale, height / 2.05, height / 1.28);
      next.root.scale.setScalar(T.MathUtils.clamp(size, 0.38, 4));
      if (next.root.parent !== model.root) model.root.add(next.root);
      if (next.posture !== stance) posture(next, stance);
      await next.fit.equip(look, signal);
      signal.throwIfAborted();
      if (current !== model || next !== model.rider) return;
      next.fit.wire($('wire').getAttribute('aria-pressed') === 'true');
    }
    $('particles').hidden = !(model.fx || next?.fit.hasFX);
    model.lift = Math.min(
      Math.max(0.25, (seat?.height || 1) * 0.42),
      (model.bounds.max.z - model.bounds.min.z) * 0.5,
    );
    frameMount();
    return next?.fit.missing || 0;
  }
  async function changeSkin(files, signal) {
    const model = current;
    const updates = model.bindings.filter((b) => b.file !== files[b.slot]);
    // Resolve the complete display before changing any live material. Keep
    // texture objects referenced by shader uniforms, the camera and the mixer.
    const images = await Promise.all(
      updates.map((b) =>
        new T.ImageLoader().loadAsync('/api/texture?id=' + files[b.slot] + '&mode=' + b.mode),
      ),
    );
    signal.throwIfAborted();
    if (model !== current) return;
    updates.forEach((binding, i) => {
      const t = model.maps[binding.dest];
      t.dispose();
      t.image = images[i];
      t.needsUpdate = true;
      binding.file = files[binding.slot];
    });
  }
  function resetParticles() {
    current?.rider?.fit.reset();
    if (current?.fx) current.refreshParticles = true;
    current?.fx?.reset();
  }
  function render(dt, time, motionDt) {
    if (!current) return;
    if (current.walker) {
      current.walker.update(dt);
      updateInterior(current.walker.camera, dt);
      current.walker.population?.update(dt);
      current.walker.map?.update(dt);
      current.weather.update(current.walker.camera, current.walker);
      renderer.render(scene, current.walker.camera);
      current.weather.draw();
      return;
    }
    const { rig, rider } = current;
    // The rider breathes on its own cycle. A short gallop must not restart
    // that cycle every stride. When scrubbing, sample the requested time.
    if (rider) {
      if (motionDt) rider.clock += motionDt;
      else if (time !== current.action?.time) rider.clock = time;
    }
    if (rig && current.action) {
      current.action.time = Math.min(time, current.duration);
      rig.mixer.update(0);
    }
    if (current.ride) pose(time);
    if (rider) {
      rider.fit.update(motionDt, cam, $('particles').getAttribute('aria-pressed') === 'true');
    }
    current.meshEffects?.(current.clip, time, rig ? motionDt : dt);
    controls.update(dt);
    updateInterior(cam, dt);
    current.pins?.update(dt);
    if (current.fxGroup?.visible && (!rig || motionDt > 0 || current.refreshParticles)) {
      rig?.mesh.updateMatrixWorld(true);
      current.fx.update(rig ? motionDt : dt, time, current.clip);
      current.refreshParticles = false;
    } else if (current.fx && motionDt > 0 && !current.refreshParticles) resetParticles();
    current.weather?.update(cam, null, cam.position.distanceTo(controls.target));
    renderer.render(scene, cam);
    current.weather?.draw();
    if (current.fxGroup?.visible) current.bloom?.draw();
  }
  function clip(id, phase) {
    current.phase = phase;
    resetParticles();
    const rig = current.rig;
    rig.mixer.stopAllAction();
    const action = rig.actions[id].reset().stopFading().setEffectiveWeight(1).play();
    action.paused = true;
    current.action = action;
    current.clip = id;
    current.duration = action.getClip().duration;
    if (current.rider) frameMount();
    return current.duration;
  }
  function mapRenderer() {
    controls.enabled = false;
    return renderer;
  }
  return {
    cancelPick: () => current?.pins?.cancel(),
    enterWalk,
    exitWalk,
    resetWalk,
    clear,
    load,
    clip,
    render,
    fit,
    mapRenderer,
    shadow,
    changeSkin,
    resetParticles,
    setRider,
  };
}
