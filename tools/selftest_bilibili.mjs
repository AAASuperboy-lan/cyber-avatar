// 在线自检（会联网）：B 站视频搜索到底能不能用、返回长什么样
//   node tools/selftest_bilibili.mjs [关键词]
import { bilibiliSearchVideos } from '../src/bilibili.js';

const kw = process.argv[2] || '黑神话 悟空';
console.log(`搜：「${kw}」`);
const t0 = Date.now();
const r = await bilibiliSearchVideos(kw, { limit: 5 });
console.log(`用时 ${Date.now() - t0}ms｜ok=${r.ok}｜通道=${r.via || '-'}｜错误=${r.error || '（无）'}`);
for (const [i, v] of (r.results || []).entries()) {
  console.log(`  ${i + 1}. ${v.title}`);
  console.log(`     UP=${v.author}  时长=${v.duration}  播放=${v.play}  ${v.url}`);
  if (v.desc) console.log(`     简介=${String(v.desc).slice(0, 60)}`);
}
if (!r.results?.length) console.log('（没拿到任何结果）');
