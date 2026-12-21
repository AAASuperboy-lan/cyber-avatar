// 🫀 我自己的身体（父亲）：滑块 + 快捷按钮，随时跟现实对齐
export const BODY_PAGE = `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>我的身体</title>
<style>
  body{margin:0;padding:18px 16px 30px;background:#0b1016;color:#cfe0f2;font:13px/1.7 "Microsoft YaHei",sans-serif}
  h1{font-size:15px;margin:0 0 4px;font-weight:600}
  .sub{color:#6f8296;font-size:12px;margin-bottom:16px}
  .row{margin:14px 0 4px;display:flex;justify-content:space-between;font-size:12px;color:#9fb0c4}
  input[type=range]{width:100%;accent-color:#4fd18b}
  .btns{display:flex;gap:8px;flex-wrap:wrap;margin-top:18px}
  button{flex:1;min-width:72px;padding:9px 10px;border-radius:8px;border:1px solid #26333f;background:#111a22;color:#cfe0f2;font-size:13px}
  button:active{border-color:#4fd18b}
  .gearbox{margin:6px 0 4px}
  .gearbox .slot{margin:10px 0 2px;font-size:12px;color:#9fb0c4}
  .gearbox .items{display:flex;gap:6px;flex-wrap:wrap}
  .gearbox button{padding:5px 10px;border-radius:6px;border:1px solid #26333f;background:#111a22;color:#cfe0f2;font:12px "Microsoft YaHei",sans-serif;cursor:pointer;flex:0 0 auto;min-width:0}
  .gearbox button.on{border-color:#4fd18b;color:#bdf2d3}
  .line{margin-top:16px;padding:10px 12px;border-radius:8px;background:#0f1720;border:1px solid #1d2a36;color:#9fb0c4;min-height:20px}
  a{color:#6f8296}
</style>
</head><body>
<h1 id="title">我的身体</h1>

<!-- 🚪 2026-12-14 父亲：出门状态——他不在家时她们别一直找他，自己聊两句 -->
<div class="row"><span>在不在家</span><span id="vaway">-</span></div>
<div class="btns" id="awayBtns">
  <button data-away="0">我在家</button>
  <button data-away="1">我出门了</button>
</div>

<!-- 🧬 2026-12-12 父亲：躯体调整（换性别，她们会知道） -->
<div class="row"><span>躯体</span><span id="vbody">-</span></div>
<div class="btns" id="bodyBtns">
  <button data-body="男">男 · 180</button>
  <button data-body="女">女 · 145（GitHub 拟人）</button>
</div>

<!-- ✍️ 2026-12-19 父亲：「我在做的事能自己填入吗？」—— 自己写一句，她们那边能看到 -->
<div class="row"><span>我在做什么</span><span id="vwhat">-</span></div>
<div class="row" style="gap:8px">
  <input id="whatIn" maxlength="60" placeholder="在做什么" style="flex:1;min-width:0;padding:8px 10px;border-radius:8px;border:1px solid #23323f;background:#0b1219;color:#cfe0f2;font-size:14px;outline:none">
  <button id="whatSave" style="padding:8px 14px;border-radius:8px;border:1px solid #2b3a47;background:#16202a;color:#9fb0c4;font-size:14px;cursor:pointer">写上</button>
</div>

<!-- 👕 2026-12-13 父亲：「我的衣服也放进我的身体状态栏里，这样比较好改」 -->
<div class="row"><span>衣着</span><span id="vgear">-</span></div>
<div id="gearBox" class="gearbox"></div>

<div class="row"><span>憋（膀胱）</span><span id="v1">-</span></div>
<input id="bladder" type="range" min="0" max="100" value="10">
<div class="row"><span>渴</span><span id="v2">-</span></div>
<input id="thirst" type="range" min="0" max="100" value="20">
<div class="row"><span>饿</span><span id="v3">-</span></div>
<input id="hunger" type="range" min="0" max="100" value="20">
<div class="row"><span>干净</span><span id="v4">-</span></div>
<input id="clean" type="range" min="0" max="100" value="100">

<div class="btns">
  <button data-a="drink">喝了水</button>
  <button data-a="tea">喝了茶</button>
  <button data-a="eat">吃了饭</button>
  <button data-a="snack">吃了零食</button>
  <button data-a="toilet">上了厕所</button>
  <button data-a="shower">洗了澡</button>
  <button data-a="washface">洗了把脸</button>
  <button data-a="rest">躺了一会儿</button>
</div>

<div class="line" id="cyc" style="display:none"></div>
<div class="line" id="line"></div>
<div style="margin-top:16px"><a href="/home">← 回家</a></div>

<script>
var WHO = (function(){ try { var m = String(location.search).match(/[?&]who=(ming|xiao|dad)/); return m ? m[1] : 'dad'; } catch(e) { return 'dad'; } })();
if (WHO !== 'dad') {
  // 只看，不改：把滑块和按钮藏掉，并在最上面放一条明显的提示
  document.addEventListener('DOMContentLoaded', function(){
    var t = document.getElementById('title');
    if (t) t.textContent = WHO === 'ming' ? '母亲 · 现在的身体' : '女儿 · 现在的身体';
    document.querySelectorAll('input[type=range], .btns').forEach(function(x){ x.style.display='none'; });
    // 🧬👕 2026-12-13：只读页不该出现"躯体切换"和"衣着按钮"（那是父亲自己的）。
    //    以前没藏，看她的身体却显示着"男·180 / 灰夹克"，很容易看错。
    ['bodyBtns', 'gearBox', 'awayBtns'].forEach(function (id) { var e = document.getElementById(id); if (e) e.style.display = 'none'; });
    ['vbody', 'vgear', 'vaway'].forEach(function (id) {
      var e = document.getElementById(id);
      var row = e && e.parentElement;
      if (row) row.style.display = 'none';
    });
    var sub = document.querySelector('.sub');
    if (sub) sub.textContent = '只读。她不说，就别问细节。';
    try {
      var bar = document.createElement('div');
      bar.style.cssText = 'margin:10px 0 14px;padding:10px 12px;border-radius:8px;background:#3a2a12;border:1px solid #6b4d1d;color:#f0d9a8;font:13px/1.7 "Microsoft YaHei",sans-serif';
      bar.innerHTML = '这是<b>只读</b>的一页（看她的身体），滑块动不了是正常的。'
        + '<br><a href="/body" style="color:#8fd3ff">→ 切到我自己的身体</a>';
      var host = document.querySelector('.wrap') || document.body;
      host.insertBefore(bar, host.firstChild);
    } catch (e) {}
  });
}

var K = ['bladder','thirst','hunger','clean'];
function pct(x){ return Math.round(Number(x||0)*100); }
function paint(j){
  K.forEach(function(k,i){
    var el = document.getElementById(k);
    if (el && j[k] !== undefined) { el.value = pct(j[k]); document.getElementById('v'+(i+1)).textContent = pct(j[k]) + '%'; }
  });
  document.getElementById('line').textContent = j.line || '（身体没什么事）';
  // 🌙 生理周期：只有母亲有；这一段只给父亲看，不进她的提示词
  try {
    var cy = document.getElementById('cyc');
    if (cy) {
      if (j.cycle && j.cycle.on) {
        var P = { period:'低潮', follicular:'回升', ovulation:'热期', luteal:'平稳' };   // 不写医学术语，只写身体状态
        cy.style.display = 'block';
        cy.textContent = '身体节律：第 ' + j.cycle.day + ' 天 · ' + (P[j.cycle.phase] || '') + '（距下次 ' + j.cycle.toNext + ' 天）';
      } else { cy.style.display = 'none'; }
    }
  } catch (e) { }
}
function load(){
  fetch('/api/body?who=' + (WHO)).then(function(r){return r.json();}).then(paint).catch(function(){});
}
K.forEach(function(k){
  var el = document.getElementById(k);
  el.oninput = function(){ document.getElementById('v'+(K.indexOf(k)+1)).textContent = el.value + '%'; };
  el.onchange = function(){
    var b = {}; b[k] = Number(el.value) / 100;
    fetch('/api/body', { method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify(Object.assign({who:'dad'}, b)) })
      .then(function(r){return r.json();}).then(function(){ load(); }).catch(function(){});
  };
});
document.querySelectorAll('[data-a]').forEach(function(btn){
  btn.onclick = function(){
    fetch('/api/body', { method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({who:'dad', action: btn.getAttribute('data-a')}) })
      .then(function(r){return r.json();}).then(function(){ load(); }).catch(function(){});
  };
});
// 🧬 躯体：男性 180 / 女性 145。选了就真的改（她们那边能看到）
function paintBody(){
  fetch('/api/status').then(function(r){return r.json();}).then(function(j){
    var d = (j && j.dad) || {};
    var b = d.body === '女' ? '女' : '男';   // 女＝猫娘（合并了）
    var h = Number(d.height) || (b === '男' ? 180 : 145);
    var el = document.getElementById('vbody');
    if (el) el.textContent = b + ' · ' + h;
    document.querySelectorAll('[data-body]').forEach(function(x){
      x.style.borderColor = (x.getAttribute('data-body') === b) ? '#4fd18b' : '#26333f';
    });
  }).catch(function(){});
}
document.querySelectorAll('[data-body]').forEach(function(btn){
  btn.onclick = function(){
    fetch('/api/status/set', { method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({who:'dad', body: btn.getAttribute('data-body')}) })
      .then(function(){ paintBody(); }).catch(function(){});
  };
});
paintBody();
paintAway();
load();

// ✍️ 我在做什么：自己填一句，她们那边的提示词里会带「父亲现在：…」
function paintWhat(){
  fetch('/api/status').then(function(r){ return r.json(); }).then(function(j){
    var w = ((j && j.dad && j.dad.word) || '').toString();
    var el = document.getElementById('vwhat');
    if (el) el.textContent = w || '（没写）';
    var inp = document.getElementById('whatIn');
    if (inp && document.activeElement !== inp) inp.value = w;
  }).catch(function(){});
}
(function(){
  var btn = document.getElementById('whatSave');
  var inp = document.getElementById('whatIn');
  if (!btn || !inp) return;
  var save = function(){
    var v = String(inp.value || '').trim();
    fetch('/api/status/set', { method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({ who:'dad', word: v }) })
      .then(function(){ paintWhat(); }).catch(function(){});
  };
  btn.onclick = save;
  inp.onkeydown = function(e){ if (e.key === 'Enter') save(); };
})();
paintWhat();
setInterval(paintWhat, 15000);

// 🚪 在不在家：出门了她们就别一直找他，她俩可以自己聊（有预算）
function paintAway(){
  fetch('/api/away').then(function(r){ return r.json(); }).then(function(j){
    var a = (j && j.away) || {};
    var on = !!a.away;
    var t = document.getElementById('vaway');
    if (t) t.textContent = on ? '出门了' : '在家';
    document.querySelectorAll('[data-away]').forEach(function(b){
      var want = b.getAttribute('data-away') === '1';
      b.style.borderColor = (want === on) ? '#4fd18b' : '#26333f';
    });
  }).catch(function(){});
}
document.querySelectorAll('[data-away]').forEach(function(btn){
  btn.onclick = function(){
    var want = btn.getAttribute('data-away') === '1';
    fetch('/api/away', { method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({ away: want }) })
      .then(function(){ paintAway(); }).catch(function(){});
  };
});
setInterval(load, 20000);
setInterval(paintBody, 20000);

// 👕 衣着：六个槽位，点一下就换（写进 status.dad.gear，她们也看得到）
var GEAR = null;
function paintGear(cur){
  var box = document.getElementById('gearBox');
  if (!box || !GEAR) return;
  var html = '';
  Object.keys(GEAR).forEach(function(slot){
    var now = (cur && cur[slot]) || '—';
    html += '<div class="slot">' + slot + '　现在：' + now + '</div><div class="items">';
    GEAR[slot].forEach(function(item){
      html += '<button data-slot="' + slot + '" data-item="' + item + '"' + (item === now ? ' class="on"' : '') + '>' + item + '</button>';
    });
    html += '</div>';
  });
  box.innerHTML = html;
  box.querySelectorAll('[data-slot]').forEach(function(b){
    b.onclick = function(){
      var item = b.getAttribute('data-item');
      fetch('/api/status/set', { method:'POST', headers:{'content-type':'application/json'},
        body: JSON.stringify({ who:'dad', slot: b.getAttribute('data-slot'), item: item }) })
        .then(function(){ loadGear(); }).catch(function(){});
    };
  });
}
var OPTS = { male: null, female: null };
function loadGear(){
  fetch('/api/gear/opts').then(function(r){ return r.json(); }).then(function(j){
    OPTS.male = j.male || j.couple || {};
    OPTS.female = j.female || j.couple || {};
    return fetch('/api/status');
  }).then(function(r){ return r.json(); }).then(function(j){
    var d = (j && j.dad) || {};
    // 👕 男女衣柜分开：男 → 男装，女（猫娘）→ 女装
    GEAR = (d.body === '男') ? OPTS.male : OPTS.female;
    var g = d.gear || {};
    var el = document.getElementById('vgear');
    if (el) el.textContent = ['外套','上衣','下身','鞋'].map(function(k){ return g[k] || '—'; }).join(' / ');
    paintGear(g);
  }).catch(function(){});
}
loadGear();
setInterval(loadGear, 15000);
</script>
</body></html>`;
