// 离线自测：docx_fill（+ 它依赖的 zipmini）
// 背景（2026-10-18）：爸爸让霄自己填比赛登记表，她**读**得挺好、**写**连着三次全废
//   （Word COM 报 E_FAIL / 0x800A1767 / RPC unavailable；相对路径判断错；PowerShell 输出被截断）。
//   于是分工改成"她交 JSON，程序落格式"——这个文件守的就是那个程序：
//   ① zipmini：docx 就是 zip，读→写→再读必须一模一样（不靠第三方库、不靠 PowerShell）
//   ② 按标签定位：值格（标签右边那格）和正文格（标签那一格里换行写）都能认
//   ③ 勾选框：□智能设计类 → ☑智能设计类，出现在两处就勾两处
//   ④ protect 校验：作者信息这种**必须留空**的节，被碰到要报 ⚠（这条就是爸爸的原话"作者信息不要动"）
//   ⑤ 边界：标签不存在 / 内容为空 / 什么都没命中 / dryRun 不落盘 —— 都要如实说，不许假装成功
//   ⑥ 工具层：agent 里真有这个工具、真能调，且它会话术里不再让她去碰 COM
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync, copyFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'docxfill');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });

// 隔离真数据（工具层要 import agent.js，它会读 config / 写面板日志）
const CFG = join(TMP, 'config.json');
process.env.CYBER_AVATAR_CONFIG = CFG;
process.env.CYBER_AVATAR_PANEL_LOG = join(TMP, 'panel_log.txt');
process.env.CYBER_AVATAR_LOG_DIR = join(TMP, 'logs');
process.env.CYBER_AVATAR_PERSONA_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_TASKS_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_REMINDERS = join(TMP, 'reminders.json');
writeFileSync(CFG, JSON.stringify({
  owner_qq: '90001', target_qq: '90002', master_qq: '90002', spirit_name: '霄',
  deepseek: { api_key: 'test', base_url: 'http://127.0.0.1:9/v1', model: 'deepseek-chat' },
  napcat: { self_id: '90001' }, sleep: { enabled: false }, pc: {}, vision: {}, agent: {}, features: {},
  dm_whitelist: { enabled: false }, behavior: { avatar_active: true }, groups: {},
}, null, 2), 'utf8');
mkdirSync(join(TMP, 'logs'), { recursive: true });
writeFileSync(process.env.CYBER_AVATAR_PANEL_LOG, '', 'utf8');

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✔ ' + l); } else { fail++; console.log('  ✘ ' + l + (extra ? '   ' + extra : '')); } };
const section = (t) => console.log('\n== ' + t + ' ==');

const { readZip, writeZip } = await import('../src/zipmini.js');
const { inspectDocx, fillDocx, describeFillResult } = await import('../src/docx_fill.js');

// 真实模板（她今天收到的那份比赛登记表）
const REAL = join(ROOT, 'data', 'downloads', '私聊', '2026-10-17', '69a7025f-ff72-42c8-993a-5afc0ef56b83.docx');

section('① zipmini：读 → 写 → 再读，一个字节都不许变');
{
  const buf = readFileSync(REAL);
  const z = readZip(buf);
  ok(z.size > 10, `真模板解出 ${z.size} 个部件`);
  ok(z.get('word/document.xml') && z.get('word/document.xml').length > 1000, 'document.xml 拿到了');
  const again = readZip(writeZip(z));
  ok(again.size === z.size, '重打包后部件数不变');
  ok(again.get('word/document.xml').equals(z.get('word/document.xml')), '★ document.xml 往返完全一致');
  ok(again.get('[Content_Types].xml').equals(z.get('[Content_Types].xml')), '[Content_Types].xml 也在');
  const out1 = join(TMP, 'roundtrip.docx');
  writeFileSync(out1, writeZip(z));
  ok(existsSync(out1) && readZip(readFileSync(out1)).size === z.size, '落盘后的 docx 还能再解开');
}

section('② 看结构：标签清单 / 每行每格');
{
  const ins = inspectDocx(REAL);
  ok(ins.cellCount === 54, `真模板 54 格（实际 ${ins.cellCount}）`);
  ok(ins.rows.some((l) => /作品名称/.test(l)), '能列出「作品名称」那一行');
  ok(ins.labels.some((x) => x.label === '创作思想（创作背景、目的和意义）' || x.label.startsWith('创作思想')), '标签清单里有「创作思想」');
  ok(ins.fillable.some((x) => x.label === '作品名称'), '「作品名称」被标成"后面直接跟着空格子"');
}

