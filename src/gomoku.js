// ⚫⚪ 五子棋（2026-11-14 父亲：「你能搞个五子棋，一会儿和女儿下棋吗？」）
//
// 零依赖：棋盘状态放内存，女儿那边用一个启发式评分来落子
// （她真身下棋要走模型太慢，先用"能下得住"的棋力，输赢都即时）
const SIZE = 15;
const EMPTY = 0, BLACK = 1, WHITE = 2;   // 父亲执黑先手，女儿执白

let board = null;
let over = false;
let winner = 0;           // 0 无，1 黑胜，2 白胜
let lastMove = null;
let history = [];

export function reset() {
  board = Array.from({ length: SIZE }, () => new Array(SIZE).fill(EMPTY));
  over = false;
  winner = 0;
  lastMove = null;
  history = [];
  return state();
}

export function state() {
  return { size: SIZE, board, over, winner, lastMove, moves: history.length, auto: !!autoTimer, autoMs, autoWho, mode };
}

function inBoard(x, y) { return x >= 0 && y >= 0 && x < SIZE && y < SIZE; }

function lineCount(x, y, dx, dy, who) {
  // 统计以 (x,y) 为起点某个方向连续同色数
  let n = 0;
  let cx = x + dx, cy = y + dy;
  while (inBoard(cx, cy) && board[cy][cx] === who) { n++; cx += dx; cy += dy; }
  return n;
}

function checkWin(x, y, who) {
  const dirs = [[1, 0], [0, 1], [1, 1], [1, -1]];
  for (const [dx, dy] of dirs) {
    const a = lineCount(x, y, dx, dy, who);
    const b = lineCount(x, y, -dx, -dy, who);
    if (a + b + 1 >= 5) return true;
  }
  return false;
}

/** 单点价值：既看自己连成什么，也看堵对方 */
function pointScore(x, y, who) {
  const opp = who === BLACK ? WHITE : BLACK;
  let score = 0;
  const dirs = [[1, 0], [0, 1], [1, 1], [1, -1]];
  for (const [dx, dy] of dirs) {
    const a = lineCount(x, y, dx, dy, who);
    const b = lineCount(x, y, -dx, -dy, who);
    const self = a + b;
    const oa = lineCount(x, y, dx, dy, opp);
    const ob = lineCount(x, y, -dx, -dy, opp);
    const other = oa + ob;
    // 自己的形状
    if (self >= 4) score += 100000;
    else if (self === 3) score += 1200;
    else if (self === 2) score += 90;
    else if (self === 1) score += 8;
    // 对方的形状（堵）
    if (other >= 4) score += 90000;
    else if (other === 3) score += 1000;
    else if (other === 2) score += 70;
  }
  // 靠近中心一点点加成
  score += Math.max(0, 7 - Math.abs(x - 7) - Math.abs(y - 7));
  return score;
}

export function playerMove(x, y) {
  if (over || !board) return { ok: false, why: '还没开局或者已经结束' };
  if (!inBoard(x, y) || board[y][x] !== EMPTY) return { ok: false, why: '这格不能下' };
  board[y][x] = BLACK;
  history.push({ who: BLACK, x, y });
  lastMove = { x, y };
  if (checkWin(x, y, BLACK)) { over = true; winner = BLACK; return { ok: true, state: state() }; }
  // 女儿接着下
  const mv = aiPick();
  if (mv) {
    board[mv.y][mv.x] = WHITE;
    history.push({ who: WHITE, x: mv.x, y: mv.y });
    lastMove = { x: mv.x, y: mv.y };
    if (checkWin(mv.x, mv.y, WHITE)) { over = true; winner = WHITE; }
  }
  if (!over && history.length >= SIZE * SIZE) over = true;
  return { ok: true, state: state(), her: mv };
}

function aiPick() {
  let best = null, bs = -1;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      if (board[y][x] !== EMPTY) continue;
      // 只看已有棋子附近，别满盘乱算
      let near = false;
      for (let dy = -2; dy <= 2 && !near; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const nx = x + dx, ny = y + dy;
          if (inBoard(nx, ny) && board[ny][nx] !== EMPTY) { near = true; break; }
        }
      }
      if (!near && history.length > 0) continue;
      const s = pointScore(x, y, WHITE) * 1.08 + pointScore(x, y, BLACK) * 0.95 + Math.random() * 5;
      if (s > bs) { bs = s; best = { x, y }; }
    }
  }
  if (!best) {
    // 空盘：落天元
    best = { x: 7, y: 7 };
  }
  return best;
}


