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
    console.error(e);
    errors.push(e.message);
  });
  page.on('console', (m) => {
    if (m.type() === 'error') {
      console.error(m.text().slice(0, 400));
      errors.push(m.text());
    }
  });
  const wait = (fn, timeout = 14000) => page.waitForFunction(fn, null, { timeout });
  const shot = (n) => page.screenshot({ path: '.cache/' + n + '.jpg', quality: 94 });
  const key = (k) => page.keyboard.press(k);
  const row = (id) => page.locator('.job[data-kind=' + id + ']').click({ timeout: 3000 });
  const act = () => page.locator('#questAction').click({ timeout: 3800 });
  const talk = async (id) => {
    await row(id);
    await wait(() => !document.getElementById('quest').hidden, 7300);
  };

  try {
    await page.goto('http://127.0.0.1:' + server.address().port + '/?test');
    await page.waitForFunction(() => window.demo, null, { timeout: 30000 });
    const rewardCount = () =>
      page.evaluate(() => demo.equipment.state.bag.find((s) => s?.id === 'frostmourne')?.n ?? 0);
    const warden = '.job[data-kind=warden]';
    assert.equal(await page.locator(warden).count(), 0);
    await page.evaluate(() => {
      demo.equipment.state.level = 4;
      demo.equipment.state.xp = 249;
      demo.quests.kill({ kind: 'wolf', name: '森林狼' });
    });
    await wait(() => demo.equipment.state.level === 5);
    assert.equal(await page.locator(warden).count(), 1);
    await talk('warden');
    await shot('frost-quest');
    await act();
    await page.evaluate(() => {
      demo.quests.kill({ kind: 'boar' });
      demo.quests.kill({ kind: 'wolf' });
      demo.quests.kill({ kind: 'wolf' });
    });
    await page.reload();
    await wait(() => window.demo);
    assert.equal(await page.evaluate(() => demo.equipment.state.journal.warden.count), 2);
    await page.evaluate(() => {
      const a = demo.animals.find((a) => a.kind === 'wolf');
      a.hp = 1;
      a.dest = null;
      a.timer = 99;
      a.mesh.position.copy(demo.human.mesh.position);
      a.mesh.position.x += 1.8;
      a.home.copy(a.mesh.position);
    });
    await row('warden');
    await key('f');
    await wait(() => demo.equipment.state.journal.warden.count === 3);
    await talk('warden');
    await page.evaluate(() => {
      for (const [i, e] of demo.equipment.state.bag.entries())
        if (!e) demo.equipment.state.bag[i] = { id: 'bread', n: 1 };
    });
    await act();
    assert.equal(await rewardCount(), 0);
    assert.equal(await page.evaluate(() => demo.equipment.state.journal.warden.done), false);
    await page.evaluate(() => {
      demo.equipment.state.bag = demo.equipment.state.bag.map((s) => (s?.id === 'bread' ? null : s));
    });
    await act();
    assert.equal(await rewardCount(), 1);
    assert.equal(await page.locator(warden).count(), 0);
    await key('Home');
    await key('b');
    await page.locator('#bagSlots [data-item=frostmourne]').click({ button: 'right' });
    await key('b');
    await key('c');
    await wait(
      () => demo.human.gear.main === 'frostmourne' && demo.human.gearFX.sources.every((s) => s.live.length),
    );
    await page.mouse.move(690, 310);
    await page.waitForTimeout(500);
    await shot('frost-equipped');
    await key('c');
    await key('h');
    const check = async () =>
      page.evaluate(() => {
        const { human } = demo;
        const sword = human.mesh.getObjectByName('slot1');
        return [
          sword.isSkinnedMesh,
          sword.parent.name,
          sword.material.length,
          human.gearFX.sources.map((s) => s.live.length),
          human.gearFX.sources.every((s) => s.owner === sword),
          Array.from(sword.matrixWorld.elements),
        ];
      });
    const first = await check();
    assert.deepEqual(first.slice(0, 3), [true, 'b205', 6]);
    assert.equal(first[3].length, 7);
    assert(first[4]);
    // Check the actual emitter matrices after the engine's M2 axis conversion.
    // The three mist sources must accelerate parallel to the blade and stay
    // attached even while the character rotates the weapon.
    const mistDirections = () =>
      page.evaluate(() => {
        const { human } = demo;
        const sword = human.mesh.getObjectByName('slot1');
        const axis = sword.position.clone().set(1, 0, 0).transformDirection(sword.matrixWorld);
        return human.gearFX.sources
          .filter((s) => s.owner === sword && [8, 10, 12].includes(s.e.bone))
          .map(({ e, matrix }) => {
            if (!e.local || e.follow) return false;
            const direction = axis.clone().fromArray(e.gravity).transformDirection(matrix);
            const end = e.position[0] + Math.hypot(...e.gravity) * e.life ** 2 * 0.5;
            return direction.dot(axis) > 0.999 && Math.abs(end - 1.58) < 0.01;
          });
      });
    assert.deepEqual(await mistDirections(), [true, true, true]);
    const closeup = async () =>
      page.evaluate(() => {
        const { human, renderer, scene, cam } = demo;
        const p = human.mesh.position.clone();
        const yaw = human.mesh.rotation.z - 1.0;
        cam.position.set(p.x + Math.cos(yaw) * 3.5, p.y + Math.sin(yaw) * 3.5, p.z + 1.28);
        cam.lookAt(p.x, p.y, p.z + 1.04);
        renderer.render(scene, cam);
        return renderer.domElement.toDataURL('image/jpeg', 0.97).split(',')[1];
      });
    const { writeFileSync } = await import('node:fs');
    writeFileSync('.cache/frost-sword.jpg', Buffer.from(await closeup(), 'base64'));
    await page.evaluate(() => {
      const a = demo.animals[0];
      a.timer = 120;
      a.dest = null;
      a.mesh.position.copy(demo.human.mesh.position);
      a.mesh.position.x += 1.7;
      a.home.copy(a.mesh.position);
      a.hp = a.maxHp = 250;
      demo.combat.attack(a);
    });
    await wait(() => demo.human.animation === 18);
    assert(
      await page.evaluate(
        () => demo.human.gear.off === null && demo.equipment.state.bag.some((s) => s?.id === 'shield'),
      ),
    );
    await page.waitForTimeout(300);
    const second = await check();
    assert.notDeepEqual(first[5], second[5]);
    assert.deepEqual(await mistDirections(), [true, true, true]);
    assert(second[3].every((n) => n > 0));
    writeFileSync('.cache/frost-swing.jpg', Buffer.from(await closeup(), 'base64'));
    console.log('Weapon sources', second[3]);
    await page.reload();
    await wait(() => window.demo);
    assert(
      await page.evaluate(
        () => demo.human.gear.main === 'frostmourne' && demo.equipment.state.journal.warden.done,
      ),
    );
    await key('c');
    await page.locator('#sheet [data-slot=main]').click({ button: 'right' });
    await wait(() => demo.human.gearFX.sources.every((s) => !s.live.length));
    assert.equal(await rewardCount(), 1);
    assert.deepEqual(errors, []);
    console.log(
      'PASS: level 5, quest gate, real kill, full bag, sword, attached particles, reload, removal',
    );
  } catch (e) {
    await shot('frost-error');
    console.log(
      await page.evaluate(() => [
        window.demo?.equipment.state.journal,
        window.demo?.human.mesh.position,
        window.demo?.human.gear,
        document.getElementById('notice').innerText,
      ]),
    );
    throw e;
  }
} finally {
  await browser?.close();
  server.close();
}
