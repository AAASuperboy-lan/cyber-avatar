// 群昵称（"喊她名字"）自测 —— 2026-10-01 爸爸问：
//   「控制台群管理中我的昵称是我的还是她的？都已经是用号认人了为什么还有这个设置？」
//
// 结论（这个自测守住它）：
//   · config.groups.<群号>.nickname 是**她**在那个群里被喊的名字（别名），不是爸爸的昵称；
//   · 认人（按 QQ 号）解决"这个人是谁"，昵称解决"没 @ 但喊名字时喊的是不是我"；
//   · 除了这个手填别名，还会认 NapCat 自动拿到的她账号群名片（self_nickname）；
//   · 别名字段支持**多个**（用「、，,；;空格」隔开）—— 群友用老名字喊她也能听见。
// 用法：node tools/test_nick_alias.mjs
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'nickalias');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✅ ' + l); } else { fail++; console.log('  ❌ ' + l + (extra ? '  → ' + extra : '')); } };

const G = '999000901';
const CFG = join(TMP, 'config.json');
writeFileSync(CFG, JSON.stringify({
  owner_qq: '100000001', target_qq: '100000000', master_qq: '100000000', spirit_name: '霄',
  owner_nickname_default: '爸爸', target_nickname_default: '', deepseek: {}, napcat: { self_id: '100000001' },
  sleep: { enabled: false }, pc: {}, vision: {}, agent: {}, behavior: { avatar_active: true, manual_mode: true },
  groups: {
    [G]: { allowed: true, name: '自测群', nickname: '好刀啊、刀哥', self_nickname: '小霄' },
    '999000902': { allowed: true, name: '没填别名的群', nickname: '', self_nickname: '小霄' },
  },
}), 'utf8');
process.env.CYBER_AVATAR_CONFIG = CFG;
process.env.CYBER_AVATAR_LOG_DIR = join(TMP, 'logs');
process.env.CYBER_AVATAR_PERSONA_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_PANEL_LOG = join(TMP, 'panel.txt');
process.env.CYBER_AVATAR_TASKS_DIR = join(TMP, 'persona');

const { setStorePaths } = await import('../src/memory_store.js');
setStorePaths({ persona: join(TMP, 'persona') });
const { loadConfig, groupNickname, resetCache } = await import('../src/config.js');
const { AvatarBot } = await import('../src/bot.js');
resetCache();
const cfg = loadConfig();

console.log('== ① 这个字段是谁的 ==');
ok(groupNickname(cfg, G) === '好刀啊、刀哥', '★ config.groups.<群号>.nickname = 她在该群被喊的名字（别名），不是爸爸的昵称', groupNickname(cfg, G));
ok(groupNickname(cfg, '999000902') === '爸爸', '没填的群 → 退回默认（owner_nickname_default，说明这是"她/被模仿者"那一路，不是爸爸的账号信息）', groupNickname(cfg, '999000902'));

console.log('\n== ② 认人靠 QQ 号，认"在喊谁"靠名字 ==');
const bot = new AvatarBot({ name: 'stub', isConnected: () => true, start() {}, stop() {}, setHandler() {}, async call() { return { data: {} }; } }, { aiMode: 'mock' });
ok(bot.mentionsNick('好刀啊在吗', groupNickname(cfg, G)) === true, '★ 没 @、直接喊别名 → 认为是在叫她', '好刀啊在吗');
ok(bot.mentionsNick('刀哥 你看这个', groupNickname(cfg, G)) === true, '★ 多个别名用「、」隔开 → 第二个别名也认', '刀哥 你看这个');
ok(bot.mentionsNick('大家早上好', groupNickname(cfg, G)) === false, '没喊到名字 → 不算叫她', '大家早上好');
ok(bot.mentionsNick('好刀啊在吗', '') === false, '别名为空 → 不靠名字触发（只认 @ / 回复 / 自动群名片）');

