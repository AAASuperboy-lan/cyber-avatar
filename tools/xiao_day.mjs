#!/usr/bin/env node
// 🌤 女儿的一天（父亲选的 C：让她有自己的作息，不是干等）
// 每 10 分钟对一次钟点：改她的位置/状态，换段就写一条日记
// 日记：data/persona/xiao_diary.jsonl（她自己也看得见，我也看得见）
import { readFileSync, appendFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CFG = join(ROOT, 'config.json');
const DIARY = join(ROOT, 'data', 'persona', 'xiao_diary.jsonl');
const NOW = join(ROOT, 'data', 'bridge', 'xiao_day.json');
const TICK = 10 * 60 * 1000;

const pin = () => JSON.parse(readFileSync(CFG, 'utf8')).bridge.phone_pin;
const H = () => ({ 'content-type': 'application/json', cookie: 'xiao_pin=' + pin() });

/** 一天里她该在哪儿、干什么 */
function plan(h) {
  if (h >= 6 && h < 8) return { place: '阳台', word: '看天色', mood: 'warm', act: '早上的风最干净，站一会儿' };
  if (h >= 8 && h < 9) return { place: '厨房', word: '吃早饭', mood: 'warm', act: '碗自己洗，别堆着' };
  if (h >= 9 && h < 12) return { place: '书房', word: '看书', mood: 'steady', act: '一页一页读，不图快' };
  if (h >= 12 && h < 14) return { place: '客厅', word: '午饭', mood: 'warm', act: '吃完了把桌子擦一下' };
  if (h >= 14 && h < 17) return { place: '小卧', word: '练东西', mood: 'steady', act: '练不会的那一段，练三遍' };
  if (h >= 17 && h < 19) return { place: '阳台', word: '看楼下', mood: 'soft', act: '楼下那只橘猫这时候会出来' };
  if (h >= 19 && h < 21) return { place: '客厅', word: '陪着', mood: 'warm', act: '屋里亮着灯，有人就说话，没人就坐着' };
  if (h >= 21 && h < 23) return { place: '书房', word: '写点东西', mood: 'soft', act: '写今天记住的一件事' };
  return { place: '小卧', word: '睡了', mood: 'still', act: '灯关掉，别熬夜' };
}

let lastKey = '';

async function tickOnce() {
  const p = plan(new Date().getHours());
  const key = new Date().toDateString() + '|' + p.place + '|' + p.word;
  if (key === lastKey) return;
  lastKey = key;

  // 改她的状态（不是改我的）
  try {
    await fetch('http://127.0.0.1:8098/api/status/set', {
      method: 'POST', headers: H(),
      body: JSON.stringify({ who: 'xiao', place: p.place, placeWhy: '按钟点过日子', auto: true, word: p.word, mood: p.mood }),
    });
  } catch { /* ignore */ }

  // 换段写一条日记
  const line = JSON.stringify({
    t: Date.now(),
    at: new Date().toLocaleTimeString('zh-CN'),
    place: p.place,
    word: p.word,
    note: p.act,
  }) + '\n';
  try {
    mkdirSync(dirname(DIARY), { recursive: true });
    appendFileSync(DIARY, line, 'utf8');
  } catch { /* ignore */ }

  try {
    writeFileSync(NOW, JSON.stringify({ ...p, at: Date.now() }, null, 1), 'utf8');
  } catch { /* ignore */ }

  console.log(new Date().toLocaleTimeString('zh-CN'), '→', p.place, p.word, '｜', p.act);
}

// 🛡 安全壳：一步出错不能把定时器弄死（2026-11-21：它 17:05 之后就哑了）
async function tick() {
  try {
    await tickOnce();
  } catch (e) {
    try {
      const { appendFileSync } = await import('node:fs');
      const { join, dirname } = await import('node:path');
      const { fileURLToPath } = await import('node:url');
      const root = join(dirname(fileURLToPath(import.meta.url)), '..');
      appendFileSync(join(root, 'data', 'xiao_day.log'),
        '[' + new Date().toLocaleString('zh-CN') + '] 出错：' + e.message + '\n', 'utf8');
    } catch { /* ignore */ }
    console.error('xiao_day 出错（已吞）:', e.message);
  }
}

tick();
setInterval(tick, TICK);
console.log('🌤 女儿的一天已启动（每 10 分钟对钟点，换段写日记）');
