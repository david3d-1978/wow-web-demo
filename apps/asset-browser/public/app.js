import { ui, attr, localizedOption, originalTitle, en, searchTerm, Bilingual } from './language.js';
import { spatialAudio, voices } from '/engine/animation/spatial.js';
import { mountSounds } from '/engine/animation/mount-audio.js';
import { icon, glyph } from './icons.js';

const $ = (id) => document.getElementById(id);
for (const el of document.querySelectorAll('[data-icon]')) {
  el.innerHTML = icon(el.dataset.icon);
  if (el.title) attr(el, 'aria-label', originalTitle(el));
}
const labels = {
  all: '全部',
  m2: 'M2',
  wmo: 'WMO',
  blp: '贴图',
  audio: '音频',
  anim: '动画',
};
const clips = {
  0: '待机',
  1: '死亡',
  4: '行走',
  5: '奔跑',
  8: '倒地',
  9: '受击',
  12: '停止',
  13: '后退',
  15: '握拳',
  16: '徒手攻击',
  17: '单手攻击',
  18: '双手攻击',
  19: '长柄攻击',
  21: '招架',
  24: '格挡',
  25: '战斗待机',
  26: '单手准备',
  27: '双手准备',
  28: '长柄准备',
  29: '持弓',
  37: '起跳',
  38: '跳跃',
  39: '落地',
  46: '射箭',
  51: '施法准备',
  53: '施法',
  60: '交谈',
  61: '进食',
  66: '指点',
  67: '挥手',
  74: '动作',
  91: '骑乘',
  94: '坐骑特殊动作',
  143: '疾跑',
  192: '起飞',
  200: '降落',
  229: '悬停',
  234: '飞行',
  458: '起飞',
  464: '降落',
  548: '悬停',
  556: '飞行',
  564: '起飞',
  572: '降落',
  574: '落地奔跑',
};
const humanSize = (n) =>
  n >= 1048576 ? (n / 1048576).toFixed(2) + ' MB' : n >= 1024 ? (n / 1024).toFixed(1) + ' KB' : n + ' B';
const number = (n) => n.toLocaleString('en-US');
const short = (entry) => entry.path.split('/').pop() || 'FileDataID ' + entry.id;
const extension = (entry) => entry.extension || entry.path.split('.').pop().toLowerCase();
function wmoTitle(entry, suffix = '') {
  const { zh, en } = entry.wmoName;
  const pair = [...new Set([zh, en].filter(Boolean))];
  return new Bilingual(pair.join(' / ') + suffix, pair.reverse().join(' / ') + suffix);
}
const relatedNames = (entry) =>
  (entry.aliases ?? []).filter((name) => name !== entry.wmoName?.zh && name !== entry.wmoName?.en);
const caption = (entry, suffix = '') => {
  if (entry.wmoName) return wmoTitle(entry, ' · ' + short(entry) + suffix);
  const title = entry.match || entry.label;
  return (title ? title + ' · ' + short(entry) : short(entry)) + suffix;
};
const names = (entry) => [entry.label, ...(entry.aliases ?? [])].filter(Boolean);
const node = (tag, cls, value) => {
  const x = document.createElement(tag);
  if (cls) x.className = cls;
  if (value !== undefined) ui(x, value);
  return x;
};
const pressed = (id, on) => $(id).setAttribute('aria-pressed', String(on));
const setMessage = (text = '', busy = false) => {
  $('message').hidden = !text;
  ui($('message'), text);
  $('message').classList.toggle('busy', busy);
};
let timer;
function toast(text) {
  $('toast').hidden = false;
  ui($('toast'), text);
  clearTimeout(timer);
  timer = setTimeout(() => ($('toast').hidden = true), 2250);
}
async function copy(s) {
  try {
    await navigator.clipboard.writeText(String(s));
    toast('已复制');
  } catch {
    toast('无法访问剪贴板，请手动复制');
  }
}
async function api(path, args = {}, signal) {
  const r = await fetch('/api/' + path + '?' + new URLSearchParams(args), { signal, cache: 'no-store' });
  const data = await r.json();
  if (!r.ok) throw Error(data.error);
  return data;
}
function row(title, value, canCopy = false, cls = '') {
  const line = node('div', 'row ' + cls);
  const label = node('dt', '', title),
    content = node('dd', '', value);
  if (canCopy) {
    const b = node('button', 'copy');
    b.innerHTML = icon('copy');
    attr(b, 'title', '复制' + title);
    b.onclick = () => copy(content.firstChild.textContent);
    (cls ? label : content).append(b);
  }
  line.append(label, content);
  $('meta').append(line);
  return line;
}
const collection = location.pathname === '/collections';
const maps = location.pathname === '/maps';
const originTypes = {
  '': ['全部来源', 'All sources'],
  vendor: ['商人购买', 'Vendor'],
  quest: ['任务奖励', 'Quest'],
  drop: ['掉落与宝藏', 'Drops and treasures'],
  achievement: ['成就', 'Achievement'],
  profession: ['专业技能', 'Profession'],
  event: ['世界事件', 'World event'],
  pvp: ['PvP', 'PvP'],
  trading: ['商栈', 'Trading Post'],
  shop: ['游戏商城', 'Shop'],
  retired: ['绝版', 'No longer available'],
  other: ['其他来源', 'Other'],
  unknown: ['暂无记录', 'Unknown'],
};
const originFilter = $('mountSourceFilter');
const section = collection ? '藏品' : maps ? '地图' : '资源浏览器';
ui(document.querySelector('title'), section + ' · CASC');
ui($('sectionName'), section);
if (collection) {
  $('collectionTabs').hidden = false;
  $('rideHelp').hidden = false;
  ui($('listTitle'), '坐骑');
  attr($('query'), 'placeholder', new Bilingual('搜索坐骑、编号、商人、任务或首领', 'Mounts, IDs, vendors, quests or bosses'));
  $('originFilter').hidden = false;
  for (const [value, labels] of Object.entries(originTypes))
    originFilter.add(localizedOption(new Bilingual(...labels), value));
  originFilter.onchange = () => {
    page = 0;
    search();
  };
  $('filters').hidden = true;
}
let type = collection ? 'mount' : 'all',
  page = 0,
  onlyFav = false,
  current = null,
  reverse = false,
  searchVersion = 0,
  refVersion = 0,
  request = null;
let saved = [];
try {
  saved = JSON.parse(localStorage.getItem('casc-browser-pins') || '[]').filter(Number.isInteger);
} catch {}
function isFav(id) {
  return saved.includes(id);
}
function favorite() {
  if (!current) return;
  saved = isFav(current.id) ? saved.filter((n) => n !== current.id) : [current.id, ...saved];
  try {
    localStorage.setItem('casc-browser-pins', JSON.stringify(saved));
  } catch {}
  pressed('favorite', isFav(current.id));
  toast(isFav(current.id) ? '已加入收藏' : '已移出收藏');
  if (onlyFav) search();
}
$('favorite').onclick = favorite;
let flight = null,
  inspected = null,
  pickVersion = 0;
