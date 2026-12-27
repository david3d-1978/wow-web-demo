import * as T from '/three/three.module.js';
import { weatherFront } from '/engine/rendering/transitions.js';
import { regionLight } from '/engine/rendering/region.js';
import { regionFor } from './atlas.js';
import { darkness } from '/engine/rendering/materials.js';
import { stormEffects } from '/engine/rendering/sky.js';
import { ambience } from './ambience.js';

const names = { clear: '晴朗', rain: '降雨', storm: '雷雨', snow: '降雪', fog: '浓雾' };
const smooth = T.MathUtils.smoothstep;
const color = (n) => new T.Color(n);
// Local hour, horizon, zenith, direct light, sky bounce, ground bounce.
const keys = [
  [0, 0x293b5a, 0x060d25, 0x99baff, 0xa3bcf2, 0x676586],
  [5, 0x374969, 0x0f173e, 0x96b4fa, 0xa8bff4, 0x706889],
  [6, 0xe09982, 0x525c96, 0xffaa72, 0xffdccd, 0x998790],
  [7.5, 0xffe6ba, 0x659cd8, 0xffcd8b, 0xfff0dc, 0xb3a897],
  [12, 0xd6e4cc, 0x5cacef, 0xffe2ad, 0xfff9ee, 0xb5b2ac],
  [17, 0xffe7c2, 0x639fdb, 0xffd297, 0xfff2df, 0xbbad9c],
  [19, 0xf19769, 0x525796, 0xff9361, 0xffd4bf, 0x9d8292],
  [20, 0x705979, 0x222653, 0xb7bbff, 0xbebfe8, 0x756785],
  [21.5, 0x293b5a, 0x060d25, 0x99baff, 0xa3bcf2, 0x676586],
  [24, 0x293b5a, 0x060d25, 0x99baff, 0xa3bcf2, 0x676586],
].map(([h, ...colors]) => [h, ...colors.map(color)]);
const gray = color(0x8296aa),
  dark = color(0x192235),
  flashColor = color(0xc9dafe),
  stone = color(0x2c2424);
const warm = color(0xffd9a8),
  rock = color(0x887164);
export function forecast(ms, region) {
  // Repeatable per weather front, including after a reload or across the city gate.
  const slot = Math.floor(ms / 720000);
  const n = Math.sin(slot * 12.9898 + (region === 52 ? 79 : 0)) * 43758.5453;
  const roll = n - Math.floor(n);
  return roll < (region === 52 ? 0.05 : 0.115)
    ? 'storm'
    : roll < (region === 52 ? 0.17 : 0.36)
      ? 'rain'
      : 'clear';
}

