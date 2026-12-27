import { classes, techniques, usesBow } from './classes.js';
import { horses, collected, speedText, journalID } from './mount-data.js';
import { sunder, sunderThreat } from './might.js';
import { trainRanged } from './ranged.js';
import { special, modifySkill, schoolFor } from './talent-data.js';
export const hotkeys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '=', 'G'];
const $ = (id) => document.getElementById(id);
// Damage values are relative to a warrior with 17 attack power.
export const actions = [
  {
    id: 'attack',
    label: '普通攻击',
    cost: 0,
    cd: 0,
    description: '靠近并持续攻击，命中获得 {rage} 点怒气。再次按下停止攻击。',
  },
  {
    id: 'charge',
    label: '冲锋',
    cost: 0,
    cd: 10,
    damage: 10,
    description: '冲向 5–30 码内的目标，造成 {hit} 攻击伤害，昏迷 1 秒，获得 {rage} 点怒气。',
  },
  {
    id: 'strike',
    label: '英勇打击',
    cost: 15,
    cd: 3,
    damage: 31,
    weapon: true,
    animation: 57,
    description: '用主手武器重击近战目标，造成 {hit} 攻击伤害。',
  },
  {
    id: 'thunder',
    label: '雷霆一击',
    cost: 20,
    cd: 6,
    damage: 22,
    animation: 654,
    description: '对周围 7 码内的生物造成 {hit} 攻击伤害，减速 40%，持续 4 秒。',
  },
  {
    id: 'block',
    label: '盾牌格挡',
    cost: 0,
    cd: 8,
    description: '举盾 {time} 秒，正面近战减伤 80%，每次格挡获得 10 点怒气。',
  },
  {
    id: 'rend',
    label: '撕裂',
    cost: 10,
    cd: 3,
    damage: 8,
    weapon: true,
    animation: 53,
    price: 1200,
    description: '造成 {hit} 攻击伤害。随后每 2 秒流血一次，每次造成相同基础伤害，共 3 次。',
  },
  {
    id: 'shout',
    label: '战斗怒吼',
    cost: 10,
    cd: 10,
    animation: 74,
    price: 1500,
    description: '发出战吼，攻击力提高 {bonus} 点，持续 30 秒。再次施放刷新持续时间。',
  },
  {
    id: 'overpower',
    label: '压制',
    cost: 5,
    cd: 4,
    damage: 35,
    weapon: true,
    animation: 57,
    price: 2000,
    description: '目标闪躲普攻或你格挡其攻击后 5 秒内可用。造成 {hit} 攻击伤害，无法被闪躲。',
  },
  {
    id: 'execute',
    label: '斩杀',
    cost: 10,
    cd: 4,
    damage: 52,
    weapon: true,
    animation: 58,
    price: 2500,
    description: '仅对生命值不高于 20% 的近战目标使用。造成 {hit} 攻击伤害。',
  },
];
const abilities = [...actions, ...special];
const definitions = new Map(abilities.map((a) => [a.id, a]));
export const baseIds = actions.slice(0, 5).map((a) => a.id);
export function ranked(id, rank, talents = {}, role = 'warrior') {
  const list = techniques[role];
  const a = list
    ? (list.find((a) => a.id === id) ?? schoolFor(role).special.find((a) => a.id === id))
    : definitions.get(id);
  if (!a || !Number.isInteger(rank) || rank < 1 || rank > (id === 'attack' || a.talent ? 1 : 3))
    return null;
  if (list) return trainRanged(a, rank, talents);
  const damage = (a.damage ?? 0) * (1 + 0.25 * (rank - 1)),
    duration = 2.6 + 0.5 * (rank - 1),
    bonus = 2 + rank * 2;
  const result = modifySkill(
    {
      ...a,
      rank,
      damage,
      duration,
      bonus,
      price: rank === 1 ? a.price : rank === 2 ? 4500 : 8000,
    },
    talents,
  );
  result.description = a.description
    .replace('{rage}', result.rage)
    .replace('{hit}', Math.round((result.damage * 100) / 17) + '%')
    .replace('{time}', duration)
    .replace('{bonus}', bonus);
  return result;
}
export function requirements(a, hero, target) {
  if (a.role === 'archer' && !usesBow(hero.weapon)) return '需要装备完好的弓或弩';
  if (a.weapon && !hero.gear.main) return '需要装备主手武器';
  if ((a.shield || a.id === 'block') && !hero.shield) return '需要装备盾牌';
  if (a.id === 'execute' && !(target?.hp > 0 && target.hp <= target.maxHp * 0.2))
    return '目标生命值须降至 20% 或以下';
  if (a.id === 'overpower' && !(target?.opening > 0)) return '需要目标闪躲或你成功格挡';
  return '';
}
export function skillCost(a) {
  if (a.role)
    return (
      (a.channel
        ? a.channel + ' 秒引导'
        : a.cast
          ? a.cast + ' 秒施法'
          : a.id === 'attack'
            ? '自动'
            : '瞬发') +
      (a.self ? '' : a.area ? ' · 周围 ' + a.area + ' 码' : ' · ' + a.range + ' 码') +
      (a.cd
        ? '　·　' + a.cost + ' ' + classes[a.role].resource + '　·　冷却 ' + a.cd + ' 秒'
        : '　·　右键 / F')
    );
  if (a.mount) return speedText(a) + (a.airSpeed ? '　空格上升，X 下降，再按坐骑键自动降落。' : '');
  return a.cd ? (a.cost ? a.cost + ' 怒气' : '无需怒气') + '　·　冷却 ' + a.cd + ' 秒' : '右键 / F';
}

