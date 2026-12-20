import { regionFor } from './atlas.js';

const titles = {
  forestDay: '艾尔文森林 · 白昼',
  forestNight: '艾尔文森林 · 夜晚',
  westfallDay: '西部荒野 · 白昼',
  westfallNight: '西部荒野 · 夜晚',
  inn: '旅店',
  stormwind: '暴风城',
  tunnel: '月溪镇矿道',
  cave: '地下洞穴',
  deadmines: '死亡矿井',
};

export function musicZone(world, human, mine, hour = new Date().getHours()) {
  if (mine.active) return 'deadmines';
  if (mine.passage.shown) return 'tunnel';
  if (world.inCave) return 'cave';
  const p = human.mesh.position;
  const id = world.stream.area(p.x, p.y);
  if (!id) return null; // Keep the current track across gaps in streamed terrain.
  if (!human.flying && !human.airborne && world.innAt(p)) return 'inn';
  const region = regionFor(world.atlas.areas, id);
  if (region === 84) return 'stormwind';
  const night = hour < 6 || hour >= 20;
  if (region === 52) return night ? 'westfallNight' : 'westfallDay';
  return night ? 'forestNight' : 'forestDay';
}

export function createWorldMusic({ world, human, mine, equipment, notice }) {
  const button = document.getElementById('musicToggle');
  const slider = document.getElementById('musicVolume');
  const label = document.getElementById('musicName');
  const saved = equipment.state.music;
  let enabled = saved?.enabled !== false;
  slider.value = Number.isFinite(saved?.volume) ? saved.volume : 25;
  const indices = new Map();
  const playlist = (name) => world.music?.[name === 'cave' ? 'tunnel' : name];
  let zone, candidate, candidateSince, current, previous;
  let sampleAt = 0,
    retryAt = 0,
    failures = 0,
    lastCityIntro = -Infinity;
  let hidden = document.hidden;

  function paint() {
    button.setAttribute('aria-pressed', String(enabled));
    button.textContent = enabled ? '音乐开' : '音乐关';
    label.textContent = enabled && current?.blocked ? '点击画面播放' : (titles[zone] ?? '背景音乐');
    slider.title = '音乐音量 ' + slider.value + '%';
  }
  function save() {
    equipment.state.music = { enabled, volume: Number(slider.value) };
    equipment.persist();
  }
  function release(track) {
    if (!track) return;
    const a = track.audio;
    a.onended = a.onerror = null;
    a.pause();
    a.removeAttribute('src');
    a.load();
  }
  function fade(now) {
    if (!current) return;
    const gain = Number(slider.value) / 100;
    const t = current.start == null ? 0 : Math.min(1, Math.max(0, (now - current.start) / 1800));
    current.audio.volume = t * gain;
    if (previous) {
      previous.audio.volume = (1 - t) * previous.level * gain;
      if (t === 1) {
        release(previous);
        previous = null;
      }
    }
    current.level = t;
  }
  function failed(track) {
    if (track !== current) return;
    current = null;
    release(track);
    // Missing media in a partial client must not create a busy retry loop.
    retryAt = performance.now() + (++failures < playlist(zone).length ? 1200 : 30000);
  }
  function play(track) {
    if (!track || hidden || !enabled) return;
    track.blocked = false;
    track.audio
      .play()
      .then(() => {
        if (track !== current || hidden || !enabled) return;
        if (track.start == null) track.start = performance.now();
        failures = 0;
        paint();
      })
      .catch((error) => {
        if (track !== current || error.name === 'AbortError') return;
        if (error.name === 'NotAllowedError') {
          track.blocked = true;
          paint();
        } else failed(track);
      });
  }
  function next() {
    const list = playlist(zone);
    if (!list?.length || hidden || !enabled) return;
    if (current?.level > 0 && !current.audio.ended) {
      release(previous);
      previous = current;
      previous.audio.onended = previous.audio.onerror = null;
    } else release(current);
    let index = indices.get(zone) ?? 0;
    // The first Stormwind cue is an entrance fanfare. Skip it on loops
    // and on short detours through taverns or across the gate.
    if (
      zone === 'stormwind' &&
      performance.now() - lastCityIntro >= 600000 &&
      current?.zone !== zone &&
      !failures
    ) {
      index = 0;
      lastCityIntro = performance.now();
    }
    indices.set(zone, index + 1 < list.length ? index + 1 : zone === 'stormwind' ? 1 : 0);
    const audio = new Audio();
    const track = { audio, zone, level: 0 };
    current = track;
    audio.volume = 0;
    audio.onended = () => {
      if (track === current) next();
    };
    audio.onerror = () => failed(track);
    audio.src = '/data/music-' + list[index] + '.mp3';
    play(track);
  }
  function update(now) {
    if (hidden) return;
    if (now >= sampleAt) {
      sampleAt = now + 250;
      const here = musicZone(world, human, mine);
      if (candidate !== here) {
        candidate = here;
        candidateSince = now;
      }
      if (here && here !== zone && (!zone || now - candidateSince >= 500)) {
        zone = here;
        failures = retryAt = 0;
        next();
        paint();
      } else if (enabled && !current && now >= retryAt) next();
    }
    if (enabled && current?.level < 1) fade(now);
  }
  function resume() {
    if (!enabled || hidden) {
      current?.audio.pause();
      previous?.audio.pause();
    } else if (current && current.zone === zone && !current.audio.ended) {
      play(current);
      if (previous && !previous.audio.ended) play(previous);
    } else next();
  }
  function toggle() {
    enabled = !enabled;
    resume();
    paint();
    save();
    notice(enabled ? '背景音乐已开启' : '背景音乐已关闭');
  }
  function unlock() {
    if (current?.blocked) play(current);
  }
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);
  document.addEventListener('visibilitychange', () => {
    hidden = document.hidden;
    resume();
  });
  button.onclick = toggle;
  slider.oninput = () => {
    fade(performance.now());
    paint();
  };
  slider.onchange = save;
  paint();
  return {
    update,
    toggle,
    get zone() {
      return zone;
    },
    get audio() {
      return current?.audio;
    },
  };
}
