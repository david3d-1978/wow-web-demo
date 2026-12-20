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
    previewScale: 0.46,
    previewHeight: 1.35,
    flight: [548, 556, 552, 554],
    personal: true,
    source: '角色专属坐骑 · 火焰之地',
  },
];
export const collected = (state, id) =>
  id === 'bayHorse' ||
  (id === 'firehawk_mount' && state.collectedMounts?.includes(id)) ||
  (id === 'swiftHorse' && state.journal.stable?.done) ||
  (id === 'gryphon' && state.journal.falconer?.done);
export const speedText = (horse) =>
  '地面移动速度 +' +
  Math.round((horse.speed - 1) * 100) +
  '%' +
  (horse.airSpeed ? '　飞行 +' + Math.round((horse.airSpeed - 1) * 100) + '%' : '');
