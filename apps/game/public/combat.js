import { createRangedCombat } from './ranged-combat.js';
import { weapons, techniques, classes, usesBow } from './classes.js';
import { roster } from './mine-roster.js';
import { soundBank, actionBar, requirements } from './warrior.js';
import { mineStep } from './kobolds.js';
import { sunder, mightEffects, sunderThreat } from './might.js';

// Demo armor values. Unmodified creatures still take the original tuned damage.
const mobArmor = {
  bear: 270,
  gnoll: 240,
  bandit: 160,
  kobold: 120,
  murloc: 140,
  miner: 150,
  defias: 240,
  harvest: 430,
  riverpaw: 290,
  hogger: 450,
  wolf: 180,
  boar: 270,
  deer: 90,
  sheep: 90,
  rabbit: 0,
};
// health, base damage, seconds per swing, melee reach, pursuit speed
const stats = {
  bear: [110, 15, 2.2, 2.15, 5],
  gnoll: [100, 13, 1.8, 2.1, 5.5],
  bandit: [78, 14, 1.8, 2, 5.5],
  kobold: [70, 11, 2.2, 2, 5],
  murloc: [75, 12, 1.8, 2, 5.4],
  miner: [115, 11, 2.1, 2, 5],
  defias: [165, 18, 1.55, 2, 6.2],
  harvest: [205, 24, 2.3, 2.5, 4.8],
  riverpaw: [225, 23, 1.85, 2.15, 6.1],
  human: [100, 17, 1.42, 2.15, 6.94],
  hogger: [460, 19, 2.05, 2.45, 5.5],
  wolf: [95, 18, 1.72, 2, 6.2],
  boar: [80, 14, 1.8, 1.95, 5.3],
  sheep: [45, 7, 1.9, 1.6, 4.1],
  deer: [62, 11, 1.78, 1.9, 5.8],
  rabbit: [32, 5, 1.6, 1.35, 5.2],
};
const $ = (id) => document.getElementById(id);
const pos = (a) => a.mesh.position;
const distance = (a, b) => pos(a).distanceTo(pos(b));
const bearing = (a, q) => Math.atan2(q.y - pos(a).y, q.x - pos(a).x);
const available = (a) => a && a.hp > 0 && !a.rising;
function setBar(el, a) {
  el.style.setProperty('--hp', (100 * a.hp) / a.maxHp + '%');
  el.textContent = Math.ceil(a.hp) + ' / ' + a.maxHp;
}

