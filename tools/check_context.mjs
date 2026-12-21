// 验证：上下文是否只取"最近这段对话"（只读，绝不修改 config.json）
// 用法：node tools/check_context.mjs [群号...]
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const c = JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8').replace(/^\uFEFF/, ''));
console.log(`当前 behavior.context_window_minutes = ${c.behavior.context_window_minutes}（本脚本不再改写配置）`);

const { buildRecentContext, groupWindowMinutes, filterFreshLines } = await import('../src/prompt.js');
const { recentGroupMessages } = await import('../src/memory.js');

const args = process.argv.slice(2);
let gids = args.filter((x) => /^\d+$/.test(x));
if (!gids.length) {
  // 没指定就自动挑所有有本地记录的群（外加模板里提到的那两个）
  const logDir = join(ROOT, 'data', 'logs');
  const files = existsSync(logDir) ? readdirSync(logDir).filter((f) => /^\d+\.jsonl$/.test(f)) : [];
  gids = [...new Set(['100000002', '100000011', ...files.map((f) => f.replace('.jsonl', ''))])];
}

for (const gid of gids) {
  const list = recentGroupMessages(gid, 16);
  const win = groupWindowMinutes(c, gid);
  const fresh = filterFreshLines(gid, list, { cfg: c });
  console.log(`\n===== 群 ${gid}：读到 ${list.length} 条，其中 ${win} 分钟内 ${fresh.length} 条 =====`);
  // 用最后一条当"当前触发的消息"，模拟真实回复时的上下文
  const last = list[list.length - 1];
  const must = last ? { sender: last.name || last.uid, uid: last.uid, text: last.text, self: !!last.self, t: last.t } : null;
  console.log(buildRecentContext(gid, list, { cfg: c, mustInclude: must }).slice(0, 1200));
}
