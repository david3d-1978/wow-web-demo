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
  const wait = (fn) => page.waitForFunction(fn, null, { timeout: 16000 });
  const shot = (n) => page.screenshot({ path: '.cache/' + n + '.jpg', quality: 94 });
  const key = (k) => page.keyboard.press(k);
  const click = (sel, button = 'left') => page.locator(sel).first().click({ button, timeout: 3500 });

  const choose = (id) => click('#lessons [data-skill=' + id + ']');
  const train = async (id) => {
    await choose(id);
    await click('#train');
  };
  const getState = () => page.evaluate(() => demo.equipment.state);
  try {
    await page.goto('http://127.0.0.1:' + server.address().port + '/?test');
    await page.waitForFunction(() => window.demo, null, { timeout: 30000 });
    await shot('trainer-spawn');
    assert.equal(await page.evaluate(() => demo.combat.use({ id: 'execute' }, null, true)), false);
    await click('#findTrainer');
    await wait(() => !document.querySelector('#training').hidden);
    assert(await page.locator('#train').isDisabled());
    assert.match(await page.innerText('#lessonInfo'), /钱币不足/);
    await key('Escape');
    // Load a pre-training save in this isolated browser.
    await page.evaluate(() => {
      const { ranks, bar, ...legacy } = demo.equipment.state;
      legacy.money = 24000;
      localStorage.setItem('goldshire.equipment.v1', JSON.stringify(legacy));
    });
    await page.reload();
    await wait(() => window.demo);
    assert.equal((await getState()).money, 24000);
    assert.deepEqual((await getState()).bar.slice(0, 5), [
      'attack',
      'charge',
      'strike',
      'thunder',
      'block',
    ]);
    await key('p');
    assert.equal(await page.locator('#pages .unknown').count(), 4);
    assert.equal(await page.locator('#pages .unknown[draggable=true]').count(), 0);
    await key('Escape');
    await click('#findTrainer');
    await wait(() => !document.querySelector('#training').hidden);
    await page.waitForTimeout(350);
    await shot('trainer');
    await train('rend');
    await wait(() => demo.world.effects.spells.learn.active);
    assert.equal((await getState()).money, 22800);
    assert(await page.locator('#train').isDisabled());
    assert.match(await page.innerText('#lessonInfo'), /需要角色达到 2 级/);
    await train('shout');
    await train('overpower');
    await train('execute');
    assert.equal((await getState()).money, 16800);
    assert(
      await page.evaluate(
        () => demo.combat.audio.played.includes('trainer') && demo.combat.audio.played.includes('learn'),
      ),
    );
    await key('Escape');
    await page.evaluate(() => {
      demo.equipment.state.level = 3;
      demo.equipment.apply();
    });
    await click('#findTrainer');
    await wait(() => !document.querySelector('#training').hidden);
    await train('strike');
    await train('strike');
    assert(await page.locator('#train').isDisabled());
    assert.equal((await getState()).money, 4300);
    await choose('charge');
    assert(await page.locator('#train').isDisabled());
    assert.match(await page.innerText('#lessonInfo'), /钱币不足/);
    assert.equal(await page.evaluate(() => demo.combat.bar.known.get('strike').damage), 46.5);
    await key('p');
    await click('#pages [data-skill=execute]');
    await page.waitForTimeout(1400);
    await shot('spellbook');
    const drag = async (source, slot) =>
      page.locator(source).dragTo(page.locator('.skill[data-slot="' + slot + '"]'), { timeout: 5000 });
    await drag('#pages [data-skill=execute]', 3);
    assert.equal((await getState()).bar[2], 'execute');
    assert.equal((await getState()).bar[8], 'strike');
    await drag('#strike', 1);
    await click('#attack', 'right');
    assert.equal((await getState()).bar[8], null);
    await drag('#pages [data-skill=attack]', 9);
    const saved = await getState();
    assert.deepEqual(saved.bar, [
      'strike',
      'charge',
      'execute',
      'thunder',
      'block',
      'rend',
      'shout',
      'overpower',
      'attack',
    ]);
    await page.mouse.move(720, 300);
    await page.reload();
    await wait(() => window.demo);
    assert.deepEqual((await getState()).bar, saved.bar);
    assert.deepEqual((await getState()).ranks, saved.ranks);
    console.log('Trainer, tuition, level gates, maximum rank, spellbook and saved bindings passed');
    // Reload now preserves the trainer's location. The sparring fixture is at home.
    await key('Home');
    // A high-health sparring target leaves time for a full bleed and counterattack.
    await page.evaluate(() => {
      const { human, animals, world } = demo;
      const a = animals[0];
      // A neutral deer inside three yards otherwise flees before Rend lands.
      a.panic = a.timer = 120;
      a.dest = null;
      a.mesh.position.set(-23.6, 0, world.height(-23.6, 0));
      a.home.copy(a.mesh.position);
      a.hp = a.maxHp = 500;
      human.rage = 100;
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
    await key('3');
    await key('8');
    assert(await page.evaluate(() => !demo.combat.cooldowns.execute && !demo.combat.cooldowns.overpower));
    await key('7');
    await wait(() => demo.human.animation === 74 && demo.world.effects.spells.shout.active);
    assert.equal(await page.evaluate(() => demo.human.power), 25);
    await shot('shout');
    await key('6');
    await wait(() => demo.animals[0].bleed?.ticks === 3);
    await shot('rend');
    await wait(() => demo.animals[0].bleed?.ticks === 2);
    await key('5');
    await wait(() => demo.animals[0].opening > 0);
    await key('8');
    await wait(() => demo.world.effects.spells.overpower.active);
    await shot('overpower');
    assert(await page.evaluate(() => !demo.animals[0].opening));
    await wait(() => !demo.animals[0].bleed);
    await page.evaluate(() => {
      demo.animals[0].hp = 40;
    });
    await key('3');
    await wait(() => demo.world.effects.spells.execute.active && demo.animals[0].dead);
    await shot('execute');
    await page.evaluate(() => {
      demo.human.shout = 0.05;
    });
    await wait(() => demo.human.power === 21);
    const sounds = await page.evaluate(() => demo.combat.audio.played);
    console.log(sounds);
    const visuals = await page.evaluate(() => Array.from(emitted));
    for (const spell of ['shout', 'rend', 'overpower', 'execute']) {
      assert(sounds.includes(spell), spell + ' audio');
      assert(visuals.includes(spell), spell + ' particles');
    }
    assert.deepEqual(errors, []);
    console.log(
      'PASS: warrior training, drag and drop, persistence, rage skills, bleed, reactive strikes, shout, effects and sound',
    );
  } catch (e) {
    await shot('training-error');
    console.log(
      await page.evaluate(() => [
        window.demo?.equipment.state.bar,
        window.demo?.human.mesh.position,
        window.demo?.combat.cooldowns,
        document.querySelector('#notice').textContent,
        window.demo?.combat.audio.played,
      ]),
    );
    throw e;
  }
} finally {
  await browser?.close();
  server.close();
}
