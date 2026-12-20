// The order in each branch is also the prerequisite order for loading a save.
import { rangedTrees, rangedStats } from './ranged.js';
export const trees = [
  {
    id: 'arms',
    name: '武器',
    nodes: [
      { id: 'mastery', name: '武器精通', max: 2, text: '每点使攻击力提高 2 点。' },
      { id: 'rush', name: '强化冲锋', max: 2, text: '每点使冲锋额外产生 5 点怒气。' },
      { id: 'impale', name: '穿刺', requires: ['mastery'], text: '英勇打击的伤害提高 25%。' },
      {
        id: 'wounds',
        name: '深度伤口',
        requires: ['rush'],
        text: '撕裂的直接伤害和每次流血伤害提高 50%。需先学会撕裂才能使用该技能。',
      },
      {
        id: 'mortal',
        name: '致死打击',
        requires: ['impale', 'wounds'],
        skill: {
          cost: 20,
          cd: 6,
          damage: 45,
          weapon: true,
          animation: 58,
          description: '用主手武器重创目标，造成 {hit} 攻击伤害。',
        },
      },
    ],
  },
  {
    id: 'fury',
    name: '狂怒',
    nodes: [
      { id: 'cruelty', name: '残忍', max: 2, text: '每点使你的攻击暴击率提高 5 个百分点。' },
      { id: 'anger', name: '怒不可遏', max: 2, text: '每点使普通攻击命中时额外产生 2 点怒气。' },
      { id: 'flurry', name: '乱舞', requires: ['cruelty'], text: '普通攻击的挥击间隔缩短 15%。' },
      {
        id: 'finisher',
        name: '强化斩杀',
        requires: ['anger'],
        text: '斩杀的怒气消耗降低 5 点。需先学会斩杀才能使用该技能。',
      },
      {
        id: 'bloodthirst',
        name: '嗜血',
        requires: ['flurry', 'finisher'],
        skill: {
          cost: 15,
          cd: 6,
          damage: 29,
          weapon: true,
          animation: 57,
          description: '造成 {hit} 攻击伤害，命中时恢复自身 12% 最大生命值。',
        },
      },
    ],
  },
  {
    id: 'protection',
    name: '防护',
    nodes: [
      { id: 'toughness', name: '坚韧', max: 2, text: '每点使护甲提高 10 点。' },
      { id: 'vitality', name: '活力', max: 2, text: '每点使最大生命值提高 10 点。' },
      { id: 'bulwark', name: '强化格挡', requires: ['toughness'], text: '盾牌格挡的冷却时间缩短 2 秒。' },
      { id: 'storm', name: '强化雷霆', requires: ['vitality'], text: '雷霆一击的伤害提高 30%。' },
      {
        id: 'shieldSlam',
        name: '盾牌猛击',
        requires: ['bulwark', 'storm'],
        skill: {
          cost: 10,
          cd: 8,
          damage: 25,
          shield: true,
          animation: 59,
          description: '用盾牌猛击目标，造成 {hit} 攻击伤害并使其昏迷 1.5 秒。',
        },
      },
    ],
  },
];
function catalog(trees) {
  const nodes = trees.flatMap((t) => t.nodes);
  const special = nodes
    .filter((n) => n.skill)
    .map((n) => ({ id: n.id, label: n.name, talent: true, ...n.skill }));
  return { trees, nodes, special };
}
const warrior = catalog(trees);
const schools = { mage: catalog(rangedTrees.mage), archer: catalog(rangedTrees.archer) };
export const schoolFor = (role) => schools[role] ?? warrior;
export const { nodes, special } = warrior;
const limit = nodes.reduce((sum, n) => sum + (n.max ?? 1), 0);
export const total = (level) => Math.min(level, limit);
export const spent = (build, list = nodes) => list.reduce((sum, n) => sum + (build[n.id] ?? 0), 0);
export const unlocked = (build, n) => !n.requires || n.requires.some((id) => build[id] > 0);
export function loadBuild(state) {
  const { nodes } = schoolFor(state.role),
    saved = state.talents,
    build = {};
  for (const n of nodes) {
    const rank = saved?.[n.id];
    if (
      Number.isInteger(rank) &&
      rank > 0 &&
      rank <= (n.max ?? 1) &&
      unlocked(build, n) &&
      spent(build, nodes) + rank <= total(state.level)
    )
      build[n.id] = rank;
  }
  state.talents = build;
}
export function combatStats(t) {
  return {
    ...rangedStats(t),
    attack: 2 * (t.mastery ?? t.mind ?? 0),
    armor: 10 * (t.toughness ?? 0) + (t.iceArmor ? 25 : 0),
    health: 10 * (t.vitality ?? 0) + 12 * (t.endurance ?? 0),
    crit: 0.13 + 0.05 * (t.cruelty ?? t.molten ?? 0) + 0.03 * (t.lethal ?? 0),
    swing: t.flurry || t.quiver ? 0.85 : 1,
  };
}
export function modifySkill(a, t) {
  switch (a.id) {
    case 'attack':
      a.rage = 9 + 2 * (t.anger ?? 0);
      break;
    case 'charge':
      a.rage = 30 + 5 * (t.rush ?? 0);
      break;
    case 'strike':
      if (t.impale) a.damage *= 1.25;
      break;
    case 'rend':
      if (t.wounds) a.damage *= 1.5;
      break;
    case 'execute':
      if (t.finisher) a.cost -= 5;
      break;
    case 'block':
      if (t.bulwark) a.cd -= 2;
      break;
    case 'thunder':
      if (t.storm) a.damage *= 1.3;
      break;
  }
  return a;
}
