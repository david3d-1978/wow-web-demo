import { tiersFor, preferredVariant, classLabel } from '/engine/rendering/raid-sets.js';
import * as T from '/three/three.module.js';
import { classes, raceName } from './classes.js';

const $ = (id) => document.getElementById(id);
const sources = ['熔火之心', '黑翼之巢', '纳克萨玛斯', '卡拉赞等三个团本', '毒蛇神殿 · 风暴要塞'];
const focusHeight = {
  head: 1.85,
  shoulder: 1.65,
  chest: 1.43,
  wrist: 1.06,
  hands: 0.94,
  waist: 1.06,
  legs: 0.73,
  feet: 0.34,
};
const slots = ['head', 'shoulder', 'chest', 'wrist', 'hands', 'waist', 'legs', 'feet', 'ring'];
const five = ['head', 'shoulder', 'chest', 'hands', 'legs'];

export function wardrobe(world, human, equipment, audio) {
  const stage = $('wardrobeStage'),
    canvas = $('horseView'),
    stable = canvas.parentElement;
  const sets = world.equipment.raidSets[human.role];
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(31, 500 / 352, 0.03, 15);
  camera.up.set(0, 0, 1);
  const key = new T.DirectionalLight(0xffecd4, 2.04);
  const rim = new T.DirectionalLight(0x9dc6ff, 2.5);
  key.position.set(4, -2, 4);
  rim.position.set(-3, 1, 2);
  scene.add(key, rim, new T.AmbientLight(0xfff1e5, 1.65));
  const shadow = new T.Mesh(
    new T.CircleGeometry(1, 48),
    new T.MeshBasicMaterial({ color: 0x100903, transparent: true, opacity: 0.55 }),
  );
  shadow.scale.set(0.48, 0.75, 1);
  scene.add(shadow);
  let renderer,
    avatar,
    active,
    controller,
    selected = 1,
    helm = true,
    spin = false,
    angle,
    zoom,
    height,
    drag,
    focus,
    elapsed = 0;
  let known,
    db,
    groups = [],
    catalog = false,
    choice = null;
  let role = { warrior: 0, archer: 2, mage: 7 }[human.role] ?? 0;
  function catalogRows() {
    $('mountCount').textContent = db.classes[role] + ' · ' + groups.length + ' 代';
    $('setList').replaceChildren(
      ...groups.map((group) => {
        const row = preferredVariant(group),
          btn = document.createElement('button'),
          tier = document.createElement('b'),
          desc = document.createElement('span'),
          name = document.createElement('strong'),
          source = document.createElement('small');
        btn.dataset.tier = row.tier;
        tier.textContent = 'T' + row.tier;
        btn.setAttribute('aria-pressed', row.tier === choice?.tier);
        name.textContent = row.tier === choice?.tier ? choice.name : row.name;
        source.textContent = row.source + ' · ' + group.length + ' 款';
        btn.title = name.textContent;
        desc.append(name, source);
        btn.append(tier, desc);
        btn.onclick = () => select(row);
        return btn;
      }),
    );
    const current = groups.find((g) => g[0].tier === choice.tier);
    $('raidVariant').replaceChildren(...current.map((r) => new Option(r.variant, r.id)));
    $('raidVariant').value = choice.id;
    $('setName').textContent = 'T' + choice.tier + ' · ' + choice.name;
    $('setStatus').textContent =
      classLabel(choice, role, db.classes) + ' · ' + choice.variant + ' · 仅试穿';
    $('setParts').replaceChildren();
    $('setDetail').textContent = choice.source;
  }
  function catalogParts(data) {
    const labels = {
      1: 'head',
      3: 'shoulder',
      5: 'chest',
      20: 'chest',
      6: 'waist',
      7: 'legs',
      8: 'feet',
      9: 'wrist',
      10: 'hands',
      16: 'back',
    };
    const text = data.missing.length
      ? '部分资源缺失 · ' + data.missing.join('、')
      : choice.source + ' · 外观 ' + choice.id + ' · 不改变实际装备';
    $('setDetail').textContent = text;
    $('setParts').replaceChildren(
      ...data.pieces.map((p) => {
        const slot = labels[p.slot],
          btn = document.createElement('button'),
          img = new Image();
        const icon = world.equipment.slots[slot]?.[1] ?? world.equipment.slots.chest[1];
        img.onerror = () => {
          img.onerror = null;
          img.src = '/data/ui' + icon + '.webp';
        };
        img.src = '/data/raidicon-' + p.icon + '.webp';
        img.alt = '';
        btn.classList.add('raidPiece');
        btn.dataset.item = p.id;
        btn.append(img, p.label);
        btn.title = p.label + ' · #' + p.id + ' · 展示 ' + p.display;
        if (p.fallback) btn.title += ' · 部分贴图借用同款配色';
        btn.onmouseenter = () => {
          $('setDetail').textContent = btn.title;
        };
        btn.onmouseleave = () => {
          $('setDetail').textContent = text;
        };
        btn.onclick = () => {
          const closeUp = focus !== slot;
          reset();
          if (closeUp) {
            focus = slot;
            zoom = 1.7;
            angle = slot === 'back' ? Math.PI : 0.38;
            btn.setAttribute('aria-pressed', true);
          }
        };
        return btn;
      }),
    );
  }
  function browseClass() {
    groups = tiersFor(db, role);
    const group = groups.find((a) => a[0].tier === choice?.tier) ?? groups[0];
    select(preferredVariant(group));
    $('setList').querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' });
  }
  $('raidClass').onchange = () => {
    role = Number($('raidClass').value);
    browseClass();
  };
  $('raidVariant').onchange = () => select(db.sets.find((r) => r.id === Number($('raidVariant').value)));
  $('raidToggle').onclick = async () => {
    if (!db) {
      $('raidToggle').disabled = true;
      try {
        const response = await fetch('/data/raids.json');
        if (!response.ok) throw Error('图鉴不可用');
        db = await response.json();
        $('raidClass').replaceChildren(...db.classes.map((c, i) => new Option(c, i)));
        $('raidClass').value = role;
      } catch {
        $('setDetail').textContent = '暂时无法读取套装图鉴，请重试';
        return;
      } finally {
        $('raidToggle').disabled = false;
      }
      if (!avatar) return;
    }
    catalog = !catalog;
    $('raidFilters').hidden = !catalog;
    $('wardrobe').classList.toggle('catalog', catalog);
    $('raidToggle').setAttribute('aria-pressed', catalog);
    $('raidToggle').textContent = catalog ? '我的收藏' : '全职业图鉴';
    if (catalog) browseClass();
    else select(selected);
  };
  function owned(ids) {
    return ids.filter((id) => known.has(id)).length;
  }
  function reset() {
    angle = 0.32;
    zoom = 1;
    focus = null;
    for (const button of $('setParts').children) button.setAttribute('aria-pressed', false);
    spin = false;
    $('spinSet').setAttribute('aria-pressed', false);
  }
  function rows() {
    known = new Set(equipment.state.collectedArmor);
    const total = sets.filter(([, name, ids]) => owned(ids) === ids.length).length;
    $('mountCount').textContent = '已收集　' + total + ' / ' + sets.length;
    $('setClass').textContent = raceName(human.profile.data.appearance) + ' · ' + classes[human.role].title;
    $('setClass').style.color = classes[human.role].color;
    $('setList').replaceChildren(
      ...sets.map(([, name, ids], index) => {
        const tier = index + 1,
          count = owned(ids);
        const button = document.createElement('button');
        button.dataset.tier = tier;
        if (tier === 4) button.title = '卡拉赞、格鲁尔的巢穴、玛瑟里顿的巢穴';
        button.setAttribute('aria-pressed', tier === selected);
        button.classList.toggle('complete', count === ids.length);
        button.innerHTML =
          '<b>T' +
          tier +
          '</b><span><strong>' +
          name +
          '</strong><small>' +
          sources[index] +
          '</small></span><em>' +
          count +
          '/' +
          ids.length +
          '</em>';
        button.onclick = () => {
          if (selected === tier && active) return;
          audio.play('journalOpen');
          select(tier);
        };
        return button;
      }),
    );
  }
  function parts() {
    const [, name, ids] = sets[selected - 1];
    const count = owned(ids);
    $('setName').textContent = name;
    $('setStatus').textContent =
      (count === ids.length ? '已收集' : count ? '部分收集' : '未收集') +
      '　·　' +
      count +
      ' / ' +
      ids.length;
    const source = selected === 1 ? '6 级悬赏「霍格」奖励' : '暂未开放获取 · 可试穿';
    const summary = () => {
      $('setDetail').textContent = source + (selected >= 4 ? '　｜　搭配的腕、腰、靴不计入套装' : '');
    };
    $('setParts').replaceChildren(
      ...ids.map((id, i) => {
        const slot = (ids.length === 5 ? five : slots)[i];
        const [label, icon] = world.equipment.slots[slot] ?? ['戒指', 136514];
        const piece = Object.values(world.equipment.items).find((it) => it.itemId === id);
        const item = document.createElement('button');
        item.classList.toggle('slotIcon', !piece);
        item.classList.toggle('owned', known.has(id));
        item.dataset.item = id;
        if (slot !== 'ring') item.setAttribute('aria-pressed', focus === slot);
        const desc =
          (piece?.title ?? name + ' · ' + label) +
          '　#' +
          id +
          '　' +
          (known.has(id) ? '已收集' : '未收集') +
          (slot === 'ring' ? ' · 无模型外观' : '');
        item.setAttribute('aria-label', desc);
        item.innerHTML =
          '<img alt="" src="/data/ui' + (piece?.icon ?? icon) + '.webp"><span>' + label + '</span>';
        item.onclick = () => {
          if (slot === 'ring') return;
          const closeUp = slot !== focus;
          reset();
          if (closeUp) {
            if (slot === 'head' && !helm) $('showHelm').click();
            item.setAttribute('aria-pressed', true);
            focus = slot;
            zoom = slot === 'shoulder' ? 1.55 : 2;
            if (slot === 'shoulder' || slot === 'hands' || slot === 'wrist') angle = 0.8;
          }
        };
        item.onfocus = item.onmouseenter = () => {
          $('setDetail').textContent = desc;
        };
        item.onblur = item.onmouseleave = summary;
        return item;
      }),
    );
    summary();
  }
  async function select(tier) {
    controller?.abort();
    const request = (controller = new AbortController());
    active?.dispose();
    active = null;
    if (focus) reset();
    if (catalog) {
      choice = tier;
      catalogRows();
    } else {
      selected = tier;
      rows();
      parts();
    }
    canvas.style.visibility = 'hidden';
    const loading = $('setLoading');
    loading.textContent = '正在试穿…';
    loading.hidden = false;
    try {
      const outfit = await world.openOutfit(human, avatar, tier, request.signal);
      if (request.signal.aborted) {
        outfit.dispose();
        return;
      }
      active = outfit;
      if (catalog) catalogParts(outfit.data);
      active.dress(helm);
      elapsed = 0;
      draw(0);
      loading.hidden = true;
      canvas.style.visibility = '';
    } catch (e) {
      if (request.signal.aborted) return;
      active?.dispose();
      active = null;
      loading.textContent = '暂时无法载入外观，请重新选择套装';
      console.warn('套装试穿', tier, e);
    }
  }
  function draw(dt) {
    avatar.mesh.rotation.z = angle;
    avatar.mixer.update(dt);
    // Leave room for the crest on Wrath and the broad orc shoulder pieces.
    const tall = catalog || (human.role === 'warrior' && (selected === 2 || selected === 5));
    const center = (focusHeight[focus] ?? (tall ? 1.1 : 1.045) + (zoom - 1) * 0.68) * height;
    camera.position.set(((tall ? 5.55 : 5.32) * height) / zoom, 0, center + (0.42 * height) / zoom);
    camera.lookAt(0, 0, center);
    camera.updateMatrixWorld();
    avatar.updateGear(dt, camera);
    active.update(dt, camera);
    renderer.render(scene, camera);
  }
  function open(view) {
    if (avatar) return;
    renderer = view;
    stage.prepend(canvas);
    renderer.setSize(1000, 704, false);
    avatar = human.previewBody();
    avatar.play(0);
    avatar.mixer.update(0.15);
    scene.add(avatar.mesh);
    height = Math.max(0.69, avatar.height / 2.1);
    reset();
    select(catalog ? choice : selected);
  }
  function close() {
    if (!avatar) return;
    controller?.abort();
    active?.dispose();
    active = null;
    avatar.disposePreview();
    avatar = null;
    renderer.setSize(850, 606, false);
    stable.prepend(canvas);
    canvas.style.visibility = '';
    drag = null;
  }
  function update(dt) {
    if (!active) return;
    elapsed += dt;
    if (elapsed < 1 / 40 && !drag) return;
    if (spin) angle += elapsed * 0.72;
    draw(elapsed);
    elapsed = 0;
  }
  stage.onpointerdown = (e) => {
    if (e.target !== canvas) return;
    drag = e.clientX;
    stage.setPointerCapture(e.pointerId);
  };
  stage.onpointermove = (e) => {
    if (drag === null || drag === undefined) return;
    angle += (e.clientX - drag) * 0.014;
    drag = e.clientX;
  };
  stage.onlostpointercapture = () => {
    drag = null;
  };
  stage.onwheel = (e) => {
    e.preventDefault();
    zoom = T.MathUtils.clamp(zoom - e.deltaY * 0.0009, 0.8, 1.92);
  };
  $('showHelm').onclick = () => {
    helm = !helm;
    $('showHelm').setAttribute('aria-pressed', helm);
    active?.dress(helm);
  };
  $('spinSet').onclick = () => {
    spin = !spin;
    $('spinSet').setAttribute('aria-pressed', spin);
  };
  $('resetSet').onclick = reset;
  return {
    open,
    close,
    update,
    get active() {
      return !!avatar;
    },
    get outfit() {
      return active;
    },
  };
}
