package org.foyue.wenchao;

import android.app.Activity;
import android.webkit.WebView;

/**
 * Google Play 版的桥：什么都不加。
 *
 * <p>应用本身只由 Play 更新，所以这里没有下载安装包的方法，清单里也没有
 * REQUEST_INSTALL_PACKAGES。经文勘误仍可在应用内增量更新——那只是数据。
 */
class ChannelBridge extends NativeBridge {
    ChannelBridge(Activity act, WebView web, ContentUpdater updater) {
        super(act, web, updater);
    }
}
