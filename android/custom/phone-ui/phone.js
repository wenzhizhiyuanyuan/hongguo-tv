(function () {
  'use strict';
  var parentToken = '', authEpoch = 0, searchNoticeKey = '', detailScope = null;
  function searchNotice() {
    var search = state && state.search;
    if (!search) return;
    var key = JSON.stringify([state.scope, search.revision, search.busy, search.error, search.loaded, search.synced, search.total]);
    if (key === searchNoticeKey) return;
    searchNoticeKey = key;
    if (search.error) message('搜索失败：' + search.error);
    else if (search.busy) message('正在搜索…');
    else if (search.loaded) message(search.source === 'search' && search.synced ? '已发送，请查看电视状态' : '找到 ' + search.total + ' 部作品' + (search.source === 'search' ? state.child && state.child.enabled ? '；仅供家长管理' : '；电视进入搜索页后显示' : ''));
  }
  var detailPanel = null, detailId = '', detailKey = '', detailGroup = 0, detailAnchor = null;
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
      if (result.ok) { state = result.data; message(result.message || ''); if(command.action==='search')searchNoticeKey=''; render(); }
      else {message(result.error);if(command.action==='detail'&&detailPanel)detailPanel.querySelector('[role=status]').textContent=result.error;}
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
      var cover = document.createElement('button'); cover.type='button';cover.className = 'drama-cover';cover.setAttribute('aria-label','查看'+item.title+'详情');cover.onclick=function(){openPhoneDetail(item.id,cover);};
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
      var play = document.createElement('button'); play.className = 'primary'; play.disabled = !!(state.child && state.child.enabled && !(state.child.items || []).some(function (row) { return String(row.series_id) === String(item.id); })); play.textContent = '在电视播放'; play.onclick = function () { send('play', { id: item.id }); }; card.appendChild(play);
      if (state.child && window.HongguoPhoneChild) window.HongguoPhoneChild.card(card, item);
      if (state.child && state.child.enabled && !state.parent) { by('cards').appendChild(card); return; }
      var favorite = document.createElement('button'); favorite.textContent = item.favorite ? '取消收藏' : '收藏'; favorite.onclick = function () { send('favorite', { id: item.id, value: !item.favorite }); }; card.appendChild(favorite);
      by('cards').appendChild(card);
    });
  }
  function node(tag, cls, value) { var n=document.createElement(tag);n.className=cls||'';if(value!==undefined)n.textContent=value;return n; }
  function detailButton(label, fn, cls) { var n=node('button',cls,label);n.type='button';n.onclick=fn;return n; }
  function closePhoneDetail() { if(detailPanel)detailPanel.parentNode.removeChild(detailPanel);detailPanel=null;detailId='';detailKey='';if(detailAnchor&&document.documentElement.contains(detailAnchor))detailAnchor.focus(); }
  function installDetailSwipe(panel) {
    var start=null, horizontal=false, suppressClick=false;
    panel.addEventListener('touchstart',function(event){
      start=null;horizontal=false;
      if(event.touches.length!==1||document.querySelector('.child-password-overlay')||event.target.closest('.phone-episode-groups'))return;
      var touch=event.touches[0];start={x:touch.clientX,y:touch.clientY,time:Date.now()};
    },{passive:true});
    panel.addEventListener('touchmove',function(event){
      if(!start)return;if(event.touches.length!==1){start=null;return;}
      var dx=event.touches[0].clientX-start.x,dy=event.touches[0].clientY-start.y;
      if(!horizontal&&Math.abs(dy)>14&&Math.abs(dy)>Math.abs(dx)){start=null;return;}
      if(dx>20&&dx>Math.abs(dy)*1.7){horizontal=true;event.preventDefault();}
    },{passive:false});
    panel.addEventListener('touchend',function(event){
      if(!start)return;var touch=event.changedTouches[0],dx=touch.clientX-start.x,dy=Math.abs(touch.clientY-start.y);
      if(horizontal&&dx>Math.max(75,panel.clientWidth*.2)&&dx>dy*1.7&&Date.now()-start.time<1500){suppressClick=true;event.preventDefault();closePhoneDetail();}
      start=null;
    },{passive:false});
    panel.addEventListener('touchcancel',function(){start=null;horizontal=false;},{passive:true});
    panel.addEventListener('click',function(event){if(suppressClick){event.preventDefault();event.stopImmediatePropagation();suppressClick=false;}},true);
  }
  function openPhoneDetail(id, anchor, version) {
    var extra={id:id};if(version!==undefined)extra.detailVersion=version;
    if(!send('detail',extra))return;
    detailId=String(id);detailKey='';detailGroup=0;detailAnchor=anchor||detailAnchor;
    if(!detailPanel){detailPanel=node('section','phone-detail');detailPanel.setAttribute('role','dialog');detailPanel.setAttribute('aria-modal','true');detailPanel.setAttribute('aria-label','剧集详情');installDetailSwipe(detailPanel);document.body.appendChild(detailPanel);}
    detailPanel.textContent='';detailPanel.appendChild(detailButton('返回',closePhoneDetail,'phone-detail-back'));
    var status=node('p','','正在加载详情…');status.setAttribute('role','status');detailPanel.appendChild(status);detailPanel.scrollTop=0;detailPanel.querySelector('button').focus();
  }
  function renderPhoneDetail() {
    if(!detailPanel)return;
    var d=state.detail;
    if(!d||String(d.id)!==detailId){if(state.child&&state.child.enabled&&!state.parent){detailPanel.querySelector('[role=status]').textContent='请在家长管理验证密码后查看';}return;}
    var key=JSON.stringify([d,state.child,state.parent]);if(key===detailKey)return;detailKey=key;
    var scroll=detailPanel.scrollTop;detailPanel.textContent='';detailPanel.appendChild(detailButton('返回',closePhoneDetail,'phone-detail-back'));
    var status=node('p','','');status.setAttribute('role','status');detailPanel.appendChild(status);
    var hero=node('div','phone-detail-hero');
    if(d.cover){var image=node('img');image.src=d.cover;image.alt=d.title;image.setAttribute('referrerpolicy','no-referrer');hero.appendChild(image);}
    var info=node('div');info.appendChild(node('h1','',d.title));info.appendChild(node('p','',[(d.episodes?'共 '+d.episodes+' 集':''),d.score?d.score+' 分':''].concat(d.tags||[]).filter(Boolean).join(' · ')));hero.appendChild(info);detailPanel.appendChild(hero);
    if(d.intro)detailPanel.appendChild(node('p','phone-detail-intro',d.intro));
    var actions=node('div','phone-detail-actions');
    function play(number){send('detailPlay',{id:d.id,detailVersion:d.version,value:number});}
    var numbers=d.episodeNumbers||[];
    var start=detailButton('开始观看',function(){play(numbers[0]);},'primary');start.disabled=d.busy||!numbers.length||d.playable===false;actions.appendChild(start);
    if(!state.child||!state.child.enabled||state.parent)actions.appendChild(detailButton(d.favorite?'取消本机收藏':'加入本机收藏',function(){send('favorite',{id:d.id,value:!d.favorite});}));
    if(window.HongguoPhoneChild)window.HongguoPhoneChild.card(actions,d);detailPanel.appendChild(actions);
    if(d.busy)status.textContent='正在加载集数…';
    if(d.error){status.textContent=d.error;detailPanel.appendChild(detailButton('重试详情',function(){openPhoneDetail(d.id,null,d.version);}));}
    detailPanel.appendChild(node('h2','','选集'));
    var groups=node('div','phone-episode-groups'), grid=node('div','phone-episodes');
    function showGroup(index){detailGroup=index;grid.textContent='';Array.prototype.forEach.call(groups.children,function(b,i){b.setAttribute('aria-selected',String(i===index));});numbers.slice(index*50,index*50+50).forEach(function(number){var b=detailButton(String(number),function(){play(number);});b.disabled=d.playable===false;if(String(state.seriesId)===String(d.id)&&state.episode===number)b.setAttribute('aria-current','true');grid.appendChild(b);});}
    for(var i=0;i<numbers.length;i+=50)(function(index){groups.appendChild(detailButton(numbers[index]+'–'+numbers[Math.min(index+49,numbers.length-1)],function(){showGroup(index/50);}));})(i);
    detailPanel.appendChild(groups);detailPanel.appendChild(grid);showGroup(Math.min(detailGroup,Math.max(0,Math.ceil(numbers.length/50)-1)));
    detailPanel.appendChild(node('h2','','系列剧'));
    if(d.seasonsBusy)detailPanel.appendChild(node('p','','正在加载系列剧…'));
    else if(d.seasonsError){detailPanel.appendChild(node('p','',d.seasonsError));detailPanel.appendChild(detailButton('重试系列剧',function(){openPhoneDetail(d.id,null,d.version);}));}
    else if(!(d.seasons||[]).length)detailPanel.appendChild(node('p','','暂无系列剧'));
    var seasons=node('div','phone-seasons');
    (d.seasons||[]).forEach(function(season){
      var b=detailButton('',function(){openPhoneDetail(season.id,null,d.version);},'phone-season');
      var poster=node('span','phone-season-poster');
      if(season.cover){var img=node('img');img.src=season.cover;img.alt=season.title;img.setAttribute('referrerpolicy','no-referrer');img.onerror=function(){this.hidden=true;};poster.appendChild(img);}else poster.textContent='暂无封面';
      b.appendChild(poster);b.appendChild(node('strong','',season.title||season.label));
      b.appendChild(node('small','',season.upcoming?'待上线':season.episodes?'共 '+season.episodes+' 集':'集数待更新'));
      b.disabled=season.upcoming;if(String(season.id)===String(d.id))b.setAttribute('aria-current','true');seasons.appendChild(b);
    });detailPanel.appendChild(seasons);
    detailPanel.scrollTop=scroll;
  }
  document.addEventListener('keydown',function(event){if(event.key==='Escape'&&detailPanel&&!document.querySelector('.child-password-overlay')){event.preventDefault();closePhoneDetail();}});
  function render() {
    if (state && detailScope !== state.scope) { if (detailScope !== null) closePhoneDetail(); detailScope = state.scope; searchNoticeKey = ''; }
    by('results').hidden = (tab !== 'browse' && tab !== 'library' && tab !== 'allowed') || !state || state.selection !== desiredList;
    if (!state || !state.account) return;
    if (state.child && state.child.enabled && !state.parent) {
      parentToken = '';
      if (tab !== 'browse' && tab !== 'remote' && tab !== 'player' && tab !== 'parent') tab = 'allowed';
      desiredList = tab === 'browse' ? 'browse' : 'allowed';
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
    renderCards();renderPhoneDetail();searchNotice();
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
