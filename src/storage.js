// 🗄 柜子里的东西（2026-12-20 父亲：「可以试试」——真的能拿、能放）
//
// 以前柜子打开是画死的图。现在每个柜子有一份清单：data/house/storage.json
//   读：GET /api/storage
//   拿：POST /api/storage/take { key, item }
//   放：POST /api/storage/put  { key, item }
// 3D 里照这份清单画（拿掉一件，柜子里就少一件）。
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'data', 'house');
const FILE = join(DIR, 'storage.json');

export const DEFAULT_STORAGE = {
  n1: ['手机', '眼镜', '书', '母亲的日记'],
  n2: ['手机', '眼镜', '书'],
  n3: ['耳机盒', '手机', '发圈'],
  c1: ['被子', '换洗衣物', '毛巾'],
  c2: ['文件夹', '文件夹', '纸堆'],
  c3: ['饮料瓶', '杯子', '零食'],
  kc1: ['米缸', '盘子', '碗', '杯子'],
};

export const STORAGE_LABELS = {
  n1: '主卧床头柜（左）', n2: '主卧床头柜（右）', n3: '小卧床头柜', c1: '主卧矮柜',
  c2: '书房文件柜', c3: '客厅边柜', kc1: '厨房橱柜',
};

const clean = (t) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 16);

export function readStorage() {
  try {
    if (existsSync(FILE)) {
      const j = JSON.parse(readFileSync(FILE, 'utf8'));
      const out = {};
      for (const k of Object.keys(DEFAULT_STORAGE)) {
        out[k] = Array.isArray(j[k]) ? j[k].map(clean).filter(Boolean).slice(0, 12) : DEFAULT_STORAGE[k].slice();
      }
      return out;
    }
  } catch { /* 读不到用默认 */ }
  return JSON.parse(JSON.stringify(DEFAULT_STORAGE));
}

export function takeItem(key, item) {
  if (!DEFAULT_STORAGE[key]) return { ok: false, error: '没有这个柜子' };
  const st = readStorage();
  const name = clean(item);
  const i = st[key].indexOf(name);
  if (i < 0) return { ok: false, error: '柜子里没有这个' };
  st[key].splice(i, 1);
  save(st);
  return { ok: true, taken: name, items: st[key] };
}

export function putItem(key, item) {
  if (!DEFAULT_STORAGE[key]) return { ok: false, error: '没有这个柜子' };
  const name = clean(item);
  if (!name) return { ok: false, error: '没写放什么' };
  const st = readStorage();
  if (st[key].length >= 12) return { ok: false, error: '柜子满了' };
  st[key].push(name);
  save(st);
  return { ok: true, added: name, items: st[key] };
}

function save(st) {
  try { mkdirSync(DIR, { recursive: true }); writeFileSync(FILE, JSON.stringify(st, null, 1), 'utf8'); } catch { /* ignore */ }
}
