import { ui, attr, localizedOption, matchesName } from './language.js';
import * as T from 'three';
import { assetPack, placement, landscape, instanceCuller } from '/engine/rendering/renderer.js';
import { streaming, span, north, west, address } from '/engine/rendering/stream.js';

const $ = (id) => document.getElementById(id);
const center = (x, y) => new T.Vector3(north - (y - 48.5) * span, west - (x - 30.5) * span, 0);
const label = (x, y) => x + ', ' + y;

async function binary(url, signal) {
  const response = await fetch('/api/' + url, { signal, cache: 'no-store' });
  if (!response.ok) throw Error((await response.json()).error);
  return response.arrayBuffer();
}

// The stream loads a single ADT at a time. Reserve all shared entries before
// awaiting I/O so unloading the last neighbor cannot close their ImageBitmaps.
function textures() {
  const cache = new Map();
  let bytes = 0;
  async function acquire(ids, progress, signal, dense) {
    const fresh = [],
      owned = [];
    for (const id of ids) {
      let record = cache.get(id);
      if (!record) {
        record = { id, refs: 0, size: 0 };
        cache.set(id, record);
        fresh.push(record);
      }
      record.refs++;
      owned.push(record);
    }
    function release() {
      for (const record of owned)
        if (--record.refs === 0) {
          cache.delete(record.id);
          bytes -= record.size;
          record.texture?.image?.close?.();
          record.texture?.dispose();
        }
    }
    let cursor = 0,
      done = 0;
    async function decode(r, chunk) {
      let bitmap;
      if (chunk.size)
        try {
          bitmap = await createImageBitmap(chunk, {
            premultiplyAlpha: 'none',
            colorSpaceConversion: 'none',
          });
        } catch {
          /* a missing BLP should not hide the terrain */
        }
      const texture = bitmap
        ? new T.Texture(bitmap)
        : new T.DataTexture(new Uint8Array([144, 148, 150, 255]), 1, 1);
      texture.flipY = false;
      texture.wrapS = texture.wrapT = T.RepeatWrapping;
      texture.colorSpace = String(r.id).startsWith('mask-') ? T.NoColorSpace : T.SRGBColorSpace;
      texture.anisotropy = 2;
      texture.needsUpdate = true;
      r.texture = texture;
      r.size = texture.image.width * texture.image.height * 4;
      bytes += r.size;
    }
    async function worker() {
      while (cursor < fresh.length) {
        signal.throwIfAborted();
        const batch = fresh.slice(cursor, cursor + 24);
        cursor += 24;
        const raw = await binary(
          'map-textures?dense=' + Number(dense) + '&keys=' + batch.map((r) => r.id).join(','),
          signal,
        );
        const view = new DataView(raw);
        let off = 0;
        await Promise.all(
          batch.map((r) => {
            const len = view.getUint32(off, true);
            off += 4;
            const block = new Blob([new Uint8Array(raw, off, len)], { type: 'image/webp' });
            off += len;
            return decode(r, block);
          }),
        );
        signal.throwIfAborted();
        done += batch.length;
        progress?.(done / fresh.length);
      }
    }
    const results = await Promise.allSettled(Array.from({ length: 3 }, worker));
    const bad = results.find((r) => r.status === 'rejected');
    if (bad) {
      release();
      throw bad.reason;
    }
    return { maps: owned.map((r) => r.texture), release };
  }
  return {
    acquire,
    get size() {
      return cache.size;
    },
    get bytes() {
      return bytes;
    },
  };
}

