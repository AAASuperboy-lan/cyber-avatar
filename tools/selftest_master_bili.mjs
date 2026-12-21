// tools/selftest_master_bili.mjs —— 在线自检（会联网 + 真调模型）：主人通道要 B 站视频链接
//   node tools/selftest_master_bili.mjs ["给霄的指令"] ["要找的关键词"]
//
// 走的是**真实的 runMasterAgent**（真 DeepSeek + 真工具），只把"发消息"换成假 bot：
//   发出去的话只打印，不会真的发到 QQ（所以拿不到真 QQ 消息，但能证明：她会不会去搜、搜到什么、回什么）。
// 想要真的收到链接，直接在 QQ 里跟她说「给我找个 XX 的视频，链接发我」。
import { loadConfig } from '../src/config.js';
import { runMasterAgent } from '../src/agent.js';

const cfg = loadConfig();
const kw = process.argv[3] || '黑神话悟空 攻略';
const text = process.argv[2] || `给我找个「${kw}」的视频，把链接发我`;

const sent = [];
const calls = [];
const bot = {
  aiMode: 'deepseek',
  transport: {
    async call(name, params) {
      calls.push({ name, params });
      return { status: 'ok', retcode: 0, data: { message_id: 'stub' } };
    },
  },
  async safeGroupSay(gid, t) { sent.push({ to: `群 ${gid}`, text: String(t) }); return 'stub'; },
  ownerSay(t) { sent.push({ to: '私聊爸爸', text: String(t) }); },
  async sendPrivate(qq, t) { sent.push({ to: `私聊 ${qq}`, text: String(t) }); },
};

console.log(`主人说：「${text}」`);
const t0 = Date.now();
const res = await runMasterAgent({
  bot, cfg, gid: null, text, nick: '爸爸',
  evt: { message_id: 'selftest-1', text, name: '爸爸', user_id: String(cfg.master_qq || cfg.target_qq || '') },
});
console.log(`用时 ${((Date.now() - t0) / 1000).toFixed(1)}s`);
console.log('工具调用：', res?.used?.length ? res.used.join('、') : '（没调工具）');
console.log('最终回复：', res?.reply || '（空）');
for (const s of sent) console.log(`→ ${s.to}：${s.text}`);
for (const c of calls) {
  if (c.name === 'send_private_msg') console.log(`→ 私聊 ${c.params?.user_id}：${String(c.params?.message || '').replace(/\n/g, ' | ')}`);
}
// 链接可能出现在：回复里、群/私聊文本里、或者 qq_send_private / qq_send 的接口参数里
const hay = [res?.reply || '', ...sent.map((s) => s.text), ...calls.map((c) => JSON.stringify(c.params || {}))].join('\n');
const bv = [...hay.matchAll(/bilibili\.com\/video\/(BV[0-9A-Za-z]+)/g)].map((m) => m[1]);
console.log(bv.length ? `✔ 拿到 ${bv.length} 个真链接：${[...new Set(bv)].join(', ')}` : '✘ 没有链接（要么她没搜，要么搜失败了）');
