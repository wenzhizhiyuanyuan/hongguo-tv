"""Exact-anchor, Android-generated-only playback policy integration."""


def once(source, old, new):
    if source.count(old) != 1:
        raise ValueError('Playback integration anchor changed: %r (%d)' % (old[:100], source.count(old)))
    return source.replace(old, new, 1)


def transform_java(source):
    source = once(source, 'return PlayerRendererPolicy.primaryPlayback()', 'return !"automatic".equals(customDecoderMode()) || PlayerRendererPolicy.primaryPlayback()')
    source = once(source, '    private ExoPlayer player;', '''    private ExoPlayer player;
    private final CustomPlaybackPolicy customPolicy = new CustomPlaybackPolicy();
    private String customSeriesId = "";
    @JavascriptInterface public String customDecoderMode() {
        return preferences.getString("custom_decoder_mode", "automatic");
    }
    @JavascriptInterface public boolean setCustomDecoderMode(String mode, boolean restart) {
        if (!"automatic".equals(mode) && !"hardware".equals(mode) && !"software".equals(mode)) return false;
        if (!preferences.edit().putString("custom_decoder_mode", mode).commit()) return false;
        handler.post(() -> {
            customPolicy.clear();
            Session old = session;
            if (!restart || old == null || destroyed) return;
            long position = player != null && old.firstFrame && !old.live ? Math.max(0, player.getCurrentPosition()) : old.position;
            Session next = new Session(++nextSessionGeneration, old.id, old.urls, old.headers,
                    old.live, "software".equals(mode), "hardware".equals(mode), old.videoCodec, false);
            next.customMode = mode; next.series = old.series; next.diagnosticId = old.diagnosticId;
            next.position = position; next.wantsPlay = old.wantsPlay;
            session = next; diagnosticFields = new JSONObject(); releasePlayer(); startCandidate(next);
        });
        return true;
    }
    @JavascriptInterface public void customSeries(String value) {
        if (value == null || value.length() > 256) return;
        handler.post(() -> customSeriesId = value);
    }
    @JavascriptInterface public String customPlaybackCapabilities() {
        return CustomPlaybackPolicy.capabilities(web.getContext());
    }
''')
    source = once(source, '        int decoderAttempt;', '''        int decoderAttempt;
        String series = "", decoder = "", mime = "", customMode = "automatic";
        Format customFormat;
        boolean customRetryPending;
        final java.util.Set<String> failedDecoders = new java.util.HashSet<>();
        final List<MediaCodecInfo> offeredDecoders = new ArrayList<>();''')
    source = once(source, '                String diagnosticId=data.optString("diagnostic_id","");', '''                session.series = customSeriesId;
                session.customMode = customDecoderMode();
                // Decoder selection captures a session. Rebuild across episodes so a
                // previous episode's blacklist cannot affect this one; keep SurfaceView.
                releasePlayer();
                String diagnosticId=data.optString("diagnostic_id","");''')
    source = once(source, 'videoCodec,rememberedSoftwareHevc);', 'videoCodec,false);')
    source = once(source, 'boolean preferHardwareHevc=hardwareHevcPreferred();', 'boolean preferHardwareHevc="hardware".equals(customDecoderMode());')
    source = once(source, '"compatibility".equals(decoderMode()),preferHardwareHevc', '"software".equals(customDecoderMode()),preferHardwareHevc')
    source = once(source, 'if(PlaybackCodecPolicy.platformSoftware(info.name)) software.add(info); else hardware.add(info);', 'if(info.softwareOnly) software.add(info); else hardware.add(info);')
    start = source.index('                return PlaybackCodecPolicy.decoderOrder(')
    end = source.index('\n            };', start)
    source = once(source, source[start:end], '''                if (!mime.startsWith("video/")) return PlaybackCodecPolicy.decoderOrder(mime,
                        Build.VERSION.SDK_INT, configuredTarget.hardwareHevc, hardware, software);
                List<MediaCodecInfo> ordered = new ArrayList<>();
                if ("software".equals(configuredTarget.customMode)) ordered.addAll(software);
                else ordered.addAll(PlaybackCodecPolicy.decoderOrder(mime, Build.VERSION.SDK_INT,
                        configuredTarget.hardwareHevc, hardware, software));
                java.util.Iterator<MediaCodecInfo> iterator = ordered.iterator();
                while (iterator.hasNext()) {
                    MediaCodecInfo info = iterator.next();
                    if (configuredTarget.failedDecoders.contains(info.name) ||
                            configuredTarget.customFormat != null && mime.equals(configuredTarget.customFormat.sampleMimeType) && !CustomPlaybackPolicy.supports(info, configuredTarget.customFormat, configuredTarget.customMode)) iterator.remove();
                }
                String preferred = "automatic".equals(configuredTarget.customMode) ? customPolicy.preferred(configuredTarget.series, mime) : null;
                for (int i = 0; i < ordered.size(); i++) if (ordered.get(i).name.equals(preferred)) {
                    ordered.add(0, ordered.remove(i)); break;
                }
                configuredTarget.mime = mime;
                configuredTarget.offeredDecoders.clear();
                configuredTarget.offeredDecoders.addAll(ordered);
                return ordered.isEmpty() ? ordered : Collections.singletonList(ordered.get(0));''')
    source = once(source, '                String kind=PlaybackCodecPolicy.failureKind(error.errorCode);', '''                Throwable cause = error;
                while (cause != null) {
                    if (cause instanceof androidx.media3.exoplayer.mediacodec.MediaCodecRenderer.DecoderInitializationException) {
                        androidx.media3.exoplayer.mediacodec.MediaCodecRenderer.DecoderInitializationException init =
                                (androidx.media3.exoplayer.mediacodec.MediaCodecRenderer.DecoderInitializationException) cause;
                        if (init.codecInfo != null) current.decoder = init.codecInfo.name;
                    }
                    cause = cause.getCause();
                }
                String kind=PlaybackCodecPolicy.failureKind(error.errorCode);
                if (error instanceof androidx.media3.exoplayer.ExoPlaybackException &&
                        ((androidx.media3.exoplayer.ExoPlaybackException) error).rendererFormat != null &&
                        ((androidx.media3.exoplayer.ExoPlaybackException) error).rendererFormat.sampleMimeType != null &&
                        ((androidx.media3.exoplayer.ExoPlaybackException) error).rendererFormat.sampleMimeType.startsWith("audio/")) {
                    fail(current,"audio_decoder",error.errorCode); return;
                }''')
    source = once(source, '                    diagnosticFields.put(field,name);', '''                    diagnosticFields.put(field,name);
                    if ("video_decoder".equals(field)) current.decoder = name;''')
    source = once(source, '                if(current())recordTrackDiagnostics(current,tracks);', '''                if(current()) {
                    for (Tracks.Group group : tracks.getGroups()) if (group.getType() == C.TRACK_TYPE_VIDEO) {
                        for (int i = 0; i < group.length; i++) if (current.customFormat == null || group.isTrackSelected(i))
                            current.customFormat = group.getTrackFormat(i);
                    }
                    recordTrackDiagnostics(current,tracks);
                }''')
    source = once(source, 'hasExceedsCapabilitiesHevc(tracks), current.firstFrame', 'hasExceedsCapabilitiesHevc(tracks) && !customHasCompatibleDecoder(current), current.firstFrame')
    old = '''                    retrySoftwareHevc(current);'''
    source = once(source, old, '''                    if (!customRetryDecoder(current)) fail(current,"decoder",PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED);''')
    source = once(source, 'current.firstFrame=true;clearTimeout();', '''current.firstFrame=true;clearTimeout();
                customPolicy.remember(current.series, current.mime, current.decoder);''')
    source = once(source, 'private boolean current(){Session current=session;return !destroyed&&current!=null&&player==active&&currentMediaMatches(current);}', 'private boolean current(){Session current=session;return !destroyed&&current!=null&&!current.customRetryPending&&player==active&&currentMediaMatches(current);}')
    source = once(source, '    private void retry(Session target,String kind,int code){', '''    private boolean customHasCompatibleDecoder(Session target) {
        if (target.customFormat == null) return false;
        for (MediaCodecInfo info : target.offeredDecoders)
            if (!target.failedDecoders.contains(info.name) && CustomPlaybackPolicy.supports(info, target.customFormat, target.customMode)) return true;
        return false;
    }
    private boolean customRetryDecoder(Session target) {
        if (session != target || destroyed) return false;
        if (target.customRetryPending) return true;
        String failed = target.decoder;
        if (failed.isEmpty() && !target.offeredDecoders.isEmpty()) failed = target.offeredDecoders.get(0).name;
        if (failed.isEmpty() || !target.failedDecoders.add(failed)) return false;
        customPolicy.forget(target.series, target.mime, failed);
        boolean remaining = false;
        for (MediaCodecInfo info : target.offeredDecoders) if (!target.failedDecoders.contains(info.name)) remaining = true;
        if (player != null && !target.live) target.position = Math.max(0, player.getCurrentPosition());
        if (!remaining) return false;
        target.customRetryPending = true;
        clearTimeout();
        handler.post(() -> {
            if (session != target || destroyed) return;
            target.customRetryPending = false;
            target.decoderAttempt++;
            target.decoder = "";
            releasePlayer();
            startCandidate(target);
        });
        return true;
    }
    private void retry(Session target,String kind,int code){
        if ("first_frame_timeout".equals(kind) && !target.decoder.isEmpty()) {
            if (customRetryDecoder(target)) return;
            fail(target,"decoder",code); return;
        }''')
    source = once(source, '''    private void fail(Session target,String kind,int code){
        if(session!=target)return;''', '''    private void fail(Session target,String kind,int code){
        if(session!=target)return;
        if (("decoder".equals(kind) || "clock".equals(kind)) && customRetryDecoder(target)) return;''')
    source = once(source, 'new JSONObject().put("kind",kind);', '''new JSONObject().put("kind",kind)
                .put("decoder_exhausted", "decoder".equals(kind) || "clock".equals(kind))
                .put("paused", !target.wantsPlay).put("position", target.position / 1000.0);''')
    return source


