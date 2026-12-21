// 🎼 自己合成几首纯音乐放曲库（本机没网到免费音乐站；《哨戒班》只有一首，不够她换）
// 用法：node tools/make_music.mjs
// 输出：data/music/songs/雨声八音盒.wav / 夜里的钢琴.wav / 旧收音机.wav
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'data', 'music', 'songs');
mkdirSync(DIR, { recursive: true });

const SR = 22050;
const NOTE = { C4: 261.63, D4: 293.66, E4: 329.63, F4: 349.23, G4: 392.0, A4: 440.0, B4: 493.88,
  C5: 523.25, D5: 587.33, E5: 659.25, F5: 698.46, G5: 783.99, A5: 880.0, B5: 987.77,
  C6: 1046.5, D6: 1174.66, E6: 1318.51, G6: 1567.98, A6: 1760.0 };

/** 一小节（4 拍）→ 采样数组 */
function render(seq, { bpm = 84, wave = 'sine', gain = 0.32, soft = 0.02 } = {}) {
  const beat = 60 / bpm;
  const total = Math.round(seq.reduce((a, s) => a + (s.d || 0.5), 0) * beat * SR);
  const out = new Float32Array(total);
  let pos = 0;
  for (const s of seq) {
    const dur = Math.round(s.d * beat * SR);
    if (s.n) {
      const f = NOTE[s.n] || Number(s.n);
      for (let i = 0; i < dur && pos + i < total; i++) {
        const t = i / SR;
        const env = Math.min(1, i / (SR * soft)) * Math.exp(-t * (s.decay || 1.6));
        const ph = 2 * Math.PI * f * t;
        let v;
        if (wave === 'sine') v = Math.sin(ph);
        else if (wave === 'tri') v = (2 / Math.PI) * Math.asin(Math.sin(ph));
        else if (wave === 'square') v = Math.sign(Math.sin(ph)) * 0.5;
        else if (wave === 'box') v = Math.sin(ph) + 0.35 * Math.sin(ph * 2) + 0.15 * Math.sin(ph * 3);
        else v = Math.sin(ph);
        out[pos + i] += v * env * gain * 0.6;
      }
    }
    pos += dur;
  }
  // 简单回声
  const d = Math.round(0.22 * SR);
  for (let i = d; i < total; i++) out[i] += out[i - d] * 0.22;
  return out;
}

function mix(a, b) {
  const n = Math.max(a.length, b.length);
  const o = new Float32Array(n);
  for (let i = 0; i < n; i++) o[i] = (a[i] || 0) + (b[i] || 0);
  return o;
}

function writeWav(name, samples, sr = SR) {
  const n = samples.length;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
  }
  const p = join(DIR, name);
  writeFileSync(p, buf);
  return p;
}

// ---------- 1. 雨声八音盒：C 大调五声音阶的循环（A 段 16 拍 × 2） ----------
const box = [];
const boxPhrase = ['C5','E5','G5','E5','D5','C5',null,'G4','A4','C5','E5','D5','C5',null,'D5','E5'];
for (let r = 0; r < 2; r++) {
  for (const n of boxPhrase) box.push({ n, d: 0.5, decay: 2.6 });
}
const boxTrack = render(box, { bpm: 76, wave: 'box', gain: 0.3 });

// ---------- 2. 夜里的钢琴：慢一点，低一个八度 ----------
const piano = [];
const pn = ['C4','E4','G4',null,'A4','G4','E4',null,'D4','F4','A4',null,'G4','E4','C4',null,
  'E4','G4','B4',null,'A4','G4','E4',null,'D4','E4','G4','E4','D4',null,'C4',null];
for (let r = 0; r < 2; r++) for (const n of pn) piano.push({ n, d: 0.75, decay: 1.4 });
const pianoTrack = render(piano, { bpm: 64, wave: 'sine', gain: 0.34 });

// ---------- 3. 旧收音机：三角波 + 一点点底噪 ----------
const radio = [];
const rn = ['G4','B4','D5','B4','C5','A4','G4',null,'E4','G4','B4','A4','G4','E4','D4',null,
  'G4','B4','D5',null,'E5','D5','B4',null,'A4','B4','G4','E4','D4',null,'G4',null];
for (let r = 0; r < 2; r++) for (const n of rn) radio.push({ n, d: 0.5, decay: 2.0 });
let radioTrack = render(radio, { bpm: 80, wave: 'tri', gain: 0.3 });
for (let i = 0; i < radioTrack.length; i++) radioTrack[i] += (Math.random() - 0.5) * 0.012;

// ---------- 写盘 ----------
for (const [name, tr] of [['雨声八音盒.wav', boxTrack], ['夜里的钢琴.wav', pianoTrack], ['旧收音机.wav', radioTrack]]) {
  const p = writeWav(name, tr);
  console.log('写好 ' + name + '：' + Math.round(tr.length / SR) + ' 秒，' + Math.round(Buffer.from('x').length ? 0 : 0));
}