// Unlock audio on a trusted user gesture. Only this demo's effects bus is muted.
export function soundBank(sounds) {
  let ctx, bus;
  const buffers = {},
    played = [];
  function decode(key, data) {
    buffers[key] = ctx.decodeAudioData(data.slice().buffer).catch((e) => {
      console.error('音效解码失败', key, e);
      return null;
    });
  }
  function unlock() {
    if (!ctx) {
      ctx = new AudioContext();
      bus = ctx.createGain();
      bus.gain.value = 0.5;
      bus.connect(ctx.destination);
      for (const [key, data] of Object.entries(sounds)) {
        decode(key, data);
      }
    }
    if (ctx.state === 'suspended') ctx.resume();
  }
  for (const name of ['pointerdown', 'keydown']) window.addEventListener(name, unlock, { capture: true });
  $('mute').onclick = () => {
    unlock();
    const muted = bus.gain.value > 0;
    bus.gain.value = muted ? 0 : 0.5;
    $('mute').setAttribute('aria-pressed', String(muted));
    $('mute').title = muted ? '开启音效' : '关闭音效';
  };
  async function play(key, volume = 1, send) {
    if (!ctx || bus.gain.value === 0) return;
    const buffer = await buffers[key];
    if (!buffer) return;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const output = volume === 1 ? source : source.connect(ctx.createGain());
    if (output !== source) output.gain.value = volume;
    output.connect(bus);
    if (send) output.connect(send);
    source.start();
    played.push(key);
    if (played.length > 20) played.shift();
  }
  return {
    play,
    played,
    attach(group) {
      Object.assign(sounds, group);
      if (ctx) for (const [key, data] of Object.entries(group)) decode(key, data);
    },
    detach(group) {
      for (const key of Object.keys(group)) {
        delete sounds[key];
        delete buffers[key];
      }
    },
    get state() {
      return ctx?.state;
    },
    get mixer() {
      if (!ctx && navigator.userActivation?.hasBeenActive) unlock();
      return bus;
    },
    buffers,
  };
}

