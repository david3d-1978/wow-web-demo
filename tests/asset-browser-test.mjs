import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chromium } from 'playwright-core';
import { python } from '../python.mjs';
import { checkAtmosphere } from './atmosphere-browser.mjs';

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
  page.on('response', (res) => {
    if (res.status() >= 400) console.log(res.status(), res.url());
    if (res.url().includes('/api/') && res.headers()['cache-control'] !== 'no-store')
      errors.push('cache ' + res.url());
  });
  page.setDefaultTimeout(18000);
  const wait = (fn) => page.waitForFunction(fn, null, { timeout: 25000 });
  const click = (s) => page.locator(s).first().click();
  const shot = async (tag) => {
    if (process.env.CASC_BROWSER_SHOTS)
      await page.screenshot({ path: '.cache/browser-' + tag + '.jpg', quality: 92 });
  };
  const show = async (id) => {
    await page.fill('#query', String(id));
    await page.press('#query', 'Enter');
    await page.waitForFunction(
      (id) =>
        location.hash === '#' + id &&
        document.querySelector('#message').hidden &&
        document.querySelector('#name').textContent.length > 0,
      id,
    );
  };
  await page.goto(base);
  console.log('Volume and sky transition', await page.evaluate(checkAtmosphere));
  assert.deepEqual(await page.locator('nav a').evaluateAll((links) => links.map((a) => a.pathname)), [
    '/collections',
    '/resources',
    '/maps',
  ]);
  await wait(
    () =>
      document.querySelectorAll('.art img.ready').length === 3 && document.querySelector('#panorama .on'),
  );
  assert.equal(await page.locator('canvas').count(), 0);
  await page.keyboard.press('Control+a');
  assert.equal(await page.evaluate(() => getSelection().toString()), '');
  assert(
    await page.evaluate(
      () => !document.querySelector('h1').dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true }),
      ),
    ),
  );
  await shot('home');
  assert.equal(await page.getAttribute('html', 'lang'), 'zh-CN');
  await click('#language');
  await page.reload();
  assert.equal(await page.getAttribute('html', 'lang'), 'en');
  assert.equal(await page.innerText('h1'), 'Asset Explorer');
  await page.goto(base + 'resources');
  assert.equal(await page.innerText('#sectionName'), 'Asset Browser');
  assert.match(await page.getAttribute('#query', 'placeholder'), /Search/);
  await page.fill('#query', 'Duskwood');
  await page.press('#query', 'Control+a');
  assert(await page.locator('#query').evaluate((el) => el.selectionEnd - el.selectionStart === 8));
  await page.fill('#query', '');
  await click('#language');
  await click('header .brand');
  await wait(() => document.querySelector('#panorama .on'));
  assert.equal(await page.innerText('h1'), '魔兽世界资源浏览器');
  await click('#slides button:nth-child(2)');
  await wait(() => document.querySelector('#panorama .on[data-index="1"]'));
  await click('#motion');
  assert.equal(await page.getAttribute('#motion', 'aria-pressed'), 'false');
  await click('#help');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 390, height: 844 });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await shot('home-mobile');
  await page.setViewportSize({ width: 1440, height: 900 });
  await click('#collections');
  await click('#setsMode');
  await wait(() => document.querySelector('#progress')?.hidden);
  assert.equal(await page.locator('#role option').count(), 13);
  assert.equal(await page.locator('#tiers button').count(), 36);
  assert.equal(await page.innerText('#name'), '力量');
  const versions = () => page.locator('#variant option').allTextContents();
  await click('#tiers [data-tier="13"]');
  assert.deepEqual(await versions(), ['随机', '普通', '英雄']);
  assert.equal(await page.inputValue('#variant'), '631');
  await click('#tiers [data-tier="19"]');
  await wait(() => location.hash === '#939-0' && document.querySelector('#progress').hidden);
  assert.deepEqual(await versions(), ['随机', '普通', '英雄', '史诗']);
  assert.equal(await page.locator('#files a[href="/resources#1366749"]').count(), 1);
  assert.equal(await page.locator('#files a[href="/resources#1368861"]').count(), 1);
  await page.selectOption('#action', '5');
  await shot('t19-mythic');
  await click('#language');
  assert.deepEqual(await versions(), ['Raid Finder', 'Normal', 'Heroic', 'Mythic']);
  assert.equal(await page.inputValue('#variant'), '939');
  assert.equal(await page.inputValue('#action'), '5');
  assert.equal(await page.locator('#role option:checked').textContent(), 'Warrior');
  await click('#language');
  const waitForGear = () => wait(() => document.querySelector('#progress')?.hidden);
  const waitForRider = () =>
    wait(() => document.querySelector('#rideStatus')?.textContent.includes('骑乘 · 91'));
  await page.selectOption('#mainHand', 'blade');
  await waitForGear();
  await page.selectOption('#offHand', 'lion');
  await waitForGear();
  assert.equal(await page.locator('#files a[href="/resources#142939"]').count(), 1);
  await click('#tryRide');
  await waitForRider();
  assert.equal(await page.inputValue('#rideQuality'), '939');
  assert.equal(await page.inputValue('#offHand'), 'lion');
  const loads = [];
  const noteModel = (r) => {
    if (r.url().includes('/api/model?')) loads.push(r.url());
  };
  page.on('request', noteModel);
  await click('[data-motion=fly]');
  await page.selectOption('#mainHand', 'frostmourne');
  await waitForRider();
  assert.equal(await page.inputValue('#offHand'), '');
  assert(await page.isDisabled('#offHand'));
  assert.equal(await page.getAttribute('[data-motion=fly]', 'aria-pressed'), 'true');
  await shot('armored-flight');
  await click('#results [data-display="2404"]');
  await waitForRider();
  await click('[data-motion=run]');
  assert.equal(await page.locator('#particles').isVisible(), true);
  assert.equal(loads.length, 1);
  assert(!loads[0].includes('rider='));
  page.off('request', noteModel);
  await click('#rideHelm');
  await waitForRider();
  await click('#setsMode');
  await waitForGear();
  assert.equal(await page.inputValue('#mainHand'), 'frostmourne');
  assert.equal(await page.getAttribute('#helm', 'aria-pressed'), 'false');
  assert.equal(await page.getAttribute('#tryRide', 'href'), '/collections#125614?mount=2404');
  await page.selectOption('#mainHand', 'blade');
  await page.selectOption('#offHand', 'saber');
  await waitForGear();
  assert.equal(await page.locator('#files a[href="/resources#298704"]').count(), 1);
  await click('#tryRide');
  await waitForRider();
  assert.equal(await page.inputValue('#offHand'), 'saber');
  // Capture the share action inside the test page without touching the OS clipboard.
  await page.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (link) => {
          window.sharedLook = link;
        },
      },
    }),
  );
  await click('#share');
  const shared = await page.evaluate(() => window.sharedLook);
  assert.equal(new URL(shared).searchParams.get('raid'), '939');
  await click('#clearLook');
  await waitForRider();
  assert.equal(await page.inputValue('#mainHand'), '');
  assert.equal(await page.inputValue('#rideTier'), '');
  await page.goto(shared);
  await waitForRider();
  assert.equal(await page.inputValue('#rideQuality'), '939');
  assert.equal(await page.inputValue('#offHand'), 'saber');
  assert.equal(await page.isChecked('#rideHelm'), false);
  await click('#clearLook');
  await waitForRider();
  await click('#setsMode');
  await waitForGear();
  await page.fill('#query', '烈毒之渊');
  await wait(() => location.hash === '#5888-0' && document.querySelector('#progress').hidden);
  assert.equal(await page.locator('#parts div').count(), 9);
  await page.selectOption('#variant', '5886');
  await page.selectOption('#race', 'bloodElf');
  await page.selectOption('#sex', 'Female');
  await wait(() => location.hash === '#5886-0' && document.querySelector('#progress').hidden);
  await page.reload();
  await wait(() => document.querySelector('#progress')?.hidden);
  assert.equal(await page.inputValue('#variant'), '5886');
  assert.equal(await page.innerText('#note'), '');
  await click('#helm');
  await shot('raid');
  // Exercise all classes on the same body and running pose. T32 mage
  // shares M2 files across difficulties but only mythic uses PGD1 2602.
  await page.selectOption('#role', '7');
  await click('#tiers [data-tier="32"]');
  await waitForGear();
  assert.equal(await page.inputValue('#variant'), '3738');
  for (const id of ['3739', '3740', '3737', '3738']) {
    await page.selectOption('#variant', id);
    await waitForGear();
    assert.equal(await page.innerText('#note'), '');
    assert.equal(await page.locator('#files a[href="/resources#5425271"]').count(), 1);
  }
  for (let role = 0; role < 13; role++) {
    await page.selectOption('#role', String(role));
    await waitForGear();
    await page.selectOption('#action', '5');
    await page.waitForTimeout(120);
    assert.equal(await page.getAttribute('#tiers [data-tier="32"]', 'aria-pressed'), 'true');
    assert.equal(await page.innerText('#note'), '');
  }
  await page.selectOption('#role', '12');
  await wait(() => document.querySelector('#progress').hidden);
  assert.equal(await page.locator('#tiers button').count(), 14);
  await click('#mountMode');
  await click('header .brand');
  await click('#resources');
  assert.equal(
    await page.locator('#filters [data-type=mount],#filters [data-type=map],#mapMode').count(),
    0,
  );
  assert(await page.isHidden('#collectionTabs'));
  await wait(() => document.querySelector('#results [data-id="4665405"]'));
  assert.equal(await page.locator('#results i.map').count(), 0);
  const api = async (path, headers = {}) => page.request.get(base + 'api/' + path, { headers });
  const first = await api('audio?id=567522', { Range: 'bytes=0-3' });
  assert.equal(first.status(), 206);
  assert.equal((await first.body()).toString(), 'OggS');
  assert.equal(first.headers()['cache-control'], 'no-store');
  assert.equal((await api('audio?id=567522', { Range: 'bytes=999999999-' })).status(), 416);
  assert.equal((await api('info?id=-1')).status(), 422);
  assert.equal((await api('audio?id=131152')).status(), 422);
  const status = await (await api('status')).json();
  assert(status.cache.used <= status.cache.limit);
  if (status.hasList) {
    const search = await (await api('search?q=wolf%2F%20timber&type=blp')).json();
    assert(search.results.some((x) => x.id === 126498));
  }
  await wait(
    () =>
      !document.querySelector('#animation').hidden &&
      document.querySelector('#animation').options.length > 0,
  );
  await page.waitForTimeout(450);
  await shot('start');
  assert.match(await page.textContent('#name'), /霍格.*hogger\.m2/);
  assert.match(await page.textContent('#meta'), /中文名霍格/);
  const zh = async (q, type) =>
    (await (await api('search?q=' + encodeURIComponent(q) + '&type=' + type)).json()).results;
  assert((await zh('力量头盔', 'blp')).some((v) => v.id === 141061));
  assert((await zh('发条侏儒', 'm2')).some((v) => v.id === 123248));
  assert((await zh('冰冠堡垒', 'map')).some((v) => v.id === 820428));
  for (const [term, root] of [
    ['大要塞', 106681],
    ['Big Keep', 106681],
    ['暴风要塞', 331158],
    ['sToRmWiNd kEeP', 331158],
    ['人类 barracks', 106907],
    ['西泉要塞', 106907],
    ["Lion's Pride Inn", 106851],
  ]) {
    const hits = await zh(term, 'wmo');
    assert.equal(hits[0]?.id, root, term);
    assert(hits[0].wmoName.zh && hits[0].wmoName.en);
    assert.equal(hits.filter((r) => r.id === root).length, 1);
  }
  assert((await zh('大要塞', 'all')).some((r) => r.id === 106681));
  assert(!(await zh('大要塞', 'm2')).some((r) => r.id === 106681));
  if (status.hasList) {
    const mixed = await zh('火鹰 firehawk_mount', 'm2');
    assert(mixed.some((v) => v.id === 514089 && v.path.endsWith('firehawk_mount.m2')));
  }
  assert((await page.locator('#links .item').count()) > 1);
  await click('#play');
  await page.selectOption('#animation', '5');
  await wait(() => document.querySelector('#seek').value > 0);
  await click('#grid');
  await click('#wire');
  await click('#wire');
  await click('#reset');
  await page.fill('#query', '堕落火鹰');
  await click('[data-type=m2]');
  await wait(() =>
    document.querySelector('#results [data-id="514089"] strong')?.textContent.includes('堕落火鹰'),
  );
  await click('#results [data-id="514089"]');
  await wait(() => document.querySelector('#skinSource').textContent.includes('堕落火鹰'));
  assert.equal(await page.locator('#slots input').first().inputValue(), '512367');
  assert.match(await page.textContent('#name'), /堕落火鹰/);
  assert.match(await page.textContent('#meta .aliases'), /纯血火鹰.*魔能火鹰/);
  await wait(() =>
    document.querySelector('#links [data-id="514093"] strong')?.textContent.includes('火鹰坐骑'),
  );
  await shot('localized');
  await click('#skinPrev');
  await wait(() => document.querySelector('#name').textContent.includes('魔能火鹰'));
  // Display associations are versioned. Availability also depends on local data.
  // Name and numeric lookup must report the same status on this installation.
  const parrots = await zh('永恒鹦鹉玛奇特', 'all');
  if (status.version === '12.1.7.71423') {
    for (const id of [8424674, 8424687, 8424677]) {
      const named = parrots.find((entry) => entry.id === id);
      assert.equal(named?.match || named?.label, '永恒鹦鹉玛奇特');
      const [byID] = await zh(String(id), 'all');
      assert.equal(byID.id, id);
      assert.equal(named.encrypted, byID.encrypted);
    }
  }
  if (parrots.some((e) => e.id === 8424674 && e.encrypted)) {
    const attempted = [];
    const track = (r) => {
      if (/api\/(model|texture)\?/.test(r.url()) && /84246(74|87|77)/.test(r.url()))
        attempted.push(r.url());
    };
    page.on('request', track);
    await page.fill('#query', '永恒鹦鹉玛奇特');
    await wait(() =>
      document.querySelector('#results [data-id="8424674"]')?.textContent.includes('已加密'),
    );
    await click('#results [data-id="8424674"]');
    await wait(() => document.querySelector('#links [data-id="8424687"]')?.textContent.includes('DB2'));
    assert.match(await page.textContent('#message'), /已加密/);
    assert.match(await page.textContent('#meta'), /148834.*18387/);
    assert.equal(await page.locator('#links img').count(), 0);
    await shot('encrypted');
    await click('#links [data-id="8424677"]');
    await wait(
      () =>
        location.hash === '#8424677' && document.querySelector('#message').textContent.includes('已加密'),
    );
    await click('#parents');
    await wait(() => document.querySelector('#links [data-id="8424674"]'));
    page.off('request', track);
    assert.deepEqual(attempted, []);
    const blocked = await api('model?id=8424674');
    assert.equal(blocked.status(), 422);
    assert.match((await blocked.json()).error, /加密/);
  }
  // Mounts have their own list and no stale M2 filters.
  await page.fill('#query', '');
  await click('[data-type=m2]');
  await wait(() => document.querySelector('#results .item:not([data-display])'));
  await click('header .brand');
  await click('#collections');
  await wait(() => document.querySelector('#results .item[data-display]'));
  assert.equal(await page.locator('#results .item:not([data-display])').count(), 0);
  assert.match(await page.textContent('#page'), /共 \d+ 条/);
  await page.selectOption('#mountSourceFilter', 'drop');
  await page.fill('#query', '巫妖王');
  await page.press('#query', 'Enter');
  await click('#results [data-display="31007"]');
  await wait(() => document.querySelector('#mountOrigin').innerText.includes('冰冠堡垒'));
  assert.match(await page.innerText('#mountOrigin'), /巫妖王/);
  await shot('mount-source');
  await page.selectOption('#mountSourceFilter', 'vendor');
  await page.fill('#query', '龙眠联军');
  await page.press('#query', 'Enter');
  await click('#results [data-display="25835"]');
  await wait(() => document.querySelector('#mountOrigin').innerText.includes('2000 金'));
  await page.selectOption('#mountSourceFilter', '');
  const mountRows = await zh('火鹰', 'mount');
  assert.deepEqual(
    mountRows.filter((r) => r.id === 514089).map((r) => r.mountDisplay),
    [38031, 38032, 38046],
  );
  const mountTest = async (name, id, display) => {
    await page.fill('#query', name);
    await page.press('#query', 'Enter');
    await click('#results [data-display="' + display + '"]');
    await page.waitForFunction(
      (hash) =>
        location.hash === hash &&
        document.querySelector('#message').hidden &&
        document.querySelector('#rideStatus').textContent.includes('91'),
      '#' + id + '?mount=' + display,
    );
    assert(await page.isChecked('#rideShow'));
  };
  for (const [name, id, display, texture] of [
    ['岩洞灵翼幼龙', 5143343, 112642, 5143554],
    ['石铸哨兵', 7320486, 140847, 7550678],
  ]) {
    await mountTest(name, id, display);
    assert.match(await page.innerText('#meta'), /默认定制/);
    assert.equal(await page.locator('#slots input').first().inputValue(), String(texture));
    await click('[data-motion=fly]');
    await shot('ride-' + display);
  }
  await click('#language');
  await mountTest('Corrupted Fire Hawk', 514089, 38046);
  await wait(() => document.querySelector('#mountOrigin').innerText.includes('Achievement'));
  assert.match(await page.innerText('#name'), /Corrupted Fire Hawk/);
  const riderCanvas = await page.locator('#viewport canvas').elementHandle();
  await click('#language');
  assert(await riderCanvas.evaluate((node) => node.isConnected));
  assert.equal(await page.inputValue('#query'), 'Corrupted Fire Hawk');
  assert.match(await page.innerText('#name'), /堕落火鹰/);
  await mountTest('堕落火鹰', 514089, 38046);
  assert.equal(await page.locator('#slots input').first().inputValue(), '512367');
  assert.equal(await page.locator('#particles').isVisible(), true);
  await click('[data-motion=takeoff]');
  assert.equal(await page.inputValue('#animation'), '564');
  await wait(() => document.querySelector('#animation').value === '556');
  await shot('ride-hawk');
  await click('[data-motion=land]');
  await wait(() => document.querySelector('#animation').value === '0');
  await page.selectOption('#rideRace', 'bloodElf');
  await page.selectOption('#rideSex', 'Female');
  await wait(() => document.querySelector('#rideStatus').textContent.includes('91'));
  await click('#skinPrev');
  await wait(() => location.hash === '#514089?mount=38032');
  await wait(()=>document.querySelector('#mountOrigin').innerText.includes('坐骑狂人'));
  assert.equal(await page.locator('#slots input').first().inputValue(), '512366');
  await mountTest('金色狮鹫', 124298, 17697);
  await click('[data-motion=takeoff]');
  assert.equal(await page.inputValue('#animation'), '458');
  await wait(() => document.querySelector('#animation').value === '234');
  await click('[data-motion=land]');
  assert.equal(await page.inputValue('#animation'), '464');
  await wait(() => document.querySelector('#animation').value === '0');
  await click('#back');
  await wait(
    () =>
      location.hash === '#514089?mount=38032' &&
      document.querySelector('#rideStatus').textContent.includes('91'),
  );
  assert.equal(await page.inputValue('#rideRace'), 'bloodElf');
  await mountTest('棕马', 125614, 2404);
  await click('[data-motion=run]');
  await click('#play');
  const ridingCanvas = page.locator('#viewport canvas');
  const mounted = await ridingCanvas.screenshot();
  await click('#rideShow');
  await wait(() => document.querySelector('#rideStatus').textContent.includes('仅坐骑'));
  assert(!mounted.equals(await ridingCanvas.screenshot()));
  for (const race of ['human', 'bloodElf', 'dwarf', 'nightElf', 'orc', 'undead']) {
    await page.selectOption('#rideRace', race);
    for (const sex of ['Male', 'Female']) {
      await page.selectOption('#rideSex', sex);
      await wait(() => document.querySelector('#rideStatus').textContent.includes('91'));
      assert.equal(await page.inputValue('#animation'), '5');
    }
  }
  await page.selectOption('#ridePose', '806');
  await wait(() => document.querySelector('#rideStatus').textContent.includes('806'));
  await page.selectOption('#ridePose', 'auto');
  await shot('riding');
  await page.goto(base + '#514089?mount=38046');
  await wait(
    () =>
      location.pathname === '/collections' &&
      document.querySelector('#rideStatus')?.textContent.includes('91'),
  );
  await page.goto(base + '#4665405');
  await wait(() => location.pathname === '/resources' && document.querySelector('#message')?.hidden);
  await page.fill('#query', 'wolf');
  await click('[data-type=m2]');
  await wait(() => document.querySelector('#results [data-id="126487"]'));
  await click('#results [data-id="126487"]');
  await wait(() => document.querySelector('#slots input')?.value === '126498');
  const skinIDs = () =>
    page.locator('#slots input').evaluateAll((nodes) => nodes.map((n) => Number(n.value)));
  const changedTo = (display) =>
    page.waitForFunction(
      (display) => document.querySelector('#skinSource').textContent.includes('展示 ID ' + display + ' ·'),
      display,
    );
  assert.equal(await page.locator('#skinChoice option').count(), 6);
  await click('#skinNext');
  await changedTo(161);
  assert.deepEqual(await skinIDs(), [126494, 126495]);
  await click('#skinPrev');
  await changedTo(165);
  assert.deepEqual(await skinIDs(), [126498, 126499]);
  await shot('wolf');
  await click('#slots .slot-link');
  await wait(
    () =>
      location.hash === '#126498' &&
      !document.querySelector('#picture').hidden &&
      document.querySelector('#image').naturalWidth,
  );
  await click('#favorite');
  await click('#favs');
  await wait(() => document.querySelector('#results [data-id="126498"]'));
  await click('#favorite');
  await click('#favs');
  await show(123248);
  assert.deepEqual(await page.locator('#slots input').evaluateAll((nodes) => nodes.map((n) => n.value)), [
    '123262',
    '123258',
    '123254',
  ]);
  const gnome = await (await api('model?id=123248')).body();
  const { actor, textures } = JSON.parse(gnome.subarray(4, 4 + gnome.readUInt32LE()).toString());
  const [body, features] = actor.parts;
  assert.equal(textures[body[0]], 'opaque-123262');
  assert.equal(textures[body[4].mask], 'mask-123262');
  assert.equal(textures[body[4].env], 143376);
  assert.equal(textures[body[4].glow], 123258);
  assert.equal(textures[features[0]], 'opaque-123254');
  await wait(() => document.querySelector('#seek').value > 0);
  await click('#play');
  const pausedAt = await page.inputValue('#seek');
  const modelRequests = [];
  const watch = (req) => {
    if (req.url().includes('/api/model?')) modelRequests.push(req.url());
  };
  page.on('request', watch);
  const gold = await page.locator('#viewport canvas').screenshot();
  await shot('clockwork-gnome');
  await click('#skinPrev');
  await changedTo(24111);
  assert.deepEqual(await skinIDs(), [123263, 123259, 123254]);
  const red = await page.locator('#viewport canvas').screenshot();
  assert(!red.equals(gold), 'changing the palette must affect the rendered pixels');
  await page.selectOption('#skinChoice', '1');
  await changedTo(24107);
  assert.deepEqual(await skinIDs(), [123260, 123256, 123252]);
  assert.equal(await page.inputValue('#seek'), pausedAt);
  page.off('request', watch);
  assert.deepEqual(modelRequests, [], 'skin changes should not reload geometry');
  await show(123555);
  assert.deepEqual(await skinIDs(), [123559, 123560]);
  await show(4891907);
  assert.deepEqual(await skinIDs(), [4992967, 4954791, 4954792, 4954793]);
  if (status.hasList && (await (await api('search?q=123100')).json()).results[0]?.path) {
    await show(123100);
    assert.deepEqual(await skinIDs(), [123096]);
    assert.match(await page.textContent('#skinSource'), /同族 UV/);
    assert.equal(await page.locator('#skinChoice option').count(), 9);
    const raw = await (await api('model?id=123100')).body();
    const boar = JSON.parse(raw.subarray(4, 4 + raw.readUInt32LE()).toString());
    const [hide, mane] = boar.actor.parts;
    assert.equal(boar.textures[hide[0]], 'opaque-123096');
    assert.equal(boar.textures[hide[4].env], 249237);
    assert.equal(hide[4].mask, undefined);
    assert.equal(boar.textures[mane[0]], 123096);
    await shot('boar-truesilver');
    await page.selectOption('#skinChoice', { label: 'blue' });
    await wait(() => document.querySelector('#slots input').value === '123091');
    // Repeated layers may need a matched glow, saddle or the same atlas twice.
    await show(234519);
    assert.deepEqual(await skinIDs(), [234520, 234521]);
    await click('#skinNext');
    await wait(() => document.querySelector('#slots input').value === '234522');
    assert.deepEqual(await skinIDs(), [234522, 234523]);
    await show(7749371);
    assert.deepEqual(await skinIDs(), [7754342, 7754346]);
    await show(5213134);
    assert.deepEqual(await skinIDs(), [5215286, 5215286]);
    await show(613201);
    assert.deepEqual(await skinIDs(), [579077, 579076]);
    await show(1380308);
    assert.match(await page.textContent('#skinSource'), /同族 UV/);
    await show(124001);
    assert(await page.locator('#skins').isHidden());
    assert.equal(await page.locator('#slots input').inputValue(), '');
  }
  await show(370048);
  const crabRaw = await (await api('model?id=370048')).body();
  const crab = JSON.parse(crabRaw.subarray(4, 4 + crabRaw.readUInt32LE()).toString());
  assert(crab.actor.parts.some((part) => part[4].shader === 32785 && part[4].glowType === 12));
  await show(1098452);
  const infernalRaw = await (await api('model?id=1098452')).body();
  const infernal = JSON.parse(infernalRaw.subarray(4, 4 + infernalRaw.readUInt32LE()).toString());
  assert(infernal.actor.secondUV && infernal.actor.parts.some((p) => p[4].overlayType === 13));
  await show(426717);
  const cenariusRaw = await (await api('model?id=426717')).body();
  const cenarius = JSON.parse(cenariusRaw.subarray(4, 4 + cenariusRaw.readUInt32LE()).toString());
  assert(cenarius.textures.some((k) => String(k).endsWith('120591')));
  await show(123355);
  const mountRaw = await (await api('model?id=123355')).body();
  const mount = JSON.parse(mountRaw.subarray(4, 4 + mountRaw.readUInt32LE()).toString());
  assert.deepEqual(
    mount.actor.emitters.map((e) => e.bone).sort((a, b) => a - b),
    [73, 74, 75, 76, 78, 79],
  );
  for (const e of mount.actor.emitters) {
    assert.equal(mount.textures[e.texture], 1068904);
    assert.deepEqual(e.grid, [4, 4]);
    assert.equal(e.blend, 4);
  }
  await page.selectOption('#skinChoice', '2');
  await changedTo(25280);
  await page.selectOption('#animation', '5');
  await wait(() => document.querySelector('#seek').value > 100);
  await click('#play');
  // Exclude the toggle itself and its hover transition from the pixel comparison.
  const area = await page.locator('#viewport canvas').boundingBox();
  const frame = () => page.screenshot({ clip: { ...area, width: area.width - 90 } });
  const lit = await frame();
  // Overlapping additive quads can differ by a few edge pixels across
  // software WebGL draws. Compare visible changes, not compressed PNG bytes.
  const frameDifference = async (other, reference) =>
    page.evaluate(
      async (images) => {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        const pixels = [];
        for (const image of images) {
          const img = new Image();
          img.src = 'data:image/png;base64,' + image;
          await img.decode();
          canvas.width = img.width;
          canvas.height = img.height;
          ctx.drawImage(img, 0, 0);
          pixels.push(ctx.getImageData(0, 0, img.width, img.height).data);
        }
        const [a, b] = pixels;
        let total = 0,
          white = 0,
          blue = 0;
        for (let i = 0; i < a.length; i += 4) {
          if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 36) {
            total++;
            if (Math.min(a[i], a[i + 1], a[i + 2]) >= 248) white++;
            if (a[i + 2] > 205 && a[i + 2] > a[i] + 35 && a[i + 2] > a[i + 1] + 18) blue++;
          }
        }
        return { total, white, blue };
      },
      [reference.toString('base64'), other.toString('base64')],
    );
  const changedPixels = async (other, reference = lit) => (await frameDifference(other, reference)).total;
  await click('#particles');
  const bare = await frame();
  const affected = await changedPixels(bare);
  assert(affected > 1000, 'particles should contribute to the rendered frame');
  await click('#particles');
  assert(
    (await changedPixels(await frame())) < affected * 0.01,
    'paused emitters must keep their positions',
  );
  await page.locator('#seek').press('ArrowRight');
  await shot('mount-particles');
  // Compare the same pose with and without the 17 additive emitters. Allow
  // white-hot cores but require the surrounding blue and purple plume.
  await show(122955);
  await page.waitForTimeout(650);
  await click('#play');
  const titan = await frame();
  await shot('arcane-titan');
  await click('#particles');
  const plume = await frameDifference(await frame(), titan);
  assert(
    plume.blue > 1000 && plume.blue > plume.white,
    'arcane smoke lost its color: ' + JSON.stringify(plume),
  );
  await click('#particles');
  const effectModel = async (id) => {
    const raw = await (await api('model?id=' + id)).body();
    return JSON.parse(raw.subarray(4, 4 + raw.readUInt32LE()).toString());
  };
  const lightning = (await effectModel(796138)).actor;
  assert.equal(lightning.emitters.length, 0);
  assert.equal(lightning.ribbons.length, 3);
  assert(lightning.ribbons.every((e) => e.tracks.enabled.by[1][0][1] === 0));
  await show(796138);
  await page.waitForTimeout(600);
  await click('#play');
  const bolts = await frame();
  await click('#particles');
  assert((await changedPixels(await frame(), bolts)) > 200, 'ribbons should leave a visible trace');
  await click('#particles');
  await page.selectOption('#animation', '1');
  await page.waitForTimeout(350);
  await click('#play');
  const disabled = await frame();
  await click('#particles');
  assert((await changedPixels(await frame(), disabled)) < 50, 'disabled ribbons must not keep old edges');
  await click('#particles');
  await show(126198);
  assert.match(await page.locator('#sub').textContent(), /0 个三角形/);
  assert(await page.locator('#particles').isVisible());
  await shot('pure-effects');
  const elemental = (await effectModel(424056)).actor;
  assert.equal(elemental.emitters.length, 19);
  assert.equal(
    elemental.emitters.reduce((n, e) => n + e.capacity, 0),
    4096,
  );
  const cat = await effectModel(1273904);
  assert.equal(cat.actor.emitters.length, 3);
  assert(cat.actor.emitters.every((e) => cat.textures[e.texture] === 1274504));
  const wisp = await effectModel(126483);
  assert(wisp.actor.emitters.some((e) => e.layers?.length === 2));
  assert(wisp.actor.emitters.some((e) => e.randomCell));
  const bull = (await effectModel(7083790)).actor;
  assert(bull.emitters.some((e) => e.cutoff?.length));
  assert(bull.parts.some((part) => part[4].effectTracks?.alpha?.by?.[0]?.[0][1] === 0));
  assert.deepEqual((await effectModel(5353659)).actor.effectIssues, []);
  await show(126483);
  await shot('wisp');
  const hawk = await effectModel(512303);
  const flames = hawk.actor.parts.filter((part) => part[4].shader === 16404);
  assert.equal(flames.length, 8);
  for (const [, , , , fx] of flames) {
    assert.equal(fx.geoset, 101);
    assert(fx.secondUV && hawk.actor.uvAnimations[fx.uvRefs[0]].translation.period > 0);
    assert.equal(fx.uvRefs[1], -1);
    assert.equal(hawk.textures[fx.overlay], 512302);
  }
  assert.equal(hawk.actor.emitters.filter((e) => e.tail && !e.head).length, 5);
  assert.equal(hawk.actor.ribbons.length, 4);
  assert.deepEqual(hawk.actor.effectIssues, []);
  assert.deepEqual(
    hawk.palettes.map((p) => Object.values(p.textures)),
    [
      [512368, 512371, 512374],
      [512366, 512369, 512372],
      [512367, 512370, 512373],
    ],
  );
  await show(512303);
  await page.selectOption('#animation', '229');
  await wait(() => document.querySelector('#seek').value > 100);
  await shot('firehawk');
  await page.selectOption('#skinChoice', '2');
  await wait(() => document.querySelector('#skinSource').textContent.includes('材质配对'));
  assert.deepEqual(await skinIDs(), [512367, 512370, 512373]);
  const unarmored = await effectModel(512819);
  assert.deepEqual(Object.values(unarmored.palettes[2].textures), [513946, 512370, 512373]);
  // A shared image may scroll only on the second layer. Environment
  // mapping must not steal the third layer's UV or transform.
  const panda = (await effectModel(6238631)).actor;
  assert(
    panda.parts.some(([tex, , , , fx]) => fx.overlay === tex && fx.uvRefs?.[0] === -1 && fx.uvRefs[1] >= 0),
  );
  assert(panda.parts.some((p) => p[4].edge && p[4].uvRefs?.every((k) => k >= 0)));
  const air = (await effectModel(611180)).actor;
  assert(air.parts.some((p) => p[4].coords === '1E2' && p[4].uvRefs?.[2] >= 0 && p[4].mask !== undefined));
  const tornado = (await effectModel(466410)).actor;
  const rotating = tornado.parts.find((p) => p[4].uvRefs?.every((k) => tornado.uvAnimations[k]?.rotation));
  assert(rotating);
  const transformed = await page.evaluate(
    async ({ part, animations }) => {
      const T = await import('three');
      const { meshEffects } = await import('/engine/animation/model-effects.js');
      const uvMatrices = [new T.Matrix3(), new T.Matrix3()];
      const step = meshEffects(
        { parts: [part], uvAnimations: animations },
        { material: [{ userData: { uvMatrices }, color: new T.Color() }] },
      );
      step(0, 0.667, 0.667);
      return uvMatrices.map((m) =>
        [
          [0.5, 0.5],
          [1, 0.5],
        ].map((p) => new T.Vector2(...p).applyMatrix3(m).toArray()),
      );
    },
    { part: rotating, animations: tornado.uvAnimations },
  );
  for (const [center] of transformed) assert(Math.hypot(center[0] - 0.5, center[1] - 0.5) < 1e-5);
  assert(Math.abs(transformed[0][1][1] - 1) < 0.001);
  assert.notDeepEqual(transformed[0][1], transformed[1][1]);
  await show(466410);
  await show(611180);
  await show(6238631);
  await shot('layered-panda');
  const totem = (await effectModel(608631)).actor;
  const tail = totem.emitters.find((e) => e.trail && !e.head && e.grid[0] > 1 && !e.tailCells.length);
  assert(tail);
  const atlas = await page.evaluate(async (e) => {
    const T = await import('three');
    const { modelEffects } = await import('/engine/animation/model-effects.js');
    const group = new T.Group();
    const fx = modelEffects(
      group,
      [],
      {
        emitters: [
          { ...e, cells: [[0, 7]], randomStart: false, rate: 10, life: 1, lifeVar: 0, tracks: {} },
        ],
        ribbons: [],
      },
      null,
    );
    fx.update(0.1, 0.1, 0);
    const g = group.children[0].geometry;
    return [g.instanceCount, g.attributes.params.getW(0), g.attributes.trail.getW(0)];
  }, tail);
  assert(atlas[0] > 0 && atlas[1] === 0 && atlas[2] === 1);
  // Both variants share an action ID, but address different atlas rows.
  const goblin = (await effectModel(917909)).actor;
  const offsets = goblin.uvAnimations[0].translation.by;
  assert(goblin.clips[1] && goblin.clips['1.1'] && goblin.clips['1.2']);
  assert.equal(offsets['1.1'][0][2], 0.1875);
  assert.equal(offsets['1.2'][0][2], 0.375);
  await show(917909);
  await page.selectOption('#animation', '1.2');
  await wait(() => document.querySelector('#seek').value > 0);
  // Silvermoon uses the first MOMT slot for an environment, not paint.
  // MPY2 is needed even when only requesting the full preview packet.
  const bank = await effectModel(5947469);
  assert(bank.groups.some((g) => g.indoor && g.ambient.length === 9));
  for (const g of bank.groups) {
    assert(g.collision[1] > 0);
    assert.equal(g.surfaceWeights[1], g.v[1] / 2);
    assert.equal(g.layerUV[1], g.v[1] / 4);
    assert.equal(g.surfaceUV.length, 2);
    assert(g.surfaceUV.every((uv) => uv[1] === g.v[1] / 4));
  }
  const paint = bank.groups.flatMap((g) => g.parts).filter((part) => part[4]?.wmo === 23);
  assert(paint.length > 0);
  for (const [main, , , , fx] of paint) {
    assert.equal(fx.surfaces.length, 4);
    assert.equal(fx.heights.length, 4);
    assert(fx.surfaces.includes(main));
    assert.notEqual(main, fx.reflection);
  }
  assert(paint.some((p) => bank.textures[p[4].reflection] === 'opaque-1267167'));
  await show(5947469);
  await wait(() => !document.querySelector('#walkBar').hidden);
  await shot('silvermoon-bank');
  await click('#weatherToggle');
  await page.selectOption('#skyMode', 'snow');
  await wait(() => document.querySelector('#lightSource').textContent.startsWith('Light '));
  await page.fill('#skyHour', '1380');
  await wait(() => document.querySelector('#skyTime').textContent === '23:00');
  await click('#worldGlow');
  await shot('wmo-snow');
  await click('#worldGlow');
  await page.selectOption('#skyMode', 'studio');
  await click('#weatherToggle');
  for (const id of [4191779, 1119212, 1738322, 1610310]) await show(id);
  // This keep is a blockout. All three groups use the same solid, opaque BLP.
  const keep = await effectModel(106681);
  assert.deepEqual(keep.textures, ['opaque-128963']);
  assert.equal(keep.groups.length, 3);
  await page.fill('#query', 'Big Keep');
  await click('[data-type=wmo]');
  await wait(() => document.querySelector('#results [data-id="106681"] .wmo-file'));
  assert.match(await page.innerText('#results [data-id="106681"]'), /大型要塞.*Big Keep.*big_keep\.wmo/s);
  await click('#results [data-id="106681"]');
  await wait(() => document.querySelector('#meta .source-texture'));
  assert.match(await page.innerText('#hint'), /纯色占位贴图/);
  assert.equal(await page.innerText('#name'), '大型要塞 / Big Keep · big_keep.wmo');
  await click('#language');
  assert.match(await page.innerText('#hint'), /solid-color placeholder/);
  assert.equal(await page.innerText('#name'), 'Big Keep / 大型要塞 · big_keep.wmo');
  assert.equal(await page.inputValue('#query'), 'Big Keep');
  await click('#language');
  await click('#meta .source-texture');
  await wait(() => location.hash === '#128963' && document.querySelector('#image').naturalWidth === 64);
  assert.equal(await page.locator('#meta .source-texture').count(), 0);
  await show(106851);
  assert.equal(await page.locator('#meta .source-texture').count(), 0);
  assert(await page.locator('#particles').isHidden());
  assert(await page.locator('#skins').isHidden());
  const innLoaded = () =>
    wait(() => /^M2 (\d+) \/ \1$/.test(document.querySelector('#decorStats').textContent));
  await innLoaded();
  assert.match(
    await page.getAttribute('#decorStats', 'title'),
    /[1-9]\d* 个动画实例.*[1-9]\d* 个发射器.*[1-9]\d* 个光源/,
  );
  await shot('wmo');
  await click('#decor');
  await wait(() => !document.querySelector('#decorStats').textContent);
  const checkSunlight = async () => {
    await click('#weatherToggle');
    await click('#windowSun');
    await wait(() => document.querySelector('#skyTime').textContent === '08:15' &&
        document.querySelector('#tourLevel').value === '2');
    assert(await page.isChecked('#worldVolume'));
    assert.equal(await page.inputValue('#skyMode'), 'clear');
    assert(await page.isHidden('#weatherPanel'));
  };
  const tourRequests = [];
  const recordTour = (req) => {
    const url = new URL(req.url());
    if (['/api/audio', '/api/resident'].includes(url.pathname)) tourRequests.push(url.search);
  };
  page.on('request', recordTour);
  await click('#immersive');
  await wait(() => document.querySelector('#stage').classList.contains('immersive'));
  await innLoaded();
  if (await page.isVisible('#tourSource')) {
    await wait(() => Number(document.querySelector('#tourCount').textContent) > 0);
    assert(tourRequests.some((v) => v.startsWith('?kind=db.')));
    await click('#tourSource');
    assert.equal(await page.getAttribute('#tourSource', 'aria-pressed'), 'false');
  }
  await wait(() => document.querySelector('#residents').textContent.includes('旅店老板法雷'));
  assert(await page.isVisible('#tourPanel'));
  assert(tourRequests.includes('?kind=host'));
  assert(tourRequests.includes('?id=53748') && tourRequests.includes('?id=537422'));
  await click('#tourSound');
  assert.equal(await page.getAttribute('#tourSound', 'aria-pressed'), 'false');
  await click('#tourSound');
  await click('#tourPeople');
  assert.equal(await page.locator('#residents span').count(), 0);
  await click('#tourPeople');
  await wait(() => Number(document.querySelector('#tourCount').textContent) >= 4);
  await click('#language');
  await wait(() => document.querySelector('#residents').textContent.includes('Innkeeper Farley'));
  await click('#language');
  await checkSunlight();
  await click('#walkExit');
  assert(await page.isHidden('#tourPanel'));
  assert.equal(await page.locator('#residents span').count(), 0);
  await wait(() => !document.querySelector('#decorStats').textContent);
  await click('#decor');
  await innLoaded();
  // Two stacked floors, a low prop and a completely blocked room.
  await page.evaluate(async () => {
    const { prepareWalk, safeStart, triangleIndex } = await import('/walk.js');
    const floor = (z, r = 12) => ({
      v: [-r, -r, z, r, -r, z, r, r, z, -r, r, z],
      t: [0, 1, 2, 0, 2, 3],
      stride: 3,
    });
    const { spawn, world } = prepareWalk({ walk: [[0, 0, 0, 1, 0]], groups: [floor(0), floor(4)] });
    const find = (z) => safeStart(world, spawn.clone().setZ(z), 0)?.spawn;
    if (find(4)?.z !== 4 || find(0)?.z !== 0 || find(20)) throw Error('Invalid floor selection');
    world.obstacles.add(triangleIndex([floor(1, 0.5)]));
    if (!(find(0)?.length() > 0.5)) throw Error('Start overlaps a prop');
    world.obstacles.add(triangleIndex([floor(1.3)]));
    if (find(0)) throw Error('Insufficient headroom');
  });
  // Probe real packets without decoding a whole city's textures. Resist
  // spawning in an arbitrary room just because it has a walkable floor.
  for (const [id, x, y, length] of [
    [113992, 14, 0, 60], // Ironforge, through the snowy approach and up the steps
    [109550, 97, 49, 30], // exterior cave
    [109567, 167, -136, 25], // immediately inside the instance portal
    [109591], // teeth decoration, no interior
  ]) {
    const route = await page.evaluate(async (id) => {
      const { prepareWalk } = await import('/walk.js');
      const packet = await (await fetch('/api/model?id=' + id)).arrayBuffer();
      const length = new DataView(packet).getUint32(0, true);
      const data = JSON.parse(new TextDecoder().decode(new Uint8Array(packet, 4, length)));
      if (id === 113992) {
        const tiles = data.groups.flatMap((g) => g.tiles ?? []);
        if (tiles.length < 100 || !tiles.some(([id]) => id === 217450))
          throw Error('Missing Ironforge minimap');
        if (data.decor.placements.length < 3000 || !data.decor.portals.length)
          throw Error('Incomplete Ironforge scene');
      }
      const buf = packet.slice(4 + length);
      const route = prepareWalk(data, {
        f32: (args) => new Float32Array(buf, ...args),
        u16: (args) => new Uint16Array(buf, ...args),
      });
      if (!route) return null;
      const { spawn, yaw, world } = route;
      const { residents } = await import('/residents.js');
      const area = residents(id);
      const near = area.jobs.filter((j) => spawn.distanceTo(spawn.clone().fromArray(j.path[0])) < 48);
      if (!near.some((j) => j.path.length > 1) || !area.music.length || !area.ambient)
        throw Error('No local population or soundscape ' + id);
      if (id === 113992 && !near.some((j) => j.kind === 'mountaineer')) throw Error('No guards');
      if (id === 109567 && !near.some((j) => j.kind === 'guide')) throw Error('No disciple');
      const p = spawn.clone();
      const dx = 0.15 * Math.cos(yaw),
        dy = 0.15 * Math.sin(yaw);
      for (let i = 0; i < 480 && world.step(p, dx, dy, p.z, 1.95); i++) {}
      return { x: spawn.x, y: spawn.y, distance: p.distanceTo(spawn), rise: p.z - spawn.z };
    }, id);
    if (!length) assert.equal(route, null);
    else {
      assert(Math.hypot(route.x - x, route.y - y) < 3, 'wrong entrance ' + id);
      assert(route.distance >= length, 'blocked entrance ' + id);
      if (id === 113992) assert(route.rise > 3);
    }
  }
  assert(await page.isVisible('#walk'));
  tourRequests.length = 0;
  const walkModel = page.waitForResponse((res) => res.url().includes('walk=1'));
  await click('#walk');
  assert((await walkModel).ok());
  await wait(() => document.querySelector('#stage').classList.contains('walking'));
  assert(await page.isHidden('#wire'));
  await wait(() => !document.querySelector('#decorStats').textContent);
  assert(await page.isHidden('#decorBar'));
  assert(await page.isVisible('#tourCanvas'));
  await page.keyboard.down('w');
  await page.keyboard.press('Space');
  await page.waitForTimeout(350);
  await page.keyboard.up('w');
  assert.deepEqual(tourRequests, []);
  page.off('request', recordTour);
  await click('#walkReset');
  await click('#language');
  assert.equal(await page.innerText('#walkReset'), 'Return to entrance');
  await click('#language');
  await page.keyboard.press('Escape');
  assert(await page.isVisible('#walk'));
  assert(await page.isVisible('#wire'));
  await innLoaded();
  await click('#walk');
  await wait(() =>
    document.querySelector('#links [data-id="106852"] strong')?.textContent.includes('Goldshire Inn'),
  );
  await click('#links [data-id="106852"]');
  await wait(
    () =>
      location.hash === '#106852' &&
      document.querySelector('#sub').textContent.includes('三角形') &&
      document.querySelector('#message').hidden,
  );
  assert(await page.isHidden('#walkBar'));
  assert(!(await page.locator('#stage').evaluate((el) => el.classList.contains('walking'))));
  await click('#parents');
  await wait(() => document.querySelector('#links [data-id="106851"]'));
  await click('#back');
  await wait(() => location.hash === '#106851');
  // Duskwood Inn has no hand-authored residents. Its DB2 music must also
  // work without the optional world database.
  await show(106747);
  await wait(() => document.querySelector('#entryLabel').offsetWidth > 0);
  await click('#pickStart');
  await page.keyboard.press('Escape');
  assert(await page.isHidden('#pickHint'));
  await click('#pickStart');
  await click('#viewport canvas');
  await wait(() => document.querySelector('#startLabel').offsetWidth > 0);
  const roof = await page.locator('#startLabel').boundingBox();
  await click('#lowerStart');
  await wait(() => document.querySelector('#toast').textContent.includes('已切换到下方楼层'));
  await page.waitForFunction(
    (y) => document.querySelector('#startLabel').getBoundingClientRect().y > y + 10,
    roof.y,
  );
  await page.route(
    '**/api/population?*',
    (route) => route.fulfill({ headers: { 'Cache-Control': 'no-store' }, json: { jobs: [] } }),
    { times: 1 },
  );
  // Chrome can reuse Goldshire's media without issuing another request.
  // Observe actual playback and cleanup on the detached audio elements.
  await page.evaluate(() => {
    window.innSounds = [];
    window.Audio = class extends Audio {
      constructor() {
        super();
        window.innSounds.push(this);
      }
    };
  });
  await click('#immersive');
  await wait(() => document.querySelector('#stage').classList.contains('immersive'));
  await innLoaded();
  await wait(() => document.querySelector('#lightSource').textContent.startsWith('Light '));
  assert(await page.isChecked('#worldGlow'));
  assert(await page.isHidden('#tourPeople'));
  assert(await page.isVisible('#tourSound'));
  assert(await page.isHidden('#startLabel'));
  assert(await page.isHidden('#entryLabel'));
  await wait(() =>
    [53748, 537422].every((id) =>
      window.innSounds.some((a) => a.src.endsWith('id=' + id) && a.currentTime > 0.25 && !a.paused),
    ),
  );
  // The Duskwood inn has a basement, entrance and upper floor.
  assert.equal(await page.locator('#tourLevel option').count(), 3);
  assert.equal(await page.inputValue('#tourLevel'), '1');
  await click('#tourSize');
  const map = page.locator('#tourCanvas');
  await page.selectOption('#tourLevel', '2');
  await wait(() => document.querySelector('#tourFollow').getAttribute('aria-pressed') === 'false');
  const bounds = await map.boundingBox();
  await map.click({ position: { x: bounds.width * 0.74, y: bounds.height * 0.54 } });
  await wait(() => document.querySelector('#tourFollow').getAttribute('aria-pressed') === 'true');
  assert.equal(await page.inputValue('#tourLevel'), '2');
  await page.keyboard.press('Home');
  await wait(() => document.querySelector('#tourLevel').value === '1');
  await page.selectOption('#tourLevel', '0');
  await map.click();
  await wait(() => document.querySelector('#tourFollow').getAttribute('aria-pressed') === 'true');
  assert.equal(await page.inputValue('#tourLevel'), '0');
  await click('#tourHide');
  assert(await map.isHidden());
  await click('#tourShow');
  await checkSunlight();
  await click('#walkExit');
  assert(await map.isHidden());
  assert(await page.isHidden('#tourPanel'));
  await wait(() => document.querySelector('#startLabel').offsetWidth > 0);
  await click('#clearStart');
  await wait(() => document.querySelector('#startLabel').hidden);
  assert(await page.isVisible('#entryLabel'));
  assert(await page.evaluate(() => window.innSounds.every((a) => a.paused && !a.src)));
  await page.evaluate(() => {
    window.Audio = Object.getPrototypeOf(window.Audio);
    delete window.innSounds;
  });
  await show(131152);
  await click('[data-channel=alpha]');
  await wait(
    () =>
      document.querySelector('#image').complete && document.querySelector('#image').naturalWidth === 512,
  );
  await shot('texture');
  await show(567522);
  await click('#play');
  await wait(() => document.querySelector('#seek').value > 0);
  await show(53223);
  await click('#play');
  await wait(() => document.querySelector('#seek').value > 0);
  await shot('audio');
  await show(119940);
  await shot('human');
  await show(471109);
  assert.equal(await page.inputValue('#animation'), '61');
  const settled = () =>
    wait(
      () =>
        !document.querySelector('#flightBar').hidden &&
        document.querySelector('#message').hidden &&
        document.querySelector('#sub').textContent.includes('自由飞行'),
    );
  const manifest = await (await api('map?id=777833')).json();
  assert.equal(manifest.id, 775971);
  assert.match(manifest.name, /东部王国.*azeroth/);
  assert.equal(manifest.focus, 49 * 64 + 31);
  assert(manifest.tiles.some(([x, y, file]) => x === 31 && y === 49 && file === 777832));
  assert.equal((await api('tile?id=775971&col=64&row=48')).status(), 422);
  await click('header .brand');
  await click('#maps');
  await settled();
  await wait(() => document.querySelector('#flightStats').textContent.startsWith('4 '));
  assert.equal(await page.inputValue('#mapChoice'), '775971');
  await shot('map');
  await click('#language');
  assert.match(await page.innerText('#flightStats'), /tiles/);
  assert.equal(await page.inputValue('#mapChoice'), '775971');
  await click('#language');
  const box = await page.locator('#viewport canvas').boundingBox();
  await page.mouse.click(box.x + box.width * 0.1, box.y + box.height * 0.465);
  await wait(() => document.querySelector('#selection span').textContent.includes('189919'));
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.47);
  await wait(() => document.querySelector('#selection span').textContent.includes('106851'));
  await wait(() => document.querySelector('#links [data-id="106852"]'));
  await click('#parents');
  await wait(() => document.querySelector('#links [data-id="777833"]'));
  await shot('picked');
  await click('#showModel');
  await wait(
    () => location.hash === '#106851' && document.querySelector('#sub').textContent.includes('三角形'),
  );
  await click('#back');
  await settled();
  assert.equal(await page.inputValue('#col'), '31');
  for (const key of ['land', 'm2', 'water', 'wmo']) {
    const button = page.locator('[data-layer=' + key + ']');
    await button.click();
    assert.equal(await button.getAttribute('aria-pressed'), 'false');
    await button.click();
  }
  await page.selectOption('#pace', '110');
  await page.keyboard.down('Shift');
  await page.keyboard.down('d');
  try {
    await wait(
      () =>
        document.querySelector('#col').value === '32' &&
        /已卸载 [1-9]/.test(document.querySelector('#flightStats').title),
    );
  } finally {
    await page.keyboard.up('d');
    await page.keyboard.up('Shift');
  }
  await settled();
  assert(parseInt(await page.textContent('#flightStats')) <= 4);
  console.log('Flight', await page.getAttribute('#flightStats', 'title'));
  await page.fill('#col', '30');
  await page.fill('#row', '48');
  await click('#tileJump button');
  await wait(() => location.hash === '#777627');
  await settled();
  await wait(() => document.querySelector('#flightStats').textContent.startsWith('2 '));
  await shot('city');
  // Exercise the same materials through the streamed ADT texture pool.
  await page.evaluate(() => {
    performance.clearResourceTimings();
    performance.setResourceTimingBufferSize(4000);
  });
  await page.fill('#col', '41');
  await page.fill('#row', '16');
  await click('#tileJump button');
  await wait(() => location.hash === '#6174016');
  await settled();
  await shot('silvermoon');
  // Silvermoon sends an M2 background and a flattened color cube.
  await wait(() =>
    ['skybox', 'grade'].every((kind) =>
      performance
        .getEntriesByType('resource')
        .some((e) => e.name.includes('/api/' + kind + '?id=') && e.decodedBodySize > 0),
    ),
  );
  await click('#weatherToggle');
  await wait(() => document.querySelector('#lightSource').textContent.startsWith('Light '));
  await click('#worldGrade');
  await page.selectOption('#skyMode', 'storm');
  await click('#worldGlow');
  await shot('silvermoon-storm');
  await click('#worldGrade');
  await click('#worldGlow');
  await page.selectOption('#skyMode', 'clear');
  await click('#weatherToggle');
  await page.fill('#mapFilter', '828395');
  assert.equal(await page.locator('#mapChoice option').count(), 2);
  await page.selectOption('#mapChoice', '828395');
  await wait(() => location.hash === '#828395');
  await settled();
  await shot('outland');
  assert.equal(await page.inputValue('#mapChoice'), '828395');
  await click('header .brand');
  await click('#resources');
  await page.setViewportSize({ width: 1100, height: 720 });
  await show(4665405);
  await shot('small');
  assert.deepEqual(errors, []);
  console.log(
    'PASS: browser preview, WMO interiors and walkthroughs, DB2 skins, references, animation, particles, ribbons, BLP alpha, audio, ADT flight, picking, map changes, no-store',
  );
} finally {
  if (page)
    console.log(
      await page
        .evaluate(() => [
          location.hash,
          document.querySelector('#name')?.textContent,
          document.querySelector('#message')?.textContent,
        ])
        .catch(() => []),
    );
  await browser?.close();
  service?.kill();
}
