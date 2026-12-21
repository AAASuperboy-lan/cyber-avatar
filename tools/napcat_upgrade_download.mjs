// tools/_dl_napcat_shell.mjs —— 用镜像下载 NapCat.Shell.zip 并校验大小/哈希（一次性脚本）
// 用法：node tools/_dl_napcat_shell.mjs [tag]
import { createWriteStream, writeFileSync, appendFileSync, statSync, existsSync, unlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TAG = process.argv[2] || 'v4.18.28';
const ASSET = 'NapCat.Shell.zip';
const OUTZIP = join(ROOT, 'tools', 'downloads', `NapCat.Shell.${TAG}.zip`);
const LOG = join(ROOT, 'data', 'tmp', 'dl_napcat.log');
const RAW = `https://github.com/NapNeko/NapCatQQ/releases/download/${TAG}/${ASSET}`;
const MIRRORS = [
  `https://gh-proxy.com/${RAW}`,
  `https://ghfast.top/${RAW}`,
  `https://ghproxy.net/${RAW}`,
  `https://gh.llkk.cc/${RAW}`,
  RAW,
];

const log = (s) => { try { appendFileSync(LOG, s + '\n'); } catch {} };
writeFileSync(LOG, `start ${new Date().toISOString()}  tag=${TAG}\n`);

// 1) 先拿到官方期望的大小与 sha256（GitHub API，走镜像）
async function expected() {
  const url = `https://gh-proxy.com/https://api.github.com/repos/NapNeko/NapCatQQ/releases/tags/${TAG}`;
  for (const u of [url, `https://api.github.com/repos/NapNeko/NapCatQQ/releases/tags/${TAG}`]) {
    try {
      const r = await fetch(u, { headers: { 'user-agent': 'Mozilla/5.0', accept: 'application/vnd.github+json' } });
      if (!r.ok) { log(`expected: http ${r.status} ${u}`); continue; }
      const j = await r.json();
      const a = (j.assets || []).find((x) => x.name === ASSET);
      if (a) return { size: a.size, digest: String(a.digest || '').replace(/^sha256:/, ''), url: a.browser_download_url };
    } catch (e) { log(`expected fail ${u} :: ${e.message}`); }
  }
  return null;
}
const exp = await expected();
log(`expected: ${JSON.stringify(exp)}`);

// 2) 逐个镜像试下载
let done = false;
for (const mir of MIRRORS) {
  log(`--- try ${mir}`);
  try {
    if (existsSync(OUTZIP)) unlinkSync(OUTZIP);
    const ctl = AbortSignal.timeout(900000); // 15 分钟上限
    const r = await fetch(mir, { headers: { 'user-agent': 'Mozilla/5.0' }, redirect: 'follow', signal: ctl });
    log(`  http ${r.status} content-length=${r.headers.get('content-length')} type=${r.headers.get('content-type')}`);
    if (!r.ok) continue;
    const t0 = Date.now();
    let got = 0, lastLog = 0;
    const hash = createHash('sha256');
    const ws = createWriteStream(OUTZIP);
    const src = Readable.fromWeb(r.body);
    src.on('data', (c) => {
      got += c.length; hash.update(c);
      if (got - lastLog > 4 * 1024 * 1024) {
        lastLog = got;
        const mb = (got / 1048576).toFixed(1);
        const kbs = (got / 1024 / ((Date.now() - t0) / 1000)).toFixed(0);
        log(`  ... ${mb} MB  (${kbs} KB/s)`);
      }
    });
    await pipeline(src, ws);
    const size = statSync(OUTZIP).size;
    const sha256 = hash.digest('hex');
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    log(`  DONE ${size} bytes in ${secs}s ; sha256=${sha256}`);
    const sizeOk = !exp || size === exp.size;
    const hashOk = !exp || !exp.digest || sha256 === exp.digest;
    if (sizeOk && hashOk && size > 20 * 1048576) {
      log(`OK mirror=${mir}\n  size=${size} (expect ${exp?.size})\n  sha256=${sha256} (expect ${exp?.digest})`);
      writeFileSync(join(ROOT, 'data', 'tmp', 'dl_napcat_result.txt'),
        `mirror=${mir}\nsize=${size}\nexpected_size=${exp?.size}\nsha256=${sha256}\nexpected_sha256=${exp?.digest}\nseconds=${secs}\nzip=${OUTZIP}\n`);
      done = true;
      break;
    }
    log(`  REJECT sizeOk=${sizeOk} hashOk=${hashOk}`);
  } catch (e) {
    log(`  FAIL ${e && (e.message || String(e))}`);
  }
}
if (!done) {
  log('ALL MIRRORS FAILED');
  writeFileSync(join(ROOT, 'data', 'tmp', 'dl_napcat_result.txt'), 'FAILED\n');
}
log('end ' + new Date().toISOString());
