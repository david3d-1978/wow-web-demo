// Stream only the song and room loop. Nearby voices use the spatial mixer.
export function tourAudio(sound, fallback, signal) {
  const hour = new Date().getHours();
  const night = hour < 6 || hour >= 18;
  const playlist = night && sound?.nightMusic?.length ? sound.nightMusic : sound?.music;
  const music = playlist?.length ? playlist : (fallback?.music ?? []);
  const ambient = (night && sound?.nightAmbient) || sound?.ambient || fallback?.ambient;
  const button = document.getElementById('tourSound');
  const song = new Audio(),
    room = new Audio();
  const sources = [song, room];
  let index = 0,
    enabled = button.getAttribute('aria-pressed') === 'true',
    blocked = false,
    failures = 0;
  const url = (id) => '/api/audio?id=' + id;
  room.loop = true;
  room.volume = 0.08;
  song.volume = 0.17;
  function paint() {
    button.setAttribute('aria-pressed', String(enabled && !blocked));
  }
  function play(audio) {
    if (!enabled || document.hidden || signal.aborted) return;
    audio.play().catch((e) => {
      if (e.name === 'NotAllowedError' && !signal.aborted) {
        blocked = true;
        paint();
      }
    });
  }
  function sync() {
    if (document.hidden || !enabled) {
      for (const audio of sources) audio.pause();
      return;
    }
    if (music.length) {
      if (!song.src) song.src = url(music[index]);
      play(song);
    }
    if (ambient) {
      if (!room.src) room.src = url(ambient);
      play(room);
    }
  }
  function next() {
    if (signal.aborted || !music.length || !enabled || document.hidden) return;
    index = (index + 1) % music.length;
    song.src = url(music[index]);
    play(song);
  }
  song.onended = () => {
    failures = 0;
    next();
  };
  song.onerror = () => {
    if (++failures < music.length) next();
  };
  button.addEventListener(
    'click',
    () => {
      enabled = blocked || !enabled;
      blocked = false;
      paint();
      sync();
    },
    { signal },
  );
  document.addEventListener('visibilitychange', sync, { signal });
  signal.addEventListener(
    'abort',
    () => {
      song.onended = song.onerror = null;
      for (const audio of sources) {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      }
      blocked = false;
      paint();
    },
    { once: true },
  );
  sync();
  return {
    blend(mix) {
      const volume = 0.08 + 0.2 * mix;
      if (Math.abs(room.volume - volume) > 0.001) room.volume = volume;
    },
    get enabled(){return enabled && !blocked;}
  };
}
