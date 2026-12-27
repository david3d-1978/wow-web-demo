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
  const active = async (id) =>
    page.waitForFunction((id) => document.querySelector('#travelBar').dataset.mount === id, id);
  await page.goto(base + 'collections?raid=939&main=blade&off=lion#514089?mount=38046');
  await wait(() => !document.querySelector('#ride').hidden && document.querySelector('#message').hidden);
  const preview = page.waitForResponse(r=>r.url().includes('/api/audio?id=599747')&&r.ok());
  await click('#previewSound');
  await preview;
  await click('#previewSound');
  await click('#mapRide');
  await mode('ride');
  await active('ride-417-38046');
  await wait(() => document.querySelector('#message').hidden);
  await shot('map');
  assert.equal(await page.locator('#travelSlots button').first().getAttribute('data-ride-key'),'swiftHorse');
  console.log('Map ride');
  await page.keyboard.down('Space');
  await wait(() => document.querySelector('#travelBar').dataset.state === 'fly');
  await wait(() => Number(document.querySelector('#sub').innerText.match(/高度 ([-0-9]+)/)?.[1]) > 105);
  await page.keyboard.up('Space');
  await page.keyboard.down('w');
  await wait(() => document.querySelector('#sub').innerText.includes('32, 49'));
  console.log('Crossed', await page.innerText('#sub'), await page.innerText('#flightStats'));
  assert(parseInt(await page.innerText('#flightStats')) <= 4);
  await page.keyboard.up('w');
  await shot('fly');
  await wait(() => {
    const v = JSON.parse(localStorage.getItem('casc-last-view'));
    return v?.air && v.id !== 777832;
  });
  await key('h');
  assert(await page.locator('body').evaluate((b) => b.classList.contains('travelClean')));
  await key('h');
  await page.reload();
  await wait(() => document.querySelector('#travelBar').dataset.state === 'fly');
  await key('Home');
  await mode('walk');
  await key('3');
  await active('ride-417-38046');
  await page.keyboard.down('Space');
  await wait(() => document.querySelector('#travelBar').dataset.state === 'fly');
  await page.keyboard.up('Space');
  await click('#travelLeave');
  await wait(() => document.querySelector('#travelBar').dataset.state === 'ride');
  await key('3');
  await mode('walk');
  await key('j');
  await page.fill('#travelSearch', '白马');
  await page
    .locator('#travelList [data-ride-key="ride-8-2410"]')
    .dragTo(page.locator('#travelSlots button').first());
  await shot('picker');
  await key('Escape');
  await key('1');
  await active('ride-8-2410');
  await page.waitForTimeout(1500);
  await shot('horse');
  await click('#travelFree');
  await mode('free');
  await click('#travelWalk');
  await mode('walk');
  await key('4');
  await active('ride-1744-112642');
  await page.waitForTimeout(2000);
  await page.reload();
  await active('ride-1744-112642');
  assert.equal(
    await page.locator('#travelSlots button').first().getAttribute('data-ride-key'),
    'ride-8-2410',
  );
  console.log('Map restore');
  for (const [id, button] of [
    [106851, 'walk'],
    [113992, 'immersive'],
  ]) {
    await page.goto(base + 'resources#' + id);
    await click('#' + button);
    await mode('walk');
    await key('1');
    await active('ride-8-2410');
    await page.keyboard.down('w');
    await page.waitForTimeout(650);
    await page.keyboard.up('w');
    await shot('wmo-' + id);
    await key('1');
    await mode('walk');
    await click('#walkExit');
    await wait(() => document.querySelector('#travelBar').hidden);
    console.log('WMO', id);
  }
  await page.goto(base + 'sets.html?raid=939&role=0&race=human&sex=Male&main=blade&off=lion');
  await wait(() => document.querySelector('#setMapRide').href.includes('/maps?ride='));
  await wait(() => document.querySelector('#progress').hidden);
  await click('#setMapRide');
  await mode('ride');
  await shot('sets-map');
  assert(
    await page.evaluate(() => JSON.parse(sessionStorage.getItem('casc-dressing-room')).main === 'blade'),
  );
  await key('1');
  await active('ride-8-2410');
  await key('4');
  await active('ride-1744-112642');
  await key('4');
  await mode('walk');
  await click('#travelFree');
  await mode('free');
  assert.deepEqual(errors, []);
  console.log('PASS: collections, map riding, flight, slot assignment, restore, both WMO tours');
} finally {
  if (page) {
    console.log(
      await page
        .evaluate(() => [
          location.href,
          ...['message', 'toast', 'travelBar', 'sub'].map((id) =>
            document.getElementById(id)?.textContent.trim().slice(0, 100),
          ),
        ])
        .catch(() => []),
    );
    await page.screenshot({ path: '.cache/travel-last.jpg' }).catch(() => {});
  }
  await browser?.close();
  service.kill();
}
