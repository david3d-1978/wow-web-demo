import * as T from 'three';
import { animateRig, updateActors } from '/engine/rendering/renderer.js';
import { Bilingual, ui, attr } from './language.js';
import { resources } from './model-data.js';
import { populationCells, altitude, radius, retirement, interval } from '/engine/rendering/population.js';
import { textures } from './scene-textures.js';
import { spatialAudio } from '/engine/animation/spatial.js';
import { residents } from './residents.js';
import { tourAudio } from './tour-audio.js';

const V = T.Vector3,
  up = new V(0, 0, 1);
const $ = (id) => document.getElementById(id);
const activeLimit = 20;
const offsets = [
  [0, 0],
  [0.75, 0],
  [-0.75, 0],
  [0, 0.75],
  [0, -0.75],
  [1.5, 0],
  [-1.5, 0],
  [0, 1.5],
  [0, -1.5],
];
// Search only the hinted storey. In a multi-level inn or cave the roof
// or a bridge above the route is not an acceptable substitute.
function place(job, world) {
  const [x, y, z] = job.path[0],
    p = new V();
  for (const [dx, dy] of offsets) {
    const floor = world.ground(x + dx, y + dy, z + 0.45);
    if (!Number.isFinite(floor) || Math.abs(floor - z) > (world.stream ? 2.4 : 1.55)) continue;
    p.set(x + dx, y + dy, floor + 0.1);
    if (world.cast(p, up, Math.max(job.height - 0.1, 0.5)) < Infinity) continue;
    p.z = floor;
    return p;
  }
}

function patrol(job, world, dt) {
  if (job.wait > 0 || job.path.length < 2) return false;
  const [x, y] = job.path[job.next];
  const dx = x - job.pos.x,
    dy = y - job.pos.y,
    d = Math.hypot(dx, dy);
  if (d > 0.12) {
    job.facing = Math.atan2(dy, dx);
    let left = Math.min(job.speed * (job.path[job.next][4] === 1 ? 2.4 : 1) * dt, d);
    while (left > 0) {
      const step = Math.min(0.15, left);
      if (!world.step(job.pos, (dx / d) * step, (dy / d) * step, job.pos.z, Math.max(0.65, job.height)))
        break;
      left -= step;
    }
    if (left <= 0) return true;
    // A newly loaded chair, wall or missing floor may shorten this leg.
    job.direction *= -1;
    job.next = T.MathUtils.clamp(job.next + job.direction, 0, job.path.length - 1);
    job.wait = 1.5;
  } else {
    if (job.route) {
      const [, , , delay, , yaw] = job.path[job.next];
      job.wait = Math.min(300, delay / 1000 || 0);
      if (yaw != null) job.facing = yaw;
      job.next += job.direction;
      if (job.next >= job.path.length || job.next < 1) {
        job.next = 1;
        job.direction = 1;
      }
      return false;
    }
    if (job.next === 0 || job.next === job.path.length - 1) {
      job.direction *= -1;
      job.wait = 2 + Math.random() * 3;
    }
    job.next += job.direction;
  }
  return false;
}

function release(bundle) {
  bundle.root.removeFromParent();
  for (const [geometry] of bundle.geometry.values()) geometry.dispose();
  for (const mat of bundle.pack.materials.values()) mat.dispose();
  if (bundle.release) bundle.release();
  else for (const map of bundle.maps) map.dispose();
}

export async function worldSpawns(fid, signal) {
  try {
    const result = await fetch('/api/population?id=' + fid, { signal });
    if (result.ok) return await result.json();
  } catch (e) {
    if (!signal.aborted) console.warn('World index', e);
  }
  return null;
}

// WMO footprints also enclose outdoor terrain, unrelated floors and rooms
// changed since 3.3.5. Reject these before loading a single actor.
export function compatibleSpawns(source, world) {
  const jobs = [];
  for (const row of source?.jobs ?? []) {
    const [x, y, z] = row.origin;
    if (Math.abs(world.ground(x, y, z + 0.45) - z) > (world.stream ? 2.4 : 1.55)) continue;
    if (!Number.isFinite(row.scale) || row.scale <= 0 || row.scale > 8) continue;
    const path = [row.origin];
    for (const point of row.path) {
      if (world.stream && (Math.hypot(point[0] - x, point[1] - y) > 42 || Math.abs(z - point[2]) > 6)) break;
      path.push(point);
    }
    if (!row.route && row.wander > 0) {
      const a = row.guid * 2.39996,
        d = Math.min(row.wander, 7);
      path.push([x + Math.cos(a) * d, y + Math.sin(a) * d, z]);
    }
    const critter = row.type === 8;
    const voice =
      { 5595: 547880, 295: 552187, 3678: 556579, 68: 552211 }[row.entry] ??
      { 878772: 547893, 950080: 550438, 124198: 550438, 125559: 558877, 125851: 559973, 125969: 559973 }[
        row.model
      ];
    jobs.push({
      ...row,
      path,
      voice,
      hostile:
        !critter &&
        (row.type !== 7 ||
          row.en === 'Druid of the Fang' ||
          /^(Defias |Riverpaw |Kobold |Murloc )/.test(row.en)),
      speed: T.MathUtils.clamp(row.speed, 0.5, 6),
      height: T.MathUtils.clamp((critter ? 0.7 : 1.9) * row.scale, 0.4, 4),
    });
  }
  return jobs;
}

