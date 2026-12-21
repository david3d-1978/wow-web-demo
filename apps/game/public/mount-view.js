import * as T from '/three/three.module.js';

const $ = (id) => document.getElementById(id);
const up = new T.Vector3(0, 0, 1);

export function saddlePosition(rig, out) {
  const seat = rig.mountInfo?.seat;
  if (!seat) return rig.seat.getWorldPosition(out);
  return rig.seat.localToWorld(out.fromArray(seat.offset));
}

export function configureRide(h, rig, human) {
  const info = rig.mountInfo;
  if (!info) return;
  const { actions, seat } = info;
  const size = 1 / info.scale;
  const relative =
    !seat || seat.height < 0.6 ? size : T.MathUtils.clamp(size, seat.height / 2.05, seat.height / 1.28);
  h.scale = 1 / T.MathUtils.clamp(relative, 0.38, 4);
  h.actions = actions;
  const pose = info.pose ?? 91;
  h.posture = human.duration(pose) ? pose : 91;
  if (h.airSpeed) {
    const hover = actions.hover ?? actions.fly ?? actions.stand;
    const fly = actions.fly ?? actions.hover ?? actions.run;
    h.flight = [hover, fly, actions.left ?? fly, actions.right ?? fly];
  }
}

export function releaseRig(rig) {
  if (!rig) return;
  rig.mesh.removeFromParent();
  rig.mixer.stopAllAction();
  rig.mixer.uncacheRoot(rig.mesh);
  rig.mesh.skeleton.dispose();
}

// The stable shares the wardrobe canvas. Only one preview rig and one
// independent copy of the current character may be attached at a time.
export function showcase(human, state) {
  const canvas = $('horseView');
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setSize(850, 606, false);
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(32, 850 / 606, 0.03, 180);
  camera.up.copy(up);
  const key = new T.DirectionalLight(0xffebce, 2.05),
    rim = new T.DirectionalLight(0xaadfff, 1.7);
  key.position.set(4, 2, 5);
  rim.position.set(-4, 1, 3);
  scene.add(key, rim, new T.HemisphereLight(0xfff5df, 0xe1b9ab, 1.95));
  const shadow = new T.Mesh(
    new T.CircleGeometry(1, 40),
    new T.MeshBasicMaterial({ color: 0x241705, transparent: true, opacity: 0.42 }),
  );
  shadow.scale.set(1.45, 0.67, 1);
  scene.add(shadow);
  let angle = -1.08,
    start = null,
    mount,
    horse,
    rider,
    phase,
    remaining = 0,
    zoom = 1,
    span = 3.5,
    center = 1.5;
  const choices = $('rideMotion').querySelectorAll('button');
  canvas.onpointerdown = (e) => {
    if (canvas.closest('#wardrobe')) return;
    start = e.clientX;
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove = (e) => {
    if (start === null) return;
    angle += (e.clientX - start) * 0.016;
    start = e.clientX;
  };
  canvas.onlostpointercapture = () => (start = null);
  canvas.addEventListener(
    'wheel',
    (e) => {
      if (!horse || canvas.closest('#wardrobe')) return;
      e.preventDefault();
      zoom = T.MathUtils.clamp(zoom * Math.exp(-e.deltaY * 0.001), 0.28, 2.6);
    },
    { passive: false },
  );
  const motion = (name) =>
    mount?.actions?.[name] ??
    {
      stand: 0,
      run: 5,
      hover: mount?.flight?.[0] ?? 229,
      fly: mount?.flight?.[1] ?? 234,
      takeoff: mount?.flight ? 564 : 458,
      land: mount?.flight ? 39 : 464,
    }[name];
  function choose(name) {
    if (!horse) return;
    phase = name;
    const id = motion(name);
    horse.play(id);
    remaining = horse.duration(id);
    // Size from the posed body and the rider, not the model's bind pose.
    // Some wings have very long tips; keep the saddle legible by default.
    horse.mixer.update(0.12);
    horse.mesh.updateMatrixWorld(true);
    const high = rider
      ? saddlePosition(horse, new T.Vector3()).z -
        horse.mesh.position.z +
        rider.height * (mount.posture === 0 ? 1 : 0.65)
      : 1.4;
    const airborne = name === 'fly' || name === 'hover';
    center = Math.max(0.7, high * 0.5);
    span = Math.max(2.7, high) * (airborne ? 1.32 : 1);
    if (!rider) span = 1.65;
    else if (mount.airSpeed) span = Math.max(span, airborne ? 5.4 : 3.8);
    for (const b of choices) b.setAttribute('aria-pressed', String(b.dataset.ride === name));
  }
  for (const b of choices) b.onclick = () => choose(b.dataset.ride);
  function clear() {
    if (horse && !mount.personal) horse.mesh.geometry.dispose();
    releaseRig(horse);
    horse = mount = null;
    rider?.disposePreview();
    rider = null;
    for (const b of choices) b.disabled = true;
    renderer.renderLists.dispose();
    renderer.clear();
  }
  function show(h, rig) {
    clear();
    mount = h;
    horse = rig;
    zoom = 1;
    horse.mesh.scale.setScalar(h.scale ?? (h.airSpeed ? 1 : 0.88));
    scene.add(horse.mesh);
    if (h.mode !== 'form') {
      rider = human.previewBody(state.gear);
      scene.add(rider.mesh);
      rider.dress(state.gear);
      rider.play(h.posture ?? 91);
      rider.mixer.update(0.2);
    }
    for (const b of choices) {
      const name = b.dataset.ride;
      b.disabled = (!h.airSpeed && !['stand', 'run'].includes(name)) || !horse.duration(motion(name));
    }
    choose('stand');
  }
  function render(dt) {
    if (!horse) return;
    remaining -= dt;
    if (remaining <= 0 && (phase === 'takeoff' || phase === 'land'))
      choose(phase === 'takeoff' ? 'fly' : 'stand');
    const flight = phase === 'hover' || phase === 'fly';
    const t = T.MathUtils.smoothstep(1 - remaining / (horse.duration(motion(phase)) || 1), 0, 1);
    const lift = phase === 'takeoff' ? t : phase === 'land' ? 1 - t : Number(flight);
    horse.mesh.position.z = 0.55 * lift;
    shadow.rotation.z = horse.mesh.rotation.z = angle;
    horse.mixer.update(dt);
    if (rider) {
      rider.mesh.rotation.z = angle;
      saddlePosition(horse, rider.mesh.position);
      rider.mixer.update(dt);
    }
    const target = center + 0.38 * lift;
    const dist = (span * 2.28 + lift * 0.8) / zoom;
    camera.position.set(dist, 0, target + dist * 0.14);
    camera.lookAt(0, 0, target);
    camera.updateMatrixWorld();
    horse.updateGear(dt, camera);
    rider?.updateGear(dt, camera);
    renderer.render(scene, camera);
  }
  return { renderer, render, show, clear };
}
