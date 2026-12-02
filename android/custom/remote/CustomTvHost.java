package rocks.aston.hongguotv;

import android.app.Activity;
import android.app.AlertDialog;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.os.Handler;
import android.os.Looper;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import com.google.zxing.BarcodeFormat;
import com.google.zxing.qrcode.QRCodeWriter;
import com.google.zxing.common.BitMatrix;
import org.json.JSONObject;
import org.json.JSONArray;
import org.json.JSONTokener;
import java.io.*;
import java.net.*;
import java.security.SecureRandom;
import java.util.*;
import java.util.concurrent.*;

/** Android-only, revocable LAN transport. No hongguo API or Core routes are exposed. */
public final class CustomTvHost {
    public interface Host { boolean trusted(); }
    private static final int MAX_BODY = 16384, MAX_ASSET = 102400;
    private static final Set<String> COMMANDS = new HashSet<>(Arrays.asList(
        "status", "detail", "detailPlay", "key", "navigate", "search", "browse", "filter", "more", "play", "episode", "previous",
        "next", "pause", "resume", "seek", "speed", "quality", "list", "account",
        "loginQr", "sendCode", "login", "cancelLogin", "favorite"));
    private final Activity activity;
    private final WebView webView;
    private final Host host;
    private final CustomChildStore child;
    private final CustomLocalUpdate updates;
    private final Handler main = new Handler(Looper.getMainLooper());
    private volatile Session session;
    private volatile boolean foreground, closed;
    private volatile String error = "请在电视上打开手机配对";
    private volatile AlertDialog dialog;
    private boolean restorePairingFocus;
    private int preferredPort = 47831;
    private final Runnable maintainConnection = new Runnable() {
        @Override public void run() {
            if (closed) return;
            if (foreground && host.trusted()) ensureSession();
            main.postDelayed(this, 3000);
        }
    };

    public CustomTvHost(Activity activity, WebView webView, Host host) {
        this.activity = activity; this.webView = webView; this.host = host; this.child = new CustomChildStore(activity);
        this.updates = new CustomLocalUpdate(activity, owner -> {
            Session current = session;
            return current != null && current.token.equals(owner) && !closed && foreground && host.trusted()
                && !current.stopped && current.addressAvailable()
                && (child.status().optBoolean("configured") ? child.permitted(current.updateParentToken, false) : current.updateApproved);
        });
        preferredPort = activity.getPreferences(0).getInt("custom_remote_port", 47831);
        webView.addJavascriptInterface(this, "HongguoCustomHost");
        main.post(maintainConnection);
    }

    /** Invoke on the UI thread after a trusted page finishes loading. */
    public void loaded() { revoke(); ensureSession(); }

    /** Keep the listener for this Activity session; background commands remain denied. */
    public void foreground(boolean value) {
        foreground = value;
        if (value) ensureSession();
        else child.revoke();
    }

    public void close() {
        closed = true; foreground = false; main.removeCallbacks(maintainConnection); revoke(); updates.close();
        webView.removeJavascriptInterface("HongguoCustomHost");
    }

    @JavascriptInterface public String connection() {
        final String[] result = { object("url", "", "error", "电视尚未就绪").toString() };
        final CountDownLatch done = new CountDownLatch(1);
        Runnable read = () -> {
            Session current = session;
            if (!closed && foreground && host.trusted()) {
                if (current != null && !current.addressAvailable()) { revoke(); current = null; }
                result[0] = current == null ? object("url", "", "error", error).toString()
                    : object("url", current.origin + "/" + current.token + "/", "error", "").toString();
            }
            done.countDown();
        };
        if (Looper.myLooper() == Looper.getMainLooper()) read.run();
        else {
            main.post(read);
            try { done.await(1000, TimeUnit.MILLISECONDS); }
            catch (InterruptedException e) { Thread.currentThread().interrupt(); }
        }
        return result[0];
    }

