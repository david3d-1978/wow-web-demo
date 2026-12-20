import * as T from '/three/three.module.js';
import { roster, spawns } from './mine-roster.js';
import { mineEvents, localPoint } from './mine-events.js';
import { barn, portal, returnPoint, hideout } from './hideout.js';

const $ = (id) => document.getElementById(id);
const V = T.Vector3;
// Local navigation samples in the interior WMO, north / west / elevation.
// Keep the elevation to distinguish overlapping foundry ramps and ship decks.
const route = [
  [271.8, -132.3, 31.3],
  [277.2, -126.9, 31.1],
  [277.2, -122.4, 29.4],
  [277.2, -117.4, 29.2],
  [277.2, -108.9, 25.2],
  [277.2, -104.4, 25.7],
  [277.2, -93.6, 24.3],
  [277.7, -80.5, 25.25],
  [276.8, -78.7, 24.5],
  [276.8, -62.1, 28.2],
  [276.8, -56.7, 27.9],
  [275.4, -54.9, 28.1],
  [275.4, -43.2, 28.1],
  [272.7, -40, 28.1],
  [272.7, -37.3, 28.2],
  [266.9, -31.5, 29.4],
  [254.7, -19.3, 29.7],
  [252, -16.2, 28.9],
  [251.6, 5.4, 26.5],
  [250.2, 6.8, 26.5],
  [249.3, 11.7, 27.2],
  [244.8, 16.2, 28.1],
  [231.8, 28.8, 25],
  [212, 29.3, 24.5],
  [204.4, 37.4, 24.58],
  [171, 37.4, 24.2],
  [167.4, 40.1, 24.2],
  [153.5, 40.5, 23.2],
  [147.6, 46.4, 23.8],
  [147.6, 52.2, 22.3],
  [151.2, 56.7, 20.6],
  [162.11, 64.79, 19.38],
  [162.5, 71.6, 18.6],
  [162.5, 88.7, 19.4],
  [159.3, 91.8, 19.4],
  [159.3, 94.1, 19.2],
  [159.8, 98.1, 19.6],
  [165.2, 103.5, 19.6],
  [165.2, 114.3, 19.4],
  [154.21, 126.71, 19.5],
  [147.2, 126.5, 19.5],
  [144.9, 128.3, 19.4],
  [120.6, 128.3, 19.2],
  [113.9, 135, 19.6],
  [98.1, 135.5, 19.6],
  [92.3, 140.9, 19.2],
  [75.6, 140.9, 18.6],
  [73.8, 142.7, 18.4],
  [65.7, 143.1, 17.6],
  [58.1, 143.1, 18.4],
  [52.7, 137.7, 18],
  [52.2, 133.7, 17.84],
  [54.5, 126.9, 20.3],
  [57.2, 123.3, 21.1],
  [66.6, 113.9, 20.1],
  [67.1, 102.6, 21.3],
  [71.6, 98.1, 21.3],
  [71.6, 84.6, 21.3],
  [73.4, 82.8, 21.4],
  [73.4, 79.2, 21.4],
  [92.3, 60.3, 21.4],
  [92.7, 43.2, 21.4],
  [92.3, 41, 21.4],
  [82.8, 31.5, 21.4],
  [80.1, 28.8, 19.9],
  [77.4, 27.5, 18.5],
  [62.1, 27.9, 11.8],
  [49.1, 40.5, 3.8],
  [49.1, 59.4, -4.6],
  [54.9, 65.7, -8.4],
  [57.6, 65.3, -8.9],
  [62.1, 60.8, -8.9],
  [62.6, 54.5, -8.9],
  [64.8, 51.8, -8.9],
  [65.3, 41.9, -8.9],
  [70.7, 34.7, -8.9],
  [70.7, 30.6, -8.9],
  [69.8, 27.9, -10.5],
  [69.8, 1.8, -10.5],
  [67.1, -0.9, -10.5],
  [68.1, -15.7, -11.57],
  [61.2, -21.1, -11],
  [55.8, -24.3, -13.3],
  [40.5, -24.7, -16.4],
  [28.4, -24.7, -16.7],
  [17.81, -36.21, -17],
  [6.3, -46.3, -21.6],
  [-1.8, -46.3, -22.8],
  [-10.8, -54.9, -22.4],
  [-27.9, -59.4, -22.4],
  [-40, -59.8, -21.6],
  [-41.8, -61.6, -21.4],
  [-59.8, -61.6, -21.1],
  [-63.9, -65.7, -21.2],
  [-65.7, -65.7, -21.3],
  [-72.4, -72.4, -21],
  [-73.3, -81.9, -21],
  [-75.1, -83.7, -21.2],
  [-76, -88.2, -21.7],
  [-76, -104.8, -20.5],
  [-76, -125.1, -21.3],
  [-76.9, -127.3, -21.5],
  [-97.2, -147.6, -20.7],
  [-102.1, -152.1, -20.9],
  [-103.9, -152.1, -20.9],
  [-126, -151.1, -19.4],
  [-128.2, -152.1, -19.1],
  [-130.9, -149.4, -17.4],
  [-141.3, -136.8, -10.3],
  [-141.7, -134.5, -10],
  [-141.8, -130, -10.66],
  [-133.6, -122.4, -11],
  [-131.8, -114.3, -11.3],
  [-132.3, -72.4, -12.6],
  [-135.4, -68.8, -12.6],
  [-136.3, -55.3, -12.9],
  [-136.3, -50.4, -12.6],
  [-133.25, -49.55, -11.51],
  [-129.6, -54, -8.5],
  [-127.3, -58.5, -7.6],
  [-127.3, -62.1, -7.6],
  [-125.5, -64.3, -6.6],
  [-125.5, -69.3, -3.9],
  [-126.9, -70.6, -3.4],
  [-128.2, -70.6, -3.1],
  [-141.3, -57.6, -1.8],
  [-144.4, -57.6, -1.3],
  [-148, -60.7, 1],
  [-145.8, -75.6, 8.1],
  [-145.61, -92.91, 9.23],
  [-139, -98.5, 9.3],
  [-139.5, -109.8, 9],
  [-144.4, -114.7, 9.5],
  [-147.6, -114.7, 10.6],
  [-151.2, -111.6, 12.9],
  [-156.6, -106.2, 12.4],
  [-156.6, -102.1, 12],
  [-166, -92.7, 11.1],
  [-166, -76, 9.7],
].map(([x, y, z]) => new V(x + 5000, y + 5000, z));
const rooms = [
  [0, '死亡矿井'],
  [22, '迪菲亚岗哨'],
  [37, '伐木场'],
  [57, '地精熔炉'],
  [78, '下层矿道'],
  [90, '铁甲湾'],
  [105, '登船跳板'],
  [128, '战舰上层'],
];
const checkpoints = [0, 19, 36, 56, 78, 89, 104, 118];
const arrows = '↑↖←↙↓↘→↗';
const legs = route.slice(1).map((end, i) => new T.Line3(route[i], end));
const closest = new V(),
  lead = new V();
