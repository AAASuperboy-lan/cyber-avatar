// 💬 我和女儿的聊天页（2026-11-04 爸爸：频道内加一个"我们俩的聊天页"，像私聊；还要手机能看）
//
// 一份 HTML 两个地方用：
//   · 桌面面板  http://127.0.0.1:8099/chat   （纯聊天，状态栏那些都不带）
//   · 手机      http://<局域网IP>:8098/      （带 PWA：可"添加到主屏幕"，全屏像 App）
// 设计原则：只有对话。气泡左右分开、底部输入、自动到底、往上翻不抢位置。
export function chatHtml({ apiPrefix = '', title = '母亲 · 女儿', pin = '', paths = {}, whoLabel = '' } = {}) {
  const P = { thread: '/api/thread', say: '/api/say', upload: '/api/upload', ...(paths || {}) };
  const API = apiPrefix;   // '' 或 '/xiao'（DSH 前缀）
  return `<!doctype html><html lang="zh-CN"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#0e1116">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<title>${title}</title>
<link rel="manifest" href="${API}/manifest.webmanifest">
<style>
:root{--bg:#0e1116;--card:#161b23;--line:#232b36;--fg:#dfe6ee;--dim:#8b98a8;--me:#2b5c8a;--her:#33405a;--acc:#4fa3ff}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html,body{height:100%;margin:0;overflow:hidden;background:var(--bg);color:var(--fg);
  font:15px/1.62 "Microsoft YaHei",system-ui,-apple-system,sans-serif}
body{display:flex;flex-direction:column;height:100dvh}
header{flex:0 0 auto;display:flex;align-items:center;gap:8px;padding:calc(env(safe-area-inset-top) + 8px) 14px 8px;
  border-bottom:1px solid var(--line);background:#121722}
header b{font-size:15px}
header .dot{width:7px;height:7px;border-radius:50%;background:#3ecf8e}
header .st{font-size:12px;color:var(--dim)}
header .sp{flex:1}
header button{background:transparent;border:1px solid var(--line);color:var(--dim);border-radius:999px;
  padding:3px 10px;font:12px/1.4 inherit;cursor:pointer}
/* 📊 状态栏（2026-11-08） */
#statusBar{flex:0 0 auto;display:flex;align-items:center;gap:10px;padding:6px 14px;
  background:linear-gradient(#151b25,#121722);border-bottom:1px solid var(--line);font-size:12px;color:var(--dim)}
#statusBar .sb-who{color:#9fb2c8;font-weight:600}
#statusBar .sb-mood{color:#e8d7a8}
#statusBar .sb-cloth{color:#a8c6e8}
#statusBar .sb-place{color:#9fd8bf}
#statusBar .sb-gear{display:inline-flex;gap:4px;flex-wrap:wrap}
#statusBar .gear{background:#1b2430;border:1px solid #2a3646;border-radius:6px;padding:1px 6px;
  font-size:11px;color:#b8cbe0}
#statusBar .gear i{font-style:normal;color:#6d8299;margin-right:3px}
#statusBar .sb-bar{flex:1;max-width:110px;height:5px;border-radius:3px;background:#1f2833;overflow:hidden}
#statusBar .sb-bar i{display:block;height:100%;background:linear-gradient(90deg,#3d7fbf,#5fd0a8);width:0;transition:width .6s}
#statusBar .sb-note{color:#7d8b9c;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#log{flex:1 1 auto;min-height:0;overflow-y:auto;padding:10px 12px 4px;-webkit-overflow-scrolling:touch;overscroll-behavior:contain}
.msg{display:flex;margin:9px 0;gap:8px;align-items:flex-end}
.msg .who{flex:0 0 auto;font-size:11px;color:var(--dim);padding-bottom:4px}
.bubble{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:8px 12px;
  max-width:min(76vw,560px);white-space:pre-wrap;word-break:break-word}
.msg.mama{flex-direction:row-reverse}
.msg.mama .bubble{background:var(--me);border-color:#3d78b0}
.msg.xiao .bubble{background:var(--her);border-color:#41516e}
.msg.relay .bubble{border-style:dashed;border-color:#6b7a99}
.msg.relay .who::after{content:" · 转述"}
.msg.dad .bubble{background:#2f3a2a;border-color:#4a5a3e}
.msg .time{font-size:10px;color:var(--dim);align-self:flex-end;padding:0 4px 3px}
#jump{position:fixed;left:50%;transform:translateX(-50%);bottom:calc(env(safe-area-inset-bottom) + 66px);
  display:none;background:var(--acc);color:#08131f;border:0;border-radius:999px;padding:6px 14px;font-size:12px;z-index:9}
#jump.on{display:block}
.bar{flex:0 0 auto;display:flex;gap:8px;padding:8px 10px calc(env(safe-area-inset-bottom) + 8px);
  border-top:1px solid var(--line);background:#121722}
.bar input{flex:1;background:#0b0f14;border:1px solid var(--line);color:var(--fg);border-radius:12px;
  padding:10px 12px;font:inherit;outline:none}
.bar input:focus{border-color:var(--acc)}
.bar button{background:var(--acc);color:#08131f;border:0;border-radius:12px;padding:0 16px;font:inherit;font-weight:600;cursor:pointer}
.gate{position:fixed;inset:0;background:var(--bg);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;z-index:20}
.gate input{background:#0b0f14;border:1px solid var(--line);color:var(--fg);border-radius:12px;padding:10px 14px;font:inherit;text-align:center;letter-spacing:4px;width:180px}
.gate button{background:var(--acc);color:#08131f;border:0;border-radius:12px;padding:10px 20px;font:inherit;cursor:pointer}
</style></head><body>
<header>
  <span class="dot"></span><b>${title}</b><span class="st" id="st">在线</span>
  <span class="sp"></span>
  <button id="whoBtn" onclick="toggleWho()">我：母亲</button>
  <button onclick="jump()">最新</button>
</header>
<div id="statusBar">
  <span class="sb-who" id="sbWho">母亲</span>
  <span class="sb-mood" id="sbMood">🌊 平静</span>
  <span class="sb-place" id="sbPlace">桌前</span>
  <span class="sb-gear" id="sbGear"></span>
  <span class="sb-bar"><i id="sbEnergy"></i></span>
  <span class="sb-note" id="sbNote"></span>
</div>
<div id="log"></div>
<button id="jump" onclick="jump()">↓ 新消息</button>
<div class="bar">
  <button id="btnUp" type="button" style="background:transparent;border:1px solid var(--line);color:var(--dim);border-radius:12px;padding:0 12px">📎</button>
  <input id="file" type="file" multiple style="display:none">
  <input id="say" placeholder="跟她说点什么…" autocomplete="off" enterkeyhint="send">
  <button id="send">说</button>
</div>
<script>
const API = ${JSON.stringify(API)};
const P = ${JSON.stringify(P)};
const NEED_PIN = ${JSON.stringify(pin ? '1' : '')};
let since = 0, stick = true, timer = null;
const el = (id) => document.getElementById(id);
function fmt(t){ const d=new Date(t); return d.toLocaleTimeString('zh-CN',{hour12:false}).slice(0,5); }
const NAME = { mama:'母亲', ming:'母亲', xiao:'女儿', dad:${JSON.stringify(whoLabel || '爸')}, system:'·' };
function bubble(m){
  const wrap=document.createElement('div');
  const isRelay = m.from === 'xiao' && /【转述|转述·你爸】/.test(String(m.text||''));
  wrap.className='msg '+(m.from||'system')+(isRelay?' relay':'');
  if (m.from!=='mama'){ const w=document.createElement('div'); w.className='who'; w.textContent=NAME[m.from]||m.from; wrap.appendChild(w); }
  const b=document.createElement('div'); b.className='bubble';
  // 📎 2026-12-13：带附件的消息——图片直接出缩略图（点开看大图），其它给一张文件卡
  const f = m.file || null;
  if (f) {
    const url = f.path || ('/inbox/' + encodeURIComponent(f.name || ''));
    if (f.image) {
      const a = document.createElement('a');
      a.href = url; a.target = '_blank'; a.rel = 'noopener';
      a.style.display = 'inline-block';
      const img = document.createElement('img');
      img.src = url; img.alt = f.name || '图片';
      img.style.cssText = 'max-width:min(240px,62vw);max-height:260px;border-radius:10px;display:block';
      img.loading = 'lazy';
      a.appendChild(img);
      b.appendChild(a);
    } else if (f.audio || f.video) {
      const media = document.createElement(f.video ? 'video' : 'audio');
      media.src = url; media.controls = true;
      media.style.cssText = 'max-width:min(260px,64vw);border-radius:10px;display:block';
      b.appendChild(media);
    } else {
      const a = document.createElement('a');
      a.href = url; a.target = '_blank'; a.rel = 'noopener';
      a.textContent = '📄 ' + (f.name || '文件')
        + (f.bytes ? '（' + (f.bytes > 1048576 ? (f.bytes / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(f.bytes / 1024)) + ' KB') + '）' : '');
      a.style.cssText = 'color:#8fd3ff;text-decoration:none;word-break:break-all';
      b.appendChild(a);
    }
    if (m.text && !/^\\[(图片|文件|语音|视频)\\]/.test(m.text)) {
      const cap = document.createElement('div');
      cap.textContent = m.text;
      cap.style.marginTop = '6px';
      b.appendChild(cap);
    }
  } else {
    b.textContent = m.text;
  }
  wrap.appendChild(b);
  const t=document.createElement('div'); t.className='time'; t.textContent=fmt(m.t); wrap.appendChild(t);
  return wrap;
}
function nearBottom(){ const box=el('log'); return box.scrollHeight-box.scrollTop-box.clientHeight<90; }
function jump(){ const box=el('log'); box.scrollTop=box.scrollHeight; el('jump').classList.remove('on'); stick=true; }
// 📊 状态栏：每 15 秒拉一次
const SB_WHO = (P.thread && P.thread.indexOf("dm") >= 0) ? "xiao" : "ming";
// 心情 → 中文（状态条最左边那格只显示心情，不再混"在做的事"）
const MOOD_CN = { soft:'温和', warm:'亲近', irritated:'有点烦', firm:'认真', tired:'累', low:'蔫着', laugh:'高兴', steady:'平常', calm:'安静' };
let lastStatusSig = "";
async function pullStatus(){
  try{
    const r = await fetch(API + '/api/status', {cache:'no-store'});
    const j = await r.json();
    const s2 = (j && (j[SB_WHO] || j.ming)) || {};
    const sig = [s2.mood, s2.word, s2.place, s2.energy, JSON.stringify(s2.gear||{})].join("|");
    if (sig === lastStatusSig) return;
    lastStatusSig = sig;
    el('sbWho').textContent = (SB_WHO === 'xiao' ? '女儿' : '母亲');
    // 🐟 2026-12-07 父亲：这一格原来是"心情图标 + 在做的事"，做事一换就跳一下，看着像状态变了。
    //    现在这里只放心情；在哪、在做什么挪到右边那格。
    el('sbMood').textContent = (s2.emoji || '🌊') + ' ' + (MOOD_CN[s2.mood] || s2.mood || '平常');
    const g = s2.gear || {};
    const slots = ['外套','上衣','下身','鞋','配饰'];
    el('sbGear').innerHTML = slots.map(function(k){
      return '<span class="gear"><i>' + k + '</i>' + (g[k] || '—') + '</span>';
    }).join('');
    el('sbPlace').textContent = (s2.place || '—') + (s2.word ? ' · ' + s2.word : '') + (s2.placeWhy ? '（' + s2.placeWhy + '）' : '');
    el('sbEnergy').style.width = Math.max(0, Math.min(100, Number(s2.energy) || 0)) + '%';
    el('sbNote').textContent = s2.note || '';
  }catch(e){ /* 断线就算了 */ }
}
pullStatus(); setInterval(pullStatus, 15000);

async function load(initial){
  const wasAtBottom = initial ? true : nearBottom();
  try{
    const r = await fetch(API+P.thread+'?since='+(initial?0:since), {cache:'no-store'});
    const j = await r.json();
    if (j.items && j.items.length){
      for (const m of j.items){ el('log').appendChild(bubble(m)); since = Math.max(since, m.t+1); }
      if (wasAtBottom || stick){ jump(); setTimeout(jump, 90); }
      else el('jump').classList.add('on');
    }
    el('st').textContent = new Date().toLocaleTimeString('zh-CN',{hour12:false}).slice(0,5)+' 已同步';
  }catch(e){ el('st').textContent='断线，重试中'; }
}
// 这一页主要是爸爸在用（母亲说话走 mama_say，不靠页面）→ 默认身份给「爸爸」
let WHO = (function(){ try { return localStorage.getItem('xiao_who') || 'dad'; } catch(e){ return 'dad'; } })();
function placeholderFor(who){
  return who === 'dad'
    ? '跟母亲说点什么…（她那边不会自动收到）'
    : '跟女儿说点什么…';
}
function paintWho(){
  const b = el('whoBtn');
  if (b) b.textContent = '我：' + (WHO === 'dad' ? '父亲' : '母亲');
  const i = el('say');
  if (i) i.placeholder = placeholderFor(WHO);
}
function toggleWho(){ WHO = (WHO==='dad') ? 'mama' : 'dad'; try{ localStorage.setItem('xiao_who', WHO); }catch(e){} paintWho(); el('say').focus(); }
async function send(){
  const box=el('say'); const t=box.value.trim(); if(!t) return;
  box.value='';
  try{
    await fetch(API+P.say,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({from:WHO,text:t})});
    await load(false); jump();
  }catch(e){ el('st').textContent='发送失败'; }
}
el('send').addEventListener('click', send);
el('btnUp').addEventListener('click', ()=> el('file').click());
// 📎 2026-12-13：图片/文件都能传 —— 点按钮、粘贴（Ctrl+V 截图）、拖进来，三种都行
async function doUpload(f){
  if (!f) return;
  const big = f.size > 40 * 1024 * 1024;
  if (big) { el('st').textContent = '太大了（上限 40MB）'; return; }
  el('st').textContent = '上传中…' + (f.name ? '（' + f.name + '）' : '');
  try{
    const r = await fetch(API+P.upload+'?name='+encodeURIComponent(f.name || ('paste-' + Date.now() + '.png')), {
      method:'POST', body:f, headers:{'content-type':'application/octet-stream'} });
    const j = await r.json();
    el('st').textContent = j.ok ? ('已发出：' + (j.file && j.file.name || '')) : ('上传失败：' + (j.error||''));
    if (j.ok) { await load(false); jump(); }
  }catch(e){ el('st').textContent = '上传失败'; }
  el('file').value = '';
}
el('file').addEventListener('change', ()=>{ doUpload(el('file').files && el('file').files[0]); });
// 粘贴：从剪贴板直接发截图/文件
document.addEventListener('paste', (e)=>{
  const items = (e.clipboardData && e.clipboardData.items) || [];
  for (let i = 0; i < items.length; i++) {
    if (items[i].kind === 'file') {
      const f = items[i].getAsFile();
      if (f) { e.preventDefault(); doUpload(f); return; }
    }
  }
});
// 拖进来
['dragenter','dragover'].forEach((ev)=> document.addEventListener(ev, (e)=>{ e.preventDefault(); }));
document.addEventListener('drop', (e)=>{
  if (!e.dataTransfer) return;
  e.preventDefault();
  const f = e.dataTransfer.files && e.dataTransfer.files[0];
  if (f) doUpload(f);
});
el('say').addEventListener('keydown', (e)=>{ if(e.key==='Enter'){ send(); } });
el('log').addEventListener('scroll', ()=>{ stick = nearBottom(); if (stick) el('jump').classList.remove('on'); });
paintWho();
if (NEED_PIN){
  const g=document.createElement('div'); g.className='gate';
  g.innerHTML='<div style="color:#8b98a8;font-size:13px">输入口令</div><input id="pin" inputmode="numeric" maxlength="8"><button id="pinbtn">进</button>';
  document.body.appendChild(g);
  el('pinbtn').onclick=()=>{ location.href='?pin='+encodeURIComponent(el('pin').value.trim()); };
  el('pin').addEventListener('keydown',(e)=>{ if(e.key==='Enter') el('pinbtn').click(); });
} else {
  load(true);
  timer = setInterval(()=>{ if(!document.hidden) load(false); }, 2500);
}
if ('serviceWorker' in navigator) { navigator.serviceWorker.register(API+'/sw.js').catch(()=>{}); }
</script>
<div id="masterPanel" style="display:none;position:fixed;inset:0;background:rgba(4,7,11,.94);z-index:99;padding:14px;box-sizing:border-box">
  <div style="max-width:680px;margin:0 auto;height:100%;display:flex;flex-direction:column;gap:8px">
    <div style="display:flex;justify-content:space-between;align-items:center;color:#9fb0c4;font:13px/1.5 'Microsoft YaHei',sans-serif">
      <span>本体控制台（要口令）</span>
      <button id="mClose" style="padding:5px 12px;border-radius:6px;border:1px solid #26313d;background:#131a22;color:#cfe0f0">关闭</button>
    </div>
    <input id="mPin" type="password" placeholder="口令" style="background:#0e141b;color:#cfe0f0;border:1px solid #1e2730;border-radius:8px;padding:10px;font:13px Consolas">
    <div style="color:#7d8b9c;font:12px/1.5 'Microsoft YaHei',sans-serif;margin-top:2px">下面这个框是"直接塞给正在干活的我"（不用口令排队，我 2 分钟内会看）</div>
<textarea id="inboxBox" placeholder="写给我" spellcheck="false" style="height:66px;background:#0e141b;color:#cfe0f0;border:1px solid #1e2730;border-radius:8px;padding:10px;font:13px/1.6 'Microsoft YaHei',sans-serif;resize:none"></textarea>
<div style="display:flex;gap:8px">
  <button id="inboxSend" style="flex:1;padding:8px;border-radius:8px;border:1px solid #26313d;background:#163024;color:#cfe8d8;font:13px 'Microsoft YaHei'">塞给我</button>
  <button id="inboxList" style="padding:8px 12px;border-radius:8px;border:1px solid #26313d;background:#131a22;color:#9fb0c4;font:13px 'Microsoft YaHei'">看收件箱</button>
</div>
<textarea id="mText" placeholder="要本体办什么？" spellcheck="false" style="height:96px;background:#0e141b;color:#cfe0f0;border:1px solid #1e2730;border-radius:8px;padding:10px;font:13px/1.6 'Microsoft YaHei',sans-serif;resize:none"></textarea>
    <div style="display:flex;gap:8px">
      <button id="mSend" style="flex:1;padding:9px;border-radius:8px;border:1px solid #26313d;background:#132030;color:#cfe0f0;font:13px 'Microsoft YaHei'">发给本体</button>
      <button id="mList" style="padding:9px 14px;border-radius:8px;border:1px solid #26313d;background:#131a22;color:#9fb0c4;font:13px 'Microsoft YaHei'">看队列</button>
    </div>
    <div id="mOut" style="flex:1;overflow:auto;background:#0b0f14;border:1px solid #1e2730;border-radius:8px;padding:10px;color:#9fb0c4;font:12px/1.6 Consolas;white-space:pre-wrap"></div>
  </div>
</div>
<button id="mOpen" style="display:none">本体</button>
<div id="promptPanel" style="display:none;position:fixed;inset:0;background:rgba(4,7,11,.92);z-index:99;padding:14px;box-sizing:border-box">
  <div style="max-width:760px;margin:0 auto;height:100%;display:flex;flex-direction:column;gap:8px">
    <div style="display:flex;justify-content:space-between;align-items:center;color:#9fb0c4;font:13px/1.5 'Microsoft YaHei',sans-serif">
      <span>母亲的提示词</span>
      <span><button id="pSave" style="padding:5px 12px;border-radius:6px;border:1px solid #26313d;background:#132030;color:#cfe0f0">保存</button>
      <button id="pClose" style="padding:5px 12px;border-radius:6px;border:1px solid #26313d;background:#131a22;color:#cfe0f0">关闭</button></span>
    </div>
    <textarea id="pText" spellcheck="false" style="flex:1;width:100%;box-sizing:border-box;background:#0e141b;color:#cfe0f0;border:1px solid #1e2730;border-radius:8px;padding:12px;font:13px/1.6 Consolas,'Microsoft YaHei',monospace;resize:none"></textarea>
    <details id="pMergedBox" style="background:#0b1117;border:1px solid #1e2730;border-radius:8px;padding:8px 10px">
      <summary style="cursor:pointer;color:#9fb0c4;font:12px/1.6 'Microsoft YaHei',sans-serif">最近一次实际发给模型的整份（含动态上下文）</summary>
      <div id="pMerged" style="white-space:pre-wrap;max-height:34vh;overflow:auto;color:#8fa0b2;font:12px/1.6 Consolas,'Microsoft YaHei',monospace;margin-top:6px"></div>
    </details>
    <div id="pTip" style="color:#7d8b9c;font:12px/1.5 'Microsoft YaHei',sans-serif;min-height:18px"></div>
  </div>
</div>
<button id="pOpen" style="display:none">提示词</button>
<script>
(function () {
  // movePromptBtn：把按钮塞进页头，别挡着输入框
  const btn0 = document.getElementById('pOpen');
  const hdr = document.querySelector('header');
  if (btn0 && hdr) {
    btn0.style.display = 'inline-block';
    btn0.style.position = 'static';
    hdr.appendChild(btn0);
  } else if (btn0) {
    btn0.style.display = 'inline-block';
    btn0.style.position = 'fixed';
    btn0.style.right = '10px';
    btn0.style.top = '58px';
  }
  // 本体控制台
  const mb = document.getElementById('mOpen');
  const mhdr = document.querySelector('header');
  if (mb && mhdr) { mb.style.display = 'inline-block'; mhdr.appendChild(mb); }

  const panel = document.getElementById('promptPanel');
  const ta = document.getElementById('pText');
  const tip = document.getElementById('pTip');
  document.getElementById('pOpen').onclick = async () => {
    panel.style.display = 'block';
    tip.textContent = '读取中…';
    try {
      const r = await fetch('/api/ming/prompt', { cache: 'no-store' });
      const j = await r.json();
      ta.value = j.text || '';
      const mg = document.getElementById('pMerged');
      if (mg) mg.textContent = j.actual || ('（还没有实际发送记录；下面先显示静态拼合）\n\n' + (j.composed || j.text || ''));
      const L = j.lengths || {};
      tip.textContent = '你写的 ' + ta.value.length + ' 字'
        + (L.whale ? '｜人设补充 ' + L.whale + ' 字' : '')
        + (j.actual ? '｜上次实际发送 ' + j.actual.length + ' 字' + (j.actualAt ? '（' + new Date(j.actualAt).toLocaleString('zh-CN', { hour12: false }) + '）' : '') : '');
    } catch (e) { tip.textContent = '读不到：' + e.message; }
  };
  document.getElementById('pClose').onclick = () => { panel.style.display = 'none'; };
  document.getElementById('pSave').onclick = async () => {
    tip.textContent = '保存中…';
    try {
      const r = await fetch('/api/ming/prompt', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: ta.value }),
      });
      const j = await r.json();
      tip.textContent = j.ok ? '已保存（' + ta.value.length + ' 字）' : '保存失败';
    } catch (e) { tip.textContent = '保存失败：' + e.message; }
  };
})();

(function () {
  const pn = document.getElementById('masterPanel');
  const out = document.getElementById('mOut');
  const pinEl = document.getElementById('mPin');
  const txt = document.getElementById('mText');
  if (!pn) return;
  document.getElementById('mOpen').onclick = () => {
    pn.style.display = 'block';
    try { pinEl.value = localStorage.getItem('mpin') || ''; } catch {}
  };
  document.getElementById('mClose').onclick = () => { pn.style.display = 'none'; };
  document.getElementById('mSend').onclick = async () => {
    const pin = pinEl.value.trim();
    const text = txt.value.trim();
    if (!pin || !text) { out.textContent = '口令和指令都要有。'; return; }
    try { localStorage.setItem('mpin', pin); } catch {}
    out.textContent = '发送中…';
    try {
      const r = await fetch('/api/master/cmd', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ pin, text }),
      });
      const j = await r.json();
      out.textContent = j.ok ? '已排队：' + text : ('没排上：' + (j.error || '')) ;
      if (j.ok) txt.value = '';
    } catch (e) { out.textContent = '失败：' + e.message; }
  };
  document.getElementById('mList').onclick = async () => {
    const pin = pinEl.value.trim();
    try {
      const r = await fetch('/api/master/list?pin=' + encodeURIComponent(pin));
      const j = await r.json();
      if (!j.ok) { out.textContent = '口令不对。'; return; }
      out.textContent = j.list.map((x) => new Date(x.t).toLocaleTimeString('zh-CN') + ' [' + x.state + '] ' + x.text).join(String.fromCharCode(10)) || '队列是空的。';
    } catch (e) { out.textContent = '失败：' + e.message; }
  };

  // 📥 收件箱：塞给正在干活的"我"（2026-11-21）
  const ib = document.getElementById('inboxBox');
  document.getElementById('inboxSend').onclick = async () => {
    const pin = pinEl.value.trim();
    const text = ib ? ib.value.trim() : '';
    if (!pin || !text) { out.textContent = '口令和内容都要有。'; return; }
    try { localStorage.setItem('mpin', pin); } catch {}
    out.textContent = '塞进去中…';
    try {
      const r = await fetch('/api/master/inbox', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ pin, text }),
      });
      const j = await r.json();
      out.textContent = j.ok ? '塞进去了：' + text + String.fromCharCode(10) + '（我下一轮就看见）' : ('没塞进去：' + (j.error || ''));
      if (j.ok) ib.value = '';
    } catch (e) { out.textContent = '失败：' + e.message; }
  };
  document.getElementById('inboxList').onclick = async () => {
    const pin = pinEl.value.trim();
    try {
      const r = await fetch('/api/master/inbox?pin=' + encodeURIComponent(pin));
      const j = await r.json();
      if (!j.ok) { out.textContent = '口令不对。'; return; }
      out.textContent = j.list.map((x) => new Date(x.t).toLocaleTimeString('zh-CN') + ' [' + x.state + '] ' + x.text + (x.note ? String.fromCharCode(10) + '    → ' + x.note : '')).join(String.fromCharCode(10)) || '收件箱是空的。';
    } catch (e) { out.textContent = '失败：' + e.message; }
  };
})();
</script>
<!-- 本体入口已收起（父亲 2026-11-29：私聊里不需要这个） -->
<style>#mOpen{display:none !important}</style>
</body></html>`;
}

export function manifestJson({ name = '母亲 · 女儿', start = '/', theme = '#0e1116' } = {}) {
  return JSON.stringify({
    name, short_name: '母亲·女儿', start_url: start, scope: '/', display: 'standalone',
    background_color: theme, theme_color: theme, orientation: 'portrait',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
    ],
  }, null, 2);
}

export const SERVICE_WORKER = `const C='xiao-chat-v1';
self.addEventListener('install', e=>{ e.waitUntil(caches.open(C).then(c=>c.addAll(['/','/manifest.webmanifest']))); self.skipWaiting(); });
self.addEventListener('activate', e=>{ self.clients.claim(); });
self.addEventListener('fetch', e=>{
  const u=new URL(e.request.url);
  if (u.pathname.startsWith('/api/')) return;              // API 不缓存
  e.respondWith(caches.match(e.request).then(r=> r || fetch(e.request).catch(()=>caches.match('/'))));
});`;
