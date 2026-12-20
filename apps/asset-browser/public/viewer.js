import * as T from 'three';
import { OrbitControls } from '/three/OrbitControls.js';
import { assetPack } from '/engine/rendering/renderer.js';
import { meshEffects, modelEffects } from '/engine/animation/model-effects.js';

const $ = (id) => document.getElementById(id);
const textureLoader = new T.TextureLoader();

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

export function studio() {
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
  scene.add(sun, edge, new T.HemisphereLight(0xf2f6ff, 0xc5bdba, 2.1));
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
  function fit() {
    if (!current) return;
    const { size, center, building } = current;
    const dir = (building ? new T.Vector3(1, -1, 0.69) : new T.Vector3(1, -0.48, 0.21)).normalize();
    const span = Math.max(size.z, (Math.hypot(size.x, size.y) * 0.76) / cam.aspect, 0.05);
    const distance = span * (building ? 2.55 : 2.12);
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
    fit();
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
    if (current) for (const mat of current.pack.materials.values()) mat.wireframe = enabled;
  });
  function clear() {
    controls.enabled = true;
    if (!current) return;
    const { root, pack, maps, rig } = current;
    rig?.mixer.stopAllAction();
    rig?.mesh.skeleton.dispose();
    root.removeFromParent();
    current.fxGroup?.traverse((m) => m.material?.dispose());
    current.bloom?.dispose();
    root.traverse((m) => m.geometry?.dispose());
    for (const m of pack.materials.values()) m.dispose();
    for (const t of maps) t.dispose();
    current = null;
    renderer.renderLists.dispose();
  }
  async function load(fid, params, signal) {
    const response = await fetch('/api/model?' + new URLSearchParams({ id: fid, ...params }), { signal });
    if (!response.ok) throw Error((await response.json()).error);
    const raw = await response.arrayBuffer(),
      n = new DataView(raw).getUint32(0, true);
    const data = JSON.parse(new TextDecoder().decode(new Uint8Array(raw, 4, n)));
    const bindings = skinBindings(data);
    const buf = raw.slice(4 + n);
    const maps = [],
      missing = [];
    if (data.body)
      for (const [tex, , , , fx] of data.actor.parts)
        if (fx.textureType === 1) data.textures[tex] = 'body-' + fid;
    let cursor = 0;
    async function next() {
      while (cursor < data.textures.length && !signal.aborted) {
        const i = cursor++,
          id = String(data.textures[i]);
        const [mode, key] = id.includes('-') ? id.split('-') : ['normal', id];
        let t;
        if (key !== 'neutral')
          try {
            t = await textureLoader.loadAsync('/api/texture?id=' + key + '&mode=' + mode);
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
      pack = assetPack(root, data, buf, maps);
    const actor = data.actor;
    let rig = null;
    clear();
    current = { root, pack, maps, bindings, building: !actor };
    try {
      if (actor?.bones?.length && Object.keys(actor.clips).length) {
        rig = pack.createRig(actor, 'preview');
        current.rig = rig;
      } else for (const mesh of actor ? [actor] : data.groups) root.add(new T.Mesh(...pack.geometry(mesh)));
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
      return { data, triangles, missing, rig };
    } catch (e) {
      clear();
      throw e;
    }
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
    if (current?.fx) current.refreshParticles = true;
    current?.fx?.reset();
  }
  function render(dt, time, motionDt) {
    if (!current) return;
    const { pack, rig } = current;
    if (rig && current.action) {
      current.action.time = Math.min(time, current.duration);
      rig.mixer.update(0);
    }
    current.meshEffects?.(current.clip, time, rig ? motionDt : dt);
    controls.update(dt);
    if (current.fxGroup?.visible && (!rig || motionDt > 0 || current.refreshParticles)) {
      rig?.mesh.updateMatrixWorld(true);
      current.fx.update(rig ? motionDt : dt, time, current.clip);
      current.refreshParticles = false;
    } else if (current.fx && motionDt > 0 && !current.refreshParticles) resetParticles();
    renderer.render(scene, cam);
    if (current.fxGroup?.visible) current.bloom?.draw();
  }
  function clip(id) {
    resetParticles();
    const rig = current.rig;
    rig.mixer.stopAllAction();
    const action = rig.actions[id].reset().stopFading().setEffectiveWeight(1).play();
    action.paused = true;
    current.action = action;
    current.clip = id;
    current.duration = action.getClip().duration;
    return current.duration;
  }
  function mapRenderer() {
    controls.enabled = false;
    return renderer;
  }
  return { clear, load, clip, render, fit, mapRenderer, changeSkin, resetParticles };
}
