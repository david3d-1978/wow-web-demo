import { Bilingual, ui, attr, localizedOption, localizedText, matchesName } from './language.js';
import { studio, studioActor } from './studio.js';
import { resources } from './model-data.js';
import { controlsFor } from './gear-controls.js';
import { tiersFor, preferredVariant, classLabel } from '/engine/rendering/raid-sets.js';
const $ = (id) => document.getElementById(id);
const canvas = $('view'), { scene, camera, renderer, controls } = studio(canvas);
let active,
  controller,
  kit,
  handsRequest,
  db,
  selected,
  role = 0,
  helm = true,
  last = 0;
// A user can leave for the map before the outfit finishes downloading.
// Cancel that preview only for same-tab navigation.
$('setMapRide').addEventListener('click', (e) => {
  if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.defaultPrevented) return;
  if (!$('progress').hidden) {
    controller?.abort();
    handsRequest?.abort();
  }
});
window.addEventListener('pageshow', (e) => {
  if (e.persisted && controller?.signal.aborted && selected) show(selected);
});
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
        const title = 'ItemDisplayInfo ' + p.display;
        const ids = p.fallback?.map((x) => x[2]).join(', ');
        attr(row, 'title', ids
          ? new Bilingual(title + ' · 借用同款配色 BLP ' + ids, title + ' · Alternate color BLP ' + ids)
          : title);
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
    active = studioActor(bundle, scene, signal, $('action'));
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
  kit = await controlsFor(db, changeHands);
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
