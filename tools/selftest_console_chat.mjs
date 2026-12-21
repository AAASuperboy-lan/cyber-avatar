// 试一下"对话窗口"这条链在真机上通不通：往 inbox 里放一句「状态」，看她有没有把回执写进 outbox
// （这跟控制台窗口里按回车是同一条路：data\console_chat\inbox.jsonl → 她 → outbox.jsonl）
import { appendInbox, readTail, clearChat } from '../src/console_chat.js';

clearChat();
appendInbox('状态');
console.log('已把「状态」放进 inbox，等她处理（她每 2 秒轮询一次）…');
let said = null;
for (let i = 0; i < 15; i++) {
  await new Promise((r) => setTimeout(r, 1000));
  const t = readTail(10);
  const her = t.filter((x) => x.side === 'her');
  if (her.length) { said = her[her.length - 1]; break; }
}
if (said) console.log('她的回执（窗口里会显示成 [时间] 霄：…）：\n  ' + said.text.slice(0, 300));
else console.log('❌ 15 秒内没等到回执');
