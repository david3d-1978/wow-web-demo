// Set 209 counts worn pieces, including broken armor. Individual stats and
// the ability to block still require intact equipment.
const bonuses = [
  { pieces: 3, text: '盾牌格挡值提高 30 点。', effect: { blockValue: 30 } },
  { pieces: 5, text: '受到伤害时有 20% 的几率额外获得 1 点怒气。', effect: { rageChance: 0.2 } },
  { pieces: 8, text: '破甲攻击产生的威胁值提高 15%。', effect: { sunderMultiplier: 1.15 } },
];

export function mightEffects(count) {
  const effects = { count, blockValue: 0, rageChance: 0, sunderMultiplier: 1 };
  for (const { pieces, effect } of bonuses) {
    if (count >= pieces) Object.assign(effects, effect);
  }
  return effects;
}

export const sunder = {
  id: 'sunder',
  label: '破甲攻击',
  rank: 1,
  level: 6,
  cost: 15,
  cd: 1.5,
  weapon: true,
  animation: 53,
  threat: 45,
  armor: 90,
  stacks: 5,
  duration: 30,
  description: '每层降低 90 点护甲，持续 30 秒，最多 5 层。',
};

export function sunderThreat(might) {
  return Math.round(sunder.threat * might.sunderMultiplier * 100) / 100;
}

export function setTooltip(equipment, state, count, shield) {
  const { items, might } = equipment;
  const rows = might.map((id) => {
    const { slot, title } = items[id];
    const worn = state.gear[slot] === id;
    const broken = worn && state.condition[slot] === 0;
    const status = broken ? 'damaged' : worn ? 'worn' : 'absent';
    return (
      '<li class="' +
      status +
      '"><span>' +
      (broken ? '!' : worn ? '✓' : '·') +
      '</span>' +
      title +
      (broken ? '（损坏）' : '') +
      '</li>'
    );
  });
  const effects = bonuses.map(({ pieces, text }) => {
    const active = count >= pieces;
    const note = active && pieces === 3 && !shield ? ' 需装备完好盾牌。' : '';
    return (
      '<div class="setBonus ' +
      (active ? 'active' : 'inactive') +
      '" data-pieces="' +
      pieces +
      '"><b>' +
      pieces +
      ' 件</b><span>' +
      text +
      note +
      '</span><small>' +
      (active ? '已激活' : '未激活') +
      '</small></div>'
    );
  });
  return (
    '<section class="mightTip"><div class="mightTitle">力量套装 <span>已穿戴 ' +
    count +
    ' / 8</span></div><ul>' +
    rows.join('') +
    '</ul>' +
    effects.join('') +
    '</section>'
  );
}
