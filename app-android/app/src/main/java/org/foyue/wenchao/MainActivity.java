package org.foyue.wenchao;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.TextView;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;

import androidx.annotation.RequiresApi;
import androidx.core.graphics.Insets;
import androidx.core.view.OnApplyWindowInsetsListener;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewCompat;

import java.io.IOException;
import java.io.InputStream;
import java.util.List;

/**
 * 离线阅读器主界面。
 *
 * <p>这里取代了原先的 TWA 外壳。TWA 本质是「委托 Chrome 打开一个网站」，
 * 架构上没法带本地内容——包里一篇经文都没有，每次打开都得联网现取，
 * 网络一波动就是白屏，而且全屏无地址栏，用户连刷新都点不着。
 * 改成自己的 WebView 后，全部内容随 APK 装进手机，网络只用于检查更新。
 *
 * <p>用 WebViewAssetLoader 把内容挂到 https://appassets.androidplatform.net 这个
 * 本地域下，而不是 file://——后者受同源策略限制，localStorage 与 fetch 都会失效，
 * 阅读设置存不住、篇目取不到。挂在 https 域下则与线上环境一致，站点代码不用改。
 */
public class MainActivity extends Activity {

    /** androidx 约定的本地域名，不会真的走网络 */
    private static final String DOMAIN = "appassets.androidplatform.net";

    /** app.js 会读 ?app= 记下外壳版本，供「我的」页比对是否有新版 */
    private static final String START_URL =
            "https://" + DOMAIN + "/index.html?app=" + BuildConfig.VERSION_NAME;

    /**
     * 阅读器入口是 &lt;script type="module"&gt;，模块脚本要 Chrome 61 才支持。
     * 低于此版本的内核解析不了，页面会静静地什么都不做——与其让人对着白屏，
     * 不如直说是系统组件太旧、该去哪儿更新。
     */
    private static final int MIN_WEBVIEW = 61;

    private WebView web;
    private View splash;
    private NativeBridge bridge;
    private FrameLayout root;
    private AppContentHandler content;
    private ContentUpdater updater;
    /** Android 13 起的返回手势回调；只在站内有上一页时才挂着 */
    private Object backCallback;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        updater = new ContentUpdater(getFilesDir(), new ContentUpdater.BundledManifest() {
            @Override public InputStream open() throws IOException {
                return getAssets().open("content-version.json");
            }
        }, ContentUpdater.SITE);
        updater.resetAfterUpgrade(BuildConfig.VERSION_CODE);   // 要赶在页面载入之前

        int wv = webViewMajorVersion();
        if (wv > 0 && wv < MIN_WEBVIEW) {
            setContentView(unsupportedView(wv));
            return;
        }

        root = new FrameLayout(this);
        applyBarColor(0xFFFCFAF6);                // 与启动屏同色，避免加载瞬间闪白
        keepClearOfSystemBars();

