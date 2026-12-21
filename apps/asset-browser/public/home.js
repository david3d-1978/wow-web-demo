import { ui, attr } from './language.js';
// Bookmarks created before the landing page still address FileDataIDs.
function legacyLink() {
  if (!/^#\d+(?:\?|$)/.test(location.hash)) return false;
  const destination = location.hash.includes('?mount=') ? '/collections' : '/resources';
  location.replace(destination + location.hash);
  return true;
}
addEventListener('hashchange', legacyLink);
if (!legacyLink()) home();
function home() {
  const $ = (s) => document.querySelector(s);
  const load = (img, id) => {
    img.src = '/api/texture?mode=cover&id=' + id;
    return img.decode();
  };
  // Keep the default cover eager. Other panoramas are fetched only on request.
  const slides = [8195041, 5899485, 5344997];
  const buttons = [...$('#slides').children];
  let requested = 0;
  async function cover(index) {
    requested = index;
    let image = $('#panorama [data-index="' + index + '"]');
    if (!image) {
      image = new Image();
      image.alt = '';
      image.dataset.index = index;
      image.fetchPriority = 'high';
      $('#panorama').append(image);
      try {
        await load(image, slides[index]);
      } catch {
        image.remove();
        buttons[index].disabled = true;
        if (requested === index && !$('#panorama .on')) {
          const next = buttons.findIndex((b) => !b.disabled);
          if (next >= 0) cover(next);
        }
        return;
      }
    } else await image.decode().catch(() => {});
    if (requested !== index || !image.naturalWidth) return;
    for (const el of $('#panorama').children) el.classList.toggle('on', el === image);
    buttons.forEach((el, i) => el.setAttribute('aria-pressed', i === index));
  }
  buttons.forEach((el, i) => (el.onclick = () => cover(i)));
  cover(0);
  for (const img of document.querySelectorAll('[data-file]')) {
    load(img, img.dataset.file)
      .then(() => {
        img.parentElement.style.setProperty('--art', 'url("' + img.src + '")');
        img.classList.add('ready');
      })
      .catch(() => img.remove());
  }
  $('#help').onclick = () => $('#guide').showModal();
  fetch('/api/status')
    .then((res) => res.json())
    .then((status) => {
      ui($('#state'), '本机 CASC');
      ui($('#version'), status.version);
      $('.connection').classList.add('online');
      if (status.hasList)
        ui($('#details'), '本机索引 · ' + status.names.toLocaleString('zh-CN') + ' 条文件路径');
    })
    .catch(() => ui($('#state'), '连接失败'));
  const motion = $('#motion');
  function enable(on) {
    document.body.classList.toggle('still', !on);
    motion.setAttribute('aria-pressed', on);
    attr(motion, 'title', on ? '关闭动态效果' : '开启动态效果');
  }
  let on = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  try {
    on = JSON.parse(localStorage.getItem('casc-motion')) ?? on;
  } catch {}
  enable(on);
  motion.onclick = () => {
    on = !on;
    enable(on);
    try {
      localStorage.setItem('casc-motion', JSON.stringify(on));
    } catch {}
  };
  for (let i = 0; i < 44; i++) {
    const dot = document.createElement('i');
    const rand = Math.random;
    dot.style.cssText =
      'left:' +
      rand() * 99 +
      '%;top:' +
      (19 + rand() * 63) +
      '%;--r:' +
      (1 + rand() * 2) +
      'px;--t:' +
      (6 + rand() * 9) +
      's;--d:-' +
      rand() * 15 +
      's';
    $('#motes').append(dot);
  }
  for (const card of document.querySelectorAll('nav a')) {
    card.onpointermove = (e) => {
      if (!on || e.pointerType === 'touch') return;
      const box = card.getBoundingClientRect();
      card.style.setProperty('--x', e.clientX - box.left + 'px');
      card.style.setProperty('--y', e.clientY - box.top + 'px');
    };
  }
}
