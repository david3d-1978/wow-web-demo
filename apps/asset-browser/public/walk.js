import * as T from 'three';
import { walkingLook } from './gear-controls.js';
import { resources } from './model-data.js';
import { travelMount } from './travel.js';
import { fitAvatar } from './fitting.js';

const V = T.Vector3;
const down = new V(0, 0, -1),
  up = new V(0, 0, 1);
const cell = (x) => Math.floor(x / 4);
const key = (x, y) => x * 65536 + y;

// Spatial index in WMO-local space. Retain views of the existing packet,
// never a second copy of vertex data or one JS object per triangle.
export function triangleIndex(groups, pack) {
  const cells = new Map(),
    large = [],
    surfaces = [];
  const ray = new T.Ray(),
    a = new V(),
    b = new V(),
    c = new V(),
    normal = new V(),
    hit = new V();
  const candidates = [];
  function triangle({ v, t, stride = 8 }, i) {
    a.fromArray(v, stride * t[i]);
    b.fromArray(v, stride * t[i + 1]);
    c.fromArray(v, stride * t[i + 2]);
  }
  for (const group of groups) {
    const surface = pack ? { v: pack.f32(group.v), t: pack.u16(group.collision ?? group.t) } : group;
    const id = surfaces.push(surface) - 1;
    let best = 0,
      center;
    for (let i = 0; i < surface.t.length; i += 3) {
      triangle(surface, i);
      const x0 = cell(Math.min(a.x, b.x, c.x)),
        x1 = cell(Math.max(a.x, b.x, c.x));
      const y0 = cell(Math.min(a.y, b.y, c.y)),
        y1 = cell(Math.max(a.y, b.y, c.y));
      if ((x1 - x0 + 1) * (y1 - y0 + 1) > 64) large.push(id, i);
      else
        for (let x = x0; x <= x1; x++)
          for (let y = y0; y <= y1; y++) {
            const k = key(x, y);
            let bucket = cells.get(k);
            if (!bucket) cells.set(k, (bucket = []));
            bucket.push(id, i);
          }
      // Single-room WMOs may have no portals. Try the broadest flat
      // indoor surface per group, but only accept a sheltered walkable span.
      if (group.indoor && Math.max(a.z, b.z, c.z) - Math.min(a.z, b.z, c.z) < 0.35) {
        const area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
        if (area > Math.max(3, best)) {
          best = area;
          center = new V()
            .add(a)
            .add(b)
            .add(c)
            .multiplyScalar(1 / 3);
        }
      }
    }
    if (center) candidates.push({ area: best, center });
  }

  function cast(origin, direction, length, floor = false, slope = null) {
    ray.set(origin, direction);
    const x0 = cell(origin.x),
      x1 = cell(origin.x + direction.x * length);
    const y0 = cell(origin.y),
      y1 = cell(origin.y + direction.y * length);
    let distance = Infinity;
    function test(bucket) {
      if (!bucket) return;
      for (let j = 0; j < bucket.length; j += 2) {
        triangle(surfaces[bucket[j]], bucket[j + 1]);
        if (!ray.intersectTriangle(a, b, c, false, hit)) continue;
        const d = hit.distanceTo(origin);
        if (d > length || d >= distance) continue;
        if (floor) {
          const nz = T.Triangle.getNormal(a, b, c, normal).z;
          if (floor === 'upward' ? nz < 0.62 : Math.abs(nz) < 0.52) continue;
        }
        if (slope) {
          slope.copy(normal);
          if (slope.z < 0) slope.negate();
        }
        distance = d;
      }
    }
    test(large);
    for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++)
      for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) test(cells.get(key(x, y)));
    return distance;
  }
  return { cast, candidates };
}

