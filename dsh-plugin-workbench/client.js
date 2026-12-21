// 工作台（客户端）：输入框下方一个按钮，点开是全屏 iframe → /workbench/
// iframe 用相对路径：DSH 页面在自定义协议上，主进程会把非 /index.html、非 /assets/* 的请求转给后端，
// 也就是我们宿主插件注册的 /workbench 前缀（照 dsh-plugin-xiao-ui 的踩坑记录）。
window.__ModuleLoader__.load({
  id: 'dsh-plugin-workbench',
  factory(require) {
    const React = require('react');
    let ReactDOM = null;
    try { ReactDOM = require('react-dom'); } catch { /* 不可用就退回原位置渲染 */ }
    const h = React.createElement;
    const probe = (stage) => { try { fetch('/workbench/api/ui-log?stage=' + encodeURIComponent(stage), { cache: 'no-store' }).catch(() => {}); } catch { /* ignore */ } };
    probe('client-module');
    const S = {
      wrap: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, margin: '2px 0 0' },
      btn: {
        cursor: 'pointer', border: '1px solid var(--dsh-border, #3a4553)', background: 'transparent',
        color: 'inherit', borderRadius: 999, padding: '2px 10px', fontSize: 12,
        fontFamily: 'inherit', lineHeight: '18px',
      },
      mask: {
        position: 'fixed', inset: 0, zIndex: 2147000000, background: 'rgba(6,9,13,.74)',
        display: 'flex', flexDirection: 'column', padding: '16px 20px',
      },
      head: { display: 'flex', alignItems: 'center', gap: 10, color: '#dfe6ee', fontSize: 13, marginBottom: 8 },
      box: { flex: 1, minHeight: 0, borderRadius: 12, overflow: 'hidden', border: '1px solid #2f3a47' },
      frame: { width: '100%', height: '100%', border: 0, display: 'block', background: '#0e1116' },
    };
    function Panel({ onClose }) {
      React.useEffect(() => {
        const onKey = (e) => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
      }, [onClose]);
      return h('div', {
        style: S.mask, role: 'dialog', 'aria-label': '工作台',
        onMouseDown: (e) => { if (e.target === e.currentTarget) onClose(); },
      },
        h('div', { style: S.head },
          h('span', null, '工作台（所有会话 · 共享 · 记忆 · 人格）'),
          h('span', { style: { flex: 1 } }),
          h('button', { type: 'button', style: S.btn, onClick: () => { try { window.open('/workbench', '_blank'); } catch { /* ignore */ } } }, '外部打开'),
          h('button', { type: 'button', style: S.btn, onClick: onClose }, '关闭 (Esc)'),
        ),
        h('div', { style: S.box }, h('iframe', { src: '/workbench', style: S.frame, title: '工作台', onLoad: () => probe('iframe-load') })),
      );
    }
    function WorkbenchDock() {
      const [open, setOpen] = React.useState(false);
      // 面板页里的「关闭」/ Esc 会 postMessage 过来（iframe 里按 Esc 时父窗口收不到键盘事件）
      React.useEffect(() => {
        function onMsg(e) { try { if (e && e.data && e.data.workbenchExit) setOpen(false); } catch { /* ignore */ } }
        window.addEventListener('message', onMsg);
        return () => { try { window.removeEventListener('message', onMsg); } catch { /* ignore */ } };
      }, []);
      const panel = open ? h(Panel, { onClose: () => setOpen(false) }) : null;
      return h('div', null,
        h('div', { style: S.wrap },
          h('button', { type: 'button', style: S.btn, onClick: () => { setOpen((v) => { probe(v ? 'close' : 'open'); return !v; }); } }, '工作台'),
        ),
        panel ? (ReactDOM && typeof ReactDOM.createPortal === 'function' && document.body
          ? ReactDOM.createPortal(panel, document.body)
          : panel) : null,
      );
    }
    return {
      inject: ['slots'],
      apply(ctx) {
        try {
          probe('apply');
          ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register(
            { name: 'conversation.composer.dock', id: 'workbench-dock', order: 6 }, WorkbenchDock));
        } catch (e) {
          try { console.warn('[workbench] dock 注册失败：' + (e && e.message ? e.message : e)); } catch { /* ignore */ }
        }
      },
    };
  },
});
