import { existsSync, readdirSync, statSync } from 'node:fs';
const snapshots = () =>
  ['public/data', 'apps/game/public/data', '.cache'].flatMap((dir) =>
    existsSync(dir)
      ? readdirSync(dir)
          .filter((name) => dir.endsWith('/data') || /\.(idx|webp|bin)$/.test(name))
          .map((name) => [name, statSync(dir + '/' + name).mtimeMs])
      : [],
  );
const before = snapshots();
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

  const url = 'http://127.0.0.1:' + server.address().port;
  const stats = async () => (await fetch(url + '/data/stats.json')).json();
  page.on('response', (res) => {
    if (!res.url().startsWith(url + '/data/')) return;
    if (res.headers()['cache-control'] !== 'no-store' || !res.ok()) errors.push([res.status(), res.url()]);
  });
  const first = performance.now();
  await page.goto(url + '/?test');
  await page.waitForFunction(() => window.demo, null, { timeout: 60000 });
  // A half-second FPS average can hide a single large upload. Measure actual
  // frame intervals and count how many frames share the explicit GPU work.
  await page.evaluate(() => {
    const { renderer } = demo;
    // A second city visit intentionally plays a different music cue. Keep audio
    // outside the map-only LRU comparison, including ambience after pressing Home.
    if (document.querySelector('#musicToggle').getAttribute('aria-pressed') === 'true') demo.music.toggle();
    if (document.querySelector('#mute').getAttribute('aria-pressed') === 'false')
      document.querySelector('#mute').click();
    const initTexture = renderer.initTexture.bind(renderer);
    let previous = performance.now();
    const sample = () => {
      const now = performance.now();
      const s = window.frameStats;
      if (s) {
        s.worstMs = Math.max(s.worstMs, Math.round(now - previous));
        if (s.uploads) s.uploadFrames++;
        s.uploads = 0;
      }
      previous = now;
      requestAnimationFrame(sample);
    };
    renderer.initTexture = (t) => {
      if (window.frameStats) window.frameStats.uploads++;
      return initTexture(t);
    };
    requestAnimationFrame(sample);
  });
  const settle = async (name, count, position) => {
    const start = performance.now();
    await page.evaluate(() => {
      window.frameStats = { worstMs: 0, uploads: 0, uploadFrames: 0 };
    });
    if (position) await page.evaluate(([x, y]) => demo.human.mesh.position.set(x, y, 0), position);
    await page.waitForFunction(
      ([count, inCity]) => {
        const { world, human, quests } = demo,
          p = human.mesh.position;
        return (
          !world.stream.loading &&
          world.stream.active.size === count &&
          // After Home, four tiles can briefly include two old city tiles.
          // Wait for the full 220-yard loading radius before measuring.
          world.stream.ready(p, 220) &&
          quests.city.loaded === inCity
        );
      },
      [count, !!position],
      { timeout: 120000 },
    );
    await page.evaluate(() => {
      const { human, world } = demo,
        p = human.mesh.position;
      p.z = world.height(p.x, p.y);
    });
    await page.waitForTimeout(250);
    const serverCache = await stats();
    const scene = await page.evaluate(() => {
      const { world, renderer } = demo;
      return {
        tiles: [...world.stream.active.keys()].sort(),
        textureBytes: world.stream.textureBytes,
        tileBytes: world.stream.stats.bytes,
        gpu: { ...renderer.info.memory },
        maxFrameMs: window.frameStats.worstMs,
        uploadFrames: window.frameStats.uploadFrames,
        scissor: renderer.getScissorTest(),
        shadowUpdates: renderer.shadowMap.autoUpdate,
        peak: world.stream.stats.peak,
      };
    });
    console.log(name, JSON.stringify({ ms: Math.round(performance.now() - start), serverCache, scene }));
    assert(serverCache.used <= serverCache.limit && serverCache.peak <= serverCache.limit);
    assert(scene.peak <= 4);
    assert(!scene.scissor && scene.shadowUpdates, 'GPU warmup left the renderer in preview mode');
    return { serverCache, scene };
  };
  console.log('Boot (ms)', Math.round(performance.now() - first));
  const home = await settle('Goldshire', 4);
  const city = await settle('Stormwind', 1, [660, 740]);
  assert.deepEqual(city.scene.tiles, ['30,48']);
  assert(city.scene.uploadFrames > 1, 'city textures must be staged over multiple frames');
  assert.equal(await page.evaluate(() => demo.world.stream.area(660, 740)), 5390);
  if (process.env.WOW_CAPTURE_CITY) await page.screenshot({ path: '.cache/casc-city.jpg', quality: 94 });
  await settle('District border', 4, [480, 550]);
  await page.keyboard.press('Home');
  const restored = await settle('Home', 4);
  assert.deepEqual(restored.scene.tiles, home.scene.tiles);
  assert.equal(restored.scene.textureBytes, home.scene.textureBytes);
  const warm = await settle('Revisit', 1, [660, 740]);
  assert.equal(warm.scene.textureBytes, city.scene.textureBytes);
  assert(warm.serverCache.hits > restored.serverCache.hits);
  if (warm.serverCache.evictions === 0) assert.equal(warm.serverCache.misses, restored.serverCache.misses);
  assert.equal((await fetch(url + '/data/tile-unknown-1-1.json')).status, 404);
  assert.equal((await fetch(url + '/data/99999999.webp')).status, 404);
  assert.deepEqual(errors, []);
  assert.deepEqual(snapshots(), before);
  console.log('PASS: no-store, no disk changes, dense district, border, release and LRU reuse');
} finally {
  await browser?.close();
  server.close();
}
