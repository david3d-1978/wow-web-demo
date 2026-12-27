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
  const key = (k) => page.keyboard.press(k);
  const click = (sel, button = 'left') => page.locator(sel).first().click({ button, timeout: 8000 });

  const url = 'http://127.0.0.1:' + server.address().port + '/?test&roster';
  await page.goto(url);
  await page.waitForSelector('#heroName', { timeout: 60000 });
  const enter = async (race, sex, role, name) => {
    await click('[data-race=' + race + ']');
    await click('[data-sex=' + sex + ']');
    await click('[data-role=' + role + ']');
    await page.locator('#heroName').fill(name);
    await click('#createHero');
    await click('#enterWorld');
    await page.waitForFunction(() => window.demo, null, { timeout: 60000 });
    console.log('entered', race, sex, role);
  };
  const reload = async () => {
    await page.reload();
    await page.waitForSelector('#addHero', { timeout: 60000 });
    await click('#addHero');
  };

  const changed = () =>
    page.evaluate(() => {
      const { human, equipment } = demo;
      return [
        equipment.state.gear,
        equipment.state.bag,
        equipment.state.collectedArmor,
        human.power,
        human.armor,
        human.maxHp,
        human.profile.data.appearance,
      ];
    });
  const settle = () =>
    page.waitForFunction(
      () => window.demo && demo.world.stream.active.size === 4 && !demo.world.stream.loading && demo.population.settled,
      null,
      { timeout: 65000 },
    );
  const ready = () => wait(() => demo.mounts.sets.outfit && document.querySelector('#setLoading').hidden);
  const requests = [];
  page.on('request', (r) => {
    if (r.url().includes('/data/tier-')) requests.push(r.url());
  });
  for (const [race, sex, role, name, emitters] of [
    ['human', 'male', 'warrior', '试装甲', [0, 0, 6, 8, 7]],
    ['bloodElf', 'female', 'mage', '试装乙', [0, 3, 4, 4, 8]],
    ['orc', 'male', 'archer', '试装丙', [0, 0, 6, 18, 12]],
  ]) {
    if (role !== 'warrior') await reload();
    const start = requests.length;
    await enter(race, sex, role, name);
    await settle();
    const snapshot = await changed();
    const memory = () => page.evaluate(() => demo.world.stream.textureBytes);
    // NPC streaming acquires textures after the ADT is ready. Compare only settled scenes.
    const initial = await memory();
    await key('j');
    await wait(() => !document.querySelector('#mountJournal').hidden);
    assert.equal(requests.length, start);
    await click('#setTab');
    await ready();
    assert.equal(await page.locator('#setList button').count(), 5);
    assert.equal(await page.locator('.complete[data-tier]').count(), 0);
    const shot = (tag) =>
      page
        .locator('#mountJournal')
        .screenshot({ path: '.cache/wardrobe-' + role + '-' + tag + '.jpg', quality: 94 });
    for (let tier = 1; tier <= 5; tier++) {
      if (tier !== 1) {
        await click('[data-tier="' + tier + '"]');
        await ready();
      }
      await page.waitForTimeout(260);
      const stats = await page.evaluate(() => {
        const { parts, sparks } = demo.mounts.sets.outfit;
        return [
          parts.length,
          sparks.sources.length,
          sparks.sources.reduce((sum, s) => sum + s.live.length, 0),
        ];
      });
      assert.equal(stats[0], 3);
      assert.equal(stats[1], emitters[tier - 1]);
      assert.equal(stats[2] > 0, stats[1] > 0);
      assert.equal(await page.locator('#setParts button').count(), [8, 8, 9, 5, 5][tier - 1]);
      await shot(tier);
      console.log(role, tier, stats);
    }
    await click('#showHelm');
    await wait(() => !demo.mounts.sets.outfit.parts[0].piece.visible);
    await click('#setParts button:first-child');
    await wait(() => demo.mounts.sets.outfit.parts[0].piece.visible);
    await click('#setParts button:nth-child(2)');
    await shot('closeup');
    await click('#spinSet');
    await click('#resetSet');
    await page.evaluate(() => {
      for (const tier of [1, 2, 3, 4, 5]) document.querySelector('[data-tier="' + tier + '"]').click();
    });
    await ready();
    await click('#raidToggle');
    await click('[data-tier="36"]');
    await ready();
    assert.equal(await page.locator('#raidClass option').count(), 13);
    assert.equal(await page.locator('#raidVariant option').count(), 4);
    assert.equal(await page.locator('#setParts button').count(), 9);
    assert.deepEqual(await page.locator('#raidVariant option').allTextContents(), [
      '随机',
      '普通',
      '英雄',
      '史诗',
    ]);
    assert.equal(await page.locator('#raidVariant option:checked').innerText(), '史诗');
    await page.selectOption('#raidClass', '0');
    await ready();
    assert.match(await page.innerText('#setDetail'), /5888/);
    assert.deepEqual(
      await page.evaluate(() => demo.mounts.sets.outfit.parts.map((p) => p.slot).sort((a, b) => a - b)),
      [-1, 5, 6, 11, 53],
    );
    await shot('raid');
    await click('[data-tier="19"]');
    await ready();
    assert.equal(await page.inputValue('#raidVariant'), '939');
    assert.deepEqual(
      await page.evaluate(() => demo.mounts.sets.outfit.parts.map((p) => p.slot).sort((a, b) => a - b)),
      [-1, 5, 6, 11, 53],
    );
    if (role === 'mage') {
      await page.selectOption('#raidClass', '7');
      await click('[data-tier="21"]');
      await ready();
      assert.equal(await page.inputValue('#raidVariant'), '1490');
      assert.deepEqual(
        await page.evaluate(() => demo.mounts.sets.outfit.sparks.sources.map(s => s.e.layers?.length)),
        [2, 2],
      );
      await click('[data-tier="32"]');
      await ready();
      assert.equal(await page.inputValue('#raidVariant'), '3738');
      const shoulders = () => page.evaluate(() => demo.mounts.sets.outfit.sparks.sources
        .filter(s => s.e.twinkle?.[0] === 15).length);
      assert.equal(await shoulders(), 2);
      await page.selectOption('#raidVariant', '3739');
      await ready();
      assert.equal(await shoulders(), 0);
      await page.selectOption('#raidClass', '9');
      await click('[data-tier="35"]');
      await ready();
      assert(await page.evaluate(() => {
        const { data, parts } = demo.mounts.sets.outfit;
        const index = data.parts.findIndex(([slot]) => slot === -1);
        const batch = data.parts[index][1].parts.findIndex(p => p[4].bodyAtlas);
        return parts[index].piece.material[batch]?.map?.isCanvasTexture;
      }));
      await click('[data-tier="20"]');
      await ready();
      assert.match(await page.getAttribute('[data-item="147153"]', 'title'), /同款配色/);
    }
    await click('#raidToggle');
    await ready();
    await click('#mountTab');
    await wait(() => !demo.mounts.sets.active && !!document.querySelector('.paddock canvas'));
    await key('Escape');
    assert.deepEqual(await changed(), snapshot);
    await settle();
    console.log('Outfit texture release', role, initial, await memory());
    await page.waitForFunction((n) => demo.world.stream.textureBytes === n, initial, { timeout: 15000 });
    await page.evaluate(async () => {
      const { equipment, world, human } = demo;
      const pieces = world.equipment.sets[human.role];
      if (!equipment.reward(pieces, 0)) throw Error('T1');
      equipment.persist();
      equipment.state.bag.fill(null);
      equipment.persist();
      await human.profile.flush();
    });
    if (role === 'warrior') {
      await page.reload();
      await page.waitForSelector('#enterWorld', { timeout: 60000 });
      await click('#enterWorld');
      await settle();
    }
    await key('j');
    await click('#setTab');
    await ready();
    assert.equal(await page.locator('.complete[data-tier="1"]').count(), 1);
    await click('[data-tier="1"]');
    await ready();
    assert.equal(await page.locator('#setParts .owned').count(), 8);
    await shot('earned');
    await key('Escape');
    await wait(() => !demo.mounts.sets.active && !demo.mounts.sets.outfit);
  }
  assert.deepEqual(errors, []);
  console.log('PASS: 15 previews, particles, slot focus, state, ownership, release');
} finally {
  await browser?.close();
  server.close();
}
