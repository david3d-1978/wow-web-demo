import { ui, attr, localizedOption, localizedText, matchesName } from './language.js';
import * as T from 'three';
import { OrbitControls } from '/three/OrbitControls.js';
import { resources } from './model-data.js';
import { fitAvatar } from './fitting.js';
import { controlsFor } from './gear-controls.js';
import { tiersFor, preferredVariant, classLabel } from '/engine/rendering/raid-sets.js';
const $ = (id) => document.getElementById(id);
const canvas = $('view'),
  scene = new T.Scene(),
  camera = new T.PerspectiveCamera(29, 1, 0.025, 90);
camera.up.set(0, 0, 1);
const renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const controls = new OrbitControls(camera, canvas);
controls.enablePan = false;
controls.enableDamping = true;
controls.minDistance = 0.85;
controls.maxDistance = 14;
const key = new T.DirectionalLight(0xffedd4, 2.18),
  rim = new T.DirectionalLight(0xabceff, 2.8);
key.position.set(4, -3, 5);
rim.position.set(-4, 2, 3);
scene.add(key, rim, new T.HemisphereLight(0xfffaff, 0xc6ad98, 1.85));
const platform = new T.Mesh(
  new T.CylinderGeometry(0.86, 0.9, 0.055, 80),
  new T.MeshStandardMaterial({ color: 0x273443, roughness: 0.72 }),
);
platform.rotation.x = Math.PI / 2;
platform.position.z = -0.04;
scene.add(platform);
const edge = new T.Mesh(new T.RingGeometry(0.81, 0.817, 80), new T.MeshBasicMaterial({ color: 0xb29b69 }));
edge.position.z = -0.01;
scene.add(edge);
let active,
  controller,
  kit,
  handsRequest,
  db,
  selected,
  role = 0,
  helm = true,
  last = 0;
