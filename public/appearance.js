import { races, lookKey, lookSizes } from './classes.js';
const $ = (id) => document.getElementById(id);
const labels = { skin: '肤色', face: '脸型', hair: '发型', color: '发色', feature: '胡须' };
const traits = Object.entries(lookSizes).map(([key, count]) => [key, labels[key], count]);
function extraName({ race, sex }) {
  if (race === 'undead') return '面部特征';
  if (sex === 'male') return '胡须';
  return race === 'nightElf' ? '面纹' : '饰品';
}
export function raceIcon(race, sex) {
  const [, col, row] = races[race];
  return (
    '<i class="racePortrait" style="background-position:' +
    (col * 100) / 7 +
    '% ' +
    ((row + (sex === 'female' ? 2 : 0)) * 100) / 3 +
    '%"></i>'
  );
}

export function appearanceControls(world, options, preview, zoom) {
  for (const race of Object.keys(races)) {
    const el = document.createElement('button');
    el.type = 'button';
    el.dataset.race = race;
    $('raceList').append(el);
  }
  for (const el of document.querySelectorAll('#raceList button,.traits button')) {
    const k = el.dataset.race ? 'race' : 'sex';
    el.onclick = () => {
      if (options[k] === el.dataset[k]) return;
      options[k] = el.dataset[k];
      render();
      preview();
    };
  }
  function adjust(k, index) {
    options.look[k] = index;
    if (k === 'face' || k === 'feature') zoom(true);
    render();
    preview();
  }
  for (const [k, label, count] of traits) {
    const row = document.createElement('div');
    row.className = 'feature';
    row.dataset.feature = k;
    row.innerHTML =
      '<h3>' +
      label +
      '</h3><div class="cycle"><button type="button">‹</button><span></span><button type="button">›</button></div>';
    const center = row.querySelector('span');
    if (k === 'skin' || k === 'color') {
      center.className = 'swatches';
      for (let i = 0; i < count; i++) {
        const button = document.createElement('button');
        button.type = 'button';
        button.setAttribute('aria-label', label + ' ' + (i + 1));
        button.onclick = () => adjust(k, i);
        center.append(button);
      }
    }
    row.querySelector('.cycle').firstChild.onclick = () => adjust(k, (options.look[k] + count - 1) % count);
    row.querySelector('.cycle').lastChild.onclick = () => adjust(k, (options.look[k] + 1) % count);
    $('features').append(row);
  }
  $('randomLook').onclick = () => {
    for (const [k, , count] of traits) options.look[k] = Math.floor(Math.random() * count);
    render();
    preview();
  };
  function render() {
    const palette = world.palettes[lookKey(options)];
    for (const el of $('raceList').children) {
      const r = el.dataset.race;
      el.setAttribute('aria-pressed', String(r === options.race));
      el.innerHTML = raceIcon(r, options.sex) + races[r][0];
    }
    for (const el of document.querySelectorAll('.traits button'))
      el.setAttribute('aria-pressed', String(el.dataset.sex === options.sex));
    for (const [k, title, count] of traits) {
      const row = document.querySelector('[data-feature=' + k + ']'),
        index = options.look[k],
        label = k === 'feature' ? extraName(options) : title;
      const cycle = row.querySelector('.cycle');
      row.querySelector('h3').textContent = label;
      cycle.firstChild.setAttribute('aria-label', '上一个' + label);
      cycle.lastChild.setAttribute('aria-label', '下一个' + label);
      const center = cycle.querySelector('span');
      if (center.classList.contains('swatches')) {
        for (const [i, el] of Array.from(center.children).entries()) {
          el.style.backgroundColor = palette[k === 'skin' ? 0 : 1][i];
          el.setAttribute('aria-pressed', String(index === i));
        }
      } else
        center.textContent = String(index + 1).padStart(2, '0') + '  /  ' + String(count).padStart(2, '0');
    }
  }
  render();
}

// Audio starts on a user gesture. The game has a separate effects bus.
export function lobbyAudio(root) {
  const button = $('lobbyMusic');
  let enabled = true,
    started = false;
  const music = new Audio();
  music.loop = true;
  music.volume = 0.22;
  const clips = {};
  function start() {
    if (!enabled || started) return;
    started = true;
    music.src = '/data/lobby.mp3';
    music.play().catch(() => {
      started = false;
    });
  }
  function play(id) {
    if (!enabled) return;
    const sound = (clips[id] ??= new Audio('/data/' + id + '.ogg'));
    sound.volume = 0.48;
    sound.currentTime = 0;
    sound.play().catch(() => {});
  }
  root.addEventListener('pointerdown', (e) => {
    if (!button.contains(e.target)) start();
  });
  root.addEventListener('keydown', start);
  root.addEventListener(
    'click',
    (e) => {
      const el = e.target.closest('button');
      if (!el || el === button) return;
      play(
        el.id === 'createHero'
          ? 'create'
          : el.closest('#heroes,#raceList,#classList')
            ? 'select'
            : 'switch',
      );
    },
    true,
  );
  button.onclick = () => {
    enabled = !enabled;
    button.setAttribute('aria-pressed', String(enabled));
    if (enabled) {
      if (started) music.play().catch(() => {});
      else start();
    } else {
      music.pause();
      for (const sound of Object.values(clips)) sound.pause();
    }
  };
  return () => {
    for (const audio of [music, ...Object.values(clips)]) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
  };
}
