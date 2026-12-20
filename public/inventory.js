import { mightEffects, setTooltip } from './might.js';
import { loadBuild, combatStats } from './talent-data.js';
import * as T from '/three/three.module.js';
import { createTrade, price, effectText, condition } from './trade.js';

const $ = (id) => document.getElementById(id);
const saveKey = 'goldshire.equipment.v1';
const quality = ['', '#f4f1df', '#55ef48', '#51a6ff', '#c17aff'];
const ui = (id) => '/data/ui' + id + '.webp';
const drops = {
  blackguard: ['pauldrons', 'fists'],
  miner: ['greaves', 'helm'],
  pirate: ['saber', 'crimson'],
  ogre: ['plate', 'lion'],
  shredder: ['keeper', 'pauldrons'],
  edwin: ['barb', 'defiasCape'],
  defias: ['saber', 'crimson'],
  harvest: ['plate', 'greaves'],
  riverpaw: ['lion', 'fists'],
  deer: ['saber', 'greaves'],
  wolf: ['crown', 'pauldrons'],
  rabbit: ['crimson', 'girdle'],
  boar: ['lion', 'fists'],
  sheep: ['plate', 'treads'],
};
const coins = (value) =>
  [Math.floor(value / 10000), Math.floor(value / 100) % 100, value % 100]
    .map((n, i) => '<span>' + n + '<i class="coin c' + i + '"></i></span>')
    .join('');
const empty = () => ({
  gear: {
    wrist: null,
    head: null,
    shoulder: 'mantle',
    back: 'cape',
    chest: 'mail',
    hands: 'gloves',
    waist: 'belt',
    legs: 'pants',
    feet: 'boots',
    main: 'blade',
    off: 'shield',
  },
  bag: ['helm', 'crimson', 'pauldrons', ...Array(13).fill(null)].map((id) => (id ? { id, n: 1 } : null)),
  money: 0,
  kills: {},
});

