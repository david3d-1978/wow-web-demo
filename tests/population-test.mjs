import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
if (!existsSync('.cache/world.sqlite3')) {
  console.log('SKIP: optional world index is absent');
  process.exit(0);
}
process.env.PORT = '0';
const { server } = await import('../server.mjs');
let browser;
try {
  browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--enable-unsafe-swiftshader'],
  });
  const page = await browser.newPage({ viewport: { width: 1056, height: 720 } });
  const errors = [];
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  page.on('console', (m) => {
    if (m.type() === 'error') {
      errors.push(m.text());
      console.log(m.text().slice(0, 260));
    }
  });
  const wait = (fn, arg) => page.waitForFunction(fn, arg, { timeout: 140000 });
  await page.clock.setFixedTime(new Date(2026, 11, 21, 12));
  await page.goto('http://127.0.0.1:' + server.address().port + '/?test');
  await wait(() => window.demo && demo.world.stream.active.size === 4);
  assert(await page.evaluate(() => demo.world.hasResidents), 'Rebuild the local world index for this client');
  const travel = async (x, y, z, zone, role) => {
    await page.evaluate((xyz) => demo.human.mesh.position.set(...xyz), [x, y, z]);
    await wait(
      ([zone, role]) =>
        [...demo.population.live.values()].some(
          (a) => a.database.zone === zone && (role === 'mob' ? a.database.mob : a.isNPC),
        ),
      [zone, role],
    );
    const result = await page.evaluate(() => {
      const { population: p, quests, animals } = demo;
      return {
        pos: demo.human.mesh.position.toArray(),
        names: [...p.live.values()].map((a) => a.name ?? a.database.name),
        cells: p.cells.size,
        active: p.live.size,
        packs: p.packs.size,
        pending: p.pending.size,
        failed: [...p.failed.keys()],
        zones: [...new Set([...p.live.values()].map((a) => a.database.zone))],
        ids: [...animals, ...quests.npcs].filter((a) => a.database).map((a) => a.database.guid),
      };
    });
    console.log(zone, result);
    assert.deepEqual(result.zones, [zone]);
    assert.equal(new Set(result.ids).size, result.ids.length);
    assert(result.active <= 16 && result.cells <= 4 && result.pending <= 2 && result.packs <= 20);
  };
  await travel(-5, -20, 2, 37);
  await wait(() => demo.population.live.size >= 4 && demo.population.settled);
  assert(
    await page.evaluate(
      () =>
        demo.quests.npcs.some((a) => a.status === 'trainer' && !a.database) &&
        demo.quests.npcs.some((a) => a.job.stock && !a.database),
    ),
  );
  const greeting = await page.evaluate(() => {
    const npc = [...demo.population.live.values()].find((a) => a.isNPC);
    demo.human.mesh.position.copy(npc.mesh.position);
    demo.quests.talk(npc);
    demo.quests.steer(0.01, false, true);
    const result = npc.photo && document.getElementById('npcTitle').textContent === npc.name;
    demo.quests.cancel();
    return !!result;
  });
  assert(greeting);
  await page.evaluate(() => {
    demo.equipment.state.journal.farmer = { count: 0, done: false };
  });
  await travel(-154, -15, 7, 37, 'mob');
  const [guid, seconds] = await page.evaluate(() => {
    const a = [...demo.population.live.values()].find((a) => a.database.mob);
    a.affliction = { timer: 0, ticks: 1, damage: 10000, name: '测试' };
    demo.combat.tick(0.01);
    if (!a.dead || !a.loot || !demo.population.cooldowns.has(a.database.guid))
      throw Error('Missing kill/loot');
    if (demo.equipment.state.journal.farmer.count !== 1) throw Error('Missing boar quest credit');
    return [a.database.guid, a.dead];
  });
  assert(seconds >= 44 && seconds <= 160);
  await page.evaluate(() => {
    demo.population.update(1, true);
    demo.population.update(1, false);
  });
  await wait(
    () => demo.population.cells.size > 0 && [...demo.population.cells.values()].some((c) => c.rows?.length),
  );
  assert(
    await page.evaluate((guid) => {
      demo.population.update(1, false);
      return !demo.population.live.has(guid) && demo.population.cooldowns.has(guid);
    }, guid),
  );
  await page.evaluate((guid) => demo.population.cooldowns.set(guid, performance.now() - 1), guid);
  await wait((guid) => demo.population.live.get(guid)?.hp > 0, guid);
  await travel(619, 568, 40, 84);
  await wait(() => demo.quests.city.loaded && demo.population.settled);
  assert(
    await page.evaluate(
      () => demo.population.live.size <= 16 && demo.population.packs.size <= demo.population.live.size,
    ),
  );
  await travel(-1375, 1242, -20, 52, 'mob');
  await travel(-1189, 1053, -21, 52);
  // TaxiNodes moved northeast of the 3.3.5 settlement.
  await page.evaluate(() => demo.human.mesh.position.set(...demo.world.airways[4].position));
  await wait(() => demo.quests.npcs.some((a) => a.kind === 'thor'));
  assert(await page.evaluate(() => demo.quests.npcs.filter((a) => a.name === '索尔').length === 1));
  assert(
    await page.evaluate(() => {
      const p = demo.population;
      p.update(1, true);
      return (
        !p.live.size &&
        !p.packs.size &&
        !p.cells.size &&
        !demo.quests.npcs.some((n) => n.database) &&
        !demo.animals.some((a) => a.database)
      );
    }),
  );
  assert.deepEqual(errors, []);
  console.log('PASS: streamed world residents and wildlife');
} finally {
  await browser?.close();
  server.close();
}
