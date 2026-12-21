// tools/test_file_downloads.mjs —— 📎📥「群文件/群图片下载 + 文件消息不再丢」自测
// （2026-10-08 爸爸："她是不是没法下载群内的图片和文件"）
//
// 覆盖：
//   ① 文件段不再丢：段→文本带名字大小；fileSegmentOf 取得到 file_id；日志里存下了文件元信息
//   ② 下载落点：data\downloads\<群号>\<日期>\（私聊 → 私聊\<日期>）；文件名安全清洗；同名不覆盖
//   ③ 下载校验：字节数对不上 → **报失败**（不许谎报"下好了"）；真下载成功时字节数一致
//   ④ 两种来源：群里发过的文件（日志） / 群文件区（get_group_root_files → get_group_file_url）
//   ⑤ 权限：群友拿不到下载工具（不在群聊白名单里）；image_recognize 收进主人专属
//
// 全程离线：假 transport（真的 HTTP 用本地 http 服务器发一个小文件），不连 QQ、不调模型。
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'filedl');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(join(TMP, 'logs'), { recursive: true });
mkdirSync(join(TMP, 'persona'), { recursive: true });

const CFG = join(TMP, 'config.json');
process.env.CYBER_AVATAR_CONFIG = CFG;
process.env.CYBER_AVATAR_LOG_DIR = join(TMP, 'logs');
process.env.CYBER_AVATAR_PERSONA_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_DOWNLOADS_DIR = join(TMP, 'downloads');   // 落到临时目录，绝不弄脏真的 data\downloads
process.env.CYBER_AVATAR_PANEL_LOG = join(TMP, 'panel_log.txt');

const G = '999000111';
const OTHER = '100000009';
const realCfg = JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8').replace(/^\uFEFF/, ''));
writeFileSync(CFG, JSON.stringify({
  ...realCfg, spirit_name: '霄', groups: { [G]: { allowed: true, nickname: '霄', self_nickname: '霄' } },
  deepseek: { ...(realCfg.deepseek || {}), api_key: 'test-key-not-real' },
}, null, 2), 'utf8');

let pass = 0, fail = 0;
const ok = (c, label, extra = '') => { if (c) { pass++; console.log('  ✅ ' + label); } else { fail++; console.log('  ❌ ' + label + (extra ? '  → ' + extra : '')); } };
const section = (t) => console.log('\n== ' + t + ' ==');

const U = await import('../src/utils.js');
const P = await import('../src/pc_tools.js');
const D = await import('../src/downloads.js');
const M = await import('../src/memory.js');
const A = await import('../src/agent.js');

