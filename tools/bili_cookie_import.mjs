#!/usr/bin/env node
// 从本机浏览器里，把「B 站小号」的登录 cookie 取出来，存成 data/bili_cookie.json。
//
//   爸爸 2026-10-21："我有b站小号" —— 小号是用来干活的（回 @/点赞/收藏），大号别碰。
//
// 用法：
//   node tools/bili_cookie_import.mjs                 # 只看：浏览器里现在登的是哪个号（不写任何文件）
//   node tools/bili_cookie_import.mjs --save          # 确认是号之后，存下来给她用
//   node tools/bili_cookie_import.mjs --browser=chrome
//   node tools/bili_cookie_import.mjs --del           # 删掉已存的 cookie（= 让她立刻失去写权限）
//
// 原理（零第三方依赖）：
//   Chromium 系浏览器的 cookie 存在 SQLite 里，值用 AES-256-GCM 加密；
//   密钥在 Local State 的 os_crypt.encrypted_key，再套一层 Windows DPAPI（当前用户）。
//   所以：DPAPI 解密钥 → node:sqlite 读库 → AES-GCM 解密 → 得到 SESSDATA/bili_jct/buvid3。
//   ⚠ 全程只读：复制一份库再读，不动浏览器原文件；解出来的东西只写进 data/，不进备份/提交包。
//
// 踩过的四个坑（代码里都标了）：
//   1. Local State 在 User Data\ 下，不在 Default\ 里
//   2. PowerShell 5.1 里 ProtectedData 要先 Add-Type -AssemblyName System.Security
//   3. 浏览器开着时库被独占（EBUSY）——这跟"没有 cookie"是两件事，要分开报并重试
//   4. 登录态可能在 .bilibili.cn 域下（B 站新 SSO 域），别只查 .com
import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync, unlinkSync } from 'node:fs';
import { createDecipheriv, createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'bilicookie');
const OUT = join(ROOT, 'data', 'bili_cookie.json');
const WANT = ['SESSDATA', 'bili_jct', 'buvid3', 'DedeUserID', 'DedeUserID__ckMd5'];
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const argv = process.argv.slice(2);
const SAVE = argv.includes('--save');
const DEL = argv.includes('--del');
const flag = (name, def) => {
  const eq = argv.find((a) => a.startsWith(`--${name}=`));
  if (eq) return eq.split('=')[1];
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : def;
};
const which = flag('browser', 'edge');

if (DEL) {
  if (existsSync(OUT)) { unlinkSync(OUT); console.log('✔ 已删掉 data/bili_cookie.json —— 她现在没有 B 站写权限了'); }
  else console.log('（本来就没有存过）');
  process.exit(0);
}

const PROFILES = {
  edge: [
    ['Edge Default', join(process.env.LOCALAPPDATA, 'Microsoft', 'Edge', 'User Data', 'Default')],
    ['Edge Profile 1', join(process.env.LOCALAPPDATA, 'Microsoft', 'Edge', 'User Data', 'Profile 1')],
    ['Edge Profile 2', join(process.env.LOCALAPPDATA, 'Microsoft', 'Edge', 'User Data', 'Profile 2')],
  ],
  chrome: [
    ['Chrome Default', join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'User Data', 'Default')],
    ['Chrome Profile 1', join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'User Data', 'Profile 1')],
  ],
};
const list = PROFILES[which] || PROFILES.edge;

// ---------- 1. DPAPI 解出 AES 密钥 ----------
function dpapiKey(profileDir) {
  const ls = join(profileDir, '..', 'Local State');        // 坑 1
  if (!existsSync(ls)) return null;
  let keyB64;
  try { keyB64 = JSON.parse(readFileSync(ls, 'utf8')).os_crypt?.encrypted_key; } catch { return null; }
  if (!keyB64) return null;
  const raw = Buffer.from(keyB64, 'base64');
  const blob = raw.subarray(0, 5).toString() === 'DPAPI' ? raw.subarray(5) : raw;
  mkdirSync(TMP, { recursive: true });
  const inF = join(TMP, 'blob.bin'), outF = join(TMP, 'key.b64');
  writeFileSync(inF, blob);
  // 用文件传值（不靠管道捕获）；坑 2：少了 Add-Type，ProtectedData 类型根本不存在
  const ps = `Add-Type -AssemblyName System.Security;` +
    `$b=[IO.File]::ReadAllBytes('${inF}');` +
    `$u=[Security.Cryptography.ProtectedData]::Unprotect($b,$null,'CurrentUser');` +
    `[IO.File]::WriteAllText('${outF}',[Convert]::ToBase64String($u))`;
  const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'ignore', windowsHide: true });
  if (r.status !== 0 || !existsSync(outF)) return null;
  const out = Buffer.from(readFileSync(outF, 'utf8').trim(), 'base64');
  return out.length === 32 ? out : null;
}