section('③ 按标签填 + 勾框（真模板）');
{
  const out = join(TMP, 'filled.docx');
  const r = fillDocx({
    src: REAL, out,
    fields: [
      { label: '作品名称', text: '霄' },
      { label: '创作思想', text: '第一段：霄是猫娘剑灵。\n第二段：她是爸爸带回来的剑「无极」。' },
      { label: '人工智能技术应用部分说明', text: '大模型生成 + 多模态看图 + 记忆归档。' },
    ],
    checkboxes: [{ label: '智能设计类' }],
    protect: ['作者姓名', '指导教师姓名', '原创部分', '其他说明'],
  });
  ok(r.ok, '整体 ok', JSON.stringify(r.warnings));
  // 「作品名称」在模板里出现两处（登记表 + 说明文档）→ 两处都填，所以是 4 条（3 节 + 作品名称第二处）
  const nameHits = r.filled.filter((f) => f.label === '作品名称');
  ok(nameHits.length === 2, `作品名称两处都填了（实际 ${nameHits.length} 处）`);
  ok(r.filled.filter((f) => f.label !== '作品名称').length === 2, '另外两节各填一处');
  ok(r.filled.find((f) => f.label === '作品名称').mode === 'next-cell', '作品名称写进了右边那格');
  ok(r.filled.find((f) => f.label === '创作思想').chars > 10, '创作思想正文写进去了');
  ok(r.ticked.length === 1 && r.ticked[0].count === 2, `智能设计类两处都勾了（实际 ${JSON.stringify(r.ticked)}）`);
  ok(r.protectedOk.length === 4, `4 个"不许动"的节都确认没被碰（实际 ${r.protectedOk.join('、')}）`);
  ok(existsSync(out), '成品落盘了');

  // 重新解开成品核对真内容
  const doc = readZip(readFileSync(out)).get('word/document.xml').toString('utf8');
  ok(/霄/.test(doc), '成品里有「霄」');
  ok(/第一段：霄是猫娘剑灵/.test(doc) && /第二段：她是爸爸带回来的剑/.test(doc), '两段正文都在（换行分段没丢）');
  ok((doc.match(/☑智能设计类/g) || []).length === 2, '成品里 □智能设计类 全变成 ☑');
  ok(/□数字思维类/.test(doc) && /□科创实践类/.test(doc), '没勾的选项还是 □');
  ok(!/陈楚杰|余萍/.test(doc), '成品里没有任何作者/教师信息');
  // 原模板不许被改
  const orig = readZip(readFileSync(REAL)).get('word/document.xml').toString('utf8');
  ok(!/第一段：霄是猫娘剑灵/.test(orig), '★ 原模板一个字没动');
}

section('④ protect 校验：真碰到"不许动"的节，必须报 ⚠');
{
  const r = fillDocx({
    src: REAL, out: join(TMP, 'bad.docx'), dryRun: true,
    fields: [{ label: '作者姓名', text: '张三' }],
    protect: ['作者姓名'],
  });
  ok(r.warnings.some((w) => w.startsWith('⚠') && /作者姓名/.test(w)), '★ 往「作者姓名」里写 → 校验报 ⚠', JSON.stringify(r.warnings));
  ok(r.ok === false, '而且整体判为不 ok（不糊过去）');
  ok(!existsSync(join(TMP, 'bad.docx')), 'dryRun 一个文件都没写');
}

section('⑤ 边界：找不到标签 / 内容为空 / 什么都没命中 / 文件不存在');
{
  const r1 = fillDocx({ src: REAL, out: join(TMP, 'w1.docx'), fields: [{ label: '不存在的节zzz', text: 'x' }] });
  ok(r1.error || r1.warnings.some((w) => /没找到/.test(w)), '标签不存在 → 如实说（不瞎填）', JSON.stringify(r1.warnings || r1.error));

  const r2 = fillDocx({ src: REAL, out: join(TMP, 'w2.docx'), fields: [{ label: '作品名称', text: '   ' }] });
  ok(!existsSync(join(TMP, 'w2.docx')) || r2.error, '内容为空 → 不生成半成品', String(r2.error || ''));

  const r3 = fillDocx({ src: join(TMP, 'nope.docx'), fields: [{ label: 'x', text: 'y' }] });
  ok(/找不到要填的文档/.test(String(r3.error)), '文件不存在 → 明确报错');

  const r4 = fillDocx({ src: REAL, out: join(TMP, 'w4.docx'), fields: [], checkboxes: [], protect: [] });
  ok(/什么都没改/.test(String(r4.error)), '什么都没命中 → 报"什么都没改"');

  const r5 = fillDocx({ src: REAL, dryRun: true, fields: [{ label: '作品名称', text: '霄' }] });
  ok(/dryRun/.test(String(r5.out)), 'dryRun 返回里写明了没落盘');
}

