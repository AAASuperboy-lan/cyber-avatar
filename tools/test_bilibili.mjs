// tools/test_bilibili.mjs —— 「给爸爸转发 B 站视频链接」离线自测（2026-09-26 爸爸要的能力）
// ─────────────────────────────────────────────────────────────────────────────
// 需求原话："我想让她给我转发B站视频链接。"
// 也就是：主人说一句"给我找个 XX 的视频" → 她要搜出**真链接**（标题+UP+时长+播放量+BV 链接），
// 搜不到就照实说搜不到（绝不编链接）。群友不能用这个工具（群聊白名单里没有）。
//
// 全程离线：所有网络调用都用假 fetch（喂固定 JSON），不联网、不碰真数据。
// 真接口能不能用另有在线自检：node tools/selftest_bilibili.mjs
import { bilibiliSearchVideos, parseSearchResponse, normalizeVideoItem, normalizeDuration, fmtPlay, formatVideoResults } from '../src/bilibili.js';
import { auditBiliLinks, biliLinkIds } from '../src/agent.js';

let pass = 0, fail = 0;
const ok = (cond, label, extra = '') => { if (cond) { pass++; console.log('  ✔ ' + label); } else { fail++; console.log('  ✘ ' + label + (extra ? '   ' + extra : '')); } };
const section = (t) => console.log('\n== ' + t + ' ==');

// B 站搜索接口的真实形状（字段名照抄线上返回：title 带 <em> 高亮、duration 是 "11:52" 字符串、play 是数字）
const SAMPLE = {
  code: 0,
  data: {
    result: [
      {
        type: 'video', aid: 117308542555694, bvid: 'BV1BqhB6nEdN',
        author: '原神', mid: 401742377, play: 2119568, video_review: 24000,
        title: '《原神》角色预告-<em class="keyword">沃雅妮莎</em>：此夜共沦', duration: '11:52',
        description: '向高天祈祷，再向远海寄托愁思。', pubdate: 1790049600,
      },
      {
        type: 'video', aid: 111, bvid: 'BV1xx411c7mD',
        author: '某UP', mid: 42, play: 980, video_review: 3,
        title: '【4K】<em class="keyword">原神</em>全成就攻略', duration: 712,
        description: '分P大合集', pubdate: 1790000000,
      },
      { type: 'video', bvid: '', aid: '', title: '没有 id 的脏数据', author: 'x' },
      {
        type: 'video', aid: 111, bvid: 'BV1xx411c7mD', author: '同一条又被推了一遍', play: 980,
        title: '（同 bvid 的重复项，应该被丢掉）', duration: '11:52',
      },
    ],
  },
};

section('① 解析真实返回（高亮标签 / 时长两种写法 / 脏数据）');
const parsed = parseSearchResponse(JSON.stringify(SAMPLE), { limit: 5 });
ok(parsed.length === 2, `去掉没链接的脏数据和同 bvid 的重复项后剩 ${parsed.length} 条`, JSON.stringify(parsed.map((x) => x.bvid)));
ok(parsed[0].title === '《原神》角色预告-沃雅妮莎：此夜共沦', 'title 里的 <em class="keyword"> 被清掉', parsed[0].title);
ok(parsed[0].url === 'https://www.bilibili.com/video/BV1BqhB6nEdN', 'BV 号拼成可点的真链接', parsed[0].url);
ok(parsed[0].duration === '11:52', '时长（"11:52"字符串）原样保留');
ok(parsed[1].duration === '11:52' && parsed[1].durationSec === 712, '时长（712 秒）被格式化成 11:52');
ok(parsed[0].play === '212.0万', '播放量按万展示', parsed[0].play);
ok(normalizeDuration('1:02:33').text === '1:02:33' && normalizeDuration('1:02:33').sec === 3753, '小时级时长也认');
ok(fmtPlay(100000000) === '1.0亿', '播放量过亿');
ok(normalizeVideoItem({ aid: '999' }).url === 'https://www.bilibili.com/video/av999', '只有 aid 时用 av 链接');

