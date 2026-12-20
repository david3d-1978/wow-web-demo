import { appearanceControls, lobbyAudio, raceIcon } from './appearance.js';
import {
  classes,
  initialGear,
  avatarKey,
  raceName,
  lookKey,
  races,
  weapons,
  defaultLook,
} from './classes.js';
import { migrateHeroes, createHero, deleteHero, openHero, listHeroes, fixtureHero } from './saves.js';
const $ = (id) => document.getElementById(id);
export async function chooseCharacter({ world, feet, cam, renderer, scene, sun }) {
  let human = world.actor('human');
  feet(human, 1.35);
  const query = new URLSearchParams(location.search);
  if (query.has('test') && !query.has('roster') && (await listHeroes()).fixture) {
    human.profile = await fixtureHero();
    return human;
  }
  const traits = { race: 'human', sex: 'male', look: defaultLook() };
  const previews = new Map([['human', human]]);
  const root = $('characters'),
    list = $('heroes'),
    form = $('newHero'),
    name = $('heroName'),
    enter = $('enterWorld'),
    remove = $('removeHero'),
    dialog = $('deleteHero');
  const message = await migrateHeroes();
  const roster = await listHeroes();
  let entries = roster.entries;
  $('saveAddress').textContent = '本地服务器存档 · 所有浏览器共享';
  $('importStatus').textContent = message;
  let choice = entries.find((c) => c.id === roster.last) ?? entries[0],
    role = 'warrior',
    creating = !choice;
  let yaw = -0.25,
    mouse = null,
    frame,
    last = performance.now(),
    resolve;
  const selected = new Promise((r) => (resolve = r));
  let body = human.mesh;
  const shade = human.shadow;
  const x = -25,
    y = 1;
  body.position.set(x, y, world.floor(x, y, world.height(x, y)));
  const anchor = body.position;
  shade.position.copy(anchor);
  shade.position.z += 0.035;
  const original = sun.position.clone();
  sun.position.copy(anchor);
  sun.position.x -= 7;
  sun.position.y += 3;
  sun.position.z += 10;
  sun.target.position.copy(anchor);
  sun.target.updateMatrixWorld();
  let closeUp = false,
    zoom = 0,
    controller,
    active = 'human';
  const stopAudio = lobbyAudio(root);
  const anchorPos = anchor.clone();
  function setZoom(value) {
    closeUp = value;
    $('zoomFace').setAttribute('aria-pressed', String(value));
    $('zoomFace').textContent = value ? '查看全身' : '查看面部';
  }
  $('zoomFace').onclick = () => setZoom(!closeUp);
  $('turnHero').onwheel = (e) => {
    e.preventDefault();
    setZoom(e.deltaY < 0);
  };
  $('turnLeft').onclick = () => (yaw -= Math.PI / 5);
  $('turnRight').onclick = () => (yaw += Math.PI / 5);
  let actionTime = 0,
    move = 17,
    rendering;
  $('previewMove').onclick = () => {
    setZoom(false);
    actionTime = human.duration(move);
    human.play(move, true);
  };
  function render(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const angle = 2.46;
    body.rotation.z = angle + yaw;
    zoom += (Number(closeUp) - zoom) * (1 - Math.exp(-dt * 10));
    const narrow = innerWidth < 860;
    const height = human.height;
    human.mixer.update(dt);
    if (actionTime > 0 && (actionTime -= dt) <= 0) human.play(0);
    const head = human.head.getWorldPosition(anchorPos);
    const targetZ = anchor.z + height * 0.5;
    const z = targetZ + (head.z - targetZ - 0.03) * zoom;
    const focusX = x + (head.x - x) * zoom,
      focusY = y + (head.y - y) * zoom;
    const dist = (1 - zoom) * Math.max(3.22, height * (creating ? 2.35 : 2.17)) + zoom * 1.48;
    const d = dist * (narrow ? 2.05 : 1);
    cam.position.set(focusX + Math.cos(angle) * d, focusY + Math.sin(angle) * d, z + 0.16);
    cam.lookAt(focusX, focusY, z);
    cam.fov = 43;
    cam.setViewOffset(
      innerWidth,
      innerHeight,
      creating || narrow ? 0 : Math.min(170, innerWidth * 0.16),
      innerHeight * (narrow ? 0.24 : creating ? 0.048 : 0.024),
      innerWidth,
      innerHeight,
    );
    human.updateGear(dt, cam);
    world.update(dt, cam);
    renderer.render(scene, cam);
    frame = requestAnimationFrame(render);
  }
  function preview() {
    rendering = loadPreview();
  }
  async function loadPreview() {
    const appearance = creating || !choice ? structuredClone(traits) : choice.data.appearance;
    const type = creating || !choice ? role : choice.role;
    const save = creating || !choice ? null : choice.data.state;
    const gear = save?.gear ?? initialGear(type),
      main = world.equipment.items[gear.main];
    const id = appearance?.look ? 'custom-' + lookKey(appearance) : avatarKey(appearance);
    $('classTitle').textContent = classes[type].title + ' · ' + classes[type].style;
    $('classInfo').textContent = classes[type].intro;
    $('classIcon').src = '/data/' + type + '.webp';
    $('stageName').textContent =
      creating || !choice ? raceName(appearance) + ' · ' + classes[type].title : choice.name;
    $('stageLevel').textContent = (save?.level ?? 1) + ' 级　' + raceName(appearance) + classes[type].title;
    root.dataset.faction = races[appearance?.race ?? 'human'][2] ? 'horde' : 'alliance';
    $('realm').querySelector('small').textContent = creating
      ? (root.dataset.faction === 'horde' ? '部落' : '联盟') + ' · ' + raceName(appearance)
      : '东 部 王 国';
    for (const el of $('classList').children)
      el.setAttribute('aria-pressed', String(el.dataset.role === type));
    for (const el of list.children) el.setAttribute('aria-pressed', String(el.dataset.id === choice?.id));
    controller?.abort();
    controller = new AbortController();
    const { signal } = controller,
      status = $('previewStatus');
    enter.disabled = $('previewMove').disabled = $('createHero').disabled = true;
    status.hidden = true;
    const timer = setTimeout(() => {
      if (!signal.aborted) {
        status.hidden = false;
        status.textContent = '正在加载' + raceName(appearance) + '…';
      }
    }, 180);
    let next = previews.get(id);
    try {
      if (!next) next = appearance?.look ? await world.customAvatar(appearance, signal) : world.avatar(id);
      signal.throwIfAborted();
      if (next.customize) await next.customize(appearance.look, signal);
      signal.throwIfAborted();
      next.dress(main?.hands === 2 ? { ...gear, off: null } : gear);
      if (active !== id) {
        body.visible = human.gearGroup.visible = false;
        active = id;
        human = next;
        human.shadow = shade;
        body = human.mesh;
        body.visible = human.gearGroup.visible = true;
        body.position.copy(anchor);
        previews.delete(id);
        previews.set(id, human);
        if (previews.size > 2) {
          const oldest = previews.keys().next().value;
          previews.get(oldest).disposePreview();
          previews.delete(oldest);
        }
      }
      move = type === 'mage' ? 53 : (weapons[main?.weapon]?.[2] ?? 16);
      human.play(0);
      actionTime = 0;
      status.hidden = true;
      enter.disabled = $('previewMove').disabled = $('createHero').disabled = false;
    } catch (error) {
      if (next && !previews.has(id)) next.disposePreview();
      if (!signal.aborted) {
        console.error('角色预览', error);
        status.hidden = false;
        status.textContent = '外观加载失败，点此重试';
      }
    } finally {
      clearTimeout(timer);
    }
  }
  $('previewStatus').onclick = preview;
  appearanceControls(world, traits, preview, setZoom);
  function draw() {
    form.hidden = !creating;
    $('heroPicker').hidden = creating;
    $('emptyHeroes').hidden = !!choice;
    enter.hidden = remove.hidden = !choice;
    $('characterError').textContent = '';
    root.classList.toggle('creating', creating);
    setZoom(false);
    list.replaceChildren();
    for (const row of entries) {
      const saved = row.data.state;
      const btn = document.createElement('button');
      btn.dataset.id = row.id;
      btn.innerHTML =
        raceIcon(row.data.appearance?.race ?? 'human', row.data.appearance?.sex) +
        '<span><b></b><small></small></span><img alt="" src="/data/' +
        row.role +
        '.webp">';
      btn.querySelector('b').textContent = row.name;
      const appearance = row.data.appearance;
      btn.querySelector('small').textContent =
        (saved?.level ?? 1) +
        ' 级　' +
        raceName(appearance) +
        classes[row.role].title +
        ' · ' +
        (appearance?.sex === 'female' ? '女' : '男');
      btn.onclick = () => {
        choice = row;
        preview();
      };
      btn.ondblclick = async () => {
        await rendering;
        if (choice === row) enter.click();
      };
      list.append(btn);
    }
    preview();
  }
  let busy = false;
  async function run(task) {
    if (busy) return;
    busy = true;
    const panel = $('rosterPanel');
    panel.inert = true;
    try {
      await task();
    } catch (e) {
      $('characterError').textContent = e.status ? e.message : '无法连接角色服务器，请检查服务后重试';
    } finally {
      busy = false;
      panel.inert = false;
    }
  }
  async function refresh(id) {
    const data = await listHeroes();
    entries = data.entries;
    choice = entries.find((c) => c.id === id) ?? entries[0];
    creating = false;
    draw();
  }
  $('refreshHeroes').onclick = () => run(() => refresh(choice?.id));
  for (const [key, c] of Object.entries(classes)) {
    const b = document.createElement('button');
    b.dataset.role = key;
    b.innerHTML = '<img src="/data/' + key + '.webp" alt="">' + c.title;
    b.onclick = () => {
      role = key;
      preview();
    };
    b.type = 'button';
    $('classList').append(b);
  }
  $('addHero').onclick = () => {
    creating = true;
    name.value = '';
    draw();
    name.focus();
  };
  $('cancelHero').onclick = () => run(() => refresh(choice?.id));
  form.onsubmit = (e) => {
    e.preventDefault();
    if ($('createHero').disabled) return;
    const value = name.value.normalize('NFKC').trim();
    if (!/^[\p{L}\p{N}·]{1,12}$/u.test(value))
      return ($('characterError').textContent = '请输入 1–12 个中文、字母或数字');
    run(async () => {
      const created = await createHero(value, role, traits.race, traits.sex, traits.look);
      await refresh(created.id);
    });
  };
  remove.onclick = () => {
    if (!choice) return;
    $('deleteName').textContent = choice.name;
    $('verifyHero').value = '';
    $('confirmDelete').disabled = true;
    dialog.showModal();
  };
  $('verifyHero').oninput = () => {
    $('confirmDelete').disabled = $('verifyHero').value !== choice.name;
  };
  $('confirmDelete').onclick = () => {
    if ($('verifyHero').value !== choice.name) return;
    dialog.close();
    run(async () => {
      entries = (await deleteHero(choice)).entries;
      choice = entries[0];
      creating = !choice;
      name.value = '';
      draw();
    });
  };
  $('keepHero').onclick = () => dialog.close();
  const drag = $('turnHero');
  drag.onpointerdown = (e) => {
    mouse = e.clientX;
    drag.setPointerCapture(e.pointerId);
  };
  drag.onpointermove = (e) => {
    if (mouse !== null) {
      yaw += (e.clientX - mouse) * 0.012;
      mouse = e.clientX;
    }
  };
  drag.onlostpointercapture = () => {
    mouse = null;
  };
  enter.onclick = () =>
    run(async () => {
      if (!choice || creating || enter.disabled) return;
      const selectedHero = await openHero(choice.id);
      cancelAnimationFrame(frame);
      controller?.abort();
      stopAudio();
      root.remove();
      cam.clearViewOffset();
      cam.fov = 53;
      cam.updateProjectionMatrix();
      sun.position.copy(original);
      sun.target.position.set(0, 0, 0);
      human.play(0);
      human.mixer.update(0.18);
      $('loading').hidden = false;
      for (const rig of previews.values()) if (rig !== human) rig.disposePreview();
      previews.clear();
      human.profile = selectedHero;
      resolve(human);
    });
  draw();
  root.hidden = false;
  $('loading').hidden = true;
  frame = requestAnimationFrame(render);
  return selected;
}
