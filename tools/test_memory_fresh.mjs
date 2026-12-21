// 离线自测：上下文新鲜度过滤 + 被 @ 时必须 @ 回去
// 运行：node tools/test_memory_fresh.mjs
// 不联网、不碰 QQ、不改 config.json（只在 data/logs 下建一个临时文件然后删掉）
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildRecentContext, filterFreshLines, groupWindowMinutes,
  ensureAtPrefix, triggerNeedsAtBack, nameHit,
} from '../src/prompt.js';
import { loadConfig } from '../src/config.js';
import { recentGroupMessages, logPath } from '../src/memory.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
const ok = (cond, label, extra = '') => {
  if (cond) { console.log(`  ✅ ${label}`); return true; }
  failed++;
  console.log(`  ❌ ${label}${extra ? `\n     ↳ ${extra}` : ''}`);
  return false;
};
const now = Date.now();
const min = (n) => now - n * 60000;

console.log('=== 1. buildRecentContext：只喂最近 N 分钟，过时的一条都不给 ===');
const cfg = loadConfig();
const winMin = groupWindowMinutes(cfg, 'selftest');
console.log(`  配置里的时间窗：${winMin} 分钟（config.behavior.context_window_minutes=${cfg.behavior.context_window_minutes}）`);
ok(winMin === 10, '时间窗 = config 里的 10 分钟', `实际 ${winMin}`);

const gid = 'selftest';
const lines = [
  { sender: '老王', uid: '1001', text: '【过期3小时】昨天那个电影真好看', self: false, t: min(180), mid: 'm-old-180' },
  { sender: '小李', uid: '1002', text: '【过期42分钟】中午吃啥来着', self: false, t: min(42), mid: 'm-old-42' },
  { sender: '小张', uid: '1003', text: '【过期11分钟】我先去上课了', self: false, t: min(11), mid: 'm-old-11' },
  { sender: '阿四', uid: '1004', text: '【新鲜8分钟】有人打游戏吗', self: false, t: min(8), mid: 'm-new-8' },
  { sender: '霄', uid: '100000001', text: '【自己3分钟】我在的呀', self: true, t: min(3), mid: 'm-self-3' },
];
// 当前这条触发消息：故意把时间戳设成 30 分钟前（在窗口外），验证它**不会**被时间过滤掉
const trigger = { sender: '小明', uid: '2002', text: '【当前这条】霄你在吗？帮我看看这个', self: false, t: min(30), mid: 'm-trigger' };

const ctx = buildRecentContext(gid, lines, { mustInclude: trigger });
console.log('\n----- 实际喂给模型的上下文（原样打印） -----');
console.log(ctx);
console.log('----- 上下文打印结束 -----\n');

ok(ctx.includes('【新鲜8分钟】'), '包含窗口内的新消息（8 分钟前）');
ok(ctx.includes('【自己3分钟】'), '包含窗口内自己 3 分钟前的话');
ok(!ctx.includes('【过期3小时】'), '不含 3 小时前的过期内容');
ok(!ctx.includes('【过期42分钟】'), '不含 42 分钟前的过期内容');
ok(!ctx.includes('【过期11分钟】'), '不含 11 分钟前的过期内容（窗口 10 分钟）');
const ctxLines = ctx.split('\n').filter((l) => l.startsWith('['));
ok(ctxLines.length === 3, '只保留 3 条窗口内消息 + 当前这条 = 3 行带时间的', `实际 ${ctxLines.length} 行：\n${ctxLines.join('\n')}`);
ok(ctxLines[ctxLines.length - 1].includes('【当前这条】'), '**当前这条触发消息在最后一行**（时间戳过期也照样保留）', ctxLines[ctxLines.length - 1]);
ok(/\[\d+分钟前\]|\[刚刚[^\]]*\]/.test(ctxLines[0]), '每条消息都带 [几分钟前] / [刚刚] 标注', ctxLines[0]);
ok(ctxLines.every((l) => /^\[[^\]]+\]/.test(l)), '每一行都以时间标注开头', ctxLines.join('\n'));
ok(/只回应最后一行|只回应最后/.test(ctx), '提示词里写明"只回应最后一行、别接旧话题"');
ok(ctxLines.every((l) => !l.includes('【过期')), '带时间标注的行里没有任何过期内容');

console.log('\n=== 2. filterFreshLines：时间正序 + 窗口过滤 ===');
const shuffled = [lines[3], lines[0], lines[4], lines[1], lines[2]]; // 故意打乱
const fresh = filterFreshLines(gid, shuffled);
ok(fresh.length === 2, '打乱输入后仍只留 2 条窗口内的', `实际 ${fresh.length}`);
ok(fresh[0].text.includes('【新鲜8分钟】') && fresh[1].text.includes('【自己3分钟】'), '结果按时间从旧到新排好');