    private void ensureSession() {
        if (closed || !foreground || !host.trusted()) return;
        boolean showing = dialog != null && dialog.isShowing();
        if (session != null && (session.stopped || !session.addressAvailable())) revoke();
        if (session != null) return;
        try {
            session = new Session(privateAddress());
            session.start();
            error = "";
            if (showing) main.post(this::showPairing);
        } catch (Exception e) { error = "无法开启局域网遥控，请检查 Wi-Fi 连接"; }
    }

    @JavascriptInterface public void showPairing() { showPairing(false); }
    @JavascriptInterface public void showSearchPairing() { showPairing(true); }

    private void showPairing(boolean search) {
        main.post(() -> {
            if (closed || !foreground || !host.trusted()) return;
            ensureSession();
            if (dialog != null && dialog.isShowing()) return;
            Session current = session;
            webView.evaluateJavascript("window.HongguoCustomRuntime&&window.HongguoCustomRuntime.pairingOpened()", ignored -> {
            if (closed || !foreground || !host.trusted() || session != current) return;
            restorePairingFocus = true;
            AlertDialog.Builder builder = new AlertDialog.Builder(activity).setTitle(search ? "手机搜索" : "手机遥控");
            if (current == null) builder.setMessage(error);
            else builder.setView(pairingView(current.origin + "/" + current.token + (search ? "/search/" : "/")));
            dialog = builder
                .setPositiveButton("继续看电视", (d, which) -> {})
                .setNegativeButton("断开连接", (d, which) -> revoke()).create();
            final AlertDialog shown = dialog;
            shown.setOnDismissListener(d -> {
                boolean restore = restorePairingFocus;
                if (dialog == shown) dialog = null;
                if (closed || !foreground || !host.trusted()) return;
                webView.requestFocus();
                // Activity window-focus callbacks can run after dismissal. Restore the
                // DOM target after that native focus pass without navigating or playing.
                webView.postDelayed(() -> {
                    if (!closed && foreground && host.trusted() && dialog == null)
                        webView.evaluateJavascript("window.HongguoCustomRuntime&&window.HongguoCustomRuntime.pairingClosed(" + restore + ")", null);
                }, 100);
            });
            dialog.show();
            android.widget.Button continueButton = dialog.getButton(AlertDialog.BUTTON_POSITIVE);
            continueButton.setFocusableInTouchMode(true);
            continueButton.requestFocus();
            continueButton.post(() -> continueButton.requestFocus());
            });
        });
    }

    private LinearLayout pairingView(String url) {
        LinearLayout layout = new LinearLayout(activity);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setPadding(24, 16, 24, 16);
        layout.setGravity(android.view.Gravity.CENTER_HORIZONTAL);
        try {
            BitMatrix matrix = new QRCodeWriter().encode(url, BarcodeFormat.QR_CODE, 320, 320);
            int[] pixels = new int[320 * 320];
            for (int y = 0; y < 320; y++) for (int x = 0; x < 320; x++)
                pixels[y * 320 + x] = matrix.get(x, y) ? Color.BLACK : Color.WHITE;
            Bitmap bitmap = Bitmap.createBitmap(pixels, 320, 320, Bitmap.Config.ARGB_8888);
            ImageView qr = new ImageView(activity);
            qr.setImageBitmap(bitmap);
            qr.setContentDescription("使用手机扫码连接电视遥控");
            layout.addView(qr, new LinearLayout.LayoutParams(320, 320));
        } catch (Exception ignored) { /* The selectable URL remains a complete fallback. */ }
        TextView address = new TextView(activity);
        address.setText("手机与电视连接同一局域网，扫码或在浏览器打开：\n\n" + url
            + "\n\n本次使用期间保持连接；电视在后台时暂停遥控。");
        address.setTextIsSelectable(true);
        address.setPadding(0, 12, 0, 0);
        layout.addView(address);
        return layout;
    }

