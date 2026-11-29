(function () {
  'use strict';
  var token = '', busy = false, current;
  function by(id) { return document.getElementById(id); }
  function command(action, extra, done) {
    if (busy) return;
    busy = true;
    var inputs = by('parent').querySelectorAll('input,button');
    Array.prototype.forEach.call(inputs, function (n) { n.disabled = true; });
    var data = { action: action, token: token };
    Object.keys(extra || {}).forEach(function (key) { data[key] = extra[key]; });
    window.HongguoPhone.request(data, function (result) {
      busy = false;
      Array.prototype.forEach.call(inputs, function (n) { n.disabled = false; });
      by('parent-pin').value = '';
      by('parent-result').textContent = result.ok ? '操作完成' : result.error;
      if (result.ok && result.token) { token = result.token; window.HongguoPhone.authenticate(token); }
      if (result.recoveryCode) by('parent-result').textContent = '恢复码（仅显示一次，请保存）：' + result.recoveryCode;
      if (result.ok && done) done(result);
      window.HongguoPhone.refresh();
    });
  }
  by('parent-auth').onsubmit = function (event) { event.preventDefault(); command('childAuth', { pin: by('parent-pin').value }, function () { window.HongguoPhone.tab('browse'); }); };
  by('parent-setup').onclick = function () {
    var pin = by('parent-pin').value;
    if (!/^\d{6}$/.test(pin)) { by('parent-result').textContent = '请先输入6位数字密码'; return; }
    if (window.prompt('再次输入密码确认') !== pin) { by('parent-result').textContent = '两次密码不一致'; return; }
    command('childSetup', { pin: pin });
  };
  by('parent-recover').onclick = function () { var code = window.prompt('输入恢复码'); if (!code) return; var pin = window.prompt('设置新的6位数字密码'); if (pin && window.prompt('再次输入新密码') === pin) command('childRecover', { code: code, newPin: pin }); };
  by('parent-change').onclick = function () { var pin = window.prompt('新的6位数字密码'); if (pin && window.prompt('再次输入新密码') === pin) command('childChange', { newPin: pin }); };
  by('child-enable').onclick = function () { command('childEnable'); };
  by('child-disable').onclick = function () { command('childDisable'); };
  by('parent-end').onclick = function () { command('childEnd', {}, function () { token = ''; window.HongguoPhone.authenticate(''); window.HongguoPhone.tab('allowed'); }); };
  window.HongguoPhoneChild = {
    render: function (state) {
      current = state;
      var child = state.child || {};
      if (!state.parent) token = '';
      by('child-state').textContent = child.error || (child.enabled ? '儿童模式已开启' : '儿童模式已关闭');
      by('parent-setup').hidden = !!child.configured;
      by('parent-actions').hidden = !state.parent;
      var locked = child.enabled && !state.parent;
      ['browse','library','account'].forEach(function (id) {
        document.querySelector('[data-tab="' + id + '"]').hidden = locked;
        if (locked) by(id).hidden = true;
      });
      if (locked) { by('filters').hidden = true; by('login-image').src = ''; }
    },
    card: function (node, item) {
      var allowed = (current.child.items || []).some(function (row) { return String(row.series_id) === String(item.id); });
      var button = document.createElement('button'); button.textContent = allowed ? '移出允许列表' : '加入允许列表';
      button.onclick = function () {
        if (allowed && !window.confirm('确定移出允许列表？正在播放此剧时将停止。')) return;
        command(allowed ? 'childRemove' : 'childAdd', allowed ? { id: item.id } : { item: { series_id: item.id, title: item.title } });
      };
      node.appendChild(button);
    },
    authorize: function (action, extra, done) { command(action, extra, done); }
  };
}());
