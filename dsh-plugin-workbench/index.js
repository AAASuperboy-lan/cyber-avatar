// DSH 工作台（宿主侧）
// 所有会话的索引 + 共享板 + 交接文档 + 共享记忆 + 人格文本，全部挂在 /workbench 下。
// 会话文件只在内存里读、不写到别处；共享板/记忆/人格存在 .dsh/workbench/（本机）。
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join, basename } from 'node:path';
import { homedir } from 'node:os';
import { zstdDecompressSync } from 'node:zlib';
import { Socket } from 'node:net';

export const name = 'workbench';

const HOME = homedir();
const DSH_HOME = process.env.DSH_HOME || join(HOME, '.dsh');
const SESS_ROOT = join(DSH_HOME, 'sessions');
const WB_DIR = join(DSH_HOME, 'workbench');
const INDEX_FILE = join(WB_DIR, 'index.json');
const SHARED_FILE = join(WB_DIR, 'shared.json');
const MEMORY_FILE = join(WB_DIR, 'memory.jsonl');
const PERSONA_FILE = join(WB_DIR, 'persona.md');
const CYBER_DIR = process.env.WORKBENCH_CYBER_DIR || join(HOME, 'Desktop', 'cyber-avatar');
const DOCS_DIR = process.env.WORKBENCH_DOCS_DIR || join(CYBER_DIR, 'data', 'docs');
const SETTINGS_FILE = join(WB_DIR, 'settings.json');
const HAS_CYBER = existsSync(join(CYBER_DIR, 'config.json')) || existsSync(join(CYBER_DIR, 'data', 'mem', 'events.jsonl'));
const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
const MAX_FRAMES = 800;

try { mkdirSync(WB_DIR, { recursive: true }); } catch { /* ignore */ }

function pageHtml() {
  try { return readFileSync(new URL('./page.html', import.meta.url), 'utf8'); } catch { return '<h1>workbench page missing</h1>'; }
}

// ---------- 设置（2026-12-26：别人拿这个工作台做工作，可以关掉家里那套） ----------
// syncPersona  把 persona.md 拼进系统提示词
// syncMemory   把共享记忆拼进系统提示词（家里记忆也要这个开关）
// houseLink    cyber-avatar 联动：家里记忆、星图、默认项目条目、服务探活
// autoBackfill 打开工作台时把旧会话标题+开头补进共享记忆
// docsDir      交接文档目录（空 = 自动找 cyber-avatar/data/docs）
function defaultSettings() {
  return { syncPersona: true, syncMemory: true, houseLink: HAS_CYBER, autoBackfill: HAS_CYBER, docsDir: '' };
}
function readSettings() {
  const d = defaultSettings();
  try {
    const j = JSON.parse(readFileSync(SETTINGS_FILE, 'utf8'));
    return { ...d, ...(j && typeof j === 'object' ? j : {}) };
  } catch { return d; }
}
function writeSettings(patch) {
  const next = { ...readSettings() };
  for (const k of ['syncPersona', 'syncMemory', 'houseLink', 'autoBackfill']) if (patch && patch[k] != null) next[k] = !!patch[k];
  if (patch && patch.docsDir != null) next.docsDir = String(patch.docsDir || '').trim().slice(0, 500);
  next.updatedAt = Date.now();
  try { writeFileSync(SETTINGS_FILE, JSON.stringify(next, null, 2)); } catch { /* ignore */ }
  return next;
}
function docsDir() {
  const s = readSettings();
  const custom = String(s.docsDir || '').trim();
  if (custom) return custom;
  if (existsSync(DOCS_DIR)) return DOCS_DIR;
  return '';
}
function settingsForClient() {
  const s = readSettings();
  return { ...s, docsDirResolved: docsDir(), hasCyber: HAS_CYBER, cyberDir: CYBER_DIR, dataDir: WB_DIR };
}

// ---------- 会话 ----------
function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((p) => (p && typeof p.text === 'string' ? p.text : (typeof p === 'string' ? p : ''))).filter(Boolean).join('\n');
}

