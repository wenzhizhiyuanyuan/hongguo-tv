package rocks.aston.hongguotv;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.SystemClock;
import android.util.Base64;
import org.json.JSONArray;
import org.json.JSONObject;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;

/** Local-only parental controls. A damaged or unwritable store denies playback and mutation. */
public final class CustomChildStore {
    private static final int ITERATIONS = 120000, MAX_ITEMS = 500;
    private final SharedPreferences prefs;
    private final SecureRandom random = new SecureRandom();
    private JSONObject state;
    private boolean broken;
    private String token;
    private long touched;

    public CustomChildStore(Context context) {
        prefs = context.getApplicationContext().getSharedPreferences("custom_child_mode_v1", Context.MODE_PRIVATE);
        try {
            if (!prefs.contains("state")) {
                java.io.File directory = new java.io.File(context.getApplicationInfo().dataDir, "shared_prefs");
                if (!prefs.getAll().isEmpty() || new java.io.File(directory, "custom_child_mode_v1.xml").exists()
                    || new java.io.File(directory, "custom_child_mode_v1.xml.bak").exists())
                    throw new Exception("Invalid storage");
                state = object("version", 1, "configured", false, "enabled", false,
                    "failures", 0, "lockedUntil", 0L, "items", new JSONArray());
            } else {
                state = new JSONObject(prefs.getString("state", ""));
                validate(state);
            }
        } catch (Exception e) { broken = true; }
    }

    public synchronized boolean enabled() { return broken || state.optBoolean("enabled", true); }

    public synchronized boolean allows(String id) {
        if (broken) return false;
        if (!enabled()) return true;
        if (id == null || id.isEmpty()) return false;
        JSONArray items = state.optJSONArray("items");
        for (int i = 0; i < items.length(); i++)
            if (id.equals(items.optJSONObject(i).optString("series_id"))) return true;
        return false;
    }

    public synchronized boolean authorized(String candidate) { return permitted(candidate, true); }

    public synchronized boolean permitted(String candidate, boolean touch) {
        long now = SystemClock.elapsedRealtime();
        if (broken || token == null || now < touched || now - touched >= state.optInt("authMinutes", 10) * 60 * 1000L) { revoke(); return false; }
        if (candidate == null || !constant(token, candidate)) return false;
        return true;
    }

    public synchronized void revoke() { token = null; touched = 0; }

    public synchronized JSONObject status() {
        if (broken) return object("configured", true, "enabled", true, "lockedUntil", Long.MAX_VALUE,
            "items", new JSONArray(), "error", "儿童模式存储异常，请修复应用存储后重试");
        try {
            return object("configured", state.getBoolean("configured"), "enabled", enabled(),
                "authMinutes", state.optInt("authMinutes", 10), "lockedUntil", state.getLong("lockedUntil"), "items", new JSONArray(state.getJSONArray("items").toString()));
        } catch (Exception e) { broken = true; revoke(); return status(); }
    }

    /** TV-local removal only; adding content and remote commands still require authentication. */
    public synchronized JSONObject removeLocal(JSONArray ids) {
        if (broken) return failure("儿童模式存储异常，操作已拒绝");
        try {
            if (ids == null || ids.length() == 0 || ids.length() > MAX_ITEMS) return failure("请选择要移除的剧集");
            java.util.HashSet<String> removed = new java.util.HashSet<>();
            for (int i = 0; i < ids.length(); i++) {
                String id = ids.getString(i);
                if (!id.matches("[A-Za-z0-9_-]{1,128}")) return failure("剧集编号无效");
                removed.add(id);
            }
            JSONObject next = new JSONObject(state.toString());
            JSONArray items = next.getJSONArray("items"), kept = new JSONArray();
            for (int i = 0; i < items.length(); i++) {
                JSONObject item = items.getJSONObject(i);
                if (!removed.contains(item.getString("series_id"))) kept.put(item);
            }
            next.put("items", kept);
            if (!save(next)) return failure("保存失败，操作已拒绝");
            return success();
        } catch (Exception e) { return failure("儿童列表移除失败"); }
    }

