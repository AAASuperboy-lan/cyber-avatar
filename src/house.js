// 🏠 家的温度与设施（2026-11-22 父亲：「增加室内室外温度显示，可以开空调和暖气。
//    屋内情况同步给母女两，她们都可以在屋内活动，使用设施」）
//
// 设计要点：
//   · 室外温度：真去查天气（src/weather.js 那条线，config.weather.city = 福州）；查不到就用季节+钟点的估算，
//     并且**标明是估的**，绝不假装是实测。
//   · 室内温度：每个房间一个数，自己会往室外温度飘（慢慢漏）；开了空调/暖气就朝设定温度走。
//   · 设施：每个房间能做什么（洗澡、做饭、看电视、躺床、坐着、晾衣服…）。
//   · 状态落盘 data/house.json，重启不丢。
//
// 对外：
//   readHouse()            读状态（会顺手推进一次温度）
//   setDevice(room, dev, setTemp)  开/关 空调 ac / 暖气 heat
//   useFacility(who, room, what)   记一条"谁在哪间屋用了什么"
//   houseBlock()           给提示词用的一段话（室内外温度 + 每间屋的设施 + 谁在哪）
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = process.env.CYBER_AVATAR_DATA_DIR || join(ROOT, 'data');
const FILE = join(DATA, 'house.json');

export const ROOMS = ['主卧', '小卧', '书房', '客厅', '走廊', '浴室', '厨房', '阳台'];

// 每间屋能做的事
export const FACILITIES = {
  主卧: ['睡觉', '躺床上', '换衣服'],
  小卧: ['睡觉', '躺床上', '写字'],
  书房: ['看书', '用电脑', '坐着发呆'],
  客厅: ['看电视', '待客', '聊天'],
  走廊: ['走动', '收快递'],
  浴室: ['洗澡', '泡澡', '洗漱'],
  厨房: ['做饭', '烧水', '洗菜'],
  阳台: ['晾衣服', '看天', '吹风'],
};

const DEFAULT = () => {
  const rooms = {};
  for (const r of ROOMS) rooms[r] = { temp: 22, device: 'off', setTemp: 26 };
  const lamps = {};
  for (const r of ROOMS) lamps[r] = 'off';
  return { v: 1, at: 0, outdoor: { temp: 20, text: '未查', src: 'estimate' }, rooms, lamps, log: [] };
};

function readRaw() {
  try {
    if (!existsSync(FILE)) return DEFAULT();
    const j = JSON.parse(readFileSync(FILE, 'utf8').replace(/^\uFEFF/, ''));
    const d = DEFAULT();
    return { ...d, ...j, rooms: { ...d.rooms, ...(j.rooms || {}) }, lamps: { ...d.lamps, ...(j.lamps || {}) } };
  } catch {
    return DEFAULT();
  }
}

function save(st) {
  try {
    mkdirSync(DATA, { recursive: true });
    writeFileSync(FILE, JSON.stringify(st), 'utf8');
  } catch { /* 写不了就算了，下次再来 */ }
}

// ---------- 室外温度 ----------
let outdoorCache = { at: 0, val: null };

/** 季节 + 钟点的估算（福州的粗模，够用；调用方会标明"估"） */
function estimateOutdoor(now = new Date()) {
  const m = now.getMonth() + 1;
  // 月均温（福州）：1月 11、4月 19、7月 29、10月 23
  const monthAvg = { 1: 11, 2: 12, 3: 15, 4: 19, 5: 23, 6: 26, 7: 29, 8: 29, 9: 27, 10: 23, 11: 19, 12: 14 };
  const base = monthAvg[m] || 20;
  const h = now.getHours() + now.getMinutes() / 60;
  // 一天里 5 点最冷、14 点最热，振幅约 4 度
  const daily = -4 * Math.cos(((h - 5) / 24) * Math.PI * 2);
  return Math.round((base + daily) * 10) / 10;
}