    private JSONObject sanitizeNavigation(JSONObject input) {
        JSONArray ranks = new JSONArray(); Set<String> seen = new HashSet<>();
        Set<String> allowed = new HashSet<>(Arrays.asList("favorites", "hot", "growth", "search", "follow", "recommend", "new", "premium", "reservation"));
        JSONArray values = input.optJSONArray("ranks");
        if (values != null) for (int i = 0; i < values.length(); i++) {
            String key = values.optString(i);
            if (allowed.contains(key) && seen.add(key)) ranks.put(key);
        }
        return object("independentRanks", Boolean.TRUE.equals(input.opt("independentRanks")),
            "numericNavigation", Boolean.TRUE.equals(input.opt("numericNavigation")), "ranks", ranks);
    }
    @JavascriptInterface public String applicationVersion() { return BuildConfig.VERSION_NAME; }

    @JavascriptInterface public String navigationPreferences() {
        try { return sanitizeNavigation(new JSONObject(activity.getPreferences(0).getString("custom_navigation", "{}"))).toString(); }
        catch (Exception ignored) { return sanitizeNavigation(new JSONObject()).toString(); }
    }
    @JavascriptInterface public void setNavigationPreferences(String json) {
        if (closed || !foreground || !host.trusted()) return;
        try { activity.getPreferences(0).edit().putString("custom_navigation", sanitizeNavigation(new JSONObject(json)).toString()).apply(); }
        catch (Exception ignored) { }
    }

    @JavascriptInterface public String childStatus() { return child.status().toString(); }
    @JavascriptInterface public boolean childAuthorized(String token) { return child.permitted(token, false); }
    @JavascriptInterface public boolean childPermit(String token, boolean touch) { return child.permitted(token, touch); }
    @JavascriptInterface public String childCommand(String json) {
        if (closed || !foreground || !host.trusted()) return object("ok", false, "error", "电视尚未就绪").toString();
        try {
            JSONObject command = new JSONObject(json);
            JSONObject result;
            if ("childEnd".equals(command.optString("action"))) { child.revoke(); result = object("ok", true, "data", child.status()); }
            else if ("childRemoveLocal".equals(command.optString("action"))) result = child.removeLocal(command.optJSONArray("ids"));
            else result = child.command(command);
            main.post(() -> webView.evaluateJavascript("window.HongguoCustomRuntime && window.HongguoCustomRuntime.childChanged()", null));
            return result.toString();
        } catch (Exception error) { return object("ok", false, "error", "儿童设置操作失败").toString(); }
    }

    @JavascriptInterface public void disconnect() { revoke(); }

    // The WebView checks again when the script actually runs, not just when queued.
    @JavascriptInterface public boolean authorized(String token, double deadline) {
        Session current = session;
        return !closed && foreground && current != null && current.token.equals(token)
            && !current.stopped && current.addressAvailable() && System.currentTimeMillis() < deadline;
    }

    private synchronized void revoke() {
        child.revoke();
        Session old = session; session = null;
        error = "连接已断开，请在电视上重新配对";
        if (old != null) { updates.revokeOwner(old.token); old.stop(); }
        final AlertDialog oldDialog = dialog;
        main.post(() -> {
            if (oldDialog != null) oldDialog.dismiss();
            if (dialog == oldDialog) dialog = null;
        });
    }

    private static InetAddress privateAddress() throws IOException {
        Enumeration<NetworkInterface> interfaces = NetworkInterface.getNetworkInterfaces();
        while (interfaces != null && interfaces.hasMoreElements()) {
            NetworkInterface network = interfaces.nextElement();
            if (!network.isUp() || network.isLoopback()) continue;
            Enumeration<InetAddress> addresses = network.getInetAddresses();
            while (addresses.hasMoreElements()) {
                InetAddress address = addresses.nextElement();
                if (address instanceof Inet4Address && address.isSiteLocalAddress()) return address;
            }
        }
        throw new IOException("No private IPv4 address");
    }

    private final class Session {
        final String token, origin, authority;
        final ServerSocket server;
        final Set<Socket> sockets = Collections.synchronizedSet(new HashSet<Socket>());
        final ThreadPoolExecutor workers = new ThreadPoolExecutor(2, 2, 0, TimeUnit.SECONDS,
            new ArrayBlockingQueue<Runnable>(8));
        volatile boolean stopped, updateApproved, updatePrompt;
        volatile String updateParentToken = "";
        long rateWindow; int rateCount;

