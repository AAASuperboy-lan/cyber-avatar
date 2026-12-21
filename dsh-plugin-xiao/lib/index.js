// 🐟 女儿的后台 —— DSH 宿主侧插件（2026-10-21 爸爸：「后台，你加插件吧」）
//
// 只干一件事：在 DSH 自己的端口上挂 /xiao（后台页面）和 /xiao/api/*（它用到的接口），
// 代理到 8099 那个「大肥鱼 ↔ 女儿」后台。同源，页面里不用跨域。
//
// 踩过的坑（2026-10-21）：cordis 的 ctx.inject(deps, cb) 会派生一个**子上下文**给 cb，
//   服务必须从 cb 参数里取（c.webServer）；拿外层 ctx.webServer 会直接报
//   'cannot get property "webServer" without inject'，插件就静默不生效。
// 刻意写得怂：全过程 try/catch，任何异常只打日志、绝不抛——插件把 DSH 搞挂等于砸爸爸的界面。
export const name = 'xiao-backend';

const BACKEND = 'http://127.0.0.1:8099';

function proxy(req, res, targetPath) {
  const url = new URL(BACKEND + targetPath);
  import('node:http').then(({ default: http }) => {
    const up = http.request(url, { method: req.method, headers: { ...req.headers, host: url.host } }, (r) => {
      res.writeHead(r.statusCode || 502, r.headers);
      r.pipe(res);
    });
    up.on('error', (e) => {
      res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('后台服务（8099）没在跑：' + e.message + '\n先在项目里跑：node tools\\xiao_backend.mjs');
    });
    req.pipe(up);
  }).catch((e) => res.writeHead(500).end('proxy error: ' + e.message));
}

export function apply(ctx) {
  const setup = (c) => {
    try {
      const ws = (c && c.webServer) || (ctx && ctx.webServer);
      if (!ws || typeof ws.register !== 'function') {
        console.warn('[xiao] 没拿到 webServer.register，插件跳过（DSH 不受影响）');
        return;
      }
      const off = ws.register({ kind: 'exact', path: '/xiao', handler: (req, res) => proxy(req, res, '/') });
      try { if (c && typeof c.on === 'function') c.on('dispose', () => { try { off(); } catch { /* ignore */ } }); } catch { /* ignore */ }
      ws.register({
        kind: 'prefix',
        path: '/xiao/api',
        handler: (req, res) => proxy(req, res, String(req.url || '').replace(/^\/xiao/, '')),
      });
      console.log('[xiao] 后台已挂到 /xiao → ' + BACKEND);
    } catch (e) {
      console.warn('[xiao] 挂路由失败（DSH 不受影响）：' + e.message);
    }
  };
  try {
    if (typeof ctx.inject === 'function') ctx.inject(['webServer'], setup);
    else setup(ctx);
  } catch (e) {
    console.warn('[xiao] 插件加载失败（DSH 不受影响）：' + e.message);
  }
}
