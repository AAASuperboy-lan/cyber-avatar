// 📝 她自己的启动日志（data\bot_out.log / bot_err.log）—— **由她本进程写，不由启动器重定向**
//
// 🩸 2026-10-17 真事故（爸爸："立即重启按钮是坏的，你来修"）：
//   以前这两份日志是**启动器**用 `cmd /c ... >> data\bot_out.log 2>> data\bot_err.log` 重定向写的。
//   Windows 下 cmd 的 `>>` 打开文件时**不给别的进程写权限**，而自重启是"先拉新实例、确认起来了才退旧的"：
//   于是新实例的启动器一打开 bot_out.log 就 EBUSY → **node 压根没跑起来** →
//   旧进程等 33 秒（三次尝试）都没等到新实例 → 放弃，面板上就是那串
//   「三种隐藏方式都没把新实例拉起来」。真正的原因不在"隐藏方式"，在这份日志的独占上。
//
// 现在：启动器**不再重定向**；她自己启动时把 stdout/stderr 追加进同一份日志。
//   为了不被"另一个实例刚好在写"卡住，走**异步队列 + 退避重试**（EBUSY/EPERM 时留在内存里稍后重写），
//   队列有上限，写不进去也绝不影响她运行 —— 日志是辅助，聊天才是正事。
import { appendFile, appendFileSync } from 'node:fs';

const MAX_QUEUE = 2000;          // 单份日志最多攒这么多行，超了丢最老的
const FLUSH_DELAY_MS = 120;      // 攒一小会儿再写（减少 open/close 次数，也少跟别的进程抢）
const MAX_BATCH = 80;            // 一次最多写这么多行
const backoff = new Map();       // file → { fails, timer }
const queues = new Map();        // file → string[]
let installed = false;

function q(file) {
  let a = queues.get(file);
  if (!a) { a = []; queues.set(file, a); }
  return a;
}

function schedule(file) {
  const st = backoff.get(file) || { fails: 0, timer: null };
  if (st.timer) return;
  const wait = st.fails ? Math.min(5000, 200 * 2 ** Math.min(st.fails, 5)) : FLUSH_DELAY_MS;
  st.timer = setTimeout(() => { st.timer = null; flush(file); }, wait);
  if (st.timer && st.timer.unref) st.timer.unref();
  backoff.set(file, st);
}

/** 把队列里的行写进去（异步；失败就留着重试，绝不让调用方卡住） */
export function flush(file) {
  const list = queues.get(file);
  if (!list || !list.length) return;
  const batch = list.splice(0, MAX_BATCH).join('');
  appendFile(file, batch, 'utf8', (err) => {
    const st = backoff.get(file) || { fails: 0, timer: null };
    if (err) {
      // 写不进去（多半是 Windows 上被别的进程短暂独占）→ 放回队首，等会儿再试
      const back = queues.get(file) || [];
      back.unshift(batch);
      queues.set(file, back);
      st.fails += 1;
      backoff.set(file, st);
      schedule(file);
      return;
    }
    st.fails = 0;
    backoff.set(file, st);
    if (queues.get(file).length) schedule(file);
  });
}

/** 追加一行（带换行补全）；文件不可写也只是排队，不抛错 */
export function bootLog(file, line) {
  const a = q(file);
  const s = String(line ?? '');
  a.push(/\n$/.test(s) ? s : s + '\n');
  while (a.length > MAX_QUEUE) a.shift();
  schedule(file);
}

/** 还堆在内存里没写进去的**行数**（自测/排查用；队列里可能压着一整批） */
export function pendingBootLines(file) {
  const a = queues.get(file) || [];
  return a.reduce((n, s) => n + (String(s).match(/\n/g) || []).length, 0);
}

/** 进程退出前尽量把剩下的行写掉（同步，出错就算了） */
export function flushBootLogSync(file) {
  const list = queues.get(file);
  if (!list || !list.length) return 0;
  const text = list.splice(0, list.length).join('');
  try { appendFileSync(file, text, 'utf8'); return text.length; } catch { return 0; }
}

/**
 * 把 process.stdout / process.stderr 接一份到日志文件（其它行为完全不变：控制台照样能看到）。
 * 幂等：重复调用只有第一次生效。
 */
export function installBootLog({ outFile, errFile }) {
  if (installed) return false;
  installed = true;
  const wrap = (stream, file) => {
    const orig = stream.write.bind(stream);
    let rest = '';
    stream.write = function tee(chunk, encoding, cb) {
      try {
        const s = typeof chunk === 'string' ? chunk : Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk ?? '');
        rest += s;
        let i = -1;
        while ((i = rest.indexOf('\n')) >= 0) {
          const line = rest.slice(0, i).replace(/\r$/, '');
          rest = rest.slice(i + 1);
          if (line) bootLog(file, line);
        }
        if (rest.length > 4000) { bootLog(file, rest.slice(0, 4000)); rest = ''; }   // 没有换行的超长输出
      } catch { /* 记不上绝不影响她 */ }
      return orig(chunk, encoding, cb);
    };
  };
  if (outFile) wrap(process.stdout, outFile);
  if (errFile) wrap(process.stderr, errFile);
  // 退出前把没写完的补上（正常退出路径；被强杀就认了）
  try {
    process.on('exit', () => {
      for (const f of [outFile, errFile].filter(Boolean)) flushBootLogSync(f);
    });
  } catch { /* ignore */ }
  return true;
}
