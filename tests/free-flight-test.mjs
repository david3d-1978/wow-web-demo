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
  const page = await browser.newPage({ viewport: { width: 1152, height: 768 } });
  const errors = [];
  let distantRequests = 0;
  page.on('response', (response) => {
    if (response.url().includes('/data/horizon-')) {
      distantRequests++;
      if (response.headers()['cache-control'] !== 'no-store' || !response.ok()) errors.push(response.url());
    }
  });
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
  const wait = (fn) => page.waitForFunction(fn, null, { timeout: 20000 });
  const shot = (n) => page.screenshot({ path: '.cache/' + n + '.jpg', quality: 94 });
  const key = (k) => page.keyboard.press(k);
  const click = (sel, button = 'left') => page.locator(sel).first().click({ button, timeout: 3500 });

  await page.goto('http://127.0.0.1:' + server.address().port + '/?test');
  await page.waitForFunction(() => window.demo, null, { timeout: 30000 });

  const until = (fn) => page.waitForFunction(fn, null, { timeout: 105000 });
  const row = '.job[data-kind=falconer]';
  const status = () =>
    page.evaluate(() => {
      const { human, world, mounts, equipment, cam } = demo;
      return {
        pos: human.mesh.position.toArray(),
        yaw: human.mesh.rotation.z,
        level: equipment.state.level,
        quest: equipment.state.journal.falconer,
        tiles: [...world.stream.active.keys()],
        peak: world.stream.stats.peak,
        lod: world.horizon.visible,
        far: cam.far,
        animation: mounts.activeRig?.animation,
        notice: document.querySelector('#notice').textContent,
      };
    });
  const reload = async () => {
    await page.reload();
    await until(() => window.demo);
  };
  try {
    await page.evaluate(() => {
      const s = demo.equipment.state;
      s.level = 7;
      s.xp = 399;
      s.money = 20000;
      s.bag = Array.from({ length: 16 }, () => ({ id: 'bread', n: 1 }));
      demo.equipment.persist();
    });
    await reload();
    assert.equal(await page.locator(row).count(), 0);
    await key('j');
    await click('[data-mount=gryphon]');
    assert(await page.isDisabled('#summonHorse'));
    await key('Escape');
    await page.evaluate(() => demo.quests.gain(1));
    await click(row);
    await wait(() => !document.querySelector('#quest').hidden);
    await shot('gryphon-quest');
    await click('#questAction');
    await wait(() => demo.equipment.state.journal.falconer.count === 0);
    await click(row);
    await wait(() => !document.querySelector('#flightMap').hidden);
    await click('#depart');
    await wait(() => demo.human.flying);
    await until(() => !demo.human.flying && demo.equipment.state.journal.falconer.count === 1);
    console.log('PASS: level gate and trip objective', await status());
    await key('Home');
    await until(() => demo.world.stream.at(-25, 1) && !demo.world.stream.loading);
    await click(row);
    await wait(() => !document.querySelector('#quest').hidden);
    await click('#questAction');
    await wait(() => demo.equipment.state.journal.falconer.done);
    assert(
      await page.evaluate(
        () => demo.equipment.state.bag.every(Boolean) && demo.equipment.state.money === 30000,
      ),
    );
    await key('j');
    await click('[data-mount=gryphon]');
    await page.waitForTimeout(550);
    await shot('gryphon-collection');
    await page
      .locator('[data-mount=gryphon]')
      .dragTo(page.locator('.skill[data-slot="6"]'), { timeout: 5000 });
    await key('Escape');
    await key('Home');
    await page.waitForTimeout(250);
    await reload();
    assert.equal(await page.evaluate(() => demo.equipment.state.bar[5]), 'gryphon');
    await key('6');
    await wait(() => demo.mounts.current?.id === 'gryphon');
    assert.equal(distantRequests, 0);
    await page.keyboard.down('Space');
    await wait(() => demo.human.mesh.position.z > 18);
    await page.keyboard.up('Space');
    await page.waitForTimeout(950);
    const hover = await status();
    assert.equal(hover.animation, 229);
    await page.waitForTimeout(500);
    assert.deepEqual((await status()).pos, hover.pos);
    await page.keyboard.down('a');
    await page.waitForTimeout(310);
    await page.keyboard.up('a');
    assert(Math.abs((await status()).yaw - hover.yaw) > 0.15);
    await page.keyboard.down('x');
    await wait(() => !demo.human.airborne);
    await page.keyboard.up('x');
    assert(await page.evaluate(() => demo.mounts.current?.id === 'gryphon' && demo.human.shadow.visible));
    console.log('PASS: mount bar, hover, turn and manual landing', await status());
    await key('Home');
    await key('6');
    await key('m');
    await click('[data-region="52"]');
    await wait(
      () =>
        document.querySelector('#mapArt').src.endsWith('atlas-52.webp') &&
        document.querySelector('#mapArt').naturalWidth === 1002,
    );
    assert.equal(await page.locator('.mapPin.landmark').count(), 3);
    await click('[data-point=westfall108]');
    await shot('westfall-map');
    await key('Escape');
    await page.keyboard.down('Space');
    await wait(() => demo.human.mesh.position.z > 150);
    await page.keyboard.up('Space');
    await wait(() => demo.world.horizon.visible > 3 && demo.cam.far > 640);
    const heading = await page.evaluate(() => {
      const p = demo.human.mesh.position;
      return Math.atan2(974 - p.y, -1092 - p.x) - demo.human.mesh.rotation.z;
    });
    await page.mouse.move(800, 405);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(800 - heading / 0.006, 450, { steps: 8 });
    await page.mouse.up({ button: 'right' });
    await page.keyboard.down('w');
    await wait(() => demo.mounts.activeRig.animation === 234);
    await page.waitForTimeout(800);
    await shot('gryphon-cruise');
    await until(() => demo.human.mesh.position.x < -1088);
    await page.keyboard.up('w');
    await page.waitForTimeout(800);
    console.log('Westfall', await status());
    assert(distantRequests > 0);
    assert(
      await page.evaluate(
        () =>
          demo.equipment.state.explored.includes(108) &&
          demo.world.horizon.count <= 25 &&
          demo.world.horizon.visible > 0,
      ),
    );
    assert(await page.locator('#landmarkGuide').isHidden());
    await shot('westfall-cruise');
    await key('m');
    await wait(() => document.querySelector('[data-region="52"][aria-pressed=true]'));
    await shot('westfall-location');
    await key('Escape');
    await key('6');
    await wait(() => demo.human.mesh.position.z < 65);
    await shot('westfall-descent');
    await wait(() => !demo.human.airborne);
    await wait(() => !demo.world.horizon.count);
    const landed = await status();
    console.log('Landing', landed);
    assert(landed.peak <= 4);
    assert(landed.tiles.includes('30,51'));
    assert.equal(landed.far, 250);
    assert(landed.quest.done);
    await key('6');
    await shot('westfall-ground');
    await reload();
    const restored = await status();
    assert(restored.pos.every((v, i) => Math.abs(v - landed.pos[i]) < 0.15));
    assert(restored.quest.done);
    assert.deepEqual(errors, []);
    console.log('PASS: continuous Elwynn to Westfall flight, map, auto landing, release');
  } catch (e) {
    console.log(await status());
    await shot('pilot-error');
    throw e;
  }
} finally {
  await browser?.close();
  server.close();
}
