// 离线自测：write_docx 参数容错（复现线上"write_docx {} 空参数"事故）
//
// 实测到的 bug（2026-09-25）：主人让它"在桌面上新建 Word 文档《中秋习俗研究报告》并写入内容"，
// 模型连发 4 次 write_docx({})，每次都只拿到"内容为空：至少给我一个 title 或 paragraphs"，任务失败。
//
// 这个自测用**仿模型真实发出的各种参数形态**直调 execTool('write_docx', …)：
//   ① 正常 {title, paragraphs, path}
//   ② 空对象 {}（复现线上）→ 必须自动补内容并落盘，不许回"内容为空"这种死路
//   ③ 别名 {subject, content, 保存到}
//   ④ 字符串段落（用换行拆段）
//   ⑤ 每个产物都断言 existsSync + 大小 > 0
// 另外验证 qq_recent 带 group_id 能不能真读到群记录。
//
// 全程离线、不 spawn 机器人、不联网（自动写正文那步用注入的假模型，见 pc.setDocxDraftFn）：
//   node tools/test_docx_args.mjs        → 全通过退出码 0，有失败退出码 1
//   TEST_REAL_DRAFT=1 node tools/...     → 额外跑一次"真 DeepSeek 现写正文"（要联网，默认关）
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// 用测试配置：config.js 在 import 时读 CYBER_AVATAR_CONFIG，别动真 config.json
process.env.CYBER_AVATAR_CONFIG = join(ROOT, 'data', '_test_config.json');
if (existsSync(join(ROOT, 'config.json'))) copyFileSync(join(ROOT, 'config.json'), process.env.CYBER_AVATAR_CONFIG);

// 输出同时落一份到文件（受限环境里管道会被拒，落文件最稳），最后再打一遍到 stdout
const LOG_FILE = join(ROOT, 'data', 'tmp', 'test_docx_args_out.txt');
const LOG = [];
const originalLog = console.log.bind(console);
console.log = (...a) => { LOG.push(a.map((x) => String(x)).join(' ')); originalLog(...a); };

const pc = await import('../src/pc_tools.js');
const agent = await import('../src/agent.js');
const { loadConfig } = await import('../src/config.js');

const TMPD = join(ROOT, 'data', 'tmp', 'docx-args-test');
const DESKTOP = process.env.USERPROFILE ? join(process.env.USERPROFILE, 'Desktop') : '';
mkdirSync(TMPD, { recursive: true });

// 测完要删掉的东西（桌面上绝不留垃圾）
const cleanup = [];
let pass = 0;
const fails = [];
function ok(cond, name, extra = '') {
  if (cond) { pass++; console.log(`  [PASS] ${name}`); }
  else { fails.push(name); console.log(`  [FAIL] ${name}${extra ? `\n         -> ${extra}` : ''}`); }
}
const section = (t) => console.log(`\n=== ${t} ===`);

// ---------- 假 bot（不发任何消息、不碰 QQ） ----------
const fakeBot = {
  transport: { call: async () => ({ ok: true }), getGroupMemberInfo: async () => ({ card: '霄', nickname: '霄' }) },
  async safeGroupSay() { return '1'; },
};
const cfg = loadConfig();
console.log(`（配置来自 ${process.env.CYBER_AVATAR_CONFIG}，pc.enabled=${(cfg.pc || {}).enabled !== false}）`);

// 主人原话（用来验证"连标题都没给时，用调用上下文里的任务原文当标题"）
const TASK = '在桌面上新建 Word 文档《中秋习俗研究报告》并写入内容';
const ctx = (over = {}) => ({
  bot: fakeBot, cfg, gid: '', nick: '霄', who: 'master',
  evt: { text: TASK, message_id: '1', user_id: '100000000' }, ...over,
});

