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
      console.error(m.text().slice(0, 400));
      errors.push(m.text());
    }
  });
  const wait = (fn, timeout = 14000) => page.waitForFunction(fn, null, { timeout });
  const shot = (n) => page.screenshot({ path: '.cache/' + n + '.jpg', quality: 94 });
  const key = (k) => page.keyboard.press(k);
  const row = (id) => page.locator('.job[data-kind=' + id + ']').click({ timeout: 3000 });
  const act = () => page.locator('#questAction').click({ timeout: 3800 });
  const talk = async (id) => {
    await row(id);
    await wait(() => !document.getElementById('quest').hidden, 7300);
  };
  const snapshot = () =>
    page.evaluate(() => [
      demo.equipment.state.journal,
      demo.equipment.state.money,
      demo.equipment.state.level,
      demo.equipment.state.xp,
      demo.human.hp,
      demo.human.power,
      demo.human.armor,
    ]);
  const freeze = async () => {
    await page.waitForFunction(() => window.demo, null, { timeout: 30000 });
    await page.evaluate(() => {
      for (const a of demo.animals) {
        a.dest = null;
        a.timer = 999;
      }
    });
  };
  // The hunting grounds are now outside town. Approach a live spawn
  // before using the quest row to select it and fighting normally.
  const hunt = async (kind) => {
    await page.waitForFunction((k) => demo.animals.some((a) => a.kind === k && !a.dead), kind);
    await page.evaluate((k) => {
      const { animals, human, world } = demo;
      const a = animals.find((a) => a.kind === k && !a.dead);
      a.timer = 999;
      a.dest = null;
      const p = human.mesh.position.copy(a.mesh.position);
      p.x += 2;
      p.z = world.height(p.x, p.y);
    }, kind);
  };
  try {
    await page.goto('http://127.0.0.1:' + server.address().port + '/?test');
    await freeze();
    const [x, y] = await page.evaluate(() => {
      const p = demo.quests.npcs[0].mesh.position.clone();
      p.z += 1.2;
      p.project(demo.cam);
      return [((p.x + 1) * innerWidth) / 2, ((1 - p.y) * innerHeight) / 2];
    });
    await page.mouse.click(x, y, { button: 'right' });
    await wait(() => demo.quests.npcs[0].animation === 60);
    await page.waitForTimeout(760);
    await shot('quest-dialog');
    await act();
    await wait(() => demo.quests.npcs[0].status === 'progress');
    await page.locator('.npcLabel[data-kind=farmer]').click({ button: 'right', timeout: 2500 });
    await wait(() => !document.getElementById('quest').hidden);
    assert(await page.locator('#questAction').isHidden());
    await key('Escape');
    for (let i = 0; i < 2; i++) {
      await hunt('boar');
      await row('farmer');
      await key('1');
      await page.waitForFunction((i) => demo.equipment.state.journal.farmer.count > i, i, {
        timeout: 18000,
      });
      console.log('kill', await snapshot());
      if (!i) {
        await page.reload();
        await freeze();
        assert.equal((await snapshot())[0].farmer.count, 1);
      }
    }
    await wait(() => demo.quests.npcs[0].status === 'turnin');
    await key('Home');
    await talk('farmer');
    await page.waitForTimeout(760);
    await shot('quest-turnin');
    await act();
    await wait(() => demo.equipment.state.level === 2);
    await page.waitForTimeout(320);
    await shot('levelup');
    assert.deepEqual((await snapshot()).slice(1), [20000, 2, 4, 112, 19, 37]);
    assert(await page.evaluate(() => demo.equipment.state.bag.some((s) => s?.id === 'keeper')));
    console.log('turn-in', await snapshot());
    const played = await page.evaluate(() => demo.combat.audio.played);
    for (const k of ['farmer', 'objective', 'complete', 'level']) assert(played.includes(k), k);
    await page.reload();
    await freeze();
    assert.equal(await page.locator('.job[data-kind=farmer]').count(), 0);
    assert.equal((await snapshot())[0].farmer.done, true);
    await talk('merchant');
    await act();
    await talk('merchant');
    await wait(() => demo.equipment.state.journal.merchant.count === 1);
    await act();
    await talk('merchant');
    await act();
    await wait(() => demo.equipment.state.journal.merchant.done);
    assert.equal((await snapshot())[1], 30000);
    assert.equal((await snapshot())[0].captain.count, 0);
    console.log('delivery', await snapshot());
    for (let i = 0; i < 2; i++) {
      await hunt('wolf');
      await row('captain');
      await key('1');
      await page.waitForFunction((i) => demo.equipment.state.journal.captain.count > i, i, {
        timeout: 19000,
      });
      if (!i) await page.waitForFunction(() => demo.human.hp > 95, null, { timeout: 16000 });
    }
    await key('Home');
    await talk('captain');
    await act();
    assert.deepEqual((await snapshot()).slice(1, 4), [60000, 3, 46]);
    assert.deepEqual(errors, []);
    console.log('PASS: NPC gestures, quests, kills, save, delivery, level-up, gold and equipment');
  } catch (e) {
    await shot('quest-error');
    console.log(
      'failed',
      await snapshot(),
      await page.evaluate(() => [
        demo.human.mesh.position,
        demo.quests.npcs.map((a) => a.status),
        document.querySelector('#notice').textContent,
        document.querySelector('#quest').hidden,
        demo.combat.enemy?.kind,
      ]),
    );
    throw e;
  }
} finally {
  await browser?.close();
  server.close();
}
