// 🎞 B 站视频"切帧"（2026-10-30 爸爸：「切帧看 b 站的视频的功能也要有」）
//
// 为什么这么做：本机**没有 ffmpeg**，下载视频再解码这条路走不通。
// 但 B 站自己提供了"进度条缩略图"（videoshot）：每个视频有一组精灵图（sprite），
// 每张 10×10 = 100 帧、帧尺寸 480×270，覆盖整条视频的时间轴。
// 于是：拿精灵图 → 用 Windows 自带的 System.Drawing 裁成单帧 PNG → 她就能用 vision 逐帧"看"视频了。
//
// 接口：GET https://api.bilibili.com/x/player/videoshot?aid=&cid=&index=1
//   返回 data.image[]（精灵图 URL 列表）、img_x_len/img_y_len（行列）、img_x_size/img_y_size（单帧尺寸）
import { mkdirSync, existsSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { biliVideo } from './bilibili_plus.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUTDIR = join(ROOT, 'data', 'tmp', 'frames');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function getJSON(url, timeoutMs = 15000) {
  const r = await fetch(url, { headers: { 'user-agent': UA, referer: 'https://www.bilibili.com/' }, signal: AbortSignal.timeout(timeoutMs) });
  const text = await r.text();
  if (text.trim().startsWith('<')) throw new Error('B 站返回了网页（可能触发风控）');
  return JSON.parse(text);
}

/** 取一个视频的分P信息（cid、时长） */
async function videoMeta(input) {
  const v = await biliVideo(input, { comments: 0 });
  if (!v.ok) throw new Error(v.error || '读不到视频信息');
  const part = (v.parts && v.parts[0]) || { cid: 0, duration: v.duration };
  return { bvid: v.bvid, aid: v.aid, title: v.title, cid: Number(part.cid) || 0, duration: Number(v.duration) || 0, parts: v.parts || [] };
}

/** 用 System.Drawing 把精灵图切成单帧（PowerShell，不依赖第三方库） */
function cropWithPS(sheetPath, outDir, xLen, yLen, w, h, maxFrames, prefix) {
  const ps = [
    'Add-Type -AssemblyName System.Drawing',
    `$src=[System.Drawing.Image]::FromFile('${sheetPath.replace(/'/g, "''")}')`,
    `$n=0`,
    `for($y=0;$y -lt ${yLen};$y++){ for($x=0;$x -lt ${xLen};$x++){`,
    `  if($n -ge ${maxFrames}){break}`,
    `  $bmp=New-Object System.Drawing.Bitmap ${w},${h}`,
    `  $g=[System.Drawing.Graphics]::FromImage($bmp)`,
    `  $g.DrawImage($src,(New-Object System.Drawing.Rectangle 0,0,${w},${h}),(New-Object System.Drawing.Rectangle ($x*${w}),($y*${h}),${w},${h}),[System.Drawing.GraphicsUnit]::Pixel)`,
    `  $g.Dispose()`,
    `  $bmp.Save((Join-Path '${outDir.replace(/'/g, "''")}' ('${prefix}' + $n.ToString('000') + '.png')),[System.Drawing.Imaging.ImageFormat]::Png)`,
    `  $bmp.Dispose(); $n++`,
    `}`,
    `if($n -ge ${maxFrames}){break} }`,
    `$src.Dispose()`,
    `Write-Output $n`,
  ].join('; ');
  const out = execFileSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8', windowsHide: true, timeout: 120000 });
  return Number(String(out).trim().split(/\s+/).pop()) || 0;
}

/**
 * 切帧：返回若干张 PNG 的路径（给她再用 vision_read_image 看）
 * @param {{input:string, count?:number, startAt?:number}} o
 *   count  要几帧（默认 6，最多 20）
 *   startAt 从整条视频的百分之几开始（0~1，默认 0.05 起，避开片头）
 */
