import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

process.env.PORT = '0';
const { server } = await import('../server.mjs');
let browser;
try {
  browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--enable-unsafe-swiftshader'],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('http://127.0.0.1:' + server.address().port + '/?test');
  await page.waitForFunction(() => window.demo?.animals[4]?.kind === 'wolf');
  // Finish the local spawn batches before laying out the cone fixture.
  await page.waitForFunction(() => demo.animals.some((a) => a.kind === 'boar'));
  await page.waitForTimeout(650);
  const key = (k) => page.keyboard.press(k);
  const tab = async (expected) => {
    await key('Tab');
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve())));
    const actual = await page.evaluate(() =>
      document.querySelector('#target').hidden ? null : document.querySelector('#targetName').textContent,
    );
    assert.equal(actual, expected);
  };
  await page.evaluate(() => {
    const { human, animals, world } = demo;
    // The closest two are behind and to the side. Only deer and wolf are in front.
    const layout = [
      [6, 20],
      [3.3, 180],
      [3.7, 75],
      [50, 0],
      [9, 0],
      [53, 0],
      [60, 0],
    ];
    animals.forEach((a, i) => {
      a.timer = 90;
      a.dest = null;
      const [dist, angle] = layout[i] ?? [65, 120],
        yaw = human.mesh.rotation.z + (angle * Math.PI) / 180;
      const x = human.mesh.position.x + dist * Math.cos(yaw),
        y = human.mesh.position.y + dist * Math.sin(yaw);
      a.mesh.position.set(x, y, world.height(x, y));
      a.home.copy(a.mesh.position);
    });
  });
  await tab('森林鹿');
  await tab(await page.evaluate(() => demo.animals[4].level + '级 森林狼'));
  await tab('森林鹿');
  await page.waitForTimeout(1550);
  await tab('森林鹿');
  await key('Escape');
  const orbit = async (button, from, to) => {
    await page.mouse.move(from, 350);
    await page.mouse.down({ button });
    await page.mouse.move(to, 350, { steps: 3 });
    await page.mouse.up({ button });
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve())));
  };
  await orbit('left', 900, 376);
  await tab('森林鹿');
  await orbit('right', 376, 382);
  await tab('白兔');
  await tab('白兔');
  await key('Home');
  await page.evaluate(() => {
    demo.animals[0].dead = 30;
    demo.animals[0].hp = 0;
    demo.animals[4].rising = 30;
  });
  await tab(null);
  // Isolate the line-of-sight check against the inn's front wall.
  assert(
    await page.evaluate(() => {
      const { combat, human, animals, world } = demo;
      human.mesh.position.set(-4, 0, world.height(-4, 0));
      human.mesh.rotation.z = -Math.PI / 2;
      for (const a of animals) a.returning = true;
      const a = animals[1];
      a.mesh.position.set(-4, -26, human.mesh.position.z);
      a.returning = false;
      if (combat.tabTarget(null) !== null) return false;
      a.mesh.position.y = -5;
      if (combat.tabTarget(null) !== a) return false;
      a.returning = true;
      return combat.tabTarget(null) === null;
    }),
  );
  assert.deepEqual(errors, []);
  console.log(
    'PASS: facing, distance, cycling, reset, camera orbit, turning, invalid targets and occlusion',
  );
} finally {
  await browser?.close();
  server.close();
}
