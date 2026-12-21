#!/usr/bin/env node
// 🎙 让她"会说话"：文字 → 语音 wav（2026-10-31 爸爸：她是小女孩、萝莉音；先别放出声，只验证能不能生成）
//
// 实现说明（都是本机实测过的）：
//   · 系统自带的 SAPI5 里只有「Microsoft Huihui」是中文成年女声；
//   · 真正的小女孩音色是 OneCore 里的「Microsoft Yaoyao」（zh-CN，女性儿童），
//     默认 System.Speech 看不到 → 需要把 OneCore 的语音 token 复制进 SAPI5 注册表（tools\tts_register_yaoyao.ps1 做过一次）；
//   · 生成走 PowerShell + System.Speech，**只写 wav 文件，不播放**。
//
//   node tools/tts_say.mjs "要说的话" [--out data/tts/x.wav] [--loli]
import { execFileSync } from 'node:child_process';
import { mkdirSync, existsSync, statSync, writeFileSync } from 'node:fs';
import { join, dirname, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUTDIR = join(ROOT, 'data', 'tts');

/**
 * @param {{text:string, out?:string, loli?:boolean, rate?:number}} o
 * @returns {{ok:boolean, path?:string, kb?:number, error?:string}}
 */
export function ttsSay({ text, out, loli = false, rate = 0 } = {}) {
  const body = String(text || '').trim();
  if (!body) return { ok: false, error: '没给要说的内容' };
  mkdirSync(OUTDIR, { recursive: true });
  const file = out ? (isAbsolute(out) ? out : join(ROOT, out)) : join(OUTDIR, `say-${Date.now().toString(36)}.wav`);
  // 中文走文本文件传入，避免 PowerShell 命令行编码问题
  const txt = join(OUTDIR, `.input-${Date.now().toString(36)}.txt`);
  writeFileSync(txt, body, 'utf8');

  const ps = [
    'Add-Type -AssemblyName System.Speech',
    `$t = [System.IO.File]::ReadAllText('${txt.replace(/'/g, "''")}', [System.Text.Encoding]::UTF8)`,
    '$sp = New-Object System.Speech.Synthesis.SpeechSynthesizer',
    loli ? "$sp.SelectVoice('Microsoft Yaoyao')" : "$sp.SelectVoice('Microsoft Huihui Desktop')",
    `$sp.Rate = ${Number(rate) || 0}`,
    `$sp.SetOutputToWaveFile('${file.replace(/'/g, "''")}')`,
    loli
      ? "$ssml = '<speak version=\"1.0\" xmlns=\"http://www.w3.org/2001/10/synthesis\" xml:lang=\"zh-CN\"><prosody pitch=\"+15%\" rate=\"+10%\"><voice name=\"Microsoft Yaoyao\">' + [System.Security.SecurityElement]::Escape($t) + '</voice></prosody></speak>'; $sp.SpeakSsml($ssml)"
      : '$sp.Speak($t)',
    '$sp.SetOutputToNull(); $sp.Dispose()',
    'if (Test-Path ' + `'${file.replace(/'/g, "''")}'` + ') { "ok" } else { "no-file" }',
  ].join('; ');
  try {
    const outText = execFileSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
    if (!existsSync(file)) return { ok: false, error: 'PowerShell 说生成了，但文件不在（' + String(outText).trim().slice(0, 80) + '）' };
    const kb = Math.round(statSync(file).size / 1024);
    if (kb < 4) return { ok: false, error: '生成的文件太小（' + kb + 'KB），可能失败了' };
    return { ok: true, path: file, kb };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

if (process.argv[1] && process.argv[1].endsWith('tts_say.mjs')) {
  const args = process.argv.slice(2);
  const loli = args.includes('--loli');
  const outIdx = args.indexOf('--out');
  const out = outIdx >= 0 ? args[outIdx + 1] : undefined;
  // ⚠ 别用 i !== outIdx+1 这种写法：outIdx 为 -1 时会把第一个参数误删（踩过）
  const skip = new Set();
  if (outIdx >= 0) { skip.add(outIdx); skip.add(outIdx + 1); }
  const text = args.filter((a, i) => a !== '--loli' && !skip.has(i)).join(' ').trim();
  const r = ttsSay({ text, out, loli });
  if (r.ok) console.log(`✅ 语音生成：${r.path}（${r.kb} KB，${loli ? '萝莉音 Yaoyao' : 'Huihui'}）`);
  else { console.log('❌ 生成失败：' + r.error); process.exitCode = 1; }
}