function dressingRoom(world) {
  const scene = new T.Scene(),
    avatar = world.actor('human');
  const canvas = $('doll'),
    view = new T.WebGLRenderer({ canvas, antialias: true, alpha: true });
  const camera = new T.PerspectiveCamera(29, 1, 0.02, 10);
  camera.up.set(0, 0, 1);
  scene.add(avatar.mesh, new T.AmbientLight(0xfff5df, 1.65));
  const light = new T.DirectionalLight(0xffecd0, 2.1);
  light.position.set(3, 1, 3);
  scene.add(light);
  const rim = new T.DirectionalLight(0xb7dbff, 1.6);
  rim.position.set(-2, -2, 2);
  scene.add(rim);
  view.setSize(540, 600, false);
  let start = null,
    angle = 0.58;
  canvas.onpointerdown = (e) => {
    start = e.clientX;
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove = (e) => {
    if (start !== null) {
      angle += (e.clientX - start) * 0.015;
      start = e.clientX;
    }
  };
  canvas.onlostpointercapture = () => (start = null);
  $('spinLeft').onclick = () => (angle -= Math.PI / 4);
  $('spinRight').onclick = () => (angle += Math.PI / 4);
  function dress(gear) {
    avatar.dress(gear);
    avatar.mesh.rotation.z = 0;
    camera.position.set(1.29, -0.5, 1.93);
    camera.lookAt(0, 0, 1.76);
    camera.aspect = 0.9;
    camera.updateProjectionMatrix();
    avatar.updateGear(0, camera);
    view.render(scene, camera);
    const ctx = $('face').getContext('2d');
    ctx.clearRect(0, 0, 144, 144);
    ctx.drawImage(canvas, 0, 30, 540, 540, 0, 0, 144, 144);
    camera.position.set(5.25, 0, 1.52);
    camera.lookAt(0, 0, 1.08);
  }
  function render(dt) {
    if ($('sheet').hidden) return;
    avatar.mesh.rotation.z = angle;
    avatar.mixer.update(dt);
    avatar.updateGear(dt, camera);
    view.render(scene, camera);
  }
  return { dress, render };
}

export function inventory({ world, combat, human, cam, notice }) {
  const { items, slots, might } = world.equipment;
  const mightCount = () => might.filter((id) => state.gear[items[id].slot] === id).length;
  const preview = dressingRoom(world),
    pending = new Set(),
    audio = combat.audio;
  const info = $('itemInfo'),
    panel = $('sheet'),
    bag = $('bag');
  let state = empty(),
    saved = true,
    drag = null,
    toastTimer;
  try {
    const old = JSON.parse(localStorage.getItem(saveKey));
    if (old?.gear && !Object.hasOwn(old.gear, 'wrist')) old.gear.wrist = null;
    if (
      old &&
      Number.isSafeInteger(old.money) &&
      old.money >= 0 &&
      old.bag?.length === 16 &&
      old.bag.every(
        (s) => s === null || (Object.hasOwn(items, s.id) && Number.isSafeInteger(s.n) && s.n > 0),
      ) &&
      old.kills &&
      Object.keys(slots).every((k) => old.gear?.[k] === null || items[old.gear?.[k]]?.slot === k)
    )
      state = old;
  } catch {
    saved = false;
  }
  state.journal ??= {};
  state.level ??= 1;
  state.xp ??= 0;
  loadBuild(state);
  state.condition ??= {};
  state.buyback ??= [];
  state.potionUntil ??= 0;
  function persist() {
    try {
      localStorage.setItem(saveKey, JSON.stringify(state));
    } catch {
      saved = false;
    }
    if (!saved) notice('浏览器未能保存进度，本次操作仍然有效');
  }
  function apply() {
    const tier = state.level - 1;
    const stats = combatStats(state.talents);
    stats.attack += 7 + tier * 2;
    stats.armor += tier * 3;
    stats.health += 80 + tier * 12;
    const usable = { ...state.gear };
    for (const slot of Object.keys(slots)) {
      const id = state.gear[slot];
      if (!id) continue;
      if (condition(state, slot) === 0) {
        usable[slot] = null;
        continue;
      }
      stats.health += items[id].hp;
      stats.attack += items[id].attack;
      stats.armor += items[id].armor;
    }
    stats.might = mightEffects(mightCount());
    combat.equip(usable, stats, state.gear);
    preview.dress(state.gear);
    $('stats').innerHTML = [
      ['生命值', stats.health],
      ['攻击力', human.power],
      ['护甲', stats.armor],
      ['物理减伤', ((100 * stats.armor) / (250 + stats.armor)).toFixed(1) + '%'],
      ['暴击率', Math.round(stats.crit * 100) + '%'],
      ['普攻间隔', human.period.toFixed(2) + ' 秒'],
    ]
      .map(([name, v]) => '<div>' + name + '<strong>' + v + '</strong></div>')
      .join('');
  }
  function toggle(el) {
    if (el === panel && panel.hidden && trade.opened) trade.close();
    el.hidden = !el.hidden;
    info.hidden = true;
    const name = el === panel ? 'sheet' : 'bag';
    $(el === panel ? 'toggleSheet' : 'toggleBag').setAttribute('aria-expanded', String(!el.hidden));
    audio.play(name + (el.hidden ? 'Close' : 'Open'));
  }
  for (const [el, id] of [
    [panel, 'toggleSheet'],
    [bag, 'toggleBag'],
  ]) {
    $(id).onclick = el.querySelector('.dismiss').onclick = () => toggle(el);
    el.oncontextmenu = (e) => e.preventDefault();
  }
  function key(code) {
    if (code === 'KeyC' || code === 'KeyB') {
      $('hud').hidden = false;
      toggle(code === 'KeyC' ? panel : bag);
      return true;
    }
    if (code === 'Escape' && (!panel.hidden || !bag.hidden)) {
      if (!bag.hidden) toggle(bag);
      if (!panel.hidden) toggle(panel);
      return true;
    }
    return false;
  }
  function itemAt(ref) {
    return typeof ref === 'number' ? state.bag[ref]?.id : state.gear[ref];
  }
  function put(list, id, preferred, durability = 100) {
    let i = list.findIndex((s) => s?.id === id && (s.durability ?? 100) === durability);
    if (i !== -1) {
      list[i].n++;
      return true;
    }
    i = preferred !== undefined && !list[preferred] ? preferred : list.indexOf(null);
    if (i < 0) return false;
    list[i] = { id, n: 1, durability };
    return true;
  }
  function change(from, to) {
    const id = itemAt(from);
    if (!id || from === to) return;
    const item = items[id],
      slot = item.slot,
      next = state.bag.map((s) => s && { ...s });
    info.hidden = true;
    if (typeof from === 'number' && typeof to === 'number') {
      [next[to], next[from]] = [next[from], next[to]];
      state.bag = next;
      audio.play('loot');
      persist();
      paint();
      return;
    }
    if (!combat.alive || combat.charging) {
      notice('当前无法更换装备');
      return;
    }
    if (item.kind) {
      if (to === undefined) trade.consume(from);
      else notice('消耗品不能穿戴');
      return;
    }
    if (typeof to === 'string' && to !== slot) {
      notice('该物品需要装备在' + slots[slot][0] + '部位');
      return;
    }
    if (typeof from === 'number') {
      const old = state.gear[slot];
      const durability = condition(state, from);
      if (old === id && condition(state, slot) === durability) {
        notice('已穿戴相同装备');
        return;
      }
      if (!--next[from].n) next[from] = null;
      if (old && !put(next, old, from, condition(state, slot))) {
        notice('背包已满');
        return;
      }
      state.gear[slot] = id;
      state.condition[slot] = durability;
      audio.play(slot === 'back' ? 'cloth' : 'equip');
      notice('已装备 ' + item.title);
    } else {
      if (typeof to === 'number' && next[to]) {
        if (items[next[to].id].slot !== slot) {
          notice('请拖到空格或同部位装备上');
          return;
        }
        change(to, slot);
        return;
      }
      if (!put(next, id, to, condition(state, slot))) {
        notice('背包已满');
        return;
      }
      state.gear[slot] = null;
      delete state.condition[slot];
      audio.play('unequip');
      notice('已卸下 ' + item.title);
    }
    state.bag = next;
    apply();
    paint();
    persist();
  }
  function describe(ref, btn, listing = null) {
    const id = listing?.id ?? itemAt(ref),
      it = items[id],
      inBag = typeof ref === 'number' || !!listing;
    if (!it && inBag) return;
    const slot = it?.slot || ref;
    info.classList.toggle('hasSet', it?.setId === 209);
    info.style.zoom = '';
    if (!it) info.textContent = slots[slot][0] + ' · 未装备';
    else {
      const other = items[state.gear[slot]];
      let text =
        '<strong style="color:' +
        quality[it.quality] +
        '">' +
        it.title +
        '</strong><div class="itemSlot">' +
        (it.kind ? (it.kind === 'food' ? '食物' : '药水') : slots[slot][0]) +
        (inBag ? '' : '　已装备') +
        '</div>';
      for (const [prop, name] of [
        ['attack', '攻击力'],
        ['armor', '护甲'],
        ['hp', '生命值'],
      ]) {
        const n = it[prop],
          diff = n - (other?.[prop] || 0);
        if (!n && !(inBag && diff)) continue;
        text +=
          '<div>' +
          name +
          '　+' +
          n +
          (inBag && diff
            ? ' <em class="' + (diff > 0 ? 'up' : 'loss') + '">' + (diff > 0 ? '+' : '') + diff + '</em>'
            : '') +
          '</div>';
      }
      if (it.kind) text += '<div class="up">' + effectText(it) + '</div>';
      else {
        const durability = listing ? (listing.durability ?? 100) : condition(state, ref);
        text +=
          '<div class="' +
          (durability <= 20 ? 'loss' : '') +
          '">耐久度　' +
          durability +
          ' / 100' +
          (durability ? '' : '　已损坏') +
          '</div>';
        if (inBag && other) text += '<small>当前装备　' + other.title + '</small>';
      }
      if (it.setId === 209) text += setTooltip(world.equipment, state, mightCount(), human.gear.off);
      if (it.itemId) text += '<span class="itemID">物品 ID ' + it.itemId + '</span>';
      text += '<div class="price">卖价 ' + coins(price(it, true)) + '</div>';
      const hint =
        listing?.hint ??
        (inBag && trade.opened ? '右键出售一件' : it.kind ? '右键使用' : inBag ? '右键穿戴' : '右键卸下');
      info.innerHTML = text + '<footer>' + hint + '</footer>';
    }
    info.hidden = false;
    if (info.offsetHeight > innerHeight - 12) info.style.zoom = (innerHeight - 12) / info.offsetHeight;
    const rect = btn.getBoundingClientRect(),
      zoom = Number(info.style.zoom) || 1,
      { width: w, height: h } = info.getBoundingClientRect();
    const frame = (listing ? $('shop') : inBag ? bag : panel).getBoundingClientRect();
    const preferred = inBag && !listing ? frame.left - w - 6 : frame.right + 12;
    const beside = rect.right + w + 18 < innerWidth ? rect.right + 12 : rect.left - w - 12;
    const left = preferred > 0 && preferred + w < innerWidth ? preferred : beside;
    info.style.left = Math.max(6, Math.min(left, innerWidth - w - 6)) / zoom + 'px';
    info.style.top = Math.max(6, Math.min(rect.top, innerHeight - h - 6)) / zoom + 'px';
  }
  function slotButton(ref) {
    const btn = document.createElement('button'),
      id = itemAt(ref),
      item = items[id],
      inBag = typeof ref === 'number';
    btn.className = 'itemButton';
    btn.dataset.slot = ref;
    btn.setAttribute(
      'aria-label',
      (inBag ? '背包 ' + (ref + 1) : slots[ref][0]) + ' ' + (item?.title || '空'),
    );
    if (item) {
      btn.style.setProperty('--quality', quality[item.quality]);
      btn.dataset.item = id;
      const image = document.createElement('img');
      image.src = ui(item.icon);
      image.draggable = false;
      image.alt = item.title;
      btn.append(image);
      if (item.slot) {
        const meter = document.createElement('i');
        meter.className = 'durability';
        btn.appendChild(meter);
        markDurability(btn, ref);
      } else if (item.kind !== 'food') {
        const timer = document.createElement('i');
        timer.className = 'potionTimer';
        timer.hidden = true;
        btn.appendChild(timer);
      }
      if (inBag && state.bag[ref].n > 1) {
        const count = document.createElement('b');
        count.textContent = state.bag[ref].n;
        btn.append(count);
      }
      btn.draggable = true;
      btn.oncontextmenu = (e) => {
        e.preventDefault();
        if (inBag && trade.opened) trade.sell(ref);
        else change(ref);
      };
      btn.ondblclick = () => change(ref);
      btn.onkeydown = (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          change(ref);
        }
      };
      btn.ondragstart = (e) => {
        drag = ref;
        info.hidden = true;
        e.dataTransfer.setData('text/plain', id);
        e.dataTransfer.effectAllowed = 'move';
      };
      btn.ondragend = () => {
        drag = null;
        info.hidden = true;
      };
    } else if (!inBag) btn.style.backgroundImage = 'url(' + ui(slots[ref][1]) + ')';
    btn.ondragover = (e) => {
      if (drag !== null) e.preventDefault();
    };
    btn.ondrop = (e) => {
      e.preventDefault();
      const from = drag;
      drag = null;
      if (from !== null) change(from, ref);
    };
    btn.onmouseenter = () => {
      if (drag === null) describe(ref, btn);
    };
    btn.onmouseleave = () => (info.hidden = true);
    return btn;
  }
  function paint() {
    info.hidden = true;
    const order = Object.keys(slots);
    $('wearLeft').replaceChildren(...order.slice(0, 6).map(slotButton));
    $('wearRight').replaceChildren(...order.slice(6).map(slotButton));
    const count = mightCount();
    $('mightPanel').hidden = !count && !state.bag.some((entry) => might.includes(entry?.id));
    $('mightCount').textContent = '力量套装　' + count + ' / 8';
    $('equipMight').hidden = !state.bag.some((entry) => might.includes(entry?.id));
    $('bagSlots').replaceChildren(...state.bag.map((_, i) => slotButton(i)));
    const free = state.bag.filter((s) => !s).length;
    $('freeSlots').textContent = free;
    $('bagCount').textContent = 16 - free + ' / 16';
    $('coins').innerHTML = coins(state.money);
    updateCondition();
    trade.sync();
  }
  function markDurability(btn, ref) {
    const left = condition(state, ref);
    btn.classList.toggle('broken', left === 0);
    btn.style.setProperty('--durability', left + '%');
    btn.style.setProperty('--durColor', left <= 20 ? '#ff5143' : left <= 50 ? '#ffcd45' : '#77d459');
  }
  function updateCondition() {
    const damaged = [];
    for (const slot of Object.keys(slots)) {
      if (!state.gear[slot]) continue;
      const btn = panel.querySelector('[data-slot="' + slot + '"]');
      if (btn) markDurability(btn, slot);
      if (condition(state, slot) <= 20) damaged.push(slots[slot][0]);
    }
    $('wornAlert').hidden = !damaged.length;
    $('wornAlert').textContent = '耐久不足　' + damaged.join('、');
  }
  $('wornAlert').onclick = () => {
    if (panel.hidden) toggle(panel);
  };
  human.wear = (event) => {
    let changed = false,
      broken = false;
    for (const slot of Object.keys(slots)) {
      const remaining = condition(state, slot);
      if (!state.gear[slot] || remaining <= 0) continue;
      const loss =
        event === 'death'
          ? 10
          : slot === 'main'
            ? event === 'attack'
              ? 2
              : 0
            : slot === 'off'
              ? event === 'block'
                ? 3
                : event === 'hit'
                  ? 1
                  : 0
              : event === 'hit'
                ? 1
                : 0;
      if (!loss) continue;
      changed = true;
      state.condition[slot] = Math.max(0, remaining - loss);
      if (!state.condition[slot]) broken = true;
    }
    if (changed) {
      if (broken) {
        apply();
        info.hidden = true;
        notice('装备损坏，前往武器商或护甲商修理');
      }
      updateCondition();
      persist();
    }
  };
  function remove(drop) {
    drop.marker.remove();
    pending.delete(drop);
    if (drop.owner?.loot === drop) drop.owner.loot = null;
  }
  function collect(drop) {
    if (!combat.alive) return;
    if (!drop || !pending.has(drop)) {
      notice('已拾取');
      return;
    }
    if (drop.point.distanceTo(human.mesh.position) > 9) {
      notice('请靠近战利品再拾取');
      return;
    }
    const amount = drop.money;
    state.money += amount;
    drop.money = 0;
    const received = put(state.bag, drop.id);
    if (amount) audio.play('coins');
    if (received) {
      audio.play('loot');
      remove(drop);
    }
    const it = items[drop.id];
    $('lootToast').innerHTML =
      (received
        ? '<img src="' +
          ui(it.icon) +
          '"><div>获得装备　<strong style="color:' +
          quality[it.quality] +
          '">' +
          it.title +
          '</strong>'
        : '<div>背包已满，装备留在原地') +
      (amount ? '<div class="money">' + coins(amount) + '</div>' : '') +
      '</div>';
    $('lootToast').hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => ($('lootToast').hidden = true), 3500);
    notice('');
    paint();
    persist();
  }
  function drop(a) {
    if (a.loot) a.loot.owner = null;
    const n = state.kills[a.kind] || 0;
    state.kills[a.kind] = n + 1;
    persist();
    const marker = document.createElement('button');
    marker.className = 'pickup';
    marker.innerHTML = '<i></i>右键拾取';
    marker.setAttribute('aria-label', a.name + ' 战利品');
    const parcel = {
      dungeon: !!a.dungeon,
      id: drops[a.kind][n % 2],
      owner: a,
      marker,
      point: a.mesh.position.clone(),
      money: 10000 + Math.floor(Math.random() * 9500),
      remaining: a.kind === 'edwin' ? Infinity : 60,
    };
    marker.oncontextmenu = (e) => {
      e.preventDefault();
      collect(parcel);
    };
    marker.onclick = () => collect(parcel);
    $('groundLoot').appendChild(marker);
    a.loot = parcel;
    pending.add(parcel);
  }
  function update(dt) {
    trade.update();
    preview.render(dt);
    for (const parcel of pending) {
      if (parcel.dungeon && !world.stream.instance) {
        remove(parcel);
        continue;
      }
      if ((parcel.remaining -= dt) <= 0) {
        remove(parcel);
        continue;
      }
      const { point, marker } = parcel,
        v = point.clone();
      v.z += 0.94;
      const line = v.clone().sub(cam.position),
        d = line.length();
      v.project(cam);
      marker.hidden = v.z < 0 || v.z > 1 || d > 45 || !!world.hit(cam.position, line.normalize(), d);
      marker.style.left = (v.x + 1) * 50 + '%';
      marker.style.top = (1 - v.y) * 50 + '%';
    }
  }
  const trade = createTrade({
    state,
    items,
    slots,
    combat,
    human,
    notice,
    put,
    apply,
    paint,
    persist,
    describe,
    coins,
    quality,
    toggle,
  });
  apply();
  paint();
  // Each unique quest piece occupies its own slot, so a swap can reuse that bag cell.
  $('equipMight').onclick = () => {
    if (!combat.alive || combat.charging) return;
    for (const id of might) {
      const slot = items[id].slot;
      const i = state.bag.findIndex((entry) => entry?.id === id && entry.n === 1);
      if (i < 0 || state.gear[slot] === id) continue;
      const old = state.gear[slot];
      const durability = condition(state, i);
      state.bag[i] = old ? { id: old, n: 1, durability: condition(state, slot) } : null;
      state.gear[slot] = id;
      state.condition[slot] = durability;
    }
    apply();
    paint();
    persist();
    audio.play('equip');
  };
  function reward(ids, gold) {
    const next = state.bag.map((entry) => entry && { ...entry });
    for (const id of Array.isArray(ids) ? ids : [ids]) if (!put(next, id)) return false;
    state.bag = next;
    state.money += gold * 10000;
    paint();
    return true;
  }
  return { drop, collect, key, update, state, pending, persist, apply, reward, trade, coins, paint };
}
