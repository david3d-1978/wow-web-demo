// Exercise game conversion, not the viewer /api/model route. The test-only
// mount is never added to the game catalog, player data or HTTP service.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import { python } from '../python.mjs';

const fixture = spawnSync(
  python,
  [
    '-B',
    '-c',
    `
import json,base64
from engine.assets import prepare as p
def encode(data):
    return base64.b64encode(data).decode()
actor=p.model(512303,{11:512368,12:512371,13:512374},flying=True)
print(json.dumps(dict(actor=actor,blob=encode(p.blob),textures=[
    [str(k),encode(p.encode_texture(str(k),compact=True))] for k in p.textures
]),separators=(",",":"),allow_nan=False))
`,
  ],
  { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, windowsHide: true },
);
assert.equal(fixture.status, 0, fixture.stderr);
const data = JSON.parse(fixture.stdout);
assert.equal(data.actor.ribbons.length, 4);
assert.equal(data.actor.emitters.length, 10);
assert(data.actor.clips[229] && data.actor.secondUV);
assert.deepEqual(data.actor.effectIssues, []);
process.env.PORT = '0';
const { server } = await import('../server.mjs');
let browser;
try {
  browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--enable-unsafe-swiftshader'],
  });
  const page = await browser.newPage({ viewport: { width: 1160, height: 740 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 450));
  });
  await page.goto('http://127.0.0.1:' + server.address().port + '/?test');
  await page.waitForFunction(() => window.demo && !demo.world.stream.loading, null, { timeout: 90000 });
  const result = await page.evaluate(async ({ actor, blob, textures }) => {
    const T = await import('/three/three.module.js');
    const { assetPack } = await import('/world.js');
    const { world, cam, scene, renderer, human } = demo;
    const maps = await Promise.all(
      textures.map(async ([name, image]) => {
        const t = await new T.TextureLoader().loadAsync('data:image/webp;base64,' + image);
        t.colorSpace = name.startsWith('mask-') ? T.NoColorSpace : T.SRGBColorSpace;
        t.wrapS = t.wrapT = T.RepeatWrapping;
        t.flipY = false;
        return t;
      }),
    );
    const { material } = await import('/engine/rendering/materials.js');
    const { meshEffects } = await import('/engine/animation/model-effects.js');
    const fx = {
      effectTracks: {
        weight: {
          by: {
            0: [
              [0, 0],
              [1, 1],
            ],
          },
        },
      },
    };
    const mat = material(maps, 0, 0, fx);
    const animate = meshEffects({ parts: [[0, 0, 3, 0, fx]] }, { material: [mat] });
    animate(0, 0.5, 0.5);
    if (!mat.transparent || mat.depthWrite || mat.opacity !== 0.5) throw Error('lost animated opacity');
    mat.dispose();
    const raw = Uint8Array.from(atob(blob), (c) => c.charCodeAt(0)).buffer;
    const shared = new Map();
    const pack = assetPack(scene, {}, raw, maps, shared);
    const stats = [];
    for (let round = 0; round < 3; round++) {
      const rig = pack.createRig(actor, 'firehawk');
      const other = pack.createRig(actor, 'firehawk');
      const uv = actor.parts.findIndex((p) => p[4].uvRefs);
      const matrix = rig.mesh.material[uv].userData.uvMatrices[0];
      if (matrix === other.mesh.material[uv].userData.uvMatrices[0]) throw Error('shared UV state');
      if (rig.mesh.geometry !== other.mesh.geometry) throw Error('unnecessary geometry copy');
      other.mesh.visible = false;
      rig.mesh.position.copy(human.mesh.position).add(new T.Vector3(0, 0, 4));
      rig.mesh.scale.setScalar(0.24);
      rig.play(229);
      const step = () => {
        rig.mixer.update(1 / 40);
        world.updateActors(1 / 40, cam);
      };
      for (let i = 0; i < 20; i++) step();
      const pool = rig.gearFX;
      const trails = pool.sources.filter((s) => !s.batch && s.sim?.mesh.geometry.drawRange.count > 0);
      const count = pool.sources.reduce((n, s) => n + s.live.length, 0);
      if (!count || !trails.length || !matrix.elements[6]) throw Error('missing animated effect');
      if (other.gearGroup.children.length) throw Error('hidden actor allocated effects');
      renderer.render(scene, cam);
      const group = rig.gearGroup;
      rig.mesh.position.x += 20;
      step();
      if (trails.some((s) => s.sim.mesh.geometry.drawRange.count)) throw Error('trail crossed a jump');
      rig.mesh.position.x -= 20;
      for (let i = 0; i < 6; i++) step();
      if (!trails.some((s) => s.sim.mesh.geometry.drawRange.count)) throw Error('trail did not recover');
      rig.mesh.position.x += 500;
      step();
      if (group.visible || pool.sources.some((s) => s.live.length))
        throw Error('cull did not reset effects');
      rig.mesh.position.x -= 500;
      step();
      if (pool.sources.some((s) => s.sim?.mesh?.geometry.drawRange.count && !s.batch))
        throw Error('stale trail after teleport');
      let released = 0;
      for (const child of group.children) child.geometry.addEventListener('dispose', () => released++);
      const allocated = group.children.length;
      for (const a of [rig, other]) {
        a.mesh.removeFromParent();
        a.mesh.skeleton.dispose();
      }
      step();
      if (released !== allocated || group.parent || group.children.length || pool.sources.length)
        throw Error('effects leaked');
      stats.push([
        count,
        trails.length,
        allocated,
        released,
        renderer.info.memory.geometries,
        renderer.info.memory.textures,
      ]);
    }
    for (const [g] of shared.values()) g.dispose();
    for (const m of pack.materials.values()) m.dispose();
    for (const t of maps) t.dispose();
    const tiles = [...world.stream.active.values()];
    const quotas = tiles.map((t) =>
      t.sparks.sources.reduce((n, s) => n + (s.batch ? (s.capacity ?? 0) : 0), 0),
    );
    const creature = world.actor('hogger');
    creature.mesh.position.copy(human.mesh.position);
    world.updateActors(0.05, cam);
    const creatureSources = creature.gearFX.sources.length;
    creature.mesh.removeFromParent();
    creature.mesh.geometry.dispose();
    creature.mesh.skeleton.dispose();
    const horse = world.actor('swiftHorse');
    const layered = horse.mesh.material.some((m) => m.customProgramCacheKey().startsWith('m2-layers/'));
    horse.mesh.removeFromParent();
    horse.mesh.geometry.dispose();
    horse.mesh.skeleton.dispose();
    return { stats, quotas, creatureSources, layered };
  }, data);
  console.log(result);
  assert(result.layered && result.creatureSources > 0);
  assert(result.quotas.every((n) => n <= 12288) && result.quotas.some((n) => n > 0));
  assert.deepEqual(result.stats[2].slice(4), result.stats[1].slice(4));
  assert.deepEqual(errors, []);
  console.log('PASS: game M2 layers, independent UV, creature and mount effects, trail reset and release');
} finally {
  await browser?.close();
  server.close();
}
