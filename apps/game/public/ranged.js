// Damage coefficients use the same 17-power reference as melee skills.
const mage = (id, label, cost, cd, damage, options = {}) => ({
  id,
  label,
  cost,
  cd,
  damage,
  role: 'mage',
  animation: 53,
  ...options,
});
const shot = (id, label, cost, cd, damage, options = {}) => ({
  id,
  label,
  cost,
  cd,
  damage,
  role: 'archer',
  animation: 46,
  effect: 'arrowShot',
  sound: 'bow',
  ...options,
});
export const techniques = {
  mage: [
    mage('attack', '魔法飞弹', 0, 0, 17, {
      icon: 'missile',
      effect: 'emberBolt',
      sound: 'fireball',
      text: '持续向目标发射魔法飞弹。',
    }),
    mage('fireball', '火球术', 28, 4, 36, {
      cast: 1.6,
      pre: 'preFire',
      effect: 'emberBolt',
      hit: 'fireBlast',
    }),
    mage('frostbolt', '寒冰箭', 20, 7, 24, {
      cast: 1.2,
      pre: 'preIce',
      effect: 'iceBolt',
      hit: 'iceHit',
      slow: 4,
    }),
    mage('arcane', '奥术冲击', 15, 2.5, 22, { hit: 'arcaneBurst' }),
    mage('fireBlast', '火焰冲击', 18, 6, 27, { level: 1, hit: 'fireBlast' }),
    mage('frostNova', '冰霜新星', 22, 16, 13, { level: 2, area: 10, root: 5, animation: 54 }),
    mage('explosion', '魔爆术', 25, 3, 21, { level: 4, area: 10, animation: 54 }),
    mage('evocation', '唤醒', 0, 40, 0, { level: 6, self: true, channel: 4, restore: 60, animation: 52 }),
  ],
  archer: [
    shot('attack', '自动射击', 0, 0, 17, { icon: 'autoShot', text: '持续射击目标，需要弓或弩。' }),
    shot('aimed', '瞄准射击', 35, 5, 39, { cast: 1.5 }),
    shot('pin', '震荡射击', 20, 7, 21, { slow: 4 }),
    shot('quick', '快速射击', 15, 2, 20),
    shot('serpent', '毒蛇钉刺', 15, 6, 9, {
      level: 1,
      effect: 'serpent',
      dot: 6,
      ticks: 5,
      sound: 'serpent',
    }),
    shot('arcaneShot', '奥术射击', 22, 5, 26, {
      level: 2,
      effect: 'arcaneShot',
      hit: 'arcaneBurst',
      sound: 'arcaneShot',
    }),
    shot('multiShot', '多重射击', 32, 9, 23, {
      level: 4,
      targets: 3,
      text: '按住 Shift 施放乱射，3 秒内射击三轮，每轮伤害减半。',
    }),
    shot('callWolf', '野兽呼唤', 20, 30, 0, {
      level: 6,
      pet: 12,
      bite: 10,
      animation: 54,
      sound: 'callWolf',
    }),
  ],
};
const passive = (id, name, text, max = 1, requires) => ({
  id,
  name,
  text,
  max,
  requires: requires && [requires],
});
const active = (skill, ...requires) => ({ id: skill.id, name: skill.label, requires, skill });
export const rangedTrees = {
  mage: [
    {
      id: 'sorcery',
      name: '奥术',
      nodes: [
        passive('mind', '奥术心智', '每点使攻击力提高 2 点。', 2),
        passive('clarity', '奥术专注', '每点使每秒法力恢复提高 1 点。', 2),
        passive('resonance', '奥术增效', '奥术冲击和魔爆术伤害提高 25%。', 1, 'mind'),
        passive('meditation', '魔法协调', '所有法术的法力消耗降低 15%。', 1, 'clarity'),
        active(
          mage('arcanePower', '奥术强化', 10, 50, 0, {
            self: true,
            animation: 54,
            duration: 12,
            boost: 30,
          }),
          'resonance',
          'meditation',
        ),
      ],
    },
    {
      id: 'flame',
      name: '火焰',
      nodes: [
        passive('kindling', '强化火球术', '每点使火球术施法时间缩短 0.2 秒。', 2),
        passive('ignite', '点燃', '火球术和火焰冲击每点额外造成 15% 攻击力的灼烧伤害，持续 6 秒。', 2),
        passive('scorch', '烧尽', '火焰冲击冷却缩短 2 秒。', 1, 'kindling'),
        passive('molten', '火焰重击', '暴击率提高 5 个百分点。', 1, 'ignite'),
        active(
          mage('pyroblast', '炎爆术', 38, 12, 53, {
            cast: 2.5,
            pre: 'preFire',
            effect: 'pyroblast',
            hit: 'fireBlast',
            dot: 7,
            ticks: 4,
          }),
          'scorch',
          'molten',
        ),
      ],
    },
    {
      id: 'frost',
      name: '冰霜',
      nodes: [
        passive('shards', '寒冰碎片', '每点使寒冰箭和冰霜新星伤害提高 12%。', 2),
        passive('permafrost', '极寒冰霜', '每点使寒冰箭减速延长 1 秒。', 2),
        passive('coldSnap', '霜寒刺骨', '冰霜新星冷却缩短 4 秒。', 1, 'shards'),
        passive('iceArmor', '寒冰护甲', '护甲提高 25 点。', 1, 'permafrost'),
        active(
          mage('iceBarrier', '寒冰护体', 20, 25, 0, {
            self: true,
            animation: 54,
            duration: 18,
            absorb: 35,
          }),
          'coldSnap',
          'iceArmor',
        ),
      ],
    },
  ],
  archer: [
    {
      id: 'beasts',
      name: '野兽控制',
      nodes: [
        passive('bond', '野兽戒律', '每点使战狼的撕咬伤害提高 15%。', 2),
        passive('endurance', '耐久训练', '每点使最大生命值提高 12 点。', 2),
        passive('frenzy', '狂乱', '战狼的攻击间隔缩短 25%。', 1, 'bond'),
        passive('pack', '野兽迅捷', '野兽呼唤和狂野怒火冷却缩短 6 秒。', 1, 'endurance'),
        active(
          shot('wrath', '狂野怒火', 25, 45, 0, { pet: 15, bite: 17, animation: 54, sound: 'wrath' }),
          'frenzy',
          'pack',
        ),
      ],
    },
    {
      id: 'marks',
      name: '射击',
      nodes: [
        passive('lethal', '夺命射击', '每点使暴击率提高 3 个百分点。', 2),
        passive('hawk', '鹰眼', '每点使射程增加 3 码。', 2),
        passive('barrage', '弹幕', '多重射击伤害提高 30%。', 1, 'lethal'),
        passive('quiver', '箭袋专精', '自动射击间隔缩短 15%。', 1, 'hawk'),
        active(
          shot('chimera', '奇美拉射击', 25, 10, 36, {
            effect: 'chimera',
            sound: 'chimera',
            hit: 'chimeraHit',
            text: '刷新目标的毒蛇钉刺。',
          }),
          'barrage',
          'quiver',
        ),
      ],
    },
    {
      id: 'survival',
      name: '生存',
      nodes: [
        passive('venom', '强化钉刺', '每点使毒蛇钉刺的持续伤害提高 20%。', 2),
        passive('instinct', '生存本能', '每点使每秒集中值恢复提高 1 点。', 2),
        passive('trap', '诱捕', '震荡射击额外定身 2 秒。', 1, 'venom'),
        passive('survivor', '足智多谋', '所有射击及野兽技能的集中值消耗降低 15%。', 1, 'instinct'),
        active(
          shot('explosive', '爆炸射击', 30, 8, 27, {
            effect: 'explosive',
            hit: 'explosiveHit',
            sound: 'explosive',
            dot: 10,
            ticks: 2,
          }),
          'trap',
          'survivor',
        ),
      ],
    },
  ],
};
export function rangedStats(t) {
  return { regen: t.clarity ?? t.instinct ?? 0, range: 30 + 3 * (t.hawk ?? 0) };
}
const percent = (n) => Math.round((n * 100) / 17) + '%';
function describe(a) {
  if (a.id === 'attack') return a.text;
  if (a.restore) return '引导期间恢复 ' + a.restore + ' 点法力，移动会中断。';
  if (a.boost) return '伤害提高 ' + a.boost + '%，持续 ' + a.duration + ' 秒。';
  if (a.absorb) return '吸收相当于最大生命值 ' + a.absorb + '% 的伤害，持续 ' + a.duration + ' 秒。';
  if (a.pet)
    return '召唤战狼协战 ' + a.pet + ' 秒，每次撕咬造成 ' + percent(a.bite) + ' 攻击伤害。仅可维持一只。';
  const prefix = a.area ? '对周围敌人' : a.targets ? '对目标及其附近最多两名敌人' : '';
  return (
    prefix +
    '造成 ' +
    percent(a.damage) +
    ' 攻击伤害。' +
    (a.slow ? '减速 ' + a.slow + ' 秒。' : '') +
    (a.root ? '定身 ' + a.root + ' 秒。' : '') +
    (a.dot ? '每 2 秒额外造成 ' + percent(a.dot) + ' 伤害，共 ' + a.ticks + ' 次。' : '') +
    (a.text ?? '')
  );
}
export function trainRanged(base, rank, t) {
  const a = {
    ...base,
    rank,
    price: [0, 1500, 4500, 8000][rank],
    level: (base.level ?? 1) + rank - 1,
    range: rangedStats(t).range,
  };
  const scale = 1 + (rank - 1) * 0.25;
  a.damage *= scale;
  if (a.dot) a.dot *= scale;
  if (a.pet) {
    a.bite *= scale * (1 + 0.15 * (t.bond ?? 0));
    a.period = t.frenzy ? 1.125 : 1.5;
    if (t.pack) a.cd -= 6;
  }
  if (t.meditation || t.survivor) a.cost = Math.round(a.cost * 0.85);
  switch (a.id) {
    case 'arcane':
    case 'explosion':
      if (t.resonance) a.damage *= 1.25;
      break;
    case 'evocation':
      a.restore += 15 * (rank - 1);
      break;
    case 'fireball':
    case 'fireBlast':
      if (a.id === 'fireball') a.cast = +(a.cast - 0.2 * (t.kindling ?? 0)).toFixed(1);
      else if (t.scorch) a.cd -= 2;
      if (t.ignite) {
        a.dot = 0.85 * t.ignite;
        a.ticks = 3;
      }
      break;
    case 'frostbolt':
    case 'frostNova':
      a.damage *= 1 + 0.12 * (t.shards ?? 0);
      if (a.slow) a.slow += t.permafrost ?? 0;
      else if (t.coldSnap) a.cd -= 4;
      break;
    case 'multiShot':
      if (t.barrage) a.damage *= 1.3;
      break;
    case 'serpent':
      a.dot *= 1 + 0.2 * (t.venom ?? 0);
      break;
    case 'pin':
      if (t.trap) a.root = 2;
      break;
  }
  a.description = describe(a);
  return a;
}
