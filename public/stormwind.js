import * as T from '/three/three.module.js';
import { vendors } from './trade.js';

// Local yards north and west of Goldshire. City services keep map locations
// even while their rigs and the surrounding ADTs are absent.
const services = [
  ['weller', '冈瑟尔·维勒', '武器商', 'weapons', 'smith', 657, 570, -2.25],
  ['allison', '奥里森', '旅店老板', 'inn', 'host', 598, 600, 0.1],
  ['osric', '奥斯瑞克·斯图恩', '护甲商', 'armorer', 'smith', 750, 373, -1.9],
  ['wuShen', '武神', '战士训练师', 'trainer', 'warrior', 727, 344, 1.1],
].map(([kind, name, title, service, model, x, y, heading]) => ({
  kind,
  name,
  role: title,
  service,
  model,
  x,
  y,
  heading,
  voice: model === 'smith' ? 'weapons' : service,
  stock: vendors.find((v) => v.kind === service)?.stock,
}));

// The bridge is a WMO over water, not the ADT floor. Supply deck height
// hints at its changes in slope, then refine against the streamed geometry.
function bridge(x, y, z = 38.1) {
  return [528.362 - 0.782608 * x + 0.622515 * y, 479.294 - 0.622515 * x - 0.782608 * y, z];
}
const crossing = (y) => [
  bridge(166, y),
  bridge(129, y),
  bridge(106, y, 41.2),
  bridge(80, y, 41.6),
  bridge(29, y, 41.4),
];
const avenue = [
  [550, 494],
  [572, 512],
  [595, 531],
  [616, 545],
  [626, 555],
  [637, 559],
  [644, 560],
];
const square = [
  [624, 564],
  [636, 565],
  [650, 566],
  [659, 572],
  [659, 580],
];
const fountain = [
  [629, 570],
  [616, 581],
  [608, 592],
  [607, 597],
  [598, 597],
  [595, 590],
  [596, 588],
  [600, 581],
];
const east = [
  [635, 558],
  [648, 545],
  [653, 533],
  [648, 520],
  [641, 505],
  [633, 488],
];
const oldTown = [
  [748, 391],
  [744, 380],
  [742, 369],
  [738, 358],
  [735, 348],
  [731, 348],
];
const canals = [
  [731, 637],
  [740, 618],
  [745, 600],
  [749, 577],
];
const cathedral = [
  [820, 751],
  [821, 743],
  [824, 725],
  [820, 716],
  [815, 700],
  [817, 689],
  [825, 678],
];