async function build(tile, data, buffer, maps) {
  const pack = assetPack(tile.group, data, buffer, maps);
  const { geometry, materials } = pack;
  tile.height = landscape(tile, data.terrain, pack.f32, pack.bytes);
  const [land, water] = tile.group.children;
  const wmo = new T.Group(),
    m2 = new T.Group(),
    cullers = [];
  tile.group.add(wmo, m2);
  tile.layers = { land, water, m2, wmo };
  let start = performance.now();
  async function pause() {
    await new Promise((resolve) => setTimeout(resolve, 0));
    start = performance.now();
  }
  try {
    for (const [key, b] of Object.entries(data.buildings)) {
      const id = Number(key.split('-')[0]);
      for (const obj of b.groups) {
        if (!obj.parts.length) continue;
        if (performance.now() - start > 8) await pause();
        const [g, m] = geometry(obj);
        for (const loc of b.placements) {
          const mesh = new T.Mesh(g, m);
          mesh.applyMatrix4(placement(loc));
          mesh.userData = { id, source: data.source };
          mesh.matrixAutoUpdate = false;
          wmo.add(mesh);
        }
      }
    }
    for (const [id, obj] of Object.entries(data.props)) {
      if (!obj.placements?.length || !obj.parts.length) continue;
      if (performance.now() - start > 8) await pause();
      const mesh = new T.InstancedMesh(...geometry(obj), obj.placements.length);
      mesh.userData = { id: Number(id), source: data.source };
      obj.placements.forEach((loc, i) => {
        mesh.setMatrixAt(i, placement(loc));
        if (obj.tints) {
          const rgb = obj.tints[i];
          mesh.setColorAt(
            i,
            rgb ? new T.Color(...rgb.map((c) => 0.35 + (0.78 * c) / 255)) : new T.Color(1, 1, 1),
          );
        }
      });
      m2.add(mesh);
      if (mesh.count > 2) cullers.push(instanceCuller(mesh));
    }
  } finally {
    tile.extra.push(...materials.values());
  }
  const last = new T.Vector3(Infinity, 0, 0);
  tile.update = (cam, visible) => {
    for (const [key, layer] of Object.entries(tile.layers)) layer.visible = visible[key];
    if (visible.m2 && last.distanceToSquared(cam.position) > 36) {
      for (const cull of cullers) cull(cam.position);
      last.copy(cam.position);
    }
  };
  tile.attach = () => {};
}

function panel(data, tiles, stream, cam, actions) {
  const { visit, signal, toast } = actions;
  const listen = (id, event, callback) => $(id).addEventListener(event, callback, { signal });
  const choice = $('mapChoice'),
    grid = $('tileGrid'),
    ctx = grid.getContext('2d');
  const main = data.maps.slice(0, 5),
    rest = data.maps.slice(5).sort((a, b) => a[1].localeCompare(b[1]));
  const maps = [...main, ...rest];
  function filter() {
    const q = $('mapFilter').value.trim().toLowerCase();
    const list = maps.filter(([id, title]) => matchesName(title, q) || String(id).includes(q));
    choice.replaceChildren(...list.map(([id, title]) => localizedOption(title + '  ·  ' + id, id)));
    if (q)
      choice.prepend(localizedOption(list.length ? '选择匹配地图 · ' + list.length : '没有匹配的地图', ''));
    choice.value = q ? '' : data.id;
  }
  $('mapFilter').value = '';
  filter();
  listen('mapFilter', 'input', filter);
  listen('mapFilter', 'keydown', (e) => {
    if (e.key === 'Enter' && choice.options.length === 2) visit(Number(choice.options[1].value));
  });
  ui($('mapCount'), data.maps.length + ' 张');
  ui($('tileCount'), data.tiles.length + ' 块');
  listen('mapChoice', 'change', () => {
    if (choice.value) visit(Number(choice.value));
  });
  function jump(tile) {
    if (!tile) return toast('此坐标没有地形，请选择网格中的有效地块');
    actions.jump(tile);
  }
  listen('tileJump', 'submit', (e) => {
    e.preventDefault();
    jump(tiles.get([Number($('col').value), Number($('row').value)].join(',')));
  });
  const places = [
    ['闪金镇', 777832],
    ['暴风城', 777627],
    ['西部荒野', 778242],
    ['卡利姆多', 782779],
    ['诺森德', 822688],
    ['外域', 828395],
  ];
  $('places').replaceChildren(
    ...places.map(([name, id]) => {
      const b = document.createElement('button');
      ui(b, name);
      b.dataset.id = id;
      b.addEventListener('click', () => visit(id), { signal });
      return b;
    }),
  );
  let hover, shown, current, timer, gridState;
  const cols = data.tiles.map((t) => t[0]),
    rows = data.tiles.map((t) => t[1]);
  const minX = Math.min(...cols),
    minY = Math.min(...rows);
  const width = Math.max(...cols) - minX + 1,
    height = Math.max(...rows) - minY + 1;
  const n = Math.max(5, width, height) + 2,
    step = 512 / n;
  const ox = minX - Math.floor((n - width) / 2),
    oy = minY - Math.floor((n - height) / 2);
  function card(tile) {
    if (!tile || shown === tile) return;
    shown = tile;
    const [x, y, id, , mini] = tile;
    ui($('tileName'), 'ADT  ' + label(x, y));
    ui($('tileID'), 'ID  ' + id);
    $('mini').hidden = !mini;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (mini) $('mini').src = '/api/texture?mode=thumb&id=' + mini;
    }, 100);
  }
  signal.addEventListener(
    'abort',
    () => {
      clearTimeout(timer);
      $('mini').removeAttribute('src');
    },
    { once: true },
  );
  listen('tileInspect', 'click', () => {
    if (shown) actions.inspectTile(shown);
  });
  function cell(e) {
    const bounds = grid.getBoundingClientRect();
    return tiles.get(
      [
        ox + Math.floor(((e.clientX - bounds.left) * n) / bounds.width),
        oy + Math.floor(((e.clientY - bounds.top) * n) / bounds.height),
      ].join(','),
    );
  }
  listen('tileGrid', 'pointermove', (e) => {
    hover = cell(e);
    grid.style.cursor = hover ? 'pointer' : 'default';
    card(hover || current);
  });
  listen('tileGrid', 'pointerleave', () => {
    hover = null;
    card(current);
  });
  listen('tileGrid', 'click', (e) => jump(cell(e)));
  return () => {
    const p = cam.position,
      [x, y] = address(p.x, p.y);
    const tile = tiles.get([x, y].join(','));
    if (tile && tile !== current) {
      current = tile;
      $('col').value = x;
      $('row').value = y;
      if (!hover) card(current);
    }
    const state = [x, y, hover?.[2], ...stream.active.keys()].join('/');
    if (gridState === state) return;
    gridState = state;
    ctx.clearRect(0, 0, 512, 512);
    for (const t of data.tiles) {
      const [a, b] = t;
      ctx.fillStyle = t === hover ? '#fadd99' : stream.active.has(a + ',' + b) ? '#5de0c4' : '#3c5561';
      ctx.fillRect((a - ox) * step, (b - oy) * step, step - 1.5, step - 1.5);
    }
    ctx.beginPath();
    ctx.arc((x - ox + 0.5) * step, (y - oy + 0.5) * step, Math.max(7, step * 0.27), 0, 2 * Math.PI);
    ctx.fillStyle = '#ffd079';
    ctx.fill();
    ctx.strokeStyle = '#15222e';
    ctx.lineWidth = 2;
    ctx.stroke();
  };
}