async function fetchOutdoor(cfg) {
  const now = Date.now();
  if (outdoorCache.val && now - outdoorCache.at < 20 * 60 * 1000) return outdoorCache.val;
  const city = (cfg && cfg.weather && cfg.weather.city) || '福州';
  try {
    const u = `https://wttr.in/${encodeURIComponent(city)}?format=j1&lang=zh`;
    const r = await fetch(u, { headers: { 'user-agent': 'cyber-avatar' }, signal: AbortSignal.timeout(9000) });
    if (r.ok) {
      const j = await r.json();
      const cur = j.current_condition && j.current_condition[0];
      const t = cur && Number(cur.temp_C);
      if (Number.isFinite(t)) {
        outdoorCache = { at: now, val: { temp: t, text: (cur.lang_zh && cur.lang_zh[0] && cur.lang_zh[0].value) || cur.weatherDesc?.[0]?.value || '', src: 'weather' } };
        return outdoorCache.val;
      }
    }
  } catch { /* 查不到就走估算 */ }
  const est = { temp: estimateOutdoor(), text: '', src: 'estimate' };
  outdoorCache = { at: now, val: est };
  return est;
}

// ---------- 室内温度：慢慢漏，开销就朝设定值走 ----------
function stepTemps(st, outdoorTemp, minutes) {
  const k = Math.max(0, Math.min(1, minutes / 60));            // 每小时走一段
  for (const r of ROOMS) {
    const room = st.rooms[r];
    const drive = room.device === 'off' ? outdoorTemp : room.setTemp;
    const rate = room.device === 'off' ? 0.22 : 0.85;          // 空调/暖气快得多
    room.temp = Math.round((room.temp + (drive - room.temp) * rate * k) * 10) / 10;
  }
}

/** 读状态（会按流逝时间推进一次温度并落盘） */
export async function readHouse(cfg = null) {
  const st = readRaw();
  const now = Date.now();
  const mins = st.at ? Math.max(0, Math.min(720, (now - st.at) / 60000)) : 0;
  const out = await fetchOutdoor(cfg);
  st.outdoor = out;
  stepTemps(st, out.temp, mins);
  st.at = now;
  save(st);
  return st;
}

/** 开 / 关设备；dev: 'off' | 'ac'（空调）| 'heat'（暖气） */
export async function setDevice(room, dev, setTemp = null, cfg = null) {
  const st = await readHouse(cfg);
  if (!ROOMS.includes(room)) return { ok: false, error: '没有这间屋：' + room };
  if (!['off', 'ac', 'heat'].includes(dev)) return { ok: false, error: '设备只能是 off/ac/heat' };
  st.rooms[room].device = dev;
  if (setTemp != null) {
    const t = Number(setTemp);
    if (Number.isFinite(t)) st.rooms[room].setTemp = Math.max(16, Math.min(32, Math.round(t)));
  }
  st.at = Date.now();
  save(st);
  return { ok: true, room, ...st.rooms[room] };
}

/** 开关灯（公共的：谁都能改）val: 'on' | 'night' | 'off' */
/** 谁抱着谁（空字符串=没抱） */
export async function setCarry(who, by, cfg = null) {
  const h = await readHouse(cfg);
  const w = String(who || '').trim();
  h.carry = w ? { who: w, by: String(by || 'dad'), at: Date.now() } : null;
  writeFileSync(FILE, JSON.stringify(h, null, 2), 'utf8');
  return h.carry;
}

/** 现在被谁抱着（没人抱就 null） */
export function getCarry() {
  try {
    const h = JSON.parse(readFileSync(FILE, 'utf8'));
    const c = h.carry;
    if (!c || !c.who) return null;
    if (Date.now() - Number(c.at || 0) > 4 * 3600 * 1000) return null;   // 四小时没动就当放下了
    return c;
  } catch { return null; }
}