// ---------- 本地 http 服务器：模拟"QQ 的直链" ----------
const FILE_BODY = Buffer.from('这是一份测试文件的内容。'.repeat(400), 'utf8');
let served = 0;
const server = createServer((req, res) => {
  if (req.url === '/good') { served++; res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': FILE_BODY.length }); res.end(FILE_BODY); }
  else if (req.url === '/short') { res.writeHead(200, { 'Content-Length': 10 }); res.end(Buffer.from('0123456789')); }
  else { res.writeHead(404); res.end('nope'); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const PORT = server.address().port;
const URL_GOOD = `http://127.0.0.1:${PORT}/good`;
const URL_SHORT = `http://127.0.0.1:${PORT}/short`;

section('① 文件段不再丢（段 → 文本 / 取段 / 日志）');
{
  const evt = {
    message_id: 'm1', user_id: OTHER, name: '琪薇',
    segments: [{ type: 'file', data: { name: '中秋习俗研究报告.docx', size: 1588768, file_id: 'abc123', busid: 102 } }],
  };
  evt.text = U.segmentsToText(evt.segments);
  ok(/\[文件:中秋习俗研究报告\.docx\(1\.5MB\)\]/.test(evt.text), '段→文本带上了名字和大小', evt.text);
  const info = P.fileSegmentOf(evt);
  ok(info && info.file_id === 'abc123' && info.name === '中秋习俗研究报告.docx' && info.size === 1588768, 'fileSegmentOf 取到 file_id/名字/大小', JSON.stringify(info));
  ok(P.fileSegmentLabel(info).includes('1.5MB'), 'fileSegmentLabel 会算大小', P.fileSegmentLabel(info));
  M.recordGroupMessage(G, { uid: OTHER, name: '琪薇', text: evt.text, file: { name: info.name, size: info.size, file_id: info.file_id, busid: info.busid } });
  const raw = readFileSync(join(TMP, 'logs', G + '.jsonl'), 'utf8').trim().split('\n').pop();
  ok(/"file":\{"name":"中秋习俗研究报告\.docx"/.test(raw), '日志里存下了文件元信息（以前只有 [文件] 三个字）', raw.slice(0, 160));
  const recent = D.recentGroupFiles(G, { hours: 48 });
  ok(recent.length === 1 && recent[0].file_id === 'abc123', 'recentGroupFiles 能从日志里捞出"最近谁发了什么文件"', JSON.stringify(recent));
  // 没有 file 段的普通文本不受影响
  ok(U.segmentsToText([{ type: 'text', data: { text: '你好' } }]) === '你好', '普通文本不受影响');
}

section('② 落点与文件名安全');
{
  // ⚠ 2026-10-14 修（凌晨跑测试假红）：原来用 new Date().toISOString().slice(0,10) 算"今天"，那是 **UTC** 日期；
  //   而 src/downloads.js 用的是**本地**日期（today()：getFullYear/getMonth/getDate）。
  //   本地 00:00~08:00（UTC+8）这段，UTC 还停在前一天 → 期望值与实际落点差一天。
  //   跟被测代码同一个口径：本地日期。
  const localDay = () => {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  };
  const dir = D.downloadDirFor(G).replace(/\\/g, '/');
  ok(dir.endsWith(`downloads/${G}/` + localDay()), `群聊落点 = downloads\\<群号>\\<日期>`, dir);
  ok(D.downloadDirFor('dm').replace(/\\/g, '/').endsWith('downloads/私聊/' + localDay()), '私聊落点 = downloads\\私聊\\<日期>');
  ok(D.safeFileName('a/b/c:*.pdf') === 'c__.pdf', '路径分隔与非法字符被清洗', D.safeFileName('a/b/c:*.pdf'));
  ok(D.safeFileName('..\\..\\evil.exe') === 'evil.exe', '★ 目录穿越被拍平（只留最后一段）', D.safeFileName('..\\..\\evil.exe'));
  ok(D.safeFileName('') === 'download', '空名字有兜底');
  const d2 = join(TMP, 'uniq'); mkdirSync(d2, { recursive: true });
  writeFileSync(join(d2, 'a.pdf'), 'x');
  writeFileSync(join(d2, 'a-1.pdf'), 'x');
  ok(D.uniquePath(d2, 'a.pdf').endsWith('a-2.pdf'), '同名不覆盖：a.pdf → a-1 → a-2', D.uniquePath(d2, 'a.pdf'));
}

section('③ 下载：字节数校验 + 失败要说清');
{
  const dir = join(TMP, 'dl1');
  const good = await D.fetchToFile(URL_GOOD, dir, 'ok.bin', { expectBytes: FILE_BODY.length });
  ok(good.ok && good.bytes === FILE_BODY.length, '★ 真下载成功，字节数一致', JSON.stringify(good));
  ok(existsSync(good.path), '文件真的落在本地', good.path);
  const bad = await D.fetchToFile(URL_SHORT, dir, 'bad.bin', { expectBytes: 999 });
  ok(!bad.ok && /字节数不对/.test(bad.error || ''), '★ 字节数对不上 → 报失败（绝不谎报"下好了"）', bad.error);
  const notFound = await D.fetchToFile(`http://127.0.0.1:${PORT}/nope`, dir, 'x.bin', {});
  ok(!notFound.ok && /HTTP 404/.test(notFound.error || ''), '404 也如实报错', notFound.error);
  const notUrl = await D.fetchToFile('C:\\tmp\\x.bin', dir, 'x.bin', {});
  ok(!notUrl.ok && /不是 http/.test(notUrl.error || ''), '不是直链的输入会被挡住', notUrl.error);
}

section('④ 两种来源：群里发过的文件 / 群文件区');
{
  const fakeBot = (mode) => ({
    transport: {
      async call(action, params) {
        if (action === 'get_group_file_url') return { status: 'ok', retcode: 0, data: { url: mode === 'nou rl' ? '' : URL_GOOD } };
        if (action === 'get_group_root_files') {
          return { status: 'ok', retcode: 0, data: { files: [{ group_id: Number(G), file_id: 'fid-1', file_name: '群文件区的文件.bin', busid: 102, size: FILE_BODY.length, file_size: FILE_BODY.length }] } };
        }
        if (action === 'download_file') return { status: 'ok', retcode: 0, data: { file: '' } };
        return { status: 'failed', retcode: 1404, data: null };
      },
    },
  });
  // 走群文件区：file_id 已知 → get_group_file_url → 自己 fetch
  const r1 = await D.downloadGroupFile(fakeBot('ok'), { gid: G, fileId: 'fid-1', busid: 102, fileName: '群文件区的文件.bin', size: FILE_BODY.length });
  ok(r1.ok && r1.bytes === FILE_BODY.length, '★ 群文件区：直链 → 下到本地，字节数一致', JSON.stringify(r1).slice(0, 200));
  ok(/downloads/.test(r1.path || ''), '落点是 downloads 目录', r1.path);
  // 直链拿不到 → 退回 download_file，两条都失败要如实报
  const r2 = await D.downloadGroupFile(fakeBot('nou rl'), { gid: G, fileId: 'fid-2', busid: 102, fileName: 'x.bin', size: 10 });
  ok(!r2.ok, '★ 直链 + download_file 都没成 → 报失败', r2.error);
  // 缺参数
  const r3 = await D.downloadGroupFile(fakeBot('ok'), { gid: G, fileId: '' });
  ok(!r3.ok && /file_id/.test(r3.error || ''), '没给 file_id 时说清要先列列表', r3.error);
  const r4 = await D.downloadGroupFile(fakeBot('ok'), { gid: 'dm', fileId: 'x' });
  ok(!r4.ok && /哪个群/.test(r4.error || ''), '私聊里没给群号也说得明白', r4.error);
}

section('⑤ 权限：群友拿不到下载/视觉');
{
  const { loadConfig } = await import('../src/config.js');
  const cfg = loadConfig();
  const names = [...A.groupToolNames(cfg)];
  ok(!names.includes('qq_download_file') && !names.includes('qq_download_image'), '★ 群友的工具白名单里**没有**下载工具', names.join(', '));
  ok(!names.includes('image_recognize'), '★ 群友也拿不到 image_recognize（视觉收进主人专属，别烧 key）');
  ok(A.GROUP_ID_TOOLS.size > 0, '（群号工具表仍可用）');
}

server.close();
rmSync(TMP, { recursive: true, force: true });
console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
