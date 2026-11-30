"""Exact-anchor, Android-generated-only playback policy integration."""


def once(source, old, new):
    if source.count(old) != 1:
        raise ValueError('Playback integration anchor changed: %r (%d)' % (old[:100], source.count(old)))
    return source.replace(old, new, 1)


def transform_java(source):
    source = once(source, '''        return PlayerRendererPolicy.primaryPlayback()
                || PlaybackRoutePreferencePolicy.primary(engine(),isAvailable(),playbackMode());''', '        return true;')
    source = once(source, '        return PlaybackRoutePreferencePolicy.supported(engine(),isAvailable());', '        return false;')
    source = once(source, '    private final TextureView texture;', '    private TextureView texture;')
    source = once(source, '    private final SurfaceView surface;', '    private SurfaceView surface;')
    source = once(source, '    private final View renderView;', '    private View renderView;')
    source = once(source, '    private ExoPlayer player;', '''    private ExoPlayer player;
    private final CustomPlaybackPolicy customPolicy = new CustomPlaybackPolicy();
    private String customSeriesId = "", customFrameMode = "fit";
    private int customRotation;
    private float customSpeed = 1f;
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
                    old.live, false, "hardware".equals(mode), old.videoCodec, false);
            next.customDecoder = new CustomPlaybackRenderers.DecoderState(mode, old.series, customPolicy);
            next.series = old.series; next.diagnosticId = old.diagnosticId;
            next.position = position; next.wantsPlay = old.wantsPlay;
            session = next; diagnosticFields = new JSONObject(); releasePlayer();
            holder.setVisibility(View.VISIBLE); startCandidate(next);
        });
        return true;
    }
    @JavascriptInterface public void customSeries(String value) {
        if (value == null || value.length() > 256) return;
        handler.post(() -> customSeriesId = value);
    }
    @JavascriptInterface public String customViewingPreferences() {
        return preferences.getString("custom_viewing_preferences", "{}");
    }
    @JavascriptInterface public boolean setCustomViewingPreferences(String value) {
        if (value == null || value.length() > 2048) return false;
        try {
            JSONObject data = new JSONObject(value);
            String frame = data.getString("frame"); int rotation = data.getInt("rotation"), clock = data.getInt("clock");
            if (!("fit".equals(frame) || "zoom".equals(frame) || "fill".equals(frame)) ||
                    !(rotation == 0 || rotation == 90 || rotation == 180 || rotation == 270) || clock < 0 || clock > 2) return false;
            JSONObject safe = new JSONObject().put("frame", frame).put("rotation", rotation).put("clock", clock);
            for (String key : new String[]{"alwaysProgress", "autoNext", "seasonAutoplay"}) safe.put(key, data.getBoolean(key));
            safe.put("recommendation", data.optBoolean("recommendation", false));
            return preferences.edit().putString("custom_viewing_preferences", safe.toString()).commit();
        } catch (Exception ignored) { return false; }
    }
    @JavascriptInterface public void customResetDecoderMemory() { handler.post(customPolicy::clear); }
    @JavascriptInterface public String customPlaybackInfo() { return diagnostic; }
    @JavascriptInterface public String customPlaybackCapabilities() {
        return CustomPlaybackPolicy.capabilities(web.getContext(), "software".equals(customDecoderMode()));
    }
    @JavascriptInterface public boolean customSetVideoPresentation(String mode, int rotation) {
        if (!("fit".equals(mode) || "zoom".equals(mode) || "fill".equals(mode)) ||
                !(rotation == 0 || rotation == 90 || rotation == 180 || rotation == 270)) return false;
        if (!preferences.edit().putString("custom_frame_mode", mode).putInt("custom_rotation", rotation).commit()) return false;
        handler.post(() -> {
            if (destroyed) return;
            boolean swap = (customRotation == 0) != (rotation == 0);
            customFrameMode = mode; customRotation = rotation;
            if (swap) customCreateRenderView();
            fit();
            if (session != null) updateDiagnostic(session, diagnosticFields.optString("state", "preparing"));
        });
        return true;
    }
    private void customCreateRenderView() {
        if (player != null) {
            if (surface != null) player.clearVideoSurfaceView(surface);
            else if (texture != null) player.clearVideoTextureView(texture);
        }
        if (renderView != null) holder.removeView(renderView);
        if (customRotation == 0) { surface = new SurfaceView(web.getContext()); texture = null; renderView = surface; }
        else { texture = new TextureView(web.getContext()); texture.setOpaque(false); surface = null; renderView = texture; }
        renderView.setFocusable(false);
        holder.setClipChildren(true); holder.setClipToPadding(true);
        holder.addView(renderView, new FrameLayout.LayoutParams(-1, -1, Gravity.CENTER));
        if (player != null) {
            if (surface != null) player.setVideoSurfaceView(surface); else player.setVideoTextureView(texture);
        }
    }
''')
    source = once(source, '''        // Standard Android playback starts on WebView; Media3 is the bounded fallback.
        surface=new SurfaceView(web.getContext());texture=null;renderView=surface;
        renderView.setFocusable(false);holder.addView(renderView,new FrameLayout.LayoutParams(-1,-1));''', '''        customFrameMode = preferences.getString("custom_frame_mode", "fit");
        customRotation = preferences.getInt("custom_rotation", 0);
        customCreateRenderView();''')
    source = once(source, '        int decoderAttempt;', '''        int decoderAttempt;
        String series = "";
        CustomPlaybackRenderers.DecoderState customDecoder;
        boolean customRetryPending;
        int customRenderedFrames = -1, customStallRecoveries;
        long customFrameProgressAt, customSyncAt;
        long customOffsetUs; int customOffsetFrames;''')
    source = once(source, '                String diagnosticId=data.optString("diagnostic_id","");', '''                session.series = customSeriesId;
                session.customDecoder = new CustomPlaybackRenderers.DecoderState(customDecoderMode(), customSeriesId, customPolicy);
                // Each new episode/rendition owns a fresh bounded decoder failure budget.
                releasePlayer();
                double speed = data.optDouble("speed", customSpeed);
                if (!Double.isNaN(speed) && !Double.isInfinite(speed) && speed > 0 && speed <= 4) customSpeed = (float)speed;
                String diagnosticId=data.optString("diagnostic_id","");''')
    source = once(source, 'videoCodec,rememberedSoftwareHevc);', 'videoCodec,false);')
    source = once(source, 'boolean preferHardwareHevc=hardwareHevcPreferred();', 'boolean preferHardwareHevc="hardware".equals(customDecoderMode());')
    source = once(source, '"compatibility".equals(decoderMode()),preferHardwareHevc', 'false,preferHardwareHevc')
    start = source.index('        MediaCodecSelector selector=(mime,secure,tunnel)->{')
    end = source.index('\n        ExoPlayer.Builder builder=', start)
    source = once(source, source[start:end], '''        DefaultRenderersFactory renderers = new CustomPlaybackRenderers(web.getContext(),
                configuredTarget.customDecoder, configuredTarget.pcmAudio);''')
    source = once(source, '        active.setPlaybackParameters(PlaybackParameters.DEFAULT);', '        active.setPlaybackParameters(new PlaybackParameters(customSpeed));')
    source = once(source, 'handler.post(()->{if(player!=null)player.setPlaybackParameters(new PlaybackParameters((float)speed));});', 'handler.post(()->{customSpeed=(float)speed;if(player!=null)player.setPlaybackParameters(new PlaybackParameters(customSpeed));});')
    # Format-aware renderer handles over-advertised HEVC levels without preemptively
    # failing the only available software codec before it has decoded any frames.
    source = once(source, '''                if(current()&&PlaybackCodecPolicy.shouldRetryHevcSoftwareFallback(
                        hasExceedsCapabilitiesHevc(tracks), current.firstFrame, current.triedSoftwareHevcFallback, current.hardwareHevc)){
                    retrySoftwareHevc(current);
                }''', '')
    source = once(source, 'current.firstFrame=true;clearTimeout();', '''current.firstFrame=true;clearTimeout();
                current.customDecoder.remember();
                current.customFrameProgressAt = SystemClock.elapsedRealtime();
                current.customSyncAt = current.customFrameProgressAt;''')
    source = once(source, 'private boolean current(){Session current=session;return !destroyed&&current!=null&&player==active&&currentMediaMatches(current);}', 'private boolean current(){Session current=session;return !destroyed&&current!=null&&!current.customRetryPending&&player==active&&currentMediaMatches(current);}')
    source = once(source, '            @Override public void onAudioDecoderInitialized(AnalyticsListener.EventTime time,String name,long timestamp,long duration){decoder("audio_decoder",name);}', '''            @Override public void onAudioDecoderInitialized(AnalyticsListener.EventTime time,String name,long timestamp,long duration){decoder("audio_decoder",name);}
            @Override public void onVideoFrameProcessingOffset(AnalyticsListener.EventTime time, long offsetUs, int count) {
                Session target = session;
                if (target == null || player != active || !currentMediaMatches(target) || count <= 0) return;
                target.customOffsetUs += offsetUs; target.customOffsetFrames += count;
                if (target.customOffsetFrames < 120) return;
                long average = target.customOffsetUs / target.customOffsetFrames;
                target.customOffsetUs = 0; target.customOffsetFrames = 0;
                try { diagnosticFields.put("video_frame_offset_us", average); } catch (Exception ignored) { }
                long now = SystemClock.elapsedRealtime();
                if (active.isPlaying() && average <= -150000 && now - target.customSyncAt >= 30000) {
                    target.customSyncAt = now;
                    // Reference recovery: flush accumulated late frames without changing source.
                    active.seekTo(active.getCurrentPosition());
                }
            }''')
    source = once(source, '            if(!target.live&&target.clock.observe(', '''            if (customVideoStalled(target)) {
                fail(target, "decoder", PlaybackException.ERROR_CODE_DECODING_FAILED);
            } else if(!target.live&&target.clock.observe(''')
    source = once(source, '    private void retry(Session target,String kind,int code){', '''    private boolean customVideoStalled(Session target) {
        if (target.customRetryPending || player == null) return false;
        androidx.media3.exoplayer.DecoderCounters counters = player.getVideoDecoderCounters();
        long now = SystemClock.elapsedRealtime();
        if (counters == null || !player.isPlaying() || player.getPlaybackState() != Player.STATE_READY ||
                player.getBufferedPosition() - player.getCurrentPosition() < 1000) {
            target.customRenderedFrames = -1; target.customFrameProgressAt = now; return false;
        }
        counters.ensureUpdated();
        int rendered = counters.renderedOutputBufferCount;
        if (target.customRenderedFrames != rendered) {
            target.customRenderedFrames = rendered; target.customFrameProgressAt = now; return false;
        }
        if (target.customStallRecoveries >= 2 || now - target.customFrameProgressAt < 20000) return false;
        target.customStallRecoveries++; target.customRenderedFrames = -1;
        target.customFrameProgressAt = now;
        return true;
    }
    private void retry(Session target,String kind,int code){''')
    source = once(source, '                String kind=PlaybackCodecPolicy.failureKind(error.errorCode);', '''                String kind=PlaybackCodecPolicy.failureKind(error.errorCode);
                if (error instanceof androidx.media3.exoplayer.ExoPlaybackException &&
                        ((androidx.media3.exoplayer.ExoPlaybackException) error).rendererFormat != null &&
                        ((androidx.media3.exoplayer.ExoPlaybackException) error).rendererFormat.sampleMimeType != null &&
                        ((androidx.media3.exoplayer.ExoPlaybackException) error).rendererFormat.sampleMimeType.startsWith("audio/")) {
                    fail(current,"audio_decoder",error.errorCode); return;
                }''')
    source = once(source, '    private void retry(Session target,String kind,int code){', '''    private boolean customRetryDecoder(Session target) {
        if (session != target || destroyed) return false;
        if (target.customRetryPending) return true;
        if (player != null && target.firstFrame && !target.live) target.position = Math.max(0, player.getCurrentPosition());
        if (target.customDecoder == null || !target.customDecoder.advance()) return false;
        target.customRetryPending = true;
        clearTimeout();
        handler.post(() -> {
            if (session != target || destroyed) return;
            target.customRetryPending = false; target.decoderAttempt++;
            target.customRenderedFrames = -1;
            diagnosticFields = new JSONObject();
            releasePlayer(); startCandidate(target);
        });
        return true;
    }
    private void retry(Session target,String kind,int code){
        if ("first_frame_timeout".equals(kind)) {
            if (customRetryDecoder(target)) return;
            fail(target,"decoder",code); return;
        }''')
    source = once(source, '''    private void fail(Session target,String kind,int code){
        if(session!=target)return;''', '''    private void fail(Session target,String kind,int code){
        if(session!=target)return;
        if (("decoder".equals(kind) && code == PlaybackException.ERROR_CODE_DECODING_FAILED || "clock".equals(kind)) && customRetryDecoder(target)) return;''')
    source = once(source, 'new JSONObject().put("kind",kind);', '''new JSONObject().put("kind",kind)
                .put("decoder_exhausted", "decoder".equals(kind) || "clock".equals(kind))
                .put("paused", !target.wantsPlay).put("position", target.position / 1000.0);''')
    start = source.index('    private void fit(){')
    end = source.index('    private void updateDiagnostic(', start)
    source = once(source, source[start:end], '''    private void fit(){
        if (videoWidth <= 0 || videoHeight <= 0 || holder.getWidth() <= 0 || holder.getHeight() <= 0) return;
        boolean sideways = customRotation == 90 || customRotation == 270;
        float w = sideways ? holder.getHeight() : holder.getWidth();
        float h = sideways ? holder.getWidth() : holder.getHeight();
        float aspect = videoWidth * pixelRatio / videoHeight;
        float targetW = w, targetH = h;
        if (!"fill".equals(customFrameMode)) {
            targetW = "zoom".equals(customFrameMode) ? Math.max(w, h * aspect) : Math.min(w, h * aspect);
            targetH = targetW / aspect;
        }
        int pixelsW = Math.max(1, Math.round(targetW)), pixelsH = Math.max(1, Math.round(targetH));
        if (renderView.getLayoutParams().width != pixelsW || renderView.getLayoutParams().height != pixelsH)
            renderView.setLayoutParams(new FrameLayout.LayoutParams(pixelsW, pixelsH, Gravity.CENTER));
        renderView.setRotation(customRotation);
        if (texture != null) texture.setTransform(new Matrix());
    }
''')
    source = once(source, '                .put("mode",target.compatibility?"compatibility":"standard")', '''                .put("mode",customDecoderMode()).put("output",surface!=null?"SurfaceView":"TextureView")
                .put("rotation",customRotation).put("frame_mode",customFrameMode)
                .put("output_visible",holder.isShown() && renderView.isShown())
                .put("surface_ready",surface != null ? surface.getHolder().getSurface().isValid() : texture.isAvailable())''')
    source = once(source, '                if(video!=null)diagnosticFields.put("video_mime",video.sampleMimeType);', '''                if(video!=null)diagnosticFields.put("video_mime",video.sampleMimeType)
                    .put("video_codec",video.codecs).put("frame_rate",video.frameRate)
                    .put("bitrate",video.bitrate).put("software_decoder",target.customDecoder != null && target.customDecoder.software());''')
    source = once(source, 'if(audio!=null)diagnosticFields.put("audio_mime",audio.sampleMimeType)', 'if(audio!=null)diagnosticFields.put("audio_codec",audio.codecs == null ? audio.sampleMimeType : audio.codecs).put("audio_mime",audio.sampleMimeType)')
    return source


