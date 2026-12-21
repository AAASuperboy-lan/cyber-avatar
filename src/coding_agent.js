// 剑灵自己的"编程 agent"——三层自动降级，目标是给主人"内置了 opencode / codex"的体验。
//
// 三层（从强到弱，逐层降级；每次降级都写进 data/coding_log.jsonl 并如实汇报是哪一层、为什么降）：
//   ① external-cli ：外部 CLI 非交互跑整个任务（ocx / opencode / codex / claude）
//   ② opencodex    ：本地 opencodex 代理（默认 http://127.0.0.1:10100/v1）+ 剑灵自带的工具循环
//   ③ deepseek     ：直连 DeepSeek 官方 API + 剑灵自带的工具循环
//
// 本机实测结论（写代码时的依据，别当猜测）：
//   · `ocx` 装了：@bitkyc08/opencodex 2.58.0，代理常驻 127.0.0.1:10100，provider=deepseek
//   · `opencode` / `codex` / `claude` 三个下游 CLI **都没装**。ocx 自己的用法是
//     `ocx opencode [opencode args...]` / `ocx claude [claude args...]`；缺 opencode 时 ocx
//     会打印 "❌ `opencode` CLI not found. Install it first: npm install -g opencode-ai"
//   · ocx 源码里有两处直接证据证明 codex 的非交互用法是 `codex exec`（status.ts / connect.ts 注释）
//   · 代理的 key：填 "opencodex" 可用（实测 HTTP 200 + PONG）；空 key 也能过
//   · 代理支持 OpenAI tool calling（实测 finish_reason=tool_calls，返回了 write_file 调用）
//   · 代理跑的是推理模型：max_tokens 给小了（16）content 会是空的（被 reasoning_tokens 吃光），
//     所以这里 max_tokens 给足 4000
import { loadConfig } from './config.js';
import { appendPanelLog } from './panel.js';
import { logErr, sleep } from './utils.js';
import { runCommand, runPwsh } from './pc_tools.js';
// 📊 用量记账：编程 agent 这条通道也是真调模型（走 opencodex 代理或直连 DeepSeek），一样记 usage
import { recordUsage } from './token_usage.js';
import { readFileSync, writeFileSync, appendFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join, dirname, resolve, basename, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WORK = join(ROOT, 'data', 'coding');
const LOG_FILE = join(ROOT, 'data', 'coding_log.jsonl');

const DEFAULT_TIMEOUT_MS = 600000; // 10 分钟
const DEFAULT_MAX_STEPS = 24;
const MAX_TOKENS = 4000;           // 推理模型要给足，否则 content 为空

const clip = (s, n = 2500) => { const t = String(s || '').trim(); return t.length > n ? `${t.slice(0, n)}\n…（已截断）` : t; };
const ensureDir = (d) => { try { mkdirSync(d, { recursive: true }); } catch { /* ignore */ } };

// ---------- 任务日志（默认 data/coding_log.jsonl，可用 coding.log_file 改）----------
let _logFile = LOG_FILE;
export function codingLogPath() { return _logFile; }

export function appendCodingLog(entry) {
  try {
    ensureDir(dirname(_logFile));
    appendFileSync(_logFile, `${JSON.stringify(entry)}\n`, 'utf8');
  } catch (e) { logErr('写 coding_log 失败: ' + e.message); }
}

/** 追加一条带阶段的任务记录。阶段：start / action / finish / error */
export function logPhase(phase, fields = {}) {
  appendCodingLog({ ts: Date.now(), iso: new Date().toISOString(), phase, ...fields });
}

export function readCodingLog(n = 20) {
  try {
    if (!existsSync(_logFile)) return [];
    return readFileSync(_logFile, 'utf8').split('\n').filter(Boolean).slice(-n).map((l) => {
      try { return JSON.parse(l); } catch { return { raw: l }; }
    });
  } catch { return []; }
}

// ---------- 工具集 ----------
const CODE_TOOLS = [
  { type: 'function', function: { name: 'read_file', description: '读文件内容', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } } },
  { type: 'function', function: { name: 'write_file', description: '写文件（覆盖整个文件）', parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] } } },
  { type: 'function', function: { name: 'edit_file', description: '精确替换：把文件里 old_string 换成 new_string（比整文件重写安全，首选）', parameters: { type: 'object', properties: { path: { type: 'string' }, old_string: { type: 'string', description: '要被替换的原文（必须唯一匹配）' }, new_string: { type: 'string' }, replace_all: { type: 'boolean', description: '为 true 时替换全部匹配' } }, required: ['path', 'old_string', 'new_string'] } } },
  { type: 'function', function: { name: 'list_dir', description: '列目录', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } } },
  { type: 'function', function: { name: 'search_in_files', description: '按内容搜索文件（返回 文件:行号: 内容）', parameters: { type: 'object', properties: { query: { type: 'string' }, path: { type: 'string', description: '搜索目录，默认工作目录' } }, required: ['query'] } } },
  { type: 'function', function: { name: 'run_command', description: '跑一条 PowerShell 命令并读回输出', parameters: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] } } },
  { type: 'function', function: { name: 'run_tests', description: '自测：对给定文件跑 node --check（语法检查），并可再跑指定的测试脚本', parameters: { type: 'object', properties: { files: { type: 'array', items: { type: 'string' }, description: '要语法检查的文件' }, scripts: { type: 'array', items: { type: 'string' }, description: '要执行的测试脚本（如 tools/test_agent.mjs）' } }, required: [] } } },
  { type: 'function', function: { name: 'git_status', description: '看 git 状态（项目没有 git 会明确告知，直接跳过即可）', parameters: { type: 'object', properties: {}, required: [] } } },
  { type: 'function', function: { name: 'git_commit', description: '提交改动（项目没有 git 会明确告知）', parameters: { type: 'object', properties: { message: { type: 'string' } }, required: ['message'] } } },
  { type: 'function', function: { name: 'rollback_last', description: '回滚上一处文件改动（改动自测失败时用它退回）', parameters: { type: 'object', properties: {}, required: [] } } },
  { type: 'function', function: { name: 'finish', description: '任务做完时调用，汇报结果。summary 里必须写清：改了哪些文件（带路径）、自测输出摘要；没做成就直说没做成、差在哪一步——不许把没做完说成做完了', parameters: { type: 'object', properties: { summary: { type: 'string', description: '做了什么、结果如何（带文件路径与自测证据）' } }, required: ['summary'] } } },
];

