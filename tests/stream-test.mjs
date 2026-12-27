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
  const page = await browser.newPage({ viewport: { width: 1440, height: 860 } });
  const errors = [];
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(e);
  });
  page.on('console', (m) => {
    if (m.type() === 'error') {
      errors.push(m.text());
      console.error(m.text().slice(0, 300));
    }
  });
  const wait = (fn) => page.waitForFunction(fn, null, { timeout: 8000 });
  const shot = (n) => page.screenshot({ path: '.cache/' + n + '.jpg', quality: 94 });
  const key = (k) => page.keyboard.press(k);

  await page.goto('http://127.0.0.1:' + server.address().port + '/?test');
  await page.waitForFunction(() => window.demo, null, { timeout: 30000 });

  const settled = () =>
    page.waitForFunction(
      () => {
        const { world, human } = demo;
        const { x, y } = human.mesh.position,
          stream = world.stream;
        return (
          // The shared texture pool also owns nearby database appearances.
          !stream.loading &&
          demo.population.settled &&
          stream.at(x, y) &&
          (x === -25 ? stream.active.size === 4 : stream.active.size === 1)
        );
      },
      null,
      { timeout: 45000 },
    );
  const stats = () =>
    page.evaluate(() => {
      const { world, renderer, human } = demo,
        s = world.stream;
      return {
        tiles: [...s.active.keys()].sort(),
        ...s.stats,
        textures: s.textures,
        textureBytes: s.textureBytes,
        gpu: { ...renderer.info.memory },
        lights: world.effects.lights.sources.length,
        position: human.mesh.position,
      };
    });
  const travel = async (x, y) => {
    await page.evaluate(
      ([x, y]) => {
        const { world, human } = demo;
        human.mesh.position.set(x, y, world.height(x, y));
        world.stream.update(human.mesh.position);
      },
      [x, y],
    );
    await page.waitForTimeout(380);
    await settled();
    await page.evaluate(() => {
      const { world, human } = demo,
        p = human.mesh.position;
      p.z = world.height(p.x, p.y);
    });
    await page.waitForTimeout(500);
    return stats();
  };
  await settled();
  const home = await stats();
  console.log('Town', home);
  assert.deepEqual(home.tiles, ['31,49', '31,50', '32,49', '32,50']);
  const seam = await page.evaluate(() => {
    const { world } = demo;
    const eps = 0.001,
      points = [];
    for (let i = -135; i < 390; i += 5) {
      points.push(Math.abs(world.height(i, -60 - eps) - world.height(i, -60 + eps)));
      points.push(Math.abs(world.height(-140 - eps, i) - world.height(-140 + eps, i)));
    }
    return Math.max(...points);
  });
  console.log('Max seam height difference', seam);
  assert(seam < 0.15);
  const before = await page.evaluate(() => {
    const { world, human } = demo,
      p = human.mesh.position.clone();
    p.set(100, -592, 0);
    return world.move(p, 0, -3);
  });
  assert.equal(before, false);
  // Move near a previously cold boundary and wait for prefetch before entering.
  await page.evaluate(() => {
    const { world, human } = demo;
    human.mesh.position.set(110, -505, world.height(110, -505));
  });
  await page.waitForFunction(() => demo.world.stream.active.has('33,49'), null, { timeout: 45000 });
  const crossed = await page.evaluate(() => {
    const { world, human } = demo;
    for (let x = 80; x < 160; x += 3) {
      const p = human.mesh.position.clone().set(x, -591, world.height(x, -591));
      for (let i = 0; i < 30 && world.move(p, 0, -0.25); i++) p.z = world.floor(p.x, p.y, p.z);
      if (p.y < -595) {
        human.mesh.position.copy(p);
        return world.stream.address(p.x, p.y);
      }
    }
  });
  assert.deepEqual(crossed, [33, 49]);
  await page.waitForTimeout(400);
  await shot('tile-border');
  const far = await travel(125, -850);
  console.log('East', far);
  assert.deepEqual(far.tiles, ['33,49']);
  assert(
    far.bytes < home.bytes && far.textures < home.textures && far.gpu.geometries < home.gpu.geometries,
  );
  assert(
    await page.evaluate(
      () =>
        !demo.world.hit(
          demo.human.mesh.position.clone().set(-4, 0, 3),
          demo.human.mesh.position.clone().set(0, -1, 0),
          60,
        ),
    ),
  );
  await shot('tile-east');
  // Simulate a slow uncached southern neighbor. Home should cancel the stale
  // request and restore town without waiting for the remote conversion.
  let delayed;
  await page.route('**/tile-*-33-50.json', (route) => {
    delayed = route;
  });
  await page.evaluate(() => {
    const { world, human } = demo;
    human.mesh.position.set(-30, -850, world.height(-30, -850));
  });
  await wait(() => demo.world.stream.loading === '33,50');
  await key('Home');
  await settled();
  assert(delayed);
  await delayed.abort();
  await wait(() => demo.human.mesh.position.z > 0);
  const restored = await stats();
  console.log('Restored', restored);
  assert.deepEqual(restored.tiles, home.tiles);
  assert.equal(restored.textures, home.textures);
  assert.equal(restored.textureBytes, home.textureBytes);
  assert.equal(restored.lights, home.lights);
  assert.equal(restored.bytes, home.bytes);
  assert(restored.peak <= 4);
  assert(
    await page.evaluate(
      () =>
        !!demo.world.hit(
          demo.human.mesh.position.clone().set(-4, 0, 3),
          demo.human.mesh.position.clone().set(0, -1, 0),
          60,
        ),
    ),
  );
  const again = await travel(125, -850);
  console.log('Second visit', again);
  assert(again.peak <= 4);
  assert.equal(again.textures, far.textures);
  assert(again.gpu.geometries <= far.gpu.geometries + 3 && again.gpu.textures <= far.gpu.textures + 3);
  assert.deepEqual(errors, []);
  console.log('PASS: ADT seams, cold prefetch, collision gating, eviction, Home, repeated visits');
} finally {
  await browser?.close();
  server.close();
}
