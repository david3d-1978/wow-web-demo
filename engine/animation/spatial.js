import { acoustics, enclosure } from './acoustics.js';

// Positional one-shots and short loops. Long area beds stay streamed.
// Use listener-relative coordinates so other Web Audio buses keep their listener.
const fire = new Set([
  189118, 189119, 189705, 189706, 191971, 191973, 192662, 195041, 195042, 195048, 197295, 198064, 198065,
  198067, 198193, 199823, 429105, 3936826, 4182539, 6654747, 6794419,
]);
const falls = new Set([
  189958, 189959, 190361, 190662, 190915, 198247, 202824, 200202, 1451484, 1247168, 1247169, 1247165, 383258,
  1247159, 244190, 1247158, 366804,
]);
const maxBytes = 10 * 1024 * 1024;
const volumes = {
  greet: 1,
  bye: 0.9,
  attack: 0.55,
  hurt: 0.46,
  death: 0.78,
  idle: 0.32,
  aggro: 0.76,
  step: 0.29,
};
const profiles = new Map(),
  requests = new Map();
const pick = (ids) => ids?.[Math.floor(Math.random() * ids.length)];

function query(keys, game) {
  const id = keys.join('_');
  return game ? '/data/voices-' + id + '.json' : '/api/voices?keys=' + id;
}

// Coalesce all actors that come into range in one tick, including identical
// guards. Cache only numeric sound IDs across tours and never hold their rigs.
export async function voices(keys, game = false) {
  const unique = [...new Set(keys.filter(Boolean))];
  const waiting = [];
  for (const k of unique) if (requests.has(k)) waiting.push(requests.get(k));
  const missing = unique.filter((k) => !profiles.has(k) && !requests.has(k));
  for (let i = 0; i < missing.length; i += 8) {
    const batch = missing.slice(i, i + 8);
    const task = fetch(query(batch, game))
      .then((r) => (r.ok ? r.json() : {}))
      .then((group) => {
        for (const k of batch) {
          if (profiles.size >= 256) profiles.delete(profiles.keys().next().value);
          profiles.set(k, group[k] ?? {});
        }
      })
      .catch(() => {})
      .finally(() => {
        for (const k of batch) requests.delete(k);
      });
    for (const k of batch) requests.set(k, task);
    waiting.push(task);
  }
  await Promise.all(waiting);
  return unique.map((k) => profiles.get(k));
}

function code(actor) {
  const display = actor.database?.display ?? actor.display;
  const file = actor.soundModel ?? actor.rig?.soundModel;
  return display ? 'd' + display : file ? 'm' + file : null;
}
function position(actor) {
  return actor.mesh?.position ?? actor.pos;
}
const distance = (p, q) => Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z);

export function soundProps(props, placement) {
  const sites = [];
  for (const [fid, obj] of Object.entries(props ?? {})) {
    const id = Number(fid);
    if (fire.has(id) || falls.has(id))
      for (const loc of obj.placements) {
        // WMO doodads carry local XYZ + a parent transform, unlike ADT props.
        const xyz = loc.length === 15 ? placement(loc).elements.slice(12, 15) : loc;
        propSound(sites, id, xyz[0], xyz[1], xyz[2]);
      }
  }
  return sites;
}

function propSound(out, id, x, y, z) {
  if (fire.has(id)) out.push([id === 189118 ? 566129 : 565519, x, y, z + 0.4, 0.48, 2, 19]);
  else if (falls.has(id)) out.push([538980, x, y, z, 0.38, 4, 35]);
}

