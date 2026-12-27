import * as T from 'three';
import { collisions } from '/engine/rendering/collisions.js';
import { placement } from '/engine/rendering/renderer.js';
import { startWalk, safeStart } from './walk.js';
import { population } from './population.js';
import { travelUI } from './travel.js';

const V = T.Vector3,
  up = new V(0, 0, 1),
  down = new V(0, 0, -1);
const $ = (id) => document.getElementById(id);

// Collision meshes reuse the tile's typed arrays. They never enter the render
// scene. Registration follows ADT lifetime and is skipped in free camera mode.
export function tileCollision(tile, data, pack) {
  tile.registerTravel = (world, solid) => {
    if (tile.unregisterTravel) return;
    const meshes = [];
    function add(g, matrix, building, info) {
      const mesh = new T.Mesh(g, solid);
      mesh.applyMatrix4(matrix);
      mesh.userData.building = building;
      if (info) {
        mesh.userData.id = info.id;
        mesh.userData.cave = info.cave;
        mesh.userData.inn = info.inn;
        mesh.userData.audioRoom = info.audioRoom;
      }
      meshes.push(mesh);
    }
    for (const mesh of tile.layers.wmo.children) {
      let geometry = mesh.geometry;
      if (mesh.userData.collision) {
        geometry = new T.BufferGeometry();
        geometry.setAttribute('position', mesh.geometry.getAttribute('position'));
        geometry.setIndex(new T.BufferAttribute(pack.u16(mesh.userData.collision), 1));
      }
      add(geometry, mesh.matrix, true, mesh.userData);
    }
    for (const obj of Object.values(data.props)) {
      if (!obj.hull) continue;
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.BufferAttribute(pack.f32(obj.hull[0]), 3));
      g.setIndex(new T.BufferAttribute(pack.u16(obj.hull[1]), 1));
      for (const loc of obj.placements) add(g, placement(loc), false);
    }
    tile.unregisterTravel = world.register(meshes);
  };
  tile.detach = () => {
    tile.unregisterTravel?.();
    tile.unregisterTravel = null;
  };
}

function walkingWorld(stream) {
  const world = collisions(stream);
  const probe = new V(),
    dir = new V();
  function ground(x, y, z) {
    if (!stream.at(x, y)) return -Infinity;
    const floor = world.floor(x, y, z);
    // Cut ADT triangles have height samples but no visible floor. Require
    // a collision surface (e.g. the building above the cut) at that height.
    if (world.height.cut(x, y) && !world.hit(probe.set(x, y, floor + 0.12), down, 0.24)) return -Infinity;
    if (world.height.water(x, y) > floor + 0.45) return -Infinity;
    return floor;
  }
  function cast(p, v, d, floor, slope) {
    if (d <= 0) return Infinity;
    const hit = world.hit(p, v, d);
    let nearest = hit?.distance ?? Infinity;
    // Protect the chase camera against slopes behind the player.
    if (v.z < 0 || (d > 1 && v.z < 0.9)) {
      const steps = Math.ceil(Math.min(d, nearest) / 0.4);
      for (let i = 1; i <= steps; i++) {
        const r = Math.min(d, i * 0.4),
          x = p.x + v.x * r,
          y = p.y + v.y * r;
        if (stream.at(x, y) && !world.height.cut(x, y) && p.z + v.z * r <= world.height(x, y)) {
          nearest = Math.min(nearest, r);
          break;
        }
      }
    }
    if (slope) slope.copy(up);
    return nearest;
  }
  function step(p, dx, dy, feet, height) {
    const x = p.x + dx,
      y = p.y + dy,
      z = ground(x, y, p.z);
    if (!Number.isFinite(z) || z > p.z + 0.62 || z < p.z - 2.5) return false;
    const d = dir.set(dx, dy, 0).length() + 0.24;
    dir.normalize();
    if (
      world.hit(probe.copy(p).setZ(feet + 0.72), dir, d) ||
      world.hit(probe.copy(p).setZ(feet + height - 0.1), dir, d) ||
      world.hit(probe.set(x, y, z + 0.08), up, height + Math.max(0, feet - z) - 0.08)
    )
      return false;
    p.set(x, y, z);
    return true;
  }
  return Object.assign(world, { step, cast, ground });
}

