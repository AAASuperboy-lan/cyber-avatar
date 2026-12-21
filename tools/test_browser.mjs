// 浏览器能力层自测：browserStatus / searchWeb / openPage / screenshotPage / evaluateInPage / closeBrowser
// 用法：node tools/test_browser.mjs
import {
  browserStatus, searchWeb, openPage, screenshotPage, evaluateInPage, closeBrowser,
} from '../src/browser.js';

let pass = 0;
let total = 0;
const lines = [];

function say(s = '') {
  lines.push(s);
  console.log(s);
}

// 每个步骤独立 try/catch：失败只打印原因，不中断后续步骤
async function step(name, fn) {
  total++;
  say(`\n=== [${total}] ${name} ===`);
  try {
    const { ok, detail } = await fn();
    if (ok) { pass++; say(`  ✔ 通过：${detail}`); }
    else say(`  ✘ 失败：${detail}`);
    return ok;
  } catch (e) {
    say(`  ✘ 异常：${e?.name || 'Error'}: ${e?.message || e}`);
    return false;
  }
}

const brief = (s, n = 200) => String(s ?? '').replace(/\s*\n\s*/g, ' ⏎ ').slice(0, n);

say('==============================================');
say(' 剑灵 · 浏览器能力层自测 test_browser.mjs');
say(` Node ${process.version}   ${new Date().toLocaleString('zh-CN', { hour12: false })}`);
say('==============================================');

// 1. 初始状态
await step('browserStatus() 初始状态', async () => {
  const r = await browserStatus();
  say(`  running=${r.running}  port=${r.port}  pid=${r.pid ?? '(未由本模块启动)'}  exe=${r.exe || '(未找到)'}`);
  if (r.browser) say(`  browser=${r.browser}`);
  // 状态查询本身只要不抛异常就算通过（浏览器尚未启动属于正常）
  return { ok: true, detail: `状态查询正常（running=${r.running}）` };
});

// 2. 搜索
await step("searchWeb('DeepSeek')", async () => {
  const r = await searchWeb('DeepSeek');
  if (!r.ok) return { ok: false, detail: `engine=${r.engine} error=${r.error}` };
  say(`  engine=${r.engine}  条数=${r.results.length}`);
  r.results.slice(0, 3).forEach((x, i) => {
    say(`   ${i + 1}. ${x.title}`);
    say(`      ${x.url}`);
    if (x.snippet) say(`      摘要: ${brief(x.snippet, 120)}`);
  });
  return { ok: r.results.length > 0, detail: `engine=${r.engine}，返回 ${r.results.length} 条` };
});

// 3. 读正文
await step("openPage('https://example.com')", async () => {
  const r = await openPage('https://example.com');
  if (!r.ok) return { ok: false, detail: `error=${r.error}` };
  say(`  title : ${r.title}`);
  say(`  url   : ${r.url}`);
  say(`  length: ${r.length}${r.rendered ? '（正文过短，已用 CDP 渲染兜底）' : ''}`);
  say(`  正文前 200 字: ${brief(r.text, 200)}`);
  if (r.error) say(`  提示: ${r.error}`);
  return { ok: r.text.length > 0, detail: `title="${r.title}"，正文 ${r.length} 字` };
});

// 4. 截图
let shotPath = '';
await step("screenshotPage('https://example.com')", async () => {
  const r = await screenshotPage('https://example.com');
  if (!r.ok) return { ok: false, detail: `error=${r.error}` };
  shotPath = r.path;
  say(`  png   : ${r.path}`);
  say(`  字节数: ${r.bytes}`);
  return { ok: r.bytes > 0, detail: `${r.path}（${r.bytes} 字节）` };
});

// 5. 页面内求值
await step("evaluateInPage('https://example.com', 'document.title')", async () => {
  const r = await evaluateInPage('https://example.com', 'document.title');
  if (!r.ok) return { ok: false, detail: `error=${r.error}` };
  say(`  返回值: ${JSON.stringify(r.value)}`);
  return { ok: true, detail: `document.title = ${JSON.stringify(r.value)}` };
});

// 6. 再查状态
await step('browserStatus() 截图之后', async () => {
  const r = await browserStatus();
  say(`  running=${r.running}  port=${r.port}  pid=${r.pid ?? '(无)'}  exe=${r.exe || '(未找到)'}`);
  if (r.browser) say(`  browser=${r.browser}`);
  return { ok: typeof r.running === 'boolean', detail: `running=${r.running}, pid=${r.pid ?? '(无)'}` };
});

// 7. 关闭浏览器
await step('closeBrowser()', async () => {
  const r = await closeBrowser();
  say(`  关闭结果: ${JSON.stringify(r)}`);
  const after = await browserStatus();
  say(`  关闭后 browserStatus.running = ${after.running}`);
  return { ok: r.ok !== false && after.running === false, detail: `已关闭，running=${after.running}` };
});

// 8. 安全红线（额外项）：非 http/https 必须被拒绝
await step('安全红线：file/ftp/data/javascript 必须拒绝', async () => {
  const bad = [
    'file:///C:/Windows/win.ini',
    'ftp://example.com/a.txt',
    'data:text/html,<h1>hi</h1>',
    'javascript:alert(1)',
  ];
  let bad_ok = 0;
  for (const u of bad) {
    const o = await openPage(u);
    const s = await screenshotPage(u);
    const e = await evaluateInPage(u, '1+1');
    const rejected = !o.ok && !s.ok && !e.ok;
    if (rejected) bad_ok++;
    say(`  ${rejected ? '✔ 已拒绝' : '✘ 未拒绝'} ${u}`);
    say(`      openPage: ${o.error}`);
  }
  return { ok: bad_ok === bad.length, detail: `${bad_ok}/${bad.length} 个危险协议被拒绝` };
});

// 汇总
say('\n==============================================');
say(`SELFTEST ${pass}/${total}`);
if (shotPath) say(`截图文件: ${shotPath}`);
say('==============================================');

process.exitCode = pass === total ? 0 : 1;
