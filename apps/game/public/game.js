import * as T from '/three/three.module.js';
import { chooseCharacter } from './characters.js';
import { classes } from './classes.js';
import { spatialAudio } from '/engine/animation/spatial.js';
import { outdoorPopulation } from './population.js';
import { forest, wild } from './elwynn.js';
import { miners, workKobold } from './kobolds.js';
import { createMounts } from './mounts.js';
import { createFlights } from './flight.js';
import { createAtlas } from './atlas.js';
import { createWorldMusic } from './music.js';
import { skyDome } from '/engine/rendering/sky.js';
import { environment } from './environment.js';
import { makeCombat } from './combat.js';
import { createTraining } from './training.js';
import { inventory } from './inventory.js';
import { createQuests } from './quests.js';
import { roster } from './mine-roster.js';
import { createMine } from './deadmines.js';
import { work } from './hideout.js';
import { loadWorld, mapPoint } from './world.js';

const $ = (id) => document.getElementById(id),
  V = T.Vector3,
  clamp = T.MathUtils.clamp;
const canvas = $('game'),
  scene = new T.Scene(),
  cam = new T.PerspectiveCamera(53, 1, 0.08, 250);
cam.up.set(0, 0, 1);
const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = T.PCFSoftShadowMap;
function resize() {
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6));
  renderer.setSize(innerWidth, innerHeight, false);
  cam.aspect = innerWidth / innerHeight;
  cam.updateProjectionMatrix();
}
resize();
addEventListener('resize', resize);
// Fade the towers and their M2 statues together, just inside the far plane.
scene.fog = new T.Fog(0xd6e4cc, 100, 244);
scene.background = new T.Color(0xd6e4cc);
const sky = skyDome();
scene.add(sky);
const sun = new T.DirectionalLight(0xffe2ad, 2.25);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -32, right: 32, top: 32, bottom: -32, near: 1, far: 165 });
sun.shadow.camera.updateProjectionMatrix();
sun.shadow.bias = -0.00022;
sun.shadow.normalBias = 0.035;
const hemi = new T.HemisphereLight(0xfff9ee, 0xb5b2ac, 1.85);
hemi.position.set(0, 0, 1);
scene.add(sun, sun.target, hemi);

const keys = new Set(),
  buttons = new Set(),
  map = $('map').getContext('2d');
