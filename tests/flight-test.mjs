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
  const page = await browser.newPage({ viewport: { width: 1094, height: 714 } });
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
  const wait = (fn) => page.waitForFunction(fn, null, { timeout: 26000 });
  const shot = (n) => page.screenshot({ path: '.cache/' + n + '.jpg', quality: 94 });
  const key = (k) => page.keyboard.press(k);
  const click = (sel, button = 'left') => page.locator(sel).first().click({ button, timeout: 6500 });

  await page.goto('http://127.0.0.1:' + server.address().port + '/?test');
  await page.waitForFunction(() => window.demo, null, { timeout: 30000 });

  const flying = async (fn) => page.waitForFunction(fn, null, { timeout: 90000 });
  const money = () => page.evaluate(() => demo.equipment.state.money);
  const map = () => wait(() => !document.querySelector('#flightMap').hidden);
  const position = () => page.evaluate(() => demo.human.mesh.position.toArray());
  const reopen = async (id) => {
    await click('.npcLabel[data-kind=' + id + ']', 'right');
    await map();
  };
  try {
    await click('#findFlight');
    await map();
    assert.equal(await money(), 0);
    assert(await page.isDisabled('#depart'));
    assert(await page.isDisabled('#airTarget'));
    await key('Escape');
    await page.evaluate(() => {
      demo.equipment.state.money = 30000;
      demo.equipment.persist();
    });
    await reopen('bartlett');
    await wait(() => document.querySelector('#flightArt').naturalWidth > 0);
    await page.waitForTimeout(480);
    await shot('flight-map');
    assert.deepEqual(
      await page.evaluate(() =>
        [2, 582].map((id) => {
          const { path, points } = demo.world.airways[id];
          return [path, points.length];
        }),
      ),
      [
        [2221, 16],
        [2220, 14],
      ],
    );
    const initial = await position();
    await click('#depart');
    await wait(() => demo.human.flying && demo.flights.trip.elapsed > 1);
    assert.equal(await money(), 20000);
    await page.reload();
    await flying(() => window.demo);
    assert.equal(await money(), 30000);
    assert(!(await page.evaluate(() => demo.human.flying)));
    const restored = await position();
    assert(Math.hypot(...restored.map((v, i) => v - initial[i])) < 0.15);
    console.log('PASS: insufficient funds and interrupted trip refund');
    // Hold a real ADT request so a warm local cache cannot hide a missing
    // safety margin. The bird should keep flapping while progress pauses.
    let unblock;
    const gate = new Promise((resolve) => {
      unblock = resolve;
    });
    await page.route(
      '**/data/tile-*-31-48.json',
      async (request) => {
        await gate;
        await request.continue();
      },
      { times: 1 },
    );
    await reopen('bartlett');
    await click('#airTarget');
    await wait(() => demo.human.flying && demo.human.animation === 91);
    await key('Home');
    await key('Space');
    await key('1');
    await key('j');
    assert(
      await page.evaluate(
        () =>
          demo.human.flying &&
          demo.human.mount.id === 'gryphon' &&
          !demo.combat.enemy &&
          document.querySelector('#mountJournal').hidden,
      ),
    );
    await flying(() => demo.flights.trip?.elapsed > 5);
    assert(
      await page.evaluate(
        () =>
          demo.flights.bird.animation === 234 &&
          demo.human.mesh.position.z > 10 &&
          !demo.human.shadow.visible,
      ),
    );
    await shot('flight-forest');
    try {
      await flying(() => demo.flights.trip?.wait > 0.2);
      const held = await position();
      await page.waitForTimeout(350);
      assert.deepEqual(await position(), held);
      assert.equal(await page.evaluate(() => demo.flights.bird.animation), 229);
      assert.equal(await money(), 20000);
      console.log('PASS: delayed ADT hover', held);
    } finally {
      unblock();
    }
    await flying(() => demo.flights.trip?.elapsed > 19);
    await shot('flight-stormwind');
    console.log(
      'Cruise',
      await page.evaluate(() => [
        demo.human.mesh.position.toArray(),
        demo.world.stream.stats,
        [...new Set(demo.combat.audio.played)],
      ]),
    );
    await flying(() => !demo.human.flying);
    await page.waitForTimeout(1150);
    await shot('flight-arrival');
    await wait(() => demo.music.zone === 'stormwind' && demo.music.audio?.currentTime > 0);
    const city = await position();
    assert(Math.abs(city[2] - 54.6) < 0.3);
    assert.equal(await money(), 20000);
    assert(
      await page.evaluate(
        () => demo.combat.audio.played.includes('flap1') && !demo.human.mount && demo.human.shadow.visible,
      ),
    );
    await reopen('dungar');
    await shot('flight-reverse-map');
    await click('#depart');
    await wait(() => demo.flights.trip?.id === 2);
    await flying(() => demo.flights.trip?.elapsed > 9);
    await shot('flight-valley');
    await flying(() => !demo.human.flying);
    await page.waitForTimeout(1150);
    await shot('flight-home');
    await wait(() => demo.music.zone.startsWith('forest') && demo.music.audio?.currentTime > 0);
    assert.equal(await money(), 10000);
    assert(
      await page.evaluate(
        () =>
          !demo.equipment.state.airTicket &&
          demo.human.mesh.position.distanceTo(demo.world.airways[582].pad) < 5 &&
          demo.world.stream.stats.peak <= 4 &&
          demo.world.stream.stats.unloaded > 0 &&
          !demo.quests.city.loaded,
      ),
    );
    assert.deepEqual(errors, []);
    console.log(
      'PASS: two paid routes, right click, rider, animation, audio, WMO landing and streaming',
      await position(),
    );
  } catch (e) {
    await shot('flight-failure');
    console.log(
      await page.evaluate(
        () =>
          window.demo && [
            demo.human.mesh.position.toArray(),
            demo.flights.trip?.elapsed,
            demo.world.stream.stats,
            demo.equipment.state.money,
            Array.from(document.querySelectorAll('.npcLabel:not([hidden])')).map((n) => n.dataset.kind),
          ],
      ),
    );
    throw e;
  }
} finally {
  await browser?.close();
  server.close();
}
