// 复现 2026-09-30 夜间归档真事故（爸爸 10-01 反馈："每日群总结不是每个群都有 / 日记只看得到一个群"）
//
// 现场（data/bot_out.log 2026-09-30 16:36:48）：
//   记忆归档：模型整理失败（所有 AI 引擎都不可用：
//     HTTP 400: Failed to parse the request body as JSON: messages[1].content:
//               unexpected end of hex escape at line 1 column 13630
//   | HTTP 404: {"error":{"message":"model 'cyber-avatar' not found"…}}）
// → 6 个群全退化成本地兜底：① 每日群记忆"今天的事 0 条"、日记只写了一个群。
//
// 本脚本用**真代码 + 真数据**重放那一次调用：
//   ① 拿 data/logs_archive/2026-09-30/<群号>.jsonl 当"当天的发言"；
//   ② 调真的 archiveGroupMemory()，只把 chat 换成"**抓下 messages 再照原样发给 DeepSeek**"；
//   ③ 把抓到的 body 逐字检查：孤立代理项在哪、第 13630 列是什么、把坏字符修掉后能不能成功。
// 全程只写 data/tmp/（setStorePaths 指过去），**绝不动真记忆**。
// 用法：node tools/diag_archive_repro.mjs [群号]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'archrepro');
mkdirSync(TMP, { recursive: true });
process.env.CYBER_AVATAR_PERSONA_DIR = TMP;                  // 🚫 别碰真记忆
process.env.CYBER_AVATAR_PANEL_LOG = join(TMP, 'panel_log.txt');

const GID = process.argv[2] || '100000007';
const DAY = '2026-09-30';
const src = join(ROOT, 'data', 'logs_archive', DAY, `${GID}.jsonl`);

const { setStorePaths } = await import('../src/memory_store.js');
setStorePaths({ persona: TMP });
const { archiveGroupMemory } = await import('../src/memory_store.js');
const { loadConfig } = await import('../src/config.js');

const objs = [];
for (const l of readFileSync(src, 'utf8').split('\n')) {
  if (!l.trim()) continue;
  try { objs.push(JSON.parse(l)); } catch { }
}
console.log(`数据源 ${src}\n  当天发言 ${objs.length} 条`);

let captured = null;
const chatWithCapture = async (messages, opts) => {
  captured = { messages, opts };
  return '';                                                 // 先不发，等下面单独发（要拿到原始报错）
};
const cfg = loadConfig();
const res = await archiveGroupMemory(GID, objs, {
  chat: chatWithCapture, dayKey: DAY, now: Date.now(),
  masterQq: String(cfg.master_qq || ''), maxMembers: 60,
});
console.log(`  归档调用完成（用模型？${res.usedModel}）；抓到 messages ${captured ? captured.messages.length : 0} 条`);
if (!captured) { console.log('❌ 没抓到 messages（chat 没被调用？）'); process.exit(1); }

const full = captured.messages.map((m) => String(m.content || '')).join('\n');
console.log(`  system ${captured.messages[0].content.length} 字 / user ${captured.messages[1].content.length} 字` +
  `；整包 JSON.stringify=${JSON.stringify({ messages: captured.messages }).length} 字`);

// ---- 找孤立代理项 ----
function loneSurrogates(s) {
  const hits = [];
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const d = i + 1 < s.length ? s.charCodeAt(i + 1) : 0;
      if (!(d >= 0xdc00 && d <= 0xdfff)) hits.push({ i, kind: 'high', hex: c.toString(16) });
      else i++;
    } else if (c >= 0xdc00 && c <= 0xdfff) hits.push({ i, kind: 'low', hex: c.toString(16) });
  }
  return hits;
}
const lone = loneSurrogates(full);
console.log(`\n孤立代理项：${lone.length} 个`);
for (const h of lone.slice(0, 8)) {
  console.log(`  @${h.i} ${h.kind} U+${h.hex.toUpperCase()}  上下文：${JSON.stringify(full.slice(Math.max(0, h.i - 30), h.i + 6))}`);
}

// ---- 真发给 DeepSeek，看是否复现那条 400 ----
const ds = cfg.deepseek || {};
async function send(messages, note) {
  const bodyText = JSON.stringify({ model: ds.model || 'deepseek-chat', messages, temperature: 0.3, stream: false, max_tokens: 400 });
  const hits = loneSurrogates(bodyText);
  console.log(`\n[${note}] body=${bodyText.length} 字，body 里的孤立代理项=${hits.length}` +
    (hits.length ? `（第一处 @${hits[0].i}，附近：${JSON.stringify(bodyText.slice(Math.max(0, hits[0].i - 20), hits[0].i + 8))}）` : ''));
  try {
    const r = await fetch((ds.base_url || 'https://api.deepseek.com').replace(/\/+$/, '') + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ds.api_key}` },
      body: bodyText,
      signal: AbortSignal.timeout(120000),
    });
    const t = await r.text();
    console.log(`  → HTTP ${r.status}：${t.slice(0, 260).replace(/\s+/g, ' ')}`);
    return r.status;
  } catch (e) {
    console.log('  → 请求异常：' + e.message);
    return 0;
  }
}

writeFileSync(join(TMP, 'captured_messages.json'), JSON.stringify(captured.messages, null, 1), 'utf8');
console.log(`（原始 messages 已存 ${join(TMP, 'captured_messages.json')}）`);

const st1 = await send(captured.messages, '原样重放');
const cleaned = captured.messages.map((m) => ({
  role: m.role,
  content: String(m.content || '').replace(/[\uD800-\uDFFF]/g, '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ''),
}));
const st2 = await send(cleaned, '剔除孤立代理项 + 控制字符');
console.log(`\n结论：原样 HTTP ${st1} ／ 清洗后 HTTP ${st2}` +
  (st1 !== 200 && st2 === 200 ? '  ← 根因确认：就是文本里的坏字符把请求体搞坏了' : ''));
