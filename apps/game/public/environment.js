import * as T from '/three/three.module.js';
import { regionFor } from './atlas.js';
import { darkness } from '/engine/rendering/materials.js';
import { stormEffects } from './sky.js';
import { ambience } from './ambience.js';

const names = { clear: '晴朗', rain: '降雨', storm: '雷雨' };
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

export function environment({ world, human, mine, scene, cam, sky, sun, hemi, audio }) {
  const u = sky.material.uniforms;
  const fx = stormEffects(scene, cam);
  const sound = ambience(audio);
  const fog = scene.fog;
  const p = human.mesh.position;
  const choice = document.getElementById('weatherMode'),
    clock = document.getElementById('localClock');
  let sampleAt = 0,
    hour = 0,
    region = 37,
    mode,
    covered = false,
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
  function measure(now) {
    const time = new Date();
    hour = time.getHours() + time.getMinutes() / 60 + time.getSeconds() / 3600;
    const id = world.stream.area(p.x, p.y);
    if (id) region = regionFor(world.atlas.areas, id);
    const indoors = mine.active || mine.passage.shown;
    const room = !indoors && !human.airborne && !human.flying && id ? world.shelter(p) : null;
    world.inCave = !!room?.cave;
    covered = indoors || !!room?.covered;
    const next = choice.value === 'auto' ? forecast(time.getTime(), region) : choice.value;
    if (next !== mode) {
      mode = next;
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
      time.toTimeString().slice(0, 5) + ' · ' + (area === 'cave' || mine.active ? '地下' : names[mode]);
    if (clock.textContent !== text) clock.textContent = text;
    if (now >= strikeAt) {
      lastStrike = now;
      strikeAt = now + 11000 + Math.random() * 19000;
      if (!indoors && !world.inCave) {
        if (lightningAllowed) fx.strike();
        sound.thunder(now);
      }
    }
    const rain = indoors || world.inCave || mode === 'clear' ? null : mode;
    sound.update(now, area, rain, covered);
    sampleAt = now + 220;
  }
  function update(dt, now) {
    if (now >= sampleAt) measure(now);
    const below = mine.active || mine.passage.shown || world.inCave;
    const target = mode === 'clear' ? 0 : mode === 'storm' ? 1 : 0.64;
    cloud += (target - cloud) * (1 - Math.exp(-dt * 0.86));
    cave += ((world.inCave ? 1 : 0) - cave) * (1 - Math.exp(-dt * 4.5));
    const light = smooth(hour, 5, 7.7) * (1 - smooth(hour, 17.3, 20.9));
    darkness.value = below ? 1 : 1 - light * (1 - 0.42 * cloud);
    const flash =
      lightningAllowed && mode === 'storm' && !below && !covered ? Math.exp(-(now - lastStrike) / 170) : 0;
    fx.update(now, covered || below ? 0 : cloud, flash, human.airborne || human.flying ? p.z - 18 : p.z);
    if (scene.fog !== fog) {
      // The instance and Moonbrook passage manage their own fog and visibility.
      sun.position.copy(sun.target.position).add(sunVector.set(12, 32, 68));
      sun.intensity = 0.18;
      hemi.intensity = 1.22;
      sun.color.copy(warm);
      hemi.color.copy(warm);
      hemi.groundColor.copy(rock);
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
    u.zenith.value
      .copy(a[2])
      .lerp(b[2], t)
      .lerp(cloudHorizon.multiplyScalar(0.51), cloud)
      .lerp(stone, cave);
    u.wind.value = now * 0.000026;
    u.daylight.value = light;
    u.overcast.value = cloud;
    u.flash.value = flash;
    fog.color.copy(u.horizon.value);
    scene.background.copy(fog.color);
    const altitude = world.horizon.level;
    const clarity = (0.66 + 0.34 * light) * (1 - 0.51 * cloud);
    fog.near = T.MathUtils.lerp((100 + 100 * altitude) * clarity, 17, cave);
    fog.far = T.MathUtils.lerp(
      (244 + 530 * altitude) * (0.87 + 0.13 * light) * (1 - 0.39 * cloud),
      79,
      cave,
    );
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
    hemi.intensity = T.MathUtils.lerp(
      (0.98 + 0.87 * light) * (1 - 0.19 * cloud) + flash * 1.08,
      1.32,
      cave,
    );
  }
  return {
    update,
    fx,
    sound,
    get state() {
      return { hour, mode, covered, area, cloud, cave, flash: u.flash.value, night: darkness.value };
    },
  };
}
