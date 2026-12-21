// 上线前自检：node tools/preflight.mjs
// 检查所有环节是否就绪，并给出下一步提示。
import { readFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ok = (s) => console.log('  ✅ ' + s);
const warn = (s) => console.log('  ⚠️  ' + s);
const fail = (s) => console.log('  ❌ ' + s);

console.log('===== 剑灵「女儿」 上线前自检 =====');

// 1 Node
const nodeMajor = Number(process.versions.node.split('.')[0]);
nodeMajor >= 22 ? ok(`Node ${process.versions.node} (≥22)`) : fail(`Node ${process.versions.node} 需 ≥22`);

// 2 config
let cfg = {};
try { cfg = JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8').replace(/^\uFEFF/, '')); } catch (e) { fail('config.json 无法读取: ' + e.message); }
if (cfg.owner_qq) ok(`owner_qq(遥控小号) = ${cfg.owner_qq}`); else warn('owner_qq 为空：需要遥控小号 QQ');
if (cfg.target_qq) ok(`target_qq(被模仿大号) = ${cfg.target_qq}`); else warn('target_qq 为空：需要大号 QQ（纯数据源，零接触）');
cfg.deepseek?.api_key ? ok('DeepSeek API Key 已配置') : fail('deepseek.api_key 为空');
console.log('  群名单: ' + (Object.keys(cfg.groups || {}).length ? Object.keys(cfg.groups).join(', ') : '（尚未允许任何群）'));

// 3 QQ / NapCat —— 2026-10-12 起走容器线（WSL napcat-docker 里的 napcat 容器），
//   Windows 原生 NapCat（tools\napcat，注入 QQ.exe）已退休，别再看它。
const napUp = join(ROOT, 'tools', 'napcat_container_up.ps1');
const napBat = join(ROOT, 'data', 'tmp', 'wsl_napcat_start.bat');
const napDisabled = join(ROOT, 'tools', 'napcat.disabled');
const qqExe = ['C:\\Program Files\\Tencent\\QQNT\\QQ.exe', 'C:\\Program Files\\Tencent\\QQ\\QQ.exe'].find((p) => existsSync(p));
qqExe ? ok('QQ 客户端已安装: ' + qqExe) : warn('未检测到 QQ 客户端（本机 QQ 与容器 NapCat 是两回事）');
existsSync(napUp) && existsSync(napBat)
  ? ok('NapCat 容器线路就绪 (tools/napcat_container_up.ps1 + data/tmp/wsl_napcat_start.bat)')
  : fail('NapCat 容器线路缺失：tools/napcat_container_up.ps1 / data/tmp/wsl_napcat_start.bat');
existsSync(napDisabled)
  ? ok('Windows 原生 NapCat 已禁用 (tools/napcat.disabled 存在)')
  : warn('tools/napcat 还在原名 —— 它会和容器抢 3001/同号，建议改名成 napcat.disabled');

// 4 已在本机登录过的 QQ 账号线索
const tf = join(process.env.USERPROFILE || '', 'Documents', 'Tencent Files');
if (existsSync(tf)) {
  const accs = readdirSync(tf).filter((n) => /^\d{5,}$/.test(n));
  accs.length ? ok('本机登录过的QQ账号目录: ' + accs.join(', ') + '（确认哪个是大小号）') : ok('未发现登录目录');
}

// 5 学习素材
const raw = join(ROOT, 'data', 'exports_raw');
const raws = existsSync(raw) ? readdirSync(raw).filter((f) => f.endsWith('.txt')) : [];
raws.length ? ok(`exports_raw 有 ${raws.length} 个 txt 待学习`) : warn('尚无群聊导出 txt（导好后放 data/exports_raw/）');
const style = join(ROOT, 'data', 'persona', 'style.md');
existsSync(style) ? ok('风格档案 style.md 已存在') : warn('风格档案尚未生成（放好群聊 txt 后跑 tools\\learn-style.bat，维护用）');

console.log('===== 自检结束 =====');
console.log('准备就绪后流程：填号 → 学风格 → 小号登QQ → 管理员跑 launcher.bat <小号QQ> → node src/index.js');
