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
  const key = (k) => page.keyboard.press(k);
  const click = (sel, button = 'left') => page.locator(sel).first().click({ button, timeout: 8000 });

  const tracks = [];
  page.on('request', (req) => {
    if (req.url().includes('/data/music-')) tracks.push(req.url().split('/').pop());
  });
  await page.goto('http://127.0.0.1:' + server.address().port + '/?test');
  await page.waitForFunction(() => window.demo, null, { timeout: 60000 });
  await key('Shift');
  const playing = async (zone) => {
    await page.waitForFunction(
      (name) => {
        const { music } = demo;
        return (
          music.zone === name &&
          music.audio?.currentTime > 0 &&
          !music.audio.paused &&
          music.audio.volume > 0.01
        );
      },
      zone,
      { timeout: 25000 },
    );
    console.log(zone, tracks.at(-1));
  };
  const move = (x, y, z) => page.evaluate(([x, y, z]) => demo.human.mesh.position.set(x, y, z), [x, y, z]);
  const forest = await page.evaluate(() =>
    new Date().getHours() < 6 || new Date().getHours() >= 20 ? 'forestNight' : 'forestDay',
  );
  await playing(forest);
  assert.equal(new Set(tracks).size, 1);
  assert.deepEqual(
    await page.evaluate(async () => {
      const { musicZone } = await import('./music.js');
      const { world, human, mine } = demo;
      const p = { x: -5, y: -27.5, z: 1.97 };
      const probe = { mesh: { position: p } };
      return [
        musicZone(world, human, mine, 5),
        musicZone(world, human, mine, 6),
        musicZone(world, human, mine, 20),
        musicZone(world, probe, mine, 12),
        musicZone(world, { ...probe, flying: true }, mine, 12),
        musicZone(world, { ...probe, airborne: true }, mine, 12),
        musicZone(world, { mesh: { position: { ...p, z: 25 } } }, mine, 12),
        musicZone(world, human, { active: true }, 12),
        musicZone(world, { mesh: { position: { x: 8000, y: 8000, z: 0 } } }, mine, 12),
      ];
    }),
    [
      'forestNight',
      'forestDay',
      'forestNight',
      'inn',
      'forestDay',
      'forestDay',
      'forestDay',
      'deadmines',
      null,
    ],
  );
  await key('Control+m');
  await wait(() => demo.music.audio.paused);
  await key('/');
  await click('#musicToggle');
  await page.locator('#musicVolume').fill('18');
  await wait(() => demo.equipment.state.music?.volume === 18 && demo.music.audio.volume === 0.18);
  await click('#close');
  await page.evaluate(() => {
    window.firstTrack = demo.music.audio;
  });
  await move(-5, -27.5, 1.97);
  await playing('inn');
  await wait(() => firstTrack.paused && !firstTrack.hasAttribute('src'));
  // Let the MP3 end naturally. The worker serves whole files, not byte ranges.
  await page.evaluate(() => {
    demo.music.audio.playbackRate = 16;
  });
  await wait(() => demo.music.audio.src.endsWith('music-53749.mp3') && demo.music.audio.currentTime > 0);
  await move(-25, 1, 2);
  await playing(forest);
  await move(480, 550, 42);
  await page.waitForFunction(
    () => demo.world.stream.active.has('30,48') && !demo.world.stream.loading,
    null,
    { timeout: 90000 },
  );
  await playing('stormwind');
  assert.equal(tracks.at(-1), 'music-53211.mp3');
  await move(595, 616, 42.91);
  await playing('inn');
  assert.match(tracks.at(-1),/^music-537(48|49|5[0-3])[.]mp3$/);
  await move(480, 550, 42);
  await playing('stormwind');
  assert.equal(tracks.at(-1), 'music-53205.mp3');
  await move(-1079.8, 980, 2);
  const travel = (fn) => page.waitForFunction(fn, null, { timeout: 90000 });
  await travel(() => demo.world.stream.ready(demo.human.mesh.position, 100));
  await playing(forest.replace('forest', 'westfall'));
  await move(-1610, 1468, -11.75);
  await travel(() => demo.world.stream.ready(demo.human.mesh.position, 100) && demo.mine.passage.shown);
  await playing('tunnel');
  await key('Control+m');
  await wait(() => demo.music.audio.paused);
  const count = tracks.length;
  await page.reload();
  await travel(() => window.demo && demo.music.zone);
  assert.equal(tracks.length, count);
  assert.deepEqual(await page.evaluate(() => demo.equipment.state.music), { enabled: false, volume: 18 });
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  server.close();
}
