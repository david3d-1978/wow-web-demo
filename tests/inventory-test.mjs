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
    console.error(e);
    errors.push(e.message);
  });
  page.on('console', (m) => {
    if (m.type() === 'error') {
      console.error(m.text().slice(0, 300));
      errors.push(m.text());
    }
  });
  const wait = (fn) => page.waitForFunction(fn, null, { timeout: 14000 });
  const shot = (n) => page.screenshot({ path: '.cache/' + n + '.jpg', quality: 95 });
  const key = (k) => page.keyboard.press(k);
  const right = (sel) => page.locator(sel).click({ button: 'right', timeout: 3500 });
  await page.goto('http://127.0.0.1:' + server.address().port + '/?test');
  await page.waitForFunction(() => window.demo, null, { timeout: 30000 });
  await page.evaluate(() => {
    const a = demo.animals[0];
    a.dest = null;
    a.timer = 60;
  });
  await key('c');
  await key('b');
  await page.waitForTimeout(500);
  await shot('inventory-start');
  const status = () =>
    page.evaluate(() => [
      demo.human.maxHp,
      demo.human.power,
      demo.human.armor,
      demo.equipment.state.money,
      demo.equipment.state.gear,
    ]);
  const initial = await status();
  console.log('Initial', initial);
  assert.deepEqual(initial.slice(0, 4), [100, 17, 34, 0]);
  assert.equal(await page.locator('#bagSlots button').count(), 16);
  assert.equal(await page.locator('#sheet .itemButton').count(), 11);
  await right('#bagSlots [data-item=helm]');
  await wait(() => demo.human.maxHp === 106 && demo.human.mesh.getObjectByName('slot11')?.visible);
  await page.locator('#bagSlots [data-item=crimson]').dragTo(page.locator('#sheet [data-slot=back]'));
  await wait(() => demo.human.gear.back === 'crimson');
  await right('#sheet [data-slot=main]');
  await right('#sheet [data-slot=off]');
  await key('3');
  await wait(() => document.getElementById('notice').textContent.includes('主手'));
  await key('5');
  await wait(() => document.getElementById('notice').textContent.includes('盾牌'));
  assert(
    await page.evaluate(
      () => !demo.human.mesh.getObjectByName('slot1') && !demo.human.mesh.getObjectByName('slot0'),
    ),
  );
  await right('#bagSlots [data-item=blade]');
  await right('#bagSlots [data-item=shield]');
  await page.mouse.move(680, 340);
  await shot('inventory-helm');
  await key('Escape');
  // Fight the actual deer via its name plate, then loot in the 3D view.
  await page.locator('#labels span').first().click({ button: 'right', force: true, timeout: 3000 });
  await wait(() => demo.animals[0].dead > 0);
  await page.waitForTimeout(1250);
  await shot('loot');
  const [x, y] = await page.evaluate(() => {
    const a = demo.animals[0],
      p = a.mesh.position.clone();
    p.z += 0.2;
    p.project(demo.cam);
    return [((1 + p.x) * innerWidth) / 2, ((1 - p.y) * innerHeight) / 2];
  });
  await page.mouse.click(x, y, { button: 'right' });
  await wait(() => demo.equipment.state.money > 0);
  const money = (await status())[3];
  assert(money >= 10000);
  await key('b');
  await key('c');
  await page.locator('#bagSlots [data-item=saber]').hover({ timeout: 3000 });
  await shot('inventory-loot');
  await page.mouse.click(x, y, { button: 'right' });
  assert.equal((await status())[3], money);
  assert.equal(await page.evaluate(() => demo.equipment.state.bag.find((s) => s?.id === 'saber').n), 1);
  await right('#bagSlots [data-item=saber]');
  await wait(() => demo.human.gear.main === 'saber');
  await page.mouse.move(800, 150);
  const changed = await status();
  console.log('Changed', changed);
  assert.equal(changed[1], 24);
  await shot('equipped');
  const sounds = await page.evaluate(() => demo.combat.audio.played);
  console.log(sounds);
  for (const s of ['sheetOpen', 'bagOpen', 'coins', 'loot', 'equip', 'unequip', 'bagClose', 'sheetClose'])
    assert(sounds.includes(s), s);
  await page.reload();
  await wait(() => window.demo);
  assert.deepEqual(await status(), changed);
  await key('c');
  await key('b');
  await page.mouse.move(600, 600);
  await shot('inventory');
  await right('#sheet [data-slot=hands]');
  await right('#sheet [data-slot=feet]');
  await right('#sheet [data-slot=legs]');
  await right('#sheet [data-slot=waist]');
  await right('#sheet [data-slot=chest]');
  await right('#sheet [data-slot=back]');
  await right('#sheet [data-slot=head]');
  await right('#sheet [data-slot=shoulder]');
  await right('#sheet [data-slot=off]');
  await right('#sheet [data-slot=main]');
  assert.deepEqual((await status()).slice(0, 3), [80, 7, 0]);
  assert(await page.evaluate(() => demo.human.mesh.material.filter((m) => m.visible).length === 7));
  await page.mouse.move(660, 560);
  await shot('unequipped');
  assert.deepEqual(errors, []);
  console.log(
    'PASS: character preview, loot, duplicate guard, bag, swapping, combat stats, audio and save',
  );
} finally {
  await browser?.close();
  server.close();
}
