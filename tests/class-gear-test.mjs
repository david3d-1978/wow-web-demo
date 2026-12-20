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
  const wait = (fn) => page.waitForFunction(fn, null, { timeout: 50000 });
  const shot = (n) => page.screenshot({ path: '.cache/' + n + '.jpg', quality: 94 });
  const key = (k) => page.keyboard.press(k);
  const click = (sel, button = 'left') => page.locator(sel).first().click({ button, timeout: 8000 });

  const url = 'http://127.0.0.1:' + server.address().port + '/?test&roster';
  await page.goto(url);
  await page.waitForSelector('#heroName', { timeout: 60000 });

  const enter = async () => {
    await click('#enterWorld');
    await page.waitForFunction(() => window.demo, null, { timeout: 75000 });
  };
  async function reload() {
    await page.reload();
    await page.waitForSelector('#enterWorld', { timeout: 65000 });
  }
  for (const [race, sex, role, body, name] of [
    ['bloodElf', 'female', 'mage', 'elfFemale', '晨曦'],
    ['bloodElf', 'male', 'archer', 'elfMale', '林行者'],
    ['human', 'female', 'archer', 'humanFemale', '希尔'],
    ['human', 'male', 'warrior', 'human', '卫士'],
  ]) {
    const mage = role === 'mage';
    if (body !== 'elfFemale') await click('#addHero');
    await click('[data-race=' + race + ']');
    await click('[data-sex=' + sex + ']');
    await click('[data-role=' + role + ']');
    await page.locator('#heroName').fill(name);
    await shot(body + '-creation');
    await click('#createHero');
    await enter();
    assert.equal(await page.evaluate(() => demo.human.bodyKey), body);
    console.log('entered', body);
    if (body === 'humanFemale') {
      // Pre-class bounty, already paid out. Gold and XP must not be granted twice.
      await page.evaluate(() => {
        const { equipment, quests } = demo;
        equipment.state.journal.marshal = { count: 1, done: true };
        equipment.reward('mightHelm', 0);
        quests.gain(1000);
      });
      await click('.job[data-kind=marshal]');
      await wait(() => !document.querySelector('#quest').hidden);
      assert.equal(await page.innerText('#questAction'), '补领套装');
      await click('#questAction');
      assert.deepEqual(
        await page.evaluate(() => {
          const { state } = demo.equipment;
          return [
            state.money,
            state.xp,
            state.journal.marshal.setId,
            state.bag.some((b) => b?.id === 'mightHelm'),
            state.bag.some((b) => b?.id === 'giantHead'),
          ];
        }),
        [0, 0, 206, true, true],
      );
      assert.equal(await page.locator('.job[data-kind=marshal]').count(), 0);
    }
    if (race === 'human') {
      await reload();
      continue;
    }
    const weapon = mage ? 'sparkWand' : 'lightCrossbow';
    await key('b');
    await click('#bag [data-item=' + weapon + ']', 'right');
    assert.equal(await page.evaluate(() => demo.human.weapon), mage ? 'wand' : 'crossbow');
    await key('b');
    await page.evaluate(() => {
      const { equipment, quests } = demo;
      equipment.state.money = 100000;
      quests.gain(1000);
    });
    const talk = async () => {
      await click('.job[data-kind=marshal]');
      await wait(() => !document.querySelector('#quest').hidden);
    };
    await talk();
    assert.equal(await page.locator('.mightReward img').count(), 8);
    assert.match(await page.innerText('#questReward'), mage ? /奥术师/ : /巨人追猎者/);
    await click('#questAction');
    await page.evaluate(() => demo.quests.kill({ kind: 'hogger', boss: true, name: '霍格' }));
    await talk();
    await click('#questAction');
    await key('c');
    await click('#equipMight');
    const full = await page.evaluate(() => {
      const { world, human, equipment } = demo;
      const ids = world.equipment.sets[human.role];
      return [
        ids.every((id) => equipment.state.gear[world.equipment.items[id].slot] === id),
        human.spellPower,
        human.agility,
        human.spellThreat,
        human.hunterPieces,
        human.magicPenetration,
      ];
    });
    assert(full[0]);
    if (mage) assert(full[1] >= 34 && full[3] === 0.85 && full[5] === 10);
    else assert(full[2] >= 24 && full[4] === 8);
    await page.waitForTimeout(3500);
    await shot(body + '-gear');
    await page.locator('#sheet [data-item=' + (mage ? 'arcanist' : 'giant') + 'Head]').hover();
    await wait(() => document.querySelectorAll('.setBonus.active').length === 3);
    await shot(body + '-tip');
    await key('c');
    const thresholds = await page.evaluate(() => {
      const { human, equipment, world } = demo;
      const { state } = equipment;
      const original = { ...state.gear };
      const pieces = world.equipment.sets[human.role];
      const checks = [];
      for (const count of [2, 3, 4, 5, 7, 8]) {
        for (const [i, id] of pieces.entries())
          state.gear[world.equipment.items[id].slot] = i < count ? id : null;
        equipment.apply();
        const base = Object.values(state.gear).reduce(
          (n, id) => n + (world.equipment.items[id]?.spellPower ?? 0),
          0,
        );
        checks.push([
          human.spellPower - base,
          human.magicPenetration,
          human.spellThreat,
          human.hunterPieces,
        ]);
      }
      Object.assign(state.gear, original);
      equipment.apply();
      return checks;
    });
    assert.deepEqual(
      thresholds,
      [2, 3, 4, 5, 7, 8].map((n) =>
        mage ? [n >= 3 ? 18 : 0, n >= 5 ? 10 : 0, n >= 8 ? 0.85 : 1, 0] : [0, 0, 1, n],
      ),
    );
    await page.evaluate((mage) => {
      const { world, human, equipment, combat, animals } = demo;
      const e = { name: '范克里夫', kind: 'edwin', boss: true, dungeon: true, mesh: human.mesh };
      equipment.drop(e);
      if (e.loot.id !== (mage ? 'defiasWand' : 'defiasCrossbow')) throw Error('wrong loot');
      equipment.collect(e.loot);
      const a = animals[0];
      a.mesh.position.copy(human.mesh.position);
      a.mesh.position.x += 1;
      a.home.copy(a.mesh.position);
      a.hp = a.maxHp = 2000;
      human.rage = 100;
      human.lock = 0;
      if (!combat.use({ id: mage ? 'arcane' : 'quick' }, a, true)) throw Error('use');
      combat.tick(0.4);
      if (!(a.hp < 2000)) throw Error('attack');
      if (mage && Math.abs(a.threat - (2000 - a.hp) * 0.85) > 0.01) throw Error('threat');
      combat.stop();
      a.hostile = false;
      if (!mage) {
        equipment.state.ranks.multiShot = 1;
        combat.bar.sync(['multiShot']);
        const random = Math.random;
        Math.random = () => 0.5;
        try {
          const hp = a.hp;
          if (!combat.use({ id: 'multiShot' }, a, true, true)) throw Error('volley');
          for (let i = 0; i < 62; i++) combat.tick(0.05);
          if (hp - a.hp !== 3 * Math.round(((human.power * 23) / 17) * 1.15 * 0.5))
            throw Error('T1 volley damage');
          combat.stop();
          a.hostile = false;
        } finally {
          Math.random = random;
        }
        equipment.state.ranks.callWolf = 1;
        combat.bar.sync(['callWolf']);
        human.rage = 100;
        if (!combat.use({ id: 'callWolf' }, a, true)) throw Error('summon');
        human.lock = 1;
        a.swing = { target: human, delay: 0 };
        a.power = 40;
        combat.tick(0.05);
      }
    }, mage);
    if (!mage) {
      await wait(() => !document.querySelector('#mendPet').hidden);
      assert.match(await page.getAttribute('#mendPet', 'title'), /33.*14.*45/);
      await click('#mendPet');
      assert(await page.evaluate(() => demo.combat.cooldowns.mendPet > 0));
      await page.evaluate(() => demo.combat.stop());
    }
    await page.evaluate(() => demo.human.profile.flush(true));
    await reload();
    await enter();
    assert.deepEqual(await page.evaluate(() => [demo.human.bodyKey, demo.equipment.state.gear.head]), [
      body,
      mage ? 'arcanistHead' : 'giantHead',
    ]);
    await click('[data-shop=weapons]');
    await wait(() => !document.querySelector('#shop').hidden);
    const goods = mage ? 'emberStaff' : 'hunterBow';
    await click('.goods[data-id=' + goods + ']');
    assert(await page.evaluate((goods) => demo.equipment.state.bag.some((b) => b?.id === goods), goods));
    await key('Escape');
    await click('[data-shop=armorer]');
    await wait(() => !document.querySelector('#shop').hidden);
    assert.equal(
      await page.locator('.goods[data-id=' + (mage ? 'silkChest' : 'rangerChest') + ']').count(),
      1,
    );
    await key('Escape');
    console.log('saved', body);
    await reload();
  }
  assert.deepEqual(errors, []);
  console.log('PASS: race and sex, weapons, quest T1, stats, tooltip, pet, spell threat, loot, reload');
} finally {
  await browser?.close();
  server.close();
}
