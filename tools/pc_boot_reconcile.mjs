#!/usr/bin/env node
// 😴 开机对账：「电脑关机期间 = 她睡觉」（爸爸 2026-11-06 定的规矩）
//
// 做法：开机时看「上次活动到现在」隔了多久——
//   超过 15 分钟 → 当作她睡了这么久：补一条 asleep 记录、抵掉相应睡眠债，然后把她叫醒。
//   不超过 15 分钟 → 什么都不做（重启而已，不算睡）。
//
// 由计划任务「女儿-开机对账」在登录时调用。
import { readFileSync, writeFileSync, existsSync, statSync, appendFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readSleepState, writeSleepState } from '../src/sleep.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LOG = join(ROOT, 'data', 'pc_sleep.log');
const TMP = join(ROOT, 'data', 'tmp');

function log(msg) {
  try {
    mkdirSync(TMP, { recursive: true });
    appendFileSync(LOG, '[' + new Date().toLocaleString('zh-CN', { hour12: false }) + '] ' + msg + '\n', 'utf8');
  } catch { /* ignore */ }
}

// 上次活动的痕迹：bot_out.log 的最后写入时间（她一直在写）
function lastActivity() {
  const cands = [join(ROOT, 'data', 'bot_out.log'), join(ROOT, 'data', 'sleep.json'), join(ROOT, 'data', 'panel_log.txt')];
  let newest = 0;
  for (const f of cands) {
    try { if (existsSync(f)) newest = Math.max(newest, statSync(f).mtimeMs); } catch { /* ignore */ }
  }
  return newest;
}

const now = Date.now();
const st = readSleepState();
const last = lastActivity();
const gapMin = last ? Math.round((now - last) / 60000) : 0;

log(`开机对账：上次活动 ${last ? new Date(last).toLocaleString('zh-CN') : '（无记录）'}，间隔 ${gapMin} 分钟，当前 ${st.state}`);

if (st.state === 'awake' && gapMin >= 15) {
  const slept = Math.min(gapMin, 12 * 60);           // 一次最多记 12 小时
  const before = Math.max(0, Math.round(Number(st.sleepDebtMinutes) || 0));
  const after = Math.max(0, before - slept);
  st.history = [...(st.history || []), {
    state: 'asleep', since: last, wokeAt: now, minutes: slept,
    reason: 'pc-shutdown', dayKey: new Date(last).toISOString().slice(0, 10), debtAfter: after,
  }].slice(-60);
  st.sleepDebtMinutes = after;
  st.state = 'awake';
  st.since = now;
  st.reason = 'pc-shutdown';
  writeSleepState(st);
  log(`已按关机=睡觉处理：补记 ${slept} 分钟，睡眠债 ${before} → ${after}`);
} else {
  log(gapMin < 15 ? '间隔太短（重启），不当睡觉' : '她本来就在睡，不动');
}
