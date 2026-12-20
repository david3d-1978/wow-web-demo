import { Vector3 } from '/three/three.module.js';

// Site centres in Elwynn map percentages, not ADT-local units.
// Species, minimum/maximum level, number and scatter radius in yards.
const sites = [
  ['北郡山谷', 48.1, 41.4, 'wolf', 1, 2, 9, 82],
  ['回音山矿洞', 48.3, 31.4, 'kobold', 2, 3, 10, 71],
  ['北郡葡萄园', 54.1, 46.8, 'bandit', 3, 4, 11, 83],
  ['北郡小径', 46.6, 52.6, 'wolf', 2, 3, 5, 55],
  ['闪金镇北林', 42, 62.3, 'wolf', 5, 6, 4, 38],
  ['闪金镇南郊', 42, 69.1, 'boar', 5, 6, 4, 39],
  ['闪金镇东林', 46.4, 65.5, 'wolf', 5, 6, 5, 55],
  ['法戈第矿洞', 40.2, 79.1, 'kobold', 5, 6, 11, 63],
  ['斯通菲尔德农场', 35.2, 84.9, 'boar', 5, 6, 9, 73],
  ['葡萄园围栏', 38.8, 85.6, 'boar', 5, 6, 8, 67],
  ['马科伦农场', 43.1, 87.4, 'boar', 5, 6, 9, 73],
  ['明镜湖', 30.6, 61.2, 'bandit', 8, 9, 9, 76],
  ['西泉要塞北侧', 26.5, 70.6, 'bear', 8, 9, 6, 77],
  ['西泉要塞南侧', 24.9, 81.3, 'gnoll', 9, 10, 9, 70],
  ['河爪营地', 26.8, 86.4, 'hogger', 11, 11, 1, 0],
  ['森林边境', 30, 85.2, 'gnoll', 9, 10, 9, 75],
  ['水晶湖西岸', 49.4, 65.2, 'murloc', 6, 7, 8, 53],
  ['水晶湖南岸', 52.3, 72.9, 'murloc', 6, 7, 10, 74],
  ['玉石矿洞', 61.2, 53.3, 'kobold', 7, 8, 10, 60],
  ['阿祖拉之塔', 63.7, 68.3, 'wolf', 7, 8, 7, 76],
  ['石碑湖西岸', 71.8, 61.4, 'murloc', 9, 10, 10, 79],
  ['石碑湖南岸', 76.5, 66.1, 'murloc', 9, 10, 10, 65],
  ['东谷伐木场北侧', 81.7, 57.3, 'bear', 8, 9, 9, 93],
  ['东谷伐木场东侧', 87.4, 67.8, 'wolf', 9, 10, 10, 94],
  ['布莱克威尔南瓜田', 70.7, 80.3, 'bandit', 8, 9, 11, 83],
  ['布莱克威尔农场', 70, 76.7, 'boar', 7, 8, 6, 52],
  ['山岭小径', 83.6, 81.6, 'bear', 8, 9, 7, 73],
];
export const wild = {
  bear: ['森林熊', 0.84, 2],
  kobold: ['狗头人矿工', 0.97, 1.73],
  bandit: ['迪菲亚强盗', 1, 1.96],
  murloc: ['鱼人', 1.1, 1.58],
  gnoll: ['河爪豺狼人', 1.1, 2.2],
};
export function forest({ world, human, add, remove }) {
  const [north, west, south, east] = world.atlas.maps[37];
  const points = sites.map(([name, u, v, kind, low, high, count, radius], id) => {
    const position = new Vector3(
      north + 9460 + ((south - north) * v) / 100,
      west - 60 + ((east - west) * u) / 100,
      0,
    );
    return {
      name,
      kind,
      id: 'elwynn-' + id,
      position,
      spots: Array.from({ length: count }, (_, i) => {
        const angle = i * 2.4 + id * 0.71,
          r = radius * Math.sqrt((i + 0.4) / count);
        return {
          kind,
          level: low + (i % (high - low + 1)),
          x: position.x + Math.cos(angle) * r,
          y: position.y + Math.sin(angle) * r,
          angle,
        };
      }),
    };
  });
  const live = new Set();
  let next = 0;
  function locate(s) {
    for (let i = 0; i < 12; i++) {
      const x = s.x + Math.cos(i * 2.4) * i * 1.8,
        y = s.y + Math.sin(i * 2.4) * i * 1.8;
      if (!world.stream.at(x, y) || world.height.cut(x, y)) continue;
      const z = world.height(x, y),
        water = world.height.water(x, y);
      if (water > z + 0.37 || Math.abs(world.floor(x, y, z + 1) - z) > 0.55) continue;
      const p = new Vector3(x, y, z);
      if (
        [0, 1, 2, 3].every((k) =>
          world.move(p.clone(), Math.cos((k * Math.PI) / 2) * 1.1, Math.sin((k * Math.PI) / 2) * 1.1),
        )
      )
        return p;
    }
  }
  function update(dt) {
    if ((next -= dt) > 0) return;
    next = 0.16;
    const p = human.mesh.position,
      now = performance.now();
    for (const s of live) {
      const a = s.actor;
      if (!world.stream.instance && world.stream.at(s.x, s.y) && p.distanceToSquared(a.home) < 155 ** 2)
        continue;
      if (a.dead) s.respawn = now + a.dead * 1000;
      remove(a);
      s.actor = null;
      live.delete(s);
    }
    if (world.stream.instance || human.flying || (human.airborne && p.z > world.height(p.x, p.y) + 85))
      return;
    let budget = 3;
    for (const site of points) {
      if (Math.abs(site.position.x - p.x) > 225 || Math.abs(site.position.y - p.y) > 225) continue;
      for (const s of site.spots) {
        if (
          s.actor ||
          s.respawn > now ||
          (s.x - p.x) ** 2 + (s.y - p.y) ** 2 > 116 ** 2 ||
          !world.stream.at(s.x, s.y)
        )
          continue;
        const at = locate(s);
        if (!at) {
          s.respawn = now + 5000;
          continue;
        }
        const a = add(s, at);
        s.actor = a;
        live.add(s);
        if (!--budget) return;
      }
    }
  }
  return {
    update,
    points,
    live,
    targets(kind) {
      return points
        .filter((site) => site.kind === kind)
        .map((site) => ({ id: site.id, name: site.name, position: site.position }));
    },
  };
}
// Anchors through the narrow doors and stairs. Traverse in either direction
// when moving between services. Each step still uses live WMO collision.
const smith = [
  [-15, 7],
  [-3, 19],
  [-3, 21],
  [-1, 23],
  [-1, 26],
  [-1, 31],
  [-1, 36],
];
const inn = [
  [-15, 0],
  [0, -15],
  [0, -20],
  [-2, -22],
  [-3, -22],
  [-6, -25],
  [-6, -27],
];
function branch(p) {
  // The gryphon roost (26, 25) is beyond the smithy, out on the road.
  if (p.y > 18 && p.x > -10 && p.x < 10) return smith;
  return p.y < -14 && p.x > -11 ? inn : null;
}
function nearest(path, p) {
  let i = 0;
  const dist = ([x, y]) => Math.hypot(p.x - x, p.y - y);
  for (let j = 1; j < path.length; j++) if (dist(path[j]) < dist(path[i])) i = j;
  return i;
}
export function townPath(world, start, goal) {
  if (
    world.stream.instance ||
    Math.abs(goal.x) > 55 ||
    Math.abs(goal.y) > 58 ||
    start.distanceTo(goal) > 85 ||
    start.distanceTo(goal) < 3
  )
    return [];
  const a = branch(start),
    b = branch(goal);
  if (a === b) return [];
  const points = [];
  if (a) points.push(...a.slice(0, nearest(a, start) + 1).reverse());
  if (b) points.push(...b.slice(0, nearest(b, goal) + 1));
  return points.map(([x, y]) => new Vector3(x, y, 0));
}
