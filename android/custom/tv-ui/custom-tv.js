/* SPDX-License-Identifier: GPL-3.0-only
 * Android presentation only. Visual reference: kotlin-tv CatalogShell/TvStyle.
 * No networking, playback state, credentials or upstream function replacement.
 */
(function () {
  'use strict';
  var initialized = false;
  var drawer = null;
  var returnFocus = null;
  var menuState = null;
  var drawerClosed = null;
  var themeId = 'dark';
  var themeKey = 'hongguo.android.custom.ui.theme.v1';
  var themes = [['dark', '经典黑'], ['light', '纯净白'], ['sand', '暖米色'], ['forest', '森林绿'], ['ocean', '深海蓝']];
  var episodeState = null, detailItem = null, detailStart, detailChild, detailIntro;
  function button(label, name, action) {
    var node = document.createElement('button');
    node.type = 'button'; node.className = name; node.textContent = label;
    node.addEventListener('click', action); return node;
  }
  function focus(node) { if (node) node.focus(); }
  function applyTheme(id) {
    var valid = false;
    for (var i = 0; i < themes.length; i++) if (themes[i][0] === id) valid = true;
    themeId = valid ? id : 'dark';
    document.documentElement.setAttribute('data-custom-theme', themeId);
    try { window.localStorage.setItem(themeKey, themeId); } catch (ignore) {}
    if (drawer) {
      var choices = drawer.querySelectorAll('[data-theme]');
      for (var j = 0; j < choices.length; j++) {
        var selected = choices[j].getAttribute('data-theme') === themeId;
        choices[j].setAttribute('aria-pressed', selected ? 'true' : 'false');
        choices[j].classList.toggle('is-selected', selected);
      }
    }
  }
  function closeDrawer() {
    if (!drawer) return false;
    drawer.parentNode.removeChild(drawer); drawer = null; menuState = null;
    document.documentElement.classList.remove('custom-menu-open');
    if (returnFocus && document.documentElement.contains(returnFocus)) focus(returnFocus);
    returnFocus = null; var callback=drawerClosed;drawerClosed=null;if(callback)callback();return true;
  }
  function openAppearance() {
    if (drawer) return;
    returnFocus = document.activeElement;
    drawer = document.createElement('div'); drawer.className = 'custom-overlay';
    drawer.setAttribute('role', 'dialog'); drawer.setAttribute('aria-modal', 'true');
    drawer.setAttribute('aria-labelledby', 'custom-appearance-title');
    var panel = document.createElement('section'); panel.className = 'custom-panel';
    var heading = document.createElement('h2'); heading.id = 'custom-appearance-title'; heading.textContent = '外观主题'; panel.appendChild(heading);
    var hint = document.createElement('p'); hint.textContent = '选择电视界面配色 · 返回键关闭'; panel.appendChild(hint);
    for (var i = 0; i < themes.length; i++) (function (theme) {
      var choice = button(theme[1], 'custom-theme-choice', function () { applyTheme(theme[0]); });
      choice.setAttribute('data-theme', theme[0]); choice.setAttribute('data-focus', 'custom-theme-' + theme[0]);
      var swatch = document.createElement('span'); swatch.className = 'custom-swatch custom-swatch-' + theme[0]; choice.insertBefore(swatch, choice.firstChild); panel.appendChild(choice);
    })(themes[i]);
    panel.appendChild(button('使用上游界面', 'custom-close', function () { window.location.href = window.location.pathname + '?ui=upstream'; }));
    panel.appendChild(button('返回', 'custom-close', closeDrawer));
    drawer.appendChild(panel); document.body.appendChild(drawer); applyTheme(themeId);
    focus(drawer.querySelector('[data-theme="' + themeId + '"]'));
  }
  function notify(message) {
    var old = document.getElementById('custom-menu-notice');
    if (old && old.parentNode) old.parentNode.removeChild(old);
    var notice = document.createElement('div'); notice.id = 'custom-menu-notice'; notice.className = 'custom-menu-notice';
    notice.setAttribute('role', 'status'); notice.textContent = message || '操作未完成'; document.body.appendChild(notice);
    window.setTimeout(function () { if (notice.parentNode) notice.parentNode.removeChild(notice); }, 4000);
  }
  function runCommand(action, value, state) {
    var result = window.HongguoCustomRuntime.dispatch({ action: action, value: value, scope: state.scope, seriesId: state.seriesId });
    if (!result || !result.ok) { notify(result && (result.error || result.message) || '操作未完成'); return false; }
    return true;
  }
  function openDecoderSettings(onClose) {
    if (drawer) closeDrawer();
    var bridge = window.HongguoNativePlayer;
    if (!bridge || typeof bridge.setCustomDecoderMode !== 'function') { notify('此安装包不支持解码设置，请更新定制版'); return; }
    var state = window.HongguoCustomRuntime.snapshot();
    var selected = bridge.customDecoderMode();
    drawerClosed=typeof onClose==='function'?onClose:null;
    returnFocus = document.activeElement;
    drawer = document.createElement('div'); drawer.className = 'custom-overlay';
    drawer.setAttribute('role', 'dialog'); drawer.setAttribute('aria-modal', 'true'); drawer.setAttribute('aria-label', '解码方式');
    var panel = document.createElement('section'); panel.className = 'custom-panel';
    var title = document.createElement('h2'); title.textContent = '解码方式'; panel.appendChild(title);
    var modes = [['automatic', '自动（推荐）'], ['hardware', '尝试兼容硬解（HEVC）'], ['software', '强制软件解码']];
    modes.forEach(function (mode) {
      var choice = button(mode[1], 'custom-theme-choice', function () {
        try {
          var adapter = window.HongguoNativePlaybackAdapter;
          if (!bridge.setCustomDecoderMode(mode[0], !!(state.active && adapter && adapter.isNative()))) { notify('解码设置未保存'); return; }
          if (state.active && adapter && !adapter.isNative() && !adapter.applyCustomDecoderMode()) { notify('设置已保存，将于下次播放生效'); closeDrawer(); return; }
          closeDrawer(); notify('已切换为' + mode[1]);
        } catch (error) { notify('切换解码方式失败'); }
      });
      choice.setAttribute('data-decoder', mode[0]); choice.setAttribute('data-focus', 'custom-decoder-' + mode[0]);
      choice.setAttribute('aria-pressed', selected === mode[0] ? 'true' : 'false');
      choice.classList.toggle('is-selected', selected === mode[0]); panel.appendChild(choice);
    });
    var hint = document.createElement('p'); hint.textContent = '切换后保留播放进度。软解依赖设备提供的解码器；不支持当前格式时可尝试自动模式。'; panel.appendChild(hint);
    panel.appendChild(button('返回', 'custom-close', closeDrawer));
    drawer.appendChild(panel); document.body.appendChild(drawer);
    focus(drawer.querySelector('[data-decoder="' + selected + '"]') || panel.querySelector('button'));
  }
  function openMenu(pause) {
    if (window.HongguoCustomPlayback) return window.HongguoCustomPlayback.openMenu(pause);
    if (!initialized) return false;
    if (drawer) return true;
    var runtime = window.HongguoCustomRuntime;
    if (!runtime || typeof runtime.snapshot !== 'function') return false;
    var state = runtime.snapshot();
    if (!state.canOpenMenu) return false;
    if (pause && state.playing && !runCommand('pause', null, state)) return true;
    returnFocus = document.activeElement;
    menuState = { scope: state.scope, seriesId: state.seriesId };
    drawer = document.createElement('div'); drawer.className = 'custom-playback-overlay';
    drawer.setAttribute('role', 'dialog'); drawer.setAttribute('aria-modal', 'true'); drawer.setAttribute('aria-label', '播放菜单');
    var panel = document.createElement('section'); panel.className = 'custom-playback-panel';
    var title = document.createElement('h2'); title.textContent = state.title || '播放菜单'; panel.appendChild(title);
    var row = document.createElement('div'); row.className = 'custom-playback-row';
    function add(icon, label, action, value) {
      var entry = button('', 'custom-playback-action', function () {
        var identity = menuState;
        if (action === 'toggle') {
          var current = runtime.snapshot();
          if (runCommand(pause ? 'resume' : (current.playing ? 'pause' : 'resume'), null, identity)) closeDrawer();
        } else if (action === 'decoder') {
          closeDrawer(); openDecoderSettings();
        } else {
          closeDrawer(); runCommand('panel', value, identity);
        }
      });
      entry.setAttribute('data-focus', 'custom-playback-' + (value || action));
      var glyph = document.createElement('span'); glyph.className = 'custom-playback-icon'; glyph.setAttribute('aria-hidden', 'true'); glyph.textContent = icon;
      var text = document.createElement('span'); text.textContent = label; entry.appendChild(glyph); entry.appendChild(text); row.appendChild(entry);
    }
    var current = runtime.snapshot();
    add(!pause && current.playing ? 'Ⅱ' : '▶', !pause && current.playing ? '暂停' : '继续播放', 'toggle');
    add('▤', '剧集详情', 'panel', 'details');
    add('▦', '选集', 'panel', 'episodes');
    if (!state.child || !state.child.enabled) add('▤', '系列剧', 'panel', 'series');
    add('»', '倍速', 'panel', 'speed');
    add('HD', '清晰度', 'panel', 'quality');
    add('⚙', '解码方式', 'decoder');
    if (!state.child || !state.child.enabled) add('≡', '弹幕', 'panel', 'danmaku');
    add('···', '更多', 'panel', 'more');
    panel.appendChild(row);
    var hint = document.createElement('p'); hint.textContent = '左右选择 · 确定执行 · 返回关闭'; panel.appendChild(hint);
    drawer.appendChild(panel); document.body.appendChild(drawer); document.documentElement.classList.add('custom-menu-open');
    focus(row.querySelector('button')); return true;
  }
  function init() {
    if (/(?:\?|&)ui=upstream(?:&|$)/.test(window.location.search)) {
      var restore = button('启用定制界面', 'side-item', function () { window.location.href = window.location.pathname; });
      restore.setAttribute('data-focus', 'custom-restore');
      var restoreHost = document.querySelector('.sidebar-bottom');
      if (restoreHost) restoreHost.appendChild(restore);
      return;
    }
    if (initialized) return; initialized = true;
    document.documentElement.classList.add('hongguo-custom-tv');
    try { themeId = window.localStorage.getItem(themeKey) || 'dark'; } catch (ignore) {}
    applyTheme(themeId);
    if (!window.HongguoTVUpdates) {
      document.documentElement.classList.add('custom-manual-update');
      var updates = document.getElementById('app-update-card');
      if (updates) {
        var updateNote = document.createElement('p');
        updateNote.textContent = '当前定制版使用手动 APK 升级。';
        updates.appendChild(updateNote);
      }
    }
    var bottom = document.querySelector('.sidebar-bottom');
    if (bottom) {
      var appearance = button('◐  外观', 'side-item custom-nav-action', openAppearance);
      appearance.setAttribute('data-focus', 'custom-appearance'); bottom.appendChild(appearance);
      if (window.HongguoCustomHost && typeof window.HongguoCustomHost.showPairing === 'function') {
        var pairing = button('▣  手机遥控', 'side-item custom-nav-action', function () { window.HongguoCustomHost.showPairing(); });
        pairing.setAttribute('data-focus', 'custom-pairing'); bottom.insertBefore(pairing, bottom.firstChild);
      }
    }
  }
  function shouldOpenDetail(item, origin, options) {
    if(!initialized || !item || item.__explicitEpisode || options&&options.customDirect)return false;
    var runtime=window.HongguoCustomRuntime, page=runtime.snapshot().page;
    if(page==='history'||origin&&origin.closest&&origin.closest('[data-child-kind="history"], [data-focus^="custom-history-"], .watching-return'))return false;
    if(document.documentElement.getAttribute('data-custom-screen')==='feed'&&origin&&(origin.id==='hero-feed-focus'||origin.id==='hero-video'))return false;
    return true;
  }
  function detailControls() {
    if(detailStart)return;
    var actions=document.createElement('div');actions.className='custom-detail-actions';
    detailStart=button('开始观看','custom-detail-action custom-detail-start',function(){window.HongguoCustomRuntime.ui('detailStart');});detailStart.id='custom-detail-start';detailStart.setAttribute('data-focus','custom-detail-start');actions.appendChild(detailStart);
    var favorite=document.getElementById('detail-favorite');actions.appendChild(favorite);
    detailChild=button('加入儿童单','custom-detail-action',function(){if(detailItem&&window.HongguoChildUI)window.HongguoChildUI.openAdd(detailItem);});detailChild.id='custom-detail-child';detailChild.setAttribute('data-focus','custom-detail-child');actions.appendChild(detailChild);
    detailIntro=button('展开简介','custom-detail-intro-toggle',function(){var expanded=document.getElementById('detail-modal').classList.toggle('custom-detail-expanded');detailIntro.textContent=expanded?'收起简介':'展开简介';});detailIntro.id='custom-detail-intro-toggle';detailIntro.setAttribute('data-focus','custom-detail-intro-toggle');
    document.querySelector('.detail-heading-copy').appendChild(detailIntro);
    document.querySelector('.detail-heading-copy').appendChild(actions);
  }
  function detailOpened(item, tab) {
    detailControls();detailItem=item;
    document.getElementById('detail-modal').classList.remove('custom-detail-expanded');detailIntro.textContent='展开简介';
    var dialog=document.getElementById('detail-modal'),overview=tab==='overview';dialog.classList.toggle('custom-detail-overview',overview);
    var favorite=document.getElementById('detail-favorite');
    (overview?document.querySelector('.custom-detail-actions'):document.querySelector('.detail-header-actions')).appendChild(favorite);
    if(overview){document.querySelector('.custom-detail-actions').insertBefore(favorite,detailChild);dialog.classList.remove('is-playback-drawer');focus(detailStart);}
  }
  function detailRendered(item) {
    detailControls();detailItem=item;
    detailStart.setAttribute('aria-disabled',item.episodes&&item.episodes.length?'false':'true');
    detailChild.hidden=!window.HongguoCustomRuntime.childState().enabled;detailChild.disabled=!item.series_id;detailIntro.hidden=!item.intro||item.intro.length<90;
  }
  function detailKeys(key,repeat,active) {
    var dialog=document.getElementById('detail-modal');
    if(!dialog||dialog.classList.contains('is-hidden')||!dialog.contains(active))return false;
    if(active.classList.contains('series-row')){
      var rows=Array.prototype.slice.call(document.querySelectorAll('#detail-series-list .series-row')),at=rows.indexOf(active);
      if(key==='ArrowUp'||key==='ArrowDown'){var next=rows[Math.max(0,Math.min(rows.length-1,at+(key==='ArrowUp'?-1:1)))];focus(next);if(next)next.scrollIntoView(false);return true;}
      if(key==='ArrowLeft'){document.getElementById('detail-tab-episodes').click();focus(document.querySelector('.custom-episode-group.is-selected')||document.getElementById('detail-tab-episodes'));return true;}
    }
    if(!dialog.classList.contains('custom-detail-overview'))return false;
    var actions=Array.prototype.slice.call(dialog.querySelectorAll('.custom-detail-actions button')).filter(function(n){return !n.hidden&&!n.disabled;}),pos=actions.indexOf(active);
    if(pos>=0){
      if(key==='ArrowLeft'||key==='ArrowRight'){focus(actions[Math.max(0,Math.min(actions.length-1,pos+(key==='ArrowLeft'?-1:1)))]);return true;}
      if(key==='ArrowDown'){focus(document.querySelector('.detail-tab.is-active'));return true;}
      if(key==='ArrowUp'){if(!detailIntro.hidden)focus(detailIntro);return true;}
      if(key==='Enter'){if(!repeat)active.click();return true;}
    }
    if(active===detailIntro){if(key==='ArrowDown'){focus(detailStart);return true;}if(key==='Enter'){if(!repeat)active.click();return true;}}
    if(active.classList.contains('detail-tab')){
      if(key==='ArrowUp'){focus(detailStart);return true;}
      if(key==='ArrowLeft'||key==='ArrowRight'){var next=document.getElementById(key==='ArrowLeft'?'detail-tab-episodes':'detail-tab-series');if(next&&next.getClientRects().length){next.click();focus(next);}return true;}
    }
    return false;
  }
  function renderEpisodes(nodes, item, onSelect, currentEpisode) {
    if (!initialized) return false;
    if (!nodes || !nodes.episodes) return false;
    var root = nodes.episodes;
    var list = item.episodes || [];
    var focused = document.activeElement;
    var oldIndex = focused && focused.classList.contains('detail-episode') ? focused.getAttribute('data-index') : null;
    var group = 0;
    for (var i = 0; i < list.length; i++) if (Number(list[i].index) === Number(currentEpisode)) group = Math.floor(i / 20);
    if (episodeState && episodeState.id === item.series_id && root.contains(focused)) group = episodeState.group;
    group = Math.max(0, Math.min(group, Math.ceil(list.length / 20) - 1));
    root.innerHTML = ''; root.classList.add('custom-episodes');
    var tabs = document.createElement('div'); tabs.className = 'custom-episode-groups'; tabs.setAttribute('aria-label', '集数分组');
    var grid = document.createElement('div'); grid.className = 'custom-episode-grid';
    episodeState = { id: item.series_id, group: group, root: root, grid: grid, tabs: tabs };
    function showGroup(next, focusEpisode) {
      episodeState.group = next; grid.innerHTML = '';
      var buttons = tabs.querySelectorAll('button');
      for (var t = 0; t < buttons.length; t++) { buttons[t].classList.toggle('is-selected', t === next); buttons[t].setAttribute('aria-pressed', t === next ? 'true' : 'false'); }
      for (var n = next * 20; n < Math.min(list.length, next * 20 + 20); n++) (function (episode) {
        var index = Math.max(0, Number(episode.index) - 1);
        var cell = button(String(episode.index), 'detail-episode', function () { onSelect(index); });
        cell.setAttribute('data-index', String(index)); cell.setAttribute('data-focus', 'custom-episode-' + item.series_id + '-' + index);
        cell.setAttribute('aria-label', '播放第' + episode.index + '集');
        var playing = Number(episode.index) === Number(currentEpisode);
        cell.classList.toggle('is-playing', playing); cell.setAttribute('aria-current', playing ? 'true' : 'false'); grid.appendChild(cell);
      })(list[n]);
      if (focusEpisode) focus(grid.querySelector('.is-playing') || grid.querySelector('button'));
    }
    for (var g = 0; g < Math.ceil(list.length / 20); g++) (function (index) {
      var start = list[index * 20].index;
      var end = list[Math.min(list.length - 1, index * 20 + 19)].index;
      var tab = button(start + '–' + end, 'custom-episode-group', function () { showGroup(index, true); });
      tab.setAttribute('data-focus', 'custom-episode-group-' + index); tabs.appendChild(tab);
    })(g);
    root.appendChild(tabs); root.appendChild(grid); showGroup(group, false);
    if (oldIndex !== null) focus(grid.querySelector('[data-index="' + oldIndex + '"]') || grid.querySelector('button'));
    return true;
  }
  function beforeKey(key, repeat) {
    if (!initialized) return false;
    var active = document.activeElement;
    if (!drawer && window.HongguoCustomPlayback && window.HongguoCustomPlayback.beforeKey(key, repeat)) return true;
    if (drawer) {
      if (key === 'ContextMenu') return true;
      if (key === 'Escape' || key === 'Backspace') return closeDrawer();
      var choices = drawer.querySelectorAll('button'); var index = 0;
      for (var i = 0; i < choices.length; i++) if (choices[i] === active) index = i;
      if (menuState && (key === 'ArrowUp' || key === 'ArrowDown')) return true;
      if (key === 'ArrowUp' || key === 'ArrowLeft') focus(choices[Math.max(0, index - 1)]);
      else if (key === 'ArrowDown' || key === 'ArrowRight' || key === 'Tab') focus(choices[Math.min(choices.length - 1, index + 1)]);
      else if (key === 'Enter' && !repeat && active && drawer.contains(active)) active.click();
      return true;
    }
    if (key === 'Enter' && active && (active.id === 'hero-feed-focus' || active.getAttribute('data-focus') === 'control-pause')) {
      if (repeat) return true;
      if (openMenu(true)) return true;
    }
    if (detailKeys(key, repeat, active)) return true;
    if (episodeState && episodeState.root.contains(active)) {
      var inGrid = episodeState.grid.contains(active);
      var buttons = (inGrid ? episodeState.grid : episodeState.tabs).querySelectorAll('button');
      var at = -1;
      for (var n = 0; n < buttons.length; n++) if (buttons[n] === active) at = n;
      if (at < 0) return false;
      if (key === 'ArrowLeft' && at > 0) { focus(buttons[at - 1]); return true; }
      if (key === 'ArrowRight' && at < buttons.length - 1) { focus(buttons[at + 1]); return true; }
      if (key === 'ArrowUp' && inGrid) { focus(at >= 10 ? buttons[at - 10] : episodeState.tabs.querySelectorAll('button')[episodeState.group]); return true; }
      if (key === 'ArrowDown' && inGrid) { focus(buttons[Math.min(buttons.length - 1, at + 10)]); return true; }
      if (key === 'ArrowDown' && !inGrid) { active.click(); return true; }
      if (key === 'ArrowUp' && !inGrid) { focus(document.getElementById('detail-tab-episodes')); return true; }
      if (key === 'Enter') { if (!repeat) active.click(); return true; }
    }
    return false;
  }
  window.HongguoCustomUI = { init: init, shouldOpenDetail: shouldOpenDetail, detailOpened: detailOpened, detailRendered: detailRendered, renderEpisodes: renderEpisodes, beforeKey: beforeKey, beforeBack: function () { return closeDrawer() || !!(window.HongguoCustomPlayback && window.HongguoCustomPlayback.beforeBack()); }, openMenu: openMenu, openAppearance: openAppearance, openDecoderSettings: openDecoderSettings };
})();
