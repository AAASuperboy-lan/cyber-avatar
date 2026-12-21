// 离线验证：私聊场景下"缺群号"这类工具的参数对齐 + 错误文案是否给了可照抄的示例。
// 跑法：
//   node tools/verify_groupid_tools.mjs          真发模式（会真的戳一下 / 发一条测试消息再撤回 / 传一个临时群文件）
//   node tools/verify_groupid_tools.mjs --dry    干跑模式（一律用记录型假传输层，一个字节都不发出去）
//   · 不启动机器人、不连 bot.js；只自己开一条到 NapCat 的 WS（和 tools/probe_poke.mjs 同一条路）
import { loadConfig } from '../src/config.js';
import { execTool, toolSchemas, normalizeToolArgs, GROUP_TOOLS, GROUP_ID_TOOLS } from '../src/agent.js';
import { writeFileSync, mkdirSync, unlinkSync } from 'node:fs';

const DRY = process.argv.includes('--dry');
const cfg = loadConfig();
const WS_URL = cfg.napcat.ws_url || 'ws://127.0.0.1:3001';
const HUB = '100000011';          // 中枢群（测试群）
const ME = String(cfg.napcat.self_id || cfg.owner_qq);   // 霄自己的号（戳自己，不骚扰别人）
const TMP = '<repo>/data/tmp';

const out = [];
const say = (s = '') => { out.push(String(s)); console.log(String(s)); };
let fail = 0;
const ok = (cond, why) => { if (!cond) { fail++; say(`  ✘ ${why}`); } else { say(`  ✔ ${why}`); } };

// ---------- 1) schema 与 GROUP_TOOLS 逐一对齐 ----------
say(`=== 0) 模式：${DRY ? '--dry（不真发，全部走假传输层）' : '真发（会真的动 QQ）'} ===`);
say('');
say('=== 1) GROUP_TOOLS / GROUP_ID_TOOLS 的 schema 对齐核对 ===');
const byName = new Map(toolSchemas(cfg).map((t) => [t.function.name, t.function]));
say('工具名'.padEnd(22) + '在 GROUP_TOOLS'.padEnd(18) + 'schema 里有 group_id');
const hasGroupId = (n) => {
  const f = byName.get(n);
  return !!(f && f.parameters && f.parameters.properties && f.parameters.properties.group_id);
};
for (const n of GROUP_ID_TOOLS) {
  say(n.padEnd(22) + String(GROUP_TOOLS.has(n)).padEnd(18) + (hasGroupId(n) ? '✔' : '✘'));
}
say('');
ok([...GROUP_ID_TOOLS].every(hasGroupId), 'GROUP_TOOLS ∪ {qq_send_file,qq_send_image} 全部都有 group_id（可选，带说明）');

say('');
say('=== 1b) 全部 44 个工具：有没有 group_id / 是不是"必须群号"类 ===');
for (const [n, f] of byName) {
  const p = (f.parameters && f.parameters.properties) || {};
  say('  ' + (p.group_id ? '有 group_id' : '   ——     ') + (GROUP_ID_TOOLS.has(n) ? '  [缺群号就干不了] ' : '                   ') + n);
}

say('');
say('=== 1c) 参数别名归一（group / 群号 → group_id）===');
say('  qq_poke   ' + JSON.stringify(normalizeToolArgs('qq_poke', { qq: ME, 群号: HUB })));
say('  qq_poke   ' + JSON.stringify(normalizeToolArgs('qq_poke', { qq: ME, group: HUB })));
say('  qq_member ' + JSON.stringify(normalizeToolArgs('qq_member_info', { 用户: ME, 群号: HUB })));
say('  qq_send   ' + JSON.stringify(normalizeToolArgs('qq_send', { 内容: 'hi', group: HUB })));
say('  qq_kick   ' + JSON.stringify(normalizeToolArgs('qq_kick', { qq: ME, reject: false, 群号: HUB })));
ok(normalizeToolArgs('qq_poke', { qq: ME, 群号: HUB }).group_id === HUB, 'qq_poke 认中文别名「群号」');
ok(normalizeToolArgs('qq_poke', { qq: ME, group: HUB }).group_id === HUB, 'qq_poke 认英文别名 group');
ok(normalizeToolArgs('qq_kick', { qq: ME, reject: false, 群号: HUB }).reject === false, 'qq_kick 的 reject:false 不会被掰成真');

