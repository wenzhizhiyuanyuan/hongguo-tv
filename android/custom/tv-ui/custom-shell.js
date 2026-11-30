/* SPDX-License-Identifier: GPL-3.0-only
 * Independent Android TV presentation; layout reference: kotlin-tv HomeScreen,
 * HomeSpotlight and CatalogShell. All business actions belong to the runtime.
 */
(function () {
  'use strict';
  var runtime, root, rail, home, mine, status, settings, settingsNav, settingsBody, settingsRows, originalSettings;
  var settingsGroup = 1, settingsButtons = [], lastChildEnabled = null;
  var pendingInitialFocus = true, returnScreen = 'home', lastLayout = '', screen = 'home', current = null, initialized = false, lastContent = null, lastPage = null;
  var nav = [], shelves = {}, metrics = {};
  var destinations = [['home','⌂','首页'],['feed','▷','推荐'],['search','⌕','搜索'],['rank','≋','排行榜'],['mine','♡','我的'],['pair','▣','扫码'],['settings','⚙','设置']];
  function element(tag, cls, text) { var n = document.createElement(tag); n.className = cls || ''; if (text !== undefined) n.textContent = text; return n; }
  function text(n, value) { value = value === null || value === undefined ? '' : String(value); if (n.textContent !== value) n.textContent = value; }
  function action(label, key, fn, cls) {
    var b = element('button', cls || 'custom-shell-action', label); b.type = 'button'; b.setAttribute('data-focus', key); b.addEventListener('click', fn);
    b.addEventListener('focus', function () { if (!rail.contains(b)) lastContent = b; reveal(b); }); return b;
  }
  function call(name, arg) { return runtime.ui(name, arg); }
  function focus(node) { if (node) { call('focus', node); reveal(node); } }
  function reveal(node) {
    var parent = node.parentNode;
    if (parent && parent.classList.contains('custom-shell-track')) {
      if (node.offsetLeft < parent.scrollLeft) parent.scrollLeft = node.offsetLeft;
      else if (node.offsetLeft + node.offsetWidth > parent.scrollLeft + parent.clientWidth) parent.scrollLeft = node.offsetLeft + node.offsetWidth - parent.clientWidth;
    }
    if (rail && rail.contains(node)) { var r=node.getBoundingClientRect(), bounds=rail.getBoundingClientRect(); if(r.bottom>bounds.bottom)rail.scrollTop+=r.bottom-bounds.bottom;else if(r.top<bounds.top)rail.scrollTop-=bounds.top-r.top; }
    if (settingsBody && settingsBody.contains(node) && node.scrollIntoView) node.scrollIntoView(false);
    if (home && home.contains(node)) {
      var r = node.getBoundingClientRect(), bounds = home.getBoundingClientRect();
      if (r.bottom > bounds.bottom) home.scrollTop += r.bottom - bounds.bottom + 18;
      else if (r.top < bounds.top) home.scrollTop -= bounds.top - r.top + 18;

    }
  }
  function alignHero() {
    var hero = document.getElementById('hero');
    if (!hero) return;
    hero.style.top = ''; hero.style.clip = '';
    if (screen !== lastLayout) { lastLayout = screen; call('layout'); }
  }

  function choose(next) {
    if (runtime.childState().enabled && ['home','pair','settings'].indexOf(next)<0) return;
    if (next === 'pair') { if (window.HongguoCustomHost && typeof window.HongguoCustomHost.showPairing === 'function') window.HongguoCustomHost.showPairing(); return; }
    if (next === 'feed' && !window.HongguoCustomPlayback.preferences().recommendation) return;
    pendingInitialFocus = next === 'home'; screen = next; lastContent = null;
    document.documentElement.setAttribute('data-custom-screen',screen);
    if (next === 'home') { home.scrollTop = 0; shelves.history.track.scrollLeft = 0; }
    if (next === 'home' || next === 'feed') call('navigate', 'recommend');
    else if (next === 'mine') call('navigate', 'account');
    else if (next === 'browse') call('browse');
    else if (next === 'search') call('search');
    else call('navigate', next);
    if(next==='settings'&&runtime.childState().enabled)showSettingsGroup(3);
    render(runtime.presentation());
    if(next==='settings')focus(settingsButtons[settingsGroup]);
    if(next==='search')setTimeout(function(){if(screen==='search')focus(document.getElementById('search-scan'));},0);
    if (next === 'feed') setTimeout(function(){if(screen==='feed')focus(document.getElementById('hero-feed-focus'));},0);
  }
  function enterPlayer() { screen = 'player'; if (current) render(current); }
  function play(item, direct) { if (!item) return; pendingInitialFocus=false; if(!direct){call('detail',item);return;} returnScreen = screen; enterPlayer(); call('play', item); }
  function buildRail() {
    rail = element('nav','custom-shell-rail'); rail.setAttribute('aria-label','主导航');
    var brand = element('div','custom-shell-brand'), originalMark=document.querySelector('.sidebar > .brand .brand-mark');
    if(originalMark)brand.appendChild(originalMark.cloneNode(true));
    rail.appendChild(brand);
    for (var i=0;i<destinations.length;i++) (function (d) {
      var b=action('', 'custom-nav-'+d[0], function(){choose(d[0]);}, 'custom-shell-nav'); b.setAttribute('data-destination',d[0]);
      b.appendChild(element('span','custom-shell-nav-icon',d[1])); b.appendChild(element('span','',d[2]));
      if(d[0]==='pair') b.classList.add('custom-shell-nav-bottom');
      rail.appendChild(b); nav.push(b);
    })(destinations[i]);
    document.querySelector('.sidebar').appendChild(rail);
  }
  function buildHome() {
    home=element('section','custom-shell-home'); home.setAttribute('aria-label','首页内容');
    makeShelf('history','继续观看'); makeShelf('feed','为你推荐');
    home.addEventListener('scroll',alignHero); root.appendChild(home);
  }
  function makeShelf(key,label) {
    var section=element('section','custom-shell-shelf'), h=element('h2','',label), track=element('div','custom-shell-track'), empty=element('p','custom-shell-empty');
    section.appendChild(h); section.appendChild(track); section.appendChild(empty); home.appendChild(section);
    shelves[key]={section:section,track:track,empty:empty,cards:{}};
  }
  function updateShelf(key,items) {
    var shelf=shelves[key], retained={}, count=0;
    items=items || [];
    for(var i=0;i<items.length && (count<20 || key==='feed'&&current&&current.child&&current.child.enabled);i++) {
      var item=items[i], id=String(item.series_id || item.id || ''); if(!id || retained[id])continue; retained[id]=true;count++;
      var card=shelf.cards[id];
      if(!card) {
        card={node:null,image:element('img','custom-shell-poster'),title:element('strong','custom-shell-card-title'),meta:element('span','custom-shell-card-meta'),item:item,coverKey:null};
        (function(c){c.node=action('', 'custom-'+key+'-'+id,function(){play(c.item,key==='history');},'custom-shell-card');})(card);
        card.image.alt='';card.node.appendChild(card.image);card.node.appendChild(card.title);card.node.appendChild(card.meta);shelf.cards[id]=card;
      }
      card.item=item; text(card.title,item.title || '未命名作品');text(card.meta,item.resume && item.resume.episode ? '第 '+item.resume.episode+' 集 · '+Math.floor(Number(item.resume.position || 0)/60)+':'+('0'+Math.floor(Number(item.resume.position || 0)%60)).slice(-2) : item.episode ? '第 '+item.episode+' 集' : item.episode_count ? '全 '+item.episode_count+' 集' : '查看作品');
      var coverKey=String(item.cover || '')+'|'+String(item.cover_fallback || '');
      if(card.coverKey!==coverKey){runtime.cover(card.image,item);card.coverKey=coverKey;}
      var at=shelf.track.children[count-1];if(at!==card.node)shelf.track.insertBefore(card.node,at || null);
    }
    for(var old in shelf.cards)if(Object.prototype.hasOwnProperty.call(shelf.cards,old)&&!retained[old]){
      var node=shelf.cards[old].node,hadFocus=document.activeElement===node; if(node.parentNode)node.parentNode.removeChild(node);delete shelf.cards[old];if(hadFocus)focus(shelf.track.querySelector('button')||firstContentFocus());
    }
    text(shelf.empty, count ? '' : key==='history' ? '还没有观看记录，选一部好剧开始吧' : current&&current.child&&current.child.enabled ? '允许列表为空，请家长通过手机遥控添加' : current && current.busy ? '正在加载推荐…' : '暂无推荐内容');shelf.empty.style.display=count?'none':'';
  }
  function buildMine() {
    mine=element('section','custom-shell-mine'); var account=element('div','custom-shell-account');account.appendChild(element('span','custom-shell-avatar','人'));metrics.name=element('h2','','我的片单');metrics.account=element('p','custom-shell-meta');account.appendChild(metrics.name);account.appendChild(metrics.account);mine.appendChild(account);
    var tiles=element('div','custom-shell-mine-tiles');
    [['favorites','♡','收藏'],['history','◷','历史'],['account','◎','账户'],['follows','♧','追更']].forEach(function(d){
      var b=action('', 'custom-mine-'+d[0],function(){screen=d[0];call('navigate',d[0]);render(runtime.presentation());},'custom-shell-mine-tile');b.appendChild(element('span','custom-shell-tile-icon',d[1]));b.appendChild(element('strong','',d[2]));metrics[d[0]+'Count']=element('small','','');b.appendChild(metrics[d[0]+'Count']);tiles.appendChild(b);
    });mine.appendChild(tiles);root.appendChild(mine);
  }
  function buildSettings() {
    settings=element('section','custom-shell-settings');settings.setAttribute('aria-label','设置');
    settingsNav=element('nav','custom-settings-nav');settingsNav.setAttribute('aria-label','设置分类');
    settingsBody=element('div','custom-settings-body');settingsRows=element('div','custom-settings-rows');settingsBody.appendChild(settingsRows);
    originalSettings=document.getElementById('settings-page');
    if(originalSettings){
      var cards=originalSettings.querySelectorAll('.settings-card');
      for(var c=0;c<cards.length;c++){
        var id=cards[c].id, group=4;
        if(id==='app-update-card'||id==='system-announcements-card')group=0;
        else if(id==='playback-route-settings')group=-1;
        else if(/^(playback-repair|recommendation-direction|auto-cinema|recommendation-auto-cinema|portrait-background|danmaku-region|danmaku-size|episode-prefetch)-/.test(id))group=1;
        else if(id==='language-settings')group=2;
        else if(id==='startup-page-settings'||id==='sidebar-display-settings'||id==='hevc-playback-settings')group=-1;
        cards[c].setAttribute('data-settings-group',String(group));
      }
      settingsBody.appendChild(originalSettings);
    }
    ['应用更新','播放','外观与操作','账户','关于应用'].forEach(function(label,index){
      var b=action(label,'custom-settings-category-'+index,function(){showSettingsGroup(index);focus(Array.prototype.slice.call(settingsBody.querySelectorAll('button')).filter(visible)[0]||b);},'custom-settings-category');
      b.addEventListener('focus',function(){showSettingsGroup(index);});settingsButtons.push(b);settingsNav.appendChild(b);
    });[1,2,3,0,4].forEach(function(index){settingsNav.appendChild(settingsButtons[index]);});settings.appendChild(settingsNav);settings.appendChild(settingsBody);root.appendChild(settings);showSettingsGroup(1);
  }
  function settingRow(label,description,fn) {
    var row=action('','custom-setting-'+settingsRows.children.length,fn,'custom-setting-row');
    row.appendChild(element('strong','',label));if(description)row.appendChild(element('small','',description));settingsRows.appendChild(row);return row;
  }
  function showSettingsGroup(index) {
    if(settingsBody.getAttribute('data-group')===String(index))return;
    settingsGroup=index;settingsBody.setAttribute('data-group',String(index));settingsRows.textContent='';settingsBody.scrollTop=0;
    if(originalSettings){var cards=originalSettings.querySelectorAll('[data-settings-group]');for(var c=0;c<cards.length;c++)cards[c].classList.toggle('custom-setting-other-group',cards[c].getAttribute('data-settings-group')!==String(index));}
    for(var i=0;i<settingsButtons.length;i++){settingsButtons[i].classList.toggle('is-selected',i===index);settingsButtons[i].setAttribute('aria-current',i===index?'true':'false');}
    if(index===0){
      settingRow('手机遥控 / 扫码连接','手机与电视连接同一局域网',function(){choose('pair');});
    }else if(index===1){
      var playback=window.HongguoCustomPlayback, preferences=playback?playback.preferences():{}, snapshot=runtime.snapshot();
      function pick(kind){if(playback)playback.openChoice(kind);}
      settingRow('默认清晰度  ·  '+(snapshot.defaultQuality||'自动'),'按设备能力选择清晰度',function(){pick('quality');});
      settingRow('默认倍速  ·  '+(snapshot.defaultSpeed||1)+'×','应用于后续播放',function(){pick('speed');});
      if(!snapshot.child||!snapshot.child.enabled)settingRow('弹幕设置','开关 / 显示区域 / 字号',function(){pick('danmaku');});
      settingRow('画面模式','完整画面 / 等比铺满 / 拉伸铺满',function(){pick('frame');});
      settingRow('画面旋转  ·  '+(preferences.rotation||0)+'°','仅旋转视频',function(){pick('rotation');});
      settingRow('解码方式','自动 / 尝试兼容硬解（HEVC） / 强制软件解码',function(){if(window.HongguoCustomUI)window.HongguoCustomUI.openDecoderSettings();});
      function toggle(label,key){var row=settingRow(label+'  ·  '+(preferences[key]?'开启':'关闭'),'',function(){if(!playback)return;playback.setPreference(key,!preferences[key]);row.querySelector('strong').textContent=label+'  ·  '+(preferences[key]?'开启':'关闭');});}
      toggle('常驻播放进度','alwaysProgress');toggle('自动连播','autoNext');toggle('跨季自动连播（需开启自动连播）','seasonAutoplay');
    }else if(index===2){
      var recommendation=settingRow('推荐', '', function(){var playback=window.HongguoCustomPlayback;playback.setPreference('recommendation',!playback.preferences().recommendation);recommendation.setAttribute('aria-checked',String(playback.preferences().recommendation));recommendation.querySelector('strong').textContent='推荐  ·  '+(playback.preferences().recommendation?'开启':'关闭');render(runtime.presentation());});
      recommendation.hidden=runtime.childState().enabled;recommendation.setAttribute('role','switch');recommendation.setAttribute('aria-checked',String(window.HongguoCustomPlayback.preferences().recommendation));recommendation.querySelector('strong').textContent='推荐  ·  '+(window.HongguoCustomPlayback.preferences().recommendation?'开启':'关闭');
      settingRow('界面主题','经典黑 · 纯净白 · 暖米色 · 森林绿 · 深海蓝',function(){call('theme');});
      settingRow('播放时钟','关闭 / 操作时显示 / 始终显示',function(){if(window.HongguoCustomPlayback)window.HongguoCustomPlayback.openChoice('clock');});
      settingsRows.appendChild(element('p','custom-settings-note','启动后进入首页，优先继续上次观看。'));
    }else if(index===3){
      settingRow('儿童模式 · 家长密码与片单','验证家长密码后管理儿童模式',function(){if(window.HongguoChildUI)window.HongguoChildUI.openParent();});
      if(!runtime.childState().enabled)settingRow('登录与账户管理','查看当前账户及登录状态',function(){choose('account');});
      settingRow('手机控制台','搜索 / 遥控 / 片单',function(){choose('pair');});
    }else{
      settingsRows.appendChild(element('p','custom-settings-note','hongguoTV · 非官方客户端'));
      settingsRows.appendChild(element('p','custom-settings-note','Android TV 定制界面 · GPL-3.0'));
      settingRow('手机遥控 / 扫码连接','连接手机管理片单',function(){choose('pair');});
    }
  }
  function init() {
    if(initialized || /(?:[?&])ui=upstream(?:&|$)/.test(window.location.search))return;runtime=window.HongguoCustomRuntime;if(!runtime || !runtime.presentation || !runtime.ui)return;initialized=true;
    document.documentElement.classList.add('custom-shell-enabled');buildRail();
    var scan=document.getElementById('search-scan');if(scan)scan.addEventListener('click',function(event){if(window.HongguoCustomHost){event.preventDefault();event.stopImmediatePropagation();choose('pair');}},true);
    [['search-pagination','search-results'],['rank-pagination','rank-list'],['new-pagination','new-grid'],['calendar-pagination','calendar-list'],['library-pagination','library-grid'],['follow-pagination','follow-grid'],['reservation-pagination','reservation-list']].forEach(function(pair){
      var message=document.getElementById(pair[0]),content=document.getElementById(pair[1]);
      if(message&&content&&message.parentNode===content.parentNode)content.parentNode.insertBefore(message,content);
    });
    root=element('div','custom-shell-content');
    status=element('p','custom-shell-status');status.setAttribute('role','status');root.appendChild(status);buildHome();buildMine();buildSettings();document.querySelector('.main-surface').appendChild(root);
    call('navigate', 'recommend');
    if(runtime.subscribe)runtime.subscribe(render);else render(runtime.presentation());if(pendingInitialFocus)focus(activeSidebar());
  }
  function render(state) {
    if(!initialized || !state)return;current=state;
    if(lastPage!==null && state.page!==lastPage){
      if(state.page==='recommend'){if(screen!=='home'&&screen!=='feed')screen=returnScreen;}
      else if(!(screen==='mine'&&state.page==='account') && !((screen==='browse'||screen==='search')&&state.page==='search'))screen=state.page;
    }
    var child=!!runtime.childState().enabled, changedChild=lastChildEnabled!==child;
    if(changedChild){lastChildEnabled=child;settingsBody.removeAttribute('data-group');showSettingsGroup(child?3:1);}
    if(child&&!state.player&&['home','settings'].indexOf(screen)<0)screen='home';
    if(child&&changedChild&&!state.player){screen='home';returnScreen='home';pendingInitialFocus=true;if(state.page!=='recommend')setTimeout(function(){if(runtime.childState().enabled)choose('home');},0);}
    for(var c=0;c<settingsButtons.length;c++){settingsButtons[c].hidden=child&&(c===0||c===1||c===4);settingsButtons[c].textContent=child&&c===3?'家长管理':['应用更新','播放','外观与操作','账户','关于应用'][c];}
    if(originalSettings)originalSettings.hidden=child;
    if (state.player) screen = 'player';
    lastPage=state.page;
    document.documentElement.setAttribute('data-custom-screen',screen);alignHero();
    for(var i=0;i<nav.length;i++){var d=nav[i].getAttribute('data-destination'),selected=d===screen||(d==='mine'&&['history','favorites','account','follows'].indexOf(screen)>=0);nav[i].hidden=child?['home','pair','settings'].indexOf(d)<0:d==='feed'&&!window.HongguoCustomPlayback.preferences().recommendation;nav[i].classList.toggle('is-selected',selected);nav[i].setAttribute('aria-current',selected?'page':'false');}
    var message=(screen==='home'||screen==='mine')?(state.error ? String(state.error) : state.busy?'正在加载…':''):'';text(status,message);status.style.display=message?'':'none';document.documentElement.classList.toggle('custom-shell-has-status',!!message);
    var allowed=child?(state.child.items||[]):[],ids={};allowed.forEach(function(item){ids[String(item.series_id)]=true;});
    updateShelf('history',child?(state.history||[]).filter(function(item){return ids[String(item.series_id||item.id)];}):state.history);
    shelves.feed.section.querySelector('h2').textContent=child?'允许列表':'为你推荐';shelves.feed.track.classList.toggle('custom-allowed-track',child);updateShelf('feed',child?allowed:(state.homeRecommendations||state.feed));
    if (pendingInitialFocus && !state.detail && screen === 'home' && state.history && state.history.length) {
      // Apply after upstream navigation has restored its own sidebar focus.
      setTimeout(function () {
        if (!pendingInitialFocus || screen !== 'home' || runtime.presentation().overlay) return;
        var first = shelves.history.track.querySelector('button');
        if (first) { pendingInitialFocus = false; focus(first); }
      }, 0);
    }
    text(metrics.name,state.account&&state.account.loggedIn ? state.account.name || '我的片单':'我的片单');text(metrics.account,state.account&&state.account.loggedIn?'已登录 · 继续你的精彩故事':'登录后管理账户与片单');
    text(metrics.favoritesCount,(state.favorites||[]).length+' 部作品');text(metrics.historyCount,(state.history||[]).length+' 部作品');text(metrics.accountCount,state.account&&state.account.loggedIn?'已登录':'前往登录');text(metrics.followsCount,'查看更新');
  }
  function activeSidebar(){for(var i=0;i<nav.length;i++)if(nav[i].classList.contains('is-selected'))return nav[i];return nav[0]||null;}
  function visible(n){return n&&!n.disabled&&n.getClientRects().length>0;}
  function firstContentFocus(){if(screen==='feed')return document.getElementById('hero-feed-focus');if(screen==='search')return document.getElementById('search-scan');if(lastContent&&document.documentElement.contains(lastContent)&&visible(lastContent))return lastContent;var area=screen==='home'?home:screen==='mine'?mine:screen==='settings'?settings:null;return area&&Array.prototype.slice.call(area.querySelectorAll('button')).filter(visible)[0]||null;}
  function beforeKey(key,repeat){
    if(!initialized || runtime.presentation().overlay)return false;var active=navigationFocus();
    if(!rail.contains(active)&&!root.contains(active))return false;
    if(key==='Enter'){if(!repeat&&active&&typeof active.click==='function')active.click();return true;}
    var direction={ArrowLeft:'left',ArrowRight:'right',ArrowUp:'up',ArrowDown:'down'}[key];if(!direction)return false;
    if(rail.contains(active)){
      var shownNav=nav.filter(visible),idx=shownNav.indexOf(active);if(direction==='up')focus(shownNav[Math.max(0,idx-1)]);else if(direction==='down')focus(shownNav[Math.min(shownNav.length-1,idx+1)]);else if(direction==='right'){var target=firstContentFocus();if(target)focus(target);else return false;}return true;
    }
    if(screen==='settings'&&settings.contains(active)){
      var categories=[1,2,3,0,4].map(function(index){return settingsButtons[index];}).filter(visible), rows=Array.prototype.slice.call(settingsBody.querySelectorAll('button,input,select')).filter(visible);
      var inCategories=settingsNav.contains(active), entries=inCategories?categories:rows, position=entries.indexOf(active);
      if(direction==='left')focus(inCategories?activeSidebar():settingsButtons[settingsGroup]);
      else if(direction==='right'){if(inCategories)focus(rows[0]);}
      else focus(entries[Math.max(0,Math.min(entries.length-1,position+(direction==='up'?-1:1)))]);
      return true;
    }
    if(direction==='left' && active.parentNode && active.parentNode.querySelector('button')===active && (active.parentNode.classList.contains('custom-shell-track') || active.parentNode.classList.contains('custom-shell-actions') || active.parentNode.classList.contains('custom-shell-mine-tiles'))) { focus(activeSidebar()); return true; }
    var nodes=root.querySelectorAll('button'), origin=active.getBoundingClientRect(),best=null,score=Infinity;
    for(var i=0;i<nodes.length;i++){var n=nodes[i];if(n===active||!visible(n))continue;var r=n.getBoundingClientRect(),dx=(r.left+r.right-origin.left-origin.right)/2,dy=(r.top+r.bottom-origin.top-origin.bottom)/2;
      if(direction==='left'&&dx>=-1||direction==='right'&&dx<=1||direction==='up'&&dy>=-1||direction==='down'&&dy<=1)continue;
      var primary=direction==='left'||direction==='right'?Math.abs(dx):Math.abs(dy),cross=direction==='left'||direction==='right'?Math.abs(dy):Math.abs(dx),value=primary+cross*3;if(value<score){score=value;best=n;}
    }
    if(best)focus(best);else if(direction==='left'||direction==='up')focus(activeSidebar());return true;
  }
  function navigationFocus(){var active=document.activeElement;if(active&&active.hasAttribute('data-focus')&&visible(active))return active;return runtime.focusTarget?runtime.focusTarget():active;}
  function atRoot(){return initialized&&!runtime.presentation().overlay&&screen!=='player'&&rail.contains(navigationFocus());}
  function beforeBack(){
    if(!initialized||runtime.presentation().overlay||screen==='player'||atRoot())return false;
    if(screen==='settings'&&settingsBody.contains(navigationFocus())){focus(settingsButtons[settingsGroup]);return true;}
    focus(activeSidebar());return true;
  }
  window.HongguoCustomShell={init:init,beforeKey:beforeKey,beforeBack:beforeBack,atRoot:atRoot,activeSidebar:activeSidebar,firstContentFocus:firstContentFocus,render:render,enterPlayer:enterPlayer};
})();
