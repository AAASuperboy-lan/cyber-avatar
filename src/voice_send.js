// 🎙 让她「会说话」· 发送侧（2026-11-01 爸爸让我研究 TTS；给她接上真语音）
//
// 链路（今天已实测走通过一次，message_id=2104637827）：
//   文字 → ttsSay()（本地 SAPI5「瑶瑶」儿童音）→ wav
//        → docker cp 进 NapCat 容器（容器读不到 Windows 路径）
//        → 走 OneBot11 WS 发 record 段
//
// 为什么不用 edge-tts：那条走微软云，这台机器上不通/不稳（群里那位失败率 100%）。
import { execFileSync } from 'node:child_process';
import { existsSync, rmSync, statSync } from 'node:fs';
import { ttsSay } from '../tools/tts_say.mjs';
import { connectWS } from './ws_raw.js';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WSL_DISTRO = 'napcat-docker';
const WS_URL = 'ws://127.0.0.1:3001';

function sh(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { encoding: 'utf8', windowsHide: true, timeout: 120000, ...opts });
}

/** 把 wav 送进容器，返回容器内路径 */
function pushIntoContainer(localPath) {
  const winPath = localPath.replace(/\//g, '\\');
  const mnt = '/mnt/' + winPath.replace(/^([A-Za-z]):/, (m, d) => d.toLowerCase()).replace(/\\/g, '/');
  const name = 'xiao_voice_' + Date.now() + '.wav';
  const inContainer = '/app/napcat/cache/' + name;
  sh('wsl.exe', ['-d', WSL_DISTRO, '-e', 'docker', 'cp', mnt, 'napcat:' + inContainer]);
  return inContainer;
}

/** 通过 NapCat WS 发一条语音（record 段） */
async function sendRecord({ toUserId, fileInContainer }) {
  const ws = await connectWS(WS_URL, {});
  try {
    const echo = 'voice-' + Date.now();
    const payload = {
      action: 'send_private_msg',
      params: { user_id: Number(toUserId), message: [{ type: 'record', data: { file: fileInContainer } }] },
      echo,
    };
    return await new Promise((resolve) => {
      let done = false;
      const finish = (r) => { if (!done) { done = true; resolve(r); } };
      ws.on('message', (m) => {
        try {
          const j = JSON.parse(String(m));
          if (j.echo === echo) finish({ ok: j.retcode === 0 || j.status === 'ok', retcode: j.retcode, messageId: j.data && j.data.message_id });
        } catch { /* ignore */ }
      });
      ws.send(JSON.stringify(payload));
      setTimeout(() => finish({ ok: false, error: '等回执超时' }), 15000);
    });
  } finally {
    try { ws.close(); } catch { /* ignore */ }
  }
}

/**
 * 给她一句话，让她用「瑶瑶」的声音发给某个 QQ 私聊
 * @param {{toUserId:number|string, text:string, loli?:boolean, cleanup?:boolean}} o
 */
export async function sendVoice({ toUserId, text, loli = true, cleanup = true } = {}) {
  const to = Number(String(toUserId || '').replace(/\D/g, '')) || 0;
  if (!to) return { ok: false, error: '没给收件人 QQ' };
  const body = String(text || '').trim();
  if (!body) return { ok: false, error: '没给要说的内容' };
  if (body.length > 200) return { ok: false, error: '太长了（语音控制在 200 字内，太长的 wav 又大又难听）' };

  // ① 合成
  const t = ttsSay({ text: body, loli });
  if (!t.ok || !t.path) return { ok: false, stage: 'tts', error: t.error || '合成失败' };
  let containerPath = '';
  try {
    // ② 送进容器
    containerPath = pushIntoContainer(t.path);
  } catch (e) {
    return { ok: false, stage: 'copy', error: '送进容器失败：' + (e.message || '').slice(0, 120), wav: t.path };
  }
  // ③ 发
  const r = await sendRecord({ toUserId: to, fileInContainer: containerPath });
  // ④ 清理（本地 wav + 容器里的）
  if (cleanup) {
    try { rmSync(t.path, { force: true }); } catch { /* ignore */ }
    try { sh('wsl.exe', ['-d', WSL_DISTRO, '-e', 'docker', 'exec', 'napcat', 'rm', '-f', containerPath]); } catch { /* ignore */ }
  }
  return { ...r, stage: r.ok ? 'done' : 'send', to, text: body, wav: t.path };
}

export function describeVoice(r) {
  if (!r) return '语音：没结果';
  if (r.ok) return `🎙 语音发出去了（发给 ${r.to}，message_id=${r.messageId || '?'}）：「${String(r.text).slice(0, 40)}」`;
  const where = r.stage === 'tts' ? '合成' : r.stage === 'copy' ? '送进容器' : r.stage === 'send' ? '发送' : '流程';
  return `🎙 语音没发成（卡在${where}）：${r.error || r.retcode || '未知'}`;
}
