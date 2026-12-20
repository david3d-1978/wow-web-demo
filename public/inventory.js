import { roster } from './mine-roster.js';
import { sets, statLabels, gearStats, rewardFor } from './class-gear.js';
import { mightEffects, setTooltip } from './might.js';
import { loadBuild, combatStats } from './talent-data.js';
import * as T from '/three/three.module.js';
import { createTrade, price, effectText, condition } from './trade.js';

const $ = (id) => document.getElementById(id);
import { weapons, initialGear } from './classes.js';
const quality = ['', '#f4f1df', '#55ef48', '#51a6ff', '#c17aff'];
const ui = (id) => '/data/ui' + id + '.webp';
const drops = {
  bear: ['pike', 'greaves'],
  gnoll: ['battleAxe', 'fists'],
  murloc: ['shortBow', 'crimson'],
  bandit: ['claymore', 'saber'],
  kobold: ['warHammer', 'apprenticeStaff'],
  miner: ['greaves', 'helm'],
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
const empty = (role) => ({
  gear: initialGear(role),
  bag: [
    ...(role === 'mage'
      ? ['clothHead', 'sparkWand', 'clothShoulder']
      : role === 'archer'
        ? ['leatherHead', 'lightCrossbow', 'leatherShoulder']
        : ['helm', 'crimson', 'pauldrons']),
    ...Array(13).fill(null),
  ].map((id) => (id ? { id, n: 1 } : null)),
  money: 0,
  kills: {},
});

function dressingRoom(world, human) {
  const scene = new T.Scene(),
    avatar = human.copyAvatar?.() ?? world.avatar(human.bodyKey);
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
    avatar.play(weapons[world.equipment.items[gear.main]?.weapon]?.[1] ?? 0);
    avatar.mixer.update(0.12);
    avatar.mesh.rotation.z = 0;
    const head = avatar.head.getWorldPosition(new T.Vector3());
    camera.position.copy(head).add(new T.Vector3(1.29, -0.5, 0.17));
    camera.lookAt(head);
    camera.aspect = 0.9;
    camera.updateProjectionMatrix();
    avatar.updateGear(0, camera);
    view.render(scene, camera);
    const ctx = $('face').getContext('2d');
    ctx.clearRect(0, 0, 144, 144);
    ctx.drawImage(canvas, 0, 30, 540, 540, 0, 0, 144, 144);
    const height = human.height / 2.1;
    camera.position.set(5.25 * Math.max(0.8, height), 0, 1.52 * height);
    camera.lookAt(0, 0, 1.08 * height);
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
  const { items, slots } = world.equipment;
  const role = human.role,
    might = world.equipment.sets[role];
  const mightCount = (type = role) =>
    world.equipment.sets[type].filter((id) => state.gear[items[id].slot] === id).length;
  const preview = dressingRoom(world, human),
    pending = new Set(),
    audio = combat.audio;
  const info = $('itemInfo'),
    panel = $('sheet'),
    bag = $('bag');
  let state = empty(human.role),
    drag = null,
    toastTimer;
  try {
    const old = human.profile.data.state;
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
      Object.keys(slots).every(
        (k) =>
          old.gear?.[k] === null ||
          items[old.gear?.[k]]?.slot === k ||
          (k === 'off' && items[old.gear.off]?.hands === 1),
      )
    )
      state = old;
    else if (old !== null) throw new Error('角色装备存档格式异常');
  } catch {
    throw new Error('无法读取当前角色的存档，已保留原数据。请刷新后选择其他角色。');
  }
  state.role = human.role;
  state.journal ??= {};
  state.level ??= 1;
  state.xp ??= 0;
  loadBuild(state);
  state.condition ??= {};
  // Old saves could pair Frostmourne with a shield. Keep even the
  // durability of the displaced piece when all 16 slots were occupied.
  if (items[state.gear.main]?.hands === 2 && state.gear.off) {
    state.displaced = { id: state.gear.off, durability: condition(state, 'off') };
    state.gear.off = null;
    delete state.condition.off;
  }
  state.buyback ??= [];
  state.potionUntil ??= 0;
  // Learn on acquisition, including old saves that sold the Hogger reward.
  // The collection is per character and independent of equipment durability.
  const appearances = new Set(state.collectedArmor ?? []);
  function rememberArmor() {
    const reward = state.journal.marshal;
    if (reward?.done && (reward.setId ?? 209) === sets[role].id)
      for (const key of might) appearances.add(items[key].itemId);
    for (const entry of [...Object.values(state.gear), ...state.bag, ...state.buyback]) {
      const item = items[entry?.id ?? entry];
      if (item?.setId && item.itemId) appearances.add(item.itemId);
    }
    if (appearances.size !== (state.collectedArmor?.length ?? 0)) state.collectedArmor = [...appearances];
  }
  rememberArmor();
  function persist() {
    rememberArmor();
    human.profile.write('state', state);
  }
  function apply() {
    const tier = state.level - 1;
    const stats = { ...combatStats(state.talents), intellect: 0, agility: 0, spellPower: 0 };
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
      for (const prop of ['intellect', 'agility', 'spellPower']) stats[prop] += items[id][prop] ?? 0;
      if (slot === 'off' && items[id].hands === 1) stats.offDamage = Math.round(items[id].attack * 0.6);
      else stats.attack += items[id].attack;
      stats.armor += items[id].armor;
    }
    stats.might = mightEffects(role === 'warrior' ? mightCount() : 0);
    gearStats(stats, role, mightCount());
    combat.equip(usable, stats, state.gear);
    preview.dress(state.gear);
    $('stats').innerHTML = [
      ['生命值', stats.health],
      ['攻击力', human.power + (stats.offDamage ? ' + ' + stats.offDamage : '')],
      ['护甲', stats.armor],
      ['物理减伤', ((100 * stats.armor) / (250 + stats.armor)).toFixed(1) + '%'],
      ['暴击率', Math.round(stats.crit * 100) + '%'],
      ['普攻间隔', (human.dual ? human.period * 0.62 : human.period).toFixed(2) + ' 秒'],
      ...(role === 'mage'
        ? [
            ['智力', stats.intellect],
            ['法术强度', stats.spellPower],
          ]
        : role === 'archer'
          ? [
              ['敏捷', stats.agility],
              ['射程', stats.range + ' 码'],
            ]
          : []),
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
      slot = typeof from === 'string' ? from : to === 'off' && item.hands === 1 ? 'off' : item.slot,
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
    if (typeof from === 'string' && typeof to === 'string') return;
    if (typeof from === 'number') {
      if (item.role && item.role !== role) return notice('当前职业无法穿戴该装备');
      if (slot === 'off' && item.weapon === 'wand') return notice('魔杖只能装备在主手');
      if (slot === 'off' && items[state.gear.main]?.hands === 2) return notice('请先换下双手武器');
      if (slot === 'off' && item.hands === 1 && items[state.gear.main]?.hands !== 1)
        return notice('双持需要先装备单手主武器');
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
      if (item.hands === 2 && state.gear.off) {
        if (!put(next, state.gear.off, undefined, condition(state, 'off')))
          return notice('背包空间不足，无法同时卸下主手和副手');
        state.gear.off = null;
        delete state.condition.off;
      }
      state.gear[slot] = id;
      state.condition[slot] = durability;
      audio.play(slot === 'back' || item.material === '布甲' ? 'cloth' : 'equip');
      notice('已装备 ' + item.title);
    } else {
      if (typeof to === 'number' && next[to]) {
        if (items[next[to].id].slot !== slot && !(slot === 'off' && items[next[to].id].hands === 1)) {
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
      if (slot === 'main' && items[state.gear.off]?.hands === 1) {
        state.gear.main = state.gear.off;
        state.condition.main = condition(state, 'off');
        state.gear.off = null;
        delete state.condition.off;
      } else {
        state.gear[slot] = null;
        delete state.condition[slot];
      }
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
    const slot = !inBag ? ref : it?.slot || ref;
    info.classList.toggle('hasSet', !!it?.setId);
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
        (it.kind
          ? it.kind === 'food'
            ? '食物'
            : '药水'
          : it.weapon
            ? weapons[it.weapon][0] +
              (it.hands === 2
                ? ' · 占用双手'
                : it.weapon === 'wand'
                  ? ' · 主手'
                  : slot === 'off'
                    ? ' · 副手'
                    : ' · 可双持')
            : slots[slot][0] + (it.material ? ' · ' + it.material : '')) +
        (inBag ? '' : '　已装备') +
        '</div>';
      for (const [prop, name] of statLabels) {
        const n = it[prop] ?? 0,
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
      if (inBag && it.hands === 1 && it.weapon !== 'wand')
        text += '<div>Shift + 右键或拖到副手可双持</div>';
      if (it.setId)
        text += setTooltip(world.equipment, state, mightCount(it.role ?? 'warrior'), human.shield, it.role);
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
        else change(ref, inBag && e.shiftKey && item.hands === 1 ? 'off' : undefined);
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
    if (state.displaced && put(state.bag, state.displaced.id, undefined, state.displaced.durability)) {
      delete state.displaced;
      persist();
    }
    info.hidden = true;
    const order = Object.keys(slots);
    $('wearLeft').replaceChildren(...order.slice(0, 6).map(slotButton));
    $('wearRight').replaceChildren(...order.slice(6).map(slotButton));
    const count = mightCount();
    $('mightPanel').hidden = !count && !state.bag.some((entry) => might.includes(entry?.id));
    $('mightCount').textContent = sets[role].title + '　' + count + ' / 8';
    $('equipMight').hidden = !state.bag.some((entry) => might.includes(entry?.id));
    $('bagSlots').replaceChildren(...state.bag.map((_, i) => slotButton(i)));
    const free = state.bag.filter((s) => !s).length;
    $('freeSlots').textContent = free;
    $('bagCount').textContent = state.displaced ? '腾空一格取回副手' : 16 - free + ' / 16';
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
  // The longer solo route has no repair vendor. Batch routine wear in
  // the instance and preserve the normal penalty for dying.
  const wearCount = { offAttack: 0, attack: 0, hit: 0, block: 0 };
  human.wear = (event) => {
    if (world.stream.instance && event in wearCount && ++wearCount[event] % 5 !== 0) return;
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
              ? items[state.gear.off]?.hands === 1
                ? event === 'offAttack'
                  ? 2
                  : 0
                : event === 'block'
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
    if (drop.mine && !world.inCave) return notice('请进入矿洞再拾取');
    if (drop.mine) {
      const from = human.mesh.position.clone(),
        dir = drop.point.clone().sub(from);
      from.z += 0.85;
      const distance = dir.length();
      if (distance > 0.1 && world.hit(from, dir.normalize(), distance)) return notice('战利品被遮挡');
    }
    // A full equipment bag leaves the regular item in place. Quest items
    // go straight to the journal and can only be claimed once per corpse.
    const questItems = drop.questLoot?.take() ?? [];
    drop.questLoot = null;
    drop.marker.title = '';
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
      questItems
        .map(
          (q) =>
            '<div class="questLoot"><img src="' +
            ui(q.icon) +
            '">' +
            q.name +
            '　' +
            q.count +
            ' / ' +
            q.total +
            '</div>',
        )
        .join('') +
      '</div>';
    $('lootToast').hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => ($('lootToast').hidden = true), 3500);
    notice('');
    paint();
    persist();
  }
  function drop(a, questLoot) {
    if (a.loot) a.loot.owner = null;
    const n = state.kills[a.kind] || 0;
    state.kills[a.kind] = n + 1;
    persist();
    const marker = document.createElement('button');
    marker.className = 'pickup';
    marker.innerHTML = '<i></i>右键拾取';
    marker.setAttribute('aria-label', a.name + ' 战利品');
    if (questLoot) marker.title = questLoot.names.join('、');
    const pool = roster[a.kind]?.loot ?? drops[a.kind];
    const parcel = {
      dungeon: !!a.dungeon,
      mine: !!a.mineSite,
      questLoot,
      id: rewardFor(role, pool[n % pool.length], items),
      boss: !!a.boss,
      owner: a,
      marker,
      point: a.mesh.position.clone(),
      money: 10000 + Math.floor(Math.random() * 9500),
      remaining: a.dungeon && a.boss ? Infinity : 60,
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
      marker.hidden =
        (parcel.mine && !world.inCave) ||
        v.z < 0 ||
        v.z > 1 ||
        d > 45 ||
        !!world.hit(cam.position, line.normalize(), d);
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
  persist();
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
