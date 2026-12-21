// 📥 收件箱：爸爸/女儿 通过 QQ 传文件给她时，自动落盘到 data/inbox/
// 2026-11-01 爸爸：「皮套一时半会来不了，可能会通过女儿那边传过来」
// 背景：NapCat 会推 notice（offline_file / group_upload），带 url；她原来的代码完全没接这类事件。
// 这里补上：主人（爸爸）或她自己的号发来的文件 → 下载保存 → 记一笔，等我这边取用。
// 安全：只收主人发的；单文件 ≤ 200MB；只落到 data/inbox/，不执行、不覆盖同名。
import { createWriteStream, existsSync, mkdirSync, readdirSync, statSync, appendFileSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const INBOX = join(ROOT, 'data', 'inbox');
const LEDGER = join(ROOT, 'data', 'inbox', '_收到的文件.md');
const MAX_BYTES = 200 * 1024 * 1024;

function safeName(name) {
  const base = basename(String(name || 'file')).replace(/[\\/:*?"<>|]/g, '_').slice(0, 120);
  return base || 'file';
}

/** 从 notice 事件里抠出文件信息（兼容 private 的 offline_file 与群的 group_upload） */
export function extractFile(evt) {
  const n = evt && evt.raw ? evt.raw : (evt || {});
  const inner = n.notice_type === 'offline_file' ? n.file : (n.file || {});
  const name = inner.name || n.file_name || inner.file_name || n.filename || '';
  const url = inner.url || n.url || inner.file_url || '';
  const size = Number(inner.size || n.file_size || 0);
  if (!name && !url) return null;
  return { name: safeName(name), url: String(url || ''), size, kind: n.notice_type || '' };
}

/** 下载并保存；返回 { ok, path, name, size } */
export async function saveInboundFile({ name, url, size = 0 }) {
  if (!url) return { ok: false, error: '这个文件没有直链（NapCat 没给 url）' };
  if (size > MAX_BYTES) return { ok: false, error: `文件太大（${Math.round(size / 1048576)}MB > 200MB 上限）` };
  mkdirSync(INBOX, { recursive: true });
  let target = join(INBOX, name);
  let n = 1;
  while (existsSync(target)) {
    const dot = name.lastIndexOf('.');
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    target = join(INBOX, `${stem}-${n}${ext}`);
    n++;
    if (n > 50) return { ok: false, error: '同名文件太多' };
  }
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(180000) });
    if (!r.ok) return { ok: false, error: `下载失败 HTTP ${r.status}` };
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > MAX_BYTES) return { ok: false, error: '实际大小超限' };
    const fs = await import('node:fs');
    fs.writeFileSync(target, buf);
    const line = `- ${new Date().toLocaleString('zh-CN')} ｜ ${basename(target)} ｜ ${Math.round(buf.length / 1024)} KB ｜ 来自「文件收件箱」\n`;
    appendFileSync(LEDGER, line, 'utf8');
    return { ok: true, path: target, name: basename(target), size: buf.length };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/** 给看门/她用的清单 */
export function listInbox() {
  try {
    if (!existsSync(INBOX)) return [];
    return readdirSync(INBOX).filter((f) => !f.startsWith('_')).map((f) => {
      const st = statSync(join(INBOX, f));
      return { name: f, size: st.size, at: st.mtimeMs };
    }).sort((a, b) => b.at - a.at);
  } catch { return []; }
}

export function describeInbox() {
  const list = listInbox();
  if (!list.length) return '收件箱是空的（data/inbox/）';
  return '收件箱（data/inbox/）：\n' + list.slice(0, 12).map((x) =>
    `· ${x.name}（${Math.round(x.size / 1024)} KB，${new Date(x.at).toLocaleString('zh-CN')}）`).join('\n');
}
