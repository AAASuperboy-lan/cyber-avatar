// 🧪 大文件上传通道：小文件内联 base64、大文件走"docker cp 进容器"（爸爸 2026-10-11："出现错误，盯着改"）
// 现场：29.9MB 的 mp4 上传回 `retcode=1200 识别URL失败, uri= C:\…` —— NapCat 在容器里看不见 C 盘，
//   而代码里内联上限是 25MB，超了就原样把 Windows 路径递过去 → 必然失败。
// 这个自测用**注入的假 copy** 盯住三条：
//   ① ≤25MB → 内联 base64（不碰 docker）
//   ② >25MB → 走容器路径（给 upload_* 的是 /tmp/…，并且会把源文件转成 /mnt/c/… 交给 docker cp）
//   ③ 容器通道失败 → 不装死：把原因说清楚 + 提示"先压小一点"，并退回原样路径让上层如实报错
import { writeFileSync, rmSync, mkdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'uploadref');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });

const U = await import(new URL('../src/utils.js', import.meta.url).href);
let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✔ ' + l); } else { fail++; console.log('  ✘ ' + l + (extra ? '   → ' + extra : '')); } };
const section = (t) => console.log('\n== ' + t + ' ==');

const small = join(TMP, 'small.txt');
const big = join(TMP, 'big.bin');
writeFileSync(small, '小小的一个文件', 'utf8');
writeFileSync(big, Buffer.alloc(26 * 1024 * 1024, 7));      // 26MB，超过 25MB 的内联上限

section('① 小文件 → 内联 base64');
{
  const r = await U.napcatUploadRef(small, { copy: async () => { throw new Error('不该走到 docker'); } });
  ok(String(r.file).startsWith('base64://'), 'file 是 base64://（没去碰 docker）', String(r.file).slice(0, 20));
  ok(/内联/.test(r.why), 'why 写明走的是内联通道', r.why);
  r.cleanup();
}

section('② 大文件 → 拷进容器，用容器内路径');
{
  const calls = [];
  const r = await U.napcatUploadRef(big, { copy: async (from, to) => { calls.push({ from, to }); return true; } });
  ok(/^\/tmp\/qibot_upload_/.test(String(r.file)), 'file 是容器内 /tmp/…（NapCat 读得到）', String(r.file));
  ok(calls.length === 1, '只调了一次 docker cp', String(calls.length));
  ok(/^\/mnt\/[a-z]\//.test(String(calls[0]?.from || '')), 'docker cp 的源是 WSL 路径（/mnt/c/…）—— WSL 里认不了 C:\\', String(calls[0]?.from));
  ok(/^\/tmp\/qibot_upload_/.test(String(calls[0]?.to || '')), 'docker cp 的目标是容器内 /tmp/…（容器名由默认 copy 自己拼成 容器名:/tmp/…）', String(calls[0]?.to));
  ok(/拷进容器/.test(r.why) && /26\d{6}/.test(r.why), 'why 写明了"文件多大、为什么走这条路"', r.why);
  r.cleanup();
}

section('③ 容器通道失败 → 务必说人话（而不是静默用错路径）');
{
  const r = await U.napcatUploadRef(big, { copy: async () => { throw new Error('模拟：docker 没起来'); } });
  ok(/压小一点/.test(r.why), '提示"先压小一点再发"', r.why.slice(0, 90));
  ok(/docker 没起来/.test(r.why), '把底层失败原因带出来（好排查）', r.why.slice(0, 90));
  ok(!String(r.file).startsWith('/tmp/'), '不会假装成功给个容器路径', String(r.file).slice(0, 30));
}

section('④ 已经是 URI 的（base64:// http(s):// file://）原样放行');
{
  for (const u of ['base64://AAAA', 'https://x/y.png', 'file:///tmp/a.png']) {
    const r = await U.napcatUploadRef(u, { copy: async () => { throw new Error('不该走到 docker'); } });
    ok(r.file === u, `原样放行：${u.slice(0, 16)}`, r.file);
  }
}

rmSync(TMP, { recursive: true, force: true });
console.log(`\n结果：${pass} 通过 / ${fail} 失败\n`);
process.exit(fail ? 1 : 0);
