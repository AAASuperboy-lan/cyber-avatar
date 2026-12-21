// 真机验证：「群发」这条路在**跑着的那个她**身上通不通（2026-09-29 爸爸问"为什么没法下达去所有群说早上好的指令"）
//
// 做法：往 data\console_chat\inbox.jsonl 放一句「群发」（**故意不带内容** —— 她只会回用法+能发的群名单，
//       一个群都不会真发出去，避免半夜刷屏），然后等她写回 outbox。
//       这跟爸爸在控制台对话页按回车是同一条路（inbox → 她 → outbox）。
// 用法：node tools/diag_broadcast_live.mjs
import { appendInbox, readTail } from '../src/console_chat.js';

const before = readTail(400).length;
appendInbox('群发');
console.log('已把「群发」（不带内容）放进 inbox，等她处理…');

let said = null;
for (let i = 0; i < 25; i++) {
  await new Promise((r) => setTimeout(r, 1000));
  const tail = readTail(400);
  if (tail.length <= before) continue;
  const her = tail.slice(before).filter((x) => x.side === 'her');
  if (her.length) { said = her[her.length - 1]; break; }
}
if (said) console.log('她的回复（控制台窗口里会显示成 霄：…）：\n' + said.text);
else console.log('❌ 25 秒内没等到回复（她没在跑？还是这条指令没被认出来？）');
