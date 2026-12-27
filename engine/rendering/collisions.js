import * as T from '/three/three.module.js';

const V = T.Vector3;
export function collisions(stream) {
  const { height } = stream;
  const cells = new Map(),
    ray = new T.Raycaster(),
    down = new V(0, 0, -1);
  function add(mesh, index) {
    mesh.updateMatrixWorld();
    const box = new T.Box3().setFromObject(mesh);
    // Most airborne probes pass well above the scenery in these cells.
    mesh.userData.low = box.min.z;
    mesh.userData.high = box.max.z;
    for (let x = Math.floor(box.min.x / 12); x <= box.max.x / 12; x++)
      for (let y = Math.floor(box.min.y / 12); y <= box.max.y / 12; y++) {
        const key = x + ',' + y;
        if (!cells.has(key)) cells.set(key, new Set());
        cells.get(key).add(mesh);
        index.push([key, mesh]);
      }
  }
  function roomAt(p) {
    const cell = cells.get(Math.floor(p.x / 12) + ',' + Math.floor(p.y / 12));
    if (!cell) return;
    ray.set(new V(p.x, p.y, p.z + 0.55), down);
    ray.far = 2.15;
    let room;
    for (const m of cell) {
      if (!m.userData.audioRoom || m.userData.high < p.z - 1.6 || m.userData.low > p.z + 0.55) continue;
      const hit = ray.intersectObject(m, false)[0];
      if (hit) {
        ray.far = hit.distance;
        room = m.userData;
      }
    }
    return room;
  }
  const stepPoint = new V();
  function footing(p) {
    const floor = hit(stepPoint.copy(p).setZ(p.z + 0.3), down, 0.85)?.object.userData;
    return floor?.inn ? 'wood' : floor?.building ? 'stone' : 'dirt';
  }
  function innAt(p) {
    const cell = cells.get(Math.floor(p.x / 12) + ',' + Math.floor(p.y / 12));
    if (!cell) return false;
    for (const m of cell) {
      if (!m.userData.inn || m.userData.high < p.z - 1.6 || m.userData.low > p.z + 0.55) continue;
      ray.set(new V(p.x, p.y, p.z + 0.55), down);
      ray.far = 2.15;
      if (ray.intersectObject(m, false).length) return true;
    }
    return false;
  }
  function acousticCast(p, v, length) {
    return hit(p, v, length, true)?.distance ?? Infinity;
  }
  function hit(p, v, distance, wallsOnly = false) {
    ray.set(p, v);
    ray.far = distance;
    const list = new Set();
    const end = p.z + v.z * distance,
      lo = Math.min(p.z, end),
      hi = Math.max(p.z, end);
    for (let i = 0, n = Math.ceil(distance / 4); i <= n; i++) {
      const a = (distance * i) / n;
      const key = Math.floor((p.x + v.x * a) / 12) + ',' + Math.floor((p.y + v.y * a) / 12);
      for (const m of cells.get(key) || []) {
        if (wallsOnly && !m.userData.building) continue;
        if (m.userData.high >= lo && m.userData.low <= hi) list.add(m);
      }
    }
    return ray.intersectObjects([...list], false)[0];
  }
  // Probe the occupied storey, not the footprint of the whole WMO. A hill
  // can have several galleries beneath it, with open sky above the summit.
  const up = new V(0, 0, 1);
  function shelter(p) {
    const floor = hit(new V(p.x, p.y, p.z + 0.55), down, 2.3)?.object.userData;
    const ceiling = hit(new V(p.x, p.y, p.z + 1.25), up, 45);
    const roof = ceiling?.object.userData;
    const buried = p.z < height(p.x, p.y) - 1 && !height.cut(p.x, p.y);
    const cave = !!((floor?.cave || roof?.cave) && (buried || roof?.cave || floor?.indoor));
    return { cave, covered: cave || !!roof?.building || !!floor?.indoor, hall: !!roof?.building && ceiling.distance > 8 };
  }
  function floor(x, y, z) {
    if (stream.instance && x > 4000) {
      const ground = hit(new V(x, y, z + 0.62), down, 5);
      return ground?.point.z ?? -55;
    }
    const ground = height(x, y);
    const hole = height.cut(x, y);
    const tunnel = underMoonbrook(x, y, z) || belowCave(x, y, z, ground);
    const top = hit(new V(x, y, z + (tunnel ? 0.62 : 0.52)), down, hole || tunnel ? 12 : 3);
    if ((hole || tunnel) && top) return top.point.z;
    return Math.max(ground, top?.point.z ?? -Infinity);
  }
  function underMoonbrook(x, y, z) {
    return x < -1613 && x > -1905 && y > 1390 && y < 1655 && (height.cut(x, y) || z < height(x, y) - 0.45);
  }
  function belowCave(x, y, z, ground) {
    if (z >= ground - 0.45) return false;
    const cell = cells.get(Math.floor(x / 12) + ',' + Math.floor(y / 12));
    if (cell)
      for (const m of cell) {
        if (m.userData.cave && m.userData.low < z + 1 && m.userData.high > z - 2) return true;
      }
    return false;
  }
  function move(p, dx, dy) {
    const x = p.x + dx,
      y = p.y + dy;
    const inside = stream.instance && x > 4000;
    if (!inside && !stream.at(x, y)) return false;
    const indoor = inside || underMoonbrook(p.x, p.y, p.z) || belowCave(p.x, p.y, p.z, height(p.x, p.y));
    const v = new V(dx, dy, 0),
      d = v.length();
    if (!d) return false;
    const next = floor(x, y, p.z);
    if (
      hit(new V(p.x, p.y, p.z + 0.72), v.normalize(), d + (indoor ? 0.2 : 0.33)) ||
      next > p.z + (indoor ? 0.62 : 0.5) ||
      (indoor && p.z - next > 3.5)
    )
      return false;
    p.x = x;
    p.y = y;
    return true;
  }
  function register(colliders) {
    const index = [];
    for (const mesh of colliders) add(mesh, index);
    return () => {
      for (const [key, mesh] of index) {
        const cell = cells.get(key);
        cell.delete(mesh);
        if (!cell.size) cells.delete(key);
      }
    };
  }
  return { register, hit, acousticCast, floor, move, height, stream, innAt, roomAt, footing, shelter };
}
