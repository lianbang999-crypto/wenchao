package org.foyue.wenchao;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;

/**
 * 内容的增量更新。
 *
 * <p>经文勘误、白话修订这类改动，只涉及个别篇目（一篇 JSON 平均 8KB），
 * 没道理让人为此重下 20MB 的安装包。所以内容与外壳分两条线走：
 * 内容变了就在 APP 内补上，只有阅读器本身改版才换新包。
 *
 * <p>只更新经文数据，不更新 js/css。1.1.5 及之前连 js 也增量下发，有两个毛病：
 * index.html 不在其列，新 js 配旧页面可能对不上；而且应用能从商店之外换掉自己的代码，
 * Google Play 对此管得很严。阅读器代码从此一律随安装包走。
 *
 * <p>做法是「出厂内容 + 覆盖层」：APK 里的 assets 只读、永远是出厂那一版；
 * 下载到的新版篇目写进 filesDir/content/，由 {@link AppContentHandler} 优先取用。
 * 也就永远有一份完好的出厂内容垫底，更新写坏了删掉覆盖层即可复原。
 *
 * <p>所有网络调用都设了超时。这是有教训的：站点的 Service Worker 曾因为
 * fetch 没有超时，遇上「连得上但不回包」的网络就一直挂着，用户看到的就是打不开。
 *
 * <p>本类不碰 Android 的 API，单元测试可以直接在电脑上跑。
 */
class ContentUpdater {

    static final String SITE = "https://wenchao.foyue.org";

    static final String OVERLAY_DIR = "content";
    private static final String STAGING_DIR = "content-staging";
    /** 已撤回的 1.1.4 用过的目录，升级时一并清掉 */
    private static final String OLD_GENERATIONS_DIR = "content-generations";
    private static final String STATE_FILE = "content-state.json";
    private static final String APP_VERSION_FILE = "content-app-version";

    private static final int CONNECT_TIMEOUT = 10000;
    private static final int READ_TIMEOUT = 15000;
    /** 一次更新最多下这么多项，防止清单异常时无节制地拉 */
    private static final int MAX_FILES = 4000;

    /** 随包出厂的那份内容清单从哪里读（APP 里是 assets，测试里是内存） */
    interface BundledManifest {
        InputStream open() throws IOException;
    }

    interface Progress {
        void onProgress(int done, int total);
    }

    private final File root;
    private final File overlayDir;
    private final BundledManifest bundled;
    private final String site;

    ContentUpdater(File root, BundledManifest bundled, String site) {
        this.root = root;
        this.overlayDir = new File(root, OVERLAY_DIR);
        this.bundled = bundled;
        this.site = site;
    }

    /**
     * 装了新版安装包后，第一次打开先清掉旧覆盖层。必须在页面载入之前调用。
     *
     * <p>覆盖层优先于出厂内容。不清的话，用户在旧版里更新过一次，之后不论装多新的包，
     * 看到的仍是当时下载的旧经文和旧 js——新包等于白装。
     */
    void resetAfterUpgrade(int versionCode) {
        File stamp = new File(root, APP_VERSION_FILE);
        String now = String.valueOf(versionCode);
        try {
            if (stamp.isFile() && now.equals(readAll(new FileInputStream(stamp)).trim())) return;
        } catch (IOException ignored) {
            // 读不出就当版本变了，清一次无妨
        }
        deleteTree(new File(root, STATE_FILE));      // 先删状态：中途被杀也不会以为自己已是最新
        deleteTree(new File(root, STATE_FILE + ".bak"));
        deleteTree(overlayDir);
        deleteTree(new File(root, STAGING_DIR));
        deleteTree(new File(root, OLD_GENERATIONS_DIR));
        try {
            writeAtomic(stamp, now.getBytes("UTF-8"));
        } catch (IOException ignored) {
            // 记不下来，下次打开再清一遍而已
        }
    }

    /** 当前生效的内容清单：更新过就用状态文件，否则用随包出厂的那份。 */
    JSONObject localManifest() throws IOException, JSONException {
        File state = new File(root, STATE_FILE);
        if (state.isFile()) {
            try {
                return new JSONObject(readAll(new FileInputStream(state)));
            } catch (JSONException ignored) {
                // 状态文件坏了，退回出厂清单，下次更新会重新写好
            }
        }
        return new JSONObject(readAll(bundled.open()));
    }

    JSONObject remoteManifest() throws IOException, JSONException {
        return new JSONObject(new String(
                httpGetBytes(site + "/app/content-manifest-v2.json"), "UTF-8"));
    }

    /** 一份要下载的东西：站内相对路径，加上清单里登记的摘要。 */
    static final class Item {
        final String path;
        final String hash;

        Item(String path, String hash) {
            this.path = path;
            this.hash = hash;
        }
    }