export function actionBar(activate, audio) {
  let state, persist, drag, onLayout, might;
  function description(skill) {
    if (skill.id === sunder.id)
      return (
        skill.description +
        '每次产生 ' +
        sunderThreat(might) +
        ' 点威胁值' +
        (might.sunderMultiplier > 1 ? '（力量套装 +15%）。' : '。')
      );
    if (skill.id === 'block' && might.blockValue)
      return skill.description + '力量套装额外格挡 ' + might.blockValue + ' 点伤害。';
    return skill.description;
  }
  function setMight(value) {
    const changed = might?.count !== value.count;
    might = value;
    if (changed) onLayout?.();
  }
  const known = new Map(),
    rides = new Map();
  let catalog = new Map();
  const lookup = (id) => known.get(id) ?? rides.get(id);
  function sync(newSkills = []) {
    known.clear();
    rides.clear();
    // The bar initializes before the lazy journal request. Preserve saved
    // slots while names and icons are in flight or the client is offline.
    const saved = Array.isArray(state.collectedMounts) ? state.collectedMounts.filter(journalID) : [];
    const restored = saved.map(
      (id) => catalog.get(id) ?? { id, label: '坐骑', icon: 'bayHorse', speed: 2 },
    );
    for (const h of [...horses, ...restored])
      if (collected(state, h.id))
        rides.set(h.id, {
          ...h,
          mount: true,
          cost: 0,
          cd: 0,
          description: h.airSpeed
            ? '空格起飞、上升，X 下降。松开悬停，再按坐骑键自动降落。'
            : '召唤或解散' + h.label + '。进入战斗自动下马。',
        });
    const list = techniques[state.role];
    for (const { id, talent } of list ? [...list, ...schoolFor(state.role).special] : abilities) {
      const a = ranked(id, talent ? state.talents[id] : state.ranks[id], state.talents, state.role);
      if (a) known.set(id, a);
    }
    if (!techniques[state.role] && state.level >= sunder.level) known.set(sunder.id, sunder);
    // Leave regular skills in their chosen slots even after a talent reset.
    const old = state.bar;
    const slots = hotkeys.map((_, i) => (lookup(old[i]) && old.indexOf(old[i]) === i ? old[i] : null));
    if (known.has('sunder') && old.length < hotkeys.length && !slots.includes('sunder'))
      slots[hotkeys.length - 1] = 'sunder';
    for (const id of newSkills) {
      const free = slots.indexOf(null);
      if (free !== -1 && known.has(id) && !slots.includes(id)) slots[free] = id;
    }
    const size =
      list || known.has('sunder')
        ? hotkeys.length
        : actions.length + special.filter((a) => known.has(a.id)).length;
    state.bar = slots.slice(0, Math.max(size, slots.findLastIndex(Boolean) + 1));
    draw();
  }
  function init(equipment, layout) {
    ({ state, persist } = equipment);
    onLayout = layout;
    const ranks = {};
    const list = techniques[state.role];
    const starters = list ? list.slice(0, 4).map((a) => a.id) : baseIds;
    for (const { id } of list ?? actions)
      ranks[id] = ranked(id, state.ranks?.[id], {}, state.role)?.rank ?? (starters.includes(id) ? 1 : 0);
    state.ranks = ranks;
    if (!Array.isArray(state.bar)) state.bar = starters;
    sync();
  }
  function bindDrag(el, id) {
    el.draggable = true;
    el.ondragstart = (e) => {
      drag = id;
      $('tip').hidden = true;
      e.dataTransfer.setData('text/plain', id);
      e.dataTransfer.effectAllowed = 'move';
      const icon = el.querySelector('img,.icon');
      e.dataTransfer.setDragImage(icon, 22, 22);
      $('skills').classList.add('placing');
      audio.play('pickupSkill');
    };
    el.ondragend = endDrag;
  }
  function endDrag() {
    drag = null;
    $('skills').classList.remove('placing');
  }
  function place(index, id) {
    const old = state.bar.indexOf(id);
    if (id && old >= 0) state.bar[old] = state.bar[index];
    state.bar[index] = id;
    endDrag();
    persist();
    draw();
    onLayout();
    audio.play('placeSkill');
  }
  function draw() {
    $('tip').hidden = true;
    $('skills').replaceChildren();
    $('skills').classList.toggle('expanded', state.bar.length > 9);
    state.bar.forEach((id, i) => {
      const a = lookup(id);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'skill';
      btn.dataset.slot = i + 1;
      btn.setAttribute('aria-label', (a?.label ?? '空位') + ' ' + hotkeys[i]);
      btn.innerHTML =
        '<span class="icon"><i></i><b></b><kbd>' +
        hotkeys[i] +
        '</kbd></span><span class="caption"></span>';
      btn.querySelector('.caption').textContent = a?.label ?? '';
      btn.ondragover = (e) => {
        if (drag) e.preventDefault();
      };
      btn.ondrop = (e) => {
        e.preventDefault();
        if (drag && lookup(drag)) place(i, drag);
      };
      btn.oncontextmenu = (e) => {
        e.preventDefault();
        if (id) place(i, null);
      };
      if (a) {
        btn.id = id;
        btn.querySelector('.icon').style.backgroundImage = 'url(/data/' + (a.icon ?? id) + '.webp)';
        bindDrag(btn, id);
        btn.onclick = (event) => activate(a, event.shiftKey);
        btn.onmouseenter = () => {
          if (drag) return;
          $('tipTitle').textContent =
            a.label +
            (a.mount ? ' · 坐骑' : a.talent ? ' · 天赋' : id === 'attack' ? '' : ' ' + a.rank + '阶');
          $('tipCost').textContent = skillCost(a);
          $('tipText').textContent = description(a);
          $('tipReq').textContent = btn.dataset.required || '';
          $('tip').hidden = false;
        };
        btn.onmouseleave = () => {
          $('tip').hidden = true;
        };
      } else {
        btn.title = '从技能书拖入技能 (P)';
        btn.onclick = () => $('toggleBook').click();
      }
      $('skills').append(btn);
    });
  }
  function refresh(hero, cooldowns, attacking, guard, target) {
    const rage = Math.floor(hero.rage);
    $('rage').style.setProperty('--rage', rage + '%');
    $('rage').textContent = classes[hero.role].resource + '　' + rage + ' / 100';
    for (const id of state.bar) {
      if (!id) continue;
      const a = lookup(id),
        btn = $(id),
        cd = id === 'attack' ? hero.cooldown : cooldowns[id] || 0;
      const active = a.mount
        ? hero.mount?.id === id
        : id === 'attack'
          ? attacking
          : id === 'block'
            ? guard
            : id === 'shout'
              ? hero.shout
              : 0;
      btn.classList.toggle('engaged', !!active);
      const need = requirements(a, hero, target);
      if (btn.dataset.required !== need) {
        btn.dataset.required = need;
        if (btn.matches(':hover')) $('tipReq').textContent = need;
      }
      const missing = need || hero.rage < a.cost || !hero.hp || hero.rising;
      btn.classList.toggle('lacking', !!missing);
      btn.classList.toggle('proc', !missing && !cd && (id === 'execute' || id === 'overpower'));
      btn.style.setProperty('--remaining', (100 * cd) / (a.cd || hero.period) + '%');
      const value = id === 'block' && guard > 0 ? guard : cd;
      btn.querySelector('b').textContent =
        id !== 'attack' && value > 0 ? (value < 1 ? value.toFixed(1) : Math.ceil(value)) : '';
    }
  }
  return {
    init,
    sync,
    setMountCatalog(entries) {
      catalog = entries;
      sync();
    },
    bindDrag,
    known,
    refresh,
    description,
    setMight,
    at: (key) => lookup(state.bar[key - 1]),
  };
}
