import * as T from 'three';
import { Bilingual, localizedOption, ui } from './language.js';
import { textures } from './scene-textures.js';
import { safeStart } from './walk.js';

const $ = (id) => document.getElementById(id);
const clamp = T.MathUtils.clamp;

// WMO groups are rooms, not floors. Vote with projected walkable area,
// not vertex counts, ceiling heights or the order of the group files.
function roomMesh(group, pack) {
  const v = pack.f32(group.v),
    t = pack.u16(group.collision ?? group.t);
  const weights = new Map(),
    box = new T.Box2();
  const a = new T.Vector3(),
    b = a.clone(),
    c = a.clone(),
    n = a.clone();
  function surfaces(visit) {
    for (let i = 0; i < t.length; i += 3) {
      a.fromArray(v, 8 * t[i]);
      b.fromArray(v, 8 * t[i + 1]);
      c.fromArray(v, 8 * t[i + 2]);
      const area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
      if (area < 0.005 || T.Triangle.getNormal(a, b, c, n).z < 0.62) continue;
      visit(a, b, c, (a.z + b.z + c.z) / 3, area);
    }
  }
  const point = new T.Vector2();
  surfaces((a, b, c, z, area) => {
    z = Math.round(z);
    weights.set(z, (weights.get(z) || 0) + area);
    box.expandByPoint(point.copy(a)).expandByPoint(point.copy(b)).expandByPoint(point.copy(c));
  });
  if (!weights.size) return;
  const peaks = [...weights].sort((a, b) => b[1] - a[1]);
  return { box, peaks, tiles: group.tiles ?? [], surfaces };
}

export function floorPlan(groups, pack, spawn) {
  const indoors = groups.filter((g) => g.indoor);
  const rooms = (indoors.length ? indoors : groups).map((g) => roomMesh(g, pack)).filter(Boolean);
  const levels = [];
  const votes = rooms.map((r) => r.peaks[0]).sort((a, b) => b[1] - a[1]);
  for (const [z, area] of votes) {
    if (levels.length >= 12 || area < 2 || levels.some((l) => Math.abs(l.z - z) < 6)) continue;
    levels.push({ z, rooms: [], box: new T.Box2() });
  }
  if (!levels.length) levels.push({ z: spawn.z, rooms: [], box: new T.Box2() });
  levels.sort((a, b) => a.z - b.z);
  for (const [i, level] of levels.entries()) {
    level.low = Math.max(level.z - 10, i ? (level.z + levels[i - 1].z) / 2 : -Infinity);
    level.high = Math.min(level.z + 10, i + 1 < levels.length ? (level.z + levels[i + 1].z) / 2 : Infinity);
    for (const room of rooms) {
      if (
        !room.peaks.some(([z, area]) => z >= level.low && z < level.high && area >= room.peaks[0][1] * 0.28)
      )
        continue;
      level.rooms.push(room);
      level.box.union(room.box);
    }
    // Give the floor a room was drawn for precedence over stairways
    // and other groups that just intersect this elevation.
    level.rooms.sort((a, b) => Math.abs(b.peaks[0][0] - level.z) - Math.abs(a.peaks[0][0] - level.z));
    if (level.box.isEmpty()) level.box.expandByPoint(new T.Vector2().copy(spawn)).expandByScalar(12);
    level.box.expandByScalar(1);
  }
  const nearest = (z) => levels.reduce((best, l) => (Math.abs(l.z - z) < Math.abs(best.z - z) ? l : best));
  const entry = nearest(spawn.z);
  entry.box.expandByPoint(new T.Vector2().copy(spawn));
  return { levels, nearest, entry };
}