console.log('\n=== 3. recentGroupMessages：按时间排序（不是文件顺序）===');
const tmpGid = '_selftest_fresh';
const tmpFile = logPath(tmpGid);
try {
  mkdirSync(join(ROOT, 'data', 'logs'), { recursive: true });
  // 故意把"新消息"写在文件前面、"老消息"写在后面（模拟回填/时钟跳变）
  const recs = [
    { t: min(1), name: '新人', uid: '1', text: '最新一条', self: false },
    { t: min(300), name: '老人', uid: '2', text: '五小时前那条', self: false },
    { t: min(20), name: '中人', uid: '3', text: '二十分钟前那条', self: false },
  ];
  writeFileSync(tmpFile, recs.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
  const got = recentGroupMessages(tmpGid, 10);
  const asc = got.every((m, i) => i === 0 || Number(got[i - 1].t) <= Number(m.t));
  ok(got.length === 3, '读到 3 条', `实际 ${got.length}`);
  ok(asc, '返回结果按时间正序（文件乱了也不影响）', got.map((m) => m.text).join(' → '));
  ok(got[got.length - 1].text === '最新一条', '最后一条是时间上最新的那条', got.map((m) => m.text).join(' → '));
  // 窗口过滤（memory 层也能直接按分钟过滤）
  const within30 = recentGroupMessages(tmpGid, 10, { sinceMinutes: 30 });
  ok(within30.length === 2 && !within30.some((m) => m.text === '五小时前那条'), 'opts.sinceMinutes=30 过滤掉 5 小时前那条');
} finally {
  try { if (existsSync(tmpFile)) rmSync(tmpFile, { force: true }); } catch { /* ignore */ }
}

console.log('\n=== 4. 被 @ / 被点名 → 回复必须带上 [at:对方QQ] ===');
ok(triggerNeedsAtBack('@了你') === true, '触发原因「@了你」需要 @ 回去');
ok(triggerNeedsAtBack('点名了你') === true, '触发原因「点名了你」需要 @ 回去');
ok(triggerNeedsAtBack('回复了你') === true, '触发原因「回复了你」需要 @ 回去');
ok(triggerNeedsAtBack('主动插话') === false, '主动插话不需要 @');
ok(triggerNeedsAtBack('') === false, '空原因不需要 @');

const at1 = ensureAtPrefix('在的呀，咋了？', 2002);
ok(at1 === '[at:2002] 在的呀，咋了？', '普通回复自动加上 [at:2002]', at1);
const at2 = ensureAtPrefix('[at:2002] 在的呀', 2002);
ok(at2 === '[at:2002] 在的呀', '回复里已经有 at → 不重复加', at2);
const at3 = ensureAtPrefix('收到', '');
ok(at3 === '收到', '拿不到对方 QQ → 原样返回，不乱加', at3);
ok(ensureAtPrefix('  ', 2002) === '', '空回复不会变成只有 at', JSON.stringify(ensureAtPrefix('  ', 2002)));
ok(ensureAtPrefix('好', '2002') === '[at:2002] 好', '字符串/数字 QQ 都行');

console.log('\n=== 5. 喊名字能叫到它（剑灵叫「霄」，只有一个字）===');
ok(nameHit('霄 你在吗', '霄') === true, '「霄 你在吗」算点名了');
ok(nameHit('霄你在吗', '霄') === true, '「霄你在吗」算点名了');
ok(nameHit('霄', '霄') === true, '只喊一个「霄」也算');
ok(nameHit('@霄 快来', '霄') === true, '「@霄」算点名了');
ok(nameHit('九霄云外', '霄') === false, '「九霄云外」不算点名（不乱接话）');
ok(nameHit('云霄飞车真好玩', '霄') === false, '「云霄飞车」不算点名');
ok(nameHit('我在这', '我') === false, '代词「我」不当作名字');
ok(nameHit('好刀啊 在吗', '好刀啊') === true, '多字名字照旧直接命中');

console.log('\n=== 6. 人设提示词检查（元话术 / 认主弱化 / 反问 / @回去）===');
const { buildSystemPrompt } = await import('../src/prompt.js');
const sysText = buildSystemPrompt('selftest');
ok(/作为剑灵|作为AI/.test(sysText) && /不许说元话术/.test(sysText), '提示词明确禁止"作为剑灵/作为AI"这类元话术');
ok(sysText.includes('必须 @ 回去'), '提示词里有"必须 @ 回去"的硬要求');
ok(sysText.includes('反问一句'), '提示词允许/鼓励反问');
ok(sysText.includes('先在心里想一下对方到底在问什么'), '提示词要求先想清楚对方在问什么');
const flatteryLine = sysText.split('\n').find((l) => l.includes('一切以主人为准'));
ok(!sysText.includes('最高优先级'),
  '去掉了"认主规则（最高优先级）"这种提法', sysText.split('\n').find((l) => l.includes('最高优先级')) || '');
ok(!flatteryLine || flatteryLine.includes('不用'),
  '"一切以主人为准"只作为被禁止的说法出现，不是规则', flatteryLine || '(没出现)');
ok(sysText.includes('完全平等地聊天'), '对其他人是平等聊天');
ok(sysText.includes(String(cfg.master_qq)), `提示词里点明只有爸爸 ${cfg.master_qq} 是例外`);

console.log(`\n${failed === 0 ? '🎉 全部通过' : `💥 失败 ${failed} 项`}`);
process.exit(failed === 0 ? 0 : 1);