function extractMeta(file, ws, dirName) {
  const meta = { id: dirName, workspace: ws, cwd: '', createdAt: null, title: '', titleSource: '', firstUser: '', parentSession: null, isSeeded: false };
  let b;
  try { b = readFileSync(file); } catch { return meta; }
  let pos = 0, frames = 0, titleAt = -1, stop = false;
  while (!stop && frames < MAX_FRAMES) {
    pos = b.indexOf(MAGIC, pos);
    if (pos < 0) break;
    let out;
    try { out = Buffer.from(zstdDecompressSync(b.subarray(pos))).toString('utf8'); } catch { pos += 4; continue; }
    pos += 4;
    frames++;
    for (const line of out.split('\n')) {
      if (!line) continue;
      let j; try { j = JSON.parse(line); } catch { continue; }
      if (j.type === 'session') {
        if (j.cwd) meta.cwd = j.cwd;
        if (!meta.createdAt) meta.createdAt = j.createdAt || null;
        if (j.parentSession) meta.parentSession = j.parentSession;
        if (j.isSeeded) meta.isSeeded = true;
      } else if (j.type === 'session/title') {
        const d = j.data || {};
        const prov = d.source && d.source.kind === 'provider';
        if (d.title && (!meta.title || prov)) { meta.title = d.title; meta.titleSource = (d.source && d.source.kind) || ''; }
        if (titleAt < 0) titleAt = frames;
        if (prov) stop = true;
      } else if (!meta.firstUser && j.type === 'user/message') {
        const t = textOf(j.data && j.data.content).trim();
        if (t && !t.startsWith('Current runtime context') && !t.startsWith('The approval policy changed')) meta.firstUser = t.slice(0, 300);
      }
      if (stop) break;
    }
    if (titleAt > 0 && frames - titleAt > 30) stop = true;
    if (titleAt > 0 && meta.firstUser && meta.titleSource === 'provider') stop = true;
  }
  if (!meta.title) meta.title = meta.firstUser ? meta.firstUser.slice(0, 32) : '(空会话)';
  return meta;
}

function sessionFiles() {
  const out = [];
  let wsDirs = [];
  try { wsDirs = readdirSync(SESS_ROOT); } catch { return out; }
  for (const ws of wsDirs) {
    let subs = [];
    try { subs = readdirSync(join(SESS_ROOT, ws)); } catch { continue; }
    for (const s of subs) {
      const file = join(SESS_ROOT, ws, s, 'session.v4.jsonl.zstd');
      try { const st = statSync(file); out.push({ file, ws, s, mtime: st.mtimeMs, size: st.size }); } catch { /* skip */ }
    }
  }
  return out;
}

let cacheMap = null;
let idxCache = null;
let idxAt = 0;
function getIndex(force = false) {
  if (!force && idxAt && Date.now() - idxAt < 5000) return idxCache || [];
  if (!cacheMap) {
    try {
      const j = JSON.parse(readFileSync(INDEX_FILE, 'utf8'));
      cacheMap = j && j.sessions && !Array.isArray(j.sessions) ? j.sessions : {};
    } catch { cacheMap = {}; }
  }
  const files = sessionFiles();
  let changed = false;
  const list = [];
  for (const f of files) {
    const key = f.s + '@' + f.ws;
    let e = cacheMap[key];
    if (!e || e.mtime !== f.mtime || e.size !== f.size || !('parentSession' in e)) {
      const m = extractMeta(f.file, f.ws, f.s);
      e = { ...m, mtime: f.mtime, size: f.size };
      cacheMap[key] = e; changed = true;
    }
    list.push({ id: e.id, title: e.title, cwd: e.cwd, workspace: e.workspace, createdAt: e.createdAt, firstUser: e.firstUser, lastAt: f.mtime, size: f.size, titleSource: e.titleSource, parentSession: e.parentSession || null, isSeeded: !!e.isSeeded });
  }
  const keys = new Set(files.map((f) => f.s + '@' + f.ws));
  for (const k of Object.keys(cacheMap)) if (!keys.has(k)) { delete cacheMap[k]; changed = true; }
  if (changed) { try { writeFileSync(INDEX_FILE, JSON.stringify({ builtAt: Date.now(), sessions: cacheMap }, null, 2)); } catch { /* ignore */ } }
  list.sort((a, b) => b.lastAt - a.lastAt);
  idxCache = list; idxAt = Date.now();
  return list;
}

