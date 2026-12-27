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

  let packs = 0;
  page.on('request', (r) => {
    if (r.url().endsWith('/data/stormwind.bin')) packs++;
  });
  await page.goto('http://127.0.0.1:' + server.address().port + '/?test');
  await page.waitForFunction(() => window.demo, null, { timeout: 30000 });

  const settle = async (fn) => page.waitForFunction(fn, null, { timeout: 90000 });
  try {
    await settle(() => demo.world.stream.active.size === 4 && !demo.world.stream.loading);
    assert.equal(packs, 0);
    // Scene arrivals are independent of the terrain read. Compare settled
    // populations so a partially loaded starting village isn't the baseline.
    await settle(() => demo.population.settled);
    const count = await page.evaluate(() => demo.quests.npcs.length);
    await page.evaluate(() => demo.human.mesh.position.set(480, 550, 42));
    await settle(
      () =>
        demo.world.stream.active.has('30,48') &&
        demo.world.stream.active.size === 4 &&
        !demo.world.stream.loading,
    );
    await wait(() => demo.quests.city.loaded);
    const routes = await page.evaluate(() => {
      const { world, cam, quests } = demo;
      const seen = new Set(),
        obstacles = [];
      const origin = cam.position.clone(),
        forward = origin.clone();
      for (const job of quests.city.jobs) {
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
    console.log('Routes', routes);
    assert.equal(routes.count, 25);
    assert.deepEqual(routes.obstacles, []);
    const warp = async (x, y, z) => {
      await page.evaluate(
        ([x, y, z]) => {
          const { human, world } = demo;
          human.mesh.position.set(x, y, world.floor(x, y, z ?? world.height(x, y)));
        },
        [x, y, z],
      );
      await page.waitForTimeout(850);
    };
    await warp(391.4, 380.5, 38.1);
    await wait(() => demo.quests.npcs.some((n) => n.job.model === 'guard' && n.animation === 4));
    const patrol = () =>
      page.evaluate(() => {
        const group = demo.quests.npcs.filter((n) => n.job.model === 'guard');
        const npc = group.find((n) => n.animation === 4);
        return {
          x: npc.mesh.position.x,
          y: npc.mesh.position.y,
          z: npc.mesh.position.z,
          shared: group.every((n) => n.mesh.geometry === npc.mesh.geometry),
          armed: !!npc.mesh.getObjectByName('slot0') && !!npc.mesh.getObjectByName('slot1'),
        };
      });
    const a = await patrol();
    assert(a.shared && a.armed && a.z > 37);
    await shot('city-entrance');
    await page.waitForTimeout(900);
    const b = await patrol();
    assert(Math.hypot(a.x - b.x, a.y - b.y) > 0.25);
    await click('[data-kind=street4]', 'right');
    await wait(() => !document.querySelector('#quest').hidden);
    await wait(() => demo.combat.audio.played.some((k) => k.startsWith('guard')));
    assert.equal(await page.locator('#questReward button').count(), 5);
    await shot('city-directions');
    await page.locator('#questReward button').filter({ hasText: '战士训练师' }).click();
    await wait(() => document.querySelector('[data-pin=wuShen].highlight'));
    await wait(() => document.querySelector('#mapArt').naturalWidth > 0);
    await shot('city-services');
    await key('Escape');
    await warp(655, 571);
    await wait(() => demo.quests.npcs.some((n) => n.kind === 'weller'));
    await page.evaluate(() => {
      demo.equipment.state.money = 100000;
    });
    await click('[data-shop=weapons]');
    await wait(() => demo.equipment.trade.opened);
    await shot('city-weapons');
    await click('.goods[data-id=blade]', 'right');
    assert(await page.evaluate(() => demo.equipment.state.money < 100000));
    await key('Escape');
    await warp(728, 346);
    await click('#findTrainer');
    await wait(() => !document.querySelector('#training').hidden);
    await shot('city-training');
    await key('Escape');
    await warp(460, 425, 41.6);
    await page.waitForTimeout(500);
    const pose = () =>
      page.evaluate(() => [...demo.human.mesh.position.toArray(), demo.human.mesh.rotation.z]);
    const before = await pose();
    console.log('bridge', before);
    assert(before[2] > 40);
    await page.reload();
    await settle(() => window.demo && demo.quests.city.loaded);
    const after = await pose();
    console.log('restored', after);
    assert(after.every((n, i) => Math.abs(n - before[i]) < 0.06));
    assert.equal(packs, 2);
    await key('Home');
    await settle(
      () =>
        !demo.quests.city.loaded &&
        demo.world.stream.active.has('32,49') &&
        demo.world.stream.active.size === 4 &&
        !demo.world.stream.loading,
    );
    await settle(() => demo.population.settled);
    assert.equal(await page.evaluate(() => demo.quests.npcs.length), count);
    assert.equal(await page.evaluate(() => demo.quests.city.live.size), 0);
    assert.deepEqual(errors, []);
    console.log(
      'PASS: loaded once per visit, armed patrol, dialogue, sound, map directions, sale, trainer, bridge resume and teardown',
    );
  } catch (e) {
    await shot('city-failure');
    console.log(
      await page.evaluate(
        () =>
          window.demo && [
            demo.human.mesh.position.toArray(),
            demo.quests.npcs.filter((n) => n.job.city && !n.label.hidden).map((n) => n.kind),
            demo.combat.audio.played,
          ],
      ),
    );
    throw e;
  }
} finally {
  await browser?.close();
  server.close();
}