section('⑥ 转述话术：她能把结果讲清楚');
{
  const r = fillDocx({
    src: REAL, out: join(TMP, 'say.docx'), dryRun: true,
    fields: [{ label: '作品名称', text: '霄' }], checkboxes: [{ label: '智能设计类' }], protect: ['作者姓名'],
  });
  const s = describeFillResult(r);
  ok(/写进去：作品名称/.test(s), `说了写了什么：${s.split('\n')[1] || ''}`);
  ok(/勾选：智能设计类/.test(s), '说了勾了什么');
  ok(/确认留空：作者姓名/.test(s), '说了哪些留空');
  ok(/dryRun/.test(s), 'dryRun 也如实写在话里');
}

section('⑧ at：直接点名第几格（"作品大小 + MB 单位格"这种怪布局）');
{
  const r = fillDocx({
    src: REAL, out: join(TMP, 'at.docx'),
    fields: [{ label: '作品大小', at: 3, text: '约 7 MB' }],
  });
  ok(r.ok && r.filled[0].mode === 'at-cell', 'at 生效（不走标签匹配）', JSON.stringify(r.filled));
  const doc = readZip(readFileSync(join(TMP, 'at.docx'))).get('word/document.xml').toString('utf8');
  ok(/约 7 MB/.test(doc), '那格里真写进去了');
  const bad = fillDocx({ src: REAL, out: join(TMP, 'at2.docx'), fields: [{ label: 'x', at: 999, text: 'y' }] });
  ok(bad.error || bad.warnings.some((w) => /没有第 999 格/.test(w)), '格号不存在 → 如实说');
}

section('⑨ appendAppendix：说明书追加到文档末尾（另起一页）');
{
  const { appendAppendix } = await import('../src/docx_fill.js');
  const base = join(TMP, 'base_filled.docx');
  fillDocx({ src: REAL, out: base, fields: [{ label: '作品名称', text: '霄' }], checkboxes: [{ label: '智能设计类' }] });
  const out = join(TMP, 'with_appendix.docx');
  const r = appendAppendix({
    src: base, out, title: '附录：作品说明书', subtitle: '（测试）',
    text: '一、目录\n  本体/ …\n\n二、运行环境\n  Node.js v18+',
  });
  ok(r.ok && existsSync(out), '附录追加成功', JSON.stringify(r));
  const doc = readZip(readFileSync(out)).get('word/document.xml').toString('utf8');
  ok(/<w:pageBreakBefore\/>/.test(doc), '★ 另起一页（pageBreakBefore）');
  ok(doc.includes('附录：作品说明书') && doc.includes('本体/ …'), '标题和正文都在');
  ok(doc.lastIndexOf('附录：作品说明书') > doc.lastIndexOf('</w:tbl>'), '★ 附录在表格之后（不挤进表里）');
  ok((doc.match(/<w:tbl>/g) || []).length === 2, '原来的两张表还在');
  ok(/☑智能设计类/.test(doc) && /霄/.test(doc), '原来填的内容没被破坏');
  const bad = appendAppendix({ src: join(TMP, 'nope.docx'), text: 'x' });
  ok(/找不到文档/.test(String(bad.error)), '文件不存在 → 如实报错');
}

section('⑦ 工具层：agent 真的挂上了 docx_fill，且能调通');{
  const agent = await import('../src/agent.js');
  const names = agent.toolSchemas({}).map((t) => t.function.name);
  ok(names.includes('docx_fill'), '★ 工具表里有 docx_fill');
  const desc = agent.toolSchemas({}).find((t) => t.function.name === 'docx_fill').function.description;
  ok(/别再自己用 Word\/WPS COM/.test(desc), '描述里明确禁止她再去碰 COM');
  ok(/inspect/.test(desc) && /protect/.test(desc), '描述里教了"先 inspect 再填 + protect"');
  ok(![...agent.GROUP_SAFE_TOOLS].includes('docx_fill'), '群里（群友触发）拿不到它');

  const ctx = { bot: { transport: { call: async () => ({}) } }, cfg: JSON.parse(readFileSync(CFG, 'utf8')), gid: '990601', nick: '霄', who: 'master', evt: {} };
  const ins = String(await agent.execTool('docx_fill', { path: REAL, inspect: true }, ctx));
  ok(/模板结构/.test(ins) && /作品名称/.test(ins), `inspect 走通（${ins.split('\n')[0]}）`);

  const outFile = join(TMP, 'by_tool.docx');
  const filled = String(await agent.execTool('docx_fill', {
    path: REAL, out: outFile,
    fields: [{ label: '作品名称', text: '霄' }],
    checkboxes: [{ label: '智能设计类' }],
    protect: ['作者姓名'],
  }, ctx));
  ok(/已填好/.test(filled) && /确认留空：作者姓名/.test(filled), `填表走通：${filled.split('\n').slice(1, 3).join(' / ')}`);
  ok(existsSync(outFile), '工具真的产出了文件');
  const panel = readFileSync(process.env.CYBER_AVATAR_PANEL_LOG, 'utf8');
  ok(/docx_fill/.test(panel), '面板日志有痕迹（爸爸能核）');
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
