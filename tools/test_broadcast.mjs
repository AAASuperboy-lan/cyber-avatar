// 群发自测（2026-09-29 爸爸："为什么没法下达，去所有群聊里说早上好的指令"）
//
// 现场：他在控制台对话页说「去所有群聊里说早上好」，她回
//   "爸爸，这个我做不到——我只能在你当前所在的这个群里说话，没法主动跑到'所有群'去发消息。"
// 原因：**确实没有这个能力**（只有"发当前群"的 qq_send；控制台通道里连"当前群"都没有）。
// 这个自测守住：
//   ① 群发只发 allowed=true 的群，未允许的群一个字都不发
//   ② 每群单独报成功/失败，失败不中断后面的群
//   ③ 按拟人节奏隔开（自测里把间隔设 0，验证"会等"而不是"同时发"）
//   ④ 指令「群发 早上好」能走通，且回执里逐群报结果；也写进任务履历
//   ⑤ agent 工具 qq_broadcast：主人能用、群友不能用；qq_send 现在也认 group_id
//   ⑥ 控制台对话文件带 BOM 也能读（今天真踩到：PowerShell 写的 BOM 会吞掉第一句）
// 用法：node tools/test_broadcast.mjs
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'broadcast');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✅ ' + l); } else { fail++; console.log('  ❌ ' + l + (extra ? '  → ' + extra : '')); } };

const G1 = '999000401', G2 = '999000402', G3 = '999000403';   // G3 = 未允许
const CFG = join(TMP, 'config.json');
writeFileSync(CFG, JSON.stringify({
  owner_qq: '100000001', target_qq: '100000000', master_qq: '100000000', spirit_name: '霄',
  deepseek: {}, napcat: { self_id: '100000001' }, sleep: { enabled: false }, pc: {}, vision: {}, agent: {},
  behavior: { avatar_active: true, manual_mode: true },
  broadcast: { min_gap_ms: 0, max_gap_ms: 0, max_groups: 10 },
  groups: {
    [G1]: { allowed: true, name: '中枢' },
    [G2]: { allowed: true, name: '优势四群' },
    [G3]: { allowed: false, name: '作业' },
  },
}), 'utf8');
process.env.CYBER_AVATAR_CONFIG = CFG;
process.env.CYBER_AVATAR_LOG_DIR = join(TMP, 'logs');
process.env.CYBER_AVATAR_PERSONA_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_PANEL_LOG = join(TMP, 'panel_log.txt');
process.env.CYBER_AVATAR_TASKS_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_REMINDERS = join(TMP, 'reminders.json');
process.env.CYBER_AVATAR_CONSOLE_CHAT_DIR = join(TMP, 'chat');
process.env.CYBER_AVATAR_DM_WHITELIST = join(TMP, 'dm_wl.json');

const BC = await import('../src/broadcast.js');
const { AvatarBot } = await import('../src/bot.js');
const { loadConfig, resetCache } = await import('../src/config.js');
const { execTool, toolSchemas, groupToolNames } = await import('../src/agent.js');
// 🛡 群发的"同一句话冷却"记账也指到临时目录：否则上一轮自测留下的记账会把这一轮的正常用例拦掉
BC.setBroadcastStateFile(join(TMP, 'bc_state.json'));

const groupsSent = [];
const transport = {
  name: 'stub', isConnected: () => false, start() {}, stop() {}, setHandler() {},
  async call() { return { status: 'ok', retcode: 0, data: {} }; },
  async sendGroup(gid, text) { groupsSent.push({ gid: String(gid), text: String(text) }); return 'mid-' + gid; },
  async sendPrivate() { return 'p1'; },
  async sendGroupPoke() { return true; }, async getGroupList() { return []; },
};
const bot = new AvatarBot(transport, { aiMode: 'mock' });
bot.tickPanel = async () => { };
resetCache();

console.log('== ① 只发允许群 ==');
let targets = BC.broadcastTargets(loadConfig());
console.log('  目标群：' + targets.map((t) => t.gid + (t.name ? `(${t.name})` : '')).join(' | '));
ok(targets.length === 2, '只挑出 2 个允许群（未允许的 作业 没被选）', String(targets.length));
ok(!targets.some((t) => t.gid === G3), '★ 未允许的群一个都不在名单里');

console.log('\n== ② 群发真的发出去、逐群报结果 ==');
groupsSent.length = 0;
let r = await BC.broadcastToGroups(bot, { text: '早上好呀～', why: '自测' });
console.log('  发了：' + groupsSent.map((x) => x.gid).join(',') + '；摘要：' + BC.broadcastSummary(r).split('\n')[0]);
ok(groupsSent.length === 2, '两个群都发了', JSON.stringify(groupsSent.map((x) => x.gid)));
ok(r.sent.every((s) => s.ok) && r.ok === true, '逐群都记成成功', JSON.stringify(r.sent.map((s) => s.gid + ':' + s.ok)));
ok(groupsSent.every((x) => x.text === '早上好呀～'), '发的内容就是那句话');
ok(!groupsSent.some((x) => x.gid === G3), '★ 未允许群没收到任何东西');

