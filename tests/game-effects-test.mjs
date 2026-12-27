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
result=dict(actor=actor,blob=encode(p.blob),textures=[
    [str(k),encode(p.encode_texture(str(k),compact=True))] for k in p.textures
])
from engine.assets.raid_sets import outfit
result["shoulders"] = [m["emitters"][0] for slot,m in outfit(3738,"humanMale")["parts"] if slot in (5,6)]
from engine.formats.creature_effects import refraction_only
assert refraction_only(0x60920031) and not refraction_only(0x70920031)
p.blob.clear()
p.textures.clear()
result["arcane"] = [m["emitters"] for slot,m in outfit(1490,"humanMale")["parts"] if slot in (5,6)]
assert 1560542 not in p.textures
assert {1624999,1625000,1625001}.issubset(p.textures)
print(json.dumps(result,separators=(",",":"),allow_nan=False))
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
// T21 mythic uses a cyan distortion map plus a three-texture smoke emitter.
assert.equal(data.arcane.length, 2);
for (const side of data.arcane) {
  assert.equal(side.length, 1);
  assert.equal(side[0].layers.length, 2);
  assert.deepEqual(side[0].grid, [2, 2]);
}
assert.equal(data.shoulders.length, 2);
for (const e of data.shoulders)
  assert.deepEqual(e.twinkle.map((v) => +v.toFixed(3)), [15, 1, 0.01, 0.02]);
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
  const result = await page.evaluate(async ({ actor, blob, textures, shoulders }) => {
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
    const { material, sample } = await import('/engine/rendering/materials.js');
    const keys = Array.from({ length: 501 }, (_, i) => [i, i * 2]);
    for (const t of [-1, 0, 8, 60.5, 254.75, 499.5, 500, 501]) {
      const clamped = Math.max(0, Math.min(500, t));
      if (sample(keys, t) !== 2 * clamped || sample(keys, t, 1, 1, true) !== 2 * Math.floor(clamped))
        throw Error('Invalid animation key at ' + t);
    }
    const { meshEffects, effectPool } = await import('/engine/animation/model-effects.js');
    // Mage T32 mythic emits tiny sparks over a separate animated rune mesh.
    // Check quad extents before drawing, so random atlas frames cannot hide a regression.
    const probe = effectPool(new T.Group(), []);
    probe.add({ emitters: shoulders });
    probe.update(0.1);
    const geometry = probe.sources[0].batch.mesh.geometry;
    const sizes = () => Array.from({ length: geometry.instanceCount }, (_, i) =>
      geometry.attributes.params.getX(i));
    const initial = sizes();
    if (initial.length < 2 || Math.max(...initial) > 0.032 || !initial.some((s) => s > 0))
      throw Error('Unexpected T32 shoulder flare size');
    probe.update(0);
    if (JSON.stringify(initial) !== JSON.stringify(sizes())) throw Error('Twinkle changed while paused');
    probe.dispose();

    // Exercise all three orientations on a hand rotated 90 degrees around Y.
    // A planar head shares its BLP with billboards without sharing their layout.
    const pivot = new T.Group(), group = new T.Group();
    pivot.rotation.y = Math.PI / 2;
    pivot.updateMatrixWorld();
    const dirProbe = effectPool(group, []);
    const head = {
      ...shoulders[0], shape: 1, position: [0, 0, 0], local: true, tracks: {}, follow: null,
      speed: 1, variation: 0, gravity: [0, 0, 0], wind: [0, 0, 0], drag: 0,
      life: 1, lifeVar: 0, rate: 4, width: 0, depth: 0, spread: 0, zSource: 0,
      head: true, trail: false, twinkle: null, capacity: 8, alignVelocity: false, plane: false,
    };
    dirProbe.add({ emitters: [
      head, { ...head, alignVelocity: true }, { ...head, plane: true },
      { ...head, shape: 2, width: 1, depth: 1, stopAtCenter: true, up: false, speed: -10 },
    ] }, null, null, pivot);
    dirProbe.update(0.1);
    const [billboard, facing, plane, inward] = dirProbe.sources;
    const attrs = facing.batch.mesh.geometry.attributes, geometryPlane = plane.batch.mesh.geometry;
    const firstFacing = billboard.live.length;
    if (!firstFacing || !facing.live.length || billboard.batch !== facing.batch || attrs.planeX ||
        attrs.trail.getW(0) !== 0 || attrs.trail.getW(firstFacing) !== -1 ||
        Math.abs(attrs.trail.getX(firstFacing) - 1) > 0.001)
      throw Error('Velocity alignment or mixed particle batch');
    if (plane.batch === facing.batch || !plane.live.length ||
        Math.abs(geometryPlane.attributes.planeY.getZ(0) - 1) > 0.001)
      throw Error('Particle plane did not rotate with its owner');
    if (inward.live.length > 1) throw Error('Sphere crossed its center');
    renderer.render(group, cam);
    dirProbe.dispose();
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
