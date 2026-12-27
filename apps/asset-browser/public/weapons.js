import * as T from 'three';
import { Bilingual, ui, attr, localizedOption } from './language.js';
import { studio, studioActor } from './studio.js';
import { resources } from './model-data.js';
import { ridingRoom, weaponName } from './gear-controls.js';
import { dressParts } from '/engine/rendering/raid-sets.js';

const $ = (id) => document.getElementById(id);
const canvas = $('view');
const { scene, controls, renderer, camera, platform, edge } = studio(canvas);
const colors = [
  '#aaaeb7',
  '#edeff1',
  '#53e981',
  '#69abff',
  '#cb8aff',
  '#ffa54b',
  '#f2d39b',
  '#69e7df',
  '#70cfef',
];
const kinds = new Map(),
  qualities = new Map();
let db,
  kit,
  selected,
  fitting = false,
  active,
  preview,
  lookup,
  page = 0,
  effects = true,
  last = 0;

function message(value) {
  $('progress').hidden = !value;
  ui($('progress'), value);
}

let dirty = true;
controls.addEventListener('change', () => {
  dirty = true;
});
function reset() {
  if (!active) return;
  dirty = true;
  const h = active.height;
  controls.minDistance = Math.min(0.8, h * 0.45);
  controls.maxDistance = Math.max(14, h * 9);
  if (active.rig) {
    controls.target.set(0, 0, h * 0.52);
    const d = h * Math.max(3.05, 2.48 / camera.aspect);
    camera.position.set(d, -d * 0.36, h * 0.71);
  } else {
    controls.target.set(0, 0, 0);
    const d = Math.max(0.25, (2.56 * h) / Math.min(1, camera.aspect));
    camera.position.set(0.16 * d, d, 0.1 * d);
  }
  controls.update();
  active.reset();
}
new ResizeObserver(() => {
  const w = canvas.clientWidth,
    h = canvas.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  reset();
}).observe(canvas);
renderer.setAnimationLoop((now) => {
  const dt = Math.min(0.08, (now - last) / 1000);
  last = now;
  if (!active || document.hidden) return;
  controls.update();
  if (active.still && !dirty) return;
  dirty = false;
  active.rig?.mixer.update(dt);
  active.update(dt, camera, effects);
  renderer.render(scene, camera);
});

// Use the same equipment shader, timeline and effect space as a held weapon.
// Rotate a parent, leaving the authored bones and particle sockets intact.
function single(bundle, signal) {
  const { root, data, maps, pack } = bundle;
  const pivot = new T.Group();
  const lease = { maps, release: () => maps.forEach((t) => t.dispose()) };
  const layer = dressParts(
    root,
    { parts: [[1, data.weapon]] },
    pack,
    lease,
    { bones: [pivot], sockets: { 1: 0 }, mesh: pivot },
    signal,
    false,
    scene,
  );
  const geo = layer.parts[0].piece.geometry;
  geo.computeBoundingBox();
  const size = geo.boundingBox.getSize(new T.Vector3());
  const center = geo.boundingBox.getCenter(new T.Vector3());
  const angle = selected.kind === 'shield' ? Math.PI / 2 : 0.85 - Math.PI;
  pivot.rotation.y = angle;
  pivot.position.copy(center.applyQuaternion(pivot.quaternion)).negate();
  scene.add(pivot);
  const weaponRig = layer.parts[0].rig;
  const action = $('action');
  action.replaceChildren(localizedOption('站立', 0));
  if (weaponRig?.actions[160]) action.add(localizedOption(new Bilingual('拉弓', 'Draw'), 160));
  if (weaponRig?.actions[161]) action.add(localizedOption(new Bilingual('发射', 'Fire'), 161));
  return {
    weaponRig,
    height: Math.max(0.1, size.x, size.y, size.z),
    still: !layer.parts[0].rig && !layer.parts[0].motion && !layer.sparks.sources.length,
    update: layer.update,
    reset: () => layer.sparks.reset(),
    dispose() {
      layer.dispose();
      pivot.removeFromParent();
    },
    missing: bundle.missing.length,
  };
}

