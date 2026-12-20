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
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.clock.setFixedTime(new Date(2026, 11, 20, 12));
  const errors = [];
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.log(e.message);
  });
  let packs = 0;
  page.on('response', (r) => {
    if (!r.ok()) errors.push([r.status(), r.url()]);
    if (r.url().endsWith('/firehawk_mount.bin')) packs++;
  });
  const wait = (fn) => page.waitForFunction(fn, null, { timeout: 45000 });
  const key = (k) => page.keyboard.press(k);
  const row = '[data-mount="firehawk_mount"]';
  const shot = (name) => page.screenshot({ path: '.cache/firehawk-' + name + '.jpg', quality: 89 });
  await page.goto('http://127.0.0.1:' + server.address().port + '/?test');
  await wait(() => window.demo);
  await key('j');
  assert.equal(await page.locator(row).count(), 0);
  await page.evaluate(() => {
    const state = structuredClone(demo.equipment.state);
    state.collectedMounts = ['firehawk_mount'];
    localStorage.setItem('goldshire.equipment.v1', JSON.stringify(state));
  });
  await page.reload();
  await wait(() => window.demo);
  await key('j');
  assert.equal(packs, 0);
  await page.click(row);
  await wait(() => !document.querySelector('#summonHorse').disabled);
  await page.waitForTimeout(1100);
  await shot('preview');
  await page.locator(row).dragTo(page.locator('.skill[data-slot="6"]'));
  await page.click('#summonHorse');
  await wait(
    () =>
      demo.mounts.activeRig?.kind === 'firehawk_mount' &&
      demo.mounts.activeRig.gearFX.sources.some((s) => s.live.length),
  );
  assert.equal(packs, 1);
  await shot('ground');
  assert.equal(
    await page.evaluate(() => demo.mounts.activeRig.seat === demo.mounts.activeRig.bones[149]),
    true,
  );
  await page.keyboard.down('Space');
  await wait(() => demo.human.mesh.position.z > 14);
  await page.keyboard.up('Space');
  await wait(() => demo.mounts.activeRig.animation === 548);
  await shot('hover');
  await page.keyboard.down('w');
  await wait(() => demo.mounts.activeRig.animation === 556);
  await page.keyboard.down('a');
  await wait(() => [552, 554].includes(demo.mounts.activeRig.animation));
  await page.keyboard.up('a');
  await page.keyboard.up('w');
  await key('6');
  await wait(() => !demo.human.airborne);
  await key('6');
  await wait(() => !demo.human.mount);
  await page.reload();
  await wait(() => window.demo);
  await key('6');
  await wait(() => demo.mounts.activeRig?.kind === 'firehawk_mount');
  assert.equal(packs, 2);
  assert.deepEqual(errors, []);
  console.log(
    'PASS: character-specific Fire Hawk, lazy preview, saddle, flame emitters, hover, turn, landing and saved shortcut',
  );
} finally {
  await browser?.close();
  server.close();
}