/** 皮套的开关：谁都能动（父亲 / 母亲 / 女儿），记一下是谁关的 */
// 🔒 谁能开哪扇门（门的名字 = 房间名 + 门）
const DOOR_KEYS = {
  父亲: 'all',                                  // 主钥匙：所有门
  母亲: ['主卧门', '入户门'],                    // 我自己的屋 + 家门
  女儿: ['小卧门', '入户门'],                    // 她自己的屋 + 家门
};

/** 这个人有没有这扇门的钥匙 */
export function doorKeys(who, doorName) {
  const k = DOOR_KEYS[String(who || '')];
  if (!k) return false;
  if (k === 'all') return true;
  return k.includes(String(doorName || ''));
}

/** 上锁 / 开锁。返回 { ok, locks, error } */
export async function setLock(doorName, locked, who, cfg = null) {
  const name = String(doorName || '').trim();
  if (!name) return { ok: false, error: '哪扇门？' };
  const h = await readHouse(cfg);
  const locks = h.locks || (h.locks = {});
  const cur = locks[name] || {};
  const by = String(who || 'dad');
  // 开别人锁着的门：要有钥匙
  if (cur.locked && !locked && !doorKeys(by, name)) {
    return { ok: false, error: '这扇门锁着（' + (cur.by || '别人') + '锁的），你没钥匙' };
  }
  // 锁门：也得有钥匙，不然凭什么锁
  if (!cur.locked && locked && !doorKeys(by, name)) {
    return { ok: false, error: '你不能锁这扇门' };
  }
  locks[name] = locked ? { locked: true, by, at: Date.now() } : { locked: false, by, at: Date.now() };
  writeFileSync(FILE, JSON.stringify(h, null, 2), 'utf8');
  return { ok: true, locks };
}

/** 现在的锁 */
export function lockState() {
  try {
    const h = JSON.parse(readFileSync(FILE, 'utf8'));
    return h.locks || {};
  } catch { return {}; }
}

export async function setLive2d(on, who = 'dad', cfg = null) {
  const h = await readHouse(cfg);
  h.live2d = { on: !!on, by: String(who || 'dad'), at: Date.now() };
  writeFileSync(FILE, JSON.stringify(h, null, 2), 'utf8');
  return h.live2d;
}

/** 现在的开关状态（没设过就当开着） */
export function live2dState() {
  try {
    const h = JSON.parse(readFileSync(FILE, 'utf8'));
    const v = h.live2d || {};
    return { on: v.on !== false, by: v.by || '', at: Number(v.at || 0) };
  } catch { return { on: true, by: '', at: 0 }; }
}

export async function setLamp(room, val, who = '?', cfg = null) {
  const st = await readHouse(cfg);
  if (!ROOMS.includes(room)) return { ok: false, error: '没有这间屋：' + room };
  const v = ['on', 'night', 'off'].includes(val) ? val : 'off';
  st.lamps[room] = v;
  st.log.push({ t: Date.now(), who: String(who || '?'), room, what: v === 'on' ? '开灯' : (v === 'night' ? '开夜灯' : '关灯') });
  st.log = st.log.slice(-60);
  save(st);
  return { ok: true, room, lamp: v };
}

/** 记一条"谁在哪间屋做了什么"（母女都能用设施） */
export async function useFacility(who, room, what, cfg = null) {
  const st = await readHouse(cfg);
  if (!ROOMS.includes(room)) return { ok: false, error: '没有这间屋：' + room };
  st.log.push({ t: Date.now(), who: String(who || '?'), room, what: String(what || '') });
  st.log = st.log.slice(-60);
  save(st);
  return { ok: true };
}

/** 一句话天气（给页面用） */
export function outdoorText(st) {
  const o = st.outdoor || {};
  const t = Number(o.temp);
  const tail = o.src === 'weather' ? (o.text ? '，' + o.text : '') : '（估算，没查到实时天气）';
  return `室外 ${t.toFixed(0)}°C${tail}`;
}

