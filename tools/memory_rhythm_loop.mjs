// 每天 04:00 跑一次遗忘曲线（借 Lysmor 的 rhythm 思路）
import { run } from './memory_rhythm.mjs';

const log = (s) => console.log('[' + new Date().toLocaleString('zh-CN') + '] ' + s);
let lastDay = '';

log('记忆节律值守启动（每 30 分钟看一眼，4 点跑）');
for (;;) {
  const d = new Date();
  const day = d.toISOString().slice(0, 10);
  if (d.getHours() === 4 && lastDay !== day) {
    try {
      const r = run({ apply: true });
      lastDay = day;
      log('已衰减 ' + r.changed + ' 条（护着 ' + r.protectedN + '，新形成 ' + r.fresh + '）');
    } catch (e) {
      log('出错：' + e.message);
    }
  }
  await new Promise((r) => setTimeout(r, 30 * 60 * 1000));
}
