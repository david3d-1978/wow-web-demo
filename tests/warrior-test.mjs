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
  const page = await browser.newPage({ viewport: { width: 1366, height: 800 } });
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
  await page.goto('http://127.0.0.1:' + server.address().port + '/?test');
  const wait = (fn) => page.waitForFunction(fn, null, { timeout: 6500 });
  await page.waitForFunction(() => window.demo, null, { timeout: 30000 });
  const shot = (name) => page.screenshot({ path: '.cache/' + name + '.jpg', quality: 94 });
  const press = (k) => page.keyboard.press(k);
  await page.evaluate(() => {
    const { animals, human, world } = demo;
    // One sparring target at charge range and one bystander inside Thunder Clap radius.
    for (const [i, a] of animals.slice(0, 7).entries()) {
      a.dest = null;
      a.timer = 60;
      const x = [-9, -6, 5, 6, 8, 12, 15][i],
        y = [-7, -5, -12, 0, -7, 3, 7][i];
      a.mesh.position.set(x, y, world.height(x, y));
      a.home.copy(a.mesh.position);
    }
    animals[0].hp = animals[0].maxHp = 200;
    window.historyClips = new Set();
    function trace() {
      historyClips.add(human.animation);
      // The short-lived trail can end while Chrome encodes the screenshot.
      // Record actual live particles on each frame, alongside the animation.
      window.strikeTrailSeen ||= world.effects.bursts.sources.some(
        (s) => s.spell.name === 'strike' && s.e.tail && s.live.length > 0,
      );
      requestAnimationFrame(trace);
    }
    trace();
  });
  const state = () =>
    page.evaluate(() => [
      demo.combat.audio.played,
      demo.human.rage,
      demo.human.hp,
      demo.human.animation,
      demo.animals.slice(0, 2).map((a) => [a.hp, a.hostile]),
      demo.combat.cooldowns,
      Array.from(historyClips),
    ]);
  await press('Tab');
  await press('3');
  await wait(() => document.getElementById('notice').innerText.includes('怒气不足'));
  await press('2');
  await wait(() => demo.combat.charging);
  await shot('charge');
  await wait(() => demo.animals[0].stunned > 0);
  console.log('charged', await state());
  assert.equal(await page.evaluate(() => demo.human.rage), 30);
  await press('2');
  await wait(() => document.getElementById('notice').innerText === '技能冷却中');
  await wait(() => demo.human.animation === 17);
  await wait(() => demo.human.rage >= 39);
  await press('3');
  await wait(() => demo.human.animation === 57);
  await shot('strike');
  await wait(() => demo.combat.audio.played.includes('strike'));
  await wait(() => window.strikeTrailSeen);
  await shot('strike-hit');
  console.log('strike', await state());
  await press('5');
  await wait(() => demo.human.animation === 24);
  await shot('block');
  await wait(() => demo.combat.audio.played.filter((k) => k === 'block').length >= 2);
  console.log('blocked', await state());
  await page.locator('#thunder').click();
  await page.mouse.move(40, 530);
  await wait(() => demo.human.animation === 654);
  await wait(() => demo.world.effects.spells.thunder.active);
  await shot('thunder');
  console.log('thunder', await state());
  assert(await page.evaluate(() => demo.animals.slice(0, 2).every((a) => a.slow > 0 && a.hp < a.maxHp)));
  const audio = await page.evaluate(async () => {
    const { audio } = demo.combat;
    const decoded = await Promise.all(Object.values(audio.buffers));
    return [audio.state, audio.played, decoded.map((b) => b?.duration)];
  });
  console.log('audio', audio);
  assert.equal(audio[0], 'running');
  assert(audio[2].length >= 6 && audio[2].every((t) => t > 0));
  for (const name of ['charge', 'impact', 'strike', 'block', 'thunder', 'sword'])
    assert(audio[1].includes(name));
  await page.locator('#mute').click();
  assert.equal(await page.locator('#mute').getAttribute('aria-pressed'), 'true');
  await wait(() => demo.human.animation === 26);
  await shot('ready');
  const mounts = await page.evaluate(() =>
    [0, 1].map((i) => {
      const { mesh } = demo.human,
        gear = mesh.getObjectByName('slot' + i);
      return [gear.parent.name, gear.getWorldPosition(mesh.position.clone()).distanceTo(mesh.position)];
    }),
  );
  console.log('mounts', mounts);
  assert(mounts.every(([name, d]) => d > 0.45 && d < 2.4));
  assert.deepEqual(errors, []);
  console.log('PASS: sword, shield, rage, charge, strike, block, thunder, cooldowns and audio');
} finally {
  await browser?.close();
  server.close();
}