        web = new WebView(this);
        root.addView(web, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        splash = buildSplash();
        root.addView(splash, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        // 从「最近任务」回来时系统会把上次的意图再给一遍，那份早收过了
        boolean again = savedInstanceState != null
                || (getIntent().getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0;
        if (!again) incoming().save(getIntent());

        setContentView(root);
        configureWebView();
        web.loadUrl(START_URL);
    }

    /** 应用已经开着时，旧版交来的东西从这里进来。 */
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (incoming().save(intent) && web != null) {
            web.evaluateJavascript("window.__wcIncoming&&window.__wcIncoming()", null);
        }
    }

    private Incoming incoming() {
        return new Incoming(getFilesDir());
    }

    /**
     * Android 15 起（targetSdk 35 以上）系统强制全面屏：窗口铺到状态栏与导航栏底下，
     * 不自己让出位置，顶栏就会和时间、电量叠在一起，输入框也会被键盘盖住。
     * 更早的系统仍由系统自己留白，这里不插手。
     */
    private void keepClearOfSystemBars() {
        if (Build.VERSION.SDK_INT < 35) return;
        ViewCompat.setOnApplyWindowInsetsListener(root, new OnApplyWindowInsetsListener() {
            @Override
            public WindowInsetsCompat onApplyWindowInsets(View v, WindowInsetsCompat insets) {
                Insets i = insets.getInsets(WindowInsetsCompat.Type.systemBars()
                        | WindowInsetsCompat.Type.displayCutout()
                        | WindowInsetsCompat.Type.ime());
                v.setPadding(i.left, i.top, i.right, i.bottom);
                return WindowInsetsCompat.CONSUMED;
            }
        });
    }

    /** 状态栏、导航栏与页面底色一致，图标深浅随底色走（浅底配深色图标，否则看不见）。 */
    @SuppressWarnings("deprecation")
    void applyBarColor(int color) {
        if (root == null) return;
        root.setBackgroundColor(color);
        if (Build.VERSION.SDK_INT < 35) {
            // Android 8 以前导航栏图标恒为白色，保持系统原样；状态栏图标则是 Android 6 起可调
            if (Build.VERSION.SDK_INT >= 23) getWindow().setStatusBarColor(color);
            if (Build.VERSION.SDK_INT >= 26) getWindow().setNavigationBarColor(color);
        }
        boolean light = Color.red(color) * 0.299 + Color.green(color) * 0.587
                + Color.blue(color) * 0.114 > 140;
        WindowInsetsControllerCompat c =
                WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        c.setAppearanceLightStatusBars(light);
        c.setAppearanceLightNavigationBars(light);
    }

    private void configureWebView() {
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);             // 阅读设置、书签、AI 会话都存在 localStorage
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);              // 内容一律经 AssetLoader 取，不开 file 通道
        s.setAllowContentAccess(false);
        s.setSupportZoom(false);                  // 字号由阅读器自己的设置控制，双指缩放会打架
        s.setBuiltInZoomControls(false);
        s.setMediaPlaybackRequiresUserGesture(false);   // 朗读功能要能自动起播
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            // 内容全在本地 https 域，用不到混合内容；显式关掉更安全
            s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        }

        content = new AppContentHandler(this);
        final WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                .setDomain(DOMAIN)
                .addPathHandler("/", content)
                .build();

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                return loader.shouldInterceptRequest(req.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                return handleExternal(req.getUrl());
            }

            @SuppressWarnings("deprecation")
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return handleExternal(Uri.parse(url));
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                hideSplash();
                syncBackCallback();
            }

            @Override
            public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
                syncBackCallback();      // 站内翻篇走 pushState，不触发 onPageFinished，要靠这里
            }
        });

        /* 不装 WebChromeClient 的话，页面里的 alert / confirm / prompt 会被默默丢弃——
           不报错、不显示，代码看着执行了却什么也没发生。用默认实现即可让它们正常弹出。 */
        web.setWebChromeClient(new WebChromeClient());

        bridge = new NativeBridge(this, web, updater);
        web.addJavascriptInterface(bridge, NativeBridge.NAME);
    }

    /**
     * 站外地址交给系统浏览器，别在阅读器里打开。
     * 判据是域名：本地域内的一切属于 APP 自身，其余（返回主站、维基、百度百科等）都往外送。
     */
    private boolean handleExternal(Uri uri) {
        if (uri == null) return false;
        if (DOMAIN.equals(uri.getHost())) return false;     // 自家地址，照常在 WebView 里走
        String inside = content == null ? null : insidePath(uri);
        if (inside != null) {
            web.loadUrl("https://" + DOMAIN + inside);
            return true;
        }
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri));
        } catch (Exception ignored) {
            // 没有可处理的应用就什么都不做，总好过崩掉
        }
        return true;
    }

    /**
     * 问文钞的「阅读原文」给的是官网网址。那一篇就在包里，跳去浏览器反而要联网，
     * 故官网的篇目页一律改在本机打开；包里没有的（或不是篇目页的）照旧送去浏览器。
     */
    private String insidePath(Uri uri) {
        if (!"wenchao.foyue.org".equals(uri.getHost())) return null;
        List<String> seg = uri.getPathSegments();
        if (seg.size() != 2 || !"a".equals(seg.get(0))) return null;
        String id = seg.get(1);
        if (!id.matches("[A-Za-z0-9-]+") || !content.has("data/articles/" + id + ".json")) return null;
        return "/a/" + id + "/";
    }

    private void hideSplash() {
        if (splash == null) return;
        final View s = splash;
        splash = null;
        s.animate().alpha(0f).setDuration(300).withEndAction(new Runnable() {
            @Override public void run() {
                if (s.getParent() instanceof ViewGroup) ((ViewGroup) s.getParent()).removeView(s);
            }
        }).start();
    }

    private View buildSplash() {
        FrameLayout f = new FrameLayout(this);
        f.setBackgroundColor(0xFFFCFAF6);
        ImageView iv = new ImageView(this);
        iv.setImageResource(R.drawable.splash);
        iv.setScaleType(ImageView.ScaleType.CENTER_INSIDE);
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.gravity = Gravity.CENTER;
        f.addView(iv, lp);
        return f;
    }

    /** 系统 WebView 主版本号；取不到返回 -1（取不到时不拦，让它试着跑）。 */
    private int webViewMajorVersion() {
        try {
            PackageInfo info = WebViewCompat.getCurrentWebViewPackage(this);
            if (info == null || info.versionName == null) return -1;
            String major = info.versionName.split("\\.")[0];
            return Integer.parseInt(major);
        } catch (Exception e) {
            return -1;
        }
    }

    /** 内核过旧时的说明页。用原生控件而非 HTML——这种时候 WebView 本身就不可信。 */
    private View unsupportedView(int ver) {
        TextView t = new TextView(this);
        t.setText("很抱歉，本机的「Android System WebView」系统组件版本过旧（"
                + ver + " 版），无法运行阅读器。\n\n"
                + "请到手机的应用商店搜索「Android System WebView」或「Chrome」并更新，"
                + "之后重新打开本应用即可。\n\n"
                + "也可以直接用手机浏览器访问：\nwenchao.foyue.org");
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        t.setLineSpacing(0f, 1.5f);
        t.setTextColor(Color.parseColor("#171310"));
        t.setBackgroundColor(Color.parseColor("#FCFAF6"));
        int pad = (int) TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP, 24, getResources().getDisplayMetrics());
        t.setPadding(pad, pad * 3, pad, pad);
        return t;
    }

    /**
     * Android 16 起（targetSdk 36）系统不再调用 onBackPressed，返回手势要靠回调来接。
     * 站内有上一页时挂上回调、退回上一页；到了首页就摘掉，交还系统去退出应用。
     */
    private void syncBackCallback() {
        if (Build.VERSION.SDK_INT < 33 || web == null) return;
        Api33.sync(this, web.canGoBack());
    }

    /** 新系统才有的类单独放一处，旧机器载入 MainActivity 时才不会去找它们。 */
    @RequiresApi(33)
    private static final class Api33 {
        static void sync(final MainActivity a, boolean canGoBack) {
            if (canGoBack == (a.backCallback != null)) return;
            OnBackInvokedDispatcher d = a.getOnBackInvokedDispatcher();
            if (canGoBack) {
                OnBackInvokedCallback cb = new OnBackInvokedCallback() {
                    @Override public void onBackInvoked() {
                        if (a.web != null && a.web.canGoBack()) a.web.goBack();
                    }
                };
                d.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, cb);
                a.backCallback = cb;
            } else {
                d.unregisterOnBackInvokedCallback((OnBackInvokedCallback) a.backCallback);
                a.backCallback = null;
            }
        }
    }

    /** Android 12 及以下仍走这里。 */
    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        if (bridge != null) { bridge.shutdown(); bridge = null; }   // 释放朗读引擎与后台线程
        if (web != null) {
            web.removeJavascriptInterface(NativeBridge.NAME);
            ViewGroup parent = (ViewGroup) web.getParent();
            if (parent != null) parent.removeView(web);
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}
