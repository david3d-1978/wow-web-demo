import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { python } from '../python.mjs';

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
  await page.addInitScript(() => {
    const create = AudioContext.prototype.createDelay;
    window.delays = [];
    AudioContext.prototype.createDelay = function (...args) {
      const node = create.apply(this, args);
      window.delays.push(node);
      return node;
    };
    const Original = Audio;
    window.tracks = [];
    window.Audio = class extends Original {
      constructor(...args) {
        super(...args);
        window.tracks.push(this);
      }
    };
  });
  const playing = async (zone) => {
    await page.waitForFunction(
      (zone) =>
        document.querySelector('#musicToggle')?.dataset.zone === zone &&
        window.tracks.some(
          (a) => a.currentTime > 0 && !a.loop && !a.paused && a.volume > 0 && a.src.includes('/api/audio'),
        ),
      zone,
    );
    console.log(
      zone,
      await page.evaluate(() => window.tracks.map((a) => a.getAttribute('src')).filter(Boolean)),
    );
  };
  await page.goto(base);
  await page.evaluate(() =>
    localStorage.setItem(
      'casc-last-view',
      JSON.stringify({
        walk: true,
        id: 777832,
        map: 775971,
        position: [-0.45, -25.99, 1.97],
        yaw: 1.4486,
        pitch: -0.18,
      }),
    ),
  );
  await page.goto(base + 'maps');
  await mode('walk');
  await key('Shift');
  await playing('inn');
  await wait(() => window.tracks.some((a) => a.src.endsWith('id=53748') && a.currentTime > 0));
  await wait(() => window.tracks.some((a) => a.loop && a.src.endsWith('id=537422') && a.currentTime > 0));
  await wait(() => window.delays.some(node => Math.abs(node.delayTime.value - 0.176) < 0.001));
  await shot('inn-music');
  await key('Control+m');
  await wait(() => window.tracks.every((a) => a.loop || a.paused));
  await key('Control+m');
  await playing('inn');
  await page.keyboard.down('w');
  try {
    await page.waitForFunction(() => document.querySelector('#musicToggle').dataset.zone === '1', null, {
      timeout: 8500,
    });
  } finally {
    await page.keyboard.up('w');
  }
  await playing('1');
  await wait(() => window.tracks.filter((a) => !a.loop && a.hasAttribute('src')).length === 1);
  await wait(() => window.tracks.some((a) => a.loop && /id=(539108|539131)$/.test(a.src) && !a.paused));
  await click('#spatialToggle');
  await wait(() => window.tracks.every((a) => !a.loop || !a.hasAttribute('src')));
  await playing('1');
  await click('#spatialToggle');
  await click('#places [data-id="777627"]');
  await playing('13');
  await click('#places [data-id="777447"]');
  await wait(
    () =>
      location.hash === '#777447' &&
      document.querySelector('#musicToggle').dataset.zone !== '13' &&
      window.tracks.some((a) => !a.loop && !a.paused && a.currentTime > 0),
  );
  await click('#musicToggle');
  await page.reload();
  await mode('walk');
  await wait(() => document.querySelector('#musicToggle').getAttribute('aria-pressed') === 'false');
  assert(await page.evaluate(() => window.tracks.every((a) => a.loop || a.paused)));
  assert.deepEqual(errors, []);
  console.log('PASS: indoor playback, walking outside, city and Westfall music, mute and release');
} finally {
  if (page) {
    console.log(
      await page
        .evaluate(() => [
          document.querySelector('#musicToggle')?.outerHTML,
          document.querySelector('#sub')?.innerText,
          localStorage.getItem('casc-last-view'),
        ])
        .catch(() => []),
    );
    await page.screenshot({ path: '.cache/music-last.jpg' }).catch(() => {});
  }
  await browser?.close();
  service.kill();
}
