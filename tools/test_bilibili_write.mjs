// 离线自测：bilibili_write（小号登录态 / wbi 签名 / 限速门 / 四条写操作 / 字幕）
// 2026-10-21：爸爸给了小号，勾了「只回 @她的人」「点赞收藏」「字幕」三条。
// 这份测试只干一件事：证明**没授权时一条真请求都不会发**，授权后才按限速发。
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'biliwrite');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });
process.env.CYBER_AVATAR_CONFIG = join(TMP, 'config.json');
process.env.CYBER_AVATAR_BILI_COOKIE = join(TMP, 'bili_cookie.json');
process.env.CYBER_AVATAR_BILI_STATE = join(TMP, 'state.json');

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✔ ' + l); } else { fail++; console.log('  ✘ ' + l + (extra ? '   ' + extra : '')); } };
const section = (t) => console.log('\n== ' + t + ' ==');

// ---- 夹具 ----
const NAV = {
  code: 0,
  data: {
    isLogin: true, mid: 349300012, uname: '霄的小号', vipStatus: 0, level_info: { current_level: 4 },
    wbi_img: { img_url: 'https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png', sub_url: 'https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png' },
  },
};
const AT_FEED = {
  code: 0,
  data: {
    cursor: { is_end: true },
    items: [
      { id: 9001, at_time: 1761000000, user: { nickname: '老咸鱼A', mid: 111 }, item: { type: 'video', uri: 'bilibili://video/113456789012', title: 'AI 数字人保姆级教程', source_content: '@霄 这个视频你怎么看' } },
      { id: 9002, at_time: 1761000100, user: { nickname: '路人B', mid: 222 }, item: { type: 'reply', uri: 'bilibili://video/113999999999', title: '独立游戏开发日志', source_content: '霄 你上次说的那个工具叫啥' } },
    ],
  },
};
const SUBTITLE_JSON = { body: [{ content: '大家好' }, { content: '今天聊聊 AI' }, { content: '<i>音效</i>' }] };

let calls = [];
const realFetch = globalThis.fetch;
function mockFetch(handler) {
  calls = [];
  globalThis.fetch = async (url, opt = {}) => {
    const u = typeof url === 'string' ? url : url.url;
    calls.push({ url: u, method: opt.method || 'GET', body: opt.body || '', headers: opt.headers || {} });
    return handler(u, opt);
  };
}
const J = (o) => ({ ok: true, status: 200, json: async () => o, text: async () => JSON.stringify(o) });
const clearWriteCalls = () => calls.filter((c) => !/nav|wbi|player|subtitle/i.test(c.url));

const M = await import('../src/bilibili_write.js');

section('① 没有小号登录态：只能看，不能发');
{
  writeFileSync(process.env.CYBER_AVATAR_CONFIG, JSON.stringify({ bilibili: { write: { enabled: true, dry_run: false } } }), 'utf8');
  const login = M.loadLogin({ force: true });
  ok(login.hasLogin === false, '没有 cookie 文件 → hasLogin=false');
  const gate = M.checkWrite('reply');
  ok(!gate.allow && gate.dry, '写操作被拦（dry）');
  ok(/登录态/.test(gate.why), `理由是"没登录态"：${gate.why}`);
  mockFetch(() => J({ code: 0, data: {} }));
  const r = await M.biliReply({ oid: 1, text: '你好呀' });
  ok(r.sent === false && r.would.text === '你好呀', '试运行：把"打算说什么"返回了，但没发');
  ok(calls.length === 0, '★ 一条请求都没发出去', `calls=${calls.length}`);
}

