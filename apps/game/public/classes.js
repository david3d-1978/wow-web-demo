export const classes = {
  warrior: {
    title: '战士',
    color: '#eabb83',
    resource: '怒气',
    style: '近战 · 重甲',
    intro: '举盾格挡，或以双手武器和双持迎战。',
    gear: { main: 'blade', off: 'shield' },
  },
  mage: {
    title: '法师',
    color: '#83defa',
    resource: '法力',
    style: '远程 · 法术',
    intro: '寒冰箭减速，火球术与奥术冲击造成远程伤害。',
    gear: { main: 'apprenticeStaff', off: null, shoulder: null, back: 'leaf' },
  },
  archer: {
    title: '弓箭手',
    color: '#b4e575',
    resource: '集中值',
    style: '远程 · 弓箭',
    intro: '用震荡射击控制距离，瞄准敌人后连续射击。',
    gear: { main: 'shortBow', off: null, shoulder: null, back: 'crimson' },
  },
};
export const weapons = {
  sword: ['单手剑', 26, 17, 21],
  axe: ['单手斧', 26, 17, 21],
  mace: ['单手锤', 26, 17, 21],
  greatsword: ['双手剑', 27, 18, 22],
  greataxe: ['双手斧', 27, 18, 22],
  maul: ['双手锤', 27, 18, 22],
  polearm: ['长柄武器', 28, 19, 23],
  staff: ['法杖', 28, 19, 23],
  bow: ['弓', 29, 46, 0],
  crossbow: ['弩', 48, 49, 0],
  wand: ['魔杖', 26, 53, 0],
};
export const races = {
  human: ['人类', 0, 0],
  dwarf: ['矮人', 1, 0],
  nightElf: ['暗夜精灵', 3, 0],
  orc: ['兽人', 3, 1],
  undead: ['亡灵', 1, 1],
  bloodElf: ['血精灵', 4, 1],
};
// Persisted indexes. New choices must append to the corresponding asset tables.
export const lookSizes = { skin: 5, face: 5, hair: 6, color: 6, feature: 4 };
export const defaultLook = () => ({ skin: 0, face: 0, hair: 0, color: 0, feature: 0 });
export const raceName = (appearance) => races[appearance?.race ?? 'human'][0];
export const lookKey = ({ race, sex }) => race + (sex === 'female' ? 'Female' : 'Male');
export const avatarKey = (appearance) =>
  appearance?.race && appearance.race !== 'bloodElf' && appearance.race !== 'human'
    ? lookKey(appearance)
    : appearance?.race === 'bloodElf'
      ? appearance.sex === 'female'
        ? 'elfFemale'
        : 'elfMale'
      : appearance?.sex === 'female'
        ? 'humanFemale'
        : 'human';
export const usesBow = (weapon) => weapon === 'bow' || weapon === 'crossbow';
export { techniques } from './ranged.js';
export function initialGear(role) {
  const prefix = role === 'mage' ? 'cloth' : role === 'archer' ? 'leather' : null;
  return {
    wrist: null,
    head: null,
    shoulder: 'mantle',
    back: 'cape',
    chest: 'mail',
    hands: 'gloves',
    waist: 'belt',
    legs: 'pants',
    feet: 'boots',
    ...classes[role].gear,
    ...(prefix
      ? Object.fromEntries(
          ['Chest', 'Hands', 'Waist', 'Legs', 'Feet'].map((slot) => [slot.toLowerCase(), prefix + slot]),
        )
      : {}),
  };
}
export function characterKeys(id) {
  const ending = id === 'legacy' ? '' : '.' + id;
  return {
    save: 'goldshire.equipment.v1' + ending,
    location: 'goldshire.location.v1' + ending,
    vitals: 'goldshire.vitals.v1' + ending,
  };
}
