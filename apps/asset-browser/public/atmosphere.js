import * as T from '/three/three.module.js';
import { skyDome, stormEffects } from '/engine/rendering/sky.js';
import { weatherFront } from '/engine/rendering/transitions.js';
import { regionLight } from '/engine/rendering/region.js';
import { darkness } from '/engine/rendering/materials.js';

const $ = (id) => document.getElementById(id);
const presets = ['studio', 'clear'].map((mode) => ({
  mode,
  minutes: 720,
  clock: false,
  glow: mode !== 'studio',
  grade: true,
  volume: true,
}));
export function atmosphere(renderer, scene, sun, hemi, fid, { map = false, edge, course }) {
  const pref = presets[Number(map)];
  const windowSun = $('windowSun');
  let bookmark, previous;
  const button = $('weatherToggle'),
    panel = $('weatherPanel'),
    mode = $('skyMode'),
    slider = $('skyHour'),
    clock = $('skyClock'),
    volume = $('worldVolume'),
    grade = $('worldGrade'),
    bloom = $('worldGlow');
  const controller = new AbortController(),
    { signal } = controller;
  const oldSun = sun.clone(),
    oldHemi = hemi.clone(),
    oldFog = scene.fog,
    oldDark = darkness.value;
  const fog = new T.Fog(0, 90, 260);
  const region = regionLight(scene, renderer, { map, fid });
  const up = new T.Vector3(0, 0, 1),
    ray = new T.Raycaster();
  const cloudTint = new T.Color();
  const weather = weatherFront(),
    anchor = new T.Vector3();
  let lastFrame = 0,
    base,
    walkingDefault = false;
  const flashes = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  let dome,
    fx,
    nextSample = 0,
    nextStrike = 0,
    flashAt = -Infinity;
  let covered = false,
    cloud = 0,
    kind,
    hour,
    light = 1;
  button.hidden = false;
  mode.value = pref.mode;
  clock.checked = pref.clock;
  slider.value = pref.minutes;
  bloom.checked = pref.glow;
  grade.checked = pref.grade;
  volume.checked = pref.volume;
  button.addEventListener(
    'click',
    () => {
      panel.hidden = !panel.hidden;
      button.setAttribute('aria-pressed', String(!panel.hidden));
    },
    { signal },
  );
  function restore() {
    region.reset();
    sun.copy(oldSun);
    hemi.copy(oldHemi);
    if (edge) edge.visible = true;
    darkness.value = oldDark;
    scene.fog = oldFog;
    if (dome) {
      dome.removeFromParent();
      dome.material.uniforms.noiseMap.value.dispose();
      dome.geometry.dispose();
      dome.material.dispose();
      dome = null;
      fx.dispose();
      fx = null;
    }
  }
  function change() {
    pref.mode = mode.value;
    pref.clock = clock.checked;
    pref.glow = bloom.checked;
    pref.grade = grade.checked;
    pref.volume = volume.checked;
    if (!pref.clock) pref.minutes = Number(slider.value);
    clock.disabled = pref.mode === 'studio';
    grade.disabled = volume.disabled = clock.disabled;
    slider.disabled = clock.disabled || pref.clock;
    if (clock.disabled) {
      restore();
      $('skyTime').textContent = $('lightSource').textContent = '';
    }
    nextSample = 0;
  }
  panel.addEventListener('input', change, { signal });
  windowSun.addEventListener(
    'click',
    () => {
      if (!bookmark?.()) return;
      previous ??= { ...pref };
      clock.checked = false;
      slider.value = 495;
      mode.value = 'clear';
      volume.checked = bloom.checked = true;
      change();
      button.click();
    },
    { signal },
  );
  change();
  function sample(camera, walker, wmo, now) {
    const p = camera.position;
    const date = new Date();
    const minutes = pref.clock ? date.getHours() * 60 + date.getMinutes() : pref.minutes;
    if (pref.clock) slider.value = minutes;
    hour = minutes / 60;
    const slot = Math.floor(date.getTime() / 720000);
    const roll = T.MathUtils.euclideanModulo(Math.sin(slot * 12.9898 + (region.id || fid)) * 43758.5453, 1);
    const targetWeather =
      pref.mode === 'auto'
        ? roll < 0.1
          ? 'storm'
          : roll < 0.32
            ? 'rain'
            : roll < 0.42
              ? 'fog'
              : 'clear'
        : pref.mode;
    if (kind !== targetWeather) {
      kind = targetWeather;
      nextStrike = now + 2300;
      flashAt = -Infinity;
    }
    weather.set(kind);
    light = T.MathUtils.smoothstep(hour, 5, 7.7) * (1 - T.MathUtils.smoothstep(hour, 17.3, 20.9));
    darkness.value = 1 - light * (1 - 0.42 * cloud);
    base = region.sample(map ? p : (walker?.position ?? anchor), now, hour, cloud, pref.grade);
    const stamp = String(Math.floor(hour)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0');
    if ($('skyTime').textContent !== stamp) $('skyTime').textContent = stamp;
    const label = region.id ? 'Light ' + region.id : '—';
    if ($('lightSource').textContent !== label) $('lightSource').textContent = label;
    covered = false;
    if (kind !== 'clear' || cloud > 0.01) {
      if (walker)
        covered =
          course.world.cast(ray.ray.origin.copy(walker.position).addScaledVector(up, 1.5), up, 95) < Infinity;
      else if (wmo) {
        ray.ray.origin.copy(p).addScaledVector(up, 80);
        ray.ray.direction.set(0, 0, -1);
        ray.far = 79.8;
        covered = ray.intersectObject(wmo, true).length > 0;
      }
    }
    nextSample = now + 300;
  }
  function update(camera, walker, distance, ground, wmo) {
    if (pref.mode === 'studio') return;
    if (!dome) {
      dome = skyDome();
      scene.add(dome);
      fx = stormEffects(scene, camera);
      if (edge) edge.visible = false;
      scene.fog = fog;
      hemi.position.set(0, 0, 1);
    }
    const now = performance.now();
    if (now >= nextSample) sample(camera, walker, wmo, now);
    const front = weather.advance((now - lastFrame) * 0.001);
    lastFrame = now;
    cloud = front.cloud;
    const p = camera.position,
      u = dome.material.uniforms;
    dome.position.copy(p);
    dome.scale.setScalar((camera.far * 0.94) / 205);
    if (kind === 'storm' && flashes && !covered && now >= nextStrike) {
      fx.strike(camera);
      flashAt = now;
      nextStrike = now + 11000 + Math.random() * 19000;
    }
    const flash = covered ? 0 : Math.exp(-(now - flashAt) / 170);
    fx.update(
      now,
      covered ? 0 : front.rain,
      flash,
      walker?.position.z ?? Math.min(ground ?? p.z - 15, p.z - 1),
      covered ? 0 : front.snow,
    );
    const angle = (Math.PI * (hour - 6)) / 12;
    u.sunDir.value.set(0.32, -Math.cos(angle), Math.sin(angle)).normalize();
    u.moonDir.value.set(-0.38, Math.cos(angle), -Math.sin(angle)).normalize();
    sun.position
      .copy(u.sunDir.value)
      .multiplyScalar(light)
      .addScaledVector(u.moonDir.value, 1 - light);
    sun.position.z = Math.max(0.28, sun.position.z);
    sun.color.copy(base[1]);
    sun.intensity = (1.4 + 1.35 * light) * (1 - 0.74 * cloud) + flash * 2;
    hemi.color.copy(base[2]);
    hemi.groundColor.copy(base[6]).lerp(base[2], 0.45);
    hemi.intensity = 2.45 + flash;
    cloudTint.setRGB(0.3, 0.36, 0.43).multiplyScalar(0.24 + 0.76 * light);
    fog.color
      .copy(base[5])
      .lerp(cloudTint, cloud * 0.62)
      .multiplyScalar(0.57 + 0.43 * light);
    u.horizon.value.copy(fog.color).lerp(base[4], 0.22 * (1 - cloud));
    u.zenith.value.copy(base[3]).lerp(cloudTint, cloud * 0.68);
    u.wind.value = now * 0.000026;
    u.daylight.value = light;
    u.overcast.value = cloud;
    u.flash.value = flash;
    const altitude = map ? Math.max(0, p.z - (ground ?? p.z) - 50) : 0;
    const limit = map ? Math.hypot(258, altitude + 50) : 650;
    const range = base[7] > 10 ? Math.hypot(base[7], altitude) : limit;
    fog.far = Math.max(
      distance * 1.85,
      Math.min(range, limit) * T.MathUtils.lerp(1 - 0.31 * cloud, 0.39, front.mist),
    );
    const start = Math.max(base[8] || 0.32, base[9] / fog.far);
    fog.near = Math.max(
      distance * 0.93,
      fog.far * T.MathUtils.lerp(T.MathUtils.clamp(start, 0.12, 0.55) * (1 - 0.5 * cloud), 0.08, front.mist),
    );
    region.update(camera, dome, fog, now, false, front.mist, pref.volume);
  }
  return {
    update,
    walk(enabled, visit = null) {
      bookmark = visit;
      windowSun.hidden = !bookmark;
      if (!enabled && previous) {
        clock.checked = previous.clock;
        slider.value = previous.minutes;
        mode.value = previous.mode;
        volume.checked = previous.volume;
        bloom.checked = previous.glow;
        grade.checked = previous.grade;
        previous = null;
        change();
      }
      if (enabled && pref.mode === 'studio') {
        walkingDefault = { glow: bloom.checked };
        bloom.checked = true;
        mode.value = 'clear';
        change();
      } else if (!enabled && walkingDefault) {
        bloom.checked = walkingDefault.glow;
        walkingDefault = false;
        if (mode.value === 'clear') {
          mode.value = 'studio';
        }
        change();
      }
    },
    get hour() { return hour ?? new Date().getHours(); },
    get state() {
      return region.state;
    },
    draw() {
      region.draw(pref.glow, pref.grade);
    },
    dispose() {
      windowSun.hidden = true;
      controller.abort();
      restore();
      panel.hidden = button.hidden = true;
      button.setAttribute('aria-pressed', 'false');
    },
  };
}
