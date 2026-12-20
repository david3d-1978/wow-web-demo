import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { characterStore } from '../apps/game/character-store.mjs';
import { initialGear } from '../apps/game/public/classes.js';
import { chromium } from 'playwright-core';

const makeData = (level) => ({
  state: {
    level,
    xp: 35,
    gear: initialGear('warrior'),
    money: 135,
    bag: Array(16).fill(null),
    journal: { farmer: { done: true } },
    kills: {},
  },
  position: { x: -25, y: 1, z: 1, facing: 1, angle: 1, tilt: 0.21, distance: 8.5 },
  vitals: { hp: 92, power: 21 },
});
const input = { op: 'import', id: 'legacy', name: '人类战士', role: 'warrior', data: makeData(14) };
const folder = mkdtempSync(join(tmpdir(), 'goldshire-test-')),
  path = join(folder, 'characters.sqlite');
let store = characterStore(path);
try {
  const { id } = store.change(input);
  assert.equal(store.change(input).id, id);
  const second = store.change({ ...input, data: makeData(1) });
  assert.notEqual(second.id, id);
  assert.equal(store.list().entries[1].name, '人类战士·2');
  const req = { op: 'save', id, writer: randomUUID(), seq: 2, revision: 0, data: makeData(15) };
  store.change(req);
  store.change({ ...req, seq: 1, data: makeData(14) });
  assert.throws(
    () => store.change({ ...req, writer: randomUUID(), data: makeData(1) }),
    (e) => e.status === 409,
  );
  assert.throws(
    () => store.change({ op: 'delete', id, name: input.name, revision: 0 }),
    (e) => e.status === 409,
  );
  store.close();
  store = characterStore(path);
  assert.deepEqual(store.change({ op: 'open', id }).data, req.data);
  assert.equal(store.change(input).imported, false);
  store.change({ op: 'delete', id, name: input.name, revision: 1 });
  assert.equal(store.change(input).imported, false);
  assert.equal(store.list().entries.length, 1);
  console.log('PASS: durable, atomic saves, duplicate migration, stale and reordered writes, deletion');
} finally {
  store.close();
  unlinkSync(path);
  rmdirSync(folder);
}
process.env.PORT = '0';
const { server } = await import('../server.mjs');
if (!server.listening) await once(server, 'listening');
const port = server.address().port;
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--enable-unsafe-swiftshader'],
});
try {
  const origin = 'http://127.0.0.1:' + port;
  const url = origin + '/api/characters';
  assert.equal((await fetch(url)).status, 403);
  assert.equal(
    (
      await fetch(url, {
        method: 'POST',
        headers: { origin: 'https://example.org', 'X-Goldshire': '1', 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      })
    ).status,
    403,
  );
  const pages = [];
  const errors = [];
  for (const [hostname, level] of [
    ['127.0.0.1', 14],
    ['127.0.0.1', 1],
    ['localhost', null],
  ]) {
    const page = await browser.newPage();
    pages.push(page);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(
      (data) => {
        if (!data) {
          Object.defineProperty(window, 'localStorage', {
            get() {
              throw Error('disabled');
            },
          });
          return;
        }
        localStorage.setItem('goldshire.equipment.v1', JSON.stringify(data.state));
        localStorage.setItem('goldshire.location.v1', JSON.stringify(data.position));
        localStorage.setItem('goldshire.vitals.v1', JSON.stringify(data.vitals));
      },
      level ? makeData(level) : null,
    );
    await page.goto('http://' + hostname + ':' + port + '/');
    await page.waitForSelector('#heroes button', { timeout: 60000 });
    assert.equal(await page.locator('#heroes button').count(), Math.min(pages.length, 2));
    if (level)
      assert.equal(
        await page.evaluate(() => JSON.parse(localStorage.getItem('goldshire.equipment.v1')).level),
        level,
      );
  }
  const [original, edge, fresh] = pages;
  await fresh.locator('#enterWorld').click();
  await fresh.waitForSelector('#hud');
  assert.equal(await fresh.locator('#level').innerText(), '14');
  await fresh.keyboard.press('/');
  await fresh.locator('#logout').click();
  await fresh.waitForSelector('#heroes button', { timeout: 60000 });
  await original.locator('#refreshHeroes').click();
  await original.waitForFunction(() => document.querySelectorAll('#heroes button').length === 2);
  assert.deepEqual(
    await original.locator('#heroes b').allTextContents(),
    await edge.locator('#heroes b').allTextContents(),
  );
  assert.deepEqual(errors, []);
  console.log(
    'PASS: separate browser contexts, both loopback hosts, disabled localStorage, fresh roster and logout',
  );
} finally {
  await browser.close();
  server.close();
}