// Compose just the displayed floor. Original tiles use the lower-left
// corner of MOGI and two pixels per yard. A texture may include padding.
async function bake(level, signal, repaint) {
  const { box, rooms } = level;
  const size = box.getSize(new T.Vector2());
  const scale = Math.min(12, 1536 / Math.max(size.x, size.y));
  const sheet = document.createElement('canvas');
  sheet.width = Math.ceil(size.x * scale);
  sheet.height = Math.ceil(size.y * scale);
  const ctx = sheet.getContext('2d');
  const px = (x) => (x - box.min.x) * scale,
    py = (y) => (box.max.y - y) * scale;
  // A geometric underlay remains usable for installations with missing maps.
  ctx.fillStyle = '#435960';
  for (const room of rooms) {
    ctx.beginPath();
    room.surfaces((a, b, c, z) => {
      if (z < level.low || z >= level.high) return;
      ctx.moveTo(px(a.x), py(a.y));
      ctx.lineTo(px(b.x), py(b.y));
      ctx.lineTo(px(c.x), py(c.y));
      ctx.closePath();
    });
    ctx.fill();
  }
  repaint(sheet, scale);
  const tiles = rooms.flatMap((r) => r.tiles);
  const pool = textures();
  for (let i = 0; i < tiles.length; i += 24) {
    signal.throwIfAborted();
    const batch = tiles.slice(i, i + 24);
    const lease = await pool.acquire(
      batch.map((t) => String(t[0])),
      null,
      signal,
      false,
    );
    try {
      signal.throwIfAborted();
      batch.forEach(([, x, y], j) => {
        const tex = lease.maps[j];
        if (tex.isDataTexture) return;
        const img = tex.image,
          w = (img.width * scale) / 2,
          h = (img.height * scale) / 2;
        ctx.drawImage(img, px(x), py(y) - h, w, h);
      });
    } finally {
      lease.release();
    }
    repaint(sheet, scale);
  }
}

