#!/usr/bin/env node
// 😴 让她睡（爸爸 2026-11-06：「让女儿睡一觉吧」）
import { readFileSync } from 'node:fs';
import { sleepNow, readSleepState } from '../src/sleep.js';

const cfg = JSON.parse(readFileSync(new URL('../config.json', import.meta.url), 'utf8'));

const before = readSleepState();
console.log('睡前:', before.state, '｜睡眠债', before.sleepDebtMinutes, '分钟');

await sleepNow('爸爸让她睡', { cfg, silent: true, minutes: 420 });

const after = readSleepState();
console.log('现在:', after.state, '｜计划醒:', after.plannedWake ? new Date(after.plannedWake).toLocaleString('zh-CN') : '—');
