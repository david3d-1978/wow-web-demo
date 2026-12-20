import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { races, lookSizes, defaultLook } from './public/classes.js';

const defaultPath = join(process.env.LOCALAPPDATA || homedir(), 'GoldshireDemo', 'characters.sqlite');
const limit = 256 * 1024;
class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
function check(ok, message = '角色数据格式不正确', status = 400) {
  if (!ok) throw new RequestError(status, message);
}
function validate(data, role, empty = false, appearance) {
  check(data && typeof data === 'object' && !Array.isArray(data));
  const { state, position, vitals } = data;
  if (state == null) check(empty);
  else {
    check(
      state.gear &&
        typeof state.gear === 'object' &&
        !Array.isArray(state.gear) &&
        Array.isArray(state.bag) &&
        state.bag.length === 16 &&
        state.kills &&
        Number.isSafeInteger(state.money) &&
        state.money >= 0 &&
        Number.isSafeInteger(state.level ?? 1) &&
        (state.level ?? 1) > 0 &&
        (!state.role || state.role === role),
    );
  }
  if (position != null)
    check(
      ['x', 'y', 'z', 'facing', 'angle', 'tilt', 'distance'].every((k) => Number.isFinite(position[k])),
    );
  if (vitals != null) check(Number.isFinite(vitals.hp) && Number.isFinite(vitals.power));
  return JSON.stringify({
    state: state ?? null,
    position: position ?? null,
    vitals: vitals ?? null,
    appearance,
  });
}

