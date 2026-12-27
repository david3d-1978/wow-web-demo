import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
process.env.PORT = '0';
const { server } = await import('../server.mjs');
let browser;
try {
  mkdirSync('.cache', { recursive: true });
  browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--enable-unsafe-swiftshader'],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 840 } });
  await page.addInitScript(() => {
    let seed = 719;
    Math.random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('response', (r) => {
    if (!r.ok()) errors.push(r.url());
  });
  await page.goto('http://127.0.0.1:' + server.address().port + '/?test');
  const wait = (fn) => page.waitForFunction(fn, null, { timeout: 12000 });
  // The last pass is now a fullscreen postprocess quad. Sample the actual
  // world draw before that pass resets Three.js's per-render statistics.
  await page.waitForFunction(() => window.demo?.scene, null, { timeout: 60000 });
  await page.evaluate(() => {
    const { scene } = demo;
    const after = scene.onAfterRender;
    scene.onAfterRender = function (renderer, ...args) {
      after.call(this, renderer, ...args);
      demo.sceneTriangles = renderer.info.render.triangles;
      if (demo.sceneTriangles > 10000) scene.onAfterRender = after;
    };
  });
  await page.waitForFunction(
    () =>
      demo.sceneTriangles > 10000 &&
      ['wolf', 'boar'].every((kind) => demo.animals.some((a) => a.kind === kind)),
    null,
    { timeout: 60000 },
  );
  const state = () =>
    page.evaluate(() =>
      [demo.human, ...demo.animals].map((a) => ({
        id: a.mesh.id,
        pos: a.mesh.position.toArray(),
        bones: a.bones.length,
        clip: a.animation,
        matrix: Array.from(a.mesh.skeleton.boneMatrices),
        kind: a.kind,
      })),
    );
  const initial = await state();
  // Elwynn spawns are streamed in batches. Track each actor by its own ID.
  for (const kind of ['deer', 'rabbit', 'sheep', 'wolf', 'boar'])
    assert(
      initial.some((a) => a.kind === kind),
      'missing ' + kind,
    );
  assert.equal(initial[0].bones, 215);
  await page.waitForTimeout(350);
  await page.screenshot({ path: '.cache/goldshire.jpg', quality: 94 });
  const kb = page.keyboard;
  await kb.down('w');
  await wait(() => demo.human.mesh.position.x > -23 && demo.human.animation === 5);
  await page.screenshot({ path: '.cache/run.jpg', quality: 92 });
  await kb.up('w');
  const later = await state();
  initial.forEach((a) => {
    const b = later.find((actor) => actor.id === a.id);
    assert(b, a.kind + ' unexpectedly unloaded near spawn');
    assert(b.matrix.every(Number.isFinite), a.kind + ' non-finite transform');
    assert.notDeepEqual(a.matrix, b.matrix, a.kind + ' frozen skeleton');
    console.log(a.kind, a.bones, 'bones, animated');
  });
  await kb.press('Space');
  await wait(() => demo.human.mesh.position.z > 2.4 && [37, 38, 39].includes(demo.human.animation));
  await wait(() => demo.human.animation === 0 && demo.human.mesh.position.z < 2);
  await kb.press('Home');
  await kb.press('v');
  await kb.down('w');
  await wait(() => demo.human.animation === 4);
  await kb.up('w');
  await kb.down('s');
  await wait(() => demo.human.animation === 13);
  await kb.up('s');
  await kb.press('Home');
  await kb.down('a');
  await wait(() => demo.human.mesh.rotation.z > -0.25);
  await kb.up('a');
  await kb.press('Home');
  await kb.down('q');
  await wait(() => demo.human.mesh.position.y > 1.8);
  await kb.up('q');
  await kb.press('Home');
  await kb.press('r');
  await wait(() => demo.human.mesh.position.x > -24);
  await kb.press('r');
  await kb.press('Tab');
  await page.locator('#target').waitFor({ state: 'visible' });
  await kb.press('Escape');
  await page.locator('#target').waitFor({ state: 'hidden' });
  await kb.press('Home');
  await page.mouse.move(700, 420);
  await page.mouse.down();
  await page.mouse.move(180, 420, { steps: 5 });
  await page.mouse.up();
  await page.mouse.wheel(0, -340);
  await wait(() => demo.cam.position.x > -24);
  assert(Math.abs(await page.evaluate(() => demo.human.mesh.rotation.z + 0.68)) < 0.001);
  await page.screenshot({ path: '.cache/front.jpg', quality: 94 });
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(370, 420);
  await page.mouse.up({ button: 'right' });
  await wait(() => demo.human.mesh.rotation.z > 1);
  await kb.press('Home');
  const final = await state();
  for (const a of initial.slice(1)) {
    const b = final.find((actor) => actor.id === a.id);
    assert(b, a.kind + ' unexpectedly unloaded near spawn');
    assert.notDeepEqual(a.pos, b.pos, a.kind + ' stationary');
  }
  const checks = await page.evaluate(() => {
    const { world, human } = demo;
    const q = human.mesh.position.clone();
    const v = q.clone().set(0, -1, 0);
    const h = world.hit(q.set(-4, 0, 3), v, 60);
    q.set(-4, 0, world.height(-4, 0));
    for (let i = 0; i < 300; i++) {
      if (!world.move(q, 0, -0.2)) break;
      q.z = world.floor(q.x, q.y, q.z);
    }
    return [h?.distance, q.y];
  });
  console.log('Inn ray and movement limit', checks);
  assert(checks[0] > 0 && checks[0] < 60 && checks[1] > -60);
  assert.deepEqual(errors, []);
  console.log('PASS: movement, orbit, steering, selection, collision, autonomous movement and animation');
} finally {
  await browser?.close();
  server.close();
}
