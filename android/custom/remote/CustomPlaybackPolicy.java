package rocks.aston.hongguotv;

import android.app.ActivityManager;
import android.content.Context;
import android.media.MediaCodecInfo;
import org.json.JSONObject;
import java.util.LinkedHashMap;
import java.util.Map;

/** Device facts only; no transport, resolver, or process-wide persisted guesses. */
final class CustomPlaybackPolicy {
    private static final Map<Boolean, String> cachedCapabilities = new java.util.HashMap<>();
    private final Map<String, String> successful = new LinkedHashMap<String, String>(32, .75f, true) {
        @Override protected boolean removeEldestEntry(Map.Entry<String, String> entry) { return size() > 64; }
    };
    // Match the reference Android renderer: an overstated HEVC level alone is
    // not a profile/size mismatch. Keep profile and size/rate checks intact.
    static boolean supports(androidx.media3.exoplayer.mediacodec.MediaCodecInfo codec,
                            androidx.media3.common.Format format, String mode) {
        if ("software".equals(mode) && !codec.softwareOnly) return false;
        try { if (codec.isFormatSupported(format)) return true; }
        catch (androidx.media3.exoplayer.mediacodec.MediaCodecUtil.DecoderQueryException ignored) { return false; }
        if (!codec.softwareOnly && !(codec.hardwareAccelerated && "video/hevc".equals(format.sampleMimeType))) return false;
        if (!(codec.softwareOnly && codec.getProfileLevels().length == 0) && !codec.isFormatFunctionallySupported(format)) return false;
        if (format.width <= 0 || format.height <= 0) return codec.softwareOnly;
        return codec.isVideoSizeAndRateSupportedV21(format.width, format.height, format.frameRate);
    }
    synchronized void clear() { successful.clear(); }
    synchronized String preferred(String series, String mime) { return successful.get(series + "|" + mime); }
    synchronized void remember(String series, String mime, String decoder) {
        if (!series.isEmpty() && mime != null && decoder != null && !decoder.isEmpty()) successful.put(series + "|" + mime, decoder);
    }
    synchronized void forget(String series, String mime, String decoder) {
        String key = series + "|" + mime;
        if (decoder != null && decoder.equals(successful.get(key))) successful.remove(key);
    }
    static long pixelBudget(Context context, boolean softwareOnly) {
        ActivityManager manager = (ActivityManager) context.getSystemService(Context.ACTIVITY_SERVICE);
        ActivityManager.MemoryInfo memory = new ActivityManager.MemoryInfo();
        if (manager != null) manager.getMemoryInfo(memory);
        boolean is32Bit = android.os.Build.VERSION.SDK_INT >= 23 ? !android.os.Process.is64Bit() :
                android.os.Build.SUPPORTED_64_BIT_ABIS.length == 0;
        if (manager != null && manager.isLowRamDevice() || is32Bit && softwareOnly ||
                is32Bit && memory.totalMem > 0 && memory.totalMem <= 1536L * 1024 * 1024) return 1280L * 720;
        return memory.totalMem > 0 && memory.totalMem < 2L * 1024 * 1024 * 1024 ? 1920L * 1080 : 3840L * 2160;
    }
    static synchronized String capabilities(Context context, boolean softwareOnly) {
        String cached = cachedCapabilities.get(softwareOnly);
        if (cached != null) return cached;
        JSONObject result = new JSONObject();
        try {
            long budget = pixelBudget(context, softwareOnly);
            result.put("max_pixels", budget).put("software_only", softwareOnly);
            for (String mime : new String[]{"video/avc", "video/hevc"}) {
                org.json.JSONArray sizes = new org.json.JSONArray();
                java.util.List<androidx.media3.exoplayer.mediacodec.MediaCodecInfo> codecs =
                        androidx.media3.exoplayer.mediacodec.MediaCodecSelector.DEFAULT.getDecoderInfos(mime, false, false);
                for (int height : new int[]{360, 480, 540, 720, 1080, 1440, 2160}) {
                    int width = ((height * 16 / 9) + 1) & ~1;
                    if ((long) width * height > budget) continue;
                    boolean supported = false;
                    for (androidx.media3.exoplayer.mediacodec.MediaCodecInfo codec : codecs) {
                        if (softwareOnly && !codec.softwareOnly) continue;
                        try {
                            MediaCodecInfo.VideoCapabilities video = codec.capabilities == null ? null : codec.capabilities.getVideoCapabilities();
                            if (video != null && (video.isSizeSupported(width, height) || video.isSizeSupported(height, width))) { supported = true; break; }
                        } catch (IllegalArgumentException ignored) { }
                    }
                    if (supported) sizes.put(height);
                }
                result.put(mime, sizes);
            }
        } catch (Exception ignored) { }
        String value = result.toString(); cachedCapabilities.put(softwareOnly, value); return value;
    }
}
