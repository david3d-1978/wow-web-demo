import * as T from '/three/three.module.js';

const $ = (id) => document.getElementById(id);
const speed = 32,
  ramp = 1.25,
  V = T.Vector3;
const label = (node) => node.name.split('，')[0];
const delta = (a) => Math.atan2(Math.sin(a), Math.cos(a));

function itinerary(nodes, id, node = nodes[id]) {
  const end = nodes[node.to];
  // TaxiPathNode starts above the ground. Connect each end to the saddle
  // without moving the route's authored waypoints.
  const points = node.points.map((v) => new V(...v));
  const curve = new T.CatmullRomCurve3([node.pad, ...points, end.pad]);
  curve.arcLengthDivisions = 500;
  const length = curve.getLength();
  return { id, node, end, curve, length, duration: length / speed + ramp };
}

export function createFlights({ world, human, combat, equipment, mounts, cancel, board, land, notice }) {
  const nodes = world.airways,
    { state } = equipment,
    player = human.mesh,
    p = player.position;
  const panel = $('flightMap'),
    progress = $('airStatus'),
    status = progress.querySelector('span');
  const { audio } = combat;
  const bird = world.actor('gryphon');
  bird.mesh.visible = false;
  bird.mesh.rotation.order = 'ZYX';
  const [x, y] = nodes[582].points[0];
  nodes[582].pad = new V(x, y, world.height(x, y));
  const sw = nodes[2].position;
  nodes[2].pad = new V(sw[0] - 1, sw[1], sw[2]);
  nodes[4].pad = new V(...nodes[4].position);
  const routes = {
    2: itinerary(nodes, 2),
    582: itinerary(nodes, 582),
    4: itinerary(nodes, 4),
    west: itinerary(nodes, 'west', { ...nodes[2], ...nodes[2].westfall }),
  };
  let selected = null,
    pilot = null,
    trip = null,
    flap = 0,
    nextFlap = 0;
  // A page closed in the air resumes on its last safe floor. Return the
  // outstanding fare once, using the same save as the player's wallet.
  function refund() {
    const route = routes[state.airTicket];
    if (route?.node) state.money += route.node.price;
    delete state.airTicket;
    equipment.paint();
    equipment.persist();
  }
  if (state.airTicket) refund();

  function chart(route) {
    const { node, end, curve } = route;
    const hill = node.to === 4 || node === nodes[4];
    const scale = hill ? 0.098 : 0.236;
    const project = (pt) => [
      160 + ((hill ? 700 : 226) - pt.y) * scale,
      122 + ((hill ? -245 : 330) - pt.x) * scale,
    ];
    $('flightSouth').hidden = !hill;
    for (const zone of hill ? [37, 52] : [37]) {
      const [north, west, south, east] = world.atlas.maps[zone];
      const image = $(zone === 37 ? 'flightArt' : 'flightSouth');
      const [left, top] = project(new V(north + 9460, west - 60));
      Object.assign(image.style, {
        left: left + 'px',
        top: top + 'px',
        width: (west - east) * scale + 'px',
        height: (north - south) * scale + 'px',
      });
      if (!image.src) image.src = '/data/atlas-' + zone + '.webp';
    }
    const path =
      'M' +
      curve
        .getSpacedPoints(110)
        .map((p) => project(p).join(','))
        .join(' L');
    for (const id of ['airOutline', 'airLine']) $(id).setAttribute('d', path);
    for (const [id, station] of [
      ['airOrigin', node],
      ['airTarget', end],
    ]) {
      const [u, v] = project(station.pad),
        el = $(id);
      el.style.left = u + 'px';
      el.style.top = v + 8 + 'px';
      el.textContent = label(station);
      el.title = id === 'airOrigin' ? '当前位置' : '飞往' + label(station);
    }
  }
  function open(npc) {
    pilot = npc;
    $('pilotPhoto').getContext('2d').drawImage(npc.photo, 0, 0);
    $('flightTitle').hidden = npc.job.flight === 2;
    $('flightRoutes').hidden = npc.job.flight !== 2;
    choose(routes[npc.job.flight]);
    panel.hidden = false;
    world.spatial?.cue(npc,'greet',npc.job.voice ?? 'townsman');
  }
  for (const tab of $('flightRoutes').children)
    tab.onclick = () => {
      if (pilot?.job.flight === 2) choose(tab.dataset.flightTo === '4' ? routes.west : routes[2]);
    };
  function choose(route) {
    selected = route;
    const { node, end, duration } = route;
    for (const tab of $('flightRoutes').children)
      tab.setAttribute('aria-pressed', String(Number(tab.dataset.flightTo) === node.to));
    $('flightTitle').textContent = label(node) + '　→　' + label(end);
    $('airDuration').textContent = '预计 ' + Math.ceil(duration) + ' 秒';
    $('airFare').innerHTML = equipment.coins(node.price);
    $('airBalance').querySelector('.money').innerHTML = equipment.coins(state.money);
    const short = state.money < node.price;
    $('depart').disabled = $('airTarget').disabled = short;
    $('depart').textContent = short ? '金币不足' : '乘坐狮鹫前往' + label(end);
    chart(selected);
  }
  function close() {
    pilot = selected = null;
    panel.hidden = true;
  }
  function start() {
    if (
      !pilot ||
      trip ||
      !selected ||
      !combat.alive ||
      combat.inCombat ||
      combat.guarding ||
      combat.charging ||
      p.distanceTo(pilot.mesh.position) > 5 ||
      state.money < selected.node.price
    )
      return;
    const route = selected;
    board();
    cancel();
    mounts.dismount();
    state.money -= route.node.price;
    state.airTicket = route.id;
    equipment.paint();
    equipment.persist();
    human.flying = true;
    human.mount = { id: 'gryphon' };
    human.meal = null;
    human.lock = 0;
    human.play(91);
    human.mixer.update(0.15);
    human.shadow.visible = false;
    const start = route.curve.getTangentAt(0);
    trip = { ...route, elapsed: 0, wait: 0, yaw: Math.atan2(start.y, start.x), roll: 0, tilt: 0 };
    p.copy(route.node.pad);
    nextFlap = 0.35;
    bird.mesh.visible = true;
    audio.play('coins');
    audio.play('takeoff', 0.7);
    $('hud').classList.add('airborne');
    progress.hidden = false;
  }
  $('flightClose').onclick = cancel;
  $('depart').onclick = $('airTarget').onclick = start;
  function finish(failed) {
    const { end, yaw } = trip;
    const goldshire = trip.id === 582 || trip.id === 2;
    trip = null;
    progress.hidden = true;
    $('hud').classList.remove('airborne');
    human.flying = false;
    human.mount = null;
    human.shadow.visible = true;
    mounts.unseat();
    human.play(0);
    human.dress(state.gear);
    player.rotation.set(0, 0, yaw, 'XYZ');
    bird.play(0);
    if (failed) {
      refund();
      land(null);
      notice('前方地图加载失败，已退回票款并返回闪金镇');
    } else {
      const spot = end.pad.clone();
      // Leave the rider next to the animal, on the correct WMO storey.
      const city = end === nodes[2];
      const hill = end === nodes[4];
      spot.x += hill ? 4.4 : city ? -1.7 : -3.7;
      spot.y += hill ? -1 : city ? 4.2 : -2.6;
      spot.z = world.floor(spot.x, spot.y, spot.z);
      p.copy(spot);
      delete state.airTicket;
      land(hill ? 0 : city ? -0.2 : 0.56, goldshire);
      equipment.persist();
      audio.play('gryphon', 0.65);
      notice('已抵达　' + label(end));
    }
  }
  function parked(dt) {
    const city = p.x > 320;
    const pad = nodes[city ? 2 : p.x < -600 ? 4 : 582].pad;
    bird.mesh.visible = p.distanceToSquared(pad) < 100 ** 2 && !!world.stream.at(pad.x, pad.y);
    if (!bird.mesh.visible) return;
    bird.mesh.position.copy(pad);
    bird.mesh.rotation.set(0, 0, city ? 2.55 : 0.12, 'ZYX');
    bird.mixer.update(dt);
  }
  // Integral of a trapezoidal speed profile, measured in yards.
  function distance(t) {
    const left = trip.duration - t;
    if (t < ramp) return (speed * t * t) / (2 * ramp);
    if (left < ramp) return trip.length - (speed * left * left) / (2 * ramp);
    return speed * (t - ramp / 2);
  }
  const ahead = new V(),
    target = new V(),
    tangent = new V();
  function update(dt) {
    if (!trip) {
      parked(dt);
      return null;
    }
    const { curve, length, duration, end } = trip;
    const t = Math.min(duration, trip.elapsed + dt);
    const u = distance(t) / length;
    curve.getPointAt(u, target);
    const ready = world.stream.ready(target, 115);
    if (ready) {
      p.copy(target);
      trip.elapsed = t;
      trip.wait = 0;
    } else {
      trip.wait += dt;
      if (trip.wait > 35) {
        finish(true);
        return null;
      }
    }
    const f = distance(trip.elapsed) / length;
    curve.getTangentAt(f, tangent);
    const yaw = Math.atan2(tangent.y, tangent.x),
      turn = delta(yaw - trip.yaw);
    const blend = 1 - Math.exp(-6 * dt);
    trip.yaw += turn * blend;
    trip.roll += (T.MathUtils.clamp(-turn * 1.5, -0.42, 0.42) - trip.roll) * blend;
    trip.tilt += (-tangent.z * 0.52 * Math.min(1, t, duration - t) - trip.tilt) * blend;
    bird.mesh.position.copy(p);
    bird.mesh.rotation.set(trip.roll, trip.tilt, trip.yaw, 'ZYX');
    player.rotation.copy(bird.mesh.rotation);
    const hovering = !ready || t < 0.8 || duration - t < 0.85;
    bird.play(duration - t < 0.22 && ready ? 0 : hovering ? 229 : 234);
    bird.mixer.update(dt);
    if ((nextFlap -= dt) <= 0) {
      audio.play(++flap % 2 ? 'flap1' : 'flap2', 0.21);
      nextFlap = bird.duration(bird.animation) / 2;
    }
    mounts.sit(bird);
    combat.player(dt, 91, false);
    const remaining = Math.ceil(duration - trip.elapsed);
    const text = ready ? '飞往 ' + label(end) + '　·　' + remaining + ' 秒' : '正在加载前方地形…';
    if (status.textContent !== text) status.textContent = text;
    progress.querySelector('i').style.transform = 'scaleX(' + f + ')';
    if (trip.elapsed >= duration) {
      finish(false);
      return null;
    }
    return trip.yaw;
  }
  return {
    open,
    close,
    update,
    bird,
    get trip() {
      return trip;
    },
    forecast() {
      return trip
        ? trip.curve.getPointAt(Math.min(1, (distance(trip.elapsed) + 165) / trip.length), ahead)
        : null;
    },
  };
}
