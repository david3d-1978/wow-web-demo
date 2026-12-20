// Rewards share the encounter's original roll and inventory transaction.
export const sets = {
  warrior: { id: 209, title: '力量套装' },
  mage: { id: 201, title: '奥术师套装' },
  archer: { id: 206, title: '巨人追猎者套装' },
};
const gearFor = {
  mage: {
    keeper: 'silkHands',
    sentinel: 'emberStaff',
    frostmourne: 'frostStaff',
    saber: 'sparkWand',
    lion: 'silkWrist',
    militiaBlade: 'corsairStaff',
    rockMace: 'emberStaff',
    rockSlicer: 'silkHands',
    buzzBlade: 'sparkWand',
    taskAxe: 'silkHead',
    smiteHammer: 'corsairStaff',
    reaver: 'silkShoulder',
    tenderizer: 'cookieWand',
    harpoon: 'cookieWand',
    barb: 'defiasWand',
  },
  archer: {
    keeper: 'rangerHands',
    sentinel: 'lightCrossbow',
    frostmourne: 'frostBow',
    saber: 'hunterBow',
    lion: 'rangerWrist',
    militiaBlade: 'deckBow',
    rockMace: 'hunterBow',
    rockSlicer: 'rangerHands',
    buzzBlade: 'lightCrossbow',
    taskAxe: 'rangerHead',
    smiteHammer: 'smiteCrossbow',
    reaver: 'rangerShoulder',
    tenderizer: 'deckBow',
    harpoon: 'smiteCrossbow',
    barb: 'defiasCrossbow',
  },
};
export function rewardFor(role, id, items) {
  const item = items[id];
  if (!item || item.slot === 'back' || item.kind) return id;
  if (role === 'warrior') return { shortBow: 'ember', apprenticeStaff: 'saber' }[id] ?? id;
  if (gearFor[role][id]) return gearFor[role][id];
  if (item.slot === 'main') return role === 'mage' ? 'sparkWand' : 'hunterBow';
  const slot = item.slot === 'off' ? 'wrist' : item.slot;
  return (role === 'mage' ? 'silk' : 'ranger') + slot[0].toUpperCase() + slot.slice(1);
}
export const statLabels = [
  ['intellect', '智力'],
  ['agility', '敏捷'],
  ['spellPower', '法术强度'],
  ['attack', '攻击力'],
  ['armor', '护甲'],
  ['hp', '生命值'],
];
export function stockFor(role, job) {
  const service = job.service ?? job.kind;
  if (service === 'inn') return job.stock.filter((id) => role === 'warrior' || id !== 'fury');
  if (role === 'warrior') return job.stock.filter((id) => !['shortBow', 'apprenticeStaff'].includes(id));
  if (service === 'weapons')
    return role === 'mage'
      ? ['apprenticeStaff', 'sparkWand', 'emberStaff']
      : ['shortBow', 'hunterBow', 'lightCrossbow'];
  const prefix = role === 'mage' ? 'silk' : 'ranger';
  return [
    ...['Head', 'Shoulder', 'Chest', 'Wrist', 'Hands', 'Waist', 'Legs', 'Feet'].map((s) => prefix + s),
    'crimson',
    'leaf',
  ];
}
export function gearStats(stats, role, count) {
  const mage = role === 'mage';
  if (mage && count >= 3) stats.spellPower += 18;
  // The demo's 100-point resource bars use regeneration instead of larger pools.
  stats.regen += stats.intellect / 10;
  stats.crit += (stats.agility + stats.intellect) * 0.002;
  stats.attack += Math.floor(stats.agility / 2);
  stats.armor += stats.agility;
  stats.magicPenetration = mage && count >= 5 ? 10 : 0;
  stats.spellThreat = mage && count >= 8 ? 0.85 : 1;
  stats.hunterPieces = role === 'archer' ? count : 0;
}
