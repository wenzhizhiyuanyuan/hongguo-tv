/* SPDX-License-Identifier: GPL-3.0-only
 * Independent Android TV presentation; layout reference: kotlin-tv HomeScreen,
 * HomeSpotlight and CatalogShell. All business actions belong to the runtime.
 */
(function () {
  'use strict';
  var runtime, root, rail, header, title, subtitle, home, mine, spotlight, infoTitle, infoMeta, infoIntro, status;
  var pendingInitialFocus = true, returnScreen = 'home', lastLayout = '', screen = 'home', current = null, initialized = false, lastContent = null, lastPage = null;
  var nav = [], shelves = {}, metrics = {}, featured = null;
  var destinations = [['home','⌂','首页'],['feed','▷','随心看'],['browse','▦','找剧'],['search','⌕','搜索'],['rank','≋','排行榜'],['mine','♡','我的'],['pair','▣','扫码'],['settings','⚙','设置']];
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
    if (home && home.contains(node)) {
      var r = node.getBoundingClientRect(), bounds = home.getBoundingClientRect();
      if (r.bottom > bounds.bottom) home.scrollTop += r.bottom - bounds.bottom + 18;
      else if (r.top < bounds.top) home.scrollTop -= bounds.top - r.top + 18;
      // Keep the real video aligned with the independently scrolling spotlight.
      alignHero();
    }
  }
  function alignHero() {
    var hero = document.getElementById('hero');
    if (!hero) return;
    var top = screen === 'home' ? (100 - home.scrollTop) + 'px' : '';
    var clip = screen === 'home' ? 'rect(' + Math.max(0, home.scrollTop - 10) + 'px, auto, auto, 0px)' : '';
    hero.style.top = top; hero.style.clip = clip;
    var layout = screen + ':' + top;
    if (layout !== lastLayout) { lastLayout = layout; call('layout'); }
  }
  function choose(next) {
    if (next === 'pair') { if (window.HongguoCustomHost && typeof window.HongguoCustomHost.showPairing === 'function') window.HongguoCustomHost.showPairing(); return; }
    pendingInitialFocus = false; screen = next; lastContent = null;
    if (next === 'home' || next === 'feed') call('navigate', 'recommend');
    else if (next === 'mine') call('navigate', 'account');
    else if (next === 'browse') call('browse');
    else if (next === 'search') call('search');
    else call('navigate', next);
    render(runtime.presentation());
  }
  function enterPlayer() { screen = 'player'; if (current) render(current); }
  function play(item) { if (!item) return; returnScreen = screen; enterPlayer(); call('play', item); }
  function buildRail() {
    rail = element('nav','custom-shell-rail'); rail.setAttribute('aria-label','主导航');
    var brand = element('div','custom-shell-brand'); brand.appendChild(element('span','custom-shell-logo','果')); brand.appendChild(element('small','','HONGGUO TV')); rail.appendChild(brand);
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
    spotlight=element('section','custom-shell-spotlight'); var copy=element('div','custom-shell-spotlight-copy');
    copy.appendChild(element('div','custom-shell-eyebrow','今日精选')); infoTitle=element('h2','','正在准备精彩故事'); infoMeta=element('p','custom-shell-meta'); infoIntro=element('p','custom-shell-intro');
    copy.appendChild(infoTitle); copy.appendChild(infoMeta); copy.appendChild(infoIntro);
    var actions=element('div','custom-shell-actions');
    actions.appendChild(action('▶  开始观看','custom-home-play',function(){play(featured);}));
    actions.appendChild(action('查看详情','custom-home-detail',function(){if(featured)call('detail',featured);}));
    copy.appendChild(actions);
    var changes=element('div','custom-shell-changes');
    changes.appendChild(action('‹ 上一部','custom-home-previous',function(){call('previous');},'custom-shell-text-action'));
    changes.appendChild(action('下一部 ›','custom-home-next',function(){call('next');},'custom-shell-text-action')); copy.appendChild(changes);
    spotlight.appendChild(copy); home.appendChild(spotlight);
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
    for(var i=0;i<items.length && count<20;i++) {
      var item=items[i], id=String(item.series_id || item.id || ''); if(!id || retained[id])continue; retained[id]=true;count++;
      var card=shelf.cards[id];
      if(!card) {
        card={node:null,image:element('img','custom-shell-poster'),title:element('strong','custom-shell-card-title'),meta:element('span','custom-shell-card-meta'),item:item,coverKey:null};
        (function(c){c.node=action('', 'custom-'+key+'-'+id,function(){play(c.item);},'custom-shell-card');})(card);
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
    text(shelf.empty, count ? '' : key==='history' ? '还没有观看记录，选一部好剧开始吧' : current && current.busy ? '正在加载推荐…' : '暂无推荐内容');shelf.empty.style.display=count?'none':'';
  }
  function buildMine() {
    mine=element('section','custom-shell-mine'); var account=element('div','custom-shell-account');account.appendChild(element('span','custom-shell-avatar','人'));metrics.name=element('h2','','我的片单');metrics.account=element('p','custom-shell-meta');account.appendChild(metrics.name);account.appendChild(metrics.account);mine.appendChild(account);
    var tiles=element('div','custom-shell-mine-tiles');
    [['favorites','♡','收藏'],['history','◷','历史'],['account','◎','账户'],['follows','♧','追更']].forEach(function(d){
      var b=action('', 'custom-mine-'+d[0],function(){screen=d[0];call('navigate',d[0]);render(runtime.presentation());},'custom-shell-mine-tile');b.appendChild(element('span','custom-shell-tile-icon',d[1]));b.appendChild(element('strong','',d[2]));metrics[d[0]+'Count']=element('small','','');b.appendChild(metrics[d[0]+'Count']);tiles.appendChild(b);
    });mine.appendChild(tiles);root.appendChild(mine);
  }
  function init() {
    if(initialized || /(?:[?&])ui=upstream(?:&|$)/.test(window.location.search))return;runtime=window.HongguoCustomRuntime;if(!runtime || !runtime.presentation || !runtime.ui)return;initialized=true;
    document.documentElement.classList.add('custom-shell-enabled');buildRail();
    root=element('div','custom-shell-content');header=element('header','custom-shell-header');var headings=element('div','');title=element('h1','','首页');subtitle=element('p','','好故事，随时开场');headings.appendChild(title);headings.appendChild(subtitle);header.appendChild(headings);
    header.appendChild(action('◐ 外观','custom-shell-theme',function(){call('theme');},'custom-shell-theme'));root.appendChild(header);
    status=element('p','custom-shell-status');status.setAttribute('role','status');root.appendChild(status);buildHome();buildMine();document.querySelector('.main-surface').appendChild(root);
    call('navigate', 'recommend');
    if(runtime.subscribe)runtime.subscribe(render);else render(runtime.presentation());if(pendingInitialFocus)focus(activeSidebar());
  }
  function render(state) {
    if(!initialized || !state)return;current=state;
    if(lastPage!==null && state.page!==lastPage){
      if(state.page==='recommend'){if(screen!=='home'&&screen!=='feed')screen=returnScreen;}
      else if(!(screen==='mine'&&state.page==='account') && !((screen==='browse'||screen==='search')&&state.page==='search'))screen=state.page;
    }
    if (state.player) screen = 'player';
    lastPage=state.page;featured=state.featured || null;
    document.documentElement.setAttribute('data-custom-screen',screen);alignHero();
    var labels={home:['首页','好故事，随时开场'],feed:['随心看','上下切集 · 确定打开播放菜单'],mine:['我的','收藏喜欢的故事，接着上次看到的地方'],browse:['找剧','发现下一部想看的好剧'],search:['搜索','输入片名，找到你的故事'],rank:['排行榜','大家都在看的精彩短剧'],settings:['设置','让电视更合你的习惯']};
    var heading=labels[screen]||[screen==='history'?'观看历史':screen==='favorites'?'我的收藏':screen==='account'?'我的账户':screen==='follows'?'我的追更':'红果短剧',''];text(title,heading[0]);text(subtitle,heading[1]);
    for(var i=0;i<nav.length;i++){var d=nav[i].getAttribute('data-destination'),selected=d===screen||(d==='mine'&&['history','favorites','account','follows'].indexOf(screen)>=0);nav[i].classList.toggle('is-selected',selected);nav[i].setAttribute('aria-current',selected?'page':'false');}
    var message=state.error ? String(state.error) : state.busy?'正在加载…':'';text(status,message);status.style.display=message?'':'none';
    text(infoTitle,featured && featured.title || (state.busy?'正在准备精彩故事':'选一部好剧，开始观看'));
    var tags=featured && featured.tags; if(Array.isArray(tags))tags=tags.join(' · ');
    text(infoMeta,featured ? [featured.episode_count?'全 '+featured.episode_count+' 集':'',tags || ''].filter(function(v){return !!v;}).join(' · '):'');
    text(infoIntro,featured && featured.intro || '');
    var featureButtons=spotlight.querySelectorAll('button');for(var n=0;n<featureButtons.length;n++)featureButtons[n].disabled=!featured;
    updateShelf('history',state.history);updateShelf('feed',state.feed);
    if (pendingInitialFocus && screen === 'home' && state.history && state.history.length && (!state.child || !state.child.enabled)) { pendingInitialFocus = false; focus(shelves.history.track.querySelector('button')); }
    text(metrics.name,state.account&&state.account.loggedIn ? state.account.name || '我的片单':'我的片单');text(metrics.account,state.account&&state.account.loggedIn?'已登录 · 继续你的精彩故事':'登录后管理账户与片单');
    text(metrics.favoritesCount,(state.favorites||[]).length+' 部作品');text(metrics.historyCount,(state.history||[]).length+' 部作品');text(metrics.accountCount,state.account&&state.account.loggedIn?'已登录':'前往登录');text(metrics.followsCount,'查看更新');
  }
  function activeSidebar(){for(var i=0;i<nav.length;i++)if(nav[i].classList.contains('is-selected'))return nav[i];return nav[0]||null;}
  function visible(n){return n&&!n.disabled&&n.getClientRects().length>0;}
  function firstContentFocus(){if(lastContent&&document.documentElement.contains(lastContent)&&visible(lastContent))return lastContent;var area=screen==='home'?home:screen==='mine'?mine:null;return area&&area.querySelector('button:not([disabled])')||null;}
  function beforeKey(key,repeat){
    if(!initialized || runtime.presentation().overlay)return false;var active=document.activeElement;
    if(!rail.contains(active)&&!root.contains(active))return false;
    if(key==='Enter'){if(!repeat&&active&&typeof active.click==='function')active.click();return true;}
    var direction={ArrowLeft:'left',ArrowRight:'right',ArrowUp:'up',ArrowDown:'down'}[key];if(!direction)return false;
    if(rail.contains(active)){
      var idx=nav.indexOf(active);if(direction==='up')focus(nav[Math.max(0,idx-1)]);else if(direction==='down')focus(nav[Math.min(nav.length-1,idx+1)]);else if(direction==='right'){var target=firstContentFocus();if(target)focus(target);else return false;}return true;
    }
    if(direction==='left' && active.parentNode && active.parentNode.querySelector('button')===active && (active.parentNode.classList.contains('custom-shell-track') || active.parentNode.classList.contains('custom-shell-actions') || active.parentNode.classList.contains('custom-shell-mine-tiles'))) { focus(activeSidebar()); return true; }
    var nodes=root.querySelectorAll('button'), origin=active.getBoundingClientRect(),best=null,score=Infinity;
    for(var i=0;i<nodes.length;i++){var n=nodes[i];if(n===active||!visible(n))continue;var r=n.getBoundingClientRect(),dx=(r.left+r.right-origin.left-origin.right)/2,dy=(r.top+r.bottom-origin.top-origin.bottom)/2;
      if(direction==='left'&&dx>=-1||direction==='right'&&dx<=1||direction==='up'&&dy>=-1||direction==='down'&&dy<=1)continue;
      var primary=direction==='left'||direction==='right'?Math.abs(dx):Math.abs(dy),cross=direction==='left'||direction==='right'?Math.abs(dy):Math.abs(dx),value=primary+cross*3;if(value<score){score=value;best=n;}
    }
    if(best)focus(best);else if(direction==='left'||direction==='up')focus(activeSidebar());return true;
  }
  function beforeBack(){if(!initialized||runtime.presentation().overlay)return false;if(screen==='mine'||screen==='feed'){choose('home');focus(activeSidebar());return true;}if(screen==='home'&&!rail.contains(document.activeElement)){focus(activeSidebar());return true;}return false;}
  window.HongguoCustomShell={init:init,beforeKey:beforeKey,beforeBack:beforeBack,activeSidebar:activeSidebar,firstContentFocus:firstContentFocus,render:render,enterPlayer:enterPlayer};
})();
