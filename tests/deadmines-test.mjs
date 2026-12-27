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

  const travel = (fn) => page.waitForFunction(fn, null, { timeout: 80000 });
  await page.evaluate(() => {
    const { equipment, quests, human } = demo;
    equipment.state.level = 10;
    Object.assign(equipment.state.gear, { main: 'saber', chest: 'plate', off: 'lion' });
    equipment.apply();
    quests.gain(0);
    human.hp = human.maxHp;
    human.mesh.position.set(-1079.8, 980, 2);
  });
  await travel(() => demo.quests.npcs.some((a) => a.kind === 'stoutmantle' && a.mesh.visible));
  await click('.job[data-kind=stoutmantle]');
  await wait(() => !document.querySelector('#quest').hidden);
  await shot('dm-quest');
  await click('#questAction');
  await click('.job[data-kind=stoutmantle]');
  await wait(() => !document.querySelector('#landmarkGuide').hidden);
  await page.evaluate(() => demo.human.mesh.position.set(-1610, 1468, -11.75));
  await travel(() => demo.world.stream.ready(demo.human.mesh.position, 100) && demo.mine.passage.shown);
  await wait(() => demo.human.mesh.position.z < -11.5);
  // The silo has a WMO floor below an ADT hole. A terrain height probe
  // used to pull the camera into the character's shoulders here.
  await page.evaluate(() => {
    const { human, world } = demo;
    human.mesh.position.set(-1645, 1438, world.floor(-1645, 1438, -21.8));
  });
  await wait(() => !document.querySelector('#siloExit').hidden);
  assert(
    await page.evaluate(() => {
      const { world, human, cam } = demo;
      const p = human.mesh.position;
      const focus = p.clone().setZ(p.z + 1.45);
      return (
        world.height.cut(p.x, p.y) &&
        p.z < world.height(p.x, p.y) - 5 &&
        (!human.mesh.visible || cam.position.distanceTo(focus) > 1.05)
      );
    }),
  );
  await click('#siloExit');
  await wait(() => document.querySelector('#siloExit').hidden);
  assert(await page.locator('#mineGate').isHidden());
  assert(
    await page.evaluate(() => {
      const save = JSON.parse(localStorage.getItem('goldshire.location.v1'));
      return (
        save.x === -1610 &&
        save.y === 1468 &&
        demo.human.mesh.visible &&
        demo.equipment.state.journal.stoutmantle.count === 0
      );
    }),
  );
  await page.waitForTimeout(600);
  await shot('dm-moonbrook');
  await travel(() => demo.world.stream.ready(demo.human.mesh.position, 180));
  // The outdoor path is covered by hideout-test. Stage this run immediately
  // in front of the portal, outside its automatic transfer radius.
  await page.evaluate(() => demo.human.mesh.position.set(-1748.15, 1616.81, -30.45));
  await wait(() => !document.querySelector('#mineGate').hidden);
  await click('#mineGate');
  await travel(() => demo.mine.active);
  await wait(() => demo.world.spatial.stats.room === 'mine' && demo.world.spatial.stats.reflections);
  await page.waitForTimeout(900);
  await shot('dm-start');
  console.log(
    await page.evaluate(() => [
      demo.human.mesh.position.toArray(),
      demo.mine.room,
      demo.mine.encounters.filter((e) => e.actor).length,
      demo.world.stream.active.size,
      demo.world.stream.instance.bytes,
      demo.renderer.info.render.calls,
    ]),
  );
  await key('m');
  await shot('dm-chart');
  await click('#mineLower');
  await shot('dm-cove');
  await key('m');
  try {
    assert(
      await page.evaluate(
        () => demo.world.stream.active.size === 0 && demo.mine.active && !demo.mounts.current,
      ),
    );
    assert(
      await page.evaluate(() => {
        const { mine, world } = demo;
        return (
          mine.events.gates.every(({ index, blocker, rig }) => {
            if (rig.animation !== 147) return false;
            const a = mine.route[index - 1].clone(),
              b = mine.route[index];
            const v = b.clone().sub(a).setZ(0);
            a.z += 1;
            return world.hit(a, v.clone().normalize(), v.length())?.object === blocker;
          }) && !mine.encounters.find((e) => e.kind === 'sneed').actor
        );
      }),
    );
    // Compress wall time by running fixed-size frames between browser paints.
    // Damage, rage, cooldowns, regeneration and mob movement use the game loop.
    await page.evaluate(() => {
      const nativeRAF = window.requestAnimationFrame.bind(window);
      const render = demo.renderer.render.bind(demo.renderer);
      let now = performance.now(),
        sub = 0;
      window.requestAnimationFrame = (cb) => {
        if (cb.name !== 'frame' || !demo.mine.active) return nativeRAF(cb);
        const run = () => {
          const { combat, human } = demo;
          if (combat.enemy && !human.lock && human.rage >= 15) {
            const id = demo.animals.filter((a) => a.hostile).length > 1 ? 'thunder' : 'strike';
            if (!combat.cooldowns[id]) combat.use({ id }, combat.enemy, true);
          }
          cb((now += 50));
        };
        sub = (sub + 1) % 10;
        return sub ? queueMicrotask(run) : nativeRAF(run);
      };
      demo.renderer.render = (...args) => {
        if (!sub || !demo.mine.active) render(...args);
      };
    });
    const list = await page.evaluate(() =>
      demo.mine.encounters.map(({ index, kind }) => ({ index, kind })),
    );
    for (const { index, kind } of list) {
      if (index === 92) {
        await page.evaluate(() => demo.human.mesh.position.copy(demo.mine.route[87]));
        await wait(() => !document.querySelector('#mineUse').hidden);
        await key('t');
        assert(
          await page.evaluate(
            () => demo.mine.events.gates.at(-1).detach != null && !demo.mine.events.done.has('blast'),
          ),
        );
        await page.evaluate(() =>
          demo.human.mesh.position.copy(demo.mine.events.powder.mesh.position).setY(4954),
        );
        await wait(() => !document.querySelector('#mineUse').hidden);
        await click('#mineUse', 'right');
        await wait(() => demo.mine.events.done.has('powder'));
        await page.evaluate(() => demo.human.mesh.position.copy(demo.mine.route[87]));
        await wait(() => !document.querySelector('#mineUse').hidden);
        await key('t');
        await wait(() => demo.mine.events.done.has('blast') && !demo.mine.events.gates.at(-1).detach);
        assert(await page.evaluate(() => demo.mine.encounters.find((e) => e.index === 92).actor.hostile));
      }
      if (kind !== 'sneed' && index !== 92)
        await page.evaluate((i) => {
          const { mine, human, world } = demo;
          const dest = mine.encounters.find((e) => e.index === i).at,
            prev = mine.route[i - 1];
          const p = human.mesh.position.copy(dest).lerp(prev, Math.min(1, 2.4 / dest.distanceTo(prev)));
          p.z = world.floor(p.x, p.y, p.z);
        }, index);
      const selector = { index, kind };
      await page.waitForFunction(
        ({ index, kind }) =>
          demo.mine.encounters.find((e) => e.index === index && e.kind === kind).actor?.hostile,
        selector,
        { timeout: 6500 },
      );
      await page.evaluate(({ index, kind }) => {
        window.current = demo.mine.encounters.find((e) => e.index === index && e.kind === kind);
        demo.combat.attack(current.actor);
      }, selector);
      if (kind === 'smite') {
        for (const phase of [1, 2]) {
          await page.waitForFunction((n) => window.current.actor?.phase === n, phase, { timeout: 10000 });
          assert.deepEqual(
            await page.evaluate(() =>
              window.current.actor.mounts.filter((m) => m.piece.visible).map((m) => m.item),
            ),
            phase === 1 ? ['axe', 'second'] : ['hammer'],
          );
          await shot('dm-smite' + phase);
        }
      }
      if (index === 137) {
        await wait(() => demo.mine.encounters.some((e) => e.summoned));
        await shot('dm-edwin');
      }
      await wait(() => !demo.combat.alive || window.current.dead);
      console.log(
        index,
        kind,
        ...(await page.evaluate(() => [Math.ceil(demo.human.hp), demo.human.maxHp, demo.human.power])),
      );
      assert(await page.evaluate(() => demo.combat.alive));
      if (kind === 'shredder') assert(await page.evaluate(() => !!demo.mine.events.gates[1].detach));
      if (['ogre', 'sneed', 'gilnid'].includes(kind)) {
        await page.waitForFunction((k) => !demo.mine.events.gates.find((g) => g.kind === k).detach, kind);
      }
      if (index !== 137) await wait(() => demo.human.hp >= demo.human.maxHp * 0.88 || demo.combat.inCombat);
    }
    await wait(() => demo.mine.cleared && !demo.combat.inCombat);
    assert(
      await page.evaluate(() => {
        const { events } = demo.mine;
        const loot = [...demo.equipment.pending].map((item) => item.id);
        return (
          [
            'goldBuckler',
            'buzzBlade',
            'fleckGloves',
            'smeltingPants',
            'smiteHammer',
            'tenderizer',
            'defiasBelt',
            'barb',
          ].every((id) => loot.includes(id)) &&
          events.gates.every((g) => !g.detach && g.rig.animation === (g.kind === 'blast' ? 150 : 148)) &&
          demo.world.stream.instance.spells.blast.serial > 0
        );
      }),
    );
    const walk = await page.evaluate(async () => {
      const { mine, human, world, combat, animals } = demo;
      const p = human.mesh.position;
      const route = mine.route;
      const path = [];
      for (let i = 1; i < route.length; i++) {
        const a = route[i - 1],
          b = route[i],
          steps = Math.ceil(Math.hypot(a.x - b.x, a.y - b.y) * 5);
        for (let j = 1; j <= steps; j++) path.push([i, a.clone().lerp(b, j / steps)]);
      }
      // Check the detour into the gunpowder room, including the slope back.
      const junction = route[83].clone().set(5035, 4974, -16);
      const branch = [route[83], junction, mine.events.powder.mesh.position, junction, route[83]];
      let side = branch[0].clone();
      for (const dest of branch.slice(1)) {
        const start = side.clone();
        const n = Math.ceil(start.distanceTo(dest) * 5);
        for (let j = 1; j <= n; j++) {
          const to = start.clone().lerp(dest, j / n);
          if (!world.move(side, to.x - side.x, to.y - side.y)) return ['powder room', side.toArray()];
          side.z = world.floor(side.x, side.y, side.z);
        }
      }
      let q = route[0].clone();
      for (const [i, dest] of path) {
        if (!world.move(q, dest.x - q.x, dest.y - q.y)) return ['blocked', i, q.toArray()];
        q.z = world.floor(q.x, q.y, q.z);
        if (Math.abs(q.z - dest.z) > 1.7) return ['floor', i, q.z, dest.z];
      }
      return [path.length, world.stream.instance.bytes];
    });
    console.log('Walk', walk);
    assert(walk[0] > 4000);
    await click('#mineExit');
    await wait(() => document.querySelector('#mineConfirm').open);
    await click('#mineStay');
    await page.evaluate(() =>
      demo.equipment.collect([...demo.equipment.pending].find((d) => d.id === 'barb')),
    );
    assert(await page.evaluate(() => demo.equipment.state.bag.some((s) => s?.id === 'barb')));
    await shot('dm-victory');
    await click('#mineExit');
    await click('#mineAbandon');
    await travel(() => !demo.mine.active && !demo.mine.loading && demo.mine.passage.shown);
    assert(
      await page.evaluate(
        () =>
          !demo.world.stream.instance &&
          !demo.mine.events &&
          !demo.combat.audio.buffers.hammer &&
          !demo.animals.some((a) => a.dungeon) &&
          !demo.combat.audio.buffers.edwinAggro &&
          demo.equipment.state.journal.stoutmantle.count === 1,
      ),
    );
    await page.evaluate(() => demo.human.mesh.position.set(-1079.8, 980, 2));
    await travel(() => demo.quests.npcs.some((a) => a.kind === 'stoutmantle' && a.mesh.visible));
    await wait(() => demo.human.mesh.position.z > 0);
    await click('.job[data-kind=stoutmantle]');
    await wait(() => !document.querySelector('#quest').hidden);
    await click('#questAction');
    assert(
      await page.evaluate(
        () =>
          demo.equipment.state.journal.stoutmantle.done &&
          demo.equipment.state.bag.some((s) => s?.id === 'militiaBlade'),
      ),
    );
    assert.deepEqual(errors, []);
    console.log('PASS: solo run, loot, exit and hand-in');
  } catch (e) {
    console.log(
      await page.evaluate(() => [
        demo.human.mesh.position.toArray(),
        demo.animals
          .filter((a) => a.dungeon)
          .map((a) => [a.kind, a.hp, a.hostile, a.mesh.position.distanceTo(demo.human.mesh.position)]),
      ]),
    );
    await shot('dm-fail');
    throw e;
  }
} finally {
  await browser?.close();
  server.close();
}
