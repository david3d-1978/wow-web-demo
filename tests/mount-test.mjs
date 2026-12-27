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
  const wait = (fn) => page.waitForFunction(fn, null, { timeout: 18000 });
  const shot = (n) => page.screenshot({ path: '.cache/' + n + '.jpg', quality: 94 });
  const key = (k) => page.keyboard.press(k);
  const click = (sel, button = 'left') => page.locator(sel).first().click({ button, timeout: 3500 });

  await page.goto('http://127.0.0.1:' + server.address().port + '/?test');
  await page.waitForFunction(() => window.demo, null, { timeout: 30000 });

  const drag = (id, slot) =>
    page
      .locator('[data-mount=' + id + ']')
      .dragTo(page.locator('.skill[data-slot="' + slot + '"]'), { timeout: 6000 });
  await key('Shift+p');
  assert(await page.locator('#mountJournal').isVisible());
  await click('[data-mount=swiftHorse]');
  assert(await page.locator('#summonHorse').isDisabled());
  assert.equal(await page.locator('[data-mount=swiftHorse]').getAttribute('draggable'), null);
  await click('#ownedMounts');
  assert.equal(await page.locator('#mountList button').count(), 1);
  await drag('bayHorse', 6);
  await key('Escape');
  async function backUp(id) {
    await page.keyboard.down('s');
    try {
      await wait(() => demo.mounts.activeRig?.animation === 13);
      await page.waitForTimeout(240);
      const pose = () =>
        page.evaluate(() => {
          const { human, mounts } = demo;
          const horse = mounts.activeRig;
          return {
            id: horse.kind,
            x: human.mesh.position.x,
            animation: human.animation,
            time: horse.mixer.time,
            pose: horse.bones.flatMap((b) => b.quaternion.toArray()),
          };
        });
      const start = await pose();
      await page.waitForTimeout(310);
      const end = await pose();
      assert.equal(end.id, id);
      assert.equal(end.animation, 91);
      assert(end.time > start.time && end.x < start.x);
      assert(end.pose.some((v, i) => Math.abs(v - start.pose[i]) > 0.01));
      assert.match(await page.innerText('#fps'), /^\d+ FPS$/);
    } finally {
      await page.keyboard.up('s');
    }
    await wait(() => demo.mounts.activeRig?.animation === 0);
    console.log('PASS: WalkBackwards', id);
  }
  await key('6');
  await wait(() => demo.human.animation === 91);
  await wait(() => demo.mounts.soundStats.sound && demo.mounts.soundStats.bytes > 0);
  const special = page.waitForResponse((r) => r.url().includes('/data/sfx-1830439.ogg') && r.ok());
  await key('z');
  await wait(() => demo.mounts.activeRig?.animation === 94);
  await special;
  assert(await page.evaluate(() => demo.mounts.soundStats.bytes <= 4 * 1024 * 1024));
  await backUp('bayHorse');
  await key('6');
  await key('Home');
  assert(await page.evaluate(() => !demo.human.mount));
  await page.evaluate(() => {
    const s = structuredClone(demo.equipment.state);
    s.level = 6;
    s.xp = 349;
    s.bag = Array.from({ length: 16 }, () => ({ id: 'helm', n: 1 }));
    localStorage.setItem('goldshire.equipment.v1', JSON.stringify(s));
  });
  await page.reload();
  await wait(() => window.demo);
  const row = '.job[data-kind=stable]';
  assert.equal(await page.locator(row).count(), 0);
  await page.evaluate(() => demo.quests.kill({ name: 'boar', kind: 'boar' }));
  assert.equal(await page.evaluate(() => demo.equipment.state.level), 7);
  const talk = async () => {
    await click(row);
    await wait(() => !document.getElementById('quest').hidden);
  };
  await talk();
  await shot('stable-quest');
  await click('#questAction');
  await key('6');
  await wait(() => demo.human.animation === 91);
  assert.equal(await page.evaluate(() => demo.mounts.speed), 1.6);
  await shot('trail-start');
  // Walk the eastern road through the actual collision grid, crossing the old world edge.
  const route = await page.evaluate(() => {
    const { world, human } = demo;
    const p = human.mesh.position,
      tiles = new Set();
    for (const [x, y] of [
      [-34, -24],
      [-34, -52],
      [-60, -86],
      [-82, -115],
      [-88, -163],
      [-104, -195],
      [-117, -240],
    ]) {
      for (let i = 0; i < 500 && Math.hypot(x - p.x, y - p.y) > 0.3; i++) {
        const a = Math.atan2(y - p.y, x - p.x);
        if (
          ![0, 0.4, -0.4, 0.8, -0.8, 1.2, -1.2, 1.54, -1.54].some((offset) =>
            world.move(p, 0.25 * Math.cos(a + offset), 0.25 * Math.sin(a + offset)),
          )
        )
          return { blocked: [p.x, p.y, x, y] };
        p.z = world.floor(p.x, p.y, p.z);
        tiles.add(world.stream.address(p.x, p.y).join(','));
      }
    }
    return Math.hypot(p.x + 117, p.y + 240) < 1 ? [...tiles] : { blocked: [p.x, p.y] };
  });
  console.log('Riding route', route);
  assert.deepEqual(route, ['31,49', '32,49']);
  await wait(() => demo.equipment.state.journal.stable.count === 1);
  await shot('trail-finish');
  await key('Home');
  await talk();
  await click('#questAction');
  assert(
    await page.evaluate(
      () => demo.equipment.state.journal.stable.done && demo.equipment.state.bag.every(Boolean),
    ),
  );
  await key('j');
  await click('[data-mount=swiftHorse]');
  await shot('mount-collection');
  await drag('swiftHorse', 7);
  await key('Escape');
  const stablePosition = await page.evaluate(() => demo.human.mesh.position.toArray());
  await page.reload();
  await wait(() => window.demo);
  assert.deepEqual(await page.evaluate(() => demo.human.mesh.position.toArray()), stablePosition);
  // The eastbound riding and jump test starts on the road at spawn.
  await key('Home');
  await key('7');
  await wait(() => demo.human.mount?.id === 'swiftHorse');
  await backUp('swiftHorse');
  await page.mouse.move(730, 410);
  await page.mouse.down();
  await page.mouse.move(970, 412, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(550);
  await shot('swift-ride');
  assert.equal(await page.evaluate(() => demo.mounts.speed), 2);
  await page.keyboard.down('w');
  await wait(() => demo.human.mesh.position.x > -22);
  await page.keyboard.up('w');
  await key('Space');
  await wait(
    () =>
      demo.human.mesh.position.z >
      demo.world.height(demo.human.mesh.position.x, demo.human.mesh.position.y) + 0.5,
  );
  await wait(
    () =>
      demo.human.mesh.position.z <=
      demo.world.height(demo.human.mesh.position.x, demo.human.mesh.position.y) + 0.1,
  );
  await page.evaluate(() => demo.combat.attack(demo.animals[0]));
  await key('7');
  assert(await page.evaluate(() => !demo.human.mount && demo.mounts.speed === 1));
  assert.deepEqual(errors, []);
  console.log('PASS: collection, level 7 ride, full bags, unlock, drag, reload, jump, combat dismount');
} finally {
  await browser?.close();
  server.close();
}