console.log('\n== ③ 失败不中断（第二个群失败，第三个照发）==');
const G4 = '999000404';
{
  const cfg2 = JSON.parse(readFileSync(CFG, 'utf8'));
  cfg2.groups[G4] = { allowed: true, name: '第四个群' };
  writeFileSync(CFG, JSON.stringify(cfg2, null, 2), 'utf8');
  resetCache();
  const badBot = {
    async safeGroupSay(gid) {
      if (String(gid) === G2) throw new Error('模拟：接口 1200 超时');
      groupsSent.push({ gid: String(gid), text: 'x' });
      return 'mid-' + gid;
    },
  };
  groupsSent.length = 0;
  r = await BC.broadcastToGroups(badBot, { text: '通知一下', why: '自测' });
  const bad = r.sent.filter((s) => !s.ok);
  console.log('  结果：' + r.sent.map((s) => `${s.gid}:${s.ok ? '✔' : '✘' + s.error}`).join('  '));
  ok(bad.length === 1 && bad[0].gid === G2, '失败的那个群如实记了失败', JSON.stringify(bad));
  ok(r.sent.filter((s) => s.ok).length === 2, '★ 失败没中断后面的群（另外两个照发）', String(r.sent.filter((s) => s.ok).length));
  ok(r.ok === false, '整体判定为"没全成功"');
}

console.log('\n== ④ 按拟人节奏：群之间会等（自测把间隔设成 100ms 验证）==');
{
  const cfg3 = JSON.parse(readFileSync(CFG, 'utf8'));
  cfg3.broadcast = { min_gap_ms: 100, max_gap_ms: 100, max_groups: 10 };
  writeFileSync(CFG, JSON.stringify(cfg3, null, 2), 'utf8');
  resetCache();
  const waited = [];
  const t0 = Date.now();
  await BC.broadcastToGroups(bot, { text: '早安', why: '自测', sleep: (ms) => { waited.push(ms); return Promise.resolve(); } });
  ok(waited.length >= 2 && waited.every((ms) => ms >= 100), '★ 每两个群之间都等了（' + waited.join(',') + ' ms）', String(waited.length));
}

console.log('\n== ⑤ 指令「群发 早上好」 ==');
{
  const cfg4 = JSON.parse(readFileSync(CFG, 'utf8'));
  cfg4.broadcast = { min_gap_ms: 0, max_gap_ms: 0, max_groups: 10 };
  writeFileSync(CFG, JSON.stringify(cfg4, null, 2), 'utf8');
  resetCache();
  groupsSent.length = 0;
  const said = [];
  const t2 = { ...transport, async sendPrivate(qq, text) { said.push(String(text)); return 'p'; } };
  const bot2 = new AvatarBot(t2, { aiMode: 'mock' });
  bot2.tickPanel = async () => { };
  await bot2.handleOwnerCommand('群发 早上好');
  console.log('  回执：' + (said.join(' | ').split('\n').slice(0, 4).join(' / ')));
  ok(groupsSent.length === 3, '★ 指令把三个允许群都发了（G1/G2/G4）', JSON.stringify(groupsSent.map((x) => x.gid)));
  ok(said.some((s) => /群发「早上好」/.test(s) && /成功 3 个群/.test(s)), '回执逐群报了结果', said.join(' ').slice(0, 120));
  const { readTaskLog } = await import('../src/task_log.js');
  const rows = readTaskLog('console');
  ok(rows.length >= 1 && /群发：早上好/.test(rows[0].what), '★ 群发也进了任务履历（控制台通道）', JSON.stringify(rows[0] || null));
  // 没写内容时给用法
  said.length = 0;
  await bot2.handleOwnerCommand('群发');
  ok(said.some((s) => /用法：群发/.test(s)), '只发「群发」两个字 → 回用法 + 能发的群', said.join(' ').slice(0, 80));
}

