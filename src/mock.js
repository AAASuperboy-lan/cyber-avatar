// 本地模拟 QQ：无 NapCat 时用命令行喂事件，端到端测试用
import readline from 'node:readline';
import { readFileSync } from 'node:fs';
import { loadConfig } from './config.js';
import { log, messageToReadable } from './utils.js';
import { recentGroupMessages } from './memory.js';

export function createMockTransport(opts = {}) {
  const cfg = loadConfig();
  const selfId = () => cfg.napcat.self_id || cfg.owner_qq || '10001';
  let handler = opts.onEvent || null;

  async function handleLine(s) {
    if (!s) return;
    if (s === '状态') {
      log(`模拟器运行中 self_id=${selfId()}`);
    } else if (s.startsWith('群 ')) {
      const [gid, name, qq, ...rest] = s.slice(2).split('|');
      const text = rest.join('|').trim();
      if (!handler) { log('尚无事件处理器'); return; }
      await handler({
        type: 'group', group_id: gid.trim(), user_id: (qq || '9').trim(),
        name: (name || '某人').trim(), role: 'member', text, segments: [],
        self_id: selfId(), message_id: `m-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        time: Math.floor(Date.now() / 1000), is_self: false,
      });
    } else if (s.startsWith('自己 ')) {
      const [gid, ...rest] = s.slice(3).split('|');
      const text = rest.join('|').trim();
      if (!handler) return;
      await handler({
        type: 'group', group_id: gid.trim(), user_id: selfId(),
        name: '自己', role: 'owner', text, segments: [],
        self_id: selfId(), message_id: `m-${Date.now()}`, time: Math.floor(Date.now() / 1000),
        is_self: true,
      });
    } else if (s.startsWith('私 ')) {
      const [qq, ...rest] = s.slice(2).split('|');
      const text = rest.join('|').trim();
      if (!handler) return;
      await handler({
        type: 'private', user_id: qq.trim(), name: '某人', text, segments: [],
        self_id: selfId(), message_id: `m-${Date.now()}`, time: Math.floor(Date.now() / 1000),
      });
    } else if (s.startsWith('等待 ')) {
      // 自测用：让模拟进程活着 N 毫秒（脚本跑完就 exit，没这条就测不到"运行期间"的状态文件）
      const ms = Math.min(Math.max(Number(s.slice(3).trim()) || 0, 0), 60000);
      await new Promise((r) => setTimeout(r, ms));
      log(`（模拟等待 ${ms} 毫秒）`);
    } else {
      log(`未知命令：${s}`);
    }
  }

  function start() {
    log('模拟模式：NapCat 未接入。可通过环境变量 MOCK_SCRIPT=脚本文件 自动跑场景，或交互输入：');
    log('  群 <群号>|<昵称>|<QQ>|<文本>   模拟群聊里某人发言');
    log('  私 <QQ>|<文本>                 模拟某人私聊你（爸爸指令用爸爸QQ发）');
    log('  自己 <群号>|<文本>             模拟“自己”账号在群里发言');
    log('  状态                           查看模拟器状态');
    log('  等待 <毫秒>                    什么都不做，等一会儿（自测用：让运行期能观察到状态文件）');

    const scriptFile = process.env.MOCK_SCRIPT;
    if (scriptFile) {
      const lines = readFileSync(scriptFile, 'utf8').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
      (async () => {
        for (const line of lines) {
          await handleLine(line);
        }
        console.log('✔ 场景脚本执行完毕');
        process.exit(0);
      })().catch((e) => { console.error('场景执行失败:', e); process.exit(1); });
      return;
    }

    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.setPrompt('模拟> ');
    rl.prompt();
    rl.on('line', async (line) => {
      const s = line.trim();
      if (!s) { rl.prompt(); return; }
      try {
        await handleLine(s);
      } catch (e) {
        console.error('模拟事件处理失败:', e);
      }
      rl.prompt();
    });
  }

  return {
    name: 'mock',
    start,
    stop() {},
    isConnected: () => true,
    setHandler(fn) { handler = fn; },
    async sendGroup(groupId, text) {
      log(`[发群 ${groupId}] ${messageToReadable(text)}`);
      return `mock-${Date.now()}`;
    },
    async sendPrivate(qq, text) {
      log(`[私聊 ${qq}] ${messageToReadable(text)}`);
    },
    async recall(messageId) {
      log(`[撤回消息 ${messageId}]`);
    },
    async sendGroupPoke(groupId, userId) {
      log(`[戳一戳] 群 ${groupId} → 戳了 ${userId}`);
      return true;
    },
    async getGroupMemberInfo() {
      // 模拟器里的群名片 = 她的名字（spirit_name），不是「剑灵」（那是身份）
      return { card: String(cfg.spirit_name || '').trim() || '女儿', nickname: 'CyberAvatar' };
    },
    async getGroupList() {
      return [{ group_id: '999999', group_name: '中枢' }];
    },
    async getGroupHistory(groupId, count = 80) {
      return recentGroupMessages(groupId, count).map((m) => ({
        time: Math.floor(m.t / 1000), user_id: m.uid, sender: m.name || '某人', text: m.text, self: !!m.self,
      }));
    },
  };
}
