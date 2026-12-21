// 面板通道：控制文件 / 状态回报 / 命令队列 / 日志，供桌面控制面板(GUI)与本进程通信
import { readFileSync, writeFileSync, appendFileSync, existsSync, statSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bootStamp } from './single_instance.js';
import { appendLineRetry } from './utils.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data');

// 这次开机的 Unix 秒（≈ 现在 - 开机时长；实现放在 single_instance.js，与 bot.pid 里的 boot 同口径）。
// 用途：断电/重启之后 Windows 会把旧 PID 分配给别的进程（2026-09-26 那次是 WmiPrvSE），
// 只看"PID 还活着吗"会把陌生进程当成剑灵 —— 控制台点"停止剑灵"就会去杀它。
// status.json 里带上 boot，控制台一比就知道这份状态是不是"本次开机"写的。
export { bootStamp };

export const paths = {
  control: join(DATA, 'control.json'),
  // ⚠ 2026-10-16：以前这行是**写死**的 join(DATA,'status.json') → 离线自测（tools/test_fire_mode.mjs）
  //   调 writeStatusFile() 会把她**真实的**状态文件覆盖成测试内容（她 2 秒后自己会写回来，
  //   但那一两秒里控制台会显示"未运行/假 PID"）。现在跟 panel_cmd / panel_log 一样支持环境变量覆盖。
  status: process.env.CYBER_AVATAR_STATUS || join(DATA, 'status.json'),
  // ⚠ 2026-10-11 修（真实事故）：这条以前**没法改路径** —— 自测往"面板指令队列"里写测试指令时，
  //   写进去的其实是**她真实的** data/panel_cmd.jsonl；她那个 2 秒的 tick 立刻就读走并执行了，
  //   于是自测悄悄改掉了她的真参数（实测 13:33:48「调参数 冷却=44」把冷却从 5 改成 44，
  //   爸爸说"不是我调的"—— 是我跑测试造成的）。现在跟其它路径一样支持环境变量覆盖。
  cmds: process.env.CYBER_AVATAR_PANEL_CMDS || join(DATA, 'panel_cmd.jsonl'),
  // 离线自测可以指向临时文件（CYBER_AVATAR_PANEL_LOG），免得往主人的真实面板日志里灌测试内容
  log: process.env.CYBER_AVATAR_PANEL_LOG || join(DATA, 'panel_log.txt'),
  botPid: join(DATA, 'bot.pid'),
  botOut: join(DATA, 'bot_out.log'),
};

// 面板写入的开关：{ "avatar_active": true/false }
export function readControl() {
  try {
    if (!existsSync(paths.control)) return null;
    return JSON.parse(readFileSync(paths.control, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

/**
 * 回写面板开关（2026-10-01 加）。
 * 为什么需要：控制台有两处能切「接管/下班」——对话页的按钮（走 inbox 让她执行「接管/回归」指令）
 * 和悬浮球/面板上的开关（直接写 data\control.json）。以前她执行「接管」只改 config.json，
 * 而 control.json 还写着 false → 下一个 2 秒 tick 又被按回去（"接管了却不动"或"下班了还在说"）。
 * 现在两边**都写**，谁按的都算，不会再互相打架。
 */
export function writeControl(active) {
  try {
    writeFileSync(paths.control, active ? '{"avatar_active":true}' : '{"avatar_active":false}', 'utf8');
    return true;
  } catch { return false; }
}

export function writeStatus(obj) {
  try {
    // 🩸 2026-10-11：以前直接 writeFileSync(status.json) —— **不是原子写**。
    //   控制台每秒都在读它（面板刷新），我的实测脚本也在读；撞上"写了一半"的瞬间就会读到
    //   空文件/半截 JSON（实测：`SyntaxError: Unexpected end of JSON input`，一次就把我
    //   45 分钟的采样任务直接干掉了）。改成"写临时文件 + rename"：读的人要么看到旧的、
    //   要么看到完整的新内容，读不到半截。
    const body = JSON.stringify({ updatedAt: Date.now(), boot: bootStamp(), ...obj }, null, 2);
    const tmp = paths.status + '.tmp';
    writeFileSync(tmp, body, 'utf8');
    renameSync(tmp, paths.status);
  } catch { /* ignore */ }
}

// 读取面板新增的命令行（从 offset 字节起；保留不完整行）
export function readNewCommands(offset) {
  try {
    if (!existsSync(paths.cmds)) return { lines: [], offset: 0 };
    const size = statSync(paths.cmds).size;
    if (size <= offset) return { lines: [], offset: size < offset ? 0 : offset };
    const buf = readFileSync(paths.cmds);
    const chunk = buf.subarray(offset).toString('utf8');
    const lastNl = chunk.lastIndexOf('\n');
    if (lastNl === -1) return { lines: [], offset };
    const done = chunk.slice(0, lastNl);
    const lines = done.split('\n').map((s) => s.trim()).filter(Boolean);
    return { lines, offset: offset + Buffer.byteLength(chunk.slice(0, lastNl + 1), 'utf8') };
  } catch {
    return { lines: [], offset };
  }
}

export function appendPanelLog(line) {
  try {
    const ts = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    appendLineRetry(paths.log, `[${ts}] ${line}\n`);   // 🩸 2026-10-17：撞锁重试（控制台一直在读这个文件）
  } catch { /* ignore */ }
}

export function panelLogTail(n = 40) {
  try {
    if (!existsSync(paths.log)) return [];
    const txt = readFileSync(paths.log, 'utf8');
    return txt.split('\n').filter(Boolean).slice(-n);
  } catch {
    return [];
  }
}