function collision(groups, pack) {
  const terrain = triangleIndex(groups, pack);
  const obstacles = new Set();
  function cast(origin, direction, length, floor = false, slope = null) {
    let d = terrain.cast(origin, direction, length, floor, slope);
    // Only WMO faces support the player. Furniture can unload independently.
    if (!floor) for (const hull of obstacles) d = Math.min(d, hull.cast(origin, direction, length));
    return d;
  }
  const from = new V(),
    dir = new V();
  function ground(x, y, z) {
    const h = z + 0.62;
    return h - cast(from.set(x, y, h), down, 3.6, true);
  }
  // A map click has no depth. Prefer the upward-facing surface nearest
  // this floor, never the underside of a ceiling or the adjacent storey.
  function levelGround(x, y, level) {
    let best = -Infinity;
    let top = level.high;
    for (let i = 0; i < 12 && top > level.low; i++) {
      const z = top - terrain.cast(from.set(x, y, top), down, top - level.low, 'upward');
      if (!Number.isFinite(z)) break;
      if (Math.abs(z - level.z) < Math.abs(best - level.z)) best = z;
      if (z <= level.z) break;
      top = z - 0.05;
    }
    return best;
  }
  function step(pos, dx, dy, feet, height) {
    const x = pos.x + dx,
      y = pos.y + dy;
    const floor = ground(x, y, pos.z);
    if (!Number.isFinite(floor)) return false;
    const len = dir.set(dx, dy, 0).length();
    dir.normalize();
    const base = Math.max(floor, feet);
    if (
      cast(from.set(pos.x, pos.y, feet + 0.7), dir, len + 0.21) < Infinity ||
      cast(from.set(pos.x, pos.y, feet + height - 0.15), dir, len + 0.21) < Infinity ||
      cast(from.set(x, y, floor + 0.08), up, base - floor + height - 0.08) < Infinity
    )
      return false;
    pos.set(x, y, floor);
    return true;
  }
  return { cast, acousticCast: terrain.cast, ground, levelGround, step, candidates: terrain.candidates, obstacles };
}

// Sample in rings but rank by 3D distance so a lower floor cannot win
// just because it is directly below the click. Only run on pick / entry.
export function safeStart(world, target, yaw, height = 1.92, level) {
  const probe = new V(),
    pos = new V(),
    dir = new V();
  let best,
    limit = 4.5 ** 2;
  function clear() {
    if (world.cast(probe.copy(pos).setZ(pos.z + 0.06), up, height) < Infinity) return false;
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      dir.set(Math.cos(a), Math.sin(a), 0);
      probe.copy(pos).addScaledVector(dir, 0.32);
      if (Math.abs(world.ground(probe.x, probe.y, pos.z) - pos.z) > 0.42) return false;
      if (world.cast(probe.setZ(pos.z + 0.45), up, height - 0.4) < Infinity) return false;
      if (
        world.cast(probe.copy(pos).setZ(pos.z + 0.62), dir, 0.36) < Infinity ||
        world.cast(probe.setZ(pos.z + height - 0.2), dir, 0.36) < Infinity
      )
        return false;
    }
    return true;
  }
  for (let ring = 0; ring <= 10 && (ring * 0.45) ** 2 <= limit; ring++) {
    const radius = ring * 0.45,
      count = Math.max(1, ring * 6);
    for (let i = 0; i < count; i++) {
      const angle = (i * 2 * Math.PI) / count;
      const x = target.x + radius * Math.cos(angle),
        y = target.y + radius * Math.sin(angle);
      pos.set(x, y, level ? world.levelGround(x, y, level) : world.ground(x, y, target.z));
      const d = pos.distanceToSquared(target);
      if (!Number.isFinite(d) || d > limit || !clear()) continue;
      // Leave at least one walkable exit, preferring the preview direction.
      for (const turn of [0, 1, -1, 2, -2, 3, -3, 4]) {
        const facing = yaw + (turn * Math.PI) / 4;
        probe.copy(pos);
        let steps = 0;
        while (
          steps < 5 &&
          world.step(probe, 0.2 * Math.cos(facing), 0.2 * Math.sin(facing), probe.z, height) &&
          Math.abs(probe.z - pos.z) < 0.7
        )
          steps++;
        if (steps < 5) continue;
        best = { spawn: pos.clone(), yaw: facing };
        limit = d;
        break;
      }
    }
  }
  return best;
}