section('② 风控 / 异常要照实报错，绝不编链接');
const bad1 = (() => { try { parseSearchResponse('<html>412</html>'); return null; } catch (e) { return e.message; } })();
ok(!!bad1 && /风控|不是 JSON/.test(bad1), `风控页（HTML）→ 抛错：${bad1}`);
const bad2 = (() => { try { parseSearchResponse(JSON.stringify({ code: -412, message: '请求被拦截' })); return null; } catch (e) { return e.message; } })();
ok(!!bad2 && /-412/.test(bad2), `接口 code≠0 → 抛错：${bad2}`);

section('③ bilibiliSearchVideos：真搜索（假 fetch）');
let calledUrl = '';
const fakeFetch = async (u) => { calledUrl = String(u); return { ok: true, status: 200, text: async () => JSON.stringify(SAMPLE) }; };
const r1 = await bilibiliSearchVideos('原神', { limit: 2, fetchImpl: fakeFetch });
ok(r1.ok && r1.results.length === 2, '搜到 2 条', JSON.stringify(r1.results?.length));
ok(r1.via === 'bilibili-api', '走的是 B 站搜索接口');
ok(/search_type=video/.test(calledUrl) && /keyword=%E5%8E%9F%E7%A5%9E/.test(calledUrl), '请求带 search_type=video 和 URL 编码的关键词');
ok(/page_size=2/.test(calledUrl), 'limit 透传成 page_size');
const r2 = await bilibiliSearchVideos('原神', { limit: 3, order: '最多播放', fetchImpl: fakeFetch });
ok(/order=click/.test(calledUrl), '「最多播放」→ order=click', calledUrl);
const r3 = await bilibiliSearchVideos('', { fetchImpl: fakeFetch });
ok(!r3.ok && /关键词/.test(r3.error), '空关键词直接报错，不发请求');
const r4 = await bilibiliSearchVideos('原神', { fetchImpl: async () => ({ ok: false, status: 412, text: async () => 'blocked' }) });
ok(!r4.ok && r4.error.includes('412'), `HTTP 412 → ok=false 且 error 带 412（${r4.error}）`);
ok(r4.searchUrl.includes('search.bilibili.com'), '失败时给出搜索页链接（让主人能自己点）');

section('④ 输出格式：一条一行、带真链接');
const text = formatVideoResults(parsed, { keyword: '原神' });
console.log(text);
ok(text.includes('https://www.bilibili.com/video/BV1BqhB6nEdN'), '格式化结果里有真链接');
ok(text.includes('原神') && text.includes('11:52'), '带 UP 主和时长');
ok(formatVideoResults([]) === '', '没结果时返回空串（调用方走"搜不到"分支）');

section('⑤ 编出来的链接必须删掉（线上真发生过）');
const toolOut = 'B 站搜「小提琴 卡农」找到 2 条：\n1. 【石川绫子】D大调卡农\n   UP：石川绫子 · 4:23 · 播放 34.5万\n   https://www.bilibili.com/video/BV1gu4y1V7dD\n2. 卡农小提琴独奏版\n   https://www.bilibili.com/video/BV16S4y177v5';
const hallucinated = '找到啦，小提琴版卡农这几条：\n\n1. 【石川绫子】D大调卡农 https://www.bilibili.com/video/BV1gu4y1V7dD\n'
  + '2. 卡农小提琴独奏版 https://www.bilibili.com/video/BV16S4y177v5\n'
  + '3. 《卡农》保姆级教程 https://www.bilibili.com/video/av36238';   // ← 真事故：这条是模型编的
const audited = auditBiliLinks({ results: [toolOut], reply: hallucinated });
console.log('  清理后：\n' + audited.reply);
ok(audited.suspicious === true, '识别出"回复里有工具没给过的链接"');
ok(audited.removed.includes('av36238'), '编出来的 av36238 被抓出来', JSON.stringify(audited.removed));
ok(!audited.reply.includes('av36238'), '★ 编的链接从回复里没了');
ok(audited.reply.includes('BV1gu4y1V7dD') && audited.reply.includes('BV16S4y177v5'), '两条真链接原样保留');
const clean = auditBiliLinks({ results: [toolOut], reply: '这两条给你：\nhttps://www.bilibili.com/video/BV1gu4y1V7dD' });
ok(clean.suspicious === false && clean.reply === '这两条给你：\nhttps://www.bilibili.com/video/BV1gu4y1V7dD', '全是真链接时不动它');
const fakeOnly = auditBiliLinks({ results: [toolOut], reply: '找到啦：\n1. 假的 https://www.bilibili.com/video/av99999' });
ok(!fakeOnly.reply.includes('av99999') && /BV1gu4y1V7dD/.test(fakeOnly.reply), '整条回复都是编的 → 直接换成工具原文（真链接）');
ok(biliLinkIds('看这个 bilibili.com/video/BV1gu4y1V7dD 和 BV16S4y177v5').size === 2, 'BV 号识别（带不带链接都行）');