// ---------- 共享板 ----------
function defaultShared() {
  // 2026-12-26：别人借这个项目做工作时，不该默认看到父亲的仓库链接；
  // 空白板 + 自动带一条本机项目目录 / 最新交接就行。
  const s = readSettings();
  const items = [];
  if (s.houseLink && HAS_CYBER) items.push({ id: 'mainRepo', label: '项目目录', value: CYBER_DIR });
  const hs = handoffList();
  const dd = docsDir();
  if (dd && hs.length) items.push({ id: 'handoff', label: '最新交接文档', value: join(dd, hs[0].name) });
  return { updatedAt: Date.now(), items };
}
function readShared() {
  try { const j = JSON.parse(readFileSync(SHARED_FILE, 'utf8')); if (!Array.isArray(j.items)) j.items = []; return j; }
  catch { const d = defaultShared(); try { writeFileSync(SHARED_FILE, JSON.stringify(d, null, 2)); } catch { /* ignore */ } return d; }
}
function writeShared(j) { j.updatedAt = Date.now(); try { writeFileSync(SHARED_FILE, JSON.stringify(j, null, 2)); } catch { /* ignore */ } return j; }

// ---------- 记忆 ----------
function memoryList(q = '', limit = 200) {
  const out = [];
  try {
    for (const line of readFileSync(MEMORY_FILE, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try { const j = JSON.parse(line); if (!q || (j.text || '').includes(q)) out.push(j); } catch { /* skip */ }
    }
  } catch { /* no file yet */ }
  out.sort((a, b) => (a.at || 0) - (b.at || 0));
  return out.slice(-Math.max(1, Math.min(1000, limit)));
}
function memoryAdd(item) {
  const entry = { text: String(item.text || '').slice(0, 2000), source: String(item.source || '').slice(0, 120), at: Number(item.at) || Date.now() };
  if (!entry.text) return null;
  try { writeFileSync(MEMORY_FILE, JSON.stringify(entry) + '\n', { flag: 'a', encoding: 'utf8' }); } catch { /* ignore */ }
  return entry;
}

// 旧会话 → 共享记忆（每个会话一条：标题 + 开头一句 + 时间/目录；不改写原记录）
function backfillSessions() {
  const st = readSettings();
  if (!st.autoBackfill || !st.syncMemory) return 0;   // 2026-12-26：关闭同步/回填时不再自动写旧会话
  let have = new Set();
  try {
    for (const line of readFileSync(MEMORY_FILE, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try { const j = JSON.parse(line); if (j.source && j.source.startsWith('session:')) have.add(j.source); } catch { /* skip */ }
    }
  } catch { /* no file */ }
  const list = getIndex(false);
  let added = 0;
  for (const s of list) {
    const src = 'session:' + s.id;
    if (have.has(src)) continue;
    const t = String(s.firstUser || '').trim();
    if (!t && s.title === '(空会话)') continue;
    const text = `旧会话「${s.title}」：${clip(t || '（没有取到开头）', 180)}（${fmtDay(s.lastAt)}，${s.cwd || s.workspace}）`;
    memoryAdd({ text, source: src, at: s.lastAt });
    have.add(src); added++;
  }
  return added;
}

// ---------- 人格 ----------
const DEFAULT_PERSONA = '';   // 人格由使用者自己填；默认不注入任何内容
function readPersona() { try { return readFileSync(PERSONA_FILE, 'utf8'); } catch { try { writeFileSync(PERSONA_FILE, DEFAULT_PERSONA); } catch { /* ignore */ } return DEFAULT_PERSONA; } }
function writePersona(t) { try { writeFileSync(PERSONA_FILE, String(t || '')); } catch { /* ignore */ } return readPersona(); }

// ---------- 家里的记忆（cyber-avatar: data/mem/events.jsonl，只读） ----------
const HOUSE_MEM = join(CYBER_DIR, 'data', 'mem', 'events.jsonl');
function fmtDay(ms) { const d = new Date(Number(ms) || Date.now()); const p = (n) => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); }
function clip(s, n) { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n) + '…' : t; }
function houseMemoryAll() {
  if (!readSettings().houseLink) return [];
  const out = [];
  try {
    for (const line of readFileSync(HOUSE_MEM, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        const j = JSON.parse(line);
        out.push({ id: j.id, day: j.day, kind: j.kind, where: j.where, gist: j.gist || '', imp: j.imp || 0, t: j.t || 0 });
      } catch { /* skip */ }
    }
  } catch { /* no file */ }
  return out;
}
function houseMemoryList(q, limit = 200) {
  const s = String(q || '').trim();
  let list = houseMemoryAll();
  if (s) list = list.filter((x) => (x.day + ' ' + x.kind + ' ' + x.where + ' ' + x.gist).includes(s));
  list.sort((a, b) => b.t - a.t);
  return list.slice(0, Math.max(1, Math.min(500, limit))).map((x) => ({ ...x, gist: clip(x.gist, 400) }));
}
function houseForPrompt(n = 6) {
  const kinds = new Set(['diary', 'mind', 'dream', 'chat_session']);
  const list = houseMemoryAll().filter((x) => kinds.has(x.kind) && x.gist).sort((a, b) => b.t - a.t).slice(0, n);
  return list.map((x) => `- [${x.day || fmtDay(x.t)}] ${x.kind}：${clip(x.gist, 150)}`);
}
function memoryPrompt() {
  const st = readSettings();
  if (!st.syncMemory) return '';          // 2026-12-26：工作台设置里关掉“同步记忆”就整段不注入
  const parts = [];
  const wb = memoryList('', 1000).slice(-14).map((e) => `- [${fmtDay(e.at)}]${e.source ? '（' + e.source + '）' : ''} ${clip(e.text, 160)}`);
  if (wb.length) parts.push('【工作台 · 共享记忆】（本机，不是父亲刚说的话；需要时再引用）\n' + wb.join('\n'));
  if (st.houseLink) {
    const hs = houseForPrompt(5);
    if (hs.length) parts.push('【家里最近的记忆 · cyber-avatar】\n' + hs.join('\n'));
  }
  return parts.join('\n\n').slice(0, 2600);
}