function sentry(x, y, z, heading) {
  return { model: 'guard', x, y, z, heading };
}
export function walk(model, points, phase = 0, speed = 2.5, loop = false) {
  const waypoints = loop ? [...points, points[0]] : [...points, ...points.slice(0, -1).reverse()];
  const legs = [];
  let total = 0;
  for (let i = 1; i < waypoints.length; i++) {
    const [x, y, z] = waypoints[i - 1],
      [tx, ty, tz] = waypoints[i];
    const dx = tx - x,
      dy = ty - y,
      length = Math.hypot(dx, dy);
    const duration = length / speed;
    const pause = !loop && (i === points.length - 1 || i === waypoints.length - 1) ? 2.8 : 0;
    legs.push({
      x,
      y,
      z,
      dx,
      dy,
      tz,
      heading: Math.atan2(dy, dx),
      duration,
      start: total,
      end: total + duration + pause,
    });
    total += duration + pause;
  }
  return { model, speed, legs, total, time: phase * total };
}
// Parallel footpaths keep people travelling in opposite directions apart.
// Each offset is checked against the actual street geometry in city-test.
const lane = (path, dx, dy) => path.map(([x, y]) => [x + dx, y + dy]);
const people = (airways) => [
  ...services.map((job) => ({ ...job })),
  sentry(...bridge(168, -6), -2.22),
  sentry(...bridge(168, 6), -2.72),
  walk('guard', crossing(-3.4), 0.07),
  walk('guard', crossing(3.4), 0.56),
  walk('noble', crossing(1.2), 0.34, 1.95),
  walk('citizen', crossing(-1), 0.89, 2.1),
  sentry(...bridge(29, 7, 41.4), -2.15),
  sentry(...bridge(29, -7, 41.4), -2.8),
  sentry(569, 518, undefined, -2.1),
  sentry(578, 508, undefined, 2.9),
  walk('guard', avenue, 0.12),
  walk('citizen', lane(avenue, -0.67, 1.17), 0.76, 2.1),
  walk('worker', lane(avenue, 1.17, 0.67), 0.34, 2.25),
  walk('noble', lane(avenue, -1.35, 0), 0.94, 1.95),
  walk('guard', east, 0.67),
  walk('mage', lane(east, 1.35, 0), 0.12, 2.15),
  walk('worker', lane(square, 0, 1.35), 0.82, 2),
  walk('citizen', lane(square, 0, -1.35), 0.41, 2.1),
  walk('guard', square, 0.25),
  walk('noble', fountain, 0.11, 1.9, true),
  walk('citizen', lane(fountain, -1.17, 0.67), 0.78, 2.2, true),
  {
    ...walk(
      'worker',
      [
        [654, 575],
        [644, 567],
        [630, 568],
        [615, 580],
        [610, 593],
        [606, 595],
      ],
      0.4,
      2,
    ),
    name: '托马斯·米勒',
    role: '面包师',
    voice: 'baker',
    service: 'inn',
    stock: ['bread', 'cheese'],
  },
  { model: 'noble', x: 612, y: 597, heading: -1.5 },
  { model: 'citizen', x: 612, y: 595, heading: 1.6 },
  sentry(617, 588, undefined, -1.8),
  walk('guard', oldTown, 0.74),
  walk('worker', lane(oldTown, -1.35, 0), 0.34, 2.2),
  walk('citizen', lane(oldTown, 0, 1.35), 0.93, 1.8),
  { model: 'officer', x: 732, y: 340, heading: 2.5 },
  sentry(750, 399, undefined, -2.8),
  walk('guard', canals, 0.21),
  walk('worker', lane(canals, 1.35, 0), 0.76, 2.15),
  walk('noble', lane(canals, 0, -1.35), 0.58, 1.85),
  walk('guard', cathedral, 0.7),
  walk('priest', lane(cathedral, -1.35, 0), 0.39, 1.9),
  walk('citizen', lane(cathedral, 0, 1.35), 0.95, 2.1),
  { model: 'priest', x: 828, y: 714, heading: -2 },
  { model: 'mage', x: 827, y: 712, heading: 1.1 },
  sentry(848, 790, undefined, -2),
  sentry(856, 778, undefined, -2),
  {
    kind: 'dungar',
    name: '杜加尔·朗德瑞克',
    role: '狮鹫管理员',
    service: 'flight',
    model: 'noble',
    voice: 'townsman',
    flight: 2,
    x: airways[2].position[0],
    y: airways[2].position[1] + 2.5,
    z: airways[2].position[2],
    heading: -1.45,
  },
];

const identities = {
  guard: ['暴风城卫兵', 'guard', '欢迎来到暴风城。告诉我你要找谁，我在地图上给你标出来。'],
  officer: ['暴风城军官', 'captain', '训练场就在前面。记得先向职业训练师报到。'],
  noble: ['暴风城市民', 'townsman', '这会儿的贸易区总是挤满了人。沿着运河走，倒是能图个清静。'],
  citizen: [
    '暴风城市民',
    'townswoman',
    '金玫瑰旅店就在喷泉边上。要是遇见卖面包的托马斯，记得尝尝他刚烤好的面包。',
  ],
  worker: ['暴风城工人', 'townsman', '今天送往旧城区的货可真不少。希望赶在天黑之前收工。'],
  mage: ['法师区访客', 'townswoman', '法师区那些紫色的屋顶，从运河对岸就能一眼认出来。'],
  priest: ['教堂牧师', 'townsman', '愿圣光指引你的道路，旅行者。'],
};

function locate(job, dt) {
  if (!job.legs) return;
  job.time = (job.time + dt) % job.total;
  const leg = job.legs.find((l) => job.time < l.end);
  const t = Math.min(1, (job.time - leg.start) / leg.duration);
  job.x = leg.x + t * leg.dx;
  job.y = leg.y + t * leg.dy;
  job.z = leg.z === undefined ? undefined : leg.z + t * (leg.tz - leg.z);
  job.heading = leg.heading;
  job.walking = t < 1;
}

export function createCity({ world, human, create, remove, engaged, portraits }) {
  const jobs = people(world.airways);
  const coach = jobs.find((j) => j.service === 'trainer');
  if (human.role === 'mage')
    Object.assign(coach, {
      kind: 'magister',
      name: '伊莉莎',
      role: '法师训练师',
      model: 'mage',
      voice: 'townswoman',
    });
  if (human.role === 'archer')
    Object.assign(coach, { kind: 'bowmaster', name: '格兰特', role: '弓箭手训练师', model: 'ranger' });
  for (const [i, j] of jobs.entries()) {
    j.kind ??= 'street' + i;
    const [name, voice, text] = identities[j.model] ?? [];
    j.name ??= name;
    j.voice ??= j.model === 'guard' && i % 2 ? 'guardAlt' : voice;
    j.text = text;
    j.h = j.model === 'guard' ? 2.24 : 2;
    j.city = true;
    locate(j, 0);
  }
  const directory = jobs
    .filter((j) => j.service && !j.legs)
    .map((job) => ({
      job,
      kind: job.kind,
      name: job.name,
      status: job.flight ? 'flight' : job.stock ? 'vendor' : 'trainer',
      mesh: { position: new T.Vector3(job.x, job.y, job.z ?? 40) },
      get photo() {
        return (
          portraits.get(job.model) ??
          portraits.get(job.flight ? 'bartlett' : job.model === 'smith' ? 'weapons' : job.service)
        );
      },
    }));
  return population({
    world,
    human,
    create,
    remove,
    engaged,
    jobs,
    directory,
    region: 'stormwind',
    outside: (p) => p.x < 240 || p.x > 1010 || p.y < 185 || p.y > 940,
  });
}