export function prepareWalk(data, pack) {
  if (!data.walk) return;
  const world = collision(data.groups, pack);
  function tryDoor(x, y, z, u, v, room) {
    const yaw = Math.atan2(v, u),
      dx = Math.cos(yaw),
      dy = Math.sin(yaw);
    for (const offset of room ? [0] : [0, -0.65, 0.65, 1.4]) {
      const px = x + dx * offset,
        py = y + dy * offset;
      const h = world.ground(px, py, z);
      if (Math.abs(h - z) > 0.95) continue;
      const spawn = new V(px, py, h);
      const probe = spawn.clone();
      const ceiling = world.cast(probe.setZ(h + 0.1), up, 50);
      if (ceiling < 1.85 || (room && !Number.isFinite(ceiling))) continue;
      probe.copy(spawn);
      let steps = 0;
      while (steps < 10 && world.step(probe, dx * 0.2, dy * 0.2, probe.z, 1.92)) steps++;
      if (steps === 10) return { spawn, yaw, world };
    }
  }
  for (const door of data.walk) {
    const route = tryDoor(...door, false);
    if (route) return route;
  }
  for (const { center: p } of world.candidates.sort((a, b) => b.area - a.area)) {
    for (const [x, y] of [
      [1, 0],
      [0, 1],
      [-1, 0],
      [0, -1],
    ]) {
      const route = tryDoor(p.x, p.y, p.z, x, y, true);
      if (route) return route;
    }
  }
}

