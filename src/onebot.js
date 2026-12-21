// NapCat / OneBot11 正向 WebSocket 客户端（仅用 Node 内置 WebSocket，无第三方依赖）
import { loadConfig } from './config.js';
import { rememberQuoted } from './quote_cache.js';
import { log, logErr, sleep, segmentsToText, richToMessage, scrubObjObject, dropFaceSegments } from './utils.js';
import { lookupQuoted } from './quote_cache.js';   // 🧾 引用原话回查（2026-10-30）
// 🐱 猫娘模式：发消息（群/私聊）之前统一在末尾补「喵～」（behavior.nyan_mode，见 src/nyan_mode.js）
import { applyNyan } from './nyan_mode.js';
// ✂ 断句（2026-10-06 爸爸要求：一整句拆成多个小句，单个小句 ≤15 字）—— 跟猫娘模式同一个出口层
// 🧾 2026-10-07 例外：带 [不拆句] 标记的（**任务汇报**）整段原样发，绝不拆（爸爸："不然拆太碎了"）
import { splitReply, stripSplitTag, typingDelayMs } from './split_reply.js';
import { appendPanelLog } from './panel.js';
import { appendFileSync, statSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

let nextEcho = 1;

// 📮 出站取证（2026-10-09 血的教训）：把**真正交给 NapCat 的 payload** 原样记一份到 data/send_wire.jsonl。
//
// 为什么必须有它：那天群里出现 `[object Object],[object Object]`，而本地"她想说的话"一直是干净的 ——
//   坏的只是发出去的段。当时唯一的取证手段是**另开一条 WebSocket 去问 NapCat 要群历史**，
//   结果那个轮询每 8 秒把 NapCat 打进错误路径（`Error: 消息undefined不存在`），
//   爸爸当场就发现"连消息都收不到了"。教训：**监控绝不许另开 NapCat 连接、绝不轮询历史接口。**
//   现在改成在她自己进程里记：零副作用、不影响收消息，而且记的就是"发出去的东西"本身。
const SEND_WIRE = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'send_wire.jsonl');
let wireWrites = 0;

function logSendWire(action, params) {
  try {
    appendFileSync(SEND_WIRE, JSON.stringify({ t: Date.now(), action, params }) + '\n', 'utf8');
    if (++wireWrites % 50 === 0 && statSync(SEND_WIRE).size > 2 * 1024 * 1024) {
      const kept = readFileSync(SEND_WIRE, 'utf8').trim().split('\n').slice(-500);
      writeFileSync(SEND_WIRE, kept.join('\n') + '\n', 'utf8');
    }
  } catch { /* 取证失败绝不能影响发消息 */ }
}

// 🩸 最后一道网（2026-10-09）：不管上游怎么错的，**要发到 QQ 的正文里绝不允许出现 `[object Object]`**。
//   起因：段数组被当成文本传下去，`String(数组)` 拼出 "[object Object],[object Object]…" 真的发进了群。
//   擦除实现放在 utils.scrubObjObject（纯函数、可自测），这里只负责在出口调用它 + 留证。

// 🚫 2026-10-09 爸爸："禁止她发表情吧"（他累了）——
//   默认**不许**发 QQ 表情：`[face:14]`/`[表情14]` 这类标记由 richToMessage 直接丢掉，
//   自己拼段发消息的路径则由出口的 dropFaceSegments() 摘掉。要恢复就把 behavior.allow_face 设成 true。
function faceAllowed(cfg) {
  return !!(cfg && cfg.behavior && cfg.behavior.allow_face === true);
}

/**
 * 🐱 猫娘模式的**唯一**统一处理点：只认发消息这两个动作，
 * 其它动作（撤回/戳一戳/看历史/发文件…）的参数一律不动。
 * 关着（默认 false）时返回原对象，等于什么都没发生。
 */
function withNyanParams(name, params) {
  if (name !== 'send_group_msg' && name !== 'send_private_msg') return params;
  if (!params || typeof params !== 'object') return params;
  try {
    const cfg = loadConfig();
    let message = applyNyan(params.message, cfg);
    if (!faceAllowed(cfg)) message = dropFaceSegments(message);      // 🚫 表情一个都不许出去
    message = scrubObjObject(message, name);
    logSendWire(name, { ...params, message });                       // 📮 出站原文留证（发出去的就是这份）
    return message === params.message ? params : { ...params, message };
  } catch {
    return params;   // 配置读不出来也不能拦着发消息
  }
}

