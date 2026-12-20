import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { characterStore } from '../apps/game/character-store.mjs';
import { randomUUID } from 'node:crypto';
import { initialGear, defaultLook } from '../apps/game/public/classes.js';

const store = characterStore(':memory:');
try {
  const base = { op: 'create', role: 'warrior', name: '旧角色', race: 'bloodElf', sex: 'female' };
  const { id } = store.change(base);
  const state = {
    gear: initialGear('warrior'),
    level: 14,
    money: 100,
    bag: Array(16).fill(null),
    kills: {},
  };
  store.change({
    op: 'save',
    id,
    writer: randomUUID(),
    revision: 0,
    seq: 1,
    data: { state, appearance: { race: 'orc', sex: 'male', look: defaultLook() } },
  });
  const saved = store.change({ op: 'open', id }).data;
  assert.deepEqual(saved.appearance, { race: 'bloodElf', sex: 'female' });
  assert.deepEqual(saved.state, state);
  for (const look of [
    null,
    {},
    { ...defaultLook(), hair: 6 },
    { ...defaultLook(), face: -1 },
    { ...defaultLook(), feature: 1.5 },
  ]) {
    assert.throws(() => store.change({ ...base, name: '错误外观', look }), /外观/);
  }
  assert.throws(() => store.change({ ...base, race: 'other' }), /种族/);
} finally {
  store.close();
}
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
  const wait = (fn) => page.waitForFunction(fn, null, { timeout: 30000 });
  const shot = (n) => page.screenshot({ path: '.cache/' + n + '.jpg', quality: 94 });
  const key = (k) => page.keyboard.press(k);
  const click = (sel, button = 'left') => page.locator(sel).first().click({ button, timeout: 8000 });

  const url = 'http://127.0.0.1:' + server.address().port + '/?test&roster';
  await page.addInitScript(() => {
    const clips = (window.clips = []);
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      const result = play.call(this);
      result.then(
        () => clips.push(new URL(this.src).pathname),
        () => {},
      );
      return result;
    };
  });
  await page.goto(url);
  await page.waitForSelector('#heroName', { timeout: 60000 });

  const ready = () => wait(() => !document.querySelector('#createHero').disabled);
  const pick = async (k, v) => {
    await click('[data-' + k + '=' + v + ']');
    await ready();
  };
  const next = async (k) => {
    await click('[data-feature=' + k + '] .cycle>button:last-child');
    await ready();
  };
  await ready();
  await shot('create-human');
  await pick('race', 'dwarf');
  await wait(() => window.clips.includes('/data/lobby.mp3') && window.clips.includes('/data/select.ogg'));
  await click('#lobbyMusic');
  assert.equal(await page.getAttribute('#lobbyMusic', 'aria-pressed'), 'false');
  await click('#lobbyMusic');
  await next('feature');
  await next('color');
  await next('skin');
  await next('hair');
  await next('face');
  await page.waitForTimeout(450);
  await shot('create-dwarf');
  // Complete several requests out of order, then switch back to the main fixture.
  await page.evaluate(() => {
    for (const race of ['orc', 'undead', 'nightElf', 'dwarf'])
      document.querySelector('[data-race=' + race + ']').click();
  });
  await ready();
  for (const sex of ['male', 'female']) {
    await pick('sex', sex);
    for (const race of ['dwarf', 'human', 'orc', 'bloodElf', 'undead', 'nightElf']) {
      await pick('race', race);
      assert.equal(await page.getAttribute('[data-race=' + race + ']', 'aria-pressed'), 'true');
      await page.waitForTimeout(300);
      await shot('create-' + race + '-' + sex);
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await shot('create-mobile');
  await page.setViewportSize({ width: 1140, height: 772 });
  await pick('role', 'archer');
  await click('#previewMove');
  await page.waitForTimeout(900);
  await page.locator('#heroName').fill('月影');
  await click('#createHero');
  await wait(() => window.clips.includes('/data/create.ogg'));
  const enter = async () => {
    await click('#enterWorld');
    await page.waitForFunction(() => window.demo, null, { timeout: 65000 });
  };
  await enter();
  const expected = {
    race: 'nightElf',
    sex: 'female',
    look: { skin: 1, face: 1, hair: 1, color: 1, feature: 1 },
  };
  assert.deepEqual(await page.evaluate(() => demo.human.profile.data.appearance), expected);
  assert(
    await page.evaluate(
      () =>
        demo.human.bodyKey === 'nightElfFemale' &&
        demo.human.weapon === 'bow' &&
        demo.human.duration(46) > 0,
    ),
  );
  await key('c');
  await page.waitForTimeout(400);
  await shot('appearance-doll');
  await page.evaluate(() => demo.human.profile.flush(true));
  await page.reload();
  await page.waitForSelector('#enterWorld', { timeout: 60000 });
  await wait(() => !document.querySelector('#enterWorld').disabled);
  assert.match(await page.innerText('#heroes'), /暗夜精灵弓箭手/);
  await shot('create-saved');
  await enter();
  assert.deepEqual(await page.evaluate(() => demo.human.profile.data.appearance), expected);
  console.log('PASS: 12 models, audio playback, controls, appearance persistence and equipment preview');
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  server.close();
}