def transform_app(source):
    source = once(source, '  function continueAfterEpisode(playback) {', '''  function continueAfterEpisode(playback) {
    var customPlayback = window.HongguoCustomPlayback;
    if (customPlayback && pageMode() === 'player') {
      if (!playback.customEndChecked) {
        playback.customEndChecked = true;
        playback.customEndStopped = customPlayback.beforeEpisodeEnd();
      }
      if (playback.customEndStopped || !customPlayback.allowAutoNext()) {
        playback.endedPending = false;
        document.getElementById('hero-video').pause();
        setPlayerStatus(''); revealControls(); return;
      }
    }''')
    source = once(source, '      completionDetail = detail;\n      checkingSeasons = true;', '''      if (window.HongguoCustomPlayback && pageMode() === 'player' && !window.HongguoCustomPlayback.allowNextSeason()) {
        document.getElementById('hero-video').pause(); setPlayerStatus(''); revealControls(); return;
      }
      completionDetail = detail;
      checkingSeasons = true;''')
    source = once(source, '  function updateNextSeasonHint(video) {', '''  function updateNextSeasonHint(video) {
    if (window.HongguoCustomPlayback && !window.HongguoCustomPlayback.allowNextSeason()) { resetNextSeasonHint(); return; }''')
    source = once(source, '  function switchQuality(value) {', '''  function customAutomaticQuality(data, failure) {
    var playback = activePlayback;
    var bridge = window.HongguoNativePlayer;
    if (!playback || !failure && playbackPreferences.quality || !bridge || !bridge.customPlaybackCapabilities || qualityPrevious) return false;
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
    return once(source, "        if (fixedNative) {\n          state.paused = true;", "        if (fixedNative || detail.decoder_exhausted || bridge.customDecoderMode) {\n          state.paused = true;")