    public synchronized JSONObject command(JSONObject request) {
        if (broken) return failure("儿童模式存储异常，操作已拒绝");
        try {
            String action = request.optString("action", "");
            if ("childList".equals(action)) return success();
            boolean configured = state.getBoolean("configured");
            JSONObject next = new JSONObject(state.toString());
            if ("childSetup".equals(action)) {
                if (configured) return failure("家长密码已设置");
                String pin = request.optString("pin", "");
                if (!validPin(pin)) return failure("请输入六位数字密码");
                setPin(next, pin);
                String recovery = newRecovery(next);
                next.put("configured", true);
                if (!save(next)) return failure("保存失败，操作已拒绝");
                return session(recovery);
            }
            if (!configured) return failure("请先设置家长密码");
            if ("childAuth".equals(action) || "childRecover".equals(action)) {
                if (System.currentTimeMillis() < state.getLong("lockedUntil")) return failure("尝试过多，请稍后再试");
                boolean recover = "childRecover".equals(action);
                String pin = request.optString("pin", "");
                String code = request.optString("code", "").replace("-", "").trim().toUpperCase(java.util.Locale.ROOT);
                boolean match = recover ? code.length() == 32 && constant(state.getString("recoveryHash"), digest(code))
                    : validPin(pin) && constant(state.getString("pinHash"), derive(pin, state.getString("salt")));
                if (!match) {
                    int failures = Math.min(1000, state.getInt("failures") + 1);
                    next.put("failures", failures);
                    if (failures >= 5) next.put("lockedUntil", System.currentTimeMillis()
                        + Math.min(3600000L, 30000L * (1L << Math.min(7, failures - 5))));
                    revoke();
                    if (!save(next)) return failure("保存失败，操作已拒绝");
                    return failure("密码或恢复码错误");
                }
                String recovery = null;
                if (recover) {
                    String newPin = request.optString("newPin", "");
                    if (!validPin(newPin)) return failure("请输入六位数字新密码");
                    setPin(next, newPin);
                    recovery = newRecovery(next);
                }
                next.put("failures", 0).put("lockedUntil", 0L);
                if (!save(next)) return failure("保存失败，操作已拒绝");
                return session(recovery);
            }
            if (!authorized(request.optString("token", ""))) return failure("请先验证家长密码");
            if ("childAuthDuration".equals(action)) {
                int minutes = request.getInt("minutes");
                if (minutes != 1 && minutes != 5 && minutes != 10 && minutes != 15 && minutes != 30) return failure("请选择有效的免密时长");
                next.put("authMinutes", minutes);
            } else if ("childChange".equals(action)) {
                String pin = request.optString("newPin", "");
                if (!validPin(pin)) return failure("请输入六位数字新密码");
                setPin(next, pin);
            } else if ("childEnable".equals(action)) next.put("enabled", true);
            else if ("childDisable".equals(action)) next.put("enabled", false);
            else if ("childAdd".equals(action)) {
                JSONObject item = sanitize(request.getJSONObject("item"));
                JSONArray items = next.getJSONArray("items");
                boolean replaced = false;
                for (int i = 0; i < items.length(); i++) {
                    if (items.getJSONObject(i).getString("series_id").equals(item.getString("series_id"))) {
                        items.put(i, item); replaced = true; break;
                    }
                }
                if (!replaced) {
                    if (items.length() >= MAX_ITEMS) return failure("白名单已满");
                    items.put(item);
                }
            } else if ("childRemove".equals(action)) {
                String id = request.optString("id", "");
                JSONArray items = next.getJSONArray("items"), kept = new JSONArray();
                for (int i = 0; i < items.length(); i++) {
                    JSONObject item = items.getJSONObject(i);
                    if (!id.equals(item.getString("series_id"))) kept.put(item);
                }
                next.put("items", kept);
            } else return failure("不支持的儿童模式操作");
            if (!save(next)) return failure("保存失败，操作已拒绝");
            if ("childChange".equals(action)) return session(null);
            return success();
        } catch (Exception e) { return failure("儿童模式参数无效或操作失败"); }
    }

