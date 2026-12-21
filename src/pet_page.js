// 😼 皮套页（2026-11-08 / 11-13）：本地渲染 Live2D，透明背景
//
// 用 pixi + pixi-live2d-display（已下到 data/pet/lib，不联网）
// 模型：data/vts_raw/jk黑猫/jk盐.model3.json（35 个表情）
//
// 页面能做的：
//   · 显示模型、待机动作、随鼠标视线跟随
//   · 切表情：POST /api/pet/expr {mood:'warm'} 或 {file:'脸红.exp3.json'}
//   · 说话时张嘴（口型）：POST /api/pet/mouth {open:0~1}
//   · 换装（隐藏/显示部件）：POST /api/pet/gear {part:'帽子', visible:true}
export function petPage() {
  return `<!doctype html><html lang="zh-CN"><head>
<meta charset="utf-8">
<title>女儿 · 皮套</title>
<style>
  html,body{margin:0;height:100%;background:transparent;overflow:hidden}
  body.chroma{background:#00ff00}
  canvas{display:block}
  #hint{position:fixed;left:10px;bottom:8px;font:12px "Microsoft YaHei",sans-serif;
    color:rgba(140,160,190,.55);background:rgba(10,14,20,.35);padding:2px 8px;border-radius:8px}
</style></head><body>
<div id="hint">加载模型…</div>
<script src="/pet/lib/pixi.min.js"></script>
<script src="/pet/lib/live2dcubismcore.min.js"></script>
<script src="/pet/lib/index.min.js"></script>
<script src="/pet/lib/cubism4.min.js"></script>
<script>
const hint = document.getElementById('hint');
const CHROMA = new URLSearchParams(location.search).get('chroma') === '1';
if (CHROMA) document.body.classList.add('chroma');
// 拖动：把鼠标移动告诉壳（壳里用 Cursor.Position 跟）
function post(msg) { try { window.chrome.webview.postMessage(msg); } catch (e) {} }
window.addEventListener('mousedown', (e) => { if (e.button === 0) { post('drag'); } });
window.addEventListener('mouseup', () => post('dragend'));
window.addEventListener('contextmenu', (e) => { e.preventDefault(); post('menu'); });
// 把页面上的错发回服务器（我打不开浏览器，只能靠这个看）
function petLog(msg) {
  try { fetch('/api/pet/log', { method: 'POST', body: String(msg).slice(0, 700) }); } catch (e) {}
}
window.addEventListener('error', (e) => petLog('ERROR ' + e.message + ' @' + (e.filename || '').split('/').pop() + ':' + e.lineno));
window.addEventListener('unhandledrejection', (e) => petLog('REJECT ' + (e.reason && e.reason.message || e.reason)));
petLog('--- 页面打开 ' + navigator.userAgent.slice(0, 60));
if (!window.PIXI) petLog('PIXI 没加载上');
else petLog('PIXI ' + (PIXI.VERSION || '?') + ' | live2d-display: ' + (PIXI.live2d ? '有' : '没有'));
const MODEL = '/pet/model/jk%E7%9B%90.model3.json';

const FRAMES = new URLSearchParams(location.search).get('frames') === '1';
const app = new PIXI.Application({
  backgroundAlpha: FRAMES ? 1 : 0,
  backgroundColor: FRAMES ? 0x00ff00 : 0x000000,
  preserveDrawingBuffer: FRAMES,
  antialias: true,
  autoStart: true,
  resizeTo: window,
  view: document.createElement('canvas'),
});
document.body.appendChild(app.view);

let model = null;

PIXI.live2d.Live2DModel.from(MODEL, { autoInteract: false, autoUpdate: true })
  .then((m) => {
    model = m;
    app.stage.addChild(model);

    const fit = () => {
      const s = Math.min(window.innerWidth / model.internalModel.width,
                         window.innerHeight / model.internalModel.height) * 0.92;
      model.scale.set(s);
      model.x = window.innerWidth / 2 - (model.internalModel.width * s) / 2;
      model.y = window.innerHeight - model.internalModel.height * s;
    };
    fit();
    window.addEventListener('resize', fit);

    // 鼠标跟随视线
    window.addEventListener('pointermove', (e) => {
      try {
        const cx = window.innerWidth / 2, cy = window.innerHeight / 2;
        model.focus(e.clientX - cx, e.clientY - cy, false);
      } catch (err) {}
    });

    petLog('模型加载成功');
    hint.textContent = '模型已加载';
    setTimeout(() => { hint.style.display = 'none'; }, 4000);
    poll();
  })
  .catch((e) => {
    hint.textContent = '模型加载失败：' + e.message;
    petLog('模型加载失败: ' + (e && e.message));
    console.error(e);
  });

// ---- 轮询状态栏情绪 + 表情指令 ----
let lastMood = '';
async function poll() {
  for (;;) {
    try {
      const r = await fetch('/api/pet/cmd', { cache: 'no-store' });
      const j = await r.json();
      if (j && j.mood && j.mood !== lastMood && model) {
        lastMood = j.mood;
        if (j.expression) {
          await model.expression(j.expression);
        }
        if (typeof j.mouth === 'number') openMouth(j.mouth);
      }
    } catch (e) { /* 忽略 */ }
    await new Promise((r) => setTimeout(r, 1200));
  }
}

let mouthTarget = 0;
function openMouth(v) {
  mouthTarget = Math.max(0, Math.min(1, Number(v) || 0));
  try {
    const core = model.internalModel.coreModel;
    core.setParameterValueById('ParamMouthOpenY', Math.max(0, Math.min(1, v)));
  } catch (e) {}
}

// 支持外部直接调（控制台/别的页面）
window.petExpr = async (file) => { if (model) await model.expression(file); };
window.petMouth = openMouth;
// 每帧把嘴型平滑推过去（说话/闭嘴都软一点）
let mouthNow = 0;
setInterval(() => {
  if (!model) return;
  mouthNow += (mouthTarget - mouthNow) * 0.35;
  try { model.internalModel.coreModel.setParameterValueById("ParamMouthOpenY", mouthNow); } catch (e) {}
}, 60);
</script></body></html>`;
}
