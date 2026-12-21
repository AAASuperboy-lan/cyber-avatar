// 📨 B 站「下令」通道（2026-11-04 爸爸：我在 B 站 @ 女儿 下达的命令也要能执行）
//
// 先说清一个技术事实（她当时的担心方向对、理由不对）：
//   · B 站评论的**昵称**可以随便改、可以撞，但**作者 mid 是服务端给的，冒充不了**。
//   · 所以"只认 mid"在安全上等价于"只认 QQ 号"，比认昵称严格得多。
// 但光认 mid 还不够——要防"转发/截图式伪造"，只认我们**通过接口真拉到的那条评论**，且加三道闸：
//   ① mid 必须等于 config.bilibili.owner_mid
//   ② 必须带口令（config.bilibili.command.passcode）
//   ③ 命令走**白名单**，不是把整个 agent 打开（不碰配置、不碰文件、不花钱）
//
// 支持的命令（后面可以扩）：
//   状态          → 回一句她/服务的现状
//   说：<文本>    → 把这句话发到爸爸的 QQ 私聊
//   查：<关键词>  → 记一笔待办，等她/我下次处理（不即时执行重活）
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const STATE = join(ROOT, 'data', 'bili_command.json');

const load = () => { try { return existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : {}; } catch { return {}; } };
const save = (s) => { try { writeFileSync(STATE, JSON.stringify(s, null, 2) + '\n', 'utf8'); } catch { /* ignore */ } };

export function commandCfg(cfg = null) {
  const raw = (cfg && cfg.bilibili && cfg.bilibili.command) || {};
  return {
    enabled: raw.enabled === true,
    owner_mid: Number((cfg && cfg.bilibili && cfg.bilibili.owner_mid) || 0),
    passcode: String(raw.passcode || ''),
    per_hour: Number(raw.per_hour ?? 3),
  };
}

/** 从评论内容里认出命令：必须带口令（若有）+ 命令词 */
export function parseBiliCommand(text, c) {
  const raw = String(text || '').replace(/\s+/g, ' ').trim();
  if (!raw) return null;
  let body = raw;
  if (c.passcode) {
    if (!body.includes(c.passcode)) return null;
    body = body.split(c.passcode).join(' ').trim();
  }
  body = body.replace(/^@[^\s]+\s*/, '').trim();      // 去掉 「@女儿-official」
  body = body.replace(/^[#＃]\s*/, '').trim();
  if (/^状态$/.test(body) || /^(在吗|在不在)$/.test(body)) return { kind: 'status', arg: '' };
  let m = body.match(/^(说|发消息)[:：]\s*([\s\S]+)$/);
  if (m) return { kind: 'say', arg: m[2].trim().slice(0, 300) };
  m = body.match(/^(查|记)[:：]\s*([\s\S]+)$/);
  if (m) return { kind: 'note', arg: m[2].trim().slice(0, 300) };
  return null;
}

/** 频次闸门：每小时 per_hour 条 */
export function commandAllowed(c, now = Date.now()) {
  const st = load();
  const hits = (Array.isArray(st.hits) ? st.hits : []).filter((t) => now - Number(t) < 3600000);
  return { allow: hits.length < c.per_hour, used: hits.length, left: Math.max(0, c.per_hour - hits.length), hits };
}

export function noteCommandUse(now = Date.now()) {
  const st = load();
  const hits = (Array.isArray(st.hits) ? st.hits : []).filter((t) => now - Number(t) < 3600000);
  hits.push(now);
  st.hits = hits.slice(-20);
  save(st);
}

export function describeBiliCommand(r) {
  if (!r) return 'B站命令：没结果';
  if (r.skipped) return `B站命令：跳过（${r.skipped}）`;
  if (!r.ok) return `B站命令：没办成（${r.error || ''}）`;
  return `B站命令：${r.kind} 已处理`;
}
