import { Vector3, MathUtils } from '/three/three.module.js';
import { populationCells, radius, retirement, altitude, interval } from '/engine/rendering/population.js';
import { regionFor } from './atlas.js';

const regions = { 37: '艾尔文森林', 84: '暴风城', 52: '西部荒野' };
const limit = 16;
const allies = new Set([11, 12, 35, 55, 57, 79, 123, 534, 1078, 1733]);
// Story actors and flight masters whose localized names differ between clients.
const reserved = new Set([234, 240, 295, 327, 352, 448, 491, 523, 821, 878, 1289, 5479]);
const { clamp } = MathUtils;
const stories = {
  37: '沿着大路走就能到闪金镇。林子里有狼，往南走还得小心河爪豺狼人。',
  84: '从贸易区穿过英雄谷就是城门。出城沿路往南，就能到闪金镇。',
  52: '去哨兵岭找人民军吧。小心农田里的收割傀儡，还有月溪镇的迪菲亚盗贼。',
};

// Only assign a combat role when the game has stats, drops and quest rules for it.
// Faction alone is not a hostility test (e.g. faction 7 includes training dummies).
function species(row, zone) {
  if (zone === 84) return;
  const name = row.en;
  if (row.type === 1) {
    if (/\b(Boar|Goretusk)\b/i.test(name)) return 'boar';
    if (/\b(Wolf|Prowler|Coyote)\b/i.test(name)) return 'wolf';
    if (/\bBear\b/i.test(name)) return 'bear';
  }
  if (row.type === 9 && /^(Harvest |Foe Reaper)/.test(name)) return 'harvest';
  if (row.type !== 7) return;
  if (/^Defias /.test(name)) return zone === 52 ? 'defias' : 'bandit';
  if (/^Riverpaw /.test(name)) return zone === 52 ? 'riverpaw' : 'gnoll';
  if (/^Murloc\b/.test(name)) return 'murloc';
  if (/^Kobold /.test(name)) return 'kobold';
}