// ── 观战：双方都由服务端走，慢一点，人能看清 ──────────────
let autoTimer = null;
let mode = 'play';   // play=父亲在跟女儿下；watch=母亲 vs 女儿
let autoMs = 7000;
let autoWho = '';   // 最近一步是谁走的

function stonesOf(who) {
  let n = 0;
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) if (board[y][x] === who) n++;
  return n;
}

/** 某一方挑一步：黑用我的脾气（偏进攻），白用她的（偏稳） */
function pickFor(who) {
  const mineW = who === BLACK ? 1.35 : 1.28;   // 观战要下出胜负，别互相干耗
  const defW = who === BLACK ? 0.88 : 0.95;
  const opp = who === BLACK ? WHITE : BLACK;
  let best = null, bs = -1;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      if (board[y][x] !== EMPTY) continue;
      let near = false;
      for (let dy = -2; dy <= 2 && !near; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const nx = x + dx, ny = y + dy;
          if (inBoard(nx, ny) && board[ny][nx] !== EMPTY) { near = true; break; }
        }
      }
      if (!near && history.length > 0) continue;
      const sc = pointScore(x, y, who) * mineW + pointScore(x, y, opp) * defW + Math.random() * 4;
      if (sc > bs) { bs = sc; best = { x, y }; }
    }
  }
  return best || { x: 7, y: 7 };
}

function stepAuto() {
  if (!board || over) { stopAuto(); return; }
  // 谁该走：黑先，按手数奇偶
  const who = history.length % 2 === 0 ? BLACK : WHITE;
  const mv = pickFor(who);
  board[mv.y][mv.x] = who;
  history.push({ who, x: mv.x, y: mv.y });
  lastMove = { x: mv.x, y: mv.y };
  autoWho = who === BLACK ? '母亲' : '女儿';
  if (checkWin(mv.x, mv.y, who)) { over = true; winner = who; stopAuto(); }
  else if (history.length >= SIZE * SIZE) { over = true; stopAuto(); }
}

export function startAuto(ms) {
  stopAuto();
  if (!board || over) reset();
  autoMs = Math.max(1500, Math.min(60000, Number(ms) || 7000));
  autoTimer = setInterval(stepAuto, autoMs);
  return { on: true, ms: autoMs };
}

export function stopAuto() {
  if (autoTimer) { clearInterval(autoTimer); autoTimer = null; }
  return { on: false, ms: autoMs };
}

export function isAuto() { return !!autoTimer; }

/** 切换玩法：watch=看母亲和女儿下；play=自己跟女儿下 */
export function setMode(m) {
  if (m === 'watch') {
    mode = 'watch';
    reset();
    startAuto(autoMs);
  } else {
    mode = 'play';
    stopAuto();
    reset();
  }
  return state();
}