    private void validate(JSONObject value) throws Exception {
        if (value.getInt("version") != 1 || !(value.get("configured") instanceof Boolean)
            || !(value.get("enabled") instanceof Boolean) || value.getInt("failures") < 0
            || value.getInt("failures") > 1000 || value.getLong("lockedUntil") < 0) throw new Exception("Invalid state");
        int minutes = value.optInt("authMinutes", 10);
        if (minutes != 1 && minutes != 5 && minutes != 10 && minutes != 15 && minutes != 30) throw new Exception("Invalid authorization duration");
        JSONArray items = value.getJSONArray("items");
        if (items.length() > MAX_ITEMS) throw new Exception("Too many items");
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.getJSONObject(i), clean = sanitize(item);
            // Older v1 entries predate optional display metadata. Validate identity
            // and existing values, then normalize defaults without discarding grants.
            for (String key : new String[]{"series_id", "id", "title", "cover"})
                if (!item.has(key) || !clean.getString(key).equals(item.getString(key))) throw new Exception("Invalid item");
            if (item.has("episode_count") && item.getInt("episode_count") != clean.getInt("episode_count")) throw new Exception("Invalid episode count");
            if (item.has("content_type") && !item.getString("content_type").equals(clean.getString("content_type"))) throw new Exception("Invalid content type");
            items.put(i, clean);
        }
        if (value.getBoolean("configured")) {
            if (Base64.decode(value.getString("salt"), Base64.NO_WRAP).length != 16
                || Base64.decode(value.getString("pinHash"), Base64.NO_WRAP).length != 32
                || Base64.decode(value.getString("recoveryHash"), Base64.NO_WRAP).length != 32) throw new Exception("Invalid credentials");
        } else if (value.getBoolean("enabled") || items.length() != 0) throw new Exception("Invalid initial state");
    }

    private boolean save(JSONObject next) {
        try {
            validate(next);
            if (!prefs.edit().putString("state", next.toString()).commit()) throw new Exception("Write failed");
            state = next;
            return true;
        } catch (Exception e) { broken = true; revoke(); return false; }
    }

    private JSONObject sanitize(JSONObject item) throws Exception {
        String id = item.optString("series_id", item.optString("id", "")).trim();
        if (!id.matches("[A-Za-z0-9_-]{1,128}")) throw new Exception("Invalid series id");
        String title = item.optString("title", item.optString("name", "")).replaceAll("[\\p{Cntrl}]", "").trim();
        if (title.length() > 200) title = title.substring(0, 200);
        String cover = item.optString("cover_fallback", item.optString("cover", item.optString("cover_url", "")));
        if (cover.length() > 2048 || !(cover.startsWith("https://") || cover.startsWith("http://"))) cover = "";
        if (!cover.isEmpty()) {
            java.net.URI uri = new java.net.URI(cover);
            if (uri.getHost() == null || uri.getUserInfo() != null) cover = "";
        }
        return object("series_id", id, "id", id, "title", title, "cover", cover, "episode_count", Math.max(0, Math.min(100000, item.optInt("episode_count"))), "content_type", item.optString("content_type", "").substring(0, Math.min(32, item.optString("content_type", "").length())));
    }

    private void setPin(JSONObject value, String pin) throws Exception {
        String salt = randomText(16);
        value.put("salt", salt).put("pinHash", derive(pin, salt));
    }
    private String newRecovery(JSONObject value) throws Exception {
        byte[] bytes = new byte[16]; random.nextBytes(bytes);
        StringBuilder code = new StringBuilder();
        for (byte b : bytes) code.append(String.format(java.util.Locale.ROOT, "%02X", b & 255));
        String raw = code.toString();
        value.put("recoveryHash", digest(raw));
        return raw.substring(0, 8) + "-" + raw.substring(8, 16) + "-" + raw.substring(16, 24) + "-" + raw.substring(24);
    }
    private String derive(String pin, String salt) throws Exception {
        PBEKeySpec spec = new PBEKeySpec(pin.toCharArray(), Base64.decode(salt, Base64.NO_WRAP), ITERATIONS, 256);
        try { return Base64.encodeToString(SecretKeyFactory.getInstance("PBKDF2WithHmacSHA1").generateSecret(spec).getEncoded(), Base64.NO_WRAP); }
        finally { spec.clearPassword(); }
    }
    private String digest(String text) throws Exception {
        return Base64.encodeToString(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8)), Base64.NO_WRAP);
    }
    private String randomText(int size) {
        byte[] bytes = new byte[size]; random.nextBytes(bytes);
        return Base64.encodeToString(bytes, Base64.NO_WRAP);
    }
    private static boolean validPin(String pin) { return pin.matches("[0-9]{6}"); }
    private static boolean constant(String a, String b) {
        return MessageDigest.isEqual(a.getBytes(StandardCharsets.UTF_8), b.getBytes(StandardCharsets.UTF_8));
    }
    private JSONObject session(String recovery) throws Exception {
        token = randomText(32); touched = SystemClock.elapsedRealtime();
        JSONObject result = success().put("token", token);
        if (recovery != null) result.put("recoveryCode", recovery);
        return result;
    }
    private JSONObject success() { return object("ok", true, "data", status()); }
    private JSONObject failure(String error) { return object("ok", false, "error", error); }
    private static JSONObject object(Object... pairs) {
        JSONObject result = new JSONObject();
        try { for (int i = 0; i < pairs.length; i += 2) result.put((String) pairs[i], pairs[i + 1]); }
        catch (Exception e) { throw new IllegalStateException(e); }
        return result;
    }
}
