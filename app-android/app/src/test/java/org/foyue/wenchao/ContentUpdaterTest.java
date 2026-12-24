package org.foyue.wenchao;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import com.sun.net.httpserver.HttpServer;

import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** 用本机假站点走一遍增量更新，不需要手机，也不碰线上。 */
public class ContentUpdaterTest {

    @Rule public final TemporaryFolder tmp = new TemporaryFolder();

    private HttpServer server;
    private String site;
    private final Map<String, String> files = new HashMap<>();
    private File root;

    @Before public void start() throws Exception {
        root = tmp.newFolder("files");
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.createContext("/", ex -> {
            String body = files.get(ex.getRequestURI().getPath());
            byte[] b = body == null ? new byte[0] : body.getBytes("UTF-8");
            ex.sendResponseHeaders(body == null ? 404 : 200, b.length == 0 ? -1 : b.length);
            ex.getResponseBody().write(b);
            ex.close();
        });
        server.start();
        site = "http://127.0.0.1:" + server.getAddress().getPort();
    }

    @After public void stop() { server.stop(0); }

    private static JSONObject manifest(String generated, String books, String... idAndText) throws Exception {
        JSONObject arts = new JSONObject();
        for (int i = 0; i < idAndText.length; i += 2) arts.put(idAndText[i], hash(idAndText[i + 1]));
        return new JSONObject().put("version", generated).put("generated", generated)
                .put("books", hash(books)).put("articles", arts);
    }

    private static String hash(String s) throws Exception {
        return ContentUpdater.digest(s.getBytes("UTF-8"));
    }

    private ContentUpdater updater(final JSONObject bundled) {
        return new ContentUpdater(root, new ContentUpdater.BundledManifest() {
            @Override public InputStream open() throws IOException {
                return new ByteArrayInputStream(bundled.toString().getBytes("UTF-8"));
            }
        }, site);
    }

    private String overlay(String path) throws Exception {
        File f = new File(root, "content/" + path);
        return f.isFile() ? new String(Files.readAllBytes(f.toPath()), "UTF-8") : null;
    }

    private static List<String> paths(List<ContentUpdater.Item> items) {
        List<String> out = new ArrayList<>();
        for (ContentUpdater.Item i : items) out.add(i.path);
        java.util.Collections.sort(out);
        return out;
    }

    private JSONObject online() throws Exception {
        JSONObject m = manifest("2026-12-24T00:00:00Z", "[目录2]", "jx-001", "旧", "jx-002", "改过", "sbu-191", "新增");
        files.put("/app/content-manifest.json", m.toString());
        files.put("/data/books.json", "[目录2]");
        files.put("/data/articles/jx-002.json", "改过");
        files.put("/data/articles/sbu-191.json", "新增");
        return m;
    }

    private JSONObject shipped() throws Exception {
        return manifest("2026-08-31T00:00:00Z", "[目录1]", "jx-001", "旧", "jx-002", "原样");
    }

    /** 摘要算法要与 build_app_assets.py 的 sha() 一致，否则每篇都会被当成有改动。 */
    @Test public void digestMatchesBuildScript() throws Exception {
        assertEquals("a9993e364706", hash("abc"));
    }

    @Test public void downloadsChangedAndNewArticles() throws Exception {
        online();
        ContentUpdater u = updater(shipped());
        JSONObject remote = u.remoteManifest();
        List<ContentUpdater.Item> items = u.diff(u.localManifest(), remote);
        assertEquals(java.util.Arrays.asList(
                "data/articles/jx-002.json", "data/articles/sbu-191.json", "data/books.json"), paths(items));
        u.apply(items, remote, null);
        assertEquals("改过", overlay("data/articles/jx-002.json"));
        assertEquals("新增", overlay("data/articles/sbu-191.json"));
        assertEquals("[目录2]", overlay("data/books.json"));
        assertTrue("更新后应当没有剩余项", u.diff(u.localManifest(), remote).isEmpty());
        assertFalse(new File(root, "content-staging").exists());
    }

    /** 下到一半失败，或站点给的内容与清单对不上：正在用的内容不能动。 */
    @Test public void failedUpdateChangesNothing() throws Exception {
        online();
        files.put("/data/articles/sbu-191.json", "对不上的内容");
        ContentUpdater u = updater(shipped());
        JSONObject remote = u.remoteManifest();
        try {
            u.apply(u.diff(u.localManifest(), remote), remote, null);
            fail("摘要不符应当报错");
        } catch (IOException expected) { }
        assertEquals(null, overlay("data/articles/jx-002.json"));
        assertEquals("2026-08-31T00:00:00Z", u.localManifest().getString("version"));
    }

    /** 线上清单比安装包旧时，不能把新内容换回旧的。 */
    @Test public void olderSiteManifestIsIgnored() throws Exception {
        online();
        ContentUpdater u = updater(manifest("2026-12-25T00:00:00Z", "[目录3]", "jx-001", "更新过"));
        assertTrue(u.diff(u.localManifest(), u.remoteManifest()).isEmpty());
    }

    /** 旧版 APP 只认得清单里的 assets 才会去下 js；新版一概不理。 */
    @Test public void neverDownloadsCodeOrOddPaths() throws Exception {
        JSONObject m = online();
        m.put("assets", new JSONObject().put("js/app.js", "000000000000"));
        m.getJSONObject("articles").put("../../evil", "000000000000");
        ContentUpdater u = updater(shipped());
        for (String p : paths(u.diff(u.localManifest(), m))) {
            assertTrue(p, p.startsWith("data/") && !p.contains(".."));
        }
    }

    /** 装了新包：旧覆盖层必须清掉；同一版再开则保留。 */
    @Test public void upgradeClearsOldOverlayOnce() throws Exception {
        online();
        ContentUpdater u = updater(shipped());
        u.resetAfterUpgrade(12);
        JSONObject remote = u.remoteManifest();
        u.apply(u.diff(u.localManifest(), remote), remote, null);
        u.resetAfterUpgrade(12);
        assertEquals("改过", overlay("data/articles/jx-002.json"));
        u.resetAfterUpgrade(13);
        assertEquals(null, overlay("data/articles/jx-002.json"));
        assertEquals("2026-08-31T00:00:00Z", u.localManifest().getString("version"));
    }
}
