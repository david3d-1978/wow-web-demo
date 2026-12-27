import * as T from '/three/three.module.js';
import { horses, collected, speedText, journalEntries, journalID, sourceTypes } from './mount-data.js';
import { piloting } from '/engine/animation/piloting.js';
import { wardrobe } from './wardrobe.js';
import { showcase } from './mount-view.js';
import { saddlePosition, configureRide, releaseRig, groundMotion, summon } from '/engine/animation/riding.js';
import { mountSounds } from '/engine/animation/mount-audio.js';

const $ = (id) => document.getElementById(id);
const pageSize = 5;
export function createMounts({ human, world, combat, equipment, notice, grounded, closeOthers }) {
  const panel = $('mountJournal'),
    button = $('toggleMounts'),
    list = $('mountList');
  const { state } = equipment,
    { audio, bar } = combat;
  const favorites = new Set(Array.isArray(state.favoriteMounts) ? state.favoriteMounts : []);
  const filters = {
    allMounts: () => true,
    ownedMounts: (h) => collected(state, h.id),
    missingMounts: (h) => !collected(state, h.id),
    favoriteMounts: (h) => favorites.has(h.id),
  };
  const sourceFilter = $('mountSourceFilter');
  for (const [value, name] of Object.entries(sourceTypes)) sourceFilter.add(new Option(name, value));
  const sets = wardrobe(world, human, equipment, audio);
  const cues = mountSounds({ game: audio, surface: () => world.footing(human.mesh.position) });
  const pilot = piloting({
    human,
    world,
    audio: cues,
    notice,
    hud: $('freeFlight'),
    status: $('streamStatus'),
  });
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
    category = 'allMounts',
    page = 0;
  let intent = 0,
    request,
    lookup,
    ready = false,
    summonTime = 0,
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
          // The full catalog can arrive between opening the journal and the
          // first click. Preserve the identity of the already previewed mounts.
          catalog = journalEntries(rows, state).map((h) => {
            const existing = byID.get(h.id);
            return existing ? Object.assign(existing, h) : h;
          });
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
    const matches = [],
      related = [];
    for (const h of catalog) {
      if (!filters[category](h) || (kind && !!h.airSpeed !== (kind === 'flying'))) continue;
      const method = sourceFilter.value;
      if (method === 'local') {
        if (!h.questReward) continue;
      } else if (method && !h.acquisition?.types.includes(method)) continue;
      if (
        !q ||
        h.label.toLowerCase().includes(q) ||
        h.alias?.toLowerCase().includes(q) ||
        h.dbID?.includes(q) ||
        String(h.display ?? '').includes(q)
      ) {
        matches.push(h);
      } else if (h.source?.toLowerCase().includes(q) || h.acquisition?.text.toLowerCase().includes(q)) {
        related.push(h);
      }
    }
    return matches.concat(related);
  }
  // ItemSparse is large. Resolve only barter costs, without reselecting a
  // mount or restarting the current preview when the lookup completes.
  let itemNames, itemRequest;
  function showSources(h) {
    const panel = $('horseSource');
    const scroll = panel.dataset.sourceFor === h?.id ? panel.scrollTop : 0;
    panel.dataset.sourceFor = h?.id ?? '';
    panel.replaceChildren();
    if (!h) return;
    function line(title, text, demo = false) {
      const row = document.createElement('div');
      const tag = document.createElement('b');
      tag.textContent = title;
      if (demo) tag.className = 'demoSource';
      const detail = document.createElement('span');
      detail.textContent = text;
      row.append(tag, detail);
      panel.append(row);
    }
    if (h.source) line('演示', h.source, true);
    if (h.mode === 'ability') line('技能', '无独立坐骑模型');
    if (h.mode === 'form') line('变身', '骑乘时变为该形态');
    if (h.dbID) {
      const text = h.acquisition?.text || '客户端未提供获取说明';
      if (text.includes('物品 #') && !itemRequest) {
        itemRequest = fetch('/data/mount-items.json', { cache: 'no-store' })
          .then((r) => (r.ok ? r.json() : {}))
          .catch(() => ({}))
          .then((names) => {
            itemNames = names;
            if (isOpen()) showSources(selected);
          });
      }
      for (const section of text.split('\n\n')) {
        const value = section.replace(/物品 #(\d+)/g, (ref, key) => itemNames?.[key] ?? ref);
        line('原版', value.split('\n').join(' · '));
      }
    }
    panel.scrollTop = scroll;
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
    $('mountCount').textContent = '已获得　' + owned.length + ' / ' + catalog.length;
    for (const id of Object.keys(filters)) $(id).setAttribute('aria-pressed', category === id);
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
      row.classList.toggle('favorite', favorites.has(h.id));
      row.classList.toggle('epic', h.speed === 2);
      row.setAttribute('aria-pressed', selected === h);
      row.innerHTML = '<img draggable="false" alt=""><span><strong></strong><small></small></span>';
      row.querySelector('img').src = '/data/' + h.id + '.webp';
      row.querySelector('strong').textContent = row.title = h.label;
      const method = h.acquisition?.types.find((code) => code === sourceFilter.value);
      const sourceLabel = method
        ? sourceTypes[method]
        : h.questReward
          ? '演示任务'
          : (h.localSource ?? sourceTypes[h.acquisition?.types[0]]);
      row.querySelector('small').textContent =
        (h.airSpeed ? '飞行' : '地面') +
        ' · ' +
        (current === h ? '骑乘中' : unlocked ? '已获得' : '未获得') +
        (h.locked ? ' · 无模型' : sourceLabel ? ' · ' + sourceLabel : '');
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
    const favorite = favorites.has(h?.id);
    collect.hidden = !h;
    collect.setAttribute('aria-pressed', favorite);
    collect.textContent = favorite ? '★ 取消标星' : '☆ 标星';
    summon.disabled = !available || shown !== h;
    summon.textContent = !available
      ? '未获得'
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
    $('horseDisplay').textContent = h?.display ? (h.placeholder ? '测试 · ' : '') + '展示 ' + h.display : '';
    showSources(h);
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
                : '仅供预览';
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
    sourceFilter.value = '';
    if (!selected || !filters[category](selected)) category = 'allMounts';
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
  for (const id of Object.keys(filters)) {
    $(id).onclick = () => {
      category = id;
      filter();
    };
  }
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
  for (const select of [$('mountType'), sourceFilter]) {
    select.onchange = () => {
      filter();
      select.blur();
    };
  }
  $('mountSearch').onkeydown = (e) => {
    if (e.code === 'Enter' && !e.isComposing) e.target.blur();
  };
  panel.querySelector('.dismiss').onclick = close;
  button.onclick = toggle;
  $('summonHorse').onclick = () => use(selected.id);
  $('collectMount').onclick = () => {
    const h = selected;
    if (!h) return;
    if (!favorites.delete(h.id)) favorites.add(h.id);
    state.favoriteMounts = [...favorites];
    equipment.persist();
    audio.play('pickupSkill');
    filter(false);
  };
  function dismount(keep) {
    if (!current) return;
    cues.clear();
    if (human.airborne) pilot.reset();
    if (current.personal) {
      releaseRig(herd.get(current.id));
      herd.delete(current.id);
    } else herd.get(current.id).mesh.visible = false;
    summonTime = landingTime = 0;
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
    // MountSummon is a one-shot on the mount skeleton. The rider follows
    // its animated saddle throughout, including the first rendered frame.
    summonTime = summon(horse, h);
    human.play(h.posture ?? 91);
    human.mixer.update(0.12);
    button.classList.add('riding');
    button.querySelector('img').src = '/data/' + id + '.webp';
    cues.summon(h, horse);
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
    if (human.airborne || base !== 0) summonTime = 0;
    if (human.airborne) {
      pilot.animate(horse, dt);
      cues.update(dt, base, true);
      if (!human.airborne) landingTime = horse.duration(current.actions?.land);
      sit(horse);
      return;
    }
    horse.mesh.position.copy(human.mesh.position);
    horse.mesh.rotation.set(0, 0, human.mesh.rotation.z);
    if (summonTime > 0) {
      summonTime = Math.max(0, summonTime - dt);
      horse.mixer.update(dt);
      cues.update(dt, base);
      sit(horse);
      return;
    }
    const moving = [4, 5, 13].includes(base);
    // Both horses have WalkBackwards (13). Reversing the whole mixer
    // prevents the new action's fade-in from ever completing.
    if (moving) landingTime = 0;
    horse.play(groundMotion(horse, current, base, landingTime > 0));
    landingTime = Math.max(0, landingTime - dt);
    const rate = moving ? (base === 5 ? current.speed * 0.76 : current.speed * 0.68) : 1;
    horse.mixer.update(dt * rate);
    cues.update(dt * rate, base);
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
    special() {
      if (!current || human.airborne || !grounded() || summonTime > 0) return;
      summonTime = cues.special();
      if (!summonTime) notice('当前坐骑没有可用的特殊动作');
    },
    get soundStats() {
      return cues.stats;
    },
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
