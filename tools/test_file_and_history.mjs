// 离线自测：**收文件** + **看得见聊天记录**（2026-10-17 爸爸："她是不是收不到文件？还有看不到聊天记录"）
//
// 现场（10-17 13:27–13:28 私聊，证据在 data/logs/dm_100000000.jsonl）：
//   爸爸发了个文件 → 日志里只剩 `[文件]` 三个字（名字/大小/file_id 全丢）
//   → 紧接着「把这个文件在电脑上的WPS里打开」→ 她翻遍桌面/文档/下载目录都找不到 → 直接沉默。
//   同一轮她调 qq_recent 想翻上文 → 没群号 → 被"必须带 group_id"挡住。
//
// 这个自测盯住：
//   ① 私聊也把文件元信息落进日志（跟在群里一致）
//   ② downloadIncomingFile：段内直链 / get_group_file_url / get_private_file_url / get_file(base64) /
//      本地路径复制 / 同目录已有同一份直接复用 / 字节数不符要报失败
//   ③ execTool('qq_download_file')：不给参数 = 这个会话最近收到的那个文件（私聊也能下）
//   ④ execTool('qq_recent')：私聊不给 group_id → 读"我们俩的私聊"，不再被挡
//
// ⚠ 隔离真数据：先设环境变量再动态 import。
import { mkdirSync, rmSync, existsSync, writeFileSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'file_hist');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(join(TMP, 'logs'), { recursive: true });
mkdirSync(join(TMP, 'persona'), { recursive: true });
mkdirSync(join(TMP, 'dl'), { recursive: true });
process.env.CYBER_AVATAR_LOG_DIR = join(TMP, 'logs');
process.env.CYBER_AVATAR_PERSONA_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_DOWNLOADS_DIR = join(TMP, 'dl');
process.env.CYBER_AVATAR_PANEL_LOG = join(TMP, 'panel_log.txt');
process.env.CYBER_AVATAR_DEV_DIR = join(TMP, 'dev');
process.env.CYBER_AVATAR_REMINDERS = join(TMP, 'reminders.json');

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✔ ' + l); } else { fail++; console.log('  ✘ ' + l + (extra ? '   ' + extra : '')); } };

const dl = await import('../src/downloads.js');
const agent = await import('../src/agent.js');
const mem = await import('../src/memory.js');

console.log('== ① 私聊也把文件信息落进日志 ==');
{
  // recordGroupMessage 直接喂 file 字段（bot.js 现在就是这么记的）
  mem.recordGroupMessage('dm_100000000', {
    uid: '100000000', name: '爸爸', text: '[文件:季度报表.xlsx(12KB)]', self: false, ai: false, mid: '590962632',
    file: { name: '季度报表.xlsx', size: 12288, file_id: 'fid-abc', busid: 102 },
  });
  const list = dl.recentGroupFiles('dm_100000000', { hours: 24, limit: 5 });
  ok(list.length === 1 && list[0].name === '季度报表.xlsx' && list[0].file_id === 'fid-abc', `私聊日志里读回了文件信息：${JSON.stringify(list[0] || {})}`);
  ok(list[0].mid === '590962632', '带上了 message_id（可以点名"就是那条"）');
}