export function spatialAudio({
  game,
  soundIDs,
  signal,
  stream,
  wdt,
  enabled = () => true,
  footing,
  decor,
  preview = false,
} = {}) {
  const cache = new Map(),
    pending = new Map(),
    playing = new Set(),
    loops = new Map();
  const states = new WeakMap(),
    tiles = new Map(),
    local = [];
  let ctx,
    bus,
    bytes = 0,
    next = 0,
    epoch = 0,
    p,
    cam,
    dead = false,
    active = false;
  let voiceAt = 0,
    idleAt = 0,
    birdAt = 0,
    windAt = 0,
    room = 'outside',
    roomAt = 0,
    soundField,
    lastFoot,
    stride = 0,
    stepAt = 0,
    bedTime = 0,
    day = true,
    ambience,
    bedId = 0,
    bed,
    previous;
  let stopIO = new AbortController();
  const history = [];
  if (decor) for (const loc of decor.placements) propSound(local, loc[0], loc[1], loc[2], loc[3]);
  function unlock() {
    if (game || dead || !enabled() || !window.AudioContext) return;
    try {
      if (!ctx) {
        ctx = new AudioContext();
        bus = ctx.createGain();
        bus.gain.value = 0.5;
        bus.connect(ctx.destination);
      }
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      if (bed?.paused && !document.hidden) bed.play().catch(() => {});
    } catch {
      /* optional audio output */
    }
  }
  if (!game) {
    for (const type of ['pointerdown', 'keydown'])
      window.addEventListener(type, unlock, { capture: true, signal });
    if (navigator.userActivation?.hasBeenActive) unlock();
  }
  function disposeBed(a) {
    if (!a) return;
    a.pause();
    a.removeAttribute('src');
    a.load();
  }
  function areaSound(id) {
    if (id === bedId) return;
    disposeBed(previous);
    previous = bed;
    bedId = id;
    bed = null;
    if (id) {
      bed = new Audio();
      bed.loop = true;
      bed.volume = 0;
      bed.src = '/api/audio?id=' + id;
      bed.play().catch(() => {});
    }
  }
  function stop(node) {
    if (!playing.delete(node)) return;
    node.source.onended = null;
    if (node.media) disposeBed(node.media);
    else node.source.stop();
    node.source.disconnect();
    node.pan.disconnect();
    node.gain.disconnect();
    node.filter?.disconnect();
    if (node.key && loops.get(node.key) === node) loops.delete(node.key);
  }
  function quiet() {
    epoch++;
    active = false;
    stopIO.abort();
    stopIO = new AbortController();
    for (const task of tiles.values()) task.abort.abort();
    tiles.clear();
    pending.clear();
    for (const node of playing) stop(node);
    loops.clear();
    soundField?.close();
    soundField = lastFoot = undefined;
    stride = roomAt = windAt = bedTime = 0;
    room = 'outside';
    disposeBed(previous);
    disposeBed(bed);
    previous = bed = null;
    bedId = 0;
    next = 0;
  }
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) quiet();
    },
    { signal },
  );
  signal?.addEventListener(
    'abort',
    () => {
      dead = true;
      quiet();
      cache.clear();
      bytes = 0;
      if (!game) ctx?.close().catch(() => {});
    },
    { once: true },
  );
  const unavailable = new Set();
  const urlFor = (fid) => (game ? '/data/sfx-' + fid + '.ogg' : '/api/audio?id=' + fid);
  async function decode(fid, token) {
    try {
      const url = urlFor(fid);
      const r = await fetch(url, { signal: stopIO.signal });
      if (!r.ok || Number(r.headers.get('content-length')) > 1048576) return;
      const raw = await r.arrayBuffer();
      if (epoch !== token || raw.byteLength > 1048576) return;
      const clip = await ctx.decodeAudioData(raw);
      const size = clip.length * clip.numberOfChannels * 4;
      if (token !== epoch || size > maxBytes) return;
      while (cache.size >= 36 || bytes + size > maxBytes) {
        const [id, old] = cache.entries().next().value;
        bytes -= old.size;
        cache.delete(id);
      }
      cache.set(fid, { clip, size });
      bytes += size;
      return clip;
    } catch {
      return null;
    } finally {
      if (token === epoch) pending.delete(fid);
    }
  }
  function locate(node) {
    const { at, pan } = node;
    const x = at.x - p.x,
      y = at.y - p.y,
      z = at.z - p.z;
    if (preview) {
      pan.positionX.value = 0;
      pan.positionY.value = 0;
      pan.positionZ.value = -1;
      return;
    }
    // Rotate into camera space without adding the camera's chase distance.
    const m = cam.matrixWorld.elements,
      t = ctx.currentTime;
    pan.positionX.setTargetAtTime(x * m[0] + y * m[1] + z * m[2], t, 0.035);
    pan.positionY.setTargetAtTime(x * m[4] + y * m[5] + z * m[6], t, 0.035);
    pan.positionZ.setTargetAtTime(x * m[8] + y * m[9] + z * m[10], t, 0.035);
  }
  async function play(fid, at, event, volume, ref = 3, limit = 29, key, tag) {
    if (!active || !at || distance(at, p) >= limit || !fid || unavailable.has(fid)) return;
    const token = epoch,
      stamp = performance.now();
    // Stream long ambience (especially crowd loops) through the same panner.
    // A compressed 360 KiB stereo clip resampled to 48 kHz can exceed 20 MiB.
    let clip;
    const streamLoop = !!key && (key === 'town' || key.startsWith('emitter-'));
    if (streamLoop) clip = null;
    else if (typeof fid === 'string') clip = await game?.buffers[fid];
    else {
      const old = cache.get(fid);
      if (old) {
        cache.delete(fid);
        cache.set(fid, old);
        clip = old.clip;
      } else {
        if (!pending.has(fid)) {
          if (pending.size >= 5) return;
          pending.set(fid, decode(fid, token));
        }
        clip = await pending.get(fid);
      }
    }
    if (!active || token !== epoch || distance(at, p) >= limit || (!key && performance.now() - stamp > 1100))
      return;
    if (!streamLoop && !clip) {
      if (typeof fid === 'number' && unavailable.size < 128) unavailable.add(fid);
      return;
    }
    if (key && (loops.has(key) || loops.size >= 4)) return;
    if (playing.size >= 14) {
      const victim = [...playing].find((v) => ['step', 'idle', 'bird'].includes(v.event));
      if (!victim) return;
      stop(victim);
    }
    const media = streamLoop ? new Audio() : null;
    const source = media ? ctx.createMediaElementSource(media) : ctx.createBufferSource(),
      pan = ctx.createPanner(),
      gain = ctx.createGain();
    if (!media) {
      source.buffer = clip;
      source.loop = !!key;
    }
    pan.panningModel = 'equalpower';
    pan.distanceModel = 'linear';
    pan.refDistance = ref;
    pan.maxDistance = limit;
    pan.rolloffFactor = 1;
    gain.gain.value = key ? 0 : volume;
    const node = { source, media, pan, gain, at, key, event, fid, volume, limit };
    source.connect(pan);
    if (soundField) {
      node.filter = ctx.createBiquadFilter();
      node.filter.Q.value = -3;
      pan.connect(node.filter).connect(gain);
      gain.connect(soundField.send);
      soundField.sample(node, true);
    } else pan.connect(gain);
    gain.connect(bus);
    playing.add(node);
    if (key) loops.set(key, node);
    source.onended = () => stop(node);
    locate(node);
    if (media) {
      media.loop = true;
      media.src = urlFor(fid);
      media.play().catch(() => {
        if (playing.has(node)) {
          if (unavailable.size < 128) unavailable.add(fid);
          stop(node);
        }
      });
    } else source.start();
    history.push({ event, fid, x: at.x, y: at.y, z: at.z });
    if (history.length > 30) history.shift();
    if (game && tag) {
      game.played.push(tag);
      if (game.played.length > 20) game.played.shift();
    }
  }
  function state(a) {
    let st = states.get(a);
    if (!st)
      states.set(a, (st = { idle: performance.now() + 2500 + Math.random() * 8500, step: 0, near: false }));
    return st;
  }
  async function cue(a, event, fallback) {
    if (!a || !active || !position(a)) return;
    if (preview) for (const node of playing) stop(node);
    const st = state(a),
      now = performance.now();
    if (now < (st['next' + event] ?? 0)) return;
    st['next' + event] = now + (event === 'hurt' ? 550 : event === 'attack' ? 320 : 800);
    const token = epoch,
      key = code(a);
    const at = position(a);
    const serial = (st.serial = (st.serial ?? 0) + 1);
    const profile = profiles.get(key) ?? (await voices([key], !!game))[0];
    if (token !== epoch || !active || st.serial !== serial) return;
    let fid = pick(profile?.[event]);
    if (!fid && (event === 'greet' || event === 'bye')) {
      const example = game ? soundIDs?.[a.job?.voice ?? a.kind] : a.voice;
      if (Number.isInteger(example)) {
        const [speaker] = await voices(['v' + example], !!game);
        if (token !== epoch || st.serial !== serial) return;
        fid = pick(speaker?.[event]);
      }
    }
    if (!fid && event === 'bye' && (a.isNPC || a.voice) && !a.hostile) {
      const female = /townswoman|mageCoach|merchant|falconer|baker/.test(a.job?.voice ?? a.kind);
      const [generic] = await voices([female ? 'd1295' : 'd1291'], !!game);
      if (token !== epoch || st.serial !== serial) return;
      fid = pick(generic?.bye);
    }
    if (event === 'death' || event === 'bye')
      for (const node of playing) if (node.at === at && !node.key) stop(node);
    return play(fid || fallback, at, event, volumes[event] ?? 0.55, 4, preview ? 50 : 29, null, fallback);
  }
  function inspect(actor, now, range, keys) {
    const at = position(actor),
      key = code(actor);
    if (!at || !key || actor.dead || actor.mesh?.visible === false || actor.rig?.mesh.visible === false)
      return;
    const dist = distance(at, p);
    if (dist > range) return;
    keys.push(key);
    const st = state(actor),
      profile = profiles.get(key);
    if (!profile) return;
    if (!game && !actor.hostile && !actor.critter && actor.type !== 8 && (!actor.guid || actor.type === 7)) {
      if (dist < 5.8 && !st.near && now > voiceAt && actor.seen !== false && (profile.greet || actor.voice)) {
        st.near = true;
        voiceAt = now + 4500;
        cue(actor, 'greet', actor.voice);
      } else if (dist > 9 && st.near) {
        st.near = false;
        if (now > voiceAt - 2600) {
          cue(actor, 'bye');
          voiceAt = now + 2000;
        }
      }
    }
    const rig = actor.rig ?? actor;
    const motion = rig.animation;
    const moving = [4, 5, 13].includes(motion) || actor.moving;
    if (moving && dist < 16 && now >= st.step) {
      const kind = footing?.(at) ?? 'stone';
      const fid = pick(profile[kind] ?? profile.dirt);
      if (fid) play(fid, at, 'step', 0.22, 1, 16);
      st.step = now + (motion === 5 ? 320 : 510);
    } else if (!moving && motion === 0 && now >= st.idle && now > idleAt && profile.idle) {
      idleAt = now + 3000;
      st.idle = now + 13000 + Math.random() * 14000;
      cue(actor, 'idle');
    }
  }
  function tileSounds(tile) {
    const entry = { abort: new AbortController(), points: [] };
    tiles.set(tile, entry);
    const url = game
      ? '/data/sites-' + tile.col + '-' + tile.row + '.json'
      : '/api/sites?wdt=' + wdt + '&col=' + tile.col + '&row=' + tile.row;
    fetch(url, { signal: entry.abort.signal })
      .then((r) => (r.ok ? r.json() : []))
      .then((points) => {
        if (!entry.abort.signal.aborted) entry.points.push(...points);
      })
      .catch(() => {});
  }
  function footsteps(now, onFoot, keys) {
    const moved = lastFoot ? distance(lastFoot, p) : 0;
    lastFoot ??= p.clone();
    lastFoot.copy(p);
    if (!onFoot || moved < 0.015 || moved > 3.5) {
      stride = 0;
      return;
    }
    // Humanoid DB2 footstep sets. Count actual travelled distance so pushing
    // against a wall, turning in place and teleporting do not play a stride.
    const profile = profiles.get('d1291');
    if (!profile) keys.push('d1291');
    stride += moved;
    if (!profile || stride < (moved > 0.45 ? 1.95 : 1.16) || now < stepAt) return;
    const surface = room === 'inn' ? 'wood' : room === 'mine' ? 'stone' : footing?.(p) ?? 'stone';
    play(pick(profile[surface] ?? profile.stone), p.clone(), 'foot', 0.46, 1, 12);
    stepAt = now + 230;
    stride = 0;
  }
  function surroundings(now, air, indoors) {
    const wanted = new Map();
    function add(key, fid, x, y, z, gain, ref, limit) {
      const at = { x, y, z },
        d = distance(p, at);
      if (d >= limit || d >= (wanted.get(key)?.d ?? Infinity)) return;
      wanted.set(key, { fid, at, gain, ref, limit, d });
    }
    function addSite(point) {
      const id = point[0];
      const key = id === 565519 || id === 566129 ? 'fire' : 'emitter-' + id;
      add(key, ...point);
    }
    const underground = room === 'mine' || !!stream?.instance;
    if (stream) {
      for (const [tile, entry] of tiles)
        if (air >= 65 || underground || stream.active.get(tile.col + ',' + tile.row) !== tile) {
          entry.abort.abort();
          tiles.delete(tile);
        }
      if (stream.instance) {
        for (const point of stream.instance.soundProps ?? []) addSite(point);
      } else if (air < 65)
        for (const tile of stream.active.values())
          for (const point of tile.soundProps ?? []) addSite(point);
      if (!underground && air < 65) {
        for (const tile of stream.active.values()) if (!tiles.has(tile)) tileSounds(tile);
        for (const e of tiles.values()) for (const item of e.points) addSite(item);
        // Sample MH2O on a sparse disk instead of retaining a second water grid.
        for (let i = -4; i <= 4; i++)
          for (let j = -4; j <= 4; j++) {
            const x = p.x + i * 5,
              y = p.y + j * 5;
            const z = stream.height.water(x, y);
            if (Number.isFinite(z) && z >= stream.height(x, y) - 0.35)
              add('water', 538974, x, y, z, 0.25, 1.5, 23);
          }
        if (ambience?.family === 1519 || ambience?.area === 87) {
          const center = ambience.area === 87 ? [-7, 10, 2] : [623, 563, 40];
          add('town', 537423, ...center, 0.18, 3, 40);
        }
        if (!indoors && day && now >= birdAt && [12, 40].includes(ambience?.family)) {
          birdAt = now + 8500 + Math.random() * 12000;
          const a = Math.random() * Math.PI * 2;
          const at = { x: p.x + Math.cos(a) * 12, y: p.y + Math.sin(a) * 12, z: p.z + 5 };
          play(pick([1067029, 1067030, 1067031]), at, 'bird', 0.36, 4, 30);
        }
      }
      const wind = Math.min(0.42, 0.065 + air / 240);
      if (!underground) add('wind', 2843062, p.x + 5, p.y - 8, p.z + 2, wind, 6, 45);
    }
    for (const point of local) addSite(point);
    const near = [...wanted].sort((a, b) => a[1].d - b[1].d).slice(0, 4);
    for (const [k, node] of loops) {
      if (near.some(([id]) => id === k)) node.retire = 0;
      else if (node.retire && now >= node.retire) stop(node);
      else {
        node.volume = 0;
        node.retire ||= now + 550;
      }
    }
    for (const [k, s] of near) {
      const live = loops.get(k);
      if (!live) play(s.fid, s.at, k, s.gain, s.ref, s.limit, k);
      else {
        live.at = s.at;
        live.volume = s.gain;
      }
    }
  }
  function update(camera, point, actors = [], options = {}) {
    if (dead) return;
    cam = camera;
    p = point;
    if (game) {
      bus = game.mixer;
      ctx = bus?.context;
    }
    if (!ctx || ctx.state !== 'running' || !bus.gain.value || !enabled() || document.hidden) {
      if (active) quiet();
      return;
    }
    active = true;
    const now = performance.now();
    if (now < next) return;
    next = now + 90;
    cam?.updateMatrixWorld();
    const keys = [];
    if (!preview) {
      const air = stream ? Math.max(0, p.z - stream.height(p.x, p.y)) : 0;
      soundField ??= acoustics(ctx, bus);
      if (now >= roomAt || options.enclosure) {
        const previousRoom = room;
        room = options.enclosure ?? (air > 85 && options.camera
          ? 'outside' : enclosure(options.world, p, options.fid, options.camera));
        if (room !== previousRoom) windAt = 0;
        roomAt = now + 240;
      }
      soundField.listen(room, options.world, p, options.camera);
      footsteps(now, options.onFoot, keys);
      if (stream && !game) areaSound(ambience?.bed ?? 0);
      if (now >= windAt) {
        windAt = now + 460;
        surroundings(now, air, room !== 'outside');
      }
      for (const group of actors) for (const a of group) inspect(a, now, 26, keys);
      if (keys.length) voices(keys, !!game);
    }
    const fade = Math.min(0.25, (now - (bedTime || now)) / 1000);
    bedTime = now;
    if (bed) {
      const target = 0.19 * (ambience.inn ? 1 : 1 - soundField.mix * 0.76);
      bed.volume += (target - bed.volume) * (1 - Math.exp(-fade / 0.36));
    }
    if (previous) {
      previous.volume = Math.max(0, previous.volume - 0.21 * fade);
      if (previous.volume <= 0) {
        disposeBed(previous);
        previous = null;
      }
    }
    // Oldest probes first, even if the same loops have played for minutes.
    for (const node of [...playing].sort((a, b) => (a.probe ?? 0) - (b.probe ?? 0))) {
      if (distance(p, node.at) > node.limit + 2) {
        stop(node);
        continue;
      }
      locate(node);
      soundField?.sample(node);
    }
  }
  return {
    cue,
    update,
    quiet,
    unlock,
    async audition(actor, event) {
      if (!preview) return;
      unlock();
      if (ctx?.state === 'suspended') await ctx.resume().catch(() => {});
      if (dead) return;
      update(null, actor.pos);
      return cue(actor, event);
    },
    zone(db, area, night, inn = false) {
      day = !night;
      ambience = { family: db.family, area, inn, bed: (night && db.nightAmbience) || db.ambience };
    },
    ambient(area, night, inn) {
      return ambience?.area === area && ambience.inn === inn && day !== night ? ambience.bed : 0;
    },
    get reflectionSend() { return soundField?.wet ? soundField.send : null; },
    get indoorMix() { return soundField?.mix ?? 0; },
    get stats() {
      return {
        active,
        bytes,
        room,
        indoorMix: soundField?.mix ?? 0,
        reflections: !!soundField?.wet,
        sources: [...playing].map(({event,blocked,level,high})=>({event,blocked,level,high})),
        count: playing.size,
        pending: pending.size,
        loops: [...loops.keys()],
        tiles: tiles.size,
        history: history.slice(),
      };
    },
  };
}