function landingPoint(world, target, yaw) {
  const point = target.clone();
  for (let i = 0; i < 50; i++) {
    const r = i === 0 ? 0 : 3.5 * Math.sqrt(i);
    point.x = target.x + r * Math.cos(i * 2.4);
    point.y = target.y + r * Math.sin(i * 2.4);
    if (!world.stream.at(point.x, point.y)) continue;
    const terrain = world.height(point.x, point.y);
    point.z = Math.max(terrain + 0.5, Math.min(target.z, terrain + 320));
    const top = world.hit(point, down, Math.max(0.5, point.z - terrain + 1));
    point.z = top?.object.userData.building ? top.point.z : terrain;
    if (!Number.isFinite(world.ground(point.x, point.y, point.z))) continue;
    const spot = safeStart(world, point, yaw);
    if (spot) return spot;
  }
}

export function mapWalking({
  data,
  stream,
  scene,
  canvas,
  camera,
  signal,
  toast,
  release,
  restore,
  shadow,
  home,
}) {
  let walker, controller, entering, world;
  const solid = new T.MeshBasicMaterial({ side: T.DoubleSide });
  const options = { signal, map: true, toast, getWalker: () => walker, enter, leave };
  const controls = travelUI(options);
  function attach(tile) {
    if (world) tile.registerTravel(world, solid);
  }
  function leave() {
    if (walker) restore();
    controller?.abort();
    walker?.dispose();
    controller = walker = entering = null;
    for (const tile of stream.active.values()) tile.detach();
    world = null;
    camera.near = 0.25;
    camera.updateProjectionMatrix();
    $('stage').classList.remove('onFoot');
    $('pace').disabled = false;
    $('travelWalk').disabled = false;
    delete $('travelBar').dataset.state;
    $('travelBar').removeAttribute('aria-busy');
    release();
  }
  async function enter() {
    if (walker) return walker;
    if (entering && controller) return entering;
    const job = (controller = new AbortController());
    release();
    $('travelWalk').disabled = true;
    $('travelBar').setAttribute('aria-busy', 'true');
    entering = (async () => {
      try {
        world = walkingWorld(stream);
        for (const tile of stream.active.values()) attach(tile);
        const forward = camera.getWorldDirection(new V());
        const spot = landingPoint(world, camera.position, Math.atan2(forward.y, forward.x));
        if (!spot) throw Error('附近没有安全落脚点');
        const next = await startWalk({ ...spot, world }, scene, canvas, job.signal, shadow, null, {
          camera,
          toast,
          home: () => home(spot),
          changed: () => controls.update(),
        });
        if (job.signal.aborted) {
          next.dispose();
          return;
        }
        camera.near = 0.05;
        camera.updateProjectionMatrix();
        walker = next;
        walker.population = population(null, scene, shadow, walker, world, job.signal, data);
        $('pace').disabled = true;
        $('stage').classList.add('onFoot');
        $('travelWalk').disabled = false;
        $('travelBar').removeAttribute('aria-busy');
        controls.update();
        return walker;
      } catch (e) {
        if (!job.signal.aborted) {
          leave();
          toast(e.message);
        }
      }
    })();
    return entering;
  }
  signal.addEventListener(
    'abort',
    () => {
      leave();
      solid.dispose();
    },
    { once: true },
  );
  return {
    attach,
    controls,
    enter,
    get active() {
      return !!controller;
    },
    get collision() { return world; },
    get walker() {
      return walker;
    },
    frame(dt) {
      if (!walker) return;
      walker.update(dt);
      walker.population?.update(dt);
      const mode = walker.flying() ? 'fly' : walker.mount() ? 'ride' : 'walk';
      const bar = $('travelBar');
      if (bar.dataset.state !== mode) bar.dataset.state = mode;
    },
  };
}