const BLOCKED = [/^[a-z]:\\windows/i, /\\system32\\/i, /^[a-z]:\\program files/i, /\bformat\b/i, /shutdown/i, /remove-item.*-recurse.*-force\s+[a-z]:\\?\s*$/i, /diskpart/i, /reg\s+delete/i];
const unsafe = (s) => BLOCKED.some((re) => re.test(String(s || '')));

function safePath(p, cwd) {
  const abs = resolve(cwd, String(p || ''));
  if (unsafe(abs)) return null;
  return abs;
}

const rel = (p, base) => { try { return relative(base, p) || basename(p); } catch { return p; } };

// ---------- ① 外部 CLI 层 ----------
/** 这个命令在不在 PATH 上 */
async function hasCommand(name) {
  const r = await runPwsh(`$c = Get-Command '${String(name).replace(/'/g, "''")}' -ErrorAction SilentlyContinue; if ($c) { $c.Source }`, { timeoutMs: 15000 });
  return !!String(r.stdout || '').trim();
}

/** 每个 CLI 的非交互调用方式（按可信度排序，第一个失败就试下一个） */
function cliAttempts(cli, task) {
  const c = String(cli).toLowerCase().replace(/\.(cmd|exe|ps1|bat)$/, '');
  if (c === 'ocx' || c === 'opencodex') {
    // ocx 只是"转发器"：真正干活的是它下游的 opencode / codex / claude
    return [
      { downstream: 'opencode', label: 'ocx opencode run', args: ['opencode', 'run', task] },
      { downstream: 'codex', label: 'ocx codex exec', args: ['codex', 'exec', task] },
      { downstream: 'claude', label: 'ocx claude -p', args: ['claude', '-p', task] },
    ];
  }
  if (c === 'opencode') return [{ downstream: '', label: 'opencode run', args: ['run', task] }];
  if (c === 'codex') return [{ downstream: '', label: 'codex exec', args: ['exec', task] }];
  if (c === 'claude') return [{ downstream: '', label: 'claude -p', args: ['-p', task] }];
  // 不认识的 CLI：直接把任务当参数丢过去
  return [{ downstream: '', label: c || 'cli', args: [task] }];
}

