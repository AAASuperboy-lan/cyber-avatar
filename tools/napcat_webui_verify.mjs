// tools/_webui_verify.mjs —— 用 NapCat WebUI API 做只读校验（每步 6 秒超时，逐步落盘，绝不调用 update）
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'data', 'tmp', 'webui_verify.txt');
writeFileSync(OUT, `start ${new Date().toISOString()}\n`);
const P = (s) => { appendFileSync(OUT, s + '\n'); };
const BASE = 'http://127.0.0.1:6099';

let token = '';
try {
  token = JSON.parse(readFileSync(join(ROOT, 'tools', 'napcat', 'config', 'webui.json'), 'utf8').replace(/^\uFEFF/, '')).token;
} catch (e) { P('read webui.json fail: ' + e.message); }
P(`webui.json token = ${token}`);

async function req(method, path, body, headers = {}) {
  const t0 = Date.now();
  try {
    const r = await fetch(BASE + path, {
      method,
      headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(6000),
    });
    const t = await r.text();
    P(`${method} ${path} → http ${r.status} (${Date.now() - t0}ms) ${t.slice(0, 600)}`);
    return t;
  } catch (e) {
    P(`${method} ${path} → FAIL (${Date.now() - t0}ms) :: ${e.name}: ${e.message}`);
    return '';
  }
}

// 1) 登录：hash = sha256(token + ".napcat")
const hash = createHash('sha256').update(token + '.napcat').digest('hex');
const loginRaw = await req('POST', '/api/auth/login', { hash });
let credential = '';
try { const j = JSON.parse(loginRaw); credential = j?.data?.Credential || j?.Credential || ''; } catch {}
P(`credential 拿到? ${!!credential}`);

// 2) 只读接口
const H = credential ? { authorization: `Bearer ${credential}` } : {};
await req('GET', '/api/base/GetNapCatFileHash', null, H);
await req('GET', '/api/base/GetNapCatVersion', null, H);
await req('GET', '/api/base/GetPlatformInfo', null, H);

// 3) 本地对照
const p = join(ROOT, 'tools', 'napcat', 'napcat.mjs');
const buf = readFileSync(p);
P(`本地 napcat.mjs: ${buf.length} bytes  sha512=${createHash('sha512').update(buf).digest('hex')}`);
P(`本地 napcat.mjs 含 "9.9.35-52892-x64"? ${buf.includes('9.9.35-52892-x64')}`);
P('done');
