(function () {
  'use strict';
  var digits = '', timer, identity = '', scope;
  function clear() { clearTimeout(timer); digits = ''; identity = ''; var n = document.getElementById('custom-digit-hint'); if (n) n.parentNode.removeChild(n); }
  function hint(value) { var n = document.getElementById('custom-digit-hint'); if (!n) { n = document.createElement('div'); n.id = 'custom-digit-hint'; n.className = 'custom-menu-notice'; document.body.appendChild(n); } n.textContent = value; }
  function submit() {
    var runtime = window.HongguoCustomRuntime, state = runtime.snapshot(), value = Number(digits);
    clearTimeout(timer);
    if (state.seriesId !== identity || state.scope !== scope || !state.active) { clear(); return; }
    var result = runtime.dispatch({ action: 'episode', value: value, scope: scope, seriesId: identity });
    digits = ''; identity = ''; hint(result.ok ? '正在播放第 ' + value + ' 集' : result.error);
    timer = setTimeout(clear, 2500);
  }
  function beforeKey(key, repeat) {
    var runtime = window.HongguoCustomRuntime;
    if (!runtime) return false;
    var p = runtime.presentation(), s = runtime.snapshot(), active = document.activeElement;
    if (!p.player || !s.active || p.overlay || active && /INPUT|TEXTAREA|SELECT/.test(active.tagName)) { clear(); return false; }
    if (/^[0-9]$/.test(key)) {
      if (repeat) return true;
      if (identity !== s.seriesId || scope !== s.scope) clear();
      identity = s.seriesId; scope = s.scope; digits = (digits + key).slice(-4);
      hint('跳转第 ' + Number(digits) + ' 集 · 确定立即跳转'); clearTimeout(timer); timer = setTimeout(submit, 1200); return true;
    }
    if (digits && key === 'Enter') { if (!repeat) submit(); return true; }
    if (digits && (key === 'Escape' || key === 'Backspace')) { clear(); return true; }
    return false;
  }
  document.addEventListener('visibilitychange', clear);
  window.HongguoCustomNavigation = { beforeKey: beforeKey, clear: clear };
}());
