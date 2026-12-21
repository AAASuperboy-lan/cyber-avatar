// 本地兜底模型 vs 云端主模型：到底"更强"还是"更快"？（爸爸 2026-10-01 问的）
//
// 背景：他电脑上装着 Ollama，本机就有 `qwen2.5:3b`（1.8GB / Q4_K_M / 3.1B 参数）。
//   它是**兜底**：DeepSeek 调不通（断网/限流/报错）时，她才不会彻底哑掉。
//   2026-09-30 夜里出过一次事故：兜底配置指向的 `cyber-avatar:latest` 被删掉了（只剩 qwen2.5:3b），
//   于是 DeepSeek 一报 400，兜底也跟着 404 —— 那晚的记忆归档全废。现在配置已改回 qwen2.5:3b。
//
// 这个脚本用同一道题各跑一次，给出真实的耗时与速度（不是"感觉上更快"）：
//   ① 本地 qwen2.5:3b（本机 Ollama，127.0.0.1:11434）
//   ② 云端 deepseek-chat（api.deepseek.com）
// 用法：node tools/model_speed.mjs [题目]
import { loadConfig } from '../src/config.js';

const cfg = loadConfig();
const local = cfg.local_llm || {};
const ds = cfg.deepseek || {};
const PROMPT = process.argv[2] || '用三句话介绍一下福州，口语一点。';

async function run(name, { url, key, model, maxTokens = 300 }) {
  const body = {
    model,
    messages: [{ role: 'system', content: '你是剑灵「女儿」，说话口语、简短。' }, { role: 'user', content: PROMPT }],
    temperature: 0.8, stream: false, max_tokens: maxTokens,
  };
  const t0 = Date.now();
  let firstByteMs = 0;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(180000),
    });
    firstByteMs = Date.now() - t0;
    const data = await res.json();
    const ms = Date.now() - t0;
    if (!res.ok) return { name, model, ok: false, ms, err: JSON.stringify(data).slice(0, 200) };
    const text = data?.choices?.[0]?.message?.content || '';
    const outTokens = data?.usage?.completion_tokens || Math.round(text.length / 1.6);   // 中文约 1.6 字/token
    return { name, model, ok: true, ms, firstByteMs, outTokens, tps: outTokens / (ms / 1000), text };
  } catch (e) {
    return { name, model, ok: false, ms: Date.now() - t0, err: e.message };
  }
}

console.log(`题目：${PROMPT}\n`);
const a = await run('本地兜底', { url: String(local.base_url || 'http://127.0.0.1:11434/v1').replace(/\/+$/, '') + '/chat/completions', model: local.model || 'qwen2.5:3b' });
console.log(`① ${a.name}（${a.model}）`);
console.log(a.ok ? `   用时 ${a.ms}ms ｜ 输出约 ${a.outTokens} tokens ｜ 约 ${a.tps.toFixed(1)} token/s\n   「${a.text.replace(/\s+/g, ' ').slice(0, 120)}」` : `   ❌ 失败：${a.err}`);
const b = await run('云端主模型', { url: String(ds.base_url || 'https://api.deepseek.com').replace(/\/+$/, '') + '/chat/completions', key: ds.api_key, model: ds.model || 'deepseek-chat' });
console.log(`② ${b.name}（${b.model}）`);
console.log(b.ok ? `   用时 ${b.ms}ms ｜ 输出约 ${b.outTokens} tokens ｜ 约 ${b.tps.toFixed(1)} token/s\n   「${b.text.replace(/\s+/g, ' ').slice(0, 120)}」` : `   ❌ 失败：${b.err}`);
console.log('\n（本机模型不花 API 费、断网也能跑，但只有 3B 参数；云端模型强得多，慢一点也值。）');