// 假模型：按标题现写正文（≥300 字）——离线、确定性、不联网
const FAKE_BODY = [
  '中秋节是中国四大传统节日之一，因农历八月十五恰在秋季的中旬而得名，又称月夕、秋节、八月节、团圆节。它的源头可以追到上古时代的秋夕祭月，后来逐渐从宫廷与文人赏月扩散到民间，成了全民共庆的日子。',
  '## 一、赏月与祭月',
  '赏月是中秋最核心的习俗。古人认为这天月亮离人最近、最圆最亮，于是摆上香案，供上月饼、西瓜、苹果、红枣等，一家人朝着月亮的方向祭拜，再分食供品，取"月圆人圆"的彩头。',
  '## 二、吃月饼与各地风俗',
  '月饼最初是祭月的供品，后来成了团圆的象征，广式、苏式、京式各有各的皮与馅。南方一些地方还有燃灯、观潮、舞火龙的习惯；北方不少地区则流行祭月、请兔儿爷、走亲访友。各地做法不同，寄托的心意是一样的。',
  '## 三、小结',
  '中秋习俗的核心是团圆与丰收：月亮、月饼、桂花、灯火，都是把家人聚在一起的理由。这些习俗流传千年，既保留了对自然的敬畏，也承载着普通人对平安、圆满的朴素期待。',
].join('\n\n');
pc.setDocxDraftFn(async ({ title }) => {
  // 模拟"模型按标题写正文"，并且断言标题确实被传进来了
  if (!String(title || '').trim()) throw new Error('生成正文时没拿到标题');
  return FAKE_BODY;
});