export function tourMap(model, walker, signal, toast) {
  const { course, mapGroups, pack } = model;
  const { world, spawn } = course;
  const { levels, nearest, entry } = floorPlan(mapGroups, pack, spawn);
  const panel = $('tourMap'),
    canvas = $('tourCanvas'),
    ctx = canvas.getContext('2d');
  const select = $('tourLevel'),
    follow = $('tourFollow'),
    sizeButton = $('tourSize'),
    tip = $('tourMapTip');
  const center = new T.Vector2(),
    mouse = new T.Vector2(),
    gate = new T.Vector2(),
    dots = [];
  let level,
    image,
    density,
    work,
    scale,
    width,
    span,
    elapsed = 0,
    dirty = true;
  let auto = true,
    expanded = false,
    drag,
    busy = false,
    revision = walker.revision;
  const pos = walker.position;
  const on = (node, name, fn) => node.addEventListener(name, fn, { signal, passive: false });
  const entryIndex = levels.indexOf(entry);
  select.replaceChildren(
    ...levels
      .map((l, i) => {
        const n = i - entryIndex;
        return localizedOption(
          n < 0
            ? new Bilingual('地下 ' + -n + ' 层', 'B' + -n)
            : new Bilingual(n + 1 + ' 层', 'Floor ' + (n + 1)),
          i,
        );
      })
      .reverse(),
  );
  select.disabled = levels.length === 1;
  panel.hidden = false;
  panel.classList.remove('wide');
  sizeButton.setAttribute('aria-pressed', 'false');
  function followMode(value) {
    auto = value;
    follow.setAttribute('aria-pressed', String(value));
    dirty = true;
  }
  function fit() {
    const size = level.box.getSize(new T.Vector2());
    level.box.getCenter(center);
    span = Math.max(16, Math.max(size.x, size.y) * 1.12);
    if (auto && !expanded && span > 150) {
      span = 150;
      center.copy(pos);
    }
    dirty = true;
  }
  function releaseSheet() {
    work?.abort();
    if (image) image.width = image.height = 1;
    image = null;
    tip.hidden = true;
  }
  function change(next) {
    if (next !== level) {
      level = next;
      select.value = String(levels.indexOf(next));
      releaseSheet();
      work = new AbortController();
      bake(level, work.signal, (sheet, d) => {
        image = sheet;
        density = d;
        dirty = true;
      }).catch((e) => {
        if (e.name !== 'AbortError') console.warn('WMO minimap', e);
      });
    }
    fit();
  }
  function recenter() {
    followMode(true);
    change(nearest(pos.z));
  }
  recenter();
  function zoom(factor) {
    span = clamp(span * factor, 9, Math.max(30, level.box.getSize(new T.Vector2()).length() * 1.4));
    if (auto) center.copy(pos);
    dirty = true;
  }
  const sx = (x) => width / 2 + (x - center.x) * scale;
  const sy = (y) => width / 2 - (y - center.y) * scale;
  const xAt = (x) => center.x + (x - width / 2) / scale;
  const yAt = (y) => center.y - (y - width / 2) / scale;
  function draw() {
    width = canvas.clientWidth;
    if (!width) return;
    const res = Math.round(width * Math.min(2, devicePixelRatio));
    if (canvas.width !== res) canvas.width = canvas.height = res;
    scale = width / span;
    ctx.setTransform(res / width, 0, 0, res / width, 0, 0);
    ctx.clearRect(0, 0, width, width);
    if (image)
      ctx.drawImage(
        image,
        sx(level.box.min.x),
        sy(level.box.max.y),
        (image.width * scale) / density,
        (image.height * scale) / density,
      );
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#0d1422';
    dots.length = 0;
    for (const npc of walker.population?.active ?? []) {
      if (nearest(npc.pos.z) !== level) continue;
      const x = sx(npc.pos.x),
        y = sy(npc.pos.y);
      if (x < 0 || y < 0 || x > width || y > width) continue;
      dots.push({ x, y, npc });
      ctx.fillStyle = npc.hostile ? '#ff8967' : '#81ffae';
      ctx.beginPath();
      ctx.arc(x, y, expanded ? 4.2 : 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    const px = sx(pos.x),
      py = sy(pos.y);
    gate.set(clamp(sx(spawn.x), 12, width - 12), clamp(sy(spawn.y), 12, width - 12));
    ctx.save();
    ctx.translate(gate.x, gate.y);
    ctx.rotate(Math.PI / 4);
    ctx.globalAlpha = entry === level ? 1 : 0.45;
    if (Math.hypot(px - gate.x, py - gate.y) < 14) {
      ctx.beginPath();
      ctx.arc(0, 0, 11, 0, Math.PI * 2);
      ctx.strokeStyle = '#ffce67';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.fillStyle = '#ffbd44';
    ctx.fillRect(-6, -6, 12, 12);
    ctx.strokeRect(-6, -6, 12, 12);
    ctx.fillStyle = '#fff6c9';
    ctx.fillRect(-3, -3, 6, 6);
    ctx.restore();
    ctx.save();
    ctx.translate(clamp(px, 10, width - 10), clamp(py, 10, width - 10));
    ctx.rotate(-walker.facing);
    if (nearest(pos.z) !== level) ctx.globalAlpha = 0.48;
    ctx.beginPath();
    ctx.moveTo(11, 0);
    ctx.lineTo(-8, -7);
    ctx.lineTo(-5, 0);
    ctx.lineTo(-8, 7);
    ctx.closePath();
    ctx.lineJoin = 'round';
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.fillStyle = '#e6fffb';
    ctx.fill();
    ctx.lineWidth = 1.3;
    ctx.strokeStyle = '#23c5bd';
    ctx.stroke();
    ctx.restore();
    dirty = false;
  }
  async function travel(x, y) {
    if (busy || !scale) return;
    if (Math.hypot(x - gate.x, y - gate.y) < 9) {
      walker.reset();
      walker.population?.refresh();
      dirty = true;
      return;
    }
    const chosen = level;
    const target = new T.Vector3(xAt(x), yAt(y), chosen.z);
    if (chosen.box.distanceToPoint(new T.Vector2(target.x, target.y)) > 4.5)
      return toast('附近没有安全落点，请换个位置');
    const z = world.levelGround(target.x, target.y, chosen);
    if (Number.isFinite(z)) target.z = z;
    const find = () => safeStart(world, target, walker.facing, walker.height, chosen);
    let spot = find();
    if (!spot) return toast('附近没有安全落点，请换个位置');
    const arrival = { point: spot.spawn, immersive: walker.immersive };
    const version = walker.revision;
    busy = true;
    canvas.setAttribute('aria-busy', 'true');
    const notice = setTimeout(() => {
      if (!signal.aborted) toast('正在检查落点…');
    }, 350);
    try {
      if (walker.immersive && model.inside) {
        model.arrival = arrival;
        await model.inside.prime(arrival.point, signal);
        if (signal.aborted || version !== walker.revision || level !== chosen) return;
        spot = find();
      }
      if (!spot) return toast('附近没有安全落点，请换个位置');
      walker.teleport(spot);
      walker.population?.refresh();
      revision = walker.revision;
      followMode(true);
      if (span < Math.max(level.box.max.x - level.box.min.x, level.box.max.y - level.box.min.y))
        center.copy(pos);
      toast(spot.spawn.distanceTo(target) > 0.35 ? '已调整到附近的安全位置' : '已传送到安全位置');
    } catch (e) {
      if (!signal.aborted) toast('无法传送，请重试');
    } finally {
      clearTimeout(notice);
      if (model.arrival === arrival) model.arrival = null;
      busy = false;
      canvas.removeAttribute('aria-busy');
    }
  }
  function pointer(e) {
    const r = canvas.getBoundingClientRect();
    return mouse.set(e.clientX - r.left, e.clientY - r.top);
  }
  on(canvas, 'pointerdown', (e) => {
    if (e.button !== 0 || !e.isPrimary || busy) return;
    if (dirty || width !== canvas.clientWidth) draw();
    canvas.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, origin: pointer(e).clone(), center: center.clone(), moved: false };
    tip.hidden = true;
  });
  on(canvas, 'pointermove', (e) => {
    const m = pointer(e);
    if (drag && drag.id === e.pointerId) {
      if (!drag.moved && m.distanceTo(drag.origin) < 4) return;
      drag.moved = true;
      followMode(false);
      center.set(
        drag.center.x - (m.x - drag.origin.x) / scale,
        drag.center.y + (m.y - drag.origin.y) / scale,
      );
      center.clamp(level.box.min, level.box.max);
      return;
    }
    if (m.distanceTo(gate) < 9) {
      tip.hidden = false;
      ui(tip, '回到入口');
      return;
    }
    const near = dots.find((d) => Math.hypot(m.x - d.x, m.y - d.y) < 8)?.npc;
    tip.hidden = !near;
    if (near) ui(tip, new Bilingual(near.zh, near.en));
  });
  on(canvas, 'pointerleave', () => (tip.hidden = true));
  on(canvas, 'pointerup', (e) => {
    if (drag?.id !== e.pointerId) return;
    const click = !drag.moved && pointer(e).distanceTo(drag.origin) < 4;
    drag = null;
    if (click) void travel(mouse.x, mouse.y);
  });
  on(canvas, 'lostpointercapture', () => (drag = null));
  on(canvas, 'wheel', (e) => {
    e.preventDefault();
    zoom(e.deltaY < 0 ? 0.8 : 1.25);
  });
  on(select, 'change', () => {
    followMode(false);
    change(levels[Number(select.value)]);
    select.blur();
  });
  on(follow, 'click', recenter);
  on(sizeButton, 'click', () => {
    expanded = !expanded;
    panel.classList.toggle('wide', expanded);
    sizeButton.setAttribute('aria-pressed', String(expanded));
    fit();
  });
  on($('tourZoomIn'), 'click', () => zoom(0.75));
  on($('tourZoomOut'), 'click', () => zoom(4 / 3));
  on($('tourHide'), 'click', () => {
    panel.hidden = true;
    $('tourShow').hidden = false;
  });
  on($('tourShow'), 'click', () => {
    panel.hidden = false;
    $('tourShow').hidden = true;
    dirty = true;
  });
  signal.addEventListener(
    'abort',
    () => {
      releaseSheet();
      panel.hidden = $('tourShow').hidden = true;
      canvas.width = canvas.height = 1;
      select.replaceChildren();
    },
    { once: true },
  );
  function update(dt) {
    if (panel.hidden) return;
    elapsed += dt;
    if (!dirty && elapsed < 0.09) return;
    elapsed = 0;
    if (walker.revision !== revision) {
      revision = walker.revision;
      recenter();
    }
    if (auto) {
      const next = nearest(pos.z);
      if (next !== level && Math.abs(pos.z - next.z) + 0.7 < Math.abs(pos.z - level.z)) change(next);
      const { min, max } = level.box;
      if (
        !drag &&
        (span < Math.max(max.x - min.x, max.y - min.y) ||
          Math.max(Math.abs(center.x - pos.x), Math.abs(center.y - pos.y)) > span * 0.48)
      )
        center.copy(pos);
    }
    draw();
  }
  return { update };
}
