(function () {
  'use strict';
  var parentToken = '', authEpoch = 0;
  var state = null, busy = false, polling = false, timer = null, tab = 'browse', online = false, cardsKey = '';
  var pendingCommand = null, pendingList = null, desiredList = 'browse';
  var endpoint = window.location.pathname.replace(/index\.html$/, '').replace(/\/?$/, '/') + 'command';
  function each(selector, callback) { Array.prototype.forEach.call(document.querySelectorAll(selector), callback); }
  function by(id) { return document.getElementById(id); }
  function message(value) { by('message').textContent = value || ''; }
  function request(command, done) {
    var xhr = new XMLHttpRequest();
    xhr.open('POST', endpoint, true); xhr.timeout = command.action === 'updateFinish' ? 60000 : /^child(?:Auth|Setup|Recover|Change)$/.test(command.action) ? 30000 : 5000;
    xhr.setRequestHeader('Content-Type', 'application/json');
    var finished = false;
    function finish(value) { if (finished) return; finished = true; done(value); }
    xhr.onload = function () {
      var result; try { result = JSON.parse(xhr.responseText); } catch (ignore) {}
      finish(result && typeof result.ok === 'boolean' ? result : { ok: false, error: '连接已失效，请在电视重新扫码' });
    };
    xhr.onerror = xhr.ontimeout = function () { finish({ ok: false, error: '连接中断，操作结果未知；请刷新状态后再操作' }); };
    xhr.send(JSON.stringify(command));
  }
  function schedule() { clearTimeout(timer); if (!document.hidden) timer = setTimeout(refresh, 1800); }
  function finishPending() {
    if (pendingCommand) { var command = pendingCommand; pendingCommand = null; transmit(command); }
    else if (pendingList) { var list = pendingList; pendingList = null; transmit(list); }
    else schedule();
  }
  function refresh() {
    if (busy || document.hidden) { schedule(); return; }
    busy = true; polling = true;
    var requestEpoch = authEpoch;
    request({ action: 'status', token: parentToken }, function (result) {
      busy = false; polling = false;
      if (requestEpoch !== authEpoch) { refresh(); return; }
      online = result.ok;
      by('connection').textContent = online ? '已连接电视' : '连接已断开';
      if (result.ok) { state = result.data; render(); finishPending(); }
      else {
        pendingCommand = null; pendingList = null;
        message(result.error + '；等待中的操作未发送，请连接后重新操作'); schedule();
      }
    });
  }
  function transmit(command) {
    clearTimeout(timer); busy = true;
    request(command, function (result) {
      busy = false;
      if (result.ok) { state = result.data; message(result.message || '已发送，请查看电视状态'); render(); }
      else message(result.error);
      // Only commands that have never been sent can be drained. Never retry
      // the completed request, including an ambiguous timeout result.
      finishPending();
    });
  }
  function send(action, extra) {
    if (!online || !state) { message('请先连接电视'); return false; }
    var command = { token: parentToken, action: action, scope: state.scope, seriesId: state.seriesId, view: state.view };
    Object.keys(extra || {}).forEach(function (key) { command[key] = extra[key]; });
    if (action === 'list') {
      desiredList = command.kind;
      if (busy) { pendingList = command; render(); return true; }
    } else if (busy) {
      if (polling && !pendingCommand) {
        pendingCommand = command; message('正在读取状态，操作将在读取完成后发送'); return true;
      }
      message('已有操作等待完成，本次操作未发送，请稍后再试'); return false;
    }
    transmit(command); return true;
  }
  function switchTab(next) {
    tab = next;
    if (next === 'updates' && window.HongguoPhoneUpdate) window.HongguoPhoneUpdate.refresh();
    ['browse', 'player', 'remote', 'library', 'account', 'allowed', 'parent', 'updates'].forEach(function (id) { by(id).hidden = id !== next; });
    each('[data-tab]', function (node) { node.setAttribute('aria-selected', String(node.getAttribute('data-tab') === next)); });
    if (next === 'allowed') { desiredList = 'allowed'; send('list', { kind: desiredList }); }
    else if (next === 'library') { desiredList = 'favorites'; send('list', { kind: desiredList }); }
    else if (next === 'browse') { desiredList = 'browse'; send('list', { kind: desiredList }); }
    render();
  }
  function renderFilters() {
    var host = by('filters');
    if (!host) return;
    host.hidden = !state.browse;
    // Do not replace an open native select or alter the view its choices came from.
    if (host.contains(document.activeElement)) return;
    host.textContent = '';
    (state.filters || []).forEach(function (filter) {
      var label = document.createElement('label'); label.textContent = filter.label;
      var select = document.createElement('select'), view = state.view;
      (filter.options || []).forEach(function (item) {
        var option = document.createElement('option'); option.value = String(item.id);
        option.textContent = item.label; select.appendChild(option);
      });
      select.value = String(filter.value);
      select.onchange = function () { send('filter', { type: filter.type, value: this.value, view: view }); };
      label.appendChild(select); host.appendChild(label);
    });
  }
  function time(seconds) { seconds = Math.max(0, Math.floor(seconds || 0)); return Math.floor(seconds / 60) + ':' + ('0' + seconds % 60).slice(-2); }
  function options(id, values, selected) {
    var node = by(id), key = JSON.stringify(values);
    if (node.getAttribute('data-options') !== key) {
      node.textContent = '';
      values.forEach(function (value) { var option = document.createElement('option'); option.value = String(value); option.textContent = value === '' ? '自动' : String(value) + (id === 'speed' ? '×' : ''); node.appendChild(option); });
      node.setAttribute('data-options', key);
    }
    if (document.activeElement !== node) node.value = String(selected);
    node.disabled = !state.active;
  }
  function renderCards() {
    var key = JSON.stringify([state.scope, state.items, state.child, state.parent]);
    if (cardsKey === key) return;
    cardsKey = key; by('cards').textContent = '';
    (state.items || []).forEach(function (item) {
      var card = document.createElement('article'); card.className = 'drama'; card.setAttribute('data-drama-id', String(item.id));
      var cover = document.createElement('div'); cover.className = 'drama-cover';
      var placeholder = document.createElement('span'); placeholder.className = 'drama-cover-placeholder'; placeholder.textContent = '暂无封面'; cover.appendChild(placeholder);
      if (typeof item.cover === 'string' && /^https:\/\//i.test(item.cover)) {
        var image = document.createElement('img'); image.alt = item.title || '剧集封面'; image.referrerPolicy = 'no-referrer'; image.setAttribute('referrerpolicy', 'no-referrer');
        image.onload = function () { placeholder.hidden = true; };
        image.onerror = function () { image.hidden = true; placeholder.hidden = false; };
        image.src = item.cover; cover.appendChild(image);
      }
      card.appendChild(cover);
      var title = document.createElement('h3'); title.textContent = item.title; card.appendChild(title);
      var meta = document.createElement('p'); meta.textContent = item.episodes ? '共 ' + item.episodes + ' 集' : '短剧'; card.appendChild(meta);
      var play = document.createElement('button'); play.className = 'primary'; play.textContent = '在电视播放'; play.onclick = function () { send('play', { id: item.id }); }; card.appendChild(play);
      if (state.child && window.HongguoPhoneChild) window.HongguoPhoneChild.card(card, item);
      if (state.child && state.child.enabled && !state.parent) { by('cards').appendChild(card); return; }
      var favorite = document.createElement('button'); favorite.textContent = item.favorite ? '取消收藏' : '收藏'; favorite.onclick = function () { send('favorite', { id: item.id, value: !item.favorite }); }; card.appendChild(favorite);
      by('cards').appendChild(card);
    });
  }
  function render() {
    by('results').hidden = (tab !== 'browse' && tab !== 'library' && tab !== 'allowed') || !state || state.selection !== desiredList;
    if (!state || !state.account) return;
    if (state.child && state.child.enabled && !state.parent) {
      parentToken = ''; desiredList = 'allowed';
      if (tab !== 'remote' && tab !== 'player' && tab !== 'parent') tab = 'allowed';
    }
    if (window.HongguoPhoneChild) window.HongguoPhoneChild.render(state);
    by('results').hidden = (tab !== 'browse' && tab !== 'library' && tab !== 'allowed') || state.selection !== desiredList;
    renderFilters();
    by('playing-title').textContent = state.active ? state.title : '尚未播放';
    by('playing-info').textContent = state.active ? '第 ' + state.episode + ' 集 / 共 ' + state.episodes + ' 集' : '先选择作品，在电视上开始观看';
    by('toggle').textContent = state.playing ? '暂停' : '继续'; by('toggle').disabled = !state.active;
    by('progress').max = state.duration || 1; by('progress').value = state.position || 0;
    by('time').textContent = time(state.position) + ' / ' + time(state.duration);
    if (document.activeElement !== by('episode')) by('episode').value = state.episode || 1;
    by('episode').max = state.episodes || 1;
    options('speed', state.speeds || [1], state.speed); options('quality', state.qualities || [''], state.qualityMode || '');
    by('quality-actual').textContent = (state.qualityMode ? '' : '自动 · ') + (state.quality || '正在选择…');
    by('account-name').textContent = state.account.loggedIn ? state.account.name || '已登录' : '电视尚未登录';
    by('account-message').textContent = state.account.busy ? '正在处理账户操作…' : state.account.message || '';
    by('login-panel').hidden = state.account.loggedIn;
    by('login-qr').hidden = !state.account.qrAvailable;
    by('login-image').hidden = !state.account.qrImage;
    if (state.account.qrImage) by('login-image').src = state.account.qrImage; else by('login-image').removeAttribute('src');
    by('qr-state').textContent = ({ pending: '请用红果 App 扫码', scanned: '已扫码，请在手机确认', expired: '二维码过期，请重新获取', failed: '授权失败，请在电视查看提示', signed_in: '已登录' })[state.account.qrState] || '';
    by('send-code').disabled = state.account.busy || state.account.retryAfter > 0;
    by('send-code').textContent = state.account.retryAfter > 0 ? state.account.retryAfter + ' 秒后可重发' : '获取验证码';
    by('list-state').textContent = state.error || (state.busy ? '电视正在加载…' : state.total ? '已读取 ' + state.total + ' 部' : '暂无作品');
    by('list-title').textContent = state.selection === 'favorites' ? '收藏' : state.selection === 'history' ? '观看历史' : '电视上的作品';
    by('page').textContent = '第 ' + (Math.floor(state.offset / 20) + 1) + ' 页';
    by('previous-page').disabled = !state.offset;
    by('next-page').disabled = state.busy || !state.more && !state.error;
    renderCards();
  }
  each('[data-tab]', function (node) { node.onclick = function () { switchTab(node.getAttribute('data-tab')); }; });
  each('[data-key]', function (node) { node.onclick = function () { send('key', { value: node.getAttribute('data-key') }); }; });
  each('[data-page]', function (node) { node.onclick = function () { send(node.getAttribute('data-page') === 'search' ? 'browse' : 'navigate', { page: node.getAttribute('data-page') }); }; });
  each('[data-player]', function (node) { node.onclick = function () { send(node.getAttribute('data-player')); }; });
  each('[data-seek]', function (node) { node.onclick = function () { send('seek', { value: Number(node.getAttribute('data-seek')) }); }; });
  each('[data-list]', function (node) { node.onclick = function () { send('list', { kind: node.getAttribute('data-list') }); }; });
  by('search-form').onsubmit = function (event) { event.preventDefault(); send('search', { query: by('query').value }); };
  by('toggle').onclick = function () { send(state && state.playing ? 'pause' : 'resume'); };
  by('episode-form').onsubmit = function (event) { event.preventDefault(); send('episode', { value: Number(by('episode').value) }); };
  by('speed').onchange = function () { send('speed', { value: Number(this.value) }); };
  by('quality').onchange = function () { send('quality', { value: this.value }); };
  by('previous-page').onclick = function () { send('more', { direction: 'previous' }); };
  by('next-page').onclick = function () { send('more'); };
  by('refresh').onclick = refresh;
  by('account-tv').onclick = function () { send('account'); };
  by('login-qr').onclick = function () { send('loginQr'); };
  by('cancel-login').onclick = function () { send('cancelLogin'); };
  by('send-code').onclick = function () { send('sendCode', { phone: by('phone').value, country: '+86' }); };
  by('login-form').onsubmit = function (event) { event.preventDefault(); if (send('login', { phone: by('phone').value, code: by('code').value, country: '+86' })) by('code').value = ''; };
  document.addEventListener('visibilitychange', function () { clearTimeout(timer); if (!document.hidden) refresh(); });
  refresh();
  window.HongguoPhone = {
    manage: function(action, extra, callback) { var command = { action: action, token: parentToken }; Object.keys(extra || {}).forEach(function(key) {command[key]=extra[key];}); request(command, callback); },
    request: request, message: message, refresh: refresh, tab: switchTab,
    authenticate: function (token) { authEpoch++; parentToken = token || ''; if (state) state.parent = !!token; cardsKey = ''; refresh(); },
    send: send
  };
}());
