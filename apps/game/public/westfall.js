import { Vector3 } from '/three/three.module.js';
import { population, walk } from './stormwind.js';
import { vendors } from './trade.js';
import { barn, mineWorkers } from './hideout.js';

// Positions are local north/west yards, measured from the streamed ADTs.
// Separate the encounter sites so one pull needn't wake the entire camp.
const camps = {
  defias: [
    [
      [-841, 907],
      [-820, 927],
      [-805, 895],
      [-830, 869],
      [-793, 953],
    ],
    [
      [-1310, 985],
      [-1337, 960],
      [-1351, 1005],
      [-1374, 977],
    ],
    [
      [-1406, 1460],
      [-1441, 1445],
      [-1413, 1501],
      [-1370, 1496],
    ],
    [
      [-539, 1007],
      [-566, 1038],
      [-550, 1083],
      [-584, 1102],
    ],
    [
      [-1485, 1461],
      [-1526, 1456],
      [-1552, 1423],
      [-1520, 1366],
    ],
  ],
  harvest: [
    [
      [-1317, 766],
      [-1339, 789],
      [-1367, 769],
      [-1351, 727],
      [-1381, 805],
    ],
    [
      [-759, 1064],
      [-732, 1090],
      [-713, 1052],
      [-697, 1100],
      [-670, 1068],
    ],
    [
      [-736, 1351],
      [-762, 1393],
      [-711, 1388],
      [-734, 1422],
    ],
    [
      [-410, 1172],
      [-449, 1210],
      [-470, 1163],
      [-484, 1130],
    ],
    [
      [-1137, 1661],
      [-1158, 1622],
      [-1192, 1605],
      [-1152, 1565],
    ],
  ],
  riverpaw: [
    [
      [-1018, 772],
      [-1050, 745],
      [-1063, 789],
      [-1093, 763],
      [-1117, 739],
    ],
    [
      [-945, 787],
      [-920, 763],
      [-903, 797],
      [-876, 765],
    ],
    [
      [-1293, 1093],
      [-1324, 1121],
      [-1348, 1091],
      [-1327, 1059],
    ],
    [
      [-282, 1141],
      [-302, 1183],
      [-322, 1142],
      [-258, 1082],
    ],
    [
      [-1505, 875],
      [-1539, 898],
      [-1558, 858],
      [-1586, 884],
    ],
  ],
};
const commissions = [
  {
    kind: 'stoutmantle',
    name: '格里安·斯托曼',
    model: 'officer',
    voice: 'captain',
    x: -1078,
    y: 980,
    heading: -2,
    level: 10,
    title: '迪菲亚兄弟会',
    target: 'edwin',
    objective: '击败艾德温·范克里夫',
    total: 1,
    story:
      '月溪镇西南的谷仓里藏着一条暗道。上楼穿过木廊，沿筒仓的坡道下井。避开巡逻队，找到蓝色传送门。穿过地精熔炉，沿铁甲湾码头登船，在兄弟会扬帆之前除掉范克里夫。',
    thanks: '战舰还留在铁甲湾，范克里夫的野心却已沉入海底。以西部荒野人民军的名义，我把这把军刀交给你。',
    xp: 480,
    gold: 5,
    item: 'militiaBlade',
  },
  {
    kind: 'galiaan',
    name: '斥候加里安',
    model: 'warrior',
    voice: 'captain',
    x: -1082,
    y: 959,
    heading: 2.1,
    level: 9,
    title: '路上的红面罩',
    target: 'defias',
    objective: '击败迪菲亚盗贼',
    total: 3,
    story: '送往哨兵岭的粮车又遭了伏击。沿北门外的大路搜寻红面罩，南门通往月溪镇的路口也有他们的眼线。',
    thanks: '今晚的粮车可以点着灯进城了。带上这把剑，红面罩可没那么容易死心。',
    xp: 220,
    gold: 2,
    item: 'saber',
  },
  {
    kind: 'lewis',
    name: '军需官刘易斯',
    model: 'worker',
    voice: 'townsman',
    x: -1075,
    y: 987,
    heading: -2.2,
    level: 9,
    title: '失控的收割机',
    target: 'harvest',
    objective: '拆毁收割傀儡',
    total: 3,
    story:
      '农夫们连自家的田都不敢进了。去南门外东边的耕地，或沿北路去萨丁农场，拆掉那些还在挥舞镰刀的铁家伙。',
    thanks: '这些铁片能补好不少铠甲。来，试试我为你留的这一件。',
    xp: 250,
    gold: 2,
    item: 'plate',
  },
  {
    kind: 'danuvin',
    name: '丹努文队长',
    model: 'officer',
    voice: 'guardAlt',
    x: -1073,
    y: 972,
    heading: -3,
    level: 10,
    title: '河爪的威胁',
    target: 'riverpaw',
    objective: '击败河爪豺狼人',
    total: 3,
    story:
      '派去东墙外巡逻的弟兄听到了嚎叫声。去河岸和东墙之间搜一搜。若是发现河爪豺狼人，别让它们靠近哨兵岭。',
    thanks: '斥候报告说，河岸边又能看到打水的农夫了。愿这面盾牌替你挡下下一次偷袭。',
    xp: 320,
    gold: 3,
    item: 'lion',
  },
];

