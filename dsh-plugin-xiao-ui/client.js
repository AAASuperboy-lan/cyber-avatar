// 女儿的后台面板（2026-10-30 v1.3）
// 结论（从桌面端主进程 Electron main.js 的 protocol.handle 里读出来的，不是猜的）：
//   页面跑在 dsh-app://app 上，主进程对「非 /index.html、非 /assets/*」的请求**全部转发给后端 HTTP 服务**，
//   而我们的宿主插件 dsh-plugin-xiao 就把后台挂在后端服务的 /xiao 上。
//   → 所以 iframe 用**相对路径 '/xiao'** 是对的：同源、会被转发、不会触发混合内容拦截。
//   踩过的两个坑：
//     v1.1 相对 /xiao 但当时宿主插件还没加载 → 返回 "not found"（不是路径错）
//     v1.2 改成 http://127.0.0.1:8099/ → 自定义安全协议加载 http，被 webSecurity 当混合内容挡掉（白屏）
window.__ModuleLoader__.load({
  id: 'dsh-plugin-xiao-ui',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    // 探针（2026-10-30）：我看不到渲染进程 console，就把"我到底加载到哪一步"回报给后台：
    //    /xiao/api/ui-probe 是宿主插件代理到 8099 的同源路由，不会被混合内容规则挡。
    function probe(stage, extra) {
      try {
        const q = new URLSearchParams({ stage, ...(extra || {}) });
        fetch('/xiao/api/ui-probe?' + q.toString(), { cache: 'no-store' }).catch(() => {});
      } catch { /* ignore */ }
    }
    probe('module-loaded', { href: (typeof location !== 'undefined' ? location.href : '') });
    try {
      window.addEventListener('error', (e) => probe('window-error', { msg: String((e && e.message) || '').slice(0, 200) }));
    } catch { /* ignore */ }

    // 后台地址：同源相对路径；window.__XIAO_BACKEND__ 留作兜底（换端口/独立域名时用）
    function backendUrl() {
      if (typeof window !== 'undefined' && typeof window.__XIAO_BACKEND__ === 'string' && window.__XIAO_BACKEND__) {
        return String(window.__XIAO_BACKEND__).replace(/\/+$/, '');
      }
      return '/xiao';
    }

    const S = {
      wrap: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, margin: '2px 0 0' },
      btn: {
        cursor: 'pointer', border: '1px solid var(--dsh-border, #3a4553)', background: 'transparent',
        color: 'inherit', borderRadius: 999, padding: '2px 10px', fontSize: 12,
        fontFamily: 'inherit', lineHeight: '18px',
      },
      hint: { opacity: 0.55 },
      mask: {
        position: 'fixed', inset: 0, zIndex: 2147000000, background: 'rgba(6,9,13,.74)',
        display: 'flex', flexDirection: 'column', padding: '16px 20px',
      },
      head: { display: 'flex', alignItems: 'center', gap: 10, color: '#dfe6ee', fontSize: 13, marginBottom: 8 },
      box: { flex: 1, minHeight: 0, borderRadius: 12, overflow: 'hidden', border: '1px solid #2f3a47' },
      frame: { width: '100%', height: '100%', border: 0, display: 'block', background: '#0e1116' },
    };

    function Panel({ onClose }) {
      const url = React.useMemo(backendUrl, []);
      React.useEffect(() => {
        const onKey = (e) => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
      }, [onClose]);
      return h('div', { style: S.mask, role: 'dialog', 'aria-label': '女儿的后台' },
        h('div', { style: S.head },
          h('span', null, '女儿 · 后台（大肥鱼 ↔ 女儿）'),
          h('span', { style: { opacity: 0.6, fontSize: 12 } }, url),
          h('span', { style: { flex: 1 } }),
          h('button', { type: 'button', style: S.btn, onClick: () => { try { window.open(url, '_blank'); } catch { /* ignore */ } } }, '外部打开'),
          h('button', { type: 'button', style: S.btn, onClick: onClose }, '关闭 (Esc)'),
        ),
        h('div', { style: S.box }, h('iframe', { src: url, style: S.frame, title: '女儿的后台' })),
      );
    }

    function XiaoDock() {
      const [open, setOpen] = React.useState(false);
      // 2026-11-01：面板页里的「退出后台」按钮会 postMessage 过来，这里负责把面板收起来
      React.useEffect(() => {
        function onMsg(e) {
          try { if (e && e.data && e.data.xiaoExit) { setOpen(false); probe('closed-by-page', {}); } } catch (err) { /* ignore */ }
        }
        window.addEventListener('message', onMsg);
        return () => { try { window.removeEventListener('message', onMsg); } catch (err) { /* ignore */ } };
      }, []);
      return h('div', null,
        h('div', { style: S.wrap },
          h('button', { type: 'button', style: S.btn, onClick: () => setOpen((v) => !v) }, '女儿 · 后台'),
          ),
        open ? h(Panel, { onClose: () => setOpen(false) }) : null,
      );
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        probe('apply-start', {});
        try {
          ctx.slots.inject('conversation.composer.dock', () => {
            probe('slot-inject-fired', {});
            return ctx.slots.register({
              name: 'conversation.composer.dock', id: 'xiao-dock', order: 5,
            }, XiaoDock);
          });
          probe('apply-ok', {});
        } catch (e) {
          probe('apply-error', { msg: String((e && e.message) || e).slice(0, 200) });
        }
      },
    };
  },
});
