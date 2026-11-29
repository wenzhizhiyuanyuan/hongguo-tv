package rocks.aston.hongguotv;

import android.Manifest;
import android.app.Activity;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.*;
import android.content.pm.*;
import android.content.res.AssetManager;
import android.content.res.XmlResourceParser;
import android.net.Uri;
import android.os.*;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Base64;
import org.json.JSONObject;
import java.io.*;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.*;
import java.util.zip.*;

/** Bounded LAN ZIP transport. Host must authorize every request and inject a stable owner. */
public final class CustomLocalUpdate {
    public interface Authorization { boolean allowed(String owner); }
    private static final long LIMIT = 50L * 1024 * 1024, EXPANDED = 100L * 1024 * 1024;
    private static final long DAY = 24L * 60 * 60 * 1000;
    private static final String PREF = "HongguoLocalUpdate";
    private final Activity activity;
    private final Authorization authorization;
    private final File directory;
    private final ScheduledExecutorService cleaner = Executors.newSingleThreadScheduledExecutor();
    private volatile Task task;
    private static final class Task {
        String id, owner;
        volatile String state = "uploading", message = "正在上传 ZIP";
        long size, received;
        volatile long expanded;
        volatile boolean cancelled;
        File zip, apk;
    }
    public CustomLocalUpdate(Activity activity) { this(activity, owner -> false); }
    public CustomLocalUpdate(Activity activity, Authorization authorization) {
        this.activity = activity; this.authorization = authorization;
        directory = new File(activity.getFilesDir(), "local-updates");
        cleanupExpired(activity);
        cleaner.scheduleWithFixedDelay(() -> cleanupExpired(activity), 6, 6, TimeUnit.HOURS);
        JobScheduler scheduler = (JobScheduler) activity.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (scheduler != null) scheduler.schedule(new JobInfo.Builder(7043, new ComponentName(activity, CleanupService.class))
                .setPeriodic(6L * 60 * 60 * 1000).setPersisted(true).build());
    }
    public void close() { cleaner.shutdownNow(); Task t = task; if (t != null && !"installing".equals(t.state)) cancel(t); }
    public synchronized void revokeOwner(String owner) {
        Task t = task;
        if (t != null && t.owner.equals(owner) && !"installing".equals(t.state)) cancel(t);
    }
    public JSONObject command(JSONObject request) {
        Task current = null; boolean finishingWork = false;
        try {
            String action = request.getString("action");
            if ("updateStart".equals(action)) return start(request);
            synchronized (this) {
                current = task;
                if ("updateStatus".equals(action)) return status(current, request.optString("owner"));
                if (current == null || !current.id.equals(request.optString("id")) || !current.owner.equals(request.optString("owner")))
                    throw new IOException("上传会话已失效，请重新开始");
                if ("updateCancel".equals(action)) {
                    if ("installing".equals(current.state)) throw new IOException("已交给系统安装器，请在电视上取消安装");
                    cancel(current); return status(current, current.owner);
                }
                if ("updateChunk".equals(action)) {
                    if (!"uploading".equals(current.state) || current.cancelled) throw new IOException("上传已结束");
                    if (request.getLong("offset") != current.received) throw new IOException("上传分块顺序不正确，请重新上传");
                    String encoded = request.getString("data");
                    if (encoded.length() > 10924) throw new IOException("分块过大");
                    byte[] bytes = Base64.decode(encoded, Base64.NO_WRAP);
                    if (bytes.length == 0 || bytes.length > 8192 || current.received + bytes.length > current.size) throw new IOException("分块大小无效");
                    try (FileOutputStream out = new FileOutputStream(current.zip, true)) { out.write(bytes); }
                    current.received += bytes.length;
                    return status(current, current.owner);
                }
                if (!"updateFinish".equals(action)) throw new IOException("未知更新操作");
                if (!"uploading".equals(current.state) || current.received != current.size) throw new IOException("ZIP 尚未上传完整，或已提交");
                finishingWork = true; current.state = "verifying"; current.message = "正在解压并验证安装包";
            }
            // Deliberately outside the monitor so cancellation/status can run concurrently.
            extract(current);
            check(current);
            PackageInfo archive = verify(current.apk);
            savePublic(current);
            check(current);
            install(current, archive.versionCode);
            return status(current, current.owner);
        } catch (Exception error) {
            // A bad offset/action must not destroy an otherwise valid upload.
            if (finishingWork && current != null) {
                synchronized (this) {
                    removeArtifacts(activity); delete(current.zip); delete(current.apk);
                    current.message = error.getMessage();
                    current.state = current.cancelled ? "cancelled" : "error";
                }
            }
            return json(false, error.getMessage() == null ? "更新失败，请检查 ZIP 和存储空间" : error.getMessage());
        }
    }
    private synchronized JSONObject start(JSONObject request) throws Exception {
        String owner = request.optString("owner");
        if (owner.isEmpty()) throw new IOException("请先通过电视授权");
        Task previous = task;
        if (previous != null && "installing".equals(previous.state)) status(previous, previous.owner);
        if (previous != null && Arrays.asList("uploading", "verifying", "installing").contains(previous.state)) throw new IOException("已有更新任务，请先取消");
        if (activity.getSharedPreferences(PREF, 0).getBoolean("installing", false)) throw new IOException("系统安装尚未结束，请在电视上处理");
        long size = request.getLong("size");
        if (size <= 0 || size > LIMIT || !request.optString("name").toLowerCase(Locale.ROOT).endsWith(".zip")) throw new IOException("仅支持不超过 50 MiB 的 ZIP 文件");
        if (Build.VERSION.SDK_INT <= 28 && activity.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
            activity.runOnUiThread(() -> activity.requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, 7042));
            throw new IOException("请在电视上允许存储权限，然后重新上传");
        }
        if (Build.VERSION.SDK_INT >= 26 && !activity.getPackageManager().canRequestPackageInstalls()) {
            activity.runOnUiThread(() -> {
                try { activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + activity.getPackageName()))); }
                catch (Exception ignored) { }
            });
            throw new IOException("请在电视上允许此应用安装未知应用，然后重新上传");
        }
        removeArtifacts(activity);
        if (!directory.isDirectory() && !directory.mkdirs()) throw new IOException("无法创建更新目录");
        Task t = new Task(); t.id = UUID.randomUUID().toString(); t.owner = owner; t.size = size;
        t.zip = new File(directory, "local-" + t.id + ".zip"); t.apk = new File(directory, "local-" + t.id + ".apk");
        if (!t.zip.createNewFile()) throw new IOException("无法创建上传文件");
        task = t; return status(t, owner);
    }
    private void extract(Task t) throws Exception {
        try (ZipFile zip = new ZipFile(t.zip)) {
            Enumeration<? extends ZipEntry> entries = zip.entries(); ZipEntry apk = null;
            Set<String> names = new HashSet<>(); int count = 0;
            while (entries.hasMoreElements()) {
                check(t); ZipEntry entry = entries.nextElement(); String name = entry.getName();
                if (++count > 128 || name.length() > 512 || name.startsWith("/") || name.contains("\\") || name.contains(":")) throw new IOException("ZIP 路径无效");
                for (String part : name.split("/")) if ("..".equals(part) || ".".equals(part)) throw new IOException("ZIP 包含危险路径");
                if (!names.add(name.toLowerCase(Locale.ROOT))) throw new IOException("ZIP 包含重复文件");
                if (entry.isDirectory()) continue;
                if (!name.toLowerCase(Locale.ROOT).endsWith(".apk") || apk != null) throw new IOException("ZIP 必须且只能包含一个 APK 文件");
                if (entry.getSize() <= 0 || entry.getSize() > EXPANDED || entry.getCompressedSize() <= 0 || entry.getSize() / entry.getCompressedSize() > 100) throw new IOException("APK 解压大小或压缩比例超限");
                apk = entry;
            }
            if (apk == null) throw new IOException("ZIP 中没有 APK");
            CRC32 crc = new CRC32();
            try (InputStream in = zip.getInputStream(apk); FileOutputStream out = new FileOutputStream(t.apk)) {
                byte[] buffer = new byte[32768]; int n;
                while ((n = in.read(buffer)) != -1) {
                    check(t); t.expanded += n;
                    if (t.expanded > EXPANDED || t.expanded > apk.getSize()) throw new IOException("APK 解压超过上限");
                    out.write(buffer, 0, n); crc.update(buffer, 0, n);
                }
                out.getFD().sync();
            }
            if (t.expanded != apk.getSize() || crc.getValue() != apk.getCrc()) throw new IOException("ZIP 完整性校验失败");
        } finally { delete(t.zip); }
    }
    private PackageInfo verify(File apk) throws Exception {
        PackageManager pm = activity.getPackageManager();
        PackageInfo archive = pm.getPackageArchiveInfo(apk.getPath(), PackageManager.GET_SIGNATURES);
        PackageInfo installed = pm.getPackageInfo(activity.getPackageName(), PackageManager.GET_SIGNATURES);
        if (archive == null || archive.versionName == null || !UpdatePolicy.matchingArchive(installed.packageName, installed.versionCode,
                archive.packageName, archive.versionCode, archive.versionName, archive.versionCode, archive.versionName,
                hashes(installed.signatures), hashes(archive.signatures))) throw new IOException("APK 包名、签名或版本不匹配；仅允许更高版本");
        int minimum;
        if (Build.VERSION.SDK_INT >= 24) minimum = archive.applicationInfo.minSdkVersion;
        else {
            // API 23 has no public ApplicationInfo.minSdkVersion. Its AssetManager parser
            // resolves binary XML without loading any code from the untrusted archive.
            AssetManager assets = AssetManager.class.newInstance();
            try {
                int cookie = (Integer) AssetManager.class.getMethod("addAssetPath", String.class).invoke(assets, apk.getPath());
                if (cookie == 0) throw new IOException("无法读取 APK 清单");
                try (XmlResourceParser xml = assets.openXmlResourceParser(cookie, "AndroidManifest.xml")) {
                    minimum = 1; int event;
                    while ((event = xml.next()) != org.xmlpull.v1.XmlPullParser.END_DOCUMENT) {
                        if (event == org.xmlpull.v1.XmlPullParser.START_TAG && "uses-sdk".equals(xml.getName())) {
                            minimum = xml.getAttributeIntValue("http://schemas.android.com/apk/res/android", "minSdkVersion", Integer.MAX_VALUE); break;
                        }
                    }
                }
            } finally { assets.close(); }
        }
        if (minimum > Build.VERSION.SDK_INT) throw new IOException("APK 要求更高 Android 版本");
        return archive;
    }
    private static String[] hashes(Signature[] signatures) throws Exception {
        if (signatures == null) return new String[0]; String[] result = new String[signatures.length];
        for (int i = 0; i < signatures.length; i++) result[i] = UpdatePolicy.hex(MessageDigest.getInstance("SHA-256").digest(signatures[i].toByteArray()));
        return result;
    }
    private void savePublic(Task t) throws Exception {
        SharedPreferences prefs = activity.getSharedPreferences(PREF, 0);
        String name = "hongguo-local-" + t.id + ".apk";
        OutputStream stream;
        if (Build.VERSION.SDK_INT >= 29) {
            ContentValues values = new ContentValues(); values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
            values.put(MediaStore.MediaColumns.MIME_TYPE, "application/vnd.android.package-archive");
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/hongguoTV");
            values.put(MediaStore.MediaColumns.IS_PENDING, 1);
            Uri uri = activity.getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (uri == null) throw new IOException("无法保存到下载目录");
            prefs.edit().putString("publicUri", uri.toString()).putLong("created", System.currentTimeMillis())
                    .putLong("artifact:" + uri.toString(), System.currentTimeMillis()).commit();
            stream = activity.getContentResolver().openOutputStream(uri);
        } else {
            File downloads = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "hongguoTV");
            if (!downloads.isDirectory() && !downloads.mkdirs()) throw new IOException("无法写入下载目录");
            File file = new File(downloads, name);
            prefs.edit().putString("publicPath", file.getPath()).putLong("created", System.currentTimeMillis())
                    .putLong("artifact:" + file.getPath(), System.currentTimeMillis()).commit();
            stream = new FileOutputStream(file);
        }
        if (stream == null) throw new IOException("无法写入下载目录");
        try (OutputStream out = stream; InputStream in = new FileInputStream(t.apk)) {
            byte[] buffer = new byte[32768]; int n;
            while ((n = in.read(buffer)) != -1) { check(t); out.write(buffer, 0, n); }
        }
        if (Build.VERSION.SDK_INT >= 29) {
            ContentValues values = new ContentValues(); values.put(MediaStore.MediaColumns.IS_PENDING, 0);
            activity.getContentResolver().update(Uri.parse(prefs.getString("publicUri", "")), values, null, null);
        }
    }
    private void install(Task t, int version) throws Exception {
        PackageInstaller installer = activity.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(activity.getPackageName()); params.setSize(t.apk.length());
        if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_REQUIRED);
        int id = installer.createSession(params); boolean committed = false;
        try (PackageInstaller.Session session = installer.openSession(id)) {
            try (InputStream in = new FileInputStream(t.apk); OutputStream out = session.openWrite("base.apk", 0, t.apk.length())) {
                byte[] buffer = new byte[32768]; int n;
                while ((n = in.read(buffer)) != -1) { check(t); out.write(buffer, 0, n); }
                session.fsync(out);
            }
            synchronized (this) {
                check(t);
                activity.getSharedPreferences(PREF, 0).edit().putInt("target", version).putString("privatePath", t.apk.getPath()).putBoolean("installing", true).commit();
                Intent intent = new Intent(activity, ResultReceiver.class).setAction("rocks.aston.hongguotv.LOCAL_UPDATE_RESULT");
                int flags = PendingIntent.FLAG_UPDATE_CURRENT;
                if (Build.VERSION.SDK_INT >= 31) flags |= PendingIntent.FLAG_MUTABLE;
                session.commit(PendingIntent.getBroadcast(activity, id, intent, flags).getIntentSender());
                committed = true; t.state = "installing"; t.message = "已提交系统安装器，请在电视上完成系统确认";
            }
        } finally { if (!committed) installer.abandonSession(id); }
    }
    private synchronized void cancel(Task t) {
        t.cancelled = true;
        // The verifying worker owns open streams and cleans them when it observes cancellation.
        if ("uploading".equals(t.state)) { delete(t.zip); delete(t.apk); t.state = "cancelled"; t.message = "上传已取消"; }
    }
    private void check(Task t) throws IOException {
        if (t.cancelled) throw new IOException("更新已取消");
        if (authorization == null || !authorization.allowed(t.owner)) throw new IOException("更新授权已失效，请重新授权后上传");
    }
    private JSONObject status(Task t, String owner) throws Exception {
        JSONObject result = json(true, "");
        SharedPreferences prefs = activity.getSharedPreferences(PREF, 0);
        PackageInfo installed = activity.getPackageManager().getPackageInfo(activity.getPackageName(), 0);
        result.put("installedVersion", installed.versionName).put("installedVersionCode", installed.versionCode);
        if (t == null) return result.put("state", prefs.getBoolean("installing", false) ? "installing" : prefs.getString("result", "idle")).put("message", prefs.getString("message", ""));
        if (!t.owner.equals(owner)) return result.put("state", "idle");
        if ("installing".equals(t.state) && !prefs.getBoolean("installing", false)) { t.state = prefs.getString("result", "done"); t.message = prefs.getString("message", "安装已结束"); }
        return result.put("id", t.id).put("state", t.state).put("message", t.message).put("received", t.received).put("size", t.size).put("expanded", t.expanded);
    }
    private static JSONObject json(boolean ok, String error) {
        JSONObject value = new JSONObject(); try { value.put("ok", ok); if (!ok) value.put("error", error); } catch (Exception ignored) { } return value;
    }
    private static void delete(File file) { if (file != null) file.delete(); }
    private static synchronized void removeArtifacts(Context context) {
        SharedPreferences p = context.getSharedPreferences(PREF, 0);
        String uri = p.getString("publicUri", "");
        if (!uri.isEmpty()) removePublic(context, uri);
        String publicPath = p.getString("publicPath", ""); if (!publicPath.isEmpty()) removePublic(context, publicPath);
        String privatePath = p.getString("privatePath", ""); if (!privatePath.isEmpty()) delete(new File(privatePath));
        p.edit().remove("publicUri").remove("publicPath").remove("privatePath").remove("created").remove("target").putBoolean("installing", false).commit();
    }
    private static void removePublic(Context context, String location) {
        try {
            if (location.startsWith("content://")) context.getContentResolver().delete(Uri.parse(location), null, null);
            else { File file = new File(location); if (file.exists() && !file.delete()) return; }
            context.getSharedPreferences(PREF, 0).edit().remove("artifact:" + location).commit();
        } catch (Exception ignored) { /* Keep the owned artifact in the retry ledger. */ }
    }
    public static final class CleanupService extends JobService {
        @Override public boolean onStartJob(final JobParameters parameters) {
            new Thread(() -> { try { cleanupExpired(getApplicationContext()); } finally { jobFinished(parameters, false); } }, "local-update-cleanup").start();
            return true;
        }
        @Override public boolean onStopJob(JobParameters parameters) { return true; }
    }
    private static synchronized void cleanupExpired(Context context) {
        SharedPreferences p = context.getSharedPreferences(PREF, 0); long now = System.currentTimeMillis();
        boolean upgraded = false;
        try { upgraded = p.getInt("target", Integer.MAX_VALUE) <= context.getPackageManager().getPackageInfo(context.getPackageName(), 0).versionCode; } catch (Exception ignored) { }
        if (upgraded) p.edit().putString("result", "done").putString("message", "已确认新版本安装完成").commit();
        if (upgraded || now - p.getLong("created", now) > DAY) removeArtifacts(context);
        for (Map.Entry<String, ?> entry : p.getAll().entrySet()) {
            if (entry.getKey().startsWith("artifact:") && entry.getValue() instanceof Long && now - (Long) entry.getValue() > DAY)
                removePublic(context, entry.getKey().substring(9));
        }
        File dir = new File(context.getFilesDir(), "local-updates"); File[] files = dir.listFiles();
        if (files != null) for (File file : files) if (file.getName().startsWith("local-") && (upgraded || now - file.lastModified() > DAY)) delete(file);
    }
    public static final class ResultReceiver extends BroadcastReceiver {
        @Override public void onReceive(Context context, Intent intent) {
            if (!"rocks.aston.hongguotv.LOCAL_UPDATE_RESULT".equals(intent.getAction())) return;
            int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
            if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                try {
                    Intent confirmation = intent.getParcelableExtra(Intent.EXTRA_INTENT);
                    if (confirmation == null) throw new IOException("系统未提供安装确认界面");
                    context.startActivity(confirmation.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); return;
                } catch (Exception error) { status = PackageInstaller.STATUS_FAILURE; }
            }
            String message = status == PackageInstaller.STATUS_SUCCESS ? "安装完成" : UpdateInstallStatus.message(status, intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE), Build.VERSION.SDK_INT);
            context.getSharedPreferences(PREF, 0).edit().putString("result", status == PackageInstaller.STATUS_SUCCESS ? "done" : "error").putString("message", message).commit();
            removeArtifacts(context);
        }
    }
}
