import { Bilingual, ui, attr, localizedOption } from './language.js';
import { tiersFor, preferredVariant } from '/engine/rendering/raid-sets.js';
// Session-only dressing room. No account, character or game-save writes.
const key = 'casc-dressing-room';
export function travelLink(display) {
  let last;
  try {
    last = JSON.parse(localStorage.getItem('casc-last-view'));
  } catch {}
  return '/maps?ride=' + (Number(display) || 38046) + '#' + (Number(last?.id) || 777832);
}
export function lastMount() {
  try {
    return JSON.parse(sessionStorage.getItem(key))?.mount;
  } catch {
    return null;
  }
}
const $ = (id) => document.getElementById(id);
const kinds = {
  shield: '盾牌',
  sword: '单手剑',
  axe: '单手斧',
  mace: '单手锤',
  greatsword: '双手剑',
  greataxe: '双手斧',
  maul: '双手锤',
  polearm: '长柄武器',
  staff: '法杖',
  wand: '魔杖',
  bow: '弓',
  crossbow: '弩',
};
const mainAllowed = (i) => i.canMain ?? i.slot !== 0;
const offAllowed = (i) => i.canOff ?? (!i.twoHand && i.kind !== 'wand');
export const weaponName = (i) => (i.item ? new Bilingual(i.zh || i.name, i.en || i.name) : i.name);
async function dressingState(db, shared, signal) {
  let saved = {};
  try {
    saved = JSON.parse(sessionStorage.getItem(key)) || {};
  } catch {}
  const state = { race: 'human', sex: 'Male', role: 0, raid: 0, main: '', off: '', helm: true, ...saved };
  // An explicitly shared combination takes precedence over this tab's
  // last selection. Consume it once so reloading keeps subsequent changes.
  const query = new URLSearchParams(location.search);
  if (shared && query.has('raid')) {
    const outfit = db.sets.find((r) => r.id === Number(query.get('raid')));
    state.raid = outfit?.id ?? 0;
    state.role = Number(query.get('role'));
    if (outfit && !(outfit.mask & (1 << state.role))) state.role = Math.log2(outfit.mask & -outfit.mask);
    state.race = query.get('race') || 'human';
    state.sex = query.get('sex') || 'Male';
    state.main = query.get('main') || '';
    state.off = query.get('off') || '';
    state.helm = query.get('helm') !== '0';
    history.replaceState(null, '', location.pathname + location.hash);
  }
  if (!['Male', 'Female'].includes(state.sex) || !Object.hasOwn(db.bodies, state.race + state.sex)) {
    state.race = 'human';
    state.sex = 'Male';
  }
  if (!Number.isInteger(state.role) || !db.classes[state.role]) state.role = 0;
  if (!db.sets.some((r) => r.id === state.raid && r.mask & (1 << state.role))) state.raid = 0;
  const weapons = new Map(db.weapons.map((item) => [item.id, item]));
  // Only the two selected IDs travel between pages. Re-resolve shared
  // links against this installation instead of trusting file IDs in the URL.
  const requested = [state.main, state.off].filter((id) => /^w\d+-\d+$/.test(id));
  if (requested.length) {
    const response = await fetch('/api/weapons?keys=' + requested.join(','), { signal });
    if (response.ok)
      for (const item of (await response.json()).items) if (item.file) weapons.set(item.id, item);
  }
  signal?.throwIfAborted();
  if (!weapons.has(state.main) || !mainAllowed(weapons.get(state.main))) state.main = '';
  if (!weapons.has(state.off) || !offAllowed(weapons.get(state.off))) state.off = '';
  function look() {
    const main = weapons.get(state.main);
    return {
      raid: state.raid,
      helm: state.helm,
      main,
      off: main?.twoHand ? undefined : weapons.get(state.off),
    };
  }
  return { state, weapons, look };
}

export async function walkingLook(db, signal) {
  const { state, look } = await dressingState(db, false, signal);
  return { fid: db.bodies[state.race + state.sex], ...look() };
}

