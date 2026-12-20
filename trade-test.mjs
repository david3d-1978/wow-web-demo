import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
process.env.PORT = '0';
const { server } = await import('./server.mjs');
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
  const click = (sel, button = 'left') => page.locator(sel).first().click({ button, timeout: 3500 });
  const purchase = (id) => click('.goods[data-id=' + id + ']', 'right');
  const use = (id) => click('#bagSlots [data-item=' + id + ']', 'right');
  const money = () => page.evaluate(() => demo.equipment.state.money);
  const open = async (kind) => {
    await click('[data-shop=' + kind + ']');
    await wait(() => demo.equipment.trade.opened);
    await page.waitForTimeout(420);
  };
  try {
    await page.goto('http://127.0.0.1:' + server.address().port + '/?test');
    await page.waitForFunction(() => window.demo, null, { timeout: 30000 });
    await click('.npcLabel[data-kind=inn]', 'right');
    await wait(() => demo.equipment.trade.opened);
    await shot('inn-store');
    await purchase('bread');
    assert.equal(await money(), 0);
    assert.match(await page.locator('#storeNote').innerText(), /钱币不足/);
    await use('pauldrons');
    const proceeds = await money();
    assert(proceeds > 0);
    await click('[data-tab=buyback]');
    await purchase('pauldrons');
    assert.equal(await money(), 0);
    await use('pauldrons');
    await click('[data-tab=buy]');
    await purchase('bread');
    await purchase('tonic');
    await purchase('fury');
    assert.equal(await money(), proceeds - 450 - 1800 - 2400);
    console.log('sold, bought back and bought supplies');
    await key('Escape');
    await key('b');
    await use('tonic');
    assert(await page.evaluate(() => demo.equipment.state.bag.some((s) => s?.id === 'tonic')));
    await page.evaluate(() => {
      demo.human.hp = 12;
    });
    await use('tonic');
    assert(await page.evaluate(() => demo.human.hp >= 52));
    await use('fury');
    assert(await page.evaluate(() => demo.equipment.state.bag.some((s) => s?.id === 'fury')));
    await use('bread');
    await wait(() => demo.human.animation === 61);
    await page.waitForTimeout(600);
    await shot('food');
    await key('b');
    await key('Home');
    // Fixture funds and equipment wear for shop boundary tests only.
    await page.evaluate(() => {
      const e = demo.equipment;
      e.state.money = 150000;
      for (let i = 0; i < 50; i++) demo.human.wear('attack');
      demo.human.wear('death');
    });
    assert(await page.evaluate(() => !demo.human.gear.main && demo.equipment.state.condition.main === 0));
    await open('weapons');
    await shot('weapons');
    await purchase('ember');
    assert((await money()) < 150000);
    await click('[data-tab=repair]');
    await shot('repair');
    await purchase('blade');
    assert(
      await page.evaluate(
        () => demo.human.gear.main === 'blade' && demo.equipment.state.condition.main === 100,
      ),
    );
    await click('#repairAll');
    assert(
      await page.evaluate(() => Object.values(demo.equipment.state.condition).every((n) => n === 100)),
    );
    console.log('single and bulk repairs passed');
    await key('Escape');
    await key('Home');
    await open('armorer');
    await shot('armorer');
    await purchase('ruby');
    await page.evaluate(() => demo.human.wear('hit'));
    await key('Escape');
    await key('b');
    await use('ruby');
    assert(
      await page.evaluate(
        () =>
          demo.human.gear.shoulder === 'ruby' &&
          demo.equipment.state.bag.find((s) => s?.id === 'mantle').durability === 99,
      ),
    );
    const balance = await money();
    const sounds = await page.evaluate(() => demo.combat.audio.played);
    console.log('sounds', sounds);
    assert(sounds.includes('repair') && sounds.includes('armorer'));
    await page.reload();
    await wait(() => window.demo);
    assert.equal(await money(), balance);
    assert(
      await page.evaluate(
        () =>
          demo.human.gear.shoulder === 'ruby' &&
          demo.equipment.state.bag.find((s) => s?.id === 'mantle').durability === 99,
      ),
    );
    await page.evaluate(() => {
      const e = demo.equipment;
      for (let i = 0; i < 16; i++) if (!e.state.bag[i]) e.state.bag[i] = { id: 'bread', n: 1 };
    });
    await open('armorer');
    await purchase('girdle');
    assert.match(await page.locator('#storeNote').innerText(), /背包已满/);
    assert.equal(await money(), balance);
    assert.deepEqual(errors, []);
    console.log(
      'PASS: NPC shopping, consumables, sale and buyback, durability, repair, full bag and persistence',
    );
  } catch (e) {
    await shot('trade-error');
    console.log(
      await page.evaluate(() => [
        window.demo?.human.mesh.position,
        document.querySelector('#notice').innerText,
        document.querySelector('#storeNote').innerText,
        window.demo?.equipment.state.money,
      ]),
    );
    throw e;
  }
} finally {
  await browser?.close();
  server.close();
}