// cmd.exe 里引号不能转义，把任务文本里的 " 换成 ' 最稳
const winQuote = (s) => `"${String(s).replace(/"/g, "'")}"`;

/**
 * 试着用外部 CLI 干完整个任务。
 * 返回 { text } 表示成功；返回 { error } 表示这一层没用上（会带着原因降级）。
 */
async function tryCliLayer(task, { cfg, workDir, deadline, degraded }) {
  const cc = cfg.coding || {};
  if (cc.prefer_cli === false) { degraded.push('外部 CLI：被配置关掉（coding.prefer_cli=false）'); return { error: 'disabled' }; }

  const explicit = String(cc.cli_command || cc.command || '').trim();
  let cli = explicit;
  if (!cli) {
    const cands = Array.isArray(cc.cli_candidates) && cc.cli_candidates.length ? cc.cli_candidates : ['ocx', 'opencode', 'codex', 'claude'];
    for (const c of cands) { if (await hasCommand(c)) { cli = c; break; } }
    if (!cli) { degraded.push(`外部 CLI：一个都没装（找过 ${cands.join('/')}）`); return { error: 'none-installed' }; }
  } else if (!(await hasCommand(cli))) {
    degraded.push(`外部 CLI：coding.cli_command=${cli} 不在 PATH 上`);
    return { error: 'not-on-path' };
  }

  const attempts = cliAttempts(cli, task);
  for (const a of attempts) {
    // ocx 的下游 CLI 不存在时直接跳过，别白等
    if (a.downstream && !(await hasCommand(a.downstream))) {
      degraded.push(`外部 CLI：${cli} 的下游 ${a.downstream} 没装，跳过 \`${a.label}\``);
      continue;
    }
    const remain = deadline - Date.now();
    if (remain < 20000) { degraded.push('外部 CLI：剩余时间不够，跳过'); return { error: 'no-time' }; }
    const line = [cli, ...a.args].map(winQuote).join(' ');
    appendPanelLog(`🧑‍💻 编程 agent（外部 CLI）：${a.label}`);
    const r = await runCommand('cmd.exe', ['/c', line], { cwd: workDir, timeoutMs: Math.min(remain, Number(cc.cli_timeout_ms) || DEFAULT_TIMEOUT_MS) });
    const out = clip(r.stdout, 3000);
    if (r.ok && out) return { text: out, label: a.label };
    const why = clip(`${r.stderr || ''} ${r.stdout || ''}`.trim() || `退出码 ${r.code}`, 300);
    // ocx 缺下游 CLI 时会打印安装提示，这条原因要带出来
    const hint = /opencode.*not found|Install it first|install -g/i.test(why) ? '（ocx 提示需要先装下游 CLI）' : '';
    degraded.push(`外部 CLI：\`${a.label}\` 失败${hint}：${why}`);
  }
  return { error: 'all-attempts-failed' };
}

// ---------- ②③ 模型层 ----------
/** 挑模型层：优先 opencodex 代理，不可用才直连 DeepSeek */
async function resolveModelLayer(cfg, degraded) {
  const cc = cfg.coding || {};
  if (cc.use_opencodex !== false && cc.base_url) {
    const base = String(cc.base_url).replace(/\/$/, '');
    const ok = await probeProxy(base);
    if (ok.ok) {
      return {
        layer: 'opencodex',
        label: `opencodex 代理（${base}）`,
        base,
        key: cc.api_key || 'opencodex',
        model: cc.model || 'deepseek-chat',
      };
    }
    degraded.push(`opencodex 代理：探测失败（${ok.why}）`);
  } else {
    degraded.push('opencodex 代理：被配置关掉（coding.use_opencodex=false）');
  }
  const ds = cfg.deepseek || {};
  if (!ds.api_key) { degraded.push('直连 DeepSeek：没有 api_key'); return null; }
  return {
    layer: 'deepseek',
    label: `直连 DeepSeek（${ds.base_url || 'https://api.deepseek.com'}）`,
    base: String(ds.base_url || 'https://api.deepseek.com').replace(/\/$/, ''),
    key: ds.api_key,
    model: ds.model || 'deepseek-chat',
  };
}

