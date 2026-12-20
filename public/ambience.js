// The two loop channels use the same gain and unlock policy as combat sounds.
// Only active loops and the short tail of the previous area are kept decoded.
export function ambience(audio) {
  const area = {},
    weather = {};
  let thunderAt = Infinity,
    bolt = 0;
  async function load(key, bus, signal) {
    const response = await fetch('/data/amb-' + key + '.ogg', { signal, cache: 'no-store' });
    if (!response.ok) throw Error(key);
    const buffer = await bus.context.decodeAudioData(await response.arrayBuffer());
    const source = bus.context.createBufferSource();
    source.buffer = buffer;
    const gain = bus.context.createGain();
    source.connect(gain).connect(bus);
    return { source, gain: gain.gain };
  }
  async function change(slot, key, volume, bus) {
    if (slot.key === key) {
      if (slot.clip && slot.volume !== volume) {
        slot.clip.gain.setTargetAtTime(volume, bus.context.currentTime, 0.4);
        slot.volume = volume;
      }
      return;
    }
    slot.controller?.abort();
    const controller = (slot.controller = new AbortController());
    slot.key = key;
    try {
      const clip = key ? await load(key, bus, controller.signal) : null;
      if (controller.signal.aborted) return;
      const now = bus.context.currentTime;
      if (slot.clip) {
        slot.clip.gain.setTargetAtTime(0, now, 0.32);
        slot.clip.source.stop(now + 1.6);
      }
      slot.clip = clip;
      slot.volume = volume;
      if (!clip) return;
      clip.source.loop = true;
      clip.gain.value = 0;
      clip.gain.setTargetAtTime(volume, now, 0.5);
      clip.source.start();
    } catch {
      // Leave a missing optional ambience silent until the zone changes.
      if (!controller.signal.aborted && slot.clip) {
        slot.clip.source.stop();
        slot.clip = null;
      }
    }
  }
  const clear = () => {
    thunderAt = Infinity;
    for (const slot of [area, weather]) {
      slot.controller?.abort();
      slot.clip?.source.stop();
      slot.clip = null;
      slot.key = null;
    }
  };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clear();
  });
  function update(now, zone, rain, sheltered) {
    const bus = audio.mixer;
    if (!bus || bus.context.state !== 'running' || document.hidden) return;
    if (!bus.gain.value) {
      clear();
      return;
    }
    change(area, zone, sheltered && zone !== 'inn' ? 0.32 : 0.51, bus);
    change(weather, rain, sheltered ? 0.12 : 0.43, bus);
    if (!rain) thunderAt = Infinity;
    if (now >= thunderAt) {
      thunderAt = Infinity;
      load('thunder' + (1 + (bolt++ % 3)), bus)
        .then(({ source, gain }) => {
          if (!weather.key || document.hidden) return;
          gain.value = sheltered ? 0.27 : 0.69;
          source.start();
        })
        .catch(() => {});
    }
  }
  return {
    update,
    area,
    weather,
    thunder(now) {
      thunderAt = now + 900 + Math.random() * 1700;
    },
  };
}
