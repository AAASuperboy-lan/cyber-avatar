// 📋 女儿的活（2026-12-20 父亲：「女儿最近过得挺舒坦啊… agent 属性是掉光了啊！」）
//
// 以前 3D 家页面「派活」写进 data/life/todos.json 就完了，没人管。
// 这个看门每 30 秒看一眼：女儿手上有没做完的活 → 叫她的手（tools/xiao_hands.mjs，8096）
// 用真工具去做 → 做完在群里说一句 → 把待办销掉。
// 最多试两次，别让一件做不了的事反复烧钱。
import { readFileSync, writeFileSync, existsSync, appendFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { acquireLockFile } from '../src/single_instance.js';
import { listTodos, doneTodo } from '../src/shelf_books.js';
import { appendHouse } from '../src/house_chat.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LOG = join(ROOT, 'data', 'todo_duty.log');
const TRIES = join(ROOT, 'data', 'todo_tries.json');
const HANDS = 'http://127.0.0.1:8096/act';
const PIN = (() => { try { return JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8')).bridge.phone_pin; } catch { return ''; } })();

const lk = acquireLockFile(join(ROOT, 'data', 'bridge', 'todo_duty.lock'), process.pid);
if (!lk.ok) { console.log('todo_duty：已有实例（pid ' + lk.holder + '），退出'); process.exit(0); }

const log = (s) => {
  const line = '[' + new Date().toLocaleString('zh-CN', { hour12: false }) + '] ' + s;
  try { appendFileSync(LOG, line + '\n', 'utf8'); } catch { /* ignore */ }
  console.log(line);
};
const readTries = () => { try { return JSON.parse(readFileSync(TRIES, 'utf8')); } catch { return {}; } };
const writeTries = (j) => { try { writeFileSync(TRIES, JSON.stringify(j, null, 1), 'utf8'); } catch { /* ignore */ } };

async function setWord(who, word) {
  try {
    await fetch('http://127.0.0.1:8098/api/status/set', {
      method: 'POST', headers: { 'content-type': 'application/json', cookie: 'xiao_pin=' + PIN },
      body: JSON.stringify({ who, word }), signal: AbortSignal.timeout(5000),
    });
  } catch { /* ignore */ }
}

let busy = false;
async function tick() {
  if (busy) return;
  busy = true;
  try {
    const tries = readTries();
    const open = listTodos('xiao').filter((x) => !x.done && (Date.now() - Number(x.created || 0) > 20000));
    for (const it of open) {
      const key = String(it.id);
      const t = tries[key] || { n: 0 };
      if (t.n >= 2) continue;
      // 先认领（防重复跑）
      tries[key] = { n: t.n + 1, at: Date.now() };
      writeTries(tries);
      log('接活 #' + it.id + '：' + it.text);
      await setWord('xiao', '在干活：' + String(it.text).slice(0, 16));
      let ok = false, reply = '';
      try {
        const r = await fetch(HANDS, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text: '（爸爸派给你的活，用工具去做）' + it.text }),
          signal: AbortSignal.timeout(180000),
        });
        const j = await r.json();
        if (j && j.ok && j.reply) {
          ok = true; reply = String(j.reply);
          log('#' + it.id + ' 干完（工具：' + ((j.tools || []).join(',') || '无') + '）：' + reply.slice(0, 60));
        } else {
          log('#' + it.id + ' 手脚说不行：' + JSON.stringify(j).slice(0, 120));
        }
      } catch (e) {
        log('#' + it.id + ' 手脚没接上：' + String((e && e.message) || e).slice(0, 120));
      }
      if (ok) {
        doneTodo(it.id, reply);
        appendHouse({ from: 'xiao', text: reply });
        await setWord('xiao', '刚干完活：' + String(it.text).slice(0, 14));
        tries[key].done = true;
        writeTries(tries);
      }
      break;   // 一轮只干一件
    }
  } catch (e) {
    log('出错：' + String((e && e.message) || e).slice(0, 160));
  } finally { busy = false; }
}

log('女儿的活看门启动（30 秒看一次；有活就真的去做）');
tick();
setInterval(tick, 30000);
