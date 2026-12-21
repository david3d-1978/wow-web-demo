import * as T from '/three/three.module.js';

const V = T.Vector3,
  up = new V(0, 0, 1);
const clamp = T.MathUtils.clamp;
const gryphonFlight = [229, 234, 321, 322];

// The actor origin is at the gryphon's feet, as for a walking mount.
// Navigation is independent of the fixed, paid TaxiPath controller.
export function piloting({ human, world, combat, notice }) {
  const body = human.mesh,
    p = body.position,
    audio = combat.audio;
  const velocity = new V(),
    forecast = new V(),
    ray = new V(),
    dir = new V(),
    offset = new V();
  const hud = document.getElementById('freeFlight'),
    status = document.getElementById('streamStatus');
  let landing = false,
    takeoff = 0,
    lift = 0,
    roll = 0,
    tilt = 0,
    previousYaw = 0,
    flap = 0,
    beat = 0;
  function reset() {
    human.airborne = false;
    landing = false;
    lift = 0;
    velocity.setScalar(0);
    body.rotation.set(0, 0, body.rotation.z, 'XYZ');
    human.shadow.visible = true;
    hud.hidden = true;
    status.hidden = true;
  }
  function start() {
    if (human.airborne) return false;
    if (world.hit(ray.copy(p).setZ(p.z + 0.4), up, 6.5)) {
      notice('上方空间不足，请到空旷处起飞');
      return false;
    }
    velocity.set(0, 0, 6);
    human.airborne = true;
    landing = false;
    previousYaw = body.rotation.z;
    flap = roll = tilt = 0;
    lift = 0.38;
    takeoff = human.mount.actions?.takeoff != null ? -1 : 0;
    human.shadow.visible = false;
    hud.hidden = false;
    audio.play('takeoff', 0.65);
    return true;
  }
  function descend() {
    landing = !landing;
    if (landing) lift = 0;
  }
  function advance(dx, dy, dz) {
    let x = p.x + dx,
      y = p.y + dy;
    const length = Math.hypot(dx, dy);
    if (length) {
      dir.set(dx / length, dy / length, 0);
      offset.set(x, y, p.z);
      if (!world.stream.ready(offset, 48)) {
        status.textContent = world.stream.at(x, y) ? '正在加载前方地形…' : world.stream.missing(x, y);
        status.hidden = false;
        x = p.x;
        y = p.y;
      } else if (
        world.height(x, y) > p.z + 0.18 ||
        world.hit(ray.copy(p).setZ(p.z + 0.34), dir, length + 0.48) ||
        world.hit(ray.copy(p).setZ(p.z + 1.52), dir, length + 0.48) ||
        world.hit(ray.copy(p).setZ(p.z + 2.65), dir, length + 0.48)
      ) {
        x = p.x;
        y = p.y;
      }
    }
    const ground = world.floor(x, y, p.z);
    const water = world.height.water(x, y) ?? -Infinity;
    const limit = Math.max(240, world.height(x, y) + 85);
    p.x = x;
    p.y = y;
    if (dz > 0) {
      const ceiling = world.hit(ray.set(x, y, p.z + 2.6), up, dz + 0.6);
      if (ceiling || p.z >= limit) {
        velocity.z = 0;
        lift = 0;
        return;
      }
    }
    const next = p.z + dz;
    if (water > ground + 0.1 && next < water + 0.55) {
      p.z = water + 0.55;
      velocity.z = 0;
      if (landing) {
        landing = false;
        notice('请飞到陆地上降落');
      }
      return;
    }
    p.z = Math.max(ground, next);
    if (dz < 0 && p.z <= ground + 0.02) {
      p.z = ground;
      reset();
      audio.play('gryphon', 0.6);
    }
  }
  function move(dt, yaw, forward, side, climb, pitch) {
    status.hidden = true;
    if (climb > 0) landing = false;
    if (lift > 0) {
      climb = 1;
      lift -= dt;
    }
    if (landing) climb = -1;
    const speed = 6.94 * human.mount.airSpeed;
    const aim = !climb && forward > 0 ? pitch : 0;
    const norm = Math.max(1, Math.hypot(forward, side));
    const f = forward * Math.cos(aim) * (forward < 0 ? 0.58 : 1);
    const dx = ((Math.cos(yaw) * f - Math.sin(yaw) * side) * speed) / norm;
    const dy = ((Math.sin(yaw) * f + Math.cos(yaw) * side) * speed) / norm;
    const dz = climb ? climb * 15 : -Math.sin(aim) * speed;
    const blend = 1 - Math.exp(-dt * 10);
    velocity.lerp(offset.set(dx, dy, dz).clampLength(0, speed), blend);
    if (!forward && !side && Math.hypot(velocity.x, velocity.y) < 0.2) velocity.x = velocity.y = 0;
    if (!dz && Math.abs(velocity.z) < 0.15) velocity.z = 0;
    const n = Math.max(1, Math.ceil((velocity.length() * dt) / 0.6));
    for (let i = 0; i < n && human.airborne; i++)
      advance((velocity.x * dt) / n, (velocity.y * dt) / n, (velocity.z * dt) / n);
    if (!human.airborne) return;
    const moving = Math.hypot(velocity.x, velocity.y) > 1;
    const turn = Math.atan2(Math.sin(yaw - previousYaw), Math.cos(yaw - previousYaw));
    previousYaw = yaw;
    roll +=
      (clamp((-turn / Math.max(dt, 0.001)) * 0.15 - side * 0.18, -0.52, 0.52) * (moving ? 1 : 0.28) -
        roll) *
      blend;
    tilt += (-velocity.z * 0.017 - tilt) * blend;
    body.rotation.set(roll, tilt, yaw, 'ZYX');
    const height = Math.max(0, Math.round(p.z - world.height(p.x, p.y)));
    const title =
      (landing
        ? '自动降落'
        : moving
          ? '飞行'
          : velocity.z > 0
            ? '上升'
            : velocity.z < 0
              ? '下降'
              : '悬停') +
      '　' +
      height +
      ' 码';
    if (hud.firstElementChild.textContent !== title) hud.firstElementChild.textContent = title;
  }
  function animate(rig, dt) {
    rig.mesh.position.copy(p);
    rig.mesh.rotation.copy(body.rotation);
    const moving = Math.hypot(velocity.x, velocity.y) > 1;
    const [hover, forward, left, right] = human.mount.flight ?? gryphonFlight;
    if (takeoff < 0) takeoff = rig.duration(human.mount.actions.takeoff);
    if (landing) takeoff = 0;
    rig.play(
      takeoff > 0
        ? human.mount.actions.takeoff
        : !moving
          ? hover
          : Math.abs(roll) > 0.25
            ? roll < 0
              ? left
              : right
            : forward,
    );
    takeoff = Math.max(0, takeoff - dt);
    rig.mixer.update(dt);
    flap -= dt;
    if (flap <= 0) {
      audio.play(++beat % 2 ? 'flap1' : 'flap2', 0.19);
      flap = rig.duration(rig.animation) / 2;
    }
  }
  function predict() {
    if (!human.airborne) return null;
    return forecast.copy(p).addScaledVector(velocity, 5.5);
  }
  return {
    reset,
    start,
    descend,
    move,
    animate,
    predict,
    get landing() {
      return landing;
    },
  };
}