        Session(InetAddress address) throws IOException {
            byte[] random = new byte[24]; new SecureRandom().nextBytes(random);
            StringBuilder hex = new StringBuilder();
            for (byte value : random) hex.append(String.format(Locale.US, "%02x", value & 255));
            token = hex.toString();
            ServerSocket candidate = new ServerSocket();
            candidate.setReuseAddress(true);
            try { candidate.bind(new InetSocketAddress(address, preferredPort), 8); }
            catch (BindException occupied) { candidate.close(); candidate = new ServerSocket(); candidate.setReuseAddress(true); candidate.bind(new InetSocketAddress(address, 0), 8); }
            preferredPort = candidate.getLocalPort();
            activity.getPreferences(0).edit().putInt("custom_remote_port", preferredPort).apply();
            server = candidate;
            authority = address.getHostAddress() + ":" + server.getLocalPort();
            origin = "http://" + authority;
        }

        void start() {
            Thread acceptor = new Thread(() -> {
                while (!stopped) {
                    try {
                        Socket socket = server.accept();
                        if (stopped) { socket.close(); break; }
                        socket.setSoTimeout(3000); sockets.add(socket);
                        try { workers.execute(() -> serve(socket)); }
                        catch (RejectedExecutionException e) { sockets.remove(socket); socket.close(); }
                    } catch (IOException e) { if (!stopped) stop(); }
                }
            }, "custom-tv-remote");
            acceptor.setDaemon(true); acceptor.start();
        }

        void stop() {
            stopped = true;
            try { server.close(); } catch (IOException ignored) {}
            synchronized (sockets) {
                for (Socket socket : sockets) try { socket.close(); } catch (IOException ignored) {}
                sockets.clear();
            }
            workers.shutdownNow();
        }

        boolean addressAvailable() {
            try {
                NetworkInterface network = NetworkInterface.getByInetAddress(server.getInetAddress());
                return network != null && network.isUp();
            } catch (SocketException e) { return false; }
        }

        synchronized boolean rateAllowed() {
            long now = android.os.SystemClock.elapsedRealtime();
            if (now - rateWindow >= 1000) { rateWindow = now; rateCount = 0; }
            return ++rateCount <= 20;
        }

