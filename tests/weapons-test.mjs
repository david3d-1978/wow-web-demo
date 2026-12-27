import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chromium } from 'playwright-core';
import { python } from '../python.mjs';

let service, browser, page;
let base = process.env.CASC_BROWSER_URL;
try {
  if (!base) {
    service = spawn(python, ['-B', 'asset_browser.py', '--port', '0'], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    const [log] = await Promise.race([
      once(service.stdout, 'data'),
      once(service, 'exit').then(() => {
        throw Error('server failed');
      }),
    ]);
    base = log.toString().match(/http:\/\/127\.0\.0\.1:\d+\//)[0];
  }
  console.log(base);
  browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--enable-unsafe-swiftshader'],
  });
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.log(e.message);
  });
  page.on('console', (m) => {
    if (m.type() === 'error') {
      errors.push(m.text());
      console.log(m.text().slice(0, 240));
    }
  });

  const get = async (params) => {
    const response = await page.request.get(base + 'api/weapons', { params });
    assert.equal(response.status(), 200);
    return response.json();
  };
  const catalog = await get({});
  const { stats, size } = catalog;
  assert(stats.items > 10000 && stats.models > 1000 && stats.rows >= stats.items);
  assert.equal(catalog.items.length, size);
  const sword = (await get({ q: 'Thunderfury', kind: 'sword', quality: '5' })).items[0];
  const shield = (await get({ q: '骨火', kind: 'shield', quality: '4' })).items.find((i) => i.item === 1168);
  const axe = (await get({ q: '#49623' })).items[0];
  assert.equal(sword.item, 19019);
  assert.equal(shield.canMain, false);
  assert(axe.twoHand);
  assert.equal((await get({ q: '雷霆之怒' })).items[0].id, sword.id);
  assert.equal((await get({ q: 'Thunderfury', kind: 'shield' })).total, 0);
  assert.equal(
    (await get({ q: 'legendary' })).items.every((i) => i.quality === 5),
    true,
  );
  assert((await get({ q: String(sword.file) })).items.some((i) => i.id === sword.id));
  const variants = await get({ q: '128289' });
  assert(new Set(variants.items.filter((i) => i.item === 128289).map((i) => i.display)).size > 1);
  const bare = (await get({ page: Math.ceil(stats.rows / size) - 1 })).items.at(-1);
  assert(!bare.file);
  assert.equal((await page.request.get(base + 'api/weapon?key=' + bare.id)).status(), 422);

  const ready = () => page.waitForFunction(() => document.querySelector('#progress')?.hidden);
  const choose = async (item) => {
    await page.click('#weapons [data-id="' + item.id + '"]');
    await ready();
  };
  await page.goto(base + 'weapons');
  await ready();
  assert.equal(await page.locator('#weapons button').count(), size);
  await page.click('#next');
  await page.waitForFunction(() => document.querySelector('#pages').textContent.startsWith('2 /'));
  await page.fill('#query', 'Thunderfury');
  await page.selectOption('#kind', 'sword');
  await page.selectOption('#quality', '5');
  await page.waitForFunction(() => document.querySelectorAll('#weapons button').length === 1);
  await choose(sword);
  assert.equal(await page.locator('#files a[href="/resources#' + sword.file + '"]').count(), 1);
  await page.click('#language');
  assert.match(await page.innerText('#name'), /Thunderfury|雷霆之怒/);
  await page.click('#language');
  await page.click('#effects');
  assert.equal(await page.getAttribute('#effects', 'aria-pressed'), 'false');
  await page.click('#effects');
  await page.selectOption('#rideTier', '32');
  await ready();
  assert.equal(await page.inputValue('#mainHand'), sword.id);
  await page.selectOption('#action', '5');
  await page.fill('#query', '');
  await page.selectOption('#quality', '');
  await page.selectOption('#kind', '');
  await choose(shield);
  assert.equal(await page.inputValue('#offHand'), shield.id);
  const actors = [];
  page.on('request', (r) => {
    if (r.url().includes('/api/model?')) actors.push(r.url());
  });
  await choose(axe);
  assert.equal(await page.inputValue('#offHand'), '');
  assert(await page.isDisabled('#offHand'));
  await choose(shield);
  assert.equal(await page.inputValue('#mainHand'), '');
  await choose(sword);
  await page.click('#equipOff');
  await ready();
  assert.equal(await page.inputValue('#offHand'), sword.id);
  await page.evaluate(
    (ids) => ids.forEach((id) => document.querySelector('[data-id="' + id + '"]').click()),
    [axe.id, shield.id, sword.id],
  );
  await ready();
  assert.equal(actors.length, 0);
  assert.equal(await page.inputValue('#action'), '5');
  assert.equal(await page.inputValue('#offHand'), shield.id);
  assert.equal(await page.innerText('#note'), '');
  const suit = await page.inputValue('#rideQuality');
  await page.click('#tryRide');
  await page.waitForFunction(() => document.querySelector('#rideStatus')?.textContent.includes('91'));
  assert.equal(await page.inputValue('#mainHand'), sword.id);
  assert.equal(await page.inputValue('#offHand'), shield.id);
  assert.equal(await page.inputValue('#rideQuality'), suit);
  await page.click('#setsMode');
  await ready();
  assert.equal(await page.inputValue('#variant'), suit);
  assert.equal(await page.inputValue('#offHand'), shield.id);
  await page.click('#weaponsMode');
  await ready();
  assert.equal(await page.inputValue('#mainHand'), sword.id);
  assert.equal(await page.inputValue('#offHand'), shield.id);
  // A shared URL must reconstruct the hands without this tab's session.
  await page.evaluate(() => sessionStorage.removeItem('casc-dressing-room'));
  await page.goto(
    base + 'collections?raid=' + suit + '&main=' + sword.id + '&off=' + shield.id + '#514089?mount=38046',
  );
  await page.waitForFunction(() => document.querySelector('#rideStatus')?.textContent.includes('91'));
  assert.equal(await page.inputValue('#mainHand'), sword.id);
  assert.equal(await page.inputValue('#offHand'), shield.id);
  await page.goto(base + 'weapons#' + shield.id);
  await ready();
  assert.equal(await page.locator('#weapons button').count(), 1);
  assert.equal(await page.locator('#weapons button').getAttribute('data-id'), shield.id);
  const packet = async (path) => {
    const response = await page.request.get(base + 'api/' + path);
    assert.equal(response.status(), 200);
    const raw = await response.body();
    return JSON.parse(raw.toString('utf8', 4, 4 + raw.readUInt32LE()));
  };
  for (const [item, flag] of [
    [22691, 'plane'],
    [118411, 'alignVelocity'],
    [87069, 'stopAtCenter'],
  ]) {
    const [spec] = (await get({ q: String(item) })).items;
    const { weapon } = await packet('weapon?key=' + spec.id);
    assert(
      weapon.emitters.some((e) => e[flag]),
      item + ' · ' + flag,
    );
    await page.goto(base + 'weapons?test=' + item + '#' + spec.id);
    await ready();
    assert.equal(await page.innerText('#note'), '');
    if (item === 87069) {
      for (const clip of ['160', '161']) {
        assert(weapon.clips[clip][1].length);
        await page.selectOption('#action',clip);
        await page.waitForTimeout(220);
      }
    }
  }
  const left = await packet('model?id=145867');
  assert(left.slots.some((s) => s.slot === 2 && s.id));
  assert.deepEqual(errors, []);
  console.log('Weapon journal, quick swaps, armor & rider passed', stats);
} finally {
  await browser?.close();
  service?.kill();
}
