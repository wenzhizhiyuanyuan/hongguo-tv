const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const source = fs.readFileSync(path.join(__dirname, '../adapters/runtime.js'), 'utf8');

function harness() {
  const calls = [];
  const item = { series_id: 'series-1', title: 'Example', episode_count: 8 };
  const elements = {
    'hero-video': { paused: false, currentTime: 30, duration: 120, playbackRate: 1 },
    'account-phone': { value: '' }, 'account-code': { value: '' },
  };
  const state = {
    window: { HongguoSearchHistory: { normalize: value => typeof value === 'string' ? value.trim().slice(0, 100) : '' } },
    document: {
      hidden: false, activeElement: {},
      getElementById: id => elements[id] || {},
      querySelector: selector => ({ page: selector.match(/data-page="([^"]+)"/)?.[1] }),
      querySelectorAll: () => [],
    },
    accountEpoch: 3, applicationInBackground: false, mode: 'recommend',
    activePlayback: { item, episode: 2 }, feedItems: [item], feedIndex: 0, featuredItem: item,
    searchItems: [item], rankItems: [item], newItems: [item], searchInput: { value: '' },
    searchPager: { loaded: false, hasMore: () => false, reset: args => calls.push(['reset', args.q]) }, searchKind: 'browse', activeSearchQuery: '',
    rankPager: null, libraryError: '', libraryLoaded: true,
    playbackQuality: '', playbackSpeeds: [1, 1.5, 2], playbackQualities: ['720p'],
    accountData: { logged_in: false, profile: { name: 'Viewer' } }, accountQR: null,
    accountBusy: false, accountNotice: '', accountCountdownUntil: 0, accountLoginMethod: '',
    detailModalOpen: false, playerOptionsOpen: false, confirmOpen: false,
    discussionOpen: false, supportModalOpen: false, rankFilterOpen: false,
    searchScanOpen: false, detailCastOpen: false, actorWorksOpen: false, endRecommendations: null,
    pageMode: () => state.mode, isPlaybackPage: () => state.mode === 'recommend',
    isLibraryPage: () => ['history', 'favorites'].includes(state.mode),
    visibleLibraryEntries: () => [{ drama: item }], libraryEntry: () => null,
    playbackCommandMenuAvailable: () => true, scanModalOpen: () => false,
    accountPhoneValid: phone => /^1\d{10}$/.test(phone), basicDrama: drama => drama,
  };
  for (const name of ['setCover', 'remoteKey', 'handleBack', 'togglePlaybackCommandMenu', 'submitSearch',
    'startPlayer', 'handleMediaCommand', 'seekBy', 'playFeedItem', 'switchPlayerEpisode',
    'openDetail', 'openPlayerOptions', 'focusAndroidPlaybackControls', 'startAccountQR',
    'cancelAccountQR', 'cancelAccountVerification', 'setAccountPhoneCountry',
    'accountSendCode', 'accountLogin']) {
    state[name] = (...args) => { calls.push([name, ...args]); return true; };
  }
  state.activatePage = target => {
    calls.push(['activatePage', target.page]);
    state.mode = target.page;
    // Model the existing page-entry ownership of unloaded keyword searches.
    if (target.page === 'search' && !state.searchPager.loaded && state.searchKind === 'keyword' && state.activeSearchQuery) {
      state.submitSearch();
    }
  };
  state.changeLibrary = (...args) => { calls.push(['changeLibrary', ...args]); return Promise.resolve(); };
  state.fetch = () => { throw new Error('Unexpected network access'); };
  state.setTimeout = () => { throw new Error('Unexpected retry timer'); };
  state.setInterval = state.setTimeout;
  vm.runInNewContext(source, state, { filename: 'runtime.js' });
  return { state, calls, elements, runtime: state.window.HongguoCustomRuntime,
    send: command => state.window.HongguoCustomRuntime.dispatch({ scope: 3, seriesId: 'series-1', ...command }) };
}

test('status works without scope and invokes no upstream actions', () => {
  const h = harness();
  h.state.applicationInBackground = true;
  const result = h.runtime.dispatch({ action: 'status' });
  assert.equal(result.ok, true);
  assert.equal(result.data.scope, 3);
  assert.equal(result.data.seriesId, 'series-1');
  assert.deepEqual(h.calls, []);
});

test('stale or absent account scope rejects every mutation before side effects', () => {
  const actions = ['navigate', 'key', 'search', 'list', 'more', 'play', 'pause', 'resume',
    'previous', 'next', 'seek', 'episode', 'speed', 'quality', 'panel', 'favorite',
    'account', 'loginQr', 'sendCode', 'login', 'cancelLogin'];
  for (const action of actions) for (const scope of [2, undefined, '3', NaN]) {
    const h = harness();
    const before = JSON.stringify(h.runtime.snapshot());
    assert.equal(h.send({ action, scope }).ok, false, `${action}: ${scope}`);
    assert.deepEqual(h.calls, []);
    assert.equal(JSON.stringify(h.runtime.snapshot()), before);
  }
});

test('stale series rejects all player mutations before invoking upstream', () => {
  for (const action of ['pause', 'resume', 'previous', 'next', 'seek', 'episode', 'speed', 'quality', 'panel']) {
    const h = harness();
    assert.equal(h.send({ action, seriesId: 'old-series', value: 15 }).ok, false, action);
    assert.deepEqual(h.calls, []);
  }
});

test('malformed commands, unknown actions and unsupported keys are rejected', () => {
  const h = harness();
  for (const command of [null, [], 'status', {}, { action: 'unknown', scope: 3 }]) {
    assert.equal(h.runtime.dispatch(command).ok, false);
  }
  for (const value of ['invalid', 'toString', 'constructor', '__proto__']) {
    assert.equal(h.send({ action: 'key', value }).ok, false, value);
  }
  assert.deepEqual(h.calls, []);
});

test('search, seek and episode dispatch the existing implementation exactly once', () => {
  const h = harness();
  assert.equal(h.send({ action: 'seek', value: 15 }).ok, true);
  assert.deepEqual(h.calls.splice(0), [['seekBy', 15]]);
  assert.equal(h.send({ action: 'episode', value: 4 }).ok, true);
  assert.deepEqual(h.calls.splice(0), [['playFeedItem', 0, 4, 0]]);
  assert.equal(h.send({ action: 'search', query: ' Example ' }).ok, true);
  assert.equal(h.state.searchInput.value, 'Example');
  assert.deepEqual(h.calls, [['reset', 'Example']]);
  assert.equal(h.state.mode, 'recommend');
});

test('phone login and code requests use the original account actions once', () => {
  for (const [action, method] of [['sendCode', 'accountSendCode'], ['login', 'accountLogin']]) {
    const h = harness();
    assert.equal(h.send({ action, phone: '13800138000', country: '+86', code: '123456' }).ok, true);
    assert.deepEqual(h.calls, [['activatePage', 'account'], ['setAccountPhoneCountry', '+86', false], [method]]);
    assert.equal(h.elements['account-phone'].value, '13800138000');
    if (action === 'login') assert.equal(h.elements['account-code'].value, '123456');
  }
});

test('search submits once with the new query on every page-entry path', () => {
  for (const mode of ['recommend', 'search']) for (const loaded of [false, true]) {
    const h = harness();
    h.state.mode = mode;
    h.state.searchPager.loaded = loaded;
    h.state.searchKind = 'keyword';
    h.state.activeSearchQuery = 'Old query';
    h.state.searchInput.value = 'Old query';
    h.state.submitSearch = () => h.calls.push(['submitSearch', h.state.searchInput.value, h.state.activeSearchQuery]);
    assert.equal(h.send({ action: 'search', query: 'New query' }).ok, true);
    assert.deepEqual(h.calls.filter(call => call[0] === 'submitSearch' || call[0] === 'reset'), mode === 'search' ? [['submitSearch', 'New query', 'New query']] : [['reset', 'New query']]);
    assert.equal(h.state.mode, mode);
    assert.equal(h.calls.filter(call => call[0] === 'activatePage').length, 0);
  }
});

test('snapshot exports catalog posters but excludes account secrets and playback URLs', () => {
  const h = harness();
  Object.assign(h.state.accountData, { phone: 'secret-phone', token: 'secret-token', cookie: 'secret-cookie', code: 'secret-code' });
  h.state.accountData.profile.token = 'secret-profile-token';
  h.state.feedItems[0].cover = 'https://image.example/poster.jpg';
  h.state.feedItems[0].play_url = 'https://secret-play.example';
  h.state.accountQR = { snapshot: () => ({ image: 'https://secret-qr.example', token: 'secret-qr-token' }) };
  const result = h.runtime.dispatch({ action: 'status' });
  assert.equal(result.ok, true);
  assert.equal(result.data.items[0].cover, 'https://image.example/poster.jpg');
  assert.doesNotMatch(JSON.stringify(result), /secret-/);
  assert.deepEqual(h.calls, []);
});

test('upstream failures are returned without automatic retries', async () => {
  const h = harness();
  h.state.seekBy = value => { h.calls.push(['seekBy', value]); throw new Error('upstream failed'); };
  const result = h.send({ action: 'seek', value: 15 });
  assert.equal(result.ok, false);
  assert.equal(result.error, 'upstream failed');
  await Promise.resolve();
  assert.deepEqual(h.calls, [['seekBy', 15]]);
});

test('selection rejects a removed item rather than launching another drama', () => {
  const h = harness();
  const old = h.runtime.snapshot();
  h.state.feedItems = [{ series_id: 'replacement', title: 'Replacement' }];
  assert.equal(h.send({ action: 'play', id: old.items[0].id, view: old.view }).ok, false);
  assert.deepEqual(h.calls, []);
});

test('list actions reject a stale view even when the same drama remains visible', () => {
  for (const action of ['play', 'favorite']) {
    const h = harness();
    const old = h.runtime.snapshot();
    h.send({ action: 'list', kind: 'favorites' });
    const current = h.runtime.snapshot();
    assert.notEqual(current.view, old.view);
    assert.equal(h.send({ action, id: old.items[0].id, value: true, view: old.view }).ok, false);
    assert.deepEqual(h.calls, []);
  }
});

test('list actions accept the current view and invoke upstream once', () => {
  for (const action of ['play', 'favorite']) {
    const h = harness();
    const current = h.runtime.snapshot();
    assert.equal(h.send({ action, id: current.items[0].id, value: true, view: current.view }).ok, true);
    assert.equal(h.calls.length, 1);
    assert.equal(h.calls[0][0], action === 'play' ? 'startPlayer' : 'changeLibrary');
  }
});

test('child mode rejects unapproved playback and phone account/TV navigation', () => {
  const h = harness();
  h.state.window.HongguoChildPolicy = { state: () => ({ enabled: true, items: [] }), allows: () => false };
  for (const action of ['account', 'login', 'browse', 'navigate']) {
    assert.equal(h.send({ action, query: 'example', page: 'rank' }).ok, false);
  }
  const status = h.runtime.snapshot();
  assert.deepEqual(Array.from(status.items), []);
  assert.equal(status.account.loggedIn, false);
  assert.equal(h.send({ action: 'play', id: 'series-1', view: status.view }).ok, false);
  assert.equal(h.calls.length, 0);
});

test('parent search reuses original pager without changing TV page or playback', () => {
  const h = harness();
  h.state.window.HongguoChildPolicy = { state: () => ({ enabled: true, items: [] }), allows: () => false };
  h.state.window.HongguoCustomHost = { childPermit: token => token === 'parent' };
  h.state.searchPager.reset = args => h.calls.push(['reset', args.q]);
  const result = h.send({ action: 'search', token: 'parent', query: 'example' });
  assert.equal(result.ok, true);
  assert.equal(h.state.mode, 'recommend');
  assert.deepEqual(h.calls, [['reset', 'example']]);
});

test('expired parent authorization immediately removes unrestricted results', () => {
  const h = harness();
  h.state.window.HongguoChildPolicy = { state: () => ({ enabled: true, items: [] }), allows: () => false };
  h.state.window.HongguoCustomHost = { childPermit: () => false };
  const response = h.send({ action: 'status', token: 'expired' });
  assert.equal(response.data.parent, false);
  assert.equal(response.data.items.length, 0);
  assert.equal(response.data.selection, 'allowed');
});

test('phone details reuse existing loaders without TV navigation and play only a selected loaded episode', async () => {
  const h = harness();
  h.state.getDetail = item => {h.calls.push(['getDetail',item.series_id]);return Promise.resolve({series_id:item.series_id,title:'Detail',episodes:[{index:1,vid:'private-video'},{index:2}],intro:'简介',tags:['玄幻']});};
  h.state.getSeasonCatalog = id => {h.calls.push(['getSeasonCatalog',id]);return Promise.resolve([{series_id:'series-2',title:'第二季'}]);};
  const view=h.runtime.snapshot().view;
  assert.equal(h.send({action:'detail',id:'series-1',view}).ok,true);
  await new Promise(resolve=>setImmediate(resolve));
  const d=h.runtime.snapshot().detail;
  assert.equal(d.intro,'简介');assert.deepEqual(Array.from(d.episodeNumbers),[1,2]);assert.equal(d.seasons[0].id,'series-2');
  assert.equal(JSON.stringify(d).includes('private-video'),false);
  assert.equal(h.state.mode,'recommend');assert.equal(h.calls.some(c=>c[0]==='startPlayer'||c[0]==='activatePage'),false);
  assert.equal(h.send({action:'detailPlay',id:d.id,detailVersion:d.version,value:3}).ok,false);
  assert.equal(h.send({action:'detailPlay',id:d.id,detailVersion:d.version,value:2}).ok,true);
  const play=h.calls.find(c=>c[0]==='startPlayer');assert.equal(play[1].start_episode,2);assert.equal(play[1].__explicitEpisode,true);
  assert.equal(h.send({action:'detail',id:'series-2',detailVersion:d.version}).ok,true);
  assert.equal(h.send({action:'detailPlay',id:d.id,detailVersion:d.version,value:1}).ok,false);
});

test('child mode blocks unauthorized detail playback even after a parent viewed the detail', async () => {
  const h=harness();let allowed=true;
  h.state.window.HongguoChildPolicy={state:()=>({enabled:true,items:[]}),allows:()=>allowed};
  h.state.getDetail=item=>Promise.resolve({...item,episodes:[{index:1}]});h.state.getSeasonCatalog=()=>Promise.resolve([]);
  assert.equal(h.send({action:'detail',id:'series-1',view:h.runtime.snapshot().view}).ok,true);
  await new Promise(resolve=>setImmediate(resolve));const d=h.runtime.snapshot().detail;allowed=false;
  assert.equal(h.send({action:'detailPlay',id:d.id,detailVersion:d.version,value:1}).ok,false);
  assert.equal(h.runtime.snapshot().detail,null);
});

test('home exposes recommendation failures and manual retry reuses loader only on idle normal home', async () => {
  const h = harness();
  h.state.shell = { classList: { contains: () => false } };
  h.state.document.documentElement = { getAttribute: () => 'home', classList: { contains: () => false } };
  h.state.feedPager = { items: [], loaded: false, busy: false, error: '红果账号响应读取失败' };
  h.state.feedPager.load = retry => { h.calls.push(['feedPager.load', retry]); return Promise.resolve(); };
  assert.equal(h.runtime.presentation().homeRecommendationState.error, '红果账号响应读取失败');
  assert.equal(h.runtime.presentation().error, ''); // Unrelated visible-list state must not mask feed failure.
  h.state.feedPager.busy = true;
  assert.equal(h.runtime.presentation().homeRecommendationState.busy, true);
  h.runtime.ui('retryHomeRecommendations');
  assert.equal(h.calls.length, 0);
  h.state.feedPager.busy = false;
  await h.runtime.ui('retryHomeRecommendations');
  assert.deepEqual(h.calls, [['feedPager.load', true]]);
  h.state.mode = 'player';
  h.runtime.ui('retryHomeRecommendations');
  assert.equal(h.calls.length, 1);
  h.state.mode = 'recommend';
  h.state.window.HongguoChildPolicy = { state: () => ({ enabled: true, items: [] }) };
  h.runtime.ui('retryHomeRecommendations');
  assert.equal(h.calls.length, 1);
});


test('child phone search stays browsable after auth expires but add and playback require permission', () => {
  const h = harness();
  let authorized = false;
  h.state.window.HongguoChildPolicy = { state: () => ({ enabled: true, items: [] }), allows: () => false };
  h.state.window.HongguoCustomHost = {
    childPermit: token => authorized && token === 'parent',
    childCommand: data => { h.calls.push(['childCommand', JSON.parse(data).item.series_id]); return '{"ok":true}'; }
  };
  const search = h.send({ action: 'search', query: 'example' });
  assert.equal(search.ok, true);
  assert.equal(search.data.selection, 'browse');
  assert.equal(search.data.items[0].id, 'series-1');
  assert.equal(h.state.mode, 'recommend');
  assert.equal(h.send({ action: 'childAdd', item: { series_id: 'series-1' } }).ok, false);
  authorized = true;
  for (let i=0;i<2;i++) assert.equal(h.send({ action: 'childAdd', token: 'parent', item: { series_id: 'series-1' } }).ok, true);
  authorized = false;
  const status = h.send({ action: 'status', token: 'parent' }).data;
  assert.equal(status.parent, false);
  assert.equal(status.selection, 'browse');
  assert.equal(status.items[0].id, 'series-1');
  assert.equal(h.send({ action: 'childAdd', token: 'parent', item: { series_id: 'series-1' } }).ok, false);
  assert.equal(h.send({ action: 'play', id: 'series-1', view: status.view }).ok, false);
  assert.equal(h.calls.filter(c => c[0] === 'childCommand').length, 2);
  assert.equal(h.calls.some(c => c[0] === 'startPlayer' || c[0] === 'activatePage'), false);
});

test('child discovery phone context supports paging, detail and returning from allowed list without TV navigation', async () => {
  const h = harness();
  h.state.window.HongguoChildPolicy = { state: () => ({ enabled: true, items: [] }), allows: () => false };
  h.state.customSearchRequest = () => {};
  h.state.HongguoPagination = { create: () => ({ items: [], hasMore: () => false, reset() { this.items = Array.from({length:21}, (_,i)=>({series_id:'phone-'+i,title:'Result '+i})); this.loaded=true; } }) };
  h.state.getDetail = item => Promise.resolve({...item, episodes:[{index:1}]});
  h.state.getSeasonCatalog = () => Promise.resolve([]);
  const send = command => h.send({source:'general', ...command});
  assert.equal(send({action:'search',query:'example'}).data.items[0].id, 'phone-0');
  const next = send({action:'more'}).data;
  assert.equal(next.offset,20);assert.equal(next.items[0].id,'phone-20');
  assert.equal(send({action:'detail',id:'phone-20',view:next.view}).ok,true);
  await new Promise(resolve=>setImmediate(resolve));
  const detail=send({action:'status'}).data.detail;
  assert.equal(detail.id,'phone-20');assert.equal(detail.playable,false);
  assert.equal(send({action:'detailPlay',id:detail.id,detailVersion:detail.version,value:1}).ok,false);
  assert.equal(send({action:'list',kind:'allowed'}).data.items.length,0);
  assert.equal(send({action:'list',kind:'browse'}).data.items[0].id,'phone-0');
  assert.equal(h.calls.some(c=>c[0]==='activatePage'||c[0]==='startPlayer'),false);
});
