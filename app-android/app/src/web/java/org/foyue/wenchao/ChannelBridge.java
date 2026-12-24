package org.foyue.wenchao;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import androidx.core.content.FileProvider;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/** 官网下载版的桥：比共用部分多一件事——下载新版安装包并交给系统安装器。 */
class ChannelBridge extends NativeBridge {

    ChannelBridge(Activity act, WebView web, ContentUpdater updater) {
        super(act, web, updater);
    }

    /**
     * 外壳版本必须由服务端下发，不能让页面读本地 config.js——那份是随安装包出厂的，
     * 写着的正是自己的版本号，拿自己比自己永远为假，「检查更新」于是永远说已是最新
     * （1.1.2 之前就是这个毛病）。
     */
    @Override
    void addShellInfo(JSONObject result, JSONObject remoteManifest) throws Exception {
        JSONObject app = remoteManifest.optJSONObject("app");
        if (app == null) return;
        String url = app.optString("url", "");
        if (url.startsWith("/")) url = ContentUpdater.SITE + url;
        result.put("appVersion", app.optString("version", ""));
        result.put("appUrl", url);
    }

    /**
     * 下载新版安装包并唤起系统安装界面。
     * 安装本身由系统接管，成功与否这里管不着，只回报「有没有把包下下来、能不能拉起安装」。
     */
    @JavascriptInterface
    public void installApk(final String url, final String cbId) {
        pool.execute(new Runnable() {
            @Override public void run() {
                JSONObject r = new JSONObject();
                try {
                    // 只收自家站点的安装包：这个方法页面里的脚本都能调，不能给什么地址就下什么
                    if (url == null || !url.startsWith(ContentUpdater.SITE + "/")) {
                        put(r, "ok", false);
                        put(r, "error", "安装包地址不对");
                        callback(cbId, r);
                        return;
                    }
                    // Android 8 起装包要用户单独授权「安装未知应用」，先把人送到那一页
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                            && !act.getPackageManager().canRequestPackageInstalls()) {
                        act.startActivity(new Intent(
                                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                Uri.parse("package:" + act.getPackageName())));
                        put(r, "ok", false);
                        put(r, "error", "请先允许本应用安装应用，然后再点一次更新");
                        callback(cbId, r);
                        return;
                    }
                    File dir = new File(act.getCacheDir(), "apk");
                    if (!dir.isDirectory() && !dir.mkdirs()) throw new Exception("建不了下载目录");
                    File apk = new File(dir, "update.apk");
                    downloadTo(url, apk);

                    Uri uri = FileProvider.getUriForFile(
                            act, act.getPackageName() + ".fileprovider", apk);
                    Intent i = new Intent(Intent.ACTION_VIEW);
                    i.setDataAndType(uri, "application/vnd.android.package-archive");
                    i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                    act.startActivity(i);
                    put(r, "ok", true);
                } catch (Exception e) {
                    put(r, "ok", false);
                    put(r, "error", friendly(e));
                }
                callback(cbId, r);
            }
        });
    }

    private void downloadTo(String url, File target) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(60000);      // 安装包 20MB 上下，读超时给宽些
        try {
            int code = c.getResponseCode();
            if (code != 200) throw new Exception("下载失败 HTTP " + code);
            int total = c.getContentLength();
            InputStream in = c.getInputStream();
            FileOutputStream out = new FileOutputStream(target);
            try {
                byte[] buf = new byte[16384];
                int n, got = 0;
                while ((n = in.read(buf)) > 0) {
                    out.write(buf, 0, n);
                    got += n;
                    if (total > 0) evalJs("window.__wcProgress&&window.__wcProgress("
                            + got + "," + total + ")");
                }
                out.flush();
            } finally {
                try { out.close(); } catch (Exception ignored) { }
                try { in.close(); } catch (Exception ignored) { }
            }
        } finally {
            c.disconnect();
        }
    }
}
