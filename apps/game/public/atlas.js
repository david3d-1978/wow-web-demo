import { Vector3 } from '/three/three.module.js';
import { north, west, span } from '/engine/rendering/stream.js';

const $ = (id) => document.getElementById(id);
const names = { 13: '东部王国', 37: '艾尔文森林', 52: '西部荒野', 84: '暴风城' };
const parent = { 37: 13, 52: 13, 84: 13 };
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
const inside = ({ u, v }) => u >= 0 && u <= 1 && v >= 0 && v <= 1;
const pct = (n) => (n * 100).toFixed(1);
const coords = (p) => pct(p.u) + '，' + pct(p.v);
const directions = ['北', '西北', '西', '西南', '南', '东南', '东', '东北'];
const heading = (r) => directions[((Math.round((r * 4) / Math.PI) % 8) + 8) % 8];
const statusNames = {
  offer: '可接取',
  progress: '进行中',
  turnin: '可交付',
  finished: '已完成',
  vendor: '商人',
  trainer: '训练师',
  flight: '狮鹫管理员',
};
const icons = { offer: 'ui132049', progress: 'ui365195', turnin: 'ui132048' };
const explorationXP = 25;

// The game stores local positions in north/west yards relative to Goldshire.
// UiMapAssignment's endpoints are world coordinates, not pixel bounds.
function project([n, w, s, e], point) {
  return { u: (w - 60 - point.y) / (w - e), v: (n + 9460 - point.x) / (n - s) };
}
export function regionFor(areas, id) {
  for (let i = 0; i < 8 && areas[id]; i++) {
    if (id === 1519) return 84;
    if (id === 12) return 37;
    if (id === 40) return 52;
    id = areas[id][1];
  }
  return 13;
}

