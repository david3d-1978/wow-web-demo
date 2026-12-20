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
  const wait = (fn) => page.waitForFunction(fn, null, { timeout: 8000 });
  const shot = (n) => page.screenshot({ path: '.cache/' + n + '.jpg', quality: 94 });
  const key = (k) => page.keyboard.press(k);
  const click = (sel, button = 'left') => page.locator(sel).first().click({ button, timeout: 3500 });

  const load = async () => {
    await page.reload();
    await page.waitForFunction(() => window.demo, null, { timeout: 30000 });
  };
  await page.goto('http://127.0.0.1:' + server.address().port + '/?test');
  await page.waitForFunction(() => window.demo, null, { timeout: 30000 });
  const items = await page.evaluate(() => {
    const s = structuredClone(demo.equipment.state);
    s.level = 6;
    s.money = 50000;
    const ids = demo.world.equipment.might;
    s.bag = ids.map((id) => ({ id, n: 1, durability: 100 })).concat(Array(8).fill(null));
    localStorage.setItem('goldshire.equipment.v1', JSON.stringify(s));
    return ids;
  });
  await load();
  const check = async (count, sel) => {
    await page.locator(sel).hover();
    const tip = page.locator('#itemInfo');
    assert(await tip.isVisible());
    assert.match(await tip.locator('.mightTitle').innerText(), new RegExp(count + ' / 8'));
    assert.equal(await tip.locator('li').count(), 8);
    assert.equal(await tip.locator('li.worn,li.damaged').count(), count);
    assert.deepEqual(
      await tip.locator('.setBonus.active').evaluateAll((els) => els.map((e) => +e.dataset.pieces)),
      [3, 5, 8].filter((n) => count >= n),
    );
    assert.equal(await tip.locator('.setBonus').count(), 3);
    const box = await tip.boundingBox();
    const { width, height } = page.viewportSize();
    assert(
      box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height,
      JSON.stringify(box),
    );
  };
  // Drive actual combat impacts while fixing random rolls only within a single tick.
  const hit = (block, roll, power = 18) =>
    page.evaluate(
      ({ block, roll, power }) => {
        const { animals, human, combat } = demo;
        const a = animals.find((a) => a.kind === 'wolf');
        const p = a.mesh.position.clone();
        const oldPower = a.power;
        a.mesh.position.copy(human.mesh.position);
        a.mesh.position.x += Math.cos(human.mesh.rotation.z) * 1.5;
        a.mesh.position.y += Math.sin(human.mesh.rotation.z) * 1.5;
        a.swing = { target: human, delay: 0 };
        a.power = power;
        human.hp = human.maxHp;
        human.rage = 0;
        combat.cooldowns.block = 0;
        if (block && !combat.use({ id: 'block' }, null, true)) throw Error('block failed');
        const random = Math.random;
        try {
          Math.random = () => roll;
          combat.tick(0.01);
        } finally {
          Math.random = random;
          a.mesh.position.copy(p);
          a.power = oldPower;
        }
        const result = { damage: human.maxHp - human.hp, rage: human.rage, armor: human.armor };
        if (block) combat.tick(3);
        return result;
      },
      { block, roll, power },
    );
  const bag = (id) => '#bagSlots [data-item=' + id + ']';
  const helm = '#sheet [data-item=mightHelm]';
  await key('b');
  await check(0, bag(items[0]));
  for (const [i, id] of items.entries()) {
    await click(bag(id), 'right');
    const n = i + 1;
    if (n < 8) await check(n, bag(items[n]));
    if (n === 2) assert((await hit(true, 0.1)).damage > 0);
    if (n === 3) {
      assert.equal((await hit(true, 0.1)).damage, 0);
      const large = await hit(true, 0.5, 400);
      assert.equal(large.damage, Math.round(((400 * 250) / (250 + large.armor)) * 0.2) - 30);
    }
    if (n === 4) assert.equal((await hit(false, 0.19)).rage, 5);
    if (n === 5) {
      await page.waitForFunction(() => !document.querySelector('#numbers .number'));
      await shot('might-five');
      assert.equal((await hit(false, 0.19)).rage, 6);
      assert.equal((await hit(false, 0.2)).rage, 5);
      const guarded = await hit(true, 0.05);
      assert.equal(guarded.damage, 0);
      assert.equal(guarded.rage, 10);
    }
  }
  console.log('PASS: worn count, thresholds, block amount, damage-only rage proc and 20% boundary');
  await key('b');
  await key('c');
  await check(8, helm);
  await shot('might-tooltip');
  await page.setViewportSize({ width: 875, height: 480 });
  await check(8, '#sheet [data-item=mightBracers]');
  await page.setViewportSize({ width: 1440, height: 860 });
  await click('#sheet [data-item=mightBoots]', 'right');
  await check(7, helm);
  await key('c');
  const target = async () => {
    await page.evaluate(() => {
      const { animals, human } = demo;
      const a = animals.find((a) => a.kind === 'boar');
      a.mesh.position.copy(human.mesh.position);
      a.mesh.position.x += Math.cos(human.mesh.rotation.z) * 1.6;
      a.mesh.position.y += Math.sin(human.mesh.rotation.z) * 1.6;
      a.home.copy(a.mesh.position);
      a.stunned = 90;
      human.cooldown = 90;
      human.rage = 100;
    });
    await key('Tab');
    await key('g');
    await wait(() => demo.combat.enemy?.sunderStacks === 1);
    await wait(() => document.getElementById('targetEffects').innerText.includes('破甲'));
    return page.evaluate(() => {
      const { enemy } = demo.combat;
      return [
        enemy.threat,
        enemy.hp === enemy.maxHp,
        enemy.hostile,
        enemy.baseArmor - enemy.armor,
        demo.human.rage,
      ];
    });
  };
  await page.locator('#sunder').hover();
  assert.match(await page.locator('#tipText').innerText(), /45 点威胁值/);
  assert.deepEqual(await target(), [45, true, true, 90, 85]);
  await load();
  await key('c');
  await click('#equipMight');
  await key('c');
  await key('p');
  await click('#pages [data-skill=sunder]');
  assert.match(await page.locator('#skillInfo').innerText(), /51\.75 点威胁值（力量套装 \+15%）/);
  await click('#pages [data-skill=block]');
  assert.match(await page.locator('#skillInfo').innerText(), /额外格挡 30/);
  await key('p');
  await page.mouse.move(10, 10);
  assert.deepEqual(await target(), [51.75, true, true, 90, 85]);
  assert.match(await page.locator('#targetEffects').innerText(), /威胁 51.75/);
  await wait(() => demo.world.effects.spells.sunder.active);
  await shot('might-sunder');
  assert.deepEqual(
    await page.evaluate(() => {
      const { combat, human } = demo;
      const a = combat.enemy;
      for (let i = 0; i < 5; i++) {
        combat.tick(1.51);
        if (!combat.use({ id: 'sunder' }, a, true)) throw Error('failed to stack');
      }
      const values = [a.sunderStacks, a.armor, a.threat, human.rage];
      // A regular hit benefits from reduced armor, without the 15% Sunder threat bonus.
      const random = Math.random;
      const previous = human.power;
      try {
        Math.random = () => 0.5;
        human.power = 17;
        human.swing = { target: a, delay: 0 };
        combat.tick(0.01);
        const damage = Math.round((17 * (910 + a.baseArmor)) / 910);
        if (a.hp !== a.maxHp - damage || a.threat !== 310.5 + damage)
          throw Error('armor or non-Sunder threat');
      } finally {
        Math.random = random;
        human.power = previous;
      }
      combat.tick(29.9);
      values.push(a.sunderStacks);
      combat.tick(0.2);
      values.push(a.sunderStacks, a.armor === a.baseArmor);
      a.stunned = 0;
      a.stuck = 4;
      combat.mob(a, 0.01);
      values.push(a.threat);
      return values;
    }),
    [5, 0, 310.5, 10, 5, 0, true, 0],
  );
  console.log('PASS: G key, 7/8 vs 8/8 Sunder threat, armor, stack limit, refresh, expiry and leash reset');
  await load();
  const armor = await page.evaluate(() => {
    const before = demo.human.armor;
    demo.equipment.state.condition.wrist = 1;
    demo.equipment.state.condition.off = 1;
    demo.human.wear('hit');
    return before;
  });
  assert(
    await page.evaluate(
      () =>
        !demo.human.gear.off &&
        demo.human.might.count === 8 &&
        !demo.combat.use({ id: 'block' }, null, true),
    ),
  );
  assert((await page.evaluate(() => demo.human.armor)) < armor);
  await key('c');
  await check(8, helm);
  assert.equal(await page.locator('#itemInfo li.damaged').count(), 1);
  assert.match(await page.locator('#itemInfo').innerText(), /需装备完好盾牌/);
  await key('c');
  await click('[data-shop=weapons]');
  await wait(() => demo.equipment.trade.opened);
  await click('[data-tab=repair]');
  await click('#repairAll');
  assert.equal(await page.evaluate(() => demo.human.armor), armor);
  assert(await page.evaluate(() => demo.human.gear.off && demo.human.might.count === 8));
  assert.deepEqual(errors, []);
  console.log('PASS: broken armor still counts, broken shield disables block, repair restores stats');
} finally {
  await browser?.close();
  server.close();
}