section('⑥ 权限：群友不能用');
const { toolSchemas, groupToolNames, execTool } = await import('../src/agent.js');
const all = toolSchemas({}).map((t) => t.function.name);
ok(all.includes('bilibili_search'), '主人通道的工具清单里有 bilibili_search');
ok(all.includes('bilibili_live'), '原来的 bilibili_live 还在（重构没弄丢）');
ok(all.includes('qq_send_private'), '有"私聊发给爸爸"的工具（群里说"发我私聊"才办得到）');
ok(![...groupToolNames({})].includes('bilibili_search'), '★ 群聊白名单里没有它（群友搜不了）');
// execTool 会读 cfg.napcat.self_id / features 之类，给个最小可用的假配置（别用真 config，避免副作用）
const fakeCfg = { napcat: { self_id: '100000001' }, owner_qq: '100000001', target_qq: '100000000', master_qq: '100000000', features: {}, pc: { enabled: false }, agent: {}, groups: {} };
const refused = String(await execTool('bilibili_search', { keyword: '原神' }, { bot: { transport: { async call() { return {}; } } }, cfg: fakeCfg, gid: '999', nick: '霄', who: 'group', evt: {} }));
ok(/做不了|只有爸爸/.test(refused), `群友硬调被拒：「${refused.slice(0, 30)}」`);

section('⑦ 私聊转发：只发给爸爸，带回执');
const calls = [];
const fakeBot = { transport: { async call(name, params) { calls.push({ name, params }); return { status: 'ok', retcode: 0, data: { message_id: 12345 } }; } } };
const out = String(await execTool('qq_send_private', { text: '你要的链接：https://www.bilibili.com/video/BV1gu4y1V7dD' },
  { bot: fakeBot, cfg: fakeCfg, gid: '999', nick: '霄', who: 'master', evt: {} }));
console.log('  → ' + out.replace(/\n/g, ' | '));
ok(calls.length === 1 && calls[0].name === 'send_private_msg', '真的调了 send_private_msg');
ok(String(calls[0].params.user_id) === '100000000', '★ 只发给爸爸（100000000），发给别人一律不行');
// 2026-10-12 改口径：onebot.js 只把 data.data 解包还回来（成功时根本没有 retcode 字段），
// 所以"发送成功"的凭据是 **message_id**，不是 retcode —— 老断言盯着 retcode=0 是错的（而且它正是
// 上次"一边私聊成功一边报接口错误"那个 bug 的根源）。现在断言回执里带 message_id=12345。
ok(/message_id=12345/.test(out), '回执里带发送凭据 message_id（不是只说"已私聊"）');
ok(out.includes('BV1gu4y1V7dD'), '链接原样带过去');
const failOut = String(await execTool('qq_send_private', { text: 'x' },
  { bot: { transport: { async call() { return { status: 'failed', retcode: 100 } } } }, cfg: fakeCfg, gid: '999', nick: '霄', who: 'master', evt: {} }));
ok(/没发出去|失败/.test(failOut) && /retcode|接口返回/.test(failOut), `发失败照实说：「${failOut.slice(0, 40)}」`);
const noText = String(await execTool('qq_send_private', {}, { bot: fakeBot, cfg: fakeCfg, gid: '999', nick: '霄', who: 'master', evt: {} }));
ok(/内容为空/.test(noText), '空内容不发');
ok(![...groupToolNames({})].includes('qq_send_private'), '★ 群聊白名单里也没有 qq_send_private（群友不能让她私聊发东西）');

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