export async function controlsFor(db, changed, signal) {
  const { state, weapons, look } = await dressingState(db, true, signal);
  const main = $('mainHand'),
    off = $('offHand');
  function populate(field, items, value) {
    field.replaceChildren(localizedOption('无', ''));
    for (const [kind, name] of Object.entries(kinds)) {
      const group = document.createElement('optgroup');
      attr(group, 'label', name);
      for (const item of items) if (item.kind === kind) group.append(localizedOption(item.name, item.id));
      if (group.children.length) field.append(group);
    }
    const selected = weapons.get(value);
    if (selected?.item) field.append(localizedOption(weaponName(selected), value));
    field.value = value;
    if (field.selectedIndex < 0) field.value = '';
  }
  populate(
    main,
    db.weapons.filter((i) => i.slot !== 0),
    state.main,
  );
  populate(
    off,
    db.weapons.filter((i) => !i.twoHand && i.kind !== 'wand'),
    state.off,
  );
  function save(fields = {}) {
    Object.assign(state, fields);
    try {
      sessionStorage.setItem(key, JSON.stringify(state));
    } catch {}
    const suit = $('setsMode'),
      mount = $('mountMode');
    if (!suit.hasAttribute('aria-current'))
      suit.href = '/sets.html' + (state.raid ? '#' + state.raid + '-' + state.role : '');
    if (!mount.hasAttribute('aria-current')) {
      const last = state.mount;
      const href =
        '/collections' +
        (Number.isInteger(last?.id) && Number.isInteger(last?.display)
          ? '#' + last.id + '?mount=' + last.display
          : '');
      mount.href = $('tryRide').href = href;
      ui($('rideTarget'), last?.name || '堕落火鹰');
      $('setMapRide').href = travelLink(last?.display);
    }
  }
  function sync() {
    const two = weapons.get(main.value)?.twoHand;
    off.disabled = !!two;
    if (two) off.value = '';
    ui(off.options[0], two ? '双手武器占用' : '无');
    for (const field of [main, off]) {
      const item = weapons.get(field.value);
      const icon = field.parentElement.querySelector('img');
      icon.hidden = !item?.icon;
      const url = item?.icon ? '/api/texture?mode=thumb&id=' + item.icon : null;
      if (url && icon.getAttribute('src') !== url) icon.src = url;
      attr(
        field,
        'title',
        !item
          ? ''
          : item.item
            ? new Bilingual(
                (item.zh || item.name) + ' · M2 ' + item.file,
                (item.en || item.name) + ' · M2 ' + item.file,
              )
            : kinds[item.kind] + ' · ' + item.name + ' · M2 ' + item.file,
      );
    }
    save({ main: main.value, off: off.value });
    for (const [id, spec] of weapons) {
      if (!spec.item || id === state.main || id === state.off) continue;
      for (const field of [main, off]) field.querySelector('option[value="' + id + '"]')?.remove();
      weapons.delete(id);
    }
  }
  sync();
  main.onchange = off.onchange = () => {
    sync();
    changed();
  };
  return {
    state,
    save,
    look,
    wear(item, hand, notify = true) {
      if (!item.file || !(hand === 'main' ? mainAllowed(item) : offAllowed(item))) return;
      const field = hand === 'main' ? main : off;
      if (field === off && weapons.get(main.value)?.twoHand) main.value = '';
      // Never grow a drop-down (or the metadata map) with the full journal.
      for (const opt of field.querySelectorAll('option[value^="w"]'))
        if (/^w\d+-\d+$/.test(opt.value)) opt.remove();
      weapons.set(item.id, item);
      field.add(localizedOption(weaponName(item), item.id));
      field.value = item.id;
      sync();
      if (notify) changed();
    },
    share() {
      const url = new URL(location.href);
      for (const name of ['raid', 'role', 'race', 'sex', 'main', 'off'])
        if (state[name] || name === 'raid') url.searchParams.set(name, state[name]);
      if (!state.helm) url.searchParams.set('helm', '0');
      return url.href;
    },
    clear() {
      main.value = off.value = '';
      sync();
    },
  };
}

export async function ridingRoom(db, signal) {
  let refresh = () => {},
    groups;
  const kit = await controlsFor(db, () => refresh(), signal);
  const role = $('rideClass'),
    tier = $('rideTier'),
    quality = $('rideQuality'),
    helm = $('rideHelm');
  role.replaceChildren(...db.classes.map((name, i) => localizedOption(name, i)));
  role.value = kit.state.role;
  helm.checked = kit.state.helm;
  function variants(group, preferred) {
    const row = group?.find((r) => r.id === preferred) ?? (group && preferredVariant(group));
    quality.replaceChildren(
      ...(group ? group.map((r) => localizedOption(r.variant, r.id)) : [localizedOption('版本', '')]),
    );
    quality.value = row?.id ?? '';
    quality.disabled = !group || group.length === 1;
    helm.disabled = !group;
    tier.value = row?.tier ?? '';
    kit.save({ role: Number(role.value), raid: row?.id || 0, helm: helm.checked });
  }
  function fill(initial) {
    const last = tier.value;
    groups = tiersFor(db, Number(role.value));
    tier.replaceChildren(
      localizedOption('不穿套装', ''),
      ...groups.map((group) => {
        const row = preferredVariant(group);
        return localizedOption('T' + row.tier + ' · ' + row.name, row.tier);
      }),
    );
    const group = initial
      ? groups.find((g) => g.some((x) => x.id === kit.state.raid))
      : (groups.find((g) => g[0].tier === Number(last)) ?? groups[0]);
    variants(group, initial ? kit.state.raid : 0);
  }
  fill(true);
  role.onchange = () => {
    fill(false);
    refresh('suit');
  };
  tier.onchange = () => {
    variants(groups.find((g) => g[0].tier === Number(tier.value)));
    refresh('suit');
  };
  quality.onchange = () => {
    kit.save({ raid: Number(quality.value) });
    refresh('suit');
  };
  helm.onchange = () => {
    kit.save({ helm: helm.checked });
    refresh('suit');
  };
  $('clearLook').onclick = () => {
    helm.checked = true;
    kit.clear();
    variants(null);
    refresh();
  };
  $('rideRace').value = kit.state.race;
  $('rideSex').value = kit.state.sex;
  return {
    ...kit,
    bind(fn) {
      refresh = fn;
    },
  };
}