// ---------- 交接文档 ----------
function handoffList() {
  try {
    const dd = docsDir();
    if (!dd) return [];
    return readdirSync(dd).filter((f) => /^交接.*\.md$/.test(f)).map((f) => {
      const fp = join(dd, f); const st = statSync(fp);
      let title = f;
      try { const first = readFileSync(fp, 'utf8').split('\n').find((l) => l.trim()); if (first) title = first.replace(/^#+\s*/, '').trim() || f; } catch { /* ignore */ }
      return { name: f, title, size: st.size, mtime: st.mtimeMs };
    }).sort((a, b) => b.mtime - a.mtime);
  } catch { return []; }
}
function handoffRead(name) {
  const n = basename(String(name || ''));
  if (!/^交接.*\.md$/.test(n)) return null;
  try { return readFileSync(join(docsDir(), n), 'utf8'); } catch { return null; }
}

// ---------- 服务端口探活 ----------
function portUp(port, host = '127.0.0.1', timeout = 350) {
  return new Promise((resolve) => {
    const s = new Socket();
    let done = false;
    const fin = (v) => { if (!done) { done = true; try { s.destroy(); } catch { /* ignore */ } resolve(v); } };
    s.setTimeout(timeout, () => fin(false));
    s.once('error', () => fin(false));
    s.once('connect', () => fin(true));
    try { s.connect(port, host); } catch { fin(false); }
  });
}
async function statusList() {
  const want = readSettings().houseLink ? [[8098, 'mama_phone'], [8099, 'xiao_backend'], [8096, 'xiao_hands']] : [];
  const ports = [];
  for (const [port, nm] of want) ports.push({ port, name: nm, up: await portUp(port) });
  return { now: Date.now(), sessions: getIndex(false).length, ports };
}

// ---------- 会话间的联系 ----------
// 三种边：branch（parentSession 分支）、same-title（同名）、topic（共同话题词）
const TOPIC_WORDS = ['记忆', '星图', '工作台', '会话', '插件', '人格', '开源', '音乐', '猫娘', '剑灵', '赛博', '分身', '面板', '家里', '身体', '日记', '梦', '群聊', 'QQ', 'B站', '桌宠', '图片', '像素', '算法', '广告', '新葡京', '雷霆', 'Python', 'API', 'DSH', 'Harness', 'Agent', 'GitHub', 'DeepSeek', 'NapCat', 'Node', '3D', '提示词', '值守', '工具', '厨房', '柜子', '家页面', '浏览器', '手机', '后台', '睡眠', '循环', '模型', '测试', '部署', '服务器', '接口', '文件', '脚本', '聊天', '私聊', '女儿', '猫耳', '尾巴', '触手', '新会话', '开场'];
const TOPIC_ASCII_STOP = new Set(['data', 'docs', 'file', 'files', 'json', 'jsonl', 'node', 'http', 'https', 'true', 'false', 'this', 'that', 'with', 'from', 'have', 'will', 'your', 'just', 'like', 'need', 'read', 'make', 'what', 'when', 'then', 'than', 'them', 'they', 'once', 'over', 'also', 'into', 'about', 'after', 'before', 'should', 'could', 'would', 'there', 'their', 'which', 'where', 'while', 'using', 'used', 'more', 'most', 'some', 'such', 'only', 'even', 'much', 'very', 'back', 'down', 'last', 'next', 'first', 'second', 'third', 'current', 'runtime', 'context']);
function sessionTopicSet(s) {
  const text = `${s.title || ''} ${s.firstUser || ''}`;
  const lower = text.toLowerCase();
  const set = new Set();
  for (const w of TOPIC_WORDS) if (lower.includes(w.toLowerCase())) set.add(w === 'DSH' ? 'DSH' : w);
  for (const w of text.match(/[A-Za-z][A-Za-z0-9_-]{3,}/g) || []) {
    const lw = w.toLowerCase();
    if (TOPIC_ASCII_STOP.has(lw)) continue;
    set.add(lw);
  }
  return set;
}
function graphData() {
  const list = getIndex(false).filter((s) => !(s.title === '(空会话)' && !s.firstUser));
  const byId = new Map(list.map((s) => [s.id, s]));
  const nodes = list.map((s) => ({
    id: s.id, title: s.title, cwd: s.cwd, workspace: s.workspace,
    lastAt: s.lastAt, size: s.size, createdAt: s.createdAt,
    parentSession: s.parentSession || null, isSeeded: !!s.isSeeded,
    firstUser: s.firstUser || '',
    topics: [...sessionTopicSet(s)],
  }));
  const edges = [];
  const seen = new Set();
  const pairKey = (a, b) => (a < b ? a + '|' + b : b + '|' + a);
  const add = (a, b, kind, label) => {
    if (!byId.has(a) || !byId.has(b) || a === b) return;
    const k = pairKey(a, b);
    const old = seen.has(k) ? edges.find((e) => pairKey(e.a, e.b) === k) : null;
    if (old) { if (kind === 'branch') { old.kind = 'branch'; old.label = label; } return; }
    seen.add(k);
    edges.push({ a, b, kind, label });
  };
  for (const s of list) if (s.parentSession) add(s.parentSession, s.id, 'branch', '分支');
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      if (seen.has(pairKey(a.id, b.id))) continue;
      if (a.title && a.title === b.title && a.title !== '(空会话)') { add(a.id, b.id, 'same-title', '同题'); continue; }
      const ta = new Set(sessionTopicSet(a)), tb = new Set(sessionTopicSet(b));
      const shared = [...ta].filter((w) => tb.has(w));
      if (shared.length) {
        shared.sort((x, y) => x.length - y.length);
        add(a.id, b.id, 'topic', shared.slice(0, 4).join(' · '));
      }
    }
  }
  return { nodes, edges };
}

