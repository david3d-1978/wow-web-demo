import { actions, ranked, skillCost, hotkeys } from './warrior.js';
import { sunder } from './might.js';
import { special } from './talent-data.js';
import { createTalents } from './talents.js';

const $ = (id) => document.getElementById(id);
const lessons = [...actions.slice(5), ...actions.slice(1, 5)];
const job = { kind: 'trainer', name: '战士训练师凯恩', x: -11, y: -3.5, heading: 2.8, h: 2.05 };

export function createTraining({ combat, human, world, equipment, notice, cancel }) {
  const { bar, audio } = combat,
    { state, coins, persist, paint } = equipment;
  const school = $('training'),
    book = $('spellbook');
  let trainer = null,
    chosen = 'rend',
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
      page = 'attack';
      trainer.play(66, true);
      trainer.gesture = trainer.duration(66);
      list();
    },
  });
  bar.init(equipment, () => {
    if (!book.hidden) readBook();
  });
  function next(id) {
    return ranked(id, state.ranks[id] + 1, state.talents);
  }
  function reason(skill) {
    if (!skill) return '已满阶';
    if (skill.rank > state.level) return '需要角色达到 ' + skill.rank + ' 级';
    if (skill.price > state.money) return '钱币不足';
    return '';
  }
  function tile(container, a, sub, active, click) {
    const el = document.createElement('button');
    el.dataset.skill = a.id;
    el.setAttribute('aria-pressed', String(active));
    el.innerHTML =
      '<img draggable="false" src="/data/' +
      a.id +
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
  function list() {
    $('trainingIntro').innerHTML =
      '<b>战士技能</b><span>角色等级 ' +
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
        list();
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
    if (reason(skill)) return list();
    state.money -= skill.price;
    state.ranks[chosen] = skill.rank;
    bar.sync(skill.rank === 1 ? [chosen] : []);
    const slot = state.bar.indexOf(chosen);
    paint();
    persist();
    list();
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
        (skill.rank === 1 ? '　动作栏 ' + hotkeys[slot] : ''),
    );
  };
  function open(npc) {
    trainer = npc;
    $('trainerPortrait').getContext('2d').drawImage(npc.photo, 0, 0);
    school.querySelector('header').textContent = npc.name;
    school.hidden = false;
    chosen = lessons.find((a) => !reason(next(a.id)))?.id ?? lessons.find((a) => next(a.id))?.id ?? 'rend';
    list();
  }
  function hide() {
    trainer = null;
    $('resetPrompt').hidden = true;
    school.hidden = true;
  }
  function readBook() {
    const spells = [...actions, ...special.filter((a) => bar.known.has(a.id))];
    if (bar.known.has(sunder.id)) spells.push(sunder);
    $('pages').classList.toggle('compact', spells.length > 10);
    $('pages').classList.toggle('fullBook', spells.length > 12);
    $('bookIntro').innerHTML =
      '<b>武器与防御</b><span>已掌握 ' + bar.known.size + ' / ' + spells.length + '　·　拖到动作栏</span>';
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
      skill ? '' : '<em>向战士训练师学习　·　' + next(page).price / 100 + ' 银</em>',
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
    if (previous < sunder.level && state.level >= sunder.level) {
      bar.sync();
      if (!book.hidden) readBook();
    }
    return talents.onLevel(previous);
  }
  return { job, open, hide, toggleBook, closeWindows, talents, levelChanged };
}