// ---------- 假传输层（记录一切，不真发） ----------
const spyCalls = [];
const spyTransport = {
  async call(action, params) { spyCalls.push({ action, params }); return { message_id: 'spy-1' }; },
  async callRaw(action, params) { spyCalls.push({ action, params }); return { ok: true, action, status: 'ok', retcode: 0, data: { message_id: 'spy-1' }, message: '' }; },
};
const spyBot = { transport: spyTransport, async safeGroupSay(gid, text) { spyCalls.push({ action: 'send_group_msg', params: { group_id: gid, message: text } }); return 'spy-1'; } };

// ---------- 真传输层（自己开一条 WS 到 NapCat，不走 bot.js；--dry 时不建连接） ----------
let ws = null, seq = 0;
const pending = new Map();
function rawAction(action, params, ms = 30000) {
  return new Promise((resolve) => {
    const echo = String(++seq);
    const timer = setTimeout(() => { if (pending.has(echo)) { pending.delete(echo); resolve({ action, status: 'local-timeout', retcode: null, message: `本地等 ${ms}ms 没等到` }); } }, ms);
    pending.set(echo, (d) => { clearTimeout(timer); resolve(d); });
    ws.send(JSON.stringify({ action, params, echo }));
  });
}
const realCalls = [];
const realTransport = {
  async call(action, params) {
    const d = await rawAction(action, params, 20000);
    realCalls.push({ action, params, d });
    if (d.status === 'ok' || d.retcode === 0) return d.data ?? {};
    throw new Error(`动作失败 ${d.retcode}: ${JSON.stringify(d).slice(0, 200)}`);
  },
  async callRaw(action, params, ms) {
    const d = await rawAction(action, params, ms || 30000);
    realCalls.push({ action, params, d });
    return { ok: d.status === 'ok' || d.retcode === 0, action, status: d.status, retcode: d.retcode ?? null, data: d.data ?? null, message: d.message || d.wording || '' };
  },
};
const realBot = {
  transport: realTransport,
  async safeGroupSay(gid, text) {
    const d = await rawAction('send_group_msg', { group_id: Number(gid), message: String(text) }, 20000);
    realCalls.push({ action: 'send_group_msg', params: { group_id: Number(gid), message: String(text) }, d });
    return d.status === 'ok' && d.data && d.data.message_id != null ? String(d.data.message_id) : null;
  },
};
async function connectReal() {
  ws = new WebSocket(WS_URL, cfg.napcat.access_token ? { headers: { Authorization: `Bearer ${cfg.napcat.access_token}` } } : undefined);
  ws.onmessage = (m) => {
    let d; try { d = JSON.parse(m.data); } catch { return; }
    if (d.echo && pending.has(String(d.echo))) { pending.get(String(d.echo))(d); pending.delete(String(d.echo)); }
  };
  await new Promise((res, rej) => { ws.onopen = () => res(true); ws.onerror = (e) => rej(new Error('连不上 NapCat WS：' + (e.message || e))); });
  say(`NapCat WS 已连上：${WS_URL}（本脚本自己的一条连接，和正在跑的机器人那条互不影响）`);
}

const BOT = DRY ? spyBot : realBot;
const CALLS = DRY ? spyCalls : realCalls;
const dmCtx = (bot) => ({ bot, cfg, nick: '霄', evt: null, who: 'master', gid: '' });        // 私聊：没有当前群
const groupCtx = (bot, gid) => ({ bot, cfg, nick: '霄', evt: null, who: 'group', gid });

if (!DRY) await connectReal();

