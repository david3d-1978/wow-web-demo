// Each row references a shared rig in the instance pack. Combat tuning is
// independent of the client model's native scale and of outdoor spawns.
export const roster = {};
function unit(kind, name, rig, scale, height, hp, power, period, armor, loot, skill, boss = false) {
  roster[kind] = {
    spec: [name, scale, height],
    rig,
    boss,
    skill,
    armor,
    loot,
    stats: [hp, power, period, height > 2.7 ? 2.55 : 2.15, rig === 'shredder' ? 4.8 : 5.6],
    voice: ['goblin', 'smite', 'cookie', 'ogre', 'shredder', 'parrot', 'golem'].includes(rig)
      ? rig
      : 'rogue',
  };
}

unit(
  'johnson',
  '矿工约翰森',
  'miner',
  1.17,
  2.32,
  220,
  13,
  2.15,
  250,
  ['goldBuckler', 'minerCape'],
  '凿击',
  true,
);
unit(
  'ogre',
  '拉克佐',
  'ogre',
  1.16,
  3.4,
  305,
  17,
  2.45,
  300,
  ['rockMace', 'rockSlicer'],
  '拉克佐猛击',
  true,
);
unit('shredder', '斯尼德的伐木机', 'shredder', 0.9, 3.8, 290, 14, 2.2, 500, ['buzzBlade'], '恐吓', true);
unit('sneed', '斯尼德', 'goblin', 1.35, 2.05, 155, 11, 1.85, 210, ['fleckGloves', 'taskAxe'], '缴械', true);
unit('gilnid', '基尔尼格', 'goblin', 1.43, 2.15, 340, 15, 2.1, 360, ['smeltingPants'], '熔化金属', true);
unit(
  'smite',
  '重拳先生',
  'smite',
  1.18,
  3.3,
  410,
  14,
  2.15,
  340,
  ['smiteHammer', 'reaver'],
  '重拳猛击',
  true,
);
unit('cookie', '曲奇', 'cookie', 1.38, 2.05, 250, 12, 2.05, 180, ['tenderizer'], '酸液喷射', true);
unit(
  'greenskin',
  '绿皮队长',
  'goblin',
  1.39,
  2.12,
  335,
  15,
  2.05,
  320,
  ['defiasBelt', 'harpoon'],
  '毒性鱼叉',
  true,
);
unit(
  'edwin',
  '艾德温·范克里夫',
  'edwin',
  1.22,
  2.33,
  555,
  13,
  2.15,
  360,
  ['barb', 'defiasCape'],
  '痛击 · 三连斩',
  true,
);

unit('watchman', '迪菲亚巡路者', 'pirate', 1, 1.94, 112, 11, 2.1, 175, ['helm', 'mail']);
unit('evoker', '迪菲亚招魂师', 'blackguard', 1, 1.95, 105, 10, 2, 130, ['crimson', 'cape'], '火球术');
unit('stripMiner', '迪菲亚矿工头目', 'miner', 1.08, 2.1, 121, 12, 2.1, 170, ['greaves', 'helm']);
unit('taskmaster', '迪菲亚工头', 'pirate', 1.07, 2.1, 132, 12, 2, 185, ['girdle', 'fists'], '重击');
unit('golem', '遥控傀儡', 'golem', 0.77, 2.7, 145, 12, 2.15, 360, ['keeper', 'girdle']);
unit('shipbuilder', '地精造船师', 'goblin', 1.12, 1.7, 138, 13, 2.25, 235, ['helm', 'plate'], '顺劈斩');
unit('parrot', '迪菲亚伴侣', 'parrot', 0.34, 1.3, 72, 7, 1.6, 90, ['crimson', 'cape']);
unit('wizard', '迪菲亚法师', 'blackguard', 0.98, 1.94, 95, 10, 2.15, 110, ['crimson', 'cape'], '寒冰箭');
unit('overseer', '迪菲亚监工', 'blackguard', 1.08, 2.13, 145, 12, 2, 230, ['fists', 'blade'], '重击');
unit('woodworker', '地精伐木工', 'goblin', 1, 1.55, 100, 11, 1.9, 130, ['girdle', 'treads']);
unit('engineer', '地精工程师', 'goblin', 1.03, 1.6, 125, 11, 2.1, 190, ['keeper', 'helm'], '炸药');
unit('craftsman', '地精工匠', 'goblin', 1.09, 1.67, 118, 11, 2.1, 195, ['plate', 'fists']);
unit('smelter', '地精熔炼师', 'goblin', 1.15, 1.76, 130, 12, 2.15, 195, ['greaves', 'girdle'], '熔化金属');
unit('squall', '迪菲亚塑浪师', 'pirate', 1, 1.92, 116, 11, 2.1, 130, ['treads', 'crimson'], '寒冰箭');
unit('pirate', '迪菲亚海盗', 'pirate', 1, 1.92, 145, 12, 1.85, 240, ['saber', 'crimson']);
unit('companion', '迪菲亚水手', 'blackguard', 1.01, 2, 118, 11, 1.9, 180, ['pauldrons', 'blade']);
unit('blackguard', '迪菲亚黑衣卫兵', 'blackguard', 1.02, 2, 55, 4, 2.2, 200, ['pauldrons', 'fists']);

// The rare miner is always present for solo runs. Third field is an
// optional off-route position, fourth is a prerequisite event.
export const spawns = [
  [6, 'miner'],
  [9, 'watchman'],
  [13, 'miner'],
  [16, 'johnson', [253, -34, 28.1]],
  [18, 'evoker'],
  [22, 'overseer'],
  [23, 'ogre'],
  [26, 'stripMiner'],
  [30, 'taskmaster'],
  [33, 'wizard'],
  [37, 'woodworker'],
  [40, 'shredder'],
  [40, 'sneed', null, 'shredder'],
  [42, 'woodworker'],
  [46, 'miner'],
  [50, 'overseer'],
  [54, 'engineer'],
  [59, 'craftsman'],
  [61, 'engineer'],
  [65, 'smelter'],
  [67, 'golem'],
  [69, 'engineer'],
  [74, 'gilnid'],
  [80, 'overseer'],
  [83, 'squall'],
  [84, 'watchman', [35, -44, -15.5]],
  [86, 'pirate'],
  [92, 'pirate', null, 'blast'],
  [95, 'squall'],
  [99, 'shipbuilder'],
  [102, 'smite'],
  [108, 'pirate'],
  [112, 'parrot'],
  [114, 'cookie'],
  [119, 'squall'],
  [125, 'pirate'],
  [129, 'greenskin'],
  [132, 'companion'],
  [137, 'edwin'],
];
