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
  const wait = (fn) => page.waitForFunction(fn, null, { timeout: 18000 });
  const shot = (n) => page.screenshot({ path: '.cache/' + n + '.jpg', quality: 94 });
  const key = (k) => page.keyboard.press(k);
  const click = (sel, button = 'left') => page.locator(sel).first().click({ button, timeout: 3500 });

  await page.goto('http://127.0.0.1:' + server.address().port + '/?test');
  await page.waitForFunction(() => window.demo, null, { timeout: 30000 });

  const state = () => page.evaluate(() => demo.equipment.state);
  const region = async (id) => {
    await page.waitForFunction((id) => {
      const art = document.getElementById('mapArt');
      return art.complete && art.naturalWidth > 0 && art.src.endsWith('/atlas-' + id + '.webp');
    }, id);
  };
  const warp = (x, y) =>
    page.evaluate(
      ([x, y]) => {
        const { human, world } = demo;
        human.mesh.position.set(x, y, world.height(x, y));
      },
      [x, y],
    );
  const reload = async () => {
    await page.reload();
    await wait(() => window.demo);
  };
  const button = (id) => '#mapRegions [data-region="' + id + '"]';
  const heading = () => page.locator('#mapPlayer').evaluate((e) => e.style.transform);
  const watch = () => page.locator('#mapArt').evaluate((e) => e.style.transform);
  const initial = await state();
  assert.equal(initial.xp, 0);
  assert.deepEqual(initial.explored, [87]);
  await key('m');
  await region(37);
  assert(await page.locator('#worldMap').isVisible());
  assert.match(await page.locator('#mapPosition').innerText(), /42\.5，66\.8/);
  assert.equal(await page.locator('#mapRows button').count(), 8);
  assert.equal(await page.locator('.mapPin.flight[data-pin=bartlett]').count(), 1);
  assert.equal(await page.locator('.mapPin.vendor').count(), 3);
  assert.equal(await page.locator('.mapPin.offer').count(), 3);
  await shot('world-elwynn');
  const original = await heading();
  await page.keyboard.down('a');
  await page.waitForTimeout(360);
  await page.keyboard.up('a');
  await page.waitForTimeout(200);
  assert.notEqual(await heading(), original);
  const frame = await page.locator('#mapViewport').boundingBox();
  const pos = [frame.x + frame.width * 0.42, frame.y + frame.height * 0.53];
  await page.mouse.move(...pos);
  await page.mouse.wheel(0, -120);
  await wait(() => document.querySelector('#zoomReset').textContent !== '100%');
  const scaled = await watch();
  await page.mouse.down();
  await page.mouse.move(pos[0] + 50, pos[1] - 28, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(240);
  assert.notEqual(await watch(), scaled);
  await click('#zoomReset');
  await wait(() => document.querySelector('#zoomReset').textContent === '100%');
  await click('[data-pin=region84]');
  await region(84);
  assert.equal(await page.locator('.mapPin.flight[data-pin=dungar]').count(), 1);
  assert(await page.locator('#mapPlayer').isHidden());
  await shot('world-stormwind');
  await page.mouse.click(...pos, { button: 'right' });
  await region(13);
  assert(await page.locator('#mapPlayer').isVisible());
  await shot('world-eastern');
  await click('[data-pin=region37]');
  await region(37);
  await click('#mapPeople');
  assert.equal(await page.locator('.mapPin.vendor').count(), 0);
  await click('#mapPeople');
  await click('#mapJobs');
  assert.equal(await page.locator('.mapPin.offer').count(), 0);
  await click('#mapJobs');
  await click('#mapRows [data-point=weapons]');
  await wait(() => !document.getElementById('mapDetails').hidden);
  await key('Escape');
  assert(await page.locator('#mapShade').isHidden());
  assert.equal((await state()).xp, 0);
  console.log('PASS: three client maps, location, facing, zoom, pan, links, filters and NPCs');
  await click('.job[data-kind=farmer]');
  await wait(() => !document.getElementById('quest').hidden);
  await click('#questAction');
  await click('#toggleMap');
  await region(37);
  assert.equal(await page.locator('[data-pin^="farmer-"]').count(), 5);
  await click('[data-point=farmer]');
  await wait(() => !document.getElementById('mapDetails').hidden);
  await shot('world-objective');
  await page.evaluate(() => {
    demo.quests.kill({ kind: 'boar', name: '野猪' });
    demo.quests.kill({ kind: 'boar', name: '野猪' });
  });
  await wait(() => document.querySelector('[data-pin=farmer].turnin'));
  assert.equal(await page.locator('[data-pin^="farmer-"]').count(), 0);
  await key('m');
  await page.evaluate(() => {
    const legacy = structuredClone(demo.equipment.state);
    delete legacy.explored;
    legacy.xp = 90;
    localStorage.setItem('goldshire.equipment.v1', JSON.stringify(legacy));
  });
  await reload();
  assert.deepEqual((await state()).explored, [87]);
  await warp(-25, -193);
  await wait(() => demo.equipment.state.explored.includes(18));
  const found = await state();
  assert.equal(found.level, 2);
  assert.equal(found.xp, 15);
  assert.match(await page.locator('#discovery').innerText(), /水晶湖/);
  await shot('world-discovery');
  await key('Home');
  await page.waitForTimeout(320);
  await warp(-35, -190);
  await page.waitForTimeout(320);
  assert.equal((await state()).xp, 15);
  await reload();
  await warp(-25, -193);
  await page.waitForTimeout(320);
  assert.equal((await state()).xp, 15);
  console.log('PASS: live quest targets, discovery level-up, no duplicate XP after return or reload');
  await page.evaluate(() => {
    const s = structuredClone(demo.equipment.state);
    s.level = 7;
    for (const key of ['merchant', 'marshal', 'stable', 'warden'])
      s.journal[key] = { count: 0, done: false };
    localStorage.setItem('goldshire.equipment.v1', JSON.stringify(s));
  });
  await reload();
  await key('m');
  await region(37);
  for (const id of ['merchant', 'marshal', 'stable', 'warden'])
    assert(await page.locator('[data-pin=' + id + '-0]').isVisible());
  await click('[data-point=stable]');
  await wait(() => !document.getElementById('mapDetails').hidden);
  await shot('world-trial');
  await key('m');
  await page.setViewportSize({ width: 875, height: 612 });
  await key('m');
  await region(37);
  await shot('world-compact');
  const bounds = await page.locator('#worldMap').boundingBox();
  assert(
    bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= 875 && bounds.y + bounds.height <= 612,
  );
  await key('m');
  assert.deepEqual(errors, []);
  console.log('PASS: messenger, boss, wolves, riding trial and small window');
} finally {
  await browser?.close();
  server.close();
}
