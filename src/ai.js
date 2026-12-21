// LLM 调用封装：**只用 DeepSeek**。
//
// ⚠ 2026-10-01 爸爸的决定：「本地模型保持部署，但是不要让它作为女儿的兜底了，女儿也不需要兜底模型这块的设置了」。
//   以前是 DeepSeek 主用 → 失败切本地 Qwen(Ollama) 兜底，配置里还有一整套 local_llm / primary_llm 开关
//   （控制台设置页、`设置 本地模型`、`设置 主导` 都能改）。
//   现在：**本地模型继续装着、继续能跑**（存档、训练、对比还能用），但**不参与她的生成**——
//   DeepSeek 不通就照实报错（"做不到就说做不到"，而不是悄悄换成 3B 小模型答一句像模像样的废话）。
//   她的配置里也不再保留兜底模型相关的任何设置项。
import { loadConfig } from './config.js';
import { log, logErr, sleep, sanitizeLlmText } from './utils.js';
import { recordPrompt } from './devtools.js';
// 📊 用量记账：拿到 response 后记 data/dev/token_usage.jsonl（跟 recordPrompt 各写各的文件，互不影响）
import { recordUsage } from './token_usage.js';

// 统计最近一次使用的引擎，供日志/状态展示（现在只会是 deepseek）
export const engineState = { last: 'deepseek', lastFallbackAt: 0, failures: 0 };

