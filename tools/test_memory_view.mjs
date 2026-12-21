// 验证控制台「记忆」页不再显示文件开头的 `>` 元信息说明（2026-09-27 爸爸的要求）
// 做法：直接调用**编译好的** 控制台.new.exe 里的私有静态方法 StripMemoryMeta（反射），
// 用真实记忆文件的头部做输入，断言输出里没有说明行、但条目一条不少。
// 用法：node tools/test_memory_view.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
// 优先测"正式在用的那个 exe"（控制台.exe）；只有刚编译完还没换上时才有 控制台.new.exe
const EXE = fs.existsSync(path.join(ROOT, '控制台.exe'))
  ? path.join(ROOT, '控制台.exe')
  : path.join(ROOT, '控制台.new.exe');
const TMP = path.join(ROOT, 'data', 'tmp', 'memviewtest');
fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✅ ' + l); } else { fail++; console.log('  ❌ ' + l + (extra ? '  → ' + extra : '')); } };

ok(fs.existsSync(EXE), '控制台 exe 存在（' + path.basename(EXE) + '）');

// 反射调用真 exe 里的 StripMemoryMeta（私有静态，签名 string->string）
const probeCs = path.join(TMP, 'probe.cs');
fs.writeFileSync(probeCs, `
using System;
using System.IO;
using System.Reflection;
using System.Text;
class P {
  static string Run(MethodInfo m, string s) { return (string)m.Invoke(null, new object[] { s }); }
  static int Main(string[] a) {
    // ⚠ 2026-10-13：不能再用 Assembly.LoadFrom(path) —— 这台机器上 .NET 会把它当"从网络位置加载"
    //   直接抛 FileLoadException（0x80131515，提示要 loadFromRemoteSources 开关），
    //   而文件本身根本没有 MOTW 标记。改成先读字节再 Assembly.Load，绕开按路径判区域那一步。
    var asm = Assembly.Load(File.ReadAllBytes(a[0]));
    var t = asm.GetType("CyberConsole");
    var m = t.GetMethod("StripMemoryMeta", BindingFlags.NonPublic | BindingFlags.Static);
    if (m == null) { Console.WriteLine("NO_METHOD"); return 2; }
    string input = File.ReadAllText(a[1], Encoding.UTF8);
    File.WriteAllText(a[2], Run(m, input), new UTF8Encoding(false));
    return 0;
  }
}`, 'utf8');
const probeExe = path.join(ROOT, 'memviewprobe.exe');
execFileSync('C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe',
  ['/nologo', '/target:exe', '/platform:x64', '/out:' + probeExe, probeCs], { stdio: 'inherit' });

function strip(text) {
  const inp = path.join(TMP, 'in.md'), outp = path.join(TMP, 'out.md');
  fs.writeFileSync(inp, text, 'utf8');
  // probe 必须放在项目根目录，这样它反射加载 exe 时 Data 路径指的才是真 data
  execFileSync(probeExe, [EXE, inp, outp], { stdio: 'inherit' });
  return fs.readFileSync(outp, 'utf8');
}

console.log('== ① 真实群友档案（爸爸点名的那一份）==');
const memberFile = path.join(ROOT, 'data', 'persona', 'groups', '100000002', '2496554138.md');
if (fs.existsSync(memberFile)) {
  const raw = fs.readFileSync(memberFile, 'utf8');
  const out = strip(raw);
  console.log('  ── 面板里现在长这样 ──');
  console.log(out.split('\n').slice(0, 6).map((l) => '  | ' + l).join('\n'));
  ok(!/可人工修正/.test(out), '没有「可人工修正」这类说明行');
  ok(!/只属于本群/.test(out), '没有「只属于本群」那行');
  ok(!/新的在上/.test(out), '没有「新的在上」那行');
  ok(/^#\s*群友档案/.test(out.trim()), '标题（# 群友档案 …）留着');
  const rawEntries = raw.split('\n').filter((l) => /^-\s/.test(l)).length;
  const outEntries = out.split('\n').filter((l) => /^-\s/.test(l)).length;
  ok(rawEntries === outEntries && rawEntries > 0, `条目一条不少（${outEntries}/${rawEntries}）`);
  const rawUpdated = (raw.match(/更新于[^｜|]*/) || [''])[0];
  ok(rawUpdated && !out.includes(rawUpdated), '「更新于 …」只在文件里、面板不显示');
} else {
  ok(false, '找不到 ' + memberFile);
}

console.log('\n== ② 别的记忆文件同一套 ==');
for (const [label, rel] of [
  ['群级长期记忆', 'data/persona/groups/100000002/group.md'],
  ['每日群记忆', 'data/persona/groups/100000002/daily_2026-09-26.md'],
  ['群友清单(派生)', 'data/persona/groups/100000002/people.md'],
  ['全局记忆', 'data/persona/global.md'],
  ['任务履历', 'data/persona/tasks_100000002.md'],
  ['我说过的话', 'data/persona/self_100000002.md'],
]) {
  const p = path.join(ROOT, rel);
  if (!fs.existsSync(p)) { console.log(`  （跳过 ${label}：文件不存在）`); continue; }
  const out = strip(fs.readFileSync(p, 'utf8'));
  const badLines = out.split('\n').filter((l) => l.trim().startsWith('>'));
  ok(badLines.length === 0, `${label}：面板里不再有 > 说明行`, badLines.slice(0, 2).join(' / '));
}
const diaries = fs.readdirSync(path.join(ROOT, 'data', 'persona')).filter((f) => /^diary_.*\.md$/.test(f));
if (diaries.length) {
  const name = diaries[diaries.length - 1];
  const raw = fs.readFileSync(path.join(ROOT, 'data', 'persona', name), 'utf8');
  const out = strip(raw);
  // 顶部那行"夜间记忆整理自动生成（…）｜当天记录 N 条…"不该出现；
  // 但日记**正文里**的 `>` 行（📋 [群 xxx] 今天我真正做过的活…）是内容，必须留着。
  const headLine = raw.split('\n').find((l) => l.trim().startsWith('>')) || '';
  ok(headLine && !out.includes(headLine.trim()), `日记（${name}）：顶部元信息行不再显示`);
  const bodyQuotes = raw.split('\n').filter((l) => l.trim().startsWith('📋') || l.trim().startsWith('> 📋'));
  if (bodyQuotes.length) {
    ok(out.includes('📋'), '日记正文里的 📋 任务摘要行照旧显示（那是内容，不是说明）');
  } else ok(true, '（这篇日记正文里没有 📋 行）');
  ok(/今天|日记|霄/.test(out), '日记正文还在');
}

console.log('\n== ③ 边界：正文里的 > 不许被误删 ==');
const edge = '# 标题\n\n> 元信息一\n> 元信息二\n\n- 第一条\n> 这是正文里的引用（要留）\n- 第二条\n';
const outEdge = strip(edge);
ok(!/元信息/.test(outEdge), '顶部元信息被掐掉');
ok(/这是正文里的引用/.test(outEdge), '正文里的 > 引用照原样保留');
ok(/第一条/.test(outEdge) && /第二条/.test(outEdge), '正文条目都在');
ok(strip('') === '', '空文件不炸');
ok(strip('- 只有条目\n').includes('只有条目'), '没有标题、直接是条目的文件也正常');

fs.rmSync(probeExe, { force: true });
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
