import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
process.env.PORT = '0';
const { server } = await import('../server.mjs');
let browser;
try {
  browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--enable-unsafe-swiftshader'],
  });
  const page = await browser.newPage({ viewport: { width: 1200, height: 820 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('response', (r) => {
    if (!r.ok()) errors.push(r.url());
  });
  // Fix illumination for the absolute contrast threshold, including runs at night.
  await page.clock.setFixedTime(new Date(2026, 11, 20, 12));
  await page.goto('http://127.0.0.1:' + server.address().port + '/?test');
  await page.waitForFunction(() => window.demo);
  await page.selectOption('#weatherMode', 'clear', { force: true });
  await page.waitForFunction(() => demo.climate.state.hour === 12 && demo.climate.state.cloud < 0.03);
  // Both samples have zero alpha in the source BLP, but MapObjOpaque uses
  // their RGB. Check the decoded maps actually bound to the inn meshes.
  const colors = await page.evaluate(() => {
    const samples = new Map([
      ['opaque-129400.webp', [248, 142]],
      ['opaque-129402.webp', [221, 102]],
    ]);
    const ctx = document.createElement('canvas').getContext('2d');
    const pixels = {};
    demo.scene.traverse((mesh) => {
      if (!Array.isArray(mesh.material)) return;
      for (const material of mesh.material) {
        const image = material.map?.image;
        const key = image?.src?.split('/').pop();
        if (!samples.has(key) || pixels[key]) continue;
        const [x, y] = samples.get(key);
        ctx.clearRect(0, 0, 1, 1);
        ctx.drawImage(image, x, y, 1, 1, 0, 0, 1, 1);
        pixels[key] = Array.from(ctx.getImageData(0, 0, 1, 1).data);
      }
    });
    return pixels;
  });
  assert.deepEqual(colors, {
    'opaque-129400.webp': [202, 173, 106, 255],
    'opaque-129402.webp': [64, 48, 32, 255],
  });
  const shots = await page.evaluate(() => {
    const { cam, renderer, scene, sky } = demo;
    const result = {};
    for (const [name, position, target] of [
      ['inn-exterior', [-16.8, 4, 3.35], [-7, -21, 5.6]],
      ['inn-beams', [-12, -8, 4.6], [-12, -20, 7.4]],
      ['inn-hall', [-8, -26, 4.2], [-11, -36, 4.8]],
      ['inn-tavern', [-11, -30, 4.6], [-3, -39, 4.5]],
    ]) {
      cam.position.set(...position);
      sky.position.copy(cam.position);
      cam.lookAt(...target);
      cam.updateMatrixWorld();
      demo.world.update(1 / 60, cam);
      if (name === 'inn-tavern') {
        const { lights } = demo.world.effects;
        if (!lights.pool.some((l) => l.intensity > 0 && l.color.r > l.color.b))
          throw Error('Missing warm inn lights');
        if (
          !Array.from(demo.world.stream.active.values()).some((t) =>
            t.group.children.some((m) => m.geometry?.attributes.baked?.itemSize === 4),
          )
        )
          throw Error('Missing WMO vertex lighting');
        if (!lights.sources.some((s) => s.lamp)) throw Error('M2 light tracks not exported');
      }
      renderer.render(scene, cam);
      result[name] = renderer.domElement.toDataURL('image/png').split(',')[1];
    }
    return result;
  });
  for (const [name, png] of Object.entries(shots))
    writeFileSync('.cache/' + name + '.png', Buffer.from(png, 'base64'));
  console.log('PASS: inn exterior and beam textures preserve source RGB at zero-alpha texels');
  await page.evaluate(() => demo.human.mesh.position.set(480, 550, 44));
  await page.waitForFunction(
    () => {
      const s = demo.world.stream;
      return s.active.has('30,48') && s.active.size === 4 && !s.loading;
    },
    null,
    { timeout: 90000 },
  );
  const city = await page.evaluate(() => {
    const { cam, renderer, scene, sky, world } = demo;
    // Fixed views along the local X axis of Stormwind's entrance WMO.
    const position = (x, y, z) => [
      528.362 - 0.782608 * x + 0.622515 * y,
      479.294 - 0.622515 * x - 0.782608 * y,
      z,
    ];
    const views = {};
    for (const [name, x, y, z] of [
      ['gate', 184, 0, 40],
      ['tunnel', -10, 0, 45],
    ]) {
      cam.position.set(...position(x, y, z));
      sky.position.copy(cam.position);
      cam.lookAt(...position(x - 40, y, z));
      cam.updateMatrixWorld();
      world.update(1 / 60, cam);
      renderer.render(scene, cam);
      // Measure horizontal variation in a masonry patch, away from lights
      // and silhouettes. A constant UV leaves only a smooth lighting ramp.
      const canvas = document.createElement('canvas');
      canvas.width = 120;
      canvas.height = 80;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(renderer.domElement, 0, name === 'gate' ? -190 : 0, 1200, 820);
      const pixels = ctx.getImageData(0, 0, 120, 80).data;
      let edges = 0;
      for (let i = 4; i < pixels.length; i += 4)
        if (i % (120 * 4) && Math.abs(pixels[i] - pixels[i - 4]) > 6) edges++;
      views[name] = { edges, jpg: renderer.domElement.toDataURL('image/jpeg', 0.95).split(',')[1] };
    }
    let layers = 0;
    scene.traverse((mesh) => {
      const a = mesh.geometry?.attributes;
      if (!a?.layerWeight || !a.baked) return;
      if (a.layerUV.count !== a.uv.count || a.layerWeight.count !== a.uv.count)
        throw Error('Incomplete WMO layer');
      if (
        mesh.material.some(
          (m) =>
            m.map?.image.src.includes('opaque-353675.webp') &&
            m.customProgramCacheKey() === 'wmo-light-layer',
        ) &&
        a.layerWeight.array.some((w) => w < 255)
      )
        layers++;
    });
    return { views, layers };
  });
  for (const [name, { edges, jpg }] of Object.entries(city.views)) {
    writeFileSync('.cache/stormwind-' + name + '.jpg', Buffer.from(jpg, 'base64'));
    console.log(name, edges);
    assert(edges > 100, name + ' masonry lost its texture');
  }
  assert(city.layers > 0, 'Missing Stormwind blend weights or secondary material');
  assert.deepEqual(errors, []);
  console.log('PASS: Stormwind gate, Valley of Heroes tunnel and layered WMO material');
} finally {
  await browser?.close();
  server.close();
}
