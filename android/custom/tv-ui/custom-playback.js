/* SPDX-License-Identifier: GPL-3.0-only
 * Android TV playback presentation and local viewing preferences.
 * Reference: hongguoTV nativeapp MainActivity playback HUD and tools.
 * Content, login and transport remain behind HongguoCustomRuntime.
 */
(function () {
  'use strict';
  var runtime, root, hud, title, line, progress, clock, persistent, seekHint, errors, feedTop, feedBottom;
  var modal = null, restoreFocus = null, initialized = false, modalStack = [], externalReturn = null;
  var wasPlayingPage=false, shownUntil = 0, latest = null, lastIdentity = '', seekTarget = null, seekTimer = null, seekRepeats = 0;
  var deadline = 0, episodesLeft = 0, sleepStopped = false;
  var key = 'hongguo.android.custom.playback.v1';
  var prefs = { frame: 'fit', rotation: 0, alwaysProgress: false, clock: 1, autoNext: true, seasonAutoplay: false, recommendation: false };
  var frames = [['fit', '完整画面'], ['zoom', '等比铺满'], ['fill', '拉伸铺满']];
  function el(tag, cls, content) { var n = document.createElement(tag); n.className = cls || ''; if (content !== undefined) n.textContent = content; return n; }
  function btn(label, action, cls) { var n = el('button', cls || 'custom-playback-choice', label); n.type = 'button'; n.setAttribute('data-focus', 'custom-player-' + label); n.onclick = action; return n; }
  function focus(n) { if (n) { n.focus(); if (modal && modal.contains(n) && n.scrollIntoView) n.scrollIntoView(false); } }
  function save() { try { var value=JSON.stringify(prefs), bridge=window.HongguoNativePlayer; if(bridge&&bridge.setCustomViewingPreferences&&!bridge.setCustomViewingPreferences(value))showNotice('播放偏好保存失败'); window.localStorage.setItem(key,value); } catch (ignored) { showNotice('播放偏好保存失败'); } }
  function read() { try { var bridge=window.HongguoNativePlayer; var stored=bridge&&bridge.customViewingPreferences?bridge.customViewingPreferences():null; var p = JSON.parse(stored&&stored!=='{}'?stored:(window.localStorage.getItem(key) || '{}')); if (['fit','zoom','fill'].indexOf(p.frame) >= 0) prefs.frame = p.frame; if ([0,90,180,270].indexOf(p.rotation) >= 0) prefs.rotation = p.rotation; if ([0,1,2].indexOf(p.clock) >= 0) prefs.clock = p.clock; ['alwaysProgress','autoNext','seasonAutoplay','recommendation'].forEach(function (k) { if (typeof p[k] === 'boolean') prefs[k] = p[k]; }); } catch (ignored) {} }
  function showNotice(message) { var n = el('div','custom-player-notice',message); document.body.appendChild(n); window.setTimeout(function () { if (n.parentNode) n.parentNode.removeChild(n); },3500); }
  function state() { return runtime.snapshot(); }
  function isFeed() { return document.documentElement.getAttribute('data-custom-screen') === 'feed'; }
  function isPlayback(s) { return !!(s.active && (s.page === 'player' || isFeed())); }
  function refreshPanel() {
    if (!modal) return;
    var s=state(), labels={quality:'清晰度 '+(s.qualityMode||s.quality||'自动'),decoder:'解码方式 '+decoderLabel(),frame:'画面 '+frameLabel(),sleep:'定时 '+sleepLabel(),rotation:'画面旋转 '+prefs.rotation+'°',progress:'常驻播放进度 '+(prefs.alwaysProgress?'开启':'关闭')};
    var nodes=modal.querySelectorAll('[data-setting]');for(var i=0;i<nodes.length;i++){var name=nodes[i].getAttribute('data-setting');if(labels[name])nodes[i].textContent=labels[name];}
    var speed=modal.querySelector('[data-menu=speed] span:last-child');if(speed)speed.textContent='倍速 '+s.speed+'×';
  }
  function command(action, value) { var s = state(); var r = runtime.dispatch({ action: action, value: value, scope: s.scope, seriesId: s.seriesId }); if (!r || !r.ok) showNotice(r && r.error || '操作未完成'); return !!(r && r.ok); }
  function ui(action, value) { var r = runtime.ui(action, value); if (r && r.ok === false) { showNotice(r.error || '操作未完成'); return false; } return true; }
  function time(value) { value = Math.max(0, Math.floor(Number(value) || 0)); var h = Math.floor(value / 3600), m = Math.floor(value / 60) % 60, s = value % 60; return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (s < 10 ? '0' : '') + s; }
  function sleepLabel() { return deadline ? Math.max(1, Math.ceil((deadline - Date.now()) / 60000)) + ' 分钟后' : episodesLeft ? '再播完 ' + episodesLeft + ' 集' : '关闭'; }
  function frameLabel() { for (var i=0;i<frames.length;i++) if (frames[i][0]===prefs.frame) return frames[i][1]; return frames[0][1]; }
  function decoderLabel() { var mode = 'automatic'; try { mode = window.HongguoNativePlayer.customDecoderMode(); } catch (ignored) {} return mode === 'software' ? '强制软件解码' : mode === 'hardware' ? '尝试兼容硬解（HEVC）' : '自动（推荐）'; }
  function applyPresentation() { try { var b=window.HongguoNativePlayer; if (b && b.customSetVideoPresentation) b.customSetVideoPresentation(prefs.frame,prefs.rotation); } catch (ignored) { showNotice('画面设置未能应用'); } }
  function showHud() { shownUntil = Date.now() + 4500; tick(); }
  function closeModal(restore) {
    if (!modal) return false;
    if(modal.parentNode)modal.parentNode.removeChild(modal); modal=null; modalStack=[];
    document.documentElement.classList.remove('custom-menu-open');document.documentElement.classList.remove('custom-player-menu-open');
    if(restore!==false&&restoreFocus&&document.documentElement.contains(restoreFocus))focus(restoreFocus);
    restoreFocus=null;showHud();return true;
  }
  function openPanel(name, back, horizontal) {
    if(modal){modalStack.push({node:modal,focus:document.activeElement});modal.parentNode.removeChild(modal);}
    else restoreFocus=document.activeElement;
    modal=el('div',horizontal?'custom-player-menu-overlay':'custom-player-picker-overlay');modal.setAttribute('role','dialog');modal.setAttribute('aria-modal','true');modal.setAttribute('aria-label',name);
    document.documentElement.classList.toggle('custom-player-menu-open',!!horizontal);
    var panel=el('section',horizontal?'custom-player-menu':'custom-player-picker');panel.appendChild(el('h2','',name));modal.appendChild(panel);document.body.appendChild(modal);document.documentElement.classList.add('custom-menu-open');return panel;
  }
  function picker(name, options, selected, select, back) {
    var panel=openPanel(name,back), selectedNode=null;
    options.forEach(function (option,index) { var b=btn(option[1],function () { if (select(option[0],index) !== false) beforeBack(); }); b.setAttribute('data-option',String(option[0])); b.setAttribute('aria-pressed',option[0]===selected?'true':'false'); if(option[0]===selected){b.classList.add('is-selected');selectedNode=b;} panel.appendChild(b); });
    panel.appendChild(btn('返回',beforeBack,'custom-player-picker-back')); focus(selectedNode || panel.querySelector('button')); showHud();
  }
  function info(name, message, back) { var panel=openPanel(name,back); panel.appendChild(el('p','custom-player-information',message)); panel.appendChild(btn('返回',beforeBack)); focus(panel.querySelector('button')); }
  function moreBack() { openSettings(); }
  function danmakuSettings() {
    var s=state();if(s.child&&s.child.enabled){showNotice('儿童模式下弹幕始终关闭');return;}
    var toggle=document.querySelector('.control-button[data-action="danmaku"]');
    var panel=openPanel('弹幕设置',s.active?function(){openMenu(false);}:null);
    var toggleChoice=btn('弹幕  ·  '+(toggle&&toggle.getAttribute('aria-pressed')==='true'?'开启':'关闭'),function(){if(toggle&&!toggle.disabled){toggle.click();toggleChoice.textContent='弹幕  ·  '+(toggle.getAttribute('aria-pressed')==='true'?'开启':'关闭');}else showNotice('弹幕尚未准备完成');});panel.appendChild(toggleChoice);
    function choices(label,selector,attribute){panel.appendChild(btn(label,function(){var source=Array.prototype.slice.call(document.querySelectorAll(selector)),selected='';var options=source.map(function(n){var v=n.getAttribute(attribute);if(n.getAttribute('aria-pressed')==='true')selected=v;return[v,n.textContent];});picker(label,options,selected,function(v){for(var i=0;i<source.length;i++)if(source[i].getAttribute(attribute)===v){source[i].click();break;}},danmakuSettings);}));}
    choices('弹幕显示区域','.danmaku-region-action','data-mode');choices('弹幕字号','.danmaku-size-action','data-size');panel.appendChild(btn('返回',beforeBack));focus(panel.querySelector('button'));
  }
  function openChoice(kind) {
    var s=state();
    if (kind==='danmaku') { danmakuSettings(); }
    else if (kind==='speed') { var speeds=s.speeds || [0.5,0.75,1,1.25,1.5,2]; picker('全局默认倍速',speeds.map(function(v){return[v,v+'×'];}),s.defaultSpeed||s.speed||1,function(v){return ui('defaultSpeed',v);},s.active?moreBack:null); }
    else if (kind==='quality') { var qualities=s.qualities && s.qualities.length>1?s.qualities:['','360P','480P','540P','720P','1080P','1440P','2160P']; picker('全局默认清晰度',qualities.map(function(v){return[v,v||'自动（按设备能力）'];}),s.defaultQuality||s.qualityMode||'',function(v){return ui('defaultQuality',v);},s.active?moreBack:null); }
    else if (kind==='frame') picker('全局画面模式', [['fit','完整画面 · 保留比例与全部内容'],['zoom','等比铺满 · 会裁掉部分画面与字幕'],['fill','拉伸铺满 · 画面比例会改变']],prefs.frame,function(v){prefs.frame=v;save();applyPresentation();},s.active?moreBack:null);
    else if (kind==='rotation') picker('画面旋转 · 仅旋转视频',[[0,'0°'],[90,'90°'],[180,'180°'],[270,'270°']],prefs.rotation,function(v){prefs.rotation=v;save();applyPresentation();},s.active?moreBack:null);
    else if (kind==='clock') picker('播放时钟',[[0,'关闭'],[1,'操作时显示'],[2,'始终显示']],prefs.clock,function(v){prefs.clock=v;save();},null);
    else if (kind==='sleep') picker('定时停止 · '+sleepLabel(),[[0,'关闭定时停止'],[15,'15 分钟后'],[30,'30 分钟后'],[60,'60 分钟后'],[90,'90 分钟后'],[-1,'本集播完'],[-3,'再播完 3 集'],[-5,'再播完 5 集']],0,function(v){deadline=v>0?Date.now()+v*60000:0;episodesLeft=v<0?-v:0;sleepStopped=false;},moreBack);
    else if (kind==='decoder') {
      var suspended=modal, focused=document.activeElement;
      if(suspended)suspended.style.display='none';
      window.HongguoCustomUI.openDecoderSettings(function(){if(suspended&&modal===suspended){suspended.style.display='';document.documentElement.classList.add('custom-menu-open');refreshPanel();focus(focused);showHud();}});
    }
  }
  function playbackInfo() {
    var d={};try { var b=window.HongguoNativePlayer;d=JSON.parse(b.customPlaybackInfo?b.customPlaybackInfo():b.diagnostics()); } catch (ignored) {}
    var s=state(), rows=['清晰度：'+(s.quality||'准备中'),'倍速：'+s.speed+'×','解码方式：'+decoderLabel()];
    var labels=[['video_codec','视频编码'],['video_track','视频轨道'],['width','视频宽度'],['height','视频高度'],['frame_rate','帧率'],['video_decoder','视频解码器'],['audio_codec','音频编码'],['audio_track','音频轨道'],['audio_decoder','音频解码器'],['sample_rate','采样率'],['channels','声道'],['bitrate','码率'],['output','视频输出'],['state','播放状态'],['first_frame','首帧已显示'],['error_code','错误码']];
    labels.forEach(function(pair){if(d[pair[0]]!==undefined&&d[pair[0]]!=='')rows.push(pair[1]+'：'+String(d[pair[0]]));});
    info('播放信息',rows.join('\n'),moreBack);
  }
  function advanced() {
    var panel=openPanel('高级设置',moreBack);
    panel.appendChild(btn('伴机代解码 · 当前版本未接入',function(){info('伴机代解码','参考应用的伴机代解码依赖独立的伴机服务和会话协议，当前项目未接入此服务。',advanced);}));
    panel.appendChild(btn('重置设备能力记录',function(){try{window.HongguoNativePlayer.customResetDecoderMemory();showNotice('已重置设备能力记录');}catch(ignored){showNotice('重置失败');}}));
    panel.appendChild(btn('返回',beforeBack));focus(panel.querySelector('button'));
  }
  function openSettings() {
    var s=state(),panel=openPanel('设置',null);
    function setting(label,name,fn){var button=btn(label,fn);button.setAttribute('data-setting',name);panel.appendChild(button);}
    [['清晰度 '+(s.qualityMode||s.quality||'自动'),'quality'],['解码方式 '+decoderLabel(),'decoder'],['画面 '+frameLabel(),'frame'],['定时 '+sleepLabel(),'sleep']].forEach(function(v){setting(v[0],v[1],function(){openChoice(v[1]);});});
    setting('从头播放','restart',function(){closeModal();ui('seekTo',0);});
    setting('高级设置','advanced',advanced);
    setting('画面旋转 '+prefs.rotation+'°','rotation',function(){openChoice('rotation');});
    setting('常驻播放进度 '+(prefs.alwaysProgress?'开启':'关闭'),'progress',function(){prefs.alwaysProgress=!prefs.alwaysProgress;save();refreshPanel();});
    if(!s.child||!s.child.enabled){setting('弹幕设置','danmaku',danmakuSettings);setting('本集评论','comments',function(){openExternalPanel('discussion',function(){return ui('comments');});});}
    setting('播放信息','info',playbackInfo);panel.appendChild(btn('返回',beforeBack));focus(panel.querySelector('button'));showHud();return true;
  }
  function openMenu(pause, selected) {
    if(!initialized)return false;var s=state();if(!isPlayback(s)||(!s.canOpenMenu&&!modal))return false;
    if(modal)closeModal(false);
    if(pause&&s.playing)command('pause');
    var panel=openPanel(s.title+' · 第 '+s.episode+' 集',null,true),row=el('div','custom-player-menu-row');panel.appendChild(row);
    function add(label,icon,name,fn){var b=btn('',fn,'custom-player-menu-action');b.setAttribute('data-menu',name);b.setAttribute('data-focus','custom-player-menu-'+name);var glyph=el('span','custom-player-menu-icon',icon);glyph.setAttribute('aria-hidden','true');b.appendChild(glyph);b.appendChild(el('span','',label));row.appendChild(b);}
    s=state();
    add(s.playing?'暂停':'播放',s.playing?'Ⅱ':'▶','transport',function(){var now=state();closeModal();sleepStopped=false;if(now.errorPlayback)ui('retry');else command(now.playing?'pause':'resume');});
    add('选集','▦','episodes',function(){openExternalPanel('detail',function(){return command('panel','episodes');});});
    add('设置','⚙','settings',openSettings);
    add('倍速 '+s.speed+'×','»','speed',function(){openChoice('speed');});
    focus(selected?row.querySelector('[data-menu="'+selected+'"]'):row.querySelector('button'));showHud();return true;
  }
  function openExternalPanel(kind, action) {
    var current=state();externalReturn={kind:kind,series:current.seriesId,episode:current.episode,node:modal,stack:modalStack,focus:document.activeElement,restore:restoreFocus};
    if(modal&&modal.parentNode)modal.parentNode.removeChild(modal);modal=null;modalStack=[];restoreFocus=null;
    document.documentElement.classList.remove('custom-menu-open');document.documentElement.classList.remove('custom-player-menu-open');
    if(!action())externalPanelClosed(kind);
  }
  function externalPanelClosed(kind) {
    kind=kind||'detail';if(!externalReturn||externalReturn.kind!==kind)return false;
    var expected=externalReturn;externalReturn=null;var current=state();
    if(!isPlayback(current)||current.seriesId!==expected.series||current.episode!==expected.episode)return false;
    if(!expected.node){focus(expected.focus);showHud();return true;}
    modal=expected.node;modalStack=expected.stack;restoreFocus=expected.restore;document.body.appendChild(modal);
    document.documentElement.classList.add('custom-menu-open');document.documentElement.classList.toggle('custom-player-menu-open',modal.classList.contains('custom-player-menu-overlay'));refreshPanel();focus(expected.focus);showHud();return true;
  }
  function feedCenter() { return document.getElementById('hero-feed-focus'); }
  function buildFeedControls() {
    feedTop=el('div','custom-feed-top');feedTop.setAttribute('role','toolbar');feedTop.setAttribute('aria-label','推荐顶部操作');
    feedBottom=el('div','custom-feed-bottom');feedBottom.setAttribute('role','toolbar');feedBottom.setAttribute('aria-label','推荐底部操作');
    function add(parent,label,name,fn){var b=btn(label,fn,'custom-feed-action');b.setAttribute('data-feed-action',name);parent.appendChild(b);return b;}
    add(feedTop,'全屏播放','fullscreen',function(){ui('cinema');tick();if(window.HongguoNativePlaybackAdapter)window.HongguoNativePlaybackAdapter.syncBounds();});
    add(feedTop,'解码方式','decoder',function(){openChoice('decoder');});
    add(feedTop,'清晰度','quality',function(){openChoice('quality');});
    add(feedBottom,'暂停','transport',function(){var s=state();if(s.errorPlayback)ui('retry');else command(s.playing?'pause':'resume');showHud();});
    add(feedBottom,'选集','episodes',function(){openExternalPanel('detail',function(){return command('panel','episodes');});});
    add(feedBottom,'设置','settings',openSettings);
    add(feedBottom,'上一部','previous',function(){ui('previous');focus(feedCenter());});
    add(feedBottom,'下一部','next',function(){ui('next');focus(feedCenter());});
    add(feedBottom,'倍速','speed',function(){openChoice('speed');});
    root.appendChild(feedTop);root.appendChild(feedBottom);
  }
  function feedKey(code,repeat) {
    var active=document.activeElement, center=feedCenter(), right=document.querySelector('.right-actions');
    var bar=feedTop.contains(active)?feedTop:feedBottom.contains(active)?feedBottom:right&&right.contains(active)?right:null;
    if(code==='ContextMenu'){openMenu(false);return true;}
    if(code==='Escape'||code==='Backspace'){
      if(active!==center){focus(center);return true;}
      if(runtime.presentation().cinema){ui('cinema');tick();if(window.HongguoNativePlaybackAdapter)window.HongguoNativePlaybackAdapter.syncBounds();focus(center);return true;}
      var nav=window.HongguoCustomShell&&window.HongguoCustomShell.activeSidebar();focus(nav);return true;
    }
    if(code==='Enter'){if(!repeat){if(bar)active.click();else{command(state().playing?'pause':'resume');showHud();}}return true;}
    if(!/^Arrow/.test(code))return false;
    if(!bar){
      if(code==='ArrowUp')focus(feedTop.querySelector('button'));
      else if(code==='ArrowDown')focus(feedBottom.querySelector('button'));
      else if(code==='ArrowRight'&&right)focus(Array.prototype.slice.call(right.querySelectorAll('button')).filter(function(n){return !n.disabled&&n.getClientRects().length;})[0]);
      else if(code==='ArrowLeft')focus(window.HongguoCustomShell.activeSidebar());
    }else{
      var buttons=Array.prototype.slice.call(bar.querySelectorAll('button')).filter(function(n){return !n.disabled&&n.getClientRects().length;}),index=buttons.indexOf(active);
      if(bar===right){if(code==='ArrowLeft')focus(center);else if(code==='ArrowUp')focus(buttons[Math.max(0,index-1)]);else if(code==='ArrowDown')focus(buttons[Math.min(buttons.length-1,index+1)]);}
      else if(code==='ArrowLeft')focus(buttons[Math.max(0,index-1)]);
      else if(code==='ArrowRight')focus(buttons[Math.min(buttons.length-1,index+1)]);
      else if(bar===feedTop&&code==='ArrowDown'||bar===feedBottom&&code==='ArrowUp')focus(center);
    }
    showHud();return true;
  }
  function installTouch() {
    // Keep browser scrolling native. Only the video stage handles tap-to-open.
    document.addEventListener('click',function(event){
      if(!isPlayback(state())||runtime.presentation().overlay||document.querySelector('.custom-overlay'))return;
      var target=event.target;
      if(target.id!=='hero-feed-focus'&&!target.classList.contains('hero-media')&&target.id!=='hero-video')return;
      event.preventDefault();event.stopImmediatePropagation();focus(feedCenter());
      if(isFeed()){command(state().playing?'pause':'resume');showHud();}else openMenu(false);
    },true);
  }
  function stopSleep() { deadline=0;episodesLeft=0;sleepStopped=true;if(latest&&latest.active)command('pause');showHud();showNotice('定时停止已生效 · 按播放可继续'); }
  function beforeEpisodeEnd() { if(episodesLeft>0&&--episodesLeft===0){stopSleep();return true;}return false; }
  function tick() {
    if(!runtime||!root)return;latest=state();var playingPage=isPlayback(latest);
    document.documentElement.classList.toggle('custom-reference-player',playingPage);document.documentElement.classList.toggle('custom-reference-feed',playingPage&&isFeed());root.style.display=playingPage?'':'none';
    if(playingPage!==wasPlayingPage){wasPlayingPage=playingPage;window.requestAnimationFrame(function(){ui('layout');});}
    if(deadline&&Date.now()>=deadline)stopSleep();
    if(!playingPage){document.documentElement.classList.remove('custom-feed-cinema');externalReturn=null;if(modal&&modal.classList.contains('custom-player-menu-overlay'))closeModal();return;}
    var identity=latest.seriesId+':'+latest.episode;if(identity!==lastIdentity){lastIdentity=identity;shownUntil=Date.now()+4500;applyPresentation();}
    var foreign=runtime.presentation().overlay&&!modal;
    var feed=isFeed(), cinema=feed&&runtime.presentation().cinema;
    document.documentElement.classList.toggle('custom-feed-cinema',!!cinema);
    feedTop.style.display=feed&&!foreign&&!modal?'':'none';feedBottom.style.display=feed&&!foreign&&!modal?'':'none';
    if(feed){feedTop.querySelector('[data-feed-action=fullscreen]').textContent=cinema?'退出全屏':'全屏播放';feedBottom.querySelector('[data-feed-action=transport]').textContent=latest.playing?'暂停':'播放';}
    var visible=!foreign&&(!!modal||Date.now()<shownUntil||!latest.playing||latest.errorPlayback||latest.buffering);
    hud.style.display=visible&&(!feed||latest.errorPlayback||latest.buffering)?'':'none';
    title.textContent=latest.title+'  ·  第 '+latest.episode+' 集';
    root.querySelector('.custom-reference-help').textContent=(isFeed()?'↑ 顶部操作  ↓ 底部操作  → 右侧操作':'观看时 ↑ 上一集  ↓ 下一集')+'  ← → 快退/快进\n确认 暂停/继续并打开菜单 · 菜单键 打开菜单';
    var status=sleepStopped?'定时停止已生效 · 观看位置已保存 · 按播放可继续':latest.status||(latest.buffering?'缓冲中':latest.playing?'正在播放':'已暂停');
    line.textContent=status+'  ·  '+time(seekTarget===null?latest.position:seekTarget)+' / '+time(latest.duration)+'  ·  '+(latest.quality||'自动')+'  ·  '+latest.speed+'×'+(deadline||episodesLeft?'  ·  定时 '+sleepLabel():'');
    var ratio=latest.duration>0?Math.max(0,Math.min(100,latest.position/latest.duration*100)):0;progress.style.width=ratio+'%';persistent.firstChild.style.width=ratio+'%';persistent.style.display=prefs.alwaysProgress&&!visible&&!foreign?'':'none';
    var now=new Date();clock.textContent=('0'+now.getHours()).slice(-2)+':'+('0'+now.getMinutes()).slice(-2);clock.style.display=prefs.clock===2||prefs.clock===1&&visible?'':'none';
    errors.style.display=latest.errorPlayback&&!foreign?'':'none';
  }
  function beforeBack() {
    if(!modal)return false;
    if(modalStack.length){modal.parentNode.removeChild(modal);var previous=modalStack.pop();modal=previous.node;document.body.appendChild(modal);document.documentElement.classList.toggle('custom-player-menu-open',modal.classList.contains('custom-player-menu-overlay'));refreshPanel();focus(previous.focus);showHud();}
    else closeModal();
    return true;
  }
  function beforeKey(code,repeat) {
    if(!initialized)return false;
    if(modal){if(code==='Escape'||code==='Backspace')return beforeBack();var nodes=modal.querySelectorAll('button'),at=0;for(var i=0;i<nodes.length;i++)if(nodes[i]===document.activeElement)at=i;
      if(code==='ArrowLeft'||code==='ArrowUp')focus(nodes[Math.max(0,at-1)]);else if(code==='ArrowRight'||code==='ArrowDown'||code==='Tab')focus(nodes[Math.min(nodes.length-1,at+1)]);else if(code==='Enter'&&!repeat&&nodes[at])nodes[at].click();return true;}
    var s=state();if(!isPlayback(s)||runtime.presentation().overlay||document.querySelector('.custom-overlay'))return false;
    if(isFeed()&&document.activeElement&&document.activeElement.closest&&document.activeElement.closest('.sidebar'))return false;
    if(isFeed())return feedKey(code,repeat);
    if(errors.contains(document.activeElement)&&code==='Enter'){if(!repeat)document.activeElement.click();return true;}
    if(code==='ContextMenu'){openMenu(false);return true;}
    if(code==='Enter'){if(!repeat){if(s.errorPlayback){openMenu(false);return true;}sleepStopped=false;command(s.playing?'pause':'resume');openMenu(false);}return true;}
    if(code==='ArrowLeft'||code==='ArrowRight'){
      seekRepeats=repeat?seekRepeats+1:0;var amount=seekRepeats>4?30:10;seekTarget=Math.max(0,Math.min(Math.max(0,s.duration-.5),(seekTarget===null?s.position:seekTarget)+(code==='ArrowLeft'?-amount:amount)));
      window.clearTimeout(seekTimer);seekHint.textContent=time(seekTarget);seekHint.style.display='';seekTimer=window.setTimeout(function(){ui('seekTo',seekTarget);seekTarget=null;window.setTimeout(function(){seekHint.style.display='none';},900);},250);showHud();return true;
    }
    if(code==='ArrowUp'||code==='ArrowDown'){if(!repeat){if(isFeed())ui(code==='ArrowUp'?'previous':'next');else command(code==='ArrowUp'?'previous':'next');showHud();}return true;}
    if((code==='Escape'||code==='Backspace')&&isFeed()){var nav=window.HongguoCustomShell&&window.HongguoCustomShell.activeSidebar();if(nav){focus(nav);return true;}}
    return false;
  }
  function init() {
    if(initialized||/(?:[?&])ui=upstream(?:&|$)/.test(window.location.search)||!window.HongguoCustomRuntime)return;initialized=true;runtime=window.HongguoCustomRuntime;read();applyPresentation();
    root=el('div','custom-reference-hud-root');hud=el('section','custom-reference-hud');title=el('h2');line=el('p','custom-reference-status');var bar=el('div','custom-reference-track');progress=el('i');bar.appendChild(progress);hud.appendChild(title);hud.appendChild(line);hud.appendChild(bar);
    hud.appendChild(el('p','custom-reference-help','观看时 ↑ 上一集  ↓ 下一集  ← → 快退/快进\n确认 暂停/继续并打开菜单 · 菜单键 打开菜单'));
    errors=el('div','custom-reference-errors');errors.appendChild(btn('重试播放',function(){ui('retry');}));errors.appendChild(btn('切换解码方式',function(){openChoice('decoder');}));errors.appendChild(btn('播放信息',playbackInfo));errors.appendChild(btn('返回选集',function(){command('panel','episodes');}));hud.appendChild(errors);
    root.appendChild(hud);clock=el('time','custom-reference-clock');root.appendChild(clock);persistent=el('div','custom-reference-persistent');persistent.appendChild(el('i'));root.appendChild(persistent);seekHint=el('div','custom-reference-seek');seekHint.style.display='none';root.appendChild(seekHint);document.body.appendChild(root);buildFeedControls();installTouch();window.setInterval(tick,500);tick();
  }
  window.HongguoCustomPlayback={init:init,beforeKey:beforeKey,beforeBack:beforeBack,externalPanelClosed:externalPanelClosed,cancelExternalReturn:function(){externalReturn=null;},openMenu:openMenu,openSettings:openSettings,openChoice:openChoice,preferences:function(){if(!initialized)read();return prefs;},setPreference:function(k,v){if((k==='autoNext'||k==='seasonAutoplay'||k==='alwaysProgress'||k==='recommendation')&&typeof v==='boolean'){prefs[k]=v;save();}},beforeEpisodeEnd:beforeEpisodeEnd,allowAutoNext:function(){return prefs.autoNext;},allowNextSeason:function(){return prefs.autoNext&&prefs.seasonAutoplay;}};
})();
