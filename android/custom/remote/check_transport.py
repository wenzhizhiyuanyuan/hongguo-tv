#!/usr/bin/env python3
"""Small JVM transport check using Android UI stubs and an existing org.json jar.
Usage: python3 check_transport.py /path/to/json.jar /path/to/zxing-core.jar
No files or dependencies are installed into the Android project.
Child-mode and update policies are stubbed; this checks transport only.
"""
import pathlib
import subprocess
import sys
import tempfile

STUBS = {
    "rocks/aston/hongguotv/BuildConfig.java": 'package rocks.aston.hongguotv; public class BuildConfig { public static final String VERSION_NAME="0.0.0"; }',
    'android/content/SharedPreferences.java': 'package android.content; public class SharedPreferences {public int getInt(String key,int fallback){return fallback;} public String getString(String key,String fallback){return fallback;} public Editor edit(){return new Editor();} public static class Editor {public Editor putInt(String key,int value){return this;} public Editor putString(String key,String value){return this;} public void apply(){}}}',
    'android/graphics/Bitmap.java': 'package android.graphics; public class Bitmap {public enum Config{ARGB_8888} public static Bitmap createBitmap(int[] p,int w,int h,Config c){return new Bitmap();}}',
    'android/graphics/Color.java': 'package android.graphics; public class Color {public static final int BLACK=0xff000000, WHITE=0xffffffff;}',
    'android/view/Gravity.java': 'package android.view; public class Gravity {public static final int CENTER_HORIZONTAL=1;}',
    'android/widget/LinearLayout.java': 'package android.widget; public class LinearLayout {public static final int VERTICAL=1; public LinearLayout(android.app.Activity a){} public void setOrientation(int i){} public void setPadding(int a,int b,int c,int d){} public void setGravity(int i){} public void addView(Object v){} public void addView(Object v,LayoutParams p){} public static class LayoutParams {public LayoutParams(int w,int h){}}}',
    'android/widget/ImageView.java': 'package android.widget; public class ImageView {public ImageView(android.app.Activity a){} public void setImageBitmap(android.graphics.Bitmap b){} public void setContentDescription(String s){}}',
    'android/widget/TextView.java': 'package android.widget; public class TextView {public TextView(android.app.Activity a){} public void setText(String s){} public void setTextIsSelectable(boolean b){} public void setPadding(int a,int b,int c,int d){}}',

    'android/app/Activity.java': '''package android.app; public class Activity { public android.content.SharedPreferences getPreferences(int mode){return new android.content.SharedPreferences();} public android.content.res.AssetManager getAssets(){return new android.content.res.AssetManager();} }''',
    'android/content/res/AssetManager.java': '''package android.content.res; public class AssetManager {public java.io.InputStream open(String name){return new java.io.ByteArrayInputStream("phone asset".getBytes());}}''',
    'android/content/DialogInterface.java': '''package android.content; public interface DialogInterface {interface OnClickListener {void onClick(DialogInterface d,int which);} interface OnDismissListener {void onDismiss(DialogInterface d);}}''',
    'android/app/AlertDialog.java': '''package android.app; public class AlertDialog {public static final int BUTTON_POSITIVE=-1, BUTTON_NEGATIVE=-2; public android.widget.Button getButton(int which){return new android.widget.Button();} public void setOnDismissListener(android.content.DialogInterface.OnDismissListener l){} public boolean isShowing(){return false;} public void dismiss(){} public void show(){} public static class Builder {public Builder(Activity a){} public Builder setView(Object v){return this;} public Builder setTitle(String s){return this;} public Builder setMessage(String s){return this;} public Builder setPositiveButton(String s,android.content.DialogInterface.OnClickListener l){return this;} public Builder setNegativeButton(String s,android.content.DialogInterface.OnClickListener l){return this;} public AlertDialog create(){return new AlertDialog();}}}''',
    'android/os/Looper.java': '''package android.os; public class Looper {static final Looper MAIN=new Looper(); public static Looper myLooper(){return MAIN;} public static Looper getMainLooper(){return MAIN;}}''',
    'android/os/Handler.java': '''package android.os; public class Handler {public static volatile boolean hold; public static volatile Runnable pending; public Handler(Looper l){} public void removeCallbacks(Runnable r){} public boolean postDelayed(Runnable r,long delay){return true;} public boolean post(Runnable r){if(hold)pending=r;else r.run();return true;}}''',
    'android/os/SystemClock.java': '''package android.os; public class SystemClock {public static long elapsedRealtime(){return System.nanoTime()/1000000;}}''',
    'android/webkit/JavascriptInterface.java': '''package android.webkit; public @interface JavascriptInterface {}''',
    'android/webkit/ValueCallback.java': '''package android.webkit; public interface ValueCallback<T>{void onReceiveValue(T value);}''',
    'android/webkit/WebView.java': '''package android.webkit; public class WebView {public boolean requestFocus(){return true;} public boolean postDelayed(Runnable r,long delay){r.run();return true;} public int calls; public String result="{\\\"ok\\\":true,\\\"data\\\":{\\\"page\\\":\\\"home\\\"}}"; public void addJavascriptInterface(Object o,String n){} public void removeJavascriptInterface(String n){} public void evaluateJavascript(String s,ValueCallback<String> callback){calls++;if(callback!=null)callback.onReceiveValue(org.json.JSONObject.quote(result));}}''',
    'android/widget/Button.java': 'package android.widget; public class Button {public boolean requestFocus(){return true;} public void setFocusableInTouchMode(boolean b){} public boolean post(Runnable r){r.run();return true;}}',
    'rocks/aston/hongguotv/CustomChildStore.java': '''package rocks.aston.hongguotv; public class CustomChildStore {
        public CustomChildStore(android.app.Activity activity){}
        public org.json.JSONObject status(){return new org.json.JSONObject().put("configured",false).put("enabled",false);}
        public boolean authorized(String token){return false;}
        public boolean permitted(String token,boolean touch){return false;}
        public void revoke(){}
        public org.json.JSONObject command(org.json.JSONObject request){throw new UnsupportedOperationException("Policy not covered by transport check");}
    }''',
    'rocks/aston/hongguotv/CustomLocalUpdate.java': '''package rocks.aston.hongguotv; public class CustomLocalUpdate {
        public interface Authorization {boolean allowed(String owner);}
        public CustomLocalUpdate(android.app.Activity activity,Authorization authorization){}
        public void close(){}
        public void revokeOwner(String owner){}
        public org.json.JSONObject command(org.json.JSONObject request){throw new UnsupportedOperationException("Policy not covered by transport check");}
    }''',
    'rocks/aston/hongguotv/TransportCheck.java': r'''package rocks.aston.hongguotv;
import java.io.*; import java.net.*; import java.lang.reflect.*; import org.json.*;
public class TransportCheck {
 static void check(boolean b,String message){if(!b)throw new AssertionError(message);}
 static Object get(Object target,String name)throws Exception {Field f=target.getClass().getDeclaredField(name); f.setAccessible(true);return f.get(target);}
 static String send(int port,String method,String path,String origin,String host,String body)throws Exception {
  try(Socket socket=new Socket("127.0.0.1",port)){
   socket.setSoTimeout(5000);
   String request=method+" "+path+" HTTP/1.1\r\nHost: "+host+"\r\n";
   if(origin!=null)request+="Origin: "+origin+"\r\n";
   if(body!=null)request+="Content-Type: application/json\r\nContent-Length: "+body.getBytes("UTF-8").length+"\r\n";
   socket.getOutputStream().write((request+"\r\n"+(body==null?"":body)).getBytes("UTF-8"));
   ByteArrayOutputStream result=new ByteArrayOutputStream();byte[] buffer=new byte[1024];int n;
   while((n=socket.getInputStream().read(buffer))!=-1)result.write(buffer,0,n);
   return result.toString("UTF-8");
  }
 }
 static JSONObject body(String response)throws Exception{return new JSONObject(response.substring(response.indexOf("\r\n\r\n")+4));}
 public static void main(String[] args)throws Exception {
  android.webkit.WebView view=new android.webkit.WebView();
  CustomTvHost host=new CustomTvHost(new android.app.Activity(),view,()->true);host.foreground(true);host.disconnect();
  Class<?> cls=Class.forName("rocks.aston.hongguotv.CustomTvHost$Session");
  Constructor<?> constructor=cls.getDeclaredConstructors()[0];constructor.setAccessible(true);
  Object session=constructor.newInstance(host,InetAddress.getByName("127.0.0.1"));
  Field field=CustomTvHost.class.getDeclaredField("session");field.setAccessible(true);field.set(host,session);
  Method start=cls.getDeclaredMethod("start");start.setAccessible(true);start.invoke(session);
  int port=((ServerSocket)get(session,"server")).getLocalPort();
  String authority="127.0.0.1:"+port, origin="http://"+authority, token=(String)get(session,"token"), path="/"+token+"/";
  try {
   check(send(port,"GET",path,null,authority,null).startsWith("HTTP/1.1 200"),"Paired GET");
   check(send(port,"GET","/wrong/",null,authority,null).startsWith("HTTP/1.1 403"),"Invalid token");
   check(send(port,"GET",path,null,"attacker.example",null).startsWith("HTTP/1.1 403"),"Invalid Host");
   String command="{\"action\":\"status\"}";
   check(send(port,"POST",path+"command",null,authority,command).startsWith("HTTP/1.1 403"),"Missing Origin");
   check(send(port,"POST",path+"command","https://evil.example",authority,command).startsWith("HTTP/1.1 403"),"Invalid Origin");
   check(send(port,"POST",path+"command",origin,authority,"{\"action\":\"arbitrary\"}").startsWith("HTTP/1.1 400"),"Command whitelist");
   JSONObject success=body(send(port,"POST",path+"command",origin,authority,command));
   check(success.getBoolean("ok")&&success.getJSONObject("data").getString("page").equals("home"),"Preserve success envelope");
   view.result="{\"ok\":false,\"error\":\"rejected\"}";
   JSONObject rejected=body(send(port,"POST",path+"command",origin,authority,command));
   check(!rejected.getBoolean("ok")&&rejected.getString("error").equals("rejected"),"Preserve rejection envelope");
   check(!host.authorized(token,System.currentTimeMillis()-1),"Expired execution deadline");
   int calls=view.calls;android.os.Handler.hold=true;
   check(!body(send(port,"POST",path+"command",origin,authority,command)).getBoolean("ok"),"Queued command times out");
   android.os.Handler.hold=false;android.os.Handler.pending.run();
   check(view.calls==calls,"Expired queued command must not execute");
   host.foreground(false);
   check(!host.authorized(token,System.currentTimeMillis()+1000),"Background denies commands");
   check(new JSONObject(host.connection()).getString("url").isEmpty(),"Background hides connection");
   boolean closed=false;try(Socket s=new Socket("127.0.0.1",port)){}catch(IOException expected){closed=true;}
   check(!closed,"Background retains listener");
   host.foreground(true);check(host.authorized(token,System.currentTimeMillis()+1000),"Resume reuses pairing");
   System.out.println("PASS: pairing, Host/Origin, whitelist, result envelopes, deadline, queued cancellation, foreground revocation");
  } finally {android.os.Handler.hold=false;host.close();}
 }
}'''
}

if len(sys.argv) != 3 or not all(pathlib.Path(p).is_file() for p in sys.argv[1:]):
    sys.exit('Pass existing org.json and ZXing core jars as arguments.')
jar = ':'.join(str(pathlib.Path(p).resolve()) for p in sys.argv[1:])
with tempfile.TemporaryDirectory(prefix='hongguo-transport-check-') as directory:
    root = pathlib.Path(directory)
    sources = []
    for name, content in STUBS.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content)
        sources.append(str(path))
    sources.append(str(pathlib.Path(__file__).with_name('CustomTvHost.java').resolve()))
    subprocess.run(['javac', '-source', '8', '-target', '8', '-Xlint:-options', '-cp', jar, '-d', directory, *sources], check=True)
    subprocess.run(['java', '-cp', directory + ':' + jar, 'rocks.aston.hongguotv.TransportCheck'], check=True)
