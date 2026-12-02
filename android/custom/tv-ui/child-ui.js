/* Independent Android TV child and parent surfaces. ES5 for Android 6. */
(function () {
  'use strict';
  var runtime, modal, body, message, pinDisplay, input, confirmButton, physicalDigits = false;
  var pendingAdd = null, listBatch = false, selected = {}, listScroll = 0, listIndex = 0;
  var token = '', stage = '', digits = '', firstPin = '', recovery = '', busy = false, generation = 0, initialized = false, lastSignature = '', returnFocus, wasActive = false;
  function el(tag, cls, text) { var n = document.createElement(tag); n.className = cls || ''; if (text !== undefined) n.textContent = text; return n; }
  function focus(n) { if (n) { runtime.ui('focus', n); if (n.scrollIntoView && body && body.contains(n)) n.scrollIntoView(false); } }
  function button(label, fn, cls) { var b = el('button', cls || 'child-action', label); b.type = 'button'; b.setAttribute('data-focus', 'child-control'); b.addEventListener('click', fn); return b; }
  function state() { return runtime.childState(); }
  function notice(text) { if (message) message.textContent = text || ''; }
  function close() { pendingAdd=null; generation++; busy = false; token = ''; digits = ''; firstPin = ''; recovery = ''; stage = ''; if (modal) { modal.parentNode.removeChild(modal); modal = null; } render(); focus(returnFocus && document.documentElement.contains(returnFocus) && returnFocus.offsetWidth ? returnFocus : window.HongguoCustomShell && window.HongguoCustomShell.activeSidebar()); }
  function command(data, done) {
    if (busy) return;
    busy = true; notice('正在处理…'); var ticket = ++generation;
    window.setTimeout(function () {
      if (ticket !== generation || !modal) return;
      var result;
      try { result = JSON.parse(window.HongguoCustomHost.childCommand(JSON.stringify(data))); }
      catch (e) { result = { ok: false, error: '暂时无法完成，请重试' }; }
      if (ticket !== generation || !modal) return;
      busy = false;
      if (!result.ok) { digits = ''; updateDigits(); notice(result.error || result.message || '操作未完成，请检查输入后重试'); return; }
      notice(''); done(result); render();
    }, 50);
  }
  function shell(title) {
    body.textContent = ''; body.appendChild(el('h2', '', title)); message = el('p', 'child-message'); message.setAttribute('role', 'status'); body.appendChild(message); input = null; pinDisplay = null;
  }
  function updateDigits() { if (pinDisplay) pinDisplay.textContent = new Array(digits.length + 1).join('●') + new Array(7 - digits.length).join('○'); }
  function digit(value) { if (busy || digits.length >= 6) return; digits += value; updateDigits(); if(digits.length===6&&confirmButton)focus(confirmButton); }
  function erase() { if (!busy) { digits = digits.slice(0, -1); updateDigits(); } }
  function authenticated(result) {
    token = result.token || result.data && result.data.token || '';
    var code = result.recoveryCode || result.data && result.data.recoveryCode;
    digits = ''; firstPin = ''; recovery = '';
    if (code) {
      stage = 'recovery-code'; shell('请保存恢复码'); body.appendChild(el('p', '', '忘记家长密码时，可用此恢复码设置新密码。恢复码仅显示一次，请妥善保存。'));
      body.appendChild(el('div', 'child-recovery-code', code)); body.appendChild(button('我已保存', afterAuthentication)); body.appendChild(button('关闭', close)); focus(body.querySelector('button'));
    } else afterAuthentication();
  }
  function afterAuthentication() {
    if(!pendingAdd){manage();return;}
    command({action:'childAdd',token:token,item:pendingAdd},function(){
      pendingAdd=null;stage='added';shell('已加入儿童单');body.appendChild(button('完成',close));focus(body.querySelector('button'));
    });
  }
  function openAdd(item) {
    if(!initialized||modal||!state().enabled||!item||!item.series_id)return;
    openParent();
    pendingAdd={series_id:String(item.series_id),title:item.title||'未命名剧集',cover:item.cover_fallback||item.cover||'',episode_count:Number(item.episode_count)||0,content_type:String(item.content_type||'')};
  }
  function submit() {
    if (busy) return;
    if (!/^\d{6}$/.test(digits)) { notice('请输入完整的 6 位数字密码'); return; }
    var value = digits;
    if (stage === 'setup' || stage === 'change' || stage === 'recover-new') { firstPin = value; keypad(stage + '-confirm'); return; }
    if (/-confirm$/.test(stage)) {
      if (value !== firstPin) { digits = ''; updateDigits(); notice('两次密码不一致，请重新输入确认密码'); return; }
      if (stage === 'setup-confirm') command({ action: 'childSetup', pin: value }, authenticated);
      else if (stage === 'change-confirm') command({ action: 'childChange', token: token, newPin: value }, function (result) { if (result.token) token = result.token; manage(); });
      else command({ action: 'childRecover', code: recovery, newPin: value }, authenticated);
    } else command({ action: 'childAuth', pin: value }, authenticated);
  }
  function keypad(next) {
    stage = next; digits = ''; physicalDigits=false;
    var confirm = /-confirm$/.test(next);
    shell(confirm ? '再次输入密码' : next === 'auth' ? '输入家长密码' : '设置 6 位家长密码');
    body.appendChild(el('p', '', confirm ? '请再次输入相同密码以确认' : '使用数字键或遥控器选择数字'));
    pinDisplay = el('div', 'child-pin'); pinDisplay.setAttribute('aria-label', '密码输入进度'); body.appendChild(pinDisplay); updateDigits();
    var grid = el('div', 'child-keypad');
    for (var i = 1; i <= 9; i++) (function (v) { grid.appendChild(button(String(v), function () { digit(String(v)); })); }(i));
    grid.appendChild(el('span')); grid.appendChild(button('0', function () { digit('0'); }));
    var del = button('', erase); del.setAttribute('aria-label', '删除一位'); del.innerHTML = '<svg width="28" height="22" viewBox="0 0 28 22" aria-hidden="true"><path d="M10 2h16v18H10L2 11zM13 7l8 8m0-8-8 8" fill="none" stroke="currentColor" stroke-width="2"/></svg>'; grid.appendChild(del); body.appendChild(grid);
    var row = el('div', 'child-actions'); confirmButton=button('确认',submit);row.appendChild(confirmButton); row.appendChild(button('取消', close)); body.appendChild(row);
    if (next === 'auth') { body.appendChild(button('忘记密码 / 恢复码', recover)); var locked = Number(state().lockedUntil || 0); if (locked > Date.now()) notice('尝试过多，请稍后重试，或使用恢复码'); }
    focus(grid.querySelector('button'));
  }
  function recover() {
    if (busy) return; stage = 'recover'; shell('使用恢复码'); body.appendChild(el('p', '', '输入设置家长密码时保存的恢复码'));
    input = el('input', 'child-code-input'); input.type = 'text'; input.autocomplete = 'off'; input.spellcheck = false; input.maxLength = 128; input.setAttribute('aria-label', '恢复码'); body.appendChild(input);
    var keys = el('div', 'child-keypad child-recovery-keypad');
    '0123456789abcdef'.split('').forEach(function (value) { keys.appendChild(button(value, function () { if (!busy && input.value.length < 32) input.value += value; })); });
    var remove = button('', function () { if (!busy) input.value = input.value.slice(0, -1); });
    remove.setAttribute('aria-label', '删除一位'); remove.innerHTML = '<svg width="28" height="22" viewBox="0 0 28 22" aria-hidden="true"><path d="M10 2h16v18H10L2 11zM13 7l8 8m0-8-8 8" fill="none" stroke="currentColor" stroke-width="2"/></svg>';
    keys.appendChild(remove); body.appendChild(keys);
    body.appendChild(button('下一步', function () { var value = input.value.replace(/^\s+|\s+$/g, ''); if (!/^[A-Za-z0-9-]{8,128}$/.test(value)) { notice('请输入有效的恢复码'); return; } recovery = value; keypad('recover-new'); })); body.appendChild(button('取消', close)); focus(keys.querySelector('button'));
  }
  function manage() {
    stage = 'manage'; firstPin = ''; digits = ''; shell('家长管理'); var s = state();
    body.appendChild(el('p', '', '在已配对的手机遥控页面添加儿童可看的剧集。移除后，该剧也会从儿童观看记录中隐藏。'));
    body.appendChild(button(s.enabled ? '退出儿童模式' : '开启儿童模式', function () { command({ action: state().enabled ? 'childDisable' : 'childEnable', token: token }, close); }));
    body.appendChild(button('修改家长密码', function () { if (!busy) keypad('change'); }));
    body.appendChild(button('手机免密时长 · '+(s.authMinutes||10)+' 分钟', function(){
      shell('手机免密时长');
      [1,5,10,15,30].forEach(function(minutes){body.appendChild(button(minutes+' 分钟',function(){command({action:'childAuthDuration',token:token,minutes:minutes},manage);}));});
      body.appendChild(button('返回',manage));focus(body.querySelector('button'));
    }));
    body.appendChild(button('完成', close)); focus(body.querySelector('button'));
  }
  function listPage(restore) {
    stage = 'list'; body.className = 'child-parent-panel child-list-panel'; shell('儿童列表管理');
    var items = (state().items || []).slice().sort(byTitle);
    body.appendChild(el('p', '', '共 ' + items.length + ' 项 · 移除无需密码，移除后也会从儿童观看记录中隐藏'));
    var toolbar = el('div', 'child-actions'), list = el('div', 'child-manage-list');
    toolbar.appendChild(button(listBatch ? '退出批量选择' : '批量移除', function () {
      if (busy) return; listScroll = list.scrollTop; listBatch = !listBatch; selected = {}; listPage(false);
    }));
    var removeButton;
    function updateSelected() { if (removeButton) removeButton.textContent = '移除已选（' + Object.keys(selected).length + '）'; }
    if (listBatch) {
      toolbar.appendChild(button('全选', function () {
        if (busy) return; items.forEach(function (item) { selected[String(item.series_id)] = true; });
        listScroll = list.scrollTop; listPage(false);
      }));
      removeButton = button('', function () { removeItems(Object.keys(selected), list); });
      toolbar.appendChild(removeButton); updateSelected();
    }
    body.appendChild(toolbar);
    if (!items.length) list.appendChild(el('p', 'child-empty', '儿童列表为空，可在剧集详情或手机遥控页面验证家长密码后添加。'));
    items.forEach(function (item, index) {
      var id = String(item.series_id), row = button('', function () {
        if (busy) return; listIndex = index; listScroll = list.scrollTop;
        if (listBatch) { if (selected[id]) delete selected[id]; else selected[id] = true; updateRow(); updateSelected(); }
        else removeItems([id], list);
      }, 'child-action child-list-row');
      function updateRow() {
        row.textContent = (listBatch ? (selected[id] ? '☑ ' : '☐ ') : '移除 · ') + (item.title || '未命名剧集');
        if (listBatch) { row.setAttribute('role', 'checkbox'); row.setAttribute('aria-checked', String(!!selected[id])); }
      }
      updateRow(); list.appendChild(row);
    });
    body.appendChild(list); list.scrollTop = listScroll;
    var rows = list.querySelectorAll('button');
    focus(restore && rows.length ? rows[Math.min(listIndex, rows.length - 1)] : toolbar.querySelector('button'));
    list.scrollTop = listScroll;
  }
  function removeItems(ids, list) {
    if (busy) return;
    if (!ids.length) { notice('请先选择要移除的剧集'); return; }
    listScroll = list.scrollTop;
    function remove() {
      command({ action: 'childRemoveLocal', ids: ids }, function () { selected = {}; listPage(true); });
    }
    var items = state().items || [];
    if (items.length && items.every(function (item) { return ids.indexOf(String(item.series_id)) >= 0; })) {
      stage = 'list-confirm'; shell('清空儿童列表？');
      body.appendChild(el('p', '', '移除后儿童列表将为空，重新添加需要验证家长密码。'));
      body.appendChild(button('取消', function () { if (!busy) listPage(true); }));
      body.appendChild(button('确认移除', remove)); focus(body.querySelector('button'));
    } else remove();
  }
  function openList() {
    if (!initialized || modal) return;
    returnFocus = document.activeElement; token = ''; generation++; listBatch = false; selected = {}; listScroll = 0; listIndex = 0;
    modal = el('div', 'child-parent-overlay'); modal.setAttribute('role', 'dialog'); modal.setAttribute('aria-modal', 'true'); modal.setAttribute('aria-label', '儿童列表管理');
    body = el('section'); modal.appendChild(body); document.body.appendChild(modal); listPage(false);
  }
  function back() {
    if (stage === 'list-confirm') { if (!busy) listPage(true); }
    else if (stage === 'list' && listBatch) {
      listScroll = body.querySelector('.child-manage-list').scrollTop;
      listBatch = false; selected = {}; listPage(true);
    } else close();
  }

  function openSettings() {
    if (!initialized || modal) return;
    returnFocus = document.activeElement; token = ''; generation++; stage = 'settings';
    modal = el('div', 'child-parent-overlay'); modal.setAttribute('role', 'dialog'); modal.setAttribute('aria-modal', 'true'); modal.setAttribute('aria-label', '设置'); body = el('section', 'child-parent-panel'); modal.appendChild(body); document.body.appendChild(modal);
    shell('设置');
    body.appendChild(button('儿童模式 · 家长密码与片单', function () { keypad(state().configured ? 'auth' : 'setup'); }));
    body.appendChild(button('手机遥控 / 扫码连接', function () { if (window.HongguoCustomHost) window.HongguoCustomHost.showPairing(); }));
    body.appendChild(button('返回', close));focus(body.querySelector('button'));
  }
  function openParent() {
    if (!initialized || modal) return;
    returnFocus = document.activeElement; token = ''; generation++;
    modal = el('div', 'child-parent-overlay'); modal.setAttribute('role', 'dialog'); modal.setAttribute('aria-modal', 'true'); modal.setAttribute('aria-label', '家长管理'); body = el('section', 'child-parent-panel'); modal.appendChild(body); document.body.appendChild(modal); keypad(state().configured ? 'auth' : 'setup');
  }
  function byTitle(a,b) { return String(a.title||'').localeCompare(String(b.title||''),'zh-CN',{numeric:true,sensitivity:'base'}); }
  function render() {
    if(!initialized)return;
    document.documentElement.classList.toggle('custom-child-enabled',!!state().enabled);
    var add=document.getElementById('custom-detail-child');if(add)add.hidden=!state().enabled;
  }
  function move(key, container) {
    var nodes = Array.prototype.slice.call(container.querySelectorAll('button,input')); var current = document.activeElement, r = current && current.getBoundingClientRect(), best = null, score = Infinity;
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i]; if (n === current || !n.offsetWidth) continue; var q = n.getBoundingClientRect();
      if (!r || !container.contains(current)) { best = n; break; }
      var dx = q.left + q.width / 2 - r.left - r.width / 2, dy = q.top + q.height / 2 - r.top - r.height / 2;
      var primary = key === 'ArrowLeft' ? -dx : key === 'ArrowRight' ? dx : key === 'ArrowUp' ? -dy : dy;
      var cross = key === 'ArrowLeft' || key === 'ArrowRight' ? Math.abs(dy) : Math.abs(dx);
      var value = primary + cross * 4; if (primary > 2 && value < score) { score = value; best = n; }
    }
    if (best) focus(best);
  }
  function beforeKey(key, repeat) {
    if (!initialized) return false;
    if (modal) {
      if (key === 'Escape' || key === 'Back' || key === 'BrowserBack') { if (!repeat) back(); return true; }
      if (repeat) return true;
      if (key === 'Backspace' || key === 'Delete' || key === 'DEL') { if (stage === 'recover') { if (document.activeElement === input) return false; if (!busy) input.value = input.value.slice(0, -1); return true; } erase(); return true; }
      if (/^\d$/.test(key) && pinDisplay) { physicalDigits=true;digit(key); return true; }
      if (/^Arrow/.test(key)) { physicalDigits=false;move(key, body); return true; }
      if (key === 'Enter' || key === ' ' || key === 'OK') { if(pinDisplay&&physicalDigits){submit();return true;}var n = document.activeElement; if (n && body.contains(n) && n.tagName === 'BUTTON') n.click(); return true; }
      return stage === 'recover' && document.activeElement === input ? false : true;
    }
    return false;
  }
  function beforeBack() { if (modal) { back(); return true; } return false; }
  function init() {
    if (initialized) return; runtime = window.HongguoCustomRuntime; if (!runtime || !runtime.childState) return; initialized = true;
    if (runtime.subscribe) runtime.subscribe(render); render();
  }
  window.HongguoChildUI = { init: init, render: render, openParent: openParent, openList: openList, openAdd: openAdd, beforeKey: beforeKey, beforeBack: beforeBack };
}());