// 本地 Ollama 的地址（**只用于只读体检/训练素材导出**，不参与生成；不再是她的配置项）
const LOCAL_OLLAMA_BASE = String(process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434/v1').replace(/\/+$/, '');

/**
 * 🛡 最后一道闸：**所有**发出去的 messages 都先洗干净。
 * 2026-09-30 的事故（见 utils.sanitizeLlmText 注释）就是某个调用方 slice 出了一个孤立代理项，
 * 服务端解析请求体 400，一整晚的记忆归档全废。放在这里 = 谁调都不会再踩。
 */
export function cleanMessages(messages) {
  if (!Array.isArray(messages)) return messages;
  return messages.map((m) => {
    if (!m || typeof m !== 'object') return m;
    if (typeof m.content === 'string') {
      const c = sanitizeLlmText(m.content);
      return c === m.content ? m : { ...m, content: c };
    }
    if (Array.isArray(m.content)) {
      return { ...m, content: m.content.map((p) => (p && typeof p.text === 'string' ? { ...p, text: sanitizeLlmText(p.text) } : p)) };
    }
    return m;
  });
}

async function postChat({ baseUrl, apiKey, model, messages, temperature, json, maxTokens, timeoutMs = 90000, label = '', tools = null, gid = '' }) {
  const url = String(baseUrl).replace(/\/+$/, '') + '/chat/completions';
  const clean = cleanMessages(messages);
  const body = { model, messages: clean, temperature, stream: false };
  if (json) body.response_format = { type: 'json_object' };
  if (maxTokens) body.max_tokens = maxTokens;
  // 🔧 开发者模式：把**真的**这一份（洗干净之后的完整提示词 + 工具清单）记下来给控制台看
  //    （只在开发者模式开着时写；关着的时候 recordPrompt 直接返回 null，一点开销都没有）
  try { recordPrompt({ label, model, messages: clean, tools, kind: json ? 'json' : 'chat' }); } catch { /* 记不上不影响调用 */ }
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status}: ${detail.slice(0, 200)}`);
  }
  const data = await res.json();
  // 📊 用量记账：response.usage 原样记下（prompt/completion/total + 时间戳 + 模型名 + 群号）。
  //    接口没返回 usage 也照记一条（token 记 null、标 no_usage=true）——不许编数字，也不许静默丢。
  try { recordUsage({ model, gid, label, where: 'ai.callChat', usage: data?.usage }); } catch { /* 记账失败不影响生成 */ }
  const content = data?.choices?.[0]?.message?.content ?? '';
  if (!content) throw new Error('返回空内容');
  return content.trim();
}

/**
 * 本地模型现在的定位：**只是装着、能跑**（离线存档、训练素材、速度对比用得上），
 * 但**不会**被当成她的生成兜底。这里只做一个只读体检（拿得到 Ollama 上装了哪些模型）。
 */
export async function localModelStatus() {
  try {
    const r = await fetch(`${LOCAL_OLLAMA_BASE}/models`, { signal: AbortSignal.timeout(4000) });
    if (!r.ok) return { ok: false, models: [], error: `HTTP ${r.status}` };
    const j = await r.json();
    const models = (j.data || []).map((m) => m.id);
    return { ok: models.length > 0, models, error: '' };
  } catch (e) {
    return { ok: false, models: [], error: e.message };
  }
}

// 主入口：**只用 DeepSeek**（重试 2 次；失败就抛错，不再切本地）
export async function callChat(messages, opts = {}) {
  const cfg = loadConfig();
  const ds = cfg.deepseek || {};
  const { json = false, maxTokens } = opts;
  const label = String(opts.label || '未标注通道');   // 🔧 开发者模式里这一条显示成哪个通道
  if (!ds.api_key) throw new Error('未配置 DeepSeek API Key（本地模型只部署、不参与生成，所以没 Key 就是答不了）');
  const model = opts.model || ds.model || 'deepseek-chat';
  const temperature = opts.temperature ?? ds.temperature ?? 1.0;
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const out = await postChat({
        baseUrl: ds.base_url || 'https://api.deepseek.com', apiKey: ds.api_key,
        model, messages, temperature, json, maxTokens, label, tools: opts.tools,
        gid: opts.gid || '',        // 📊 记账用：哪个群调的就写哪个群号（没有群就空）
      });
      engineState.last = 'deepseek';
      return out;
    } catch (e) {
      lastErr = e;
      logErr(`DeepSeek 调用失败(第${attempt + 1}次): ${e.message}`);
      await sleep(700 * (attempt + 1));
    }
  }
  engineState.failures++;
  // 不再有本地兜底：说清是哪一步失败（别拿 3B 小模型的胡话糊弄爸爸）
  throw new Error(`DeepSeek 调用失败：${lastErr?.message || '未知原因'}（本地模型只部署、不参与生成）`);
}

export async function callChatJSON(messages, opts = {}) {
  const raw = await callChat(messages, { ...opts, json: true });
  try {
    return JSON.parse(raw);
  } catch {
    const m = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (m) { try { return JSON.parse(m[1]); } catch { /* fallthrough */ } }
    throw new Error('AI 未返回合法 JSON: ' + raw.slice(0, 200));
  }
}

export function sys(msg) { return { role: 'system', content: msg }; }
export function user(msg) { return { role: 'user', content: msg }; }
export function asst(msg) { return { role: 'assistant', content: msg }; }

// 健康检查：{deepseek:bool, local:{ok, model, models}}（local 只是"本地装着的模型"，**不参与生成**）
export async function checkEngines() {
  const cfg = loadConfig();
  const result = { deepseek: false, local: { ok: false, model: '', models: [] } };
  try {
    const out = await postChat({
      baseUrl: cfg.deepseek?.base_url || 'https://api.deepseek.com', apiKey: cfg.deepseek?.api_key || '',
      model: cfg.deepseek?.model || 'deepseek-chat',
      messages: [{ role: 'user', content: '回复两个字：在线' }], temperature: 0, maxTokens: 12,
      label: '链路体检 checkEngines',   // 📊 体检也是真花钱的调用，照样进用量账本
    });
    result.deepseek = !!out;
  } catch (e) {
    result.deepseekError = e.message;
  }
  const local = await localModelStatus();
  result.local = { ok: local.ok, model: local.models[0] || '', models: local.models };
  if (local.error) result.local.error = local.error;
  return result;
}

export function logAiReady() {
  const cfg = loadConfig();
  const dsOk = !!cfg.deepseek?.api_key;
  log(`AI 引擎：DeepSeek ${dsOk ? '✔ 在用' : '✘ 未配置'}（本地模型只部署、不参与生成；不再有兜底）`);
}
