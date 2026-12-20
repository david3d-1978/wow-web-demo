import * as T from '/three/three.module.js';

const $ = (id) => document.getElementById(id);
import { horses, collected, speedText } from './mount-data.js';
import { piloting } from './piloting.js';
import { wardrobe } from './wardrobe.js';

function showcase(actor) {
  const canvas = $('horseView'),
    renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setSize(850, 606, false);
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(32, 850 / 606, 0.05, 18);
  camera.up.set(0, 0, 1);
  camera.position.set(6.65, 0, 2.24);
  camera.lookAt(0, 0, 1.39);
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
    start = null;
  const models = new Map();
  canvas.onpointerdown = (e) => {
    if (canvas.closest('#wardrobe')) return;
    start = e.clientX;
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove = (e) => {
    if (start !== null) {
      angle += (e.clientX - start) * 0.016;
      start = e.clientX;
    }
  };
  canvas.onlostpointercapture = () => (start = null);
  function render(mount, dt) {
    const { id } = mount;
    if (!models.has(id)) {
      const horse = actor(mount);
      horse.mesh.scale.setScalar(mount.previewScale ?? mount.scale ?? 1);
      scene.add(horse.mesh);
      models.set(id, horse);
    }
    for (const [name, horse] of models) {
      const hide = horse.mesh.visible && name !== id;
      horse.mesh.visible = name === id;
      // Particle groups live next to the mount so trails can keep world positions.
      if (hide) horse.updateGear(0, camera);
    }
    const horse = models.get(id);
    const flying = !!mount.airSpeed;
    camera.position.set(flying ? 13.6 : 6.65, 0, flying ? 3.5 : 2.24);
    camera.lookAt(0, 0, mount.previewHeight ?? (flying ? 2.3 : 1.39));
    if (flying) horse.play(mount.flight?.[0] ?? 229);
    shadow.rotation.z = horse.mesh.rotation.z = angle;
    horse.mixer.update(dt);
    horse.updateGear(dt, camera);
    renderer.render(scene, camera);
  }
  return { render, renderer };
}

export function createMounts({ human, world, combat, equipment, notice, grounded, closeOthers }) {
  const panel = $('mountJournal'),
    button = $('toggleMounts'),
    list = $('mountList');
  const { state } = equipment,
    { audio, bar } = combat;
  let current = null,
    selected = horses[0],
    preview,
    ownedOnly = false,
    step = 0,
    hoof = 0;
  const herd = new Map();
  const catalog = horses.filter((h) => !h.personal || collected(state, h.id));
  // Rare mounts have a separate pack. The preview and rider share textures and
  // geometry but keep their own poses. Don't load it until selected or summoned.
  const packs = new Map();
  const pending = new Map();
  let intent = 0;
  function actor(h) {
    return (packs.get(h.id) ?? world).actor(h.id);
  }
  function prepare(h) {
    if (!pending.has(h.id)) {
      pending.set(
        h.id,
        world
          .openPopulation(h.id)
          .then((pack) => {
            packs.set(h.id, pack);
            return true;
          })
          .catch((error) => {
            console.warn('坐骑读取失败', error);
            notice('坐骑读取失败，请重新选择');
            return false;
          })
          .finally(() => pending.delete(h.id)),
      );
    }
    return pending.get(h.id);
  }
  const sets = wardrobe(world, human, equipment, audio);
  const pilot = piloting({ human, world, combat, notice });
  // Keep the player's origin at ground level for collisions and targeting.
  // The root bones inherit the saddle offset, including its run-cycle motion.
  const rider = new T.Group();
  human.mesh.add(rider);
  for (const b of human.bones) if (b.parent === human.mesh) rider.add(b);
  const seat = new T.Vector3();
  function draw() {
    if (panel.hidden || sets.active) return;
    const owned = catalog.filter((h) => collected(state, h.id));
    $('mountCount').textContent = '已收集　' + owned.length + ' / ' + catalog.length;
    $('allMounts').setAttribute('aria-pressed', !ownedOnly);
    $('ownedMounts').setAttribute('aria-pressed', ownedOnly);
    list.replaceChildren();
    for (const h of ownedOnly ? owned : catalog) {
      const unlocked = collected(state, h.id);
      const row = document.createElement('button');
      row.dataset.mount = h.id;
      row.classList.toggle('locked', !unlocked);
      row.classList.toggle('epic', h.speed === 2);
      row.setAttribute('aria-pressed', selected === h);
      row.innerHTML =
        '<img draggable="false" src="/data/' +
        h.id +
        '.webp" alt=""><span><strong>' +
        h.label +
        '</strong><small>' +
        (unlocked
          ? (current === h ? '骑乘中' : '已收集') +
            (h.airSpeed ? ' · 飞行' : ' · +' + Math.round((h.speed - 1) * 100) + '%')
          : '未收集 · ' + (h.airSpeed ? 8 : 7) + ' 级任务') +
        '</small></span>';
      if (unlocked) bar.bindDrag(row, h.id);
      row.onclick = () => {
        intent++;
        selected = h;
        if (h.personal && !packs.has(h.id)) {
          prepare(h).then(() => {
            if (selected === h) draw();
          });
        }
        draw();
      };
      list.append(row);
    }
    const available = collected(state, selected.id);
    $('horseName').textContent = selected.label;
    $('horseName').classList.toggle('epic', selected.speed === 2);
    $('horseSpeed').textContent = speedText(selected);
    $('horseSource').textContent = selected.source + (selected.airSpeed ? '　空格起飞 · X 降落' : '');
    $('horseState').textContent = available
      ? current === selected
        ? '正在骑乘'
        : '已收集 · 可拖入动作栏'
      : '尚未收集';
    const loading = pending.has(selected.id);
    if (loading) $('horseState').textContent = '正在读取坐骑…';
    $('summonHorse').disabled = !available || loading;
    $('summonHorse').textContent = !available
      ? '未收集'
      : current === selected
        ? human.airborne
          ? pilot.landing
            ? '取消降落'
            : '降落'
          : '下马'
        : '召唤坐骑';
  }
  function close() {
    if (panel.hidden) return false;
    intent++;
    sets.close();
    panel.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    audio.play('bookClose');
    return true;
  }
  function toggle() {
    if (close()) return;
    closeOthers();
    $('hud').hidden = false;
    panel.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    preview ??= showcase(actor);
    if (current) selected = current;
    switchTab(false);
    audio.play('bookOpen');
  }
  function switchTab(outfits) {
    panel.classList.toggle('outfits', outfits);
    $('mountTab').setAttribute('aria-pressed', !outfits);
    $('setTab').setAttribute('aria-pressed', outfits);
    $('collectionIcon').src = outfits ? '/data/' + human.role + '.webp' : '/data/bayHorse.webp';
    if (outfits) sets.open(preview.renderer);
    else {
      sets.close();
      draw();
    }
  }
  $('setTab').onclick = () => switchTab(true);
  $('mountTab').onclick = () => switchTab(false);
  $('ownedMounts').onclick = () => {
    ownedOnly = true;
    if (!collected(state, selected.id)) selected = horses[0];
    draw();
  };
  $('allMounts').onclick = () => {
    ownedOnly = false;
    draw();
  };
  panel.querySelector('.dismiss').onclick = close;
  button.onclick = toggle;
  $('summonHorse').onclick = () => use(selected.id);
  function dismount() {
    if (!current) return;
    if (human.airborne) pilot.reset();
    herd.get(current.id).mesh.visible = false;
    current = null;
    human.mount = null;
    rider.position.set(0, 0, 0);
    human.shadow.scale.setScalar(1);
    human.play(0);
    human.dress(state.gear);
    button.classList.remove('riding');
    button.querySelector('img').src = '/data/bayHorse.webp';
    draw();
  }
  human.dismount = dismount;
  function use(id) {
    const request = ++intent;
    if (world.inHideout && !current) return notice('矿道中不能骑乘');
    if (world.stream.instance) return notice('死亡矿井内不能骑乘');
    const h = horses.find((item) => item.id === id);
    if (!h || !collected(state, id)) return;
    if (human.airborne) {
      if (current === h) {
        pilot.descend();
        close();
      } else notice('请先降落再更换坐骑');
      return;
    }
    if (current === h) {
      dismount();
      return;
    }
    if (!combat.alive || combat.inCombat || combat.guarding) {
      notice('战斗或格挡时无法骑乘');
      return;
    }
    if (!grounded()) {
      notice('请站在地面上召唤坐骑');
      return;
    }
    if (h.personal && !packs.has(h.id)) {
      notice('正在读取坐骑…');
      prepare(h).then((ok) => {
        if (ok && intent === request && !human.flying) use(id);
      });
      return;
    }
    const p = human.mesh.position;
    if (world.hit(p.clone().setZ(p.z + 1), new T.Vector3(0, 0, 1), 2.6)) {
      notice('这里空间不足，无法骑乘');
      return;
    }
    dismount();
    if (!herd.has(id)) herd.set(id, actor(h));
    const horse = herd.get(id);
    horse.mesh.visible = true;
    horse.mesh.scale.setScalar(h.scale ?? (h.airSpeed ? 1 : 0.88));
    current = selected = h;
    human.mount = h;
    human.meal = null;
    human.lock = 0;
    human.shadow.scale.setScalar(1.65);
    step = 0;
    human.play(91);
    human.mixer.update(0.12);
    button.classList.add('riding');
    button.querySelector('img').src = '/data/' + id + '.webp';
    audio.play(h.airSpeed ? 'gryphon' : 'whinny');
    close();
    notice(h.label + '　' + (h.airSpeed ? '空格起飞 · X 下降 · 松开悬停' : speedText(h)));
  }
  function update(dt, base) {
    if (!panel.hidden) {
      if (sets.active) sets.update(dt);
      else if (!selected.personal || packs.has(selected.id)) preview.render(selected, dt);
    }
    if (!current) return;
    if (!combat.alive || combat.inCombat) {
      dismount();
      return;
    }
    const horse = herd.get(current.id);
    if (human.airborne) {
      pilot.animate(horse, dt);
      sit(horse);
      return;
    }
    horse.mesh.position.copy(human.mesh.position);
    horse.mesh.rotation.set(0, 0, human.mesh.rotation.z);
    const moving = [4, 5, 13].includes(base);
    // Both horses have WalkBackwards (13). Reversing the whole mixer
    // prevents the new action's fade-in from ever completing.
    horse.play(horse.duration(base) ? base : 0);
    const rate = moving ? (base === 5 ? current.speed * 0.76 : current.speed * 0.68) : 1;
    horse.mixer.update(dt * rate);
    if (moving && (step -= dt * rate) <= 0) {
      if (!current.airSpeed) audio.play(++hoof % 2 ? 'hoof1' : 'hoof2');
      step = base === 5 ? 0.24 : 0.4;
    }
    sit(horse);
  }
  function sit(mount) {
    mount.seat.getWorldPosition(seat);
    human.mesh.worldToLocal(seat);
    rider.position.copy(seat);
  }
  return {
    pilot,
    sets,
    sit,
    unseat: () => rider.position.setScalar(0),
    get activeRig() {
      return current ? herd.get(current.id) : null;
    },
    toggle,
    close,
    use,
    update,
    dismount,
    get current() {
      return current;
    },
    get speed() {
      return current?.speed ?? 1;
    },
  };
}