export function makeCombat({ human, animals, world, cam, spawn, notice, activate, drop }) {
  const numbers = [];
  let enemy = null,
    approach = false,
    blocked = 0,
    peace = 0;
  human.h = human.height;
  const ranged = techniques[human.role];
  human.rage = ranged ? 100 : 0;
  human.might = mightEffects(0);
  const audio = soundBank(world.audio),
    bar = actionBar(activate, audio),
    cooldowns = {};
  const rangedCombat =
    ranged &&
    createRangedCombat({
      human,
      animals,
      world,
      audio,
      cooldowns,
      notice,
      gain,
      attack,
      available,
      distance,
      lineClear,
      moveTowards,
      impact,
      playOnce,
      damageOverTime,
    });
  let charge = null,
    guard = 0,
    cast = null;
  human.shout = human.bonus = 0;
  function shout(duration, bonus) {
    human.power += bonus - human.bonus;
    human.shout = duration;
    human.bonus = bonus;
    const stat = $('stats').querySelectorAll('strong')[1];
    if (stat) stat.textContent = human.power;
  }
  function gain(n) {
    human.rage = Math.max(0, Math.min(100, human.rage + n));
  }
  for (const a of [human, ...animals]) initialize(a);
  function initialize(a) {
    [a.maxHp, a.power, a.period, a.reach, a.speed] = roster[a.kind]?.stats ?? stats[a.kind];
    if (a.mineSite?.elite) {
      a.maxHp = a.level === 8 ? 154 : 182;
      a.power = a.level === 8 ? 14 : 16;
      a.strikes = 0;
    }
    if (a.forest && !a.boss) {
      a.maxHp = Math.round(a.maxHp * (0.65 + 0.07 * a.level));
      a.power = Math.round(a.power * (0.57 + 0.075 * a.level));
    }
    Object.assign(a, {
      hp: a.maxHp,
      cooldown: 0,
      lock: 0,
      dead: 0,
      rising: 0,
      hostile: false,
      returning: false,
      stuck: 0,
      swing: null,
      stunned: 0,
      slow: 0,
    });
    if (a !== human) a.baseArmor = roster[a.kind]?.armor ?? mobArmor[a.kind];
    clearEffects(a);
  }
  function stop() {
    rangedCombat?.cancel();
    if (charge) {
      charge = null;
      world.endSpell('charge');
    }
    enemy = null;
    approach = false;
    human.swing = null;
    if (human.hp && !human.rising && !cast && !guard) human.lock = 0;
  }
  function equip(gear, attributes, appearance = gear) {
    const fraction = human.hp / human.maxHp;
    human.maxHp = attributes.health;
    human.hp = fraction * human.maxHp;
    human.armor = attributes.armor;
    human.might = attributes.might;
    bar.setMight(human.might);
    human.crit = attributes.crit;
    for (const key of [
      'intellect',
      'agility',
      'spellPower',
      'magicPenetration',
      'spellThreat',
      'hunterPieces',
    ])
      human[key] = attributes[key];
    rangedCombat?.gearChanged();
    const main = world.equipment.items[gear.main],
      off = world.equipment.items[gear.off];
    human.weapon = main?.weapon;
    human.shield = off?.slot === 'off';
    human.dual = !!(off?.hands === 1 && main?.hands === 1);
    human.offDamage = attributes.offDamage ?? 0;
    human.stance = weapons[human.weapon] ?? ['徒手', 25, 16, 0];
    human.regen = (human.role === 'mage' ? 6 : 10) + attributes.regen;
    human.reach = ranged ? attributes.range : main?.weapon === 'polearm' ? 3.1 : 2.15;
    const period = human.weapon === 'wand' ? 1.45 : human.weapon === 'crossbow' ? 2.15 : 1.85;
    human.period = (ranged ? period : main?.hands === 2 ? 1.9 : stats.human[2]) * attributes.swing;
    if (human.gear && (gear.main !== human.gear.main || gear.off !== human.gear.off)) {
      human.swing = null;
      rangedCombat?.cancel();
      human.nextOff = false;
      if (human.role === 'archer' && !usesBow(human.weapon)) stop();
    }
    human.power = attributes.attack + human.bonus;
    human.gear = { ...gear };
    if (!human.shield && guard) {
      guard = 0;
      human.lock = 0;
      world.endSpell('block');
    }
    if ((!gear.main && cast?.weapon) || (!human.shield && cast?.shield)) {
      cast = null;
      human.lock = 0;
    }
    human.dress(appearance);
  }
  function attack(a) {
    if (!available(human)) return;
    if (human.role === 'archer' && !usesBow(human.weapon)) return notice('请先装备弓或弩');
    if (!available(a)) {
      notice(a ? '目标已倒下' : '请先选中一个目标');
      return;
    }
    if (a.returning) {
      notice('目标正在脱战');
      return;
    }
    human.dismount();
    if (enemy !== a) stop();
    enemy = a;
    approach = true;
    blocked = 0;
    a.panic = 0;
    a.dest = null;
  }
  function floatText(a, damage, crit, heal = false) {
    const node = document.createElement('div');
    node.className = 'number' + (heal ? ' healing' : a === human ? ' taken' : '') + (crit ? ' crit' : '');
    if (typeof damage === 'string' && damage.length > 7) node.classList.add('detail');
    node.textContent = (a === human && typeof damage === 'number' ? '−' : '') + damage + (crit ? '!' : '');
    $('numbers').appendChild(node);
    const point = pos(a).clone();
    point.z += a.h + 0.3;
    numbers.push({ node, point, age: 0, side: a === human ? -1 : 1 });
  }
  function playOnce(a, id, reverse = false) {
    a.play(id, true, reverse);
    a.lock = a.duration(id);
  }
  function removeSunder(a) {
    a.sunderTime = a.sunderStacks = 0;
    a.armor = a.baseArmor;
  }
  function clearEffects(a) {
    if (a !== human) {
      removeSunder(a);
      a.threat = 0;
    }
    a.affliction = null;
    a.disarmed = 0;
    a.cooked = false;
    a.root = 0;
    a.dots?.clear();
    a.bleed = null;
    a.strikes = 0;
    a.burst = 0;
    a.phase = 0;
    a.enraged = false;
    a.opening = a.swingsTaken = 0;
  }
  function resetMob(a) {
    a.onReset?.();
    clearEffects(a);
    a.stunned = a.slow = 0;
    a.hostile = false;
    a.returning = true;
    a.dest = null;
    a.swing = null;
    a.lock = 0;
    a.stuck = 0;
    a.hp = a.maxHp;
    a.cooldown = 0;
    if (enemy === a) stop();
  }
  function kill(a) {
    clearEffects(a);
    a.stunned = a.slow = 0;
    a.dead =
      a === human ? 6 : a.dungeon ? Infinity : (a.respawnSeconds ?? (a.forest ? (a.boss ? 90 : 24) : 9));
    a.hostile = false;
    a.returning = false;
    a.swing = null;
    a.dest = null;
    playOnce(a, 1);
    if (a === human) {
      rangedCombat?.reset();
      shout(0, 0);
      human.wear('death');
      human.rage = guard = 0;
      cast = null;
      stop();
      for (const b of animals)
        if (b.hostile) {
          if (b.kind === 'edwin') audio.play('edwinSlay');
          resetMob(b);
        }
    } else {
      if (enemy === a) stop();
      const death = a.dungeon
        ? a.voice + 'Death'
        : a.mineSite
          ? 'koboldDeath'
          : a.west
            ? (a.tunnel ? 'defias' : a.kind) + 'Death'
            : a.boss
              ? 'gnollDeath'
              : null;
      world.spatial?.cue(a, 'death', death);
      drop(a);
      if (a.kind === 'edwin') notice('范克里夫已倒下！右键拾取战利品');
      else if (a.kind === 'hogger') {
        notice('霍格已被击败');
      } else notice(a.name + ' 已被击败，右键拾取战利品');
    }
  }
  function lineClear(a, b) {
    const mob = a === human ? b : a;
    if (mob.forest && !!mob.mineSite !== !!world.inCave) return false;
    const from = pos(a).clone(),
      to = pos(b).clone();
    from.z += a.h * 0.55;
    to.z += b.h * 0.55;
    const dir = to.sub(from),
      len = dir.length();
    return !world.hit(from, dir.normalize(), len);
  }
  function tabTarget(previous) {
    // Z is vertical. Use the character's facing, even while the camera orbits.
    const facing = human.mesh.rotation.z;
    const x = Math.cos(facing),
      y = Math.sin(facing);
    const origin = pos(human);
    const front = animals.filter((a) => {
      if (!available(a) || a.dead || a.returning || distance(human, a) >= 45) return false;
      const dx = pos(a).x - origin.x,
        dy = pos(a).y - origin.y;
      const forward = dx * x + dy * y,
        sideways = dy * x - dx * y;
      return forward > 0 && Math.abs(sideways) <= forward && lineClear(human, a);
    });
    front.sort((a, b) => distance(human, a) - distance(human, b));
    return front[front.indexOf(previous) + 1] ?? front[0] ?? null;
  }
  function addThreat(mob, amount) {
    mob.threat += amount * (human.spellThreat ?? 1);
    if (mob.hostile) return;
    if (!mob.dungeon)
      world.spatial?.cue(
        mob,
        'aggro',
        mob.mineSite
          ? 'koboldAggro'
          : mob.west
            ? (mob.tunnel ? 'defias' : mob.kind) + 'Aggro'
            : mob.boss
              ? 'gnollAggro'
              : null,
      );
    if (mob.mineSite) {
      mob.strikes = 0;
      mob.trail.length = 0;
      mob.pursuit = [];
    } else if (mob.dungeon)
      audio.play(
        mob.kind === 'ogre' ? 'ogreCall' : mob.kind === 'edwin' ? 'edwinAggro' : mob.voice + 'Aggro',
      );
    if (mob.kind === 'smite') audio.play('alarm2');
    if (mob.ranged) mob.strikes = 1;
    mob.hostile = true;
    mob.dest = null;
    mob.cooldown = 0.2;
    mob.stuck = 0;
  }
  function damageOverTime(b, dmg, label) {
    hurt(b, dmg);
    addThreat(b, dmg);
    floatText(b, label + ' ' + dmg, false);
    if (!b.hp) kill(b);
  }
  // Phase boundaries apply to damage over time and executes as well.
  function hurt(b, dmg, magic = false) {
    if (b === human && rangedCombat) {
      const blocked = rangedCombat.absorb(dmg);
      dmg -= blocked;
      if (blocked) floatText(human, '吸收 ' + blocked, false, true);
      dmg -= rangedCombat.shareDamage(dmg, magic);
    }
    const floor = b.changeWeapons && b.phase < 2 ? Math.ceil(b.maxHp * [0.66, 0.33][b.phase]) : 0;
    b.hp = Math.max(floor, b.hp - dmg);
    if (b !== human && b.hp > 0 && dmg > 0) world.spatial?.cue(b, 'hurt', b.mineSite ? 'koboldWound' : null);
    return dmg;
  }
  function stun(seconds) {
    rangedCombat?.cancel();
    human.stunned = seconds;
    human.swing = null;
    cast = null;
    if (charge) {
      charge = null;
      world.endSpell('charge');
    }
    playOnce(human, 9);
    human.lock = seconds;
  }
  function special(a) {
    floatText(human, a.skill, false);
    const effect = {
      cookie: 'acid',
      greenskin: 'venom',
      gilnid: 'slag',
      smelter: 'slag',
      evoker: 'slag',
      wizard: 'chill',
      squall: 'chill',
      engineer: 'blast',
    }[a.kind];
    world.spell(effect ?? 'strike', human, effect ? 1 : 0.65, 1, !!effect);
    if (a.kind === 'shredder' || a.kind === 'johnson' || a.kind === 'ogre') stun(0.85);
    if (a.kind === 'sneed') human.disarmed = 2;
    if (['gilnid', 'smelter', 'cookie', 'greenskin'].includes(a.kind)) {
      human.affliction = { name: a.skill, timer: 1, ticks: 4, damage: a.boss ? 4 : 2 };
    }
    if (['gilnid', 'wizard', 'squall'].includes(a.kind)) human.slow = 3;
    if (a.kind === 'engineer') audio.play('cannonFire', 0.35);
  }
  function impact(a, b, skill = 'auto', secondary = false, scale = 1) {
    if (b.swap || (a === human && (a.stunned || (a.disarmed && skill === 'auto')))) return;
    const range = skill === 'thunder' ? 7 : skill === 'smash' && a.ranged ? 10 : a.reach + 0.65;
    if (!available(b) || b.returning || distance(a, b) > range || !lineClear(a, b)) return;
    peace = 0;
    if (skill === sunder.id) {
      const threat = sunderThreat(human.might);
      addThreat(b, threat);
      b.sunderStacks = Math.min(sunder.stacks, b.sunderStacks + 1);
      b.sunderTime = sunder.duration;
      b.armor = Math.max(0, b.baseArmor - sunder.armor * b.sunderStacks);
      world.spell(skill, b, 0.85, b.h * 0.55);
      audio.play('strike');
      floatText(b, '破甲 ×' + b.sunderStacks + '　威胁 +' + threat, false);
      human.wear('attack');
      return;
    }
    if (b === human) human.dismount();
    if (
      b === human &&
      !guard &&
      !human.stunned &&
      !human.disarmed &&
      human.stance[3] &&
      !human.lock &&
      !rangedCombat?.casting &&
      !human.swing &&
      !cast &&
      !charge &&
      distance(a, b) < 3.2 &&
      Math.cos(bearing(b, pos(a)) - b.mesh.rotation.z) > 0 &&
      Math.random() < 0.12
    ) {
      playOnce(human, human.stance[3]);
      audio.play(human.stance[3] === 21 ? 'parry1' : 'parry2');
      floatText(human, '招架', false);
      a.opening = 5;
      gain(5);
      return;
    }
    const defended = b === human && guard > 0 && Math.cos(bearing(human, pos(a)) - human.mesh.rotation.z) > 0;
    // A sustained duel gives a predictable opening even without a shield.
    if (a === human && !ranged && skill === 'auto') {
      b.swingsTaken = (b.swingsTaken ?? 0) + 1;
      if (!b.stunned && b.swingsTaken === 3) {
        addThreat(b, 0);
        b.opening = 5;
        gain(5);
        floatText(b, '闪躲', false);
        return;
      }
    }
    const crit = !defended && Math.random() < (a.crit ?? 0.13);
    const power =
      skill === 'smash'
        ? a.power * 2.1
        : skill === 'offhand'
          ? Math.max(1, (a.power - world.equipment.items[human.gear.main].attack) * 0.55 + human.offDamage)
          : skill === 'auto'
            ? a.power
            : (a.power * bar.known.get(skill).damage) / 17;
    if (a !== human)
      world.spatial?.cue(
        a,
        'attack',
        a.mineSite
          ? 'koboldSwing'
          : a.dungeon
            ? a.voice + 'Swing'
            : a.west
              ? (a.tunnel ? 'defias' : a.kind) + 'Swing'
              : a.boss
                ? 'gnollSwing'
                : null,
      );
    const armor = b === human ? 250 / (250 + b.armor) : (910 + b.baseArmor) / (910 + b.armor);
    const hit = Math.max(
      1,
      Math.round(
        power *
          scale *
          (a === human && rangedCombat ? rangedCombat.multiplier(b, skill) : 1) *
          armor *
          (0.9 + Math.random() * 0.2) *
          (crit ? 1.65 : 1) *
          (defended ? 0.2 : 1),
      ),
    );
    const dmg = defended ? Math.max(0, hit - human.might.blockValue) : hit;
    if (a === human) {
      addThreat(b, dmg);
      if (ranged) {
        const ability = bar.known.get(skill === 'auto' ? 'attack' : skill);
        rangedCombat.applyHit(ability, b);
      } else if (skill === 'auto' || skill === 'offhand') {
        gain(skill === 'auto' ? bar.known.get('attack').rage : 3);
        audio.play(
          skill === 'offhand' ? world.equipment.items[human.gear.off].weapon : (human.weapon ?? 'punch'),
          1,
          world.spatial?.reflectionSend,
        );
      }
      if (bar.known.get(skill)?.weapon || skill === 'shieldSlam') {
        world.spell(skill, b, skill === 'strike' ? 0.6 : 0.95, b.h * 0.58);
        audio.play(skill, 1, world.spatial?.reflectionSend);
        if (skill === 'rend')
          b.bleed = { timer: 2, ticks: 3, damage: Math.max(1, Math.round(power * armor)) };
      }
      if (skill === 'bloodthirst') {
        const healed = Math.min(Math.round(human.maxHp * 0.12), human.maxHp - human.hp);
        human.hp += healed;
        if (healed > 0) floatText(human, '+' + Math.round(healed), false, true);
      }
      if (skill === 'charge' || skill === 'shieldSlam') {
        b.stunned = skill === 'charge' ? 1 : 1.5;
        b.swing = null;
        if (skill === 'charge') gain(bar.known.get('charge').rage);
      }
      if (skill === 'thunder') b.slow = 4;
    } else if (defended) {
      a.opening = 5;
      gain(10);
      audio.play('block');
      world.spell('block', human, 0.85, 0, true);
      playOnce(human, 24);
    } else if (!ranged) gain(5);
    if (skill === 'smash' && (a.dungeon || a.mineSite) && !defended) special(a);
    const taken = hurt(b, dmg, skill === 'smash' && a.ranged);
    let label = defended ? (dmg ? '格挡 ' + dmg : '完全格挡') : skill === 'smash' ? '重击 ' + taken : taken;
    if (
      b === human &&
      !ranged &&
      dmg > 0 &&
      human.rage < 100 &&
      human.might.rageChance &&
      Math.random() < human.might.rageChance
    ) {
      gain(1);
      label = (typeof label === 'number' ? '−' : '') + label + '　怒气 +1';
    }
    if (taken || defended) floatText(b, label, crit);
    if (!b.hp) kill(b);
    else if (
      !defended &&
      !b.swing &&
      b.lock < 0.38 &&
      !(b === human && (cast || charge || guard || rangedCombat?.casting))
    ) {
      playOnce(b, 9);
      b.lock = 0.29;
    }
    if (a === human) {
      if (skill !== 'thunder' && !secondary && !bar.known.get(skill)?.area)
        human.wear(skill === 'offhand' ? 'offAttack' : skill === 'shieldSlam' ? 'block' : 'attack');
    } else if (b.hp) human.wear(defended ? 'block' : 'hit');
  }
  function swing(a, b) {
    if (a.swing || a.cooldown > 0 || a.lock > 0 || !lineClear(a, b)) return;
    if (a === human && (a.stunned || a.disarmed || b.swap)) return;
    if (a === human) {
      if (ranged) return rangedCombat.shoot(bar.known.get('attack'), b);
      const left = a.dual && a.nextOff;
      a.nextOff = a.dual && !left;
      playOnce(a, left ? 87 : a.stance[2]);
      a.cooldown = a.dual ? a.period * 0.62 : a.period;
      a.swing = { target: b, delay: a.lock * 0.43, skill: left ? 'offhand' : 'auto' };
      return;
    }
    const heavy =
      !!(a.kind === 'hogger' || a.skill) && ++a.strikes % (a.dungeon && a.kind !== 'edwin' ? 2 : 3) === 0;
    const thrash = heavy && a.kind === 'edwin';
    let animation = a.kind === 'hogger' || ((a.west || a.dungeon || a.forest) && a.duration(17)) ? 17 : 16;
    if (heavy && !thrash && a.duration(53)) animation = 53;
    if (a.changeWeapons) animation = a.phase === 2 ? 18 : a.phase === 1 && heavy ? 87 : 17;
    playOnce(a, animation);
    a.cooldown = a.period * (a.enraged ? 0.72 : 1) + (heavy ? 0.85 : 0);
    a.swing = { target: b, delay: heavy ? 1.6 : a.lock * 0.43, heavy, thrash };
    if (heavy) a.lock = 1.65;
  }
  function use(action, target, grounded, alternate = false) {
    const fail = (message) => {
      notice(message);
      return false;
    };
    action = bar.known.get(action.id);
    if (!action) return fail('请先向职业训练师学习该技能');
    const { id, cost, cd } = action;
    if (!available(human)) return false;
    if (human.stunned) return fail('昏迷中');
    if (human.disarmed && (action.weapon || action.role === 'archer')) return fail('被缴械');
    if (target?.swap && action.weapon) return fail('重拳先生正在换武器');
    const need = requirements(action, human, target);
    if (need) return fail(need);
    if (cooldowns[id] > 0) return fail('技能冷却中');
    if (charge || cast) return fail('正在施放技能');
    if (!grounded) return fail('需要站在地面上');
    if (human.rage < cost)
      return fail(classes[human.role].resource + '不足，还需 ' + Math.ceil(cost - human.rage) + ' 点');
    if (alternate && id === 'multiShot') action = { ...action, label: '乱射', volley: true, channel: 3 };
    if (action.role) return rangedCombat.use(action, target, fail);
    if (action.weapon || action.shield || id === 'charge') {
      if (!available(target) || target.returning) return fail('请先选中可攻击的目标');
      const dist = distance(human, target);
      if (id === 'charge' && (dist < 5 || dist > 30)) return fail('冲锋距离为 5–30 码');
      if ((action.weapon || action.shield) && dist > human.reach + 0.65) return fail('目标不在近战范围内');
      if (!lineClear(human, target)) return fail('视线受阻');
      if (id === 'charge') {
        // Sweep the complete route before spending the cooldown.
        const probe = pos(human).clone(),
          dir = pos(target).clone().sub(probe).setZ(0).normalize();
        for (let d = 0; d < dist - 1.7; d += 0.2) {
          if (!world.move(probe, dir.x * 0.2, dir.y * 0.2)) return fail('冲锋路径受阻');
          probe.z = world.floor(probe.x, probe.y, probe.z);
        }
      }
      attack(target);
      human.mesh.rotation.z = bearing(human, pos(target));
    }
    if (
      id === 'thunder' &&
      !animals.some((a) => available(a) && !a.returning && distance(human, a) <= 7 && lineClear(human, a))
    )
      return fail('7 码内没有可以攻击的目标');
    human.dismount();
    notice('');
    human.swing = null;
    human.lock = 0;
    human.meal = null;
    if (id === 'overpower') target.opening = 0;
    guard = 0;
    cooldowns[id] = cd;
    gain(-cost);
    peace = 0;
    if (id === 'charge') {
      charge = target;
      human.play(5);
      world.spell('charge', human, 1.5, 0.05, true);
      audio.play('charge');
    } else if (id === 'block') {
      guard = action.duration;
      playOnce(human, 24);
      world.spell('block', human, 0.85, 0, true);
      audio.play('block');
    } else {
      playOnce(
        human,
        action.weapon && human.stance[2] === 18
          ? 58
          : action.weapon && human.stance[2] === 19
            ? 19
            : action.animation,
      );
      if (id === sunder.id) impact(human, target, id);
      else if (id === 'shout') {
        human.lock = 1.25;
        shout(30, action.bonus);
        world.spell('shout', human, 1.45, 0, true);
        audio.play('shout');
        audio.play('roar');
      } else
        cast = {
          id,
          target,
          weapon: action.weapon,
          shield: action.shield,
          delay: human.lock * (id === 'thunder' ? 0.52 : 0.46),
        };
    }
    return true;
  }
  function dash(dt) {
    const target = charge,
      q = pos(target),
      p = pos(human);
    const yaw = bearing(human, q);
    let remaining = dt * 30;
    while (remaining > 0 && distance(human, target) > 1.85) {
      if (Math.hypot(p.x - q.x, p.y - q.y) < 0.35) {
        stop();
        notice('目标高度差过大');
        return null;
      }
      const step = Math.min(0.2, remaining);
      if (!world.move(p, Math.cos(yaw) * step, Math.sin(yaw) * step)) {
        stop();
        notice('冲锋中断');
        return null;
      }
      p.z = world.floor(p.x, p.y, p.z);
      remaining -= step;
    }
    if (distance(human, target) <= 1.85) {
      charge = null;
      world.endSpell('charge');
      playOnce(human, human.shield ? 59 : human.stance[2]);
      human.lock = 0.48;
      world.spell('impact', target, 0.7, target.h * 0.48);
      audio.play('impact');
      impact(human, target, 'charge');
    }
    return { yaw, running: !!charge };
  }
  function tick(dt) {
    for (const key in cooldowns) cooldowns[key] = Math.max(0, cooldowns[key] - dt);
    if (rangedCombat && available(human)) {
      gain(dt * human.regen);
      rangedCombat.tick(dt, enemy);
    }
    guard = Math.max(0, guard - dt);
    if (cast && (cast.delay -= dt) <= 0) {
      const event = cast;
      cast = null;
      if (event.weapon || event.shield) impact(human, event.target, event.id);
      else {
        audio.play('thunder');
        world.spell('thunder', human, 1.35, 0.14);
        for (const a of animals) impact(human, a, 'thunder');
      }
    }
    if (human.shout > 0 && (human.shout -= dt) <= 0) shout(0, 0);
    for (const a of [human, ...animals]) {
      if (a.opening > 0) a.opening = Math.max(0, a.opening - dt);
      if (a.sunderTime > 0 && (a.sunderTime -= dt) <= 0) removeSunder(a);
      a.disarmed = Math.max(0, a.disarmed - dt);
      if (rangedCombat && a !== human) rangedCombat.debuffs(a, dt);
      const dot = a.affliction;
      if (dot && (dot.timer -= dt) <= 0) {
        dot.timer += 1;
        if (!--dot.ticks) a.affliction = null;
        const taken = hurt(a, dot.damage, true);
        if (taken) floatText(a, dot.name + ' −' + taken, false);
        if (!a.hp) kill(a);
      }
      const bleed = a.bleed;
      if (bleed && !a.swap && (bleed.timer -= dt) <= 0) {
        bleed.timer += 2;
        if (--bleed.ticks === 0) a.bleed = null;
        damageOverTime(a, bleed.damage, '流血');
      }
      a.stunned = Math.max(0, a.stunned - dt);
      a.slow = Math.max(0, a.slow - dt);
      a.cooldown = Math.max(0, a.cooldown - dt);
      a.lock = Math.max(0, a.lock - dt);
      if (a.dead > 0) {
        a.dead = Math.max(0, a.dead - dt);
        if (!a.dead) {
          if (a.boss && !a.forest) {
            a.expired = true;
            continue;
          }
          if (a === human) {
            spawn();
            if (ranged) human.rage = 100;
          } else pos(a).copy(a.home);
          a.hp = a.maxHp;
          a.cooldown = 0;
          a.timer = 1;
          a.panic = 0;
          playOnce(a, 1, true);
          a.rising = a.lock;
        }
      } else if (a.rising > 0) {
        a.rising = Math.max(0, a.rising - dt);
        if (!a.rising && a === human) notice(world.stream.instance ? '已在副本检查点复活' : '已在闪金镇复活');
      } else if (a.swing && (a.swing.delay -= dt) <= 0) {
        const { target, heavy, thrash, skill, extra, scale } = a.swing;
        a.swing = null;
        if (thrash) a.burst = 2;
        impact(a, target, skill ?? (heavy && !thrash ? 'smash' : 'auto'), false, scale);
        if (extra)
          for (const other of extra) if (animals.includes(other)) impact(a, other, skill, true, scale);
        if (a.burst && a.hostile && available(target) && !a.stunned) {
          a.burst--;
          playOnce(a, 17);
          a.swing = { target, delay: 0.26 };
        }
      }
    }
    if (!enemy && !animals.some((a) => a.hostile) && available(human)) {
      peace += dt;
      if (peace > 4) {
        if (!human.meal) human.hp = Math.min(human.maxHp, human.hp + dt * 8);
        if (!ranged) gain(-dt * 4);
      }
    } else peace = 0;
  }
  function moveTowards(a, q, dt, speed) {
    const p = pos(a),
      angle = bearing(a, q),
      d = Math.min(speed * dt, Math.hypot(p.x - q.x, p.y - q.y), a.mineSite ? 0.4 : Infinity);
    a.mesh.rotation.z = angle;
    for (const offset of [0, 0.55, -0.55, 1.05, -1.05]) {
      if (a.mineSite) {
        if (mineStep(a, world, angle + offset, d)) return true;
        continue;
      }
      if (world.move(p, Math.cos(angle + offset) * d, Math.sin(angle + offset) * d)) {
        p.z = world.floor(p.x, p.y, p.z);
        return true;
      }
    }
    return false;
  }
  function steer(dt, manual, grounded) {
    if (rangedCombat?.casting)
      return !manual && rangedCombat.focus
        ? { yaw: bearing(human, pos(rangedCombat.focus)), running: false }
        : null;
    if (human.stunned || enemy?.swap) return null;
    if (charge) return dash(dt);
    if (manual) approach = false;
    if (!enemy || !available(human) || !grounded) return null;
    if (distance(human, enemy) > 48) {
      stop();
      notice('目标太远');
      return null;
    }
    if (manual) return null;
    const yaw = bearing(human, pos(enemy));
    if (approach && distance(human, enemy) > human.reach - 0.15) {
      const before = distance(human, enemy);
      moveTowards(human, pos(enemy), dt, human.speed * (human.slow ? 0.55 : 1));
      blocked = distance(human, enemy) > before - dt ? blocked + dt : 0;
      if (blocked > 1.6) {
        stop();
        notice('路径受阻，请调整位置');
        return null;
      }
      return { yaw, running: true };
    }
    if (distance(human, enemy) <= human.reach) return { yaw, running: false };
    return null;
  }
  function player(dt, base, grounded) {
    if (rangedCombat?.casting && (base !== 0 || !grounded || human.mount))
      rangedCombat.cancel('移动中断施法');
    if (human.meal) {
      if (
        human.mount ||
        base !== 0 ||
        enemy ||
        animals.some((a) => a.hostile) ||
        guard ||
        cast ||
        !available(human)
      ) {
        human.meal = null;
      } else {
        const seconds = Math.min(dt, human.meal.left);
        human.hp = Math.min(human.maxHp, human.hp + (seconds * human.meal.amount) / 5);
        human.meal.left -= seconds;
        if (human.meal.left <= 0 || human.hp >= human.maxHp) human.meal = null;
        else base = 61;
      }
    }
    if (
      !charge &&
      !guard &&
      (!ranged || base === 0) &&
      !rangedCombat?.casting &&
      !cast &&
      enemy &&
      available(human) &&
      grounded &&
      distance(human, enemy) <= human.reach
    ) {
      const delta = bearing(human, pos(enemy)) - human.mesh.rotation.z;
      if (Math.cos(delta) > 0.1) swing(human, enemy);
    }
    if (guard && !human.lock) playOnce(human, 24);
    animate(
      human,
      dt,
      human.mount
        ? (human.mount.posture ?? 91)
        : base === 0 && (enemy || animals.some((a) => a.hostile))
          ? human.stance[1]
          : base,
    );
    if (human.mount || human.animation === 61 || human.handsHidden) {
      human.handsHidden = !!human.mount || human.animation === 61;
      for (const slot of ['slot0', 'slot1', 'slot2']) {
        const piece = human.mesh.getObjectByName(slot);
        if (piece) piece.visible = !human.handsHidden;
      }
    }
  }
  function animate(a, dt, id) {
    if (!a.lock && available(a)) a.play(id);
    a.mixer.update(a.swing?.heavy ? dt * 0.43 : dt);
  }
  function changeWeapons(a, dt) {
    if (a.phase >= 2 || a.hp > Math.ceil(a.maxHp * [0.66, 0.33][a.phase])) return false;
    if (!a.swap) {
      a.swing = null;
      a.lock = a.stuck = 0;
      a.swap = { run: 0, wait: 0, stomp: 0.55 };
      audio.play(a.phase ? 'hammer' : 'axes');
      audio.play('thunder');
      world.spell('thunder', a, 1.3, 0.15);
      floatText(a, '重拳践踏', false);
      stun(2.35);
      playOnce(a, 53);
    }
    const swap = a.swap,
      chest = a.chest;
    if ((swap.stomp -= dt) > 0) {
      animate(a, dt, 0);
      return true;
    }
    a.lock = 0;
    if (!swap.wait) {
      if (pos(a).distanceTo(pos(chest)) > 1.55 && (swap.run += dt) < 4 && moveTowards(a, pos(chest), dt, 8)) {
        animate(a, dt, 5);
        return true;
      }
      chest.trigger(148);
      swap.wait = 0.95;
    }
    animate(a, dt, 25);
    if ((swap.wait -= dt) <= 0) {
      a.changeWeapons(a.phase + 1);
      a.swap = null;
      a.cooldown = 0.3;
      a.strikes = 0;
      chest.trigger(146);
      audio.play('equip');
      floatText(a, '换上' + a.weapon, false);
    }
    return true;
  }
  function mob(a, dt) {
    if (!available(a)) {
      animate(a, dt, 0);
      return true;
    }
    if (a.stunned) {
      animate(a, dt, 0);
      return true;
    }
    const p = pos(a);
    if (
      a.hostile &&
      (p.distanceTo(a.home) > 32 ||
        distance(a, human) > Math.max(35, human.reach + 3) ||
        a.stuck > 3.5 ||
        (a.forest && !!a.mineSite !== !!world.inCave))
    )
      resetMob(a);
    if (a.returning) {
      while (a.trail?.length && p.distanceTo(a.trail.at(-1)) < 0.45) a.trail.pop();
      const moved = moveTowards(a, a.trail?.at(-1) ?? a.home, dt, 6);
      if (!moved || p.distanceTo(a.home) < 0.24 || (a.stuck += dt) > 8) {
        p.copy(a.home);
        a.returning = false;
        a.timer = 1;
        a.stuck = 0;
      }
      animate(a, dt, 5);
      return true;
    }
    if (
      (a.boss || a.west || a.dungeon || a.aggressive) &&
      !a.hostile &&
      available(human) &&
      !human.airborne &&
      !human.flying &&
      distance(a, human) < (a.dungeon ? 10 : a.boss ? 6 : a.mineSite ? 5 : 8) &&
      lineClear(a, human)
    ) {
      addThreat(a, 0);
      a.cooldown = 0.75;
    }
    if ((a.boss || a.dungeon) && !a.hostile) {
      animate(a, dt, 0);
      return true;
    }
    if (a.hostile) {
      if (a.changeWeapons && changeWeapons(a, dt)) return true;
      if (a.kind === 'cookie' && !a.cooked && a.hp < a.maxHp * 0.5) {
        a.cooked = true;
        a.hp += 45;
        floatText(a, '曲奇的烹饪 +45', false, true);
        world.spell('block', a, 1, 0.6);
      }
      if (a.kind === 'edwin') {
        const threshold = [75, 50, 25][a.phase];
        if (a.hp * 100 <= threshold * a.maxHp) {
          a.phase++;
          audio.play('edwin' + threshold);
          if (threshold === 50) {
            floatText(a, '黑衣卫兵！', false);
            a.summon();
          }
        }
      } else if (a.kind === 'hogger' && !a.enraged && a.hp <= a.maxHp * 0.35) {
        a.enraged = true;
        audio.play('gnollAggro');
        floatText(a, '狂暴', false);
      }
      a.mesh.rotation.z = bearing(a, pos(human));
      const before = distance(a, human);
      let id = a.changeWeapons ? (a.phase === 2 ? 27 : 26) : 25;
      const reach = a.ranged && a.strikes % 2 === 1 ? 9 : a.reach;
      // When the player rounds a bend, follow the last reachable points.
      // Retain the outbound route separately for the walk back to the vein.
      const clear = a.mineSite || before <= reach ? lineClear(a, human) : false;
      if (a.mineSite) {
        if (clear && a.pursuit.length) {
          a.pursuit.length = 1;
          a.pursuit[0].copy(pos(human));
        }
        if (!a.pursuit.length || a.pursuit.at(-1).distanceTo(pos(human)) > 1) {
          if (a.pursuit.length < 36) a.pursuit.push(pos(human).clone());
        }
        while (a.pursuit.length > 1 && p.distanceTo(a.pursuit[0]) < 0.55) a.pursuit.shift();
      }
      if (a.root && before > reach) {
        a.stuck = 0;
      } else if (before > reach || !clear) {
        const next = a.mineSite ? a.pursuit[0] : pos(human),
          remaining = p.distanceTo(next);
        if (a.mineSite && a.trail.length < 55 && (!a.trail.length || p.distanceTo(a.trail.at(-1)) > 0.8))
          a.trail.push(p.clone());
        if (moveTowards(a, next, dt, a.speed * (a.slow ? 0.6 : 1))) id = 5;
        a.stuck = p.distanceTo(next) > remaining - dt * 0.5 ? a.stuck + dt : 0;
      } else {
        a.stuck = 0;
        swing(a, human);
      }
      animate(a, dt, id);
      return true;
    }
    if (a === enemy) {
      animate(a, dt, 0);
      return true;
    }
    return false;
  }
  function display(dt, selected) {
    setBar($('health'), human);
    let boss,
      score = Infinity;
    for (const a of animals) {
      if (!a.boss || !a.hp || !!a.dungeon !== !!world.stream.instance) continue;
      if (a.mineSite && (!world.inCave || (!a.hostile && (distance(human, a) > 14 || !lineClear(a, human)))))
        continue;
      const rank = distance(human, a) - (a.hostile ? 100 : 0) - (a === selected ? 50 : 0);
      if (rank < score) {
        boss = a;
        score = rank;
      }
    }
    const hud = $('bossHud');
    hud.hidden = !boss || !boss.hp || !(boss.hostile || boss === selected || distance(human, boss) < 14);
    if (!hud.hidden) {
      const final = boss.kind === 'edwin';
      const key = boss.mineSite?.elite ?? boss.kind;
      if (hud.dataset.boss !== key) {
        hud.dataset.boss = key;
        hud.querySelector('strong').textContent = final ? '范克里夫' : boss.name;
        hud.querySelector('img').src = boss.mineSite
          ? '/data/ui133750.webp'
          : boss.dungeon
            ? '/data/ui236409.webp'
            : '/data/ui134163.webp';
        hud.setAttribute('aria-label', boss.name);
      }
      setBar($('bossHealth'), boss);
      hud.classList.toggle('ragePhase', !!boss.enraged);
      $('bossPhase').textContent = final
        ? boss.phase >= 2
          ? '黑衣卫兵'
          : '迪菲亚兄弟会'
        : boss.dungeon || boss.mineSite
          ? (boss.weapon ?? boss.skill)
          : boss.enraged
            ? '狂暴'
            : '河爪首领';
      const warn = $('bossWarning');
      warn.hidden = !boss.swing?.heavy && !boss.swap;
      if (boss.swap) warn.textContent = '重拳践踏 · 正在换武器';
      else if (!warn.hidden)
        warn.textContent = (boss.skill ?? '重击') + '  ' + boss.swing.delay.toFixed(1) + ' 秒　·　举盾或后退';
    }
    $('down').hidden = available(human);
    $('respawn').textContent = human.dead
      ? '将在 ' + Math.ceil(human.dead) + (world.stream.instance ? ' 秒后回到副本检查点' : ' 秒后回到闪金镇')
      : '正在复活';
    $('deathTitle').textContent = human.dead ? '你已阵亡' : '重返战场';
    $('unit').classList.toggle('danger', human.hp < 30);
    bar.refresh(human, cooldowns, !!enemy, guard, selected);
    rangedCombat?.display();
    $('battleCry').hidden = !human.shout;
    if (human.shout)
      $('battleCry').textContent = '战斗怒吼　攻击 +' + human.bonus + '　' + Math.ceil(human.shout) + 's';
    if (selected) {
      const a = selected;
      $('targetName').textContent = (a.level ? a.level + '级 ' : '') + a.name;
      $('distance').textContent = Math.round(distance(human, a)) + ' 码';
      $('status').textContent = a.dead
        ? a.boss || a.dungeon
          ? '已击败'
          : '复活 ' + Math.ceil(a.dead) + 's'
        : a.rising
          ? '复活中'
          : a.returning
            ? '脱战'
            : a.stunned
              ? '昏迷'
              : a.slow
                ? '减速'
                : a.hostile
                  ? '战斗中'
                  : enemy === a
                    ? '接近中'
                    : a.west || a.dungeon
                      ? '敌对'
                      : '中立';
      $('targetEffects').textContent = [
        a.sunderStacks ? '破甲 ×' + a.sunderStacks + ' ' + Math.ceil(a.sunderTime) + 's' : '',
        a.threat && (bar.known.has(sunder.id) || human.role === 'mage') ? '威胁 ' + +a.threat.toFixed(2) : '',
        a.root ? '定身 ' + Math.ceil(a.root) + 's' : '',
        ...(a.dots
          ? [...a.dots.values()].map((d) => d.name + ' ' + Math.ceil((d.ticks - 1) * 2 + d.timer) + 's')
          : []),
        a.bleed ? '撕裂 ' + Math.ceil((a.bleed.ticks - 1) * 2 + a.bleed.timer) + 's' : '',
        a.opening && bar.known.has('overpower') ? '压制 ' + Math.ceil(a.opening) + 's' : '',
        a.hp > 0 && a.hp <= a.maxHp * 0.2 && bar.known.has('execute') ? '可斩杀' : '',
      ]
        .filter(Boolean)
        .join('　');
      setBar($('targetHealth'), a);
    }
    for (let i = numbers.length - 1; i >= 0; i--) {
      const f = numbers[i],
        t = (f.age += dt);
      if (t > 1.2) {
        f.node.remove();
        numbers.splice(i, 1);
        continue;
      }
      const v = f.point.clone().project(cam);
      f.node.hidden = v.z > 1 || v.z < 0;
      f.node.style.left = (v.x + 1) * 50 + '%';
      f.node.style.top = (1 - v.y) * 50 + '%';
      f.node.style.transform =
        'translate(-50%,-50%) translate(' +
        f.side * (58 + 28 * t) +
        'px,' +
        (-54 * t - 12) +
        'px) scale(' +
        (1 + 0.35 * Math.exp(-9 * t)) +
        ')';
      f.node.style.opacity = String(Math.min(1, (1.2 - t) * 3));
    }
  }
  return {
    lineClear,
    get inCombat() {
      return !!(enemy || cast || charge || rangedCombat?.casting) || animals.some((a) => a.hostile);
    },
    equip,
    tabTarget,
    initialize,
    provoke: (a) => addThreat(a, 0),
    bar,
    use,
    audio,
    cooldowns,
    get casting() {
      return !!rangedCombat?.casting;
    },
    resetTalentEffects() {
      rangedCombat?.reset();
    },
    get charging() {
      return !!charge;
    },
    get guarding() {
      return guard > 0;
    },
    attack,
    stop,
    tick,
    steer,
    player,
    mob,
    display,
    get enemy() {
      return enemy;
    },
    get alive() {
      return available(human);
    },
  };
}