async function probeProxy(base) {
  try {
    const res = await fetch(`${base}/models`, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return { ok: false, why: `HTTP ${res.status}` };
    await res.json();
    return { ok: true };
  } catch (e) { return { ok: false, why: e.message }; }
}

async function chat(layer, messages, tools, timeoutMs) {
  const res = await fetch(`${layer.base}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${layer.key}` },
    body: JSON.stringify({
      model: layer.model,
      messages,
      tools,
      tool_choice: 'auto',
      temperature: 0.3,
      max_tokens: MAX_TOKENS,
    }),
    signal: AbortSignal.timeout(Math.max(10000, timeoutMs)),
  });
  if (!res.ok) throw new Error(`模型调用失败 ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
  const j = await res.json();
  // 📊 用量记账：编程 agent（③ 直连层同理）——群号这条通道拿不到，记空串，靠 label/where 区分
  try { recordUsage({ model: layer.model, gid: '', label: layer.label || 'coding_agent', where: 'coding_agent', usage: j && j.usage }); } catch { /* 记账失败不影响 */ }
  return j.choices?.[0]?.message || {};
}

// ---------- 自带工具循环 ----------
function buildSystemPrompt(workDir, layerLabel) {
  const me = String(loadConfig().spirit_name || '').trim() || '女儿';
  return [
    `你是「${me}」自带的编程助手（相当于内置了一个 opencode / codex）。（"剑灵"是她的身份，不是名字，别拿它当名字用。）`,
    `工作目录：${workDir}`,
    `本次模型通道：${layerLabel}`,
    '',
    '【做事铁律】',
    '1. 先规划 3 步再动手：第一句先写「计划：①… ②… ③…」，然后才调工具。',
    '2. 动手顺序：先看清现状（list_dir / read_file / search_in_files），再改文件（edit_file 优先，write_file 用于新建）。',
    '3. 每次改动之后必须自测：run_tests（node --check + 测试脚本）。测不过就修。',
    '4. 自测失败要回滚上一处改动：调 rollback_last 退回，再换一种改法。别在坏代码上继续叠。',
    '5. 有 git 就用 git_status 看状态；没有 git 会明确告知，直接跳过。',
    '6. 不要反复读同一个文件、不要空转——最多读 3~4 个关键文件就必须开始改。',
    '7. **必须真的改到文件**：如果你到最后没有任何 write_file / edit_file，就等于这次任务失败。',
    '8. 不要碰 C:\\Windows、Program Files 这类系统目录；不要关机/格式化/删盘。',
    '',
    '【只说真话（爸爸专门交代的硬规矩）】',
    '9. **只说工具真的返回了什么**。工具没成功就直说没做成、差在哪一步；**绝不允许把"打算做""做了一半""以为成功了"说成已完成**。',
    '10. 汇报结果时必须带**证据**：改了哪些文件的绝对路径、run_tests 的原始输出摘要；**没有证据就说明没验证**。',
    '11. 有失败就讲清楚：哪一步失败了、为什么、还差什么、要不要继续试。',
    '做完调用 finish 汇报（summary 里必须带文件路径 + 自测结果；没做成也要在 summary 里直说没做成）。',
  ].join('\n');
}

/** 跑一轮工具循环；返回 { text, ok, files, steps, stepsExhausted } */
async function runToolLoop(task, { layer, workDir, deadline, maxSteps }) {
  const messages = [
    { role: 'system', content: buildSystemPrompt(workDir, layer.label) },
    { role: 'user', content: task },
  ];
  const done = [];
  const changed = [];          // 本层改过的文件
  const undo = [];             // 回滚栈

  const snapshot = (p) => {
    try { undo.push({ path: p, prev: existsSync(p) ? readFileSync(p, 'utf8') : null }); } catch { /* ignore */ }
  };

  for (let step = 0; step < maxSteps; step++) {
    const remain = deadline - Date.now();
    if (remain < 5000) return { text: `时间到（10 分钟上限），做了一部分：${done.join('、') || '没有实质进展'}`, ok: false, files: changed, steps: step, stepsExhausted: true };
    const msg = await chat(layer, messages, CODE_TOOLS, Math.min(remain, 180000));
    const calls = msg.tool_calls || [];
    if (!calls.length) {
      const out = String(msg.content || '').trim();
      return { text: out || (done.length ? `做完了：\n${done.join('\n')}` : '（没有产出）'), ok: changed.length > 0, files: changed, steps: step + 1, stepsExhausted: false };
    }
    messages.push({ role: 'assistant', content: msg.content || '', tool_calls: calls });
    for (const c of calls) {
      let a = {};
      try { a = JSON.parse(c.function?.arguments || '{}'); } catch { a = {}; }
      const name = c.function?.name || '';
      let result = '';
      try {
        if (name === 'read_file') {
          const p = safePath(a.path, workDir);
          result = p && existsSync(p) ? clip(readFileSync(p, 'utf8'), 4000) : `读不到：${a.path}`;
        } else if (name === 'write_file') {
          const p = safePath(a.path, workDir);
          if (!p) result = '这个路径不允许写';
          else { ensureDir(dirname(p)); snapshot(p); writeFileSync(p, String(a.content ?? ''), 'utf8'); changed.push(rel(p, workDir)); logPhase('action', { action: 'write_file', files: [rel(p, workDir)] }); result = `已写 ${p}（${String(a.content ?? '').length} 字）`; done.push(`写了 ${basename(p)}`); }
        } else if (name === 'edit_file') {
          const p = safePath(a.path, workDir);
          if (!p || !existsSync(p)) result = `读不到：${a.path}`;
          else {
            const old = String(a.old_string ?? '');
            const neu = String(a.new_string ?? '');
            const txt = readFileSync(p, 'utf8');
            const count = old ? txt.split(old).length - 1 : 0;
            if (!old) result = 'old_string 不能为空';
            else if (count === 0) result = `没找到要替换的原文（${old.slice(0, 60)}…）——文件没动`;
            else if (count > 1 && a.replace_all !== true) result = `原文匹配到 ${count} 处，不唯一。给更长的上下文，或把 replace_all 设为 true`;
            else {
              snapshot(p);
              const next = a.replace_all === true ? txt.split(old).join(neu) : txt.replace(old, neu);
              writeFileSync(p, next, 'utf8');
              changed.push(rel(p, workDir));
              logPhase('action', { action: 'edit_file', files: [rel(p, workDir)] });
              result = `已替换 ${a.replace_all === true ? count : 1} 处（${p}）`;
              done.push(`改了 ${basename(p)}`);
            }
          }
        } else if (name === 'list_dir') {
          const p = safePath(a.path || '.', workDir);
          result = p && existsSync(p) ? readdirSync(p).slice(0, 50).join('  ') : `列不到：${a.path}`;
        } else if (name === 'search_in_files') {
          const dir = safePath(a.path || '.', workDir) || workDir;
          const q = String(a.query || '').replace(/'/g, "''");
          if (!q) result = 'query 不能为空';
          else {
            const ps = `Get-ChildItem -Path '${dir.replace(/'/g, "''")}' -Recurse -File -ErrorAction SilentlyContinue | Where-Object { $_.FullName -notmatch '\\\\node_modules\\\\|\\\\\\.git\\\\' } | Select-String -Pattern '${q}' -SimpleMatch -ErrorAction SilentlyContinue | Select-Object -First 60 | ForEach-Object { "$($_.Path):$($_.LineNumber): $($_.Line.Trim())" }`;
            const r = await runPwsh(ps, { timeoutMs: 60000 });
            result = clip(r.stdout || '（没搜到）', 3000);
            done.push(`搜了 ${String(a.query).slice(0, 20)}`);
          }
        } else if (name === 'run_command') {
          const cmd = String(a.command || '');
          if (unsafe(cmd)) result = '这条命令被安全策略拦下了';
          else { const r = await runPwsh(cmd, { cwd: workDir, timeoutMs: 60000 }); result = clip(`${r.stdout}\n${r.stderr ? '[stderr] ' + r.stderr : ''}`.trim() || `（退出码 ${r.code}）`, 2000); done.push(`跑了：${cmd.slice(0, 40)}`); }
        } else if (name === 'run_tests') {
          const files = Array.isArray(a.files) ? a.files : (a.files ? [a.files] : []);
          const scripts = Array.isArray(a.scripts) ? a.scripts : (a.scripts ? [a.scripts] : []);
          const lines = [];
          let allOk = true;
          if (!files.length && !scripts.length) {
            // 没给参数就检查本层改过的所有文件
            for (const f of changed) files.push(resolve(workDir, f));
          }
          for (const f of files) {
            const p = safePath(f, workDir);
            if (!p || !existsSync(p)) { lines.push(`✗ ${f} 不存在`); allOk = false; continue; }
            const r = await runCommand('node', ['--check', p], { cwd: workDir, timeoutMs: 60000 });
            lines.push(`${r.ok ? '✓' : '✗'} node --check ${rel(p, workDir)}${r.ok ? '' : ` → ${clip(r.stderr, 400)}`}`);
            if (!r.ok) allOk = false;
          }
          for (const s of scripts) {
            const p = safePath(s, workDir);
            if (!p || !existsSync(p)) { lines.push(`✗ 测试脚本不存在：${s}`); allOk = false; continue; }
            const r = await runCommand('node', [p], { cwd: workDir, timeoutMs: Math.min(120000, Math.max(5000, deadline - Date.now())) });
            lines.push(`${r.ok ? '✓' : '✗'} node ${rel(p, workDir)}（退出码 ${r.code}）\n${clip(`${r.stdout}\n${r.stderr}`, 800)}`);
            if (!r.ok) allOk = false;
          }
          result = `${allOk ? '自测全过' : '自测有失败'}\n${lines.join('\n')}`;
          done.push(allOk ? '自测通过' : '自测失败');
        } else if (name === 'git_status' || name === 'git_commit') {
          const gitOk = await hasGit(workDir);
          if (!gitOk.ok) result = `这个目录没有 git（${gitOk.why}）——按无 git 处理，跳过即可`;
          else if (name === 'git_status') {
            const r = await runCommand('git', ['-C', workDir, 'status', '--porcelain'], { cwd: workDir, timeoutMs: 30000 });
            result = clip(r.stdout || '（工作区干净）', 1500);
          } else {
            if (cfgAllowGit() !== true) result = 'git_commit 被配置关掉（coding.allow_git=false）';
            else {
              // 默认提交信息用她的名字（"剑灵"是身份不是名字）
              const m = String(a.message || `${String(loadConfig().spirit_name || '').trim() || '女儿'}自动提交`).replace(/"/g, "'");
              await runCommand('git', ['-C', workDir, 'add', '-A'], { cwd: workDir, timeoutMs: 30000 });
              const r = await runCommand('git', ['-C', workDir, 'commit', '-m', m], { cwd: workDir, timeoutMs: 30000 });
              result = clip(`${r.stdout}\n${r.stderr}`.trim() || `退出码 ${r.code}`, 1200);
              done.push('git 提交');
            }
          }
        } else if (name === 'rollback_last') {
          if (!undo.length) result = '没有可回滚的改动';
          else {
            const u = undo.pop();
            if (u.prev === null) { try { writeFileSync(u.path, '', 'utf8'); } catch { /* ignore */ } result = `已回滚（新建的文件置空）：${basename(u.path)}`; }
            else { writeFileSync(u.path, u.prev, 'utf8'); result = `已回滚上一处改动：${basename(u.path)}`; }
            const i = changed.lastIndexOf(rel(u.path, workDir));
            if (i !== -1) changed.splice(i, 1);
            logPhase('action', { action: 'rollback_last', files: [rel(u.path, workDir)] });
            done.push('回滚了一处');
          }
        } else if (name === 'finish') {
          return { text: String(a.summary || '').slice(0, 800), ok: true, files: changed, steps: step + 1, stepsExhausted: false };
        } else result = `未知工具 ${name}`;
      } catch (e) { result = `工具出错：${e.message}`; }
      messages.push({ role: 'tool', tool_call_id: c.id, content: String(result).slice(0, 4000) });
      await sleep(150);
    }
  }
  return { text: `做了一部分（达到步数上限 ${maxSteps}）：${done.join('、') || '没有实质进展'}`, ok: changed.length > 0, files: changed, steps: maxSteps, stepsExhausted: true };
}