function merchant(service, name, role, model, voice, x, y, heading) {
  return {
    kind: 'hill-' + service,
    service,
    name,
    role,
    model,
    voice,
    x,
    y,
    heading,
    stock: vendors.find((v) => v.kind === service).stock,
  };
}

export function createWestfall({
  world,
  human,
  portraits,
  create,
  remove,
  createMob,
  removeMob,
  engaged,
  audio,
  phase,
}) {
  const [x, y] = world.airways[4].position;
  const residents = [
    {
      kind: 'thor',
      name: '索尔',
      role: '狮鹫管理员',
      model: 'noble',
      service: 'flight',
      flight: 4,
      x: x + 3,
      y: y - 3,
      heading: 1.25,
      voice: 'townsman',
    },
    ...commissions,
    merchant('weapons', '民兵武器匠', '武器商', 'smith', 'weapons', -1126, 987, 0.45),
    merchant('armorer', '哨兵岭军械商', '护甲商', 'warrior', 'armorer', -1132, 990, 1.1),
    merchant('inn', '希瑟尔', '旅店老板', 'host', 'inn', -1127, 977, 2.3),
    ...[
      [-895, 913, 0],
      [-895, 938, 0],
      [-1262, 955, 3],
      [-1262, 987, 3],
      [-1080, 1008, -1],
      [-1084, 933, 1],
    ].map(([x, y, heading]) => ({ model: 'guard', x, y, heading })),
    walk(
      'guard',
      [
        [-1089, 1020],
        [-1133, 1015],
        [-1162, 1014],
      ],
      0.18,
    ),
    walk(
      'guard',
      [
        [-1045, 924],
        [-1080, 929],
        [-1108, 937],
      ],
      0.74,
    ),
    walk(
      'guard',
      [
        [-915, 929],
        [-931, 936],
        [-960, 930],
      ],
      0.42,
    ),
    walk(
      'guard',
      [
        [-1200, 965],
        [-1230, 974],
        [-1258, 974],
      ],
      0.82,
    ),
  ].map((job, i) => ({
    kind: 'militia' + i,
    name: '西部荒野卫兵',
    voice: i % 2 ? 'guardAlt' : 'guard',
    text: '北路通往萨丁农场。要是想回暴风城，去塔楼南边找索尔。你在找谁？',
    h: job.model === 'guard' ? 2.24 : 2,
    city: true,
    west: true,
    ...job,
  }));
  const directory = residents
    .filter((j) => j.service || j.title)
    .map((job) => ({
      job,
      kind: job.kind,
      name: job.name,
      status: job.flight ? 'flight' : job.stock ? 'vendor' : phase(job),
      mesh: { position: new Vector3(job.x, job.y, 2) },
      get photo() {
        return (
          portraits.get(job.model) ?? portraits.get(job.flight ? 'bartlett' : (job.service ?? 'captain'))
        );
      },
    }));
  const mobs = Object.entries(camps).flatMap(([kind, sites]) =>
    sites.flatMap((points, site) =>
      points.map(([x, y], i) => ({ kind, model: kind, site, x, y, mob: true, heading: (site + i) * 2.4 })),
    ),
  );
  const jobs = [...residents, ...mobs, ...mineWorkers()];
  const group = population({
    world,
    human,
    engaged,
    jobs,
    directory,
    region: 'westfall',
    audio,
    outside: (p) => p.x > -100 || p.x < -1950 || p.y < 550 || p.y > 1810,
    create(job, rig) {
      if (!job.mob) return create(job, rig);
      const a = createMob(job, rig);
      a.objective = directory.some((n) => n.job.target === job.kind && phase(n.job) === 'progress');
      return a;
    },
    remove(npc, job) {
      if (!job.mob) return remove(npc);
      removeMob(job, npc);
    },
  });
  // One marker per camp, anchored to a live enemy whenever possible.
  group.targets = (job) =>
    job.target === 'edwin'
      ? [{ name: '月溪镇谷仓 · 上楼下井', region: 52, position: barn }]
      : camps[job.target].flatMap((_, site) => {
          const options = mobs.filter(
            (m) => m.kind === job.target && m.site === site && !(m.respawnAt > performance.now()),
          );
          const alive = options.filter((m) => {
            const a = group.live.get(m);
            return !a?.dead && !a?.rising;
          });
          const first = alive.find((m) => group.live.has(m)) ?? alive[0];
          if (!first) return [];
          const a = group.live.get(first);
          return [
            {
              id: a?.mesh.id ?? first.x,
              name: job.objective.slice(2),
              region: 52,
              position: a?.mesh.position ?? new Vector3(first.x, first.y, 0),
            },
          ];
        });
  return group;
}
