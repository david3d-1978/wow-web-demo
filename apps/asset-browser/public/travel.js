import * as T from 'three';
import { Bilingual, ui, attr, matchesName } from './language.js';
import { resources } from './model-data.js';
import { lastMount } from './gear-controls.js';
import { configureRide, groundMotion, releaseRig, saddlePosition, summon } from '/engine/animation/riding.js';
import { mountSounds } from '/engine/animation/mount-audio.js';
import { piloting } from '/engine/animation/piloting.js';

const $ = (id) => document.getElementById(id);
const msg = (zh, en) => new Bilingual(zh, en);
const slotsKey = 'casc-travel-slots';
const lastKey = 'casc-travel-mount';
const defaults = ['swiftHorse', 'ride-129-17697', 'ride-417-38046', 'ride-1744-112642', 'ride-2922-140847'];
export function readSetting(key) {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
}
export function saveSetting(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}
let pending;
function catalog() {
  return (pending ??= fetch('/api/travel', { cache: 'no-store' })
    .then(async (response) => {
      if (!response.ok) throw Error('Mount catalog');
      const { entries } = await response.json();
      return new Map(entries.map((row) => [row.id, row]));
    })
    .catch((e) => {
      pending = null;
      throw e;
    }));
}

// Only one terrain or WMO session owns the keyboard and the slot bar.
export function travelUI({ signal, map, toast, enter, leave, getWalker }) {
  const bar = $('travelBar'),
    picker = $('travelPicker'),
    query = $('travelSearch'),
    list = $('travelList');
  const saved = readSetting(slotsKey);
  const slots = Array.isArray(saved) && saved.length === 5 ? saved : defaults.slice();
  const on = (el, event, fn) => el.addEventListener(event, fn, { signal });
  let entries,
    page = 0,
    ticket = 0,
    selected;
  const show = (el, text) => ui(el, text);
  const freeHint = '拖动转向　·　WASD 飞行　·　Q / E 升降　·　Shift 加速　·　点击选取';
  function close() {
    picker.hidden = true;
    $('travelJournal').setAttribute('aria-expanded', 'false');
    if (picker.contains(document.activeElement)) document.activeElement.blur();
    list.replaceChildren();
  }
  function update() {
    const walker = getWalker(),
      current = walker?.mount();
    const mode = !walker ? 'free' : current ? 'ride' : 'walk';
    bar.dataset.mode = mode;
    if (map)
      show(
        $('hint'),
        !walker
          ? freeHint
          : current?.flying
            ? '空格起飞 · X 下降 · H 隐藏界面'
            : 'WASD 移动 · 空格跳跃 · J 坐骑 · H 隐藏界面',
      );
    bar.dataset.mount = current?.id ?? '';
    for (const b of document.querySelectorAll('#travelModes button')) {
      b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
    }
    $('travelSlots').hidden = !walker;
    $('travelJournal').hidden = !walker;
    $('travelLeave').hidden = !current;
    $('rideSound').hidden = !current;
    if (current)
      attr(
        $('travelLeave'),
        'title',
        msg('地面静止时按 Z 播放坐骑特殊动作', 'Press Z for a mount special while standing still'),
      );
    if (current) show($('travelLeave'), walker.flying() ? msg('降落', 'Land') : msg('下马', 'Dismount'));
    for (const b of $('travelSlots').children)
      b.setAttribute('aria-pressed', String(!!current && current.id === b.dataset.rideKey));
    if (walker && !entries) load();
  }
  function name(h) {
    if (!h.alias) return h.label;
    return /[\u3400-\u9fff]/.test(h.label) ? msg(h.label, h.alias) : msg(h.alias, h.label);
  }
  function icon(h) {
    const image = new Image();
    image.src = '/api/travel-icon?key=' + h.id;
    image.alt = '';
    image.draggable = false;
    return image;
  }
  function assign(index, id) {
    if (id?.startsWith('display-')) {
      id = [...entries.values()].find((h) => h.display === Number(id.slice(8)))?.id;
      if (!id) return;
    }
    if (id !== null && !entries?.has(id)) return;
    const old = slots.indexOf(id);
    if (id && old >= 0) slots[old] = slots[index];
    slots[index] = id;
    saveSetting(slotsKey, slots);
    drawSlots();
    if (!picker.hidden) renderList();
  }
  function draggable(button, h) {
    button.draggable = true;
    button.ondragstart = (e) => {
      e.dataTransfer.setData('text/plain', h.id);
      e.dataTransfer.effectAllowed = 'copyMove';
    };
  }
  function drawSlots() {
    const buttons = slots.map((id, i) => {
      const h = entries?.get(id);
      const b = document.createElement('button');
      b.dataset.rideKey = h?.id ?? '';
      const number = document.createElement('kbd');
      number.textContent = i + 1;
      if (h) {
        b.append(icon(h));
        draggable(b, h);
        attr(b, 'title', name(h));
      } else b.textContent = '+';
      b.append(number);
      b.onclick = () => (h ? use(h.id) : open());
      b.oncontextmenu = (e) => {
        e.preventDefault();
        assign(i, null);
      };
      b.ondragover = (e) => e.preventDefault();
      b.ondrop = (e) => {
        e.preventDefault();
        assign(i, e.dataTransfer.getData('text/plain'));
      };
      return b;
    });
    $('travelSlots').replaceChildren(...buttons);
    update();
  }
  async function load() {
    try {
      const result = await catalog();
      if (signal.aborted || entries) return;
      entries = result;
      drawSlots();
    } catch {
      if (!signal.aborted) toast(msg('坐骑列表加载失败', 'Could not load mounts'));
    }
  }
  function renderList() {
    const q = query.value.trim().toLowerCase(),
      kind = $('travelType').value;
    const matches = [...entries.values()].filter(
      (h) =>
        (!kind || h.flying === (kind === 'air')) &&
        (!q || matchesName(h.label, q) || h.alias?.toLowerCase().includes(q) || h.id.includes(q)),
    );
    const size = 6;
    page = Math.max(0, Math.min(page, Math.ceil(matches.length / size) - 1));
    $('travelPrev').disabled = page === 0;
    $('travelNext').disabled = (page + 1) * size >= matches.length;
    $('travelPage').textContent = (matches.length ? page + 1 : 0) + ' / ' + Math.ceil(matches.length / size);
    list.replaceChildren(
      ...matches.slice(page * size, (page + 1) * size).map((h) => {
        const b = document.createElement('button'),
          text = document.createElement('span'),
          type = document.createElement('small');
        b.dataset.rideKey = h.id;
        show(text, name(h));
        show(type, h.flying ? msg('飞行', 'Flying') : msg('地面', 'Ground'));
        b.append(icon(h), text, type);
        b.onclick = () => use(h.id);
        draggable(b, h);
        return b;
      }),
    );
    if (!matches.length) show(list, msg('没有匹配的坐骑', 'No matching mounts'));
  }
  async function open() {
    if (!picker.hidden) {
      close();
      return;
    }
    if (!entries) await load();
    if (!entries || signal.aborted) return;
    if (!getWalker() && !(await enter())) return;
    if (signal.aborted) return;
    document.body.classList.remove('travelClean');
    picker.hidden = false;
    $('travelJournal').setAttribute('aria-expanded', 'true');
    query.value = '';
    page = 0;
    renderList();
    query.focus();
  }
  async function use(id, display) {
    close();
    const intent = ++ticket;
    if (!entries) await load();
    if (signal.aborted || !entries || intent !== ticket) return;
    const h = id ? entries.get(id) : [...entries.values()].find((row) => row.display === display);
    if (!h) return toast(msg('当前坐骑不可用', 'Mount unavailable'));
    const walker = getWalker() ?? (await enter());
    if (!walker || signal.aborted || intent !== ticket) return;
    try {
      bar.setAttribute('aria-busy', 'true');
      await walker.ride(h);
      if (signal.aborted || walker !== getWalker() || intent !== ticket) return;
      if (walker.mount()?.id === h.id) {
        selected = h.id;
        saveSetting(lastKey, h.id);
      }
      update();
    } catch (e) {
      if (!signal.aborted && e.name !== 'AbortError') toast(e.message);
    } finally {
      if (!signal.aborted && intent === ticket) bar.removeAttribute('aria-busy');
    }
  }
  function ride(display) {
    const id = selected || readSetting(lastKey);
    const target = display || (!id && lastMount()?.display);
    return target ? use(null, target) : use(id || defaults[0]);
  }
  function walk() {
    ticket++;
    close();
    bar.removeAttribute('aria-busy');
    if (getWalker()) getWalker().dismount();
    else enter();
    update();
  }
  function free() {
    ticket++;
    close();
    leave();
    update();
  }
  $('travelModes').hidden = !map;
  bar.hidden = false;
  on($('travelFree'), 'click', free);
  on($('travelWalk'), 'click', walk);
  on($('travelRide'), 'click', () => {
    if (!getWalker()?.mount()) ride();
  });
  on($('travelLeave'), 'click', walk);
  on($('travelJournal'), 'click', open);
  on($('travelClose'), 'click', close);
  on(query, 'input', () => {
    page = 0;
    renderList();
  });
  on($('travelType'), 'change', () => {
    page = 0;
    renderList();
  });
  on($('travelPrev'), 'click', () => {
    page--;
    renderList();
  });
  on($('travelNext'), 'click', () => {
    page++;
    renderList();
  });
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey || document.querySelector('dialog[open]')) return;
      if (e.code === 'Escape' && !picker.hidden) {
        e.stopImmediatePropagation();
        e.preventDefault();
        close();
        return;
      }
      if (e.target.matches('input,textarea,select')) return;
      if (e.code === 'KeyZ' && !e.repeat && picker.hidden) getWalker()?.special();
      if (e.code === 'Escape' && map && getWalker()) {
        e.stopImmediatePropagation();
        free();
        return;
      }
      if (e.code === 'KeyJ' || e.code === 'KeyH' || /^Digit[1-5]$/.test(e.code)) {
        e.preventDefault();
        if (e.repeat) return;
        if (e.code === 'KeyH') document.body.classList.toggle('travelClean');
        else if (e.code === 'KeyJ') open();
        else {
          const id = slots[Number(e.code.slice(-1)) - 1];
          if (id) use(id);
          else open();
        }
      }
    },
    { signal, capture: true },
  );
  signal.addEventListener(
    'abort',
    () => {
      close();
      document.body.classList.remove('travelClean');
      bar.hidden = true;
      bar.removeAttribute('aria-busy');
      $('travelSlots').replaceChildren();
      delete bar.dataset.mount;
      delete bar.dataset.mode;
      delete bar.dataset.state;
    },
    { once: true },
  );
  update();
  return { ride, free, update, close };
}