export function characterStore(path = defaultPath) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
   PRAGMA busy_timeout=3000;
   PRAGMA synchronous=FULL;
   CREATE TABLE IF NOT EXISTS heroes(
     id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE,
     role TEXT NOT NULL, data TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0,
     writer TEXT, seq INTEGER, selected INTEGER NOT NULL DEFAULT 0);
   CREATE TABLE IF NOT EXISTS imports(
     fingerprint TEXT PRIMARY KEY, hero TEXT NOT NULL, original TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS previous(hero TEXT PRIMARY KEY, data TEXT NOT NULL);
  `);
  const row = db.prepare('SELECT * FROM heroes WHERE id=?');
  const byName = db.prepare('SELECT 1 FROM heroes WHERE name=?');
  function list() {
    const entries = db
      .prepare('SELECT id,name,role,revision,selected,data FROM heroes ORDER BY rowid')
      .all()
      .map(({ data, ...entry }) => ({ ...entry, data: JSON.parse(data) }));
    const recent = entries.reduce((a, b) => (!a || b.selected > a.selected ? b : a), null);
    return { entries, last: recent?.id, fixture: path === ':memory:' };
  }
  function apply(input) {
    check(input && typeof input === 'object');
    const { op, id, name, role, revision, writer, seq } = input;
    if (op === 'create' || op === 'import') {
      check(
        ['warrior', 'mage', 'archer'].includes(role) &&
          typeof name === 'string' &&
          /^[\p{L}\p{N}·]{1,12}$/u.test(name),
        '角色名或职业无效',
      );
      let title = name;
      const { race = 'human', sex = 'male' } = input;
      check(
        typeof race === 'string' && Object.hasOwn(races, race) && ['male', 'female'].includes(sex),
        '种族或性别无效',
      );
      const importing = op === 'import';
      // Do not change legacy import fingerprints or rewrite existing saves.
      const appearance = { race, sex };
      // The four legacy combinations may omit look. Keep their old rigs unchanged.
      if (!importing && (input.look !== undefined || !['human', 'bloodElf'].includes(race))) {
        const look = input.look === undefined ? defaultLook() : input.look;
        appearance.look = {};
        for (const [key, count] of Object.entries(lookSizes)) {
          const value = look?.[key];
          check(Number.isInteger(value) && value >= 0 && value < count, '角色外观选项无效');
          appearance.look[key] = value;
        }
      }
      const data = validate(importing ? input.data : {}, role, true, importing ? undefined : appearance);
      const key = randomUUID();
      if (op === 'import') {
        check(typeof id === 'string' && id.length > 0 && id.length <= 64);
        const original = JSON.stringify({ id, name, role, data: JSON.parse(data) });
        const digest = createHash('sha256').update(original).digest('hex');
        const prior = db.prepare('SELECT hero FROM imports WHERE fingerprint=?').get(digest);
        if (prior) return { id: prior.hero, imported: false };
        // Preserve unrelated browser saves even if their old ID and name coincide.
        for (let i = 2; byName.get(title); i++) {
          const suffix = '·' + i;
          title =
            Array.from(name)
              .slice(0, 12 - suffix.length)
              .join('') + suffix;
        }
        db.prepare('INSERT INTO imports VALUES(?,?,?)').run(digest, key, original);
      } else check(!byName.get(title), '该角色名已被使用', 409);
      db.prepare('INSERT INTO heroes(id,name,role,data) VALUES(?,?,?,?)').run(key, title, role, data);
      return { id: key, imported: op === 'import' };
    }
    check(typeof id === 'string');
    const current = row.get(id);
    check(current, '该角色已被删除，请刷新角色列表', 404);
    if (op === 'open') {
      db.prepare('UPDATE heroes SET selected=? WHERE id=?').run(Date.now(), id);
      return {
        id,
        name: current.name,
        role: current.role,
        revision: current.revision,
        data: JSON.parse(current.data),
      };
    }
    if (op === 'delete') {
      check(
        name === current.name && revision === current.revision,
        '角色已更新，请刷新列表后再确认删除',
        409,
      );
      db.prepare('DELETE FROM heroes WHERE id=?').run(id);
      db.prepare('DELETE FROM previous WHERE hero=?').run(id);
      // Keep the import receipt so untouched browser backups cannot resurrect a deletion.
      return list();
    }
    check(
      op === 'save' &&
        typeof writer === 'string' &&
        writer.length === 36 &&
        Number.isSafeInteger(seq) &&
        seq > 0 &&
        Number.isSafeInteger(revision),
    );
    if (current.writer === writer && current.seq >= seq) return { revision: current.revision };
    check(
      current.revision === revision || current.writer === writer,
      '另一窗口已保存此角色。已停止写入，请刷新并重新选择角色。',
      409,
    );
    const data = validate(input.data, current.role, false, JSON.parse(current.data).appearance);
    if (data === current.data && writer !== current.writer) return { revision: current.revision };
    db.prepare('INSERT OR REPLACE INTO previous VALUES(?,?)').run(id, current.data);
    db.prepare('UPDATE heroes SET data=?,revision=revision+1,writer=?,seq=? WHERE id=?').run(
      data,
      writer,
      seq,
      id,
    );
    return { revision: current.revision + 1 };
  }
  return {
    list,
    close: () => db.close(),
    change(input) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const result = apply(input);
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

export async function characterRequest(req, res, store) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  try {
    const { host, origin } = req.headers;
    const port = req.socket.localPort;
    check(
      ['localhost', '127.0.0.1'].some((h) => host === h + ':' + port) &&
        (!origin || origin === 'http://' + host) &&
        req.headers['x-goldshire'] === '1',
      '只允许本机游戏访问存档',
      403,
    );
    if (req.method === 'GET') return res.end(JSON.stringify(store().list()));
    check(
      req.method === 'POST' &&
        origin === 'http://' + host &&
        req.headers['content-type'] === 'application/json',
      '不支持的存档请求',
      405,
    );
    let size = 0;
    const body = [];
    for await (const chunk of req) {
      size += chunk.length;
      check(size <= limit, '存档太大', 413);
      body.push(chunk);
    }
    let input;
    try {
      input = JSON.parse(Buffer.concat(body).toString());
    } catch {
      throw new RequestError(400, '无效存档请求');
    }
    res.end(JSON.stringify(store().change(input)));
  } catch (e) {
    if (!(e instanceof RequestError)) console.error('角色存档服务异常', e.message);
    res.statusCode = e.status ?? 500;
    res.end(JSON.stringify({ error: e.status ? e.message : '服务器无法读写存档，请检查磁盘和目录权限' }));
  }
}