export function mapView(renderer, data, actions) {
  const { signal, pick, setMessage } = actions;
  const canvas = renderer.domElement;
  const scene = new T.Scene(),
    cam = new T.PerspectiveCamera(62, 1, 0.25, 560);
  cam.up.set(0, 0, 1);
  scene.background = new T.Color(0xabcbd5);
  scene.fog = new T.Fog(0xabcbd5, 90, 258);
  const sun = new T.DirectionalLight(0xffefd3, 2.05);
  sun.position.set(6, -3, 9);
  const sky = new T.HemisphereLight(0xf4f6ff, 0xb2a388, 1.8);
  sky.position.set(0, 0, 1);
  scene.add(sky, sun);
  const tiles = new Map(data.tiles.map((t) => [t.slice(0, 2).join(','), t]));
  const manifest = {
    tiles: data.tiles,
    async readTile(col, row, signal) {
      const raw = await binary('tile?id=' + data.id + '&col=' + col + '&row=' + row, signal);
      const bytes = new DataView(raw).getUint32(0, true);
      return {
        data: JSON.parse(new TextDecoder().decode(new Uint8Array(raw, 4, bytes))),
        buffer: raw.slice(4 + bytes),
      };
    },
  };
  const stream = streaming(scene, manifest, textures(), build);
  const visible = { land: true, m2: true, wmo: true, water: true };
  const home = tiles.get([data.focus % 64, Math.floor(data.focus / 64)].join(','));
  const marker = new T.Box3Helper(new T.Box3(), 0xffdf89);
  marker.visible = false;
  scene.add(marker);
  function deselect() {
    marker.visible = false;
    pick(null);
  }
  function hit(e) {
    const rect = canvas.getBoundingClientRect();
    const ray = new T.Raycaster();
    ray.far = 248;
    ray.setFromCamera(
      new T.Vector2(
        ((e.clientX - rect.left) * 2) / rect.width - 1,
        1 - ((e.clientY - rect.top) * 2) / rect.height,
      ),
      cam,
    );
    const targets = [];
    for (const t of stream.active.values()) {
      if (visible.land) targets.push(t.layers.land);
      for (const key of ['m2', 'wmo'])
        if (visible[key]) for (const obj of t.layers[key].children) if (obj.visible) targets.push(obj);
    }
    const result = ray.intersectObjects(targets, false)[0];
    if (!result?.object.userData.id) return deselect();
    const { object, instanceId } = result;
    const matrix = object.matrixWorld.clone();
    if (object.isInstancedMesh) {
      const local = new T.Matrix4();
      object.getMatrixAt(instanceId, local);
      matrix.multiply(local);
    }
    if (!object.geometry.boundingBox) object.geometry.computeBoundingBox();
    marker.box.copy(object.geometry.boundingBox).applyMatrix4(matrix);
    marker.visible = true;
    pick(object.userData.id, object.userData.source);
  }
  const keys = new Set();
  let yaw = 0,
    pitch = 0,
    drag,
    ready = false,
    clock = 0,
    frames = 0,
    fps = 0;
  const view = () => ({ position: cam.position.toArray(), yaw, pitch });
  function orient() {
    const vec = new T.Vector3(
      Math.cos(yaw) * Math.cos(pitch),
      Math.sin(yaw) * Math.cos(pitch),
      Math.sin(pitch),
    );
    cam.lookAt(vec.add(cam.position));
  }
  function reset() {
    const [x, y] = home;
    const p = cam.position.copy(center(x, y));
    yaw = 0;
    pitch = -0.57;
    if (data.id === 775971 && x === 31 && y === 49) {
      p.set(-36, -6, 24);
      yaw = -0.76;
      pitch = -0.32;
    } else {
      p.x -= 58;
      const floor = stream.height(p.x, p.y),
        surface = stream.height.water(p.x, p.y);
      p.z = Math.max(floor, surface ?? floor) + 82;
      // Towers and canopies can be higher than the terrain directly below.
      const tile = stream.at(p.x, p.y);
      tile.group.updateMatrixWorld(true);
      const probe = new T.Raycaster(p, new T.Vector3(Math.cos(pitch), 0, Math.sin(pitch)), 0, 32);
      for (let i = 0; i < 4 && probe.intersectObject(tile.group, true).length; i++) {
        p.z += 24;
        pitch -= 0.115;
        probe.ray.direction.set(Math.cos(pitch), 0, Math.sin(pitch));
      }
    }
    orient();
  }
  function step(delta) {
    const next = cam.position.clone().add(delta);
    if (stream.at(next.x, next.y)) cam.position.copy(next);
    else cam.position.z = next.z;
  }
  const bind = (node, event, fn, opts = {}) => node.addEventListener(event, fn, { signal, ...opts });
  bind(canvas, 'contextmenu', (e) => e.preventDefault());
  bind(canvas, 'pointerdown', (e) => {
    document.activeElement?.blur();
    canvas.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, yaw, pitch, moved: false };
  });
  bind(canvas, 'pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    yaw = drag.yaw - dx * 0.004;
    pitch = T.MathUtils.clamp(drag.pitch - dy * 0.004, -1.55, 1.55);
    orient();
  });
  bind(canvas, 'pointerup', (e) => {
    if (drag && !drag.moved && e.button === 0) hit(e);
    drag = null;
  });
  bind(canvas, 'lostpointercapture', () => (drag = null));
  bind(
    canvas,
    'wheel',
    (e) => {
      e.preventDefault();
      step(
        cam
          .getWorldDirection(new T.Vector3())
          .multiplyScalar(-Math.sign(e.deltaY) * Number($('pace').value) * 0.25),
      );
    },
    { passive: false },
  );
  bind(window, 'keydown', (e) => {
    if (!ready || e.target.matches('input,select') || e.metaKey || e.altKey || e.ctrlKey || $('intro').open)
      return;
    if (e.code === 'KeyF') actions.jump(home);
    if (e.code === 'Escape' && marker.visible) deselect();
    if (
      ['KeyW', 'KeyS', 'KeyD', 'KeyA', 'KeyQ', 'KeyE', 'Space', 'ShiftLeft', 'ShiftRight'].includes(e.code)
    ) {
      e.preventDefault();
      keys.add(e.code);
    }
  });
  bind(window, 'keyup', (e) => keys.delete(e.code));
  bind($('pace'), 'change', () => $('pace').blur());
  bind(window, 'blur', () => {
    keys.clear();
    drag = null;
  });
  bind(document, 'focusin', (e) => {
    if (e.target.matches('input,select')) keys.clear();
  });
  for (const b of $('layers').children) {
    b.setAttribute('aria-pressed', 'true');
    bind(b, 'click', () => {
      const key = b.dataset.layer;
      b.setAttribute('aria-pressed', String((visible[key] = !visible[key])));
      if (marker.visible) deselect();
    });
  }
  actions.jump = (tile) => {
    if (tile === home && ready && stream.active.has(tile.slice(0, 2).join(','))) {
      reset();
      deselect();
      return;
    }
    actions.visit(tile[2]);
  };
  actions.inspectTile = (tile) => {
    marker.visible = false;
    pick(tile[3] || tile[2]);
  };
  bind($('homeMap'), 'click', () => actions.jump(home));
  const draw = panel(data, tiles, stream, cam, actions);
  ui($('hint'), '拖动转向　·　WASD 飞行　·　Q / E 升降　·　Shift 加速　·　点击选取');
  ui($('badge'), '地图');
  ui($('name'), data.name);
  ui($('sub'), '读取地形和摆放信息…');
  ui($('flightStats'), '');
  async function start(saved) {
    let target = home;
    if (saved) target = tiles.get(address(...saved.position).join(',')) ?? home;
    const [x, y] = target;
    cam.position.copy(center(x, y));
    draw();
    setMessage('正在加载地块 ' + label(x, y) + '…', true);
    await stream.load(
      x,
      y,
      (f) => {
        if (!signal.aborted) setMessage('正在加载模型贴图 ' + Math.round(f * 100) + '%', true);
      },
      signal,
    );
    signal.throwIfAborted();
    if (saved) {
      cam.position.fromArray(saved.position);
      yaw = saved.yaw;
      pitch = saved.pitch;
      orient();
    } else reset();
    ready = true;
    draw();
  }
  function frame(dt) {
    if (!ready) return;
    const aspect = canvas.clientWidth / canvas.clientHeight;
    if (aspect !== cam.aspect && Number.isFinite(aspect)) {
      cam.aspect = aspect;
      cam.updateProjectionMatrix();
    }
    const v = cam
      .getWorldDirection(new T.Vector3())
      .multiplyScalar(Number(keys.has('KeyW')) - Number(keys.has('KeyS')));
    const right = Number(keys.has('KeyD')) - Number(keys.has('KeyA'));
    v.x += right * Math.sin(yaw);
    v.y -= right * Math.cos(yaw);
    v.z += Number(keys.has('KeyE') || keys.has('Space')) - Number(keys.has('KeyQ'));
    const speed = Number($('pace').value) * (keys.has('ShiftLeft') || keys.has('ShiftRight') ? 2.5 : 1);
    const moving = v.lengthSq() > 0;
    const ahead = moving
      ? cam.position.clone().addScaledVector(v.normalize(), Math.min(speed * 1.6, 170))
      : null;
    if (moving) step(v.multiplyScalar(dt * speed));
    const p = cam.position;
    stream.update(p, ahead);
    frames++;
    const ground = stream.at(p.x, p.y)?.height(p.x, p.y);
    if (ground !== undefined) {
      const altitude = Math.max(0, p.z - ground - 50);
      scene.fog.near = Math.hypot(90, altitude);
      scene.fog.far = Math.hypot(258, altitude + 50);
      if (cam.far < scene.fog.far + 40 || cam.far > scene.fog.far + 360) {
        cam.far = scene.fog.far + 180;
        cam.updateProjectionMatrix();
      }
    }
    for (const tile of stream.active.values()) tile.update(cam, visible);
    renderer.render(scene, cam);
    const now = performance.now();
    if (now - clock >= 350 || !clock) {
      fps = Math.round((frames * 1000) / (now - clock));
      frames = 0;
      clock = now;
      const active = stream.at(p.x, p.y);
      const memory = Math.round((stream.stats.bytes + stream.textureBytes) / 1048576);
      ui(
        $('sub'),
        'ADT ' +
          label(...address(p.x, p.y)) +
          '   ·   高度 ' +
          Math.round(p.z + 55) +
          '   ·   ' +
          (stream.loading
            ? '加载 ' + stream.loading + '…'
            : !active
              ? stream.missing(p.x, p.y)
              : '自由飞行'),
      );
      ui($('flightStats'), stream.active.size + ' 块 · ' + memory + ' MiB · ' + fps + ' FPS');
      attr(
        $('flightStats'),
        'title',
        '已载入 ' +
          stream.stats.loaded +
          '，已卸载 ' +
          stream.stats.unloaded +
          '，共享纹理 ' +
          stream.textures +
          ' 张。内存仅估算地块数据和解码贴图。',
      );
      draw();
    }
  }
  return {
    frame,
    view,
    deselect,
    start,
    get ready() {
      return ready;
    },
    dispose() {
      ready = false;
      stream.dispose();
      marker.dispose();
      scene.clear();
      renderer.renderLists.dispose();
    },
  };
}
