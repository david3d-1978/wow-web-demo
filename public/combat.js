import { soundBank, actionBar, requirements } from './warrior.js';
import { sunder, mightEffects, sunderThreat } from './might.js';

// Demo armor values. Unmodified creatures still take the original tuned damage.
const mobArmor = {
  miner: 150,
  pirate: 240,
  blackguard: 200,
  ogre: 300,
  shredder: 500,
  edwin: 360,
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
  miner: [115, 11, 2.1, 2, 5],
  pirate: [155, 13, 1.85, 2.1, 5.6],
  blackguard: [55, 4, 2.2, 2.2, 6],
  ogre: [295, 17, 2.45, 2.5, 5.1],
  shredder: [350, 17, 2.2, 2.6, 4.8],
  edwin: [555, 13, 2.15, 2.3, 6],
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
  human.h = 2.1;
  human.rage = 0;
  human.might = mightEffects(0);
  const audio = soundBank(world.audio),
    bar = actionBar(activate, audio),
    cooldowns = {};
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
    [a.maxHp, a.power, a.period, a.reach, a.speed] = stats[a.kind];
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
    if (a !== human) a.baseArmor = mobArmor[a.kind];
    clearEffects(a);
  }
  function stop() {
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
    human.period = stats.human[2] * attributes.swing;
    human.power = attributes.attack + human.bonus;
    human.gear = { ...gear };
    if (!gear.off && guard) {
      guard = 0;
      human.lock = 0;
      world.endSpell('block');
    }
    if ((!gear.main && cast?.weapon) || (!gear.off && cast?.shield)) {
      cast = null;
      human.lock = 0;
    }
    human.dress(appearance);
  }
  function attack(a) {
    if (!available(human)) return;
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
    a.dead = a === human ? 6 : a.dungeon ? Infinity : 9;
    a.hostile = false;
    a.returning = false;
    a.swing = null;
    a.dest = null;
    playOnce(a, 1);
    if (a === human) {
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
      if (a.west) audio.play((a.tunnel ? 'defias' : a.kind) + 'Death');
      if (a.dungeon) audio.play(a.voice + 'Death');
      drop(a);
      if (a.kind === 'edwin') notice('范克里夫已倒下！右键拾取战利品');
      else if (a.boss) {
        audio.play('gnollDeath');
        notice('霍格已被击败，返回巡查官莱娜处领取力量套装');
      } else notice(a.name + ' 已被击败，右键拾取战利品');
    }
  }
  function lineClear(a, b) {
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
    mob.threat += amount;
    if (mob.hostile) return;
    if (mob.west) audio.play((mob.tunnel ? 'defias' : mob.kind) + 'Aggro');
    if (mob.dungeon) audio.play(mob.kind === 'edwin' ? 'edwinAggro' : mob.voice + 'Aggro');
    else if (mob.boss) audio.play('gnollAggro');
    mob.hostile = true;
    mob.dest = null;
    mob.cooldown = 0.2;
    mob.stuck = 0;
  }
  function impact(a, b, skill = 'auto') {
    const range = skill === 'thunder' ? 7 : a.reach + 0.65;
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
    const defended =
      b === human && guard > 0 && Math.cos(bearing(human, pos(a)) - human.mesh.rotation.z) > 0;
    // A sustained duel gives a predictable opening even without a shield.
    if (a === human && skill === 'auto') {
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
        : skill === 'auto'
          ? a.power
          : (a.power * bar.known.get(skill).damage) / 17;
    if (a.west) audio.play((a.tunnel ? 'defias' : a.kind) + 'Swing', 0.65);
    if (a.dungeon) audio.play(a.voice + 'Swing', 0.72);
    else if (a.boss) audio.play('gnollSwing');
    const armor = b === human ? 250 / (250 + b.armor) : (910 + b.baseArmor) / (910 + b.armor);
    const hit = Math.max(
      1,
      Math.round(power * armor * (0.9 + Math.random() * 0.2) * (crit ? 1.65 : 1) * (defended ? 0.2 : 1)),
    );
    const dmg = defended ? Math.max(0, hit - human.might.blockValue) : hit;
    if (a === human) {
      addThreat(b, dmg);
      if (skill === 'auto') {
        gain(bar.known.get('attack').rage);
        audio.play(human.gear.main ? 'sword' : 'punch');
      }
      if (bar.known.get(skill)?.weapon || skill === 'shieldSlam') {
        world.spell(skill, b, skill === 'strike' ? 0.6 : 0.95, b.h * 0.58);
        audio.play(skill);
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
    } else gain(5);
    b.hp = Math.max(0, b.hp - dmg);
    let label = defended ? (dmg ? '格挡 ' + dmg : '完全格挡') : skill === 'smash' ? '重击 ' + dmg : dmg;
    if (
      b === human &&
      dmg > 0 &&
      human.rage < 100 &&
      human.might.rageChance &&
      Math.random() < human.might.rageChance
    ) {
      gain(1);
      label = (typeof label === 'number' ? '−' : '') + label + '　怒气 +1';
    }
    floatText(b, label, crit);
    if (!b.hp) kill(b);
    else if (!defended && !b.swing && b.lock < 0.38 && !(b === human && (cast || charge || guard))) {
      playOnce(b, 9);
      b.lock = 0.29;
    }
    if (a === human) {
      if (skill !== 'thunder') human.wear(skill === 'shieldSlam' ? 'block' : 'attack');
    } else if (b.hp) human.wear(defended ? 'block' : 'hit');
  }
  function swing(a, b) {
    if (a.cooldown > 0 || a.lock > 0 || !lineClear(a, b)) return;
    const heavy = (a.boss || a.kind === 'ogre') && ++a.strikes % 3 === 0;
    const thrash = heavy && a.kind === 'edwin';
    playOnce(
      a,
      heavy && !thrash
        ? 53
        : (a === human && human.gear.main) || a.boss || ((a.west || a.dungeon) && a.duration(17))
          ? 17
          : 16,
    );
    a.cooldown = a.period * (a.enraged ? 0.72 : 1) + (heavy ? 0.85 : 0);
    a.swing = { target: b, delay: heavy ? 1.6 : a.lock * 0.43, heavy, thrash };
    if (heavy) a.lock = 1.65;
  }
  function use(action, target, grounded) {
    const fail = (message) => {
      notice(message);
      return false;
    };
    action = bar.known.get(action.id);
    if (!action) return fail('请先向战士训练师学习该技能');
    const { id, cost, cd } = action;
    if (!available(human)) return false;
    const need = requirements(action, human, target);
    if (need) return fail(need);
    if (cooldowns[id] > 0) return fail('技能冷却中');
    if (charge || cast) return fail('正在施放技能');
    if (!grounded) return fail('需要站在地面上');
    if (human.rage < cost) return fail('怒气不足，还需 ' + Math.ceil(cost - human.rage) + ' 点');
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
      playOnce(human, action.animation);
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
      playOnce(human, human.gear.off ? 59 : human.gear.main ? 17 : 16);
      human.lock = 0.48;
      world.spell('impact', target, 0.7, target.h * 0.48);
      audio.play('impact');
      impact(human, target, 'charge');
    }
    return { yaw, running: !!charge };
  }
  function tick(dt) {
    for (const key in cooldowns) cooldowns[key] = Math.max(0, cooldowns[key] - dt);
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
      const bleed = a.bleed;
      if (bleed && (bleed.timer -= dt) <= 0) {
        bleed.timer += 2;
        if (--bleed.ticks === 0) a.bleed = null;
        a.hp = Math.max(0, a.hp - bleed.damage);
        addThreat(a, bleed.damage);
        floatText(a, '流血 ' + bleed.damage, false);
        if (!a.hp) kill(a);
      }
      a.stunned = Math.max(0, a.stunned - dt);
      a.slow = Math.max(0, a.slow - dt);
      a.cooldown = Math.max(0, a.cooldown - dt);
      a.lock = Math.max(0, a.lock - dt);
      if (a.dead > 0) {
        a.dead = Math.max(0, a.dead - dt);
        if (!a.dead) {
          if (a.boss) {
            a.expired = true;
            continue;
          }
          if (a === human) spawn();
          else pos(a).copy(a.home);
          a.hp = a.maxHp;
          a.cooldown = 0;
          a.timer = 1;
          a.panic = 0;
          playOnce(a, 1, true);
          a.rising = a.lock;
        }
      } else if (a.rising > 0) {
        a.rising = Math.max(0, a.rising - dt);
        if (!a.rising && a === human)
          notice(world.stream.instance ? '已在副本检查点复活' : '已在闪金镇复活');
      } else if (a.swing && (a.swing.delay -= dt) <= 0) {
        const { target, heavy, thrash } = a.swing;
        a.swing = null;
        if (thrash) a.burst = 2;
        impact(a, target, heavy && !thrash ? 'smash' : 'auto');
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
        gain(-dt * 4);
      }
    } else peace = 0;
  }
  function moveTowards(a, q, dt, speed) {
    const p = pos(a),
      angle = bearing(a, q),
      d = Math.min(speed * dt, Math.hypot(p.x - q.x, p.y - q.y));
    a.mesh.rotation.z = angle;
    for (const offset of [0, 0.55, -0.55, 1.05, -1.05]) {
      if (world.move(p, Math.cos(angle + offset) * d, Math.sin(angle + offset) * d)) {
        p.z = world.floor(p.x, p.y, p.z);
        return true;
      }
    }
    return false;
  }
  function steer(dt, manual, grounded) {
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
      moveTowards(human, pos(enemy), dt, human.speed);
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
        ? 91
        : base === 0 && (enemy || animals.some((a) => a.hostile))
          ? human.gear.main
            ? 26
            : 25
          : base,
    );
    if (human.mount || human.animation === 61 || human.handsHidden) {
      human.handsHidden = !!human.mount || human.animation === 61;
      for (const slot of ['slot0', 'slot1']) {
        const piece = human.mesh.getObjectByName(slot);
        if (piece) piece.visible = !human.handsHidden;
      }
    }
  }
  function animate(a, dt, id) {
    if (!a.lock && available(a)) a.play(id);
    a.mixer.update(a.swing?.heavy ? dt * 0.43 : dt);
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
    if (a.hostile && (p.distanceTo(a.home) > 32 || distance(a, human) > 35 || a.stuck > 3.5)) resetMob(a);
    if (a.returning) {
      const moved = moveTowards(a, a.home, dt, 6);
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
      (a.boss || a.west || a.dungeon) &&
      !a.hostile &&
      available(human) &&
      !human.airborne &&
      !human.flying &&
      distance(a, human) < (a.dungeon ? 10 : a.boss ? 6 : 8) &&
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
      } else if (a.boss && !a.enraged && a.hp <= a.maxHp * 0.35) {
        a.enraged = true;
        audio.play('gnollAggro');
        floatText(a, '狂暴', false);
      }
      a.mesh.rotation.z = bearing(a, pos(human));
      const before = distance(a, human);
      let id = 25;
      if (before > a.reach || !lineClear(a, human)) {
        if (moveTowards(a, pos(human), dt, a.speed * (a.slow ? 0.6 : 1))) id = 5;
        a.stuck = distance(a, human) > before - dt * 0.5 ? a.stuck + dt : 0;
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
    const boss = animals.find((a) => a.boss && !!a.dungeon === !!world.stream.instance);
    const hud = $('bossHud');
    hud.hidden = !boss || !boss.hp || !(boss.hostile || boss === selected || distance(human, boss) < 14);
    if (!hud.hidden) {
      const final = boss.kind === 'edwin';
      if (hud.dataset.boss !== boss.kind) {
        hud.dataset.boss = boss.kind;
        hud.querySelector('strong').textContent = final ? '范克里夫' : '霍格';
        hud.querySelector('img').src = final ? '/data/ui236409.webp' : '/data/ui134163.webp';
        hud.setAttribute('aria-label', boss.name);
      }
      setBar($('bossHealth'), boss);
      hud.classList.toggle('ragePhase', !!boss.enraged);
      $('bossPhase').textContent = final
        ? boss.phase >= 2
          ? '黑衣卫兵'
          : '迪菲亚兄弟会'
        : boss.enraged
          ? '狂暴'
          : '河爪首领';
      const warn = $('bossWarning');
      warn.hidden = !boss.swing?.heavy;
      if (!warn.hidden)
        warn.textContent =
          (final ? '痛击 · 三连斩  ' : '重击  ') + boss.swing.delay.toFixed(1) + ' 秒　·　举盾或后退';
    }
    $('down').hidden = available(human);
    $('respawn').textContent = human.dead
      ? '将在 ' +
        Math.ceil(human.dead) +
        (world.stream.instance ? ' 秒后回到副本检查点' : ' 秒后回到闪金镇')
      : '正在复活';
    $('deathTitle').textContent = human.dead ? '你已阵亡' : '重返战场';
    $('unit').classList.toggle('danger', human.hp < 30);
    bar.refresh(human, cooldowns, !!enemy, guard, selected);
    $('battleCry').hidden = !human.shout;
    if (human.shout)
      $('battleCry').textContent = '战斗怒吼　攻击 +' + human.bonus + '　' + Math.ceil(human.shout) + 's';
    if (selected) {
      const a = selected;
      $('targetName').textContent = a.name;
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
        a.threat && bar.known.has(sunder.id) ? '威胁 ' + a.threat : '',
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
    get inCombat() {
      return !!(enemy || cast || charge) || animals.some((a) => a.hostile);
    },
    equip,
    tabTarget,
    initialize,
    provoke: (a) => addThreat(a, 0),
    bar,
    use,
    audio,
    cooldowns,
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
