// 📚 公共梗库同步（2026-11-22 父亲问「有没有网络梗公共梗库」）
//
// 用的是 cnmeme.wiki 的公开词库（6792 条），通过 dsh-memewiki 仓库里那份 SQLite 拿，
// 因为 cnmeme.wiki 的 API 在咱这台机器上连不通，GitHub 能通。
//
// 用法：
//   node tools/meme_sync.mjs            # 下载/更新 data/memes.db，再导出成 json
//   node tools/meme_sync.mjs --export   # 只把已有 .db 导出成 json
//
// 产物：
//   data/memes.db                      原库（只读用，别手改）
//   data/persona/memes_public.json     [{term, meaning, usage, origin, tags, aliases}]
//
// 之后用 node tools/slang_import.mjs --group <群号> --public --only 冰冰冰
// 就能把公共词条写进某个群的梗库。

import { readFileSync, writeFileSync, existsSync, statSync, copyFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const ROOT = '<repo>/';
const DB = ROOT + 'data/memes.db';
const OUT = ROOT + 'data/persona/memes_public.json';
const API_BLOB = 'https://api.github.com/repos/thawline/dsh-memewiki/git/blobs/359045aa0797a3a1c47880488acdb73a5a6bad2e';

function log(...a) { console.log(...a); }

async function download() {
  log('从 GitHub 拉公共梗库（约 16MB，慢一点）…');
  const t0 = Date.now();
  const r = await fetch(API_BLOB, { headers: { 'user-agent': 'cyber-avatar', accept: 'application/vnd.github.raw' } });
  if (!r.ok) throw new Error('下载失败 HTTP ' + r.status);
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length < 1000000 || buf.slice(0, 15).toString() !== 'SQLite format 3') {
    throw new Error('拿到的不是 SQLite（' + buf.length + 'B）');
  }
  if (existsSync(DB)) copyFileSync(DB, DB + '.bak-' + Date.now());
  writeFileSync(DB, buf);
  log(`下载完成 ${(buf.length / 1048576).toFixed(2)}MB，用时 ${((Date.now() - t0) / 1000).toFixed(0)}s`);
}

function exportJson() {
  if (!existsSync(DB)) throw new Error('还没有 data/memes.db，先跑一次不带 --export 的');
  const db = new DatabaseSync(DB, { readOnly: true });
  const rows = db.prepare('SELECT title, summary, usage, origin, tags, aliases FROM memes').all();
  const list = rows.map((r) => ({
    term: String(r.title || '').trim(),
    meaning: String(r.summary || '').trim(),
    usage: String(r.usage || '').trim(),
    origin: String(r.origin || '').trim(),
    tags: String(r.tags || '').split(/[,，]/).map((x) => x.trim()).filter(Boolean),
    aliases: String(r.aliases || '').split(/[,，]/).map((x) => x.trim()).filter(Boolean),
  })).filter((x) => x.term);
  writeFileSync(OUT, JSON.stringify(list, null, 1), 'utf8');
  db.close();
  log(`导出 ${list.length} 条 → data/persona/memes_public.json（${(statSync(OUT).size / 1048576).toFixed(2)}MB）`);
}

try {
  if (!process.argv.includes('--export')) await download();
  exportJson();
} catch (e) {
  console.error('出错：', e.message);
  if (existsSync(DB)) {
    console.error('（已有 data/memes.db，可以先用 --export 导出）');
  }
  process.exit(1);
}