    /**
     * 比出哪些要更新。新增的篇目（本地没有）与改过的篇目（摘要不同）都算。
     * 本地多出来的旧篇不动它，删内容属于罕见操作，不值得为它冒误删的风险。
     *
     * <p>线上清单若比本机的还旧（例如站点忘了重新生成清单），就当没有更新：
     * 照着旧清单去下，只会把新包里已经改好的内容换回旧的。
     */
    List<Item> diff(JSONObject local, JSONObject remote) {
        List<Item> out = new ArrayList<>();
        String lg = local.optString("generated", ""), rg = remote.optString("generated", "");
        if (!lg.isEmpty() && !rg.isEmpty() && rg.compareTo(lg) < 0) return out;

        JSONObject la = local.optJSONObject("articles"), ra = remote.optJSONObject("articles");
        if (ra != null) {
            for (Iterator<String> it = ra.keys(); it.hasNext() && out.size() < MAX_FILES; ) {
                String id = it.next();
                String rh = ra.optString(id, "");
                String lh = la == null ? "" : la.optString(id, "");
                String path = "data/articles/" + id + ".json";
                // 清单来自网络，不能拿它随便往哪写
                if (!rh.isEmpty() && !rh.equals(lh) && safeRelPath(path)) out.add(new Item(path, rh));
            }
        }
        // 目录排在最后：它要等它指向的篇目都到齐了才有意义
        String books = remote.optString("books", "");
        if (!books.isEmpty() && !books.equals(local.optString("books", ""))) {
            out.add(new Item("data/books.json", books));
        }
        return out;
    }

    /**
     * 下载并落盘。先全部下到暂存目录、逐份核对摘要，都对了才一起搬进覆盖层；
     * 中途失败就当这次更新没发生，正在用的内容一个字都不会动。
     */
    void apply(List<Item> items, JSONObject remote, Progress cb) throws IOException {
        File staging = new File(root, STAGING_DIR);
        deleteTree(staging);
        try {
            int done = 0;
            for (Item item : items) {
                byte[] b = httpGetBytes(site + "/" + item.path);
                if (!digest(b).equals(item.hash)) {
                    throw new IOException("内容与清单不符：" + item.path);
                }
                writeAtomic(new File(staging, item.path), b);
                if (cb != null) cb.onProgress(++done, items.size());
            }
            for (Item item : items) {
                moveInto(new File(staging, item.path), new File(overlayDir, item.path));
            }
            // 全搬完了才认账：状态文件一写，本地清单就等同线上
            writeAtomic(new File(root, STATE_FILE), remote.toString().getBytes("UTF-8"));
        } finally {
            deleteTree(staging);
        }
    }

    /** 只收 data/ 下的普通相对路径，挡住 ../ 之类越界写入。 */
    static boolean safeRelPath(String p) {
        return p != null && !p.contains("..")
                && p.matches("data/articles/[A-Za-z0-9_-]{1,80}\\.json|data/books\\.json");
    }

    // —— 底层工具 ——

    /** 与 scripts/build_app_assets.py 的 sha() 一致：SHA-1 十六进制的前 12 位。 */
    static String digest(byte[] data) throws IOException {
        try {
            byte[] d = MessageDigest.getInstance("SHA-1").digest(data);
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < 6; i++) {
                sb.append(Character.forDigit((d[i] >> 4) & 0xf, 16));
                sb.append(Character.forDigit(d[i] & 0xf, 16));
            }
            return sb.toString();
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IOException("缺少摘要算法");
        }
    }

    private static byte[] httpGetBytes(String url) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(CONNECT_TIMEOUT);
        c.setReadTimeout(READ_TIMEOUT);
        c.setRequestProperty("Accept-Encoding", "gzip");
        try {
            int code = c.getResponseCode();
            if (code != 200) throw new IOException("HTTP " + code + " " + url);
            InputStream in = c.getInputStream();
            if ("gzip".equalsIgnoreCase(c.getContentEncoding())) {
                in = new java.util.zip.GZIPInputStream(in);
            }
            return readAllBytes(in);
        } finally {
            c.disconnect();
        }
    }

    private static String readAll(InputStream in) throws IOException {
        return new String(readAllBytes(in), "UTF-8");
    }

    private static byte[] readAllBytes(InputStream in) throws IOException {
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toByteArray();
        } finally {
            try { in.close(); } catch (IOException ignored) { }
        }
    }

    private static void moveInto(File from, File to) throws IOException {
        File parent = to.getParentFile();
        if (parent != null && !parent.isDirectory() && !parent.mkdirs()) {
            throw new IOException("建不了目录：" + parent);
        }
        if (to.exists() && !to.delete()) throw new IOException("旧文件删不掉：" + to);
        if (!from.renameTo(to)) throw new IOException("改名失败：" + to);
    }

    /** 先写临时文件再改名：中途断电断网也不会留下半截文件被当成正文读走。 */
    private static void writeAtomic(File target, byte[] data) throws IOException {
        File parent = target.getParentFile();
        if (parent != null && !parent.isDirectory() && !parent.mkdirs()) {
            throw new IOException("建不了目录：" + parent);
        }
        File tmp = new File(target.getAbsolutePath() + ".tmp");
        FileOutputStream out = new FileOutputStream(tmp);
        try {
            out.write(data);
            out.flush();
            out.getFD().sync();
        } finally {
            out.close();
        }
        moveInto(tmp, target);
    }

    private static void deleteTree(File f) {
        File[] children = f.listFiles();
        if (children != null) for (File c : children) deleteTree(c);
        f.delete();
    }
}
