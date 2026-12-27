// 🌙 她的皮套（家页面里的 Live2D 舞台）
// 2026-11-23 父亲：先搞定皮套在家显示
export const XIAO_LIVE2D_PAGE = `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<title>女儿 · 在家</title>
<style>
  html,body{margin:0;height:100%;background:#0b1016;overflow:hidden}
  #stage{position:fixed;inset:0}
  #bar{position:fixed;left:0;right:0;bottom:0;display:flex;gap:8px;align-items:center;justify-content:center;
       padding:10px 12px 14px;font:12px/1 "Microsoft YaHei",sans-serif;color:#9fb0c4;
       background:linear-gradient(to top,rgba(6,10,15,.9),rgba(6,10,15,0))}
  #bar select,#bar button{padding:5px 10px;border-radius:6px;border:1px solid #26333f;background:#111a22;color:#9fb0c4;font:12px "Microsoft YaHei",sans-serif}
  #bar button:hover{border-color:#3a6f9e;color:#dceaf8}
  #tip{position:fixed;top:12px;left:12px;font:12px/1.6 "Microsoft YaHei",sans-serif;color:#7c93a8}
  #err{position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);max-width:80%;font:13px/1.7 "Microsoft YaHei",sans-serif;color:#e05555;white-space:pre-wrap}
</style>
</head><body>
<div id="stage"></div>
<div id="tip">女儿<br><span id="state"></span></div>
<div id="err"></div>
<div id="bar">
  <select id="expr"><option value="">表情</option></select>
  <button id="blink">眨眼</button>
  <button id="talk">说一句</button>
  <a id="goHome" href="/home" style="color:#7c93a8">回家</a>
</div>
<script src="/live2d/vendor/pixi.js"></script>
<script src="/live2d/vendor/core.js"></script>
<script src="/live2d/vendor/display-cubism4.js"></script>
<script>
(function(){
  if (/[?&]embed=1/.test(location.search)) { var __gh = document.getElementById('goHome'); if (__gh) __gh.style.display = 'none'; }
  var errBox = document.getElementById('err');
  function fail(msg){ errBox.textContent = String(msg); console.error(msg); }
  window.addEventListener('error', function(e){ fail('脚本出错：' + (e.message || e.error)); });

  var DBG = 'PIXI=' + typeof window.PIXI + ' CORE=' + typeof window.Live2DCubismCore + ' L2D=' + typeof (window.PIXI && window.PIXI.live2d);
  var PIXI = window.PIXI;
  if (!PIXI) return fail('pixi 没加载 | ' + DBG);
  if (!window.Live2DCubismCore) return fail('Cubism core 没加载 | ' + DBG);
  var L2D = window.PIXI.live2d;
  if (!L2D) return fail('display 没加载 | ' + DBG);

  function setSwitch(on, who) {
    return fetch('/api/house', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ live2d: on ? 'on' : 'off', who: who || 'dad' }) }).then(function (r) { return r.json(); });
  }
  function currentState() {
    return fetch('/api/live2d/state').then(function (r) { return r.json(); }).then(function (j) {
      var v = j || {};   // 这个接口把 on/by 放在最外层
      return { on: v.on !== false, by: v.by || '' };
    }).catch(function () { return { on: true, by: '' }; });
  }
  function showOff() {
    var e = document.getElementById('err');
    if (!e) return;
    e.style.color = '#8fa3b8';
    e.textContent = '';
    var t1 = document.createElement('div'); t1.textContent = '皮套关着'; e.appendChild(t1);
    var t2 = document.createElement('div'); t2.style.cssText = 'font-size:12px;color:#5d6f80;margin:6px 0 14px'; t2.textContent = '谁都能打开'; e.appendChild(t2);
    ['dad', 'ming', 'xiao'].forEach(function (who) {
      var b = document.createElement('button');
      b.textContent = (who === 'dad' ? '父亲' : who === 'ming' ? '母亲' : '女儿') + ' 打开';
      b.onclick = function () { setSwitch(true, who).then(function () { location.reload(); }); };
      e.appendChild(b);
      e.appendChild(document.createTextNode(' '));
    });
  }

  currentState().then(function (st) {
    if (!st.on) { showOff(); return; }
    boot();
  });

  function boot() {
  var app = new PIXI.Application({ backgroundAlpha: 0, antialias: true, resolution: Math.min(2, window.devicePixelRatio || 1), autoStart: true });
  app.view.style.width = '100%'; app.view.style.height = '100%';
  document.getElementById('stage').appendChild(app.view);

  // 背景：她房间里那种暗一点的暖色
  var bg = new PIXI.Graphics();
  bg.beginFill(0x121a22); bg.drawRect(0, 0, 1, 1); bg.endFill();
  app.stage.addChild(bg);
  function fitBg(){ bg.width = app.screen.width; bg.height = app.screen.height; }
  fitBg();


  var model = null;
  L2D.Live2DModel.from('/live2d/model/jk盐.model3.json', { autoInteract: false, idleMotionGroup: 'Idle' })
    .then(function (m) {
      model = m;
      app.stage.addChild(m);

      function layout() {
        fitBg();
        var im = m.internalModel || {};
        var w = Number(im.originalWidth) || m.width || 1;
        var h = Number(im.originalHeight) || m.height || 1;
        // 画布比屏幕大/小都按高度铺满，再留一点头顶空间
        var s = (app.screen.height / h) * 1.02;
        m.scale.set(s);
        m.x = app.screen.width / 2 - (w * s) / 2;
        m.y = app.screen.height / 2 - (h * s) / 2 - app.screen.height * 0.02;
      }
      layout();
      window.addEventListener('resize', layout);

      // 表情下拉
      var sel = document.getElementById('expr');
      var defs = (m.internalModel && m.internalModel.settings && m.internalModel.settings.expressions) || [];
      defs.forEach(function (d, i) {
        var o = document.createElement('option');
        o.value = String(i); o.textContent = d.Name || ('表情' + (i + 1));
        sel.appendChild(o);
      });
      sel.onchange = function () { try { m.expression(sel.value === '' ? undefined : Number(sel.value)); } catch (e) {} };

      document.getElementById('blink').onclick = function () { try { m.internalModel.coreModel.setParameterValueById('ParamEyeLOpen', 0); m.internalModel.coreModel.setParameterValueById('ParamEyeROpen', 0); setTimeout(function () { m.internalModel.coreModel.setParameterValueById('ParamEyeLOpen', 1); m.internalModel.coreModel.setParameterValueById('ParamEyeROpen', 1); }, 130); } catch (e) {} };

      // 说一句：先用 placeholder 让嘴动几下（真 TTS 接上后改这里）
      var talking = 0;
      document.getElementById('talk').onclick = function () {
        talking = Date.now() + 1600;
      };
      var t = 0;
      setInterval(function () {
        t += 0.05;
        if (Date.now() < talking) {
          var v = (Math.sin(t * 22) * 0.5 + 0.5) * 0.85;
          try { m.internalModel.coreModel.setParameterValueById('ParamMouthOpenY', v); } catch (e) {}
        } else {
          try { m.internalModel.coreModel.setParameterValueById('ParamMouthOpenY', 0.06 + Math.sin(t * 1.2) * 0.02); } catch (e) {}
        }
        // 呼吸摆动
        try {
          m.internalModel.coreModel.setParameterValueById('ParamAngleX', Math.sin(t * 0.7) * 4);
          m.internalModel.coreModel.setParameterValueById('ParamAngleY', Math.sin(t * 0.9) * 2);
          m.internalModel.coreModel.setParameterValueById('ParamBodyAngleX', Math.sin(t * 0.5) * 2);
        } catch (e) {}
      }, 50);

      document.getElementById('state').textContent = '在' + (window.__place || '小卧');
    })
    .catch(function (e) { fail('模型加载失败：' + (e && e.message ? e.message : e)); });
  }
})();
</script>
</body></html>`;