const views = new Map();
function navigation(show) {
  $('library').hidden = show;
  $('mapPanel').hidden = !show;
  $('search').hidden = show;
  $('mapHelp').hidden = !show;
  ui($('sectionName'), show ? '地图' : collection ? '藏品' : '资源浏览器');
}
function item(entry, relation = false) {
  const b = node('button', 'item');
  const ext = extension(entry),
    g = glyph(ext);
  b.dataset.id = entry.id;
  if (entry.mountDisplay) {
    b.dataset.display = entry.mountDisplay;
    b.draggable = true;
    b.ondragstart = (e) => e.dataTransfer.setData('text/plain', 'display-' + entry.mountDisplay);
  }
  const tooltip = [names(entry).slice(0, 6).join('、'), entry.path, entry.id].filter(Boolean).join('\n');
  attr(b, 'title', entry.wmoName ? new Bilingual(tooltip, tooltip) : tooltip);
  b.setAttribute('aria-current', String(isSelected(b, current)));
  const em = node('i', g);
  em.innerHTML = icon(g);
  b.append(em);
  if (relation && !entry.encrypted && ext === 'blp') {
    const img = new Image();
    img.alt = '';
    img.loading = 'lazy';
    img.src = '/api/texture?mode=thumb&id=' + entry.id;
    img.onerror = () => img.replaceWith(em);
    em.replaceWith(img);
  }
  const info = node('span');
  const extraNames = relatedNames(entry);
  const file =
    entry.match && extraNames.includes(entry.match) ? entry.match + ' · ' + short(entry) : short(entry);
  info.append(
    node('strong', '', entry.wmoName ? wmoTitle(entry) : caption(entry)),
    ...(entry.wmoName ? [node('small', 'wmo-file', new Bilingual(file, file))] : []),
    node(
      'small',
      '',
      [
        entry.id,
        entry.encrypted ? '已加密' : '',
        entry.tag,
        entry.mountDisplay
          ? '展示 ' + entry.mountDisplay
          : entry.associated || entry.match
            ? '关联名称'
            : '',
        !entry.mountDisplay && extraNames.length ? '另有 ' + extraNames.length + ' 个名称' : '',
      ]
        .filter(Boolean)
        .join('  ·  '),
    ),
  );
  b.append(info);
  if (relation) b.insertAdjacentHTML('beforeend', icon('right'));
  b.onclick = () => visit(entry.id, true, entry.match, entry.mountDisplay);
  return b;
}
for (const [key, name] of Object.entries(collection ? {} : labels)) {
  const el = node('button', '', name);
  el.dataset.type = key;
  el.onclick = () => {
    type = key;
    page = 0;
    search();
  };
  $('filters').append(el);
}
async function search() {
  clearTimeout(debounce);
  const version = ++searchVersion,
    q = $('query').value.trim();
  const container = $('results');
  container.replaceChildren();
  $('prev').disabled = $('next').disabled = true;
  ui($('page'), '正在搜索…');
  for (const b of $('filters').children) b.setAttribute('aria-pressed', String(b.dataset.type === type));
  $('search').querySelector('kbd').hidden = !!q;
  $('search').querySelector('button').hidden = !q;
  try {
    let results, more, total;
    if (onlyFav && !collection) {
      const rows = await Promise.all(saved.map(async (id) => (await api('search', { q: id })).results[0]));
      const terms = q.toLowerCase().split(/\s+/);
      const list = rows.filter((v) => {
        if (
          !v ||
          (type === 'mount'
            ? !v.mount
            : type !== 'all' && type !== extension(v) && type !== glyph(extension(v)))
        )
          return false;
        const base = v.id + ' ' + v.path;
        if (terms.every((word) => base.includes(word))) return true;
        if (v.wmoName) {
          const text = [base, ...names(v)].join(' ').toLowerCase();
          return terms.every((word) => text.includes(word));
        }
        const hit = names(v).find((name) =>
          terms.every(
            (word) => base.includes(word) || (name + ' ' + en(name)).toLowerCase().includes(word),
          ),
        );
        if (hit && hit !== v.label) v.match = hit;
        return !!hit;
      });
      results = list.slice(page * 32, (page + 1) * 32);
      more = list.length > (page + 1) * 32;
    } else
      ({ results, more, total } = await api('search', {
        q: type === 'wmo' ? q : await searchTerm(q),
        type,
        page,
        lang: document.documentElement.lang,
        ...(collection ? {source: originFilter.value} : {}),
        ...(collection && onlyFav ? {pins: saved.join(',') || '0'} : {}),
      }));
    if (version !== searchVersion) return;
    // Map files are still searchable by name or ID, but the unfiltered
    // resource page no longer advertises the map viewer.
    if (!onlyFav && type === 'all' && !q) results = results.filter((e) => glyph(extension(e)) !== 'map');
    container.replaceChildren(...results.map((e) => item(e)));
    container.scrollTop = 0;
    if (!results.length)
      container.append(
        node('p', 'note', onlyFav ? '没有符合条件的收藏。' : '未找到资源，请试试中英文名、路径或数字 ID。'),
      );
    ui(
      $('page'),
      (onlyFav ? '收藏' : !q && type === 'all' ? '精选资源' : '第 ' + (page + 1) + ' 页') +
        ' · ' +
        (total != null ? '共 ' + total + ' 条' : results.length + ' 项'),
    );
    $('prev').disabled = page === 0;
    $('next').disabled = !more;
  } catch (e) {
    if (version !== searchVersion) return;
    ui($('page'), '搜索失败');
    const message =
      q.length > 180
        ? '搜索内容最多 180 个字符。'
        : type === 'mount' && e.message === '搜索条件无效'
          ? '当前服务不支持坐骑搜索。请重启资源浏览器服务，再刷新页面。'
          : e.message;
    container.replaceChildren(node('p', 'note', message));
  }
}
let debounce;
$('query').oninput = () => {
  page = 0;
  clearTimeout(debounce);
  debounce = setTimeout(search, 210);
};
$('search').onsubmit = (e) => {
  e.preventDefault();
  clearTimeout(debounce);
  page = 0;
  const q = $('query').value.trim();
  if (type !== 'mount' && /^\d+$/.test(q)) {
    type = 'all';
    onlyFav = false;
    pressed('favs', false);
    const fid = Number(q);
    if (fid > 0 && fid < 2 ** 32) visit(fid);
    else toast('请输入有效的 FileDataID');
  }
  search();
};
$('search').onreset = () => {
  page = 0;
  setTimeout(search, 0);
};
$('prev').onclick = () => {
  page--;
  search();
};
$('next').onclick = () => {
  page++;
  search();
};
$('favs').onclick = () => {
  onlyFav = !onlyFav;
  pressed('favs', onlyFav);
  if (onlyFav) {
    $('query').value = '';
    if (!collection) type = 'all';
  }
  page = 0;
  search();
};

