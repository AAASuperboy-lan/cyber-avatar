// 调试：群发后的任务履历为啥没写进去 + 群友调 qq_send 指定群号的拦法对不对
import { mkdirSync, rmSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
const ROOT = '<repo>';
const TMP = join(ROOT, 'data', 'tmp', 'dbg-bc');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });
process.env.CYBER_AVATAR_TASKS_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_PERSONA_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_CONFIG = join(TMP, 'config.json');
process.env.CYBER_AVATAR_LOG_DIR = join(TMP, 'logs');
process.env.CYBER_AVATAR_PANEL_LOG = join(TMP, 'panel_log.txt');
process.env.CYBER_AVATAR_DEV_DIR = join(TMP, 'devlogs');   // 同上
console.log('TASKS_DIR =', process.env.CYBER_AVATAR_TASKS_DIR);

const { recordTask, readTaskLog, taskPaths } = await import('../src/task_log.js');
console.log('taskPaths.dir =', taskPaths.dir);
const w = recordTask('console', { by: '爸爸(100000000)', what: '群发：调试', evidence: '123、456', status: 'ok' });
console.log('recordTask →', JSON.stringify(w));
try { console.log('目录里：', readdirSync(join(TMP, 'persona')).join(', ')); } catch (e) { console.log('目录读不到', e.message); }
console.log('readTaskLog(console) →', JSON.stringify(readTaskLog('console')));

// 群友权限：execTool 里 who 怎么判
const { execTool } = await import('../src/agent.js');
const calls = [];
const bot = { async safeGroupSay(gid, text) { calls.push({ gid: String(gid), text }); return 'mid' + gid; } };
const cfg = { master_qq: '100000000', owner_qq: '100000001', target_qq: '100000000', napcat: { self_id: '100000001' }, groups: { '111': { allowed: true }, '222': { allowed: true } }, vision: {}, pc: {}, agent: {} };
// 变量名故意回避 vm 冲突
const ctxG = { bot, cfg, gid: '111', nick: '霄', who: 'group', evt: {} };
const out1 = String(await execTool('qq_send', { text: '来自群友的越权', group_id: '222' }, ctxG));
console.log('群友指定别的群 →', out1.slice(0, 80), ' 实际发出:', JSON.stringify(calls));
const ctxM = { bot, cfg, gid: '111', nick: '霄', who: 'master', evt: {} };
calls.length = 0;
const out2 = String(await execTool('qq_send', { text: '主人指定别的群', group_id: '222' }, ctxM));
console.log('主人指定别的群 →', out2.slice(0, 80), ' 实际发出:', JSON.stringify(calls));
rmSync(TMP, { recursive: true, force: true });