const hasAbsPath = (t) => /[A-Za-z]:\\[^\s"']+\.(docx|html|xlsx|csv)/.test(String(t));
const fsize = (p) => { try { return statSync(p).size; } catch { return -1; } };

// ============================================================
section('① 正常参数：{title, paragraphs, path} → 必须落盘且带绝对路径');
{
  const p = join(TMPD, 'case1.docx');
  cleanup.push(p, p.replace(/\.docx$/, '.html'));
  const r = await agent.execTool('write_docx', {
    title: '中秋习俗研究报告',
    paragraphs: ['第一段：中秋节又称月夕、秋节。', '第二段：各地习俗有赏月、吃月饼、燃灯。'],
    subtitle: '整理人：霄',
    path: p,
  }, ctx());
  console.log(`  返回：${String(r).slice(0, 200)}`);
  ok(!/内容为空|没写成/.test(String(r)), '① 不是"内容为空/没写成"', String(r).slice(0, 200));
  ok(hasAbsPath(r), '① 返回值带绝对路径（.docx/.html）', String(r).slice(0, 200));
  const out = String(r).match(/[A-Za-z]:\\[^\s"'（(]+\.(?:docx|html)/)?.[0] || p;
  cleanup.push(out);
  ok(existsSync(out), '① 文件真的存在（existsSync）', out);
  ok(fsize(out) > 0, '① 文件大小 > 0', `${out} → ${fsize(out)} 字节`);
  const back = String(await pc.readDocx(out)).slice(0, 400);
  ok(back.includes('中秋节又称月夕'), '① 读回来能验证正文写进去了', back.slice(0, 120));
}

// ============================================================
section('② 空对象 {}（复现线上事故）→ 必须自动补内容 + 落盘到桌面，不许死路');
{
  const r = String(await agent.execTool('write_docx', {}, ctx()));
  console.log(`  返回：${r.slice(0, 300)}`);
  ok(!/内容为空/.test(r), '② 不再返回"内容为空"');
  ok(!/^没写成/.test(r.trim()), '② 也没走"没写成"的失败分支', r.slice(0, 200));
  ok(/中秋习俗研究报告/.test(r), '② 标题取自主人原话里的《中秋习俗研究报告》', r.slice(0, 200));
  const out = r.match(/[A-Za-z]:\\[^\s"'（(]+\.(?:docx|html)/)?.[0] || '';
  ok(!!out, '② 返回值带绝对路径', r.slice(0, 200));
  if (out) {
    cleanup.push(out);
    ok(existsSync(out), '② 文件真的存在', out);
    ok(fsize(out) > 0, '② 文件大小 > 0', `${out} → ${fsize(out)} 字节`);
    ok(resolve(dirname(out)) === resolve(DESKTOP), '② 没给 path 时默认落在用户桌面', dirname(out));
    ok(/\d+ 字 \/ \d+ 段/.test(r) || /段/.test(r), '② 返回值说明了"正文是我按标题现写的"', r.slice(-150));
  }
}

// ============================================================
section('③ 别名形态：{subject, content, 保存到:<目录>} → 能生成');
{
  const r = String(await agent.execTool('write_docx', {
    subject: '霄的别名测试',
    content: '第一段：别名 content 也要认。\n第二段：中文键名 保存到 也要认。',
    保存到: TMPD,
  }, ctx()));
  console.log(`  返回：${r.slice(0, 200)}`);
  ok(!/内容为空|没写成/.test(r), '③ 不是失败文案', r.slice(0, 200));
  const out = r.match(/[A-Za-z]:\\[^\s"'（(]+\.(?:docx|html)/)?.[0] || '';
  ok(!!out, '③ 返回值带绝对路径');
  if (out) {
    cleanup.push(out);
    ok(existsSync(out), '③ 文件真的存在', out);
    ok(fsize(out) > 0, '③ 文件大小 > 0', `${out} → ${fsize(out)} 字节`);
    ok(resolve(dirname(out)) === resolve(TMPD), '③ "保存到"给的是目录 → 自动补文件名落在该目录里', dirname(out));
    const back = String(await pc.readDocx(out));
    ok(back.includes('别名 content'), '③ content 字符串按换行拆段后写进去了', back.slice(0, 150));
  }
}

// ============================================================
section('④ 字符串段落：paragraphs 直接给一整段文字（换行拆段）');
{
  const r = String(await agent.execTool('write_docx', {
    title: '字符串段落测试',
    paragraphs: '第一段：这是字符串形式的第一段。\n第二段：这是字符串形式的第二段。\n第三段：这是字符串形式的第三段。',
    path: TMPD,
  }, ctx()));
  console.log(`  返回：${r.slice(0, 200)}`);
  const out = r.match(/[A-Za-z]:\\[^\s"'（(]+\.(?:docx|html)/)?.[0] || '';
  ok(!!out && existsSync(out) && fsize(out) > 0, '④ 字符串段落也能生成文件（存在且 > 0 字节）', `${out} → ${fsize(out)}`);
  if (out) {
    cleanup.push(out);
    const back = String(await pc.readDocx(out));
    ok(back.includes('第二段：这是字符串形式的第二段'), '④ 三段都拆开写进去了', back.slice(0, 150));
  }
}

// ============================================================
section('⑤ 生成不出来时：给明确的下一步，不是死路（也不假装成功）');
{
  pc.setDocxDraftFn(async () => '');          // 假装模型写不出正文
  const r = String(await agent.execTool('write_docx', { title: '写不出来的文档', path: TMPD }, ctx()));
  console.log(`  返回：${r.slice(0, 260)}`);
  ok(!/内容为空/.test(r), '⑤ 不返回"内容为空"');
  ok(/没写成/.test(r) && /write_docx\(/.test(r) && /paragraphs/.test(r), '⑤ 明确告诉我们下一步该怎么调（含调用样例）');
  ok(!/已生成|已落盘/.test(r), '⑤ 生成不出内容时绝不假装成功（不含"已生成/已落盘"）');
  pc.setDocxDraftFn(async ({ title }) => (String(title).trim() ? FAKE_BODY : FAKE_BODY));
}

// ============================================================
section('⑥ 参数解析层：拆 arguments 外壳 / 抢救被截断的 JSON / 别名映射');
{
  const a1 = agent.normalizeToolArgs('write_docx', { arguments: '{"title":"外壳标题","paragraphs":["外壳正文"]}' });
  ok(a1.title === '外壳标题' && a1.paragraphs?.[0] === '外壳正文', '⑥ {"arguments":"{...}"} 外壳被拆掉', JSON.stringify(a1));

  const a2 = agent.normalizeToolArgs('write_docx', { subject: '别名标题', content: 'A\nB', 保存到: 'C:\\Users\\<user>\\Desktop', 覆盖: 'true' });
  ok(a2.title === '别名标题' && a2.paragraphs.length === 2 && a2.path.endsWith('Desktop') && a2.overwrite === true,
    '⑥ subject/content/保存到/覆盖 全部映射到标准键名', JSON.stringify(a2));

  const a3 = agent.normalizeToolArgs('write_xlsx', { 表头: '姓名,科目,分数', 数据: [['霄', '语文', 95]], sheet_name: '成绩' });
  ok(a3.headers.length === 3 && Array.isArray(a3.rows[0]) && a3.sheet === '成绩', '⑥ write_xlsx 的中文表头/数据/sheet_name 别名', JSON.stringify(a3));

  const p1 = agent.parseToolCallArguments('{"title":"被截断","paragraphs":["第一段够了","第二段还没写完');
  ok(p1.args.title === '被截断' && Array.isArray(p1.args.paragraphs) && p1.args.paragraphs.length >= 1 && !!p1.error,
    '⑥ 被截断的 arguments 能抢救出 title 和前面的段落（并留下 error 供日志）', JSON.stringify(p1.args) + '｜' + p1.error);

  const p2 = agent.parseToolCallArguments('');
  ok(p2.error && JSON.stringify(p2.args) === '{}', '⑥ 空 arguments 会被明确标成"参数是空的"（不再静默吞成 {}）');
}

// ============================================================
section('⑦ qq_recent 带 group_id：直读群 100000011 的本地记录');
{
  const r = String(await agent.execTool('qq_recent', { group_id: '100000011', n: 5 }, ctx()));
  console.log('  返回：\n' + r.split('\n').map((l) => '    ' + l).join('\n'));
  ok(!/请带上 group_id/.test(r), '⑦ 带 group_id 后不再报"要指定群号"');
  const logFile = join(ROOT, 'data', 'logs', '100000011.jsonl');
  if (existsSync(logFile) && statSync(logFile).size > 0) {
    ok(r !== '没有记录' && r.trim().length > 0, '⑦ 真读到了记录（或至少给出了明确的空原因）');
  } else {
    ok(/没有记录|还没有/.test(r), '⑦ 本地没有该群记录时给出明确原因（不是死循环重试）', r.slice(0, 120));
  }

  const r2 = String(await agent.execTool('qq_recent', { n: 5 }, ctx()));      // 私聊、没带群号
  console.log(`  不带 group_id 时返回：${r2}`);
  ok(/group_id: 100000011/.test(r2), '⑦ 缺群号时的文案里有 "group_id: 100000011" 这样的例子', r2);

  const r3 = String(await agent.execTool('qq_history_search', { keyword: '霄', group_id: '100000011', days: 60 }, ctx()));
  console.log(`  qq_history_search(霄) 返回：${r3.slice(0, 160)}`);
  ok(!/请带上 group_id/.test(r3), '⑦ qq_history_search 带 group_id 后不再报缺群号');
  const r4 = String(await agent.execTool('qq_history_search', { keyword: '任务测试', group_id: '100000011', days: 60 }, ctx()));
  console.log(`  qq_history_search(任务测试) 返回：${r4.slice(0, 160)}`);
  ok(r4.includes('任务测试'), '⑦ 用真实存在的关键词搜，能搜到记录（不再死循环重试）', r4.slice(0, 160));
}

// ============================================================
section('⑧ 工具 schema：write_docx / write_xlsx 必填项与示例、qq_recent 的 group_id');
{
  const schemas = agent.toolSchemas(cfg);
  const find = (n) => schemas.find((t) => t.function?.name === n)?.function;
  const docx = find('write_docx');
  const xlsx = find('write_xlsx');
  const recent = find('qq_recent');
  const hist = find('qq_history_search');
  ok(JSON.stringify(docx?.parameters?.required) === '["title","paragraphs"]', '⑧ write_docx required = [title, paragraphs]', JSON.stringify(docx?.parameters?.required));
  ok(/write_docx\(\{/.test(docx?.description || ''), '⑧ write_docx 描述里带完整调用示例');
  ok(JSON.stringify(xlsx?.parameters?.required) === '["headers","rows"]', '⑧ write_xlsx required = [headers, rows]', JSON.stringify(xlsx?.parameters?.required));
  ok(/write_xlsx\(\{/.test(xlsx?.description || ''), '⑧ write_xlsx 描述里带完整调用示例');
  ok(!!recent?.parameters?.properties?.group_id && !!hist?.parameters?.properties?.group_id, '⑧ qq_recent / qq_history_search 都有 group_id 参数');
}

// ============================================================
section('⑨ 默认输出目录 = 用户桌面');
{
  ok(resolve(pc.defaultOutputDir()) === resolve(DESKTOP), '⑨ defaultOutputDir() 指向用户桌面', pc.defaultOutputDir());
  const t = pc.titleFromTask(TASK);
  ok(t === '中秋习俗研究报告', '⑨ 从主人原话里抠出标题', t);
}

// ============================================================
section('⑩ schema 示例里的写法：path 直接给"桌面目录" → 必须落成 桌面\\标题-日期.docx');
{
  const r = String(await agent.execTool('write_docx', {
    title: '目录路径写法测试',
    paragraphs: ['第一段：path 给的是目录，不该写成 Desktop.docx。'],
    path: DESKTOP,
  }, ctx()));
  console.log(`  返回：${r.slice(0, 200)}`);
  const out = r.match(/[A-Za-z]:\\[^\s"'（(]+\.(?:docx|html)/)?.[0] || '';
  ok(!!out, '⑩ 返回值带绝对路径');
  if (out) {
    cleanup.push(out);
    ok(resolve(dirname(out)) === resolve(DESKTOP), '⑩ 落在桌面目录里', dirname(out));
    ok(!/Desktop[-.]/.test(out), '⑩ 没把目录名当文件名（不是 Desktop.docx）', out);
    ok(existsSync(out) && fsize(out) > 0, '⑩ 文件存在且 > 0 字节', `${out} → ${fsize(out)}`);
  }
}

// ============================================================
// 可选：真模型现写正文（要联网/花 token，默认关闭）
if (process.env.TEST_REAL_DRAFT === '1') {
  section('⑪（可选）真 DeepSeek 现写正文 + 落盘');
  pc.setDocxDraftFn(null);
  const p = join(TMPD, 'real-draft.docx');
  cleanup.push(p, p.replace(/\.docx$/, '.html'));
  const r = String(await agent.execTool('write_docx', { title: '中秋习俗研究报告', path: p }, ctx()));
  console.log(`  返回：${r.slice(0, 300)}`);
  const out = r.match(/[A-Za-z]:\\[^\s"'（(]+\.(?:docx|html)/)?.[0] || '';
  ok(!!out && existsSync(out) && fsize(out) > 0, '⑪ 真模型生成的正文也真的落了盘', `${out} → ${fsize(out)}`);
  if (out) cleanup.push(out);
}

// ============================================================
// 清理：测试产物全部删掉（桌面上不留垃圾）
let removed = 0;
for (const p of cleanup) {
  try { if (p && existsSync(p)) { rmSync(p, { force: true }); removed++; } } catch { /* ignore */ }
}
try { rmSync(TMPD, { recursive: true, force: true }); } catch { /* ignore */ }
console.log(`\n（已清理测试产物 ${removed} 个 + ${TMPD}）`);

// 顺手确认桌面没留下我们刚写的东西
if (DESKTOP) {
  const leftovers = cleanup.filter((p) => p && resolve(dirname(p)) === resolve(DESKTOP) && existsSync(p));
  ok(leftovers.length === 0, '清理干净：桌面没有残留测试文件', leftovers.join('、'));
}

console.log(`\n===== 结果：通过 ${pass} 条，失败 ${fails.length} 条 =====`);
if (fails.length) console.log('失败项：\n- ' + fails.join('\n- '));
// 完整日志落盘（受限环境里管道会被拒，写文件 + 文件被读走最靠谱）
try { mkdirSync(dirname(LOG_FILE), { recursive: true }); writeFileSync(LOG_FILE, LOG.join('\n') + '\n', 'utf8'); } catch { /* ignore */ }
console.log(`（完整日志：${LOG_FILE}）`);
process.exit(fails.length ? 1 : 0);
