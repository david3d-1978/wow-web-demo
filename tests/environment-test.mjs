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
  const shot = (n) => page.screenshot({ path: '.cache/' + n + '.jpg', quality: 94 });
  const key = (k) => page.keyboard.press(k);
  const click = (sel, button = 'left') => page.locator(sel).first().click({ button, timeout: 8000 });

  const sounds = [];
  page.on('response', (res) => {
    if (res.url().includes('/data/amb-') && res.ok()) sounds.push(res.url().split('/').pop());
  });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.clock.setFixedTime(new Date(2026, 11, 20, 12));
  await page.goto('http://127.0.0.1:' + server.address().port + '/?test');
  const travel = (fn) => page.waitForFunction(fn, null, { timeout: 90000 });
  await travel(() => window.demo && demo.world.stream.active.size === 4);
  await key('Shift');
  const setWeather = async (key) => {
    await page.selectOption('#weatherMode', key, { force: true });
    await page.waitForFunction((key) => demo.climate.state.mode === key, key);
  };
  await key('/');
  await setWeather('clear');
  await wait(
    () => demo.climate.state.hour === 12 && demo.climate.state.cloud < 0.03 && demo.climate.sound.area.clip,
  );
  await click('#close');
  const read = () =>
    page.evaluate(() => ({
      state: demo.climate.state,
      fog: demo.scene.fog.far,
      light: demo.world.effects.lights.pool.reduce((a, b) => a + b.intensity, 0),
      sky: demo.sky.material.uniforms.zenith.value.getHex(),
    }));
  await wait(() => demo.climate.region.light > 0 && demo.sky.material.uniforms.skyParams.value.w === 1);
  assert(await page.isChecked('#sceneGrade'));
  await wait(() => demo.climate.region.volume?.count > 0);
  const budget = await page.evaluate(() => demo.climate.region.volume);
  assert(budget.count <= 128 && budget.triangles <= 480000);
  const day = await read();
  await shot('env-noon');
  await page.clock.setFixedTime(new Date(2026, 11, 20, 23));
  await wait(
    () => demo.climate.state.area === 'forestNight' && demo.climate.sound.area.key === 'forestNight',
  );
  await shot('env-midnight');
  const night = await read();
  console.log({ day, night });
  assert(day.light < night.light && day.fog > night.fog && night.sky !== day.sky);
  await key('/');
  await setWeather('snow');
  await wait(() => demo.climate.fx.snow.visible && !demo.climate.fx.rain.visible);
  await click('#sceneGlow');
  await click('#sceneGrade');
  await click('#sceneVolume');
  await wait(() => !demo.climate.region.volume);
  await setWeather('fog');
  await wait(() => !demo.climate.fx.snow.visible && !demo.climate.fx.rain.visible);
  await click('#sceneVolume');
  await wait(() => demo.climate.region.volume?.passes > 0);
  await click('#sceneGrade');
  await click('#sceneGlow');
  await setWeather('rain');
  await wait(
    () =>
      demo.climate.fx.rain.visible && demo.climate.sound.weather.clip && demo.climate.state.cloud > 0.48,
  );
  await setWeather('storm');
  await click('#close');
  await wait(() => demo.climate.fx.bolt.visible && demo.climate.state.flash > 0.1);
  await shot('env-storm-front');
  await wait(() => !demo.climate.fx.bolt.visible && demo.climate.state.cloud > 0.9);
  if (!sounds.some((a) => a.includes('thunder')))
    await page.waitForResponse((r) => r.url().includes('amb-thunder') && r.ok(), { timeout: 6000 });
  assert(sounds.some((a) => a.includes('thunder')));
  assert((await read()).fog < night.fog);
  const warp = async (x, y, z) => {
    await page.evaluate((p) => demo.human.mesh.position.fromArray(p), [x, y, z]);
    await travel(() => demo.world.stream.ready(demo.human.mesh.position, 60));
  };
  await warp(-5, -27.5, 1.97);
  await wait(() => demo.climate.state.area === 'inn' && !demo.climate.fx.rain.visible);
  const walk = (path) => {
    const { world: w, human } = demo;
    const p = human.mesh.position.clone().fromArray(path[0]);
    let max = 0;
    for (const [x, y] of path.slice(1)) {
      const n = Math.round(Math.hypot(x - p.x, y - p.y) * 3),
        dx = (x - p.x) / n,
        dy = (y - p.y) / n;
      for (let i = 0; i < n; i++) {
        if (!w.move(p, dx, dy)) return ['block', x, y, p.toArray(), w.floor(p.x + dx, p.y + dy, p.z)];
        const next = w.floor(p.x, p.y, p.z);
        if (Math.abs(p.z - next) > 1) return ['step', p.toArray(), next];
        p.z = next;
        if (i % 3 === 2) {
          p.x = Math.round(p.x);
          p.y = Math.round(p.y);
        }
        max = Math.max(max, w.height(p.x, p.y) - p.z);
      }
    }
    human.mesh.position.copy(p);
    return { point: p.toArray(), depth: max, ...w.shelter(p) };
  };
  const paths = [
    [
      [-399, 144, -41],
      [-394, 144],
      [-394, 126],
      [-390, 126],
      [-390, 125],
      [-374, 125],
      [-374, 132],
      [-372, 132],
      [-372, 125],
      [-371, 125],
      [-371, 124],
      [-370, 124],
      [-370, 123],
      [-340, 123],
      [-340, 117],
    ],
    [
      [-340, 117, -32.08],
      [-351, 117],
      [-351, 119],
      [-374, 119],
      [-374, 132],
      [-382, 132],
      [-382, 130],
      [-383, 130],
      [-383, 127],
      [-385, 127],
      [-385, 126],
      [-387, 126],
      [-387, 125],
      [-399, 125],
      [-399, 144],
    ],
    [
      [265, -660, 5],
      [267, -660],
      [267, -666],
      [288, -666],
      [288, -665],
      [295, -665],
      [295, -661],
      [297, -661],
      [297, -660],
      [298, -660],
      [298, -659],
      [302, -659],
      [302, -657],
      [305, -657],
      [305, -654],
    ],
  ];
  await warp(...paths[0][0]);
  const inside = await page.evaluate(walk, paths[0]);
  console.log('Fargodeep', inside);
  assert(inside.cave && inside.depth > 10);
  await wait(
    () =>
      demo.climate.state.area === 'cave' &&
      demo.music.zone === 'cave' &&
      !demo.climate.fx.rain.visible &&
      !demo.climate.sound.weather.clip,
  );
  await shot('env-goldtooth');
  await wait(() => JSON.parse(localStorage.getItem('goldshire.location.v1'))?.x === -340);
  await page.reload();
  await travel(() => window.demo && demo.world.inCave);
  await key('Shift');
  assert(await page.evaluate(() => Math.abs(demo.human.mesh.position.z + 32.08) < 0.2));
  const outside = await page.evaluate(walk, paths[1]);
  console.log('Return', outside);
  assert.equal(outside.cave, false);
  await wait(() => !demo.world.inCave);
  await warp(...paths[2][0]);
  const jasper = await page.evaluate(walk, paths[2]);
  console.log('Jasperlode', jasper);
  assert(jasper.cave && jasper.depth > 10);
  await wait(() => demo.climate.state.area === 'cave');
  await warp(480, 550, 42);
  await wait(() => demo.climate.state.area === 'cityNight');
  await shot('env-city');
  await warp(-1079.8, 980, 2);
  await wait(() => demo.climate.state.area === 'westfallNight');
  await page.waitForFunction(
    () => demo.climate.sound.area.clip && demo.climate.sound.area.key === 'westfallNight',
  );
  for (const name of [
    'forestDay',
    'forestNight',
    'rain',
    'storm',
    'inn',
    'cave',
    'cityNight',
    'westfallNight',
  ]) {
    assert(sounds.includes('amb-' + name + '.ogg'), name);
  }
  console.log('PASS', sounds);
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  server.close();
}