        void serve(Socket socket) {
            try {
                if (session != this || !foreground || stopped) return;
                if (!addressAvailable()) { revoke(); return; }
                if (!rateAllowed()) { reply(socket, 429, "application/json", failure("操作过于频繁")); return; }
                InputStream input = new BufferedInputStream(socket.getInputStream());
                long until = System.currentTimeMillis() + 3000;
                String request = line(input, until);
                String[] parts = request.split(" ");
                if (parts.length != 3 || !"HTTP/1.1".equals(parts[2])) throw new IOException("Request");
                Map<String, String> headers = new HashMap<>();
                int size = request.length();
                for (int count = 0; ; count++) {
                    String header = line(input, until); size += header.length();
                    if (size > 8192 || count > 32) throw new IOException("Headers");
                    if (header.isEmpty()) break;
                    int colon = header.indexOf(':');
                    if (colon <= 0) throw new IOException("Header");
                    String key = header.substring(0, colon).toLowerCase(Locale.US);
                    if (headers.put(key, header.substring(colon + 1).trim()) != null) throw new IOException("Duplicate");
                }
                if (!authority.equals(headers.get("host")) || headers.containsKey("transfer-encoding")) {
                    reply(socket, 403, "application/json", failure("请求来源无效")); return;
                }
                String prefix = "/" + token + "/";
                if (!parts[1].startsWith(prefix)) { reply(socket, 403, "application/json", failure("配对已失效")); return; }
                String path = parts[1].substring(prefix.length());
                boolean searchSource = path.startsWith("search/");
                if (searchSource) path = path.substring("search/".length());
                if ("GET".equals(parts[0])) {
                    if (headers.containsKey("content-length") && !"0".equals(headers.get("content-length"))) throw new IOException("GET body");
                    if (path.isEmpty()) path = "index.html";
                    if (!Arrays.asList("index.html", "phone.js", "phone.css", "phone-child.js", "phone-update.js").contains(path)) {
                        reply(socket, 404, "application/json", failure("不存在")); return;
                    }
                    byte[] asset;
                    try (InputStream stream = activity.getAssets().open("custom/phone/" + path)) { asset = readAsset(stream); }
                    reply(socket, 200, path.endsWith(".js") ? "application/javascript" : path.endsWith(".css") ? "text/css" : "text/html", asset);
                } else if ("POST".equals(parts[0]) && "command".equals(path)) {
                    if (!origin.equals(headers.get("origin"))) { reply(socket, 403, "application/json", failure("请求来源无效")); return; }
                    String contentType = headers.get("content-type");
                    if (contentType == null || !"application/json".equals(contentType.split(";")[0].trim().toLowerCase(Locale.US))) throw new IOException("Content type");
                    int length = Integer.parseInt(headers.get("content-length"));
                    if (length <= 0 || length > MAX_BODY) throw new IOException("Body size");
                    byte[] body = new byte[length]; int offset = 0;
                    while (offset < length) {
                        if (System.currentTimeMillis() >= until) throw new IOException("Timeout");
                        int count = input.read(body, offset, length - offset);
                        if (count < 0) throw new EOFException(); offset += count;
                    }
                    JSONObject command = new JSONObject(new String(body, "UTF-8"));
                    command.put("source", searchSource ? "search" : "general");
                    if (!COMMANDS.contains(command.optString("action")) && !command.optString("action").startsWith("child") && !command.optString("action").startsWith("update")) { reply(socket, 400, "application/json", failure("不支持此操作")); return; }
                    reply(socket, 200, "application/json", dispatch(this, command));
                } else reply(socket, 405, "application/json", failure("不支持此请求"));
            } catch (Exception e) {
                try { reply(socket, 400, "application/json", failure("请求无效或连接已断开")); } catch (IOException ignored) {}
            } finally { sockets.remove(socket); try { socket.close(); } catch (IOException ignored) {} }
        }
    }