def transform_app(source):
    source = once(source, '  function switchQuality(value) {', '''  function customAutomaticQuality(data, failure) {
    var playback = activePlayback;
    var bridge = window.HongguoNativePlayer;
    if (!playback || playbackPreferences.quality || !bridge || !bridge.customPlaybackCapabilities || qualityPrevious) return false;
    var capabilities;
    try { capabilities = JSON.parse(bridge.customPlaybackCapabilities()); } catch (ignored) { return false; }
    var codec = String(data && data.video_codec || playback.customCodec || '').toLowerCase();
    playback.customCodec = codec;
    var mime = /hvc|hev|h265|hevc/.test(codec) ? 'video/hevc' : 'video/avc';
    var supported = capabilities[mime] || [];
    var attempted = playback.customQualityAttempts || (playback.customQualityAttempts = {});
    var current = parseInt(playbackQuality, 10) || 0;
    var choices = playbackQualities.filter(function (quality) {
      var size = parseInt(quality, 10);
      return /^[1-9][0-9]{2,3}P$/.test(quality) && supported.indexOf(size) >= 0 &&
        (!failure || size < current) && !attempted[quality];
    }).sort(function (a, b) { return parseInt(b, 10) - parseInt(a, 10); });
    if (!choices.length || choices[0] === playbackQuality) return false;
    if (failure) attempted[playbackQuality] = true;
    attempted[choices[0]] = true;
    switchQuality(choices[0], { automatic: true, exhausted: !!failure,
      paused: failure ? !!failure.paused : false,
      position: failure ? Number(failure.position) : Number(playback.position) });
    return true;
  }
  function switchQuality(value, customOptions) {''')
    source = once(source, '    if (value === playbackQuality || value === playbackPreferences.quality) {', '    if (value === playbackQuality || value === playbackPreferences.quality) {')
    source = once(source, '    var previous = qualityPrevious; var position = video.currentTime;', '''    var previous = qualityPrevious; var position = video.currentTime;
    if (customOptions && customOptions.automatic) {
      previous.playing = !customOptions.paused;
      if (isFinite(customOptions.position)) position = Math.max(0, customOptions.position || 0);
    }''')
    source = once(source, 'activePlayback !== playback || !playerOptionsOpen) return;', 'activePlayback !== playback || !(customOptions && customOptions.automatic) && !playerOptionsOpen) return;')
    # The second preference assignment is the source-changing path; keep manual selection semantics.
    source = once(source, '      playbackPreferences.quality = value; savePlaybackPreferences();\n', '      if (!(customOptions && customOptions.automatic)) { playbackPreferences.quality = value; savePlaybackPreferences(); }\n')
    source = once(source, "      if (previous.playing && !applicationHidden() && !applicationInBackground) playMedia(video).catch(function () {});", "      if (customOptions && customOptions.exhausted) { setPlayerStatus(uiText('ui.playbackFailed', '这集未能正常播放'), true); return; }\n      if (previous.playing && !applicationHidden() && !applicationInBackground) playMedia(video).catch(function () {});")
    source = once(source, '          video.src = data.path;\n          stageNativePlaybackStartPosition(activePlayback.position);', '''          if (window.HongguoNativePlayer && window.HongguoNativePlayer.customSeries)
            window.HongguoNativePlayer.customSeries(String(activePlayback.item.series_id || ''));
          video.src = data.path;
          stageNativePlaybackStartPosition(activePlayback.position);''')
    source = once(source, '''          else { setPlayerStatus(''); revealControls(); }
        }
        if (!keepRangeFrame)''', '''          else { setPlayerStatus(''); revealControls(); }
          customAutomaticQuality(data, null);
        }
        if (!keepRangeFrame)''')
    source = once(source, "  media.addEventListener('error', function () {", "  media.addEventListener('error', function (customEvent) {")
    source = once(source, "    if (!activePlayback || !media.getAttribute('src')) return;\n    clearRangeStallTimer();", '''    if (!activePlayback || !media.getAttribute('src')) return;
    if (customEvent && customEvent.detail && customEvent.detail.decoder_exhausted) {
      clearRangeStallTimer();
      if (customAutomaticQuality(null, customEvent.detail)) return;
      setPlayerStatus(uiText('ui.playbackFailed', '这集未能正常播放'), true);
      return;
    }
    clearRangeStallTimer();''')
    return source


def transform_native(source):
    source = once(source, '    enableNative: function () { return startNativeFallback(true); }', '''    applyCustomDecoderMode: function () {
      if (isNative()) return true;
      nativeAttempted = false;
      return startNativeFallback(true, 'decoder_selection');
    },
    enableNative: function () { return startNativeFallback(true); }''')
    return once(source, "        if (fixedNative) {\n          state.paused = true;", "        if (fixedNative || detail.decoder_exhausted || bridge.customDecoderMode && bridge.customDecoderMode() !== 'automatic') {\n          state.paused = true;")
