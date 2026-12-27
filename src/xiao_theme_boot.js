/* 2026-12-27 · 控制台亮色模式（总开关在 /console 顶栏的「☀ 亮色 / 🌙 暗色」）
 * 做法：控制台外壳用真正的浅色变量；其它所有页面（iframe 或直接打开）按原页面整体反相 + 色相回转。
 * 反相作用在 html 根上（不制造 fixed 包含块），img/video 再反相一次还原，二维码/照片/表情不受影响。
 */
(function () {
  var KEY = 'xiao_theme';
  var el = document.documentElement;
  var p = location.pathname || '/';
  var seg = p.replace(/^\/+/, '').split('/');
  var app = seg[0] || 'main';
  if (app === 'console') app = (seg.length > 1 && seg[1]) ? 'console-' + seg[1] : 'console';
  el.dataset.app = app;

  function pick() {
    try {
      var q = new URLSearchParams(location.search).get('theme');
      if (q === 'light' || q === 'dark') return q;
    } catch (e) { }
    try { return localStorage.getItem(KEY) === 'light' ? 'light' : 'dark'; } catch (e) { return 'dark'; }
  }
  function apply(t) {
    t = t === 'light' ? 'light' : 'dark';
    el.dataset.theme = t;
    el.style.colorScheme = t;
  }
  apply(pick());
  try {
    window.addEventListener('storage', function (e) { if (e.key === KEY) apply(e.newValue); });
    window.addEventListener('message', function (e) { if (e.data && e.data.type === 'xiao-theme') apply(e.data.theme); });
  } catch (e) { }
})();
