(function () {
  'use strict';
  var token = '', busy = false, current, cardDialog = null;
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
  function cardAuthorization(item, allowed, anchor) {
    if (cardDialog) return;
    if(token){
      if(busy)return;busy=true;anchor.disabled=true;
      var action={action:allowed?'childRemove':'childAdd',token:token};
      if(allowed)action.id=item.id;else action.item={series_id:item.id,title:item.title};
      window.HongguoPhone.request(action,function(result){
        busy=false;anchor.disabled=false;
        if(result.ok){window.HongguoPhone.message(allowed?'已移出儿童列表':'已加入儿童列表');window.HongguoPhone.refresh();}
        else if(/验证家长|密码/.test(result.error||'')){token='';window.HongguoPhone.authenticate('');cardAuthorization(item,allowed,anchor);}
        else{window.HongguoPhone.message(result.error);window.HongguoPhone.refresh();}
      });return;
    }
    var overlay = document.createElement('div'); overlay.className = 'child-password-overlay'; overlay.setAttribute('role','dialog'); overlay.setAttribute('aria-modal','true'); overlay.setAttribute('aria-labelledby','child-password-title');
    var form = document.createElement('form'); form.className = 'child-password-panel'; overlay.appendChild(form);
    var heading = document.createElement('h2'); heading.id = 'child-password-title'; heading.textContent = allowed ? '移出儿童列表' : '加入儿童列表'; form.appendChild(heading);
    var name = document.createElement('p'); name.textContent = item.title; form.appendChild(name);
    var note = document.createElement('p'); note.className = 'hint'; note.textContent = allowed ? '请输入儿童密码确认移出。正在播放此剧时将停止。' : '请输入儿童密码，验证通过后加入本季剧集。'; form.appendChild(note);
    var configured = current && current.child && current.child.configured;
    var input, submit, waiting = false, sent = false;
    var status = document.createElement('p'); status.className = 'child-password-status'; status.setAttribute('role','status'); status.setAttribute('aria-live','polite');
    if (configured) {
      var label = document.createElement('label'); label.textContent = '儿童密码'; input = document.createElement('input'); input.type = 'password'; input.setAttribute('inputmode','numeric'); input.setAttribute('autocomplete','off'); input.maxLength = 6; input.required = true; label.appendChild(input); form.appendChild(label);
      submit = document.createElement('button'); submit.type = 'submit'; submit.className = 'primary'; submit.textContent = allowed ? '验证并移出' : '验证并加入'; form.appendChild(submit);
    } else {
      note.textContent = '尚未设置儿童密码，请先在家长管理中设置。';
      submit = document.createElement('button'); submit.type = 'button'; submit.textContent = '前往家长管理'; submit.onclick = function () { close(); window.HongguoPhone.tab('parent'); }; form.appendChild(submit);
    }
    var cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = '返回'; cancel.onclick = close; form.appendChild(cancel); form.appendChild(status);
    function close() {
      if (sent) return;
      if (input) input.value = '';
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay); if (cardDialog === overlay) cardDialog = null;
      var target = anchor;
      if (!target || !document.documentElement.contains(target)) {
        var cards = by('cards').querySelectorAll('[data-drama-id]');
        for (var i=0;i<cards.length;i++) if (cards[i].getAttribute('data-drama-id')===String(item.id)) target=cards[i].querySelector('.child-list-action');
      }
      if (target && document.documentElement.contains(target)) target.focus();
    }
    function finishFailure(message) { waiting=false;sent=false;submit.disabled=false;cancel.disabled=false;if(input){input.disabled=false;input.focus();}status.textContent=message||'操作失败，请重试'; }
    form.onsubmit = function (event) {
      event.preventDefault(); if (!configured || waiting) return;
      var pin=input.value;input.value='';
      if (!/^\d{6}$/.test(pin)) { status.textContent='请输入6位数字儿童密码';input.focus();return; }
      waiting=true;submit.disabled=true;input.disabled=true;status.textContent='正在验证密码…';
      window.HongguoPhone.request({action:'childAuth',pin:pin},function(auth){
        if(cardDialog!==overlay)return;
        if(!auth.ok || !auth.token){finishFailure(auth.error||'密码验证失败');return;}
        token=auth.token;window.HongguoPhone.authenticate(token);
        sent=true;cancel.disabled=true;status.textContent='正在更新儿童列表…';
        var action={action:allowed?'childRemove':'childAdd',token:auth.token};
        if(allowed)action.id=item.id;else action.item={series_id:item.id,title:item.title};
        window.HongguoPhone.request(action,function(result){
          sent=false;
          if(cardDialog===overlay){if(result.ok){close();window.HongguoPhone.message(allowed?'已移出儿童列表':'已加入儿童列表');}else finishFailure(result.error);}
          window.HongguoPhone.refresh();
        });
      });
    };
    overlay.addEventListener('keydown',function(event){
      if(event.key==='Escape'){event.preventDefault();close();return;}
      if(event.key==='Tab'){
        var nodes=Array.prototype.filter.call(form.querySelectorAll('input,button'),function(n){return !n.disabled;});
        var at=nodes.indexOf(document.activeElement);if(nodes.length&&(event.shiftKey&&at<=0||!event.shiftKey&&at===nodes.length-1)){event.preventDefault();nodes[event.shiftKey?nodes.length-1:0].focus();}
      }
    });
    cardDialog=overlay;document.body.appendChild(overlay);(input||submit).focus();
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
      document.querySelector('[data-tab="browse"]').hidden = false;
      Array.prototype.forEach.call(by('browse').querySelectorAll('[data-page]'), function (button) { button.hidden = !!child.enabled; });
      by('browse').querySelector('.hint').textContent = child.enabled ? '搜索结果仅在手机显示；加入儿童列表需验证家长密码，有效期内无需重复输入。' : '搜索结果同步显示在电视，点选作品即可播放。';
      ['library','account'].forEach(function (id) {
        document.querySelector('[data-tab="' + id + '"]').hidden = locked;
        if (locked) by(id).hidden = true;
      });
      if (locked) { by('filters').hidden = true; by('login-image').src = ''; }
    },
    card: function (node, item) {
      var allowed = (current.child.items || []).some(function (row) { return String(row.series_id) === String(item.id); });
      var button = document.createElement('button'); button.className = 'child-list-action'; button.textContent = allowed ? '移出儿童列表' : '加入儿童列表';
      button.onclick = function () { cardAuthorization(item, allowed, button); };
      node.appendChild(button);
    },
    authorize: function (action, extra, done) { command(action, extra, done); }
  };
}());
