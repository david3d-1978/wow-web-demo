import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { python } from '../python.mjs';

process.env.PORT = '0';
const { server } = await import('../server.mjs');
const service = spawn(python, ['-B', 'asset_browser.py', '--port', '0'], {
  windowsHide: true,
  stdio: ['ignore', 'pipe', 'inherit'],
});
let browser, page;
try {
  const [line] = await once(service.stdout, 'data');
  const base = line.toString().match(/http:\/\/127\.0\.0\.1:\d+\//)[0];
  browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--enable-unsafe-swiftshader'],
  });
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.log(e.stack);
  });
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') console.log(m.text().slice(0, 145));
  });
  page.on('requestfailed', (r) => {
    if (r.failure()?.errorText !== 'net::ERR_ABORTED') errors.push([r.failure()?.errorText, r.url()]);
  });
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push([r.status(), r.url()]);
  });
  page.setDefaultTimeout(60000);
  const wait = (fn) => page.waitForFunction(fn);
  const key = (k) => page.keyboard.press(k);
  const click = (s) => page.locator(s).first().click();

  await page.addInitScript(() => {
    window.pans = [];
    const make = AudioContext.prototype.createPanner;
    AudioContext.prototype.createPanner = function () {
      const pan = make.call(this);
      window.pans.push(pan);
      return pan;
    };
  });
  await page.goto(base + 'resources#3978441');
  await click('[data-cue="attack"]');
  await wait(() => window.pans.length > 0);
  for (const event of ['hurt', 'death', 'step']) {
    const n = await page.evaluate(() => window.pans.length);
    await click('[data-cue="' + event + '"]');
    await page.waitForFunction((n) => window.pans.length > n, n);
  }
  console.log('PASS: creature preview');
  // Probe real WMO collision packets and render only the wet return. All
  // measurements use synthetic impulses, independent of speaker volume.
  const rooms = await page.evaluate(async () => {
    const { prepareWalk } = await import('/walk.js');
    const { acoustics, enclosure } = await import('/engine/animation/acoustics.js');
    const result = [];
    for (const [fid, x, y, z] of [
      [106851, 17, -2.5, 0.4],
      [113992, -31, 0, -9.3],
      [108483, 275, -130, 31],
    ]) {
      const packet = await (await fetch('/api/model?id=' + fid)).arrayBuffer();
      const size = new DataView(packet).getUint32(0, true);
      const data = JSON.parse(new TextDecoder().decode(new Uint8Array(packet, 4, size)));
      const bytes = packet.slice(size + 4);
      const { world, spawn } = prepareWalk(data, {
        f32: (ref) => new Float32Array(bytes, ...ref),
        u16: (ref) => new Uint16Array(bytes, ...ref)
      });
      const pos = spawn.clone().set(x, y, z);
      const kind = enclosure(world, pos, fid);
      const ctx = new OfflineAudioContext(2, 96000, 48000);
      const response = acoustics(ctx, ctx.destination);
      response.listen(kind, world, pos, false);
      const probe = (at) => {
        const node = { at, event: 'greet', volume: 1, filter: ctx.createBiquadFilter(), gain: ctx.createGain() };
        response.sample(node, true);
        return [node.blocked, node.level, node.high];
      };
      const wall = probe(pos.clone().setY(y - 5));
      const door = probe(pos.clone().setX(x + 5));
      const impulse = ctx.createBufferSource();
      impulse.buffer = ctx.createBuffer(1, 128, 48000);
      impulse.buffer.getChannelData(0)[0] = 1;
      impulse.connect(response.send);
      impulse.start(0.8);
      const wave = (await ctx.startRendering()).getChannelData(0);
      const energy = (a, b) =>
        wave.slice((a + 0.8) * 48000, (b + 0.8) * 48000).reduce((s, v) => s + v * v, 0);
      result.push({
        fid, kind, wall, door,
        early: energy(0.01, 0.1),
        echo: energy(0.17, 0.19),
        tail: energy(0.3, 1),
      });
      response.close();
    }
    return result;
  });
  console.log('WMO acoustics', rooms);
  const [inn, hall, mine] = rooms;
  assert.deepEqual(rooms.map((r) => r.kind), ['inn', 'hall', 'mine']);
  assert(inn.wall[0] && !inn.door[0] && inn.wall[1] < inn.door[1] && inn.wall[2] < inn.door[2]);
  assert(inn.early > 0 && hall.tail > inn.tail && mine.echo > hall.echo);

  // Place an Elwynn campfire four yards to the right using a WMO parent
  // transform, reverse the listener, and move beyond its 19-yard radius.
  const panTest = await page.evaluate(async () => {
    const { spatialAudio, soundProps } = await import('/engine/animation/spatial.js');
    const { placement } = await import('/engine/rendering/renderer.js');
    const T = await import('/three/three.module.js');
    const loc = [1, 0, 0, 0, 0, 0, 1, 1, 3, 0, 0, 0, 0, 0, 1];
    const props = soundProps({ 189705: { placements: [loc] } }, placement);
    const task = new AbortController();
    const mixer = spatialAudio({
      signal: task.signal,
      decor: { placements: [[189705, ...props[0].slice(1, 4)]] },
    });
    const cam = new T.PerspectiveCamera(),
      p = new T.Vector3();
    const tick = async (n) => {
      for (let i = 0; i < n; i++) {
        mixer.update(cam, p);
        await new Promise((r) => setTimeout(r, 110));
      }
    };
    try {
      await tick(10);
      const pan = window.pans.at(-1),
        right = pan.positionX.value;
      cam.rotation.y = Math.PI;
      await tick(4);
      const left = pan.positionX.value;
      p.x = 40;
      await tick(6);
      return { right, left, limit: pan.maxDistance, live: mixer.stats.count };
    } finally {
      task.abort();
    }
  });
  console.log('Campfire', panTest);
  assert(panTest.right > 3 && panTest.left < -3 && panTest.limit === 19 && panTest.live === 0);
  const profiles = await (await page.request.get(base + 'api/voices?keys=d1291_d503_d1985_d384')).json();
  assert(profiles.d1291.greet.length && profiles.d1291.bye.length);
  assert.notDeepEqual(profiles.d1985.greet, profiles.d1291.greet);
  assert(profiles.d503.attack.length && profiles.d503.hurt.length && profiles.d503.death.length);
  const sites = await (await page.request.get(base + 'api/sites?wdt=775971&col=30&row=48')).json();
  assert(sites.length > 0 && sites.length <= 128);
  console.log('Stormwind emitters', sites.length);
  await page.goto('http://127.0.0.1:' + server.address().port + '/?test');
  await wait(() => window.demo?.world?.spatial);
  await key('Shift');
  await wait(() => demo.world.spatial.stats.loops.includes('wind'));
  await page.evaluate(() => demo.human.mesh.position.set(-5, -27.5, 1.97));
  await wait(() => demo.world.spatial.stats.room === 'inn' && demo.world.spatial.stats.indoorMix > 0.94);
  await wait(() => demo.world.spatial.stats.sources.some((s) => s.event === 'wind' && s.level < 0.016));
  await page.evaluate(() => demo.human.mesh.position.set(-9, 12, 2));
  await wait(() => demo.world.spatial.stats.room === 'outside' && !demo.world.spatial.stats.reflections);
  await wait(() => demo.world.spatial.stats.sources.some((s) => s.event === 'wind' && s.level > 0.05));
  await page.evaluate(() => {
    const { human, quests } = demo;
    const npc = quests.npcs.find((n) => n.kind === 'farmer');
    human.mesh.position.copy(npc.mesh.position);
    human.mesh.position.x += 1.4;
    quests.talk(npc);
  });
  const event = (type) =>
    page.waitForFunction((type) => demo.world.spatial.stats.history.some((h) => h.event === type), type, {
      timeout: 16000,
    });
  await event('greet');
  await page.evaluate(() => demo.quests.cancel());
  await event('bye');
  await page.evaluate(() => {
    const { human, combat, animals } = demo;
    const wolf = animals.find((a) => a.kind === 'wolf');
    wolf.mesh.position.copy(human.mesh.position);
    wolf.mesh.position.x += 1.5;
    wolf.home.copy(wolf.mesh.position);
    wolf.hp = 100;
    combat.attack(wolf);
    combat.provoke(wolf);
  });
  await event('attack');
  await event('hurt');
  await page.evaluate(() => {
    const a = demo.combat.enemy;
    if (a) a.affliction = { timer: 0, ticks: 1, damage: 5000, name: 'test' };
  });
  await event('death');
  const stats = await page.evaluate(() => demo.world.spatial.stats);
  console.log(stats);
  assert(stats.bytes <= 10 * 1024 ** 2 && stats.count <= 14 && stats.tiles <= 4);
  assert(
    await page.evaluate(() =>
      window.pans.some(
        (p) => Math.abs(p.positionX.value) > 0.1 && p.rolloffFactor > 0 && p.maxDistance <= 70,
      ),
    ),
  );
  await page.evaluate(() => document.querySelector('#mute').click());
  await wait(() => !demo.world.spatial.stats.active && !demo.world.spatial.stats.count);
  assert.deepEqual(errors, []);
  console.log('PASS: greetings, farewell, combat, distance, budget, mute');
} finally {
  if (page)
    console.log(
      await page
        .evaluate(() => [
          location.href,
          document.querySelector('#message')?.textContent,
          window.demo?.world.spatial.stats,
        ])
        .catch(() => []),
    );
  await browser?.close();
  service.kill();
  server.close();
}
