// Runs in a local explorer page. Only this regression reads the small atlas back.
export async function checkAtmosphere() {
  const T = await import('/three/three.module.js');
  const { regionLight } = await import('/engine/rendering/region.js');
  const { skyDome } = await import('/engine/rendering/sky.js');
  const { weatherFront, layerBank } = await import('/engine/rendering/transitions.js');
  const check = (condition, message) => {
    if (!condition) throw Error(message);
  };
  const bank = layerBank(2, (file) => ({ file, dispose() {} }));
  bank.target([[1, 1]]);
  bank.items.get(1).value = true;
  bank.advance(1);
  bank.target([[2, 1]]);
  bank.advance(0.4);
  check(bank.items.get(1).weight === 1, 'Old sky vanished before decode');
  bank.items.get(2).value = true;
  bank.advance(0.4);
  bank.target([[3, 1]]);
  for (let i = 0; i < 70; i++) {
    for (const item of bank.items.values()) item.value = true;
    bank.advance(0.3);
    check(bank.items.size <= 2, 'Skybox budget');
    const total = [...bank.items.values()].reduce((n, v) => n + v.weight, 0);
    check(Math.abs(total - 1) < 0.01, 'Sky discontinuity');
  }
  check(bank.items.size === 1 && bank.items.get(3).weight === 1, 'Stale skies');
  const front = weatherFront();
  front.set('rain');
  for (let i = 0; i < 200; i++) front.advance(0.02);
  front.set('snow');
  front.advance(0.02);
  check(front.current.rain > 0.5 && front.current.snow > 0, 'Precipitation snapped');

  const renderer = new T.WebGLRenderer({ antialias: false });
  renderer.setSize(320, 180);
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(60, 16 / 9, 0.1, 400);
  camera.up.set(0, 0, 1);
  const sky = skyDome();
  const u = sky.material.uniforms;
  u.daylight.value = 1;
  u.sunDir.value.set(0, 0.02, 1).normalize();
  const fog = (scene.fog = new T.Fog(0x99aabb, 30, 210));
  const region = regionLight(scene, renderer, { map: true });
  const roof = new T.Mesh(new T.BoxGeometry(60, 60, 2), new T.MeshBasicMaterial());
  roof.userData.airCaster = true;
  scene.add(roof, sky);
  let atlas,
    now = 0;
  const set = renderer.setRenderTarget.bind(renderer);
  renderer.setRenderTarget = (rt, ...args) => {
    if (rt && !rt.depthBuffer) atlas = rt;
    return set(rt, ...args);
  };
  const move = (y) => {
    camera.position.set(8562 + 9460, y - 60, 77 - 55);
    camera.lookAt(camera.position.x + 100, camera.position.y, camera.position.z);
    sky.position.copy(camera.position);
    roof.position.copy(camera.position).add(new T.Vector3(25, 0, 7));
  };
  function step(delta = 50) {
    now += delta;
    region.sample(camera.position, now, 12, 0, true);
    region.update(camera, sky, fog, now, false, 1, true);
    renderer.render(scene, camera);
    return region.state;
  }
  async function until(fn) {
    for (let i = 0; i < 260; i++) {
      const state = step();
      if (fn(state)) return state;
      await new Promise((resolve) => setTimeout(resolve, 24));
    }
    throw Error('Light transition timed out ' + JSON.stringify(region.state));
  }
  function probe() {
    const bytes = new Uint8Array(4);
    // Central ray, slice 7 (52.5 yards), under the roof.
    renderer.readRenderTargetPixels(atlas, (atlas.width * 7) / 8, (atlas.height * 3) / 8, 1, 1, bytes);
    return [...bytes];
  }
  try {
    move(-5770);
    const first = await until((s) => s.skies[0]?.[1] === 1);
    roof.visible = false;
    step(1800);
    const lit = probe();
    roof.visible = true;
    step(1800);
    const dark = probe();
    check(
      lit[0] > dark[0] + 5 && lit[1] > 0 && lit[2] === dark[2],
      'Unexpected light transport ' + JSON.stringify({ lit, dark }),
    );
    move(-5830);
    const both = await until(
      (s) => s.skies.length === 2 && s.skies.every(([, weight]) => weight > 0 && weight < 1),
    );
    const last = await until((s) => s.skies.length === 1 && s.skies[0][1] === 1 && s.sky !== first.sky);
    check(last.light !== first.light, 'Area unchanged');
    check(!renderer.getContext().getError(), 'GL error');
    return { lit, dark, first: first.light, last: last.light, overlap: both.skies, final: last.skies };
  } finally {
    region.reset();
    roof.geometry.dispose();
    roof.material.dispose();
    u.noiseMap.value.dispose();
    sky.geometry.dispose();
    sky.material.dispose();
    renderer.dispose();
  }
}
