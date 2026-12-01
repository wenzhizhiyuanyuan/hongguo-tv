/* Android-only rank presentation. Existing loaders, metadata and row renderer remain authoritative. */
window.HongguoCustomRanks = (function () {
  'use strict';
  var catalog = [
    ['favorites','收藏榜'],['hot','热播榜'],['growth','飙升榜'],['search','热搜榜'],
    ['follow','追更榜'],['recommend','推荐榜'],['new','新剧榜'],['premium','臻果榜'],['reservation','预约榜']
  ];
  var key='favorites', type='all', initialized=false, loading=false, generation=0, filtersKey='', pending=false;
  var nav, filters, title, message, growthRefresh, expanded=false;
  function by(id){return document.getElementById(id);}
  function label(){return catalog.filter(function(x){return x[0]===key;})[0][1];}
  function button(label,id,fn){var b=document.createElement('button');b.type='button';b.textContent=label;b.setAttribute('data-focus',id);b.addEventListener('click',fn);return b;}
  function focus(n){if(n)goFocus(n);}
  function visible(n){return n&&n.getClientRects().length&&!n.disabled;}
  function sidebar(){return window.HongguoCustomShell.activeSidebar();}
  function childFor(group){return (group.children||[]).filter(function(c){return c.label===label() || key==='new'&&c.id==='series_album_new_rank';})[0];}
  function capabilities(){
    if(key==='growth')return [['all','全部'],['comic','漫剧'],['real','真人剧'],['ai','AI']].map(function(x){return {id:x[0],label:x[1]};});
    return ['all','series_album','comic_series_rank','human','ai_playlet'].map(function(id){return (rankOptions||[]).filter(function(g){return g.id===id&&childFor(g);})[0];}).filter(Boolean);
  }
  function selectedCategory(){return nav&&nav.querySelector('[data-rank-key="'+key+'"]');}
  function firstRow(){return by('rank-list').querySelector('.rank-row,.radar-growth-row');}
  function firstFilter(){return filters&&filters.querySelector('button');}
  function first(){return selectedCategory()||nav.querySelector('button');}
  function init(){
    if(initialized)return;initialized=true;
    var page=by('rank-page');page.classList.add('custom-ranks');
    nav=document.createElement('nav');nav.className='custom-rank-categories';
    catalog.forEach(function(c){var b=button(c[1],'custom-rank-'+c[0],function(){select(c[0]);focus(b);});b.setAttribute('data-rank-key',c[0]);nav.appendChild(b);});
    by('rank-subnav').parentNode.insertBefore(nav,by('rank-subnav'));
    title=by('rank-list-title');title.removeAttribute('data-i18n');
    filters=document.createElement('div');filters.className='custom-rank-types';
    var main=page.querySelector('.rank-main');main.insertBefore(filters,by('rank-filter-panel'));
    message=document.createElement('p');message.className='custom-rank-status';message.setAttribute('role','status');main.insertBefore(message,by('rank-list'));
    growthRefresh=button('刷新','custom-rank-refresh',function(){if(!loading)loadGrowth(true);});filters.appendChild(growthRefresh);
    by('rank-list').addEventListener('click',function(event){var row=event.target.closest('.rank-row,.radar-growth-row');if(!row)return;var item=row.__rankItem||row.__radarItem;if(item){event.preventDefault();event.stopImmediatePropagation();openDetail(item,'overview',row);}},true);
    refresh();
  }
  function refresh(){
    if(!initialized)return;
    nav.hidden=false;
    Array.prototype.forEach.call(nav.children,function(b){var yes=b.getAttribute('data-rank-key')===key;b.classList.toggle('is-active',yes);b.setAttribute('aria-pressed',String(yes));});
    title.textContent=label();
    by('rank-list').classList.toggle('custom-growth-list',key==='growth');
    Array.prototype.forEach.call(by('rank-list').querySelectorAll('.rank-row-side'),function(n){n.parentNode.removeChild(n);});
    var caps=capabilities(), chosen=caps.filter(function(c){return c.id===type;})[0], sub=chosen&&childFor(chosen);
    var signature=JSON.stringify([key,type,caps.map(function(c){return c.id;}),!!(sub&&sub.panels&&sub.panels.length)]);
    if(signature!==filtersKey){
      var old=document.activeElement,oldId=old&&old.getAttribute('data-focus'),had=filters.contains(old);filtersKey=signature;filters.textContent='';
      // A sole supported type has no choice to offer; panels may still be expanded.
      if(caps.length>1)caps.forEach(function(c){var b=button(c.id==='ai_playlet'?'AI':c.label,'custom-rank-type-'+c.id,function(){type=c.id;expanded=false;load();});b.className='custom-rank-type';b.classList.toggle('is-active',c.id===type);b.setAttribute('aria-pressed',String(c.id===type));filters.appendChild(b);});
      if(sub&&sub.panels&&sub.panels.length)filters.appendChild(button(expanded?'收起筛选':'展开筛选','custom-rank-expand',function(){expanded=!expanded;this.textContent=expanded?'收起筛选':'展开筛选';refresh();}));
      if(key==='growth')filters.appendChild(growthRefresh);
      if(had)focus(filters.querySelector('[data-focus="'+oldId+'"]')||firstFilter()||firstRow());
    }
    by('rank-filter-panel').classList.toggle('custom-rank-expanded',expanded&&key!=='growth');
    growthRefresh.hidden=key!=='growth';growthRefresh.setAttribute('aria-disabled',String(loading));
    if(key!=='growth'){message.textContent='';by('rank-pagination').hidden=false;}
    else by('rank-pagination').hidden=true;
    if(pending&&(rankOptions||[]).length){pending=false;load();}
  }
  function select(next){if(!catalog.some(function(c){return c[0]===next;}))return;key=next;type='all';expanded=false;filtersKey='';load();}
  function enter(next){init();select(next||'favorites');refresh();}
  function load(){
    if(window.HongguoCustomRuntime.childState().enabled)return;
    ++generation;
    if(key==='growth'){rankPager.cancel();rankPager.more=false;rankPager.buffer=[];loadGrowth(false);return;}
    loading=false;
    if(!(rankOptions||[]).length){pending=true;loadRank().then(refresh);return;}
    var caps=capabilities(), group=caps.filter(function(c){return c.id===type;})[0]||caps[0];
    if(!group){renderRank([],false);refresh();message.textContent='当前数据源不支持此榜单';return;}
    type=group.id;var sub=childFor(group);
    rankSelection={rank:type,rank_sub:sub.id,rank_panel:''};
    renderRankSelectors(rankOptions);refresh();loadRank().then(refresh);
  }
  function growthRows(){
    radarGrowthType=type;radarGrowthMetric='d_hot';
    var sources=radarGrowthItems();rankItems=sources.map(function(item){return Object.assign({},item,{series_id:item.id});});
    rankList.textContent='';
    var table=document.createElement('div');table.className='radar-table radar-growth-table custom-growth-table';
    table.appendChild(document.querySelector('#radar-growth-section .radar-table-head').cloneNode(true));
    sources.forEach(function(source,index){var row=radarGrowthRow(source,index);if(!source.type||source.type==='unknown')row.querySelector('.radar-type-cell').textContent='-';table.appendChild(row);});rankList.appendChild(table);
    by('rank-list-update').textContent=radarDate(radarData&&radarData.growth)+' · '+(radarData&&radarData.growth_stale?'缓存数据（更新暂不可用）':'最近发布数据');
  }
  function loadGrowth(force){
    var request=++generation;loading=true;rankItems=[];renderMessage(rankList,'list-empty','正在读取飙升榜…');by('rank-list-update').textContent='';refresh();message.textContent='';
    loadRadar(force).then(function(){if(request!==generation||key!=='growth')return;loading=false;growthRows();refresh();var status=by('radar-status').textContent;message.textContent=/失败|failed|unavailable/i.test(status)?status:'按热度日增排序 · '+rankItems.length+' 部';});
  }
  function beforeKey(k,repeat,active){
    if(!initialized||pageMode()!=='rank'||!visible(active))return false;
    var categories=nav.contains(active),filter=filters.contains(active),row=active.closest('.rank-row,.radar-growth-row'),panel=by('rank-filter-panel').contains(active);
    if(!categories&&!filter&&!row&&!panel&&active!==growthRefresh)return false;
    if(k==='Enter'){if(!repeat)active.click();return true;}
    if(categories){var nodes=Array.prototype.slice.call(nav.children),i=nodes.indexOf(active);
      if(k==='ArrowUp'||k==='ArrowDown'){focus(nodes[Math.max(0,Math.min(nodes.length-1,i+(k==='ArrowUp'?-1:1)))]);return true;}
      if(k==='ArrowLeft'){focus(sidebar());return true;}
      if(k==='ArrowRight'){focus(firstFilter()||firstRow()||growthRefresh);return true;}
    }
    if(filter){var nodes=Array.prototype.slice.call(filters.children).filter(visible),i=nodes.indexOf(active);
      if(k==='ArrowLeft'){focus(i?nodes[i-1]:selectedCategory());return true;}
      if(k==='ArrowRight'){focus(nodes[Math.min(i+1,nodes.length-1)]);return true;}
      if(k==='ArrowDown'){focus(expanded?by('rank-panels').querySelector('button'):firstRow()||growthRefresh);return true;}
      if(k==='ArrowUp'){focus(selectedCategory());return true;}
    }
    if(row&&row.classList.contains('radar-growth-row')&&(k==='ArrowDown'||k==='ArrowUp')){var rows=Array.prototype.slice.call(by('rank-list').querySelectorAll('.radar-growth-row')),at=rows.indexOf(row);focus(k==='ArrowUp'&&at===0?firstFilter():rows[Math.max(0,Math.min(rows.length-1,at+(k==='ArrowDown'?1:-1)))]);return true;}
    if(row&&k==='ArrowLeft'){focus(selectedCategory());return true;}
    if(row&&row===firstRow()&&k==='ArrowUp'){focus(firstFilter()||selectedCategory());return true;}
    if(active===growthRefresh){if(k==='ArrowUp')focus(firstFilter()||selectedCategory());else if(k==='ArrowDown')focus(firstRow());else if(k==='ArrowLeft')focus(filters.lastElementChild||selectedCategory());else return false;return true;}
    return false;
  }
  return {catalog:catalog,init:init,enter:enter,refresh:refresh,first:first,beforeKey:beforeKey,key:function(){return key;}};
}());
