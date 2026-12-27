import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
process.env.PORT = '0';
const { server } = await import('../server.mjs');
let browser;
try {
  browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--enable-unsafe-swiftshader'],
  });
  const page = await browser.newPage({ viewport: { width: 1056, height: 720 } });
  const errors = [];
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  page.on('console', (m) => {
    if (m.type() === 'error') {
      errors.push(m.text());
      console.log(m.text().slice(0, 260));
    }
  });
  const wait = (fn, arg) => page.waitForFunction(fn, arg, { timeout: 60000 });
  await page.clock.setFixedTime(new Date(2026, 11, 21, 12));
  await page.goto('http://127.0.0.1:' + server.address().port + '/?test');
  await wait(() => window.demo && demo.world.stream.active.size === 4);
  await page.keyboard.press('/');
  await page.selectOption('#weatherMode', 'clear');
  await page.uncheck('#useLocalSun');
  for (const [building, x, y, z, minutes] of [
    [53, -5, -27, 2, 515],
    [53, -5, -27, 2, 750], // Sun nearly parallel to the doorway at local solar noon.
    [133, -1064, -1221, -26, 990],
  ]) {
    await page.evaluate(([x, y, z]) => demo.human.mesh.position.set(x, y, z), [x, y, z]);
    await wait((building) => {
      const s = demo.world.stream;
      let loaded = false;
      demo.scene.traverseVisible((m) => {
        if (m.geometry?.userData.daylight?.building === building) loaded = true;
      });
      return loaded && !s.loading && demo.climate.state.cloud < 0.005;
    }, building);
    await page.fill('#sunMinutes', String(minutes));
    await wait((t) => demo.climate.state.hour === t / 60, minutes);
    const shot = await page.evaluate(async ([building, minutes]) => {
      const { cam, scene, sky, renderer, climate, world } = demo;
      const { air } = await import('/engine/rendering/air.js');
      let house;
      scene.traverseVisible((m) => {
        if (m.geometry?.userData.daylight?.building === building) house = m;
      });
      const at = (...xyz) =>
        cam.position
          .clone()
          .set(...xyz)
          .applyMatrix4(house.matrixWorld);
      // Their ADT placements face different compass directions.
      cam.position.copy(building === 53 ? at(9, -2.5, 9.8) : at(13.9, -3.3, 10));
      cam.lookAt(building === 53 ? at(10.2, -8.5, 9.2) : at(8, -5.4, 8.9));
      if (minutes === 750) {
        cam.position.set(-3, -12.4, 3.8);
        cam.lookAt(1, -17, 3);
      }
      cam.updateMatrixWorld();
      sky.position.copy(cam.position);
      world.update(1 / 60, cam);
      climate.update(1 / 60, performance.now() + 350);
      const state = climate.region.shafts;
      if (!state) throw Error('No active room ' + JSON.stringify(climate.state));
      const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      ctx.canvas.width = 264;
      ctx.canvas.height = 180;
      function pixels() {
        renderer.render(scene, cam);
        climate.draw();
        ctx.drawImage(renderer.domElement, 0, 0, 264, 180);
        return ctx.getImageData(0, 0, 264, 180).data;
      }
      const lit = pixels();
      const image = renderer.domElement.toDataURL('image/jpeg', 0.94).split(',')[1];
      const gain = air.beam.value.w;
      air.beam.value.w = 0;
      const plain = pixels();
      air.beam.value.w = gain;
      let bright = 0,
        delta = 0;
      for (let i = 0; i < lit.length; i += 4) {
        const diff = lit[i] - plain[i];
        if (diff > 16) bright++;
        delta += diff;
      }
      return { state, bright, delta, image };
    }, [building, minutes]);
    const { image, ...report } = shot;
    writeFileSync('.cache/game-inn-' + building + '-' + minutes + '.jpg', Buffer.from(image, 'base64'));
    console.log(building, report);
    assert.equal(shot.state.building, building);
    assert.equal(shot.state.doors, 1);
    assert(shot.state.panes > 0);
    if (minutes === 750) assert(shot.bright < 10, 'grazing light left a curtain over the entrance');
    else assert(shot.bright > 120 && shot.delta > 5000);
    await page.fill('#sunMinutes', '0');
    await wait(() => demo.climate.state.hour === 0 && !demo.climate.region.shafts);
  }
  await page.check('#useLocalSun');
  await wait(() => demo.climate.state.hour === 12);
  assert.deepEqual(errors, []);
  console.log('PASS: projected sunlight in two streamed inns, night release and local clock');
} finally {
  await browser?.close();
  server.close();
}