function jobFor(row, zone) {
  if (reserved.has(row.entry) || !(row.scale > 0 && row.scale <= 4)) return;
  const critter = row.type === 8;
  const mob = species(row, zone);
  if (!mob && !critter && !(row.type === 7 && allies.has(row.faction))) return;
  if (
    !mob &&
    (/^旅店老板/.test(row.zh) ||
      /^(Innkeeper |Invisible |\[|.*Training Dummy)/i.test(row.en) ||
      row.npcflag & (16 | 128 | 8192 | 65536))
  )
    return;
  const [x, y, z] = row.origin;
  const low =
    row.minlevel || (zone === 52 ? 9 : ({ 299: 1, 69: 2, 38: 3, 113: 5, 118: 9, 822: 8 }[row.entry] ?? 6));
  const high = Math.max(low, row.maxlevel || low);
  const level = clamp(low + (row.guid % (high - low + 1)), 1, zone === 52 ? 10 : 9);
  const key = (mob ? 'creature-' : 'resident-') + row.kind.slice(3).replaceAll('.', '-');
  return {
    database: true,
    guid: row.guid,
    display: row.display,
    entry: row.entry,
    zone,
    key,
    mob,
    critter,
    name: row.zh,
    scale: row.scale,
    x,
    y,
    z,
    heading: row.facing,
    angle: row.facing,
    kind: mob ?? 'resident-' + row.guid,
    city: true,
    level,
    regionName: regions[zone],
    text: stories[zone],
    speed: clamp(row.speed, 0.6, 3.5),
    route: row.path,
    range: clamp(row.wander, 0, 7),
    respawn: clamp(row.respawn || (zone === 52 ? 75 : 55), 45, 150) + (row.guid % 11),
  };
}

function patrol(actor, dt, world) {
  const site = actor.database,
    q = actor.mesh.position;
  if ((actor.rest -= dt) > 0) return false;
  if (!actor.goal) {
    if (site.route.length) {
      const [x, y, z, delay, , face] = site.route[actor.next];
      actor.next = (actor.next + 1) % site.route.length;
      if (Math.hypot(x - site.x, y - site.y) > 42 || Math.abs(q.z - z) > 6) {
        actor.rest = 1;
        return false;
      }
      actor.goal = { x, y, delay: clamp(delay / 1000, 0, 30), face };
    } else if (site.range) {
      const t = Math.random() * Math.PI * 2,
        r = Math.random() * site.range;
      actor.goal = { x: site.x + Math.cos(t) * r, y: site.y + Math.sin(t) * r, delay: 2 + Math.random() * 4 };
    } else return false;
  }
  const dest = actor.goal,
    dx = dest.x - q.x,
    dy = dest.y - q.y,
    dist = Math.hypot(dx, dy);
  const step = Math.min(1, (dt * site.speed) / Math.max(0.01, dist));
  if (dist < 0.2 || !world.move(q, dx * step, dy * step)) {
    actor.goal = null;
    actor.rest = dist < 0.2 ? dest.delay : 2;
    if (dist < 0.2 && dest.face != null) site.heading = dest.face;
    return false;
  }
  q.z = world.floor(q.x, q.y, q.z);
  site.heading = Math.atan2(dy, dx);
  return true;
}

export function outdoorPopulation({ world, human, quests, animals, add, remove, feet }) {
  const grid = populationCells((i, j) => '/data/population-' + i + '-' + j + '.json');
  const { cells } = grid;
  const packs = new Map(),
    pending = new Map(),
    live = new Map();
  const cooldowns = new Map(),
    failed = new Map();
  const residents = quests.residents;
  const player = human.mesh.position;
  const services = [...quests.city.directory, ...quests.west.directory, ...quests.npcs].map((n) => n.job);
  const lastScan = new Vector3(Infinity, Infinity, Infinity);
  let settled = false,
    scannedTiles = -1;
  let scan = 0,
    enabled = false;

  function killed(a) {
    const now = performance.now();
    a.corpseUntil = now + 20000;
    cooldowns.set(a.database.guid, now + a.respawnSeconds * 1000);
  }

  function release(a) {
    const job = a.database;
    live.delete(job.guid);
    if (job.mob) remove(a);
    else {
      if (!job.critter) residents.remove(a);
      a.mixer.stopAllAction();
      a.mixer.uncacheRoot(a.mesh);
      a.mesh.removeFromParent();
      a.mesh.skeleton.dispose();
      a.shadow.removeFromParent();
      a.shadow.geometry.dispose();
      a.label?.remove();
    }
  }

  async function load(key) {
    const controller = new AbortController();
    pending.set(key, controller);
    try {
      const pack = await world.openResident(key, controller.signal);
      if (controller.signal.aborted) pack?.dispose();
      else if (pack) packs.set(key, pack);
      else failed.set(key, performance.now() + 60000);
    } catch (e) {
      if (!controller.signal.aborted) {
        failed.set(key, performance.now() + 30000);
        console.warn('Resident', key, e);
      }
    } finally {
      pending.delete(key);
    }
  }

  function spawn(job, pack) {
    const rig = pack.actor(job.kind);
    rig.mesh.scale.setScalar(job.scale);
    const geometry = rig.mesh.geometry;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    job.h = clamp(geometry.boundingBox.max.z * job.scale, 0.35, 5);
    const pos = new Vector3(job.x, job.y, job.floor);
    let a;
    if (job.mob) {
      a = add(job, pos, rig);
      a.name = job.name;
      a.scale = job.scale;
      a.h = job.h;
      a.respawnSeconds = job.respawn;
      a.label.firstChild.textContent = job.level + '级 ' + job.name;
      a.label.hidden = true;
    } else if (job.critter) {
      a = rig;
      a.mesh.position.copy(pos);
      a.mesh.rotation.z = job.heading;
      feet(a, job.h);
    } else {
      job.preview = () => {
        const preview = pack.actor(job.kind);
        preview.mesh.scale.setScalar(job.scale);
        return preview;
      };
      a = residents.create(job, rig);
    }
    a.mesh.scale.setScalar(job.scale);
    Object.assign(a, { database: job, next: 0, rest: job.guid % 4 });
    live.set(job.guid, a);
  }

  function allowed(job) {
    const { x, y, z, mob } = job;
    if (
      services.some(
        (other) => other.name === job.name || Math.hypot(other.x - x, other.y - y) < (mob ? 14 : 2.4),
      )
    )
      return false;
    for (const a of animals) {
      if (a.home.distanceToSquared(job.at) < (mob ? 10 : 1.6) ** 2) return false;
    }
    for (const a of quests.npcs) {
      if ((a.database?.at ?? a.mesh.position).distanceToSquared(job.at) < (mob ? 12 : 1.7) ** 2) return false;
    }
    const floor = world.floor(x, y, z + 0.25);
    if (Math.abs(floor - z) > 2.4 || world.height.water(x, y) > floor + 0.5) return false;
    job.floor = floor;
    const point = job.at.clone().setZ(floor + 0.85);
    return !world.hit(point, new Vector3(0, 0, 1), 0.75);
  }

  function refresh() {
    const now = performance.now();
    for (const map of [cooldowns, failed]) for (const [id, end] of map) if (end <= now) map.delete(id);
    grid.update(player, enabled);
    lastScan.copy(player);
    scannedTiles = world.stream.stats.loaded;
    settled = false;
    const keep = new Set(),
      candidates = [];
    let mobs = 0,
      critters = 0;
    for (const a of live.values()) {
      const job = a.database;
      if (
        !enabled ||
        !world.stream.at(job.x, job.y) ||
        player.distanceToSquared(job.at) > retirement ** 2 ||
        a.corpseUntil <= now
      ) {
        release(a);
        continue;
      }
      keep.add(job.key);
      if (job.mob) mobs++;
      if (job.critter) critters++;
    }
    // Wait for all intersecting cells before ranking across a boundary.
    const ready = [...cells.values()].every((cell) => cell.rows);
    if (ready)
      for (const cell of cells.values())
        for (const row of cell.rows) {
          if (live.has(row.guid) || cooldowns.has(row.guid)) continue;
          const [x, y, z] = row.origin;
          const d2 = (player.x - x) ** 2 + (player.y - y) ** 2 + (player.z - z) ** 2;
          if (d2 > radius ** 2) continue;
          const zone = regionFor(world.atlas.areas, world.stream.area(x, y));
          if (!regions[zone]) continue;
          const job = jobFor(row, zone);
          if (!job || failed.has(job.key) || (job.mob && d2 < 9 ** 2)) continue;
          job.d2 = d2;
          job.at = new Vector3(x, y, z);
          candidates.push(job);
        }
    candidates.sort((a, b) => a.d2 - b.d2 || a.guid - b.guid);
    // Retain nearby actors through small changes in rank, but free a slot
    // when walking up to a new group in a densely populated district.
    let budget = 2;
    for (const job of candidates) {
      if (!budget) break;
      if ((job.mob && mobs >= 8) || (job.critter && critters >= 3)) continue;
      if (!allowed(job)) continue;
      let victim;
      if (live.size >= limit) {
        let far = job.d2 + 15 ** 2;
        for (const actor of live.values()) {
          if (actor.hostile || actor.dead || actor.returning || residents.engaged(actor)) continue;
          const distance = player.distanceToSquared(actor.database.at);
          if (distance > far) {
            far = distance;
            victim = actor;
          }
        }
        if (!victim) break;
      }
      const pack = packs.get(job.key);
      if (!pack) {
        if (pending.has(job.key)) keep.add(job.key);
        else if (pending.size < 2) {
          keep.add(job.key);
          load(job.key);
        }
        continue;
      }
      if (victim) release(victim);
      keep.add(job.key);
      spawn(job, pack);
      if (job.mob) mobs++;
      if (job.critter) critters++;
      budget--;
    }
    // A boundary crossing can have cells in flight while an appearance
    // is still streaming. Only cancel after the new neighborhood is known.
    if (!ready) return;
    for (const [key, c] of pending) if (!keep.has(key)) c.abort();
    settled = budget === 2 && !pending.size;
    for (const [key, pack] of packs)
      if (!keep.has(key)) {
        pack.dispose();
        packs.delete(key);
      }
  }

  function wander(a, dt) {
    const moving = patrol(a, dt, world);
    if (moving) a.mesh.rotation.z = a.database.heading;
    a.play(moving ? 4 : 0);
    a.mixer.update(dt);
  }
  function update(dt, underground) {
    if (!world.hasResidents) return;
    const active =
      !underground &&
      !world.inCave &&
      !world.stream.instance &&
      !human.flying &&
      !(human.airborne && player.z - world.height(player.x, player.y) > altitude) &&
      !!regions[regionFor(world.atlas.areas, world.stream.area(player.x, player.y))];
    if (active !== enabled || (scan -= dt) <= 0) {
      enabled = active;
      scan = interval;
      refresh();
    }
    for (const a of live.values()) {
      if (a.database.mob) continue;
      if (a.database.critter) {
        wander(a, dt);
        a.shadow.visible = player.distanceToSquared(a.mesh.position) < 30 ** 2;
      } else a.moving = !residents.engaged(a) && patrol(a, dt, world);
      a.shadow.position.copy(a.mesh.position);
      a.shadow.position.z += 0.04;
    }
  }
  return {
    update,
    killed,
    wander,
    live,
    cells,
    packs,
    pending,
    cooldowns,
    failed,
    get settled() {
      return (
        !world.hasResidents ||
        (settled && scannedTiles === world.stream.stats.loaded && player.distanceToSquared(lastScan) < 1)
      );
    },
  };
}