// Project onto the route in 3D. The upper deck passes directly over the
// gangway, so a closest point on the flattened chart can point backwards.
function direction(p) {
  let best = Infinity,
    nearest = 0;
  for (let i = 0; i < legs.length; i++) {
    legs[i].closestPointToPoint(p, true, closest);
    const d = closest.distanceToSquared(p);
    if (d < best) {
      best = d;
      nearest = i;
      lead.copy(closest);
    }
  }
  const index =
    lead.distanceToSquared(legs[nearest].end) < lead.distanceToSquared(legs[nearest].start)
      ? nearest + 1
      : nearest;
  let ahead = 5;
  for (let i = nearest; i < legs.length - 1; i++) {
    const next = legs[i].end,
      step = lead.distanceTo(next);
    if (ahead < step) {
      lead.lerp(next, ahead / step);
      break;
    }
    lead.copy(next);
    ahead -= step;
  }
  return { nearest: index, best };
}

export function createMine({
  world,
  scene,
  sky,
  sun,
  hemi,
  human,
  combat,
  equipment,
  mounts,
  quests,
  atlas,
  save,
  place,
  add,
  remove,
  notice,
  grounded,
}) {
  const { stream } = world,
    p = human.mesh.position,
    { audio } = combat;
  const outside = { fog: scene.fog, background: scene.background };
  const passage = hideout({ world, human, quests, scene, sun, hemi, sky, atlas, combat });
  let armed = false;
  let layer = 0;
  let loading = false,
    leaving = false,
    active = false,
    cleared = false,
    encounters = [],
    events = null,
    checkpoint = 0,
    room = 0,
    tick = 0;
  const gate = $('mineGate'),
    panel = $('minePanel'),
    chart = $('mineChart'),
    load = $('mineLoading');
  function nearDoor() {
    return p.distanceTo(portal) < 5 && !human.flying && !human.airborne;
  }
  function inSilo() {
    return (
      !active &&
      !loading &&
      !human.flying &&
      !human.airborne &&
      combat.alive &&
      Math.hypot(p.x + 1644, p.y - 1432) < 22 &&
      world.height.cut(p.x, p.y) &&
      p.z < world.height(p.x, p.y) + 2
    );
  }
  $('siloExit').onclick = () => {
    if (!inSilo()) return;
    if (combat.inCombat) return notice('请先脱离战斗');
    if (!stream.at(barn.x, barn.y)) return notice('正在加载谷仓入口');
    closeWindows();
    mounts.dismount();
    place(barn, Math.PI);
    save();
    notice('已返回月溪镇谷仓门前');
  };
  function closeWindows() {
    quests.cancel();
    mounts.close();
    atlas.close();
    for (const [id, key] of [
      ['bag', 'KeyB'],
      ['sheet', 'KeyC'],
    ])
      if (!$(id).hidden) equipment.key(key);
    $('controls').hidden = true;
    $('landmarkGuide').click();
    chart.hidden = true;
  }
  function checkpointSpawn() {
    const q = route[checkpoint],
      next = route[checkpoint + 1];
    place(q, Math.atan2(next.y - q.y, next.x - q.x));
  }
  function transition(text) {
    loading = true;
    closeWindows();
    load.hidden = false;
    load.querySelector('span').textContent = text;
    load.querySelector('progress').value = 0;
  }
  function encounter([index, kind, xyz, prerequisite]) {
    return { index, kind, prerequisite, at: xyz ? localPoint(xyz) : route[index], dead: false };
  }
  function alarm() {
    const e = encounters.find((e) => e.prerequisite === 'blast');
    e.at = route[89];
    spawn(e);
    combat.provoke(e.actor);
    notice('大门已炸开！迪菲亚海盗赶来增援');
  }
  function spawn(e) {
    const def = roster[e.kind];
    const rig = stream.instance.actor(def?.rig ?? e.kind);
    rig.kind = e.kind;
    const a = (e.actor = add(e.kind, rig, e.at));
    a.dungeon = e;
    a.voice = def?.voice ?? 'rogue';
    a.boss = !!def?.boss;
    a.skill = def?.skill;
    a.ranged = ['evoker', 'wizard', 'squall', 'engineer', 'gilnid', 'greenskin', 'cookie'].includes(e.kind);
    if (def?.rig === 'goblin') {
      const weapon =
        e.kind === 'greenskin'
          ? 'harpoon'
          : ['gilnid', 'shipbuilder', 'smelter'].includes(e.kind)
            ? 'maul'
            : 'axe';
      for (const { piece, item } of a.mounts) piece.visible = item === weapon;
    }
    if (a.boss) a.label.classList.add('elite');
    if (e.kind === 'smite') {
      a.chest = events.chest;
      a.changeWeapons = (phase) => {
        a.phase = phase;
        for (const { piece, item } of a.mounts)
          piece.visible = item === 'hammer' ? phase === 2 : item === 'axe' ? phase < 2 : phase === 1;
        a.period = [2.15, 1.25, 2.55][phase];
        a.power = [14, 11, 23][phase];
        a.weapon = ['单斧', '双斧', '重锤'][phase];
      };
      a.onReset = () => {
        a.swap = null;
        a.changeWeapons(0);
        a.chest.trigger(146);
      };
      a.changeWeapons(0);
    }
    a.mesh.rotation.z = Math.atan2(route[e.index - 1].y - e.at.y, route[e.index - 1].x - e.at.x);
    if (e.kind === 'edwin') {
      a.summon = () => {
        for (const index of [135, 138]) {
          const guard = { ...encounter([index, 'blackguard']), summoned: true };
          encounters.push(guard);
          spawn(guard);
          combat.provoke(guard.actor);
        }
      };
      a.onReset = () => {
        for (const g of encounters) if (g.summoned) g.dismiss = true;
      };
    }
  }
  function release(e) {
    if (!e.actor) return;
    remove(e.actor);
    e.actor = null;
  }
  async function enter() {
    if (active || loading || !nearDoor() || !combat.alive) return;
    if (equipment.state.level < 10) return notice('死亡矿井需要达到 10 级');
    if (!grounded() || combat.inCombat || combat.guarding) return notice('请在地面脱战后进入');
    mounts.dismount();
    save();
    armed = false;
    audio.play('portal', 0.6);
    transition('正在进入死亡矿井…');
    try {
      const tile = await stream.enterMine((n) => (load.querySelector('progress').value = n));
      passage.close();
      audio.attach(tile.audio);
      active = true;
      encounters = spawns.map(encounter);
      events = mineEvents({ world, scene, human, combat, notice, alarm });
      layer = checkpoint = room = tick = 0;
      cleared = false;
      checkpointSpawn();
      scene.background = new T.Color(0x141315);
      scene.fog = new T.Fog(0x171519, 40, 122);
      sky.visible = false;
      $('hud').classList.add('insideMine');
      panel.hidden = false;
      gate.hidden = true;
      audio.play('mineDoor');
      notice('死亡矿井　·　按 M 查看行进路线');
    } catch (error) {
      console.warn('死亡矿井加载失败', error);
      if (stream.instance) teardown();
      notice('副本资源加载失败，请稍后重试');
    } finally {
      loading = false;
      load.hidden = true;
    }
  }
  function teardown() {
    for (const e of encounters) release(e);
    encounters = [];
    events?.dispose();
    events = null;
    audio.detach(stream.instance.audio);
    stream.leaveMine();
    Object.assign(scene, outside);
    sky.visible = true;
    active = cleared = false;
    panel.hidden = chart.hidden = true;
    $('hud').classList.remove('insideMine');
  }
  function leave() {
    if (!active || loading || !combat.alive) return;
    if (combat.inCombat) return notice('战斗结束后才能离开');
    if ([...equipment.pending].some((d) => d.dungeon && d.boss) && !$('mineConfirm').open) {
      $('mineConfirm').showModal();
      return;
    }
    $('mineConfirm').close();
    transition('正在返回迪菲亚矿道…');
    leaving = true;
    teardown();
    place(returnPoint, -1.9);
    stream.update(p);
  }
  gate.onclick = enter;
  $('mineExit').onclick = leave;
  $('mineStay').onclick = () => $('mineConfirm').close();
  $('mineAbandon').onclick = leave;
  $('mineClose').onclick = () => (chart.hidden = true);
  $('mineUpper').onclick = () => {
    layer = 0;
    drawChart();
  };
  $('mineLower').onclick = () => {
    layer = 1;
    drawChart();
  };
  function toggle() {
    if (passage.shown) {
      chart.hidden = !chart.hidden;
      if (!chart.hidden) passage.draw($('mineCanvas').getContext('2d'), true);
      return;
    }
    layer = room >= 4 || p.z < 3 ? 1 : 0;
    chart.hidden = !chart.hidden;
    if (!chart.hidden) drawChart();
  }
  function killed(a) {
    const e = a.dungeon;
    e.dead = true;
    e.corpse = 20;
    events.unlock(a.kind);
    if (a.kind === 'shredder') {
      const pilot = encounters.find((b) => b.kind === 'sneed');
      pilot.at = a.mesh.position.clone();
      spawn(pilot);
      combat.provoke(pilot.actor);
      world.spell('thunder', a, 0.8, 0.45);
    }
    if (a.kind === 'edwin') {
      cleared = true;
      for (const g of encounters) if (g.summoned) g.dismiss = true;
    }
  }
  function update(dt) {
    if (!active) {
      passage.update(dt);
      if (passage.shown && mounts.current && !human.airborne) mounts.dismount();
      $('siloExit').hidden = !inSilo();
      gate.hidden = !nearDoor() || !combat.alive || !grounded() || !stream.at(p.x, p.y);
      if (p.distanceToSquared(portal) > 6 ** 2) armed = true;
      if (!gate.hidden) {
        gate.textContent = equipment.state.level < 10 ? '死亡矿井　·　需要 10 级' : '进入死亡矿井　 T';
        if (
          armed &&
          p.distanceTo(portal) < 2.35 &&
          equipment.state.level >= 10 &&
          !combat.inCombat &&
          !combat.guarding
        )
          enter();
      }
      return;
    }
    events.update(dt);
    if ((tick -= dt) > 0) return;
    tick = 0.1;
    const { best, nearest } = direction(p);
    const locked = events.gates.find((g) => g.detach);
    if (combat.alive && !combat.inCombat && best < 110 && (!locked || nearest < locked.index)) {
      for (const i of checkpoints) if (i <= nearest && i > checkpoint) checkpoint = i;
    }
    room = rooms.findLastIndex(([i]) => nearest >= i);
    let budget = 2;
    for (const e of encounters) {
      if (e.dismiss) {
        release(e);
        continue;
      }
      const d2 = e.at.distanceToSquared(p);
      if (e.actor) {
        if (d2 > 86 ** 2 || (e.dead && (e.corpse -= 0.1) <= 0 && !e.actor.loot)) release(e);
      } else if (
        !e.dead &&
        (!e.prerequisite || (events.done.has(e.prerequisite) && (e.prerequisite !== 'blast' || !locked))) &&
        d2 < 65 ** 2 &&
        budget > 0
      ) {
        spawn(e);
        budget--;
      }
    }
    encounters = encounters.filter((e) => !e.dismiss);
    const objective = events.objective(lead, nearest);
    const angle = Math.atan2(lead.y - p.y, lead.x - p.x) - human.mesh.rotation.z;
    const arrow = arrows[(Math.round((angle * 4) / Math.PI) + 8) % 8];
    $('mineGuide').textContent = cleared ? '首领已击败' : arrow + '　' + rooms[room][1];
    $('mineGoal').textContent = cleared ? '拾取战利品后返回月溪镇' : objective;
    if (!chart.hidden) drawChart();
  }
  // World-space floor plans are registered by the WMO's actual ADT transform.
  const tmp = new V();
  function draw(ctx, full) {
    if (passage.shown) return passage.draw(ctx, full);
    const tile = stream.instance;
    const floor = room >= 4 || p.z < 3 ? 1 : 0;
    const current = full ? layer : floor;
    const {
      bounds: [south, east, , north, west],
      bitmap,
    } = tile.plans[current];
    const { width: w, height: h } = ctx.canvas;
    const player = tmp.copy(p).applyMatrix4(tile.toMap);
    const scale = full ? w / (west - east) : 3.75;
    const x0 = full ? 0 : w / 2 - (west - player.y) * scale;
    const y0 = full ? 0 : h / 2 - (north - player.x) * scale;
    const xy = (q) => {
      tmp.copy(q).applyMatrix4(tile.toMap);
      return [x0 + (west - tmp.y) * scale, y0 + (north - tmp.x) * scale];
    };
    ctx.save();
    ctx.fillStyle = '#251909';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bitmap, x0, y0, (west - east) * scale, (north - south) * scale);
    const lo = current ? 58 : 0,
      hi = current ? route.length : 78;
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = lo; i < hi; i++) ctx.lineTo(...xy(route[i]));
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#3a1d0cb5';
    ctx.stroke();
    ctx.setLineDash([5, 6]);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#ffdb65';
    ctx.stroke();
    ctx.setLineDash([]);
    events.draw(ctx, xy, current, full);
    for (const e of encounters) {
      if (e.dead || (e.prerequisite && !events.done.has(e.prerequisite)) || e.index < lo || e.index >= hi)
        continue;
      ctx.beginPath();
      ctx.arc(...xy(e.actor?.mesh.position ?? e.at), roster[e.kind]?.boss ? 9 : 4, 0, Math.PI * 2);
      ctx.fillStyle = roster[e.kind]?.boss ? '#ff362e' : '#fd7737';
      ctx.fill();
      ctx.strokeStyle = '#32160a';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    if (full) {
      $('mineUpper').setAttribute('aria-pressed', String(!current));
      $('mineLower').setAttribute('aria-pressed', String(!!current));
      ctx.font = 'bold 20px "Microsoft YaHei",sans-serif';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#241007';
      ctx.fillStyle = '#ffe7a3';
      const labels = current
        ? [
            [75, '地精熔炉', -80, 43],
            [102, '重拳先生', -45, -23],
            [114, '曲奇', 12, 6],
            [129, '绿皮队长', 16, 6],
            [137, '范克里夫', 20, 4],
          ]
        : [
            [0, '入口', -66, 8],
            [16, '约翰森', 10, -4],
            [23, '拉克佐', -62, 32],
            [40, '斯尼德的伐木机', -152, 10],
            [64, '前往铁甲湾', 72, 12],
          ];
      for (const [i, name, dx, dy] of labels) {
        const [x, y] = xy(route[i]);
        ctx.strokeText(name, x + dx, y + dy);
        ctx.fillText(name, x + dx, y + dy);
      }
    }
    if (!full || current === floor) {
      ctx.translate(...xy(p));
      ctx.rotate(-human.mesh.rotation.z - Math.atan2(tile.toMap.elements[1], tile.toMap.elements[0]));
      ctx.beginPath();
      ctx.moveTo(0, -18);
      ctx.lineTo(-11, 12);
      ctx.lineTo(0, 7);
      ctx.lineTo(11, 12);
      ctx.closePath();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#201511';
      ctx.fillStyle = '#82f6ff';
      ctx.stroke();
      ctx.fill();
    }
    ctx.restore();
  }
  function drawChart() {
    draw($('mineCanvas').getContext('2d'), true);
  }
  function ready() {
    if (!leaving) return;
    stream.update(p);
    if (stream.ready(p, 90)) {
      place(returnPoint, -1.9);
      passage.returning();
      leaving = loading = false;
      load.hidden = true;
      save();
    } else if (!stream.loading && !stream.at(p.x, p.y)) {
      leaving = loading = false;
      load.hidden = true;
      notice('矿道载入失败，按 Home 回镇');
    }
  }
  return {
    passage,
    enter,
    leave,
    update,
    killed,
    ready,
    checkpointSpawn,
    toggle,
    route,
    draw,
    get events() {
      return events;
    },
    get active() {
      return active;
    },
    get loading() {
      return loading;
    },
    get room() {
      return rooms[room][1];
    },
    get cleared() {
      return cleared;
    },
    get encounters() {
      return encounters;
    },
  };
}
