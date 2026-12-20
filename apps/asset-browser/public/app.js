import { icon, glyph } from './icons.js';

const $ = (id) => document.getElementById(id);
for (const el of document.querySelectorAll('[data-icon]')) {
  el.innerHTML = icon(el.dataset.icon);
  if (el.title) el.setAttribute('aria-label', el.title);
}
const labels = { all: '全部', m2: 'M2', wmo: 'WMO', blp: '贴图', audio: '音频', anim: '动画', map: '地图' };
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
};
const humanSize = (n) =>
  n >= 1048576 ? (n / 1048576).toFixed(2) + ' MB' : n >= 1024 ? (n / 1024).toFixed(1) + ' KB' : n + ' B';
const number = (n) => n.toLocaleString('en-US');
const short = (entry) => entry.path.split('/').pop() || 'FileDataID ' + entry.id;
const extension = (entry) => entry.extension || entry.path.split('.').pop().toLowerCase();
const caption = (entry) => {
  const title = entry.match || entry.label;
  return title ? title + ' · ' + short(entry) : short(entry);
};
const names = (entry) => [entry.label, ...(entry.aliases ?? [])].filter(Boolean);
const node = (tag, cls, value) => {
  const x = document.createElement(tag);
  if (cls) x.className = cls;
  if (value !== undefined) x.textContent = value;
  return x;
};
const pressed = (id, on) => $(id).setAttribute('aria-pressed', String(on));
const setMessage = (text = '', busy = false) => {
  $('message').hidden = !text;
  $('message').textContent = text;
  $('message').classList.toggle('busy', busy);
};
let timer;
function toast(text) {
  $('toast').hidden = false;
  $('toast').textContent = text;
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
    b.title = '复制' + title;
    b.onclick = () => copy(value);
    (cls ? label : content).append(b);
  }
  line.append(label, content);
  $('meta').append(line);
}
let type = 'all',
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
  pressed('mapMode', show);
}
$('mapMode').onclick = () => {
  if (flight) navigation(true);
  else visit(775971);
};
$('libraryMode').onclick = () => navigation(false);
$('query').onfocus = () => navigation(false);
function item(entry, relation = false) {
  const b = node('button', 'item');
  const ext = extension(entry),
    g = glyph(ext);
  b.dataset.id = entry.id;
  b.title = [names(entry).slice(0, 6).join('、'), entry.path, entry.id].filter(Boolean).join('\n');
  b.setAttribute('aria-current', String(entry.id === current?.id));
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
  info.append(
    node('strong', '', caption(entry)),
    node(
      'small',
      '',
      [
        entry.id,
        entry.encrypted ? '已加密' : '',
        entry.tag,
        entry.associated || entry.match ? '关联名称' : '',
        entry.aliases?.length ? '另有 ' + entry.aliases.length + ' 个名称' : '',
      ]
        .filter(Boolean)
        .join('  ·  '),
    ),
  );
  b.append(info);
  if (relation) b.insertAdjacentHTML('beforeend', icon('right'));
  b.onclick = () => visit(entry.id, true, entry.match);
  return b;
}
for (const [key, name] of Object.entries(labels)) {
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
  const version = ++searchVersion,
    q = $('query').value.trim();
  for (const b of $('filters').children) b.setAttribute('aria-pressed', String(b.dataset.type === type));
  $('search').querySelector('kbd').hidden = !!q;
  $('search').querySelector('button').hidden = !q;
  try {
    let results, more;
    if (onlyFav) {
      const rows = await Promise.all(saved.map(async (id) => (await api('search', { q: id })).results[0]));
      const terms = q.toLowerCase().split(/\s+/);
      const list = rows.filter((v) => {
        if (!v || (type !== 'all' && type !== extension(v) && type !== glyph(extension(v)))) return false;
        const base = v.id + ' ' + v.path;
        if (terms.every((word) => base.includes(word))) return true;
        const hit = names(v).find((name) =>
          terms.every((word) => base.includes(word) || name.toLowerCase().includes(word)),
        );
        if (hit && hit !== v.label) v.match = hit;
        return !!hit;
      });
      results = list.slice(page * 32, (page + 1) * 32);
      more = list.length > (page + 1) * 32;
    } else ({ results, more } = await api('search', { q, type, page }));
    if (version !== searchVersion) return;
    $('results').replaceChildren(...results.map((e) => item(e)));
    $('results').scrollTop = 0;
    if (!results.length)
      $('results').append(
        node(
          'p',
          'note',
          onlyFav ? '没有符合条件的收藏。' : '未找到资源，请试试中文名、英文路径或数字 ID。',
        ),
      );
    $('page').textContent =
      (onlyFav ? '收藏' : !q && type === 'all' ? '精选资源' : '第 ' + (page + 1) + ' 页') +
      ' · ' +
      results.length +
      ' 项';
    $('prev').disabled = page === 0;
    $('next').disabled = !more;
  } catch (e) {
    $('page').textContent = e.message;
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
  if (/^\d+$/.test(q)) {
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
    type = 'all';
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
      if (loop) elapsed %= duration;
      else {
        elapsed = duration;
        playback(false);
      }
    }
  }
  if (visual) studio.render(dt, elapsed, playing ? dt * rate : 0);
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
  $('listen').querySelector('strong').textContent = caption(info);
  $('listen').querySelector('span').textContent = info.type.toUpperCase() + '  ·  ' + humanSize(info.size);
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
  $('fit').textContent = Math.round(zoom * 100) + '%';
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
  $('hint').textContent = '拖动平移   ·   滚轮缩放   ·   点击百分比适应窗口';
}
let slots = {};
function slotPanel(items) {
  $('slots').replaceChildren();
  for (const s of items) {
    const label = node('div', 'slot', '类型 ' + s.slot + ' · ' + s.source);
    const input = node('input');
    input.placeholder = 'BLP ID';
    input.value = s.id ?? '';
    input.inputMode = 'numeric';
    input.title = '输入其他贴图的 FileDataID，留空恢复默认';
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
    input.setAttribute('aria-label', '类型 ' + s.slot + ' 的 BLP ID');
    label.append(input, apply);
    if (s.id) {
      const link = node('button', 'slot-link');
      link.innerHTML = icon('image');
      link.title = '查看当前贴图 ' + s.id;
      link.onclick = () => visit(s.id);
      label.append(link);
    }
    $('slots').append(label);
  }
}
function heading(info, match) {
  const text = caption({ ...info, match });
  $('name').textContent = text;
  $('name').title = text;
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
      const item = new Option(label, index);
      item.title = [option.label, option.name].filter(Boolean).join(' · ');
      return item;
    }),
  );
  if (active < 0) {
    const custom = new Option('自定义贴图', -1);
    custom.disabled = true;
    select.prepend(custom);
  }
  function refresh() {
    select.value = active;
    const option = options[active];
    select.title = select.selectedOptions[0].title || select.selectedOptions[0].text;
    $('skinCount').textContent = active < 0 ? options.length + ' 套' : active + 1 + ' / ' + options.length;
    $('skinSource').textContent = option?.display
      ? (option.label ? option.label + ' · ' : '') +
        'DB2 · 展示 ID ' +
        option.display +
        ' · 模型 ID ' +
        option.model
      : option?.evidence
        ? '同族 UV · ' + option.evidence.replace('UV', '')
        : ['同名匹配', '同族 UV', '材质配对'].includes(option?.source)
          ? option.source + ' · 未经展示表确认'
          : (option?.source ?? '手动指定');
    select.disabled = prev.disabled = next.disabled = active >= 0 && options.length === 1;
  }
  async function switchTo(index) {
    const option = options[index];
    if (!option || index === active) return;
    select.disabled = prev.disabled = next.disabled = true;
    $('skinSource').textContent = '正在读取配色…';
    try {
      await studio.changeSkin(option.textures, signal);
      signal.throwIfAborted();
      active = index;
      heading(current, option.label);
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
  refresh();
  if (match) {
    const hit = options.findIndex((option) => option.label === match);
    if (hit >= 0 && options.findLastIndex((option) => option.label === match) === hit) switchTo(hit);
  }
}
async function preview(info, signal, match) {
  let id = info.id,
    params = { ...slots };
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
  studio ??= viewer.studio();
  $('viewport').hidden = false;
  const { data, triangles, missing, rig } = await studio.load(id, params, signal);
  signal.throwIfAborted();
  visual = true;
  setMessage();
  for (const b of $('tools').children) b.hidden = b.id === 'homeMap';
  const emitters = data.actor?.emitters?.length ?? 0;
  const ribbons = data.actor?.ribbons?.length ?? 0;
  $('particles').hidden = !(emitters || ribbons);
  if (emitters) row('粒子发射器', emitters);
  if (ribbons) row('飘带发射器', ribbons);
  $('sub').textContent = [
    number(Math.round(triangles)) + ' 个三角形',
    data.actor ? data.actor.bones.length + ' 根骨骼' : data.groups.length + ' 个分组',
  ]
    .filter(Boolean)
    .join('  ·  ');
  $('hint').textContent = data.partial
    ? '大场景仅预览前 96 个可用分组，可从 GFID 打开单组'
    : missing.length
      ? '有 ' + missing.length + ' 张纹理无法读取，已用灰色代替'
      : '左键旋转　·　右键平移　·　滚轮缩放';
  if (rig) {
    const ids = Object.keys(data.actor.clips);
    row('动画片段', ids.length);
    $('animation').replaceChildren(
      ...ids.map((k) => {
        const [action, variant] = k.split('.');
        const label = (clips[action] ?? '动作') + '  ·  ' + action;
        return new Option(variant ? label + '（变体 ' + variant + '）' : label, k);
      }),
    );
    $('animation').onchange = () => track(studio.clip($('animation').value), true);
    $('animation').onchange();
  }
  if (data.slots?.length) slotPanel(data.slots);
  if (data.palettes?.length) skinPanel(data.palettes, data.slots, signal, match);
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
  for (const span of $('relations').querySelectorAll('span')) span.textContent = '';
  row('FileDataID', info.id, true);
  if (info.label) row(info.associated ? '关联名称' : '中文名', info.label, true);
  if (info.aliases?.length) {
    const more = node('details', 'aliases');
    more.append(
      node('summary', '', '其他关联名称（' + info.aliases.length + '）'),
      node('p', '', info.aliases.join('、')),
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
    $('selection').querySelector('span').textContent = caption(info) + ' · ' + id;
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
  studio ??= viewer.studio();
  $('viewport').hidden = $('flightBar').hidden = $('homeMap').hidden = false;
  $('workspace').classList.add('flying');
  navigation(true);
  document.activeElement?.blur();
  flight = world.mapView(studio.mapRenderer(), data, { signal, visit, pick, toast, setMessage });
  const entry = data.tiles.find((t) => t[0] + t[1] * 64 === data.focus);
  if (current.type === 'adt' && !current.count && entry?.[3] && entry[3] !== id) pick(entry[3]);
  await flight.start(restore ? views.get(id) : null);
  signal.throwIfAborted();
  setMessage();
}
function clear() {
  if (flight) {
    if (flight.ready) views.set(current.id, flight.view());
    flight.dispose();
    flight = null;
  }
  inspected = null;
  pickVersion++;
  $('workspace').classList.remove('flying');
  navigation(false);
  request?.abort();
  request = new AbortController();
  playing = usingAudio = visual = false;
  duration = elapsed = 0;
  studio?.clear();
  $('image').removeAttribute('src');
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
  for (const span of $('relations').querySelectorAll('span')) span.textContent = '';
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
    current = info;
    $('favorite').disabled = false;
    pressed('favorite', isFav(id));
    for (const b of $('results').children)
      b.setAttribute('aria-current', String(Number(b.dataset.id) === id));
    $('badge').textContent = info.type.toUpperCase();
    heading(info, match);
    $('crumbs').textContent = info.path ? info.path.split('/').join('   /   ') : 'FileDataID ' + id;
    if (info.encrypted) {
      $('sub').textContent = '已加密 · FileDataID ' + info.id;
      inspect(info);
      setMessage(
        '这份资源已加密，当前无法预览。\n' +
          (info.count ? '右侧可查看公开展示记录关联的贴图。' : '右侧仍可查看文件信息。'),
      );
      return;
    }
    $('sub').textContent = [info.width ? info.width + ' × ' + info.height : '', humanSize(info.size)]
      .filter(Boolean)
      .join('  ·  ');
    inspect(info);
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
function visit(id, record = true, match) {
  if (!Number.isInteger(id) || id < 1) return;
  if (record && historyIds[pos] !== id) {
    historyIds.splice(++pos);
    historyIds.push(id);
  }
  history.replaceState(null, '', '#' + id);
  $('back').disabled = pos <= 0;
  $('forward').disabled = pos >= historyIds.length - 1;
  open(id, false, !record, match);
}
$('back').onclick = () => visit(historyIds[--pos], false);
$('forward').onclick = () => visit(historyIds[++pos], false);
$('share').onclick = () =>
  copy(inspected ? location.href.split('#')[0] + '#' + inspected.id : location.href);
$('expand').onclick = () => document.body.classList.toggle('expanded');
$('help').onclick = async () => {
  const s = await api('status');
  $('cache').textContent =
    '内存缓存 ' +
    humanSize(s.cache.used) +
    ' / ' +
    humanSize(s.cache.limit) +
    ' · ' +
    number(s.names) +
    ' 条文件路径';
  $('intro').showModal();
};
addEventListener('keydown', (e) => {
  if ($('intro').open) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    $('query').select();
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
window.onhashchange = () => visit(Number(location.hash.slice(1)));
api('status')
  .then((s) => {
    $('status').classList.add('online');
    $('status').querySelector('span').textContent = '本机 CASC';
    $('status').querySelector('small').textContent = s.version;
    if (!s.hasList) toast('未找到文件名表，仍可搜索已有中文名和数字 ID');
  })
  .catch(() => setMessage('无法连接本地服务'));
search();
visit(Number(location.hash.slice(1)) || 4665405);
