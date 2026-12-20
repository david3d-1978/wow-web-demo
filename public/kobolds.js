import { Vector3 } from '/three/three.module.js';

// Feet in WMO space after placement. Never project a spawn onto the ADT above it.
const gold = [-340, 117, -32.08];
const goldRoute = [
  [-399, 144, -41],
  [-394, 144, -41],
  [-394, 126, -34],
  [-390, 125, -34],
  [-374, 125, -32],
  [-374, 132, -32],
  [-372, 132, -32],
  [-372, 125, -32],
  [-370, 123, -32],
  [-340, 123, -32],
  gold,
].map((p) => new Vector3(...p));
const mines = [
  {
    key: 'fargodeep',
    name: '法戈第矿洞',
    door: [-399, 144, -41],
    sites: [
      [-372, 130, -32, 5],
      [-365, 120, -32, 5],
      [-361, 124, -32, 6],
      [-354, 121, -32, 6, [-346, 121]],
      [-342, 114, -32, 6],
      [...gold, 8, '金牙'],
      [-335, 110, -30, 6],
      [-331, 104, -28, 6],
      [-322, 99, -28, 6, [-327, 99]],
      [-309, 94, -30, 6],
      [-302, 88, -32, 6],
      [-363, 128, -43, 5],
      [-370, 125, -41, 5],
      [-369, 108, -48.5, 6],
      [-383, 104, -49.8, 6],
    ],
  },
  {
    key: 'jasper',
    name: '玉石矿洞',
    door: [265, -660, 5],
    sites: [
      [290, -666, 7.6, 7],
      [306, -654, 3.8, 7, [315, -654]],
      [317, -654, 3, 7],
      [327, -663, 3, 8],
      [328, -636, 2.6, 8, [328, -644]],
      [340, -650, 2.8, 8],
      [340, -639, 4, 8],
      [350, -629, 5.2, 8],
      [354, -654, 2.4, 8, [363, -654]],
      [365, -644, 2.9, 9, '玉石矿洞地占师'],
      [358, -664, 2.5, 8],
      [370, -655, 4.3, 8],
    ],
  },
];

export function caveTargets(job, world, human) {
  if (job.kind === 'goldtooth') {
    const inside = world.inCave && human.mesh.position.distanceTo(new Vector3(...gold)) < 150;
    return [
      {
        name: inside ? '金牙的巢穴' : '法戈第矿洞 · 沿木坡道进洞',
        route: goldRoute,
        position: new Vector3(...(inside ? gold : mines[0].door)),
      },
    ];
  }
  return mines.map((m) => ({ name: m.name + '入口', position: new Vector3(...m.door) }));
}

export function miners({ world, human, add, remove, audio }) {
  const sites = mines.flatMap((m) =>
    m.sites.map(([x, y, z, level, role], i) => ({
      kind: 'kobold',
      mine: m.key,
      goldtooth: m.key === 'fargodeep' && typeof role === 'string',
      home: new Vector3(x, y, z),
      level,
      angle: i * 2.4,
      elite: typeof role === 'string' ? role : null,
      patrol: Array.isArray(role) ? role : null,
    })),
  );
  const live = new Set();
  let pack,
    controller,
    again = 0,
    next = 0;
  function release(site, now) {
    const a = site.actor;
    if (a.dead) site.until = now + a.dead * 1000;
    remove(a);
    site.actor = null;
    live.delete(site);
  }
  async function load() {
    const request = (controller = new AbortController());
    try {
      const group = await world.openPopulation('kobolds', request.signal);
      if (request.signal.aborted) return group.dispose();
      pack = group;
      audio.attach(group.sounds);
    } catch (e) {
      if (!request.signal.aborted) {
        console.warn('矿洞居民加载失败', e);
        again = performance.now() + 6000;
      }
    } finally {
      if (controller === request) controller = null;
    }
  }
  function update(dt) {
    if ((next -= dt) > 0) return;
    next = 0.16;
    const p = human.mesh.position,
      now = performance.now();
    const near =
      !world.stream.instance &&
      !human.flying &&
      !human.airborne &&
      sites.some((s) => p.distanceToSquared(s.home) < (pack ? 100 : 72) ** 2);
    for (const s of live) {
      if (!near || !world.stream.at(s.home.x, s.home.y) || p.distanceToSquared(s.home) > 64 ** 2)
        release(s, now);
    }
    if (!near) {
      controller?.abort();
      controller = null;
      if (pack) {
        audio.detach(pack.sounds);
        pack.dispose();
        pack = null;
      }
      return;
    }
    if (!pack) {
      if (!controller && now >= again) load();
      return;
    }
    if (!world.inCave) return;
    let budget = 2;
    for (const site of sites) {
      const { home, elite, patrol } = site;
      if (
        site.actor ||
        site.until > now ||
        p.distanceToSquared(home) > 48 ** 2 ||
        !world.stream.at(home.x, home.y)
      )
        continue;
      const at = home.clone();
      at.z = world.floor(at.x, at.y, at.z);
      if (Math.abs(at.z - home.z) > 1.3 || !world.shelter(at).cave) {
        site.until = now + 1800;
        continue;
      }
      const a = (site.actor = add(site, at, pack.actor(elite ? 'foreman' : 'miner')));
      a.route = patrol ? new Vector3(...patrol, at.z) : null;
      a.mining = 0;
      a.trail = [];
      live.add(site);
      if (!--budget) break;
    }
  }
  return {
    update,
    live,
    get loaded() {
      return !!pack;
    },
  };
}

// Validate both the wall probe and the landing height. Avoid wandering onto
// an overlapping gallery at the same XY, even on a long animation frame.
export function mineStep(a, world, angle, d) {
  const p = a.mesh.position,
    q = p.clone();
  if (!world.move(q, Math.cos(angle) * d, Math.sin(angle) * d)) return false;
  q.z = world.floor(q.x, q.y, p.z);
  if (Math.abs(q.z - p.z) > 0.68) return false;
  p.copy(q);
  return true;
}
export function workKobold(a, dt, audio, range, world) {
  const p = a.mesh.position;
  a.timer -= dt;
  if (a.route) {
    const target = a.back ? a.home : a.route;
    const distance = Math.hypot(target.x - p.x, target.y - p.y);
    if (distance < 0.2) {
      a.back = !a.back;
      a.timer = 1.2;
    }
    if (a.timer <= 0) {
      const angle = Math.atan2(target.y - p.y, target.x - p.x);
      a.mesh.rotation.z = angle;
      if (mineStep(a, world, angle, Math.min(distance, 1.75 * dt))) a.play(4);
      else {
        a.back = !a.back;
        a.timer = 0.8;
        a.play(0);
      }
    } else a.play(0);
  } else if (a.timer <= 0) {
    a.play(17, true);
    a.mining = a.duration(17);
    a.timer = a.mining + 1.1 + Math.random() * 2;
    a.clink = a.mining * 0.45;
  } else if (a.mining > 0) {
    a.mining -= dt;
    if (a.clink > 0 && (a.clink -= dt) <= 0 && world.inCave && range < 15)
      audio.play(Math.random() < 0.5 ? 'koboldPick' : 'koboldPickB', 0.29 * (1 - range / 15));
  } else a.play(0);
  a.mixer.update(dt);
}
