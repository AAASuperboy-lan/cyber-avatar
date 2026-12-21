// 🔑 口令启动高级权限（爸爸 2026-10-17）："高级权限用口令启动"
//
// 现状（改之前）：谁能用"高级权限"（主人级：工具、指令、电脑操作…）只认 **QQ 号 == master_qq**，
//   最多再加一个 ownerAlt。换个设备、换个号、借别人的号，就用不了。
// 现在：**说对口令**（config.owner_secret，默认 主人）的人，获得 N 分钟（默认 15）主人级权限；
//   到期自动失效；也可以「收回口令」提前收。
//
// 安全口径（重要）：
//   · **默认只认私聊里的口令**（群里说口令=当着所有人喊出来，等于把口令送人）——
//     群里要允许就把 config.behavior.passcode_in_group 设成 true。
//   · 每人每次授权 15 分钟，过期要重新说；每次授权/回收都记面板日志（爸爸能看到）。
//   · 口令本身仍然存在 config.owner_secret；他随时能改。
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = process.env.CYBER_AVATAR_DATA_DIR || join(ROOT, 'data');
const FILE = join(DATA, 'passcode.json');

export const PASSCODE_DEFAULTS = {
  minutes: 15,       // 一次口令换多久高级权限
  max_minutes: 240,  // 最多 4 小时（防止"给一天"这种事）
};

let cache = null;
let cacheAt = 0;

function readAll() {
  const now = Date.now();
  if (cache && now - cacheAt < 1000) return cache;
  let map = {};
  try {
    if (existsSync(FILE)) {
      const j = JSON.parse(readFileSync(FILE, 'utf8').replace(/^\uFEFF/, ''));
      const src = (j && typeof j === 'object' && j.by && typeof j.by === 'object') ? j.by : j;
      for (const [qq, v] of Object.entries(src || {})) {
        const until = Number(v && v.until) || 0;
        if (until > now) map[qq] = { until, at: Number(v.at) || 0, minutes: Number(v.minutes) || 0 };
      }
    }
  } catch { map = {}; }
  cache = map;
  cacheAt = now;
  return map;
}

function writeAll(map) {
  try {
    mkdirSync(dirname(FILE), { recursive: true });
    writeFileSync(FILE, JSON.stringify({ by: map }, null, 2) + '\n', 'utf8');
  } catch { /* ignore */ }
  cache = map;
  cacheAt = Date.now();
}

/** 口令核对（容忍全角/半角、空格、大小写差异） */
export function passcodeMatches(input, secret) {
  const norm = (s) => String(s || '')
    .replace(/[\uFF01-\uFF5E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))  // 全角 → 半角
    .replace(/[\s~～~]/g, '')
    .toLowerCase();
  const a = norm(input);
  const b = norm(secret);
  return !!b && a === b;
}

/** 给某人开 N 分钟高级权限 */
export function grantPasscode(qq, minutes, { by = '' } = {}) {
  const q = String(qq || '').trim();
  if (!/^\d{4,}$/.test(q)) return null;
  const mins = Math.min(PASSCODE_DEFAULTS.max_minutes, Math.max(1, Math.round(Number(minutes) || PASSCODE_DEFAULTS.minutes)));
  const now = Date.now();
  const map = { ...readAll() };
  map[q] = { until: now + mins * 60000, at: now, minutes: mins, by: String(by || '') };
  writeAll(map);
  return { qq: q, until: map[q].until, minutes: mins };
}

/** 收回（到期/手动） */
export function revokePasscode(qq) {
  const q = String(qq || '').trim();
  const map = { ...readAll() };
  const had = !!map[q];
  delete map[q];
  writeAll(map);
  return had;
}

/** 这个人现在有没有高级权限？ */
export function hasPasscode(qq, now = Date.now()) {
  const q = String(qq || '').trim();
  if (!/^\d{4,}$/.test(q)) return false;
  const v = readAll()[q];
  return !!(v && v.until > now);
}

/** 还剩多久（分钟，向上取整）；没有就是 0 */
export function passcodeLeftMinutes(qq, now = Date.now()) {
  const q = String(qq || '').trim();
  const v = readAll()[q];
  if (!v || v.until <= now) return 0;
  return Math.ceil((v.until - now) / 60000);
}

/** 当前所有还有效的授权（面板/自测用） */
export function listPasscodes(now = Date.now()) {
  const map = readAll();
  return Object.entries(map)
    .filter(([, v]) => v.until > now)
    .map(([qq, v]) => ({ qq, until: v.until, leftMinutes: Math.ceil((v.until - now) / 60000) }));
}

/** 自测用：清空 */
export function resetPasscodes() { writeAll({}); }
