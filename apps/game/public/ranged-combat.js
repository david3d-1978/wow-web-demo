// Transient casts, companion and buffs live only for this combat session.
export function createRangedCombat({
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
}) {
  const $ = (id) => document.getElementById(id);
  const meter = $('castBar'),
    buffs = $('classBuffs');
  const mend = $('mendPet');
  let cast = null,
    wolf = null,
    pet = null,
    barrier = null,
    power = null;
  const valid = (a) => available(a) && !a.returning && !a.swap && animals.includes(a);
  function targetError(a, target) {
    if (!valid(target)) return '请先选中可攻击的目标';
    if (distance(human, target) > a.range) return '目标超出 ' + a.range + ' 码射程';
    if (!lineClear(human, target)) return '视线受阻';
    return '';
  }
  function cancel(message) {
    if (!cast) return;
    if (cast.effect) world.endSpell(cast.effect);
    cast = null;
    human.drawDuration = 0;
    meter.hidden = true;
    human.lock = 0;
    if (message) notice(message);
  }
  function summon(a) {
    wolf ??= world.actor('wolf');
    wolf.mesh.visible = true;
    wolf.mesh.position.copy(human.mesh.position);
    wolf.mesh.rotation.z = human.mesh.rotation.z;
    wolf.play(5);
    pet = { a, left: a.pet, cooldown: 0, hp: 60, max: 60 };
    gearChanged();
    world.spell('callWolf', human, 1, 1.7);
  }
  function dismiss() {
    pet = null;
    mend.hidden = true;
    if (wolf) wolf.mesh.visible = false;
  }
  function gearChanged() {
    if (!pet) return;
    const max = human.hunterPieces >= 5 ? 90 : 60;
    pet.hp = Math.ceil((pet.hp * max) / pet.max);
    pet.max = max;
    pet.resistance = human.hunterPieces >= 5 ? 40 : 0;
    const enhanced = human.hunterPieces >= 3;
    pet.heal = enhanced ? 33 : 30;
    pet.cost = enhanced ? 14 : 20;
    pet.range = enhanced ? 45 : 30;
    mend.title =
      '治疗宠物　恢复 ' + pet.heal + ' 点生命　' + pet.cost + ' 集中值　' + pet.range + ' 码　冷却 5 秒';
  }
  function shareDamage(damage, magic) {
    if (!pet || !damage) return 0;
    const shared = Math.min(pet.hp, Math.round(damage * 0.3));
    pet.hp -= Math.round((shared * 100) / (100 + (magic ? pet.resistance : 0)));
    if (pet.hp <= 0) {
      dismiss();
      notice('战狼已倒下');
    }
    return shared;
  }
  mend.onclick = () => {
    if (!pet || human.stunned || cooldowns.mendPet > 0 || pet.hp >= pet.max) return;
    if (human.rage < pet.cost) return notice('集中值不足');
    if (distance(human, wolf) > pet.range || !lineClear(human, { mesh: wolf.mesh, h: 1.6 }))
      return notice('战狼不在治疗范围内');
    gain(-pet.cost);
    cooldowns.mendPet = 5;
    pet.hp = Math.min(pet.max, pet.hp + pet.heal);
    world.spell('learn', wolf, 1, 0, true);
    audio.play('learn');
  };
  function companion(dt, enemy) {
    if (!pet) return;
    if ((pet.left -= dt) <= 0 || !valid(enemy) || human.mount || human.flying) return dismiss();
    const q = enemy.mesh.position;
    pet.cooldown -= dt;
    if (distance(wolf, enemy) > 1.65 || !lineClear(wolf, enemy)) {
      moveTowards(wolf, q, dt, 10);
      wolf.play(5);
    } else if (pet.cooldown <= 0) {
      wolf.mesh.rotation.z = Math.atan2(q.y - wolf.mesh.position.y, q.x - wolf.mesh.position.x);
      wolf.play(16, true);
      pet.cooldown = pet.a.period;
      damageOverTime(enemy, Math.max(1, Math.round((human.power * pet.a.bite) / 17)), '撕咬');
    } else if (pet.cooldown < pet.a.period - 0.65) wolf.play(25);
    wolf.mixer.update(dt);
  }
  function shoot(a, target) {
    const travel = Math.max(0.16, distance(human, target) / (a.volley ? 44 : 32));
    const wand = human.weapon === 'wand' && a.id === 'attack',
      crossbow = human.weapon === 'crossbow';
    playOnce(human, crossbow ? human.stance[2] : a.animation);
    human.lock = Math.max(human.lock, 0.35);
    if (a.effect) world.projectile(wand ? 'arcaneShot' : a.effect, human, target, travel);
    audio.play(wand ? 'wand' : crossbow && a.sound === 'bow' ? 'crossbow' : (a.sound ?? a.id));
    const extra = [];
    if (a.targets) {
      const others = animals
        .filter((b) => b !== target && available(b) && distance(b, target) <= 8 && !targetError(a, b))
        .sort((b, c) => distance(b, target) - distance(c, target))
        .slice(0, a.targets - 1);
      for (const b of others) {
        world.projectile(extra.length ? 'arrowRight' : 'arrowLeft', human, b, travel);
        extra.push(b);
      }
    }
    human.swing = {
      target,
      delay: travel,
      skill: a.id === 'attack' ? 'auto' : a.id,
      extra,
      scale: a.volley ? 0.5 : 1,
    };
    human.cooldown = human.period;
  }
  function spend(a) {
    gain(-a.cost);
    cooldowns[a.id] = a.cd;
  }
  function release(a, target) {
    spend(a);
    if (!a.self && !a.area && !a.pet) return shoot(a, target);
    playOnce(human, a.animation);
    audio.play(a.sound ?? a.id);
    if (a.pet) return summon(a);
    if (a.absorb) barrier = { left: a.duration, points: Math.round((human.maxHp * a.absorb) / 100) };
    if (a.boost) power = { left: a.duration, bonus: a.boost / 100 };
    world.spell(a.id, human, a.duration ?? 1.15, a.boost ? 1.1 : 0, !!a.self);
    if (a.area) {
      let hit = false;
      for (const b of animals)
        if (
          available(b) &&
          !b.returning &&
          !b.swap &&
          distance(human, b) <= a.area &&
          lineClear(human, b)
        ) {
          impact(human, b, a.id);
          hit = true;
        }
      if (hit) human.wear('attack');
    }
  }
  function use(a, target, fail) {
    if (cast) return fail('正在施法');
    const directed = !a.area && !a.self;
    if (directed) {
      const error = targetError(a, target);
      if (error) return fail(error);
    }
    if (human.swing || human.lock) return fail('正在攻击');
    notice('');
    if (directed) {
      attack(target);
      human.mesh.rotation.z = Math.atan2(
        target.mesh.position.y - human.mesh.position.y,
        target.mesh.position.x - human.mesh.position.x,
      );
    } else human.dismount();
    human.meal = null;
    const duration = a.cast ?? a.channel;
    if (!duration) {
      release(a, target);
      return true;
    }
    const effect = a.restore ? a.id : a.pre;
    cast = { a, target: directed ? target : null, left: duration, duration, effect };
    if (a.channel) spend(a);
    // ReadyBow holds the weapon at the hip. The opening of AttackBow is at full draw.
    if (a.volley) {
      cast.next = 2;
      shoot(a, target);
    } else if (a.role === 'archer') {
      human.drawDuration = duration;
      human.play(human.stance[2], true, false, 0.08 / duration);
    } else human.play(a.channel ? a.animation : 51);
    human.lock = duration;
    if (effect) {
      world.spell(effect, human, duration, 0, true, a.channel ? null : human.castingHand);
      audio.play(effect, 0.65);
    }
    meter.hidden = false;
    meter.querySelector('strong').textContent = a.label;
    meter.querySelector('img').src = '/data/' + a.id + '.webp';
    meter.classList.toggle('channel', !!a.channel);
    progress();
    return true;
  }
  function progress() {
    const fraction = cast.left / cast.duration;
    meter.querySelector('i').style.transform = 'scaleX(' + (cast.a.channel ? fraction : 1 - fraction) + ')';
    meter.querySelector('time').textContent = cast.left.toFixed(1) + ' 秒';
  }
  function tick(dt, enemy) {
    if (barrier && (barrier.left -= dt) <= 0) barrier = null;
    if (power && (power.left -= dt) <= 0) power = null;
    companion(dt, enemy);
    if (!cast) return;
    const { a, target } = cast;
    if (target && !valid(target)) return cancel('目标失效');
    if (a.restore) gain((Math.min(cast.left, dt) * a.restore) / a.channel);
    cast.left -= dt;
    if (a.volley && cast.next > 0 && cast.left <= cast.next) {
      const error = targetError(a, target);
      if (error || human.disarmed) return cancel(error || '被缴械');
      cast.next--;
      shoot(a, target);
    }
    if (cast.left > 0) return progress();
    cancel();
    if (a.channel) return;
    const error = targetError(a, target);
    if (error) return notice(error);
    release(a, target);
  }
  function applyHit(a, b) {
    if (a.slow) b.slow = a.slow;
    if (a.root) b.root = Math.max(b.root || 0, b.boss ? Math.min(a.root, 1) : a.root);
    if (a.dot) {
      b.dots ??= new Map();
      b.dots.set(a.id, {
        ticks: a.ticks,
        timer: 2,
        name: a.id === 'serpent' ? '毒蛇钉刺' : a.id === 'explosive' ? '爆炸' : '灼烧',
        damage: Math.max(1, Math.round(((human.power * a.dot) / 17) * multiplier(b, a.id))),
      });
    }
    const poison = b.dots?.get('serpent');
    if (a.id === 'chimera' && poison) poison.ticks = 5;
    if (a.id === 'explosive') audio.play('explosiveHit');
    if (!a.area) world.spell(a.hit ?? 'impact', b, 0.65, a.hit === 'iceHit' ? 0 : b.h * 0.55);
  }
  function debuffs(b, dt) {
    if (b.root) b.root = Math.max(0, b.root - dt);
    if (!b.dots || b.swap) return;
    for (const [key, dot] of b.dots) {
      if ((dot.timer -= dt) > 0) continue;
      dot.timer += 2;
      if (!--dot.ticks) b.dots.delete(key);
      damageOverTime(b, dot.damage, dot.name);
      if (!b.hp) break;
    }
  }
  function absorb(damage) {
    if (!barrier) return 0;
    const blocked = Math.min(barrier.points, damage);
    barrier.points -= blocked;
    if (!barrier.points) {
      barrier = null;
      world.endSpell('iceBarrier');
    }
    return blocked;
  }
  function display() {
    if (!barrier && !power && !pet) {
      buffs.hidden = true;
      return;
    }
    buffs.hidden = false;
    const label = (id, text, left) =>
      '<span style="background-image:url(/data/' +
      id +
      '.webp)">' +
      text +
      ' ' +
      Math.ceil(left) +
      ' 秒</span>';
    const next =
      (barrier ? label('iceBarrier', '吸收 ' + barrier.points, barrier.left) : '') +
      (power ? label('arcanePower', '奥术强化', power.left) : '') +
      (pet ? label(pet.a.id, '战狼 ' + pet.hp + '/' + pet.max, pet.left) : '');
    if (pet) {
      mend.hidden = false;
      mend.disabled = pet.hp === pet.max || cooldowns.mendPet > 0;
      mend.textContent =
        '治疗宠物　' +
        (cooldowns.mendPet > 0 ? Math.ceil(cooldowns.mendPet) + ' 秒' : pet.cost + ' 集中值');
    }
    if (buffs.dataset.last !== next) {
      buffs.dataset.last = next;
      buffs.innerHTML = next;
    }
  }
  function reset() {
    cancel();
    dismiss();
    if (barrier) world.endSpell('iceBarrier');
    if (power) world.endSpell('arcanePower');
    barrier = power = null;
  }
  function multiplier(target, skill) {
    if (human.role === 'archer') return human.hunterPieces >= 8 && skill === 'multiShot' ? 1.15 : 1;
    const resistance = Math.max(0, (target.boss ? 20 : 10) - human.magicPenetration);
    return (
      ((1 + (power?.bonus ?? 0)) * (1 + human.spellPower / Math.max(human.power, 1)) * 100) /
      (100 + resistance)
    );
  }
  return {
    shareDamage,
    gearChanged,
    use,
    shoot,
    tick,
    applyHit,
    debuffs,
    absorb,
    multiplier,
    display,
    cancel,
    reset,
    get focus() {
      return cast?.target;
    },
    get casting() {
      return !!cast;
    },
  };
}
