import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';

process.env.PORT = '0';
const { server } = await import('../server.mjs');
let browser;
try {
  mkdirSync('.cache', { recursive: true });
  browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--enable-unsafe-swiftshader'],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [],
    packs = [];
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(e);
  });
  page.on('response', (r) => {
    if (!r.ok()) errors.push(r.url());
    if (/ride-\d+-\d+\.bin$/.test(r.url())) packs.push(r.url());
  });
  const wait = (fn) => page.waitForFunction(fn, null, { timeout: 40000 });
  const key = (k) => page.keyboard.press(k);
  const shot = (tag) => page.screenshot({ path: '.cache/journal-' + tag + '.jpg', quality: 90 });
  const find = async (name, id) => {
    await page.fill('#mountSearch', name);
    await page.waitForFunction(
      (id) =>
        document.querySelector('#mountList [aria-pressed=true]')?.dataset.mount === id &&
        !document.querySelector('[data-ride=stand]').disabled,
      id,
      { timeout: 30000 },
    );
  };
  const drag = (id, key) =>
    page.locator('[data-mount="' + id + '"]').dragTo(page.locator('.skill[data-slot="' + key + '"]'));
  await page.goto('http://127.0.0.1:' + server.address().port + '/?test');
  await wait(() => window.demo);
  await key('j');
  await wait(() => Number(document.querySelector('#mountCount').textContent.split('/')[1]) > 500);
  assert.equal(packs.length, 0);
  assert.equal(await page.locator('#mountList button').count(), 5);
  await wait(
    () => !demo.world.stream.loading && demo.world.stream.active.size === 4 && demo.population.settled,
  );
  const textures = () => page.evaluate(() => demo.world.stream.textureBytes);
  const initial = await textures();
  await shot('first');
  const source = () => page.locator('#horseSource').innerText();
  assert.match(await source(), /创建角色时获得/);
  assert.match(await source(), /安格尔·斯塔特弗斯/);
  await page.selectOption('#mountSourceFilter', 'local');
  assert.equal(await page.locator('#mountList button').count(), 2);
  assert.match(await source(), /东路试骑/);
  await page.click('[data-mount=gryphon]');
  assert.match(await source(), /展翅高飞/);
  assert.match(await source(), /塔尼克·石喙/);
  await page.selectOption('#mountSourceFilter', '');
  const ground = 'ride-8-2410',
    bird = 'ride-417-38046';
  await page.selectOption('#mountType', 'ground');
  await find('白马', ground);
  assert.match(await source(), /绝版/);
  assert(await page.isDisabled('[data-ride=fly]'));
  assert(await page.isDisabled('#summonHorse'));
  assert(await page.isHidden('[data-ride=summon]'));
  assert.equal(await page.getAttribute('[data-mount="' + ground + '"]', 'draggable'), null);
  await page.click('#collectMount');
  await page.click('#favoriteMounts');
  assert(await page.isDisabled('#summonHorse'));
  await page.evaluate((id) => demo.mounts.use(id), ground);
  assert(await page.evaluate(() => !demo.human.mount && !demo.equipment.state.collectedMounts?.length));
  await page.click('#missingMounts');
  await page.selectOption('#mountType', '');
  await find('岩洞灵翼幼龙', 'ride-1744-112642');
  assert.match(await source(), /伏龙之地.*翡翠梦境/);
  await page.click('[data-ride=summon]');
  await wait(() => document.querySelector('[data-ride=stand]').getAttribute('aria-pressed') === 'true');
  assert(await page.isDisabled('#summonHorse'));
  await find('Horse with Hat', 'ride-2992-144488');
  await shot('placeholder');
  // Exercise existing collection and action bar saves independently of stars.
  const grant = (id) =>
    page.evaluate((id) => {
      (demo.equipment.state.collectedMounts ??= []).push(id);
      demo.combat.bar.sync();
      demo.equipment.persist();
    }, id);
  await page.click('#allMounts');
  await grant(ground);
  await find('白马', ground);
  await drag(ground, 6);
  await page.click('#summonHorse');
  await wait(() => demo.mounts.activeRig?.kind === 'ride-8-2410');
  assert(!(await page.evaluate(() => demo.human.mount.airSpeed)));
  await key('Space');
  await page.waitForTimeout(350);
  assert(!(await page.evaluate(() => demo.human.airborne)));
  await page.waitForTimeout(1100);
  await key('6');
  await wait(() => !demo.human.mount);
  await key('j');
  assert.equal(await textures(), initial, 'ground mount texture lease was not released');
  await grant(bird);
  await page.selectOption('#mountType', 'flying');
  await find('堕落火鹰', bird);
  await page.click('[data-ride=takeoff]');
  await wait(() => document.querySelector('[data-ride=fly]').getAttribute('aria-pressed') === 'true');
  await shot('preview');
  await drag(bird, 7);
  await page.click('#summonHorse');
  await wait(
    () =>
      demo.mounts.activeRig?.kind === 'ride-417-38046' &&
      demo.mounts.activeRig.gearFX.sources.some((s) => s.live.length),
  );
  await shot('ride');
  assert.equal(packs.filter((url) => url.includes(bird)).length, 1);
  assert.equal(await page.evaluate(() => demo.human.animation), 91);
  await page.keyboard.down('Space');
  await wait(() => demo.human.airborne && demo.human.mesh.position.z > 14);
  await page.keyboard.up('Space');
  await wait(() => demo.mounts.activeRig.animation === 548);
  await page.keyboard.down('w');
  await wait(() => demo.mounts.activeRig.animation === 556);
  await page.keyboard.up('w');
  await shot('flight');
  await key('7');
  await wait(() => !demo.human.airborne);
  await key('7');
  await wait(() => !demo.human.mount);
  assert.equal(await textures(), initial, 'flight mount texture lease was not released');
  await page.reload();
  await wait(() => window.demo);
  await key('7');
  await wait(() => demo.mounts.activeRig?.kind === 'ride-417-38046');
  await key('7');
  await key('j');
  await page.click('#ownedMounts');
  await wait(() => document.querySelectorAll('#mountList button').length === 3);
  await find('堕落火鹰', bird);
  await page.click('#collectMount');
  assert.equal(await page.evaluate(() => demo.equipment.state.bar[6]), bird);
  assert(await page.evaluate((id) => demo.equipment.state.favoriteMounts.includes(id), ground));
  assert.equal(await page.evaluate(() => demo.equipment.state.bar[5]), ground);
  await key('Escape');
  await key('j');
  await page.click('#allMounts');
  await find('龙眠联军', 'ride-249-25835');
  await page.selectOption('#mountSourceFilter', 'vendor');
  assert.match(await source(), /希尔丝塔萨.*龙骨荒野.*崇拜.*2000 金/);
  await shot('vendor');
  await find('暗色作战塔布羊', 'ride-151-19303');
  await wait(() => document.querySelector('#horseSource').textContent.includes('哈兰作战勋章'));
  assert.match(await source(), /部落/);
  assert.doesNotMatch(await source(), /[|]|物品 #/);
  await shot('barter');
  await page.selectOption('#mountSourceFilter', 'drop');
  await wait(() => document.querySelector('#mountPage').textContent === '0 项');
  await find('巫妖王', 'ride-363-31007');
  assert.match(await source(), /巫妖王.*冰冠堡垒/);
  await shot('drop');
  await page.selectOption('#mountSourceFilter', 'quest');
  await find('伏龙之地', 'ride-1744-112642');
  assert(await page.isDisabled('#summonHorse'));
  await page.selectOption('#mountSourceFilter', '');
  await find('重装战育荒牛', 'ride-1368-96469');
  await find('季鹍之嗣', 'ride-543-47983');
  await page.click('[data-ride=hover]');
  await page.waitForTimeout(350);
  await key('Escape');
  await key('j');
  await page.fill('#mountSearch', '翱翔');
  await wait(() => document.querySelector('#horseSource').textContent.includes('无独立坐骑模型'));
  assert(await page.isDisabled('#summonHorse'));
  for (const [name, id, form] of [
    ['岩洞灵翼幼龙', 'ride-1744-112642', false],
    ['石铸哨兵', 'ride-2922-140847', false],
    ['雏龙', 'ride-1690-107459', true],
  ]) {
    await grant(id);
    await find(name, id);
    await drag(id, 8);
    await page.click('#summonHorse');
    await page.waitForFunction((id) => demo.mounts.activeRig?.kind === id, id);
    if (!form) {
      await wait(() => demo.mounts.activeRig.animation === 1496);
      assert.equal(await page.evaluate(() => demo.mounts.activeRig.actions[1496].repetitions), 1);
      if (id === 'ride-1744-112642') {
        await shot('summon');
        await wait(() => demo.mounts.activeRig.animation === demo.human.mount.actions.stand);
      }
    }
    await page.keyboard.down('Space');
    await wait(() => demo.human.airborne && demo.human.mesh.position.z > 14);
    await page.keyboard.up('Space');
    assert.notEqual(await page.evaluate(() => demo.mounts.activeRig.animation), 1496);
    assert.equal(await page.evaluate(() => demo.human.mesh.visible), !form);
    await shot(id);
    await key('8');
    await wait(() => !demo.human.airborne);
    await key('8');
    await wait(() => !demo.human.mount && demo.human.mesh.visible);
    await key('j');
  }
  assert.deepEqual(errors, []);
  console.log(
    'PASS: lazy mount list, ground vs air, saddle, effects, preview, saved collection and shortcuts',
  );
} finally {
  await browser?.close();
  server.close();
}