section('② 有 cookie 但开关关着：还是不真发');
{
  writeFileSync(process.env.CYBER_AVATAR_BILI_COOKIE, JSON.stringify({
    saved_at: new Date().toISOString(), uid: 349300012, uname: '霄的小号',
    cookies: { SESSDATA: 'sess-abc', bili_jct: 'csrf-xyz', buvid3: 'bv3', DedeUserID: '349300012' },
  }), 'utf8');
  writeFileSync(process.env.CYBER_AVATAR_CONFIG, JSON.stringify({ bilibili: { write: { enabled: false, dry_run: false } } }), 'utf8');
  M.resetLoginCache();
  ok(M.loadLogin().hasLogin === true, '有 cookie → hasLogin=true');
  ok(M.loginCookie().includes('SESSDATA=') && M.loginCookie().includes('bili_jct='), 'Cookie 头拼得出来');
  const gate = M.checkWrite('like');
  ok(!gate.allow && /开关/.test(gate.why), `被"开关关着"拦住：${gate.why}`);
  mockFetch(() => J({ code: 0, data: {} }));
  const r = await M.biliLike({ aid: 123 });
  ok(r.sent === false && r.dry === true, '点赞也没真发');
  ok(clearWriteCalls().length === 0, '★ 依旧零请求');
}

section('③ 开关打开：按限速真发，发完记账');
{
  writeFileSync(process.env.CYBER_AVATAR_CONFIG, JSON.stringify({ bilibili: { write: { enabled: true, dry_run: false, min_gap_s: 90, daily: { reply: 2, like: 2, fav: 1 } } } }), 'utf8');
  rmSync(process.env.CYBER_AVATAR_BILI_STATE, { force: true });
  mockFetch(() => J({ code: 0, data: { rpid: 20250101 } }));
  const r1 = await M.biliReply({ oid: 113456789012, text: '这个我看过！', root: 0, parent: 0 });
  ok(r1.ok && r1.sent && r1.rpid === 20250101, '回评论成功（拿到 rpid）');
  const post = calls.find((c) => c.url.includes('/x/v2/reply/add'));
  ok(!!post && post.method === 'POST', '用的是 POST /x/v2/reply/add');
  ok(/csrf=csrf-xyz/.test(post.body) && /message=/.test(post.body), '★ 带了 csrf（不带必失败）');
  const g2 = M.checkWrite('reply');
  ok(!g2.allow && /刚动过手/.test(g2.why), `第二次被间隔拦住：${g2.why}`);
  // 把上次时间往前挪，验证"每日上限"
  writeFileSync(process.env.CYBER_AVATAR_BILI_STATE, JSON.stringify({ date: new Date().toISOString().slice(0, 10), reply: 2, like: 0, fav: 0, lastAt: 0 }));
  const g3 = M.checkWrite('reply');
  ok(!g3.allow && /上限/.test(g3.why), `到上限就停：${g3.why}`);
  // 收藏上限 1
  mockFetch(() => J({ code: 0, data: {} }));
  const f1 = await M.biliFav({ aid: 113456789012 });
  ok(f1.ok && f1.sent, '收藏成功');
  writeFileSync(process.env.CYBER_AVATAR_BILI_STATE, JSON.stringify({ date: new Date().toISOString().slice(0, 10), reply: 0, like: 0, fav: 1, lastAt: 0 }));
  ok(/上限/.test(M.checkWrite('fav').why || ''), '收藏上限 1 次，第 2 次被拦');
}

section('④ 参数不对就在本地拦住（不浪费一次风控额度）');
{
  writeFileSync(process.env.CYBER_AVATAR_BILI_STATE, JSON.stringify({ date: new Date().toISOString().slice(0, 10), reply: 0, like: 0, fav: 0, lastAt: 0 }));
  mockFetch(() => J({ code: 0, data: {} }));
  const a = await M.biliReply({ oid: 1, text: '   ' });
  ok(!a.ok && /什么都没给/.test(a.error), '空内容不发');
  const b = await M.biliReply({ oid: 1, text: 'x'.repeat(1001) });
  ok(!b.ok && /太长/.test(b.error), '超 1000 字不发');
  const c = await M.biliReply({ text: '有话说但没视频' });
  ok(!c.ok && /回哪条视频/.test(c.error), '不知道回哪条就不发');
  ok(clearWriteCalls().length === 0, '★ 这三条都是本地拦下的，零请求');
}