async function hasGit(dir) {
  if (existsSync(join(dir, '.git'))) return { ok: true };
  const r = await runPwsh(`$g = Get-Command git -ErrorAction SilentlyContinue; if ($g) { 'yes' } else { 'no' }`, { timeoutMs: 15000 });
  if (!String(r.stdout).toLowerCase().includes('yes')) return { ok: false, why: 'git 没安装' };
  return { ok: false, why: '当前工作目录不是 git 仓库' };
}

let _cfgForGit = null;
const cfgAllowGit = () => (_cfgForGit?.coding?.allow_git !== false);

// ---------- 对外主入口 ----------
/**
 * 剑灵的编程 agent：任务 → 规划 → 读写文件/跑命令/自测 → 汇报
 * 三层自动降级：外部 CLI → opencodex 代理 + 自带循环 → 直连 DeepSeek。
 */
export async function runCodeAgent(task, { cwd, maxSteps } = {}) {
  const t = String(task || '').trim();
  if (!t) return '要给个任务描述。';
  const cfg = loadConfig();
  const cc = cfg.coding || {};
  if (cc.enabled === false) return '编程能力被关掉了（config.json 里 coding.enabled = false）。';
  _cfgForGit = cfg;

  const workDir = cwd ? resolve(cwd) : resolve(ROOT, cc.work_dir || join('data', 'coding'));
  ensureDir(workDir);
  _logFile = cc.log_file ? resolve(ROOT, cc.log_file) : LOG_FILE;
  const startedAt = Date.now();
  const timeoutMs = Math.max(30000, Number(cc.timeout_ms) || DEFAULT_TIMEOUT_MS);
  const deadline = startedAt + timeoutMs;
  const steps = Math.max(1, Number(maxSteps) || Number(cc.max_steps) || DEFAULT_MAX_STEPS);
  const degraded = [];
  appendPanelLog(`🧑‍💻 编程 agent：${t.slice(0, 80)}`);
  logPhase('start', { task: t.slice(0, 500), workDir, timeoutMs, maxSteps: steps });

  const finish = (layer, text, extra = {}) => {
    const entry = {
      phase: 'finish',
      task: t.slice(0, 500),
      layer,
      degraded,
      files: extra.files || [],
      ok: extra.ok !== false,
      steps: extra.steps || 0,
      ms: Date.now() - startedAt,
      result: String(text).slice(0, 800),
    };
    logPhase('finish', entry);
    appendPanelLog(`🧑‍💻 编程 agent 完成（层=${layer}${degraded.length ? '，有降级' : ''}）：${String(text).slice(0, 80)}`);
    const head = degraded.length ? `【降级说明】\n${degraded.map((d, i) => `${i + 1}. ${d}`).join('\n')}\n\n` : '';
    const tag = { 'external-cli': '第 ① 层 外部 CLI', opencodex: '第 ② 层 opencodex 代理', deepseek: '第 ③ 层 直连 DeepSeek', none: '无可用层' }[layer] || layer;
    // 🚫 诚实校验：一个文件路径都没有 → 不许当成"完成"，在汇报后面挂一句提醒
    const hasFiles = (extra.files || []).length > 0;
    const hasPathInText = /[A-Za-z]:\\|(?:^|[\s(（])(?:[\w.\-]+[\\/])+[\w.\-]+\.\w{1,6}\b/.test(String(text));
    const verifyNote = (hasFiles || hasPathInText)
      ? ''
      : '\n（提醒：这次没有记录到任何产物路径，我无法验证文件是否真的写成/改成了——请别把它当成已完成。）';
    return `${head}【走的层：${tag}】\n${text}${verifyNote}`;
  };

  // ---------- ① 外部 CLI ----------
  try {
    const cli = await tryCliLayer(t, { cfg, workDir, deadline, degraded });
    if (cli.text) return finish('external-cli', `编程助手（${cli.label}）结果：\n${cli.text}`, { ok: true });
  } catch (e) {
    degraded.push(`外部 CLI：异常 ${e.message}`);
  }

  // ---------- ② / ③ 模型层 ----------
  const layer = await resolveModelLayer(cfg, degraded);
  if (!layer) {
    return finish('none', `没有可用的模型通道。降级原因：\n${degraded.join('\n')}`, { ok: false });
  }
  try {
    const r = await runToolLoop(t, { layer, workDir, deadline, maxSteps: steps });
    return finish(layer.layer, r.text, { ok: r.ok, files: r.files, steps: r.steps });
  } catch (e) {
    logErr('编程 agent 失败: ' + e.message);
    return finish(layer.layer, `编程 agent 出错：${e.message}`, { ok: false });
  }
}

/** opencodex（ocx）状态检查：装了没、代理起没起、三层各自可用性 */
export async function codingStatus() {
  const cfg = loadConfig();
  const cc = cfg.coding || {};
  const lines = ['【编程能力三层状态】'];

  // ① 外部 CLI
  const cands = Array.isArray(cc.cli_candidates) && cc.cli_candidates.length ? cc.cli_candidates : ['ocx', 'opencode', 'codex', 'claude'];
  const found = [];
  for (const c of cands) if (await hasCommand(c)) found.push(c);
  lines.push(`① 外部 CLI：${found.length ? `可用 ${found.join('/')}` : `没装（找过 ${cands.join('/')}）`}`);
  if (found.includes('ocx')) {
    const down = [];
    for (const d of ['opencode', 'codex', 'claude']) if (await hasCommand(d)) down.push(d);
    lines.push(`   └ ocx 的下游 CLI：${down.length ? down.join('/') : 'opencode/codex/claude 都没装 → ① 目前会自动降级（装法：npm install -g opencode-ai）'}`);
  }

  // ② opencodex 代理
  const base = String(cc.base_url || '').replace(/\/$/, '');
  if (cc.use_opencodex !== false && base) {
    const p = await probeProxy(base);
    lines.push(`② opencodex 代理：${p.ok ? `已响应 ${base}` : `不可用（${p.why}）`}｜model=${cc.model || 'deepseek-chat'}`);
  } else lines.push('② opencodex 代理：被配置关掉（coding.use_opencodex=false）');

  // ③ 直连 DeepSeek
  lines.push(`③ 直连 DeepSeek：${cfg.deepseek?.api_key ? `已配置（${cfg.deepseek.base_url}，model=${cfg.deepseek.model}）` : '没有 api_key'}`);

  lines.push(`工作目录：${resolve(ROOT, cc.work_dir || join('data', 'coding'))}`);
  lines.push(`步数上限：${cc.max_steps || DEFAULT_MAX_STEPS}｜超时：${cc.timeout_ms || DEFAULT_TIMEOUT_MS}ms｜日志：${codingLogPath()}`);
  const tail = readCodingLog(3);
  if (tail.length) {
    lines.push('最近任务：');
    for (const e of tail) lines.push(`  · [${e.layer}] ${String(e.task || '').slice(0, 40)} → ${e.ok ? '成功' : '失败/部分'}（${e.files?.length || 0} 个文件）`);
  }
  return lines.join('\n');
}

/** 最近若干条编程日志（给主人看） */
export function codingHistory(n = 5) {
  const rows = readCodingLog(n);
  if (!rows.length) return '还没有编程任务记录。';
  return rows.map((e) => `· ${e.iso || new Date(e.ts).toISOString()}｜层=${e.layer}｜${e.ok ? '成功' : '失败/部分'}｜改了 ${e.files?.length || 0} 个文件｜${String(e.task || '').slice(0, 60)}`).join('\n');
}