// ---------- 2) qq_poke 带 group_id ----------
say('');
say(`=== 2)${DRY ? '【干跑】' : '【真发一次】'}execTool("qq_poke", {qq, group_id}) —— 私聊场景（ctx.gid 为空）===`);
const before2 = CALLS.length;
const pokeRes = await execTool('qq_poke', { qq: ME, group_id: HUB }, dmCtx(BOT));
const pokeCall = CALLS.slice(before2).find((c) => c.action === 'send_poke');
say('  工具返回：' + pokeRes);
say('  transport 收到的参数：' + JSON.stringify(pokeCall ? pokeCall.params : null));
if (pokeCall && pokeCall.d) say('  NapCat 原始返回：' + JSON.stringify(pokeCall.d));
ok(!!pokeCall, '确实调用了 send_poke（不是被闸门挡住）');
ok(pokeCall && Number(pokeCall.params.group_id) === Number(HUB) && Number(pokeCall.params.user_id) === Number(ME), `参数正确：group_id=${HUB} user_id=${ME}`);
if (!DRY) ok(pokeCall.d.retcode === 0 || pokeCall.d.status === 'ok', `NapCat 认为成功（retcode=${pokeCall.d.retcode} status=${pokeCall.d.status}）`);

// ---------- 3) 私聊不给群号 → 带示例的指引，且真的没发 ----------
say('');
say('=== 3) 私聊不给群号：execTool("qq_poke", {qq:"3926790227"})（ctx.gid 为空，假传输层）===');
const spyBefore = spyCalls.length;
const noGid = await execTool('qq_poke', { qq: '3926790227' }, dmCtx(spyBot));
say('  工具返回：\n' + String(noGid).split('\n').map((l) => '    ' + l).join('\n'));
ok(spyCalls.length === spyBefore, '一个接口调用都没发出去（spy 传输层零调用）');
ok(/group_id/.test(noGid), '文案里明确要求带 group_id');
ok(/qq_poke\(\{/.test(noGid) && noGid.includes(HUB), '文案里有可照抄的调用示例（含真实群号）');
ok(noGid.includes('3926790227'), '示例里带上了它这次想戳的 QQ 号');
ok(/group_id: 100000011/.test(noGid), '文案里也保留了 "group_id: 100000011" 这种写法（老自测/老习惯都认）');

say('');
say('=== 3b) 别名 group 在 execTool 层也生效（假传输层 = 不真发）===');
const aliasRes = await execTool('qq_poke', { qq: ME, group: HUB }, dmCtx(spyBot));
const aliasCall = spyCalls.at(-1);
say('  工具返回：' + aliasRes);
say('  假传输层收到的参数：' + JSON.stringify(aliasCall && aliasCall.params));
ok(aliasCall && aliasCall.action === 'send_poke' && Number(aliasCall.params.group_id) === Number(HUB), 'group:"…" 被当成 group_id 用上了');

say('');
say('=== 3c) 群里说话不带群号（用 ctx.gid 兜底，假传输层）===');
const inGroup = await execTool('qq_poke', { qq: ME }, groupCtx(spyBot, HUB));
const inGroupCall = spyCalls.at(-1);
ok(inGroupCall && Number(inGroupCall.params.group_id) === Number(HUB), '群里不带 group_id 时自动用当前群');
say('  工具返回：' + inGroup);

// ---------- 4) qq_send ----------
say('');
say(`=== 4)${DRY ? '【干跑】' : '【真发一条并撤回】'}execTool("qq_send", {text:"（测试，可忽略）", group_id}) ===`);
const before4 = CALLS.length;
const sendRes = await execTool('qq_send', { text: '（测试，可忽略）', group_id: HUB }, dmCtx(BOT));
const sendCall = CALLS.slice(before4).find((c) => c.action === 'send_group_msg');
say('  工具返回：' + sendRes);
say('  transport 收到的参数：' + JSON.stringify(sendCall ? sendCall.params : null));
if (sendCall && sendCall.d) say('  NapCat 原始返回：' + JSON.stringify(sendCall.d));
ok(!!sendCall, '真的走了 send_group_msg');
ok(sendCall && Number(sendCall.params.group_id) === Number(HUB), `发到了指定的群 ${HUB}（不是别的群）`);
if (!DRY) {
  const mid = sendCall.d && sendCall.d.data && sendCall.d.data.message_id;
  if (mid != null) {
    const del = await rawAction('delete_msg', { message_id: Number(mid) }, 15000);
    say('  撤回（delete_msg）原始返回：' + JSON.stringify(del));
    ok(del.status === 'ok' || del.retcode === 0, `测试消息已撤回（message_id=${mid}）`);
  } else {
    say('  ⚠ 没拿到 message_id，无法撤回（如实记录）');
  }
}

say('');
say('=== 4b) 私聊发消息不给群号 → 带示例的指引，且没发 ===');
const spyBefore2 = spyCalls.length;
const sendNoGid = await execTool('qq_send', { text: '（测试，可忽略）' }, dmCtx(spyBot));
say('  工具返回：\n' + String(sendNoGid).split('\n').map((l) => '    ' + l).join('\n'));
ok(spyCalls.length === spyBefore2, '没有真的发出去');
ok(/qq_send\(\{/.test(sendNoGid) && sendNoGid.includes('group_id'), '文案里有 qq_send 的可照抄示例');

// ---------- 5) qq_send_file ----------
say('');
say(`=== 5)${DRY ? '【干跑】' : '【真发一个临时文件】'}execTool("qq_send_file", {path, group_id}) ===`);
mkdirSync(TMP, { recursive: true });
const filePath = `${TMP}/groupid-verify-${Date.now()}.txt`;
writeFileSync(filePath, '（测试，可忽略）群号参数验证用的小文件，可删。\n', 'utf8');
say('  测试文件：' + filePath);
const before5 = CALLS.length;
const fileRes = await execTool('qq_send_file', { path: filePath, group_id: HUB }, dmCtx(BOT));
const fileCall = CALLS.slice(before5).find((c) => c.action === 'upload_group_file');
say('  工具返回：' + fileRes);
say('  transport 收到的参数：' + JSON.stringify(fileCall ? fileCall.params : null));
if (fileCall && fileCall.d) say('  NapCat 原始返回：' + JSON.stringify(fileCall.d));
ok(!!fileCall, '真的走了 upload_group_file');
ok(fileCall && Number(fileCall.params.group_id) === Number(HUB), `上传到指定的群 ${HUB}`);
if (!DRY) {
  ok(fileCall.d.retcode === 0 || fileCall.d.status === 'ok', `NapCat retcode=${fileCall.d.retcode} status=${fileCall.d.status}`);
  const fid = fileCall.d && fileCall.d.data && fileCall.d.data.file_id;
  if (fid) {
    // NapCat 的 delete_group_file 要 busid（只给 file_id 会返回 1200 Invalid file_id）
    let busid = 102;
    const root = await rawAction('get_group_root_files', { group_id: Number(HUB) }, 25000);
    const list = (root && root.data && root.data.files) || [];
    const hit = list.find((f) => String(f.file_name || '').includes('groupid-verify'));
    if (hit && hit.busid != null) busid = hit.busid;
    if (hit && hit.file_id) {
      const delF = await rawAction('delete_group_file', { group_id: Number(HUB), file_id: hit.file_id, busid }, 25000);
      say(`  清理群文件（delete_group_file file_id=${hit.file_id} busid=${busid}）原始返回：` + JSON.stringify(delF));
      ok(delF.status === 'ok' || delF.retcode === 0, '测试群文件已从群文件里删掉');
    } else {
      say('  ⚠ 群文件列表里没找到测试文件，可能需要手动删（文件名见上）');
    }
  } else {
    say('  ⚠ 没拿到 file_id，群文件可能留在群里，需要手动删');
  }
}

say('');
say('=== 5b) 私聊发文件不给群号/user_id → 带示例的指引，且没发 ===');
const spyBefore3 = spyCalls.length;
const fileNoGid = await execTool('qq_send_file', { path: filePath }, dmCtx(spyBot));
say('  工具返回：\n' + String(fileNoGid).split('\n').map((l) => '    ' + l).join('\n'));
ok(spyCalls.length === spyBefore3, '没有真的上传');
ok(/qq_send_file\(\{/.test(fileNoGid) && fileNoGid.includes('group_id'), '文案里有 qq_send_file 的可照抄示例');

try { unlinkSync(filePath); say('  本地测试文件已删除：' + filePath); } catch (e) { say('  ⚠ 本地测试文件没删掉：' + e.message); }

if (ws) { try { ws.close(); } catch { /* ignore */ } }
say('');
say(fail ? `有 ${fail} 处断言没过 ✘` : '全部断言通过 ✔');
writeFileSync(`${TMP}/verify_groupid_tools_out.txt`, out.join('\n'), 'utf8');
process.exit(fail ? 1 : 0);