const keys = new Set([
  'KeyW',
  'KeyS',
  'KeyA',
  'KeyD',
  'KeyQ',
  'KeyE',
  'KeyR',
  'KeyV',
  'KeyX',
  'Space',
  'Home',
]);
export async function startWalk({ spawn, yaw, world }, scene, canvas, signal, shadow, pick, options) {
  const response = await fetch('/api/raids', { signal });
  if (!response.ok) throw Error('无法载入漫游角色');
  const look = await walkingLook(await response.json(), signal);
  const bundle = await resources(look.fid, { walk: 1, raid: look.raid }, signal);
  const avatar = fitAvatar(bundle, scene, signal);
  try {
    await avatar.equip(look, signal);
    signal.throwIfAborted();
  } catch (e) {
    avatar.dispose();
    throw e;
  }
  const { rig } = avatar;
  const camera = options.camera ?? new T.PerspectiveCamera(57, 1, 0.04, 1800);
  camera.up.copy(up);
  const pos = spawn.clone(),
    pivot = new V(),
    back = new V();
  const height = T.MathUtils.clamp(rig.height, 1.35, 2.25);
  // Share the studio contact shadow geometry and material. Its local
  // transform follows the floor, including ramps, while the avatar jumps.
  const contact = shadow.clone();
  const slope = new V();
  bundle.root.add(contact);
  const held = new Set();
  let facing,
    view,
    pitch,
    zoom,
    distance,
    landing,
    jump,
    velocity,
    buttons,
    auto,
    walking = false;
  const body = new T.Object3D();
  const riding = travelMount({
    rig,
    body,
    contact,
    world,
    scene,
    signal,
    notice: options.toast,
    grounded: () => !jump && !velocity,
    changed: () => {
      zoom = riding.mount() ? 10 : 5.8;
      options.changed();
    },
  });
  function release() {
    held.clear();
    buttons = 0;
    auto = false;
  }
  let revision = 0;
  function reset() {
    revision++;
    riding.clear();
    options.changed();
    release();
    pos.copy(spawn);
    facing = view = yaw;
    pitch = 0.21;
    distance = zoom = 5.8;
    landing = 0;
    jump = velocity = 0;
    avatar.reset();
  }
  reset();
  const start = pick && safeStart(world, pick.target, pick.yaw, height);
  if (start) {
    pos.copy(start.spawn);
    facing = view = start.yaw;
  }
  body.position.copy(pos);
  scene.add(bundle.root);
  const on = (el, type, fn) => el.addEventListener(type, fn, { signal, passive: false });
  on(window, 'keydown', (e) => {
    if (
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      !keys.has(e.code) ||
      e.target.matches?.('input,select,textarea') ||
      !document.getElementById('travelPicker').hidden ||
      document.querySelector('dialog[open]')
    )
      return;
    e.preventDefault();
    if (e.repeat) return;
    held.add(e.code);
    if (e.code === 'Home') {
      if (world.stream && !world.stream.at(spawn.x, spawn.y)) {
        options.home();
        return;
      }
      reset();
    }
    if (e.code === 'KeyV') walking = !walking;
    if (e.code === 'KeyR') auto = !auto;
    if (e.code === 'KeyW' || e.code === 'KeyS') auto = false;
    if (e.code === 'Space' && !jump && !velocity && !riding.flying()) {
      if (!riding.lift()) velocity = 7.6;
    }
  });
  on(window, 'keyup', (e) => held.delete(e.code));
  on(window, 'blur', release);
  on(document, 'visibilitychange', release);
  on(document, 'focusin', (e) => {
    if (e.target.matches('input,select,textarea,dialog *')) release();
  });
  on(canvas, 'contextmenu', (e) => e.preventDefault());
  on(canvas, 'pointerdown', (e) => {
    document.activeElement?.blur();
    canvas.setPointerCapture(e.pointerId);
    buttons = e.buttons;
    if (buttons & 2) facing = view;
  });
  on(canvas, 'pointermove', (e) => {
    if (!buttons) return;
    buttons = e.buttons;
    view -= e.movementX * 0.005;
    pitch = T.MathUtils.clamp(pitch + e.movementY * 0.005, -1.15, 1.34);
    if (buttons & 2) facing = view;
  });
  on(canvas, 'pointerup', (e) => (buttons = e.buttons));
  on(canvas, 'lostpointercapture', () => (buttons = 0));
  on(canvas, 'wheel', (e) => {
    e.preventDefault();
    zoom = T.MathUtils.clamp(zoom * Math.exp(e.deltaY * 0.001), 0.35, 14);
  });
  const keyDown = (code) => Number(held.has('Key' + code));
  function update(dt) {
    const right = buttons & 2;
    const ad = keyDown('A') - keyDown('D');
    if (!right) facing += ad * 2.65 * dt;
    const forward = Number(auto || held.has('KeyW') || (buttons & 3) === 3) - keyDown('S');
    const strafe = Math.sign(keyDown('Q') - keyDown('E') + (right ? ad : 0));
    const moving = forward || strafe;
    if (!buttons && (moving || ad)) {
      const angle = facing - view;
      view += Math.atan2(Math.sin(angle), Math.cos(angle)) * (1 - Math.exp(-12 * dt));
    }
    const mount = riding.mount();
    const clearance = mount?.height ?? height;
    if (riding.flying()) {
      riding.fly(dt, facing, forward, strafe, Number(held.has('Space')) - keyDown('X'));
      pos.copy(body.position);
    } else if (moving) {
      const speed = mount ? (world.stream ? mount.speed : 1.5) : 1;
      const distance = (walking ? 2.5 : forward < 0 ? 4.3 : 6.94) * dt * speed;
      const angle = facing + Math.atan2(strafe, forward);
      const n = Math.max(1, Math.ceil(distance / 0.18));
      const dx = (Math.cos(angle) * distance) / n,
        dy = (Math.sin(angle) * distance) / n;
      for (let i = 0; i < n; i++) {
        const feet = pos.z + jump;
        if (
          !world.step(pos, dx, dy, feet, clearance) &&
          !(Math.abs(dx) > 0.0001 && world.step(pos, dx, 0, feet, clearance)) &&
          !(Math.abs(dy) > 0.0001 && world.step(pos, 0, dy, feet, clearance))
        )
          break;
        if (jump) jump = Math.max(0, feet - pos.z);
      }
    }
    landing = Math.max(0, landing - dt);
    if (jump || velocity) {
      jump = Math.max(0, jump + dt * (velocity - 9.65 * dt));
      velocity -= 19.3 * dt;
      if (velocity > 0) {
        const limit = world.cast(pivot.copy(pos).setZ(pos.z + 0.1), up, clearance + jump) - clearance + 0.1;
        if (jump > limit) {
          jump = Math.max(0, limit);
          velocity = 0;
        }
      }
      if (!jump) {
        velocity = 0;
        landing = 0.15;
      }
    }
    const locomotion = !moving ? 0 : forward < 0 ? 13 : walking ? 4 : 5;
    const base = jump ? (velocity > 4 ? 37 : 38) : landing && !moving ? 39 : locomotion;
    if (!riding.flying()) {
      body.position.copy(pos).z += jump;
      body.rotation.set(
        0,
        0,
        facing + Math.atan2(strafe, Math.abs(forward) || 0.65) * (forward < 0 ? -1 : 1),
      );
    }
    if (mount) riding.animate(dt, base);
    else {
      rig.mesh.position.copy(body.position);
      rig.mesh.rotation.copy(body.rotation);
      rig.play(base);
      rig.mixer.update(dt);
    }
    pivot.copy(body.position).z += clearance * 0.72;
    back.set(-Math.cos(view) * Math.cos(pitch), -Math.sin(view) * Math.cos(pitch), Math.sin(pitch));
    // Pull in immediately at a wall and ease back out after clearing it.
    const desired = Math.max(0.04, Math.min(zoom, world.cast(pivot, back, zoom + 0.24) - 0.24));
    distance = Math.min(desired, distance + (desired - distance) * (1 - Math.exp(-8 * dt)));
    bundle.root.visible = distance > 0.82;
    camera.position.copy(pivot).addScaledVector(back, distance);
    camera.lookAt(pivot);
    const aspect = canvas.width / canvas.height;
    if (camera.aspect !== aspect) {
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
    }
    contact.visible =
      !riding.flying() &&
      Number.isFinite(world.cast(pivot.copy(pos).setZ(pos.z + 0.12), down, 0.2, true, slope));
    contact.position.copy(pos).z += 0.025;
    contact.scale.setScalar(1.6 - 0.25 * jump);
    contact.quaternion.setFromUnitVectors(up, slope);
    riding.effects(dt, camera, bundle.root.visible);
    rig.mesh.visible = mount?.mode !== 'form';
    avatar.update(dt, camera, bundle.root.visible && rig.mesh.visible);
  }
  function teleport(spot) {
    const oldZoom = zoom;
    reset();
    pos.copy(spot.spawn);
    facing = view = spot.yaw;
    distance = zoom = oldZoom;
  }
  return {
    camera,
    update,
    reset,
    ...riding,
    resume(point) {
      if (point[2] <= pos.z + 0.5 || point[2] > Math.max(240, pos.z + 85)) return;
      body.position.copy(pos);
      body.position.z = point[2];
      if (riding.lift()) pos.copy(body.position);
      else body.position.copy(pos);
    },
    dispose() {
      riding.clear();
      avatar.dispose();
    },
    position: pos,
    get onFoot() { return !riding.mount() && !jump; },
    start,
    get height() {
      return riding.mount()?.height ?? height;
    },
    teleport,
    get facing() {
      return facing;
    },
    get revision() {
      return revision;
    },
  };
}