// ---------- 2. 读 SQLite（复制一份再读，不锁浏览器） ----------
function readCookies(profileDir, key) {
  const src = join(profileDir, 'Network', 'Cookies');
  if (!existsSync(src)) return [];
  mkdirSync(TMP, { recursive: true });
  const dst = join(TMP, 'Cookies.db');
  // 坑 3：浏览器开着时源文件被独占（EBUSY）——要重试，而且不能当成"没有 cookie"
  const slurp = (from, to) => {
    for (let i = 0; i < 10; i++) {
      try { writeFileSync(to, readFileSync(from)); return 'ok'; } catch (e) {
        if (e.code !== 'EBUSY' && e.code !== 'EPERM') return 'fail';
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400);   // 同步睡 400ms
      }
    }
    return 'locked';
  };
  const r0 = slurp(src, dst);
  if (r0 === 'locked') return { locked: true };
  if (r0 === 'fail') return [];
  for (const suf of ['-wal', '-shm']) if (existsSync(src + suf)) slurp(src + suf, dst + suf);

  let DatabaseSync;
  try { ({ DatabaseSync } = createRequire(import.meta.url)('node:sqlite')); } catch { return []; }
  const db = new DatabaseSync(dst, { readOnly: true });
  // 坑 4：登录态可能在 .bilibili.cn（新 SSO 域），所以只匹配 %bilibili%
  const rows = db.prepare(
    `SELECT host_key, name, encrypted_value, value FROM cookies
      WHERE host_key LIKE '%bilibili%' AND name IN (${WANT.map(() => '?').join(',')})`
  ).all(...WANT);
  db.close();
  const got = {};
  for (const r of rows) {
    let val = r.value || '';
    if (!val && r.encrypted_value?.length) {
      const buf = Buffer.from(r.encrypted_value);
      const tag = buf.subarray(0, 3).toString();
      if (tag !== 'v10' && tag !== 'v11') continue;
      try {
        const nonce = buf.subarray(3, 15);
        const body = buf.subarray(15);
        const d = createDecipheriv('aes-256-gcm', key, nonce);
        d.setAuthTag(body.subarray(body.length - 16));
        const pt = Buffer.concat([d.update(body.subarray(0, body.length - 16)), d.final()]);
        // Chrome 130+ 会在明文前塞 32 字节 = sha256(host_key)，比对上了再剥掉
        const h = createHash('sha256').update(r.host_key).digest();
        val = (pt.length > 32 && pt.subarray(0, 32).equals(h) ? pt.subarray(32) : pt).toString('utf8');
      } catch { continue; }                 // 解不开的（别的用户/已坏的）跳过
    }
    if (val && !got[r.name]) got[r.name] = val;
  }
  return [got];
}

// ---------- 3. 问 B 站：这到底是谁的号 ----------
async function whoami(cookie) {
  try {
    const r = await fetch('https://api.bilibili.com/x/web-interface/nav', {
      headers: { 'User-Agent': UA, Referer: 'https://www.bilibili.com/', Cookie: cookie },
      signal: AbortSignal.timeout(15000),
    });
    const j = await r.json();
    if (j.code !== 0) return { ok: false, why: `code=${j.code} ${j.message || ''}` };
    const d = j.data || {};
    return {
      ok: !!d.isLogin, mid: d.mid, uname: d.uname, level: d.level_info?.current_level,
      vip: d.vipStatus === 1, coins: d.money, why: d.isLogin ? '' : 'cookie 没登录上（可能过期了）',
    };
  } catch (e) { return { ok: false, why: '联网失败：' + (e.message || e) }; }
}

// ---------------- 主流程 ----------------
let found = null;
for (const [label, dir] of list) {
  if (!existsSync(dir)) continue;
  const key = dpapiKey(dir);
  if (!key) { console.log(`· ${label}：拿不到解密密钥（这个浏览器没在这台机器上登录过）`); continue; }
  const got = readCookies(dir, key);
  if (got && got.locked) { console.log(`· ${label}：cookie 库正被浏览器独占（登录那一刻在猛写），过几秒再跑一次`); continue; }
  const [c] = got;
  if (!c || !c.SESSDATA) { console.log(`· ${label}：没有 B 站 cookie`); continue; }
  const intel = await whoami(WANT.map((n) => (c[n] ? `${n}=${c[n]}` : '')).filter(Boolean).join('; '));
  console.log(`· ${label}：找到 B 站 cookie — ${intel.ok
    ? `当前登录「${intel.uname}」(UID ${intel.mid}，Lv${intel.level}${intel.vip ? '，大会员' : ''}，硬币 ${intel.coins ?? '?'})`
    : '但' + intel.why}`);
  if (intel.ok) found = { label, c, intel };
  else if (!found) found = { label, c, intel };
}
if (!found) { console.log('\n没找到可用的 B 站登录态。先在浏览器里把**小号**登录上，再跑一次。'); process.exit(1); }

const { c, intel, label } = found;
if (!SAVE) {
  console.log(`\n字段齐了：${WANT.filter((n) => c[n]).join(' / ')}`);
  console.log(`\n确认这就是**小号**（${intel.uname || '未知'}）的话，加 --save 存下来：`);
  console.log('   node tools/bili_cookie_import.mjs --save');
  console.log('（大号别存 —— 她拿这个号发东西，出问题只坏小号）');
  process.exit(0);
}
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify({
  saved_at: new Date().toISOString(),
  source: label,
  uid: intel.mid, uname: intel.uname,
  cookies: Object.fromEntries(WANT.filter((n) => c[n]).map((n) => [n, c[n]])),
}, null, 2) + '\n', 'utf8');
rmSync(TMP, { recursive: true, force: true });
console.log(`\n✔ 存好了：data/bili_cookie.json  →  小号「${intel.uname}」(UID ${intel.mid})`);
console.log('  撤销：node tools/bili_cookie_import.mjs --del');