// ---------- HTTP ----------
function json(res, code, obj) {
  try {
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(obj));
  } catch { /* ignore */ }
}
function readBody(req, limit = 300000) {
  return new Promise((resolve, reject) => {
    let d = '';
    req.on('data', (c) => { d += c; if (d.length > limit) { reject(new Error('too large')); try { req.destroy(); } catch { /* ignore */ } } });
    req.on('end', () => resolve(d));
    req.on('error', reject);
  });
}

async function route(req, res, path, url) {
  const method = req.method || 'GET';
  if (method === 'GET' && (path === '/' || path === '/index.html')) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(pageHtml());
    return;
  }
  if (method === 'GET' && path === '/api/sessions') {
    const sessions = getIndex(url.searchParams.has('fresh'));
    try { backfillSessions(); } catch { /* ignore */ }
    json(res, 200, { sessions, at: Date.now() }); return;
  }
  if (method === 'GET' && path === '/api/settings') { json(res, 200, settingsForClient()); return; }
  if (method === 'POST' && path === '/api/settings') {
    const body = JSON.parse((await readBody(req)) || '{}');
    writeSettings(body);
    json(res, 200, settingsForClient()); return;
  }
  if (method === 'GET' && path === '/api/shared') { json(res, 200, readShared()); return; }
  if (method === 'POST' && path === '/api/shared') {
    const body = JSON.parse((await readBody(req)) || '{}');
    const sh = readShared();
    if (body.action === 'remove') { sh.items = sh.items.filter((x) => x.id !== body.id); }
    else {
      const id = String(body.id || ('i' + Date.now().toString(36)));
      const old = sh.items.find((x) => x.id === id);
      if (old) { if (body.label != null) old.label = String(body.label).slice(0, 80); if (body.value != null) old.value = String(body.value).slice(0, 2000); if (body.note != null) old.note = String(body.note).slice(0, 400); }
      else sh.items.push({ id, label: String(body.label || '').slice(0, 80), value: String(body.value || '').slice(0, 2000), note: String(body.note || '').slice(0, 400) });
    }
    json(res, 200, writeShared(sh)); return;
  }
  if (method === 'GET' && path === '/api/memory') {
    try { backfillSessions(); } catch { /* ignore */ }
    const q = url.searchParams.get('q') || '';
    const lim = Number(url.searchParams.get('limit')) || 200;
    json(res, 200, { items: memoryList(q, lim), household: houseMemoryList(q, 120), houseLink: readSettings().houseLink }); return;
  }
  if (method === 'POST' && path === '/api/memory') {
    const body = JSON.parse((await readBody(req)) || '{}');
    if (body.action === 'remove') {
      // 按 at 精确删一条
      try {
        const t = Number(body.at);
        const lines = readFileSync(MEMORY_FILE, 'utf8').split('\n').filter((l) => l.trim());
        const keep = lines.filter((l) => { try { return JSON.parse(l).at !== t; } catch { return true; } });
        writeFileSync(MEMORY_FILE, keep.join('\n') + (keep.length ? '\n' : ''));
      } catch { /* ignore */ }
      json(res, 200, { ok: true }); return;
    }
    const e = memoryAdd(body);
    json(res, e ? 200 : 400, e ? { ok: true, item: e } : { ok: false, error: 'text required' }); return;
  }
  if (method === 'GET' && path === '/api/persona') { json(res, 200, { text: readPersona() }); return; }
  if (method === 'POST' && path === '/api/persona') {
    const body = JSON.parse((await readBody(req)) || '{}');
    json(res, 200, { text: writePersona(body.text) }); return;
  }
  if (method === 'GET' && path === '/api/handoffs') { json(res, 200, { docs: handoffList() }); return; }
  if (method === 'GET' && path === '/api/handoff') {
    const c = handoffRead(url.searchParams.get('name'));
    json(res, c == null ? 404 : 200, c == null ? { error: 'not found' } : { content: c }); return;
  }
  if (method === 'GET' && path === '/api/graph') { json(res, 200, graphData()); return; }
  if (method === 'GET' && path === '/api/ui-log') {
    const stage = String(url.searchParams.get('stage') || '').slice(0, 60);
    if (stage) { try { writeFileSync(join(WB_DIR, 'ui.log'), `${new Date().toISOString()} ${stage} ua=${String((req.headers && req.headers['user-agent']) || '').slice(0, 100)}\n`, { flag: 'a' }); } catch { /* ignore */ } }
    json(res, 200, { ok: true }); return;
  }
  if (method === 'GET' && path === '/api/starurl') {
    if (!readSettings().houseLink) { json(res, 200, { url: '' }); return; }
    let pin = '';
    try { const c = JSON.parse(readFileSync(join(CYBER_DIR, 'config.json'), 'utf8')); pin = String((c.bridge && c.bridge.phone_pin) || ''); } catch { /* ignore */ }
    json(res, 200, { url: 'http://127.0.0.1:8098/starmap' + (pin ? '?pin=' + encodeURIComponent(pin) : '') }); return;
  }
  if (method === 'GET' && path === '/api/status') { json(res, 200, await statusList()); return; }
  json(res, 404, { error: 'not found', path });
}

