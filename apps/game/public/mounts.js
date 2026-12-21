import * as T from '/three/three.module.js';
import { horses, collected, speedText, journalEntries, journalID } from './mount-data.js';
import { piloting } from './piloting.js';
import { wardrobe } from './wardrobe.js';
import { showcase, saddlePosition, configureRide, releaseRig } from './mount-view.js';

const $ = (id) => document.getElementById(id);
const pageSize = 5;
const groundActions = {
  0: 'stand',
  4: 'walk',
  5: 'run',
  13: 'back',
  37: 'jumpStart',
  38: 'jump',
  39: 'jumpEnd',
};
export function createMounts({ human, world, combat, equipment, notice, grounded, closeOthers }) {
  const panel = $('mountJournal'),
    button = $('toggleMounts'),
    list = $('mountList');
  const { state } = equipment,
    { audio, bar } = combat;
  const sets = wardrobe(world, human, equipment, audio);
  const pilot = piloting({ human, world, combat, notice });
  const rider = new T.Group();
  human.mesh.add(rider);
  for (const b of human.bones) if (b.parent === human.mesh) rider.add(b);
  const seat = new T.Vector3();
  const herd = new Map(),
    packs = new Map();
  let catalog = journalEntries([], state),
    byID = new Map(catalog.map((h) => [h.id, h]));
  let current = null,
    selected = horses[0],
    preview,
    shown = null,
    failed = null,
    ownedOnly = false,
    page = 0;
  let step = 0,
    hoof = 0,
    intent = 0,
    request,
    lookup,
    ready = false,
    landingTime = 0;
  const isOpen = () => !panel.hidden && !sets.active;
  function index() {
    if (ready) return Promise.resolve(true);
    if (!lookup) {
      lookup = fetch('/data/mounts.json', { cache: 'no-store' })
        .then((r) => {
          if (!r.ok) throw Error('坐骑目录不可用');
          return r.json();
        })
        .then((rows) => {
          catalog = journalEntries(rows, state);
          byID = new Map(catalog.map((h) => [h.id, h]));
          ready = true;
          bar.setMountCatalog(byID);
          if (isOpen()) filter(false);
          return true;
        })
        .catch(() => {
          lookup = null;
          if (isOpen()) notice('坐骑目录加载失败，重新打开藏品可重试');
          return false;
        });
    }
    return lookup;
  }
  if (state.bar.some(journalID)) index();

  // Keep only the active mount and the currently inspected one. A stale
  // request can finish server-side but must never take over a newer selection.
  function trim(keep) {
    for (const [id, pack] of packs) {
      if (id === current?.id || id === shown?.id || id === keep) continue;
      pack.dispose();
      packs.delete(id);
    }
  }
  function cancel() {
    ++intent;
    request?.abort();
    request = null;
  }
  async function prepare(h) {
    const controller = (request = new AbortController());
    try {
      const pack = await world.openPopulation(h.id, controller.signal);
      if (controller.signal.aborted) {
        pack.dispose();
        return false;
      }
      packs.set(h.id, pack);
      return true;
    } catch (e) {
      if (!controller.signal.aborted) {
        failed = h;
        notice('当前客户端无法读取这只坐骑或其贴图');
      }
      return false;
    } finally {
      if (request === controller) request = null;
    }
  }
  function actor(h) {
    const rig = (packs.get(h.id) ?? world).actor(h.id);
    configureRide(h, rig, human);
    return rig;
  }
  function clearPreview() {
    if (shown) preview.clear();
    shown = null;
    trim();
  }
  function select(h) {
    cancel();
    clearPreview();
    selected = h;
    failed = null;
    const ticket = intent;
    function display(ok) {
      if (ticket !== intent || !isOpen()) return;
      if (ok) {
        try {
          preview.show(h, actor(h));
          shown = h;
        } catch (e) {
          preview.clear();
          failed = h;
          trim();
          console.warn('坐骑预览失败', e);
        }
      }
      draw();
    }
    if (!h || h.locked) {
      preview.clear();
      draw();
      return;
    }
    if (h.personal && !packs.has(h.id)) {
      draw();
      prepare(h).then(display);
    } else display(true);
  }
  function filtered() {
    const q = $('mountSearch').value.trim().toLowerCase();
    const kind = $('mountType').value;
    return catalog.filter(
      (h) =>
        (!ownedOnly || collected(state, h.id)) &&
        (!kind || !!h.airSpeed === (kind === 'flying')) &&
        (!q ||
          h.label.toLowerCase().includes(q) ||
          h.alias?.toLowerCase().includes(q) ||
          String(h.display ?? '').includes(q)),
    );
  }
  function filter(reset = true) {
    const rows = filtered();
    if (reset) page = 0;
    page = Math.max(0, Math.min(page, Math.ceil(rows.length / pageSize) - 1));
    const visible = rows.slice(page * pageSize, (page + 1) * pageSize);
    if (!visible.includes(selected)) select(visible[0] ?? null);
    else draw();
  }
  function draw() {
    if (!isOpen()) return;
    const rows = filtered();
    const owned = catalog.filter((h) => collected(state, h.id));
    $('mountCount').textContent = '已收集　' + owned.length + ' / ' + catalog.length;
    $('allMounts').setAttribute('aria-pressed', !ownedOnly);
    $('ownedMounts').setAttribute('aria-pressed', ownedOnly);
    $('mountPage').textContent = rows.length
      ? page + 1 + ' / ' + Math.ceil(rows.length / pageSize) + ' 页 · ' + rows.length + ' 项'
      : '0 项';
    $('mountPrev').disabled = page === 0;
    $('mountNext').disabled = (page + 1) * pageSize >= rows.length;
    list.replaceChildren();
    for (const h of rows.slice(page * pageSize, (page + 1) * pageSize)) {
      const unlocked = collected(state, h.id);
      const row = document.createElement('button');
      row.dataset.mount = h.id;
      row.classList.toggle('locked', !unlocked);
      row.classList.toggle('epic', h.speed === 2);
      row.setAttribute('aria-pressed', selected === h);
      row.innerHTML = '<img draggable="false" alt=""><span><strong></strong><small></small></span>';
      row.querySelector('img').src = '/data/' + h.id + '.webp';
      row.querySelector('strong').textContent = row.title = h.label;
      row.querySelector('small').textContent =
        (h.airSpeed ? '飞行' : '地面') +
        ' · ' +
        (h.locked
          ? '不可用'
          : current === h
            ? '骑乘中'
            : unlocked
              ? '已收集'
              : h.collectible
                ? '未收藏'
                : (h.airSpeed ? 8 : 7) + ' 级任务');
      if (unlocked && !h.locked) bar.bindDrag(row, h.id);
      row.onclick = () => {
        if (h !== shown) select(h);
      };
      list.append(row);
    }
    if (!rows.length) {
      const empty = document.createElement('p');
      empty.textContent = ready ? '没有符合条件的坐骑' : '正在读取坐骑目录…';
      list.append(empty);
    }
    const h = selected;
    const available = h && collected(state, h.id);
    const collect = $('collectMount'),
      summon = $('summonHorse');
    collect.hidden = !h?.collectible;
    collect.disabled = !h || h === current || (!available && shown !== h);
    collect.textContent = available ? '取消收藏' : '收藏';
    summon.disabled = !available || shown !== h;
    summon.textContent = !available
      ? '未收集'
      : current !== h
        ? '召唤坐骑'
        : human.airborne
          ? pilot.landing
            ? '取消降落'
            : '降落'
          : '下马';
    $('horseName').textContent = h?.label ?? '';
    $('horseName').classList.toggle('epic', h?.speed === 2);
    $('horseSpeed').textContent = h ? speedText(h) : '';
    $('horseSource').textContent =
      h?.mode === 'ability'
        ? '角色技能 · 无独立坐骑模型'
        : h?.mode === 'form'
          ? '变身形态 · 空格起飞 · X 下降'
          : h
            ? h.source + (h.airSpeed ? '　空格起飞 · X 下降' : '')
            : '';
    $('horseState').textContent = !h
      ? ''
      : h.locked
        ? '当前资源不可用'
        : failed === h
          ? '无法预览，点击重试'
          : shown !== h
            ? '正在读取坐骑…'
            : current === h
              ? '正在骑乘'
              : available
                ? '可拖入动作栏'
                : h.collectible
                  ? '收藏后可召唤'
                  : '尚未收集';
  }
  function close() {
    if (panel.hidden) return false;
    clearTimeout(debounce);
    cancel();
    sets.close();
    clearPreview();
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
    preview ??= showcase(human, state);
    if (current) selected = current;
    $('mountSearch').value = '';
    $('mountType').value = '';
    if (ownedOnly && !collected(state, selected?.id)) ownedOnly = false;
    switchTab(false);
    index();
    audio.play('bookOpen');
  }
  function switchTab(outfits) {
    if (sets.active && outfits) return;
    panel.classList.toggle('outfits', outfits);
    $('mountTab').setAttribute('aria-pressed', !outfits);
    $('setTab').setAttribute('aria-pressed', outfits);
    $('collectionIcon').src = outfits ? '/data/' + human.role + '.webp' : '/data/bayHorse.webp';
    if (outfits) {
      cancel();
      clearPreview();
      sets.open(preview.renderer);
    } else {
      sets.close();
      const rows = filtered();
      page = Math.max(0, Math.floor(rows.indexOf(selected) / pageSize));
      select(rows.includes(selected) ? selected : (rows[0] ?? null));
    }
  }
  $('setTab').onclick = () => switchTab(true);
  $('mountTab').onclick = () => switchTab(false);
  $('ownedMounts').onclick = () => {
    ownedOnly = true;
    filter();
  };
  $('allMounts').onclick = () => {
    ownedOnly = false;
    filter();
  };
  $('mountPrev').onclick = () => {
    page--;
    filter(false);
  };
  $('mountNext').onclick = () => {
    page++;
    filter(false);
  };
  let debounce;
  $('mountSearch').oninput = () => {
    clearTimeout(debounce);
    debounce = setTimeout(() => {
      if (isOpen()) filter();
    }, 180);
  };
  $('mountType').onchange = () => {
    filter();
    $('mountType').blur();
  };
  $('mountSearch').onkeydown = (e) => {
    if (e.code === 'Enter' && !e.isComposing) e.target.blur();
  };
  panel.querySelector('.dismiss').onclick = close;
  button.onclick = toggle;
  $('summonHorse').onclick = () => use(selected.id);
  $('collectMount').onclick = () => {
    const h = selected;
    if (!h?.collectible || h === current) return;
    const ids = new Set(state.collectedMounts ?? []);
    if (!ids.delete(h.id)) {
      if (shown !== h) return;
      ids.add(h.id);
    }
    state.collectedMounts = [...ids];
    bar.sync();
    equipment.persist();
    audio.play('pickupSkill');
    filter(false);
  };
  function dismount(keep) {
    if (!current) return;
    if (human.airborne) pilot.reset();
    if (current.personal) {
      releaseRig(herd.get(current.id));
      herd.delete(current.id);
    } else herd.get(current.id).mesh.visible = false;
    landingTime = 0;
    current = null;
    trim(keep);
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
    cancel();
    const ticket = intent;
    if (journalID(id) && !ready) {
      index().then((ok) => {
        if (ok && ticket === intent) use(id);
      });
      return;
    }
    if (world.inHideout && !current) return notice('矿道中不能骑乘');
    if (world.stream.instance) return notice('死亡矿井内不能骑乘');
    const h = byID.get(id);
    if (h?.locked) return notice('当前坐骑资源不可用');
    if (!h || !collected(state, id) || human.flying) {
      trim();
      return;
    }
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
        if (ok && intent === ticket) use(id);
        trim();
      });
      return;
    }
    const p = human.mesh.position;
    if (world.hit(p.clone().setZ(p.z + 1), new T.Vector3(0, 0, 1), 2.6)) {
      notice('这里空间不足，无法骑乘');
      return;
    }
    dismount(id);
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
    human.play(h.posture ?? 91);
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
      else if (shown) preview.render(dt);
    }
    if (!current) return;
    if (!combat.alive || combat.inCombat) {
      dismount();
      return;
    }
    const horse = herd.get(current.id);
    if (human.airborne) {
      pilot.animate(horse, dt);
      if (!human.airborne) landingTime = horse.duration(current.actions?.land);
      sit(horse);
      return;
    }
    horse.mesh.position.copy(human.mesh.position);
    horse.mesh.rotation.set(0, 0, human.mesh.rotation.z);
    const moving = [4, 5, 13].includes(base);
    // Both horses have WalkBackwards (13). Reversing the whole mixer
    // prevents the new action's fade-in from ever completing.
    const a = current.actions;
    if (moving) landingTime = 0;
    const motion = a?.[groundActions[base]];
    horse.play(landingTime > 0 ? a.land : (motion ?? (horse.duration(base) ? base : (a?.stand ?? 0))));
    landingTime = Math.max(0, landingTime - dt);
    const rate = moving ? (base === 5 ? current.speed * 0.76 : current.speed * 0.68) : 1;
    horse.mixer.update(dt * rate);
    if (moving && (step -= dt * rate) <= 0) {
      if (!current.airSpeed) audio.play(++hoof % 2 ? 'hoof1' : 'hoof2');
      step = base === 5 ? 0.24 : 0.4;
    }
    sit(horse);
  }
  function sit(mount) {
    if (mount.mountInfo && !mount.mountInfo.seat) return;
    saddlePosition(mount, seat);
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