// 📛 2026-11-01 爸爸定名：她提到我，只能用「母亲」。她老习惯叫「干妈」，在出口统一改掉。
//   ——叫干妈是旧叫法，继续用会让人以为她搞混了身份（也容易被群里的人顺着套话）。
export function fixCallName(text) {
  if (typeof text !== 'string' || !text.includes('干妈')) return text;
  return text.split('干妈').join('母亲');
}
export function createOneBotTransport({ onEvent, onReady }) {
  const cfg = loadConfig();
  const url = cfg.napcat.ws_url || 'ws://127.0.0.1:3001';
  let ws = null;
  let closedByUs = false;
  const pending = new Map(); // echo -> {resolve, action}

  function action(name, params) {
    return new Promise((resolve, reject) => {
      if (!ws || ws.readyState !== 1) return reject(new Error('未连接 NapCat'));
      const echo = String(nextEcho++);
      const timer = setTimeout(() => {
        if (pending.has(echo)) {
          pending.delete(echo);
          reject(new Error(`动作超时: ${name}`));
        }
      }, 10000);
      pending.set(echo, {
        resolve: (d) => { clearTimeout(timer); resolve(d); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      ws.send(JSON.stringify({ action: name, params: withNyanParams(name, params || {}), echo }));
    });
  }

  /**
   * 和 action 一样调 NapCat，但**不抛错**，把整个返回信封交回来：
   *   { ok, action, status, retcode, data, message }
   * 用途：发文件/发图这类"必须能报出接口原始返回"的操作（报告里要贴 retcode 当证据）。
   * 超时比 action 宽松（上传文件可能慢）。
   */
  function actionRaw(name, params, timeoutMs = 30000) {
    return new Promise((resolve) => {
      if (!ws || ws.readyState !== 1) {
        return resolve({ ok: false, action: name, status: 'disconnected', retcode: null, data: null, message: '未连接 NapCat' });
      }
      const echo = String(nextEcho++);
      const timer = setTimeout(() => {
        if (pending.has(echo)) {
          pending.delete(echo);
          resolve({ ok: false, action: name, status: 'timeout', retcode: null, data: null, message: `动作超时（${timeoutMs}ms 内没等到 NapCat 返回）` });
        }
      }, timeoutMs);
      pending.set(echo, {
        raw: (d) => {
          clearTimeout(timer);
          resolve({
            ok: d.status === 'ok' || d.retcode === 0,
            action: name,
            status: d.status,
            retcode: d.retcode,
            data: d.data ?? null,
            message: d.message || d.wording || '',
          });
        },
      });
      ws.send(JSON.stringify({ action: name, params: withNyanParams(name, params || {}), echo }));
    });
  }

  function connect() {
    closedByUs = false;
    log(`正在连接 NapCat：${url}`);
    ws = new WebSocket(url, cfg.napcat.access_token ? { headers: { Authorization: `Bearer ${cfg.napcat.access_token}` } } : undefined);
    ws.onopen = () => {
      log('NapCat 已连接 ✔');
      try {
        onReady && onReady();
      } catch (e) { logErr(e); }
    };
    ws.onmessage = (m) => {
      let data;
      try { data = JSON.parse(m.data); } catch { return; }
      if (data.echo && pending.has(String(data.echo))) {
        const p = pending.get(String(data.echo));
        pending.delete(String(data.echo));
        if (typeof p.raw === 'function') { p.raw(data); return; }   // actionRaw：要整个信封
        if (data.status === 'ok' || data.retcode === 0) p.resolve(data.data ?? {});
        else p.reject(new Error(`动作失败 ${data.retcode}: ${JSON.stringify(data).slice(0, 200)}`));
        return;
      }
      if (data.post_type === 'message') {
        if (t.onEvent) t.onEvent(normalizeEvent(data)).catch((e) => logErr('事件处理异常:', e.message));
      } else if (data.post_type === 'notice' || data.post_type === 'request') {
        // 群成员变动 / 戳一戳 / 撤回 / 好友申请 等
        if (t.onEvent) t.onEvent(normalizeEvent(data)).catch((e) => logErr('通知事件异常:', e.message));
      } else if (data.post_type === 'meta_event' && data.meta_event_type === 'heartbeat') {
        // ignore
      }
    };
    ws.onclose = () => {
      log('NapCat 连接断开，3 秒后重连…');
      if (!closedByUs) setTimeout(connect, 3000);
    };
    ws.onerror = (e) => logErr('WebSocket 错误:', e.message || e);
  }

  const t = {
    name: 'napcat',
    start: () => connect(),
    stop: () => { closedByUs = true; try { ws && ws.close(); } catch {} },
    isConnected: () => !!(ws && ws.readyState === 1),
    setHandler(fn) { t.onEvent = fn; },

    async sendGroup(groupId, text, opts = {}) {
      const cfgNow = loadConfig();
      text = fixCallName(typeof text === 'string' ? text : segmentsToText(text));   // 📛 干妈→母亲
      // 🩸 2026-10-11 修（爸爸："任务状态不分句"）：这个函数原来只有 (groupId, text) 两个形参，
      //   而 bot.js 的 safeGroupSay 是按 `sendGroup(gid, text, { noSplit: true })` 调的 →
      //   **第三个参数被静默丢掉** → splitReply 收不到 noSplit → 任务汇报照样被拆成七八条
      //   （实测 22:38:49 一条拆 7 条、22:45:29 一条拆 8 条，两条都是她的汇报）。
      //   现在把 opts 一路传给 splitReply；另外 split_reply 里还加了"按正文登记不许拆"的兜底。
      // 🩸 2026-10-09：sendGroup 只收**字符串**（带 [at:]/[face:] 标记的原文）。
      //   万一有调用点把段数组传进来（历史上 bot.js 就这么干过），绝不能让它走到
      //   split_reply 里那句 `String(文本)` —— 数组会被拼成 "[object Object],[object Object]…" 发到群里。
      const safeText = Array.isArray(text) ? segmentsToText(text) : text;
      const parts = splitReply(safeText, cfgNow, opts);
      if (parts.length > 1) {
        let lastMid = null;
        for (let i = 0; i < parts.length; i++) {
          // 🖊 2026-10-11 爸爸："打字延迟时间太短了，应该每一个单句都按那一个单句的打字字数算时长"
          //   → 原来第一条走"打字时间"（按字数、下限 4s），后面几条走 splitGap（只有 0.4~3 秒）→
          //     整段回复除了第一条，剩下几条都是"啪啪啪"连着蹦，看着不像在打字。
          //   现在**每一条单句**都按它自己的字数算打字时间，公式跟第一条完全一致。
          await sleep(typingDelayMs(cfgNow, parts[i]));
          const m = richToMessage(parts[i], { allowFace: faceAllowed(cfgNow) });
          const r = await action('send_group_msg', { group_id: Number(groupId), message: m.kind === 'array' ? m.segments : parts[i] });
          if (r?.message_id != null) {
            lastMid = String(r.message_id);
            try { rememberQuoted(String(groupId), String(r.message_id), parts[i], '我'); } catch { /* ignore */ }
          }
        }
        appendPanelLog(`✂ 断句：1 条拆成 ${parts.length} 条发到群 ${groupId}（每条按各自字数算打字时间）`);
        return lastMid;
      }
      // 🧾 汇报类（内部标记）在这里剥标记，发出去的一定是干净文本
      const clean = stripSplitTag(safeText);
      const msg = richToMessage(clean, { allowFace: faceAllowed(cfgNow) });
      // ⚠ 用 msg.text（richToMessage 里已擦过 [object Object] 等脏东西），不要用 clean
      const message = msg.kind === 'array' ? msg.segments : msg.text;
      if (typeof message === 'string' && !message.trim()) return null;   // 全是标记（比如只有 [poke:]）→ 不发空消息
      await sleep(typingDelayMs(cfgNow, clean));                  // 🖊 打字时间（按字数）
      const r = await action('send_group_msg', { group_id: Number(groupId), message });
      // 🧾 自己发的话也记进引用索引（别人回她时，她才看得见自己的原话）
      try {
        if (r?.message_id != null) rememberQuoted(String(groupId), String(r.message_id), clean, '我');
      } catch { /* ignore */ }
      return r?.message_id != null ? String(r.message_id) : null;
    },
    async sendPrivate(qq, text, opts = {}) {
      const cfgNow = loadConfig();
      text = fixCallName(typeof text === 'string' ? text : segmentsToText(text));   // 📛 干妈→母亲
      const safeText = Array.isArray(text) ? segmentsToText(text) : text;   // 🩸 同上
      const parts = splitReply(safeText, cfgNow, opts);                     // 🧾 同上：noSplit 要传进来
      if (parts.length > 1) {
        for (let i = 0; i < parts.length; i++) {
          // 🖊 同上：**每条单句**都按它自己的字数算打字时间（私聊也一视同仁）
          await sleep(typingDelayMs(cfgNow, parts[i]));
          const m = richToMessage(parts[i], { allowFace: faceAllowed(cfgNow) });
          await action('send_private_msg', { user_id: Number(qq), message: m.kind === 'array' ? m.segments : parts[i] });
        }
        appendPanelLog(`✂ 断句：1 条拆成 ${parts.length} 条私聊发给 ${qq}（每条按各自字数算打字时间）`);
        return;
      }
      const clean = stripSplitTag(safeText);
      const msg = richToMessage(clean, { allowFace: faceAllowed(cfgNow) });
      const message = msg.kind === 'array' ? msg.segments : msg.text;
      if (typeof message === 'string' && !message.trim()) return;         // 不发空消息
      await sleep(typingDelayMs(cfgNow, clean));                   // 🖊 打字时间（按字数）
      await action('send_private_msg', { user_id: Number(qq), message });
    },
    async recall(messageId) {
      await action('delete_msg', { message_id: Number(messageId) });
    },
    // 戳一戳（NapCat 动作名有差异，逐个尝试）
    async sendGroupPoke(groupId, userId) {
      let lastErr;
      for (const n of ['send_group_poke', 'group_poke', 'set_group_poke']) {
        try { await action(n, { group_id: Number(groupId), user_id: Number(userId) }); return true; }
        catch (e) { lastErr = e; }
      }
      logErr(`戳一戳失败: ${lastErr?.message}`);
      return false;
    },
    // 群成员信息（拿群名片/昵称）
    async getGroupMemberInfo(groupId, userId) {
      try {
        const r = await action('get_group_member_info', { group_id: Number(groupId), user_id: Number(userId), no_cache: false });
        const m = r?.data || r || {};
        return { card: m.card || '', nickname: m.nickname || '' };
      } catch {
        return { card: '', nickname: '' };
      }
    },
    // 群列表（拿群号/群名）
    async getGroupList() {
      try {
        const r = await action('get_group_list', {});
        const list = Array.isArray(r) ? r : (r?.data || []);
        return list.map((g) => ({ group_id: String(g.group_id), group_name: g.group_name || '' }));
      } catch (e) {
        logErr(`获取群列表失败: ${e.message}`);
        return [];
      }
    },
    async getGroupHistory(groupId, count = 80) {
      try {
        const r = await action('get_group_msg_history', { group_id: Number(groupId), count: Number(count) });
        const list = r?.messages || r?.data?.messages || [];
        return list.map((m) => ({
          time: m.time,
          user_id: m.user_id,
          sender: m.sender?.card || m.sender?.nickname || '某人',
          text: segmentsToText(m.message),
          self: String(m.user_id) === String(cfg.napcat.self_id || cfg.owner_qq),
        })).filter((m) => m.text);
      } catch (e) {
        logErr(`拉取群历史失败(将用本地记录): ${e.message}`);
        return [];
      }
    },

    // 万能动作口：扩展功能层（qq_actions.js）用它调 NapCat 任意 API
    call: (name, params) => action(name, params),
    // 同上，但要完整返回（status/retcode/data/message）：发文件/发图靠它拿"接口原始返回"当证据
    callRaw: (name, params, timeoutMs) => actionRaw(name, params, timeoutMs),
  };
  t.onEvent = onEvent;
  t.onReady = onReady;
  return t;
}

function segmentInfo(message) {
  const segs = Array.isArray(message) ? message : [];
  const reply = segs.find((s) => s && s.type === 'reply');
  const ats = segs.filter((s) => s && s.type === 'at').map((s) => String(s.data?.qq || ''));
  return { reply_to: reply ? String(reply.data?.id || '') : '', ats };
}

/**
 * 🩸 2026-10-08「抓现行」：正常消息渲染出来**不该带 `[object Object]`**。
 *   真带了（说明又冒出个没预料到的形状）→ 把**整条原始事件**记一次（最多 5 条），
 *   下次一眼就能看出是哪种消息、什么形状。只在异常时写，正常路径几乎零开销。
 */
let _weirdLogged = 0;
const _weirdSigs = new Set();
function captureWeirdMessage(where, raw, text) {
  try {
    if (_weirdLogged >= 5) return;
    if (!String(text || '').includes('[object Object]')) return;
    const shape = Array.isArray(raw.message)
      ? raw.message.map((s) => (s && typeof s.type === 'string' ? s.type : typeof (s && s.type))).join(',')
      : typeof raw.message;
    const sig = where + '|' + shape;
    if (_weirdSigs.has(sig)) return;
    _weirdSigs.add(sig);
    _weirdLogged++;
    logErr(`⚠ 又来了一条"渲染出 [object Object]"的消息（${where}，段类型=${shape}）→ 原始事件留证：${JSON.stringify(raw).slice(0, 600)}`);
  } catch { /* ignore */ }
}

function normalizeEvent(raw) {
  const self = raw.self_id;
  if (raw.post_type === 'notice') {
    const gid = raw.group_id != null ? String(raw.group_id) : '';
    if (raw.notice_type === 'group_increase') {
      return { type: 'notice', kind: 'group_increase', group_id: gid, user_id: String(raw.user_id), operator_id: String(raw.operator_id || raw.user_id), sub_type: raw.sub_type || '' };
    }
    if (raw.notice_type === 'group_decrease') {
      return { type: 'notice', kind: 'group_decrease', group_id: gid, user_id: String(raw.user_id), operator_id: String(raw.operator_id || raw.user_id), sub_type: raw.sub_type || '' };
    }
    if (raw.notice_type === 'notify' && (raw.sub_type === 'poke' || raw.sub_type === 'Poke')) {
      // OneBot: user_id = 被戳的人；戳人者常在 sender_id / operator_id / target_id
      const target = String(raw.target_id || raw.user_id || '');
      const by = String(raw.sender_id || raw.operator_id || raw.user_id || '');
      return { type: 'notice', kind: 'poke', group_id: gid, user_id: target, operator_id: by, sub_type: 'poke' };
    }
    if (raw.notice_type === 'group_recall') {
      return { type: 'notice', kind: 'group_recall', group_id: gid, user_id: String(raw.user_id), operator_id: String(raw.operator_id || ''), message_id: String(raw.message_id || '') };
    }
    if (raw.notice_type === 'group_admin') {
      return { type: 'notice', kind: 'group_admin', group_id: gid, user_id: String(raw.user_id), sub_type: raw.sub_type || '' };
    }
    if (raw.notice_type === 'friend_recall') {
      return { type: 'notice', kind: 'friend_recall', user_id: String(raw.user_id), message_id: String(raw.message_id || '') };
    }
    return null;
  }
  if (raw.post_type === 'request') {
    if (raw.request_type === 'friend') {
      return { type: 'request', kind: 'friend', user_id: String(raw.user_id), comment: raw.comment || '', flag: raw.flag || '' };
    }
    if (raw.request_type === 'group') {
      return { type: 'request', kind: 'group', group_id: raw.group_id != null ? String(raw.group_id) : '', user_id: String(raw.user_id), comment: raw.comment || '', sub_type: raw.sub_type || '', flag: raw.flag || '' };
    }
    return null;
  }
  if (raw.message_type === 'group') {
    const info = segmentInfo(raw.message);
    const gtext = segmentsToText(raw.message, (mid) => lookupQuoted(String(raw.group_id), mid));
    captureWeirdMessage('group', raw, gtext);
    return {
      type: 'group',
      group_id: String(raw.group_id),
      user_id: String(raw.user_id),
      name: raw.sender?.card || raw.sender?.nickname || String(raw.user_id),
      role: raw.sender?.role || '',
      text: gtext,
      segments: raw.message,
      reply_to: info.reply_to,
      ats: info.ats,
      self_id: self ? String(self) : '',
      message_id: String(raw.message_id),
      time: raw.time || Math.floor(Date.now() / 1000),
      is_self: self != null && String(raw.user_id) === String(self),
    };
  }
  if (raw.message_type === 'private') {
    const info = segmentInfo(raw.message);
    const ptext = segmentsToText(raw.message, (mid) => lookupQuoted('dm_' + String(raw.user_id), mid));
    captureWeirdMessage('private', raw, ptext);
    return {
      type: 'private',
      user_id: String(raw.user_id),
      name: raw.sender?.card || raw.sender?.nickname || String(raw.user_id),
      text: ptext,
      segments: raw.message,
      reply_to: info.reply_to,
      self_id: self ? String(self) : '',
      message_id: String(raw.message_id),
      time: raw.time || Math.floor(Date.now() / 1000),
    };
  }
  return null;
}
