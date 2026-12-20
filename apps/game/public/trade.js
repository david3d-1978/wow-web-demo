import { stockFor } from './class-gear.js';
const $ = (id) => document.getElementById(id);
export const vendors = [
  {
    kind: 'weapons',
    name: '武器商科林娜',
    x: -2,
    y: 32,
    floor: 3.32,
    heading: -2,
    h: 2,
    stock: [
      'blade',
      'ember',
      'saber',
      'shield',
      'buckler',
      'lion',
      'claymore',
      'battleAxe',
      'warHammer',
      'pike',
      'shortBow',
      'apprenticeStaff',
    ],
  },
  {
    kind: 'armorer',
    name: '护甲商艾薇',
    x: 3,
    y: 28,
    floor: 3.34,
    heading: -2,
    h: 1.93,
    stock: ['helm', 'plate', 'ruby', 'fists', 'girdle', 'greaves', 'treads', 'crimson'],
  },
  {
    kind: 'inn',
    name: '旅店老板法雷',
    x: -5,
    y: -27.5,
    floor: 1.97,
    heading: 2.5,
    h: 2.03,
    stock: ['bread', 'cheese', 'ham', 'tonic', 'potion', 'fury'],
  },
];
export function condition(state, ref) {
  return (typeof ref === 'number' ? state.bag[ref]?.durability : state.condition[ref]) ?? 100;
}
export function price(item, sell = false) {
  const cost =
    item.price ??
    [0, 5000, 11000, 21000, 58000][item.quality] + (item.attack * 480 + item.armor * 160 + item.hp * 80);
  return sell ? Math.floor(cost / 4) : cost;
}
export function effectText(item) {
  if (item.kind === 'food') return '脱战进食，5 秒内恢复 ' + item.amount + ' 点生命。移动或战斗会打断。';
  return (
    '立即恢复 ' + item.amount + (item.kind === 'heal' ? ' 点生命' : ' 点怒气') + '，药水共享 15 秒冷却。'
  );
}
const describeGoods = (item) => {
  if (item.kind === 'food') return '生命 +' + item.amount + ' / 5 秒';
  if (item.kind) return (item.kind === 'rage' ? '怒气' : '生命') + ' +' + item.amount;
  return [
    ['intellect', '智力'],
    ['agility', '敏捷'],
    ['spellPower', '法强'],
    ['attack', '攻击'],
    ['armor', '护甲'],
    ['hp', '生命'],
  ]
    .filter(([k]) => item[k])
    .slice(0, 2)
    .map(([k, n]) => n + '+' + item[k])
    .join(' ');
};