console.log('== ② downloadIncomingFile 的几条路 ==');
const realFetch = globalThis.fetch;
const bytes = Buffer.from('hello-file-content-0123456789');
const hit = [];
globalThis.fetch = async (url) => {
  hit.push(String(url));
  if (String(url).includes('boom')) return { ok: false, status: 500 };
  return { ok: true, status: 200, arrayBuffer: async () => bytes };
};
try {
  // 2-1 段内直链
  const r1 = await dl.downloadIncomingFile({}, { name: 'a.txt', size: bytes.length, url: 'http://x/a.txt' });
  ok(r1.ok && statSync(r1.path).size === bytes.length, `段内直链下载成功：${r1.path}`);
  ok(readFileSync(r1.path, 'utf8') === bytes.toString(), '内容一个字节不差');
  ok(/直链/.test(r1.via), `来源写清了：${r1.via}`);

  // 2-2 同目录已有同一份 → 复用，不再下
  const before = hit.length;
  const r2 = await dl.downloadIncomingFile({}, { name: 'a.txt', size: bytes.length });
  ok(r2.ok && r2.path === r1.path && hit.length === before, '同名同大小已在本地 → 直接复用（没有重复下载）');
  ok(/已经有一份/.test(r2.via), `复用理由写明：${r2.via}`);

  // 2-3 file_id → get_group_file_url 换直链
  const calls = [];
  const botGroup = { transport: { call: async (action, p) => { calls.push([action, p]); if (action === 'get_group_file_url') return { url: 'http://x/from-group.bin' }; throw new Error('没料到 ' + action); } } };
  const r3 = await dl.downloadIncomingFile(botGroup, { name: 'b.bin', size: bytes.length, file_id: 'fid-g' }, { gid: '100000002' });
  ok(r3.ok && calls[0][0] === 'get_group_file_url' && calls[0][1].group_id === 100000002, `群文件走 get_group_file_url（${JSON.stringify(calls[0] || [])}）`);

  // 2-4 私聊 file_id → get_private_file_url
  const calls2 = [];
  const botDm = { transport: { call: async (action, p) => { calls2.push([action, p]); if (action === 'get_private_file_url') return { url: 'http://x/from-dm.bin' }; throw new Error('没料到 ' + action); } } };
  const r4 = await dl.downloadIncomingFile(botDm, { name: 'c.bin', size: bytes.length, file_id: 'fid-d', user_id: '100000000' }, { gid: '' });
  ok(r4.ok && calls2[0][0] === 'get_private_file_url' && calls2[0][1].user_id === 100000000, `私聊文件走 get_private_file_url（${JSON.stringify(calls2[0] || [])}）`);

  // 2-5 get_file 只给 base64 → 落盘
  const botB64 = { transport: { call: async (action) => { if (action === 'get_file') return { file: 'base64://' + bytes.toString('base64'), file_size: bytes.length, file_name: 'd.bin' }; throw new Error('没料到 ' + action); } } };
  const r5 = await dl.downloadIncomingFile(botB64, { name: 'd.bin', size: bytes.length, file_id: 'fid-b' }, { gid: '' });
  ok(r5.ok && readFileSync(r5.path).equals(bytes), `get_file 只给 base64 也能落盘：${r5.path}`);

  // 2-5b 真实传输层的形状：callRaw 返回 {ok,status,retcode,data:{file:base64://...}}
  const b64b = bytes.toString('base64');
  let usedRaw = 0;
  const botRaw = { transport: { callRaw: async (action, p, t) => { usedRaw = t || 0; if (action === 'get_file') return { ok: true, status: 'ok', retcode: 0, data: { file: 'base64://' + b64b, file_size: bytes.length, file_name: 'h.bin' } }; throw new Error('没料到 ' + action); } } };
  const r5b = await dl.downloadIncomingFile(botRaw, { name: 'h.bin', size: bytes.length, file_id: 'fid-h' }, { gid: '', timeoutMs: 45000 });
  ok(r5b.ok && readFileSync(r5b.path).equals(bytes), `callRaw 包装形状也认（${r5b.via}）`);
  ok(usedRaw >= 45000, `callRaw 用了给足的超时（${usedRaw}ms）`);

  // 2-6 字节数对不上 → 必须报失败（绝不谎报成功）
  const r6 = await dl.downloadIncomingFile({}, { name: 'e.bin', size: 999999, url: 'http://x/e.bin' });
  ok(!r6.ok && /字节数不对|不对/.test(String(r6.error)), `大小对不上 → 报失败：${String(r6.error).slice(0, 60)}`);
  const r6b = await dl.downloadIncomingFile({}, { name: 'boom.bin', url: 'http://x/boom' });
  ok(!r6b.ok && /HTTP 500/.test(String(r6b.error)), `HTTP 失败照实报：${String(r6b.error).slice(0, 60)}`);

  // 2-7 段里的 file 是本机路径 → 复制过来
  const localSrc = join(TMP, 'local-src.bin');
  writeFileSync(localSrc, bytes);
  const r7 = await dl.downloadIncomingFile({}, { name: 'f.bin', localPath: localSrc }, { gid: '' });
  ok(r7.ok && readFileSync(r7.path).equals(bytes), `本地已有文件 → 复制进下载目录：${r7.path}`);

  // 2-8 什么都没有 → 报清楚原因
  const r8 = await dl.downloadIncomingFile({}, { name: 'g.bin' }, { gid: '' });
  ok(!r8.ok && /没有直链也没有 file_id/.test(String(r8.error)), `取不到就说清楚：${String(r8.error).slice(0, 60)}`);
} finally { globalThis.fetch = realFetch; }