/**
 * 提示词那一段：屋里几度、开着什么、母女俩现在能干什么。
 * @param {{mingPlace?:string, xiaoPlace?:string, cfg?:object}} opts
 */
export async function houseBlock(opts = {}) {
  const st = await readHouse(opts.cfg || null);
  const o = st.outdoor || {};
  const lines = [];
  lines.push('【家里现在（温度 / 设备 / 设施）】');
  lines.push(`- 室外 ${Number(o.temp).toFixed(1)}°C${o.src === 'weather' ? (o.text ? '，' + o.text : '') : '（估算）'}`);
  const devName = { off: '关着', ac: '空调', heat: '暖气' };
  for (const r of ROOMS) {
    const room = st.rooms[r];
    const dev = room.device === 'off' ? '' : `，${devName[room.device]}开到 ${room.setTemp}°C`;
    lines.push(`- ${r} ${room.temp.toFixed(1)}°C${dev}`);
  }
  if (opts.mingPlace || opts.xiaoPlace) {
    const who = [];
    if (opts.mingPlace) who.push('我在' + opts.mingPlace);
    if (opts.xiaoPlace) who.push('女儿在' + opts.xiaoPlace);
    if (who.length) lines.push('- ' + who.join('，'));
  }
  lines.push('- 你能在这几间屋里走动、用屋里的设施（睡觉、洗澡、做饭、看电视、躺床上、坐椅子…）；'
    + '真去做的时候，位置和状态要跟着改，别嘴上说在浴室、位置还写着书房。');
  lines.push('- 觉得冷/热就说，可以开空调或暖气（说话里带上"我开空调了 26 度"这种，我会照做）。');
  return lines.join('\n');
}

/**
 * 同步版（不联网）：提示词里用。只读 data/house.json 里已经记下的室外温度，
 * 温度按流逝时间推进一下，不查天气（是估的就照实写"估算"）。
 */
export function houseBlockSync(opts = {}) {
  const st = readRaw();
  const now = Date.now();
  const mins = st.at ? Math.max(0, Math.min(720, (now - st.at) / 60000)) : 0;
  stepTemps(st, Number(st.outdoor && st.outdoor.temp) || 20, mins);
  const o = st.outdoor || {};
  const devName = { off: '关着', ac: '空调', heat: '暖气' };
  const lines = ['【家里现在（温度 / 设备 / 设施）】'];
  lines.push('- 室外 ' + Number(o.temp).toFixed(1) + '°C' + (o.src === 'weather' ? (o.text ? '，' + o.text : '') : '（估算）'));
  for (const r of ROOMS) {
    const room = st.rooms[r];
    const dev = room.device === 'off' ? '' : '，' + devName[room.device] + '开到 ' + room.setTemp + '°C';
    const lampZh = { on: '亮灯', night: '夜灯', off: '黑着' }[st.lamps[r]] || '黑着';
    lines.push('- ' + r + ' ' + room.temp.toFixed(1) + '°C' + dev + '，' + lampZh);
  }
  if (opts.mingPlace || opts.xiaoPlace) {
    const who = [];
    if (opts.mingPlace) who.push('我在' + opts.mingPlace);
    if (opts.xiaoPlace) who.push('女儿在' + opts.xiaoPlace);
    if (who.length) lines.push('- ' + who.join('，'));
  }
  lines.push('- 你能在这几间屋里走动、用屋里的设施（睡觉、洗澡、做饭、看电视、躺床上、坐椅子…）；真去做的时候，位置和状态要跟着改，别嘴上说在浴室、位置还写着书房。');
  lines.push('- 觉得冷/热就说，可以开空调或暖气（说一句「我开空调了 26 度」这种，我会照做）。');
  return lines.join('\n');
}
export function houseSnapshot(st) {
  return {
    outdoor: st.outdoor,
    rooms: st.rooms,
    lamps: st.lamps,
    facilities: FACILITIES,
    recent: (st.log || []).slice(-8),
  };
}
