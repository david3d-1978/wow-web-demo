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
  const wait = (fn) => page.waitForFunction(fn, null, { timeout: 45000 });
  const shot = (n) => page.screenshot({ path: '.cache/' + n + '.jpg', quality: 94 });
  const key = (k) => page.keyboard.press(k);
  const click = (sel, button = 'left') => page.locator(sel).first().click({ button, timeout: 8000 });

  const url = 'http://127.0.0.1:' + server.address().port + '/?test&roster';
  await page.goto(url);
  await page.waitForSelector('#heroName', { timeout: 60000 });

  const enter = async () => {
    await click('#enterWorld');
    await page.waitForFunction(() => window.demo, null, { timeout: 90000 });
  };
  for (const role of ['mage', 'archer']) {
    const mage = role === 'mage';
    const basic = mage ? 'fireball' : 'aimed';
    const skills = mage
      ? ['fireBlast', 'frostNova', 'explosion', 'evocation']
      : ['serpent', 'arcaneShot', 'multiShot', 'callWolf'];
    const nodes = mage
      ? [
          'mind',
          'resonance',
          'arcanePower',
          'kindling',
          'scorch',
          'pyroblast',
          'shards',
          'coldSnap',
          'iceBarrier',
        ]
      : ['bond', 'frenzy', 'wrath', 'hawk', 'quiver', 'chimera', 'venom', 'trap', 'explosive'];
    const title = mage ? '法师' : '弓箭手';
    if (!mage) await click('#addHero');
    await click('[data-role=' + role + ']');
    await page.locator('#heroName').fill(mage ? '流霜' : '林羽');
    await click('#createHero');
    await enter();
    console.log('entered', role);
    assert.equal(await page.evaluate(() => demo.combat.bar.known.size), 4);
    assert(
      await page.evaluate(
        () =>
          demo.quests.city.directory.find((n) => n.status === 'trainer').photo instanceof HTMLCanvasElement,
      ),
    );
    assert.equal(
      await page.evaluate(() => demo.quests.city.directory.find((n) => n.status === 'trainer').job.role),
      title + '训练师',
    );
    await click('#findTrainer');
    await wait(() => !document.querySelector('#training').hidden);
    assert(
      await page.evaluate((role) => {
        const trainer = demo.quests.npcs.find((n) => n.status === 'trainer');
        return trainer.mounts.some((m) => m.item === (role === 'mage' ? 'apprenticeStaff' : 'shortBow'));
      }, role),
    );
    assert((await page.innerText('#training header')).includes(title));
    assert.match(await page.innerText('#lessonInfo'), /钱币不足/);
    await click('#lessons [data-skill=' + skills[3] + ']');
    assert.match(await page.innerText('#lessonInfo'), /6 级/);
    await key('Escape');
    await page.evaluate(() => {
      demo.equipment.state.money = 50000;
      demo.quests.gain(2700);
    });
    await click('#findTrainer');
    await wait(() => !document.querySelector('#training').hidden);
    await shot(role + '-trainer');
    for (const id of [...skills, basic, basic]) {
      await click('#lessons [data-skill=' + id + ']');
      assert(!(await page.isDisabled('#train')), id);
      await click('#train');
    }
    assert(await page.isDisabled('#train'));
    await key('Escape');
    await key('n');
    assert.equal(await page.innerText('#talentTitle'), title + '天赋');
    assert.equal(await page.locator('[data-talent]').count(), 15);
    for (const id of nodes) await click('[data-talent=' + id + ']');
    await click('#applyTalents');
    await shot(role + '-talents');
    await key('p');
    assert.equal(await page.locator('#pages button').count(), 11);
    await click('#pages [data-skill=' + skills[3] + ']');
    await shot(role + '-book');
    await key('Escape');
    await page.reload();
    await page.waitForSelector('#enterWorld', { timeout: 60000 });
    await enter();
    assert.deepEqual(
      await page.evaluate(
        (basic) => [
          demo.combat.bar.known.size,
          demo.equipment.state.ranks[basic],
          Object.keys(demo.equipment.state.talents).length,
          demo.equipment.state.money,
        ],
        basic,
      ),
      [11, 3, 9, 31500],
    );
    console.log(role, 'training, talents, save OK');
    await page.evaluate((mage) => {
      const { human, combat, animals, world } = demo;
      const check = (ok, msg) => {
        if (!ok) throw Error(msg);
      };
      const q = human.mesh.position;
      q.set(-25, 1, world.height(-25, 1));
      const targets = animals.slice(0, 3);
      const [a, b, c] = targets;
      for (const [i, t] of targets.entries()) {
        t.mesh.position.copy(q);
        t.mesh.position.x += 3 + i;
        t.home.copy(t.mesh.position);
        t.maxHp = t.hp = 5000;
      }
      function use(id, target = a) {
        human.lock = 0;
        human.rage = 100;
        if (!combat.use({ id }, target, true))
          throw Error(id + ' ' + document.querySelector('#notice').innerText);
      }
      const id = mage ? 'fireball' : 'aimed';
      use(id);
      check(combat.casting && human.animation === (mage ? 51 : 46), 'precast');
      combat.player(0.01, 5, true);
      check(!combat.casting && !combat.cooldowns[id] && human.rage === 100, 'cancel');
      use(id);
      combat.tick(2);
      combat.tick(0.3);
      check(a.hp < 5000 && human.rage < 100 && combat.cooldowns[id] > 0, 'cast done');
      if (mage) {
        use('frostNova', null);
        check(b.root > 0 && c.hp < 5000, 'frost nova');
        const hp = b.hp;
        use('explosion', null);
        check(b.hp < hp, 'aoe');
        use('arcanePower', null);
        check(world.effects.spells.arcanePower.active, 'arcane power');
        use('iceBarrier', null);
        human.lock = 1;
        b.swing = { target: human, delay: 0 };
        b.mesh.position.copy(q);
        b.mesh.position.x += 1;
        const health = human.hp;
        combat.tick(0.1);
        check(human.hp === health, 'absorb');
        use('pyroblast');
        combat.tick(2.6);
        combat.tick(0.3);
        check(a.dots.has('pyroblast'), 'pyroblast');
        use('evocation', null);
        human.rage = 0;
        combat.tick(1);
        check(human.rage >= 20 && combat.casting, 'evocation');
        combat.stop();
      } else {
        check(human.reach === 33, 'hawk');
        use('multiShot');
        combat.tick(0.4);
        check(b.hp < 5000 && c.hp < 5000, 'multi-shot');
        use('serpent');
        combat.tick(0.4);
        combat.tick(2);
        check(a.dots.get('serpent').ticks === 4, 'sting');
        use('chimera');
        combat.tick(0.4);
        check(a.dots.get('serpent').ticks === 5, 'refresh');
        use('explosive');
        combat.tick(0.4);
        check(a.dots.size === 2, 'explosive');
        use('pin');
        combat.tick(0.4);
        check(a.root > 0, 'root');
        use('callWolf');
        const hp = a.hp;
        for (let i = 0; i < 10; i++) combat.tick(0.05);
        check(a.hp < hp, 'wolf bite');
        use('wrath');
      }
      combat.stop();
      for (const t of targets) {
        t.hostile = false;
        t.dots?.clear();
      }
    }, mage);
    console.log(role, 'combat OK');
    // Verify the animation clock, hand socket, HUD and audio in rendered frames.
    await page.waitForTimeout(1700);
    await key('Shift');
    await page.evaluate((id) => {
      const { human, combat, animals } = demo;
      human.rage = 100;
      combat.cooldowns[id] = 0;
      combat.use({ id }, animals[0], true);
    }, basic);
    await wait(() => demo.combat.casting && !document.querySelector('#castBar').hidden);
    await page.waitForTimeout(300);
    if (!mage) {
      await wait(() => demo.human.mounts.some(m => m.piece.visible && m.rig?.animation === 160));
    }
    await shot(role + '-cast');
    if (!mage)
      assert(
        await page.evaluate(() => {
          const { human } = demo;
          return (
            human.castingHand.getWorldPosition(human.mesh.position.clone()).z - human.mesh.position.z > 1.35
          );
        }),
      );
    if (mage)
      assert(
        await page.evaluate(() => {
          const { world, human } = demo;
          const effect = world.effects.spells.preFire;
          return (
            effect.active &&
            effect.socket === human.castingHand &&
            effect.rig.mesh.position.distanceTo(human.mesh.position) > 0.5
          );
        }),
      );
    await wait(
      () =>
        !demo.combat.casting &&
        demo.combat.audio.played.includes(demo.human.role === 'mage' ? 'fireball' : 'bow'),
    );
    if (!mage) {
      await wait(() => demo.human.mounts.some(m => m.piece.visible && m.rig?.animation === 161));
    }
    await page.reload();
    await page.waitForSelector('#enterWorld', { timeout: 60000 });
    await enter();
    await click('#findTrainer');
    await wait(() => !document.querySelector('#training').hidden);
    await click('#resetTalents');
    await click('#confirmReset');
    assert.deepEqual(
      await page.evaluate(() => [
        demo.combat.bar.known.size,
        Object.keys(demo.equipment.state.talents).length,
        demo.equipment.state.money,
      ]),
      [8, 0, 21500],
    );
    await page.reload();
    await page.waitForSelector('#enterWorld', { timeout: 60000 });
  }
  assert.deepEqual(errors, []);
  console.log('PASS: ranged trainers, ranks, trees, spellbook, save, combat and resets');
} finally {
  await browser?.close();
  server.close();
}