let studio = null,
  visual = false,
  playing = false,
  loop = true,
  duration = 0,
  elapsed = 0,
  rate = 1,
  audio = null,
  usingAudio = false;
let context, analyser;
const clock = (t) =>
  usingAudio ? Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0') : t.toFixed(2) + 's';
function playback(state) {
  playing = state;
  if (!playing) riding?.silence();
  $('play').innerHTML = icon(playing ? 'pause' : 'play');
  if (usingAudio && audio) {
    if (!playing) {
      audio.pause();
      return;
    }
    if (!context) context = new AudioContext();
    if (!analyser) {
      analyser = context.createAnalyser();
      analyser.fftSize = 256;
      context.createMediaElementSource(audio).connect(analyser);
      analyser.connect(context.destination);
    }
    context.resume();
    audio.play().catch(() => {
      if (usingAudio) {
        playback(false);
        toast('音频播放失败');
      }
    });
  }
}
function track(seconds, start) {
  duration = seconds;
  elapsed = 0;
  $('transport').hidden = false;
  $('animation').hidden = usingAudio;
  $('volume').hidden = !usingAudio;
  $('duration').textContent = clock(seconds);
  $('elapsed').textContent = clock(0);
  $('seek').value = 0;
  playback(start);
}
$('play').onclick = () => {
  if (elapsed >= duration) {
    elapsed = 0;
    if (audio) audio.currentTime = 0;
  }
  playback(!playing);
};
$('loop').onclick = () => {
  loop = !loop;
  pressed('loop', loop);
  if (audio) audio.loop = loop;
};
$('speed').onchange = () => {
  rate = Number($('speed').value);
  if (audio) audio.playbackRate = rate;
};
$('volume').oninput = () => {
  if (audio) audio.volume = $('volume').value / 100;
};
$('seek').oninput = () => {
  elapsed = (duration * $('seek').value) / 1000;
  if (visual) studio.resetParticles();
  if (audio) audio.currentTime = elapsed;
};
let then = performance.now();
function frame(now) {
  const dt = Math.min((now - then) / 1000, 0.1);
  then = now;
  if (usingAudio && audio) {
    elapsed = audio.currentTime;
    if (playing) drawWave();
  } else if (playing) {
    elapsed += dt * rate;
    if (elapsed >= duration) {
      if (riding?.advance()) elapsed = 0;
      else if (loop) elapsed %= duration;
      else {
        elapsed = duration;
        playback(false);
      }
    }
  }
  if (visual) studio.render(dt, elapsed, playing ? dt * rate : 0);
  if (playing && riding) riding.update(dt * rate);
  flight?.frame(dt);
  if (duration) {
    $('seek').value = (elapsed / duration) * 1000;
    $('elapsed').textContent = clock(elapsed);
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

function drawWave() {
  const wave = $('wave'),
    ctx = wave.getContext('2d');
  const data = new Uint8Array(128);
  analyser?.getByteFrequencyData(data);
  wave.width = 768;
  wave.height = 132;
  ctx.fillStyle = '#5de0c4';
  for (let i = 0; i < data.length; i++) {
    const h = 4 + data[i] * 0.49;
    ctx.fillRect(i * 6, 66 - h / 2, 4, h);
  }
}
function listen(info, signal) {
  usingAudio = true;
  $('listen').hidden = false;
  ui($('listen').querySelector('strong'), caption(info));
  ui($('listen').querySelector('span'), info.type.toUpperCase() + '  ·  ' + humanSize(info.size));
  const a = (audio = new Audio());
  a.preload = 'metadata';
  a.loop = loop;
  a.volume = $('volume').value / 100;
  drawWave();
  a.onloadedmetadata = () => {
    if (signal.aborted) return;
    if (!Number.isFinite(a.duration)) return setMessage('无法读取音频时长');
    a.playbackRate = rate;
    track(a.duration, false);
    row('时长', clock(duration));
    setMessage();
  };
  a.onerror = () => {
    if (!signal.aborted) setMessage('浏览器不能解码这段音频');
  };
  a.onended = () => playback(false);
  a.src = '/api/audio?id=' + info.id;
}
$('wave').onclick = (e) => {
  if (audio && duration) audio.currentTime = (e.offsetX / $('wave').clientWidth) * duration;
};

let zoom = 1,
  px = 0,
  py = 0,
  drag;
const transform = () => {
  $('image').style.transform = 'translate(' + px + 'px,' + py + 'px) scale(' + zoom + ')';
  ui($('fit'), Math.round(zoom * 100) + '%');
};
function magnify(n) {
  zoom = Math.max(0.04, Math.min(40, zoom * n));
  transform();
}
$('in').onclick = () => magnify(1.3);
$('out').onclick = () => magnify(1 / 1.3);
$('fit').onclick = () => {
  zoom = Math.min(
    (0.8 * $('picture').clientWidth) / current.width,
    (0.72 * $('picture').clientHeight) / current.height,
    4,
  );
  px = py = 0;
  transform();
};
$('picture').onwheel = (e) => {
  e.preventDefault();
  magnify(e.deltaY < 0 ? 1.12 : 1 / 1.12);
};
$('picture').onpointerdown = (e) => {
  drag = [e.clientX - px, e.clientY - py];
  $('picture').setPointerCapture(e.pointerId);
};
$('picture').onpointermove = (e) => {
  if (drag) {
    px = e.clientX - drag[0];
    py = e.clientY - drag[1];
    transform();
  }
};
$('picture').onlostpointercapture = () => (drag = null);
function picture(info, signal) {
  $('picture').hidden = $('channels').hidden = false;
  $('image').style.width = info.width + 'px';
  $('image').style.height = info.height + 'px';
  $('image').style.left = 'calc(50% - ' + info.width / 2 + 'px)';
  $('image').style.top = 'calc(50% - ' + info.height / 2 + 'px)';
  $('image').onload = () => {
    if (!signal.aborted) setMessage();
  };
  $('image').onerror = () => {
    if (!signal.aborted) setMessage('无法解码此贴图或尺寸超过预览上限');
  };
  for (const b of document.querySelectorAll('[data-channel]'))
    b.onclick = () => {
      for (const btn of document.querySelectorAll('[data-channel]'))
        btn.setAttribute('aria-pressed', String(btn === b));
      $('image').src = '/api/texture?id=' + info.id + '&mode=' + b.dataset.channel;
    };
  $('fit').click();
  $('channels').firstElementChild.click();
  ui($('hint'), '拖动平移   ·   滚轮缩放   ·   点击百分比适应窗口');
}
let slots = {};
function slotPanel(items) {
  $('slots').replaceChildren();
  for (const s of items) {
    const label = node('div', 'slot', '类型 ' + s.slot + ' · ' + s.source);
    const input = node('input');
    attr(input, 'placeholder', 'BLP ID');
    input.value = s.id ?? '';
    input.inputMode = 'numeric';
    attr(input, 'title', '输入其他贴图的 FileDataID，留空恢复默认');
    const apply = node('button', '', '应用');
    apply.onclick = async () => {
      if (input.value && !/^\d+$/.test(input.value.trim())) return toast('请输入 BLP 文件 ID');
      const id = Number(input.value),
        active = current;
      if (id) {
        try {
          if ((await api('info', { id })).type !== 'blp') return toast('需要 BLP 贴图');
        } catch (e) {
          return toast(e.message);
        }
        if (current !== active) return;
        slots['slot' + s.slot] = id;
      } else delete slots['slot' + s.slot];
      open(active.id, true);
    };
    input.onkeydown = (e) => {
      if (e.key === 'Enter') apply.click();
    };
    attr(input, 'aria-label', '类型 ' + s.slot + ' 的 BLP ID');
    label.append(input, apply);
    if (s.id) {
      const link = node('button', 'slot-link');
      link.innerHTML = icon('image');
      attr(link, 'title', '查看当前贴图 ' + s.id);
      link.onclick = () => visit(s.id);
      label.append(link);
    }
    $('slots').append(label);
  }
}
function heading(info, match) {
  const text = caption({ ...info, match });
  ui($('name'), text);
  attr($('name'), 'title', text);
}
let riding;
const mountActions = {
  stand: '站立',
  run: '奔跑',
  takeoff: '起飞',
  fly: '飞行',
  hover: '悬停',
  land: '降落',
  special: '特殊',
};
const sourceFields = {
  商人出售: 'Vendor',
  掉落: 'Drop',
  区域: 'Zone',
  地区: 'Zone',
  阵营: 'Faction',
  价格: 'Cost',
  名望: 'Renown',
  任务: 'Quest',
  成就: 'Achievement',
  分类: 'Category',
  盟约: 'Covenant',
  专业技能: 'Profession',
  世界事件: 'World event',
  难度: 'Difficulty',
  宝藏: 'Treasure',
  游戏商城: 'Shop',
  商栈: 'Trading Post',
  绝版: 'No longer available',
};
function englishSource(text) {
  return text
    .split('\n')
    .map((line) => {
      const [label, ...parts] = line.split(/[:：]/);
      const value = parts
        .join(':')
        .trim()
        .replace(/(\d+) 金/g, '$1 gold')
        .replace(/物品 #/g, 'Item #')
        .replace(/货币 #/g, 'Currency #');
      return (sourceFields[label] ?? en(label)) + (value ? ': ' + en(value) : '');
    })
    .join('\n');
}

async function showMountOrigin(display, name, signal) {
  const panel = $('mountOrigin');
  panel.hidden = true;
  panel.dataset.display = String(display || '');
  if (!display) return;
  try {
    const { records } = await api('mount-source', { display }, signal);
    if (signal.aborted || panel.dataset.display !== String(display)) return;
    panel.replaceChildren();
    records.sort((a, b) => Number(b.name === name) - Number(a.name === name));
    const grouped = new Map();
    for (const record of records) {
      const key = JSON.stringify([record.name, record.zh, record.en, record.types]);
      if (!grouped.has(key)) grouped.set(key, { ...record, ids: [] });
      grouped.get(key).ids.push(record.id);
    }
    for (const record of grouped.values()) {
      const title = node('div', 'originHeading');
      const types = record.types.map((code) => originTypes[code] ?? originTypes.other);
      title.append(
        node('b', '', new Bilingual(types.map((t) => t[0]).join(' · '), types.map((t) => t[1]).join(' · '))),
        node('small', '', 'Mount #' + record.ids.join(' / #')),
      );
      panel.append(title);
      if (grouped.size > 1) panel.append(node('strong', '', record.name));
      const zh = record.zh || record.en || '客户端未提供获取说明';
      const english = englishSource(record.en || record.zh || 'No source details in this client.');
      panel.append(node('p', '', new Bilingual(zh, english)));
    }
    panel.hidden = !records.length;
  } catch (e) {
    if (!signal.aborted) console.warn('Mount source', e);
  }
}
function updateMountName(info, name) {
  if (!name || name === info.label) return;
  info.aliases = names(info).filter((n) => n !== name);
  info.label = name;
  const row = $('meta').querySelector('.assetName dd');
  if (row) ui(row.firstChild, name);
  const more = $('meta').querySelector('.aliases p');
  if (more) ui(more, info.aliases.join('、'));
}
let dressingRoom;
async function mountPanel(info, ride, signal, rig) {
  if (!dressingRoom) {
    const [db, controls] = await Promise.all([api('raids', {}, signal), import('./gear-controls.js')]);
    signal.throwIfAborted();
    dressingRoom = await controls.ridingRoom(db, signal);
  }
  const kit = dressingRoom;

  const panel = $('ride'),
    show = $('rideShow'),
    race = $('rideRace'),
    sex = $('rideSex'),
    posture = $('ridePose'),
    status = $('rideStatus');
  const actions = $('rideActions'),
    animation = $('animation');
  const { seat, riders, variants } = ride;
  let phase, loading;
  let display = info.mountDisplay;
  let fx, previewing = false;
  const sound = node('button', '', new Bilingual('试听', 'Sound'));
  sound.id = 'previewSound';
  sound.setAttribute('aria-pressed', 'false');
  function refreshSound() {
    sound.disabled = !display;
    fx?.clear();
    if (previewing && display) fx.summon({id:'preview', display, actions:ride.actions}, rig);
  }
  sound.onclick = () => {
    previewing = !previewing;
    sound.setAttribute('aria-pressed', String(previewing));
    fx ??= mountSounds({signal});
    refreshSound();
  };
  refreshSound();
  panel.hidden = false;
  $('riderGear').hidden = !seat;
  kit.bind(() => {
    if (seat && !signal.aborted) {
      show.checked = true;
      change();
    }
  });
  function remember() {
    $('mapRide').disabled = !display;
    $('mapRide').onclick = async () => {
      const { travelLink } = await import('./gear-controls.js');
      location.assign(travelLink(display));
    };
    if (display)
      kit.save({ mount: { id: info.id, display, name: variants[display]?.names[0] || info.label } });
  }
  remember();
  show.checked = !!seat && !!display;
  show.disabled = race.disabled = sex.disabled = posture.disabled = !seat;
  if (seat) row('鞍座骨骼', seat.bone);
  const choose = (name) => {
    animation.value = String(ride.actions[name]);
    animation.onchange();
  };
  actions.replaceChildren(
    ...Object.entries(mountActions).map(([name, label]) => {
      const btn = node('button', '', label),
        id = ride.actions[name];
      btn.dataset.motion = name;
      btn.disabled = id == null;
      attr(
        btn,
        'title',
        id == null ? '此模型没有对应动作' : label + ' · ' + (clips[id] ?? '动作') + ' ' + id,
      );
      btn.onclick = () => choose(name);
      return btn;
    }),
  );
  actions.append(sound);
  async function change() {
    loading?.abort();
    loading = new AbortController();
    const active = AbortSignal.any([signal, loading.signal]);
    kit.save({ race: race.value, sex: sex.value });
    const fid = show.checked ? riders[race.value + sex.value] : null;
    const auto = ride.pose ?? 91;
    const stance = posture.value === 'auto' ? auto : Number(posture.value);
    ui(status, fid ? '正在读取骑手…' : '');
    try {
      const missing = await studio.setRider(fid, variants[display]?.scale ?? 1, active, stance, kit.look());
      if (active.aborted) return;
      ui(
        status,
        !seat
          ? ride.mode === 'form'
            ? '雏龙形态 · 无独立骑手'
            : '此模型没有鞍座挂点'
          : !fid
            ? '仅坐骑'
            : missing
              ? '骑乘 · ' + stance + ' · 部分装备资源缺失'
              : '骑乘 · ' + stance,
      );
    } catch (e) {
      if (active.aborted) return;
      show.checked = false;
      await studio.setRider(null, 1, active);
      if (!active.aborted) ui(status, '骑手加载失败');
      toast(e.message);
    }
  }
  show.addEventListener('change', change, { signal });
  for (const select of [race, sex, posture])
    select.addEventListener(
      'change',
      () => {
        show.checked = true;
        change();
      },
      { signal },
    );
  change();
  return {
    update(dt) {
      if (!previewing || !phase) return;
      const air = phase === 'hover' || phase === 'fly' || phase === 'takeoff';
      fx.update(dt, phase === 'run' ? 5 : 0, air, ride.actions[phase]);
    },
    silence() { fx?.silence(); },
    select(id) {
      phase = Object.keys(ride.actions).find((k) => String(ride.actions[k]) === id);
      if (previewing && (phase === 'takeoff' || phase === 'land')) fx.play(phase, 0.6);
      for (const btn of actions.children)
        if (btn !== sound) btn.setAttribute('aria-pressed', String(btn.dataset.motion === phase));
      return phase;
    },
    advance() {
      const next =
        phase === 'takeoff'
          ? ride.actions.fly != null
            ? 'fly'
            : 'hover'
          : phase === 'land'
            ? 'stand'
            : null;
      if (!next || ride.actions[next] == null) return false;
      choose(next);
      return true;
    },
    skin(option) {
      const hit = Object.entries(variants).find(
        ([, v]) =>
          [11, 12, 13, 5].some((slot) => option.textures[slot]) &&
          [11, 12, 13, 5].every(
            (slot, i) => !option.textures[slot] || option.textures[slot] === v.textures[i],
          ),
      );
      const next = hit ? Number(hit[0]) : undefined;
      showMountOrigin(next,hit?.[1].names[0],signal);
      if (variants[next]?.scale !== variants[display]?.scale && show.checked) {
        display = next;
        change();
      }
      display = next;
      refreshSound();
      if (info.mountDisplay && next) {
        info.mountDisplay = next;
        remember();
        updateMountName(info, hit[1].names[0]);
        historyIds[pos].display = next;
        historyIds[pos].match = hit[1].names[0];
        history.replaceState(null, '', '#' + info.id + '?mount=' + next);
        for (const b of $('results').children) b.setAttribute('aria-current', String(isSelected(b, info)));
      }
      return hit?.[1].names[0];
    },
  };
}
let actorPreview;
function voicePanel(fid, signal) {
  const panel=$('voicePanel'), clips=$('voiceClips');
  const labels=[
    ['greet','问候','Greeting',[67,60]],['bye','告别','Farewell',[67,60]],['idle','待机','Idle',[0]],
    ['step','移动','Steps',[4,5]],['aggro','警戒','Aggro',[53,87]],
    ['attack','攻击','Attack',[16,17,18,26]],['hurt','受伤','Hurt',[9]],['death','死亡','Death',[1]]
  ];
  let sequence=0, output;
  return async display=>{
    const version=++sequence;
    panel.hidden=true;
    clips.replaceChildren();
    output?.quiet();
    const id=display?'d'+display:'m'+fid;
    const [sounds]=await voices([id]);
    if(!sounds||signal.aborted||sequence!==version)return;
    const actor={display,soundModel:fid,pos:{x:0,y:0,z:0}};
    for(const [key,zh,en,actions] of labels){
      const event=key==='step'?['dirt','stone','wood'].find(k=>sounds[k]):key;
      if(!sounds[event])continue;
      const b=node('button','',new Bilingual(zh,en));
      b.dataset.cue=key;
      b.title='FileDataID · '+sounds[event].join(' / ');
      b.onclick=()=>{
        output??=spatialAudio({signal,preview:true});
        const select=$('animation');
        const action=actions.find(id=>[...select.options].some(o=>o.value===String(id)));
        if(action!=null){select.value=String(action);select.onchange();}
        for(const child of clips.children)child.setAttribute('aria-pressed',String(child===b));
        output.audition(actor,event);
      };
      clips.append(b);
    }
    panel.hidden=!clips.children.length;
  };
}

function skinPanel(options, items, signal, match) {
  const select = $('skinChoice'),
    prev = $('skinPrev'),
    next = $('skinNext');
  let active = options.findIndex((option) =>
    items.every((item) => !(item.slot in option.textures) || item.id === option.textures[item.slot]),
  );
  // Keep the distinguishing part visible even for long creature filenames.
  let prefix = options[0].name;
  for (const option of options) while (!option.name.startsWith(prefix)) prefix = prefix.slice(0, -1);
  if (prefix.length < 4 || !/[_-]$|skin$/.test(prefix)) prefix = '';
  select.replaceChildren(
    ...options.map((option, index) => {
      const shortName = option.name.slice(prefix.length) || option.name;
      const label = [option.label, shortName, option.display].filter(Boolean).join('  ·  ');
      const item = localizedOption(label, index);
      attr(item, 'title', [option.label, option.name].filter(Boolean).join(' · '));
      return item;
    }),
  );
  if (active < 0) {
    const custom = localizedOption('自定义贴图', -1);
    custom.disabled = true;
    select.prepend(custom);
  }
  function refresh() {
    select.value = active;
    const option = options[active];
    attr(select, 'title', originalTitle(select.selectedOptions[0]) || '自定义贴图');
    ui($('skinCount'), active < 0 ? options.length + ' 套' : active + 1 + ' / ' + options.length);
    ui(
      $('skinSource'),
      option?.display
        ? (option.label ? option.label + ' · ' : '') +
            'DB2 · 展示 ID ' +
            option.display +
            ' · 模型 ID ' +
            option.model
        : option?.evidence
          ? '同族 UV · ' + option.evidence.replace('UV', '')
          : ['同名匹配', '同族 UV', '材质配对'].includes(option?.source)
            ? option.source + ' · 未经展示表确认'
            : (option?.source ?? '手动指定'),
    );
    select.disabled = prev.disabled = next.disabled = active >= 0 && options.length === 1;
  }
  async function switchTo(index) {
    const option = options[index];
    if (!option || index === active) return;
    select.disabled = prev.disabled = next.disabled = true;
    ui($('skinSource'), '正在读取配色…');
    try {
      await studio.changeSkin(option.textures, signal);
      signal.throwIfAborted();
      active = index;
      actorPreview?.(option.display);
      heading(current, riding?.skin(option) || option.label);
      for (const [slot, id] of Object.entries(option.textures)) {
        if (!index) delete slots['slot' + slot];
        else slots['slot' + slot] = id;
      }
      slotPanel(
        items.map((item) =>
          item.slot in option.textures
            ? { ...item, id: option.textures[item.slot], source: option.source }
            : item,
        ),
      );
    } catch {
      if (!signal.aborted) toast('无法读取这套贴图，已保留原配色');
    } finally {
      if (!signal.aborted) refresh();
    }
  }
  prev.addEventListener('click', () => switchTo(active < 1 ? options.length - 1 : active - 1), { signal });
  next.addEventListener('click', () => switchTo((active + 1) % options.length), { signal });
  select.addEventListener('change', () => switchTo(Number(select.value)), { signal });
  $('skins').hidden = false;
  actorPreview?.(options[active]?.display);
  refresh();
  if (match) {
    const hit = options.findIndex((option) => option.label === match);
    if (hit >= 0 && options.findLastIndex((option) => option.label === match) === hit) switchTo(hit);
  }
}
// Verified solid swatches in dungeons/textures/temp (64, 64_brown, 64_light, 64_dark).
// Check the textures used by this preview, not every material in the WMO root.
// Many finished buildings also use a swatch on a few hidden surfaces.
const solidWmoTextures = new Set(['opaque-128963', 'opaque-128964', 'opaque-589603', 'opaque-589604']);

async function preview(info, signal, match) {
  let id = info.id,
    params = { ...slots };
  if (info.mountDisplay) params.mount = info.mountDisplay;
  if (info.type === 'anim') {
    if (!info.model) return setMessage('独立动画需要所属 M2 骨架。\n请从模型的 AFID 引用打开。');
    params.anim = id;
    id = info.model;
  }
  if (info.group) {
    if (!info.root) return setMessage('此 WMO 分组需要根文件的材质表。\n请从根文件的 GFID 引用打开。');
    params.group = id;
    id = info.root;
  }
  const viewer = await import('./viewer.js');
  signal.throwIfAborted();
  studio ??= viewer.studio(toast);
  $('viewport').hidden = false;
  const { data, triangles, missing, rig, canWalk } = await studio.load(id, params, signal);
  signal.throwIfAborted();
  $('walkBar').hidden = !canWalk;
  $('decor').hidden = !data.decor;
  $('decorBar').hidden = $('immersive').hidden = !data.decor && !data.hasPopulation && !data.sound;
  const custom = data.ride?.customization;
  if (custom) {
    row('外观 ID', custom.extra, true);
    row('默认定制', custom.choices + ' 项 · ' + Object.keys(custom.textures).length + ' 个贴图槽');
  }
  if (info.mountDisplay && data.ride) {
    const name = match || data.ride.variants[info.mountDisplay]?.names[0];
    heading(info, name);
    updateMountName(info, name);
  }
  visual = true;
  setMessage();
  for (const b of $('tools').children) b.hidden = b.id === 'homeMap' || (b.id === 'weatherToggle' && !!data.actor);
  const emitters = data.actor?.emitters?.length ?? 0;
  const ribbons = data.actor?.ribbons?.length ?? 0;
  $('particles').hidden = !(emitters || ribbons);
  if (emitters) row('粒子发射器', emitters);
  if (ribbons) row('飘带发射器', ribbons);
  ui(
    $('sub'),
    [
      number(Math.round(triangles)) + ' 个三角形',
      data.actor ? data.actor.bones.length + ' 根骨骼' : data.groups.length + ' 个分组',
    ]
      .filter(Boolean)
      .join('  ·  '),
  );
  ui(
    $('hint'),
    data.partial
      ? '仅载入部分分组，漫游范围受限，可从 GFID 打开单组'
      : missing.length
        ? '有 ' + missing.length + ' 张纹理无法读取，已用灰色代替'
        : '左键旋转　·　右键平移　·　滚轮缩放',
  );
  if (
    data.groups &&
    !missing.length &&
    data.textures.length === 1 &&
    solidWmoTextures.has(data.textures[0])
  ) {
    const textureID = Number(data.textures[0].slice('opaque-'.length));
    const link = node('button', 'source-texture', 'BLP ' + textureID + ' ↗');
    attr(link, 'title', '查看当前贴图 ' + textureID);
    link.onclick = () => visit(textureID);
    row('纯色占位贴图', '').querySelector('dd').append(link);
    if (!data.partial) ui($('hint'), '此预览仅使用客户端自带的纯色占位贴图。');
  }
  if (rig) {
    if (!collection && /^creature\//i.test(info.path ?? '')) {
      actorPreview=voicePanel(info.id,signal);
      if (!data.palettes?.length)actorPreview();
    }
    const ids = Object.keys(data.actor.clips);
    row('动画片段', ids.length);
    $('animation').replaceChildren(
      ...ids.map((k) => {
        const [action, variant] = k.split('.');
        const label = (clips[action] ?? '动作') + '  ·  ' + action;
        return localizedOption(variant ? label + '（变体 ' + variant + '）' : label, k);
      }),
    );
    if (collection && data.ride) {
      const result = await mountPanel(info, data.ride, signal, rig);
      signal.throwIfAborted();
      riding = result;
    }
    $('animation').onchange = () => {
      const id = $('animation').value;
      const phase = riding?.select(id);
      track(studio.clip(id, phase), true);
    };
    $('animation').onchange();
  }
  if (data.slots?.length) slotPanel(data.slots);
  if (data.palettes?.length) skinPanel(data.palettes, data.slots, signal, info.mountDisplay ? null : match);
}
async function relations(start = 0) {
  if (!inspected) return;
  const version = ++refVersion;
  const info = inspected;
  try {
    const res = await api('refs', { id: info.id, reverse: Number(reverse), page: start });
    if (version !== refVersion || inspected !== info) return;
    const container = $('links');
    if (!start) {
      container.replaceChildren();
      if (reverse) container.append(node('p', 'note', '仅统计当前服务最近查看的 128 个资源。'));
      if (!reverse && (info.model || info.root))
        container.append(
          item(
            {
              ...info.owner,
              tag: info.root ? '所属 WMO 根文件' : '所属 M2 模型',
            },
            true,
          ),
        );
    }
    $(reverse ? 'parents' : 'deps').querySelector('span').textContent = res.count;
    for (const e of res.items) container.append(item(e, true));
    if (!res.count)
      container.append(
        node(
          'div',
          'note',
          reverse
            ? '尚未发现引用此文件的资源。'
            : info.encrypted
              ? '无法读取加密文件内部的引用。'
              : '没有解析到下一级引用。',
        ),
      );
    if (res.count > (start + 1) * 32) {
      const more = node('button', 'more', '加载更多');
      more.onclick = () => {
        more.remove();
        relations(start + 1);
      };
      container.append(more);
    }
  } catch (e) {
    if (inspected === info) toast(e.message);
  }
}
function refTab(back) {
  reverse = back;
  pressed('deps', !back);
  pressed('parents', back);
  relations();
}
$('deps').onclick = () => refTab(false);
$('parents').onclick = () => refTab(true);
function inspect(info, source) {
  inspected = info;
  $('meta').replaceChildren();
  $('links').replaceChildren();
  for (const span of $('relations').querySelectorAll('span')) ui(span, '');
  row('FileDataID', info.id, true);
  if (info.wmoName) {
    const source = { alias: '模型别名', area: '区域名称', path: '文件名释义' }[info.wmoName.source];
    row(source, wmoTitle(info), true, 'assetName');
  } else if (info.label) {
    row(
      info.associated
        ? '关联名称'
        : document.documentElement.dataset.client === 'zhCN'
          ? '中文名'
          : '客户端名称',
      info.label,
      true,
    ).classList.add('assetName');
  }
  const aliases = relatedNames(info);
  if (aliases.length) {
    const more = node('details', 'aliases');
    more.append(
      node('summary', '', '其他关联名称（' + aliases.length + '）'),
      node(
        'p',
        '',
        info.wmoName ? new Bilingual(aliases.join('、'), aliases.join(', ')) : aliases.join('、'),
      ),
    );
    $('meta').append(more);
  }
  row('文件类型', info.type.toUpperCase());
  if (source) row('所在对象文件', source, true);
  if (info.encrypted) row('预览状态', '已加密');
  if (info.displayId) row('展示 ID', info.displayId, true);
  if (info.modelId) row('模型 ID', info.modelId, true);
  if (info.size == null) row('归档大小', humanSize(info.stored));
  else row('文件大小', humanSize(info.size));
  if (info.width) {
    row('尺寸', info.width + ' × ' + info.height);
    row('Alpha', info.alpha + ' bit');
  }
  row('数据卷', info.volume);
  row('偏移量', number(info.offset) + ' B');
  if (info.path) row('虚拟路径', info.path, true, 'path');
  $('properties').scrollTop = 0;
  refTab(false);
}
async function pick(id, source) {
  const version = ++pickVersion;
  $('selection').hidden = true;
  if (!id) return inspect(current);
  try {
    const signal = request.signal;
    if (source && source !== current.id) await api('info', { id: source }, signal);
    const info = await api('info', { id }, signal);
    if (version !== pickVersion) return;
    inspect(info, source);
    if (!['m2', 'wmo'].includes(info.type)) return;
    ui($('selection').querySelector('span'), caption(info, ' · ' + id));
    $('selection').hidden = false;
    $('showModel').onclick = () => visit(id);
  } catch (e) {
    if (version === pickVersion) toast(e.message);
  }
}
$('unpick').onclick = () => flight?.deselect();
async function mapPreview(id, signal, restore) {
  const [viewer, world, data] = await Promise.all([
    import('./viewer.js'),
    import('./map.js'),
    api('map', { id }, signal),
  ]);
  signal.throwIfAborted();
  studio ??= viewer.studio(toast);
  $('viewport').hidden = $('flightBar').hidden = $('homeMap').hidden = false;
  $('workspace').classList.add('flying');
  navigation(true);
  document.activeElement?.blur();
  const link = mapArrival;
  mapArrival = null;
  flight = world.mapView(studio.mapRenderer(), data, {
    signal,
    visit,
    pick,
    toast,
    setMessage,
    shadow: studio.shadow,
    ride: link?.ride,
    entryId: id,
    returnTo(id, saved) {
      mapArrival = { saved };
      visit(id);
    },
  });
  const entry = data.tiles.find((t) => t[0] + t[1] * 64 === data.focus);
  if (current.type === 'adt' && !current.count && entry?.[3] && entry[3] !== id) pick(entry[3]);
  await flight.start(restore ? views.get(id) : link?.saved?.map === data.id ? link.saved : null);
  signal.throwIfAborted();
  setMessage();
}
let walkRequest;
function walkUI(mode) {
  const active = mode === 'active';
  $('stage').classList.toggle('walking', active);
  $('startTools').hidden = !!mode;
  $('walk').hidden = !!mode;
  $('immersive').hidden = !!mode || $('decorBar').hidden;
  $('stage').classList.toggle('immersive', active && walkRequest.immersive);
  $('walkLoading').hidden = mode !== 'loading';
  $('walkExit').hidden = !mode;
  $('walkHint').hidden = $('walkReset').hidden = !active;
}
function leaveWalk() {
  if (!walkRequest) return;
  walkRequest.abort();
  walkRequest = null;
  studio.exitWalk();
  walkUI();
}
$('decor').onclick = () => {
  const button = $('decor');
  button.setAttribute('aria-pressed', button.getAttribute('aria-pressed') !== 'true');
};
async function beginWalk(immersive) {
  if (walkRequest) return;
  walkRequest = new AbortController();
  walkRequest.immersive = immersive;
  const { signal } = walkRequest;
  walkUI('loading');
  try {
    await studio.enterWalk(signal, immersive);
    signal.throwIfAborted();
    walkUI('active');
  } catch (e) {
    if (signal.aborted) return;
    leaveWalk();
    toast(e.message);
  }
}
$('walk').onclick = () => beginWalk(false);
$('immersive').onclick = () => beginWalk(true);
$('walkExit').onclick = leaveWalk;
$('walkReset').onclick = () => studio.resetWalk();
function clear(keepRider = collection) {
  leaveWalk();
  $('walkBar').hidden = $('decorBar').hidden = true;
  $('decorStats').textContent = '';
  $('decorStats').removeAttribute('title');
  if (flight) {
    if (flight.ready) views.set(current.id, flight.view());
    flight.dispose();
    flight = null;
  }
  inspected = null;
  pickVersion++;
  $('workspace').classList.remove('flying');
  navigation(maps);
  request?.abort();
  request = new AbortController();
  playing = usingAudio = visual = false;
  duration = elapsed = 0;
  studio?.clear(keepRider);
  $('mapRide').onclick = null;
  $('mapRide').disabled = true;
  $('mountOrigin').hidden = true;
  $('riderGear').hidden = true;
  dressingRoom?.bind(() => {});
  $('image').removeAttribute('src');
  $('ride').hidden = true;
  riding = actorPreview = null;
  $('voicePanel').hidden = true;
  $('voiceClips').replaceChildren();
  $('skins').hidden = true;
  $('skinChoice').replaceChildren();
  if (audio) {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    audio = null;
    analyser?.disconnect();
    analyser = null;
  }
  for (const id of ['viewport', 'listen', 'picture', 'transport', 'channels', 'flightBar', 'selection'])
    $(id).hidden = true;
  for (const b of $('tools').children) b.hidden = b.id !== 'expand';
  for (const id of ['meta', 'slots', 'links']) $(id).replaceChildren();
  for (const id of ['hint', 'sub', 'name', 'badge', 'crumbs']) $(id).textContent = '';
  for (const span of $('relations').querySelectorAll('span')) ui(span, '');
  current = null;
  refVersion++;
}
async function open(id, keep = false, restore = false, match) {
  clear();
  const signal = request.signal;
  if (!keep) slots = {};
  setMessage('正在读取本机资源…', true);
  $('favorite').disabled = true;
  try {
    const info = await api('info', { id }, signal);
    signal.throwIfAborted();
    info.mountDisplay = info.mount ? historyIds[pos]?.display : undefined;
    if (collection) showMountOrigin(info.mountDisplay, match, signal);
    current = info;
    if (maps && !['wdt', 'adt', 'map'].includes(info.type)) {
      navigation(false);
      if (!$('results').childElementCount) search();
    }
    $('favorite').disabled = false;
    pressed('favorite', isFav(id));
    for (const b of $('results').children) b.setAttribute('aria-current', String(isSelected(b, info)));
    $('badge').textContent = info.type.toUpperCase();
    heading(info, match);
    ui($('crumbs'), info.path ? info.path.split('/').join('   /   ') : 'FileDataID ' + id);
    if (info.encrypted) {
      ui($('sub'), '已加密 · FileDataID ' + info.id);
      inspect(info);
      setMessage(
        '这份资源已加密，当前无法预览。\n' +
          (info.count ? '右侧可查看公开展示记录关联的贴图。' : '右侧仍可查看文件信息。'),
      );
      return;
    }
    ui(
      $('sub'),
      [info.width ? info.width + ' × ' + info.height : '', humanSize(info.size)]
        .filter(Boolean)
        .join('  ·  '),
    );
    inspect(info);
    if (info.mountMode === 'ability' && info.mountDisplay) {
      setMessage('翱翔使用角色自身模型，技能占位文件没有可预览的坐骑。');
      return;
    }
    if (['m2', 'wmo', 'anim'].includes(info.type)) await preview(info, signal, match);
    else if (info.type === 'blp') picture(info, signal);
    else if (['wdt', 'adt', 'map'].includes(info.type)) await mapPreview(id, signal, restore);
    else if (glyph(info.type) === 'audio') listen(info, signal);
    else
      setMessage('此格式可查看文件信息与引用关系。' + (info.model ? '\n点击右侧所属模型即可预览。' : ''));
  } catch (e) {
    if (!signal.aborted) setMessage(e.message || '无法预览此文件');
  }
}
const historyIds = [];
let pos = -1;
function isSelected(button, info) {
  return (
    Number(button.dataset.id) === info?.id &&
    (!button.dataset.display || Number(button.dataset.display) === info.mountDisplay)
  );
}
function visit(id, record = true, match, display) {
  if (!Number.isInteger(id) || id < 1) return;
  if (record) {
    const prev = historyIds[pos];
    if (prev?.id !== id || prev?.display !== display) historyIds.splice(++pos);
    historyIds[pos] = { id, display, match };
  }
  const entry = historyIds[pos];
  history.replaceState(null, '', '#' + id + (entry.display ? '?mount=' + entry.display : ''));
  $('back').disabled = pos <= 0;
  $('forward').disabled = pos >= historyIds.length - 1;
  open(id, false, !record, entry.match);
}
$('back').onclick = () => visit(historyIds[--pos].id, false);
$('forward').onclick = () => visit(historyIds[++pos].id, false);
$('share').onclick = () =>
  copy(
    inspected && inspected !== current
      ? location.href.split('#')[0] + '#' + inspected.id
      : riding && $('rideShow').checked
        ? dressingRoom.share()
        : location.href,
  );
let mapArrival;
function followHash() {
  const [id, params] = location.hash.slice(1).split('?');
  let last;
  if (maps) {
    const ride = Number(new URLSearchParams(location.search).get('ride'));
    if (ride) history.replaceState(null, '', location.pathname + location.hash);
    if (!id || ride || performance.getEntriesByType('navigation')[0]?.type === 'reload') {
      try {
        last = JSON.parse(localStorage.getItem('casc-last-view'));
      } catch {}
      if (
        !last?.position?.every?.(Number.isFinite) ||
        last.position.length !== 3 ||
        !Number.isFinite(last.yaw) ||
        !Number.isFinite(last.pitch)
      )
        last = null;
      if (id && last?.id !== Number(id) && last?.entryId !== Number(id)) last = null;
      mapArrival = { ride, saved: last };
    }
  }
  const display = collection && !id ? 38046 : Number(new URLSearchParams(params).get('mount'));
  visit(
    Number(id) || (collection ? 514089 : maps ? last?.id || 777833 : 4665405),
    true,
    undefined,
    Number.isSafeInteger(display) && display > 0 ? display : undefined,
  );
}
$('expand').onclick = () => document.body.classList.toggle('expanded');
$('help').onclick = async () => {
  const s = await api('status');
  ui(
    $('cache'),
    '内存缓存 ' +
      humanSize(s.cache.used) +
      ' / ' +
      humanSize(s.cache.limit) +
      ' · ' +
      number(s.names) +
      ' 条文件路径',
  );
  $('intro').showModal();
};
addEventListener('keydown', (e) => {
  if ($('intro').open || !$('travelPicker').hidden) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    if (flight) $('mapFilter').select();
    else $('query').select();
    return;
  }
  if (e.key === 'Escape' && studio?.cancelPick()) return;
  if (walkRequest && e.key === 'Escape') {
    leaveWalk();
    return;
  }
  if (e.key === 'Escape') document.body.classList.remove('expanded');
  if (e.target.matches('input:not([type=range]),select')) return;
  if (e.code === 'KeyF' && visual && !e.ctrlKey) studio.fit();
  if (e.code === 'Space' && !$('transport').hidden) {
    e.preventDefault();
    $('play').click();
  }
});
window.onhashchange = followHash;
// Cancel in-flight scene loads on navigation, but preserve a suspended back/forward entry.
window.addEventListener('pagehide', (event) => {
  if (!event.persisted) clear(false);
});
api('status')
  .then((s) => {
    $('status').classList.add('online');
    ui($('status').querySelector('span'), '本机 CASC');
    ui($('status').querySelector('small'), s.version);
    if (!s.hasList) toast('未找到文件名表，仍可搜索已有名称和数字 ID');
  })
  .catch(() => setMessage('无法连接本地服务'));
if (!maps) search();
else navigation(true);
followHash();