export function environment({ renderer, world, human, mine, scene, cam, sky, sun, hemi, audio }) {
  const u = sky.material.uniforms;
  const fx = stormEffects(scene, cam);
  const lighting = regionLight(scene, renderer, { game: true });
  const glow = document.getElementById('sceneGlow'),
    grade = document.getElementById('sceneGrade');
  let palette;
  const sound = ambience(audio);
  const fog = scene.fog;
  const weather = weatherFront(),
    volume = document.getElementById('sceneVolume');
  const p = human.mesh.position;
  const local = document.getElementById('useLocalSun'),
    slider = document.getElementById('sunMinutes');
  const choice = document.getElementById('weatherMode'),
    clock = document.getElementById('localClock');
  let sampleAt = 0,
    hour = 0,
    region = 37,
    mode,
    covered = false,
    hall = false,
    area,
    cloud = 0,
    cave = 0;
  let strikeAt = Infinity,
    lastStrike = -Infinity;
  const lightningAllowed = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  const cloudHorizon = new T.Color(),
    sunVector = new T.Vector3();
  choice.onchange = () => {
    sampleAt = 0;
    choice.blur();
  };
  local.onchange = () => {
    slider.disabled = local.checked;
    sampleAt = 0;
  };
  slider.oninput = () => {
    sampleAt = 0;
  };
  function measure(now) {
    const time = new Date();
    if (local.checked) slider.value = time.getHours() * 60 + time.getMinutes();
    const minutes = Number(slider.value);
    hour = minutes / 60 + (local.checked ? time.getSeconds() / 3600 : 0);
    world.musicHour = hour;
    const id = world.stream.area(p.x, p.y);
    if (id) region = regionFor(world.atlas.areas, id);
    const indoors = mine.active || mine.passage.shown;
    const room = !indoors && !human.airborne && !human.flying && id ? world.shelter(p) : null;
    world.inCave = !!room?.cave;
    covered = indoors || !!room?.covered;
    hall = !!room?.hall;
    const next = choice.value === 'auto' ? forecast(time.getTime(), region) : choice.value;
    if (next !== mode) {
      mode = next;
      weather.set(mode);
      strikeAt = mode === 'storm' ? now + 2400 : Infinity;
      if (!sampleAt) lastStrike = -Infinity;
    }
    const night = hour < 6 || hour >= 20;
    const zone = region === 84 ? 'city' : region === 52 ? 'westfall' : 'forest';
    area = mine.active
      ? 'deadmines'
      : mine.passage.shown || world.inCave
        ? 'cave'
        : room && world.innAt(p)
          ? 'inn'
          : zone + (night ? 'Night' : 'Day');
    if (area === 'inn') covered = true;
    const text =
      String(Math.floor(minutes / 60)).padStart(2, '0') +
      ':' +
      String(minutes % 60).padStart(2, '0') +
      ' · ' +
      (area === 'cave' || mine.active ? '地下' : names[mode]);
    if (clock.textContent !== text) clock.textContent = text;
    if (now >= strikeAt) {
      lastStrike = now;
      strikeAt = now + 11000 + Math.random() * 19000;
      if (!indoors && !world.inCave) {
        if (lightningAllowed) fx.strike();
        sound.thunder(now);
      }
    }
    const rain = indoors || world.inCave || !['rain', 'storm'].includes(mode) ? null : mode;
    const bed = !indoors && !world.inCave && world.spatial.ambient(id,night,area==='inn');
    sound.update(now, area, rain, covered, bed && world.ambientIDs && bed!==world.ambientIDs[area]?bed:null);
    if (!indoors) palette = lighting.sample(p, now, hour, cloud, grade.checked);
    sampleAt = now + 220;
  }
  function update(dt, now) {
    if (now >= sampleAt) measure(now);
    const below = mine.active || mine.passage.shown || world.inCave;
    const front = weather.advance(dt);
    cloud = front.cloud;
    cave += ((world.inCave ? 1 : 0) - cave) * (1 - Math.exp(-dt * 4.5));
    const light = smooth(hour, 5, 7.7) * (1 - smooth(hour, 17.3, 20.9));
    darkness.value = below ? 1 : 1 - light * (1 - 0.42 * cloud);
    const flash =
      lightningAllowed && mode === 'storm' && !below && !covered ? Math.exp(-(now - lastStrike) / 170) : 0;
    fx.update(
      now,
      covered || below ? 0 : front.rain,
      flash,
      human.airborne || human.flying ? p.z - 18 : p.z,
      covered || below ? 0 : front.snow,
    );
    if (scene.fog !== fog) {
      // The instance and Moonbrook passage manage their own fog and visibility.
      sun.position.copy(sun.target.position).add(sunVector.set(12, 32, 68));
      sun.intensity = 0.18;
      hemi.intensity = 1.22;
      sun.color.copy(warm);
      hemi.color.copy(warm);
      hemi.groundColor.copy(rock);
      lighting.update(cam, sky, fog, now, true);
      return;
    }
    const i = keys.findIndex((k) => k[0] > hour);
    const a = keys[i - 1],
      b = keys[i],
      t = smooth(hour, a[0], b[0]);
    const angle =
      Math.PI * (hour < 6 ? (hour - 6) / 11 : hour <= 19 ? (hour - 6) / 13 : 1 + (hour - 19) / 11);
    u.sunDir.value.set(0.32, -Math.cos(angle), Math.sin(angle)).normalize();
    u.moonDir.value.set(-0.38, Math.cos(angle), -Math.sin(angle)).normalize();
    sunVector
      .copy(u.sunDir.value)
      .multiplyScalar(light)
      .addScaledVector(u.moonDir.value, 1 - light);
    sunVector.z = Math.max(0.28, sunVector.z);
    sun.position.copy(sun.target.position).addScaledVector(sunVector.normalize(), 76);
    cloudHorizon.copy(dark).lerp(gray, light);
    u.horizon.value
      .copy(a[1])
      .lerp(b[1], t)
      .lerp(cloudHorizon, cloud * 0.92)
      .lerp(flashColor, flash * 0.27)
      .lerp(stone, cave);
    u.zenith.value.copy(a[2]).lerp(b[2], t).lerp(cloudHorizon.multiplyScalar(0.51), cloud).lerp(stone, cave);
    u.wind.value = now * 0.000026;
    u.daylight.value = light;
    u.overcast.value = cloud;
    u.flash.value = flash;
    if (palette && !below) {
      u.horizon.value.lerp(palette[5], 0.76 * (1 - cloud * 0.44));
      u.zenith.value.lerp(palette[3], 0.82 * (1 - cloud * 0.58));
    }
    fog.color.copy(u.horizon.value);
    scene.background.copy(fog.color);
    const altitude = world.horizon.level;
    const clarity = (0.66 + 0.34 * light) * (1 - 0.51 * cloud);
    fog.near = T.MathUtils.lerp((100 + 100 * altitude) * clarity, 17, cave);
    fog.far = T.MathUtils.lerp((244 + 530 * altitude) * (0.87 + 0.13 * light) * (1 - 0.39 * cloud), 79, cave);
    if (!below) {
      fog.near *= 1 - 0.78 * front.mist;
      fog.far *= 1 - 0.58 * front.mist;
    }
    sun.color
      .copy(a[3])
      .lerp(b[3], t)
      .lerp(flashColor, cloud * 0.44 + flash * 0.45);
    sun.intensity = (0.55 + 1.7 * light) * (1 - 0.78 * cloud) * (1 - 0.96 * cave) + flash * 1.65;
    hemi.color
      .copy(a[4])
      .lerp(b[4], t)
      .lerp(flashColor, cloud * 0.4)
      .lerp(warm, cave);
    hemi.groundColor.copy(a[5]).lerp(b[5], t).lerp(rock, cave);
    if (palette && !below) {
      sun.color.lerp(palette[1], 0.64);
      hemi.color.lerp(palette[2], 0.52);
      hemi.groundColor.lerp(palette[6], 0.48);
      if (palette[7] > 10) fog.far = Math.max(fog.near + 12, Math.min(fog.far, palette[7] * (1 + altitude)));
    }
    lighting.update(cam, sky, fog, now, below, front.mist, volume.checked);
    hemi.intensity = T.MathUtils.lerp((0.98 + 0.87 * light) * (1 - 0.19 * cloud) + flash * 1.08, 1.32, cave);
  }
  return {
    update,
    fx,
    draw() {
      lighting.draw(glow.checked, grade.checked);
    },
    get region() {
      return lighting.state;
    },
    sound,
    get state() {
      return { hour, mode, covered, hall, area, cloud, cave, flash: u.flash.value, night: darkness.value };
    },
  };
}
