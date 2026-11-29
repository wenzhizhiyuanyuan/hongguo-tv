// SPDX-License-Identifier: GPL-3.0-only
package rocks.aston.hongguotv;

import android.content.Context;
import android.os.Handler;
import androidx.media3.common.Format;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.DecoderReuseEvaluation;
import androidx.media3.exoplayer.Renderer;
import androidx.media3.exoplayer.audio.AudioSink;
import androidx.media3.exoplayer.audio.DefaultAudioSink;
import androidx.media3.exoplayer.mediacodec.MediaCodecAdapter;
import androidx.media3.exoplayer.mediacodec.MediaCodecInfo;
import androidx.media3.exoplayer.mediacodec.MediaCodecSelector;
import androidx.media3.exoplayer.mediacodec.MediaCodecUtil;
import androidx.media3.exoplayer.video.MediaCodecVideoRenderer;
import androidx.media3.exoplayer.video.VideoRendererEventListener;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** Android reference renderer, adapted to the existing Media3 1.8 transport. */
@android.annotation.SuppressLint("UnsafeOptInUsageError")
final class CustomPlaybackRenderers extends DefaultRenderersFactory {
    /** Shared by the playback looper and UI looper; all access is synchronized. */
    static final class DecoderState {
        final String mode, series;
        private final CustomPlaybackPolicy policy;
        private final Set<String> rejected = new HashSet<>();
        private String formatKey = "", active = "";
        private Format format;
        private long hardwareBudget = Long.MAX_VALUE, softwareBudget = Long.MAX_VALUE;
        private List<MediaCodecInfo> offered = Collections.emptyList();
        DecoderState(String mode, String series, CustomPlaybackPolicy policy) {
            this.mode = mode; this.series = series; this.policy = policy;
        }
        synchronized void budgets(long hardware, long software) { hardwareBudget = hardware; softwareBudget = software; }
        synchronized List<MediaCodecInfo> candidates(List<MediaCodecInfo> codecs, Format value) {
            String key = value.sampleMimeType + "|" + value.codecs + "|" + value.width + "x" + value.height + "|" + value.frameRate;
            if (!key.equals(formatKey)) { formatKey = key; rejected.clear(); active = ""; }
            format = value;
            List<MediaCodecInfo> supported = new ArrayList<>(), compatible = new ArrayList<>(), software = new ArrayList<>();
            for (MediaCodecInfo codec : codecs) {
                if (rejected.contains(codec.name) || !CustomPlaybackPolicy.supports(codec, value, mode)) continue;
                long budget = codec.softwareOnly ? softwareBudget : hardwareBudget;
                if (value.width > 0 && value.height > 0 && (long)value.width * value.height > budget) continue;
                if (codec.softwareOnly) software.add(codec);
                else {
                    boolean strict;
                    try { strict = codec.isFormatSupported(value); } catch (MediaCodecUtil.DecoderQueryException ignored) { strict = false; }
                    if (strict) supported.add(codec); else compatible.add(codec);
                }
            }
            Collections.sort(supported, (a, b) -> Boolean.compare(b.hardwareAccelerated, a.hardwareAccelerated));
            List<MediaCodecInfo> result = new ArrayList<>(supported);
            result.addAll(compatible); result.addAll(software);
            String preferred = "automatic".equals(mode) ? policy.preferred(series, value.sampleMimeType) : null;
            for (int i = 0; i < result.size(); i++) if (result.get(i).name.equals(preferred)) { result.add(0, result.remove(i)); break; }
            offered = new ArrayList<>(result);
            return result;
        }
        synchronized void initialized(String name) {
            // Media3 automatically tries subsequent candidates when initialization fails.
            for (MediaCodecInfo codec : offered) {
                if (codec.name.equals(name)) break;
                rejected.add(codec.name);
            }
            active = name;
        }
        synchronized boolean advance() {
            if (active.isEmpty() || !rejected.add(active)) return false;
            policy.forget(series, format == null ? "" : format.sampleMimeType, active);
            for (MediaCodecInfo codec : offered) if (!rejected.contains(codec.name)) return true;
            return false;
        }
        synchronized boolean accepts(MediaCodecInfo codec, Format value) {
            return !rejected.contains(codec.name) && CustomPlaybackPolicy.supports(codec, value, mode);
        }
        synchronized void remember() {
            if (format != null) policy.remember(series, format.sampleMimeType, active);
        }
        synchronized String active() { return active; }
        synchronized boolean software() {
            for (MediaCodecInfo codec : offered) if (codec.name.equals(active)) return codec.softwareOnly;
            return false;
        }
    }
    private final DecoderState decoder;
    private final boolean pcm;
    CustomPlaybackRenderers(Context context, DecoderState decoder, boolean pcm) {
        super(context); this.decoder = decoder; this.pcm = pcm;
        decoder.budgets(CustomPlaybackPolicy.pixelBudget(context, false), CustomPlaybackPolicy.pixelBudget(context, true));
        setEnableDecoderFallback(true);
        setExtensionRendererMode(EXTENSION_RENDERER_MODE_OFF);
    }
    @Override protected void buildVideoRenderers(Context context, int extensionMode,
            MediaCodecSelector selector, boolean fallback, Handler handler,
            VideoRendererEventListener listener, long joiningMs, ArrayList<Renderer> output) {
        MediaCodecSelector videoSelector = (mime, secure, tunnel) -> {
            List<MediaCodecInfo> all = selector.getDecoderInfos(mime, secure, tunnel);
            if (!"software".equals(decoder.mode)) return all;
            List<MediaCodecInfo> soft = new ArrayList<>();
            for (MediaCodecInfo codec : all) if (codec.softwareOnly) soft.add(codec);
            return soft;
        };
        output.add(new VideoRenderer(new MediaCodecVideoRenderer.Builder(context)
                .setCodecAdapterFactory(getCodecAdapterFactory()).setMediaCodecSelector(videoSelector)
                .setEnableDecoderFallback(true).setAllowedJoiningTimeMs(joiningMs)
                .setEventHandler(handler).setEventListener(listener)
                .setMaxDroppedFramesToNotify(MAX_DROPPED_VIDEO_FRAME_COUNT_TO_NOTIFY)
                .experimentalSetLateThresholdToDropDecoderInputUs(50000), decoder));
    }
    @Override protected AudioSink buildAudioSink(Context context, boolean floatOutput, boolean playbackParams) {
        if (!pcm) return super.buildAudioSink(context, floatOutput, playbackParams);
        return new DefaultAudioSink.Builder(context).setEnableFloatOutput(false)
                .setEnableAudioTrackPlaybackParams(false).build();
    }
    private static final class VideoRenderer extends MediaCodecVideoRenderer {
        private final DecoderState state;
        VideoRenderer(Builder builder, DecoderState state) { super(builder); this.state = state; }
        @Override protected List<MediaCodecInfo> getDecoderInfos(MediaCodecSelector selector, Format format,
                boolean secure) throws MediaCodecUtil.DecoderQueryException {
            return state.candidates(super.getDecoderInfos(selector, format, secure), format);
        }
        @Override protected DecoderReuseEvaluation canReuseCodec(MediaCodecInfo codec, Format oldFormat, Format newFormat) {
            if (!state.accepts(codec, newFormat)) return new DecoderReuseEvaluation(codec.name, oldFormat, newFormat,
                    DecoderReuseEvaluation.REUSE_RESULT_NO, DecoderReuseEvaluation.DISCARD_REASON_APP_OVERRIDE);
            return super.canReuseCodec(codec, oldFormat, newFormat);
        }
        @Override protected void onCodecInitialized(String name, MediaCodecAdapter.Configuration configuration,
                long timestamp, long duration) {
            super.onCodecInitialized(name, configuration, timestamp, duration); state.initialized(name);
        }
    }
}