export async function biliFrames({ input = '', count = 6, startAt = 0.05 } = {}) {
  const n = Math.max(1, Math.min(20, Number(count) || 6));
  try {
    const meta = await videoMeta(input);
    if (!meta.cid) return { ok: false, error: '拿不到 cid（分P信息缺失）', frames: [] };
    const j = await getJSON(`https://api.bilibili.com/x/player/videoshot?aid=${meta.aid}&cid=${meta.cid}&index=1`);
    if (j.code !== 0) return { ok: false, error: `videoshot 返回 code=${j.code} ${j.message || ''}`, frames: [] };
    const d = j.data || {};
    const sheets = Array.isArray(d.image) ? d.image : [];
    if (!sheets.length) return { ok: false, error: '这个视频没有缩略图（可能太新/被限制）', frames: [] };
    const xLen = Number(d.img_x_len) || 10, yLen = Number(d.img_y_len) || 10;
    const fw = Number(d.img_x_size) || 480, fh = Number(d.img_y_size) || 270;
    const perSheet = xLen * yLen;
    const totalFrames = Math.max(perSheet, Math.round(Number(d.index) ? 0 : 0)) || sheets.length * perSheet;

    // 起点：startAt 对应的第几帧
    const startFrame = Math.max(0, Math.min(sheets.length * perSheet - 1, Math.floor(totalFrames * Math.max(0, Math.min(1, startAt)))));
    const need = n;
    const picked = [];
    const tag = `${meta.bvid}_${Date.now().toString(36)}`;
    mkdirSync(OUTDIR, { recursive: true });
    const dir = join(OUTDIR, tag);
    mkdirSync(dir, { recursive: true });

    // 按需下载涉及的精灵图（一般 1~2 张就够）
    let cursor = startFrame;
    while (picked.length < need && cursor < sheets.length * perSheet) {
      const sheetIdx = Math.floor(cursor / perSheet);
      const url = sheets[sheetIdx];
      if (!url) break;
      const full = url.startsWith('//') ? 'https:' + url : url;
      const sheetPath = join(dir, `sheet${sheetIdx}.jpg`);
      if (!existsSync(sheetPath)) {
        const r = await fetch(full, { headers: { 'user-agent': UA, referer: 'https://www.bilibili.com/' }, signal: AbortSignal.timeout(20000) });
        if (!r.ok) return { ok: false, error: `下载缩略图失败 ${r.status}`, frames: [] };
        writeFileSync(sheetPath, Buffer.from(await r.arrayBuffer()));
      }
      const inSheetOffset = cursor % perSheet;
      const take = Math.min(need - picked.length, perSheet - inSheetOffset);
      // 只从这一张里裁：先把整张按"第 inSheetOffset 帧起"裁 take 张
      const prefix = `f${sheetIdx}_`;
      const made = cropRange(sheetPath, dir, xLen, yLen, fw, fh, inSheetOffset, take, prefix);
      for (let i = 0; i < made; i++) {
        picked.push({ path: join(dir, `${prefix}${String(inSheetOffset + i).padStart(3, '0')}.png`), frame: cursor + i });
      }
      cursor += made || take;
      if (!made) break;
    }
    if (!picked.length) return { ok: false, error: '切帧失败（裁剪没产出）', frames: [] };
    const total = sheets.length * perSheet;
    const frames = picked.map((f) => ({
      path: f.path,
      // 估算时间点（按帧在整条视频里的比例）
      atSec: meta.duration ? Math.round((f.frame / (total - 1 || 1)) * meta.duration) : 0,
      atText: meta.duration ? `${Math.floor((f.frame / (total - 1 || 1)) * meta.duration / 60)}:${String(Math.round(((f.frame / (total - 1 || 1)) * meta.duration) % 60)).padStart(2, '0')}` : '',
    }));
    return { ok: true, bvid: meta.bvid, title: meta.title, duration: meta.duration, frames, dir };
  } catch (e) {
    return { ok: false, error: e.message, frames: [] };
  }
}

/** 从精灵图的第 offset 帧开始裁 take 张（同一次 PowerShell 调用里干完，省启动开销） */
function cropRange(sheetPath, outDir, xLen, yLen, w, h, offset, take, prefix) {
  const ps = [
    'Add-Type -AssemblyName System.Drawing',
    `$src=[System.Drawing.Image]::FromFile('${sheetPath.replace(/'/g, "''")}')`,
    `$made=0`,
    `for($i=${offset}; $i -lt ${offset + take}; $i++){`,
    `  $x=($i % ${xLen}) * ${w}; $y=[math]::Floor($i / ${xLen}) * ${h}`,
    `  if(($y + ${h}) -gt $src.Height){break}`,
    `  $bmp=New-Object System.Drawing.Bitmap ${w},${h}`,
    `  $g=[System.Drawing.Graphics]::FromImage($bmp)`,
    `  $g.DrawImage($src,(New-Object System.Drawing.Rectangle 0,0,${w},${h}),(New-Object System.Drawing.Rectangle $x,$y,${w},${h}),[System.Drawing.GraphicsUnit]::Pixel)`,
    `  $g.Dispose()`,
    `  $name='${prefix}' + $i.ToString('000') + '.png'`,
    `  $bmp.Save((Join-Path '${outDir.replace(/'/g, "''")}' $name),[System.Drawing.Imaging.ImageFormat]::Png)`,
    `  $bmp.Dispose(); $made++`,
    `}`,
    `$src.Dispose()`,
    `Write-Output $made`,
  ].join('; ');
  const out = execFileSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8', windowsHide: true, timeout: 120000 });
  return Number(String(out).trim().split(/\s+/).pop()) || 0;
}

/** 说成人话 */
export function describeFrames(r) {
  if (!r || !r.ok) return `切帧没成：${(r && r.error) || '未知原因'}`;
  return `《${r.title}》（${r.bvid}，${r.duration} 秒）切了 ${r.frames.length} 帧：\n`
    + r.frames.map((f, i) => `${i + 1}. ${f.atText || f.atSec + 's'} → ${f.path}`).join('\n')
    + '\n\n（要看某一帧的画面就用 vision_read_image 读它的 path。）';
}
