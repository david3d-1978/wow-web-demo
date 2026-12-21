export const horses = [
  { id: 'bayHorse', label: '棕色马', speed: 1.6, source: '闪金镇马厩赠送的旅行坐骑。' },
  { id: 'swiftHorse', label: '千金马', speed: 2, source: '7 级任务「东路试骑」奖励 · 马厩管理员艾登' },
  {
    id: 'gryphon',
    label: '金色狮鹫',
    speed: 2,
    airSpeed: 3.8,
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

export function journalEntries(records, state) {
  const entries = horses.filter((h) => !h.personal || collected(state, h.id)).map((h) => ({ ...h }));
  const defaults = new Map(entries.map((h) => [h.id, h]));
  const existing = new Map([
    [2404, 'bayHorse'],
    [17697, 'gryphon'],
    [38031, 'firehawk_mount'],
  ]);
  for (const row of records) {
    const legacy = defaults.get(existing.get(row.display));
    if (legacy) {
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
      collectible: true,
      speed: 2,
      airSpeed: row.flying ? 3.8 : 0,
      source: '坐骑图鉴 · 展示 ' + row.display,
    });
  }
  return entries;
}
