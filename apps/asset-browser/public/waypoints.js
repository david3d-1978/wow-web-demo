import * as T from 'three';
import { safeStart } from './walk.js';

const $ = (name) => document.getElementById(name);

// The ring sits on the floor. Keep the gem readable even in a top-down
// city view, and draw through the shell so an indoor entrance stays visible.
function marker(scene, label, color) {
  const root = new T.Group();
  root.renderOrder = 1000;
  scene.add(root);
  function part(geometry, options) {
    const mesh = new T.Mesh(
      geometry,
      new T.MeshBasicMaterial({
        transparent: true,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
        ...options,
      }),
    );
    mesh.renderOrder = 1000 + root.children.length;
    root.add(mesh);
    return mesh;
  }
  const pulse = part(new T.RingGeometry(13, 14.5, 48), { color, side: T.DoubleSide });
  part(new T.RingGeometry(8, 13, 48), { color: 0x102031, side: T.DoubleSide, opacity: 0.8 });
  part(new T.RingGeometry(9, 11.5, 48), { color, side: T.DoubleSide });
  const geometry = new T.OctahedronGeometry(1);
  const vertices = geometry.getAttribute('position');
  const colors = [];
  for (let i = 0; i < vertices.count; i++) {
    const shade = new T.Color(color);
    const x = vertices.getX(i);
    if (x < 0) shade.multiplyScalar(0.32);
    if (x > 0) shade.lerp(new T.Color(0xffffff), 0.7);
    colors.push(shade.r, shade.g, shade.b);
  }
  geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  const gem = part(geometry, { vertexColors: true });
  gem.scale.set(9, 15, 9);
  const p = new T.Vector3();
  function hide() {
    if (!label.hidden) label.hidden = true;
    root.visible = false;
  }
  function show(spot, camera, width, height, time, avoid) {
    if (!spot || !height) return hide();
    p.copy(spot).applyMatrix4(camera.matrixWorldInverse);
    const scale = (-2 * p.z) / (height * camera.projectionMatrix.elements[5]);
    p.applyMatrix4(camera.projectionMatrix);
    if (scale <= 0 || Math.abs(p.z) > 1 || Math.abs(p.x) > 1 || Math.abs(p.y) > 1) return hide();
    p.x = ((1 + p.x) * width) / 2;
    p.y = ((1 - p.y) * height) / 2;
    if (avoid && Math.abs(p.x - avoid.x) < 72 && Math.abs(p.y - avoid.y) < 60) return hide();
    root.visible = true;
    root.position.copy(spot);
    root.scale.setScalar(scale);
    const bob = 2 * Math.sin(3 * time);
    gem.position.set(0, 23 + bob, 0).applyQuaternion(camera.quaternion);
    gem.quaternion.copy(camera.quaternion);
    gem.rotateY(time * 0.9);
    const phase = (time % 1.6) / 1.6;
    pulse.scale.setScalar(1 + 0.65 * phase);
    pulse.material.opacity = 0.85 * (1 - phase);
    if (label.hidden) label.hidden = false;
    label.style.left = Math.round(p.x) + 'px';
    label.style.top = Math.round(p.y - 45) + 'px';
    return p;
  }
  function dispose() {
    label.hidden = true;
    root.removeFromParent();
    for (const mesh of root.children) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }
  return { show, dispose };
}

export function waypoints(scene, canvas, camera, model, toast) {
  const { course, root } = model;
  const entry = marker(scene, $('entryLabel'), 0xffbf51);
  const start = marker(scene, $('startLabel'), 0x48ffda);
  const stop = new AbortController();
  const ray = new T.Raycaster();
  const ndc = new T.Vector2();
  const pickButton = $('pickStart'),
    lowerButton = $('lowerStart'),
    clearButton = $('clearStart');
  let active = false,
    down,
    chosen,
    time = 0;
  lowerButton.hidden = clearButton.hidden = true;
  function picking(on) {
    active = on;
    down = null;
    $('viewport').classList.toggle('picking', on);
    $('pickHint').hidden = !on;
    pickButton.setAttribute('aria-pressed', String(on));
  }
  function clear() {
    chosen = null;
    lowerButton.hidden = clearButton.hidden = true;
    picking(false);
  }
  const downRay = new T.Vector3(0, 0, -1);
  function below(point) {
    // Probe WMO collision faces only, not props or the model's bounding box.
    const from = point.clone().addScaledVector(downRay, 1.85);
    const distance = course.world.cast(from, downRay, from.z - model.bounds.min.z + 0.1, true);
    if (Number.isFinite(distance)) return from.addScaledVector(downRay, distance);
  }
  function setStart(target, yaw, spot) {
    chosen = { target, yaw, spawn: spot.spawn };
    clearButton.hidden = false;
    lowerButton.hidden = !below(spot.spawn);
    picking(false);
  }
  function lower() {
    let target = below(chosen.spawn);
    for (let n = 0; target && n < 8; n++) {
      const spot = safeStart(course.world, target, chosen.yaw);
      if (spot && spot.spawn.z < chosen.spawn.z - 1.6) {
        setStart(target, chosen.yaw, spot);
        return toast('已切换到下方楼层');
      }
      target = below(target);
    }
    lowerButton.hidden = true;
    toast('下方没有可用的楼层');
  }
  function select(e) {
    const box = canvas.getBoundingClientRect();
    ndc.set((2 * (e.clientX - box.left)) / box.width - 1, 1 - (2 * (e.clientY - box.top)) / box.height);
    camera.updateMatrixWorld();
    ray.setFromCamera(ndc, camera);
    // Only intersect the building, never the grid, markers or transient props.
    const hit = ray.intersectObjects(root.children, false).find((h) => h.object.visible);
    if (!hit) return toast('请点击建筑表面');
    const target = hit.point;
    const yaw = Math.atan2(ray.ray.direction.y, ray.ray.direction.x);
    const spot = safeStart(course.world, target, yaw);
    if (!spot) return toast('附近没有安全落点，请换个位置');
    setStart(target, yaw, spot);
    toast(target.distanceTo(spot.spawn) > 0.35 ? '已调整到附近的安全位置' : '已选起点，可开始漫游');
  }
  const on = (node, type, fn) => node.addEventListener(type, fn, { signal: stop.signal });
  on(lowerButton, 'click', lower);
  on(pickButton, 'click', () => picking(!active));
  on(clearButton, 'click', () => {
    clear();
    toast('已恢复默认入口');
  });
  on(canvas, 'pointerdown', (e) => {
    down =
      e.isPrimary && !model.walker && !$('startTools').hidden && e.button === 0 && (active || e.shiftKey)
        ? e
        : null;
  });
  on(canvas, 'pointermove', (e) => {
    if (down && Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) > 5) down = null;
  });
  on(canvas, 'pointerup', (e) => {
    if (down && down.pointerId === e.pointerId && !model.walker && !$('startTools').hidden) select(e);
    down = null;
  });
  on(canvas, 'pointercancel', () => (down = null));

  function update(dt) {
    time += dt;
    const width = canvas.clientWidth,
      height = canvas.clientHeight;
    camera.updateMatrixWorld();
    const selected = start.show(!model.walker && chosen?.spawn, camera, width, height, time);
    entry.show(!model.walker && course.spawn, camera, width, height, time, selected);
  }
  return {
    update,
    cancel() {
      if (!active) return false;
      picking(false);
      return true;
    },
    selection() {
      picking(false);
      return chosen;
    },
    fallback() {
      clear();
      toast('起点已被阻挡，已回到入口');
    },
    dispose() {
      stop.abort();
      clear();
      entry.dispose();
      start.dispose();
    },
  };
}
