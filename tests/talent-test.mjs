import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { loadBuild, combatStats, spent, total } from '../apps/game/public/talent-data.js';
import { ranked } from '../apps/game/public/warrior.js';

const alternate = {
  level: 12,
  talents: {
    rush: 2,
    wounds: 1,
    mortal: 1,
    anger: 2,
    finisher: 1,
    bloodthirst: 1,
    vitality: 2,
    storm: 1,
    shieldSlam: 1,
  },
};
loadBuild(alternate);
assert.equal(spent(alternate.talents), 12);
assert.equal(total(50), 21);
assert.equal(combatStats(alternate.talents).health, 20);
for (const [id, attr, value] of [
  ['charge', 'rage', 40],
  ['attack', 'rage', 13],
  ['rend', 'damage', 12],
  ['execute', 'cost', 5],
  ['thunder', 'damage', 28.6],
]) {
  assert.equal(ranked(id, 1, alternate.talents)[attr], value);
}
const corrupt = { level: 1, talents: { mastery: 5, impale: 1, mortal: 1, rush: 1, anger: 1 } };
loadBuild(corrupt);
assert.deepEqual(corrupt.talents, { rush: 1 });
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
  const wait = (fn) => page.waitForFunction(fn, null, { timeout: 16000 });
  const shot = (n) => page.screenshot({ path: '.cache/' + n + '.jpg', quality: 94 });
  const key = (k) => page.keyboard.press(k);
  const click = (sel, button = 'left') => page.locator(sel).first().click({ button, timeout: 3500 });

  const state = () => page.evaluate(() => demo.equipment.state);
  const add = (id, button) => click('[data-talent=' + id + ']', button);
  const balance = () => page.innerText('#talentBalance b');
  try {
    await page.goto('http://127.0.0.1:' + server.address().port + '/?test');
    await page.waitForFunction(() => window.demo, null, { timeout: 30000 });
    await key('n');
    assert.equal(await balance(), '1');
    await add('mortal');
    assert.equal(await balance(), '1');
    await add('mastery');
    await add('rush');
    assert.equal(await balance(), '0');
    assert.equal(await page.evaluate(() => demo.human.power), 17);
    await click('#undoTalents');
    assert.equal(await balance(), '1');
    await add('mastery');
    await click('#applyTalents');
    assert.equal(await page.evaluate(() => demo.human.power), 19);
    await add('mastery', 'right');
    assert.equal(await balance(), '0');
    await page.evaluate(() => {
      demo.equipment.state.xp = 99;
      demo.quests.kill({ kind: 'boar' });
    });
    assert.equal(await balance(), '1');
    await key('Escape');
    await click('#findTrainer');
    await wait(() => !document.querySelector('#training').hidden);
    await click('#resetTalents');
    assert(await page.locator('#confirmReset').isDisabled());
    await key('Escape');
    await key('Escape');
    console.log('PASS: level-up, free point, prerequisites, preview, undo, insufficient funds');
    // Old save with enough levels to test all three trees and a full action bar.
    await page.evaluate(() => {
      const { talents, ...legacy } = structuredClone(demo.equipment.state);
      legacy.level = 9;
      legacy.money = 12000;
      for (const id of ['rend', 'shout', 'overpower', 'execute']) {
        legacy.ranks[id] = 1;
        legacy.bar[legacy.bar.indexOf(null)] = id;
      }
      localStorage.setItem('goldshire.equipment.v1', JSON.stringify(legacy));
    });
    await page.reload();
    await wait(() => window.demo);
    await key('n');
    assert.equal(await balance(), '9');
    await add('mastery');
    await add('impale');
    await add('mastery', 'right');
    assert.equal(await balance(), '7');
    await add('mortal');
    await add('cruelty');
    await add('flurry');
    await add('bloodthirst');
    await add('toughness');
    await add('bulwark');
    await add('shieldSlam');
    assert.equal(await balance(), '0');
    await click('#applyTalents');
    await page.locator('[data-talent=shieldSlam]').hover();
    await shot('talents');
    assert.deepEqual((await state()).bar.slice(9), ['mortal', 'bloodthirst', 'shieldSlam', 'sunder']);
    await key('p');
    await click('#pages [data-skill=bloodthirst]');
    assert.equal(await page.locator('#pages button').count(), 13);
    await shot('talent-book');
    await page.reload();
    await wait(() => window.demo);
    const stats = () =>
      page.evaluate(() => [
        demo.human.power,
        demo.human.armor,
        demo.human.crit,
        demo.human.period,
        demo.combat.bar.known.get('strike').damage,
        demo.combat.bar.known.get('block').cd,
      ]);
    assert.deepEqual(await stats(), [35, 68, 0.18, 1.42 * 0.85, 38.75, 6]);
    await key('c');
    assert.match(await page.innerText('#stats'), /18%/);
    await shot('talent-stats');
    await key('c');
    // The sparring target below is at spawn, not beside the trainer.
    await key('Home');
    await page.evaluate(() => {
      const { human, animals, world } = demo;
      const a = animals[0];
      a.timer = 120;
      a.dest = null;
      a.mesh.position.set(-23.6, 0, world.height(-23.6, 0));
      a.home.copy(a.mesh.position);
      a.hp = a.maxHp = 800;
      a.power = 1;
      human.rage = 100;
      human.hp = 80;
      human.cooldown = 60;
      window.emitted = new Set();
      function watch() {
        for (const src of demo.world.effects.bursts.sources)
          if (src.live.length) emitted.add(src.spell.name);
        requestAnimationFrame(watch);
      }
      watch();
    });
    await key('Tab');
    await key('0');
    await wait(() => demo.world.effects.spells.mortal.active);
    await shot('mortal');
    await key('-');
    await wait(() => demo.world.effects.spells.bloodthirst.active);
    assert(await page.evaluate(() => demo.human.hp > 90));
    await shot('bloodthirst');
    await key('=');
    await wait(() => demo.world.effects.spells.shieldSlam.active);
    assert(await page.evaluate(() => demo.animals[0].stunned > 0));
    await shot('shield-slam');
    const [fx, sounds] = await page.evaluate(() => [Array.from(emitted), demo.combat.audio.played]);
    for (const id of ['mortal', 'bloodthirst', 'shieldSlam']) {
      assert(fx.includes(id), id + ' particles');
      assert(sounds.includes(id), id + ' audio');
    }
    console.log('PASS: old save, talent passives, active skills, 13 slots, animations, healing and stun');
    await page.reload();
    await wait(() => window.demo);
    await key('p');
    await page.locator('#charge').dragTo(page.locator('#mortal'));
    await key('Escape');
    await click('#findTrainer');
    await wait(() => !document.querySelector('#training').hidden);
    await click('#resetTalents');
    await click('#cancelReset');
    assert.equal((await state()).money, 12000);
    await click('#resetTalents');
    await shot('respec');
    await click('#confirmReset');
    assert.equal((await state()).money, 2000);
    assert.deepEqual((await state()).talents, {});
    assert.deepEqual(await stats(), [33, 58, 0.13, 1.42, 31, 8]);
    assert.equal((await state()).bar[9], 'charge');
    assert.equal((await state()).bar[1], null);
    assert(
      await page.evaluate(
        () => !demo.combat.bar.known.has('mortal') && !demo.combat.use({ id: 'shieldSlam' }, null, true),
      ),
    );
    await page.reload();
    await wait(() => window.demo);
    await key('n');
    assert.equal(await balance(), '9');
    await key('p');
    assert.equal(await page.locator('#pages button').count(), 10);
    assert.equal(await page.locator('#pages .unknown').count(), 0);
    assert.deepEqual(errors, []);
    console.log('PASS: trainer reset, refund points, preserve trained ranks and bar, reload');
  } catch (e) {
    await shot('talent-error');
    console.log(
      await page.evaluate(() => [
        window.demo?.equipment.state.talents,
        window.demo?.equipment.state.bar,
        window.demo?.combat.cooldowns,
        document.getElementById('notice').innerText,
        window.demo?.combat.audio.played,
      ]),
    );
    throw e;
  }
} finally {
  await browser?.close();
  server.close();
}
