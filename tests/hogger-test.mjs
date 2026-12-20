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

  try {
    await page.goto('http://127.0.0.1:' + server.address().port + '/?test');
    await page.waitForFunction(() => window.demo, null, { timeout: 30000 });
    const state = () => page.evaluate(() => demo.equipment.state);
    const check = () =>
      page.evaluate(() => [
        demo.human.hp,
        demo.human.mesh.position,
        demo.animals.find((a) => a.boss)?.hp,
        demo.equipment.state.journal,
        document.getElementById('notice').textContent,
      ]);
    // Migrate an old level-5 save with no wrist slot. Leave the starting gear on.
    await page.evaluate(() => {
      const legacy = structuredClone(demo.equipment.state);
      delete legacy.gear.wrist;
      legacy.level = 5;
      legacy.xp = 299;
      legacy.money = 1000;
      localStorage.setItem('goldshire.equipment.v1', JSON.stringify(legacy));
    });
    await page.reload();
    await wait(() => window.demo);
    assert.equal((await state()).gear.wrist, null);
    assert.equal((await state()).money, 1000);
    const job = '.job[data-kind=marshal]';
    assert.equal(await page.locator(job).count(), 0);
    await page.evaluate(() => demo.quests.kill({ kind: 'wolf', name: '森林狼' }));
    assert.equal((await state()).level, 6);
    assert.equal((await state()).bar[12], 'sunder');
    await talk('marshal');
    assert.equal(await page.locator('.mightReward img').count(), 8);
    await shot('hogger-quest');
    await act();
    await page.reload();
    await wait(() => window.demo);
    assert.equal(await page.evaluate(() => demo.animals.filter((a) => a.boss).length), 0);
    // Travel to Westbrook's riverbank with the real stream and spawn budget.
    await page.evaluate(() => {
      const site = demo.elwynn.targets('hogger')[0].position;
      demo.human.mesh.position.set(site.x + 14, site.y, 0);
    });
    await wait(() => demo.animals.some((a) => a.kind === 'hogger' && a.level === 11), 60000);
    await page.evaluate(() => {
      const boss = demo.animals.find((a) => a.kind === 'hogger');
      const p = demo.human.mesh.position.copy(boss.home);
      p.x += 4;
      p.z = demo.world.height(p.x, p.y);
    });
    await row('marshal');
    await key('f');
    await wait(() => demo.animals.find((a) => a.boss)?.hostile, 18000);
    await shot('hogger-duel');
    await wait(() => demo.human.rage >= 15);
    await key('3');
    await wait(() => demo.animals.find((a) => a.boss).swing?.heavy, 12000);
    await shot('hogger-smash');
    await key('5');
    await wait(
      () => demo.combat.audio.played.includes('block') && !demo.animals.find((a) => a.boss).swing?.heavy,
    );
    console.log('blocked', await check());
    await page.waitForFunction(
      () => {
        const { combat, human, animals } = demo;
        const boss = animals.find((a) => a.boss);
        if (boss.dead || human.dead) return true;
        if (boss.swing?.heavy && !combat.cooldowns.block && !combat.guarding)
          document.getElementById('block').click();
        else if (!combat.guarding && !combat.cooldowns.strike && human.rage >= 15 && !boss.swing?.heavy)
          document.getElementById('strike').click();
        return false;
      },
      null,
      { timeout: 40000 },
    );
    console.log('outcome', await check());
    assert.equal((await state()).journal.marshal.count, 1);
    await key('Home');
    await wait(() => demo.world.stream.ready(demo.human.mesh.position, 60), 60000);
    await talk('marshal');
    const before = await state();
    await page.evaluate(() => {
      for (let i = 3; i < 9; i++) demo.equipment.state.bag[i] = { id: 'bread', n: 1 };
    });
    await act();
    assert.equal((await state()).journal.marshal.done, false);
    assert.equal((await state()).money, before.money);
    assert.equal((await state()).bag.filter((s) => s?.id.startsWith('might')).length, 0);
    await page.evaluate(() => {
      demo.equipment.state.bag[8] = null;
    });
    await act();
    const reward = await state();
    assert(reward.journal.marshal.done);
    assert.equal(reward.money, before.money + 30000);
    assert.equal(reward.bag.filter((s) => s?.id.startsWith('might')).length, 8);
    assert.deepEqual(
      await page.evaluate(() =>
        demo.world.equipment.might.map((k) => demo.world.equipment.items[k].itemId).sort(),
      ),
      [16861, 16862, 16863, 16864, 16865, 16866, 16867, 16868],
    );
    await key('c');
    await key('b');
    await shot('might-rewards');
    await page.locator('#equipMight').click();
    await page.mouse.move(680, 340);
    await page.waitForTimeout(500);
    await shot('might-set');
    await key('b');
    const closeup = await page.evaluate(() => {
      const { human, renderer, scene, cam } = demo;
      const p = human.mesh.position,
        angle = human.mesh.rotation.z - 0.46;
      cam.position.set(p.x + Math.cos(angle) * 3.3, p.y + Math.sin(angle) * 3.3, p.z + 1.32);
      cam.lookAt(p.x, p.y, p.z + 1.06);
      renderer.render(scene, cam);
      return renderer.domElement.toDataURL('image/jpeg', 0.96).split(',')[1];
    });
    const { writeFileSync } = await import('node:fs');
    writeFileSync('.cache/might-armor.jpg', Buffer.from(closeup, 'base64'));
    const dressed = await state();
    assert.equal(Object.values(dressed.gear).filter((id) => id?.startsWith('might')).length, 8);
    assert.equal(dressed.gear.main, before.gear.main);
    assert.equal(dressed.gear.off, before.gear.off);
    assert(
      dressed.bag.some((s) => s?.id === 'mantle' && s.durability === (before.condition.shoulder ?? 100)),
    );
    await page.reload();
    await wait(() => window.demo);
    assert.deepEqual((await state()).gear, dressed.gear);
    assert.equal(await page.locator(job).count(), 0);
    assert(!(await page.evaluate(() => demo.animals.some((a) => a.boss))));
    await key('c');
    await page.locator('#sheet [data-slot=wrist]').click({ button: 'right' });
    assert.equal((await state()).gear.wrist, null);
    assert.deepEqual(errors, []);
    console.log('PASS: level 6, Hogger duel, atomic T1 claim, equipment, old save migration, reload');
  } catch (e) {
    await shot('hogger-error');
    console.log(
      await page.evaluate(() => [
        window.demo?.equipment.state.journal,
        window.demo?.human.mesh.position,
        window.demo?.human.hp,
        window.demo?.animals.find((a) => a.boss)?.hp,
        document.getElementById('notice').textContent,
      ]),
    );
    throw e;
  }
} finally {
  await browser?.close();
  server.close();
}