console.log('\n== ③ 自动群名片（NapCat 报的）也在用 ==');
const { readFileSync } = await import('node:fs');
const src = readFileSync(join(ROOT, 'src', 'bot.js'), 'utf8');
ok((src.match(/callNames\(/g) || []).length >= 5, '★ 触发判定都用 callNames：她的名字 + 群名片 + 别名（2026-10-15 起不再含"大号在该群的名片"）',
  String((src.match(/callNames\(/g) || []).length) + ' 处');
ok(/self_nickname = info\?\.card \|\| info\?\.nickname/.test(src), 'self_nickname 是启动时从 NapCat 自动刷新的（不用手填）', '');
ok(/gg\.target_card = card/.test(src), '★ 顺手把"大号（被模仿对象）在该群叫什么"也刷下来（target_card，不靠手填）', '');
const consoleSrc = readFileSync(join(ROOT, 'tools', 'panel', 'console.cs'), 'utf8');
ok(/她在这个群的昵称（群友喊她用的名字；多个用「、」隔开）/.test(consoleSrc), '★ 控制台那一栏的标题改成了"她…"（以前写"我在该群昵称"，容易被当成爸爸的）', '');
ok(/自动群名片（NapCat 报的，只读）/.test(consoleSrc), '★ 旁边只读显示自动群名片，两个概念分得清', '');

console.log('\n== ④ 她认不认得出自己（2026-10-01 爸爸："@霄时她不知道在@她自己"）==');
{
  const { setStorePaths } = await import('../src/memory_store.js');
  const { buildSystemPrompt } = await import('../src/prompt.js');
  const { buildAgentPersona } = await import('../src/agent.js');
  const { ownNames, callNames } = await import('../src/config.js');
  setStorePaths({ persona: join(TMP, 'persona') });
  resetCache();
  const c = loadConfig();

  // ① 她的本名永远算"在叫她"（不管别名那一栏填成什么）
  ok(ownNames(c, G).includes('霄'), '★ 她的本名「霄」永远在"能被叫到"的名单里', JSON.stringify(ownNames(c, G)));
  ok(callNames(c, G).includes('好刀啊') && callNames(c, G).includes('刀哥'), '别名（含多个）也都在名单里', JSON.stringify(callNames(c, G)));
  ok(bot.mentionsNick('霄在吗', callNames(c, G).join('、')) === true, '★ 群里喊「霄」→ 知道是在叫她自己（以前只认别名，会漏）', '霄在吗');
  ok(bot.mentionsNick('好刀啊', callNames(c, G).join('、')) === true, '喊老别名也算叫她', '好刀啊');

  // ② 群聊提示词不再把"爸爸的名字"说成她自己的名字
  const p = buildSystemPrompt(G);
  ok(/喊你的名字「霄」/.test(p), '★ 群聊提示词明说"喊霄就是在叫你"', p.split('\n').filter((l) => l.includes('喊你的名字'))[0] || '');
  ok(/群名片是「小霄」——那也是你/.test(p), '群名片（跟本名不同时）也说清"那也是你"', '');
  ok(/可能还有人喊你.*好刀啊/.test(p), '别名也列出来告诉她"同样是叫你"', p.split('\n').filter((l) => l.includes('可能还有人喊你'))[0] || '');
  ok(!/爸爸在这个群里的名字是「霄」/.test(p), '★ 不再出现"爸爸在这个群里的名字是「霄」"这种把她自己说成爸爸的句子', '');

  // ③ 大号在该群的群名片（target_card）拿到时，才说"爸爸在这个群叫 X"，而且强调她还是霄
  const c2 = JSON.parse(readFileSync(join(TMP, 'config.json'), 'utf8'));
  c2.groups[G].target_card = '好刀爸';
  writeFileSync(join(TMP, 'config.json'), JSON.stringify(c2), 'utf8');
  resetCache();
  const p2 = buildSystemPrompt(G);
  ok(/爸爸（100000000）在这个群显示的名字是「好刀爸」/.test(p2), '★ 拿到大号群名片时，明确写"爸爸在这个群叫好刀爸"', p2.split('\n').filter((l) => l.includes('好刀爸'))[0] || '');
  // 🩸 2026-10-15 改口径（爸爸："她老是认错人"）：这一条原本要求提示词里写"你自己还是「霄」"，
  //   而 2026-10-15 把授权收紧了 —— 那句话改成"**那是爸爸，不是你**……只有 @ 你的号或者喊「霄」才是在叫你"
  //   （不再允许她应爸爸的名字）。断言跟着改成新口径，**测的目的不变**：她必须分得清"自己是霄、那是爸爸的名字"。
  ok(/那是爸爸，不是你/.test(p2) && /喊「霄」才是在叫你/.test(p2), '★ 同一句里强调"那是爸爸，不是你"＋"喊霄才是在叫你"（认号不认名字）', p2.split('\n').filter((l) => l.includes('好刀爸'))[0] || '');
  resetCache();

  // ④ agent 人设（干活那条通道）也统一了
  const ap = buildAgentPersona(G, loadConfig(), '好刀啊');
  ok(/你是 QQ 群「999000901」里的「霄」/.test(ap), '★ agent 人设说她在群里叫「霄」（以前写的是 config 里的别名）', ap.split('\n')[0].slice(0, 60));
  ok(/可能有人喊你.*好刀啊/.test(ap), '同时告诉她"别人可能喊你好刀啊，那也是你"', ap.split('\n').filter((l) => l.includes('可能有人喊你'))[0] || '');
  ok(/爸爸（100000000）在这个群显示的名字是「好刀爸」/.test(ap) && /那是爸爸，不是你/.test(ap),
    '★ 爸爸在那个群的名字单独说，并写明"那是爸爸，不是你"（不跟她的名字混）', ap.split('\n').filter((l) => l.includes('那是爸爸'))[0] || '');
  ok(!/可能有人喊你[^\n]*好刀爸/.test(ap), '★ 不会把爸爸的名字列进"别人喊你"那一句里（以前会混）', '');
}

rmSync(TMP, { recursive: true, force: true });
console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