    private byte[] dispatch(Session current, JSONObject command) throws Exception {
        if (command.optString("action").startsWith("update")) {
            if (!authorized(current.token, System.currentTimeMillis() + 2500) || !host.trusted()) return failure("配对已失效");
            boolean configured = child.status().optBoolean("configured");
            boolean parent = child.authorized(command.optString("token"));
            if ("updateAuthorize".equals(command.optString("action"))) {
                if (configured) return object("ok", parent, "message", parent ? "已获家长授权" : "请先验证家长密码", "error", "请先验证家长密码").toString().getBytes("UTF-8");
                if (!current.updateApproved && !current.updatePrompt) {
                    current.updatePrompt = true;
                    main.post(() -> {
                        if (session != current || !foreground) { current.updatePrompt = false; return; }
                        AlertDialog confirmation = new AlertDialog.Builder(activity).setTitle("允许手机更新应用？")
                            .setMessage("允许本次配对的手机上传 ZIP 更新包；仍会校验 APK 签名和版本。")
                            .setPositiveButton("允许", (d, w) -> { if (session == current && foreground) current.updateApproved = true; })
                            .setNegativeButton("取消", (d, w) -> {}).create();
                        confirmation.setOnDismissListener(d -> current.updatePrompt = false); confirmation.show();
                        confirmation.getButton(AlertDialog.BUTTON_NEGATIVE).requestFocus();
                    });
                }
                return object("ok", true, "message", current.updateApproved ? "电视已授权" : "请在电视上确认本次更新授权").toString().getBytes("UTF-8");
            }
            if (configured ? !parent : !current.updateApproved) return failure("请先在家长管理验证密码，或申请电视更新授权");
            current.updateParentToken = command.optString("token");
            command.put("owner", current.token);
            return updates.command(command).toString().getBytes("UTF-8");
        }
        if (command.optString("action").startsWith("child") && !"childAdd".equals(command.optString("action"))) {
            if (!authorized(current.token, System.currentTimeMillis() + 2500) || !host.trusted()) return failure("配对已失效");
            JSONObject result;
            if ("childEnd".equals(command.optString("action"))) { child.revoke(); result = object("ok", true, "data", child.status()); }
            else result = child.command(command);
            main.post(() -> webView.evaluateJavascript("window.HongguoCustomRuntime && window.HongguoCustomRuntime.childChanged()", null));
            return result.toString().getBytes("UTF-8");
        }
        final long deadline = System.currentTimeMillis() + 2500;
        final CountDownLatch completed = new CountDownLatch(1);
        final String[] result = { null };
        main.post(() -> {
            if (!authorized(current.token, deadline) || !host.trusted()) { completed.countDown(); return; }
            String script = "(function(){if(!window.HongguoCustomHost.authorized("
                + JSONObject.quote(current.token) + "," + deadline + "))return null;"
                + "try{return JSON.stringify(window.HongguoCustomRuntime.dispatch("
                + command.toString().replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")
                + "));}catch(e){return null;}})()";
            webView.evaluateJavascript(script, value -> { result[0] = value; completed.countDown(); });
        });
        if (!completed.await(2500, TimeUnit.MILLISECONDS) || !authorized(current.token, deadline)) return failure("操作结果未知，请查看电视；请勿自动重试");
        Object value = result[0] == null ? null : new JSONTokener(result[0]).nextValue();
        if (!(value instanceof String)) return failure("电视尚未就绪");
        Object data = new JSONTokener((String) value).nextValue();
        if (!(data instanceof JSONObject) || !(((JSONObject) data).opt("ok") instanceof Boolean))
            return failure("电视返回了无效结果");
        if (((JSONObject) data).optBoolean("ok") &&
                ("play".equals(command.optString("action")) || "detailPlay".equals(command.optString("action")) || "resume".equals(command.optString("action")))) {
            main.post(() -> {
                if (session != current || !foreground || dialog == null) return;
                restorePairingFocus = false;
                dialog.dismiss();
            });
        }
        return data.toString().getBytes("UTF-8");
    }

    private static String line(InputStream input, long deadline) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        while (bytes.size() <= 2048 && System.currentTimeMillis() < deadline) {
            int value = input.read();
            if (value < 0) throw new EOFException();
            if (value == '\n') {
                byte[] line = bytes.toByteArray();
                if (line.length == 0 || line[line.length - 1] != '\r') throw new IOException("Line ending");
                return new String(line, 0, line.length - 1, "US-ASCII");
            }
            bytes.write(value);
        }
        throw new IOException("Header size or timeout");
    }

    private static byte[] readAsset(InputStream input) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream(); byte[] buffer = new byte[4096]; int count;
        while ((count = input.read(buffer)) != -1) {
            if (bytes.size() + count > MAX_ASSET) throw new IOException("Asset size");
            bytes.write(buffer, 0, count);
        }
        return bytes.toByteArray();
    }

    private static void reply(Socket socket, int status, String type, byte[] body) throws IOException {
        OutputStream output = socket.getOutputStream();
        String headers = "HTTP/1.1 " + status + " " + (status == 200 ? "OK" : "Error")
            + "\r\nContent-Type: " + type + "; charset=utf-8\r\nContent-Length: " + body.length
            + "\r\nConnection: close\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer"
            + "\r\nX-Content-Type-Options: nosniff\r\nX-Frame-Options: DENY"
            + "\r\nContent-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' https: http: data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'\r\n\r\n";
        output.write(headers.getBytes("US-ASCII")); output.write(body); output.flush();
    }

    private static JSONObject object(Object... pairs) {
        JSONObject result = new JSONObject();
        try { for (int i = 0; i < pairs.length; i += 2) result.put((String) pairs[i], pairs[i + 1]); }
        catch (org.json.JSONException e) { throw new IllegalArgumentException(e); }
        return result;
    }

    private static byte[] failure(String message) {
        try { return object("ok", false, "error", message).toString().getBytes("UTF-8"); }
        catch (UnsupportedEncodingException impossible) { throw new AssertionError(impossible); }
    }
}