export function population(fid, scene, shadow, walker, world, signal, source, sound, decor) {
  const outdoor = !!world.stream;
  const grid =
    outdoor && source.populationMap != null
      ? populationCells((i, j) => '/api/outdoor?wdt=' + source.id + '&i=' + i + '&j=' + j)
      : null;
  const area = outdoor ? null : residents(fid);
  const automatic = outdoor ? [] : compatibleSpawns(source, world);
  const presets = area?.jobs ?? [];
  let jobs = automatic.length ? automatic : presets;
  const panel = $('tourPanel'),
    button = $('tourPeople'),
    selector = $('tourSource');
  // A building can have its own soundtrack with no NPC database or preset.
  const audio = sound || area ? tourAudio(sound, area, signal) : null;
  const spatial = outdoor
    ? null
    : spatialAudio({
        signal,
        decor,
        enabled: () => audio?.enabled ?? $('tourSound').getAttribute('aria-pressed') === 'true',
      });
  $('tourSound').hidden = !audio && !jobs.length;
  if (!audio && !outdoor)
    $('tourSound').addEventListener(
      'click',
      () => {
        const btn = $('tourSound');
        btn.setAttribute('aria-pressed', String(btn.getAttribute('aria-pressed') !== 'true'));
        spatial.unlock();
      },
      { signal },
    );
  button.hidden = !grid && !jobs.length;
  selector.hidden = !grid && !automatic.length;
  selector.disabled = !presets.length;
  if (outdoor) {
    $('decor').hidden = true;
    $('decorBar').hidden = !grid;
  }
  panel.hidden = !grid && !audio && !jobs.length;
  signal.addEventListener(
    'abort',
    () => {
      panel.hidden = true;
      if (outdoor) $('decorBar').hidden = true;
    },
    { once: true },
  );
  if (!grid && !jobs.length) return;
  function describe() {
    const auto = jobs === automatic;
    ui(selector, auto ? '数据库' : '场景预设');
    selector.setAttribute('aria-pressed', String(auto));
    const routes = jobs.filter((j) => j.path.length > 1 && (!auto || j.route)).length;
    const map = auto ? 'Map ' + source.map + ' · ' : '';
    attr(
      selector,
      'title',
      new Bilingual(
        map + jobs.length + ' 个站位 · ' + routes + ' 条巡逻路线',
        map + jobs.length + ' spawns · ' + routes + ' patrols',
      ),
    );
  }
  if (grid) {
    ui(selector, '数据库');
    selector.setAttribute('aria-pressed', 'true');
  } else describe();
  // A single compact texture batch at a time, separate from terrain streaming.
  const pool = grid ? textures() : null;
  const samples = new WeakMap();
  const assets = new Map(),
    active = new Set(),
    pending = new Map(),
    failed = new Set();
  const labels = $('residents');
  const camera = walker.camera;
  const point = new V(),
    ray = new V(),
    screen = new V();
  let scan = 0,
    time = 0,
    voiceAt = 0,
    enabled = button.getAttribute('aria-pressed') === 'true';
  for (const job of [...presets, ...automatic]) job.start = new V().fromArray(job.path[0]);
  selector.addEventListener(
    'click',
    () => {
      clear();
      jobs = jobs === automatic ? presets : automatic;
      describe();
      scan = 0;
    },
    { signal },
  );
  function remove(job) {
    job.label.remove();
    job.shadow.removeFromParent();
    job.rig.mesh.removeFromParent();
    job.rig.mesh.skeleton.dispose();
    job.rig.mixer.stopAllAction();
    job.rig.mixer.uncacheRoot(job.rig.mesh);
    job.rig = job.shadow = job.label = null;
    active.delete(job);
  }
  function report() {
    $('tourCount').textContent = String(active.size);
    if (!grid) return;
    const stats =
      'Map ' +
      source.populationMap +
      ' · ' +
      grid.cells.size +
      ' / 4 · ' +
      assets.size +
      ' M2 · ' +
      (pool.bytes / 1048576).toFixed(1) +
      ' MiB';
    if (selector.title !== stats) attr(selector, 'title', stats);
  }
  function clear() {
    grid?.clear();
    if (grid) jobs = [];
    for (const task of pending.values()) task.abort();
    for (const job of active) remove(job);
    for (const bundle of assets.values()) release(bundle);
    assets.clear();
    report();
  }
  button.addEventListener(
    'click',
    () => {
      enabled = !enabled;
      button.setAttribute('aria-pressed', String(enabled));
      if (!enabled) clear();
      scan = 0;
    },
    { signal },
  );
  signal.addEventListener('abort', clear, { once: true });

  async function fetchRole(kind) {
    const task = new AbortController();
    pending.set(kind, task);
    try {
      const asset = await resources(null, { resident: kind }, task.signal, pool);
      if (task.signal.aborted || !enabled) {
        release(asset);
        return;
      }
      scene.add(asset.root);
      assets.set(kind, asset);
      scan = grid ? Math.min(scan, 0.1) : 0;
    } catch (e) {
      if (!task.signal.aborted) {
        if (failed.size >= 128) failed.delete(failed.values().next().value);
        failed.add(kind);
        console.warn('Resident', kind, e);
      }
    } finally {
      pending.delete(kind);
    }
  }
  function add(job, bundle) {
    const pos = job.placed ?? place(job, world);
    job.placed = null;
    if (!pos) return;
    const rig = bundle.pack.createRig(bundle.data.actor, job.kind);
    if (job.guid) {
      if (!rig.mesh.geometry.boundingBox) rig.mesh.geometry.computeBoundingBox();
      job.height = T.MathUtils.clamp(rig.mesh.geometry.boundingBox.max.z * job.scale, 0.4, 6);
    }
    rig.mesh.position.copy(pos);
    rig.mesh.rotation.z = job.facing;
    rig.mesh.scale.setScalar(job.scale);
    const contact = shadow.clone();
    contact.visible = true;
    contact.scale.setScalar(Math.min(2, job.height * 0.85));
    bundle.root.add(contact);
    const label = document.createElement('span');
    if (job.guid) {
      label.dataset.guid = job.guid;
      if (job.route) label.dataset.route = job.route;
    }
    label.className = job.hostile ? 'hostile' : 'friendly';
    ui(label, new Bilingual(job.zh, job.en));
    labels.append(label);
    Object.assign(job, {
      rig,
      label,
      shadow: contact,
      pos,
      wait: Math.random() * 1.5,
      next: 1,
      direction: 1,
      action: 0,
      emote: 0,
      gesture: time + 2 + Math.random() * 8,
      near: false,
      seen: false,
    });
    active.add(job);
  }
  // Keep the same job while its cell is resident. Validate only nearby sites
  // on loaded ADTs, so loading one tile cannot poison its neighbour.
  function nearby() {
    const p = walker.position;
    grid.update(p, true);
    const found = new Map();
    for (const job of active) {
      if (world.stream.at(job.pos.x, job.pos.y)) found.set(job.guid, job);
    }
    for (const cell of grid.cells.values()) {
      for (const row of cell.rows ?? []) {
        const [x, y, z] = row.origin;
        if (found.has(row.guid) || (x - p.x) ** 2 + (y - p.y) ** 2 + (z - p.z) ** 2 > radius ** 2) continue;
        const tile = world.stream.at(x, y);
        if (!tile) continue;
        let sites = samples.get(tile);
        if (!sites) samples.set(tile, (sites = new WeakMap()));
        if (!sites.has(row)) {
          const [job] = compatibleSpawns({ jobs: [row] }, world);
          if (job) job.start = new V(x, y, z);
          sites.set(row, job);
        }
        const job = sites.get(row);
        if (job && !job.blocked) found.set(row.guid, job);
      }
    }
    return [...found.values()];
  }

  function scanArea() {
    if (grid) jobs = nearby();
    const wanted = [];
    for (const job of jobs) {
      if (failed.has(job.kind)) continue;
      const d = (job.pos && active.has(job) ? job.pos : job.start).distanceToSquared(walker.position);
      job.distance = d;
      const range = grid ? radius : job.guid ? 64 : 48;
      if (d < (active.has(job) ? (grid ? retirement : range + 10) : range) ** 2) wanted.push(job);
    }
    const rank = (j) => j.distance - (grid && active.has(j) ? 15 ** 2 : 0);
    wanted.sort((a, b) => rank(a) - rank(b));
    wanted.length = Math.min(wanted.length, grid ? 16 : activeLimit);
    for (const [kind, task] of pending) if (!wanted.some((j) => j.kind === kind)) task.abort();
    for (const job of active) if (!wanted.includes(job)) remove(job);
    for (const [kind, bundle] of assets) {
      if (wanted.some((j) => j.kind === kind)) continue;
      release(bundle);
      assets.delete(kind);
    }
    let budget = grid ? 2 : activeLimit;
    for (const job of wanted) {
      if (!budget) break;
      if (active.has(job) || job.blocked) continue;
      const asset = assets.get(job.kind);
      if (!asset && (pending.size >= (pool ? 1 : 2) || pending.has(job.kind))) continue;
      if (grid && !job.placed && !(job.placed = place(job, world))) {
        job.blocked = true;
        continue;
      }
      if (asset) {
        add(job, asset);
        budget--;
      } else void fetchRole(job.kind);
    }
    for (const job of active) {
      point.copy(job.pos).z += job.height * 0.78;
      const len = ray.subVectors(point, camera.position).length();
      job.seen =
        (grid && job.distance > 24 ** 2) ||
        len < 0.25 ||
        world.cast(camera.position, ray.normalize(), len - 0.16) === Infinity;
      const dist = job.pos.distanceTo(walker.position);
      if (dist > 10) job.near = false;
      if (!job.near && job.seen && dist < 6 && time >= voiceAt && job.voice && !job.hostile) {
        job.near = true;
        job.wait = 2.4;
        job.greet = time + 2.4;
        job.emote = job.rig.actions[67] ? 67 : 60;
        job.action = time + 1.75;
        voiceAt = time + 5.5;
      }
    }
    report();
  }
  const occupied = [];
  function nameplate(job) {
    const label = job.label;
    if (!job.seen || job.distance > 24 ** 2) {
      label.hidden = true;
      return;
    }
    screen.copy(job.pos).z += job.height + 0.18;
    screen.project(camera);
    const x = (screen.x + 1) * 0.5,
      y = (1 - screen.y) * 0.5;
    if (
      screen.z < -1 ||
      screen.z > 1 ||
      x < 0.055 ||
      x > 0.945 ||
      y < 0.075 ||
      y > 0.92 ||
      occupied.some((n) => Math.abs(n.x - x) < 0.14 && Math.abs(n.y - y) < 0.035)
    ) {
      label.hidden = true;
      return;
    }
    job.x = x;
    job.y = y;
    occupied.push(job);
    label.hidden = false;
    label.style.left = x * 100 + '%';
    label.style.top = y * 100 + '%';
  }
  function update(dt) {
    if (spatial) {
      spatial.update(camera, walker.position, [active], {world, fid, onFoot: walker.onFoot});
      audio?.blend(spatial.indoorMix);
    }
    if (!enabled || document.hidden) return;
    if (
      grid &&
      walker.flying() &&
      walker.position.z - world.height(walker.position.x, walker.position.y) > altitude
    ) {
      if (grid.cells.size) clear();
      scan = 0;
      return;
    }
    time += dt;
    camera.updateMatrixWorld();
    if ((scan -= dt) <= 0) {
      scan = interval;
      scanArea();
    }
    occupied.length = 0;
    for (const job of active) {
      const { rig, pos } = job;
      if (grid && job.distance > 28 ** 2) {
        job.elapsed = (job.elapsed || 0) + dt;
        if (job.elapsed < 0.1) continue;
      }
      const delta = job.elapsed || dt;
      job.elapsed = 0;
      job.wait -= delta;
      const moving = patrol(job, world, delta);
      const visible = job.seen || job.distance < 12 ** 2;
      job.shadow.visible = rig.mesh.visible = visible;
      if (!visible) {
        job.label.hidden = true;
        continue;
      }
      if (!moving && time >= job.gesture) {
        const action = [60, 66, 67].filter((k) => rig.actions[k]);
        job.emote = action[Math.floor(Math.random() * action.length)] ?? 0;
        job.action = time + Math.min(2, rig.duration(job.emote));
        job.gesture = time + 6 + Math.random() * 10;
      }
      const facing =
        job.greet > time ? Math.atan2(walker.position.y - pos.y, walker.position.x - pos.x) : job.facing;
      const angle = facing - rig.mesh.rotation.z;
      rig.mesh.rotation.z += Math.atan2(Math.sin(angle), Math.cos(angle)) * (1 - Math.exp(-9 * delta));
      rig.mesh.position.copy(pos);
      job.shadow.position.copy(pos).z += 0.025;
      const walk = job.path[job.next]?.[4] === 1 && rig.actions[5] ? 5 : 4;
      rig.play(moving ? walk : time < job.action ? job.emote : 0);
      animateRig(rig, delta, camera);
      nameplate(job);
    }
    for (const asset of assets.values()) updateActors(asset.root, dt, camera);
  }
  return { update, active, refresh: () => (scan = 0) };
}
