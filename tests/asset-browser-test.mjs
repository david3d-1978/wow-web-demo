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
  // A future client may make these files public. Exercise the locked view
  // while this build still has a public display but private M2 and BLP blocks.
  const parrots = await zh('永恒鹦鹉玛奇特', 'all');
  if (status.version === '12.1.7.71423') {
    for (const id of [8424674, 8424687, 8424677]) assert(parrots.some((e) => e.id === id && e.encrypted));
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
  await show(106851);
  assert(await page.locator('#particles').isHidden());
  assert(await page.locator('#skins').isHidden());
  await shot('wmo');
  await click('#links [data-id="106852"]');
  await wait(
    () =>
      location.hash === '#106852' &&
      document.querySelector('#sub').textContent.includes('三角形') &&
      document.querySelector('#message').hidden,
  );
  await click('#parents');
  await wait(() => document.querySelector('#links [data-id="106851"]'));
  await click('#back');
  await wait(() => location.hash === '#106851');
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
  await show(777833);
  await settled();
  await wait(() => document.querySelector('#flightStats').textContent.startsWith('4 '));
  assert.equal(await page.inputValue('#mapChoice'), '775971');
  await shot('map');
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
  await page.fill('#mapFilter', '828395');
  assert.equal(await page.locator('#mapChoice option').count(), 2);
  await page.selectOption('#mapChoice', '828395');
  await wait(() => location.hash === '#828395');
  await settled();
  await shot('outland');
  assert.equal(await page.inputValue('#mapChoice'), '828395');
  await page.setViewportSize({ width: 1100, height: 720 });
  await show(4665405);
  await shot('small');
  assert.deepEqual(errors, []);
  console.log(
    'PASS: browser preview, DB2 skins, references, animation, particles, ribbons, BLP alpha, audio, ADT flight, picking, map changes, no-store',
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
