// 🎞 屏幕切帧（2026-10-30 爸爸：「切帧看屏幕也可以有，以后会用上」）
//
// 用途：让她能"看一段过程"而不只是"看一眼"——视频在播、界面在动、某个操作有没有生效。
// 做法：**一次 PowerShell 调用里连续截 N 张**（间隔精确，不用每张都起一次 PowerShell，之前实测每张要 4 秒）。
// 返回路径 + 相对时间点，之后她用 vision_read_image 逐张看，或对比判断"第几张开始变的"。
import { mkdirSync, statSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = join(ROOT, 'data', 'screenshots');

/**
 * 连续截 N 张
 * @param {{count?:number, intervalMs?:number}} o  间隔 120~10000ms，张数 1~12
 * @returns {{ok:boolean, frames:Array<{path:string,ms:number,kb:number}>, screen?:string, error?:string}}
 */
export async function screenFrames({ count = 3, intervalMs = 1000 } = {}) {
  const n = Math.max(1, Math.min(12, Number(count) || 3));
  const gap = Math.max(120, Math.min(10000, Number(intervalMs) || 1000));
  try {
    mkdirSync(SHOTS, { recursive: true });
    const tag = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const prefix = join(SHOTS, `seq-${tag}-`);
    const ps = [
      'Add-Type -AssemblyName System.Windows.Forms, System.Drawing',
      '$b = [System.Windows.Forms.SystemInformation]::VirtualScreen',
      `for($i=0; $i -lt ${n}; $i++){`,
      '  $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height',
      '  $g = [System.Drawing.Graphics]::FromImage($bmp)',
      '  $g.CopyFromScreen($b.X, $b.Y, 0, 0, $bmp.Size)',
      `  $bmp.Save(('${prefix.replace(/\\/g, '\\\\')}' + $i.ToString('00') + '.png'), [System.Drawing.Imaging.ImageFormat]::Png)`,
      '  $g.Dispose(); $bmp.Dispose()',
      `  if($i -lt ${n - 1}){ Start-Sleep -Milliseconds ${gap} }`,
      '}',
      '"$($b.Width)x$($b.Height)"',
    ].join('; ');
    const out = execFileSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
    const screen = String(out || '').trim().split(/\s+/).pop() || '';
    const frames = [];
    for (let i = 0; i < n; i++) {
      const file = `${prefix}${String(i).padStart(2, '0')}.png`;
      if (!existsSync(file)) break;
      frames.push({ path: file, ms: i * gap, kb: Math.round(statSync(file).size / 1024) });
    }
    if (!frames.length) return { ok: false, frames: [], error: '一张都没截到（PowerShell 截图失败）' };
    // 顺便清老图（只留最近 200 张，别把盘塞满）
    try {
      const all = readdirSync(SHOTS).filter((f) => f.startsWith('seq-')).sort();
      for (const f of all.slice(0, Math.max(0, all.length - 200))) {
        try { require('node:fs').unlinkSync(join(SHOTS, f)); } catch { /* ignore */ }
      }
    } catch { /* ignore */ }
    return { ok: true, frames, screen };
  } catch (e) {
    return { ok: false, frames: [], error: e.message };
  }
}

export function describeScreenFrames(r) {
  if (!r || !r.ok) return `屏幕切帧没成：${(r && r.error) || '未知原因'}`;
  return `截了 ${r.frames.length} 张（屏幕 ${r.screen || '?'}）：\n`
    + r.frames.map((f, i) => `${i + 1}. +${(f.ms / 1000).toFixed(1)}s（${f.kb}KB）→ ${f.path}`).join('\n')
    + '\n\n（要看哪一张就用 vision_read_image 读它的 path；连起来看能判断"有没有变化、第几张开始变的"。）';
}
