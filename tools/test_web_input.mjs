// tools/test_web_input.mjs —— 「网页点击 / 网页输入 / 鼠标键盘」自测（2026-10-01 爸爸要的）
// ─────────────────────────────────────────────────────────────────────────────
// 爸爸的原话：「让她有控制所有工具的权限，包括在网页中点击和在网页中输入文字
//   （点击和输入文字不只能在网页中使用）」。
//
// 这个自测守四件事：
//   ① 工具挂上了：web_page / web_click / web_type / web_keys / web_scroll / pc_mouse / pc_type 都在模型看到的清单里
//   ② 权限层没被捅漏：群友（who=group）调不了这些；主人关掉「电脑操作」后它们也停（网页动手一并停）
//   ③ 桌面输入生成的命令是对的（演练模式跑一遍，不真的动鼠标/键盘）
//   ④ 真浏览器里**真的点得动、打得进去**：起一个本地网页（有按钮、有输入框），
//      用 CDP 点一下 / 输一段，再读页面确认状态变了（这台机器上 CDP 不通就跳过，不误报）
// 用法：node tools/test_web_input.mjs
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'webinput');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(join(TMP, 'logs'), { recursive: true });

process.env.CYBER_AVATAR_CONFIG = join(TMP, 'config.json');
process.env.CYBER_AVATAR_LOG_DIR = join(TMP, 'logs');
process.env.CYBER_AVATAR_PERSONA_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_TASKS_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_AGENT_MEMORY = join(TMP, 'agent_memory.json');
process.env.CYBER_AVATAR_PANEL_LOG = join(TMP, 'panel_log.txt');
process.env.CYBER_AVATAR_REMINDERS = join(TMP, 'reminders.json');
process.env.CYBER_AVATAR_DM_WHITELIST = join(TMP, 'dm_wl.json');

const GID = '990201';
const SELF = '90001', DAD = '90002';
const base = existsSync(join(ROOT, 'config.json')) ? JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8').replace(/^\uFEFF/, '')) : {};
const cfg = {
  ...base,
  owner_qq: SELF, target_qq: DAD, master_qq: DAD, spirit_name: '霄',
  napcat: { self_id: SELF }, deepseek: { api_key: 'test-key-not-used' },
  pc: { ...(base.pc || {}), enabled: true },
  sleep: { enabled: false }, vision: {}, agent: { enabled: true },
  features: { ...(base.features || {}), admin_actions: true },
  behavior: { ...(base.behavior || {}), avatar_active: true, manual_mode: false, group_cooldown_seconds: 0, reply_delay_min: 0, reply_delay_max: 0 },
  dm_whitelist: { enabled: false },
  groups: { [GID]: { allowed: true, name: '自测群', nickname: '霄', self_nickname: '霄', command_mode: false, self_msgs: [], send_times: [] } },
};
writeFileSync(process.env.CYBER_AVATAR_CONFIG, JSON.stringify(cfg, null, 2), 'utf8');
writeFileSync(process.env.CYBER_AVATAR_PANEL_LOG, '', 'utf8');

const { toolSchemas, groupToolNames, execTool } = await import('../src/agent.js');
const { loadConfig } = await import('../src/config.js');
const pc = await import('../src/pc_tools.js');
const browser = await import('../src/browser.js');

let pass = 0, fail = 0, skipped = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✅ ' + l); } else { fail++; console.log('  ❌ ' + l + (extra ? '  → ' + extra : '')); } };
const section = (t) => console.log('\n== ' + t + ' ==');
const cfgNow = loadConfig();

// ---------------- ① 工具清单 ----------------
section('① 新工具挂上了（模型看得到的清单里）');
const names = toolSchemas(cfgNow).map((t) => t.function.name);
for (const t of ['web_page', 'web_click', 'web_type', 'web_keys', 'web_scroll', 'pc_mouse', 'pc_type']) {
  ok(names.includes(t), `有 ${t}`);
}
const clickSchema = toolSchemas(cfgNow).find((t) => t.function.name === 'web_click');
ok(/点/.test(clickSchema.function.description) && clickSchema.function.parameters.properties.text, 'web_click 的说明里写了能按文字点', clickSchema.function.description.slice(0, 60));
const mouseSchema = toolSchemas(cfgNow).find((t) => t.function.name === 'pc_mouse');
ok(/双击|拖拽|滚轮/.test(mouseSchema.function.description), 'pc_mouse 说明了点/双击/拖拽/滚轮');

