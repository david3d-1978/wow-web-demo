import { characterKeys, classes } from './classes.js';

async function request(input, keepalive = false) {
  const headers = { 'X-Goldshire': '1' };
  if (input) headers['Content-Type'] = 'application/json';
  const response = await fetch('/api/characters', {
    method: input ? 'POST' : 'GET',
    headers,
    body: input ? JSON.stringify(input) : undefined,
    cache: 'no-store',
    keepalive,
    signal: AbortSignal.timeout(10000),
  });
  const payload = await response.json();
  if (!response.ok) throw Object.assign(new Error(payload.error), { status: response.status });
  return payload;
}
export const listHeroes = () => request();
export const createHero = (name, role, race, sex, look) =>
  request({ op: 'create', name, role, race, sex, look });
export const deleteHero = ({ id, name, revision }) => request({ op: 'delete', id, name, revision });

const legacy = { id: 'legacy', name: '人类战士', role: 'warrior' };
function readOld(id) {
  const keys = characterKeys(id);
  const get = (k) => JSON.parse(localStorage.getItem(k));
  return { state: get(keys.save), position: get(keys.location), vitals: get(keys.vitals) };
}

// Only read this project's old keys. New play never updates the imported copy.
export async function migrateHeroes() {
  let rows = [],
    skipped = 0;
  try {
    const raw = localStorage.getItem('goldshire.characters.v1');
    if (raw) {
      try {
        const roster = JSON.parse(raw);
        if (Array.isArray(roster))
          rows = roster.filter(
            (c) =>
              typeof c?.name === 'string' && typeof c.id === 'string' && Object.hasOwn(classes, c.role),
          );
        else skipped++;
      } catch {
        skipped++;
      }
    }
    const ids = new Set(rows.map((c) => c.id));
    const keys = characterKeys('legacy');
    if (!ids.has('legacy') && (localStorage.getItem(keys.save) || localStorage.getItem(keys.location)))
      rows.unshift(legacy);
    // Recover named characters whose roster index was lost.
    for (let i = 0; i < localStorage.length; i++) {
      const id = localStorage.key(i)?.match(/^goldshire\.equipment\.v1\.([a-f0-9]{32})$/)?.[1];
      if (!id || ids.has(id)) continue;
      const role = readOld(id).state?.role;
      if (Object.hasOwn(classes, role)) rows.push({ id, name: '找回的' + classes[role].title, role });
    }
  } catch {
    return '浏览器旧存档不可读，仍可使用服务器角色。';
  }
  let imported = 0;
  for (const { id, name, role } of rows) {
    try {
      const data = readOld(id);
      const result = await request({ op: 'import', id, name, role, data });
      if (result.imported) imported++;
    } catch {
      skipped++;
    }
  }
  return [
    imported ? '已导入 ' + imported + ' 个旧角色，原存档已保留。' : '',
    skipped ? '部分旧存档未导入，原数据已保留。' : '',
  ].join('');
}

export async function openHero(id) {
  const profile = await request({ op: 'open', id });
  const writer = crypto.randomUUID();
  let revision = profile.revision,
    seq = 0,
    pending = null,
    stopped = false,
    timer,
    version = 0;
  let delivered = JSON.stringify(profile.data);
  const status = document.getElementById('saveStatus');
  function warn(message) {
    status.textContent = message;
    status.hidden = !message;
  }
  // Each request is a complete snapshot. A final pagehide write may race a
  // normal one, so the server orders writes by writer/sequence as well.
  async function flush(urgent = false) {
    clearTimeout(timer);
    if (stopped) return false;
    if (pending && !urgent) {
      await pending;
      return flush();
    }
    const encoded = JSON.stringify(profile.data);
    if (!pending && encoded === delivered) return true;
    const current = ++seq;
    const sending = request({ op: 'save', id, writer, seq: current, revision, data: profile.data }, urgent)
      .then((reply) => {
        revision = Math.max(revision, reply.revision);
        if (current >= version) {
          version = current;
          delivered = encoded;
          if (!stopped) warn('');
        }
        return true;
      })
      .catch((error) => {
        if (current < version) return true;
        if (error.status === 409 || error.status === 404 || error.status === 400) {
          stopped = true;
          warn(error.message);
        } else {
          warn('存档尚未写入本地服务器，正在重试，请勿关闭页面');
          timer = setTimeout(() => flush(), 3000);
        }
        return false;
      });
    pending = sending;
    const ok = await sending;
    if (pending === sending) pending = null;
    return ok;
  }
  return {
    ...profile,
    flush,
    write(field, value) {
      profile.data[field] = value;
      clearTimeout(timer);
      timer = setTimeout(() => flush(), 120);
    },
  };
}

// Existing single-hero browser regression fixtures seed these keys on an
// isolated test origin. They must not create a persistent character.
export function fixtureHero() {
  const keys = characterKeys('legacy');
  return {
    ...legacy,
    data: readOld('legacy'),
    flush: async () => true,
    write(field, value) {
      const key = field === 'state' ? keys.save : field === 'position' ? keys.location : keys.vitals;
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(value));
    },
  };
}