console.log('\n== ⑥ agent 工具 qq_broadcast ==');
{
  const names = toolSchemas({}).map((t) => t.function.name);
  ok(names.includes('qq_broadcast'), '★ 主人通道有 qq_broadcast 工具');
  ok(![...groupToolNames({})].includes('qq_broadcast'), '★ 群聊白名单里没有它（群友不能群发）');
  groupsSent.length = 0;
  // 用一句全新的内容（同一句话有 10 分钟冷却，前面几节已经发过"早上好"了）
  const out = await execTool('qq_broadcast', { text: `工具群发自测-${Date.now()}` }, { bot, cfg: loadConfig(), gid: G3, nick: '霄', who: 'master', evt: {} });
  console.log('  工具返回：' + String(out).split('\n').slice(0, 3).join(' / '));
  ok(/成功 3 个群/.test(String(out)), '主人调它 → 真的群发并逐群回报', String(out).slice(0, 100));
  const denied = await execTool('qq_broadcast', { text: '刷屏' }, { bot, cfg: loadConfig(), gid: G1, nick: '霄', who: 'group', evt: {} });
  ok(/做不了|只有爸爸/.test(String(denied)), '★ 群里（群友触发）调它 → 被拒', String(denied).slice(0, 60));
  // qq_send 现在认 group_id
  groupsSent.length = 0;
  const sendOut = await execTool('qq_send', { text: '测试', group_id: G2 }, { bot, cfg: loadConfig(), gid: G3, nick: '霄', who: 'master', evt: {} });
  ok(groupsSent.length === 1 && groupsSent[0].gid === G2, '★ 主人用 qq_send 指定群号 → 发到那个群（以前会无视）', JSON.stringify(groupsSent));
  groupsSent.length = 0;
  const sendDeny = await execTool('qq_send', { text: '测试', group_id: G2 }, { bot, cfg: loadConfig(), gid: G1, nick: '霄', who: 'group', evt: {} });
  ok(groupsSent.length === 0 && /只有爸爸/.test(String(sendDeny)), '★ 群友想发到别的群 → 被拒', String(sendDeny).slice(0, 60));
}

console.log('\n== ⑦ 控制台对话文件带 BOM 也能读（今天真踩到）==');
{
  const CC = await import('../src/console_chat.js');
  CC.clearChat();
  const p = CC.chatPaths().inbox;
  mkdirSync(dirname(p), { recursive: true });   // 自测目录是新建的，写之前先把 chat/ 建出来
  writeFileSync(p, '\uFEFF' + JSON.stringify({ t: Date.now(), from: 'master', text: '带 BOM 的第一句' }) + '\n'
    + JSON.stringify({ t: Date.now() + 1, from: 'master', text: '第二句' }) + '\n', 'utf8');
  const got = CC.readNewInbox({});
  console.log('  读到：' + JSON.stringify(got.items.map((x) => x.text)));
  ok(got.items.length === 2, '★ 第一行带 BOM 也读到了（以前会被静默吞掉）', String(got.items.length));
  const tail = CC.readTail(10);
  ok(tail.length === 2, '窗口显示也不受影响', String(tail.length));
}

console.log('\n== ⑧ 同一句话的冷却：指令被重放也不会把群刷屏（2026-10-01 真事故）==');
{
  // 现场：面板轮询重入 + 对话文件 offset 被搞乱 → 爸爸 09-29 说的「群发」「去所有群聊里说早上好」
  //       在 10-01 上午被**反复重放**：面板日志里 102 次「群发完成」，往群里真发了 115 条重复消息。
  // 现在：同一句话默认 10 分钟内不许再群发；同一个群同一句也在冷却内跳过。
  const { setBroadcastStateFile } = await import('../src/broadcast.js');
  const stateFile = join(TMP, 'bc_state.json');
  setBroadcastStateFile(stateFile);
  resetCache();
  const nTargets = BC.broadcastTargets(loadConfig()).length;
  const t1 = `冷却测试专用-${Date.now()}`;          // 用全新的句子，别跟前面几节的重了（她那边还有 60 秒同文本去重）
  const t2 = `冷却测试换一句-${Date.now()}`;
  groupsSent.length = 0;
  const r1 = await BC.broadcastToGroups(bot, { text: t1, why: '自测' });
  ok(groupsSent.length === nTargets && r1.ok, `第一次群发正常发出去（${nTargets} 个群）`, String(groupsSent.length));
  groupsSent.length = 0;
  const r2 = await BC.broadcastToGroups(bot, { text: t1, why: '自测(重放)' });
  ok(r2.cooled === true && groupsSent.length === 0, '★ 10 分钟内的第二次（同一句话）→ 一条都不发，直接拦下', JSON.stringify({ cooled: r2.cooled, sent: groupsSent.length }));
  ok(/刚群发过|冷却/.test(r2.text), '回话里说清了为什么没发', String(r2.text).slice(0, 60));
  groupsSent.length = 0;
  const r3 = await BC.broadcastToGroups(bot, { text: t2, why: '自测' });
  ok(groupsSent.length === nTargets && r3.ok, '换一句话 → 照常发（冷却只认同一句）', String(groupsSent.length));
  // 群级记账：把"整句"的记账删掉，只留"这个群刚收过这句"
  const st = JSON.parse(readFileSync(stateFile, 'utf8'));
  delete st.byText;
  writeFileSync(stateFile, JSON.stringify(st), 'utf8');
  groupsSent.length = 0;
  const r4 = await BC.broadcastToGroups(bot, { text: t1, why: '自测(群级冷却)' });
  ok(groupsSent.length === 0 && r4.sent.every((s) => !s.ok), '★ 同一个群刚收过这句 → 也跳过（群级冷却）', JSON.stringify(r4.sent.map((s) => s.error)));
  setBroadcastStateFile(null);
}

rmSync(TMP, { recursive: true, force: true });
console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