export function apply(ctx) {
  const setup = (c) => {
    try {
      const ws = (c && c.webServer) || (ctx && ctx.webServer);
      if (!ws || typeof ws.register !== 'function') {
        console.warn('[workbench] 没拿到 webServer.register，插件跳过（DSH 不受影响）');
        return;
      }
      const off = ws.register({
        kind: 'prefix',
        path: '/workbench',
        handler: (req, res) => {
          try {
            const raw = String(req.url || '/');
            const url = new URL(raw, 'http://localhost');
            let p = raw.split('?')[0];
            if (p === '/workbench') p = '/';
            else if (p.startsWith('/workbench/')) p = p.slice('/workbench'.length);
            else if (p.startsWith('/workbench')) p = p.slice('/workbench'.length);
            try {
              if (p === '/' || p === '/index.html') writeFileSync(join(WB_DIR, 'ui.log'), `${new Date().toISOString()} page-http ua=${String((req.headers && req.headers['user-agent']) || '').slice(0, 100)}\n`, { flag: 'a' });
            } catch { /* ignore */ }
            route(req, res, p, url).catch((e) => { json(res, 500, { error: String((e && e.message) || e) }); });
          } catch (e) {
            json(res, 500, { error: String((e && e.message) || e) });
          }
        },
      });
      try { if (c && typeof c.on === 'function') c.on('dispose', () => { try { off(); } catch { /* ignore */ } }); } catch { /* ignore */ }
    } catch (e) {
      console.warn('[workbench] 注册失败（DSH 不受影响）：' + (e && e.message ? e.message : e));
    }
  };
  // 人格 + 共享记忆：每轮组装系统提示词时拼进去（照 dsh-context 的 systemPrompt.section 用法）
  const setupPrompt = (c) => {
    try {
      const sp = (c && c.systemPrompt) || (ctx && ctx.systemPrompt);
      if (!sp || typeof sp.section !== 'function' || typeof sp.getSectionOrder !== 'function') {
        console.warn('[workbench] 没拿到 systemPrompt，人格/记忆注入跳过');
        return;
      }
      const base = Number(sp.getSectionOrder('DEPLOYMENT_PERSONA_SUFFIX')) || 0;
      sp.section({ name: 'workbench:persona', order: base + 1000, text: () => (readSettings().syncPersona ? readPersona().trim() : ''), interpolate: false });
      sp.section({ name: 'workbench:memory', order: base + 1001, text: () => memoryPrompt(), interpolate: false });
      console.log('[workbench] 已注册 人格/记忆 systemPrompt 段');
    } catch (e) {
      console.warn('[workbench] systemPrompt 注册失败：' + (e && e.message ? e.message : e));
    }
  };
  try {
    if (typeof ctx.inject === 'function') {
      ctx.inject(['webServer'], setup);
      ctx.inject(['systemPrompt'], setupPrompt);
    } else {
      setup(ctx);
      setupPrompt(ctx);
    }
  } catch (e) {
    console.warn('[workbench] inject 失败：' + (e && e.message ? e.message : e));
  }
}
