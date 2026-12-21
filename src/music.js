// 🎵 她的 MP3（2026-12-20）
//
// 2026-12-19 晚上的话：
//   「耳机里循环一首歌好久没换了，有点腻，你那边有什么歌吗？」（12-20 09:28 / 10:30 / 11:32 说了三遍）
// 家里原本只有一首 d 过的《哨戒班》。这个模块做三件事：
//   ① 把 data/music/songs/ 下所有音频当曲库（丢进去就认，不用改代码）
//   ② 记谁在听哪首（data/music/state.json）
//   ③ 给提示词一行"你耳机里在放什么、库里还有几首"
import { existsSync, readFileSync, writeFileSync, readdirSync, mkdirSync, statSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const MUSIC_DIR = join(ROOT, 'data', 'music');
export const SONG_DIR = join(MUSIC_DIR, 'songs');
const STATE = join(MUSIC_DIR, 'state.json');
const EXTS = ['.mp3', '.m4a', '.wav', '.ogg', '.flac', '.opus'];

export const MIME_OF = {
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.wav': 'audio/wav',
  '.ogg': 'audio/ogg', '.flac': 'audio/flac', '.opus': 'audio/ogg',
};

export function ensureMusic() {
  try { mkdirSync(SONG_DIR, { recursive: true }); } catch { /* ignore */ }
}

export function tracks() {
  ensureMusic();
  const list = [];
  try {
    for (const f of readdirSync(SONG_DIR)) {
      const ext = extname(f).toLowerCase();
      if (!EXTS.includes(ext)) continue;
      if (f.startsWith('.')) continue;
      let size = 0, mtime = 0;
      try { const st = statSync(join(SONG_DIR, f)); size = st.size; mtime = st.mtimeMs; } catch { continue; }
      const stem = f.slice(0, -ext.length);
      list.push({
        id: f,
        title: stem.replace(/[_]+/g, ' ').trim(),
        artist: '',
        ext,
        size,
        at: mtime,
        url: '/music/song/' + encodeURIComponent(f),
      });
    }
  } catch { /* ignore */ }
  list.sort((a, b) => a.at - b.at);
  return list;
}

function readState() {
  try { return JSON.parse(readFileSync(STATE, 'utf8')); } catch { return {}; }
}
function writeState(j) {
  try { mkdirSync(MUSIC_DIR, { recursive: true }); writeFileSync(STATE, JSON.stringify(j, null, 1), 'utf8'); } catch { /* ignore */ }
}

export function musicState() {
  const s = readState();
  const list = tracks();
  const out = {};
  for (const who of ['xiao', 'ming']) {
    const cur = s[who];
    if (!cur || !cur.id) { out[who] = null; continue; }
    const t = list.find((x) => x.id === cur.id);
    out[who] = t ? { id: t.id, title: t.title, since: cur.at || 0 } : { id: cur.id, title: String(cur.id).replace(/\.[^.]+$/, ''), since: cur.at || 0, gone: true };
  }
  return out;
}

export function setListening(who, id) {
  const w = who === 'ming' ? 'ming' : 'xiao';
  const s = readState();
  if (!id) { delete s[w]; writeState(s); return null; }
  const t = tracks().find((x) => x.id === id || x.title === id);
  if (!t) return null;
  s[w] = { id: t.id, at: Date.now() };
  writeState(s);
  return t;
}

export function currentTrack(who) {
  const st = musicState()[who === 'ming' ? 'ming' : 'xiao'];
  const list = tracks();
  if (!st) return null;
  return list.find((x) => x.id === st.id) || { id: st.id, title: st.title, gone: true };
}

/** 下一首（循环，跳过现在这首） */
export function nextTrack(who) {
  const list = tracks();
  if (!list.length) return null;
  const cur = currentTrack(who);
  const i = cur ? list.findIndex((x) => x.id === cur.id) : -1;
  const pick = list[(i + 1) % list.length];
  setListening(who, pick.id);
  return pick;
}

/** 给提示词用一行 */
export function musicLine(who) {
  const list = tracks();
  const cur = currentTrack(who);
  if (!list.length) return '【耳机】MP3 里一首歌都没有。';
  if (!cur) return '【耳机】你现在没在放歌（MP3 里有 ' + list.length + ' 首：' + list.slice(0, 6).map((x) => '《' + x.title + '》').join('') + (list.length > 6 ? '…' : '') + '）。';
  const i = list.findIndex((x) => x.id === cur.id);
  const others = list.filter((x) => x.id !== cur.id).slice(0, 5).map((x) => '《' + x.title + '》').join('');
  return '【耳机】你现在耳机里在放《' + cur.title + '》' + (i >= 0 ? '（第 ' + (i + 1) + '/' + list.length + ' 首）' : '')
    + '。库里还有：' + (others || '（就这一首）')
    + '。听腻了可以换一首（换歌就说"换一首"），别一直说同一首。';
}
