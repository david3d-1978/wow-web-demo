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
  const page = await browser.newPage({ viewport: { width: 1140, height: 772 } });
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
  const click = (sel, button = 'left') => page.locator(sel).first().click({ button, timeout: 8000 });

  const travel = (fn) => page.waitForFunction(fn, null, { timeout: 70000 });
  await page.goto('http://127.0.0.1:' + server.address().port + '/?test');
  await travel(() => window.demo && demo.world.stream.active.size === 4);
  await key('Shift');
  const warp = async (x, y, z) => {
    const point = [x, y, z];
    await page.evaluate((p) => demo.human.mesh.position.fromArray(p), point);
    await travel(() => demo.world.stream.ready(demo.human.mesh.position, 60));
    await page.evaluate((p) => demo.human.mesh.position.fromArray(p), point);
    await page.waitForTimeout(480);
  };
  const stage = async (id, turn = false) => {
    const row = '.job[data-kind="' + id + '"]';
    const xy = await page.evaluate(
      (id) => demo.quests.npcs.find((n) => n.job.kind === id)?.mesh.position.toArray(),
      id,
    );
    assert(xy, id);
    await warp(xy[0], xy[1], xy[2]);
    await wait(() => !demo.combat.inCombat);
    await page.evaluate((id) => {
      const n = demo.quests.npcs.find((n) => n.job.kind === id);
      const q = n.mesh.position;
      demo.human.mesh.position.copy(q).add(q.clone().set(0.5, 0, 0));
    }, id);
    await page.waitForTimeout(350);
    console.log('quest', id, turn, await page.locator(row).innerText());
    await click(row);
    await wait(() => !document.querySelector('#quest').hidden);
    assert.equal(await page.locator('#questAction').innerText(), turn ? '完成任务' : '接受任务');
    if (id === 'goldtooth') await shot('kobold-quest-' + turn);
    await click('#questAction');
    await wait(() => document.querySelector('#quest').hidden);
    assert.equal(await page.evaluate((id) => demo.equipment.state.journal[id].done, id), turn);
  };
  const boost = () =>
    page.evaluate(() => {
      const { human } = demo;
      human.maxHp = human.hp = 2000;
      human.power = 660;
    });
  try {
    assert.equal(await page.locator('.job[data-kind=candles]').count(), 0);
    await page.evaluate(() => {
      demo.equipment.state.level = 5;
      demo.quests.gain(0);
    });
    await stage('candles');
    await stage('goldDust');
    await stage('lostNecklace');
    await stage('lostNecklace', true);
    await stage('pieForBilly');
    const collect = async (kind, count, full = false) =>
      page.evaluate(
        ([kind, count, full]) => {
          const { equipment, human, quests } = demo;
          const bag = equipment.state.bag;
          if (full) equipment.state.bag = Array.from({ length: 16 }, () => ({ id: 'blade', n: 1 }));
          for (let i = 0; i < count; i++) {
            const a = { kind, name: kind, mesh: human.mesh };
            equipment.drop(a, quests.loot(a));
            const parcel = a.loot;
            equipment.collect(parcel);
            if (full) equipment.collect(parcel);
          }
          equipment.state.bag = bag;
          equipment.persist();
          return structuredClone(equipment.state.journal);
        },
        [kind, count, full],
      );
    assert.equal((await collect('boar', 4, true)).pieForBilly.count, 4);
    await stage('pieForBilly', true);
    await stage('backToBilly');
    await stage('backToBilly', true);
    await stage('goldtooth');
    await page.reload();
    await travel(() => window.demo && demo.world.stream.active.size === 4);
    await key('Shift');
    await boost();
    await click('.job[data-kind=goldtooth]');
    await wait(
      () =>
        !document.getElementById('landmarkGuide').hidden &&
        document.getElementById('landmarkGuide').textContent.includes('法戈第'),
    );
    await warp(-348, 119, -32.4);
    await travel(() => demo.kobolds.live.size >= 9);
    const patrol = () =>
      page.evaluate(() => [...demo.kobolds.live].find((s) => s.patrol).actor.mesh.position.toArray());
    const first = await patrol();
    await page.waitForTimeout(2100);
    assert.notDeepEqual(await patrol(), first);
    // Move to the ADT above the same tunnel while its WMO population is still loaded.
    const surface = await page.evaluate(() => demo.world.height(-348, 119));
    await warp(-348, 119, surface);
    await wait(() => !demo.world.inCave);
    assert(
      await page.evaluate(() => {
        const { combat, kobolds, human } = demo;
        return (
          kobolds.live.size > 0 &&
          [...kobolds.live].every(
            ({ actor }) => !actor.mesh.visible && !actor.hostile && !combat.lineClear(human, actor),
          )
        );
      }),
    );
    await warp(-344, 118, -32);
    await wait(() => [...demo.kobolds.live].some((s) => s.elite && s.actor.hostile));
    await shot('kobold-elite');
    await page.evaluate(() => {
      const { combat, kobolds, human } = demo;
      window.gold = [...kobolds.live].find((s) => s.elite).actor;
      human.power = 660;
      combat.attack(gold);
    });
    await wait(() => gold.dead && gold.loot);
    assert.equal(await page.evaluate(() => demo.equipment.state.journal.goldtooth.count), 0);
    await click('.pickup[aria-label="金牙 战利品"]', 'right');
    await wait(() => demo.equipment.state.journal.goldtooth.count === 1);
    await shot('kobold-necklace');
    assert(await page.evaluate(() => demo.combat.audio.played.includes('koboldDeath')));
    console.log('Goldtooth defeated, loot', await page.evaluate(() => demo.equipment.state.journal));
    const progress = await collect('kobold', 9, true);
    assert.equal(progress.candles.count, 8);
    assert.equal(progress.goldDust.count, 10);
    await warp(-430, 278, -18.5);
    await wait(() => !demo.kobolds.loaded && !demo.kobolds.live.size && !demo.combat.inCombat);
    assert(
      await page.evaluate(
        () => !demo.animals.some((a) => a.mineSite) && !demo.combat.audio.buffers.koboldPick,
      ),
    );
    await stage('goldtooth', true);
    assert(await page.evaluate(() => demo.equipment.state.bag.some((i) => i?.id === 'lionGloves')));
    await stage('candles', true);
    await stage('goldDust', true);
    await warp(265, -660, 5);
    await warp(317, -654, 3);
    await travel(() => demo.kobolds.live.size > 6);
    console.log('Jasperlode', await page.evaluate(() => [...demo.kobolds.live].map((s) => s.actor.name)));
    await shot('kobold-jasper');
    await warp(364, -645, 3);
    await wait(() => [...demo.kobolds.live].some((s) => s.elite && s.actor.hostile));
    await warp(-25, 1, 1);
    await wait(() => !demo.kobolds.loaded && !demo.combat.inCombat);
    assert.deepEqual(errors, []);
    console.log('PASS');
  } catch (e) {
    console.error(
      await page.evaluate(() => [
        demo.human.mesh.position.toArray(),
        demo.world.inCave,
        demo.kobolds.loaded,
        demo.kobolds.live.size,
        demo.animals.filter((a) => a.hostile).map((a) => a.name),
        demo.equipment.state.journal,
        document.querySelector('#notice').textContent,
      ]),
    );
    await shot('kobold-failure');
    throw e;
  }
} finally {
  await browser?.close();
  server.close();
}
