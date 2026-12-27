import { messages, aliases } from './english.js';

// All workbench pages share this module. Preserve select-all in text editors.
document.addEventListener('keydown', (e) => {
  if (
    (e.ctrlKey || e.metaKey) &&
    e.key.toLowerCase() === 'a' &&
    !e.target.isContentEditable &&
    !e.target.matches?.('input,textarea')
  )
    e.preventDefault();
});
document.addEventListener('contextmenu', (e) => e.preventDefault(), true);

const key = 'casc-language';
const nativeEnglish = document.documentElement.dataset.client?.startsWith('en');
const defaultLanguage = nativeEnglish ? 'en' : 'zh-CN';
const reverse = nativeEnglish && document.documentElement.dataset.bilingual === '1';
const chineseNames = new Map();
const originals = new WeakMap();
const names = new Map(Object.entries(aliases));
const han = /[\u3400-\u9fff]/;
// Explicit bilingual labels stay paired when the user switches language.
// They must not be passed through the shared text-to-alias dictionary.
export class Bilingual {
  constructor(zh, en) {
    this.zh = zh;
    this.en = en;
  }
}
const bind = (raw) => raw instanceof Bilingual || han.test(raw) || (reverse && /[a-z]/i.test(raw));
const normal = (s) => s.trim().replace(/\s+/g, ' ');
function preference() {
  try {
    const saved = localStorage.getItem(key);
    return ['en', 'zh-CN'].includes(saved) ? saved : defaultLanguage;
  } catch {
    return defaultLanguage;
  }
}
let language = preference();

const units = {
  条文件路径: 'paths',
  张: 'maps',
  块: 'tiles',
  代: 'tiers',
  款: 'variants',
  套: 'skins',
  项: 'entries',
  个三角形: 'triangles',
  根骨骼: 'bones',
  个分组: 'groups',
  个贴图槽: 'texture slots',
};
const patterns = [
  [/^第 (\d+) 页$/, 'Page $1'],
  [/^共 (\d+) 条$/, '$1 total'],
  [/^展示 (\d+)$/, 'Display $1'],
  [/^另有 1 个名称$/, '1 more name'],
  [/^另有 (\d+) 个名称$/, '$1 more names'],
  [/^其他关联名称（(\d+)）$/, 'Other names ($1)'],
  [/^类型 (\d+) 的 BLP ID$/, 'BLP ID for slot $1'],
  [/^类型 (\d+)$/, 'Slot $1'],
  [/^查看当前贴图 (\d+)$/, 'View texture $1'],
  [/^展示 ID (\d+)$/, 'Display ID $1'],
  [/^模型 ID (\d+)$/, 'Model ID $1'],
  [/^(\d+)（变体 (\d+)）$/, '$1 (variant $2)'],
  [/^有 (\d+) 张纹理无法读取，已用灰色代替$/, '$1 unreadable textures shown in gray'],
  [/^贴图 (\d+) 张$/, '$1 textures'],
  [/^内存缓存 (.+)$/, 'Memory cache $1'],
  [/^选择匹配地图$/, 'Matching maps'],
  [/^正在加载地块 (.+)$/, 'Loading tile $1'],
  [/^正在加载模型贴图 (.+)$/, 'Loading textures $1'],
  [/^高度 (.+)$/, 'Altitude $1'],
  [/^加载 (.+)…$/, 'Loading $1…'],
  [
    /^已载入 (\d+)，已卸载 (\d+)，共享纹理 (\d+) 张。内存仅估算地块数据和解码贴图。$/,
    '$1 loaded, $2 unloaded, $3 shared textures. Memory estimate includes tiles and decoded textures only.',
  ],
];
export function en(value) {
  const s = normal(value);
  if (!han.test(s)) return value;
  if (Object.hasOwn(messages, s)) return messages[s];
  if (names.has(s)) return names.get(s);
  const parts = value.trim().split(/([ \t　]+·[ \t　]+|、|\n)/);
  if (parts.length > 1) return parts.map((p, i) => (i % 2 ? (p === '、' ? ', ' : p) : en(p))).join('');
  if (s.startsWith('复制')) return 'Copy ' + en(s.slice(2));
  const unit = s.match(/^([\d,]+) (.+)$/);
  if (unit && Object.hasOwn(units, unit[2])) {
    const plural = units[unit[2]];
    return unit[1] + ' ' + (unit[1] === '1' ? plural.replace(/ies$/, 'y').replace(/s$/, '') : plural);
  }
  for (const [pattern, replacement] of patterns)
    if (pattern.test(s)) return s.replace(pattern, replacement);
  const clip = s.match(/^(\S+) (\d+)$/);
  if (clip && Object.hasOwn(messages, clip[1])) return messages[clip[1]] + ' ' + clip[2];
  return value;
}