const message = (text) => {
  $('progress').hidden = !text;
  ui($('progress'), text);
};
function reset() {
  const h = active?.height || 2;
  controls.target.set(0, 0, h * 0.52);
  const distance = h * Math.max(3.02, 2.1 / camera.aspect);
  camera.position.set(distance, -distance * 0.28, h * 0.71);
  controls.update();
}
new ResizeObserver(() => {
  const w = canvas.clientWidth,
    h = canvas.clientHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  reset();
}).observe(canvas);
renderer.setAnimationLoop((now) => {
  const dt = Math.min(0.08, (now - last) / 1000);
  last = now;
  if (!active) return;
  controls.update();
  active.rig.mixer.update(dt);
  active.update(dt, camera);
  renderer.render(scene, camera);
});
function create(bundle, signal) {
  const { root, data } = bundle;
  const avatar = fitAvatar(bundle, scene, signal);
  const rig = avatar.rig;
  const previous = $('action').value;
  $('action').replaceChildren();
  for (const [id, name] of [
    [0, '站立'],
    [4, '行走'],
    [5, '奔跑'],
    [25, '战斗待机'],
    [17, '单手攻击'],
    [53, '施法'],
    [67, '挥手'],
    [91, '骑乘姿势'],
  ])
    if (rig.actions[id]) $('action').add(localizedOption(name, id));
  if (rig.actions[previous] && [...$('action').options].some((x) => x.value === previous))
    $('action').value = previous;
  rig.play(Number($('action').value));
  rig.mixer.update(0.1);
  scene.add(root);
  avatar.height = data.actor.bones[rig.sockets[11]][3] + 0.32;
  return avatar;
}
async function changeHands() {
  if (!active) return;
  handsRequest?.abort();
  handsRequest = new AbortController();
  const signal = AbortSignal.any([controller.signal, handsRequest.signal]);
  message('正在搭配装备…');
  try {
    await active.equip(kit.look(), signal);
    if (signal.aborted) return;
    message('');
    details(active.outfit.data, active.missing);
  } catch (error) {
    if (!signal.aborted) message('装备加载失败 · ' + error.message);
  }
}
function details(suit, missingCount) {
  if (!$('parts').childElementCount)
    $('parts').replaceChildren(
      ...suit.pieces.map((p) => {
        const row = document.createElement('div'),
          icon = document.createElement('img'),
          id = document.createElement('small');
        icon.src = '/api/texture?mode=thumb&id=' + p.icon;
        icon.alt = '';
        ui(id, '#' + p.id);
        attr(row, 'title', 'ItemDisplayInfo ' + p.display);
        row.append(icon, localizedText(p.label), id);
        return row;
      }),
    );
  $('files').replaceChildren(
    ...active
      .layers()
      .flatMap((layer) => layer.data.parts)
      .map(([slot, m]) => {
        const a = document.createElement('a');
        a.href = '/resources#' + m.file;
        ui(
          a,
          ({
            0: '盾',
            1: '主手',
            2: '左手',
            11: '头',
            5: '右肩',
            6: '左肩',
            53: '腰',
            12: '背',
            '-1': '护甲',
          }[slot] || '模型') +
            ' · ' +
            m.file,
        );
        return a;
      }),
  );
  const errors = [...suit.missing];
  if (missingCount > errors.length) errors.push('贴图 ' + (missingCount - errors.length) + ' 张');
  ui($('note'), errors.length ? '部分资源缺失 · ' + errors.join('、') : '');
}
async function show(row) {
  selected = row;
  kit.save({ role, raid: row.id, race: $('race').value, sex: $('sex').value });
  controller?.abort();
  controller = new AbortController();
  const { signal } = controller;
  active?.dispose();
  active = null;
  renderer.renderLists.dispose();
  renderer.clear();
  $('parts').replaceChildren();
  $('files').replaceChildren();
  ui($('note'), '');
  ui($('name'), row.name);
  ui($('source'), 'T' + row.tier + '　·　' + row.source + '　·　' + classLabel(row, role, db.classes));
  ui($('setID'), 'TransmogSet ' + row.id);
  history.replaceState(null, '', '#' + row.id + '-' + role);
  message('正在试穿…');
  const fid = db.bodies[$('race').value + $('sex').value];
  try {
    const bundle = await resources(fid, { raid: row.id }, signal);
    if (signal.aborted) {
      bundle.maps.forEach((t) => t.dispose());
      return;
    }
    active = create(bundle, signal);
    reset();
    await changeHands();
  } catch (e) {
    if (!signal.aborted) {
      console.warn(e);
      message('试穿失败 · ' + e.message);
    }
  }
}
function pick(group, id) {
  $('variant').replaceChildren(...group.map((r) => localizedOption(r.variant, r.id)));
  const row = group.find((r) => r.id === id) ?? preferredVariant(group);
  $('variant').value = row.id;
  $('variant').onchange = () => show(group.find((r) => r.id === Number($('variant').value)));
  for (const b of $('tiers').children) b.setAttribute('aria-pressed', b.dataset.tier == row.tier);
  show(row);
}
function list(id) {
  const q = $('query').value.trim().toLowerCase();
  const groups = tiersFor(db, role)
    .map((group) =>
      group.filter(
        (r) =>
          !q ||
          't' + r.tier === q ||
          [r.name, r.source].some((v) => matchesName(v, q)) ||
          String(r.id) === q,
      ),
    )
    .filter((a) => a.length);
  ui($('count'), db.classes[role] + ' · ' + groups.length + ' 代');
  $('tiers').replaceChildren(
    ...groups.map((group) => {
      const r = preferredVariant(group),
        btn = document.createElement('button'),
        t = document.createElement('b'),
        desc = document.createElement('span'),
        label = document.createElement('small');
      ui(t, 'T' + r.tier);
      ui(label, r.source + ' · ' + group.length + ' 款');
      desc.append(localizedText(r.name), label);
      btn.append(t, desc);
      btn.dataset.tier = r.tier;
      attr(btn, 'title', r.name);
      btn.onclick = () => pick(group);
      return btn;
    }),
  );
  if (!groups.length) {
    ui($('tiers'), '　没有匹配的套装');
    return;
  }
  const group =
    groups.find((g) => g.some((r) => r.id === id)) ||
    groups.find((g) => g[0].tier === selected?.tier) ||
    groups[0];
  pick(group, id);
  $('tiers').querySelector('[aria-pressed=true]').scrollIntoView({ block: 'nearest' });
}
$('helm').onclick = () => {
  helm = !helm;
  $('helm').setAttribute('aria-pressed', helm);
  kit?.save({ helm });
  active?.outfit.dress(helm);
};
$('reset').onclick = reset;
$('spin').onclick = () => {
  $('spin').setAttribute('aria-pressed', (controls.autoRotate = !controls.autoRotate));
};
$('action').onchange = () => active?.rig.play(Number($('action').value));
try {
  db = await (await fetch('/api/raids')).json();
  kit = controlsFor(db, changeHands);
  $('race').value = kit.state.race;
  $('sex').value = kit.state.sex;
  helm = kit.state.helm;
  $('helm').setAttribute('aria-pressed', helm);
  const [target, cls] = location.hash
    ? location.hash.slice(1).split('-').map(Number)
    : [kit.state.raid, kit.state.role];
  const initial = db.sets.find((r) => r.id === target);
  role =
    initial && !(initial.mask & (1 << cls))
      ? Math.log2(initial.mask & -initial.mask)
      : db.classes[cls]
        ? cls
        : 0;
  $('role').replaceChildren(...db.classes.map((c, i) => localizedOption(c, i)));
  $('role').value = role;
  $('role').onchange = () => {
    role = Number($('role').value);
    $('query').value = '';
    list();
  };
  let timer;
  $('query').oninput = () => {
    clearTimeout(timer);
    timer = setTimeout(() => list(selected?.id), 150);
  };
  $('race').onchange = $('sex').onchange = () => show(selected);
  list(target);
} catch (e) {
  message('无法读取团本套装 · ' + e.message);
}