// Travel packs use the same DB2 display, SKEL animation and attached FX as the game.
export function travelMount({ rig, body, contact, world, scene, signal, notice, changed, grounded }) {
  const outdoors = !!world.stream;
  const human = { mesh: body, shadow: contact };
  const button = $('rideSound');
  let enabled = readSetting('casc-ride-sound') !== false;
  const cues = mountSounds({
    signal,
    enabled: () => enabled,
    surface: () => world.footing?.(body.position) ?? 'stone',
  });
  button.setAttribute('aria-pressed', String(enabled));
  button.addEventListener(
    'click',
    () => {
      enabled = !enabled;
      if (!enabled) cues.silence();
      saveSetting('casc-ride-sound', enabled);
      button.setAttribute('aria-pressed', String(enabled));
    },
    { signal },
  );
  const pilot = outdoors ? piloting({ human, world, notice, audio: cues }) : null;
  let active,
    loading,
    arrival = 0,
    landing = 0;
  const seat = new T.Vector3(),
    up = new T.Vector3(0, 0, 1),
    probe = new T.Vector3();
  function dispose(asset) {
    if (!asset) return;
    releaseRig(asset.mount);
    asset.root.removeFromParent();
    for (const [g] of asset.geometry.values()) g.dispose();
    for (const mat of asset.pack.materials.values()) mat.dispose();
    for (const tex of asset.maps) tex.dispose();
  }
  function clear() {
    loading?.abort();
    loading = null;
    if (human.airborne) pilot.reset();
    cues.clear();
    dispose(active);
    active = human.mount = null;
    arrival = landing = 0;
    body.rotation.set(0, 0, body.rotation.z);
  }
  function dismount() {
    if (human.airborne) {
      pilot.descend();
      return;
    }
    clear();
    changed();
  }
  async function ride(entry) {
    if (human.mount?.id === entry.id) {
      dismount();
      return;
    }
    if (human.airborne) return notice(msg('请先降落', 'Land before changing mounts'));
    if (!grounded()) return notice(msg('落地后再召唤', 'Land before summoning'));
    loading?.abort();
    const control = (loading = new AbortController());
    const request = AbortSignal.any([signal, control.signal]);
    const asset = await resources(null, { travel: entry.id }, request);
    let accepted = false;
    try {
      request.throwIfAborted();
      if (!grounded() || human.airborne) return;
      const h = { ...entry, speed: 2, airSpeed: entry.flying ? 3.8 : 0 };
      const mount = (asset.mount = asset.pack.createRig(asset.data.actor, entry.id));
      configureRide(h, mount, rig);
      mount.mesh.scale.setScalar(h.scale);
      const head = (mount.mountInfo.seat?.height ?? 0) * h.scale;
      h.height = T.MathUtils.clamp(head + rig.height * (h.posture === 0 ? 1 : 0.68), 2.15, 4.5);
      if (world.cast(probe.copy(body.position).setZ(body.position.z + 0.1), up, h.height - 0.1) < Infinity)
        return notice(msg('空间不足，请到开阔处召唤', 'Not enough headroom. Move into the open.'));
      loading = null;
      clear();
      human.mount = h;
      active = asset;
      accepted = true;
      scene.add(asset.root);
      arrival = summon(mount, h);
      cues.summon(h, mount);
      changed();
    } finally {
      if (!accepted) dispose(asset);
    }
  }
  function animate(dt, base) {
    const mount = active.mount,
      h = human.mount;
    if (human.airborne) {
      arrival = 0;
      pilot.animate(mount, dt);
      cues.update(dt, base, true);
    } else {
      mount.mesh.position.copy(body.position);
      mount.mesh.rotation.copy(body.rotation);
      if (base) arrival = landing = 0;
      if (arrival <= 0) mount.play(groundMotion(mount, h, base, landing > 0));
      arrival = Math.max(0, arrival - dt);
      landing = Math.max(0, landing - dt);
      const elapsed = dt * (base === 5 ? 1.52 : 1);
      mount.mixer.update(elapsed);
      cues.update(elapsed, base);
    }
    if (mount.seat) {
      saddlePosition(mount, seat);
      rig.mesh.position.copy(seat);
      rig.mesh.rotation.copy(mount.mesh.rotation);
      rig.play(h.posture ?? 91);
      rig.mixer.update(dt);
    }
  }
  return {
    clear,
    ride,
    dismount,
    special() {
      if (!active || human.airborne || !grounded() || arrival > 0) return;
      arrival = cues.special();
      if (!arrival) notice(msg('当前坐骑没有可用的特殊动作', 'No special animation available'));
    },
    mount: () => human.mount,
    flying: () => !!human.airborne,
    forecast: () => pilot?.predict(),
    lift() {
      if (!pilot || !human.mount?.airSpeed) return false;
      const result = pilot.start();
      if (result) changed();
      return result;
    },
    fly(dt, yaw, fwd, strafe, climb) {
      pilot.move(dt, yaw, fwd, strafe, climb, 0);
      if (!human.airborne) {
        landing = active.mount.duration(human.mount.actions.land);
        changed();
      }
    },
    animate,
    effects(dt, camera, visible) {
      if (!active) return;
      active.root.visible = visible;
      if (visible) active.mount.updateGear(dt, camera);
    },
  };
}