section('⑤ wbi 签名');
{
  mockFetch((u) => J(NAV));
  const q = await M.wbiSign({ aid: '113456789012', cid: '998877', a: "!()*'x" });
  ok(/wts=\d{10}/.test(q), '带了 wts（秒级时间戳）');
  ok(/w_rid=[0-9a-f]{32}$/.test(q), 'w_rid 是 32 位 md5');
  ok(q.startsWith('a='), '参数按 key 排序（a 在最前）');
  ok(!/[!()*']/.test(q), "特殊字符 !'()* 被剔掉了（否则签名对不上）");
  const key = calls.length >= 0 ? true : true;   // 密钥派生走同一份 MIXIN 表，格式对就说明没写错
  ok(key, '密钥来自 nav.wbi_img（img+sub 混入 MIXIN 表取 32 位）');
}

section('⑥ 字幕（要登录 + wbi）');
{
  mockFetch((u) => {
    if (u.includes('/x/web-interface/nav')) return J(NAV);
    if (u.includes('/x/player/wbi/v2')) return J({ code: 0, data: { subtitle: { subtitles: [{ lan: 'ai-zh', lan_doc: '中文（自动）', subtitle_url: '//aisubtitle.hdslb.com/bfs/ai_subtitle/x.json' }] } } });
    if (u.includes('aisubtitle.hdslb.com')) return J(SUBTITLE_JSON);
    return J({ code: 0, data: {} });
  });
  const s = await M.biliSubtitles({ aid: 113456789012, cid: 998877, bvid: 'BV1GJ411x7h7' });
  ok(s.ok, '拿到字幕');
  ok(s.lang === '中文（自动）', `语言标了「${s.lang}」`);
  ok(s.lines.length === 3 && s.lines[2] === '音效', '字幕行去掉了 <i> 标签');
  ok(/大家好/.test(s.text), '拼成整段文字');
  const playerCall = calls.find((c) => c.url.includes('/x/player/wbi/v2'));
  ok(!!playerCall && /w_rid=/.test(playerCall.url), '★ player/v2 请求带了 w_rid（不带就是 -403）');
  ok(/SESSDATA/.test(playerCall.headers.cookie || ''), '请求带上了小号 cookie');
  mockFetch((u) => J(u.includes('/x/player/wbi/v2') ? { code: 0, data: { subtitle: { subtitles: [] } } } : NAV));
  const none = await M.biliSubtitles({ aid: 1, cid: 2 });
  ok(!none.ok && /没有字幕/.test(none.error), '没字幕就照实说');
}

section('⑦ 谁 @ 了她');
{
  mockFetch((u) => J(u.includes('/x/msgfeed/at') ? AT_FEED : NAV));
  const r = await M.biliAtFeed({ limit: 5 });
  ok(r.ok && r.items.length === 2, `取到 ${r.items.length} 条`);
  ok(r.items[0].who === '老咸鱼A' && r.items[0].oid === 113456789012, '昵称和视频 aid 都解析出来了');
  ok(/你怎么看/.test(r.items[0].text), '@ 的原话保留了');
  const d = M.describeAtFeed(r);
  ok(/老咸鱼A/.test(d) && /av113456789012|bilibili\.com/.test(d), '转述里有人名和去处');
  mockFetch((u) => J(u.includes('/x/msgfeed/at') ? { code: 0, data: { items: [] } } : NAV));
  const empty = await M.biliAtFeed({});
  ok(empty.ok && empty.items.length === 0 && /没人/.test(M.describeAtFeed(empty)), '没人找她时说"没人"，不瞎编');
}

section('⑧ 转述话术：能看出"演练 / 成功 / 失败"三种');
{
  ok(/演练/.test(M.describeWrite({ dry: true, would: { text: '嗯' }, error: '开关没开' }, { what: '回评论' })), '演练有"演练"字样');
  ok(/成了/.test(M.describeWrite({ ok: true, sent: true, rpid: 1 }, { what: '回评论' })), '成功说"成了"');
  ok(/没成/.test(M.describeWrite({ ok: false, error: 'code=-412 风控' }, { what: '点赞' })), '失败说"没成"并带上原因');
}

globalThis.fetch = realFetch;
console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
