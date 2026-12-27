import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { python } from '../python.mjs';

import { existsSync } from 'node:fs';
if (!existsSync('.cache/world.sqlite3')) {
  console.log('SKIP: optional world index is absent');
  process.exit(0);
}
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
  const shot = (tag) => page.screenshot({ path: '.cache/travel-' + tag + '.jpg', quality: 90 });
  const mode = async (m) =>
    page.waitForFunction((m) => document.querySelector('#travelBar').dataset.mode === m, m);
  const active = async (id) =>
    page.waitForFunction((id) => document.querySelector('#travelBar').dataset.mount === id, id);
  const sounds = new Set();
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (url.pathname === '/api/audio') sounds.add(Number(url.searchParams.get('id')));
  });
  await page.addInitScript(() => {
    const start = AudioBufferSourceNode.prototype.start;
    window.played = [];
    AudioBufferSourceNode.prototype.start = function (...args) {
      start.apply(this, args);
      if (this.buffer?.duration > 0) window.played.push(this.buffer.duration);
    };
  });
  async function visit(tag, tile, expected, count) {
    await click('#places [data-id="' + tile + '"]');
    await page.waitForFunction((tile) => location.hash === '#' + tile, tile);
    await active('swiftHorse');
    await page.waitForFunction(
      ({ expected, count }) => {
        const el = document.querySelector('#residents');
        return el.children.length >= count && new RegExp(expected, 'i').test(el.textContent);
      },
      { expected, count },
    );
    const info = await page.evaluate(() => ({
      stats: document.querySelector('#tourSource').title,
      tiles: document.querySelector('#flightStats').textContent,
      where: document.querySelector('#sub').innerText,
      actors: [...document.querySelectorAll('#residents span')].map((n) => [
        n.textContent,
        n.dataset.guid,
        n.dataset.route || 0,
      ]),
    }));
    console.log(tag, info);
    assert(info.actors.length <= 16 && info.actors.every((a) => a[1]));
    assert.equal(new Set(info.actors.map((a) => a[1])).size, info.actors.length);
    assert.match(info.stats, /Map 0 · [1-4] \/ 4/);
    assert(parseInt(info.tiles) <= 4);
    await shot(tag);
  }
  const profile = async (id) => (await page.request.get(base + 'api/ride-sound?display=' + id)).json();
  const { cues: horse } = await profile(85069);
  const { cues: bird } = await profile(17697);
  const heard = (ids) => ids.some((id) => sounds.has(id));
  await page.goto(base + 'maps#777832');
  await click('#spatialToggle'); // Isolate mount playback counters from environmental sounds.
  await click('#travelWalk');
  await mode('walk');
  await key('1');
  await active('swiftHorse');
  await visit('elwynn', 777832, '暴风城卫兵|Stormwind Guard|艾玛|Innkeeper|鸡|Chicken', 7);
  await wait(() => window.played.length > 0);
  assert(heard(horse.call));
  await key('z');
  await wait(() => window.played.length >= 2);
  assert(heard(horse.fd1));
  await page.keyboard.down('w');
  await wait(() => window.played.length >= 4);
  await page.keyboard.up('w');
  assert(heard([...horse.dirt, ...horse.stone, ...horse.wood]));
  await click('#rideSound');
  const muted = await page.evaluate(() => window.played.length);
  const matching = page.waitForResponse((r) => r.url().includes('/api/ride-sound?display=17697&') && r.ok());
  await key('2');
  await active('ride-129-17697');
  await matching;
  assert.equal(await page.evaluate(() => window.played.length), muted);
  await click('#rideSound');
  await page.keyboard.down('Space');
  await wait(() => document.querySelector('#travelBar').dataset.state === 'fly');
  await wait(() => Number(document.querySelector('#sub').innerText.match(/高度 ([-0-9]+)/)?.[1]) > 130);
  await page.keyboard.up('Space');
  await wait(() => !document.querySelector('#residents').children.length);
  assert.match(await page.locator('#tourSource').getAttribute('title'), /0 M2 · 0.0 MiB/);
  assert(heard(bird.jump) && heard(bird.wing));
  await click('#travelLeave');
  await wait(() => document.querySelector('#travelBar').dataset.state === 'ride');
  await wait(() => document.querySelector('#residents').children.length >= 3);
  assert(heard(bird.land));
  console.log('Sound cues', [...sounds], 'played', await page.evaluate(() => window.played.length));
  await click('#tourPeople');
  assert.equal(await page.locator('#residents span').count(), 0);
  await click('#tourPeople');
  await wait(() => document.querySelector('#residents').children.length >= 3);
  await key('1');
  await active('swiftHorse');
  await visit('stormwind', 777627, '加林纳|德玛利|Gallina|Demal|暴风城卫兵|Stormwind Guard', 10);
  await visit('westfall', 777447, '河爪|Riverpaw', 5);
  await visit('sentinel', 777442, '西部荒野木匠|Westfall Woodworker|伐木工|Lumberjack', 6);
  // Keep the camera fixed. At least one visible route must actually move.
  await wait(() => document.querySelector('#residents [data-route]:not([hidden])'));
  const first = await page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll('#residents [data-route]:not([hidden])')].map((n) => [
        n.dataset.guid,
        parseFloat(n.style.left),
      ]),
    ),
  );
  await page.waitForFunction(
    (first) =>
      [...document.querySelectorAll('#residents [data-route]:not([hidden])')].some(
        (n) => Math.abs(parseFloat(n.style.left) - first[n.dataset.guid]) > 0.25,
      ),
    first,
    { timeout: 15000 },
  );
  await click('#travelFree');
  await mode('free');
  assert.equal(await page.locator('#residents span').count(), 0);
  assert(await page.isHidden('#tourPanel'));
  assert.deepEqual(errors, []);
  console.log('PASS: map NPCs, creatures, routes, mounting, sound playback, altitude culling and cleanup');
} finally {
  if (page) {
    console.log(
      await page
        .evaluate(() =>
          ['message', 'toast', 'sub', 'residents'].map((id) =>
            document.getElementById(id)?.textContent.slice(0, 150),
          ),
        )
        .catch(() => []),
    );
    await page.screenshot({ path: '.cache/population-last.jpg' }).catch(() => {});
  }
  await browser?.close();
  service.kill();
}
