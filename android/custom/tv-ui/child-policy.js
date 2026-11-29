/* Android policy loads before the upstream app, including its UI fallback. */
(function () {
  'use strict';
  function state() {
    try {
      if (!window.HongguoCustomHost) return { configured: false, enabled: false, items: [] };
      return JSON.parse(window.HongguoCustomHost.childStatus());
    } catch (error) { return { configured: true, enabled: true, items: [], error: '儿童设置读取失败，请使用恢复码恢复' }; }
  }
  function allows(item) {
    var s = state();
    if (!s.enabled) return true;
    var id = String(item && (item.series_id || item.id) || '');
    return (s.items || []).some(function (row) { return String(row.series_id) === id; });
  }
  function filter(items) { return (items || []).filter(allows); }
  window.HongguoChildPolicy = { state: state, allows: allows, filter: filter };
  if (state().enabled) document.documentElement.classList.add('custom-child-enabled');
}());