// ---------------- ② 权限 ----------------
section('② 权限：群友调不了、关掉电脑操作就停');
const bot = { transport: { async call() { return { status: 'ok', retcode: 0, data: {} }; } }, safeGroupSay: async () => 'x' };
const gctx = { bot, cfg: cfgNow, gid: GID, nick: '霄', who: 'group', evt: { message_id: 'x', text: '' } };
const mctx = { bot, cfg: cfgNow, gid: GID, nick: '霄', who: 'master', evt: { message_id: 'y', text: '' } };
for (const [name, args] of [['web_click', { text: '开始匹配' }], ['web_type', { text: 'hi' }], ['pc_mouse', { x: 10, y: 10 }], ['pc_type', { text: 'hi' }]]) {
  const r = String(await execTool(name, args, gctx));
  ok(/这个我做不了/.test(r), `群友调 ${name} → 被拒`, r.slice(0, 40));
}
const gnames = groupToolNames(cfgNow);
ok(!['web_click', 'web_type', 'pc_mouse', 'pc_type', 'web_page'].some((n) => gnames.has(n)), '群聊白名单里也没有它们（群友不点不输）');
{
  const off = { ...cfgNow, pc: { ...(cfgNow.pc || {}), enabled: false } };
  const offCtx = { ...mctx, cfg: off };
  const r1 = String(await execTool('pc_mouse', { x: 10, y: 10 }, offCtx));
  const r2 = String(await execTool('web_click', { text: 'x' }, offCtx));
  ok(/关掉/.test(r1), '关掉「电脑操作」后 pc_mouse 停', r1.slice(0, 40));
  ok(/关掉/.test(r2), '关掉「电脑操作」后网页点击也停', r2.slice(0, 40));
}

