// Resolve the occupied floor, never a building's bounding box.
export function locationMusic(stream, world, p, airborne, hour) {
  const area = stream.area(p.x, p.y);
  if (!area) return null;
  const room = !airborne && world?.roomAt(p);
  const [root, group] = room?.audioRoom ?? [0, 0];
  const inn = Number(!!room?.inn);
  const night = hour < 6 || hour >= 20;
  return { area, root, group, inn, night, key: [area, root, group, inn, night].join('-') };
}

// Both apps rotate local CASC file IDs. Keep at most two media elements
// while crossfading; no decoded song buffers or playlist prefetching.
export function worldMusic({ sample, resolve, url, saved, persist, paintUI, notice, signal }) {
  const button = document.getElementById('musicToggle');
  const slider = document.getElementById('musicVolume');
  const label = document.getElementById('musicName');
  let enabled = saved?.enabled !== false;
  slider.value = Number.isFinite(saved?.volume) ? saved.volume : 25;
  const indices = new Map();

  let playlist = [],
    zone,
    candidate,
    candidateSince,
    current,
    previous,
    request,
    applied,
    signature;
  let sampleAt = 0,
    retryAt = 0,
    failures = 0,
    lastCityIntro = -Infinity;
  let hidden = document.hidden;
  function paint() {
    button.setAttribute('aria-pressed', String(enabled));
    paintUI(button, label, slider, enabled, zone, !!current?.blocked);
  }
  function save() {
    persist({ enabled, volume: Number(slider.value) });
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
    retryAt = performance.now() + (++failures < playlist.length ? 1200 : 30000);
  }
  function play(track) {
    if (!track || hidden || !enabled || signal?.aborted) return;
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
    const list = playlist;
    if (!list?.length || hidden || !enabled) return;
    if (current?.level > 0 && !current.audio.ended) {
      release(previous);
      previous = current;
      previous.audio.onended = previous.audio.onerror = null;
    } else release(current);
    let index = (indices.get(signature) ?? 0) % list.length;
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
    if (indices.size >= 64) indices.delete(indices.keys().next().value);
    indices.set(signature, index + 1 < list.length ? index + 1 : zone === 'stormwind' ? 1 : 0);
    const audio = new Audio();
    const track = { audio, zone, signature, level: 0 };
    current = track;
    audio.volume = 0;
    audio.onended = () => {
      if (track === current) next();
    };
    audio.onerror = () => failed(track);
    audio.src = url(list[index]);
    play(track);
  }

  async function change(here) {
    request?.abort();
    const task = (request = new AbortController());
    applied = here.key;
    try {
      const info = await resolve(here, task.signal);
      if (task.signal.aborted || signal?.aborted) return;
      zone = info.zone;
      const nextSignature = info.list.join(',');
      if (signature !== nextSignature) {
        playlist = info.list;
        signature = nextSignature;
        failures = retryAt = 0;
        if (!playlist.length) {
          release(current);
          release(previous);
          current = previous = null;
        } else next();
      } else if (current) current.zone = zone;
      paint();
    } catch {
      if (!task.signal.aborted) {
        applied = null;
        candidateSince = performance.now() + 10000;
      }
    }
  }
  function update(now) {
    if (hidden || signal?.aborted) return;
    if (now >= sampleAt) {
      sampleAt = now + 250;
      const here = sample();
      if (candidate !== here?.key) {
        candidate = here?.key;
        candidateSince = now;
      }
      if (
        here &&
        here.key !== applied &&
        now >= candidateSince &&
        (zone == null || now - candidateSince >= 500)
      )
        change(here);
      else if (enabled && !current && now >= retryAt) next();
    }
    if (enabled && current?.level < 1) fade(now);
  }
  function resume() {
    if (!enabled || hidden) {
      current?.audio.pause();
      previous?.audio.pause();
    } else if (current && current.signature === signature && !current.audio.ended) {
      play(current);
      if (previous && !previous.audio.ended) play(previous);
    } else next();
  }
  function toggle() {
    enabled = !enabled;
    resume();
    paint();
    save();
    notice?.(enabled ? '背景音乐已开启' : '背景音乐已关闭');
  }
  function unlock() {
    if (current?.blocked) play(current);
  }
  window.addEventListener('pointerdown', unlock, { signal });
  window.addEventListener('keydown', unlock, { signal });
  document.addEventListener(
    'visibilitychange',
    () => {
      hidden = document.hidden;
      resume();
    },
    { signal },
  );
  signal?.addEventListener(
    'abort',
    () => {
      request?.abort();
      release(current);
      release(previous);
      current = previous = null;
    },
    { once: true },
  );
  button.addEventListener('click', toggle, { signal });
  slider.addEventListener(
    'input',
    () => {
      fade(performance.now());
      paint();
    },
    { signal },
  );
  slider.addEventListener('change', save, { signal });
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
