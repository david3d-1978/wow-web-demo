import { schoolFor, total, spent as count, unlocked } from './talent-data.js';
import { ranked, skillCost } from './warrior.js';

const $ = (id) => document.getElementById(id);
const resetPrice = 10000;

export function createTalents({
  equipment,
  combat,
  human,
  world,
  notice,
  cancel,
  closeBook,
  nearTrainer,
  onReset,
}) {
  const { trees, nodes, special } = schoolFor(human.role),
    lookup = new Map(nodes.map((n) => [n.id, n])),
    spent = (plan, list = nodes) => count(plan, list);
  const { state, apply, paint, persist } = equipment,
    { bar, audio } = combat;
  const panel = $('talents'),
    prompt = $('resetPrompt'),
    buttons = new Map();
  let plan = {},
    focus = nodes[0];
  const available = () => total(state.level) - spent(plan);
  const canEdit = () => combat.alive && !combat.inCombat;
  const badge = () => {
    const free = total(state.level) - spent(state.talents);
    $('talentBadge').textContent = free || '';
    $('toggleTalents').classList.toggle('unspent', free > 0);
  };
  function detail(n, warning = '') {
    focus = n;
    const rank = plan[n.id] || 0;
    const skill = n.skill && ranked(n.id, 1, plan, human.role);
    const status = !unlocked(plan, n)
      ? '需要 ' + n.requires.map((k) => lookup.get(k).name).join(' 或 ') + ' 投入 1 点'
      : rank === (n.max ?? 1)
        ? '已满级'
        : available()
          ? '左键投入 1 点'
          : '没有可用天赋点';
    $('talentDetail').innerHTML =
      '<img src="/data/' +
      n.id +
      '.webp" alt=""><div><b>' +
      n.name +
      '　' +
      rank +
      ' / ' +
      (n.max ?? 1) +
      '</b><small>' +
      (warning || status) +
      '</small><p>' +
      (skill ? '主动技能　' + skillCost(skill) + '。' + skill.description : n.text) +
      '</p></div>';
  }
  function draw() {
    const delta = spent(plan) - spent(state.talents);
    $('talentLevel').textContent = '等级 ' + state.level;
    $('talentBalance').innerHTML = '可用天赋点 <b>' + available() + '</b> / ' + total(state.level);
    for (const tree of trees) {
      const branch = $('tree-' + tree.id);
      branch.querySelector('h3 span').textContent = spent(plan, tree.nodes) + ' 点';
      for (const n of tree.nodes) {
        const el = buttons.get(n.id);
        const rank = plan[n.id] ?? 0;
        const locked = !unlocked(plan, n);
        const max = n.max ?? 1;
        el.classList.toggle('locked', locked);
        el.classList.toggle('complete', rank === max);
        el.classList.toggle('pending', rank > (state.talents[n.id] || 0));
        el.classList.toggle('ready', !locked && rank < max && available() > 0);
        el.querySelector('b').textContent = rank + '/' + max;
        el.setAttribute('aria-label', n.name + ' ' + rank + '/' + max);
      }
    }
    $('undoTalents').disabled = $('applyTalents').disabled = !delta;
    $('talentHint').textContent = delta
      ? '待应用 ' + delta + ' 点　·　右键撤回本次加点'
      : '左键加点　·　已应用的天赋可找训练师重置';
    detail(focus);
  }
  function change(n, amount) {
    if (!canEdit()) return detail(n, '脱战并存活时可以调整天赋');
    const rank = plan[n.id] || 0;
    if (amount > 0 && (!unlocked(plan, n) || !available() || rank >= (n.max ?? 1))) return detail(n);
    if (amount < 0 && rank <= (state.talents[n.id] || 0))
      return detail(n, rank ? '请找职业训练师重置已应用的天赋' : '没有可撤回的点数');
    const next = { ...plan, [n.id]: rank + amount };
    if (!next[n.id]) delete next[n.id];
    const blocked = nodes.find((other) => next[other.id] && !unlocked(next, other));
    if (blocked) return detail(n, '请先撤回「' + blocked.name + '」');
    plan = next;
    focus = n;
    audio.play('talentPick');
    draw();
  }
  for (const tree of trees) {
    const branch = document.createElement('article');
    branch.id = 'tree-' + tree.id;
    branch.style.backgroundImage =
      'linear-gradient(#0c090c44,#11090466),url(/data/tree-' + tree.id + '.webp)';
    branch.innerHTML = '<h3>' + tree.name + '<span></span></h3>';
    for (const n of tree.nodes) {
      const el = document.createElement('button');
      el.dataset.talent = n.id;
      el.innerHTML =
        '<i><img src="/data/' +
        n.id +
        '.webp" alt="" draggable="false"><b></b></i><span>' +
        n.name +
        '</span>';
      el.onmouseenter = el.onfocus = () => detail(n);
      el.onclick = () => change(n, 1);
      el.oncontextmenu = (e) => {
        e.preventDefault();
        change(n, -1);
      };
      buttons.set(n.id, el);
      branch.append(el);
    }
    $('trees').append(branch);
  }
  function commit(build) {
    const added = special.filter((a) => build[a.id] && !state.talents[a.id]);
    state.talents = { ...build };
    bar.sync(added.map((a) => a.id));
    apply();
    paint();
    persist();
    badge();
    world.spell('learn', human, 1.65, 0, true);
    return added;
  }
  function close() {
    if (panel.hidden) return false;
    panel.hidden = true;
    $('toggleTalents').setAttribute('aria-expanded', 'false');
    audio.play('talentsClose');
    return true;
  }
  function toggle() {
    $('hud').hidden = false;
    if (close()) return;
    cancel();
    closeBook();
    if (!$('sheet').hidden) equipment.key('KeyC');
    if (!$('bag').hidden) equipment.key('KeyB');
    $('controls').hidden = true;
    plan = { ...state.talents };
    panel.hidden = false;
    $('toggleTalents').setAttribute('aria-expanded', 'true');
    draw();
    audio.play('talentsOpen');
  }
  $('applyTalents').onclick = () => {
    if (panel.hidden || available() < 0 || spent(plan) <= spent(state.talents)) return;
    if (!canEdit()) return detail(focus, '脱战并存活时可以应用天赋');
    const added = commit(plan);
    audio.play('learn');
    draw();
    $('talentHint').textContent = added.length
      ? '已解锁 ' + added.map((a) => a.label).join('、') + '　·　按 P 查看'
      : '天赋已生效　·　按 C 查看角色属性';
  };
  $('undoTalents').onclick = () => {
    plan = { ...state.talents };
    audio.play('talentPick');
    draw();
  };
  $('toggleTalents').onclick = toggle;
  panel.querySelector('.dismiss').onclick = close;
  $('resetTalents').onclick = () => {
    if (!nearTrainer()) return;
    const points = spent(state.talents);
    $('resetDetails').textContent = points
      ? '重置全部三系天赋，返还 ' + points + ' 点。'
      : '尚未投入天赋点，无需重置。';
    $('resetCost').textContent = '重置费用　1 金' + (state.money < resetPrice ? '　·　钱币不足' : '');
    $('confirmReset').disabled = !points || state.money < resetPrice;
    prompt.hidden = false;
  };
  $('cancelReset').onclick = () => (prompt.hidden = true);
  $('confirmReset').onclick = () => {
    if (prompt.hidden || !nearTrainer() || state.money < resetPrice || !spent(state.talents)) return;
    prompt.hidden = true;
    state.money -= resetPrice;
    commit({});
    onReset();
    audio.play('respec');
    notice('天赋已重置，按 N 重新分配 ' + total(state.level) + ' 点');
  };
  function onLevel(previous) {
    badge();
    if (!panel.hidden) draw();
    return total(state.level) - total(previous);
  }
  badge();
  return { toggle, close, onLevel };
}
