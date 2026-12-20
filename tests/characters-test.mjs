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

  const url = 'http://127.0.0.1:' + server.address().port + '/?test&roster';
  await page.goto(url);
  await page.waitForSelector('#heroName', { timeout: 60000 });
  await click('#cancelHero');
  await page.waitForSelector('#emptyHeroes');
  assert(await page.locator('#emptyHeroes').isVisible());
  assert(await page.locator('#enterWorld').isHidden());
  assert(await page.locator('#removeHero').isHidden());
  assert.match(await page.locator('#saveAddress').innerText(), /服务器/);
  await click('#addHero');
  const enter = async () => {
    await click('#enterWorld');
    await page.waitForFunction(() => window.demo, null, { timeout: 60000 });
  };
  const make = async (role, name) => {
    await click('[data-role=' + role + ']');
    await page.locator('#heroName').fill(name);
    await click('#createHero');
    await enter();
    assert.equal(await page.evaluate(() => demo.human.role), role);
  };
  const reload = async () => {
    await page.reload();
    await page.waitForSelector('#enterWorld', { timeout: 60000 });
  };
  await page.waitForTimeout(300);
  await shot('selection');
  await make('warrior', '洛丹');
  await key('b');
  const bag = (id) => page.locator('#bagSlots [data-item=' + id + ']').first();
  const right = async (id) => bag(id).click({ button: 'right' });
  await page.evaluate(() => {
    const { equipment: e } = demo;
    e.state.condition.off = 71;
    e.reward(['saber', 'smiteHammer', 'claymore', 'taskAxe', 'harpoon', 'reaver', 'tenderizer'], 5);
    e.persist();
  });
  await bag('saber').click({ button: 'right', modifiers: ['Shift'] });
  assert(
    await page.evaluate(
      () =>
        demo.human.dual &&
        !demo.human.shield &&
        !!demo.human.mesh.getObjectByName('slot2') &&
        demo.equipment.state.bag.find((s) => s?.id === 'shield').durability === 71,
    ),
  );
  await page.evaluate(() => {
    demo.human.rage = 60;
    demo.combat.attack(demo.animals[0]);
  });
  await wait(() => demo.human.animation === 87);
  assert(await page.evaluate(() => !demo.combat.use({ id: 'block' }, null, true)));
  await wait(() => demo.animals[0].dead);
  await shot('weapons-dual');
  await reload();
  await enter();
  assert(await page.evaluate(() => demo.human.dual && demo.equipment.state.gear.off === 'saber'));
  await key('b');
  const old = await page.evaluate(() => {
    const s = demo.equipment.state;
    window.bagCopy = structuredClone(s.bag);
    s.bag = s.bag.map((b) => b ?? { id: 'bread', n: 1 });
    demo.equipment.paint();
    return structuredClone(s);
  });
  await right('smiteHammer');
  assert.deepEqual(await page.evaluate(() => demo.equipment.state.gear), old.gear);
  assert.deepEqual(await page.evaluate(() => demo.equipment.state.bag), old.bag);
  await page.evaluate(() => {
    demo.equipment.state.bag = window.bagCopy;
    demo.equipment.paint();
  });
  for (const [id, weapon] of [
    ['smiteHammer', 'maul'],
    ['claymore', 'greatsword'],
    ['taskAxe', 'greataxe'],
    ['harpoon', 'polearm'],
  ]) {
    await right(id);
    assert.deepEqual(
      await page.evaluate(() => [
        demo.human.weapon,
        demo.human.gear.off,
        demo.human.mesh.getObjectByName('slot2')?.visible ?? false,
      ]),
      [weapon, null, false],
    );
  }
  await right('shield');
  assert(await page.evaluate(() => !demo.human.shield));
  assert(
    await page.evaluate(() => {
      const { combat, human, animals } = demo;
      const attacker = animals[2],
        pos = attacker.mesh.position.clone(),
        hp = human.hp;
      attacker.mesh.position.copy(human.mesh.position);
      attacker.mesh.position.x += Math.cos(human.mesh.rotation.z);
      attacker.mesh.position.y += Math.sin(human.mesh.rotation.z);
      human.lock = 0;
      attacker.swing = { target: human, delay: 0 };
      const random = Math.random;
      try {
        Math.random = () => 0;
        combat.tick(0.01);
        return human.animation === 23 && human.hp === hp;
      } finally {
        Math.random = random;
        attacker.mesh.position.copy(pos);
      }
    }),
  );
  await right('reaver');
  await right('shield');
  assert(await page.evaluate(() => demo.human.shield && demo.equipment.state.condition.off === 71));
  await reload();
  await click('#addHero');
  await make('mage', '寒星');
  assert(
    await page.evaluate(
      () =>
        demo.equipment.state.money === 0 &&
        demo.human.weapon === 'staff' &&
        demo.combat.bar.known.has('frostbolt') &&
        !demo.combat.bar.known.has('charge'),
    ),
  );
  await page.evaluate(() => demo.combat.use({ id: 'frostbolt' }, demo.animals[0], true));
  await wait(() => demo.animals[0].slow && demo.human.rage < 100);
  await reload();
  await click('#addHero');
  await click('[data-role=archer]');
  await page.waitForTimeout(600);
  await shot('selection-bow');
  await make('archer', '林风');
  assert(
    await page.evaluate(
      () => demo.human.weapon === 'bow' && demo.human.mesh.getObjectByName('slot2').visible,
    ),
  );
  await page.evaluate(() => demo.combat.use({ id: 'pin' }, demo.animals[0], true));
  await wait(() => demo.animals[0].slow && demo.human.rage < 100);
  await reload();
  await shot('selection-list');
  await click('#removeHero');
  await page.locator('#verifyHero').fill('寒星');
  assert(await page.locator('#confirmDelete').isDisabled());
  await page.locator('#verifyHero').fill('林风');
  await click('#confirmDelete');
  await wait(() => document.querySelectorAll('#heroes button').length === 2);
  assert.equal(await page.locator('#heroes button').count(), 2);
  await click('#heroes button');
  await enter();
  assert(
    await page.evaluate(
      () =>
        demo.human.profile.name === '洛丹' &&
        demo.equipment.state.money === 50000 &&
        demo.human.weapon === 'axe',
    ),
  );
  // An old single-character save with an occupied off hand and a full bag.
  await page.evaluate(() => {
    const legacy = structuredClone(demo.equipment.state);
    legacy.gear.main = 'frostmourne';
    legacy.gear.off = 'shield';
    legacy.level = 8;
    legacy.bag = Array.from({ length: 16 }, () => ({ id: 'bread', n: 1 }));
    localStorage.clear();
    localStorage.setItem('goldshire.equipment.v1', JSON.stringify(legacy));
    localStorage.setItem(
      'goldshire.characters.v1',
      JSON.stringify([{ id: 'other', role: 'mage', name: '旧友' }]),
    );
  });
  await reload();
  assert.equal(await page.locator('#heroes button').count(), 4);
  await page.locator('#heroes button').filter({ hasText: '8 级' }).click();
  await enter();
  assert(
    await page.evaluate(() => {
      const s = demo.equipment.state;
      return (
        s.level === 8 &&
        s.gear.main === 'frostmourne' &&
        !s.gear.off &&
        s.displaced.id === 'shield' &&
        s.displaced.durability === 71
      );
    }),
  );
  await key('b');
  // Food cannot be consumed at full health.
  await page.evaluate(() => {
    demo.human.hp = 50;
  });
  await wait(() => demo.human.animation === 0);
  await right('bread');
  assert(
    await page.evaluate(() =>
      demo.equipment.state.bag.some((b) => b?.id === 'shield' && b.durability === 71),
    ),
  );
  assert.deepEqual(errors, []);
  console.log(
    'PASS: roster persistence and deletion, dual wield, full bag, two-hand swaps, caster and bow combat',
  );
} finally {
  await browser?.close();
  server.close();
}