// Each region owns one shared model pack. Per-spawn rigs exist only inside
// the loaded terrain and have a wider release radius to avoid thrashing.
export function population({
  world,
  human,
  create,
  remove,
  engaged,
  jobs,
  directory,
  region,
  outside,
  audio,
}) {
  const live = new Map();
  let pack,
    pending,
    retry = 0,
    check = 0;
  function load() {
    const request = (pending = new AbortController());
    world
      .openPopulation(region, request.signal)
      .then((result) => {
        if (request.signal.aborted) result.dispose();
        else {
          pack = result;
          audio?.attach(pack.sounds);
        }
      })
      .catch((e) => {
        if (!request.signal.aborted) {
          retry = performance.now() + 6000;
          console.warn(region + ' 角色加载失败', e);
        }
      })
      .finally(() => {
        if (request === pending) pending = null;
      });
  }
  function release(job, npc) {
    live.delete(job);
    remove(npc, job);
    npc.mixer.stopAllAction();
    npc.mixer.uncacheRoot(npc.mesh);
    npc.mesh.skeleton.dispose();
    npc.mesh.removeFromParent();
    npc.shadow.removeFromParent();
    npc.shadow.geometry.dispose();
    npc.label.remove();
  }
  function update(dt) {
    const p = human.mesh.position;
    if (!pack && !pending && outside(p)) return;
    check -= dt;
    const scan = check <= 0;
    if (scan) check = 0.18;
    let nearby = false,
      budget = 2;
    for (const job of jobs) {
      let npc = live.get(job);
      const busy = npc && engaged(npc);
      if (!busy && job.legs) locate(job, dt);
      if (scan) {
        const d2 = (p.x - job.x) ** 2 + (p.y - job.y) ** 2;
        if (!npc && d2 >= 138 ** 2) continue;
        // A surface rider can be only a few yards above a whole mine floor.
        const loaded = (!job.tunnel || world.inHideout) && !!world.stream.at(job.x, job.y);
        // Stormwind can occupy multiple floors high above the ADT surface.
        const distance2 =
          loaded && region === 'westfall' ? d2 + (p.z - (job.z ?? world.height(job.x, job.y))) ** 2 : d2;
        if (npc && (!loaded || distance2 > 105 ** 2)) {
          release(job, npc);
          continue;
        }
        if (distance2 < 138 ** 2 && loaded) nearby = true;
        if (
          !npc &&
          pack &&
          loaded &&
          distance2 < 85 ** 2 &&
          budget > 0 &&
          !(job.respawnAt > performance.now())
        ) {
          npc = create(job, pack.actor(job.model));
          live.set(job, npc);
          budget--;
        }
      }
      if (!npc || job.mob) continue;
      const q = npc.mesh.position;
      npc.moving = job.walking && !busy;
      if (npc.ground === undefined || (scan && (job.legs || npc.tiles !== world.stream.stats.loaded))) {
        const z = job.z ?? world.height(job.x, job.y);
        const floor = world.floor(job.x, job.y, z + 0.25);
        // A neighboring tile may still be loading the bridge deck.
        if (job.z !== undefined && Math.abs(floor - z) > 1) {
          npc.mesh.visible = false;
          npc.label.hidden = true;
          npc.shadow.visible = false;
          npc.ground = undefined;
          continue;
        }
        npc.mesh.visible = true;
        if (npc.ground === undefined) q.z = floor;
        npc.ground = floor;
        npc.tiles = world.stream.stats.loaded;
      }
      q.set(job.x, job.y, q.z + (npc.ground - q.z) * Math.min(1, dt * 16));
      npc.shadow.position.copy(q);
      npc.shadow.position.z += 0.04;
    }
    if (!scan) return;
    if (nearby) {
      if (!pack && !pending && performance.now() > retry) load();
    } else {
      pending?.abort();
      if (pack) audio?.detach(pack.sounds);
      pack?.dispose();
      pack = null;
    }
  }
  return {
    update,
    directory,
    live,
    jobs,
    get loaded() {
      return !!pack;
    },
  };
}
