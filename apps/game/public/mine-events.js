import * as T from '/three/three.module.js';

export function localPoint([x, y, z]) {
  return new T.Vector3(x + 5000, y + 5000, z);
}

// WMO 108483 portal planes 23, 25, 27 and 28. Portal 26 is the open
// entrance above the foundry, directly over the locked exit corridor.
const doors = [
  ['ogre', 25, [191.16, 38.11, 24.48], 0.185, '拉克佐'],
  ['sneed', 44, [110.5, 135.93, 19.58], 0, '斯尼德'],
  ['gilnid', 78, [71.45, 11.53, -10.53], Math.PI / 2, '基尔尼格'],
  ['blast', 89, [-17.82, -56.59, -22.45], 0.262, '铁甲湾大门'],
];

export function mineEvents({ world, scene, human, combat, notice, alarm }) {
  const tile = world.stream.instance,
    p = human.mesh.position,
    audio = combat.audio;
  const objects = [],
    button = document.getElementById('mineUse');
  const wall = new T.BoxGeometry(0.95, 10, 8),
    mat = new T.MeshBasicMaterial({ side: T.DoubleSide });
  const flash = new T.PointLight(0xff923d, 0, 15, 1);
  scene.add(flash);
  function object(kind, point, yaw, scale = 1) {
    const rig = tile.actor(kind);
    objects.push(rig);
    rig.trigger = (id) => {
      rig.play(id, true);
      rig.remaining = rig.duration(id) + 0.15;
    };
    rig.mesh.position.copy(localPoint(point));
    rig.mesh.rotation.z = yaw;
    rig.mesh.scale.setScalar(scale);
    rig.mesh.castShadow = false;
    rig.play(rig.duration(147) ? 147 : 0);
    rig.mixer.update(0.2);
    return rig;
  }
  const gates = doors.map(([kind, index, xyz, yaw, name]) => {
    const rig = object(kind === 'blast' ? 'ironGate' : 'gate', xyz, yaw);
    const blocker = new T.Mesh(wall, mat);
    blocker.userData.building = true;
    blocker.position.copy(rig.mesh.position);
    blocker.position.z += 3.5;
    blocker.rotation.z = yaw;
    return { kind, index, name, rig, blocker, detach: world.register([blocker]), opening: 0 };
  });
  const powder = object('powder', [35, -49, -15.7], 0, 2.4);
  const cannon = object('cannon', [-6, -51, -22.43], -2.7, 0.73);
  const chest = object('chest', [-104, -150, -20.78], 0.3, 1.25);
  const iron = gates.at(-1);
  // The iron gate contains both intact leaves (0/1) and a second set of
  // breakable panels (2). Drawing both would leave a closed door after firing.
  iron.rig.bones[2].scale.setScalar(0);
  const bend = localPoint([35, -26, -16]);
  const done = new Set();
  let fuse = 0,
    boom = 0;
  const near = (rig, r) => p.distanceToSquared(rig.mesh.position) <= r * r;
  const hasPowder = () => done.has('powder');
  function unlock(kind) {
    done.add(kind);
    const gate = gates.find((g) => g.kind === kind);
    if (!gate || !gate.detach || gate.opening) return;
    const blast = kind === 'blast';
    if (blast) {
      const bones = gate.rig.bones;
      bones[0].scale.setScalar(0);
      bones[1].scale.setScalar(0);
      bones[2].scale.setScalar(1);
    }
    gate.rig.trigger(blast ? 150 : 148);
    gate.opening = blast ? 1.1 : 1.7;
    audio.play(blast ? 'gateBlast' : 'gateOpen', 1, world.spatial?.reflectionSend);
  }
  function target() {
    if (done.has('blast') || fuse || boom || !combat.alive) return null;
    if (!hasPowder() && near(powder, 4.7)) return powder;
    if (near(cannon, 6.5)) return cannon;
    return null;
  }
  function use() {
    const rig = target();
    if (!rig) return;
    if (combat.inCombat) return notice('先清理附近的守卫');
    if (rig === powder) {
      done.add('powder');
      powder.mesh.visible = false;
      audio.play('equip');
      notice('获得迪菲亚火药，返回主矿道装填火炮');
    } else {
      if (!hasPowder()) return notice('缺少迪菲亚火药，按 M 查看支洞位置');
      fuse = 2.4;
      audio.play('whistle', 0.5);
      cannon.trigger(0);
    }
    button.hidden = true;
  }
  button.onclick = use;
  button.oncontextmenu = (e) => {
    e.preventDefault();
    use();
  };
  function pick(ray, best) {
    const rig = target();
    if (!rig) return false;
    const center = rig.mesh.position.clone();
    center.z += rig === powder ? 0.65 : 1.35;
    const hit = ray.intersectSphere(new T.Sphere(center, rig === powder ? 1 : 2), new T.Vector3());
    if (
      !hit ||
      hit.distanceTo(ray.origin) >= best ||
      world.hit(ray.origin, ray.direction, hit.distanceTo(ray.origin))
    )
      return false;
    use();
    return true;
  }
  function update(dt) {
    if (fuse > 0) {
      fuse = Math.max(0, fuse - dt);
      flash.position.copy(cannon.mesh.position);
      flash.position.z += 2;
      flash.position.lerp(iron.rig.mesh.position, 0.16);
      flash.intensity = 3 + Math.sin(fuse * 32);
      if (!fuse) {
        audio.play('cannonFire', 1, world.spatial?.reflectionSend);
        boom = 0.38;
        flash.intensity = 120;
        world.spell('strike', cannon, 0.55, 1.8);
      }
    } else if (boom > 0) {
      boom = Math.max(0, boom - dt);
      if (!boom) {
        unlock('blast');
        flash.position.copy(iron.rig.mesh.position);
        flash.position.z += 2;
        flash.intensity = 210;
        world.spell('blast', iron.rig, 1.2, 1.8);
      }
    } else flash.intensity = Math.max(0, flash.intensity - dt * 260);
    for (const gate of gates) {
      if (gate.opening > 0 && (gate.opening -= dt) <= 0) {
        gate.detach();
        gate.detach = null;
        if (gate === iron) {
          audio.play('alarm');
          alarm();
        }
      }
    }
    for (const rig of objects) {
      rig.mesh.visible = near(rig, 90) && !(rig === powder && hasPowder());
      if (rig.remaining > 0) {
        rig.mixer.update(dt);
        rig.remaining -= dt;
      }
    }
    const rig = target();
    button.hidden = !rig;
    if (rig) {
      const prompt =
        rig === powder ? '拾取迪菲亚火药　T' : hasPowder() ? '装填并点燃火炮　T' : '火炮 · 缺少迪菲亚火药';
      if (button.textContent !== prompt) button.textContent = prompt;
    }
  }
  function objective(lead, nearest) {
    const gate = gates.find((g) => g.detach);
    if (gate && gate !== iron) return '击败' + gate.name + '，开启闸门';
    if (fuse > 0 || boom > 0) return '火炮引信　' + (fuse + boom).toFixed(1) + ' 秒';
    if (iron.detach) {
      if (!hasPowder()) {
        if (nearest >= 82)
          lead.copy(
            (p.y < 4969 && p.x > 5026 && p.x < 5044) || p.distanceTo(bend) < 5
              ? powder.mesh.position
              : bend,
          );
        return '前往支洞拾取迪菲亚火药';
      }
      if (p.y < 4967 && p.x > 5026 && p.x < 5044) lead.copy(bend);
      else if (nearest >= 86) lead.copy(cannon.mesh.position);
      return done.has('blast') ? '铁甲湾大门已炸毁' : '用火炮炸开铁甲湾大门';
    }
    if (!done.has('smite') && nearest < 105) return '登船 · 击败重拳先生';
    if (!done.has('greenskin') && nearest < 132) return '前往上层甲板 · 绿皮队长';
    return '击败艾德温·范克里夫';
  }
  function draw(ctx, xy, lower, full) {
    function mark(at, text, color) {
      const [x, y] = xy(at);
      ctx.fillStyle = color;
      ctx.strokeStyle = '#281308';
      ctx.lineWidth = 3;
      ctx.fillRect(x - 6, y - 6, 12, 12);
      ctx.strokeRect(x - 6, y - 6, 12, 12);
      if (full) {
        ctx.font = 'bold 16px "Microsoft YaHei",sans-serif';
        ctx.strokeText(text, x + 10, y + 5);
        ctx.fillText(text, x + 10, y + 5);
      }
    }
    for (const g of gates)
      if (g.detach && g.index >= 78 === !!lower) mark(g.rig.mesh.position, '', '#f15b3b');
    if (lower && !done.has('blast')) {
      if (!hasPowder()) {
        ctx.beginPath();
        ctx.moveTo(...xy(bend));
        ctx.lineTo(...xy(powder.mesh.position));
        ctx.strokeStyle = '#ffcf46';
        ctx.lineWidth = 2;
        ctx.stroke();
        mark(powder.mesh.position, '火药', '#ffdf54');
      }
      mark(cannon.mesh.position, '火炮', '#7cf0ff');
    }
  }
  function dispose() {
    button.hidden = true;
    button.onclick = button.oncontextmenu = null;
    for (const g of gates) g.detach?.();
    wall.dispose();
    mat.dispose();
    flash.removeFromParent();
    for (const r of objects) {
      r.mixer.stopAllAction();
      r.mixer.uncacheRoot(r.mesh);
      r.mesh.skeleton.dispose();
      r.mesh.removeFromParent();
    }
  }
  return { gates, done, unlock, dispose, draw, objective, pick, use, update, chest, cannon, powder };
}
