// 一次性补丁脚本：给 src/qq_actions.js 增加「天气」指令分支 + 帮助文案
// 用法：node tools/_patch_weather.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILE = join(ROOT, 'src', 'qq_actions.js');
let src = readFileSync(FILE, 'utf8');

if (src.includes('// ---------- 天气 ----------')) {
  console.log('已经打过补丁，跳过');
  process.exit(0);
}

// 1) 在 tryQqAction 末尾的 `return null;` 之前插入天气分支
const anchor = "\n  return null;\n}\n\n// ---------- 事件类功能 ----------";
if (!src.includes(anchor)) throw new Error('找不到插入锚点（tryQqAction 结尾）');

const branch = `
  // ---------- 天气 ----------
  // 用法：群里发「天气 北京」/「天气北京」；私聊发「天气 <群号> 北京」
  if (/^(天气|weather)$/.test(cmd)) {
    // 城市名 = 去掉指令词后的剩余文本（支持「天气 北京」「天气北京」两种写法）
    let city = rest.join(' ').trim();
    if (!city) {
      const m = String(args || '').match(/^\\s*(?:天气|weather)\\s*(.+)$/i);
      city = m ? m[1].trim() : '';
    }
    if (!city) return '用法：天气 <城市>，例如「天气 北京」';
    if (!isGid(gid)) return '用法：群里「天气 <城市>」，私聊「天气 <群号> <城市>」';
    try {
      const b = await getBrowser();
      if (!b || !b.searchWeb) return '✘ 天气查询失败：浏览器能力层没就绪（src/browser.js 不可用）';
      const r = await b.searchWeb(\`\${city} 天气\`);
      if (!r.ok) return '✘ 天气查询失败：' + (r.error || '未知原因');
      const top = (r.results || []).slice(0, 3)
        .map((x, i) => \`\${i + 1}. \${x.title}\\n   \${(x.snippet || '').slice(0, 160)}\`)
        .join('\\n');
      const text = top ? \`🌤 \${city} 天气\\n\${top}\` : \`没查到 \${city} 的天气\`;
      await say(bot, gid, text);
      return \`✔ 已把 \${city} 的天气发到群 \${gid}\`;
    } catch (e) { return '✘ 天气查询失败：' + e.message; }
  }
`;

src = src.replace(anchor, branch + anchor);

// 2) 帮助文案里补一行
const helpAnchor = "    '戳 <QQ> / 戳 <群号> <QQ> —— 戳一戳',";
if (src.includes(helpAnchor)) {
  src = src.replace(helpAnchor, helpAnchor + "\n    '天气 <城市> —— 搜一下天气并发到群里（如 天气 北京）',");
}

// 3) 顶部加 getBrowser 惰性加载（与 agent.js 同款写法）
const importAnchor = "import { appendPanelLog } from './panel.js';";
if (!src.includes('async function getBrowser()')) {
  src = src.replace(importAnchor, importAnchor + `

// 浏览器能力层（可能还没编译好 → 动态载入并优雅降级），与 agent.js 保持一致
let browser = null;
async function getBrowser() {
  if (browser) return browser;
  try { browser = await import('./browser.js'); } catch { browser = false; }
  return browser;
}`);
}

writeFileSync(FILE, src, 'utf8');
console.log('补丁完成');
