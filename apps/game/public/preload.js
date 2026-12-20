import * as T from '/three/three.module.js';

const materials = (mesh) => (Array.isArray(mesh.material) ? mesh.material : [mesh.material]);

// Only a hint to avoid compiling thousands of identical prop placements.
// Three still computes the definitive key, including lights and skinning.
function variant(mesh, mat) {
  const kind = mesh.isSkinnedMesh
    ? 'skin'
    : mesh.isInstancedMesh
      ? mesh.instanceColor
        ? 'rgb'
        : 'batch'
      : 'mesh';
  return [
    kind,
    mat.type,
    mat.side,
    mat.fog,
    mat.transparent,
    mat.alphaTest,
    !!mat.map,
    mat.customProgramCacheKey(),
  ].join(':');
}

// ANGLE can defer native pipeline creation until the first actual draw. Issue
// just one triangle before the normal frame clears the canvas. The streamed
// mesh is still private to the pending tile. Never reparent it or the lights.
function prime(renderer, camera, scene, stage, mesh, mat) {
  const scissor = renderer.getScissor(new T.Vector4());
  const viewport = renderer.getViewport(new T.Vector4());
  const clipped = renderer.getScissorTest();
  const shadow = renderer.shadowMap.autoUpdate,
    clear = renderer.autoClear;
  const { material, frustumCulled, count } = mesh;
  const range = { ...mesh.geometry.drawRange };
  stage.fog = scene.fog;
  stage.children = [...scene.children.filter((o) => o.isLight), mesh];
  try {
    mesh.frustumCulled = false;
    mesh.material = mat;
    mesh.geometry.setDrawRange(0, 3);
    if (mesh.isInstancedMesh) mesh.count = 1;
    renderer.shadowMap.autoUpdate = false;
    renderer.autoClear = false;
    renderer.setViewport(0, 0, 1, 1);
    renderer.setScissor(0, 0, 1, 1);
    renderer.setScissorTest(true);
    renderer.render(stage, camera);
  } finally {
    mesh.material = material;
    mesh.geometry.setDrawRange(range.start, range.count);
    mesh.frustumCulled = frustumCulled;
    if (mesh.isInstancedMesh) mesh.count = count;
    renderer.shadowMap.autoUpdate = shadow;
    renderer.autoClear = clear;
    renderer.setScissor(scissor);
    renderer.setScissorTest(clipped);
    renderer.setViewport(viewport);
    stage.children.length = 0;
  }
}

export function streamWarmup(renderer, camera, scene) {
  const uploaded = new WeakSet();
  let running = false,
    pending;

  // Streaming builds one outdoor tile at a time. Restore, Home and dungeon
  // transitions must not wait for a render loop that is itself awaiting data.
  function frame(drawing) {
    running = drawing;
    if (!pending) return;
    const { stage, draws, finish, signal } = pending;
    if (!drawing || signal.aborted || renderer.getContext().isContextLost()) return finish();
    const [mesh, mat] = draws.pop();
    prime(renderer, camera, scene, stage, mesh, mat);
    if (!draws.length) finish();
  }

  async function prepare(tile, focus, signal) {
    signal.throwIfAborted();
    let start = performance.now();
    async function pause() {
      await new Promise((done) => setTimeout(done, 0));
      signal.throwIfAborted();
      start = performance.now();
    }
    const variants = new Set(),
      meshes = [],
      textures = new Set();
    const bounds = new T.Sphere();
    const frustum = new T.Frustum().setFromProjectionMatrix(
      new T.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    );
    // Materialise only nearby particle batches, without advancing their clock.
    tile.sparks.update(0, { position: focus });
    for (const t of tile.extra) if (t.isTexture) textures.add(t);
    for (const mesh of tile.group.children) {
      if (!mesh.isMesh) continue;
      if (performance.now() - start > 3) await pause();
      const shape = mesh.isInstancedMesh ? mesh : mesh.geometry;
      if (!shape.boundingSphere) shape.computeBoundingSphere();
      bounds.copy(shape.boundingSphere).applyMatrix4(mesh.matrix);
      // Include nearby surfaces behind the player for quick turns. Expand the
      // view by a short approach distance but leave remote alleys CPU-only.
      const distance = bounds.distanceToPoint(focus);
      bounds.radius += 36;
      const near =
        mesh.material.isShaderMaterial ||
        distance < 130 ||
        (mesh.isSkinnedMesh && distance < 215) ||
        (distance < 300 && frustum.intersectsSphere(bounds));
      let needed = false;
      for (const mat of materials(mesh)) {
        if (near) {
          if (mat.map) textures.add(mat.map);
          for (const t of mat.userData.layers ?? []) textures.add(t);
          if (mat.isShaderMaterial)
            for (const { value } of Object.values(mat.uniforms)) if (value?.isTexture) textures.add(value);
        }
        const key = variant(mesh, mat);
        if (!variants.has(key)) {
          variants.add(key);
          needed = true;
        }
      }
      if (needed || mesh.material.isShaderMaterial) meshes.push(mesh);
    }
    const known = new Set(renderer.info.programs);
    const draws = [];
    const batch = new T.Group();
    for (let i = 0; i < meshes.length; i += 6) {
      signal.throwIfAborted();
      batch.children = meshes.slice(i, i + 6);
      await renderer.compileAsync(batch, camera, scene);
      for (const mesh of batch.children) {
        for (const mat of materials(mesh)) {
          // In Three r180 compileAsync only polls currentProgram. Transparent
          // double-sided surfaces also have a separate back-face program.
          let fresh = false;
          for (const program of renderer.properties.get(mat).programs?.values() ?? []) {
            if (known.has(program)) continue;
            known.add(program);
            fresh = true;
            while (!program.isReady()) await pause();
            program.getUniforms();
            program.getAttributes();
            if (performance.now() - start > 3) await pause();
          }
          if (fresh) draws.push([mesh, mat]);
        }
      }
    }
    await pause();
    let finish;
    const ready =
      running &&
      draws.length &&
      new Promise((resolve) => {
        const stage = new T.Scene();
        stage.matrixWorldAutoUpdate = false;
        finish = () => {
          pending = null;
          signal.removeEventListener('abort', finish);
          resolve();
        };
        pending = { stage, draws, finish, signal };
        signal.addEventListener('abort', finish, { once: true });
      });
    try {
      let count = 0;
      for (const texture of textures) {
        if (uploaded.has(texture)) continue;
        renderer.initTexture(texture);
        uploaded.add(texture);
        if (++count >= 12 || performance.now() - start > 3) {
          await pause();
          count = 0;
        }
      }
      await ready;
    } finally {
      if (pending?.finish === finish) finish?.();
    }
  }
  return { frame, prepare };
}
