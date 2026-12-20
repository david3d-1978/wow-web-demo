import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
process.env.PORT = '0';
const { server } = await import('../server.mjs');
let browser;
try {
  browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--enable-unsafe-swiftshader'],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
  const errors = [];
  page.on('pageerror', (e) => {
    console.log(e);
    errors.push(e.message);
  });
  page.on('console', (m) => {
    if (m.type() === 'error') {
      console.log(m.text().slice(0, 500));
      errors.push(m.text());
    }
  });
  await page.addInitScript(() => {
    let s = 123;
    Math.random = () => (s = (Math.imul(1664525, s) + 1013904223) >>> 0) / 4294967296;
  });
  await page.goto('http://127.0.0.1:' + server.address().port + '/?test');
  const wait = (fn, timeout = 12000) => page.waitForFunction(fn, null, { timeout });
  await page.waitForFunction(() => window.demo, null, { timeout: 30000 });
  const shot = (name) => page.screenshot({ path: '.cache/' + name + '.jpg', quality: 94 });
  const state = () =>
    page.evaluate(() =>
      [demo.human, ...demo.animals].map((a) => [
        a.kind,
        a.hp,
        a.animation,
        +a.dead.toFixed(2),
        ...a.mesh.position.toArray().map((x) => x.toFixed(1)),
      ]),
    );
  const click = async (i, button) => {
    const [x, y] = await page.evaluate((i) => {
      const a = demo.animals[i],
        p = a.mesh.position.clone();
      p.z += a.h * 0.48;
      p.project(demo.cam);
      return [((p.x + 1) * innerWidth) / 2, ((1 - p.y) * innerHeight) / 2];
    }, i);
    await page.mouse.click(x, y, { button });
  };
  const effects = await page.evaluate(() => {
    const { rigs, sparks, motions } = demo.world.effects;
    return {
      rigs: rigs.length,
      emitters: sparks.sources.length,
      particles: sparks.sources.reduce((s, a) => s + a.live.length, 0),
      motions: motions.length,
    };
  });
  console.log(effects);
  assert(effects.rigs >= 90 && effects.emitters >= 175 && effects.particles > 0 && effects.motions > 0);
  const animatedProps = () =>
    page.evaluate(() =>
      demo.world.effects.rigs
        .filter((r) => r.mesh.visible && ['189825', '190890', '198008'].includes(r.kind))
        .map((r) => [r.kind, Array.from(r.mesh.skeleton.boneMatrices)]),
    );
  const before = await animatedProps();
  await click(0, 'left');
  await wait(() => document.querySelector('#targetName').textContent === '森林鹿' && !demo.combat.enemy);
  await click(0, 'right');
  await wait(() => demo.combat.enemy?.kind === 'deer');
  await wait(() => demo.human.hp < 100 && demo.animals[0].hp < 62);
  assert((await page.locator('.number').count()) > 0);
  const after = await animatedProps();
  for (const kind of ['189825', '190890', '198008']) {
    assert(before.some((r) => r[0] === kind));
    assert.notDeepEqual(
      before.filter((r) => r[0] === kind),
      after.filter((r) => r[0] === kind),
    );
  }
  await shot('combat');
  console.log('in combat', await state());
  await wait(() => demo.animals[0].dead);
  await page.waitForTimeout(2100);
  await shot('defeat');
  assert(await page.evaluate(() => demo.animals[0].animation === 1 && demo.animals[0].hp === 0));
  await page.keyboard.press('Home');
  await wait(() => demo.animals[0].rising > 0);
  await wait(() => !demo.animals[0].rising && demo.animals[0].hp === 62);
  console.log('deer revived');
  await page.evaluate(() => {
    const a = demo.animals[4];
    a.mesh.position.copy(demo.human.mesh.position);
    a.mesh.position.x += 6;
    a.mesh.position.y -= 5;
    a.home.copy(a.mesh.position);
    a.timer = 10;
    a.dest = null;
  });
  await click(4, 'right');
  await wait(() => demo.animals[4].hostile);
  await page.keyboard.press('Escape');
  const start = await page.evaluate(() => demo.animals[4].mesh.position.x);
  await page.keyboard.down('s');
  await page.waitForTimeout(1300);
  await page.keyboard.up('s');
  await wait(() => demo.human.hp < 84);
  const end = await page.evaluate(() => demo.animals[4].mesh.position.x);
  console.log('chase', start, end);
  assert(end < start - 0.5);
  await wait(() => demo.human.dead, 18000);
  await page.waitForTimeout(2350);
  await shot('death');
  console.log('death', await state());
  await wait(() => demo.combat.alive && demo.human.hp === 100);
  console.log('player revived');
  await page.evaluate(() => {
    const { world, human } = demo;
    const a = world.effects.rigs.find((r) => r.kind === '190890');
    human.mesh.position.copy(a.mesh.position);
    human.mesh.position.z -= 5;
    human.mesh.position.x -= 4;
    human.mesh.position.y += 3;
  });
  await page.waitForTimeout(1200);
  await shot('inn');
  // Inspect the chimney from roof height without changing gameplay camera controls.
  const smoke = await page.evaluate(() => {
    const { world, cam, renderer, scene } = demo;
    const source = world.effects.sparks.sources.find((s) => s.e.speed > 5 && s.e.life > 5);
    const origin = source.anchor.getWorldPosition(cam.position.clone());
    cam.position.copy(origin);
    cam.position.x -= 37;
    cam.position.y -= 11;
    cam.position.z -= 3;
    cam.lookAt(origin);
    cam.updateMatrixWorld();
    world.update(0.016, cam);
    renderer.render(scene, cam);
    return { count: source.live.length, image: renderer.domElement.toDataURL('image/jpeg', 0.95) };
  });
  assert(smoke.count > 0);
  const { writeFileSync } = await import('node:fs');
  writeFileSync('.cache/forge.jpg', Buffer.from(smoke.image.split(',')[1], 'base64'));
  assert.deepEqual(errors, []);
  console.log('Combat passed');
} finally {
  await browser?.close();
  server.close();
}
