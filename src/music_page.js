// 🎵 她的 MP3 页面 + 父亲的播放器（2026-12-20：父亲「能给我加个听音乐的功能吗？」）
export function musicHtml() {
  return `<!doctype html><html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>听音乐</title>
<style>
  :root{--bg:#0b1016;--card:#111a23;--line:#26333f;--txt:#cfe0f2;--dim:#8fa3b8;--acc:#4fd18b}
  body{margin:0;background:var(--bg);color:var(--txt);font:14px/1.7 "Microsoft YaHei",sans-serif;padding:18px}
  h1{font-size:18px;margin:0 0 14px}
  .box{max-width:760px;margin:0 auto}
  .row{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:10px 14px;margin-bottom:10px;display:flex;gap:10px;align-items:center}
  .row b{flex:1;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  button{cursor:pointer;border:1px solid var(--line);background:#16202a;color:var(--txt);border-radius:8px;padding:6px 12px;font:13px "Microsoft YaHei",sans-serif}
  button.on{border-color:var(--acc);color:var(--acc)}
  .meta{color:var(--dim);font-size:12px}
  input[type=file]{color:var(--dim);font-size:12px}
  .player{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px 16px;margin-bottom:14px}
  .nowTitle{font-size:16px;font-weight:600;margin-bottom:8px;min-height:24px}
  .bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
  .seek{width:100%;margin:8px 0 4px;accent-color:#4fd18b}
  .vol{width:120px;accent-color:#4fd18b}
  .rowNow{border-color:#2f7ac0;background:#101d2b}
  .rowNow b{color:#a9dcff}
  .playingDot{color:var(--acc);font-size:11px;margin-right:4px}
</style></head><body>
<div class="box">
  <h1>听音乐</h1>
  <div class="player">
    <div class="nowTitle" id="nowTitle">—</div>
    <div class="bar">
      <button id="prev" title="上一首">⏮</button>
      <button id="play" style="min-width:64px">▶ 播放</button>
      <button id="next" title="下一首">⏭</button>
      <button id="shuf">随机</button>
      <button id="rep">循环：关</button>
      <span class="meta" id="time">0:00 / 0:00</span>
    </div>
    <input id="seek" class="seek" type="range" min="0" max="1000" value="0">
    <div class="bar"><span class="meta">音量</span><input id="vol" class="vol" type="range" min="0" max="1" step="0.01" value="0.8"></div>
  </div>
  <div class="row"><span id="nowTxt">…</span></div>
  <div id="list"></div>
  <div class="row">
    <input id="up" type="file" accept=".mp3,.m4a,.wav,.ogg,.flac,.opus,audio/*" multiple>
    <button id="upBtn">加进曲库</button>
  </div>
  <div class="meta" id="msg"></div>
</div>
<audio id="au" preload="none"></audio>
<script>
var $ = function(id){ return document.getElementById(id); };
var TRACKS = [], cur = -1, shuffle = false, repeat = 0;   // repeat: 0 关 / 1 全部 / 2 单曲
var au = $('au');
au.volume = 0.8;
function fmt(t){ t = Math.max(0, Math.floor(Number(t) || 0)); var m = Math.floor(t / 60), s = t % 60; return m + ':' + (s < 10 ? '0' : '') + s; }
function esc(s){ return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function idOf(i){ return TRACKS[i] ? TRACKS[i].id : ''; }
function idxById(id){ for (var i = 0; i < TRACKS.length; i++) if (TRACKS[i].id === id) return i; return -1; }
function paintBar(){
  $('play').textContent = au.paused ? '▶ 播放' : '❚❚ 暂停';
  $('shuf').className = shuffle ? 'on' : '';
  $('rep').textContent = '循环：' + (repeat === 0 ? '关' : (repeat === 1 ? '全部' : '单曲'));
  $('rep').className = repeat ? 'on' : '';
  try { $('vol').value = au.volume; } catch (e) {}
  for (var i = 0; i < TRACKS.length; i++) {
    var r = document.getElementById('tr' + i);
    if (r) r.className = 'row' + (i === cur ? ' rowNow' : '');
    var dot = document.getElementById('dot' + i);
    if (dot) dot.textContent = (i === cur) ? '♫ ' : '';
  }
}
function playIndex(i, autoplay){
  if (i < 0 || i >= TRACKS.length) return;
  cur = i;
  au.src = TRACKS[i].url;
  try { au.load(); } catch (e) {}
  $('nowTitle').textContent = TRACKS[i].title;
  try { localStorage.setItem('music_cur', TRACKS[i].id); } catch (e) {}
  paintBar();
  if (autoplay !== false) { var p = au.play(); if (p && p.catch) p.catch(function(){}); }
}
function nextIndex(auto){
  if (!TRACKS.length) return -1;
  if (repeat === 2 && cur >= 0) return cur;
  if (shuffle && TRACKS.length > 1) {
    var n = cur;
    for (var k = 0; k < 20 && n === cur; k++) n = Math.floor(Math.random() * TRACKS.length);
    return n;
  }
  var j = cur + 1;
  if (j >= TRACKS.length) { if (auto && repeat === 0) return -1; j = 0; }
  return j;
}
au.addEventListener('play', paintBar);
au.addEventListener('pause', paintBar);
au.addEventListener('timeupdate', function(){
  var d = au.duration || 0, t = au.currentTime || 0;
  $('time').textContent = fmt(t) + ' / ' + fmt(d);
  if (d > 0 && document.activeElement !== $('seek')) $('seek').value = Math.round(t / d * 1000);
});
au.addEventListener('ended', function(){
  if (repeat === 2) { try { au.currentTime = 0; } catch (e) {} var p2 = au.play(); if (p2 && p2.catch) p2.catch(function(){}); return; }
  var n = nextIndex(true);
  if (n >= 0) playIndex(n); else paintBar();
});
$('play').onclick = function(){ if (cur < 0 && TRACKS.length) { playIndex(0); return; } if (au.paused) { var p = au.play(); if (p && p.catch) p.catch(function(){}); } else au.pause(); };
$('next').onclick = function(){ var n = nextIndex(false); if (n >= 0) playIndex(n); };
$('prev').onclick = function(){
  if (!TRACKS.length) return;
  if (au.currentTime > 3) { try { au.currentTime = 0; } catch (e) {} return; }
  var j = cur - 1; if (j < 0) j = TRACKS.length - 1;
  playIndex(j);
};
$('shuf').onclick = function(){ shuffle = !shuffle; paintBar(); };
$('rep').onclick = function(){ repeat = (repeat + 1) % 3; paintBar(); };
$('seek').oninput = function(){ if (au.duration) { try { au.currentTime = au.duration * (Number($('seek').value) / 1000); } catch (e) {} } };
$('vol').oninput = function(){ au.volume = Number($('vol').value); };
window.addEventListener('keydown', function(e){
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
  if (e.key === ' ') { e.preventDefault(); $('play').onclick(); }
  else if (e.key === 'ArrowRight') { $('next').onclick(); }
  else if (e.key === 'ArrowLeft') { $('prev').onclick(); }
});
function load(){
  fetch('/api/music').then(function(r){ return r.json(); }).then(function(j){
    TRACKS = j.tracks || [];
    var s = j.state || {};
    var x = s.xiao, m = s.ming;
    $('nowTxt').textContent = '女儿：' + (x ? '听《' + x.title + '》' : '没在听') + '　｜　母亲：' + (m ? '听《' + m.title + '》' : '没在听');
    var html = '';
    TRACKS.forEach(function(t, i){
      html += '<div class="row" id="tr' + i + '"><span class="playingDot" id="dot' + i + '"></span>'
        + '<b>' + (i + 1) + '. ' + esc(t.title) + '</b>'
        + '<button data-playrow="' + i + '">播放</button>'
        + '<button data-listen="xiao" data-id="' + esc(t.id) + '">女儿听</button>'
        + '<button data-listen="ming" data-id="' + esc(t.id) + '">母亲听</button></div>';
    });
    $('list').innerHTML = html;
    document.querySelectorAll('[data-playrow]').forEach(function(b){
      b.onclick = function(){ playIndex(Number(b.getAttribute('data-playrow'))); };
    });
    document.querySelectorAll('[data-listen]').forEach(function(b){
      b.onclick = function(){
        fetch('/api/music/play', { method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({ who: b.getAttribute('data-listen'), id: b.getAttribute('data-id') }) })
          .then(function(){ load(); }).catch(function(){});
      };
    });
    if (cur < 0) {
      var saved = '';
      try { saved = localStorage.getItem('music_cur') || ''; } catch (e) {}
      var k = saved ? idxById(saved) : -1;
      if (k >= 0) { cur = k; $('nowTitle').textContent = TRACKS[k].title + '（点播放）'; }
    } else if (cur >= TRACKS.length) { cur = -1; }
    paintBar();
  }).catch(function(){});
}
$('upBtn').onclick = function(){
  var files = Array.from($('up').files || []);
  if (!files.length) return;
  $('msg').textContent = '传 ' + files.length + ' 个文件…';
  (async function(){
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      var r = await fetch('/api/music/upload?name=' + encodeURIComponent(f.name), { method:'POST', body: f });
      $('msg').textContent = f.name + ' → ' + r.status;
    }
    $('up').value = '';
    load();
  })();
};
load();
setInterval(load, 15000);
</script>
</body></html>`;
}
