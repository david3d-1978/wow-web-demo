export const horses = [
  { id: 'bayHorse', label: '棕色马', speed: 1.6, localSource: '初始赠送', source: '创建角色时获得。' },
  {
    id: 'swiftHorse',
    label: '千金马',
    speed: 2,
    questReward: true,
    source: '7 级任务「东路试骑」奖励 · 马厩管理员艾登',
  },
  {
    id: 'gryphon',
    label: '金色狮鹫',
    speed: 2,
    airSpeed: 3.8,
    questReward: true,
    source: '8 级任务「展翅高飞」奖励 · 闪金镇驯鹰师艾拉',
  },
  {
    id: 'firehawk_mount',
    label: '火鹰',
    speed: 2,
    airSpeed: 3.8,
    scale: 0.58,
    flight: [548, 556, 552, 554],
    personal: true,
    localSource: '角色专属',
    source: '角色专属坐骑 · 火焰之地',
  },
];
// Stable DB2 mount/display pairs keep colorways on separate action slots.
export const journalID = (id) => typeof id === 'string' && /^ride-\d+-\d+$/.test(id);
export const collected = (state, id) =>
  (journalID(id) && state.collectedMounts?.includes(id)) ||
  id === 'bayHorse' ||
  (id === 'firehawk_mount' && state.collectedMounts?.includes(id)) ||
  (id === 'swiftHorse' && state.journal.stable?.done) ||
  (id === 'gryphon' && state.journal.falconer?.done);
export const speedText = (horse) =>
  '地面移动速度 +' +
  Math.round((horse.speed - 1) * 100) +
  '%' +
  (horse.airSpeed ? '　飞行 +' + Math.round((horse.airSpeed - 1) * 100) + '%' : '');

export const sourceTypes = {
  vendor: '商人购买',
  quest: '任务奖励',
  drop: '掉落与宝藏',
  achievement: '成就',
  profession: '专业技能',
  event: '世界事件',
  pvp: 'PvP',
  trading: '商栈',
  shop: '游戏商城',
  retired: '绝版',
  other: '其他来源',
  unknown: '暂无记录',
};

export function journalEntries(records, state) {
  const entries = horses.filter((h) => !h.personal || collected(state, h.id)).map((h) => ({ ...h }));
  const defaults = new Map(entries.map((h) => [h.id, h]));
  const existing = new Map([
    ['ride-6-2404', 'bayHorse'],
    ['ride-129-17697', 'gryphon'],
    ['ride-415-38031', 'firehawk_mount'],
  ]);
  for (const row of records) {
    const legacy = defaults.get(existing.get(row.id));
    if (legacy) {
      legacy.acquisition = row.acquisition;
      legacy.display = row.display;
      legacy.dbID = row.id;
      legacy.alias = [row.label, row.alias].filter(Boolean).join(' ');
      if (row.label && !/[\u3400-\u9fff]/.test(row.label)) {
        legacy.alias += ' ' + legacy.label;
        legacy.label = row.label;
      }
      continue;
    }
    entries.push({
      ...row,
      personal: true,
      dbID: row.id,
      speed: 2,
      airSpeed: row.flying ? 3.8 : 0,
    });
  }
  return entries;
}
