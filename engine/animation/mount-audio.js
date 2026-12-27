// Playback follows real mixer time, including time scaling, wrapping and aliases.
const legacy = { bayHorse: 2404, swiftHorse: 85069, gryphon: 17697, firehawk_mount: 38031 };
const budget = 4 * 1024 * 1024;
export function mountSounds({ game, signal, enabled = () => true, surface = () => 'dirt' }) {
  const voices = new Set(),
    cache = new Map(),
    pending = new Map();
  let ctx,
    request,
    epoch = 0,
    bytes = 0,
    profile,
    mount,
    rig,
    lastId,
    lastTime,
    step,
    flap,
    previousBase;
  let counts = {},
    last = {},
    transition;
  function silence() {
    epoch++;
    transition = null;
    for (const v of voices) v.stop();
    voices.clear();
  }
  function clear() {
    silence();
    request?.abort();
    request = null;
    pending.clear();
    profile = mount = rig = null;
    lastId = previousBase = null;
    counts = {};
    last = {};
    step = flap = 0;
  }
  function unlock() {
    if (!game && ctx?.state === 'suspended' && enabled()) ctx.resume().catch(() => {});
  }
  if (!game) {
    window.addEventListener('keydown', unlock, { signal });
    window.addEventListener('pointerdown', unlock, { signal });
  }
  document.addEventListener('visibilitychange', silence, { signal });
  signal?.addEventListener(
    'abort',
    () => {
      clear();
      cache.clear();
      if (!game) ctx?.close().catch(() => {});
    },
    { once: true },
  );
  async function decode(id, task) {
    const r = await fetch(game ? '/data/sfx-' + id + '.ogg' : '/api/audio?id=' + id, { signal: task.signal });
    if (!r.ok || Number(r.headers.get('content-length')) > 1024 * 1024) return;
    const raw = await r.arrayBuffer();
    if (task.signal.aborted || raw.byteLength > 1024 * 1024) return;
    const clip = await ctx.decodeAudioData(raw);
    if (task.signal.aborted) return;
    const size = clip.length * clip.numberOfChannels * 4;
    if (size > budget) return;
    while (bytes + size > budget || cache.size >= 24) {
      const [k, v] = cache.entries().next().value;
      bytes -= v.size;
      cache.delete(k);
    }
    bytes += size;
    cache.set(id, { clip, size });
    return clip;
  }
  async function emit(name, volume, backup) {
    if (!mount || !profile || document.hidden || !enabled() || signal?.aborted) return;
    const ids = profile.cues?.[name];
    const index = counts[name] ?? 0;
    const id = ids?.length ? ids[index % ids.length] : profile.fallback?.[backup];
    if (!id || voices.size >= 5) return;
    const stamp = performance.now(),
      ticket = epoch;
    if (stamp - last[name] < 75) return;
    last[name] = stamp;
    counts[name] = index + 1;
    try {
      const bus = game?.mixer;
      if (game && !bus?.gain.value) return;
      ctx ??= bus?.context ?? new AudioContext();
      if (ctx.state !== 'running') return;
      const stored = cache.get(id);
      if (stored) {
        cache.delete(id);
        cache.set(id, stored);
      } else if (!pending.has(id)) {
        if (pending.size >= 4) return;
        const task = request;
        pending.set(
          id,
          decode(id, task).finally(() => {
            if (task === request) pending.delete(id);
          }),
        );
      }
      const clip = stored?.clip ?? (await pending.get(id));
      if (!clip || ticket !== epoch || voices.size >= 5 || performance.now() - stamp > 750) return;
      const voice = ctx.createBufferSource(),
        gain = ctx.createGain();
      voice.buffer = clip;
      gain.gain.value = volume * (bus ? 1 : 0.5);
      voice.connect(gain).connect(bus ?? ctx.destination);
      voice.onended = () => voices.delete(voice);
      voices.add(voice);
      voice.start();
    } catch {
      /* Unavailable sample, unsupported decoder or cancelled tour. */
    }
  }
  async function summon(h, actor) {
    clear();
    mount = h;
    rig = actor;
    const display = h.display || legacy[h.id];
    const mid = Number((h.dbID || h.id).split('-')[1]) || 0;
    const task = (request = new AbortController());
    try {
      const r = await fetch(
        game
          ? '/data/ride-sound-' + display + '-' + mid + '.json'
          : '/api/ride-sound?display=' + display + '&mount=' + mid,
        { signal: task.signal },
      );
      const data = await r.json();
      if (task.signal.aborted || !r.ok) return;
      profile = data;
      const cues = data.cues ?? {};
      const call = cues.birth ? 'birth' : cues.call ? 'call' : cues.fd1 ? 'fd1' : 'stand';
      if (transition) {
        const [key, level] = transition;
        transition = null;
        phase(key, level);
      } else if (data.cast?.length) {
        const ticket = epoch;
        for (const [delay, name] of data.cast) {
          if (delay)
            setTimeout(() => {
              if (ticket === epoch) emit(name, 0.7);
            }, delay);
          else emit(name, 0.8);
        }
      } else emit(call, 0.88, h.airSpeed ? 'gryphon' : 'whinny');
    } catch {
      /* Scene changes abort the profile and all outstanding sound I/O. */
    }
  }
  function foot() {
    const key = surface();
    emit(profile.cues?.[key] ? key : 'dirt', 0.45, counts.dirt % 2 ? 'hoof2' : 'hoof1');
  }
  function update(dt, base, air = false, id = rig?.animation) {
    if (!rig || !profile) return;
    const t = rig.actions[id]?.time ?? 0;
    const events = profile.events?.[id] ?? [];
    const start = id !== lastId ? -1 : lastTime;
    const moving = [4, 5, 13].includes(base);
    let wing = false,
      feet = false;
    for (const [ms, key] of events) {
      wing ||= key === 'wing';
      feet ||= key === 'step';
      if (!(t < start ? ms > start || ms <= t : ms > start && ms <= t)) continue;
      if (key === 'step') {
        if (!air) foot();
      } else if (key === 'wing') emit('wing', 0.27, 'flap1');
      else if (key !== 'birth' || id !== mount.actions?.summon) emit(key, 0.65);
    }
    if (air && !wing && (flap -= dt) <= 0) {
      emit('wing', 0.25, counts.wing % 2 ? 'flap2' : 'flap1');
      flap = Math.max(0.28, rig.duration(id) / 2);
    }
    if (!air && moving && !feet && (step -= dt) <= 0) {
      foot();
      step = base === 5 ? 0.24 : 0.4;
    }
    if (!air && previousBase !== base && (base === 37 || base === 39))
      emit(base === 37 ? 'jump' : 'land', 0.48);
    previousBase = base;
    lastTime = t;
    lastId = id;
  }
  function special() {
    const id = mount?.actions?.special ?? 94;
    const duration = rig?.duration(id);
    if (!duration) return 0;
    lastId = null;
    rig.play(id, true);
    if (profile?.cues.special) emit('special', 0.75);
    else if (!profile?.events?.[id]?.some(([, tag]) => tag.startsWith('fd'))) emit('fd1', 0.75);
    return duration;
  }
  function phase(key, level) {
    if (!profile) {
      transition = [key, level];
      return;
    }
    if (key === 'takeoff') emit('jump', level, 'takeoff');
    else if (key === 'land') emit('land', level, 'gryphon');
  }
  return {
    clear,
    silence,
    summon,
    update,
    special,
    play: phase,
    get stats() {
      return { bytes, active: voices.size, sound: profile?.sound, display: mount?.display };
    },
  };
}