function clear() {
  active?.dispose();
  active = null;
  renderer.renderLists.dispose();
  renderer.clear();
}
async function show(tryOn) {
  preview?.abort();
  preview = new AbortController();
  const { signal } = preview;
  fitting = tryOn;
  $('studio').classList.toggle('fitting', fitting);
  $('single').setAttribute('aria-pressed', !fitting);
  $('fit').setAttribute('aria-pressed', fitting);
  platform.visible = edge.visible = fitting;
  $('action').disabled = true;
  $('note').textContent = '';
  const { race, sex, raid } = kit.state;
  const fid = db.bodies[race + sex];
  const key = fitting ? fid + '/' + raid : selected?.id;
  if (active?.key !== key) clear();
  if (!fitting && !selected?.file) return message('当前外观缺少可用模型');
  message(fitting ? '正在试穿…' : '正在搭配装备…');
  try {
    if (!active) {
      const bundle = fitting
        ? await resources(fid, { raid }, signal)
        : await resources(null, { weapon: selected.id }, signal);
      if (signal.aborted) {
        bundle.maps.forEach((t) => t.dispose());
        return;
      }
      active = fitting ? studioActor(bundle, scene, signal, $('action')) : single(bundle, signal);
      active.key = key;
      if (!fitting) {
        files(bundle.data.skins);
        if (bundle.data.fallback?.length) ui($('note'), '使用同模型替代贴图');
      }
      reset();
    }
    if (fitting) await active.equip(kit.look(), signal);
    if (signal.aborted) return;
    $('action').disabled = !fitting && $('action').options.length < 2;
    if (active.missing)
      ui($('note'), new Bilingual('未加载贴图 · ' + active.missing, 'Missing textures · ' + active.missing));
    message('');
  } catch (error) {
    if (!signal.aborted) {
      clear();
      message(error.message);
    }
  }
}
function files(skins) {
  $('files').replaceChildren();
  function link(id, title) {
    if (!id) return;
    const el = document.createElement('a');
    el.href = '/resources#' + id;
    el.textContent = title;
    $('files').append(el);
  }
  link(selected.file, selected.path + ' · ' + selected.file);
  for (const [slot, f] of Object.entries(skins)) link(f, 'BLP [' + slot + '] ' + f);
}
function choose(item) {
  selected = item;
  history.replaceState(null, '', '#' + item.id);
  for (const btn of $('weapons').children) btn.setAttribute('aria-pressed', btn.dataset.id === item.id);
  $('equipMain').disabled = !item.file || !item.canMain;
  $('equipOff').disabled = !item.file || !item.canOff;
  $('fit').disabled = !item.file;
  $('name').style.setProperty('--quality', colors[item.quality] || '#c3cbd4');
  ui($('name'), weaponName(item));
  const kind = kinds.get(item.kind),
    quality = qualities.get(item.quality);
  ui(
    $('source'),
    new Bilingual(...['zh', 'en'].map((lang) => [quality[lang], kind[lang], '#' + item.item].join('  ·  '))),
  );
  $('meta').replaceChildren();
  for (const [label, id] of Object.entries({
    Item: item.item,
    ItemModifiedAppearance: item.modified,
    ItemAppearance: item.appearance,
    ItemDisplayInfo: item.display,
  })) {
    if (!id) continue;
    const row = document.createElement('div'),
      value = document.createElement('span');
    value.textContent = id;
    row.append(value, label);
    $('meta').append(row);
  }
  files(item.skins);
  if (fitting && item.file) wear();
  else show(false);
}
function wear(hand = selected?.canMain ? 'main' : 'off', notify = true) {
  if (selected?.file) kit.wear(selected, hand, notify);
}

