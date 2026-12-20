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

  await page.addInitScript(() => {
    if (!localStorage.getItem('goldshire.location.v1'))
      localStorage.setItem(
        'goldshire.location.v1',
        JSON.stringify({
          x: -1610,
          y: 1468,
          z: -11.75,
          facing: Math.PI,
          angle: Math.PI,
          tilt: 0.22,
          distance: 7,
        }),
      );
  });
  await page.goto('http://127.0.0.1:' + server.address().port + '/?test');
  await page.waitForFunction(() => window.demo, null, { timeout: 60000 });

  const travel = (fn) => page.waitForFunction(fn, null, { timeout: 65000 });
  await travel(
    () => demo.mine.passage.shown && demo.world.stream.active.size === 4 && !demo.world.stream.loading,
  );
  await page.evaluate(() => {
    demo.equipment.state.level = 10;
    demo.equipment.apply();
    demo.human.hp = demo.human.maxHp;
    demo.quests.gain(0);
  });
  assert(await page.locator('#mineGate').isHidden());
  await key('t');
  assert(await page.evaluate(() => !demo.mine.loading && !demo.mine.active));
  await shot('hideout-barn');
  const result = await page.evaluate(async () => {
    const { path, mineWorkers, work } = await import('/hideout.js');
    const { world } = demo;
    const measure = [];
    for (const points of [path, [...path].reverse()]) {
      const p = points[0].clone();
      let steps = 0;
      for (const q of points.slice(1)) {
        const n = Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) / 0.2);
        const dx = (q.x - p.x) / n,
          dy = (q.y - p.y) / n;
        for (let i = 0; i < n; i++) {
          if (!world.move(p, dx, dy)) throw Error('Blocked at ' + p.toArray());
          p.z = world.floor(p.x, p.y, p.z);
          steps++;
        }
        if (p.distanceTo(q) > 1.1) throw Error('Wrong deck at ' + p.toArray());
      }
      measure.push(steps);
    }
    const jobs = mineWorkers();
    for (const j of jobs.filter((j) => j.stop)) {
      const p = path[j.index].clone();
      const a = {
        tunnel: j,
        home: p.clone(),
        mesh: { position: p, rotation: { z: 0 } },
        play() {},
        mixer: { update() {} },
      };
      let turns = 0;
      for (let i = 0; i < 2200 && turns < 2; i++) {
        const old = a.patrolStep;
        work(a, 0.04, demo.combat.audio, 50, world);
        if (old && old !== a.patrolStep) turns++;
      }
      if (turns !== 2) throw Error('Stalled patrol ' + j.index + ' at ' + p.toArray());
    }
    return [measure, jobs.length, jobs.filter((j) => j.stop).length];
  });
  console.log('Walk and patrol', result);
  assert(result[0].every((n) => n > 1700));
  assert.deepEqual(result.slice(1), [11, 4]);
  const stage = async (i) =>
    page.evaluate(async (i) => {
      const { path } = await import('/hideout.js');
      const { world, human } = demo;
      const p = human.mesh.position.copy(path[i]);
      p.z = world.floor(p.x, p.y, p.z);
    }, i);
  await stage(22);
  await wait(() => !document.querySelector('#siloExit').hidden);
  await shot('hideout-spiral');
  await stage(32);
  await wait(() => demo.animals.some((a) => a.tunnel && a.kind === 'miner' && a.hostile));
  await page.evaluate(() => {
    const a = demo.animals.find((a) => a.tunnel && a.kind === 'miner' && a.hostile);
    if (!a.mesh.getObjectByName('slot1')) throw Error('Missing pick');
    demo.combat.attack(a);
  });
  await wait(() => demo.animals.some((a) => a.kind === 'miner' && a.dead && a.loot));
  await stage(62);
  await wait(() => demo.animals.some((a) => a.tunnel?.stop && a.animation === 4));
  await shot('hideout-workers');
  await stage(104);
  await wait(
    () =>
      !demo.combat.inCombat &&
      demo.mine.passage.shown &&
      demo.world.effects.rigs.some((a) => a.kind === '197007'),
  );
  await page.waitForTimeout(2300);
  await page.reload();
  await travel(() => window.demo && demo.mine.passage.shown);
  assert(await page.evaluate(() => demo.human.mesh.position.z < -28 && !demo.mine.active));
  await key('m');
  await wait(() => !document.querySelector('#mineChart').hidden);
  await shot('hideout-map');
  await key('m');
  const approach = (i) =>
    page.evaluate(async (i) => {
      const { path } = await import('/hideout.js');
      const { world, human } = demo,
        p = human.mesh.position;
      const q = path[i],
        n = Math.ceil(p.distanceTo(q) / 0.2);
      const dx = (q.x - p.x) / n,
        dy = (q.y - p.y) / n;
      for (let step = 0; step < n; step++) {
        if (!world.move(p, dx, dy)) throw Error('Portal approach blocked at ' + p.toArray());
        p.z = world.floor(p.x, p.y, p.z);
      }
    }, i);
  await approach(105);
  await approach(106);
  await wait(() => !document.querySelector('#mineGate').hidden);
  assert(!(await page.evaluate(() => demo.mine.active)));
  await approach(107);
  await travel(() => demo.mine.active);
  await wait(() => !demo.animals.some((a) => a.tunnel) && !demo.quests.west.loaded);
  await key('Home');
  await travel(() => demo.mine.passage.shown && !demo.mine.loading && !demo.mine.active);
  assert(
    await page.evaluate(
      () =>
        demo.human.mesh.position.distanceTo(
          demo.human.mesh.position.clone().set(-1751.09, 1608.46, -29.9),
        ) < 1,
    ),
  );
  assert(await page.locator('#mineGate').isHidden());
  assert((await page.locator('#reverseTrail').innerText()) === '指向传送门');
  await click('#reverseTrail');
  await wait(() => document.querySelector('#reverseTrail').textContent === '指向谷仓');
  await key('Home');
  await travel(
    () => !demo.mine.passage.shown && !demo.animals.some((a) => a.tunnel) && demo.world.stream.at(-25, 1),
  );
  assert.deepEqual(errors, []);
  console.log('PASS: mine path, miner fight, saved floor, automatic portal, unload, underground return');
} finally {
  await browser?.close();
  server.close();
}