export function createTrade({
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
}) {
  const panel = $('shop'),
    bag = $('bag'),
    audio = combat.audio,
    info = $('itemInfo');
  let active = null,
    tab = 'buy',
    cancel,
    openedBag = false,
    lastSecond = -1;
  const ready = () =>
    active && combat.alive && !combat.inCombat && human.mesh.position.distanceTo(active.mesh.position) <= 5;
  function message(text, bad = false) {
    $('storeNote').textContent = text;
    $('storeNote').classList.toggle('error', bad);
  }
  function done(text, sound, refresh = false) {
    if (refresh) apply();
    paint();
    persist();
    audio.play(sound);
    message(text);
    active.play(66, true);
    active.gesture = active.duration(66);
  }
  function open(npc, stop) {
    active = npc;
    cancel = stop;
    tab = 'buy';
    $('shopName').textContent = npc.job.name;
    $('shopPortrait').getContext('2d').drawImage(npc.photo, 0, 0);
    openedBag = bag.hidden;
    if (openedBag) toggle(bag);
    $('bagHint').textContent = '右键出售一件　·　双击使用';
    panel.hidden = false;
    $('storeTabs').querySelector('[data-tab=repair]').hidden = (npc.job.service ?? npc.kind) === 'inn';
    render();
    message('点击商品购买，右键背包物品出售');
  }
  function hide() {
    if (!active) return;
    active = null;
    panel.hidden = true;
    info.hidden = true;
    $('bagHint').textContent = '右键穿戴或使用　·　拖动整理';
    if (openedBag && !bag.hidden) toggle(bag);
  }
  function buy(entry) {
    if (!ready()) return;
    const isReturn = tab === 'buyback',
      it = items[entry.id];
    if (isReturn ? !state.buyback.includes(entry) : !stockFor(human.role, active.job).includes(entry.id))
      return;
    const cost = isReturn ? entry.paid : price(it);
    if (state.money < cost) return message('钱币不足。可出售背包物品或拾取战利品。', true);
    if (!put(state.bag, entry.id, undefined, entry.durability ?? 100))
      return message('背包已满，请先腾出一格。', true);
    state.money -= cost;
    if (isReturn) state.buyback.splice(state.buyback.indexOf(entry), 1);
    done((isReturn ? '已购回 ' : '已购买 ') + it.title, 'coins');
  }
  function sell(i) {
    const entry = state.bag[i];
    if (!ready() || !entry) return;
    const it = items[entry.id],
      paid = price(it, true);
    state.money += paid;
    state.buyback.unshift({ id: entry.id, durability: condition(state, i), paid });
    state.buyback.length = Math.min(8, state.buyback.length);
    if (--entry.n === 0) state.bag[i] = null;
    done('已出售 ' + it.title + '，可在购回页找回', 'sell');
  }
  function damaged() {
    const list = [];
    for (const ref of [...Object.keys(slots), ...state.bag.keys()]) {
      const stack = typeof ref === 'number' ? state.bag[ref] : null;
      const id = stack?.id ?? state.gear[ref],
        it = items[id],
        durability = condition(state, ref);
      if (!it?.slot || durability >= 100) continue;
      const n = stack?.n ?? 1;
      list.push({ id, ref, n, durability, cost: (100 - durability) * (2 + it.quality * 2) * n });
    }
    return list;
  }
  function repair(ref) {
    if (!ready() || (active.job.service ?? active.kind) === 'inn') return;
    const list = damaged().filter((e) => ref === undefined || e.ref === ref);
    const total = list.reduce((sum, e) => sum + e.cost, 0);
    if (!total) return message('所有装备都已完好');
    if (state.money < total) return message('钱币不足，无法修理。', true);
    for (const e of list) {
      if (typeof e.ref === 'number') state.bag[e.ref].durability = 100;
      else state.condition[e.ref] = 100;
    }
    state.money -= total;
    done('已修复 ' + list.reduce((s, e) => s + e.n, 0) + ' 件装备', 'repair', true);
  }
  function render() {
    if (!active) return;
    info.hidden = true;
    for (const btn of $('storeTabs').children) btn.classList.toggle('selected', btn.dataset.tab === tab);
    const repairs = damaged(),
      cost = repairs.reduce((s, e) => s + e.cost, 0);
    const list =
      tab === 'repair'
        ? repairs
        : tab === 'buyback'
          ? state.buyback
          : stockFor(human.role, active.job).map((id) => ({ id }));
    const grid = $('storeList');
    grid.replaceChildren();
    grid.classList.toggle('scrollable', list.length > 8);
    if (!list.length) {
      const text = document.createElement('div');
      text.className = 'shopEmpty';
      text.textContent = tab === 'repair' ? '所有装备都已完好' : '没有可以购回的物品';
      grid.append(text);
    }
    for (const entry of list) {
      const it = items[entry.id],
        btn = document.createElement('button');
      const amount = entry.cost ?? entry.paid ?? price(it);
      const label = tab === 'repair' ? '修理' : tab === 'buyback' ? '购回' : '购买';
      const detail =
        tab === 'repair'
          ? (typeof entry.ref === 'number' ? '背包' : '已穿戴') + ' · ' + entry.durability + ' / 100'
          : tab === 'buyback' && it.slot
            ? '耐久 ' + entry.durability + ' / 100'
            : describeGoods(it);
      btn.className = 'goods';
      btn.type = 'button';
      btn.dataset.id = entry.id;
      btn.style.setProperty('--itemColor', quality[it.quality]);
      btn.setAttribute('aria-label', label + it.title);
      btn.innerHTML =
        '<img src="/data/ui' +
        it.icon +
        '.webp" alt=""><div><strong>' +
        it.title +
        (entry.n > 1 ? ' ×' + entry.n : '') +
        '</strong><small>' +
        detail +
        '</small><div class="price">' +
        coins(amount) +
        '</div></div>';
      btn.classList.toggle('poor', amount > state.money);
      btn.onclick = () => {
        if (btn.isConnected) tab === 'repair' ? repair(entry.ref) : buy(entry);
      };
      btn.oncontextmenu = (e) => {
        e.preventDefault();
        btn.click();
      };
      btn.onmouseenter = () => describe(null, btn, { ...entry, hint: '点击' + label });
      btn.onmouseleave = () => (info.hidden = true);
      grid.append(btn);
    }
    $('storeMoney').innerHTML = coins(state.money);
    const all = $('repairAll');
    all.hidden = (active.job.service ?? active.kind) === 'inn';
    all.disabled = !cost;
    all.innerHTML = '<i></i>全部修理 <span class="price">' + coins(cost) + '</span>';
    all.title = '修理身上和背包里所有受损装备';
  }
  $('shopClose').onclick = () => cancel?.();
  $('repairAll').onclick = () => repair();
  for (const btn of $('storeTabs').children)
    btn.onclick = () => {
      tab = btn.dataset.tab;
      render();
      $('storeList').scrollTop = 0;
      message(
        {
          buy: '点击商品购买，右键背包物品出售',
          buyback: '保留最近出售的 8 件物品，原价购回',
          repair: '点击单件修理，或一次修复全部受损装备',
        }[tab],
      );
    };
  function consume(ref) {
    const entry = state.bag[ref],
      it = items[entry.id];
    if (!combat.alive || human.meal) return notice('当前无法使用');
    if (it.kind === 'rage' && human.role !== 'warrior') return notice('怒气药水仅供战士使用');
    if (it.kind === 'food' && combat.inCombat) return notice('战斗中无法进食');
    if (it.kind !== 'food' && state.potionUntil > Date.now()) return notice('药水冷却中');
    if (it.kind === 'rage' ? human.rage >= 100 : human.hp >= human.maxHp)
      return notice(it.kind === 'rage' ? '怒气已满' : '生命值已满');
    if (it.kind === 'food') {
      if (human.animation !== 0) return notice('请先停下再进食');
      human.meal = { left: 5, amount: it.amount, title: it.title };
      audio.play('eat');
    } else {
      const rage = it.kind === 'rage';
      const amount = Math.min(it.amount, rage ? 100 - human.rage : human.maxHp - human.hp);
      if (rage) human.rage += amount;
      else human.hp += amount;
      state.potionUntil = Date.now() + 15000;
      audio.play('drink');
      notice((rage ? '怒气' : '生命') + ' +' + Math.ceil(amount));
    }
    if (--entry.n === 0) state.bag[ref] = null;
    paint();
    persist();
  }
  function update() {
    const second = Math.max(0, Math.ceil((state.potionUntil - Date.now()) / 1000));
    if (lastSecond !== second) {
      for (const t of bag.querySelectorAll('.potionTimer')) {
        t.hidden = !second;
        t.textContent = second;
      }
      lastSecond = second;
    }
    $('consuming').hidden = !human.meal;
    if (human.meal)
      $('consuming').textContent =
        '正在进食 · ' + human.meal.title + '　' + Math.ceil(human.meal.left) + ' 秒';
  }
  return {
    get opened() {
      return !!active;
    },
    open,
    hide,
    close: () => cancel?.(),
    sell,
    consume,
    update,
    sync() {
      lastSecond = -1;
      if (active) render();
    },
  };
}