console.log('== ③ 工具层：qq_download_file 在私聊里也能拿到文件 ==');
{
  const cfgPath = join(TMP, 'cfg.json');
  const cfgFixture = { vision: { enabled: false }, napcat: {}, master_qq: '100000000', groups: { '100000002': { name: '小寻虚拟主播交流群', allowed: true } } };
  writeFileSync(cfgPath, JSON.stringify(cfgFixture), 'utf8');
  process.env.CYBER_AVATAR_CONFIG = cfgPath;
  const cfg = cfgFixture;

  // 私聊上下文：gid 是空（bot.js 里私聊那条腿传的就是 gid:''）
  const dmBot = {
    transport: {
      call: async (action, p) => {
        if (action === 'get_private_file_url') return { url: 'http://x/dm-file.bin' };
        if (action === 'get_file') return { url: 'http://x/dm-file.bin' };
        throw new Error('没料到 ' + action);
      },
    },
  };
  const { execTool } = agent;
  const dmCtx = { bot: dmBot, cfg, gid: '', nick: '爸爸', who: 'master', evt: { type: 'private', user_id: '100000000', message_id: '1811524532' } };

  // 先清掉 ① 那条日志，换成"有 file_id 的最近文件"
  rmSync(join(TMP, 'logs', 'dm_100000000.jsonl'), { force: true });
  mem.recordGroupMessage('dm_100000000', {
    uid: '100000000', name: '爸爸', text: '[文件]', self: false, ai: false, mid: '590962632',
    file: { name: '季度报表.xlsx', size: 12288, file_id: 'fid-abc' },
  });

  const gReal = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, status: 200, arrayBuffer: async () => Buffer.alloc(12288) });
  try {
    const out = String(await execTool('qq_download_file', {}, dmCtx));
    console.log('  → ' + out.replace(/\n/g, ' | ').slice(0, 180));
    ok(!/必须把群号|带上 group_id/.test(out), '★ 私聊里不再要求群号');
    ok(/已下载到本机/.test(out) && /字节/.test(out), '真下成了，并报了本地路径 + 字节数');
    ok(/data[\\/]tmp[\\/]file_hist[\\/]dl[\\/]私聊/.test(out), `落在 downloads\\私聊\\<日期>\\：${(out.match(/[A-Za-z]:\\[^\s（(]+/) || [''])[0]}`);
  } finally { globalThis.fetch = gReal; }
}

console.log('== ④ 工具层：qq_recent 在私聊里读"我们俩的记录" ==');
{
  const cfgPath = process.env.CYBER_AVATAR_CONFIG;
  const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
  const { execTool } = agent;
  mem.recordGroupMessage('dm_100000000', { uid: '100000000', name: '爸爸', text: '把这个文件在电脑上的WPS里打开', self: false, ai: false, mid: '1811524532' });
  mem.recordGroupMessage('dm_100000000', { uid: '100000001', name: '霄', text: '好，我找一下那个文件喵～', self: true, ai: true, mid: '1811524999' });

  const dmCtx = { bot: { transport: { call: async () => ({}) } }, cfg, gid: '', nick: '爸爸', who: 'master', evt: { type: 'private', user_id: '100000000' } };
  const out = String(await execTool('qq_recent', {}, dmCtx));
  console.log('  → ' + out.replace(/\n/g, ' | ').slice(0, 200));
  ok(!/必须把群号|带上 group_id/.test(out), '★ 私聊不给群号也能读，不再被挡');
  ok(/我们俩的私聊/.test(out), '说明读的是哪一份记录');
  ok(/WPS/.test(out) && /好，我找一下那个文件/.test(out), '上文（他说的话 + 她自己的话）都读到了');

  // 群里不给群号 → 还是读本群（原来就对）
  const grpCtx = { bot: { transport: { call: async () => ({}) } }, cfg, gid: '100000002', nick: '霄', who: 'master', evt: { type: 'group', group_id: 100000002 } };
  mem.recordGroupMessage('100000002', { uid: '111', name: '群友甲', text: '在群里说的话', self: false, ai: false, mid: 'g1' });
  const out2 = String(await execTool('qq_recent', {}, grpCtx));
  ok(/群 100000002/.test(out2) && /在群里说的话/.test(out2), '群里照旧读本群');

  // 给群名也能读
  const out3 = String(await execTool('qq_recent', { group_id: '小寻虚拟主播交流群' }, dmCtx));
  ok(/群 100000002/.test(out3), `群名能解析成群号：${out3.split('\n')[0]}`);
  const out4 = String(await execTool('qq_recent', { group_id: '不存在的群' }, dmCtx));
  ok(/没找到叫/.test(out4), '群名对不上时照实说，并列出能读的群');
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
