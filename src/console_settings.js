// 2026-12-27 父亲：「控制台上的什么对 bot 的设置咋没了？」
// 旧 WinForms 控制台的「设置」页没搬进网页版。这里补回来：读写 config.json 的同一组 bot 参数，
// 「应用设置」只把改过的项通过控制台信箱发给她（走 handleOwnerCommand 的 fromPanel 免口令通道，立刻写盘）。
export function settingsHtml() {
  return `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>bot 设置</title>
<style>
  :root { --bg:#0f1115; --panel:#161a21; --line:#242a34; --txt:#e6e8ee; --dim:#8b93a3; --acc:#5cc8ff; --ok:#4ade80; --warn:#fbbf24; --bad:#f87171; }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--bg); color:var(--txt); font:13px/1.6 "Microsoft YaHei",system-ui,sans-serif; }
  header { display:flex; align-items:center; gap:12px; flex-wrap:wrap; padding:10px 16px; border-bottom:1px solid var(--line); background:var(--panel); }
  header h1 { font-size:15px; margin:0; font-weight:600; }
  header .note { font-size:12px; color:var(--dim); }
  main { max-width:940px; margin:0 auto; padding:14px 14px 80px; display:grid; gap:12px; }
  section.card { background:var(--panel); border:1px solid var(--line); border-radius:12px; padding:13px 15px; }
  section h2 { margin:0 0 10px; font-size:12px; color:var(--dim); font-weight:600; letter-spacing:.5px; }
  .switches { display:grid; grid-template-columns:repeat(auto-fit,minmax(250px,1fr)); gap:9px; }
  #groups { grid-template-columns:repeat(auto-fit,minmax(215px,1fr)); }
  .sw { display:flex; align-items:flex-start; gap:9px; border:1px solid var(--line); border-radius:9px; padding:9px 10px; cursor:pointer; background:#11161d; }
  .sw:hover { border-color:#34465a; }
  .sw input { margin:3px 0 0; accent-color:var(--acc); flex:0 0 auto; }
  .sw b { display:block; font-size:13px; font-weight:600; color:var(--txt); }
  .sw small { display:block; color:var(--dim); font-size:11px; line-height:1.55; margin-top:2px; }
  .nums { display:grid; grid-template-columns:repeat(auto-fit,minmax(190px,1fr)); gap:11px 14px; }
  .field { display:flex; flex-direction:column; gap:4px; font-size:12px; color:var(--dim); }
  .field input, .field select { width:100%; background:#0c1117; border:1px solid var(--line); color:var(--txt); border-radius:8px; padding:7px 10px; font:13px/1.4 "Microsoft YaHei",system-ui,sans-serif; }
  .field input:focus { outline:none; border-color:var(--acc); }
  .field small { color:var(--dim); font-size:11px; line-height:1.5; }
  .small { font-size:12px; color:var(--dim); }
  #xiaoPrompt { width:100%; min-height:340px; resize:vertical; background:#0c1117; border:1px solid var(--line); color:var(--txt); border-radius:8px; padding:9px 10px; font:12px/1.55 Consolas,"Microsoft YaHei",monospace; }
  .promptRow { display:flex; gap:9px; align-items:center; flex-wrap:wrap; margin-top:8px; }
  .promptBox summary { cursor:pointer; color:var(--dim); font-size:12px; }
  .promptBox select { background:#0c1117; color:var(--txt); border:1px solid var(--line); border-radius:6px; padding:4px 8px; font:12px "Microsoft YaHei",sans-serif; }
  #xpFull { white-space:pre-wrap; word-break:break-word; max-height:46vh; overflow:auto; background:#0c1117; border:1px solid var(--line); border-radius:8px; padding:10px; color:#b8c7d9; font:12px/1.55 Consolas,"Microsoft YaHei",monospace; margin-top:8px; }
  .actions { position:sticky; bottom:0; display:flex; align-items:center; gap:10px; flex-wrap:wrap; padding:10px 13px; border:1px solid var(--line); border-radius:12px; background:rgba(22,26,33,.96); }
  .btn { border:1px solid var(--line); background:#1d232c; color:#d5e0ec; border-radius:8px; padding:7px 14px; cursor:pointer; font:13px/1.4 "Microsoft YaHei",system-ui,sans-serif; }
  .btn:hover { border-color:#3d5268; color:#fff; }
  .btn.primary { background:var(--acc); border-color:var(--acc); color:#04131c; font-weight:700; }
  .btn:disabled { opacity:.55; cursor:default; }
  #msg { font-size:12px; color:var(--dim); }
  #msg.ok { color:var(--ok); } #msg.bad { color:var(--bad); } #msg.warn { color:var(--warn); }
  .foot { color:var(--dim); font-size:11.5px; line-height:1.8; }
</style></head><body>
<header>
  <h1>🤖 bot 设置</h1>
  <span class="note">旧控制台「设置」页的网页版 · 应用后约 2 秒生效</span>
</header>
<main>
  <section class="card">
    <h2>群消息接收 <span style="text-transform:none;letter-spacing:0;color:var(--dim);font-weight:400">· 取消勾选 = 完全不让女儿接收这个群的消息</span></h2>
    <div class="switches" id="groups"><span class="field">读取中…</span></div>
    <div class="foot" style="margin-top:9px">取消勾选：不记录、不进上下文、不回应，也不会主动去那个群说话。它和「允许群」不是一个东西——「允许群」管能不能发言，这里管收不收到消息。改完点下面的「应用设置」。</div>
  </section>
  <section class="card">
    <h2>说话方式 &amp; 权限</h2>
    <div class="switches">
      <label class="sw"><input type="checkbox" id="nyan"><span><b>🐱 猫娘模式</b><small>说话末尾带「喵～」</small></span></label>
      <label class="sw"><input type="checkbox" id="split"><span><b>✂ 断句</b><small>闲聊拆成几个小句；任务汇报不拆</small></span></label>
      <label class="sw"><input type="checkbox" id="fire"><span><b>🔥 火力全开</b><small>阴阳怪气 / 嘲讽 / 毒舌放行（有额度限制）</small></span></label>
      <label class="sw"><input type="checkbox" id="code"><span><b>🛠 改代码</b><small>她能给自己升级（改前自动备份）；她本人改不了这一项</small></span></label>
      <label class="sw"><input type="checkbox" id="restart"><span><b>🔁 自重启</b><small>她能自己重启自己</small></span></label>
      <label class="sw"><input type="checkbox" id="advanced"><span><b>🔓 高级指令</b><small>能改白名单以外的参数；她本人改不了这一项</small></span></label>
    </div>
  </section>
  <section class="card">
    <h2>说话节奏</h2>
    <div class="nums">
      <label class="field">每群每小时上限<input id="cap" type="number" min="0" step="1"><small>hourly_msg_cap</small></label>
      <label class="field">群内冷却（秒）<input id="cool" type="number" min="0" step="1"><small>group_cooldown_seconds</small></label>
      <label class="field">打字延迟下限（秒）<input id="dmin" type="number" min="0" step="0.1"><small>reply_delay_min</small></label>
      <label class="field">打字延迟上限（秒）<input id="dmax" type="number" min="0" step="0.1"><small>reply_delay_max</small></label>
      <label class="field">爸爸在线不抢话（秒）<input id="pause" type="number" min="0" step="1"><small>owner_active_pause_sec</small></label>
      <label class="field">撤回窗口（秒）<input id="recall" type="number" min="0" step="1"><small>recall_window_seconds</small></label>
    </div>
  </section>
  <section class="card">
    <h2>模型</h2>
    <label class="field">DeepSeek 模型<input id="model" type="text" autocomplete="off" spellcheck="false"><small>deepseek.model，例如 deepseek-chat；不确定别乱改</small></label>
  </section>
  <section class="card promptBox">
    <h2>女儿的提示词 <span style="text-transform:none;letter-spacing:0;color:var(--dim);font-weight:400">· 完整可改（按场景）</span></h2>
    <div class="small" style="margin-bottom:8px">这是所选场景实际会发给模型的<b>完整系统提示词</b>（连动态拼出来的部分一起）。保存后，这个场景就整份按你改的这份走；点「恢复默认」就回到程序拼的版本。私聊和每个群分开存。</div>
    <div class="promptRow" style="margin-bottom:8px">
      <label class="small" for="xpScope">场景</label>
      <select id="xpScope"></select>
      <span id="xpState" class="small"></span>
    </div>
    <textarea id="xiaoPrompt" spellcheck="false" placeholder="正在读取当前场景的完整提示词…"></textarea>
    <div class="promptRow">
      <button id="xpSave" class="btn primary">💾 保存这份</button>
      <button id="xpReload" class="btn">🔄 重新读取</button>
      <button id="xpReset" class="btn">♻ 恢复默认</button>
      <span id="xpMsg" class="small"></span>
    </div>
  </section>
  <section class="actions">
    <button id="apply" class="btn primary">💾 应用设置</button>
    <button id="reload" class="btn">🔄 重新读取</button>
    <span id="msg">读取中…</span>
  </section>
  <div class="foot">
    只把和当前 config.json 不同的项发给她；走的是控制台信箱（本机免口令），她写回 config.json 后这里会重新读取。
    <br>这些是旧 WinForms 控制台「设置」页里真正对 bot 生效的参数；界面皮肤（亮/暗）在右上角主题按钮里，不在这一页。
  </div>
</main>
<script>
  const $ = (id) => document.getElementById(id);
  const NUMS = ['cap', 'cool', 'dmin', 'dmax', 'pause', 'recall'];
  const BOLS = ['nyan', 'split', 'fire', 'code', 'restart', 'advanced'];
  let ALL_GROUPS = [];
  function renderGroups() {
    var box = $('groups'); box.innerHTML = '';
    if (!ALL_GROUPS.length) { var e = document.createElement('span'); e.className = 'field'; e.textContent = '没有群'; box.appendChild(e); return; }
    ALL_GROUPS.forEach(function (g) {
      var lab = document.createElement('label'); lab.className = 'sw';
      var cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = !g.ignored; cb.setAttribute('data-gid', g.id);
      var sp = document.createElement('span');
      var b = document.createElement('b'); b.textContent = g.name || ('群 ' + g.id);
      var sm = document.createElement('small'); sm.textContent = '群 ' + g.id + (g.allowed ? ' · 允许发言' : ' · 目前不允许发言');
      sp.appendChild(b); sp.appendChild(sm);
      lab.appendChild(cb); lab.appendChild(sp); box.appendChild(lab);
    });
  }
  function fillScopes() {
    var sel = $('xpScope'); var cur = sel.value;
    sel.innerHTML = '';
    var dm = document.createElement('option'); dm.value = 'dm'; dm.textContent = '私聊（dm）'; sel.appendChild(dm);
    var home = document.createElement('option'); home.value = 'home'; home.textContent = '家里（家页群聊/私聊）'; sel.appendChild(home);
    ALL_GROUPS.forEach(function (g) { var op = document.createElement('option'); op.value = g.id; op.textContent = (g.name || ('群 ' + g.id)); sel.appendChild(op); });
    if (cur) { for (var i = 0; i < sel.options.length; i++) if (sel.options[i].value === cur) sel.value = cur; }
  }
  function msg(s, cls) { var e = $('msg'); e.textContent = s; e.className = cls || ''; }
  function collect() {
    var v = {};
    BOLS.forEach(function (k) { v[k] = $(''+k).checked; });
    NUMS.forEach(function (k) { v[k] = Number($(''+k).value); });
    v.model = $('model').value.trim();
    v.ignoredGroups = Array.from(document.querySelectorAll('#groups input[data-gid]'))
      .filter(function (cb) { return !cb.checked; }).map(function (cb) { return cb.getAttribute('data-gid'); });
    return v;
  }
  async function load(showMsg) {
    try {
      var r = await fetch('/api/console/settings', { cache: 'no-store' });
      var j = await r.json();
      if (!j.ok) throw new Error(j.error || '读取失败');
      var f = j.fields;
      ALL_GROUPS = j.groups || [];
      renderGroups();
      fillScopes();
      BOLS.forEach(function (k) { $(''+k).checked = !!f[k]; });
      NUMS.forEach(function (k) { $(''+k).value = f[k] == null ? '' : f[k]; });
      $('model').value = f.model || '';
      msg(showMsg ? '已重新读取当前设置' : '已读取当前设置', 'ok');
    } catch (e) { msg('读不到设置：' + e.message, 'bad'); }
  }
  $('reload').onclick = function () { load(true); };
  $('apply').onclick = async function () {
    var v = collect();
    for (var i = 0; i < NUMS.length; i++) {
      if (!isFinite(v[NUMS[i]]) || v[NUMS[i]] < 0) { msg('数字不对：' + NUMS[i], 'bad'); return; }
    }
    if (v.dmin > v.dmax) { msg('延迟下限不能大于上限', 'bad'); return; }
    if (!v.model) { msg('模型不能为空', 'bad'); return; }
    $('apply').disabled = true; msg('正在下发…');
    try {
      var r = await fetch('/api/console/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(v) });
      var j = await r.json();
      if (!j.ok) throw new Error(j.error || '发送失败');
      if (!j.count) { msg('没有改动', 'ok'); return; }
      msg('已下发 ' + j.count + ' 条，等她写回 config.json…');
      await new Promise(function (res) { setTimeout(res, 4500); });
      await load(false);
      msg('已生效 · 已重新读取 config.json', 'ok');
    } catch (e) { msg('出错：' + e.message, 'bad'); }
    finally { $('apply').disabled = false; }
  };
  async function loadXiaoPrompt() {
    var scope = $('xpScope').value || 'dm';
    $('xpMsg').textContent = '读取中…'; $('xiaoPrompt').disabled = true;
    try {
      var r = await fetch('/api/console/xiao-prompt?scope=' + encodeURIComponent(scope), { cache: 'no-store' });
      var j = await r.json();
      if (!j.ok) throw new Error(j.error || '读取失败');
      $('xiaoPrompt').value = j.text || '';
      $('xpState').textContent = j.overridden ? '正在用你保存的版本（覆盖中）' : '程序默认整份';
      $('xpMsg').textContent = (j.length || 0) + ' 字';
    } catch (e) { $('xpMsg').textContent = '读不到：' + e.message; }
    finally { $('xiaoPrompt').disabled = false; }
  }
  $('xpScope').onchange = function () { loadXiaoPrompt(); };
  $('xpReload').onclick = function () { loadXiaoPrompt(); };
  $('xpSave').onclick = async function () {
    $('xpSave').disabled = true; $('xpMsg').textContent = '保存中…';
    try {
      var r = await fetch('/api/console/xiao-prompt', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ scope: $('xpScope').value || 'dm', text: $('xiaoPrompt').value }) });
      var j = await r.json();
      if (!j.ok) throw new Error(j.error || '保存失败');
      $('xpState').textContent = '正在用你保存的版本（覆盖中）';
      $('xpMsg').textContent = '已保存 · ' + (j.length || 0) + ' 字（这个场景从此整份用你这份）';
    } catch (e) { $('xpMsg').textContent = '保存失败：' + e.message; }
    finally { $('xpSave').disabled = false; }
  };
  $('xpReset').onclick = async function () {
    if (!confirm('恢复这个场景的程序默认提示词？你保存的覆盖会被删掉。')) return;
    $('xpReset').disabled = true; $('xpMsg').textContent = '恢复中…';
    try {
      var r = await fetch('/api/console/xiao-prompt?scope=' + encodeURIComponent($('xpScope').value || 'dm'), { method: 'DELETE' });
      var j = await r.json();
      if (!j.ok) throw new Error(j.error || '恢复失败');
      await loadXiaoPrompt();
      $('xpMsg').textContent = '已恢复程序默认整份';
    } catch (e) { $('xpMsg').textContent = '恢复失败：' + e.message; }
    finally { $('xpReset').disabled = false; }
  };
  load(false).then(function () { loadXiaoPrompt(); });
</script>
</body></html>`;
}
