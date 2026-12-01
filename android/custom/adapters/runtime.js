/* Android custom build only: inserted inside the existing app closure.
 * Owns no network, login, cache, retry or playback implementation.
 */
  window.HongguoCustomRuntime = (function () {
    'use strict';
    var pages = ['recommend', 'search', 'rank', 'new', 'history', 'favorites', 'follows', 'account', 'settings'];
    var keys = { up: 19, down: 20, left: 21, right: 22, ok: 23 };
    var selection = 'browse';
    var offset = 0;
    var remoteFavoriteBusy = false, phoneDetail = null, phoneDetailVersion = 0;
    var phoneContexts = {}, phoneContext = null, syncedPhoneRevision = '', lastPhoneSyncPage = '';
    function contextFor(source) {
      source = source === 'search' ? 'search' : 'general';
      var c = phoneContexts[source];
      if (!c || c.epoch !== accountEpoch) {
        if (c) c.pager.cancel();
        c = { source: source, epoch: accountEpoch, selection: 'browse', offset: 0, detail: null, query: '', revision: 0, synced: false };
        c.pager = HongguoPagination.create({ request: customSearchRequest, render: function () {},
          status: function () { if (c.epoch === accountEpoch && source === 'search') syncPhoneSearch(); } });
        phoneContexts[source] = c;
      }
      return c;
    }
    function syncPhoneSearch() {
      var enteredSearch = pageMode() === 'search' && lastPhoneSyncPage !== 'search';
      lastPhoneSyncPage = pageMode();
      var c = phoneContexts.search;
      if (!c || c.epoch !== accountEpoch || !c.query || pageMode() !== 'search' || childState().enabled) return false;
      var p = c.pager, revision = [c.epoch, c.revision, p.pagesLoaded, p.items.length].join(':');
      if (p.busy || !p.loaded || p.error || !enteredSearch && revision === syncedPhoneRevision) return false;
      searchPager.cancel();
      ['params','cursor','seen'].forEach(function (key) { searchPager[key] = Object.assign({}, p[key]); });
      ['items','buffer'].forEach(function (key) { searchPager[key] = p[key].slice(); });
      ['more','loaded','emptyPages','pagesLoaded','error'].forEach(function (key) { searchPager[key] = p[key]; });
      searchInput.value = c.query; activeSearchQuery = c.query; searchKind = 'keyword';
      renderSearchResults(p.items, false); listStatus(searchPager, 'search-pagination');
      syncedPhoneRevision = revision; c.synced = true;
      return true;
    }
    function fail(message) { throw new Error(message); }
    function finite(value) { return typeof value === 'number' && isFinite(value); }
    function text(value, limit) { return String(value || '').slice(0, limit || 200); }
    function currentItem() { return activePlayback && activePlayback.item || feedItems[feedIndex] || featuredItem || {}; }
    function pager() {
      if (selection === 'parentSearch') return phoneContext ? phoneContext.pager : searchPager;
      if (pageMode() === 'search') return searchPager;
      if (pageMode() === 'rank') return rankPager;
      if (pageMode() === 'new' && newMode !== 'calendar') return newPager;
      if (pageMode() === 'follows' && followView === 'follow') return followPager;
      if (pageMode() === 'follows' && followView === 'reservations' && reservationMode === 'online') return reservationPager;
      return null;
    }
    function viewToken() { var p = pager(); return [accountEpoch, phoneContext ? phoneContext.source : 'tv', selection, pageMode(), p ? p.generation : 0, offset].join(':'); }
    function rows() {
      if (selection === 'parentSearch') return phoneContext ? phoneContext.pager.items : searchItems;
      if (selection === 'allowed') return childState().items;
      if (selection === 'favorites' || selection === 'history') {
        return visibleLibraryEntries(selection, 'all').map(function (entry) { return entry.drama; });
      }
      if (pageMode() === 'search') return searchItems;
      if (pageMode() === 'rank') return rankItems;
      if (pageMode() === 'new' || pageMode() === 'follows') return pager() ? pager().items : [];
      if (isLibraryPage()) return visibleLibraryEntries(pageMode(), 'all').map(function (entry) { return entry.drama; });
      return pageMode() === 'recommend' || pageMode() === 'player' ? feedItems : [];
    }
    function card(item) {
      var entry = libraryEntry(item.series_id);
      return { id: text(item.series_id, 40), title: text(item.title),
        // Reuse the existing catalog's image URL only; never export playback URLs or credentials.
        cover: /^https:\/\/[^/@\s]+(?:[/?#]|$)/.test(item.cover_fallback || item.cover || '') ? text(item.cover_fallback || item.cover, 2048) : '',
        episodes: Number(item.episode_count) || 0, favorite: !!(entry && entry.favorite_at) };
    }
    function detailSnapshot(command) {
      var d = phoneDetail;
      if (!d || d.epoch !== accountEpoch || !childAllows(d.item) && !parentAuthorized(command) && selection !== 'parentSearch') return null;
      var item = d.item, result = card(item);
      result.playable = childAllows(item); result.version = d.version; result.busy = d.busy; result.error = d.error;
      result.intro = text(item.intro, 8000); result.tags = (item.tags || []).slice(0, 12).map(function(tag){return text(tag, 100);});
      result.score = text(item.score, 30);
      result.episodeNumbers = (item.episodes || []).map(function(episode){return Number(episode.index);}).filter(function(n){return finite(n)&&n>0&&Math.floor(n)===n;}).slice(0, 5000);
      result.seasonsBusy = d.seasonsBusy; result.seasonsError = d.seasonsError;
      result.seasons = d.seasons.filter(function(season){return childAllows(season)||parentAuthorized(command)||selection === 'parentSearch';}).map(function(season){var row=card(season);row.label=text(season.label||season.title);row.upcoming=!!season.upcoming;return row;});
      return result;
    }
    function readPhoneDetail(item) {
      var context = phoneContext;
      var d = phoneDetail = {item:item,epoch:accountEpoch,version:++phoneDetailVersion,busy:true,error:'',seasons:[],seasonsBusy:true,seasonsError:''};
      if (context) context.detail = d;
      function current() { return d.epoch === accountEpoch && (context ? context.detail === d : phoneDetail === d); }
      getDetail(item).then(function(detail){if(!current())return;d.item=Object.assign({},item,detail);d.busy=false;}).catch(function(error){if(current()){d.busy=false;d.error=text(error.message||'详情加载失败',300);}});
      getSeasonCatalog(item.series_id).then(function(items){if(!current())return;d.seasons=items;d.seasonsBusy=false;}).catch(function(error){if(current()){d.seasonsBusy=false;d.seasonsError=text(error.message||'系列剧加载失败',300);}});
    }
    function playbackStatus() {
      var panel = document.getElementById('player-status'), copy = document.getElementById('player-status-text');
      var shown = !!(panel && panel.classList && !panel.classList.contains('is-hidden'));
      var failed = !!(activePlayback && activePlayback.presentation && activePlayback.presentation.failed);
      return { message: shown && copy ? text(copy.textContent, 500) : '', failed: failed,
        buffering: shown && !failed && !!(panel && panel.classList && panel.classList.contains('is-loading')) };
    }
    function snapshot(command) {
      var video = document.getElementById('hero-video');
      var item = currentItem(), p = pager(), data = accountData || {};
      var qr = accountQR ? accountQR.snapshot() : {};
      var child = childState(), parent = parentAuthorized(command);
      var restrictedList = child.enabled && !parent && selection !== 'parentSearch';
      var list = (restrictedList ? child.items : rows()).filter(function (row) { return row && row.series_id; });
      offset = Math.min(offset, Math.max(0, Math.floor((list.length - 1) / 20) * 20));
      var result = {
        search: phoneContext && phoneContext.query ? { query: phoneContext.query, revision: phoneContext.revision, source: phoneContext.source, synced: phoneContext.synced, loaded: phoneContext.pager.loaded, busy: phoneContext.pager.busy, error: phoneContext.pager.error, total: phoneContext.pager.items.length } : null,
        detail: detailSnapshot(command), child: child, parent: parent, version: 1, scope: accountEpoch, page: pageMode(), selection: selection === 'parentSearch' ? 'browse' : selection, view: viewToken(),
        browse: selection !== 'parentSearch' && pageMode() === 'search' && searchKind === 'browse',
        filters: selection !== 'parentSearch' && pageMode() === 'search' && searchKind === 'browse' ? filterRows.slice(0, 12).map(function (row) {
          return { type: text(row.type, 100), label: text(row.label, 100), value: searchFilters[row.type] || '',
            options: [{ id: '', label: '全部' }].concat(row.options || []).slice(0, 100).map(function (option) { return { id: text(option.id, 128), label: text(option.label, 100) }; }) };
        }) : [],
        seriesId: text(item.series_id, 40), title: text(item.title),
        episode: Number(activePlayback && activePlayback.episode) || 0,
        episodes: Number(item.episode_count) || 0,
        status: playbackStatus().message, errorPlayback: playbackStatus().failed, buffering: playbackStatus().buffering,
        defaultSpeed: typeof playbackPreferences !== 'undefined' ? playbackPreferences.speed : 1,
        defaultQuality: typeof playbackPreferences !== 'undefined' ? playbackPreferences.quality : '',
        playing: !!(isPlaybackPage() && video && !video.paused),
        active: !!(isPlaybackPage() && activePlayback),
        canOpenMenu: !!(playbackCommandMenuAvailable() && !detailModalOpen && !playerOptionsOpen && !confirmOpen &&
          !discussionOpen && !supportModalOpen && !rankFilterOpen && !detailCastOpen && !scanModalOpen() &&
          !actorWorksOpen && !(endRecommendations && endRecommendations.isOpen())),
        position: video && finite(video.currentTime) ? video.currentTime : 0,
        duration: video && finite(video.duration) ? video.duration : 0,
        speed: video && finite(video.playbackRate) ? video.playbackRate : 1,
        quality: text(playbackQuality, 20), qualityMode: typeof playbackPreferences !== 'undefined' ? text(playbackPreferences.quality, 20) : '',
        speeds: playbackSpeeds.slice(), qualities: [''].concat(playbackQualities || []),
        items: list.slice(offset, offset + 20).map(card), offset: offset, total: list.length,
        more: offset + 20 < list.length || (selection === 'browse' || selection === 'parentSearch') && !!(p && p.hasMore()),
        busy: (selection === 'browse' || selection === 'parentSearch') && !!(p && p.busy),
        error: (selection === 'browse' || selection === 'parentSearch') ? text(p && p.error, 500) : text(libraryError, 500),
        account: { loggedIn: !!data.logged_in, name: text(data.profile && data.profile.name),
          phase: text(data.phase, 30), busy: !!accountBusy,
          message: text(accountNotice || data.error, 500), qrAvailable: !!data.qr_login_available,
          qrImage: pageMode() === 'account' && /^data:image\/png;base64,/.test(qr.image || '') ? qr.image : '',
          qrState: text(qr.state, 30), retryAfter: Math.max(0, Math.ceil((accountCountdownUntil - Date.now()) / 1000)) },
        caps: { playback: !!activePlayback, search: true, library: true, login: true,
          coverProxy: false, producer: false, childMode: true, upload: true }
      };
      if (child.enabled && !parent) result.account = { loggedIn: false };
      if (restrictedList) { result.search = null; result.selection = 'allowed'; result.account = { loggedIn: false }; result.filters = []; result.browse = false; result.error = ''; result.more = offset + 20 < list.length; }
      return result;
    }
    function navigate(page) {
      if (pages.indexOf(page) < 0) fail('不支持的页面');
      var target = document.querySelector('.side-item[data-page="' + page + '"]');
      if (!target) fail('页面入口与当前版本不兼容');
      if (pageMode() !== page) activatePage(target);
      selection = 'browse'; offset = 0;
    }
    function requirePlayer(command) {
      if (!activePlayback || !isPlaybackPage()) fail('请先在电视播放');
      if (String(command.seriesId || '') !== String(currentItem().series_id || '')) fail('播放作品已变化，请刷新');
    }
    function findItem(id) {
      var visible = rows().slice(offset, offset + 20);
      for (var i = 0; i < visible.length; i++) if (String(visible[i].series_id) === String(id)) return visible[i];
      if(phoneDetail&&phoneDetail.epoch===accountEpoch&&String(phoneDetail.item.series_id)===String(id))return phoneDetail.item;
      fail('列表已变化，请刷新后重新选择');
    }
    function chooseOption(kind, value) {
      var values = kind === 'speed' ? playbackSpeeds : [''].concat(playbackQualities || []);
      var index = values.indexOf(value);
      if (index < 0) fail('当前播放器不支持该选项');
      if (detailModalOpen || confirmOpen || discussionOpen) fail('请先关闭电视弹窗');
      openPlayerOptions(kind);
      var buttons = document.querySelectorAll('#player-options-list .player-option');
      if (!playerOptionsOpen || !buttons[index]) fail('播放选项尚未准备完成');
      buttons[index].click();
    }
    function dispatch(command) {
      var previous = { context: phoneContext, selection: selection, offset: offset, detail: phoneDetail };
      if (command && (command.source === 'general' || command.source === 'search')) {
        phoneContext = contextFor(command.source); selection = phoneContext.selection; offset = phoneContext.offset; phoneDetail = phoneContext.detail;
      }
      try {
        if (!command || typeof command !== 'object' || Array.isArray(command)) fail('命令格式错误');
        var action = command.action;
        if (action === 'childAdd') {
          if (!parentAuthorized(command)) fail('请先验证家长身份');
          var desired = command.item && command.item.series_id;
          var matching = rows().filter(function(item) { return String(item.series_id) === String(desired); })[0];
          if(!matching&&phoneDetail&&phoneDetail.epoch===accountEpoch&&String(phoneDetail.item.series_id)===String(desired))matching=phoneDetail.item;
          if (!matching) fail('列表已变化，请重新搜索后添加');
          return JSON.parse(window.HongguoCustomHost.childCommand(JSON.stringify({ action: 'childAdd', token: command.token, item: matching })));
        }
        if (action === 'status') return { ok: true, data: snapshot(command) };
        if (childState().enabled && !parentAuthorized(command) && ['browse','filter','navigate','account','loginQr','sendCode','login','cancelLogin','favorite'].indexOf(action) >= 0) fail('请先验证家长身份');
        if (applicationInBackground || document.hidden) fail('电视应用不在前台');
        if (!finite(command.scope) || command.scope !== accountEpoch) fail('账户状态已变化，请刷新');
        if (childState().enabled && ['navigate','browse','filter','account','loginQr','sendCode','login','cancelLogin'].indexOf(action) >= 0) fail('儿童模式下请使用家长关键词搜索，电视保持儿童界面');
        if (action === 'detail') {
          var detailItem;
          if (phoneDetail && phoneDetail.epoch === accountEpoch && command.detailVersion === phoneDetail.version) {
            detailItem = [phoneDetail.item].concat(phoneDetail.seasons).filter(function(item){return String(item.series_id)===String(command.id);})[0];
          } else {
            if(command.view!==viewToken())fail('列表已变化，请刷新后重新选择');
            detailItem = findItem(command.id);
          }
          if(!detailItem || !childAllows(detailItem)&&!parentAuthorized(command)&&selection !== 'parentSearch')fail('请家长验证后查看此剧');
          if(detailItem.upcoming)fail('此季尚未上线');
          readPhoneDetail(detailItem);
        } else if(action === 'detailPlay') {
          var d=phoneDetail;
          if(!d||d.epoch!==accountEpoch||d.version!==command.detailVersion||String(d.item.series_id)!==String(command.id)||d.busy||d.error)fail('详情已变化或尚未加载，请刷新后重试');
          if(!childAllows(d.item))fail('该作品不在允许列表中');
          var number=Number(command.value);
          if(!finite(number)||!(d.item.episodes||[]).some(function(episode){return Number(episode.index)===number;}))fail('该集尚不可播放');
          if(searchScanOpen)closeSearchScan(false);
          startPlayer(Object.assign({},d.item,{__explicitEpisode:true,start_episode:number}),document.activeElement,{cardLaunch:true,customDirect:true});
        } else if (action === 'navigate') navigate(command.page);
        else if (action === 'key') {
          if (Object.prototype.hasOwnProperty.call(keys, command.value)) remoteKey(keys[command.value], false);
          else if (command.value === 'back') handleBack();
          else if (command.value === 'menu') togglePlaybackCommandMenu();
          else fail('不支持的按键');
        } else if (action === 'search') {
          var query = window.HongguoSearchHistory.normalize(command.query);
          if (!query) fail('请输入不超过100字的关键词');
          if (phoneContext) {
            selection = 'parentSearch'; offset = 0;
            phoneContext.query = query; phoneContext.revision++; phoneContext.synced = false;
            phoneContext.pager.reset({ q: query });
          } else if (pageMode() !== 'search' || childState().enabled) {
            searchInput.value = query;
            selection = 'parentSearch'; offset = 0; activeSearchQuery = query; searchKind = 'keyword';
            searchPager.reset({ q: query });
          } else {
            searchInput.value = query; searchKind = 'keyword'; activeSearchQuery = query;
            navigate('search'); submitSearch();
          }
        } else if (action === 'browse') {
          var entryBrowses = pageMode() !== 'search' && !searchPager.loaded;
          searchKind = 'browse'; searchInput.value = '';
          navigate('search');
          if (!entryBrowses) beginBrowse();
        } else if (action === 'filter') {
          if (command.view !== viewToken() || pageMode() !== 'search' || searchKind !== 'browse') fail('筛选条件已变化，请刷新');
          var filterButtons = document.querySelectorAll('.search-filter'), chosen = null;
          for (var f = 0; f < filterButtons.length; f++) {
            if (filterButtons[f].dataset.filterType === command.type && filterButtons[f].dataset.filterValue === command.value) chosen = filterButtons[f];
          }
          if (!chosen) fail('筛选条件不可用');
          selectSearchFilter(chosen);
        } else if (action === 'list') {
          if (['favorites', 'history', 'browse', 'allowed'].indexOf(command.kind) < 0) fail('不支持的片单');
          if (command.kind === 'browse' && childState().enabled) selection = 'parentSearch';
          else if (!(command.kind === 'browse' && selection === 'parentSearch')) selection = command.kind;
          offset = 0;
        } else if (action === 'more') {
          if (childState().enabled && !parentAuthorized(command) && selection !== 'parentSearch') selection = 'allowed';
          if (command.direction === 'previous') offset = Math.max(0, offset - 20);
          else if (offset + 20 < rows().length) offset += 20;
          else {
            var p = (selection === 'browse' || selection === 'parentSearch') && pager();
            if (!p || !p.hasMore()) fail('已到最后一页');
            if (!p.busy) p.load(!!p.error);
          }
        } else if (action === 'play') {
          if (command.view !== viewToken()) fail('列表已变化，请刷新后重新选择');
          var selected = childState().enabled && !parentAuthorized(command) ? childState().items.filter(function (item) { return String(item.series_id) === String(command.id); })[0] : findItem(command.id);
          if (!selected || !childAllows(selected)) fail('该作品不在允许列表中');
          if (searchScanOpen) closeSearchScan(false);
          startPlayer(selected, document.activeElement, { cardLaunch: true, customDirect: true });
        } else if (['pause', 'resume', 'previous', 'next', 'seek', 'episode', 'speed', 'quality'].indexOf(action) >= 0) {
          requirePlayer(command);
          if (action === 'pause' || action === 'resume') {
            if (!handleMediaCommand(action === 'pause' ? 'pause' : 'play')) fail('播放器尚未准备完成');
          } else if (action === 'seek') {
            if (command.value !== -15 && command.value !== 15) fail('不支持的快进步长');
            if (!seekBy(command.value)) fail('视频尚未准备完成');
          } else if (action === 'speed' || action === 'quality') chooseOption(action, command.value);
          else {
            if (detailModalOpen || playerOptionsOpen || confirmOpen || discussionOpen) fail('请先关闭电视弹窗');
            if (action === 'episode') {
              var n = command.value;
              if (!finite(n) || Math.floor(n) !== n || n < 1 || n > Number(currentItem().episode_count)) fail('集数不在当前剧目范围内');
              playFeedItem(feedIndex, n, 0);
            } else if (!switchPlayerEpisode(action === 'previous' ? -1 : 1, true)) fail('当前不能切集');
          }
        } else if (action === 'panel') {
          requirePlayer(command);
          if (command.value === 'episodes') openDetail(currentItem(), 'episodes', document.getElementById('hero-feed-focus'));
          else if (command.value === 'series') {
            if (childState().enabled) fail('儿童模式下请由家长将系列剧加入白名单');
            openDetail(currentItem(), 'series', document.getElementById('hero-feed-focus'));
          }
          else if (command.value === 'details') returnToDetail();
          else if (command.value === 'speed' || command.value === 'quality') openPlayerOptions(command.value);
          else if (command.value === 'danmaku') {
            if (childState().enabled) fail('儿童模式下弹幕始终关闭');
            var danmakuButton = document.querySelector('.control-button[data-action="danmaku"]');
            if (!danmakuButton || danmakuButton.disabled) fail('弹幕尚未准备完成');
            danmakuButton.click();
          } else if (command.value === 'more') { if (childState().enabled) fail('儿童模式下该菜单不可用'); focusAndroidPlaybackControls(); }
          else fail('不支持的菜单');
        } else if (action === 'favorite') {
          if (command.view !== viewToken()) fail('列表已变化，请刷新后重新选择');
          if (!libraryLoaded || remoteFavoriteBusy) fail('片单正在更新，请稍候');
          var favorite = findItem(command.id);
          if (typeof command.value !== 'boolean') fail('收藏状态错误');
          remoteFavoriteBusy = true;
          changeLibrary({ action: 'favorite', drama: basicDrama(favorite), value: command.value }).then(function () { remoteFavoriteBusy = false; }, function () { remoteFavoriteBusy = false; });
        } else if (action === 'account') navigate('account');
        else if (['loginQr', 'sendCode', 'login', 'cancelLogin'].indexOf(action) >= 0) {
          if (accountBusy) fail('账户操作正在进行');
          if (accountData && accountData.logged_in) fail('已登录，请在电视管理账户');
          var enteringAccount = pageMode() !== 'account';
          if (action === 'sendCode' || action === 'login') {
            if (typeof command.phone !== 'string' || !/^\d{4,20}$/.test(command.phone)) fail('手机号格式错误');
            if (command.country !== '+86') fail('请在电视上选择其他国家或地区');
            if (action === 'sendCode' && accountCountdownUntil > Date.now()) fail('请等待验证码发送间隔结束');
            if (action === 'login' && (typeof command.code !== 'string' || !/^\d{4,8}$/.test(command.code))) fail('验证码格式错误');
            accountLoginMethod = 'phone';
            if (accountQR && accountQR.snapshot().active) cancelAccountQR(false);
          }
          navigate('account');
          if (action === 'loginQr') {
            if (!accountData || !accountData.qr_login_available) fail('当前不支持扫码登录');
            if (!enteringAccount || !accountQR || !accountQR.snapshot().active) startAccountQR();
          } else if (action === 'cancelLogin') {
            if (accountQR && accountQR.snapshot().active) cancelAccountQR(false);
            else cancelAccountVerification(false);
          }
          else {
            if (typeof command.phone !== 'string' || !/^\d{4,20}$/.test(command.phone)) fail('手机号格式错误');
            if (command.country !== '+86') fail('请在电视上选择其他国家或地区');
            if (action === 'sendCode' && accountCountdownUntil > Date.now()) fail('请等待验证码发送间隔结束');
            if (action === 'login' && (typeof command.code !== 'string' || !/^\d{4,8}$/.test(command.code))) fail('验证码格式错误');
            setAccountPhoneCountry(command.country, false);
            document.getElementById('account-phone').value = command.phone;
            if (!accountPhoneValid(command.phone)) fail('手机号格式错误');
            if (action === 'sendCode') accountSendCode();
            else { document.getElementById('account-code').value = command.code; accountLogin(); }
          }
        } else fail('不支持的操作');
        return { ok: true, accepted: true, data: snapshot(command) };
      } catch (error) { return { ok: false, error: text(error.message || '操作失败', 300) }; }
      finally {
        if (phoneContext) {
          phoneContext.selection = selection; phoneContext.offset = offset; phoneContext.detail = phoneDetail;
          phoneContext = previous.context; selection = previous.selection; offset = previous.offset; phoneDetail = previous.detail;
        }
      }
    }
    function childState() { var state = window.HongguoChildPolicy ? window.HongguoChildPolicy.state() : { configured: false, enabled: false, items: [] }; state.items = (state.items || []).slice().sort(function(a,b) { return String(a.title).localeCompare(String(b.title), 'zh-CN', { numeric: true, sensitivity: 'base' }) || String(a.series_id).localeCompare(String(b.series_id)); }); return state; }
    function childAllows(item) { return !window.HongguoChildPolicy || window.HongguoChildPolicy.allows(item); }
    function parentAuthorized(command) {
      try { return !!(command && command.token && window.HongguoCustomHost && window.HongguoCustomHost.childPermit(command.token, command.action !== 'status')); } catch (ignore) { return false; }
    }
    function childChanged() {
      var child = childState();
      document.documentElement.classList.toggle('custom-child-enabled', !!child.enabled);
      if (child.enabled) {
        danmakuEnabled = false; playbackPreferences.danmaku = false; savePlaybackPreferences(); resetDanmaku(); updateDanmakuButton();
        if (playbackRequest && !childAllows(playbackRequest) || activePlayback && !childAllows(activePlayback.item) || detailModalOpen && !childAllows(currentDetail || detailRequestItem)) {
          saveProgress(true); ++feedGeneration; episodePrefetch.cancel(); cancelPlaybackPreparation();
          if (playbackRequest && playbackRequest.abort) playbackRequest.abort();
          var video = document.getElementById('hero-video'); video.pause(); video.removeAttribute('src'); video.load();
          activePlayback = null; playbackRequest = null; if (detailModalOpen) closeDetail(true); resetPlayerUI();
          shell.dataset.mode = 'recommend';
        }
      }
      notify();
      if (window.HongguoChildUI) window.HongguoChildUI.render();
    }
    var detailExit = false, completingReturn = false;
    function returnToDetail() {
      if (completingReturn || !activePlayback || !childAllows(activePlayback.item)) return false;
      saveProgress(true); document.getElementById('hero-video').pause();
      detailExit = true; openDetail(activePlayback.item, 'overview', playerReturnFocus);
      return true;
    }
    function finishDetailReturn() {
      if (!detailExit || completingReturn) return false;
      detailExit = false; completingReturn = true;
      try { closeDetail(true); leavePlayer(); } finally { completingReturn = false; }
      notify(); return true;
    }
    function resumeFromDetail() { detailExit = false; }
    var pairingFocus = null;
    function pairingOpened() {
      pairingFocus = { node: document.activeElement, page: pageMode(), screen: document.documentElement.getAttribute('data-custom-screen') };
    }
    function pairingClosed(restore) {
      var saved = pairingFocus; pairingFocus = null;
      if (restore === false || !saved || saved.page !== pageMode() || saved.screen !== document.documentElement.getAttribute('data-custom-screen')) return;
      if (saved.node && document.documentElement.contains(saved.node) && saved.node.getClientRects().length) goFocus(saved.node);
    }
    var listeners = [];
    function presentation() {
      var data = accountData || {}, p = pager();
      return { detail: detailModalOpen, child: childState(), page: pageMode(), rankView: typeof rankView !== 'undefined' ? rankView : 'official', player: pageMode() === 'player', featured: featuredItem,
        feed: feedItems.slice(), homeRecommendations: typeof feedPager !== 'undefined' ? feedPager.items.slice() : [],
        homeRecommendationState: typeof feedPager !== 'undefined' ? { busy: !!feedPager.busy, error: text(feedPager.error, 500), loaded: !!feedPager.loaded } : { busy: false, error: '', loaded: false },
        history: visibleLibraryEntries('history', 'all').map(function (entry) { return Object.assign({}, entry.drama, { resume: entry.progress || entry }); }).filter(childAllows),
        favorites: visibleLibraryEntries('favorites', 'all').map(function (entry) { return entry.drama; }),
        account: { loggedIn: !!data.logged_in, name: text(data.profile && data.profile.name) },
        busy: !!(p && p.busy), error: text(p && p.error, 500),
        cinema: shell.classList.contains('is-cinema'),
        overlay: !!(typeof watchStatisticsView !== 'undefined' && watchStatisticsView && watchStatisticsView.isOpen() || detailModalOpen || playerOptionsOpen || confirmOpen || discussionOpen ||
          supportModalOpen || rankFilterOpen || detailCastOpen || scanModalOpen() || actorWorksOpen ||
          endRecommendations && endRecommendations.isOpen() || document.documentElement.classList.contains('custom-menu-open')) };
    }
    function notify() {
      syncPhoneSearch();
      listeners.slice().forEach(function (listener) {
        try { listener(presentation()); } catch (error) { console.error('Custom presentation:', error); }
      });
    }
    function subscribe(listener) {
      listeners.push(listener); listener(presentation());
      return function () { var index = listeners.indexOf(listener); if (index >= 0) listeners.splice(index, 1); };
    }
    function ui(action, arg) {
      if(action==='retryHomeRecommendations'){
        if(childState().enabled||pageMode()!=='recommend'||document.documentElement.getAttribute('data-custom-screen')!=='home'||feedPager.busy)return;
        return feedPager.load(true).then(notify);
      }
      if (['seekTo', 'comments', 'retry', 'defaultSpeed', 'defaultQuality'].indexOf(action) >= 0) {
        try {
          var video = document.getElementById('hero-video');
          var active = !!(isPlaybackPage() && activePlayback && childAllows(activePlayback.item));
          if (action === 'defaultSpeed') {
            if (playbackSpeeds.indexOf(arg) < 0) fail('不支持的倍速');
            if (active) { video.playbackRate = arg; video.defaultPlaybackRate = arg; }
            playbackPreferences.speed = arg; savePlaybackPreferences(); updatePlaybackControls();
          } else if (action === 'defaultQuality') {
            if (typeof arg !== 'string' || !/^(?:|360P|480P|540P|720P|1080P|1440P|2160P)$/.test(arg)) fail('不支持的清晰度');
            if (active && (arg === '' || playbackQualities.indexOf(arg) >= 0)) chooseOption('quality', arg);
            else { playbackPreferences.quality = arg; savePlaybackPreferences(); }
          } else {
            if (!active) fail('当前没有可操作的播放');
            if (action === 'seekTo') { if (!finite(arg) || !seekTo(arg, false)) fail('尚不能快进或快退'); }
            else if (action === 'comments') {
              if (childState().enabled) fail('儿童模式下评论不可用');
              openDiscussion(document.getElementById('hero-feed-focus'));
            } else {
              var retry = document.getElementById('player-retry');
              if (!retry || retry.classList.contains('is-hidden')) fail('当前无需重试');
              retry.click();
            }
          }
          notify(); return { ok: true };
        } catch (error) { return { ok: false, error: text(error.message || '操作失败', 300) }; }
      }
      if (action === 'layout') {
        var customScreen = document.documentElement.getAttribute('data-custom-screen'), media = document.getElementById('hero-video');
        if (customScreen === 'home') media.pause();
        else if (customScreen === 'feed' && activePlayback && childAllows(activePlayback.item) && !playbackStatus().failed && media.paused) playMedia(media).catch(function () {});
        syncNativePlayerBounds(); return;
      }
      if (action === 'detailStart') {
        if (!currentDetail || !childAllows(currentDetail)) return { ok: false };
        var item = currentDetail, target = detailReturnFocus;
        resumeFromDetail(); closeDetail(true);
        if(window.HongguoCustomShell)window.HongguoCustomShell.enterPlayer();
        startPlayer(item, target, { cardLaunch: true, customDirect: true }); return { ok: true };
      }
      if(action==='rank'){
        if(childState().enabled)return;
        if(arg==='radar'&&rankView!=='radar')radarView='growth';
        rankView=arg==='radar'?'radar':'official';
        if(pageMode()==='rank'){setRankView(rankView);if(rankView==='official'&&!rankPager.loaded)loadRank();}
        else navigate('rank');
      } else if (action === 'navigate') navigate(arg);
      else if (action === 'browse' || action === 'search') {
        return dispatch({ action: action === 'browse' ? 'browse' : 'navigate', page: 'search', scope: accountEpoch });
      } else if (action === 'play') startPlayer(arg, document.activeElement, { cardLaunch: true, customDirect: true });
      else if (action === 'detail') openDetail(arg, 'overview', document.activeElement);
      else if (action === 'next' || action === 'previous') switchRecommendation(action === 'next' ? 1 : -1);
      else if (action === 'cinema') toggleCinema();
      else if (action === 'focus') goFocus(arg);
      else if (action === 'theme' && window.HongguoCustomUI) window.HongguoCustomUI.openAppearance();
      notify();
    }
    return { syncPhoneSearch: syncPhoneSearch, snapshot: snapshot, dispatch: dispatch, presentation: presentation,
      focusTarget: function(){return remoteFocusTarget() || document.activeElement;},
      subscribe: subscribe, notify: notify, cover: setCover, ui: ui, pairingOpened: pairingOpened, pairingClosed: pairingClosed, childChanged: childChanged, childState: childState, returnToDetail: returnToDetail, finishDetailReturn: finishDetailReturn, resumeFromDetail: resumeFromDetail };
  }());