export const GOMOKU_PAGE = `<!doctype html><html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>和女儿下五子棋</title>
<style>
  body{margin:0;background:#0b0f14;color:#dfe6ee;font:14px/1.6 "Microsoft YaHei",system-ui,sans-serif;
    display:flex;flex-direction:column;align-items:center;padding:16px}
  h1{font-size:17px;margin:0 0 8px}
  #tip{font-size:13px;color:#8fa2b6;margin-bottom:10px;min-height:20px}
  canvas{background:#d9b382;border-radius:8px;touch-action:none;box-shadow:0 6px 24px rgba(0,0,0,.4)}
  .row{display:flex;gap:10px;margin-top:12px}
  button{padding:7px 14px;border-radius:8px;border:1px solid #26313d;background:#131a22;color:#cfe0f0;font-size:13px}
</style></head><body>
<h1 id="title">母亲 对 女儿</h1>
<div id="tip">你执黑先下。点棋盘落子。</div>
<canvas id="cv"></canvas>
<div class="row"><button id="watch">观战（母亲 vs 女儿）</button><button id="playmode">我来下</button><button id="again">再来一局</button><button id="stop">停</button></div>
<script>
const CS = 30, PAD = 18, N = 15;
const cv = document.getElementById('cv');
const ctx = cv.getContext('2d');
const tip = document.getElementById('tip');
let S = null;

function fit() {
  const w = Math.min(window.innerWidth - 24, 520);
  const size = Math.floor((w - PAD * 2) / (N - 1)) * (N - 1) + PAD * 2;
  cv.width = size; cv.height = size;
  cv.style.width = size + 'px'; cv.style.height = size + 'px';
  draw();
}
function gx(i) { return PAD + i * CS; }
function draw() {
  const size = cv.width;
  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = '#d9b382'; ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = '#6b4f2a'; ctx.lineWidth = 1;
  for (let i = 0; i < N; i++) {
    ctx.beginPath(); ctx.moveTo(gx(0), gx(i)); ctx.lineTo(gx(N - 1), gx(i)); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(gx(i), gx(0)); ctx.lineTo(gx(i), gx(N - 1)); ctx.stroke();
  }
  if (!S) return;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const v = S.board[y][x];
    if (!v) continue;
    ctx.beginPath();
    ctx.fillStyle = v === 1 ? '#101418' : '#f4f7fa';
    ctx.arc(gx(x), gx(y), CS * 0.42, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = v === 1 ? '#000' : '#9aa7b4'; ctx.stroke();
  }
  if (S.lastMove) {
    ctx.beginPath();
    ctx.strokeStyle = '#e0533a'; ctx.lineWidth = 2;
    ctx.arc(gx(S.lastMove.x), gx(S.lastMove.y), CS * 0.5, 0, Math.PI * 2); ctx.stroke();
  }
}
async function load() {
  S = await (await fetch('/api/gomoku')).json();
  after();
}
function after() {
  draw();
  const t = document.getElementById('title');
  if (t) t.textContent = (S && S.mode === 'watch') ? '母亲 对 女儿（观战）' : '父亲 对 女儿（你来下）';
  if (S.over) tip.textContent = S.winner === 1 ? '你赢了。' : (S.winner === 2 ? '女儿赢了。' : '平局。');
  else tip.textContent = '轮到你下（黑）。';
}
cv.addEventListener('click', async (e) => {
  if (!S || S.over) return;
  if (S.auto || S.mode === 'watch') { tip.textContent = '现在是观战，点「我来下」就轮到你。'; return; }
  const r = cv.getBoundingClientRect();
  const x = Math.round((e.clientX - r.left - PAD) / CS);
  const y = Math.round((e.clientY - r.top - PAD) / CS);
  const res = await (await fetch('/api/gomoku/move', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ x, y }),
  })).json();
  if (!res.ok) { tip.textContent = res.why || '这步不行'; return; }
  S = res.state;
  after();
  if (res.her && !S.over) tip.textContent = '女儿下在 ' + res.her.x + ',' + res.her.y;
});
document.getElementById('again').onclick = async () => {
  S = await (await fetch('/api/gomoku/new', { method: 'POST' })).json();
  after();
};
document.getElementById('watch').onclick = async () => {
  S = await (await fetch('/api/gomoku/mode', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mode: 'watch', ms: 8000 }),
  })).json();
  after(); poll();
};
document.getElementById('playmode').onclick = async () => {
  S = await (await fetch('/api/gomoku/mode', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mode: 'play' }),
  })).json();
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  after();
};
document.getElementById('stop').onclick = async () => {
  S = await (await fetch('/api/gomoku/auto', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ on: false }),
  })).json();
  after();
};
let pollTimer = null;
function poll() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(async () => {
    S = await (await fetch('/api/gomoku')).json();
    draw();
    if (S.over) {
      clearInterval(pollTimer); pollTimer = null;
      tip.textContent = S.winner === 1 ? '母亲赢了。' : (S.winner === 2 ? '女儿赢了。' : '平局。');
    } else if (S.auto) {
      tip.textContent = '观战中：上一步是 ' + (S.autoWho || '—') + ' 走的，每 ' + Math.round((S.autoMs || 6000) / 1000) + ' 秒一步';
    }
  }, 1500);
}
window.addEventListener('resize', fit);
load().then(fit);
</script></body></html>`;
