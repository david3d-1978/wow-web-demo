import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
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
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [],
    packs = [];
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(e);
  });
  page.on('response', (r) => {
    if (!r.ok()) errors.push(r.url());
    if (/ride-\d+-\d+\.bin$/.test(r.url())) packs.push(r.url());
  });
  const wait = (fn) => page.waitForFunction(fn, null, { timeout: 40000 });
  const key = (k) => page.keyboard.press(k);
  const shot = (tag) => page.screenshot({ path: '.cache/journal-' + tag + '.jpg', quality: 90 });
  const find = async (name, id) => {
    await page.fill('#mountSearch', name);
    await page.waitForFunction(
      (id) =>
        document.querySelector('#mountList [aria-pressed=true]')?.dataset.mount === id &&
        !document.querySelector('#collectMount').disabled,
      id,
      { timeout: 30000 },
    );
  };
  const drag = (id, key) =>
    page.locator('[data-mount="' + id + '"]').dragTo(page.locator('.skill[data-slot="' + key + '"]'));
  await page.goto('http://127.0.0.1:' + server.address().port + '/?test');
  await wait(() => window.demo);
  await key('j');
  await wait(() => Number(document.querySelector('#mountCount').textContent.split('/')[1]) > 500);
  assert.equal(packs.length, 0);
  assert.equal(await page.locator('#mountList button').count(), 5);
  await wait(() => !demo.world.stream.loading && demo.world.stream.active.size === 4);
  const textures = () => page.evaluate(() => demo.world.stream.textureBytes);
  const initial = await textures();
  await shot('first');
  const ground = 'ride-8-2410',
    bird = 'ride-417-38046';
  await page.selectOption('#mountType', 'ground');
  await find('白马', ground);
  assert(await page.isDisabled('[data-ride=fly]'));
  await page.click('#collectMount');
  await drag(ground, 6);
  await page.click('#summonHorse');
  await wait(() => demo.mounts.activeRig?.kind === 'ride-8-2410');
  assert(!(await page.evaluate(() => demo.human.mount.airSpeed)));
  await key('Space');
  await page.waitForTimeout(350);
  assert(!(await page.evaluate(() => demo.human.airborne)));
  await page.waitForTimeout(1100);
  await key('6');
  await wait(() => !demo.human.mount);
  await key('j');
  assert.equal(await textures(), initial, 'ground mount texture lease was not released');
  await page.selectOption('#mountType', 'flying');
  await find('堕落火鹰', bird);
  await page.click('[data-ride=takeoff]');
  await wait(() => document.querySelector('[data-ride=fly]').getAttribute('aria-pressed') === 'true');
  await shot('preview');
  await page.click('#collectMount');
  await drag(bird, 7);
  await page.click('#summonHorse');
  await wait(
    () =>
      demo.mounts.activeRig?.kind === 'ride-417-38046' &&
      demo.mounts.activeRig.gearFX.sources.some((s) => s.live.length),
  );
  await shot('ride');
  assert.equal(packs.filter((url) => url.includes(bird)).length, 1);
  assert.equal(await page.evaluate(() => demo.human.animation), 91);
  await page.keyboard.down('Space');
  await wait(() => demo.human.airborne && demo.human.mesh.position.z > 14);
  await page.keyboard.up('Space');
  await wait(() => demo.mounts.activeRig.animation === 548);
  await page.keyboard.down('w');
  await wait(() => demo.mounts.activeRig.animation === 556);
  await page.keyboard.up('w');
  await shot('flight');
  await key('7');
  await wait(() => !demo.human.airborne);
  await key('7');
  await wait(() => !demo.human.mount);
  assert.equal(await textures(), initial, 'flight mount texture lease was not released');
  await page.reload();
  await wait(() => window.demo);
  await key('7');
  await wait(() => demo.mounts.activeRig?.kind === 'ride-417-38046');
  await key('7');
  await key('j');
  await page.click('#ownedMounts');
  await wait(() => document.querySelectorAll('#mountList button').length === 3);
  await find('堕落火鹰', bird);
  await page.click('#collectMount');
  assert.equal(await page.evaluate(() => demo.equipment.state.bar[6]), null);
  assert.equal(await page.evaluate(() => demo.equipment.state.bar[5]), ground);
  await key('Escape');
  await key('j');
  await page.click('#allMounts');
  await page.fill('#mountSearch', '红色幼龙');
  await wait(() => document.querySelector('[data-mount="ride-249-25835"]'));
  await find('重装战育荒牛', 'ride-1368-96469');
  await find('季鹍之嗣', 'ride-543-47983');
  await page.click('[data-ride=hover]');
  await page.waitForTimeout(350);
  await key('Escape');
  await key('j');
  await page.fill('#mountSearch', '翱翔');
  await wait(() => document.querySelector('#horseSource').textContent.includes('无独立坐骑模型'));
  assert(await page.isDisabled('#summonHorse'));
  for (const [name, id, form] of [
    ['岩洞灵翼幼龙', 'ride-1744-112642', false],
    ['石铸哨兵', 'ride-2922-140847', false],
    ['雏龙', 'ride-1690-107459', true],
  ]) {
    await find(name, id);
    await page.click('#collectMount');
    await drag(id, 8);
    await page.click('#summonHorse');
    await page.waitForFunction((id) => demo.mounts.activeRig?.kind === id, id);
    await page.keyboard.down('Space');
    await wait(() => demo.human.airborne && demo.human.mesh.position.z > 14);
    await page.keyboard.up('Space');
    assert.equal(await page.evaluate(() => demo.human.mesh.visible), !form);
    await shot(id);
    await key('8');
    await wait(() => !demo.human.airborne);
    await key('8');
    await wait(() => !demo.human.mount && demo.human.mesh.visible);
    await key('j');
  }
  assert.deepEqual(errors, []);
  console.log(
    'PASS: lazy mount list, ground vs air, saddle, effects, preview, saved collection and shortcuts',
  );
} finally {
  await browser?.close();
  server.close();
}
