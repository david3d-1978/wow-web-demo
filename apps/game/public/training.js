import { classes, techniques } from './classes.js';
import { actions, ranked, skillCost, hotkeys } from './warrior.js';
import { sunder } from './might.js';
import { schoolFor } from './talent-data.js';
import { createTalents } from './talents.js';

const $ = (id) => document.getElementById(id);
const trainers = {
  warrior: { name: '战士训练师里瑞亚', x: -3, y: 39, floor: 3.32, heading: 2.8 },
  mage: {
    name: '法师训练师艾琳',
    model: 'mageCoach',
    voice: 'merchant',
    x: -4,
    y: -23,
    floor: 1.97,
    heading: 2.7,
  },
  archer: { name: '弓箭手训练师罗文', model: 'ranger', x: -31, y: 2, heading: 0 },
};
export function createTraining({ combat, human, world, equipment, notice, cancel }) {
  const role = human.role,
    title = classes[role].title,
    job = { kind: 'trainer', h: 2.05, ...trainers[role] };
  const list = techniques[role],
    { special } = schoolFor(role);
  const lessons = list
    ? [...list.slice(4), ...list.slice(1, 4)]
    : [...actions.slice(5), ...actions.slice(1, 5)];
  const { bar, audio } = combat,
    { state, coins, persist, paint } = equipment;
  const school = $('training'),
    book = $('spellbook');
  let trainer = null,
    chosen = lessons[0].id,
    page = 'attack';
  const nearTrainer = () =>
    trainer &&
    combat.alive &&
    !combat.inCombat &&
    human.mesh.position.distanceTo(trainer.mesh.position) <= 5;
  const talents = createTalents({
    equipment,
    combat,
    world,
    human,
    notice,
    cancel,
    closeBook,
    nearTrainer,
    onReset() {
      combat.resetTalentEffects();
      page = 'attack';
      trainer.play(66, true);
      trainer.gesture = trainer.duration(66);
      listLessons();
    },
  });
  bar.init(equipment, () => {
    if (!book.hidden) readBook();
  });
  function next(id) {
    return ranked(id, state.ranks[id] + 1, state.talents, role);
  }
  function reason(skill) {
    if (!skill) return '已满阶';
    const level = skill.level ?? skill.rank;
    if (level > state.level) return '需要角色达到 ' + level + ' 级';
    if (skill.price > state.money) return '钱币不足';
    return '';
  }
  function tile(container, a, sub, active, click) {
    const el = document.createElement('button');
    el.dataset.skill = a.id;
    el.setAttribute('aria-pressed', String(active));
    el.innerHTML =
      '<img draggable="false" src="/data/' +
      (a.icon ?? a.id) +
      '.webp" alt=""><span><strong>' +
      a.label +
      '</strong><small>' +
      sub +
      '</small></span>';
    el.onclick = click;
    container.append(el);
    return el;
  }
  function describe(el, a, extra) {
    el.innerHTML =
      '<strong>' +
      a.label +
      (a.talent ? '　天赋' : a.id === 'attack' ? '' : '　' + a.rank + ' 阶') +
      '</strong><small>' +
      skillCost(a) +
      '</small><p>' +
      bar.description(a) +
      '</p>' +
      extra;
  }
  function listLessons() {
    $('trainingIntro').innerHTML =
      '<b>' +
      title +
      '技能</b><span>角色等级 ' +
      state.level +
      '　·　' +
      lessons.filter((a) => !reason(next(a.id))).length +
      ' 项可训练</span>';
    $('tuition').innerHTML = coins(state.money);
    $('lessons').replaceChildren();
    for (const a of lessons) {
      const skill = next(a.id),
        locked = reason(skill);
      const sub = skill
        ? (skill.rank === 1 ? '学习' : '升至 ' + skill.rank + ' 阶') + '　' + skill.price / 100 + ' 银'
        : '已满阶';
      const el = tile($('lessons'), a, sub, chosen === a.id, () => {
        chosen = a.id;
        listLessons();
      });
      el.classList.toggle('ready', !locked);
      el.classList.toggle('capped', !skill);
    }
    const skill = next(chosen),
      locked = reason(skill);
    const info = skill ? '训练费 ' + skill.price / 100 + ' 银　·　' + (locked || '可训练') : '已达到最高阶';
    describe(
      $('lessonInfo'),
      skill || bar.known.get(chosen),
      '<em class="' + (locked ? 'locked' : '') + '">' + info + '</em>',
    );
    $('train').textContent = skill ? (skill.rank === 1 ? '学习' : '升级') : '已满阶';
    $('train').disabled = !!locked;
  }
  $('train').onclick = () => {
    if (!nearTrainer() || !$('resetPrompt').hidden) return;
    const skill = next(chosen);
    if (reason(skill)) return listLessons();
    state.money -= skill.price;
    state.ranks[chosen] = skill.rank;
    bar.sync(skill.rank === 1 ? [chosen] : []);
    const slot = state.bar.indexOf(chosen);
    paint();
    persist();
    listLessons();
    page = chosen;
    trainer.play(66, true);
    trainer.gesture = trainer.duration(66);
    world.spell('learn', human, 1.6, 0, true);
    audio.play('learn');
    notice(
      '已学会 ' +
        skill.label +
        '（' +
        skill.rank +
        ' 阶）' +
        (skill.rank === 1 ? (slot === -1 ? '　按 P 拖到动作栏' : '　动作栏 ' + hotkeys[slot]) : ''),
    );
  };
  function open(npc) {
    trainer = npc;
    $('trainerPortrait').getContext('2d').drawImage(npc.photo, 0, 0);
    school.querySelector('header').textContent = npc.name;
    school.hidden = false;
    chosen =
      lessons.find((a) => !reason(next(a.id)))?.id ?? lessons.find((a) => next(a.id))?.id ?? lessons[0].id;
    listLessons();
  }
  function hide() {
    trainer = null;
    $('resetPrompt').hidden = true;
    school.hidden = true;
  }
  function readBook() {
    const spells = [...(list ?? actions), ...special.filter((a) => bar.known.has(a.id))];
    if (bar.known.has(sunder.id)) spells.push(sunder);
    $('pages').classList.toggle('compact', spells.length > 10);
    $('pages').classList.toggle('fullBook', spells.length > 12);
    $('bookIntro').innerHTML =
      '<b>' +
      (techniques[human.role] ? classes[human.role].style : '武器与防御') +
      '</b><span>已掌握 ' +
      bar.known.size +
      ' / ' +
      spells.length +
      '　·　拖到动作栏</span>';
    $('pages').replaceChildren();
    for (const a of spells) {
      const learned = bar.known.get(a.id),
        key = state.bar.indexOf(a.id) + 1;
      const sub = learned
        ? (a.talent ? '天赋' : a.id === 'attack' ? '基础' : learned.rank + ' 阶') +
          (key ? '　按键 ' + hotkeys[key - 1] : '　未放置')
        : '未学习';
      const el = tile($('pages'), a, sub, a.id === page, () => {
        page = a.id;
        readBook();
      });
      if (learned) bar.bindDrag(el, a.id);
      else el.classList.add('unknown');
    }
    const skill = bar.known.get(page);
    describe(
      $('skillInfo'),
      skill || next(page),
      skill
        ? ''
        : '<em>向' +
            title +
            '训练师学习　·　' +
            (next(page).level ?? 1) +
            ' 级　·　' +
            next(page).price / 100 +
            ' 银</em>',
    );
  }
  function closeBook() {
    if (book.hidden) return false;
    book.hidden = true;
    $('toggleBook').setAttribute('aria-expanded', 'false');
    audio.play('bookClose');
    return true;
  }
  function toggleBook() {
    $('hud').hidden = false;
    if (closeBook()) return;
    talents.close();
    cancel();
    if (!$('sheet').hidden) equipment.key('KeyC');
    $('controls').hidden = true;
    book.hidden = false;
    $('toggleBook').setAttribute('aria-expanded', 'true');
    audio.play('bookOpen');
    readBook();
  }
  book.querySelector('header').textContent = '技能书 · ' + classes[human.role].title;
  $('training').setAttribute('aria-label', title + '训练');
  $('findTrainer').firstChild.nodeValue = title + '训练师 ';
  $('findTrainer').title = '前往' + title + '训练师';
  $('resetPrompt').querySelector('h3').textContent = '重置' + title + '天赋';
  $('talentTitle').textContent = title + '天赋';
  for (const id of ['talents', 'toggleTalents']) $(id).setAttribute('aria-label', title + '天赋');
  $('toggleTalents').title = title + '天赋 (N)';
  if (list) {
    const icon = 'url(/data/' + role + '.webp)';
    $('talents').querySelector('.classIcon').style.backgroundImage = icon;
    $('findTrainer').style.setProperty('--coach', icon);
  }
  $('toggleBook').onclick = $('viewBook').onclick = toggleBook;
  function closeWindows() {
    return talents.close() || closeBook();
  }
  $('toggleSheet').addEventListener('click', () => {
    cancel();
    closeWindows();
  });
  $('wornAlert').addEventListener('click', () => {
    cancel();
    closeWindows();
  });
  book.querySelector('.dismiss').onclick = closeBook;
  school.querySelector('.dismiss').onclick = cancel;
  function levelChanged(previous) {
    if (!list && previous < sunder.level && state.level >= sunder.level) {
      bar.sync();
      if (!book.hidden) readBook();
    }
    return talents.onLevel(previous);
  }
  return { job, open, hide, toggleBook, closeWindows, talents, levelChanged };
}
