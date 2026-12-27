import { locationMusic, worldMusic } from '/engine/animation/world-music.js';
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
  return worldMusic({
    sample() {
      const hour = world.musicHour ?? new Date().getHours();
      const zone = musicZone(world, human, mine, hour);
      if (!zone) return null;
      if (['deadmines', 'tunnel', 'cave'].includes(zone)) return { zone, key: zone };
      const here = locationMusic(
        world.stream,
        world,
        human.mesh.position,
        human.airborne || human.flying,
        hour,
      );
      return here && { ...here, zone, key: zone + '-' + here.key };
    },
    async resolve({ zone, area, root, group, inn, night }, signal) {
      const fallback = world.music?.[zone === 'cave' ? 'tunnel' : zone] ?? [];
      if (!area) return { zone, list: fallback };
      try {
        const r = await fetch(
          '/data/zone-music-' + [area, root, group, zone === 'inn' ? 1 : inn].join('-') + '.json',
          { signal },
        );
        if (!r.ok) throw Error(r.status);
        const db = await r.json();
        if (!signal.aborted) world.spatial.zone(db,area,night,zone==='inn');
        let list = night && db.night.length ? db.night : db.day;
        if (zone === 'stormwind' && db.zone === 13) list = [...new Set([53211, 53205, ...list])];
        return { zone, list: list.length ? list : fallback };
      } catch {
        return { zone, list: fallback };
      }
    },
    url: (id) => '/data/music-' + id + '.mp3',
    saved: equipment.state.music,
    persist(value) {
      equipment.state.music = value;
      equipment.persist();
    },
    paintUI(button, label, slider, enabled, zone, blocked) {
      button.textContent = enabled ? '音乐开' : '音乐关';
      label.textContent = enabled && blocked ? '点击画面播放' : (titles[zone] ?? '背景音乐');
      slider.title = '音乐音量 ' + slider.value + '%';
    },
    notice,
  });
}