// Keep the original strings on live DOM nodes only. Replacing a list releases
// its bindings. Changing language never restarts the renderer or the selection.
function display(raw) {
  if (raw instanceof Bilingual) return language === 'en' ? raw.en : raw.zh;
  if (language === 'en') return en(raw);
  if (!reverse || !chineseNames.size) return raw;
  return raw
    .split(/(\s+·\s+|、|\n)/)
    .map((s) => chineseNames.get(s) ?? s)
    .join('');
}
export function matchesName(value, q) {
  return [value, en(value), display(value)].some((name) => name?.toLowerCase().includes(q));
}
export function localizedText(value) {
  const node = document.createTextNode('');
  ui(node, value);
  return node;
}
export function ui(el, value) {
  const raw = value instanceof Bilingual ? value : String(value ?? '');
  if (el.nodeType !== Node.TEXT_NODE) {
    if (!bind(raw)) {
      el.textContent = raw;
      return;
    }
    el.replaceChildren(localizedText(raw));
    return;
  }
  if (bind(raw)) originals.set(el, raw);
  else originals.delete(el);
  el.data = display(raw);
}
export function attr(el, field, value) {
  const raw = value instanceof Bilingual ? value : String(value ?? '');
  let attrs = originals.get(el);
  if (bind(raw)) {
    if (!attrs) originals.set(el, (attrs = {}));
    attrs[field] = raw;
  } else if (attrs) delete attrs[field];
  el.setAttribute(field, display(raw));
}
export function originalTitle(el) {
  return originals.get(el)?.title ?? el.title;
}
export function localizedOption(label, value) {
  const option = new Option('', value);
  ui(option, label);
  return option;
}

const button = document.createElement('button');
button.id = 'language';
button.type = 'button';
const header = document.querySelector('header');
header.insertBefore(button, header.querySelector('#motion, #help'));

function render(initial = false) {
  document.documentElement.lang = language;
  button.textContent = language === 'en' ? '中文' : 'English';
  button.lang = language === 'en' ? 'zh-CN' : 'en';
  button.title = language === 'en' ? 'Switch to Chinese' : '切换到英文';
  const walker = document.createTreeWalker(document, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node === button || node.parentNode === button) continue;
    if (node.nodeType === Node.TEXT_NODE) {
      if (initial && han.test(node.data) && !['SCRIPT', 'STYLE'].includes(node.parentNode.tagName))
        originals.set(node, node.data);
      const raw = originals.get(node);
      if (raw) node.data = display(raw);
    } else {
      if (initial) {
        for (const field of ['title', 'placeholder', 'aria-label', 'alt']) {
          const raw = node.getAttribute(field);
          if (raw && han.test(raw)) attr(node, field, raw);
        }
      } else {
        const attrs = originals.get(node);
        if (attrs) for (const [field, raw] of Object.entries(attrs)) node.setAttribute(field, display(raw));
      }
    }
  }
}

let loading;
function startNames() {
  if (loading || location.pathname === '/') return;
  const urls = ['/api/locale'];
  if (location.pathname === '/resources') urls.push('/api/locale?assets=1');
  loading = Promise.all(
    urls.map(async (url) => {
      try {
        const response = await fetch(url);
        if (!response.ok) return;
        const data = await response.json();
        const entries = Object.entries(data.names);
        const lookup = reverse ? chineseNames : names;
        for (const [original, translation] of entries) lookup.set(original, translation);
        if (entries.length && language !== defaultLanguage) render();
      } catch {
        /* Optional name tables are independent of the UI. */
      }
    }),
  );
}
function change(next) {
  if (language === next) return;
  language = next;
  render();
  if (language !== defaultLanguage) startNames();
}
button.onclick = () => {
  change(language === 'en' ? 'zh-CN' : 'en');
  try {
    localStorage.setItem(key, language);
  } catch {}
};
addEventListener('storage', (e) => {
  if (e.key === key || e.key === null) change(preference());
});
addEventListener('pageshow', (e) => {
  if (e.persisted) change(preference());
});
render(true);
if (language !== defaultLanguage) startNames();

// Translate exact English names back to the original search index. Leave IDs,
// paths and ambiguous or partial keywords to the regular search implementation.
export async function searchTerm(q) {
  if (nativeEnglish || language !== 'en' || !q || han.test(q) || /^\d+$|[\\/]/.test(q)) return q;
  await loading;
  const term = q.toLowerCase();
  let match;
  for (const [cn, english] of names) {
    if (english.toLowerCase() !== term) continue;
    if (match) return q;
    match = cn;
  }
  return match ?? q;
}