export function createAtlas({ human, world, quests, equipment, combat, closeOthers }) {
  const westfall = world.atlas.westfall.map(({ id, label, position }) => ({
    key: 'westfall' + id,
    label,
    id,
    position: new Vector3(...position),
    status: 'landmark',
    quest: false,
  }));
  const { areas, maps } = world.atlas,
    { stream } = world,
    { state } = equipment;
  const shade = $('mapShade'),
    viewport = $('mapViewport'),
    art = $('mapArt'),
    detail = $('mapDetails'),
    pinLayer = $('mapPins'),
    lines = $('mapLeaders'),
    player = $('mapPlayer'),
    rows = $('mapRows'),
    record = $('mapRecord');
  const visited = new Set(
    (Array.isArray(state.explored) ? state.explored : []).filter((id) => Number.isInteger(id) && areas[id]),
  );
  visited.add(87);
  state.explored = [...visited];
  const here = () => human.mesh.position;
  const projectPoint = (point) => project(maps[region], point);
  let region = 37,
    areaId = 87,
    location = areas[87][0],
    home = 37,
    zoom = 1,
    origin = { u: 0, v: 0 },
    drag = null;
  let selected = null,
    hover = null,
    revision = '',
    nextRefresh = 0,
    discoveryTimer,
    following = true,
    dirty = true;
  let entries = [],
    pins = [],
    lastDetail = '',
    lastRecord = '',
    lastLayout = '';
  const isOpen = () => !shade.hidden;
  let waypoint = null;
  const guide = $('landmarkGuide');
  guide.onclick = () => {
    waypoint = null;
    guide.hidden = true;
  };
  function guideToPoint() {
    if (!waypoint) return;
    const { route } = waypoint;
    if (route) {
      // Ignore vertically overlapping passages. Rejoin the route after a detour.
      for (let i = waypoint.step; i < route.length - 1; i++)
        if (here().distanceToSquared(route[i]) < 3 ** 2) waypoint.step = i + 1;
    }
    const goal = route?.[waypoint.step] ?? waypoint.position;
    const dx = goal.x - here().x,
      dy = goal.y - here().y;
    const d = Math.hypot(dx, dy);
    if (
      (route ? waypoint.step === route.length - 1 && here().distanceTo(goal) < 4 : d < 18) ||
      (waypoint.hunt && huntFinished(waypoint.hunt))
    ) {
      guide.onclick();
      return;
    }
    const a = Math.atan2(dy, dx) - human.mesh.rotation.z;
    const arrow = '↑↖←↙↓↘→↗'[((Math.round((a * 4) / Math.PI) % 8) + 8) % 8];
    const label =
      route && waypoint.step > 0 ? (waypoint.step < 4 ? '矿洞坡道' : '金牙的巢穴') : waypoint.label;
    const text = arrow + '　' + label + '　' + Math.round(d) + ' 码　×';
    if (guide.textContent !== text) guide.textContent = text;
    guide.hidden = false;
  }

  function discover() {
    if (!combat.alive || human.flying) return;
    const { x, y } = here(),
      id = stream.area(x, y);
    if (!id || id === areaId) return;
    areaId = id;
    if (!areas[id]) {
      location = '东部王国';
      home = 13;
      if (isOpen() && following && region !== home) show(home);
      return;
    }
    home = regionFor(areas, id);
    if (!inside(project(maps[home], here()))) home = 13;
    location = areas[id][0];
    if (!visited.has(id)) {
      visited.add(id);
      state.explored = [...visited];
      quests.gain(explorationXP);
      combat.audio.play('objective');
      const toast = $('discovery');
      toast.textContent = '发现新区域　' + location + '　+' + explorationXP + ' 经验';
      toast.hidden = false;
      clearTimeout(discoveryTimer);
      discoveryTimer = setTimeout(() => (toast.hidden = true), 3700);
    }
    if (isOpen() && following && region !== home) show(home);
    dirty = true;
  }

  // The viewport covers 1/zoom of the normalized map along each axis.
  function move(u, v) {
    const limit = 1 - 1 / zoom;
    origin = { u: clamp(u, 0, limit), v: clamp(v, 0, limit) };
    dirty = true;
  }
  function center(point) {
    const { u, v } = projectPoint(point);
    move(u - 0.5 / zoom, v - 0.5 / zoom);
  }
  function show(id) {
    region = id;
    selected = hover = drag = null;
    zoom = 1;
    move(0, 0);
    revision = lastRecord = lastDetail = '';
    art.src = '/data/atlas-' + id + '.webp';
    art.alt = names[id];
    $('mapTooltip').hidden = true;
    $('mapCursor').textContent = '鼠标　—';
    for (const b of document.querySelectorAll('#mapRegions [data-region]'))
      b.setAttribute('aria-pressed', Number(b.dataset.region) === id);
    rows.scrollTop = 0;
    refresh();
  }
  function close() {
    if (!isOpen()) return false;
    shade.hidden = true;
    $('toggleMap').setAttribute('aria-expanded', 'false');
    drag = null;
    combat.audio.play('journalClose');
    return true;
  }
  function toggle() {
    if (close()) return;
    closeOthers();
    $('hud').hidden = false;
    shade.hidden = false;
    $('toggleMap').setAttribute('aria-expanded', 'true');
    following = true;
    show(home);
    combat.audio.play('journalOpen');
  }

  function magnify(factor, x = 0.5, y = 0.5) {
    const u = origin.u + x / zoom,
      v = origin.v + y / zoom;
    zoom = clamp(zoom * factor, 1, region === 13 ? 6 : 48);
    following = false;
    move(u - x / zoom, v - y / zoom);
  }
  function pointer(event) {
    const rect = viewport.getBoundingClientRect();
    return [(event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height];
  }
  viewport.onwheel = (e) => {
    e.preventDefault();
    if (e.deltaY) magnify(e.deltaY < 0 ? 1.45 : 1 / 1.45, ...pointer(e));
  };
  viewport.onpointerdown = (e) => {
    if (e.button !== 0 || e.target.closest('button')) return;
    viewport.setPointerCapture(e.pointerId);
    const [x, y] = pointer(e);
    drag = { x, y, ...origin };
  };
  viewport.onpointermove = (e) => {
    const [x, y] = pointer(e);
    if (drag) {
      following = false;
      move(drag.u + (drag.x - x) / zoom, drag.v + (drag.y - y) / zoom);
    }
    $('mapCursor').textContent = '鼠标　' + coords({ u: origin.u + x / zoom, v: origin.v + y / zoom });
  };
  viewport.onlostpointercapture = () => (drag = null);
  viewport.onpointerleave = () => ($('mapCursor').textContent = '鼠标　—');
  viewport.ondblclick = (e) => {
    if (!e.target.closest('button')) magnify(2, ...pointer(e));
  };
  viewport.oncontextmenu = (e) => {
    e.preventDefault();
    if (zoom > 1) magnify(1 / zoom);
    else if (parent[region]) {
      following = false;
      show(parent[region]);
    }
  };
  $('zoomIn').onclick = () => magnify(1.5);
  $('zoomOut').onclick = () => magnify(1 / 1.5);
  $('zoomReset').onclick = () => magnify(1 / zoom);
  $('mapLocate').onclick = () => {
    if (region !== home) show(home);
    following = true;
    selected = null;
    center(here());
  };
  $('toggleMap').onclick = toggle;
  $('closeMap').onclick = close;
  shade.onclick = (e) => {
    if (e.target === shade) close();
  };
  for (const b of document.querySelectorAll('#mapRegions [data-region]'))
    b.onclick = () => {
      following = false;
      show(Number(b.dataset.region));
    };
  for (const id of ['mapPeople', 'mapJobs'])
    $(id).onchange = () => {
      selected = hover = null;
      revision = '';
      refresh();
    };
  window.addEventListener('resize', () => {
    dirty = true;
    lastDetail = '';
  });

  function markers() {
    const result =
      region === 52
        ? westfall.map((e) => ({
            ...e,
            text: (visited.has(e.id) ? '已探索' : '未探索') + ' · 点击指引方向',
          }))
        : [];
    const people =
      region === 52
        ? quests.west.directory
        : region === 84
          ? quests.city.directory
          : quests.npcs.filter((n) => !n.job.city);
    for (const npc of people) {
      const { job, status, kind, name } = npc;
      if (status === 'locked') continue;
      const title = job.title;
      const quest = !!title && status !== 'finished';
      if (quest ? !$('mapJobs').checked : !$('mapPeople').checked) continue;
      const progress = state.journal[job.kind]?.count ?? 0;
      const label = quest ? title : name;
      const text = quest
        ? statusNames[status] + ' · ' + name
        : status === 'vendor'
          ? (job.service ?? kind) === 'inn'
            ? '食物和药水'
            : '装备和修理'
          : status === 'flight'
            ? '狮鹫航线'
            : status === 'trainer'
              ? '技能训练和天赋重置'
              : '委托已完成';
      const entry = {
        key: kind,
        label,
        text: job.role ? job.role + ' · ' + text : text,
        npc,
        position: npc.mesh.position,
        icon: icons[status],
        quest,
        status,
      };
      if (status === 'progress') {
        const targets = quests.targets(job);
        entry.text = job.objective + '　' + progress + ' / ' + job.total;
        entry.targets = targets.map((target, index) => ({
          ...target,
          key: kind + '-' + index,
          label: target.name,
          text: entry.text,
          icon: job.set || job.kind === 'goldtooth' ? 'atlas-boss' : 'atlas-target',
          status: 'target',
          parent: kind,
          quest: true,
        }));
      }
      result.push(entry);
    }
    return result;
  }

  const dist = (entry) => entry.position.distanceTo(here());
  function nearest(entry) {
    return entry.targets?.slice().sort((a, b) => dist(a) - dist(b))[0] ?? entry;
  }
  function huntFinished(kind) {
    const entry =
      quests.west.directory.find((n) => n.kind === kind) ??
      quests.npcs.find((n) => n.job.kind === kind || n.kind === kind);
    return entry?.status !== 'progress';
  }
  function setGuide(entry) {
    const route = entry.route;
    let step = 0;
    if (route && world.inCave) {
      for (let i = 1; i < route.length; i++)
        if (here().distanceToSquared(route[i]) < here().distanceToSquared(route[step])) step = i;
    }
    waypoint = { label: entry.label, position: entry.position.clone(), hunt: entry.parent, route, step };
    guideToPoint();
  }
  function focus(entry) {
    if (entry.status === 'landmark') {
      waypoint = entry;
      selected = entry.key;
      following = false;
      center(entry.position);
      guideToPoint();
      return;
    }
    const map = entry.npc?.job.west || entry.region === 52 ? 52 : entry.npc?.job.city ? 84 : 37;
    if (map === 52 || entry.npc?.job.farm || entry.npc?.job.collect || (map === 37 && entry.parent))
      setGuide(entry);
    if (region !== map) show(map);
    following = false;
    const initialZoom = map === 84 ? 4 : 8;
    zoom = zoom < initialZoom ? initialZoom : Math.min(48, zoom * 1.55);
    selected = entry.key;
    center(entry.position);
    $('mapTooltip').hidden = true;
  }
  function selectRegion(id) {
    following = false;
    show(id);
  }
  function drawRows() {
    rows.replaceChildren();
    for (const quest of [true, false]) {
      const group = entries.filter((item) => item.quest === quest);
      if (!group.length) continue;
      const header = document.createElement('h3');
      header.textContent =
        (quest ? '任务追踪' : region === 52 ? '地标与哨兵岭' : '城镇服务与居民') + '　' + group.length;
      rows.append(header);
      for (const entry of group) {
        const btn = document.createElement('button');
        btn.dataset.point = entry.key;
        const photo = entry.npc ? entry.npc.photo.cloneNode() : document.createElement('i');
        if (entry.npc) photo.getContext('2d').drawImage(entry.npc.photo, 0, 0);
        else photo.className = 'landmarkBadge';
        const caption = document.createElement('span');
        const label = document.createElement('strong'),
          description = document.createElement('small');
        label.textContent = entry.label;
        description.textContent = entry.text;
        caption.append(label, description);
        btn.append(photo, caption);
        if (entry.quest) {
          const img = new Image();
          img.src = '/data/' + entry.icon + '.webp';
          img.alt = '';
          btn.append(img);
        }
        btn.title = '定位' + (entry.status === 'progress' ? '最近的任务目标' : entry.label);
        btn.onclick = () => focus(nearest(entries.find((item) => item.key === entry.key)));
        btn.onmouseenter = () => {
          hover = entry.key;
          dirty = true;
        };
        btn.onmouseleave = () => {
          hover = null;
          dirty = true;
        };
        rows.append(btn);
      }
    }
    if (!entries.length) rows.textContent = '勾选任务或 NPC 显示地图标记';
  }
  function pin(item, action) {
    const node = document.createElement('button');
    node.className = 'mapPin ' + item.status;
    node.dataset.pin = item.key;
    node.setAttribute('aria-label', item.label);
    if (item.status === 'region') {
      if (region === 37) node.classList.add('cityLink');
      else node.textContent = item.label;
    } else if (item.status === 'landmark') {
      node.textContent = '◆';
    } else if (!item.quest) {
      const portrait = item.npc.photo.cloneNode();
      portrait.getContext('2d').drawImage(item.npc.photo, 0, 0);
      node.append(portrait);
    } else {
      const icon = document.createElement('i');
      icon.style.backgroundImage = 'url(/data/' + item.icon + '.webp)';
      node.append(icon);
    }
    node.onclick = action;
    node.onmouseenter = () => {
      hover = item.key;
      dirty = true;
    };
    node.onmouseleave = () => {
      hover = null;
      $('mapTooltip').hidden = true;
      dirty = true;
    };
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    lines.append(line);
    pinLayer.append(node);
    pins.push({ item, node, line });
  }

  function drawPins() {
    pins = [];
    pinLayer.replaceChildren();
    lines.replaceChildren();
    $('mapTooltip').hidden = true;
    hover = null;
    if (region === 13) {
      for (const [id, pt] of [
        [37, { x: 0, y: 0 }],
        [52, westfall[0]?.position ?? { x: -1100, y: 1200 }],
        [84, { x: 660, y: 740 }],
      ]) {
        pin({ key: 'region' + id, position: pt, label: names[id], status: 'region' }, () =>
          selectRegion(id),
        );
      }
    } else {
      if (region === 37)
        pin({ key: 'region84', position: { x: 660, y: 740 }, label: '暴风城', status: 'region' }, () =>
          selectRegion(84),
        );
      for (const entry of entries) {
        pin(entry, () => focus(entry));
        for (const target of entry.targets ?? []) pin(target, () => focus(target));
      }
    }
  }

  // At street scale, use the already-resident ADT minimaps without initiating
  // any terrain requests. Keep the illustrated art if coverage is incomplete.
  function localDetail(width, height) {
    if (region === 13 || zoom < 5) return false;
    const [n, w, s, e] = maps[region],
      dx = (w - e) / zoom,
      dy = (n - s) / zoom;
    const left = w - 60 - origin.u * (w - e),
      top = n + 9460 - origin.v * (n - s);
    const tiles = [];
    for (const x of [top, top - dy])
      for (const y of [left, left - dx]) {
        const tile = stream.at(x, y);
        if (!tile?.mini?.naturalWidth) return false;
        if (!tiles.includes(tile)) tiles.push(tile);
      }
    const signature = [region, zoom, origin.u, origin.v, width, height, stream.stats.loaded].join(',');
    if (lastDetail !== signature) {
      if (detail.width !== Math.ceil(width * 1.5)) detail.width = Math.ceil(width * 1.5);
      if (detail.height !== Math.ceil(height * 1.5)) detail.height = Math.ceil(height * 1.5);
      const ctx = detail.getContext('2d');
      const px = detail.width / dx,
        py = detail.height / dy;
      for (const tile of tiles) {
        const x = left - west + (tile.col - 31) * span,
          y = top - north + (tile.row - 49) * span;
        ctx.drawImage(
          tile.mini,
          Math.floor(x * px),
          Math.floor(y * py),
          Math.ceil(span * px) + 1,
          Math.ceil(span * py) + 1,
        );
      }
      lastDetail = signature;
    }
    return true;
  }

  function layout() {
    const width = viewport.clientWidth,
      height = viewport.clientHeight;
    const screen = (point) => {
      const { u, v } = projectPoint(point);
      return { x: (u - origin.u) * width * zoom, y: (v - origin.v) * height * zoom };
    };
    art.style.transform =
      'translate(' +
      -origin.u * width * zoom +
      'px,' +
      -origin.v * height * zoom +
      'px) scale(' +
      zoom +
      ')';
    detail.hidden = !localDetail(width, height);
    art.hidden = !detail.hidden;
    $('mapMode').textContent = detail.hidden
      ? names[region] + '　·　区域地图'
      : '街道细节　·　' + names[region];
    $('zoomReset').textContent = Math.round(zoom * 100) + '%';
    $('zoomIn').disabled = zoom >= (region === 13 ? 6 : 48);
    $('zoomOut').disabled = zoom <= 1;
    const pos = screen(here());
    player.hidden = pos.x < 0 || pos.y < 0 || pos.x > width || pos.y > height;
    player.style.left = pos.x + 'px';
    player.style.top = pos.y + 'px';
    player.style.transform = 'translate(-50%,-50%) rotate(' + -human.mesh.rotation.z + 'rad)';
    const used = player.hidden ? [] : [pos];
    const chosen = hover ?? selected;
    let tooltip = null;
    for (const { item, node, line } of pins) {
      const { x, y } =
        item.status === 'region' && region === 37
          ? { x: width * (0.237 - origin.u) * zoom, y: height * (0.125 - origin.v) * zoom }
          : screen(item.position);
      const hidden = x < 0 || x > width || y < 0 || y > height;
      node.hidden = hidden;
      line.style.display = 'none';
      if (hidden) continue;
      const active = item.key === chosen || item.parent === chosen;
      node.classList.toggle('highlight', active);
      // Fan out coincident vendors and objectives and connect them to their
      // real coordinates. Never move the player arrow to make room for a pin.
      const label = item.status === 'region';
      let a = x,
        b = y;
      if (label) {
        if (region === 13) {
          a += item.key === 'region84' ? -48 : item.key === 'region52' ? -58 : 62;
          b += item.key === 'region84' ? -19 : item.key === 'region52' ? 26 : 12;
        } else node.style.width = width * 0.21 * zoom + 'px';
      } else {
        let angle = Math.atan2(y - pos.y, x - pos.x);
        for (let k = 0; k < 62; k++) {
          const d = k === 0 ? 0 : k <= 8 ? 34 : k <= 22 ? 64 : 94;
          const t = angle + k * 2.4;
          a = clamp(x + d * Math.cos(t), 14, width - 14);
          b = clamp(y + d * Math.sin(t), 14, height - 14);
          if (used.every((p) => Math.hypot(p.x - a, p.y - b) > 28)) break;
        }
        used.push({ x: a, y: b });
      }
      node.style.left = a + 'px';
      node.style.top = b + 'px';
      if ((!label || region === 13) && Math.hypot(a - x, b - y) > 6) {
        line.style.display = '';
        for (const [attr, v] of Object.entries({ x1: x, y1: y, x2: a, y2: b })) line.setAttribute(attr, v);
      }
      if (hover === item.key && node.matches(':hover')) tooltip = { item, a, b };
    }
    for (const btn of rows.querySelectorAll('button'))
      btn.classList.toggle('highlight', chosen?.split('-')[0] === btn.dataset.point);
    const tip = $('mapTooltip');
    tip.hidden = !tooltip;
    if (tooltip) {
      const { item, a, b } = tooltip;
      tip.textContent =
        item.status === 'region'
          ? '查看' + item.label
          : item.label + ' · ' + Math.round(dist(item)) + ' 码';
      tip.style.left = clamp(a, tip.offsetWidth / 2 + 4, width - tip.offsetWidth / 2 - 4) + 'px';
      tip.style.top = (b > 55 ? b - 21 : b + 54) + 'px';
    }
    const point = projectPoint(here());
    $('mapPosition').textContent = inside(point)
      ? '玩家　' + coords(point) + '　朝' + heading(human.mesh.rotation.z)
      : '角色位于' + names[home] + '　·　点击定位角色';
    $('mapPlace').textContent = location;
    const pick = pins.find((p) => p.item.key === chosen)?.item ?? entries.find((e) => e.key === chosen);
    const selectedPoint = pick?.npc || pick?.parent || pick?.status === 'landmark' ? pick : null;
    const current = [
      chosen,
      state.explored.length,
      selectedPoint && Math.round(dist(selectedPoint)),
      revision,
    ].join('|');
    if (current !== lastRecord) {
      lastRecord = current;
      record.replaceChildren();
      function note(tag, text) {
        const el = document.createElement(tag);
        el.textContent = text;
        record.append(el);
      }
      if (selectedPoint) {
        note('h3', selectedPoint.npc?.name ?? selectedPoint.label);
        note(
          'p',
          selectedPoint.npc?.job.title ?? '坐标　' + coords(project(maps[region], selectedPoint.position)),
        );
        note('p', selectedPoint.text);
        note('p', '距离　' + Math.round(dist(selectedPoint)) + ' 码');
      } else {
        note('h3', '探索记录　' + visited.size);
        note('p', '最近发现　' + areas[state.explored.at(-1)]?.[0]);
        note('p', '新区域奖励　+' + explorationXP + ' 经验');
        note('p', '点击右侧条目可定位目标');
      }
    }
  }
  function refresh() {
    entries = markers();
    const version =
      region +
      '|' +
      entries
        .map((e) => [e.key, e.status, e.text, e.targets?.map((t) => t.id ?? t.name)].join(':'))
        .join('|');
    if (version !== revision) {
      revision = version;
      drawRows();
      drawPins();
      dirty = true;
    }
    nextRefresh = performance.now() + 85;
    // Don't mutate an idle map every frame. Repaint when pins move, area
    // coverage changes, or a minimap finishes decoding during a street view.
    const p = here();
    const signature = [
      p.x,
      p.y,
      p.z,
      human.mesh.rotation.z,
      stream.stats.loaded,
      stream.stats.unloaded,
      ...pins.filter((pin) => pin.item.parent).map((pin) => pin.item.position.toArray()),
      ...Array.from(stream.active.values(), (tile) => tile.mini?.naturalWidth),
    ].join('|');
    if (!dirty && lastLayout === signature) return;
    lastLayout = signature;
    if (following && zoom > 1) center(here());
    layout();
    dirty = false;
  }
  function update() {
    discover();
    guideToPoint();
    if (isOpen() && (dirty || performance.now() > nextRefresh)) refresh();
  }
  function directions(key, zone = 84) {
    $('mapPeople').checked = true;
    if (!isOpen()) toggle();
    if (region !== zone) show(zone);
    else refresh();
    following = false;
    selected = key;
    const entry = entries.find((e) => e.key === key);
    if (zone === 52) setGuide(entry);
    const destination = entry.position;
    zoom = 1.7;
    center(destination.clone().lerp(here(), 0.5));
    refresh();
  }
  return { toggle, close, update, isOpen, directions, guide: setGuide };
}
