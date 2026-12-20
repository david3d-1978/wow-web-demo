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

  await page.goto('http://127.0.0.1:' + server.address().port + '/?test');
  await page.waitForFunction(() => window.demo, null, { timeout: 60000 });
  await key('m');
  await click('[data-region="52"]');
  await wait(() => document.querySelector('[data-pin=thor]'));
  assert(await page.evaluate(() => !demo.quests.west.loaded && !demo.quests.west.live.size));
  await key('m');
  const travelWait = (fn) => page.waitForFunction(fn, null, { timeout: 155000 });
  const money = () => page.evaluate(() => demo.equipment.state.money);
  await page.evaluate(() => {
    demo.equipment.state.level = 9;
    demo.equipment.state.money = 50000;
    demo.quests.gain(0);
    demo.human.mesh.position.set(618, 433, 54.6);
  });
  await travelWait(
    () =>
      demo.quests.npcs.some((n) => n.kind === 'dungar' && n.mesh.visible) &&
      demo.world.stream.ready(demo.human.mesh.position, 115),
  );
  await page.evaluate(() => {
    const p = demo.human.mesh.position;
    p.set(618, 433, demo.world.floor(618, 433, 54.6));
  });
  await click('#findFlight');
  await wait(() => !document.querySelector('#flightMap').hidden);
  await click('[data-flight-to="4"]');
  await wait(() => document.querySelector('#flightSouth').naturalWidth > 0);
  await shot('westfall-route');
  assert.equal(await money(), 50000);
  assert.deepEqual(
    await page.evaluate(() =>
      [demo.world.airways[2].westfall, demo.world.airways[4]].map((r) => [
        r.path,
        r.points.length,
        r.price,
      ]),
    ),
    [
      [6, 28, 5],
      [7, 27, 5],
    ],
  );
  async function fly(path) {
    await click('#depart');
    await wait(() => demo.human.flying);
    assert.equal(await page.evaluate(() => demo.flights.trip.node.path), path);
    await page.evaluate(() => {
      window.minimum = Infinity;
      function sample() {
        const { human, world, flights } = demo;
        const p = human.mesh.position;
        const t = flights.trip;
        if (!t) return;
        if (t.elapsed > 2 && t.elapsed < t.duration - 2)
          window.minimum = Math.min(window.minimum, p.z - world.height(p.x, p.y));
        requestAnimationFrame(sample);
      }
      sample();
    });
    await travelWait(() => !demo.human.flying);
    console.log(
      'path',
      path,
      await page.evaluate(() => [
        demo.human.mesh.position.toArray(),
        window.minimum,
        demo.world.stream.stats,
      ]),
    );
    assert(
      await page.evaluate(
        () =>
          window.minimum > 0 &&
          !demo.equipment.state.airTicket &&
          !demo.combat.inCombat &&
          demo.world.stream.stats.peak <= 4,
      ),
    );
  }
  await fly(6);
  assert.equal(await money(), 49995);
  await wait(() => demo.quests.npcs.some((n) => n.kind === 'thor'));
  await page.waitForTimeout(750);
  await shot('sentinel-arrival');
  assert(
    await page.evaluate(
      () => demo.human.mesh.position.distanceTo(demo.world.airways[4].pad) < 6 && !demo.quests.city.loaded,
    ),
  );

  // Stage the player beside each actor to test real UI and combat without
  // scripting a walking route. Allow an enemy swing, then shorten the fight.
  const arrive = async (kind) => {
    await page.evaluate((kind) => {
      const n = demo.quests.west.directory.find((n) => n.kind === kind);
      const p = n.mesh.position;
      demo.human.mesh.position.set(p.x - 1.6, p.y, demo.world.height(p.x - 1.6, p.y));
    }, kind);
    await page.waitForFunction(
      (kind) => demo.quests.npcs.some((n) => n.kind === kind && n.mesh.visible),
      kind,
      { timeout: 20000 },
    );
    await page.evaluate((kind) => demo.quests.talk(demo.quests.npcs.find((n) => n.kind === kind)), kind);
  };
  const quest = async (kind, complete = false) => {
    await arrive(kind);
    await wait(() => !document.querySelector('#quest').hidden);
    assert.equal(await page.textContent('#questAction'), complete ? '完成任务' : '接受任务');
    if (!complete) await shot('sentinel-' + kind);
    await click('#questAction');
    const row = await page.evaluate((kind) => demo.equipment.state.journal[kind], kind);
    assert.deepEqual(row, { count: complete ? 3 : 0, done: complete });
  };
  await page.waitForFunction(
    () =>
      demo.quests.west.live.size >= 9 && !demo.world.stream.loading && demo.world.stream.active.size === 4,
    null,
    { timeout: 50000 },
  );
  await key('Escape');
  const routes = await page.evaluate(() => {
    const { world, cam, quests } = demo;
    const seen = new Set(),
      obstacles = [];
    const origin = cam.position.clone(),
      forward = origin.clone();
    for (const job of quests.west.jobs) {
      if (!job.legs) continue;
      const path = JSON.stringify(job.legs.map((l) => [l.x, l.y]));
      if (seen.has(path)) continue;
      seen.add(path);
      let prev;
      for (const leg of job.legs) {
        const count = Math.ceil(Math.hypot(leg.dx, leg.dy) / 0.55);
        forward.set(Math.cos(leg.heading), Math.sin(leg.heading), 0);
        for (let i = 0; i < count; i++) {
          const t = i / count,
            x = leg.x + leg.dx * t,
            y = leg.y + leg.dy * t;
          const z = leg.z === undefined ? world.height(x, y) : leg.z + t * (leg.tz - leg.z);
          const ground = world.floor(x, y, z + 0.25);
          if (
            Math.abs(z - ground) > 1 ||
            Math.abs(ground - prev) > 0.54 ||
            world.hit(origin.set(x, y, ground + 0.91), forward, 0.7)
          )
            obstacles.push([job.kind, Math.round(x), Math.round(y)]);
          prev = ground;
        }
      }
    }
    return { count: seen.size, obstacles };
  });
  console.log('patrol', routes.count, JSON.stringify(routes.obstacles.slice(0, 15)));
  assert.equal(routes.count, 4);
  assert.deepEqual(routes.obstacles, []);
  assert.equal(await page.locator('.job[data-kind=danuvin]').count(), 0);
  assert(await page.locator('#findTrainer').isHidden());
  await page.evaluate(() => {
    const guard = demo.quests.npcs.find((n) => n.job.west && n.job.model === 'guard' && !n.job.legs);
    demo.human.mesh.position.copy(guard.mesh.position);
    demo.human.mesh.position.x -= 1.7;
    demo.quests.talk(guard);
  });
  await wait(() => document.querySelectorAll('#questReward button').length === 4);
  await click('#questReward button');
  await wait(
    () => document.querySelector('[data-pin=thor]') && !document.querySelector('#mapShade').hidden,
  );
  await key('Escape');
  for (const service of ['weapons', 'armorer', 'inn']) {
    await arrive('hill-' + service);
    await wait(() => !document.querySelector('#shop').hidden);
    await key('Escape');
  }
  await quest('galiaan');
  await quest('lewis');
  await click('.job[data-kind=galiaan]');
  await wait(() => !document.querySelector('#landmarkGuide').hidden);
  await key('m');
  await wait(() => document.querySelectorAll('.mapPin.target').length === 10);
  await shot('westfall-hunts');
  await key('m');
  for (const [kind, id] of [
    ['defias', 'galiaan'],
    ['harvest', 'lewis'],
    ['riverpaw', 'danuvin'],
  ]) {
    if (id === 'danuvin') {
      assert.equal(await page.evaluate(() => demo.equipment.state.level), 10);
      await quest(id);
    }
    for (let i = 0; i < 3; i++) {
      await page.evaluate(
        ([kind, i]) => {
          const job = demo.quests.west.jobs.filter((j) => j.mob && j.kind === kind)[i];
          const { world, human } = demo;
          human.hp = human.maxHp;
          const live = demo.quests.west.live.get(job);
          const { x, y } = live?.mesh.position ?? job;
          human.mesh.position.set(x - 1.6, y, world.height(x - 1.6, y));
        },
        [kind, i],
      );
      await wait(() => demo.animals.some((a) => a.west && a.hostile && a.objective));
      if (i === 0) {
        await wait(() => demo.human.hp < demo.human.maxHp);
        await shot('westfall-' + kind);
      }
      assert(
        await page.evaluate((kind) => {
          const a = demo.animals.find((a) => a.hostile);
          if (!a || a.kind !== kind || !a.duration(1) || !a.duration(5)) return false;
          if (kind !== 'harvest' && !a.mesh.getObjectByName('slot1')) return false;
          if (kind === 'defias' && !a.mesh.getObjectByName('slot2')) return false;
          a.hp = 1;
          demo.combat.attack(a);
          return true;
        }, kind),
      );
      await page.waitForFunction(([id, i]) => demo.equipment.state.journal[id].count === i + 1, [id, i], {
        timeout: 9000,
      });
      await page.waitForTimeout(160);
      assert(
        await page.evaluate(
          (kind) =>
            demo.animals.some((a) => a.kind === kind && a.dead && a.loot) &&
            demo.combat.audio.played.includes(kind + 'Death'),
          kind,
        ),
      );
    }
    console.log(kind, 'complete');
    const before = await money();
    await quest(id, true);
    assert.equal(await money(), before + (id === 'danuvin' ? 3 : 2) * 10000);
  }
  assert.equal(await page.locator('#questList .job').count(), 1);
  assert(await page.locator('.job.offer[data-kind=stoutmantle]').isVisible());
  await page.evaluate(() => {
    const q = demo.world.airways[4].pad;
    demo.human.mesh.position.set(q.x + 4.4, q.y - 1, q.z);
  });
  await click('#findFlight');
  await wait(() => !document.querySelector('#flightMap').hidden);
  await shot('sentinel-return');
  const balance = await money();
  await fly(7);
  assert.equal(await money(), balance - 5);
  assert(
    await page.evaluate(
      () =>
        demo.human.mesh.position.distanceTo(demo.world.airways[2].pad) < 6 &&
        !demo.quests.west.loaded &&
        !demo.quests.west.live.size &&
        !demo.combat.audio.buffers.harvestSwing &&
        !demo.animals.some((a) => a.west),
    ),
  );
  assert.deepEqual(errors, []);
  console.log('PASS: Stormwind and Sentinel Hill');
} finally {
  await browser?.close();
  server.close();
}