// ---------------- ③ 桌面输入（演练模式，不真动鼠标） ----------------
section('③ 桌面鼠标/键盘生成的命令（演练模式）');
process.env.CYBER_AVATAR_DRY_INPUT = '1';
const clickScript = await pc.pcMouse({ action: 'click', x: 640, y: 360 });
ok(/\[M\]::Click\(640, 360, 2, 4, 1\)/.test(clickScript), '点击 → Click(640,360,左键按下0x02,抬起0x04,1 次)', clickScript.split('\n').find((l) => l.includes('[M]::Click')));
ok(/mouse_event\(down/.test(clickScript) && /mouse_event\(up/.test(clickScript), 'C# 里按下+抬起都发了');
ok(/SetCursorPos\(x, y\)/.test(clickScript), '点之前先把光标移过去（不然点的是上一次的位置）');
const dbl = await pc.pcMouse({ action: 'double', x: 100, y: 120 });
ok(/\[M\]::Click\(100, 120, 2, 4, 2\)/.test(dbl), '双击 = Click(...,2 次)', dbl.split('\n').find((l) => l.includes('[M]::Click')));
const right = await pc.pcMouse({ action: 'right', x: 5, y: 6 });
ok(/\[M\]::Click\(5, 6, 8, 16, 1\)/.test(right), '右键用 0x08/0x10');
const drag = await pc.pcMouse({ action: 'drag', x: 10, y: 20, x2: 300, y2: 400 });
ok(/\[M\]::Drag\(10, 20, 300, 400, 2, 4\)/.test(drag), '拖拽两端坐标都在', drag.split('\n').find((l) => l.includes('[M]::Drag')));
const scroll = await pc.pcMouse({ action: 'scroll', x: 640, y: 400, dy: -600 });
ok(/\[M\]::Wheel\(640, 400, -600\)/.test(scroll), '滚轮向上（负）', scroll.split('\n').find((l) => l.includes('Wheel')));
const typeScript = await pc.pcType('霄 test 123');
ok(/dwFlags = 0x0004/.test(typeScript) && /dwFlags = 0x0006/.test(typeScript), '打字走 KEYEVENTF_UNICODE（0x0004 按下 / 0x0006 抬起）—— 中文才进得去');
ok(/\[T\]::Type\(\$text\)/.test(typeScript), '整段文字交给 C# 的 Type() 打（不再用 PowerShell 拼结构体 —— 那样字段设不进去，实测事件数 0）');
ok(/霄 test 123/.test(typeScript), '要打的字就在脚本里（here-string 没被写坏）');
const typeSubmit = await pc.pcType('hi', { submit: true });
ok(/PressCombo\(\[uint16\[\]\]@\(0x0D\)\)/.test(typeSubmit), 'submit=true 会回车（VK 0x0D）', typeSubmit.split('\n').slice(-4).join(' | '));
const typeClear = await pc.pcType('hi', { clear: true });
ok(/PressCombo\(\[uint16\[\]\]@\(0x11, 0x41\)\)/.test(typeClear) && /PressCombo\(\[uint16\[\]\]@\(0x08\)\)/.test(typeClear), 'clear=true 先 Ctrl+A 再退格');
const keysDry = await pc.pcKeys('^a,^c');
ok(/演练模式/.test(keysDry) && /\[17,65\]/.test(keysDry) && /\[17,67\]/.test(keysDry), '^a/^c 解析成 Ctrl+A、Ctrl+C 的 VK 序列', keysDry);
const keysDry2 = await pc.pcKeys('{ENTER}, %{F4}, +{Tab}');
ok(/\{ENTER\}→\[13\]/.test(keysDry2) && /%\{F4\}→\[18,115\]/.test(keysDry2) && /\+{Tab}→\[16,9\]/.test(keysDry2), '命名键/带修饰键都解析得对', keysDry2);
delete process.env.CYBER_AVATAR_DRY_INPUT;

// ---------------- ④ 真浏览器：点得动、打得进去吗 ----------------
section('④ 真浏览器端到端：点一下、输一段');
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>起点</title></head><body>
<h1>自测页</h1>
<button id="go" onclick="document.getElementById('out').textContent='已点过开始'; document.title='点过了';">开始</button>
<div id="out">还没点</div>
<input id="name" placeholder="你的名字" oninput="document.getElementById('echo').textContent=this.value;">
<div id="echo"></div>
</body></html>`;
const server = createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(PAGE); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;

try {
  const snap0 = await browser.pageSnapshot(url, {});
  if (!snap0.ok) {
    skipped++;
    console.log(`  ⏭ 跳过真浏览器部分（CDP 不通：${snap0.error}）`);
  } else {
    ok(snap0.elements.some((e) => e.label.includes('开始')), '② 页面快照列出了「开始」按钮', JSON.stringify(snap0.elements.map((e) => e.label)));
    ok(snap0.elements.some((e) => e.typable), '页面快照标出了可输入的框');
    const bIdx = snap0.elements.find((e) => e.label.includes('开始')).i;
    const r1 = await browser.clickOnPage({ index: bIdx });
    ok(r1.ok, '点「开始」没报错', JSON.stringify(r1));
    await new Promise((r) => setTimeout(r, 400));
    const snap1 = await browser.pageSnapshot();
    ok(/已点过开始/.test(snap1.text), '★ 点下去页面真的变了（按钮里的 onclick 跑了）', snap1.text.replace(/\n/g, ' | ').slice(0, 80));
    ok(snap1.title === '点过了', '★ 页面标题也变了', snap1.title);

    const inIdx = snap1.elements.filter((e) => e.typable).map((e) => e.i)[0];
    const r2 = await browser.typeOnPage({ index: inIdx, text: '霄' });
    ok(r2.ok, '往输入框打字没报错', JSON.stringify(r2));
    await new Promise((r) => setTimeout(r, 400));
    const snap2 = await browser.pageSnapshot();
    const box = snap2.elements.find((e) => e.typable);
    console.log('  输入框现在的值：' + JSON.stringify(box ? box.label : '(没找到)'));
    ok(box && /霄/.test(box.label), '★ 输入框里真的是「霄」（输入事件也触发了）', box ? box.label : '');
    ok(/霄/.test(snap2.text), '★ 页面上的实时回显也变了（oninput 跑过）');

    const r3 = await browser.pressKeysOnPage({ keys: 'Enter' });
    ok(r3.ok && r3.pressed.includes('Enter'), '回车也发得出去', JSON.stringify(r3.pressed));
    const r4 = await browser.scrollPage({ dy: 200 });
    ok(r4.ok, '滚动没报错', JSON.stringify(r4.page));
    const desc = browser.describeSnapshot(snap2);
    ok(/可以点的东西/.test(desc) && /开始/.test(desc), 'describeSnapshot 能用大白话把页面念给她听', desc.split('\n')[3]?.slice(0, 60));
  }
} catch (e) {
  fail++;
  console.log('  ❌ 真浏览器部分出错：' + e.message);
}
server.close();

rmSync(TMP, { recursive: true, force: true });
console.log(`\n结果：通过 ${pass} / 失败 ${fail}${skipped ? `（跳过 ${skipped} 组：这台机器上 CDP 不通）` : ''}`);
process.exit(fail ? 1 : 0);
