package org.foyue.wenchao;

import android.content.Intent;

import org.json.JSONArray;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 旧版应用交来的收藏、划线、进度，先原样存成文件，等读者在页面上点头才并进去。
 *
 * <p>存成文件是怕半路断掉：读者还没点「搬进来」就关了应用，下次打开仍看得到。
 * 这里不看内容，只管形状与大小；内容由页面核对校验码后再用。
 */
final class Incoming {

    private static final Pattern LINK = Pattern.compile(
            "foyue-wenchao://move/1\\?b=([a-z0-9]{1,12})&n=(\\d{1,3})&of=\\d{1,3}&c=[a-z0-9]{1,8}&d=[A-Za-z0-9_-]+");
    /** 旧版一份最多约 24 万字，放宽到两倍；谁都能发意图过来，不能来者不拒 */
    private static final int MAX_LENGTH = 480000;
    private static final int MAX_FILES = 60;

    private final File dir;

    Incoming(File filesDir) {
        dir = new File(filesDir, "incoming");
    }

    boolean save(Intent intent) {
        return intent != null && Intent.ACTION_VIEW.equals(intent.getAction())
                && save(intent.getDataString());
    }

    boolean save(String link) {
        if (link == null || link.length() > MAX_LENGTH) return false;
        Matcher m = LINK.matcher(link);
        if (!m.matches()) return false;
        if (!dir.isDirectory() && !dir.mkdirs()) return false;
        if (names().length >= MAX_FILES) return false;
        File part = new File(dir, m.group(1) + "." + m.group(2));
        File tmp = new File(dir.getParentFile(), "incoming.tmp");
        try {
            FileOutputStream out = new FileOutputStream(tmp);
            try {
                out.write(link.getBytes("US-ASCII"));
                out.getFD().sync();
            } finally {
                out.close();
            }
            return tmp.renameTo(part);
        } catch (Exception e) {
            return false;
        }
    }

    JSONArray all() {
        JSONArray list = new JSONArray();
        for (String name : names()) {
            try {
                FileInputStream in = new FileInputStream(new File(dir, name));
                try {
                    ByteArrayOutputStream buf = new ByteArrayOutputStream();
                    byte[] b = new byte[16384];
                    int n;
                    while ((n = in.read(b)) > 0) buf.write(b, 0, n);
                    list.put(buf.toString("US-ASCII"));
                } finally {
                    in.close();
                }
            } catch (Exception ignored) {
                // 这一份读不出来就当没收到，读者可以再搬一次
            }
        }
        return list;
    }

    void clear(String wanted) {
        Set<String> which = new HashSet<>(Arrays.asList(String.valueOf(wanted).split(",")));
        for (String name : names()) {
            if (which.contains("*") || which.contains(name)) new File(dir, name).delete();
        }
    }

    private String[] names() {
        String[] list = dir.list();
        if (list == null) return new String[0];
        Arrays.sort(list);
        return list;
    }
}