function drawMap(player, yaw, animals, selected, quests, stream) {
  const [cx, cy] = mapPoint(player);
  map.fillStyle = '#283a2c';
  map.fillRect(0, 0, 320, 320);
  stream.drawMap(map, cx, cy);
  for (const a of animals) {
    if (!a.mesh.visible || (a.mineSite && Math.abs(a.mesh.position.z - player.z) > 7)) continue;
    const [x, y] = mapPoint(a.mesh.position);
    map.fillStyle = a.dead
      ? '#888'
      : a === selected
        ? 'white'
        : a.hostile
          ? '#ff5137'
          : a.objective
            ? '#ff8527'
            : a.west || a.aggressive
              ? '#ff5137'
              : '#ffdb57';
    map.strokeStyle = '#2c1e10';
    map.lineWidth = 2;
    map.beginPath();
    if (a.boss && !a.dead) {
      map.fillStyle = '#ff3434';
      map.strokeStyle = '#ffd362';
      map.lineWidth = 4;
    }
    map.arc(160 + 3 * (x - cx), 160 + 3 * (y - cy), a.boss ? 10 : 6, 0, 7);
    map.fill();
    map.stroke();
  }
  quests.minimap(map, cx, cy);
  map.save();
  map.translate(160, 160);
  map.rotate(-yaw);
  map.fillStyle = 'white';
  map.strokeStyle = '#321';
  map.lineWidth = 3;
  map.beginPath();
  map.moveTo(0, -21);
  map.lineTo(13, 14);
  map.lineTo(0, 8);
  map.lineTo(-13, 14);
  map.closePath();
  map.fill();
  map.stroke();
  map.restore();
}
const specs = {
  ...wild,
  miner: ['迪菲亚矿工', 1, 2],
  defias: ['迪菲亚盗贼', 1, 1.96],
  harvest: ['收割傀儡', 0.82, 3.12],
  riverpaw: ['河爪豺狼人', 1.06, 2.2],
  deer: ['森林鹿', 1, 1.94],
  rabbit: ['白兔', 1.3, 0.73],
  wolf: ['森林狼', 0.78, 1.62],
  hogger: ['霍格', 1.43, 2.99],
  sheep: ['绵羊', 1, 1.24],
  boar: ['野猪', 0.65, 1.46],
};
function shadow() {
  const el = document.createElement('canvas');
  el.width = el.height = 64;
  const c = el.getContext('2d'),
    g = c.createRadialGradient(32, 32, 4, 32, 32, 32);
  g.addColorStop(0, '#170f05a0');
  g.addColorStop(1, '#170f0500');
  c.fillStyle = g;
  c.fillRect(0, 0, 64, 64);
  return new T.MeshBasicMaterial({
    map: new T.CanvasTexture(el),
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
}
async function start() {
  const world = await loadWorld(
    scene,
    (p) => (document.querySelector('progress').value = p),
    renderer,
    cam,
  );
  const animals = [];
  const shade = shadow(),
    ray = new T.Raycaster();
  function feet(a, size) {
    a.shadow = new T.Mesh(new T.PlaneGeometry(size, size), shade);
    scene.add(a.shadow);
  }
  const human = await chooseCharacter({ world, feet, cam, renderer, scene, sun });
  const body = human.mesh,
    p = body.position;
  human.role = human.profile.role;
  const characterClass = classes[human.role];
  $('heroLabel').textContent = human.profile.name;
  $('heroLabel').title = characterClass.title;
  $('skills').setAttribute('aria-label', characterClass.title + '技能栏');
  if (human.role !== 'warrior') {
    $('rage').classList.add('caster');
    $('rage').style.setProperty('--power', human.role === 'mage' ? '#326feb' : '#e79219');
    $('sheet').querySelector('.classIcon').style.backgroundImage = 'url(/data/' + human.role + '.webp)';
  }
  for (const [kind, x, y, angle] of [
    ['deer', -15, -1, 1.4],
    ['rabbit', -19, -7, 2],
    ['sheep', -10, -10, 2.9],
  ])
    addAnimal(kind, x, y, angle);
  function addAnimal(kind, x, y, angle, a = world.actor(kind)) {
    const [name, scale, h] = roster[kind]?.spec ?? specs[kind];
    a.mesh.scale.setScalar(scale);
    a.mesh.position.set(x, y, world.height(x, y));
    a.mesh.rotation.z = angle;
    const label = document.createElement('span');
    label.textContent = name;
    const health = document.createElement('i');
    label.appendChild(health);
    label.addEventListener('mousedown', (e) => mouseDown(e, a));
    label.oncontextmenu = (e) => e.preventDefault();
    $('labels').appendChild(label);
    feet(a, h);
    animals.push(a);
    return Object.assign(a, {
      name,
      label,
      health,
      h,
      scale,
      home: a.mesh.position.clone(),
      dest: null,
      timer: Math.random() * 2,
      panic: 0,
    });
  }
  const ring = new T.Mesh(
    new T.RingGeometry(0.92, 1, 72),
    new T.MeshBasicMaterial({ color: 0xffd34e, transparent: true, opacity: 0.9, side: T.DoubleSide }),
  );
  scene.add(ring);
  let combatPitch = 0,
    yaw,
    pitch,
    zoom,
    vz,
    grounded,
    auto,
    walking,
    view,
    selected = null,
    lastTab = null,
    drag,
    notifyTimer;
  const combat = makeCombat({
    human,
    animals,
    world,
    cam,
    spawn,
    notice,
    activate,
    drop: (a) => {
      if (a.database) population.killed(a);
      if (a.dungeon) mine.killed(a);
      if (a.dungeon?.summoned) return;
      if (!a.boss || a.dungeon || a.mineSite) equipment.drop(a, quests.loot(a));
      quests.kill(a);
    },
  });
  const equipment = inventory({ human, world, cam, combat, notice });
  const training = createTraining({
    combat,
    world,
    human,
    equipment,
    notice,
    cancel: () => quests.cancel(),
  });
  const mounts = createMounts({
    human,
    world,
    combat,
    equipment,
    notice,
    grounded: () => grounded,
    closeOthers() {
      quests.cancel();
      training.closeWindows();
      if (!$('sheet').hidden) equipment.key('KeyC');
      if (!$('bag').hidden) equipment.key('KeyB');
      $('controls').hidden = true;
    },
  });
  for (const id of ['toggleSheet', 'toggleBook', 'toggleTalents', 'toggleBag', 'wornAlert'])
    $(id).addEventListener('click', mounts.close);
  let beforeFlight;
  const flights = createFlights({
    world,
    human,
    combat,
    equipment,
    mounts,
    notice,
    cancel: () => quests.cancel(),
    board() {
      saveLocation();
      beforeFlight = { pitch, zoom };
      pitch = 0.27;
      zoom = 12;
      keys.clear();
      buttons.clear();
      drag = null;
      auto = false;
      select(null);
      combatPitch = 0;
      $('streamStatus').hidden = true;
    },
    land(facing, goldshire) {
      if (facing === null) {
        spawn();
        return;
      }
      grounded = true;
      vz = 0;
      pitch = beforeFlight.pitch;
      zoom = beforeFlight.zoom;
      body.rotation.z = view = yaw = facing;
      human.shadow.position.copy(p);
      human.shadow.position.z += 0.045;
      saveLocation();
      if (goldshire) quests.arrived();
    },
  });
  const forestOptions = {
    world,
    human,
    audio: combat.audio,
    add(site, at, rig) {
      const a = addAnimal(site.kind, at.x, at.y, site.angle, rig);
      a.mesh.position.copy(at);
      a.home.copy(at);
      a.forest = true;
      a.level = site.level;
      if (site.mine) {
        a.kind = site.kind;
        a.mineSite = site;
        a.name =
          site.elite ?? (site.patrol ? '狗头人巡逻兵' : site.level >= 7 ? '狗头人掘地工' : '狗头人矿工');
        a.label.hidden = true;
        if (site.elite) {
          a.boss = true;
          a.skill = site.mine === 'jasper' ? '碎岩术' : '矿镐重击';
          a.mesh.scale.setScalar(1.22);
          a.h *= 1.25;
          a.label.classList.add('elite');
        }
      }
      a.aggressive = !['boar', 'wolf'].includes(a.kind) || (a.kind === 'wolf' && a.level >= 7);
      if (a.kind === 'hogger') {
        a.boss = true;
        a.label.classList.add('elite');
      }
      if (a.kind === 'wolf' && a.level >= 7) a.name = '森林潜伏者';
      if (a.kind === 'boar') a.name = '石牙野猪';
      a.label.firstChild.textContent = a.level + '级 ' + a.name;
      a.objective = quests.objective(a.kind, a);
      combat.initialize(a);
      return a;
    },
    remove(a) {
      if (selected === a) select(null);
      if (combat.enemy === a) combat.stop();
      if (drag?.labelTarget === a) drag = null;
      if (a.loot) a.loot.owner = null;
      animals.splice(animals.indexOf(a), 1);
      a.mixer.stopAllAction();
      a.mixer.uncacheRoot(a.mesh);
      a.mesh.removeFromParent();
      a.mesh.skeleton.dispose();
      if (!a.mineSite && !a.database) a.mesh.geometry.dispose();
      a.gearGroup?.removeFromParent();
      a.shadow.removeFromParent();
      a.shadow.geometry.dispose();
      a.label.remove();
    },
  };
  const elwynn = forest(forestOptions);
  const kobolds = miners(forestOptions);
  const quests = createQuests({
    elwynn,
    mounts,
    flights,
    createMob(job, rig) {
      const a = addAnimal(job.kind, job.x, job.y, job.heading, rig);
      a.west = true;
      if (job.tunnel) {
        a.tunnel = job;
        a.mesh.position.z = world.floor(job.x, job.y, job.z);
        a.home.copy(a.mesh.position);
        a.label.hidden = true;
        if (job.stop) {
          a.name = '迪菲亚巡逻兵';
          a.label.firstChild.textContent = a.name;
        }
      }
      combat.initialize(a);
      return a;
    },
    removeMob(job, a) {
      if (selected === a) select(null);
      if (combat.enemy === a) combat.stop();
      if (drag?.labelTarget === a) drag = null;
      if (a.dead) job.respawnAt = performance.now() + 1000 * a.dead;
      if (a.loot) a.loot.owner = null;
      animals.splice(animals.indexOf(a), 1);
    },
    training,
    world,
    scene,
    renderer,
    cam,
    human,
    animals,
    feet,
    mouseDown,
    combat,
    equipment,
    select,
    hudNotice: notice,
    directions: (key, zone) => atlas.directions(key, zone),
    guide: (entry) => atlas.guide(entry),
    stopMoving() {
      auto = false;
    },
  });
  const population = outdoorPopulation({ ...forestOptions, quests, animals, feet });
  const atlas = createAtlas({
    human,
    world,
    quests,
    equipment,
    combat,
    closeOthers() {
      mounts.close();
      training.closeWindows();
      quests.cancel();
      if (!$('sheet').hidden) equipment.key('KeyC');
      if (!$('bag').hidden) equipment.key('KeyB');
      $('controls').hidden = true;
      drag = null;
      buttons.clear();
    },
  });
  const mine = createMine({
    scene,
    sky,
    sun,
    hemi,
    world,
    human,
    combat,
    quests,
    atlas,
    equipment,
    mounts,
    notice,
    grounded: () => grounded,
    save: saveLocation,
    place(q, angle) {
      auto = walking = false;
      select(null);
      combat.stop();
      keys.clear();
      buttons.clear();
      drag = null;
      p.copy(q);
      p.z = world.floor(p.x, p.y, p.z);
      body.rotation.z = view = yaw = angle;
      pitch = 0.24;
      zoom = 7.3;
      vz = 0;
      grounded = true;
      human.shadow.position.copy(p);
    },
    add(kind, rig, q) {
      const a = addAnimal(kind, q.x, q.y, 0, rig);
      a.mesh.position.setZ(world.floor(q.x, q.y, q.z));
      a.home.copy(a.mesh.position);
      a.label.hidden = true;
      combat.initialize(a);
      return a;
    },
    remove(a) {
      if (selected === a) select(null);
      if (combat.enemy === a) combat.stop();
      if (drag?.labelTarget === a) drag = null;
      if (a.loot) a.loot.owner = null;
      animals.splice(animals.indexOf(a), 1);
      a.mixer.stopAllAction();
      a.mixer.uncacheRoot(a.mesh);
      a.mesh.removeFromParent();
      a.mesh.skeleton.dispose();
      a.shadow.removeFromParent();
      a.shadow.geometry.dispose();
      a.label.remove();
    },
  });
  $('toggleMap').onclick = () => (mine.active || mine.passage.shown ? mine.toggle() : atlas.toggle());
  function beginAttack(a) {
    if (human.airborne) return notice('请先降落再攻击');
    if (!combat.alive) return;
    auto = false;
    combat.attack(a);
  }
  function toggleAttack() {
    if (combat.enemy) combat.stop();
    else if (selected) beginAttack(selected);
    else notice('请先选中一个目标');
  }
  function activate(action, alternate = false) {
    if (human.flying) return;
    if (human.airborne && !action.mount) return notice('请先降落再使用技能');
    if (action.mount) mounts.use(action.id);
    else if (action.id === 'attack') toggleAttack();
    else if (combat.use(action, selected, grounded, alternate)) {
      auto = false;
      if (
        (action.role && !action.self && !action.area) ||
        action.weapon ||
        action.shield ||
        action.id === 'charge'
      )
        yaw = body.rotation.z;
    }
  }
  let returning = false;
  function spawn() {
    if (mine.active) return mine.checkpointSpawn();
    mounts.dismount();
    quests.cancel();
    returning = !world.stream.at(-25, 1);
    p.set(-25, 1, world.height(-25, 1));
    view = yaw = body.rotation.z = -0.68;
    pitch = 0.21;
    zoom = 8.5;
    vz = 0;
    grounded = true;
    auto = walking = false;
    select(null);
  }
  function select(a) {
    lastTab = null;
    if (a !== selected || (!a && combat.casting)) combat.stop();
    selected = a;
    $('target').hidden = !a;
    ring.visible = !!a;
  }
  function notice(text) {
    $('notice').innerText = text;
    clearTimeout(notifyTimer);
    notifyTimer = setTimeout(() => ($('notice').innerText = ''), 1700);
  }
  function help() {
    mounts.close();
    $('controls').hidden = !$('controls').hidden;
  }
  $('help').onclick = $('close').onclick = help;
  spawn();
  let lastLocation = '',
    saveTime = 0;
  async function restoreLocation() {
    const saved = human.profile.data.position;
    if (!saved) return;
    const { x, y, z, facing, angle, tilt, distance } = saved;
    if (![x, y, z, facing, angle, tilt, distance].every(Number.isFinite) || Math.abs(z) > 5000) return;
    const point = new V(x, y, z);
    // The entrance shares an ADT with Goldshire, but its WMO can belong
    // to a different tile. Restore the full working set away from spawn.
    if (!world.stream.at(x, y) || Math.hypot(x + 25, y - 1) > 120) {
      document.querySelector('#loading p').textContent = '正在载入上次离开的区域…';
      if (!(await world.stream.restore(point))) {
        spawn();
        return;
      }
    }
    const floor = world.floor(x, y, z);
    if (!Number.isFinite(floor) || Math.abs(floor - z) > 1.5) {
      spawn();
      return;
    }
    p.set(x, y, floor);
    body.rotation.z = yaw = facing;
    view = angle;
    pitch = clamp(tilt, -0.26, 1.25);
    zoom = clamp(distance, 2.4, 19);
  }
  await restoreLocation();
  world.spatial = spatialAudio({game: combat.audio, soundIDs:world.soundIDs, stream: world.stream, footing:world.footing});
  const music = createWorldMusic({ world, human, mine, equipment, notice });
  const climate = environment({ renderer, world, human, mine, scene, cam, sky, sun, hemi, audio: combat.audio });
  const savedVitals = human.profile.data.vitals;
  if (
    savedVitals &&
    Number.isFinite(savedVitals.hp) &&
    savedVitals.hp > 0 &&
    Number.isFinite(savedVitals.power)
  ) {
    human.hp = clamp(savedVitals.hp, 1, human.maxHp);
    human.rage = clamp(savedVitals.power, 0, 100);
  }
  function saveLocation() {
    if (
      mine.active ||
      mine.loading ||
      returning ||
      human.flying ||
      !combat.alive ||
      !grounded ||
      combat.charging ||
      !world.stream.at(p.x, p.y)
    )
      return;
    const value = JSON.stringify({
      x: p.x,
      y: p.y,
      z: p.z,
      facing: yaw,
      angle: view,
      tilt: pitch,
      distance: zoom,
    });
    if (value === lastLocation) return;
    human.profile.write('position', JSON.parse(value));
    lastLocation = value;
  }
  function saveCharacter() {
    saveLocation();
    if (!combat.alive || combat.inCombat || mine.loading || mine.active) return;
    human.profile.write('vitals', { hp: human.hp, power: human.rage });
  }
  $('logout').onclick = async () => {
    if (mine.loading || human.flying || combat.inCombat || !combat.alive || !grounded)
      return notice('请先在地面脱离战斗后再切换角色');
    if (mine.active && !confirm('退出会重置副本现场，确定返回角色选择吗？')) return;
    saveCharacter();
    if (!(await human.profile.flush(true))) return;
    const url = new URL(location.href);
    url.searchParams.delete('test');
    location.replace(url);
  };
  function saveBeforeLeaving() {
    saveCharacter();
    human.profile.flush(true);
  }
  addEventListener('pagehide', saveBeforeLeaving);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) saveBeforeLeaving();
  });
  addEventListener('keydown', (e) => {
    if (e.target === $('mountSearch') || e.target === $('mountType') || e.target === $('mountSourceFilter')) {
      if (!e.isComposing && e.code === 'Escape') mounts.close();
      return;
    }
    if (e.target === $('weatherMode') && e.code !== 'Escape') return;
    if (e.ctrlKey && e.code === 'KeyM' && !e.altKey && !e.metaKey) {
      e.preventDefault();
      if (!e.repeat) music.toggle();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.code;
    if (['Space', 'Tab', 'Home', 'NumpadDivide'].includes(k)) e.preventDefault();
    if (e.repeat) return;
    if (mine.loading || $('mineConfirm').open) return;
    if (mine.active || mine.passage.shown) {
      if (mine.active && k === 'KeyT') return mine.events.use();
      if (mine.active && k === 'Home') return mine.leave();
      if (k === 'KeyM') return mine.toggle();
      if (!$('mineChart').hidden) {
        mine.toggle();
        if (k === 'Escape') return;
      }
    }
    if (k === 'KeyT' && !$('mineGate').hidden) {
      mine.enter();
      return;
    }
    if (k === 'KeyM') {
      atlas.toggle();
      return;
    }
    if (human.flying) {
      if (k === 'Escape') atlas.close();
      if (k === 'KeyH') $('hud').hidden = !$('hud').hidden;
      return;
    }
    if (atlas.isOpen()) {
      if (k === 'Escape') {
        atlas.close();
        return;
      }
      if (['KeyH', 'KeyJ', 'KeyN', 'KeyP', 'KeyL', 'KeyC', 'KeyB', 'Slash', 'Home'].includes(k))
        atlas.close();
    }
    keys.add(k);
    if (k === 'Escape') {
      if (!$('controls').hidden) help();
      else if (!$('resetPrompt').hidden) $('cancelReset').click();
      else if (!mounts.close() && !training.closeWindows() && !quests.cancel() && !equipment.key(k))
        select(null);
      auto = false;
    }
    if (k === 'KeyZ' && mounts.current) return mounts.special();
    if (k === 'KeyJ' || (e.shiftKey && k === 'KeyP')) {
      mounts.toggle();
      return;
    }
    if (['KeyC', 'KeyN', 'KeyP', 'KeyB'].includes(k)) mounts.close();
    if (k === 'KeyN') training.talents.toggle();
    if (k === 'KeyP') training.toggleBook();
    if (k === 'KeyL') $('toggleTracker').click();
    if (k === 'KeyC' || k === 'KeyB') {
      if (k === 'KeyC') {
        training.closeWindows();
        quests.cancel();
      }
      equipment.key(k);
      return;
    }
    if (k === 'KeyH') $('hud').hidden = !$('hud').hidden;
    if (k === 'Slash') help();
    if (!combat.alive) return;
    const slot = /^(Digit|Numpad)[0-9]$/.test(k)
      ? Number(k.at(-1)) || 10
      : k === 'Minus'
        ? 11
        : k === 'Equal'
          ? 12
          : k === 'KeyG'
            ? 13
            : 0;
    const skill = slot && combat.bar.at(slot);
    if (skill) activate(skill, e.shiftKey);
    if (k === 'KeyF') toggleAttack();
    if (k === 'Home') {
      spawn();
      // Don't resume the previous city if the page closes during the return.
      lastLocation = '';
      human.profile.write('position', null);
    }
    if (k === 'KeyW' || k === 'KeyS') auto = false;
    if (k === 'KeyR' || k === 'NumLock') {
      auto = !auto;
      notice(auto ? '自动跑步' : '已停止自动跑步');
    }
    if (k === 'KeyV' || k === 'NumpadDivide') {
      walking = !walking;
      notice(walking ? '步行' : '跑步');
    }
    if (k === 'Space' && mounts.current?.airSpeed && !human.airborne && !combat.inCombat) {
      if (world.shelter(p).covered) return notice('请到露天区域起飞');
      saveLocation();
      if (mounts.pilot.start()) {
        quests.cancel();
        mounts.close();
        select(null);
        grounded = false;
        vz = 0;
        zoom = Math.max(zoom, 11);
      }
      return;
    }
    if (k === 'Space' && grounded && !human.stunned && !combat.charging) {
      vz = 7.6;
      grounded = false;
    }
    if (k === 'Tab') {
      const now = performance.now(),
        facing = body.rotation.z;
      const cycling =
        lastTab && now - lastTab.time < 1500 && Math.cos(facing - lastTab.facing) > Math.cos(Math.PI / 12);
      select(combat.tabTarget(cycling ? selected : null));
      if (selected) {
        lastTab = { time: now, facing };
        if ($('notice').innerText === '前方没有可选目标') notice('');
      } else notice('前方没有可选目标');
    }
  });
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('blur', () => {
    keys.clear();
    buttons.clear();
    auto = false;
    drag = null;
  });
  canvas.oncontextmenu = (e) => e.preventDefault();
  canvas.onmousedown = (e) => mouseDown(e, null);
  function mouseDown(e, labelTarget) {
    buttons.add(e.button);
    drag = { x: e.clientX, y: e.clientY, d: buttons.size > 1 ? 5 : 0, labelTarget };
    if (!human.flying && e.button === 2) body.rotation.z = yaw = view;
  }
  addEventListener('mousemove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y;
    drag.d += Math.abs(dx) + Math.abs(dy);
    drag.x = e.clientX;
    drag.y = e.clientY;
    view -= dx * 0.006;
    pitch = clamp(pitch + dy * 0.005, -0.26, 1.25);
    if (!human.flying && buttons.has(2)) body.rotation.z = yaw = view;
  });
  addEventListener('mouseup', (e) => {
    if (!human.flying && drag && drag.d < 5 && (e.button === 0 || e.button === 2)) {
      ray.setFromCamera({ x: (e.clientX / innerWidth) * 2 - 1, y: 1 - (e.clientY / innerHeight) * 2 }, cam);
      let hit = drag.labelTarget,
        best = hit ? 0 : 50;
      for (const a of animals) {
        // Usable click volume even for a rabbit or sparsely skinned limbs.
        if (!a.mesh.visible) continue;
        const center = a.mesh.position.clone();
        center.z += a.dead ? 0.2 : a.h * 0.48;
        const point = ray.ray.intersectSphere(new T.Sphere(center, Math.max(0.5, a.h * 0.58)), new V());
        if (!point) continue;
        const distance = cam.position.distanceTo(point);
        if (distance < best && !world.hit(cam.position, ray.ray.direction, distance)) {
          best = distance;
          hit = a;
        }
      }
      if (e.button === 2 && !drag.labelTarget && mine.events?.pick(ray.ray, best)) {
        buttons.delete(e.button);
        drag = null;
        return;
      }
      if (e.button === 2 && !drag.labelTarget) hit = quests.pick(ray.ray, best) ?? hit;
      if (hit?.isNPC) {
        if (e.button === 2) quests.talk(hit);
        buttons.delete(e.button);
        drag = null;
        return;
      }
      if (hit || e.button === 0) select(hit);
      if (human.airborne && e.button === 2) hit = null;
      if (hit && e.button === 2) {
        if (hit.dead && hit.kind === 'hogger') notice('霍格已被击败，返回巡查官莱娜处领取职业套装');
        else if (hit.dead) equipment.collect(hit.loot);
        else beginAttack(hit);
      }
    }
    buttons.delete(e.button);
    if (!buttons.size) drag = null;
  });
  canvas.onwheel = (e) => {
    zoom = clamp(zoom + e.deltaY * 0.012, 2.4, 19);
  };
  function stepPlayer(dt) {
    if (!combat.alive || (human.stunned && grounded)) {
      auto = false;
      combat.player(dt, 0, false);
      human.shadow.position.copy(p);
      human.shadow.position.z += 0.04;
      return;
    }
    const key = (k) => +keys.has('Key' + k),
      turn = key('A') - key('D');
    const strafe = key('Q') - key('E') + (buttons.has(2) ? turn : 0);
    if (!buttons.has(2)) {
      yaw += turn * dt * 2.65;
      if (!buttons.has(0)) view += turn * dt * 2.65;
    }
    const fwd = key('S') ? -1 : +(key('W') || auto || (buttons.has(2) && buttons.has(0)));
    if (human.airborne) {
      if (!drag && (fwd || strafe))
        view += Math.atan2(Math.sin(yaw - view), Math.cos(yaw - view)) * (1 - Math.exp(-dt * 4));
      combatPitch = 0;
      mounts.pilot.move(dt, yaw, fwd, strafe, +keys.has('Space') - key('X'), buttons.has(2) ? pitch : 0);
      grounded = !human.airborne;
      mounts.update(dt, 0);
      combat.player(dt, 0, grounded);
      if (grounded) {
        auto = false;
        human.shadow.position.copy(p);
        human.shadow.position.z += 0.045;
        saveLocation();
      }
      return;
    }
    const moving = !!(fwd || strafe) && !combat.charging;
    const manual = moving || turn || buttons.has(2);
    const follow = quests.steer(dt, manual, grounded) ?? combat.steer(dt, manual, grounded);
    if (follow) yaw = follow.yaw;
    if ((moving || follow) && !drag) {
      const offset = follow && !follow.running ? (follow.talking ? 0.72 : 0.67) : 0;
      const delta = yaw - view + offset;
      view += Math.atan2(Math.sin(delta), Math.cos(delta)) * (1 - Math.exp(-dt * 4));
    }
    combatPitch +=
      ((follow && !follow.running ? (follow.talking ? 0.08 : 0.22) : 0) - combatPitch) *
      (1 - Math.exp(-dt * 4));
    const speed =
      ((walking ? 2.5 : fwd < 0 ? 4.3 : 6.94) * mounts.speed * (human.slow ? 0.55 : 1) * dt) /
      Math.max(1, Math.hypot(fwd, strafe));
    const dx = (Math.cos(yaw) * fwd - Math.sin(yaw) * strafe) * speed,
      dy = (Math.sin(yaw) * fwd + Math.cos(yaw) * strafe) * speed;
    const status = $('streamStatus');
    status.hidden = true;
    if (moving) {
      // Keep each mounted collision probe within the step-up allowance even at low FPS.
      const steps = Math.ceil(Math.hypot(dx, dy) / 0.48);
      for (let i = 0; i < steps; i++) {
        const x = dx / steps,
          y = dy / steps;
        if (!world.move(p, x, y)) {
          if (!world.stream.at(p.x + x, p.y + y)) {
            status.textContent = world.stream.missing(p.x + x, p.y + y);
            status.hidden = false;
          }
          world.move(p, x, 0);
          world.move(p, 0, y);
        }
        if (grounded && i + 1 < steps) p.z = Math.max(p.z, world.floor(p.x, p.y, p.z));
      }
    }
    const floor = world.floor(p.x, p.y, p.z);
    vz -= 19.3 * dt;
    p.z += vz * dt;
    if (p.z <= floor || (grounded && p.z - floor < 0.5)) {
      p.z = floor;
      vz = 0;
      grounded = true;
    } else grounded = false;
    body.rotation.z = yaw + (strafe ? Math.atan2(strafe, Math.abs(fwd) || 0.65) * (fwd < 0 ? -1 : 1) : 0);
    const base = !grounded
      ? vz > 4
        ? 37
        : vz < -5
          ? 39
          : 38
      : follow?.running
        ? 5
        : !moving
          ? 0
          : fwd < 0
            ? 13
            : walking
              ? 4
              : 5;
    mounts.update(dt, base);
    combat.player(dt, base, grounded);
    human.shadow.position.set(p.x, p.y, floor + 0.045);
  }
  function wander(a, dt) {
    const q = a.mesh.position,
      dist = q.distanceTo(p);
    a.timer -= dt;
    a.panic -= dt;
    if (!a.west && dist < 3 && a.panic <= 0 && combat.alive) {
      a.panic = 1.6;
      a.timer = 0;
      a.dest = q.clone().addScaledVector(q.clone().sub(p).setZ(0).normalize(), 7);
    } else if (!a.dest && a.timer <= 0) {
      const theta = Math.random() * Math.PI * 2,
        r = 2 + Math.random() * 4;
      a.dest = a.home.clone().add(new V(Math.cos(theta) * r, Math.sin(theta) * r, 0));
    }
    if (a.dest) {
      const dir = a.dest.clone().sub(q).setZ(0),
        len = dir.length();
      const angle = Math.atan2(dir.y, dir.x) - a.mesh.rotation.z;
      const delta = Math.atan2(Math.sin(angle), Math.cos(angle));
      a.mesh.rotation.z += clamp(delta, -5 * dt, 5 * dt);
      const speed = Math.min(len, (a.panic > 0 ? 6.9 : a.kind === 'sheep' ? 1.1 : 2.5) * a.scale * dt);
      if (
        len < 0.25 ||
        (Math.abs(delta) < 0.6 &&
          !world.move(q, Math.cos(a.mesh.rotation.z) * speed, Math.sin(a.mesh.rotation.z) * speed))
      ) {
        a.dest = null;
        a.timer = 1 + Math.random() * 3;
      }
    }
    q.z = world.floor(q.x, q.y, q.z);
    a.play(a.dest ? (a.panic > 0 ? 5 : 4) : 0);
    a.mixer.update(dt);
  }
  function stepAnimal(a, dt) {
    if (a.west || a.dungeon || a.forest) {
      const far = a.mesh.position.distanceToSquared(p) > 42 ** 2;
      if (a.mesh.castShadow === far)
        a.mesh.traverse((child) => {
          if (child.isMesh) child.castShadow = !far;
        });
      a.shadow.visible = !far;
      if (far && !a.hostile && !a.returning && a !== selected) {
        a.label.hidden = true;
        a.elapsed = (a.elapsed ?? 0) + dt;
        if (a.elapsed < 0.12) return;
      }
      if (a.elapsed) {
        dt += a.elapsed;
        a.elapsed = 0;
      }
    }
    if (!combat.mob(a, dt)) {
      if (a.mineSite) workKobold(a, dt, combat.audio, a.mesh.position.distanceTo(p), world);
      else if (a.tunnel) work(a, dt, combat.audio, a.mesh.position.distanceTo(p), world);
      else if (a.database) population.wander(a, dt);
      else wander(a, dt);
    }
    const q = a.mesh.position,
      dist = q.distanceTo(p);
    a.shadow.position.copy(q);
    a.shadow.position.z += 0.045;
    const pos = q.clone();
    pos.z += a.dead ? 0.5 : a.h + 0.15;
    const line = pos.clone().sub(cam.position),
      range = line.length();
    pos.project(cam);
    a.label.hidden =
      pos.z > 1 || pos.z < 0 || dist > 32 || !!world.hit(cam.position, line.normalize(), range);
    a.label.classList.toggle('hostile', a.hostile || a.west || a.aggressive || !!a.dungeon);
    a.label.classList.toggle('fallen', !!a.dead);
    a.label.classList.toggle('objective', !a.dead && a.objective);
    a.health.hidden = !a.boss && a !== selected && !a.hostile;
    a.health.style.setProperty('--hp', (100 * a.hp) / a.maxHp + '%');
    a.label.style.left = (pos.x + 1) * 50 + '%';
    a.label.style.top = (1 - pos.y) * 50 + '%';
    if (a === selected) {
      ring.position.copy(a.shadow.position);
      // Drape the target ring over ADT slopes while leaving it flat on building floors.
      const radius = a.h * 0.65,
        vertices = ring.geometry.attributes.position;
      ring.scale.set(radius, radius, 1);
      const outside = Math.abs(world.height(q.x, q.y) - q.z) < 0.07;
      for (let i = 0; i < vertices.count; i++) {
        const z = outside
          ? world.height(q.x + vertices.getX(i) * radius, q.y + vertices.getY(i) * radius) - q.z
          : 0;
        vertices.setZ(i, z);
      }
      vertices.needsUpdate = true;
      ring.material.color.setHex(a.dead ? 0xbebebe : a.hostile ? 0xff4533 : 0xffd34e);
    }
  }
  function camera() {
    const focus = p.clone();
    focus.z += (human.mount && human.mount.mode !== 'form' ? 2.35 : 1.45) + (human.height - 2.1) * 0.65;
    const elevation = Math.min(1.28, pitch + combatPitch);
    const v = new V(
      -Math.cos(view) * Math.cos(elevation),
      -Math.sin(view) * Math.cos(elevation),
      Math.sin(elevation),
    );
    let d = Math.min(zoom, (world.hit(focus, v, zoom)?.distance ?? zoom + 0.22) - 0.22);
    // The ADT still has height samples above underground rooms, including
    // cells cut out of the rendered terrain. The WMO ray handles those rooms.
    const below = mine.active || world.inCave || focus.z < world.height(focus.x, focus.y);
    for (let i = 0.5; !below && i <= d; i += 0.4) {
      const x = focus.x + i * v.x,
        y = focus.y + i * v.y;
      if (!world.height.cut(x, y) && focus.z + i * v.z < world.height(x, y) + 0.24) {
        d = i - 0.3;
        break;
      }
    }
    // A tight wall can push the camera inside the player's cape or mount.
    const visible = d > (human.mount ? 1.9 : mine.passage.shown || world.inCave ? 1.85 : 1.05);
    body.visible = visible && human.mount?.mode !== 'form';
    if (human.gearGroup) human.gearGroup.visible = body.visible;
    if (mounts.activeRig) mounts.activeRig.mesh.visible = visible;
    if (human.flying) flights.bird.mesh.visible = visible;
    cam.position.copy(focus).addScaledVector(v, Math.max(0.04, d));
    cam.lookAt(focus);
    cam.updateMatrixWorld();
    sky.position.copy(cam.position);
    sun.target.position.copy(p).round();
  }
  let last = performance.now();
  let sampleStart = last,
    frames = 0;
  function frame(now) {
    const dt = clamp((now - last) / 1000, 0.001, 0.065);
    last = now;
    if (mine.loading) {
      world.warmFrame(false);
      mine.ready();
      requestAnimationFrame(frame);
      return;
    }
    world.stream.update(p, flights.forecast() ?? mounts.pilot.predict());
    if (returning) {
      if (!world.stream.at(p.x, p.y)) {
        world.warmFrame(false);
        $('streamStatus').hidden = false;
        $('streamStatus').textContent = world.stream.missing(p.x, p.y);
        requestAnimationFrame(frame);
        return;
      }
      p.z = world.height(p.x, p.y);
      returning = false;
    }
    elwynn.update(dt);
    kobolds.update(dt);
    population.update(dt, mine.active || mine.passage.shown);
    combat.tick(dt);
    const fallen = animals.find((a) => a.expired);
    if (fallen) {
      if (selected === fallen) select(null);
      scene.remove(fallen.mesh, fallen.shadow);
      fallen.label.remove();
      animals.splice(animals.indexOf(fallen), 1);
    }
    if (human.flying) {
      const facing = flights.update(dt);
      if (facing !== null) {
        yaw = facing;
        if (!drag)
          view += Math.atan2(Math.sin(yaw - view), Math.cos(yaw - view)) * (1 - Math.exp(-dt * 3.2));
      }
    } else {
      stepPlayer(dt);
      flights.update(dt);
    }
    if (now >= saveTime) {
      saveCharacter();
      saveTime = now + 2000;
    }
    camera();
    world.update(dt, cam);
    world.horizon.update(dt, cam, human.airborne ? p.z - world.height(p.x, p.y) : 0);
    mine.update(dt);
    climate.update(dt, now);
    music.update(now);
    for (const a of animals) {
      const near =
        (!a.forest || !!a.mineSite === !!world.inCave) &&
        (a.mesh.position.distanceToSquared(p) < 210 ** 2 || a.hostile || a.returning);
      if (!near && a.forest) {
        if (selected === a) select(null);
        if (combat.enemy === a) combat.stop();
        if (a.hostile || a.returning) combat.mob(a, dt);
      }
      a.mesh.visible = a.shadow.visible = near;
      if (near) stepAnimal(a, dt);
      else a.label.hidden = true;
    }
    combat.display(dt, selected);
    equipment.update(dt);
    if (!mine.active && !mine.passage.shown) atlas.update();
    quests.update(dt);
    const room = climate.state;
    world.spatial.update(cam, p, [animals, quests.npcs], {
      world,
      enclosure: mine.active || mine.passage.shown || world.inCave ? 'mine'
        : room.area === 'inn' ? 'inn' : room.hall ? 'hall' : room.covered ? 'room' : 'outside',
      onFoot: grounded && !human.mount && !human.flying && !human.airborne && combat.alive,
    });
    if (mine.active || mine.passage.shown) mine.draw(map, false);
    else drawMap(p, yaw, animals, selected, quests, world.stream);
    const [col, row] = world.stream.address(p.x, p.y);
    const zone = mine.active
      ? mine.room
      : mine.passage.shown
        ? mine.passage.room
        : (world.atlas.areas[world.stream.area(p.x, p.y)]?.[0] ?? '艾泽拉斯 ' + col + ' · ' + row);
    const title = document.querySelector('#compass span');
    if (title.textContent !== zone) title.textContent = zone;
    world.updateActors(dt, cam);
    world.warmFrame(true);
    renderer.render(scene, cam);
    climate.draw();
    frames++;
    if (now - sampleStart >= 500) {
      $('fps').textContent = Math.round((1000 * frames) / (now - sampleStart)) + ' FPS';
      frames = 0;
      sampleStart = now;
    }
    requestAnimationFrame(frame);
  }
  if (new URLSearchParams(location.search).has('test'))
    window.demo = {
      world,
      human,
      animals,
      elwynn,
      population,
      kobolds,
      renderer,
      cam,
      scene,
      sky,
      spawn,
      combat,
      equipment,
      quests,
      mounts,
      flights,
      mine,
      music,
      climate,
    };
  $('loading').remove();
  $('hud').hidden = false;
  frame(performance.now());
}
start().catch((e) => {
  console.error(e);
  document.querySelector('#loading p').textContent = e.message;
});