function entry(item) {
  const button = document.createElement('button'),
    icon = document.createElement('img'),
    name = document.createElement('span'),
    sub = document.createElement('small');
  button.dataset.id = item.id;
  button.setAttribute('aria-pressed', selected?.id === item.id);
  button.style.setProperty('--quality', colors[item.quality] || '#c3cbd4');
  button.onclick = () => choose(item);
  icon.alt = '';
  icon.loading = 'lazy';
  icon.width = icon.height = 38;
  if (item.icon) icon.src = '/api/texture?mode=thumb&id=' + item.icon;
  const kind = kinds.get(item.kind),
    quality = qualities.get(item.quality);
  const suffix = ' · #' + item.item + (item.modifier ? ' / ' + item.modifier : '');
  ui(name, weaponName(item));
  ui(sub, item.file ? new Bilingual(kind.zh + suffix, kind.en + suffix) : '当前外观缺少可用模型');
  attr(
    button,
    'title',
    new Bilingual(
      ...['zh', 'en'].map((lang) =>
        [item[lang] || item.name, quality[lang], kind[lang] + suffix].join(' · '),
      ),
    ),
  );
  name.append(sub);
  button.append(icon, name);
  return button;
}
async function json(path, signal) {
  const response = await fetch(path, { signal }),
    result = await response.json();
  if (!response.ok) throw Error(result.error);
  return result;
}
async function search(n = 0, initial = false) {
  lookup?.abort();
  lookup = new AbortController();
  const { signal } = lookup;
  try {
    const params = new URLSearchParams({
      page: n,
      q: $('query').value,
      kind: $('kind').value,
      quality: $('quality').value,
    });
    const [data, room] = await Promise.all([
      json('/api/weapons?' + params, signal),
      initial
        ? json('/api/raids', signal).then(async (data) => [data, await ridingRoom(data, signal)])
        : null,
    ]);
    if (signal.aborted) return;
    if (initial) {
      for (const [key, zh, en] of data.kinds) {
        kinds.set(key, new Bilingual(zh, en));
        $('kind').add(localizedOption(kinds.get(key), key));
      }
      data.qualities.forEach(([zh, en], i) => {
        const key = i === 9 ? -1 : i;
        qualities.set(key, new Bilingual(zh, en));
        $('quality').add(localizedOption(qualities.get(key), key));
      });
      const { items, rows } = data.stats;
      ui(
        $('count'),
        new Bilingual(items + ' 件物品 · ' + rows + ' 条记录', items + ' items · ' + rows + ' entries'),
      );
    }
    page = n;
    const list = $('weapons');
    list.replaceChildren(...data.items.map(entry));
    list.scrollTop = 0;
    const pages = Math.ceil(data.total / data.size);
    $('prev').disabled = !n;
    $('next').disabled = n + 1 >= pages;
    $('pages').textContent = (pages ? n + 1 : 0) + ' / ' + pages + '  ·  ' + data.total;
    if (!data.total) {
      const empty = document.createElement('p');
      ui(empty, '本机没有匹配的物品');
      list.append(empty);
    }
    if (initial) [db, kit] = room;
    if (!selected && kit) {
      if (data.total) choose(data.items[0]);
      else message('本机没有匹配的物品');
    }
  } catch (error) {
    if (!signal.aborted) message(error.message);
  }
}
const hash = location.hash.slice(1);
if (/^(w\d+-)?\d+$/.test(hash)) $('query').value = hash;
await search(0, true);
if (kit) {
  kit.bind((reason) => {
    if (!fitting && reason === 'suit' && selected?.file) wear();
    else show(true);
  });
  $('rideRace').onchange = $('rideSex').onchange = () => {
    kit.save({ race: $('rideRace').value, sex: $('rideSex').value });
    if (fitting) show(true);
    else if (selected?.file) wear();
  };
  $('action').onchange = () => (active?.rig ?? active?.weaponRig)?.play(Number($('action').value));
  $('single').onclick = () => show(false);
  $('fit').onclick = () => wear();
  $('equipMain').onclick = () => wear('main');
  $('equipOff').onclick = () => wear('off');
  for (const id of ['tryRide', 'setMapRide'])
    $(id).addEventListener('click', (e) => {
      if (!fitting) wear(undefined, false);
      if (!e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) preview?.abort();
    });
  $('spin').onclick = () =>
    $('spin').setAttribute('aria-pressed', (controls.autoRotate = !controls.autoRotate));
  $('effects').onclick = () => $('effects').setAttribute('aria-pressed', (effects = !effects));
  $('reset').onclick = reset;
  let timer;
  $('query').oninput = () => {
    clearTimeout(timer);
    lookup?.abort();
    timer = setTimeout(() => search(), 180);
  };
  $('kind').onchange = $('quality').onchange = () => {
    clearTimeout(timer);
    search();
  };
  $('prev').onclick = () => search(page - 1);
  $('next').onclick = () => search(page + 1);
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) location.reload();
  });
}
